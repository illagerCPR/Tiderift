# Tiderift Beta Build 58 · 教程与成就系统 + 创造栏间距修复 实施计划

> 状态：**已交付（Build 58，2026-12-01）**；交付记录见文末 §十一，本文件转只读留档。
> 上游：用户 2026-12-01 直接指派三项（教程 / 成就 / 创造栏固定高度行距），一个 Build = 一个 Release。
> 版本：`src/version.js` 的 `BUILD` 57 → 58（收尾轮统一改，界面文本自动跟随）。

## 一、范围

| 编号 | 内容 | 轮次 | 归属 |
|---|---|---|---|
| T1 | 教程系统：渐进式解锁章节、不解读世界观、额外内容启用时追加指引章 | R1 | 基础（章节级可按内容 ID 归属） |
| A1 | 成就系统：达成横幅 + 音效、额外内容启用时出现对应成就 | R2 | 同上 |
| F1 | 创造模式物品栏固定高度下行间间隙过大（无滚动条时） | R3 | 界面 |
| Z | 收尾：README / agent-notes / BUILD=58 / 跑批 / push / CI / Release / 线上核验 | R4 | — |

三项合一个 Build（用户指令「最后发布 Build 58」）。R1–R3 各自独立提交，R4 收尾提交内升版本并发布。

## 二、现状核查（2026-12-01 实测）

1. **无既有实现**：`grep -i "tutorial|achievement" src/ server/ tests/` 零命中，本批为全新系统，不存在需要复用的旧代码。
2. **键位 H 空闲**：已占用 E/C/J/N/B/G/R/U/A/Q/P/Tab/ESC/F3/F5/F6。教程/成就界面取 **H**（Help/手册）+ 暂停菜单按钮。
3. **创造栏行距根因已定量**：B57 把创造面板固定为 505px、网格固定 320px；网格是 `display:grid` + `grid-template-columns: repeat(9, 44px)` + `gap:2px`，**未设 `align-content`**。CSS Grid 的 `align-content` 初值为 `normal`（等同 `stretch`），当内容不足一屏时把剩余的 168px 均摊进 auto 行轨道 → 行距被撑大。
   实测（DSH 内置浏览器 data-URL 复现同款样式，3 行 × 27 格）：**行距 104.66px**（期望 44+2=46）；加 `align-content:start` 后 **46.00px**；90 格（有滚动条）且同样加 `align-content:start` 仍是 **46.00px**。
4. **持久化单点**：存档由 `SaveSystem.save` 组装 → `normalizeSaveData`（localStorage 读档与导入共用的唯一迁移入口）；导入净化在 `SaveTransfer.sanitizeSaveData` 用**显式白名单重建**——新增字段不接进去会"透传但未净化"。
5. **换维会重建世界**：`Game.start` 被换维复用，`_composeSwitchLoadData()` 逐个透传跨维状态（journal/waymarks/ruins/races/blueprints…）。**新进度必须在这里加一行**，否则下界/末地/天域往返一次就清零。
6. **LAN 不落盘**：联机 `game.start(..., loadData=null, slot=0)`，不写单机存档；本批进度在联机中为**会话级**（不做协议同步，见红线 R5）。
7. **i18n 硬约束**：10 个语言包 + `tests/i18n-parity` 的「静态 `t('…')` ∪ 动态键表 ⊆ 每包键集」审计；章节/成就文本是动态键（`t(def.title)`），必须导出文本键表并在该套件的动态键表登记，否则翻译静默回落中文。
8. **事件钩子现成**：挖掘两处（`InteractionController` 创造瞬破 / 生存挖穿）、合成输出（`InventoryScreen.bindOutputSlot`）、熔炉取料（`FurnaceScreen` 输出槽）、交易（`TradeScreen` 交易按钮）、怪物死亡（`MobManager` 死亡链 `!mob.remoteDeath` 分支，击杀端唯一）、施法（`MagicSystem.castHeld` 成功分支）、调谐（仪台右键）、机器交互（`IndustrySystem.interact`）、方块放置（`InteractionController` 放置分支）、维度（轮询 `world.dimension`）。
9. **UI 生命周期惯例**：新建型子系统在 `Game.start` 创建、`_disposeWorld` 释放；打开时 `controls.enabled=false` + 退指针锁 + 进 `_anyInputBlockingUI()` 清单；ESC/E 关合。

