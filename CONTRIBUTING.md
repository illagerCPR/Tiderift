# 贡献指南（CONTRIBUTING）

感谢你愿意为 **Tiderift（裂潮）** 出力。本文写清楚「怎么改、怎么验、怎么提交、怎么发版」——
其中**提交规范**是硬约束：Release note 由脚本按提交信息自动生成，写错标题就会在发布页上显示成乱码条目。

- 面向玩家的玩法说明见 [`README.md`](README.md) / [`README_en-US.md`](README_en-US.md)。
- 开发者环境、目录结构、架构概览与测试清单见 [`docs/development.md`](docs/development.md)。
- AI / 自动化协作者的详细工作指令与各子系统防回退细则见 [`AGENTS.md`](AGENTS.md)。

---

## 1. 可以先做的事

1. 读一遍 [`docs/development.md`](docs/development.md) 与对应子系统的 `docs/agent-notes/*.md`
   （每个主题都记着「为什么这么做」和「别改回去的理由」，改动前先看能省掉一次返工）。
2. 在 Issue 里说清楚要解决什么。**缺陷**请带上：游戏版本（主界面左下角 `Tiderift Beta Build X`）、
   复现步骤、期望与实际、是否联机、所用语言与浏览器。
3. 小改动（文档、翻译、明显的笔误）可以直接提 PR；涉及玩法、协议、存档格式或渲染管线的改动，
   请先开 Issue 对齐方向。

---

## 2. 环境与本地验证

```bash
npm install                    # 前端依赖（three / vite）
npm install --prefix server ws # 联机服务器依赖
```

| 命令 | 用途 |
|---|---|
| `./start.sh start` / `.\start.cmd start` | 起 Vite 开发服务器（<http://127.0.0.1:5173>） |
| `./start.sh server` / `.\start.cmd server` | 起联机服务器（`ws://0.0.0.0:3001/ws`） |
| `npm run build` | 生产构建（`dist/`） |
| `npm test` | 一键回归 = `./server/run-all-tests.sh`（需 bash，跑前 3001 端口须空闲） |
| `node --check <file>` | 单文件语法检查（没有 lint / typecheck，这是最低门槛） |

**提交前至少做到**：改动的每个 `.js` / `.mjs` 都过 `node --check`，跑一遍 `npm test`；
涉及画面的改动再手工看一次（浏览器 + 游戏内实际效果），不要只靠断言。

---

## 3. 代码约定

- 纯 vanilla JavaScript（ESM），无 TypeScript、无 JSX、无打包器自定义配置；**标识符用英文，不用拼音**。
- 注释与文档用中文；注释只写「为什么这么做 / 不能怎么改」，不写显而易见的「做了什么」。
- 每个文件首行保留一句话的中文职责说明（`// Game.js -- 游戏主类`）。
- 状态归属要明确：跨存档共享的子系统必须在 `Game.start()` 里显式重置，
  每次 `start()` 新建的子系统必须在 `Game._disposeWorld()` 里释放（见 `AGENTS.md`「存档切换时的状态清理」）。

### 三条最容易踩的红线

1. **新增方块 / 状态变体一律追加在 `src/blocks/BlockDefs.js` 末尾**——数字 ID 由注册顺序决定，
   在文件中部插入会让旧存档与联机账本里的方块整体错位。
2. **让方块可穿过不能改成 `solid: false`**，要用只作用于碰撞的 `passable`（`solid` 还驱动面剔除、AO、体素光与准星选取）。
3. **一口气改大量方块必须置 `world._batchBlockWrites`**，让写入走 `BLOCK_SET_BATCH` 合批，否则会打满联机限速。

---

## 4. 测试约定

- 两侧各只有**一份** runner 框架：`tests/harness.mjs`（纯 node 套件）与 `server/test-lib.mjs`（联机套件）。
  套件里禁止再写 runner 样板、禁止 `process.exit`（`tests/framework-guard.mjs` 会静态拦下）。
- 新增纯 node 套件 = 新建 `tests/<名字>.mjs` + import `./harness.mjs` + 在 `server/run-all-tests.sh`
  的 `PURE_NODE_SUITES` 数组加一行；新增联机套件 = `server/test-<名字>.mjs` + 在脚本的 server 侧清单加一项。
