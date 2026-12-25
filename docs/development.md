# Tiderift 开发文档

面向开发者的参考资料：环境与依赖、开发 / 生产命令、项目结构、架构概览、回归测试与 CI、发布与浏览器验证。

- 用户向内容（玩法、操作说明、联机开房与管理面板）见 [README.md](../README.md) / [README_en-US.md](../README_en-US.md)。
- 贡献流程、提交规范、代码/测试约定见 [CONTRIBUTING.md](../CONTRIBUTING.md)。
- 各子系统防回退细则见 `docs/agent-notes/`（按主题合并，见下方「文档索引」）；AI 协作者工作指令见 [AGENTS.md](../AGENTS.md)。

## 环境要求

- Node.js 18+（根与 `server/package.json` 的 `engines.node` 均为 `>=18`；开发与 CI 固定使用 `.nvmrc` 指定的 Node 26）。npm。
- bash：`start.sh` 与 `server/tests/run-all-tests.sh` 是 bash 脚本；Windows 原生 cmd/PowerShell 无 bash 时需在 Git Bash / WSL 执行（或 `bash server/tests/run-all-tests.sh`）。
- 浏览器验证工具：playwright-cli（可脚本化/读状态）与 agent-browser（可捕获指针锁、真实键鼠驱动 3D 世界）；二者都不是 CI 门槛，agent 驱动结果需人工复核。

## 安装依赖

```bash
npm install                      # 前端依赖（three / vite）
npm install --prefix server ws   # 联机服务器依赖
```

- 依赖审计：`npm audit --omit=dev`（根与 `server/`）应为 0 漏洞；`server/` 的生产依赖 `ws` 固定在已修复区间。根前端 devDependencies（Vite 5 / esbuild）的审计告警仅影响本机开发服务器（`server.host` 固定 127.0.0.1、不进生产镜像），升级 Vite 主版本需单独评估构建产物。

## 开发 / 生产命令

```bash
# Windows (PowerShell)
.\start.cmd start         # 启动 Vite 开发服务器（http://127.0.0.1:5173），后台常驻
.\start.cmd stop / restart / status
.\start.cmd server        # 启动联机服务器（ws://0.0.0.0:3001/ws）
.\start.cmd server-stop

# Linux / macOS
./start.sh start          # 同上（默认动作，可省略参数）；stop / restart / status
./start.sh server         # 启动联机服务器（缺 ws 依赖时自动在 server/ 下 npm install）
./start.sh server-stop

npm run build             # 生产构建（dist/）
npm run preview           # 预览构建产物
npm test                  # 一键回归（= ./server/tests/run-all-tests.sh，需 bash，跑前 3001 空闲）
node --check <file>       # 语法检查（唯一可自动化验证手段，无 lint / typecheck）
```

- 不走 `npm run dev`：`start.cmd`/`start.sh` 都直接后台拉起 `node node_modules/vite/bin/vite.js`（Linux 用 nohup，日志 `dev-out.log`/`dev-err.log`）。端口 5173 无响应先 `status`，必要时 `restart`。`start.* stop` 同时停 Vite 与 LAN 服务器。`vite.config.js` 的 `server.host` 固定 `127.0.0.1`（开发服务器只监听本机回环，不对外暴露；局域网联机请用 `npm run build` 后由 3001 房间服务器同源托管客户端，见 README）。
- 修改后必须对每个改动文件 `node --check`，再跑 `npm test`（清状态→起服→跑全部套件→停服；CI 同款入口）；视觉/交互类改动用浏览器手测确认。完整命令/提交/测试纪律以 [CONTRIBUTING.md](../CONTRIBUTING.md) 与 [AGENTS.md](../AGENTS.md) 为准。

## 项目结构