## 三、关键取舍（决策项）

> 下列为**默认取值**，已随本轮计划请用户拍板；**2026-12-01 用户全部确认（D1/D2/D3 均取默认）**。

| 编号 | 取舍 | 默认 | 备选 |
|---|---|---|---|
| D1 | 教程/成就进度归属 | **按存档独立**（存 `save.progress`，随存档导出/导入；联机会话级） | 全局共享（跨存档，localStorage 单键） |
| D2 | 未解锁条目可见性 | **显示「???」+ 一行解锁提示**（教会玩家往哪走） | 完全隐藏（只看到已解锁） |
| D3 | 界面入口 | **H 键 + 暂停菜单「手册」按钮**（教程 / 成就两个页签） | 仅暂停菜单 |
| D4 | 教程文本口径 | 只写**怎么做**（操作、配方、门槛、注意点）；**不写**世界由来、势力、纪年、碑文解读 | — （用户硬口径） |

## 四、T1 · 教程系统（R1）

### 4.1 模块划分

| 层 | 文件 | 职责 |
|---|---|---|
| 纯数据/判定 | `src/core/Tutorial.js` | 章节表（id / 归属 / 标题 / 正文行 / 解锁条件 / 解锁提示）、条件求值、文本键表导出 |
| 纯状态 | `src/core/ProgressState.js` | 进度对象：计数器 + 已解锁集合 + 标记；`normalize`/`serialize`/`bump`（node 可测，无 DOM） |
| 域驱动 | `src/player/ProgressSystem.js` | 事件入口（挖/合/烧/交易/击杀/施法/交互/放置）、快照组装、节流轮询（维度、背包类条件）、解锁派发 |
| 界面 | `src/ui/GuideScreen.js` | 手册面板：页签「教程 / 成就」，左章节列表 + 右正文；成就页 R2 落地 |

### 4.2 章节表（基础 9 章 + 额外内容 2 章）

| # | id | 标题 | 解锁条件 | 归属 |
|---|---|---|---|---|
| 1 | `basics` | 基础操作 | 创建世界即解锁 | 基础 |
| 2 | `wood` | 木材与工作台 | 破坏过 1 个原木 | 基础 |
| 3 | `tools` | 工具与石料 | 合成过 `wood_pickaxe` | 基础 |
| 4 | `stone` | 石头、煤炭与火把 | 合成过 `stone_pickaxe` | 基础 |
| 5 | `furnace` | 熔炉与铁 | 合成过 `furnace` | 基础 |
| 6 | `night` | 夜晚、饥饿与氧气 | 合成过 `white_bed` | 基础 |
| 7 | `village` | 村庄与交易 | 完成过 1 次村民交易 | 基础 |
| 8 | `nether` | 下界 | 到达下界 | 基础 |
| 9 | `end` | 末地 | 到达末地 | 基础 |
| 10 | `aether` | 天域 | 到达天域 | 基础 |
| 11 | `industry` | 潮工入门 | 世界启用工业（开局即解锁） | `['industry']` |
| 12 | `magic` | 回响入门 | 世界启用魔法（开局即解锁） | `['magic']` |

- 每章 = 标题 + 3 行正文 + 1 行解锁提示（供未解锁时显示）。全部文本进 10 语言包。
- 解锁是**单向一次性**：首次满足即入 `unlocked`，不撤销；解锁瞬间弹轻提示（无音效或极轻一记），开局批量解锁**静默**。
- 额外内容关闭的世界：相关章节既不显示也不判定（fail-closed，未知内容 ID 永不满足，沿用 `ExtraContent.isContentEnabled` 口径）。

### 4.3 进度与持久化

