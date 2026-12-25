# 进度、游记、挑战与遗迹（防回退备忘）

> 改动教程/成就（`Tutorial/Achievements/ProgressState/ProgressSystem/GuideScreen/NoticeBanner/NoticeQueue`）、四界游记（`Journal/JournalScreen`）、航标（`Waymarks/WaymarkScreen`）、竞速（`RaceTracks/RaceRun/RaceScreen/RaceHud`）、蓝图（`Blueprints/GhostPreview/BlueprintScreen`）、可解遗迹（`Ruins.js` 与三种机关结构）、潮候（`Phenomena/PhenomenaView`）或对应房间账本/协议前必读。
> 相关：联机协议与账本通则见 [multiplayer.md](multiplayer.md)；结构生成见 [world.md](world.md)。以下功能均已交付；跨维透传统一走 `Game._composeSwitchLoadData()`，遗漏即换维清档。

## 一、教程与成就（Build 58）

- **分层（违反即回退）**：纯数据 `core/Tutorial.js`（12 章：基础 10 + 额外 2）、`core/Achievements.js`（19 项：基础 14/工业 2/魔法 2/双开 1）只含标题/正文/条件/归属；纯状态 `core/ProgressState.js`（统计/解锁集合/维度/标记，`normalize/serialize/bump*`，无 DOM/游戏引用）；域驱动 `player/ProgressSystem.js`（事件上报、0.5s 轮询、首次满足派发；新建型 start 创建/`_disposeWorld` 释放）；界面 `ui/GuideScreen.js`（H 键/暂停菜单，打开禁输入）+ `ui/NoticeBanner.js` + `core/NoticeQueue.js`。
- **加章节/成就 = 只改定义表 + 语言包 + 动态键表**（`TUTORIAL_TEXT_KEYS/ACHIEVEMENT_TEXT_KEYS` 已在 `i18n-parity` 登记），不要写专用代码，条件走 DSL。
- **条件 DSL**（`conditionMet`）：`{always}`、`{stat:'logsBroken'|blocksBroken|oresBroken|trades|spells|tunes|machines|machineOps, min}`、`{crafted|smelted|mined: name 或 [name], min}`、`{dim}`、`{flag:'dragonDefeated'|'finaleDone'|'overload'}`。新增计数/标记须同步 `COUNTER_KEYS/MAP_KEYS/DIM_KEYS/FLAG_KEYS` 白名单。
- **事件接线（只走成功路径，别新增采样路径）**：挖穿（创造瞬破+生存挖穿两处，InteractionController `world.setBlock(...,0)` 之后）→ blocksBroken/logsBroken/oresBroken/mined:<name>；放置 → machines（`def.industryKind`）；合成输出（`InventoryScreen.bindOutputSlot`）→ crafted；烧炼产物（`FurnaceScreen._bindOutputSlot`）→ smelted；机器交互（`IndustrySystem._settle`）→ machineOps；交易（`TradeScreen.doTrade`）→ trades；施法/风压超载（`MagicSystem.castHeld/_castOverload`）→ spells/overload；仪台调谐（`tuneTable`）→ tunes；维度到访由 ProgressSystem 轮询。**不要在 `World.setBlock` 挂钩子**（换维/读档/联机远端都会算到本机）；失败路径不计数。
- **持久化**：存档新增 `progress`（`{v,stats,tutorial,achievements,dims,flags,hints,locked?}`），`normalizeSaveData` 走 `normalizeProgress`（旧档空进度），`SaveTransfer.sanitizeSaveData` 显式再净化；**`_composeSwitchLoadData` 必须透传 `progress`**；联机为**会话级**（不写单机存档、无协议，不进 player_state/player_profile；换房/重连从零是已知限制）。解锁单向一次性（`addUnlock` false 不重复弹/响）。
- **教程不解读世界观（用户硬口径）**：只写操作/配方/门槛/注意点；回归禁用词：`裂潮/原初/一潮三分/誓约/候潮/潮冢/拾遗者/纪元/末潮/彼岸`（机制名潮工/潮压/回响允许）。
- **额外内容闸口**：章节/成就 `requiresExtras` 过滤一律走 `ExtraContent.isContentEnabled`（只用 `game.world.extraContent`，别用全局开关）；关闭模块的世界不显示不判定；双开世界引导章在 `begin()` 静默解锁不弹横幅。
- **横幅**：同帧多项按章节先成就后入队，每条 3.2s（`NOTICE_DURATION`），`stepNoticeQueue` 帧率无关，暂停仍更新；tutorial 青蓝/achievement 金色；文案在 ProgressSystem 已 t()。音效 `audio.chapterUnlocked()` / `audio.achievement()`（AudioContext 未解锁静默早退）。
- **手册界面**：H 键（与 N/B/G 同门控；再按合上）+ 暂停菜单「手册」（主视图隐藏、标题改、`onHide` 复原）；打开 `controls.enabled=false`、退指针锁、进 `_anyInputBlockingUI()`；ESC 监听+Game 兜底；新建型生命周期；`onLocaleChange` 重绘；`refreshIfVisible()` 在解锁时重绘；未解锁：教程显示标题+解锁提示、成就显示 `???`+未解锁（用户 2026-12-01 拍板）。
- **创造栏行距 CSS 陷阱**：固定高度 grid 必须显式 `align-content:start`（初值 normal=stretch 会撑开行距）；`scrollbar-gutter:stable` 保持宽度。实测 8 分类+搜索 159/186 项行距 46px、网格宽 656px、面板 505px。
- **命令面板解锁/锁定（B62）**：`progress.locked={tutorial,achievements}` 随存档落盘（旧档缺省 false）；**锁定=冻结**——`_evaluate` 对冻结类别整段跳过，只清空会被下个事件补回；`unlockAll` 填满当前世界可见项并解冻；纯数据层 `removeUnlock/clearUnlocks/setLocked`（非法 locked 丢弃）；域层 `isLocked/unlockAll/lockAll` 按当前世界可见项过滤；UI 刷新与 `refreshIfVisible()`。回归 `tests/gameplay-systems.mjs/gameplay-systems.mjs/ui.mjs`、`gameplay-systems.mjs`。

