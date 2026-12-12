// build64-gitlab-release.mjs -- B64 ② GitLab CI 自动 Release（纯 node，不依赖服务器/网络）
//
// 背景：GitLab 侧是主仓库的镜像，推发布 tag 时只做两件事——生成 Release note 并创建 Release（不附产物）、
// 构建并发布 Pages。这里钉住四件事：
//   ① 流水线只在发布 tag 上跑（workflow 与两个作业双门控），分支提交零作业；
//   ② 发布说明走 scripts/release-notes.mjs 的 GitLab 形态（不列产物表、对比链接用 /-/compare/）；
//   ③ Release 走 REST API 脚本而不是 release: 关键字（该关键字要外网取 release-cli/glab，且只用
//      CI_SERVER_URL 访问 API，作业容器里未必可达）；
//   ④ API 根地址从作业里真实的 git remote 推导、鉴权用 CI_JOB_TOKEN，建/改两条路径都覆盖。
import fs from 'node:fs';
import path from 'node:path';
import { ok, finish } from './harness.mjs';
import { renderReleaseNotes } from '../scripts/release-notes.mjs';
import { apiRootFromRemote, releaseUrl, releasePayload, upsertRelease } from '../scripts/gitlab-release.mjs';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const ci = fs.readFileSync(path.join(ROOT, '.gitlab-ci.yml'), 'utf8');
const script = fs.readFileSync(path.join(ROOT, 'scripts/gitlab-release.mjs'), 'utf8');

