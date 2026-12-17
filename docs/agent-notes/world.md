# 世界生成、维度与流体（防回退备忘）

> 改动地形生成、结构、群系、战利品/交易、维度/传送门、流体模拟或世界账本前必读。
> 端到端生成链：`TerrainGenerator(seed)`（SimplexNoise + LCG，全流程无 `Math.random`）→ `World.ensureChunk` → `StructureManager` 装饰 → `initChunkLight`；联机「各端同 seed 自生成、只同步增量」依赖于此。设计背景见 [worldview.md](../worldview.md) 与 [archives/narrative-design.md](../archives/narrative-design.md)。

## 一、结构生成总约定

- **确定性不变量**：布局只由 (seed, 结构类型, 锚点 cell) 决定；`StructureManager` 布局求解与逐区块裁剪严格分离，任意端/任意区块顺序结果逐字节一致。回归：`structure-determinism`、`loot-determinism`、`cave-determinism`、`biome-determinism`、`dimension-determinism`（详见 `server/tests/run-all-tests.sh` 与 `tests/worldgen.mjs`）。
- 新结构类型：`registerStructureType` 追加到 `src/world/structures/catalog.js` 尾部（追加顺序 = 绘制优先级）；solve 保持纯函数；def 带 `dims`（缺省任意维度）与独立 `salt`；`decorateChunk/recordsNear/recordsAround/ensureRecord/structureNameAt` 全部按 `generator.dimensionId` 过滤。改既有类型的选址参数会移动旧 seed 全服结构分布，发版说明需明示。
- **结构缓存**：`recordsNear` 有 LRU（`maxCache=128`），周期性运行逻辑（村民生成、建筑名查询等）必须用 `recordsAround`（3×3 cell 按需求解）；`recordsNear` 只作近距一次性查询。`sm.chests`（容器惰性注册）与 `sm.steles` 是**只增不减、幂等**的 Map，不受 LRU 影响。
- **选址门控**：别照搬 MC 直觉，改之前先跑 node 漏斗统计。村庄海拔窗 65–92、坡度 ≤8、`attempts: 6`、`probeR: [10,18]`；要塞环带锚点走 `anchorForCell`（3 点 seed 派生、半径 700–900，返回 null 即该 cell 无结构），海拔门 60–100，`hubY = min(surfaceY-26, minGround-9)`（minGround 取 ±40 步长 5 采样）；下界要塞聚类选取（见维度节）。
- **结构块后写覆盖先写**：方块序列末尾追加（清场/盖层/碑列），rng 消耗次序改动会移动全服结构。
- **结构名查询**：`structureNameAt` 走 `recordsAround`（抗 LRU），InfoBar 0.5s 节流；新增结构在 `structureNameAt` 加分支并在 `catalog.js` 登记。
- **容器/交易**：solve 只放 chest 方块并在 `meta.chests` 声明 `[x,y,z,表名]`；`World.getOrOpenContainer` 打开时按 `(seed, 表名, 坐标)` 生成 27 槽 loot（查无注册 = 玩家自放 = 空容器）。`chestLoot`/`villagerTrades` 是纯函数，`FORCED` 保底条目消耗同一 rng 流，改抽取顺序会改变全服箱子内容。`villagerTradeSeed(ax, az, i)` 是单机与 `mob_spawn` 广播共用的唯一派生函数。

## 二、村庄、生物群系与战利品