## 二、四界游记与地图（Build 34 A）

- **数据模型** `src/core/Journal.js`（纯数据，node 可测）：维度分桶 `explored:{dim -> Map<"cx,cz", biomeCode>}`（只含 implemented 维度，格 = floor(world/16)）；上限 `CELL_LIMIT=12000`/`DISCOVERY_LIMIT=512`/`MARKER_LIMIT=64`/`SHARED_MARKER_LIMIT=256`（超限丢最旧，插入序=时间序）；explored 序列化为 36 进制压缩串（deserialize 兼容压缩串与数组，坏项跳过），**勿改 JSON 数组**；`cleanText` 去控制字符/trim/截断；坐标 typeof number 且 |v|≤30000000（不接受字符串强转）；颜色必须 #rrggbb 否则回落 #f4ca64；发现幂等键 = `dim|type|floor(x),floor(z)`；已读碑文只存章节 id（不存译文）。
- **接线（Game）**：新建型（start 创建、`_disposeWorld` 释放）；顺序硬要求：先建 Journal → reset(loadData.journal) → 最后建 JournalScreen（界面直接读 game.journal）。`_updateJournal()` 每 250ms observe()（跨格才求 3×3 群系，勿每帧）；每 500ms `structureRecordAt` 记录发现（幂等键取结构锚点）；N 键开合（与 E/C/J/Q 互斥，加入 `_anyInputBlockingUI`，ESC 关）；换维必须透传 journal；观战/死亡不推进探索。碑文回看 `SteleScreen` 调 `recordStele(id)`，`chapterIdOverride`（调试/命令面板）不得计入探索。
- **联机共享标记**（5 条协议）：`journal_marker`(C2S)/`journal_marker_add`(S2C)/`journal_marker_delete`(C2S)/`journal_marker_removed`(S2C)/`journal_markers`(S2C 进房全量)。揭图数据永不离开本机；个人标记仅本人可见，点分享才上报；服务端 `sanitizeJournalMarker`（维度白名单/有限坐标/label48/owner24/颜色正则），id 由服务端生成 `j-<n>`，ownerId/owner 服务端注入；同 owner 同内容幂等；owner 或 op 可删（越权静默拒绝）；账本 256 丢最旧；写入令牌桶突发 90/每分钟补 30（`player._journalBucket`）；`roomSnapshot` 写 `journalMarkers+nextJournalMarkerId`（旧快照缺字段回落空表，对不完整 Room 鲁棒）；**客户端时序**：WORLD_INFO 之后才到 `journal_markers`，NetworkManager 走 `_pendingJournalMarkers/_pendingJournalAdds/_pendingJournalRemoves` 在 `onWorldStarted()` 统一冲掉；`_clearJournalMarkers()` 在重连/恢复、`sendSwitchRoom()`、`close()` 清空。测试 `tests/gameplay-systems.mjs`、`server/tests/room-ledgers.mjs`。

