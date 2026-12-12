#!/usr/bin/env node
// scripts/release-notes.mjs -- 按 Conventional Commits 生成 Release note（B63）
//
// 为什么要有它：Release 由「推 tag」自动创建（.github/workflows/release.yml），
// 发布说明不能再靠手写——手写会漏条目、也会让中英文 README 与 Release 页的描述各说各的。
// 这里只做确定性的文本处理：git log 区间 → 按 type 分组 → Markdown。
//
// 用法：
//   node scripts/release-notes.mjs --tag beta-build-63
//   node scripts/release-notes.mjs --tag beta-build-63 --from beta-build-62 --to HEAD
//   node scripts/release-notes.mjs --tag beta-build-63 --log commits.txt --out RELEASE_NOTES.md
//   node scripts/release-notes.mjs --tag beta-build-63 --json     # 机器可读分组（调试用）
//   node scripts/release-notes.mjs --tag beta-build-63 --platform gitlab --repo-url "$CI_PROJECT_URL" --out RELEASE_NOTES.md
//                                                                # GitLab 侧：不列产物表、对比链接走 /-/compare/
//
// --log 文件格式：每行 `<sha>\x1f<subject>`（与 git --format=%h%x1f%s 一致）；
// 也接受 `<sha>\t<subject>` 与纯 `<subject>`（后两者为手写/测试友好）。
//
// 退出码：0 成功；1 参数错误或 git 读取失败。

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// 分组表：顺序即 Release note 里的章节顺序。type 不在表内 → 归到「其他」。
export const SECTIONS = [
  { type: 'feat', title: '新功能', en: 'Features', icon: '✨' },
  { type: 'fix', title: '修复', en: 'Bug Fixes', icon: '🐛' },
  { type: 'perf', title: '性能', en: 'Performance', icon: '⚡' },
  { type: 'refactor', title: '重构', en: 'Refactoring', icon: '♻️' },
  { type: 'docs', title: '文档', en: 'Documentation', icon: '📚' },
  { type: 'test', title: '测试', en: 'Tests', icon: '🧪' },
  { type: 'build', title: '构建', en: 'Build', icon: '📦' },
  { type: 'ci', title: '持续集成', en: 'CI', icon: '🤖' },
  { type: 'release', title: '发布', en: 'Release', icon: '🚀' },
  { type: 'chore', title: '其他', en: 'Chores', icon: '🧹' },
];

const KNOWN_TYPES = new Set(SECTIONS.map((s) => s.type));
const FALLBACK_TYPE = 'chore';

// `feat(scope)!: subject` → { type, scope, breaking, desc }
// 不符合规范的标题不丢：type 记为 fallback、desc 保留原样（发布页至少要看得到发生了什么）。
export function parseCommitSubject(subject) {
  const text = String(subject == null ? '' : subject).replace(/\s+/g, ' ').trim();
  if (!text) return null;
  const m = text.match(/^([a-z][a-z0-9-]*)(?:\(([^)]*)\))?(!)?:\s*(.+)$/);
  if (!m) return { type: FALLBACK_TYPE, scope: '', breaking: false, desc: text, conventional: false };
  const rawType = m[1];
  const known = KNOWN_TYPES.has(rawType);
  return {
    type: known ? rawType : FALLBACK_TYPE,
    scope: (m[2] || '').trim(),
    breaking: m[3] === '!',
    desc: m[4].trim(),
    conventional: known,
  };
}

// 解析 --log 文本：每行一条，字段分隔符优先 \x1f，其次 \t，没有分隔符就当纯标题。
export function parseLog(text) {
  const out = [];
  for (const raw of String(text || '').split('\n')) {
    const line = raw.replace(/\r$/, '');
    if (!line.trim()) continue;
    let sha = '';
    let subject = line;
    if (line.includes('\x1f')) {
      const idx = line.indexOf('\x1f');
      sha = line.slice(0, idx).trim();
      subject = line.slice(idx + 1);
    } else if (line.includes('\t')) {
      const idx = line.indexOf('\t');
      sha = line.slice(0, idx).trim();
      subject = line.slice(idx + 1);
    }
    const parsed = parseCommitSubject(subject);
    if (!parsed) continue;
    out.push({ sha: sha.slice(0, 12), ...parsed });
  }
  return out;
}

// merge 提交（GitHub 的 "Merge pull request #12 from ..."）不进说明，否则满屏噪音
function isNoise(entry) {
  const text = (entry.desc || '').trim();
  return /^Merge (pull request|branch)\b/i.test(text) || /^Merge remote-tracking branch\b/i.test(text);
}