// ── ① 流水线形状：只在发布 tag 上跑 ────────────────────────────────────
{
  ok(/workflow:[\s\S]*?\$CI_COMMIT_TAG =~ \/\^beta-build-\\d\+\$\//.test(ci), '① workflow 只放行 beta-build-<N> tag');
  ok(/workflow:[\s\S]*?- when: never/.test(ci), '① 其余来源一律不建流水线');
  ok(!/CI_COMMIT_BRANCH == \$CI_DEFAULT_BRANCH/.test(ci), '① 不再按默认分支部署 Pages');
  ok(!/CI_COMMIT_BRANCH/.test(ci), '① 全文不再有任何分支门控');
  const rules = ci.match(/- if: \$CI_COMMIT_TAG =~ \/\^beta-build-\\d\+\$\//g) || [];
  ok(rules.length >= 3, '① workflow 之外 release / pages 各自再门控一次（至少 3 处）');
  ok(/^pages:/m.test(ci) && /^\s+pages: true\s*$/m.test(ci), '① pages 作业与 pages: true 声明保留');
  ok(/^\s+- mv dist public\s*$/m.test(ci), '① 产物仍改名到 public/');
  ok(/^\s+- npm ci\s*$/m.test(ci) && /^\s+- npm run build\s*$/m.test(ci), '① Pages 仍走 npm ci + build');
  ok(!/release:\s*\n\s+tag_name:/.test(ci), '① 不用 release: 关键字（外网取 release-cli，且 API 地址在容器内未必可达）');
  ok(!/localhost|127\.0\.0\.1|docker|rhel|wsl/.test(ci), '① 流水线文件不含任何本地环境标记');
}

// ── ② release 作业的步骤顺序与接线 ─────────────────────────────────────
{
  const job = ci.slice(ci.indexOf('\nrelease:\n'));
  ok(/GIT_DEPTH: 0/.test(job), '② release 取全量历史（生成说明要读区间提交）');
  ok(/apk add --no-cache git/.test(job), '② 镜像里没有 git，显式安装');
  ok(/ALPINE_MIRROR/.test(job) && /sed -i "s\|dl-cdn\.alpinelinux\.org/.test(job), '② apk 走镜像源');
  ok(/BUILD=\$actual/.test(job) && /exit 1/.test(job), '② 版本常量与 tag 不一致时直接失败');
  ok(/scripts\/release-notes\.mjs[\s\S]*--platform gitlab/.test(job), '② 用 GitLab 形态生成说明');
  ok(/--repo-url "\$CI_PROJECT_URL"/.test(job), '② 对比链接用 CI_PROJECT_URL（不写死仓库地址）');
  ok(/scripts\/gitlab-release\.mjs[\s\S]*--notes-file RELEASE_NOTES\.md/.test(job), '② 用 API 脚本发布说明');
  ok(/--project-id "\$CI_PROJECT_ID"/.test(job) && /--remote "\$\(git remote get-url origin\)"/.test(job), '② 项目 id 与 remote 都由 CI 注入');
  // stage 顺序：release 必须排在 pages 之前，版本核对失败时站点不被发出去
  const stageLine = ci.match(/^stages: \[(.*)\]$/m);
  ok(!!stageLine && stageLine[1].trim() === 'release, deploy', '② release 阶段在 deploy 之前');
  ok(script.includes('JOB-TOKEN'), '② API 鉴权头是 JOB-TOKEN（CI_JOB_TOKEN 可用）');
}

// ── ③ GitLab 形态的说明文本 ────────────────────────────────────────────
{
  const entries = [
    { sha: 'a1', type: 'feat', scope: 'b64', breaking: false, desc: '交叉面双面绕向', conventional: true },
    { sha: 'a2', type: 'ci', scope: '', breaking: false, desc: 'GitLab 流水线', conventional: true },
  ];
  const md = renderReleaseNotes({
    tag: 'beta-build-64', from: 'beta-build-63', to: 'beta-build-64', entries,
    platform: 'gitlab', repoUrl: 'https://gitlab.example/ns/proj', url: 'https://pages.example/proj/',
  });
  ok(/## Tiderift Beta Build 64/.test(md), '③ 标题口径不变');
  ok(/本批共 2 项改动/.test(md), '③ 条目统计不变');
  ok(!/tiderift-beta-build-64-dist\.tar\.gz/.test(md) && !/SHA256SUMS\.txt/.test(md), '③ 不列构建产物表（GitLab 侧不附产物）');
  ok(/不构建、不附加构建产物/.test(md), '③ 明确说明产物在主仓库 Release');
  ok(/gitlab\.example\/ns\/proj\/-\/compare\/beta-build-63\.\.\.beta-build-64/.test(md), '③ 对比链接走 GitLab 的 /-/compare/');
  ok(/ghcr\.io\/illagercpr\/tiderift-server:beta-build-64/.test(md), '③ Docker 镜像行保留（镜像确实在 GHCR）');
  ok(/pages\.example\/proj\//.test(md), '③ 在线试玩链接照旧');
  // 默认（Github）形态不受影响：产物表还在
  const gh = renderReleaseNotes({ tag: 'beta-build-64', from: 'beta-build-63', entries, repo: 'o/r' });
  ok(/tiderift-beta-build-64-dist\.tar\.gz/.test(gh), '③ 默认平台仍是 GitHub 形态（有产物表）');
  ok(/github\.com\/o\/r\/compare\/beta-build-63\.\.\.beta-build-64/.test(gh), '③ 默认平台对比链接仍是 GitHub');
}

// ── ④ API 根地址推导 ───────────────────────────────────────────────────
{
  ok(apiRootFromRemote('http://ci-token:abc@gitlab/group/proj.git') === 'http://gitlab/api/v4', '④ 带凭据的 clone 地址：去凭据、留协议与主机');
  ok(apiRootFromRemote('https://gitlab.example.com/group/sub/proj.git') === 'https://gitlab.example.com/api/v4', '④ 多级命名空间同样正确');
  ok(apiRootFromRemote('http://gitlab/proj.git') === 'http://gitlab/api/v4', '④ 单级路径正确');
  ok(apiRootFromRemote('git@gitlab:group/proj.git', 'https://fallback/api/v4') === 'https://fallback/api/v4', '④ SSH 地址推不出 API 时退回 CI_API_V4_URL');
  ok(apiRootFromRemote('', 'https://fallback/api/v4/') === 'https://fallback/api/v4', '④ 空 remote 退回 fallback 且去掉尾斜杠');
  ok(apiRootFromRemote('', '') === '', '④ 两者皆空时返回空串（调用方会报错而不是乱发请求）');
}

// ── ⑤ Release URL 与载荷 ───────────────────────────────────────────────
{
  ok(releaseUrl('http://gitlab/api/v4', 11) === 'http://gitlab/api/v4/projects/11/releases', '⑤ 集合地址');
  ok(releaseUrl('http://gitlab/api/v4/', 11, 'beta-build-64') === 'http://gitlab/api/v4/projects/11/releases/beta-build-64', '⑤ 单条地址（去掉尾斜杠）');
  ok(releaseUrl('http://gitlab/api/v4', 'ns/proj', 'v1') === 'http://gitlab/api/v4/projects/ns%2Fproj/releases/v1', '⑤ 项目标识做 URL 编码');
  const payload = releasePayload({ tag: 'beta-build-64', notes: '## x\n- y' });
  ok(payload.tag_name === 'beta-build-64', '⑤ tag_name 必填');
  ok(payload.name === 'Tiderift Beta Build 64', '⑤ 标题与说明标题同源（tagLabel）');
  ok(payload.description === '## x\n- y', '⑤ 说明原样作为 description');
  ok(releasePayload({ tag: 'other', notes: 'n', name: '自定义' }).name === '自定义', '⑤ 允许覆盖标题');
}

// ── ⑥ 建/改两条路径 + 鉴权头 ───────────────────────────────────────────
{
  const calls = [];
  const mk = (status, body) => ({
    status, ok: status >= 200 && status < 300,
    text: async () => JSON.stringify(body),
    json: async () => body,
  });
  const fake = (queue) => async (url, init) => { calls.push({ url, init }); return queue.shift(); };

  const created = await upsertRelease({
    api: 'http://gitlab/api/v4', projectId: 11, tag: 'beta-build-64', notes: 'notes', token: 'jobtok',
    fetchImpl: fake([mk(404, { message: '404 Not Found' }), mk(201, { name: 'Tiderift Beta Build 64', tag_name: 'beta-build-64' })]),
  });
  ok(created.action === 'created', '⑥ 不存在时走新建');
  ok(calls[0].init.method === 'GET' && calls[1].init.method === 'POST', '⑥ 先查后建（GET → POST）');
  ok(calls[0].init.headers['JOB-TOKEN'] === 'jobtok', '⑥ 鉴权头带 JOB-TOKEN');
  ok(calls[1].url === 'http://gitlab/api/v4/projects/11/releases', '⑥ 新建打到集合地址');
  ok(JSON.parse(calls[1].init.body).tag_name === 'beta-build-64', '⑥ 新建载荷带 tag_name');

  calls.length = 0;
  const updated = await upsertRelease({
    api: 'http://gitlab/api/v4', projectId: 11, tag: 'beta-build-64', notes: 'notes2', token: 'jobtok',
    fetchImpl: fake([mk(200, { tag_name: 'beta-build-64' }), mk(200, { name: 'Tiderift Beta Build 64', tag_name: 'beta-build-64' })]),
  });
  ok(updated.action === 'updated', '⑥ 已存在时走更新');
  ok(calls[1].init.method === 'PUT' && calls[1].url === 'http://gitlab/api/v4/projects/11/releases/beta-build-64', '⑥ 更新打到单条地址');
  ok(JSON.parse(calls[1].init.body).description === 'notes2', '⑥ 更新会覆盖说明');

  let threw = '';
  try {
    await upsertRelease({
      api: 'http://gitlab/api/v4', projectId: 11, tag: 't', notes: 'n', token: 'jobtok',
      fetchImpl: fake([mk(403, { message: '403 Forbidden' })]),
    });
  } catch (e) { threw = String(e.message || e); }
  ok(/403/.test(threw), '⑥ 查询被拒（403）时报错而不是静默新建');

  let threw2 = '';
  try {
    await upsertRelease({ api: '', projectId: 11, tag: 't', notes: 'n', token: 'jobtok', fetchImpl: fake([]) });
  } catch (e) { threw2 = String(e.message || e); }
  ok(/API 根地址/.test(threw2), '⑥ 缺 API 根地址时明确报错');

  let threw3 = '';
  try {
    await upsertRelease({ api: 'http://gitlab/api/v4', projectId: 11, tag: 't', notes: 'n', token: '', fetchImpl: fake([]) });
  } catch (e) { threw3 = String(e.message || e); }
  ok(/JOB-TOKEN/.test(threw3), '⑥ 缺 token 时明确报错（不会发匿名请求）');
}

finish('build64-gitlab-release');