```text
Tiderift/
├── index.html            # HTML 入口（页面骨架与样式）
├── vite.config.js        # Vite 配置（base: './'，dev server 127.0.0.1:5173）
├── package.json          # 前端依赖与 scripts（dev / build / preview / test）
├── res/                  # Logo、主菜单全景图、favicon 与默认皮肤素材
├── src/
│   ├── main.js           # 入口：Game + MenuScreen + NetworkManager
│   ├── version.js        # 版本常量（BUILD / VERSION_LABEL，主界面与 HUD 左下角引用）
│   ├── i18n/             # 本地化（t 翻译核心、11 语言包、方块/物品/怪物名称表）
│   ├── content/          # 额外内容（ExtraContent.js、industry/、magic/ 定义表）
│   ├── player/           # Game（中枢/门面）、Player、Controls、Physics、Inventory、Raycast
│   │                     # 域模块：InteractionController、Summoning、GlideWind、Endgame、
│   │                     # Projectiles、Beacon、Placement、PortalSystem、AetherFinale、
│   │                     # TntSystem、SoulView、IndustrySystem、MagicSystem、ProgressSystem 等
│   ├── world/            # 地形生成（SimplexNoise）、生物群系、结构（structures/）、维度（dimensions/）
│   ├── blocks/ items/    # 方块/物品定义 + SVG 纹理
│   ├── core/             # World、Chunk、RedstoneSystem、Crafting、SaveSystem、LightEngine、
│   │                     # Registry、FluidSim、ModifiedBlocks、Blueprints、Ruins、Journal、
│   │                     # Waymarks、RaceTracks/RaceRun、Phenomena、ProgressState 等
│   ├── render/           # Renderer、ChunkMesh、Sky/SkyGradient、SVGTextures、BlockIcon、
│   │                     # particles/后处理/PlanarReflection/SunShadow/FirstPersonHand/RemoteHotbarSprite 等
│   ├── entity/           # Mob、MobManager、Boss AI（DragonAI/WitherAI/StormColossusAI）、
│   │   └── anim/         # HumanoidAnimator、MobRig/MobAnimator、YawTurn、DeathPose、Emotes
│   ├── audio/            # AudioEngine（WebAudio 程序化合成音效/BGM/怪物语音）
│   ├── workers/          # 地形生成 / 网格构建 Worker
│   ├── ui/               # MenuScreen、HUD、Hotbar、InventoryScreen、ChatBox、BeaconScreen、
│   │                     # GuideScreen、EmoteScreen、PlayerListScreen、direction.js 等
│   └── net/              # NetworkManager、netMessage、netStats、playerColor、lanStatus
├── server/               # 局域网房间服务器（Node + ws）
│   ├── index.mjs         # 入口（http 管理面板 + WS /ws，多房间 + /api）
│   ├── room.js           # 房间：玩家、方块/容器/熔炉/工业/魔法/遗迹等账本、路由、恢复
│   ├── store.js          # 世界落盘 + 快照备份（server/world/<房间名>.json）
│   ├── config.js         # 配置（默认值 + 校验 + server/config.json）
│   ├── ratelimit.js      # 令牌桶限速（热生效）
│   ├── flow.js / furnace.js / industry.js / magic.js / stats.js / protocol.js
│   ├── admin.html        # 管理面板（房间/玩家/配置/白名单/账号/统计/备份/遗迹）
│   ├── client-sim.mjs    # 双端验证模拟客户端（不进运行镜像）
│   └── tests/            # server 侧测试（全部测试代码集中于此）
│       ├── test-*.mjs    # 各回归套件（清单以 run-all-tests.sh 为准）
│       ├── test-lib.mjs  # server 侧唯一 runner 框架
│       ├── lib/server-paths.mjs # 共享路径定位（SERVER_DIR/WORLD_DIR/CONFIG_PATH）
│       └── run-all-tests.sh # 一键跑批（CI 同款入口）
├── tests/                # 纯 node 领域套件（10）+ 独立元/行为套件（6）+ harness.mjs + lib/{game-env,isolate}.mjs
├── docs/                 # 开发者文档（见下）
├── scripts/              # release-notes.mjs、gitlab-release.mjs
├── .github/workflows/    # ci.yml、release.yml、deploy-pages.yml、docker.yml
├── CONTRIBUTING.md / README.md / README_en-US.md / AGENTS.md
├── Dockerfile / docker-compose.yml / .dockerignore
├── start.cmd / start.sh / .nvmrc
```

