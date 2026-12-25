# 基础设施：Docker、发布流水线与 GitLab 镜像（防回退备忘）

> 改动 `Dockerfile`、`.dockerignore`、`.github/workflows/*`、`.gitlab-ci.yml`、静态托管逻辑（`server/index.mjs`）或发布脚本前必读。
> **仓库内任何文字不得包含本地环境信息**（内网地址、站点域名、runner、镜像仓库、端口拓扑等）；这类内容只属于本机笔记。相关命令与发布流程见 [development.md](../development.md)，提交/发布规范见 [CONTRIBUTING.md](../../CONTRIBUTING.md)。

## 一、Docker 镜像形态（B50）

- **单端口一体化**：同一 Node 进程（3001）同时提供客户端静态站与联机服务器：
  - `GET /` → `dist/index.html`（有构建产物时；无产物回退管理面板）
  - `GET /admin` → `server/admin.html`（恒可用）
  - `GET /assets/*` → 静态资源（长缓存）；`GET /api/*` 管理 API；`WS /ws` 联机（行为不变）
  - 为什么单端口：玩家开 `http://<主机>:3001/` 即可玩，服务器地址由页面同源推导，无需手填 IP；一个证书/反代/端口映射即可 HTTPS。
- **服务器静态托管（`server/index.mjs`）**：
  - `STATIC_DIR = process.env.TIDERIFT_STATIC_DIR || <仓库根>/dist`；`HAS_STATIC = fs.existsSync(path.join(STATIC_DIR,'index.html'))` 在**进程启动时求值一次**。本地未 build 时 `GET /` 回退管理面板是开发与跑批基线，**不能改**。
  - **路由顺序（红线）**：`/api/skin/* → /admin → / → /api/* → 静态兜底 → 404`；静态兜底必须在 `/api/*` 之后；`/admin` 独立于 HAS_STATIC 恒可用（健康检查依赖）。
  - **目录穿越防护（红线）**：`serveStatic()` 用 `path.resolve(STATIC_DIR, '.'+rel)` 后做前缀比对（`target === STATIC_DIR || target.startsWith(STATIC_DIR+sep)`）；**勿改 `path.join`**（`../` 会逃逸）。已拦 `/../package.json`、`/%2e%2e/package.json`、`/..%2fpackage.json`、`/assets/..%2f..%2fpackage.json`。
  - 缓存：`/assets/*`（Vite 内容哈希）`public, max-age=31536000, immutable`；其余 `no-cache`。
