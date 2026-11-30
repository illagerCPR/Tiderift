# gitlab-pages.md —— GitLab Pages 流水线（`.gitlab-ci.yml`）备忘

> 改动 `.gitlab-ci.yml` 前必读。本文只描述仓库内的流水线本身；
> **不要在仓库任何文本里写运行环境细节**（站点域名、runner 地址、内网拓扑、端口映射等），
> 这类信息只留在运行环境侧，不进版本库。

## 一、作业形态（B57 起）

```yaml
pages:
  stage: deploy
  image: node:22-alpine
  timeout: 20 minutes
  variables: { NPM_CONFIG_REGISTRY: https://registry.npmmirror.com }
  script:
    - npm ci
    - npm run build
    - rm -rf public
    - mv dist public
    - test -f public/index.html
  pages: true
  artifacts: { paths: [public], expire_in: 1 week }
  rules:
    - if: $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH
```

- **作业名必须是 `pages`**，并声明 `pages: true`；只产出 artifacts 不声明 pages，GitLab 不会把它发布成站点。
- 产物目录默认只认 `public/`；Vite 产物在 `dist/`，所以构建后 `mv dist public`（也可用 GitLab 16.1+ 的
  `pages: { publish: dist }`，但改名写法对版本更宽容）。
- `npm ci` 使用仓库内 `package-lock.json`；锁文件未更新时 CI 会失败，这是有意的（依赖可复现）。
- 只在默认分支部署：镜像仓库拉取的分支提交不会覆盖线上站点。
- `timeout` 显式给 20 分钟：构建本身约 10~30 秒，超时只用来兜住异常卡住。

## 二、为什么能挂在子路径下

`vite.config.js` 的 `base` 是 `'./'`，构建产物里的脚本/样式/贴图引用都是相对路径；
GitLab Pages 的项目站通常挂在 `/<namespace>/<project>/` 子路径下，仍能正确加载。
**不要把 `base` 改回 `'/'`**——那会让 Pages 子路径下的资源全部 404。

## 三、不要做的事

- 不要写死站点域名/端口/主机；需要站点地址时用 GitLab 注入变量（如 `$CI_PAGES_URL`），或干脆不写。
- 不要把运行环境（GitLab 实例地址、runner 名称、镜像仓库、内网域名/端口）写进 README、注释、文档或测试。
- 不要给本地仓库添加镜像仓库 remote：同步由镜像侧完成，推送仍只走原仓库。
- 不要与 GitHub Pages 流水线混用：GitHub 侧仍由 `.github/workflows/` 负责，二者互不影响。
- 不要依赖 runner cache（不同部署环境未必配置），依赖每次重装即可。

## 四、验证

`tests/build57-polish.mjs` ⑥ 做两件事：
1. 检查 `pages` 作业形状（`pages: true` / `npm ci` / `npm run build` / `mv dist public` / artifacts / 默认分支 / timeout）；
2. 扫描本地环境禁词（域名、本机地址、发行版名、镜像网络名、容器编排路径等），任一出现即失败。

改了 `.gitlab-ci.yml` 之后先跑 `node tests/build57-polish.mjs`，再跑全量 `npm test`。