- 存档新增 `progress` 字段：`{ v: 1, stats: {...}, achievements: [...], tutorial: [...], dims: {nether,end,aether} }`。
- `SaveSystem.save` 写入；`normalizeSaveData` 调 `normalizeProgress`（未知 id 丢弃、计数钳非负整数、缺字段回落空）；`SaveTransfer.sanitizeSaveData` 显式净化（计入 `dropped`）。
- `_composeSwitchLoadData()` 透传 `progress`（换维不丢）。
- 联机会话级：`Game.start` 无 `loadData` 时从空进度开始；不新增任何协议消息。

### 4.4 界面与接线

- `src/ui/GuideScreen.js`：720px 面板（沿用 ExtraContentScreen 的深色石质风格），页签条 + 左列表（180px）+ 右正文；未解锁条目按 D2 显示「???」与提示。
- 入口：`Game.setupKeyBindings` 的 `KeyH`（门控同 N/B/G：暂停、观战、死亡、聊天输入、命令面板、其它阻断界面一律不开；再按合上）；`PauseMenu` 增「手册」按钮（关闭后回到暂停菜单）。
- `_anyInputBlockingUI()` 加入 `guideScreen.visible`；`_disposeWorld` 释放；ESC 关闭分支补一条。
- 开局首次进入世界：教程已在 `basics`，弹一次「按 H 打开手册」提示（仅新档首次，记 `progress.hintShown`，不重复）。

## 五、A1 · 成就系统（R2）

### 5.1 模块划分

| 层 | 文件 | 职责 |
|---|---|---|
| 纯数据/判定 | `src/core/Achievements.js` | 成就表（id / 归属 / 名称 / 说明 / 条件）、求值、文本键表导出 |
| 纯队列 | `src/core/NoticeQueue.js` | 横幅队列：push / tick(dt) / 当前显示项与进度（node 可测，帧率无关） |
| 界面 | `src/ui/NoticeBanner.js` | 右上角横幅：滑入、停留、滑出；成就=金色、教程=青蓝 |
| 音效 | `src/audio/AudioEngine.js` | 新增 `achievement()`（上行三音 + 高次噪片）与 `chapterUnlocked()`（两声轻响） |
| 界面 | `src/ui/GuideScreen.js` | 追加「成就」页签（已解锁列出，未解锁按 D2 显示「???」） |

### 5.2 成就表（基础 14 + 额外内容 5）

| # | id | 名称 | 条件 | 归属 |
|---|---|---|---|---|
| 1 | `first_steps` | 初次动手 | 破坏任意方块 1 个 | 基础 |
| 2 | `timber` | 第一根原木 | 破坏原木 1 个 | 基础 |
| 3 | `workbench` | 一张工作台 | 合成 `crafting_table` | 基础 |
| 4 | `stone_age` | 石器时代 | 合成 `stone_pickaxe` | 基础 |
| 5 | `furnace_lit` | 炉火 | 合成 `furnace` | 基础 |
| 6 | `iron_age` | 铁器时代 | 烧出 `iron_ingot` | 基础 |
| 7 | `diamond` | 钻石！ | 挖到 `diamond_ore` / `deepslate_diamond_ore` | 基础 |
| 8 | `sound_sleep` | 安眠 | 合成 `white_bed` | 基础 |
| 9 | `barter` | 以物易物 | 完成 1 次村民交易 | 基础 |
| 10 | `into_ember` | 踏入烬火 | 到达下界 | 基础 |
| 11 | `beyond_tide` | 抵达彼岸 | 到达末地 | 基础 |
| 12 | `dragon_slayer` | 屠龙者 | `world.dragonDefeated` | 基础 |
| 13 | `sky_dweller` | 登上天海 | 到达天域 | 基础 |
| 14 | `tide_listener` | 听潮人 | 完成终局仪式（`world.finaleDone`） | 基础 |
| 15 | `tidework` | 潮工开工 | 放置工业机器 1 台 | `['industry']` |
| 16 | `tideflow` | 传动不息 | 与机器交互（投料/取料）1 次 | `['industry']` |
| 17 | `first_spell` | 第一次施法 | 成功施法 1 次 | `['magic']` |
| 18 | `resonant` | 与潮调谐 | 仪台调谐获得回响 1 次 | `['magic']` |
| 19 | `overload` | 风压超载 | 施展 `gale_overload` | `['industry','magic']` |

