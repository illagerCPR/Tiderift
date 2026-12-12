#!/usr/bin/env node
// scripts/gitlab-release.mjs -- 在 GitLab 侧创建/更新 Release（B64）
//
// 为什么不用 .gitlab-ci.yml 的 release: 关键字：
//   `release:` 由 runner 注入的 release-cli（GitLab 20 起改 glab）执行，二进制需要从外网下载；
//   而且它只用 CI_SERVER_URL 访问 API —— 当实例的对外地址在作业容器里不可达时（例如对外地址
//   是宿主 localhost、作业跑在容器网络内），这一步必然失败。
//   本脚本改为直接调 REST API：API 根地址优先从 git remote 的 clone 地址推导（runner 一定把它设成
//   作业里可达的地址），推不出来再退回 CI_API_V4_URL；鉴权用 CI_JOB_TOKEN（Releases API 支持）。
//
// 用法（CI 内）：
//   node scripts/gitlab-release.mjs --tag "$CI_COMMIT_TAG" --project-id "$CI_PROJECT_ID" \
//     --remote "$(git remote get-url origin)" --api "$CI_API_V4_URL" --notes-file RELEASE_NOTES.md
//
// 退出码：0 成功（新建或更新）；1 参数/网络/接口错误。

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { tagLabel } from './release-notes.mjs';

// `http://user:token@host/group/proj.git` → `http://host/api/v4`（去掉凭据，只留协议+主机）
export function apiRootFromRemote(remote, fallback = '') {
  const text = String(remote || '').trim();
  const m = text.match(/^(https?:\/\/)(?:[^@/\s]+@)?([^/\s]+)\//);
  if (m) return `${m[1]}${m[2]}/api/v4`;
  return String(fallback || '').replace(/\/+$/, '');
}

export function releaseUrl(api, projectId, tag = '') {
  const base = String(api || '').replace(/\/+$/, '');
  const pid = encodeURIComponent(String(projectId));
  const tail = tag ? `/releases/${encodeURIComponent(tag)}` : '/releases';
  return `${base}/projects/${pid}${tail}`;
}

// Release 载荷：tag_name 必填；name 与脚本生成的说明标题同源（tagLabel）
export function releasePayload({ tag, notes, name }) {
  return { tag_name: String(tag), name: name || tagLabel(tag), description: String(notes || '') };
}

function parseArgs(argv) {
  const args = { tag: '', projectId: '', api: '', remote: '', notesFile: '', notes: '', token: '', name: '' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`参数 ${a} 缺少取值`);
      return v;
    };
    switch (a) {
      case '--tag': args.tag = next(); break;
      case '--project-id': args.projectId = next(); break;
      case '--api': args.api = next(); break;
      case '--remote': args.remote = next(); break;
      case '--notes-file': args.notesFile = next(); break;
      case '--notes': args.notes = next(); break;
      case '--token': args.token = next(); break;
      case '--name': args.name = next(); break;
      case '-h':
      case '--help': args.help = true; break;
      default: throw new Error(`未知参数：${a}`);
    }
  }
  return args;
}

const USAGE = `用法：node scripts/gitlab-release.mjs --tag beta-build-N --project-id <id> --notes-file 文件
                                [--remote git-remote-url] [--api https://host/api/v4] [--token 默认 $CI_JOB_TOKEN] [--name 标题]`;

// 已存在就更新、不存在就新建。返回 'created' | 'updated'。
export async function upsertRelease({ api, projectId, tag, notes, name, token, fetchImpl = fetch }) {
  if (!api) throw new Error('缺少 API 根地址（--remote 推导失败且未给 --api）');
  if (!projectId) throw new Error('缺少 --project-id');
  if (!tag) throw new Error('缺少 --tag');
  if (!token) throw new Error('缺少 JOB-TOKEN（--token 或 $CI_JOB_TOKEN）');
  const headers = { 'JOB-TOKEN': token, 'Content-Type': 'application/json' };
  const one = releaseUrl(api, projectId, tag);
  const probe = await fetchImpl(one, { method: 'GET', headers });
  if (probe.status === 200) {
    const res = await fetchImpl(one, { method: 'PUT', headers, body: JSON.stringify(releasePayload({ tag, notes, name })) });
    if (!res.ok) throw new Error(`更新 Release 失败 HTTP ${res.status}：${await res.text()}`);
    return { action: 'updated', data: await res.json() };
  }
  if (probe.status !== 404) throw new Error(`查询 Release 失败 HTTP ${probe.status}：${await probe.text()}`);
  const res = await fetchImpl(releaseUrl(api, projectId), {
    method: 'POST', headers, body: JSON.stringify(releasePayload({ tag, notes, name })),
  });
  if (!res.ok) throw new Error(`创建 Release 失败 HTTP ${res.status}：${await res.text()}`);
  return { action: 'created', data: await res.json() };
}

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
  const notes = args.notesFile ? readFileSync(args.notesFile, 'utf8') : args.notes;
  const api = apiRootFromRemote(args.remote, args.api);
  try {
    const { action, data } = await upsertRelease({
      api,
      projectId: args.projectId || process.env.CI_PROJECT_ID,
      tag: args.tag || process.env.CI_COMMIT_TAG,
      notes,
      name: args.name,
      token: args.token || process.env.CI_JOB_TOKEN,
    });
    console.log(`Release ${action === 'updated' ? '已更新' : '已创建'}：${data.name}（${data.tag_name}）`);
    if (data._links && data._links.self) console.log(`API：${data._links.self}`);
  } catch (e) {
    console.error(`GitLab Release 失败：${String(e.message || e)}`);
    return 1;
  }
  return 0;
}

const invoked = process.argv[1] ? pathToFileURL(process.argv[1]).href : '';
if (invoked && import.meta.url === invoked) {
  process.exit(await main(process.argv.slice(2)));
}