- **村庄**：`village.js` 两变体（平原/沙漠）`M.path` 均为 `grass_path`（B46/B47；地基 `M.base` 平原圆石/沙漠砂岩不动；沙漠也铺草径是明确取舍，不耗额外 rng）。`buildFarm` = 原木边框 + 中央水渠 + 耕地 + `wheat_crop_0..7`，是村庄 rng 流最后消费者。房屋门用 `doorId('oak_door', half, facing)` 放上下两格；床为头尾双格（`bedId('head','s')` 贴后墙 `z1-1` + `bedId('foot','s')` 在 `z1-2`，坐标写死、零 rng 消耗；旧存档村庄区块重生成自动获得）。结构块不进账本。
- **村庄床/门放置与迁移**：手放旧式单格门由 `World._finalizeChunk` 迁移扫描补上半（lower+上方空气 → 直写 upper，幂等不进账本）。
- **村民**：`MobTypes.villager`（passive，damage 0/detectionRange 0，drops 空）；三态 = 绳拴游荡（home 半径 24）/ 4 格注视 / 8 格逃离（速度 ×1.6）。僵尸/骷髅索敌含村民（村民不进存档，随村重生）。生成仅 host/单机；补挂 home 与随村清扫（卸载 >120 格移除+dedup）**全端执行**。`MAX_PASSIVE=12` 不含村民/铁傀儡。
- **村庄自动补员铁傀儡**：存活村民 ≥5 且无存活护卫 → 60s 冷却后在 `meta.villagerSpawns[0]+x偏2` 生成（`villageGolemSeen` Map 记录最后存活时刻，村庄卸载清记录）；联机走 `_spawnAt → mob_spawn` 回执。
- **建筑群系扩展**（`biomes.js` `getBiome` 优先级）：河流(ridge<0.06) → 蘑菇岛（`mushroomNoise(seed+12)>0.62`，占比 ~2.2%，无普通树）→ 高山（`mountainNoise(seed+9) 0.0035>0.45`）→ 沼泽（温和带 `temp∈(-0.1,0.35) && humid>=0.25`，占比 ~11%；`swampNoise(seed+10)>0.55` 压到 `SEA_LEVEL-1` 水塘）→ 沙漠 → 积雪针叶林/针叶林（`temp<-0.3` 按 humid）→ 向日葵平原（`temp∈(-0.3,0.35) && humid<0.05 && sunflowerNoise(seed+11)>0.55`，~1.6%，插在桦木之前）→ 桦木森林（温和带 humid∈(0.05,0.25)）→ 平原兜底。群系调制走 `BiomeConfig` 的 `heightScale/heightOffset/peakBoost/snowLine/gravelPatch`，勿在 `terrain.js` 加 if 分支。
- **群系规模档**：`BIOME_SCALES` small=1.0 / medium=0.55 / large=0.35 / huge=0.22，默认 small；**small 必须与旧版逐字节一致**。只缩放群系布局噪声（river/mountain/temp/humid/mushroom/sunflower 六组），不缩放洞穴与基础地形噪声。签名链 6 环：`MenuScreen.selectedBiomeScale` → `onStart` 第 6 参 → `Game.start` 第 7 参选项 `{ biomeScale }` → `new World(seed,dim,{biomeScale})` → `dimDef.createGenerator(seed, opts)`（仅主世界消费）→ `TerrainGenerator(seed, biomeScale)`。联机房间首次创建固定、`WORLD_INFO` 三处都带、换维透传；存档读写 `biomeScale`（旧档回落 small）。改动先跑 `biome-scale-determinism`。
- **洞穴（W3）**：三通道 3D Simplex（seed+6/7/8），**世界对齐 4 格采样网格** + 三线性插值；意面 `a²+b²<0.006` 或奶酪 `c>0.66`；y<4 不挖、水面列（height<SEA_LEVEL+2）水下 6 格壳、y≤10 空腔填岩浆。空腔 ~6-7%、露头 2.3-3.4% 列、+0.6ms/区块。
- **黑曜石岩浆缘**：实心格 6 邻域有岩浆腔 + `hash32(wx,y,wz,OBSIDIAN_SALT=7717)%1000 < 0.07*1000` 置换；高度门控 `y-1 ≥ CAVE_MIN_Y` 且 `y+1 ≤ CAVE_LAVA_LEVEL`；`_buildCaveField` 网格域 7 点（[x0-4,x0+20]）；黑曜石 hardness 12。
- **树让位结构（B25）**：`StructureManager.footprintsNear(cx,cz,margin=3)`；生成树前 `generateStructures(chunk, footprints)`，树/巨型蘑菇加 `!inFootprint`；守卫在 rand() 判定之后（footprint 为空时植被随机流不变）。回归只验 bbox 本体/外扩 1（bbox+2~3 有树冠属预期）。
- **草径（B46/B47）**：`grass_path` ID 222，文件末尾追加；`shape=PATH_SHAPE`（`PATH_HEIGHT=15/16`）+ `transparent:true`（否则竖缝透空/天光不透）+ `icon:'grass_path_top'`（默认 side 会变成土）+ bottom 复用 dirt；SVG 草色共用模块级常量 `GRASS_PATH_GRASS=[176,170,84]` / `GRASS_PATH_DRY=[150,132,62]`；右键链铲子分支在锄地之后（`tool==='shovel'` 对 grass/dirt/coarse_dirt、上方空气）。非满格 → 图标单面平铺。
- **水面临界/行走卡顿（W）**：雾距必须随渲染距离 `Settings.applyFogRange(fog, dist)`（near=dist×0.5/far=dist×0.95，`applySettings` 与 `Game.update` 出水恢复同源；旧 fog 160>加载 96 是「区块边界」主因）；水面透明材质 opacity 0.48。`LightEngine.initChunkLight` 用价差入队（勿回退全量入队：48ms→2.2ms/块）；`updateChunks` 分帧预算 8ms（至少 1 块）、`rebuildDirtyChunks` 12ms。
- **全景烘焙（B57，取代 B25 禁结构）**：`PanoramaBake` SEED=193，`new World(SEED, undefined, { extraContent:{schema:1,industry:true,magic:true} })` 并恢复结构生成；`pickExtraShowcase` 在 ±2 cell 找最近断坊/回响遗迹对，机位放连线中点侧向（侧距 `d/2/tan(24°)` 钳 14–30 格），六面同一 center；找不到退回 `pickPanoramaSpot`（多群系交界，单机位六面共享 center、水平面按各自基准方向旋转）。产物 `res/panorama/{px,nx,py,ny,pz,nz}.jpg`（512²）。
- **seed 类型陷阱**：node 断言常用数字 seed，游戏菜单/`game.start` 传字符串 seed —— `'42'+9` 是字符串拼接，噪声场完全不同；node 冒烟定位必须用字符串 seed，联机两端 seed 类型经协议保持一致。