## 文档索引

| 文件 | 内容 |
|---|---|
| [development.md](development.md) | 本文档（环境/命令/结构/测试/CI/发布） |
| [worldview.md](worldview.md) | 世界观总纲「一潮三分」、术语与边界 |
| [TODO.md](TODO.md) | 未交付提案暂存（已交付条目归档摘要） |
| [bug.md](bug.md) | 历史缺陷记录与修复要点（CW 编号） |
| [agent-notes/world.md](agent-notes/world.md) | 世界生成/结构/群系/维度/传送门/流体/世界账本 |
| [agent-notes/rendering-animation.md](agent-notes/rendering-animation.md) | 渲染/光照/材质/网格/皮肤/动作与表情 |
| [agent-notes/gameplay.md](agent-notes/gameplay.md) | 生存/物品/门床/TNT/移动蹲伏/怪物与战斗/滑翔 |
| [agent-notes/progression.md](agent-notes/progression.md) | 教程成就/游记/航标/竞速/蓝图/遗迹/潮候 |
| [agent-notes/ui.md](agent-notes/ui.md) | 菜单/设置/容器界面/输入门控/鼠标交互域/音频/Worker/i18n/RTL/调试屏/存档导入导出 |
| [agent-notes/extra-content.md](agent-notes/extra-content.md) | 工业/魔法额外内容（Build 51–56） |
| [agent-notes/multiplayer.md](agent-notes/multiplayer.md) | 联机架构、协议、服务器能力与防回退 |
| [agent-notes/infrastructure.md](agent-notes/infrastructure.md) | Docker、GitHub/GitLab 流水线与发布自动化 |
| [archives/](archives/) | 只读归档：叙事设计、额外内容设计、历史实施档案 |

## 架构概览

- **确定性世界生成**：地形由 `TerrainGenerator(seed)` 用 SimplexNoise + LCG 伪随机生成（全流程无 `Math.random`）；同 seed 各端生成一致是联机基础。地形生成与网格构建下沉 Worker 线程，主线程按预算分帧。
- **单一方块写入入口**：`World.setBlock` 是唯一方块修改入口（挖掘/放置/TNT 爆炸/活塞/流体/解谜等），联机经它上报并带 `_applyingRemote` 防回环；同时驱动体素光增量、modifiedBlocks 账本与网格标脏。
- **体素光照**：`LightEngine` 双通道（天光/方块光 0-15）BFS 传播 + setBlock 增量更新；网格顶点携带平滑光照/AO，昼夜只改共享 shader uniform；光照纯客户端视觉，不进存档与协议。
- **存档**：localStorage 多槽位（`project-mc-save-N`）存 `seed + modifiedBlocks 增量 + 玩家状态 + 红石 + 时间 + 进度/游记/额外内容等`；支持 `.tidersave` 导出导入；联机世界由服务器落盘，玩家档案按房间独立持久化。
- **联机模型**：thin-host——Node 服务器做房间管理、方块/容器/熔炉/掉落/工业/魔法等账本、玩家中继、昼夜权威与固定节拍权威物品流（漏斗/熔炉/工业）；客户端各自生成世界、自跑物理，只同步外部可见状态。
- 更细的架构不变量与防回退见 [AGENTS.md](../AGENTS.md) 与各 agent-notes。

## 回归测试与 CI