- 额外内容关闭时：相关成就不显示、不判定（与章节同口径）。
- 达成时：右上角横幅（成就名 + 说明）+ `audio.achievement()`；同一帧多个达成按队列逐个播放（每个 3.2s）。
- 成就为**一次性**，不设 0/1 隐藏分；无存档字段之外的数据。

### 5.3 事件接线（每处一行，全部是「成功路径」）

`InteractionController`（挖穿后 / 放置后）、`InventoryScreen.bindOutputSlot`（取走合成结果）、`FurnaceScreen`（取走烧炼产物）、`TradeScreen`（交易成立）、`MobManager`（击杀端死亡链）、`MagicSystem.castHeld`（施法成功）、`MagicSystem` 调谐、`IndustrySystem.interact`。

## 六、F1 · 创造栏固定高度行距修复（R3）

- `InventoryScreen.renderCreative()` 网格样式加 **`align-content: start`**（根因修法）+ **`scrollbar-gutter: stable`**（有无滚动条时面板宽度一致，切页签不再横跳）。
- 保留 B57 的固定高度常量与断言（505 / 320）不变。
- 回归：`tests/build58-guide-achievements.mjs` 的 F1 段做源码绊线（断言两条样式存在、且不再有「网格缺 align-content」的写法）；浏览器用 system Chrome + playwright 实测：创造模式三行分类与满屏分类各量一次行距（期望 46px）与面板宽度（期望一致），截图留档。
- 顺带核验生存页签（`renderSurvival`）不受影响（面板高度清空逻辑不变）。

## 七、红线（违反即打回）

- **R1 教程不解读世界观**：章节/成就文本只写操作与机制；不得出现世界由来、纪年、势力、碑文解读。回归网用禁用词绊线（`裂潮`/`原初`/`一潮三分`/`誓约`/`候潮`/`潮冢`/`拾遗者`/`纪元`/`末潮`）直接扫文本表。
- **R2 不改存档结构语义**：只**新增** `progress` 字段；`version` 不升；旧档缺字段 = 空进度（不丢任何旧内容）；未知 id 丢弃而不是报错。
- **R3 不做协议同步**：成就/教程是本地展示层，**不进** `player_state`、不进房间快照、不升 `PROTOCOL_VERSION`；联机会话级，换房/重进从头（在文档与 README 的 LAN 限制里说明）。
- **R4 不做内容/地形/光照改动**：不新增方块、物品、结构、配方；不影响确定性夹具与既有回归。
- **R5 额外内容闸口 fail-closed**：关闭模块的章节/成就不显示、不判定；未知内容 ID 永不满足（复用 `ExtraContent`，不自造第二套开关）。
- **R6 一次性判定**：解锁只在「首次满足」时触发一次；同一帧多达成排队，不丢横幅。
- **R7 UI 门控**：手册打开时 `controls.enabled=false`、指针锁释放、`_anyInputBlockingUI()` 为真；关闭恢复；回菜单不残留 DOM。
- **R8 版本纪律**：只改 `src/version.js` 的 `BUILD`；界面文本引用常量。

## 八、分轮与提交

| 轮 | 内容 | 提交 | 版本 |
|---|---|---|---|
| R1 | 教程核心 + 手册界面（教程页）+ H/暂停入口 + 存档/换维接续 + 语言包 + 测试 | 独立提交 | 保持 57 |
| R2 | 成就核心 + 横幅/音效 + 成就页 + 额外内容成就 + 事件接线 + 语言包 + 测试 | 独立提交 | 保持 57 |
| R3 | 创造栏行距修复 + 绊线 + 浏览器实测留档 | 独立提交 | 保持 57 |
| R4 | README / `docs/agent-notes/progress.md` / 本文件交付记录 / BUILD=58 / `npm test` / push / CI / Release / 线上核验 | 收尾提交 | **58** |