## 三、旧航路航标（Build 34 B）

- 数据 `src/core/Waymarks.js`：`Map<"ax,az", {stage, byName}>`，阶段 1..3，上限 96 座，纯模块；界面 `WaymarkScreen`（右键塔顶航标位，三阶段材料/进度/缺件重建/下一座方向与距离）；`InteractionController` 右键链在**红石交互之前**：`glowstone` 或 `aether_waymark` 命中 `StructureManager.waymarkTowerAt` 才开；`aether_waymark` 追加 BlockDefs 末尾（light 15、无配方、不自然生成），只由修复流程 `World.setBlock` 放置；联机房间账本 `Room.waymarks`，严格顺序 + 一次性，客户端收到本人回执后才扣料；存档 `waymarks` + 换维透传。
- **高危点**：① 不得改 `solveTower()` 几何（塔已落盘；把航标加进 solver 会新老存档两种塔且 determinism 拦）；② 修复产生**新的**航标芯 + 游记已修复标记 + 导航，不是给旧荧石换状态；③ 材料只在回执里扣（`byId === selfId` 判本人）；④ 航标芯只由提交方放置（`_applyWaymarkProgress(...,place)` place=false（远端回执）不得 setBlock，否则重复写/广播放大）；⑤ `_placeWaymarkBlock` 前置检查脚下 `groundY+9` 实心，已被占位幂等返回 false；⑥ `roomSnapshot` 对不完整 room 鲁棒（`room.waymarks ? [...entries()] : []`）；⑦ 客户端 pending 缓存在 `onWorldStarted()` 冲掉，换房/断线/重连清空；⑧ `nextTowerFrom` 默认半径 6（cell=14 区块=224 格，稀疏 seed 最近可修塔可在 r=4 环 ~910 格外），半径 0 如实返回 null；`_waymarkNavCache` 换世界必须清空；⑨ 方位词序「东西在前、南北在后」（东北/西北/东南/西南）；⑩ `WAYMARK_STAGES` 标题/说明是动态键，已登记 `i18n-parity`；⑪ `t('关闭')` 是设置页 OFF，面板关闭按钮统一用 `'关闭 (ESC)'`。
- 已知边界：服务器不校验材料（不持有背包）；进度房间共享不互转；无可达性链式规划。回归 `tests/gameplay-systems.mjs`、`server/tests/room-ledgers.mjs`。

## 四、御风竞速与自建赛道（Build 34 C）