## 三、维度与传送门

- **维度注册表 `src/core/dimensions.js`**：新增维度 = 注册表项（生成器纯函数 of (seed, 坐标)）；`implemented:false` 不可达（面板不展示/switchDimension 拒绝/服务器 safeDim 回退）；天空/光照/雾/出生点全走档案，勿在 Sky/LightEngine 硬编码维度分支。维度生成器必须实现 `getBiome(x,z)` 与 `biomeNames`（InfoBar 取名、`dimension-determinism` 断言）。
- **World 维度化**：`new World(seed, dimension)`；`modifiedBlocks`/`containers` 是指向当前维度桶的指针（全量在 `dimensionBlocks`/`dimensionContainers` 分桶），换维 = 整体重建 World，指针永不跨维换绑。存档 V2 `dimension + dimensionBlocks/dimensionContainers`，V1 平铺迁移进主世界桶。
- **换维重建串行**：`Game._dimSwitchJob` promise 链；`switchDimension` 与 `applyDimensionWorld` 全走 `_enqueueDimensionSwitch`（start 不可重入）。`net.bindWorld` 必须在 `new World` 后立即执行（否则异步加载窗口内的本地改动丢失）。`switchDimension` 合成 loadData 必须透传 `networkMode` 第 6 参；`_composeSwitchLoadData` 必须透传所有跨维字段（journal/waymarks/races/blueprints/ruins/phenomena/extraContent/biomeScale/aetherDusk/progress/magicCooldowns/bedSpawn…）。
- **联机维度协议**：`switch_dimension`(C2S)/`player_dimension`(S2C 含自己)/`dimension_world`(S2C 目标维账本+同维掉落/玩家回放)；服务器 `Room.dimensionBlocks/dimensionContainers` 分桶、drop 带 `dim`；`broadcastDim` 过滤；store 快照 `{dim: entries}`；客户端 `net.dim` + `_remoteDims`（异维不建实体）。`/dim <名>` 聊天命令是联机换维入口。
- **落点协议**：`switch_dimension/dimension_world` 可选 `pos={x,z,portal}`（下界÷8/×8、天域 1:1）；服务器只回传换维者本人，非法类型置 null。`_afterPortalArrival`：有坐标 → 24 格搜门吸附（无门自动建 4×5 返程门）；无坐标 + `portal==='end'` + 落在末地 → 不自动建回程垫，龙败奖励才建喷泉式回程门（`buildEndReturnPad({fountain:true})`，站位偏门环西列）。建门层高语义：`buildReturnPortal`/`buildEndReturnPad` 的 baseY = `findGroundY`（立地面首格空气层），框/门体在 baseY，**站位 baseY+1**；无立地面按 `ARRIVAL_PLATFORM[dim]` 垫平台（下界/末地黑曜石、天域萤石）。
- **传送门核心**：`src/core/Portals.js` 纯 World 操作（框校验/点火/搜门/建门/拆门），游戏时序在 `PortalSystem`（`_tryLightPortal/_tryPlaceEndEye/updatePortals/updatePortalParticles/_usePortal/_useGatewayPortal/_afterPortalArrival/_resolveArrivalY` 自 B30 起迁至 `src/player/PortalSystem.js`，Game 留薄门面；穿越三件套 `_portalTimer/_portalArmed/_portalCooldown` 与 `portalOverlay` 留 Game）。`detectPortalInterior` 用轴无关 u 偏移；框内 ≥2 宽 ≥3 高、封闭，从点击面外邻格起检；传送门发光阈值 `light:13`；`portal` 方块 solid:false+transparent+cross（end_portal cube+light:15）。穿越门控三件套：站门 2s（末地门即触）、`_portalArmed`（到达置 false，离开门体才回 true）、`_portalCooldown` 4s；start() 复位三件套，start 完成后 `_afterPortalArrival` 置到达态。`removeConnectedPortals` 挂在两处破坏路径（creative/survival），新增破坏入口（爆炸等）也要挂。
- **末地环激活**：`detectEndRing` 扫 5×5 窗口（点击格可落环任一边，**窗口原点枚举 [-4..0]**），12 环位 ∈ {frame, frame_eye} + 中心 3×3 空气；右键无眼框 → setBlock frame_eye → 复检 12 眼 → `fillEndPortalCenter`；散框不耗眼。要塞预填 30%：`hash32(...,2027)%100<30`。末影之眼链：blaze_rod→2 blaze_powder，blaze_powder+ender_pearl→ender_eye（shaped）。
- **无天光维度（下界）**：`!hasSkylight` → 填恒定 `ambientSky`（下界=5）+ 方块光源**独立播种**（勿把光源播种并进天光分支）；`onBlockChanged` 跳过天光通道；`getSkyLight` 未加载兜底 ambientSky。冒烟必须断言 `getBlockLightAt(光源格)==15`。
- **虚空与坠落**：`Physics.collide` 的 y<-10 → y=100 安全网在 `hasVoid` 维度必须跳过（否则到不了 -16 虚空伤害线）；`EntityPhysics` 怪物 y<-10 → dead 保留。虚空伤害 `dimDef.hasVoid && y<-16` 每秒 6 血（持续伤害不走红屏）；重生 = 当前维度出生点，不跨维重建；末地 respawn 分支 `switchDimension('overworld')`（防末地软锁）。`spawnScanTop`：下界 200（基岩天花之下）；有天花维度的实体落点要「下探穿悬挂体」（trySpawn 与 `CommandPanel._spawnMob` 两处；`findGroundY` 同理会命中天花）。
- **生成器**：
  - 下界：y0/y255 基岩 + 2 格壳；三通道 3D 噪声世界对齐 4 格网格 + 三线性；空腔 `c>0.46` 或 `a²+b²<0.010`；y≤31 熔岩海；表面斑块 soul_sand>0.30 / gravel<-0.42 / 熔岩缘 6 格内 6% 黑曜石；荧石挂顶（上方实心 netherrack + 3D 噪声>0.52）；air 14-17%、荧石 ~100/区块。`generateChunk(chunk, decorate=true)`，出生探测/结构选址探针必须传 `decorate=false`（防递归）。灵魂沙峡谷盖层只置换 NR（向下 3 层）。要塞选址：从 y=150 下探穿悬挂体取首个暴露地面，9 列做 ±8 聚类取最大簇（≥4 列，中位数定位）。`pickNetherSpawn`：要塞平台 70% 烈焰人/20% 猪灵/10% 凋零骷髅；峡谷 45% 凋零骷髅；荒地 85% 猪灵。中立怪（`Mob.neutral` 25s 激怒 + 16 格同族传播）、悬浮怪（`Mob.flying`）。
  - 末地：透镜主岛（r~60、顶 64±3、厚 (1-t²)×22+2），黑曜石柱环 6-10 根（r 25±4、高 74-95、顶荧石；**柱顶+2 是水晶硬约定**），外岛为 96 格锚点场（`_cellHash` 派生 0-2 岛心，58% cell 有岛；`_anchorCache` ≤4096）；`outer.rad ≥ 28` = end_highlands；`outerAnchors()` 是折跃门选址唯一来源；出生探测上限 y=72。`DragonAI` circle/dive/perch 三态（perch 在低血<40% 栖息存活水晶柱顶回血 4/s）；龙败链 `MobManager._fireDragonDefeated` 幂等，三个入口都挂；击败判定 `world.dragonDefeated OR _endPadExists()`；击败标记三处同改（SaveSystem.save / _composeSwitchLoadData / start 恢复）。`PORTAL_KINDS.gateway`（bedrock/end_gateway）+ `DIM_PORTAL_KINDS.end = ['end','gateway']`；`gatewayPlacements(anchors,4)` 角度均布 4 对；站入探测脚下格（`cellId(-0.3)`）+1s；`_useGatewayPortal` 角度最近配对；`_ensureGateways` 幂等。`end_gateway` 去 cross 走立方面渲染（黑洞星空纹理），solid:false、light 15、ambientParticles 绿色星尘。
  - 末地城 `end_city`：cell16/chance0.6/attempts2，`end_highlands` + 9 列平坦全距 ≤8（勿收紧回 6）；双层紫珀塔 + 2 箱 + 紫颂花园；rng 门 40% 末地船（船长箱 FORCED 鞘翅）。潜影贝 `MobTypes.shulker`（stationary，0.6s 蓄力→直线判定 4 伤 + 击退，2.5s 间隔，无投射物实体）；生成走 `updateEndCitySpawns`（200 格清扫）。紫颂果 food 4，`_chorusTeleport` ±8 格下探安全地面，落地清 velocity。`PortalOverlay` 纯表现层，opacity=0.25+progress*0.75；未武装不显特效。`DragonAI`/`WitherAI`/`StormColossusAI` 需处理创造/旁观玩家（B62）。
  - 天域：低频 2D fbm 独立浮岛（阈值 0.40，岛列占比 7-10%），`max(dome, noise)` 原点保底出生岛（findSpawn 三 seed 同为 (0.5,97,0.5)）；正常天光昼夜；云层 190；hasVoid。天域内容（方舟/气流/云绒/生物/守誓巨像/复潮终局）见 §五 与 [narrative-design.md](../archives/narrative-design.md)。