- **唯一跑批入口**：`npm test` / `./server/tests/run-all-tests.sh`（`tests/` 纯 node 套件 → `server/tests/` 纯 node 套件 `SERVER_PURE_SUITES` → 清状态 → 起服 → 联机套件 `SERVER_LIVE_SUITES` → 停服；任一失败退出 1；跑前须 3001 空闲；脚本前后清理测试世界/鉴权账号；**套件清单与计数以脚本输出为准**，文档不维护数字）。
- **runner 唯一化**：`tests/harness.mjs`（`assert(name,cond,extra)` 累积、`ok(cond,msg)` fail-fast 默认静默、`configure({verbose:true})`、`finish(label)`）与 `server/tests/test-lib.mjs`（`configure({style})`、socket 关闭态用 `finish({natural:true})` 走 process.exitCode）；套件禁止自写 runner 样板与 `process.exit`，`tests/framework-guard.mjs` 静态拦截并按单层扫描 `tests/` 与 `server/tests/` 顶层（共享模块放 `tests/lib/` 或 `server/tests/lib/`，如 `game-env.mjs` / `isolate.mjs` / `server-paths.mjs` / `ws-track.mjs`）。
- **tests/ 组织**：顶层按主题合并为 10 个领域套件（`worldgen` / `endgame` / `rendering` / `player-animation` / `player-world` / `content` / `gameplay-systems` / `extra-content` / `ui` / `net-tooling`），另保留 6 个独立/元套件（`framework-guard` / `version-pin` / `i18n-parity` / `leak-guards` / `game-behavior` / `ui-audio-smoke`）；合并套件内部每段包在 `isolated()`（`tests/lib/isolate.mjs`）中还原 `globalThis` 改动。
- **server/tests/ 组织**：与 tests/ 同构——纯 node 套件 `store`（落盘/配置/文件名单射）与 `room-ledgers`（蓝图/游记/航标/赛道/遗迹），联机套件 `net-lifecycle`（协议/房间生命周期/玩家同步） / `admin-security`（管理面板/备份/限速/安全加固） / `gameplay-sync`（漏斗/熔炉/容器/箭矢/表情/统计与队伍） / `extra-content`（工业/魔法/组合矩阵）；每段包在 `isolated()` 中，联机段末 `closeTrackedSockets()`（`server/tests/lib/ws-track.mjs`）关闭本段连接并等服务器处理 close，等价旧「每套件一进程」的退出清理；每段以旧套件名注释（`// ── test-mp ──`）分段，旧断言与分段汇总原样保留。
- **新增断言/套件**：优先把断言追加到对应主题套件的分节（`// ── <case> ──`，需要隔离的段落包在 `isolated()`），不要再为每个批次新建碎片文件；只有全新子系统或需要独立进程隔离时才新建 `tests/<名>.mjs`（或 `server/tests/<主题>.mjs`）→ import 本侧框架 → 在 `server/tests/run-all-tests.sh` 的 `PURE_NODE_SUITES`（tests 侧）/ `SERVER_PURE_SUITES`（server 纯 node）/ `SERVER_LIVE_SUITES`（server 联机）对应数组加一项。**只有这些注册点**。
- **套件覆盖**：server 侧 6 个合并套件（`store` / `room-ledgers` 纯 node；`net-lifecycle` / `admin-security` / `gameplay-sync` / `extra-content` 联机，纯 node 与联机套件在脚本里分数组，各段覆盖旧 `test-mp/store/admin/stage5/6/10/11/dim/t5/idea2/emote/profile/idea4/skinlog/hardening-*/flow/furnace/industry/magic/ruin/waymark/race/blueprint/journal/extra-*`）；tests 侧（地形/结构/群系/洞穴/维度/loot/传送门/流体/蓝图/技能/动画/UI/存档转移/房间回放/i18n-parity/leak-guards/version-pin/net-message-guard/game-behavior 等）。server 侧 `store`、`room-ledgers` 为纯 node 不需服务器；**联机**套件对 live 服务器非幂等，重复跑批前清 `server/world/` 与 `server/config.json`（脚本已处理）。
- **CI（`.github/workflows/ci.yml`）**：push master / PR / 手动，在 `.nvmrc` Node 上 npm ci（前端与 server）→ 对 `src/`、`server/`、`tests/` 全量 `node --check` → `npm run build` → `./server/tests/run-all-tests.sh`；不写死套件/断言数量。agent 驱动冒烟不进 CI。

## 发布（tag 驱动）

版本常量唯一来源是 [src/version.js](../src/version.js)（`BUILD` + `VERSION_LABEL`）；**升级版本只改 `BUILD`**。提交规范见 [CONTRIBUTING.md](../CONTRIBUTING.md)（**所有提交信息使用英文**）。

