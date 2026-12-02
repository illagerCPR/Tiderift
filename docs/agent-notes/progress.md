# progress.md -- 教程与成就（Build 58）防回退备忘

> 改动 `src/core/Tutorial.js`、`src/core/Achievements.js`、`src/core/ProgressState.js`、
> `src/player/ProgressSystem.js`、`src/ui/GuideScreen.js`、`src/ui/NoticeBanner.js`、
> `src/core/NoticeQueue.js` 前**必读**。回归网：`tests/build58-tutorial.mjs`（94）、
> `tests/build58-achievements.mjs`（54）、`tests/build58-inventory-gap.mjs`（15），
> 语言包由 `tests/i18n-parity.mjs` 的动态键表覆盖。

## 一、分层（违反即回退）

| 层 | 文件 | 职责 | 纪律 |
|---|---|---|---|
| 纯数据 | `src/core/Tutorial.js` | 12 章：标题/3 行正文/解锁提示/条件/归属 | 只写「怎么做」，不写世界观（见 §五） |
| 纯数据 | `src/core/Achievements.js` | 19 项成就：名称/说明/条件/归属 | 同上 |
| 纯状态 | `src/core/ProgressState.js` | 统计、解锁集合、维度、标记；`normalize`/`serialize`/`bump*` | 无 DOM、无游戏引用；未知字段丢弃、计数夹取 |
| 域驱动 | `src/player/ProgressSystem.js` | 事件上报、快照、0.5s 轮询、首次满足派发 | 新建型：`start` 创建、`_disposeWorld` 释放 |
| 界面 | `src/ui/GuideScreen.js` | 手册（教程/成就两页） | H 键 / 暂停菜单入口；打开即禁输入 |
| 界面 | `src/ui/NoticeBanner.js` + `src/core/NoticeQueue.js` | 右上角横幅 | 队列逻辑在纯模块，UI 只写 DOM |

**加章节/成就 = 只改定义表 + 语言包 + 动态键表**（文本键表由定义表 reduce 自动导出，
`tests/i18n-parity.mjs` 已登记 `TUTORIAL_TEXT_KEYS` / `ACHIEVEMENT_TEXT_KEYS`）。
不要为单个条目写专用代码；条件一律走 §二 的 DSL。

## 二、条件 DSL（`core/ProgressState.js` 的 `conditionMet`）

```
{ always: true }
{ stat: 'logsBroken', min: 1 }          // 计数器：blocksBroken/logsBroken/oresBroken/trades/spells/tunes/machines/machineOps
{ crafted: 'wood_pickaxe', min: 1 }     // 名字表：crafted/smelted/mined
{ smelted: 'iron_ingot' }
{ mined: 'diamond_ore' } 或 { mined: ['diamond_ore','deepslate_diamond_ore'] }
{ dim: 'nether' } / { flag: 'dragonDefeated' }
```

- 计数器只由**成功路径**的事件入口写入（见 §三），轮询只负责维度与世界标记（`update` 0.5s 节流）。
- `flags` 里 `dragonDefeated`/`finaleDone` 由快照实时读 `world.*` 合并，不依赖进度自己记；
  `overload` 由 `onSpellCast('gale_overload')` 写进进度（世界没有对应字段）。
- 新计数/新标记要同时改 `ProgressState` 的白名单（`COUNTER_KEYS`/`MAP_KEYS`/`DIM_KEYS`/`FLAG_KEYS`），
  否则规范化会把它当脏数据丢掉。

## 三、事件接线（每处一行，别新增采样路径）