// 分组：保留 git log 的原始顺序（新→旧），反转成「旧→新」，让说明读起来是时间线
export function groupCommits(entries) {
  const list = entries.filter((e) => !isNoise(e)).slice().reverse();
  const sections = SECTIONS.map((s) => ({ ...s, items: [] }));
  const byType = new Map(sections.map((s) => [s.type, s]));
  const breaking = [];
  for (const e of list) {
    const sec = byType.get(e.type) || byType.get(FALLBACK_TYPE);
    sec.items.push(e);
    if (e.breaking) breaking.push(e);
  }
  return { sections: sections.filter((s) => s.items.length > 0), breaking };
}

function mdEscape(s) {
  return String(s).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function itemLine(e) {
  // 批次号 scope（feat(b62):）与标题里的 "Build 62" 重复，不进条目
  const showScope = e.scope && !/^b\d+$/i.test(e.scope);
  const scope = showScope ? `**${mdEscape(e.scope)}**：` : '';
  const sha = e.sha ? ` (\`${e.sha}\`)` : '';
  return `- ${scope}${mdEscape(e.desc)}${sha}`;
}

// 渲染：标题 + 分组 + 产物表 + 链接。repo 形如 "owner/name"（缺失时退化为纯文本区间描述）。
// platform='gitlab' 时产物表改成"本仓库不附产物"的说明（GitLab 侧只发布说明），
// 对比链接也换成 GitLab 的 `/-/compare/` 形式（repoUrl 优先，其次按 repo 拼 gitlab.com）。
export function compareUrlFor({ platform = 'github', repoUrl = '', repo = '', from, target }) {
  if (!from || !target) return '';
  const range = `${encodeURIComponent(from)}...${encodeURIComponent(target)}`;
  const base = String(repoUrl || '').replace(/\/+$/, '');
  if (base) return platform === 'gitlab' ? `${base}/-/compare/${range}` : `${base}/compare/${range}`;
  if (!repo) return '';
  return platform === 'gitlab'
    ? `https://gitlab.com/${repo}/-/compare/${range}`
    : `https://github.com/${repo}/compare/${range}`;
}

export function renderReleaseNotes({ tag, from, to, entries, repo, url, platform = 'github', repoUrl = '' }) {
  const { sections, breaking } = groupCommits(entries || []);
  const target = to || tag;
  const label = tagLabel(tag);
  const lines = [];
  lines.push(`## ${label}`, '');

  const count = sections.reduce((n, s) => n + s.items.length, 0);
  if (!count) {
    lines.push('_本批没有可归类的提交（或提交标题不符合 CONTRIBUTING.md 的规范）。_', '');
  } else {
    lines.push(`本批共 ${count} 项改动。`);
    lines.push('');
  }

  if (breaking.length) {
    lines.push('### ⚠️ 破坏性变更 / Breaking Changes', '');
    for (const e of breaking) lines.push(itemLine(e));
    lines.push('');
  }

  for (const sec of sections) {
    lines.push(`### ${sec.icon} ${sec.title} / ${sec.en}`, '');
    for (const e of sec.items) lines.push(itemLine(e));
    lines.push('');
  }

  lines.push('## 构建产物 / Artifacts', '');
  if (platform === 'gitlab') {
    // GitLab 侧只发布说明（tag 触发的镜像流水线不重复打包），产物仍由主仓库的发布流水线附加
    lines.push('本仓库（镜像）不构建、不附加构建产物；客户端发布包请到主仓库同一 tag 的 Release 下载。', '');
  } else {
    lines.push(`| 文件 | 说明 |`);
    lines.push(`|---|---|`);
    if (tag) {
      lines.push(`| \`tiderift-${tag}-dist.tar.gz\` | 客户端构建产物（解压后交给任意静态服务器托管即可） |`);
      lines.push(`| \`tiderift-${tag}-dist.zip\` | 同上（Windows 友好） |`);
    } else {
      lines.push('| `tiderift-<tag>-dist.tar.gz` | 客户端构建产物 |');
      lines.push('| `tiderift-<tag>-dist.zip` | 同上（Windows 友好） |');
    }
    lines.push('| `SHA256SUMS.txt` | 上面两个包的 SHA-256 校验和 |');
    lines.push('');
  }

  const links = [];
  if (url) links.push(`在线试玩：<${url}>`);
  if (tag) links.push('Docker：`docker pull ghcr.io/illagercpr/tiderift-server:' + tag + '`');
  if (links.length) {
    lines.push(links.join('　·　'), '');
  }

  const compareUrl = compareUrlFor({ platform, repoUrl, repo, from, target });
  if (compareUrl) {
    lines.push(`**完整提交列表**：[\`${from}...${target}\`](${compareUrl})`, '');
  } else if (from && tag) {
    lines.push(`**完整提交列表**：\`${from}...${tag}\``, '');
  }

  lines.push('---', '');
  lines.push('> 发布说明由 `scripts/release-notes.mjs` 按 [Conventional Commits](CONTRIBUTING.md) 自动生成。');
  lines.push('');
  return lines.join('\n');
}

export function tagLabel(tag) {
  const m = String(tag || '').match(/^beta-build-(\d+)$/);
  if (m) return `Tiderift Beta Build ${m[1]}`;
  return String(tag || 'Tiderift');
}

// 用 git 读取区间：默认 from = 上一个发布 tag、to = 当前 tag。
export function resolveRange(tag, from, to, cwd = process.cwd()) {
  const git = (args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  let target = to || tag || 'HEAD';
  // 本地预览时目标 tag 可能还没打——回落到 HEAD，避免"生成说明"这一步卡在 tag 不存在上
  try {
    git(['rev-parse', '--verify', '--quiet', `${target}^{commit}`]);
  } catch {
    target = 'HEAD';
  }
  let base = from;
  if (!base) {
    try {
      base = git(['describe', '--tags', '--abbrev=0', '--match', 'beta-build-*', `${target}^`]);
    } catch {
      base = ''; // 第一个 tag：从仓库起点开始
    }
  }
  return { from: base, to: target };
}

export function readGitLog(from, to, cwd = process.cwd()) {
  const range = from ? `${from}..${to}` : to;
  const out = execFileSync('git', ['log', '--no-merges', '--format=%h%x1f%s', range], { cwd, encoding: 'utf8' });
  return parseLog(out);
}

function parseArgs(argv) {
  const args = { tag: '', from: '', to: '', log: '', out: '', json: false, repo: '', url: '', platform: 'github', repoUrl: '' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`参数 ${a} 缺少取值`);
      return v;
    };
    switch (a) {
      case '--tag': args.tag = next(); break;
      case '--from': args.from = next(); break;
      case '--to': args.to = next(); break;
      case '--log': args.log = next(); break;
      case '--out': args.out = next(); break;
      case '--repo': args.repo = next(); break;
      case '--url': args.url = next(); break;
      case '--platform': args.platform = next(); break;
      case '--repo-url': args.repoUrl = next(); break;
      case '--json': args.json = true; break;
      case '-h':
      case '--help':
        args.help = true;
        break;
      default:
        throw new Error(`未知参数：${a}`);
    }
  }
  return args;
}