- **维度档案与永昼**：`applyDimensionProfile(dimDef)`（fixedColor/天体/云高度；`noDayCycle` → isDay 恒 false、isNight 恒 true、getLightLevel 走 `skyLightLevel`）；`Settings.applySettings` 云开关改写 `sky.cloudsEnabled`（Sky.update 与维度显隐相与）。`setAetherDuskProfile(on)` 运行时改 dimDef（复潮：fixedColor→null/polarDay→false/skyLightLevel→null；on=false 回滚）；`applyDimensionProfile` 是一次性快照，改 dimDef 后必须重跑，且 start() 中在它之前调用。`aetherDusk` 持久化三路：存档 / 换维透传 / `AETHER_STATE` 消息 + `roomSnapshot` + `WORLD_INFO` 三处；**单机只信存档字段**（防跨存档泄漏），联机保留 WORLD_INFO 权威，returnToMenu 复位 false。`finaleDone` 同理持久化；纹章佩戴（`emblemWorn`）严格门控 finaleDone（无敌 + 创造式飞行 + 基岩心形，仅 post-game）。
- **天空档案**：`Sky.applyDimensionProfile` 一次性快照；`noDayCycle` 维度时间行显示「无昼夜」。B59 起 `Sky.skyColors`（旧单色表，关闭/基础档与固定天色维度）与 `SkyGradient.SKY_STOPS`（完整档天顶/地平线双色）**并存**——勿改旧表。