- 数据 `src/core/RaceTracks.js`（赛道/成绩校验、清洗、存取，`RACE_*` 上限：赛道 24/点位 3..12/相邻 ≤512 格/成绩 240/个位 ±30,000,000；y∈0..255）；计时 `src/core/RaceRun.js`（armed→running→finished/cancelled 状态机，线段触发，`formatRaceTime`）；方块 `race_post`（ID 212，light 12，右键界面）；界面 `RaceScreen/RaceHud`（HUD 挂 body）；G 键；协议 `race_save/race_delete/race_record`(C2S)、`races/race_update/race_removed/race_record_update/race_deny`(S2C)；服务端 `Room.races/raceRecords`；存档 `races` + 换维透传。
- 格式：`{id,name,dim,mode,revision,byId,byName,points[]}`；成绩键 `id#revision#byId`（单机 byId 空串）；**编辑递增 revision 并清旧成绩**（服务器保存时清、快照恢复按 revision 过滤）。模式 `glide`（鞘翅/气流）/ `free`（创造飞行）；创造/旁观/终局纹章御风照常计时但 `assisted=true` 不入最佳不上报。**必须主动报名 + 穿过起点才开始**；取消条件：暂停/死亡/换维/换房/断线/赛道被编辑删除/标桩被拆（每秒巡检）/待出发超时 5 分钟。
- **高危点**：① 暂停/死亡必须由 `PauseMenu.show`/`DeathScreen.show` 显式调 `game._cancelRace(...)`（paused 时 update 整段跳过，`_updateRace` 里的 if 等不到）；② 上报成绩必须整数毫秒 `Math.round`（`sendRaceRecord` 校验 Number.isInteger，浮点静默丢）；③ `byId` 是字符串，`String(...)` 归一（`_raceSelfKey()` 用 `String(net.selfId)`）；④ `RACES` 紧跟 WORLD_INFO，先进 `_pendingRaces`，`onWorldStarted()` 与 `Game.start()` 末尾两处都 flush；⑤ 点位有效性只认方块账本 `world.modifiedBlocks`（当前维度），不用 `getBlock`（未加载恒 0）；⑥ 触用线段距离 ≤ `RACE_TRIGGER_RADIUS=7`，单帧最多推进一个点；⑦ 只认当前该过的点；⑧ 赛道失效显式列出缺件并禁用/取消。
- 已知边界：客户端本地计时，服务器只做结构与上限校验；无公开榜/回放/防作弊；标桩被拆赛道保留但失效。回归 `tests/gameplay-systems.mjs`、`server/tests/room-ledgers.mjs`。

## 五、建筑蓝图（Build 35 E）

- 数据 `{id,name,dim,rev,byId,size:{x,y,z},palette:[blockId],data:<RLE>}`；修订以 `id#rev#byId` 区分，个人记录 byId 空串；RLE 必须保留空气格（完整形状），空气不渲染不计料；材料清单只统计背包方块与物品。上限：边长 32、体积 32768、压缩串 16KB、每房 24 张（个人/房间）。
- **捕获只读已加载区块**：选区含未加载区块必须拒绝且不得为其生成区块；捕获不能改世界。两次点选各自距玩家 ≤32 格，按**每次点选当场**位置判定（`isWithinCaptureReach`），不按包围盒对角判定。
- `GhostPreview` 纯视觉不写世界；>4096 方块降级包围盒；共享 geometry/material 为模块级单例、关闭不释放；每次重建的轮廓 LineSegments geometry/material 与 InstancedMesh `instanceMatrix` 必须释放（`InstancedMesh.dispose()`）；轮廓材质勿提前 dispose（防二次释放）。关闭预览/界面/切维/离世界清理并释放；重进世界重置旧界面状态。
- 材料行点击走既有 `RecipeViewer.showFor(name)`（无容器界面先 `inventoryScreen.show(2)` 再查；独立弹窗模式未做）。
- **房间共享**：服务器权威（`blueprint_*` 账本，重算 `dim/byId/rev`，创建者或 op 可删改，20+10/min 令牌桶）；客户端不能把旧修订伪装成当前版本。**归属 byId 是连接期 player.id 字符串**：重连/重启后 id 变，原创建者无法再编辑（仅 op 清理）；`byId` 与 `game.remotePlayers` 数字 id 类型不同——按 byId 查远端玩家必须字符串/Number 都试（先字符串再 Number，非有限值不查），id 比较统一 `String(a)===String(b)`。
- 回归 `tests/gameplay-systems.mjs`、`server/tests/room-ledgers.mjs`。

