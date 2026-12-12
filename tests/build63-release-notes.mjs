// build63-release-notes.mjs -- Build 63 ③：Release 自动化（说明生成 + 工作流接线）
// 断言：
//   ① 提交标题解析：type/scope/破坏性标记/非规范标题兜底
//   ② --log 解析：三种字段分隔符、CRLF、空行、sha 截断
//   ③ 分组：时间线顺序（旧→新）、merge 噪音过滤、只输出非空分组、破坏性变更单列
//   ④ 渲染：标题/分组/产物表/对比链接/确定性；批次号 scope 不重复出现在条目里
//   ⑤ CLI：--log 写文件、--help、未知参数退出码
//   ⑥ 工作流：release.yml 的全部关键步骤；Pages/Docker 改由 tag push 触发且不再挂 release 事件
import { readFileSync, writeFileSync, mkdtempSync } from 'fs';
import { execFileSync } from 'child_process';
import { tmpdir } from 'os';
import { join } from 'path';
import { fileURLToPath } from 'url';
import {
  parseCommitSubject, parseLog, groupCommits, renderReleaseNotes, tagLabel, SECTIONS,
} from '../scripts/release-notes.mjs';
import { ok, finish } from './harness.mjs';

const ROOT = new URL('..', import.meta.url);
const src = (p) => readFileSync(new URL(p, ROOT), 'utf-8');
const SCRIPT = fileURLToPath(new URL('../scripts/release-notes.mjs', import.meta.url));

// ── ① 标题解析 ────────────────────────────────────────────────
{
  const a = parseCommitSubject('feat(emote): 表情动作系统');
  ok(a.type === 'feat' && a.scope === 'emote' && a.desc === '表情动作系统' && !a.breaking, '解析 type(scope): subject');

  const b = parseCommitSubject('fix(ui,mobs)!: 同时改两处');
  ok(b.type === 'fix' && b.scope === 'ui,mobs' && b.breaking === true, '解析多 scope 与破坏性标记');

  const c = parseCommitSubject('docs: 更新 README');
  ok(c.type === 'docs' && c.scope === '' && c.desc === '更新 README', '解析无 scope');

  const d = parseCommitSubject('随便写的一个标题');
  ok(d.type === 'chore' && d.conventional === false && d.desc === '随便写的一个标题', '非规范标题：兜底到 chore 且保留原文');

  const e = parseCommitSubject('weird: 自创 type');
  ok(e.type === 'chore' && e.conventional === false, '自创 type 归入「其他」');

  ok(parseCommitSubject('') === null && parseCommitSubject(null) === null, '空标题返回 null');
  ok(parseCommitSubject('feat:   多个空格  ').desc === '多个空格', '标题折叠空白');

  ok(SECTIONS.length >= 9 && SECTIONS[0].type === 'feat', '分组表至少 9 类且 feat 在最前');
  ok(new Set(SECTIONS.map((s) => s.type)).size === SECTIONS.length, '分组表 type 不重复');
}

// ── ② --log 解析 ──────────────────────────────────────────────
{
  const text = [
    'abc1234\u001ffeat(a): 甲',
    'def5678\tfix(b): 乙',
    'chore: 丙',
    '',
    '   ',
    'ghi9012\u001fdocs: 丁\r',
  ].join('\n');
  const entries = parseLog(text);
  ok(entries.length === 4, `跳过空行（解析到 ${entries.length} 条）`);
  ok(entries[0].sha === 'abc1234' && entries[0].desc === '甲', '\\x1f 分隔符');
  ok(entries[1].sha === 'def5678' && entries[1].type === 'fix', '\\t 分隔符');
  ok(entries[2].sha === '' && entries[2].type === 'chore', '纯标题（无 sha）');
  ok(entries[3].desc === '丁', 'CRLF 结尾不残留 \\r');

  const long = parseLog('0123456789abcdef\u001ffeat: x');
  ok(long[0].sha === '0123456789ab', 'sha 截断到 12 位');
}