| 事件 | 落点 | 统计 |
|---|---|---|
| 挖穿方块（创造瞬破 + 生存挖穿两处） | `InteractionController` 的 `world.setBlock(...,0)` 之后 | `blocksBroken`、`logsBroken`（`*_log`）、`oresBroken`（`*_ore`）、`mined:<name>` |
| 放置方块 | `InteractionController` 放置分支 `setBlock` 之后 | `machines`（`def.industryKind`） |
| 取走合成结果 | `InventoryScreen.bindOutputSlot` | `crafted:<name>` |
| 取走烧炼产物 | `FurnaceScreen._bindOutputSlot` | `smelted:<name>` |
| 与机器交互成功 | `IndustrySystem._settle`（单机与服务器回执共用） | `machineOps` |
| 交易成立 | `TradeScreen.doTrade` | `trades` |
| 施法成功 / 风压超载成功 | `MagicSystem.castHeld` / `_castOverload` | `spells`、`overload` 标记 |
| 仪台调谐成功 | `MagicSystem.tuneTable` | `tunes` |
| 维度到访 | `ProgressSystem.update` 轮询 | `dims.*` |

**不要**在 `World.setBlock` 里挂钩子：换维重建、读档回放、联机远端同步都会经过它，会把别人的改动算到本机玩家头上。
**也不要**在失败路径（回响不足、背包满、机器满）上调 `on*`——这些统计的定义是「事情真的发生了」。

## 四、持久化

- 存档新增 `progress` 字段（`{ v, stats, tutorial, achievements, dims, flags, hints }`）。
  `SaveSystem.save` 写入；`normalizeSaveData` 走 `normalizeProgress`（旧档缺字段 = 空进度）；
  `SaveTransfer.sanitizeSaveData` 显式再净化一次（导入文件不可信）。
- **换维必须透传**：`Game._composeSwitchLoadData()` 里有 `progress: this.progress ? this.progress.serialize() : null`。
  漏掉这行 = 下一次进出下界/末地/天域就清零（与 journal/waymarks/ruins 同类陷阱）。
- **联机会话级**：LAN `start(..., loadData=null, slot=0)` 不进单机存档、也没有协议面；
  换房/重连从零开始是已知限制（README「已知限制（联机）」有写）。**不要**把它塞进 `player_state`
  或 `player_profile`——那会同时引入反作弊口径与协议版本问题。
- 解锁是**单向一次性**：`addUnlock` 返回 false 时不得重复弹横幅/播音效。

## 五、教程不解读世界观（用户硬口径）

- 正文只写操作、配方、门槛、注意点；不写世界由来、纪年、势力、碑文内容。
- 回归网禁用词绊线（两套测试各一份）：`裂潮 / 原初 / 一潮三分 / 誓约 / 候潮 / 潮冢 / 拾遗者 / 纪元 / 末潮 / 彼岸`。
- 「潮工」「潮压」「回响」等**机制名**属于允许词（它们是玩法资源，不是叙事解读）。

## 六、额外内容闸口

- 章节/成就用 `requiresExtras`（`['industry']` / `['magic']` / 双开两项），过滤一律走
  `ExtraContent.isContentEnabled`：**关闭模块的世界既不显示也不判定**，未知内容 ID fail-closed。
- 手册页签与列表必须按 `game.world.extraContent` 过滤；不要用「当前世界开关」全局变量。
- 双开世界的引导章在 `begin()` 里静默解锁（开局即出现），**不弹横幅**；只有后续满足条件的章节才弹。

## 七、横幅与音效

- 队列语义：同帧多项按「章节先、成就后」入队，每条 3.2s（`NOTICE_DURATION`），
  `stepNoticeQueue` 帧率无关；暂停时 `Game.loop` 仍调 `noticeBanner.update(dt)`，横幅会播完不冻结。
- `kind: 'tutorial'` 青蓝、`kind: 'achievement'` 金色；文案在 `ProgressSystem` 里已经 `t()` 过，Banner 只写 DOM。
- 音效：`audio.chapterUnlocked()`（两声轻铃）/ `audio.achievement()`（上行三音 + 高次噪片）。
  AudioContext 未解锁时静默早退，不要为此加 fallback 计时器。

## 八、手册界面（GuideScreen）

- 入口：`H` 键（`Game.setupKeyBindings`，门控与 N/B/G 同款；再按合上）+ 暂停菜单「手册」按钮
  （打开时暂停菜单主视图隐藏、标题改「手册」，关闭回调 `onHide` 复原）。
