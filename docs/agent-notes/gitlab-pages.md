# gitlab-pages.md —— GitLab CI 备忘（tag 触发的镜像流水线）

> 改动 `.gitlab-ci.yml` 前必读。本文只描述仓库内的流水线本身；
> **不要在仓库任何文本里写运行环境细节**（站点域名、runner 地址、内网拓扑、端口映射等），
> 这类信息只留在运行环境侧，不进版本库。

## 一、作业形态（B64 起）

两个作业，**都只在推发布 tag（`beta-build-<X>`）时执行**，分支提交零作业：

```yaml
stages: [release, deploy]

workflow:
  rules:
    - if: $CI_COMMIT_TAG =~ /^beta-build-\d+$/
    - when: never

release:            # 生成说明 + 创建/更新 Release（不附构建产物）
  stage: release
  image: node:22-alpine
  variables: { GIT_DEPTH: 0, ALPINE_MIRROR: mirrors.aliyun.com }
  script:
    - apk add --no-cache git        # 镜像里没有 git
    - git fetch --tags --force --quiet
    - node -e "import('./src/version.js')..."   # BUILD 必须等于 tag 号，否则 exit 1
    - node scripts/release-notes.mjs --tag "$CI_COMMIT_TAG" --platform gitlab \
        --repo-url "$CI_PROJECT_URL" --url "$CI_PAGES_URL" --out RELEASE_NOTES.md
    - node scripts/gitlab-release.mjs --tag "$CI_COMMIT_TAG" --project-id "$CI_PROJECT_ID" \
        --remote "$(git remote get-url origin)" --api "$CI_API_V4_URL" --notes-file RELEASE_NOTES.md
  artifacts: { paths: [RELEASE_NOTES.md], expire_in: 1 week }

pages:              # 构建并发布站点
  stage: deploy
  image: node:22-alpine
  script: [npm ci, npm run build, rm -rf public, mv dist public, test -f public/index.html]
  pages: true
  artifacts: { paths: [public], expire_in: 1 week }
```

## 二、为什么两个作业都只在 tag 上跑

- 本仓库是主仓库的**只读镜像**：日常 CI 与构建产物打包在主仓库侧完成，镜像侧再跑一遍没有意义。
- 站点发布要是跟着分支走，任何无关提交都会覆盖线上站点；主仓库的发布流水线（Release / Pages / 镜像）
  也统一以 tag 为触发点，两边口径一致才好排查。
- 作业级 `rules` 再写一遍同样的 tag 条件（与 `workflow` 双门控）：`workflow` 决定"建不建流水线"，
  作业级决定"轮不轮到它"，将来加手动入口时不会误跑。

## 三、Release 为什么走 REST API 而不是 `release:` 关键字

`release:` 关键字由 runner 注入的 `release-cli`（GitLab 20 起改 `glab`）执行，两条路在本环境都不通：

1. **二进制取不到**：`release-cli` 要从外网下载，实测下载源返回 403，作业直接 `release-cli: not found`。
   `apk add glab` 能装上（`glab 1.100.0`，顺带把 `git` 一起装好），但下一条仍会卡住。
2. **API 地址未必可达**：`release:` 与 `glab` 都只用 `CI_SERVER_URL` 访问 API。当实例的对外地址
   在作业容器里不可达时（对外地址指向宿主本机、而作业跑在容器网络里是典型情形），这一步必然连接被拒。

`scripts/gitlab-release.mjs` 因此改成直接调 REST API：

- **API 根地址**：优先从作业里真实的 `git remote get-url origin` 推导（runner 一定把它设成作业内可达的地址），
  推不出来（例如 remote 是 SSH 形式）再退回 `CI_API_V4_URL`；
- **鉴权**：`CI_JOB_TOKEN`（Releases API 接受 `JOB-TOKEN` 头，实测建/改都成功），不需要用户配 token；
- **幂等**：先 `GET /releases/<tag>`，200 走 `PUT`（更新说明），404 走 `POST`（新建）——重跑同一 tag 是"更新"不是报错。

## 四、门控与顺序

- `release` 排在 `deploy` **之前**：`src/version.js` 的 `BUILD` 与 tag 号不一致时 `release` 失败，
  后续 stage 不执行 —— 站点不会被发出去（与主仓库 `release.yml` 的版本核对同口径）。
- `release` 带 `interruptible: false`：说明生成/发布不能被新流水线打断。
- 作业都显式给 `timeout`（`release` 10 分钟 / `pages` 20 分钟）：项目级默认超时过长，卡住会白等。

## 五、两个实测陷阱

1. **`default:` 不接受 `variables`**（本实例 19.6.2）：写进去会 `config_error`（`default config contains unknown keys: variables`），
   作业一个都不建。全局变量要写**顶层** `variables:`。
2. **`node:22-alpine` 没有 git**：`npm ci` / `npm run build` 用不到它，但 release 作业要 `git log` / `git describe`。
   用镜像源自带安装：`sed -i "s|dl-cdn.alpinelinux.org|$ALPINE_MIRROR|g" /etc/apk/repositories` + `apk add --no-cache git`（实测数秒）。
3. `GIT_DEPTH: 0` 是必须的：默认浅克隆读不到"上一个 tag..当前 tag"的提交区间，说明会退化成全历史。

## 六、验证

跑批里的两道网：

- `tests/build64-gitlab-release.mjs`：`workflow` 与两个作业的 tag 门控、说明的 GitLab 形态（不列产物表 / `/-/compare/` 链接）、
  API 根地址推导、建/改两条路径、鉴权头、无本地环境标记；并钉住"不要改回 `release:` 关键字"。
- `tests/build57-polish.mjs` ⑥：`pages` 作业形状（`pages: true` / `npm ci` / `npm run build` / `mv dist public` / artifacts / timeout）
  + 本地环境禁词扫描。

改动 `.gitlab-ci.yml` 后的手工验证顺序：

1. 本地 `python3 -c "import yaml; yaml.safe_load(open('.gitlab-ci.yml'))"` 先过一遍 YAML；
2. `glab api -X POST projects/<id>/ci/lint -f content="$(cat .gitlab-ci.yml)"` 让实例自己校验（`default:` 这类坑只有实例知道）；
3. 真跑一次 tag 流水线：看 `release` 作业 trace 里的版本核对、说明开头、`Release 已创建/已更新`，再去 Releases 页核对标题与正文；
4. 同一 tag 再跑一次流水线，确认走的是"已更新"（幂等）。

## 七、不要做的事

- 不要写死站点域名/端口/主机；需要站点地址时用 GitLab 注入变量（`$CI_PAGES_URL`、`$CI_PROJECT_URL`、`$CI_API_V4_URL`）。
- 不要把运行环境（GitLab 实例地址、runner 名称、镜像仓库、内网域名/端口）写进 README、注释、文档或测试。
- 不要给本地仓库添加镜像仓库 remote：同步由镜像侧完成，推送仍只走主仓库。
- 不要与主仓库的 GitHub 流水线混用：GitHub 侧仍由 `.github/workflows/` 负责，二者互不影响。
- 不要依赖 runner cache（不同部署环境未必配置），依赖每次重装即可。
- 不要改回 `release:` 关键字（见 §三），也不要在 CI 里写死 token。