- **数据目录**：`store.js/config.js` 支持 `TIDERIFT_DATA_DIR`；**默认值必须保持原样**（`server/world/`，`server/tests/store.mjs` 断言默认 `server/world/corrupt/`）。容器内 `/data`：`/data/world/<房间名>.json`（磁盘文件名经 `store.roomFileName` 单射百分号编码，特殊字符不撞档）、`/data/world/players/<房间名>.players.json`、`/data/config.json`。**用目录卷而非分别挂两个文件**（单挂 config.json 不存在时 Docker 会建成目录导致 EISDIR）。空房回收只删内存对象（`rooms` Map），磁盘存档/档案保留；备份导出磁盘回退 `store.loadRoomSnapshotText` 尊重 `TIDERIFT_DATA_DIR`。
- **前端同源推导**（`src/net/lanStatus.js`）：`defaultLanHost()` 在 http(s) 页面返回 `location.hostname`，无 location/file: 返回 127.0.0.1；`getLanHost()` 无持久化值时回退它。**红线**：`DEFAULT_LAN_HOST` 常量保留（测试引用），但 `getLanHost()` 不得直接返回它（容器部署会连玩家自己的 127.0.0.1）。
- **皮肤候选链同源优先**：`buildSkinCandidates(username,ctx)` 首条为 `${origin}/api/skin/<name>`；顺序 = 同源 origin → 联机代理 → 本机 3001（仅本地/http）→ minotar → mc-heads（`tests/player-animation.mjs` 第⑥组钉住）。
- **Dockerfile 三阶段 + 多架构零 RUN**：builder（`--platform=$BUILDPLATFORM`，npm ci + build → /app/dist）、deps（`--platform=$BUILDPLATFORM`，server 依赖 `--omit=dev`）、runtime（`$TARGETPLATFORM`，`node:26-alpine` + **零 RUN**，全部 `COPY --chown`）。为何 runtime 无 RUN：RUN 在目标架构执行，本地无 QEMU binfmt 时 arm64 直接 exec format error；**新增任何 COPY 都要带 `--chown=node:node`**（漏=容器 EACCES 读不了 src）。
  - **必须拷贝 `src/`**：`server/room.js/flow.js/furnace.js` 直接 import `../src/…`，依赖闭包数十个文件并随功能增长，Dockerfile 用 `COPY src ./src`，勿逐个列举。
  - **前端也依赖 server/**：`src/net/NetworkManager.js` import `../../server/protocol.js`，builder 阶段必须 COPY `server/protocol.js`。
  - **runtime 阶段服务器源码精确列举**：新增 `server/xxx.js` 必须补进 COPY，否则本机/CI 都绿、只有 Docker smoke 报 `ERR_MODULE_NOT_FOUND`。`tests/net-tooling.mjs` 从 `server/index.mjs` 传递闭包断言每个模块都在 runtime COPY 列表（并守 `COPY src ./src` 两条红线、断言开发模拟器 `client-sim.mjs` 不在镜像内）；**新增服务器模块后连这个套件一起跑**。
  - 健康检查用 `/admin`（`/api/status` 开管理口令后 401 会误判）；`USER node` 非 root，`/data` 属主 node(1000)；镜像约 260MB（基础镜像 179MB，应用层 ~6MB），勿试 `RUN rm -rf npm` 瘦身。
- **GitHub Actions docker.yml**：push master → `:master`/`:sha-<短哈希>`；push `beta-build-*` → `:beta-build-<X>`/`:latest`（正式版唯一出口）；PR 只构建不推送；workflow_dispatch 手动补发（选 tag）。平台 `linux/amd64,linux/arm64`；缓存 `type=gha,mode=max`；smoke job 单平台起容器验证 `/`、`/admin`、`/api/status`、目录穿越、WS 握手、重启数据保留。**B63 起不挂 `release: published`**（GITHUB_TOKEN 创建的 Release 不再触发 workflow），也不得与 `push: tags` 同时挂（同 github.ref 撞 concurrency 会互相取消——B60 红叉根因）；镜像 tag 用 `type=raw,value=${{ github.ref_name }},enable=${{ startsWith(github.ref,'refs/tags/') }}`（`github.event.release.*` 已不存在）。GHCR 包**首次推送后需人工在仓库 Packages 设 Public**，否则匿名 pull 401。
- **已知限制**：镜像不含 tests/docs/server 测试/world/config；客户端与服务器须同源才有自动填地址（单独 CDN 部署需手填 IP，LAN_PORT 固定 3001）；不内置 TLS（HTTPS 需反代，`lanWsUrl()` 仍硬编码 ws://）。

## 二、GitLab 镜像流水线（`.gitlab-ci.yml`，B57/B64）

- **作业形态**：两个作业，**都只在推发布 tag（`beta-build-<X>`）时执行**，分支提交零作业（`workflow: rules: if $CI_COMMIT_TAG =~ /^beta-build-\\d+$/`；作业级 rules 再写一遍 tag 条件双门控）。
  - `release`（stage release，`node:22-alpine`，`GIT_DEPTH: 0`，Alpine 镜像源变量）：`apk add --no-cache git` → `git fetch --tags --force --quiet` → 校验 `src/version.js` 的 BUILD 等于 tag 号（否则 exit 1）→ `node scripts/release-notes.mjs --tag "$CI_COMMIT_TAG" --platform gitlab --repo-url "$CI_PROJECT_URL" --url "$CI_PAGES_URL" --out RELEASE_NOTES.md` → `node scripts/gitlab-release.mjs --tag ... --project-id "$CI_PROJECT_ID" --remote "$(git remote get-url origin)" --api "$CI_API_V4_URL" --notes-file RELEASE_NOTES.md`；产物 RELEASE_NOTES.md（1 周）。**不附构建产物**（产物只在主仓库 Release）。
  - `pages`（stage deploy）：`npm ci → npm run build → rm -rf public → mv dist public → test -f public/index.html`，`pages: true`，artifacts public（1 周）；与主仓库 `base:'./'` 关系见原备忘（产物目录 public）。
  - `release` 排在 `deploy` 前（BUILD 不符则 release 失败、站点不发布）；`release` 带 `interruptible:false`；作业显式 timeout（release 10 分钟/pages 20 分钟）。
- **为什么走 REST API 而非 `release:` 关键字**：`release-cli`/`glab` 依赖外网下载（实测 403）且只用 `CI_SERVER_URL`（作业容器内常有不可达的对外地址）；`scripts/gitlab-release.mjs` 直接调 REST：API 根优先从 `git remote get-url origin` 推导（SSH 形式等推不出再退 `CI_API_V4_URL`）；鉴权 `CI_JOB_TOKEN`（JOB-TOKEN 头；不需用户 token）；幂等 = GET `/releases/<tag>` 200 走 PUT、404 走 POST。
- **实测陷阱**：① `default:` 不接受 `variables`（实例 19.6.2 会 config_error），全局变量写**顶层** `variables:`；② `node:22-alpine` 没有 git（sed 换镜像源后 apk add --no-cache git）；③ `GIT_DEPTH: 0` 必须（浅克隆读不到上一个 tag 区间）；④ 不要写死站点域名/端口/主机，用 `$CI_PAGES_URL/$CI_PROJECT_URL/$CI_API_V4_URL`；不要依赖 runner cache；不要与 GitHub 流水线混用；不要给本地仓库加镜像 remote。
- **验证**：`tests/net-tooling.mjs` 与 `tests/ui.mjs` ⑥ 守作业形状、tag 门控、GitLab 说明形态（不列产物表、`/-/compare/` 链接）、API 推导、建/改、鉴权头、无本地环境禁词。改 `.gitlab-ci.yml` 后手工顺序：YAML 解析 → `glab api projects/<id>/ci/lint` → 真跑一次 tag 流水线核对 Release 标题正文 → 同 tag 再跑确认走「已更新」（幂等）。