- 打开时 `controls.enabled=false`、退指针锁、进 `_anyInputBlockingUI()`；ESC 关合（界面内监听 + Game 兜底各一条）。
- 生命周期：新建型（`start` 创建 / `_disposeWorld` 释放）；`onLocaleChange` 重绘；`refreshIfVisible()`
  在解锁发生时重绘，避免列表与状态不一致。
- 未解锁显示：教程章 = 标题 + 解锁提示；成就 = `???` + 「未解锁」（用户 2026-12-01 拍板）。

## 九、顺带修掉的 CSS 陷阱（创造栏行距）

`InventoryScreen.renderCreative()` 的网格是固定高度 `display:grid`。**`align-content` 初值 `normal` 等同
`stretch`**：内容不足一屏时剩余高度被均摊进 auto 行轨道（3 行时行距 104.66px，正确 44+2=46px），
有滚动条时反而正常——这就是「固定高度后行间大间隙只在部分分类出现」的根因。
修法：`align-content: start` + `scrollbar-gutter: stable`（宽度不随滚动条跳）。
实测：8 个分类与搜索 159/186 项两种情形行距均 46px、网格宽度 656px 恒定、面板 505px 恒定。
**任何固定高度的 grid 都要显式写 `align-content`**，别再踩一次。

## 十、验收口径

- `npm test` 全绿（新增三套件已登记在 `server/run-all-tests.sh` 的 `PURE_NODE_SUITES`）。
- 浏览器手测（system Chrome + playwright-cli）：新档砍树 → 章节 + 成就横幅依次弹出；
  H 打开手册两页内容与 ??? 状态；额外内容开/关两套世界的章节/成就数量（12/14 与 19）；
  换维往返与存读后进度保留；创造栏分类行距 46px。
- 发布：`BUILD` 递增 → CI 绿 → `beta-build-<X>` Release → Pages 部署 → 线上 bundle 核验 `BUILD`。

## 十一、命令面板「解锁 / 锁定」（B62）

- 入口：命令面板右列「教程与成就」卡片（`cheatEnabled` 单机档专属，联机进度本就只是会话级）。
  两组四颗按钮：解锁全部 / 锁定全部 × 教程、成就；卡片带「已解锁 n/m · 自动解锁中 / 已锁定」状态行。
- **锁定必须是"冻结"，不能只清空**：`ProgressSystem._evaluate` 在每次事件（砍方块/合成/交易…）与 0.5s 轮询里
  按条件补齐解锁项。只清空列表的话，下一次事件就全补回来了——锁定等于没锁。
  实现：`progress.locked = { tutorial, achievements }`（随存档落盘，旧档缺省 false），
  `_evaluate` 对冻结类别整段跳过；`unlockAll` 填满当前世界可见项并解冻。
- 纯数据层（`core/ProgressState.js`）：`removeUnlock` / `clearUnlocks` / `setLocked`，
  未知类别返回 false，非法 `locked` 值在 `normalizeProgress` 里丢弃（`'yes'`/`1` 都不算 true）。
- 域层（`player/ProgressSystem.js`）：`isLocked(kind)` / `unlockAll(kind)` / `lockAll(kind)`，
  **按当前世界可见项过滤**（`chapterEnabled` / `achievementEnabled`——关掉工业/魔法的世界不把对应章节算进总数）。
- UI（`ui/CommandPanel.js`）：`_refreshProgress()` 打开面板与每次操作后刷新；`_setProgress` 调域层方法并推
  `noticeBanner`（「已解锁全部教程」/「已锁定全部成就」）；手册开着时由域层 `refreshIfVisible()` 重绘
  （未解锁条目回到「??? + 解锁提示」）。
- 回归 `tests/build62-progress-lock.mjs`（24 断言）：默认值/往返/旧档兼容/非法值，
  以及**冻结后条件已满足也不再自动解锁**这条分水岭。