// ── ③ 分组 ────────────────────────────────────────────────────
{
  const entries = parseLog([
    'h5\u001ffeat: 最新',
    'h4\u001fMerge pull request #9 from foo/bar',
    'h3\u001ffix: 中间',
    'h2\u001ffeat(save)!: 破坏性',
    'h1\u001fdocs: 最早',
  ].join('\n'));
  const { sections, breaking } = groupCommits(entries);
  const feat = sections.find((s) => s.type === 'feat');
  ok(feat.items.map((e) => e.desc).join(',') === '破坏性,最新', '组内按时间线（旧→新）排列');
  ok(!sections.some((s) => s.items.some((e) => /Merge pull request/.test(e.desc))), 'merge 提交被过滤');
  ok(sections.every((s) => s.items.length > 0), '只保留非空分组');
  ok(breaking.length === 1 && breaking[0].desc === '破坏性', '破坏性变更单独收集');
}

// ── ④ 渲染 ────────────────────────────────────────────────────
{
  const entries = parseLog([
    'a1\u001ffeat(b63): 表情动作',
    'a2\u001ffix(render): 修阴影',
    'a3\u001frelease: B63 收尾',
  ].join('\n'));
  const md = renderReleaseNotes({
    tag: 'beta-build-63', from: 'beta-build-62', to: 'beta-build-63', entries,
    repo: 'illagerCPR/Tiderift', url: 'https://example.test/game/',
  });
  ok(md.startsWith('## Tiderift Beta Build 63'), '标题用 VERSION_LABEL 口径');
  ok(/### ✨ 新功能 \/ Features/.test(md), '有「新功能」分组');
  ok(/### 🐛 修复 \/ Bug Fixes/.test(md), '有「修复」分组');
  ok(/### 🚀 发布 \/ Release/.test(md), '有「发布」分组');
  ok(/本批共 3 项改动/.test(md), '统计条目数');
  ok(/- 表情动作 \(`a1`\)/.test(md), '批次号 scope 不重复显示');
  ok(/tiderift-beta-build-63-dist\.tar\.gz/.test(md) && /tiderift-beta-build-63-dist\.zip/.test(md), '产物表带 tag 名');
  ok(/SHA256SUMS\.txt/.test(md), '产物表含校验和');
  ok(/ghcr\.io\/illagercpr\/tiderift-server:beta-build-63/.test(md), 'Docker 拉取命令带 tag');
  ok(/compare\/beta-build-62\.\.\.beta-build-63/.test(md), '附对比链接');
  ok(/example\.test\/game\//.test(md), '附在线试玩链接');
  ok(renderReleaseNotes({ tag: 'beta-build-63', from: 'beta-build-62', entries, repo: 'x/y' })
    === renderReleaseNotes({ tag: 'beta-build-63', from: 'beta-build-62', entries, repo: 'x/y' }), '渲染确定性');

  const empty = renderReleaseNotes({ tag: 'beta-build-63', from: '', entries: [], repo: '' });
  ok(/没有可归类的提交/.test(empty) && !/compare\//.test(empty), '空批次：有提示、不生成对比链接');

  ok(tagLabel('beta-build-63') === 'Tiderift Beta Build 63', 'tag 名 → 版本标签');
  ok(tagLabel('other-tag') === 'other-tag', '非发布 tag 原样返回');

  // 竖线与反引号等 Markdown 敏感字符不能破坏表格/行内代码
  const risky = parseLog('b1\u001ffeat: a | b `c`');
  const md2 = renderReleaseNotes({ tag: 'beta-build-1', entries: risky });
  ok(/- a \\\| b `c` \(`b1`\)/.test(md2), '条目内竖线被转义');
}

// ── ⑤ CLI ─────────────────────────────────────────────────────
{
  const dir = mkdtempSync(join(tmpdir(), 'tiderift-notes-'));
  const logFile = join(dir, 'commits.txt');
  const outFile = join(dir, 'NOTES.md');
  writeFileSync(logFile, 'c1\u001ffeat: 甲\nc2\u001ffix: 乙\n', 'utf8');

  const stdout = execFileSync(process.execPath, [SCRIPT, '--tag', 'beta-build-99', '--log', logFile], { encoding: 'utf8' });
  ok(/Tiderift Beta Build 99/.test(stdout) && /甲/.test(stdout), 'CLI：--log 输出到 stdout');

  execFileSync(process.execPath, [SCRIPT, '--tag', 'beta-build-99', '--log', logFile, '--out', outFile], { encoding: 'utf8' });
  const written = readFileSync(outFile, 'utf8');
  ok(/乙/.test(written) && written.includes('## Tiderift Beta Build 99'), 'CLI：--out 落盘');

  const help = execFileSync(process.execPath, [SCRIPT, '--help'], { encoding: 'utf8' });
  ok(/用法：node scripts\/release-notes\.mjs/.test(help), 'CLI：--help 打印用法');

  let code = 0;
  try {
    execFileSync(process.execPath, [SCRIPT, '--bogus'], { encoding: 'utf8', stdio: 'pipe' });
  } catch (e) {
    code = e.status;
  }
  ok(code === 1, 'CLI：未知参数退出码 1');
}

// ── ⑥ 工作流接线 ──────────────────────────────────────────────
{
  const release = src('.github/workflows/release.yml');
  ok(/^\s*tags:\s*\n\s*-\s*'beta-build-\*'/m.test(release), 'release.yml：由 beta-build-* tag 触发');
  ok(/workflow_dispatch:/.test(release), 'release.yml：支持手动重跑');
  ok(/permissions:\s*\n\s*contents:\s*write/.test(release), 'release.yml：需要 contents: write');
  ok(/fetch-depth:\s*0/.test(release), 'release.yml：全历史（生成区间说明）');
  ok(/src\/version\.js/.test(release) && /BUILD_NUMBER/.test(release), 'release.yml：核对版本常量与 tag 一致');
  ok(/npm run build/.test(release), 'release.yml：构建前端');
  ok(/tar -C dist -czf/.test(release) && /zip -rq/.test(release), 'release.yml：打包 tar.gz + zip');
  ok(/sha256sum/.test(release) && /SHA256SUMS\.txt/.test(release), 'release.yml：生成校验和');
  ok(/scripts\/release-notes\.mjs/.test(release) && /--notes-file release\/RELEASE_NOTES\.md/.test(release),
    'release.yml：用脚本生成说明并交给 gh');
  ok(/gh release create/.test(release) && /gh release edit/.test(release) && /--clobber/.test(release),
    'release.yml：创建或更新 Release 并覆盖产物');

  const pages = src('.github/workflows/deploy-pages.yml');
  ok(/^\s*tags:\s*\n\s*-\s*'beta-build-\*'/m.test(pages), 'deploy-pages.yml：由 tag push 触发');
  ok(!/^\s*release:\s*\n\s*types:\s*\[published\]/m.test(pages), 'deploy-pages.yml：不再挂 release 事件（GITHUB_TOKEN 不递归）');

  const docker = src('.github/workflows/docker.yml');
  ok(/branches:\s*\[master\]/.test(docker) && /tags:\s*\n\s*-\s*'beta-build-\*'/.test(docker), 'docker.yml：master + tag push 两条入口');
  ok(!/^\s*release:\s*\n\s*types:\s*\[published\]/m.test(docker), 'docker.yml：不再挂 release 事件（避免同 ref 双触发互相取消）');
  ok(/value=\$\{\{ github\.ref_name \}\},enable=\$\{\{ startsWith\(github\.ref, 'refs\/tags\/'\) \}\}/.test(docker),
    'docker.yml：正式版镜像 tag 取 ref_name');
  ok(/value=latest,enable=\$\{\{ startsWith\(github\.ref, 'refs\/tags\/'\) \}\}/.test(docker), 'docker.yml：正式版同时打 latest');
  ok(!/github\.event\.release\.tag_name/.test(docker), 'docker.yml：不再依赖 release 事件字段（负控）');
}

finish();