- 共享的环境模块（`tests/lib/*.mjs`）放子目录——`framework-guard` 单层扫描 `tests/` 顶层，放顶层会被当成套件。
- **回归网优先于人工点检**：能断言的行为写成断言；视觉类改动至少留一条「旧写法必须变红」的负控或源码绊线。
- 语言包改动必须让 `node tests/i18n-parity.mjs` 全绿（键集、占位符、动态键表三重校验）。

---

## 5. 提交规范（**硬约束**）

提交信息采用 [Conventional Commits](https://www.conventionalcommits.org/)，因为
`.github/workflows/release.yml` 会用 `scripts/release-notes.mjs` 从**两个 tag 之间的提交标题**生成 Release note。
解析规则很朴素，照着写就不会出问题。

### 5.1 格式

```
<type>(<scope>): <subject>
```

- `type` 必填、小写、来自下表；`scope` 可选（如 `feat(emote):`、`fix(render):`），多个用逗号分隔（`fix(ui,mobs):`）。
- `subject` 用中文一句话说清「改了什么」，不加句号、不超过 50 字左右；需要展开的内容写在正文。
- 破坏性变更在 `type` 后加 `!`（如 `feat(save)!:`），并在正文写一行 `BREAKING CHANGE: <说明>`。
- `type` 不在下表内的提交不会进 Release note 的正文分组（会落到「其他」），所以**不要自创 type**。

| type | 用途 | Release note 分组 |
|---|---|---|
| `feat` | 新功能、新内容、新子系统 | 新功能 |
| `fix` | 修缺陷（含回归、体验修复） | 修复 |
| `perf` | 性能优化（行为不变） | 性能 |
| `refactor` | 重构（行为不变） | 重构 |
| `docs` | 文档（README / docs / 注释性文档） | 文档 |
| `test` | 测试与回归网 | 测试 |
| `build` | 构建、依赖、镜像 | 构建 |
| `ci` | CI / 工作流 / 发布自动化 | 持续集成 |
| `chore` | 杂项（不含玩法与文档） | 其他 |
| `release` | 批次收尾（升版本 + 文档归档 + 发布准备） | 发布 |

### 5.2 正文

- 一段式要点列表足够：每条一行、以 `① ② ③` 或 `- ` 开头都没有限制，脚本只读标题。
- 涉及回归网、版本号、协议、存档的改动**必须写进正文**，方便发布时核对。
- 一个逻辑改动一个提交；不要把「功能 + 升版本 + 文档」以外的无关改动混进来。

### 5.3 例子

```
feat(emote): 表情动作系统（O 键窗口 / 六种预置 / 联机广播）

① Emotes.js 定义六种预置姿态与包络权重；HumanoidAnimator 增加最上层接管通道。
② O 键打开 EmoteScreen，点选后本地播放 + 冒泡提示 + 联机广播（纯新增消息，不升协议版本）。
③ 回归：新增 tests/build63-emote.mjs；i18n 11 语言补齐 8 键。
```

```
fix(render): B61 阴影只作用于受光面（修背光面横条纹 / 升 Build 61）
```

### 5.4 签名与身份

- 仓库要求 **GPG 签名提交与签名 tag**（`git commit -S` / `git tag -s`）。
- 提交邮箱必须使用 **GitHub 隐私邮箱**（`<id>+<user>@users.noreply.github.com`）；机构邮箱会被 GitHub 拒绝。
  未配置时用 `git -c user.name=... -c user.email=... commit -S` 临时传入，不要改全局配置。

---

## 6. 分支、PR 与评审

1. 从 `master` 切分支：`feat/<短名>`、`fix/<短名>`、`docs/<短名>`。
2. 一个 PR 只做一件事；PR 描述请填 [`.github/PULL_REQUEST_TEMPLATE.md`](.github/PULL_REQUEST_TEMPLATE.md)
   里的清单（改了什么 / 怎么验证 / 影响面 / 是否动存档与协议）。
3. 推送后 GitHub Actions 会跑 `ci.yml`：全量 `node --check` → `npm run build` → `./server/run-all-tests.sh`。
   **CI 全绿**是合并前提；本地跑批前确认 3001 端口空闲。
4. 合并策略为 squash 或 fast-forward 均可，但**进入 `master` 的每个提交标题都要符合第 5 节**——
   Release note 直接读 `master` 上的提交。

---

## 7. 版本号与发布流程

- 版本常量唯一来源是 [`src/version.js`](src/version.js)：`BUILD` 数字 + `VERSION_LABEL` 模板。
  **升级版本只改 `BUILD` 一个数字**，主界面与游戏内左下角自动跟随；任何地方都不得硬编码版本文本。
- 交付节奏：**一批功能 = 一个 Build = 一个 Release**。批次收尾提交里把 `BUILD` 加 1（提交标题用 `release:`）。
- 发布自动化（`.github/workflows/release.yml`，推 tag 触发）：

  ```bash
  git tag -s beta-build-<X> -m "Tiderift Beta Build <X>"
  git push origin master
  git push origin beta-build-<X>
  ```

  推送 tag 后工作流会自动：构建前端 → 打包 `dist`（`.tar.gz` + `.zip` + `SHA256SUMS.txt`）→
  按提交规范生成 Release note → 创建（或更新）GitHub Release 并附上产物。
  同一 tag 上也会触发 `deploy-pages.yml`（部署在线试玩）与 `docker.yml`（构建多架构镜像）。
  本地想先看生成结果：`node scripts/release-notes.mjs --tag beta-build-<X>`。
- **不要**手工在 GitHub 网页上创建 Release——那样不会附带构建产物，也不会重新生成 note；
  需要补发/重跑时直接重跑 `Release` 工作流，或在本地用 `gh release upload --clobber` 补传。
- **GitLab 镜像仓库**（`.gitlab-ci.yml`）也在同一个 tag 上跑：版本核对 → 生成 GitLab 形态的说明
  （`node scripts/release-notes.mjs --tag beta-build-<X> --platform gitlab`）→ 创建/更新 GitLab Release，
  并把客户端发布到 GitLab Pages。**镜像侧不打包产物**（产物只在主仓库的 Release 上），也不需要额外配置 token。
  分支提交不会触发任何作业。

---

## 8. 文档约定

- **README 面向玩家**：玩法、开服、部署、操作、已知限制。开发者细节（目录结构、架构、测试清单）一律进
  `docs/`，不要塞进 README。
- 中英文 README 成对维护：改一边就要改另一边（`README.md` ↔ `README_en-US.md`，顶部语言选项互相指向）。
- 新子系统的「为什么这么做 / 别改回去的理由」写进 `docs/agent-notes/<主题>.md`，
  批次级方案与已交付计划归档到 `docs/archives/`（只读留档，不再续写）。
- **仓库内任何文字都不得包含本地环境信息**（内网地址、镜像仓库、runner、端口拓扑等）。
  这类内容只属于本机笔记，不属于开源仓库。
- 文档里的命令、键位、数值（方块数、语言数、成就数）属于「会过时」的内容：
  改到相关功能时顺手核对一遍，**发布前**再检查一次。

---

## 9. 本地化（i18n）与书写方向

- 以简体中文原文作为键：代码里写 `t('中文原文')`，其它语言包提供译文；缺项自动回落中文。
- 新增一个界面文案 = **同时补齐 10 个语言包**（`src/i18n/locales/*.js`），
  然后跑 `node tests/i18n-parity.mjs`（键集对齐 + 占位符多重集 + 动态键表覆盖）。
- 动态路径（`t(table[key])`）的键表要在 `tests/i18n-parity.mjs` 的 dynamic 段登记，否则漏译查不出来。
- 新增语言需要四处同步：`src/i18n/index.js`（import + `LOCALES` + `PACKS`）、`src/i18n/name.js`（`LANG_IDX`）、
  `src/i18n/names.js`（扩列）、以及新的语言包文件。
- **书写方向**：阿拉伯语走 RTL，方向由 [`src/ui/direction.js`](src/ui/direction.js) 统一控制。
  - 贴边的常驻元素用 `anchorToSide(el, 'left' | 'right', offset)` 登记，**不要**再写死 `el.style.left`；
  - 顺序不能镜像的元素（快捷栏槽位、物品栏底行）用 `pinLtr(el)` 钉死；
  - 用户输入与聊天内容用 `autoDirection(el)` 交给浏览器做 bidi 判定。

---

## 10. 许可证

本项目以 **AGPL-3.0** 发布（见 [`LICENSE`](LICENSE)）。提交 PR 即表示你同意以同一许可证贡献这些代码；
请只提交你有权贡献的代码与素材，不要引入 Mojang 素材或来源不明的贴图/音频。
第三方依赖的许可见 [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md)。