```bash
git tag -s beta-build-<X> -m "Tiderift Beta Build <X>"
git push origin master beta-build-<X>
```

- 推 tag 触发 `.github/workflows/release.yml`：构建 → 打包 `dist`（`.tar.gz` + `.zip` + `SHA256SUMS.txt`）→ `scripts/release-notes.mjs` 按 Conventional Commits 生成说明 → 创建/更新 GitHub Release。`release.yml` 硬校验 `BUILD` = tag 号，不一致失败；**不要手工 `gh release create`**。
- 同一 tag 还触发 `deploy-pages.yml`（在线试玩）与 `docker.yml`（多架构镜像）；三条流水线统一以 **tag push** 为触发点（不要用 `release: published`，GITHUB_TOKEN 防递归）。GitLab 镜像流水线（`.gitlab-ci.yml`）同样 tag 触发：版本核对 → GitLab 形态说明 → `scripts/gitlab-release.mjs` REST API 建/改 Release（不附产物）+ Pages 部署。分支提交零作业。细节见 [agent-notes/infrastructure.md](agent-notes/infrastructure.md)。
- 本地预览发布说明：`node scripts/release-notes.mjs --tag beta-build-<X> --to HEAD`（GitLab 格式加 `--platform gitlab`）。
- 打 tag 前必须核对会过时的文档：README 中英两版的键位/功能/限制/语言与 RTL 说明、本文命令与发布流程、AGENTS.md 版本号与触发口径、`docs/agent-notes/` 索引。
- **GitLab 镜像侧不打包产物**；生产环境（Docker/HTTPS 反代）见 infrastructure。

## 浏览器验证工具

- **playwright-cli**：可打开页面、eval 读/改游戏状态、截图查看；但**无 pointer lock 能力**——ESC 暂停/死亡屏等只能 eval 直调 `pauseMenu.show()`/`deathScreen.show()` 验证。PNG 截图可直接用 read_image 查看。Windows 下用 `& "$env:APPDATA\npm\playwright-cli.cmd" ...`，Linux/macOS 直接 `playwright-cli`；eval 字符串注意 PowerShell 吃引号（写临时文件或 `String.fromCharCode` 拼接）。
- **agent-browser**（实测 0.35.2，全局安装）：能捕获指针锁并用真实键鼠移动/转向/挖/放/聊天，适合单机与联机真实交互冒烟；DOM 用快照 + `@eN` 语义引用，HUD DOM 桥接实时 3D 状态（坐标/群系/时间/准星方块）。
  - 用法要点：会话隔离 `AGENT_BROWSER_SESSION=<name>`（联机 host/join 必须不同命名会话；PowerShell 每次新进程需内联设置）；`click 'canvas[data-engine]'` 抓指针锁（裸 canvas 命中多个 strict mode）；移动 `press w`（单次位移很小，连续按），转向 `mouse move <dx> <dy>`；挖/放 `mouse down left/right` + 延迟 + up（headless 下间隔需 >1 帧周期）；**不要用 eval 改 player.pitch/yaw 瞄准**（不同步相机，射线指偏；用真实 mouse move）；在自己脚下放方块被重叠检查拒绝属设计；联机先起服务再开会话；测试房间会落盘 `server/world/<房间名>.json`，用一次性房间名或测后删除。
  - eval 用法：传**表达式** `"(...)"`；DOM 截图对持续渲染的 WebGL 会冻结旧帧，用 `renderer.render()` + `canvas.toDataURL()` 同任务取帧；Chrome 后台 rAF/定时器节流，逻辑验证用 `game.paused=true` 或手动 `game.update(dt)`。
  - 平台注意（Windows PowerShell）：`$env:AGENT_BROWSER_SESSION` 不跨调用保留；`@eN` 引号包裹；`eval` 表达式语法；Linux/macOS 用内联前缀。
- **边界**：agent 驱动不可重复、产出需人工复核，不替代 `npm test` 确定性回归，也不进 CI；旧评估结论（指针锁打通、联机全链路实测）已并入本节的用法约定。