const USAGE = `用法：node scripts/release-notes.mjs [--tag beta-build-N] [--from TAG] [--to REF]
                                [--log 文件] [--out 文件] [--repo owner/name] [--url 在线地址]
                                [--platform github|gitlab] [--repo-url 仓库首页] [--json]`;

async function main(argv) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (e) {
    console.error(String(e.message || e));
    console.error(USAGE);
    return 1;
  }
  if (args.help) {
    console.log(USAGE);
    return 0;
  }

  let entries;
  let from = args.from;
  let to = args.to;
  try {
    if (args.log) {
      entries = parseLog(readFileSync(args.log, 'utf8'));
    } else {
      const range = resolveRange(args.tag, args.from, args.to);
      from = range.from;
      to = range.to;
      entries = readGitLog(from, to);
    }
  } catch (e) {
    console.error(`读取提交历史失败：${String(e.message || e)}`);
    return 1;
  }

  if (args.json) {
    const grouped = groupCommits(entries);
    console.log(JSON.stringify({ tag: args.tag, from, to, total: entries.length, ...grouped }, null, 2));
    return 0;
  }

  const notes = renderReleaseNotes({
    tag: args.tag,
    from,
    to,
    entries,
    repo: args.repo || process.env.GITHUB_REPOSITORY || '',
    url: args.url,
    platform: args.platform === 'gitlab' ? 'gitlab' : 'github',
    repoUrl: args.repoUrl,
  });
  if (args.out) {
    writeFileSync(args.out, notes, 'utf8');
    console.log(`已写入 ${args.out}（${entries.length} 条提交）`);
  } else {
    process.stdout.write(notes);
  }
  return 0;
}

// 仅在作为脚本执行时运行（被测试 import 时不执行）
const invoked = process.argv[1] ? pathToFileURL(process.argv[1]).href : '';
if (invoked && import.meta.url === invoked) {
  process.exit(await main(process.argv.slice(2)));
}