## 四、流体模拟（`src/core/FluidSim.js`）

- **流动体 = 独立方块 id**（`water_flow_1..7` / `lava_flow_1..3`，等级 1 最强，源 `water`/`lava` 等级 0）——存档/协议/光照/modifiedBlocks 免费兼容，勿改元数据方案。
- 判定按 `def.fluidType` 不按 name；**BlockRegistry 白名单**：新增 def 字段（含 fluidType、updraft 等）必须同步白名单，否则静默丢弃（曾真出）。
- **扰动触发**：仅流体格或其 6 邻被 setBlock 改动时入队（`fluidSim.onBlockChanged`）；静态海洋/岩浆海不自发流动；`_finalizeChunk` 把 modifiedBlocks 中流动等级格再入队（防重载断流）。
- **供给重算**（`_simulate`）：期望等级 e = 上方同型流体 ? max(1,上方等级)（垂直零衰减）: 水平 4 邻最小等级+1；e<当前直接升级；e>当前逐级 +1 消退（超上限变空气）；e==当前扩散。扩散优先向下（下落满强=1），有下落出口不水平扩散；下方同型流体直接 return。
- **相遇固化在扩散目标位判定**：水→岩浆源=黑曜石、水→流动岩浆=圆石、岩浆→水=石头；勿做「水 tick 主动扫邻岩浆」（确定性交替步进会使岩浆→水规则不可达）。
- 节奏：水 250ms/步、岩浆 500ms/步，每步队列预算 256。联机 host/单机权威（客户端 `fluidSim.muted=true`）；模拟内写入经 `FluidSim._apply` 走 `BLOCK_SET_BATCH`（250ms 覆盖合并）；服务器按消息计限速（field `block` 档 900/min）。
- **M2 部分水位**：水面高度 = 上方同型流体 ? 1.0 : `(8-level)/9`；顶面贪心按 `(y,高度)` 分层；同型顶/底面恒剔、侧面仅同高剔；岩浆走 solid 管线同样降高；顶点 y 断言容差 ≥1e-4（Float32）。
- 验证锚点：seed 20250903 平台 y=100 放源 → 曼哈顿 d 级 flow_d(d=1..7)，切源 24 步全消；自然海面 64.889；`tests/player-world.mjs`。