## 六、可动手解开的遗迹（Build 35 D）

- **职责**：`src/core/Ruins.js` 纯模块（键/清洗、`ruinPuzzle`、`evaluateRuin`、`Ruins` 状态机、`applyUnlock`、`makeWorldSample`）；三种机关结构 `tide_sluice.js`（主世界·水线）/ `ember_circuit.js`（下界·灯）/ `frame_rack.js`（天域·材料槽）；`catalog.js` 末尾追加；`Ruins` 新建型（start 创建/`_disposeWorld` 置 null）。阶段 1 不新增方块；阶段 2 新增 4 方块（`tide_keepsake/ember_keepsake/rack_keepsake` + `ruin_plaque`，ID 213~216，显式三面纹理，无配方不自然生成）。末地首版无机关房（`ruinKindForDim('end')===null`）。
- **键**：`ruinKey(dim,kind,ax,az)="<维度>|<机关类型>|<锚点x>|<锚点z>"`，dim∈overworld/nether/end/aether，kind∈tide_sluice/ember_circuit/frame_rack；ax/az 与 `rec.ax/rec.az` 逐位相同（不取 y）；`isValidRuinKey` 正则四位整型、坐标≤9 位；`parseRuinKey`；账本上限 `RUIN_LIMIT=96`。
- **判定**：`evaluateRuin(puzzle,sample)` → `{state:'locked'|'solved', missing:[{index,x,y,z,label,need,needName,have}], badIndex}`；`state='solved'` 仅当 missing 空且 badIndex===-1；单向；关键件损坏 locked。`sample` 未加载区块必须返回 -1、未知格判未满足。`makeWorldSample(world)` 账本优先 → 未加载 -1 → world.getBlock。注意 `world.getBlock` 未加载返 0。
  - 潮闸房：沉沙池标线列 3 格 accept=水源 + `water_flow_1..7`；关键件水口水源格；解封池东墙 3×3。水口到标线最远 6 级（`WATER_MAX_FLOW=7`），暗渠两处砂砾泥塞；改暗渠/池宽必须重算链。标线列正下荧石 + 白色混凝土水位线。
  - 烬火回路房：四灯 accept 仅 `redstone_lamp_lit`；关键件红石火把 + 四灯；解封北墙 3×3；每条支路第 2 格导线出厂缺失（不预置会永远点不亮，且 `RedstoneSystem` 只处理扰动格）；厅内料架备红石线。
  - 构件架房：三槽槽心 accept = 该槽材料 id（seed+锚点从 `RACK_MATERIALS` 确定性挑 3 种：quartz_block/glowstone/sea_lantern/star_marrow_block/cloud_wool/blue_ice）；槽距 3 格（`slotXs=[-3,0,3]`）镶边不重叠；东墙料架各备 2 块。