## 九、验收口径

1. 改动文件逐个 `node --check`；`npm test` 全绿（含新增套件 `build58-tutorial` / `build58-achievements` / `build58-inventory-gap` 与 `i18n-parity`）。
2. 浏览器手测（system Chrome + playwright-cli）：新档 → 砍树/合成 → 章节解锁提示与手册内容、成就横幅 + 音效、额外内容开/关两套世界的章节与成就差异、创造栏行距与面板宽度、H 键与 ESC、暂停菜单入口、换维往返后进度保留、存读后进度保留。
3. CI 绿（`ci.yml`）→ `git tag -s beta-build-58` → `gh release create beta-build-58` → `deploy-pages.yml` 部署成功 → 抓线上首页 bundle 核验 `BUILD=58`。
4. 交付记忆：更新项目记忆（Build 57 → 58 进展、新增红线要点）。

## 十、后续（本批不做）

- 联机成就同步（需新协议面与反作弊口径，单独立项）。
- 教程的「已读/未读」与引导箭头（本批只做解锁与阅读）。
- 成就统计页/分数（本批不做分数体系）。

## 十一、交付记录（2026-12-01）

- 状态：**已交付**，发布 `beta-build-58`；`src/version.js` 的 `BUILD` 57 → 58。
- 提交：
  - `c28534d` R1 教程系统（core/Tutorial + ProgressState + ProgressSystem + GuideScreen + NoticeBanner/NoticeQueue + 存档 progress 字段 + 三处事件钩子 + 10 语言包 70 键）
  - `181f9b3` R2 成就系统（core/Achievements 19 项 + 金色横幅 + `audio.achievement()` + 手册成就页 + 熔炉/施法/调谐/机器交互接线 + 10 语言包 39 键）
  - `2a7e604` R3 创造栏行距（`align-content:start` + `scrollbar-gutter:stable`）
  - `b05d664` R4 收尾（README / `docs/agent-notes/progress.md` / AGENTS.md / 本文件 / `BUILD=58`）
- 决策落地：D1 按存档独立 / D2 未解锁显示「??? + 解锁提示」/ D3 H 键 + 暂停菜单按钮，均按默认执行。
- 与计划的差异：
  1. 教程章节为 12 章（计划写 9 基础 + 2 额外 = 11，实际把「基础」拆成 10 章：基础操作 / 木材 / 木棍木镐 / 石头煤炭 / 熔炉 / 夜晚 / 村庄 / 下界 / 末地 / 天域）；
  2. 成就 19 项（计划表内 19 项，未增减）；
  3. 章节详情页对未解锁项显示「标题 + 解锁提示」（列表侧同），成就页未解锁显示 `???`——与 D2 一致；
  4. 新增 `progress` 字段的同时**没有**升存档 `version`（纯附加字段，旧档回落空进度）。
- 验证：
  - `tests/build58-tutorial.mjs` 94 断言、`tests/build58-achievements.mjs` 54 断言、`tests/build58-inventory-gap.mjs` 15 断言全 PASS；`tests/i18n-parity.mjs` 38814 断言全 PASS；`npm test` 全套件绿。
  - 浏览器（system Chrome + playwright-cli）：新档开局手册仅「基础操作」；砍树后章节横幅 + 两项成就依次排队弹出；手册两页内容、未解锁态与计数正确；双开世界 12 章 / 19 成就、全关世界 10 章 / 14 成就；暂停菜单入口与 H 键开合正常；存读后进度保留。
  - 创造栏实测（8 个分类 + 搜索 159/186 项两种情形）：行距恒 46px（修复前 3 行分类为 104.66px）、网格宽度 656px、面板 505px 恒定。
- 已知限制：联机为会话级（不进存档、不进协议）；联机「重进从零」已写进 README「已知限制（联机）」。