## 五、天域篇章要点与 Build 20 修复

- **天域内容**：星髓矿/块、云绒块（免摔落）、风纹石碑、恒昼祭坛、潮心祭坛、风阵块、气流（`updraft` 白名单字段；renderType cross + 二值 alpha，solid 材质用半透明像素会变实色块）；cloud_lamb/gale_hawk/tide_echo/storm_colossus；漩风井/天海之门/神殿内殿/引路碑/鲸骨冢/回响遗迹等结构；石碑 9+1+1 章（复潮章浮现、归云章）；`steleStack(x,y0,z,dim)` 四格形制单一来源（底座=维度特色：主世界苔石/下界岩浆块/末地紫珀/天域星髓；碑位注册键取碑体格 y0；碑列条目追加在 blocks 末尾）；`STELE_CHAPTERS` 表尾追加新章（不改旧章/不动 finaleDone）；`steleChapterAt` 兼容。
- **Boss 链**：守誓巨像 `StormColossusAI` rise/guard/storm/rupture（66%/33%，HP 160）；host 权威生成/攻击/击败；风拽光环 `Game._updateColossusAura` 各端本地玩家结算（B30 起在 `AetherFinale.js`）；风弹复用 wither_skull 通道（payload `k:'gale'`）；震地 `COLOSSUS_SLAM` 事件式；风阵块放置 `_writeGaleColumn` 上方 12 格、拆块 `_clearGaleColumn` 逐格 setBlock（联机自动上报）。
- **天域复潮终局**：复潮仪式（三残页 + 心核碎片×3）→ 祭坛置换 `tide_altar` + `applyAetherDusk(true)` + 第九章；`AetherFinale.js`（复潮/候潮献证/听潮门控/纹章发放/四界同潮窗口与四段粒子）；状态 `aetherDusk/finaleInfo/world.finalePrimordial/world.finaleDone/player.emblemWorn` 留原主；`get _finaleTide()` 只读访问器供 CommandPanel 探针。`finale-tide.js` 60s 时间窗四界分段并行（纯客户端，不进存档/账本）。
- **Build 20 修复**：石碑四格形制（14 处碑位原位升级，净空逐一核对）；`end_gateway` 去 cross；永昼跨存档泄漏（单机只信存档字段 + returnToMenu 复位，见上）。
- **B30 轮 8 迁移**：`PortalSystem.js`/`Summoning.js`/`GlideWind.js`/`Endgame.js`/`AetherFinale.js`/`Placement.js`/`Projectiles.js`/`Beacon.js` 等已从 Game 拆出（门面委托），细节见 [progression.md](progression.md) 与 [gameplay.md](gameplay.md)。