- **锚点推导**：`ruinPuzzle(seed,dim,kind,ax,ay,az)`（ay=rec.groundY；seed 可字符串内部 (seed|0)）；结构 solve 用同一组参数与 `SLUICE_LAYOUT/EMBER_LAYOUT/RACK_LAYOUT`；找附近机关用 `recordsAround(kind,x,z)`（抗 LRU），记录 `meta.ruin={kind,key,ax,ay,az}`。结构 `meta.ruin` 随记录返回。
- **状态机 `class Ruins`**：`reset/serialize/stateAt/isSolved/markSolved/isClaimed/markClaimed/track/setTargets/poll/results/entries/size/clear`；`poll` 不足 `RUIN_POLL_MS=250` 毫秒直接早退（时钟回退放行）；每帧调用但内部节流；`solved` 为本次新解开键；`byName` 本地 poll 为空串（真正以房间账本为准）。
- **Game 接线节拍**：`_updateRuins()` 紧跟 `_updateJournal()`（位置取本帧物理结算后）；目标集每 2s 或跨区块格重建（`ruinKindForDim` → `recordsAround(kind,x,z,1)` → 距离 ≤ `RUIN_SCAN_RADIUS=64` → `ruinPuzzle` → 校验 `rec.meta.ruin.key === puzzle.key` → `setTargets`）；采样器 `makeWorldSample` 同节拍重建（勿每帧新建闭包）。解开链 `_onRuinsSolved`：`applyUnlock`（只走 setBlock 开门）→ journal 发现 → 联机 sendRuinState+sendRuinClaim / 单机发奖 → toast/chat/audio.pop。**联机**：RUIN_STATE 全量 → `ruins.reset({ruins})` 后重放本端 `_ruinClaimed`；RUIN_UPDATE → markSolved+untrack+移除（不重复开门发奖）；换房/断线/重连 `_clearRuins()`。`_composeSwitchLoadData` 带 `ruins`；SaveSystem `ruins` 字段（旧档 null 空账本）。
- **协议/账本**：`RUIN_STATE` C2S `{key}` / S2C 全量 `{ruins:{key:{state,byName,at}}}`；`RUIN_UPDATE` S2C `{key,state,byId,byName,at}`（含本人）；`RUIN_CLAIM` C2S `{key}`；`RUIN_CLAIMED` S2C 只发领取者；`RUIN_DENY` S2C `{key,reason}`（reason: key/dim/rate/limit/locked/claimed）。服务器只重算键合法性、维度一致、一次性语义（不重跑判定）；已解开重复上报静默返回；领取全房一次性（先到先得），`RUIN_DENY claimed` 只记 markClaimed 不发奖。`Room.ruins` Map / `ruinClaims` Map；`roomSnapshot` `ruins` 对象映射 + `ruinClaims` 数组；`Room.restore` 旧快照空表、坏项跳过、无主领取丢弃；`resetWorld` 清空；op 入口 `Room.resetRuins(player,key)` + `GET/POST /api/room/<name>/ruins` + 面板按钮。限速：房间写入桶突发 20/分钟补 10；`ratelimit` `ruin` 档（默认 120/min，`TIER_FALLBACK.ruin` 兜底）。
- **奖励**：`RUIN_REWARD_BLOCK`（三类纪念方块）/ `RUIN_REWARD_PLAQUE='ruin_plaque'` / 蓝图 id `ruintide001/ruinember01/ruinrack001`；`ruinReward(kind,name?)` 固定体素表生成（7×5×5 / 7×3×7 / 9×3×3，RLE 144/73/35 字节）缓存返回副本；落地顺序 `isClaimed` 早退 → markClaimed → `inventory.add`（纪念方块+铭牌）→ `Blueprints.addPersonalUnique`（按 id 或名字去重）。
- **游记/UI**：`JournalScreen._section` 对 `d.type` 以 `ruin_` 开头的发现追加已解开/未解开（`ruins.stateAt(ruinKey(dim,kind,x,z))`）；缺件提示 `badIndex>=0` 关键件被挖毁，否则归类「还差 N 处未就位：材料×k」，未走近过显示「走近机关房才会显示缺件」。解开走 `Hud.showToast()`（2.6s）+ 联机 chatBox。
- **已知边界/偏差**：构件架三槽无序；潮闸只判是水不校验 level；机关房无箱/碑；净空未逐列上探；领取不可撤销仅 op 重置；重放不补发奖励；服务器不证明锚点真有机关（同 waymark/race 信任模型）；联机未就绪时上报不重试（幂等，可再解一次）；`applyUnlock` 只调 `world.setBlock`，**禁止绕开写 `chunk.set`**（否则只有本地开门/不进账本/重连复活）；「`ember_circuit` 密度 cell 32/chance 0.05，其余两维不变（实测等面积 24 座 vs 298）」。回归 `tests/gameplay-systems.mjs`、`gameplay-systems.mjs`、`server/tests/room-ledgers.mjs`。