## 六、世界账本与热路径（`World.modifiedBlocks`）

- **分桶索引（B30 F7）**：`src/core/ModifiedBlocks.js`（extends Map，`_chunkIndex: "cx,cz" -> Set(键)`，桶空即删）；`World.applyModifications` 走 `ledger.keysInChunk(cx,cz)` 快路径，只有 `typeof keysInChunk === 'function'` 才用索引，否则全量遍历；`_applyLedgerEntry(chunk,key,id)` 是唯一单条重放入口；`World.dimBucket(store, indexed)`：indexed=true 产 ModifiedBlocks，其余产普通 Map（旧存档/联机账本普通 Map 仍可重放）。40k 条账本 169 区块 10ms（旧 2356ms）。
- **写入路径纪律**：任何写 modifiedBlocks 必须走 Map API（set/delete/clear），不得直接改内部结构；键格式 `"x,y,z"` 由 `src/core/posKey.js` 唯一编解码（`posKey/parsePosKey`），勿手写 split；`parsePosKey` 只认 3 段。
- **待处理队列键化（F12）**：`RedstoneSystem.pendingUpdates` 与 `FluidSim.pendingWater/pendingLava` 均为 `Map<posKey,[x,y,z]>`；键格式必须与外部消费者（服务器/存档账本键、`FluidSim.rehydrate`、`NetworkManager._fluidBatch`）保持不变。
- **Replay/落盘**：`Room.replayBlocks()` 回放改为 `BLOCK_CHANGE_BATCH`（REPLAY_CHUNK=512，`bufferedAmount>1MB` 时 50ms 让出事件循环、块内取账本现值）；世界落盘三分法见 [multiplayer.md](multiplayer.md) §落盘。