## 七、局部潮候与稀有景象（Build 37 G）

- **三层**：`src/core/Phenomena.js` 纯推导（维度+当日时间+dayLength → 阶段/进度/强度/倒计时，不读世界/不写方块/无 Math.random）；`src/player/PhenomenaView.js` 预兆播报/粒子/观测累计/日记/纪念；`Journal.phenomena` 桶（每维一条 + `phenomenaSouvenir`）。**时间权威**：联机 `sky.time` 来自 `MSG.TIME`，不新增协议/账本/快照。
- **阶段机**：每维窗口 `[start,end)` 不跨 1.0；`omenFraction=min(0.25, OMEN_SECONDS/dayLength)`（60 秒）；`[start-omen,start)`=omen、`[start,end)`=active、其余 idle（跨午夜 +1 回绕）。窗口 `PHENOMENA`：主世界 0.78~0.86 岸线荧光、下界 0.30~0.38 灰烬潮、末地 0.55~0.63 无声之潮、天域 0.18~0.26 风光带（四窗互不重叠）；intensity 首尾各 12% 淡入出；`observable()` 要求 active 且 intensity≥0.45（刚起将散不计数）；窗口时长 `(end-start)*dayLength`（默认约 96 秒）。
- **观测**：局部可见范围（主世界 12 格内有水、下界有岩浆、末地脚下 8 格全空、天域 y≥70 或气流柱）；采样节流 400ms（`SCAN_MS`）；`advanceDwell(dwell,ok,dt,OBSERVE_SECONDS=8)` 不满足两倍速回退；记录键 = 维度+现象种类，同维只记一条（重复返回 false），anchor = 64 格区域（正则清洗，非法 0,0）；已记录维度不再累计（提示不反复弹）。
- **纪念（潮候铭牌）**：`tide_plaque` 追加 BlockDefs 末尾，三面纹理；`Journal.phenomenaComplete()` 按 `PHENOMENON_ORDER` 逐维（未实现维度不要求）；`claimPhenomenaSouvenir()` 一次性 true 并落标记，换档不重发；**背包满不吞奖励**：`inventory.add` 剩料 >0 把标记改回 false + 5 秒重试冷却（`_souvenirRetryAt` 到期时刻语义，**勿用 performance.now 差值**——进程启动计时会让开局 5 秒内永不发放）。
- **表现/开关**：共享 `ParticleSystem.spawn`，每 120ms、数量 `2*densityScale*intensity`；只 spawn 不持有（无常驻 mesh/材质/光照）；`Settings.phenomena` 默认 true（视频设置「潮候现象」），关掉不发射/不提示/不计数，已记录不受影响；音效 `phenomenonOmen/Surge/Record(dim)` 走 sfx。
- **存档格式**：`phenomena:[{dim,kind,anchor,at}]`（最多 4 条）+ `phenomenaSouvenir:false`；旧档缺字段回落；反序列化按定义表校验，非法/不匹配/重复丢弃，anchor 非法回落 0,0。
- **红线**：不改地形/水位/不写方块/不碰光照数组（`phenomena-unit` 扫源码断言 `PhenomenaView.js` 无 `setBlock(`）；不新增协议/账本；不碰生成随机流；粒子池复用节流。
- **接线**：start 在 journalScreen 后 `new PhenomenaView`；`_disposeWorld` dispose 置 null；`Game.update` 在 `_updateRuins` 后 `phenomena.update(dt)`；JournalScreen 侧栏潮候观测读 `phenomena.hintText()`；文案全走 t()。已知限制：无「第几天」计数；观测绑景观；联机倒计时可能一两帧差异；视觉仅粒子不改天色。回归 `tests/gameplay-systems.mjs`（含 `PHENOMENES` vs `PHENOMENA` 拼写教训）。
