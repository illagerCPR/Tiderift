# 历史实施档案：审查、计划与交付记录（Build 30–64）

> 只读归档。记录各批次的背景、已定决策、红线、交付结果与偏差；**现行可执行的防回退规则以 [AGENTS.md](../../AGENTS.md) 与 `docs/agent-notes/` 为准**，本文不再重复实现细节。原逐轮计划中的行号、测试计数与过程日志已删去。

## Build 30：全项目审查与 9 轮修复

- **审查（2026-10-17，基线 Beta Build 30，master @ `e7b9a17`）**：三路并行深审（前端核心/服务器联机/工程文档），共 40 条（高 11/中 17/低 12）；全部高优先级经二次实证。**修复路线**：服务器安全加固 → 前端泄漏收口 → 工程卫生 → README 出仓；长期渐进（F3 拆分、runner 归一、联机打磨、前端模式归一、覆盖补强）。
- **已定决策（D1–D7）**：四批各为一轮；每轮 `node --check` → 跑批全绿 → 签名提交 → push → CI 绿；Build 递增与 Release 单独批准；审计与计划入库；四批后再递增 BUILD；README 只留用户向；长期项排为轮 5 联机打磨、轮 6 前端归一、轮 7 工程与覆盖、轮 8 F3 拆分；E11（three 升级）/E14（i18n 组织）判定不做。
- **轮次与结果**：轮 1 服务器加固（S1–S5：顶层异常兜底/畸形 Host 400、restore 内层校验、原子落盘+corrupt、admin XSS、CREATE/JOIN 旧房与 hostId 守卫）；轮 2 前端泄漏（F1/F2/F4）；轮 3 工程卫生（计数失真/钉值收敛/测试入口/包名）；轮 4 README 出仓；轮 5 服务端打磨（S6–S13：限速扩档、皮肤代理加固、落盘节流、回放打包、删房清理、协议版本协商、心跳热读、入口防御）；轮 6 前端模式归一（F5–F12：CursorOverlay、raySphereHit、modifiedBlocks 分桶、dispose 复用、常量、Boss 血条数据源、世界输入门控、待处理队列键化）；轮 7 工程与覆盖（E4/E5/E6/E8/E9/E12/E13）；轮 8 F3 Game.js 拆分；轮 9 既有缺陷 H1/H2。
- **F3 拆分**：形态 = **门面委托**——Game 保留同名薄门面，逻辑迁入 `src/player/` 域模块（Summoning/GlideWind/Endgame/Projectiles/Beacon/Placement/PortalSystem/AetherFinale/InteractionController），外部依赖面与 `window.game`/tests 绊线保持不变；Game.js 3769 → 2273 行。迁移前先建行为回归网（`tests/lib/game-env.mjs` + `tests/game-behavior.mjs`，步 0；共享环境模块必须放 tests/lib/ 子目录）。顺序：小域先迁，InteractionController 最后并先显式化「点击已消费」四态协议（30 处 `controls.mouse*` 置位原位置逐字保留）。假环境边界：渲染零覆盖、无 pointer lock、Worker 模拟、LAN/非主世界/怪物战斗/存档往返未覆盖——不得据此宣称行为全覆盖。
- **轮 9**：H1 放置重叠守卫只对可放置方块生效（移入 `if (blockDef)`，弓/末影之眼/杂物右键恢复）；H2 `Raycast.cast` 消费 `includeFluid`（空桶舀源流体可达）。**实施中发现未修**：`_placeDragonEgg` 非幂等（现状由 game-behavior J7 钉住）；game-behavior 末尾重复两行 shutdown（幂等无害）；Game.js 两处既存死 import；`applyColossusSlam` 门控与 Player.hurt 重复（冗余非缺陷）。`src/world/finale-tide.js` 注释漂移已订正。

## Build 32：第二次项目审查与 4 轮修复

- **审查（2026-10-19，基线 Build 32 @ `4a58acf`）**：范围 = 联机账本/重连/换维/跨存档/资源释放；确认 8 项（高 6/中 2）：B32-1 联机挖掘空气记录未落账本无法持久保存；B32-2 远端方块修改在区块重载后消失；B32-3 异维断线重连后两端维度不一致；B32-4 背压回放可能把旧维度数据发到新维度；B32-5 潜影盒掉落物回放遗漏内容；B32-6 联机终局状态污染后续单机存档；B32-7 换维快照清空床重生点；B32-8 世界销毁遗漏共享材质/图集纹理释放。现有针对性套件全绿说明这些**状态转换场景**存在覆盖缺口（未运行清状态的 `npm test`，内存探针未写真实存档）。
- **修复计划与结果**：轮 1 方块账本完整留存（B32-1/2）；轮 2 回放绑定生命周期（B32-4）与重连先恢复维度/权威（B32-3，需匹配代次维度快照与应用确认后才恢复交互）；轮 3 掉落物完整序列化（B32-5）与终局缓存归属/清理（B32-6）；轮 4 换维保留床重生点（B32-7）与世界资源所有权/dispose（B32-8）。验收强调状态转换（重新加入、区块重载、换维往返、断线重连、跨存档）而非单次操作；浏览器验证了断线、晚加入潜影盒、锁期拒绝与补发、床/资源释放/跨存档不继承。

## Build 34：New Horizon Part.1（A/B/C）

- 来源 `Idea-WV1-New-Horizon`；**三个开发里程碑、一个 Build/Release**：A 四界游记（保持 Build 33 提交）、B 旧航路修复（保持 33）、C 御风竞速（自身提交升 34 并发布，说明汇总 A/B/C）。
- **共同约束**：既有 `aether_tower` 选址/几何/箱子/碑文不漂移（修复 ≠ 改旧塔，航标是新方块+标记）；发现须由真实世界交互触发（命令面板/调试章节不得算探索）；单机进存档、房间共享状态由服务器校验/落盘/回放；个人探索/成绩独立，不可把无限增长数据塞进高频 `player_state`；新方块/状态尾部追加；UI、监听器、粒子、纹理随生命周期释放；联机键含房间/维度/坐标/稳定昵称，换房换维重连重启不得混入旧数据；服务端限制坐标/数量/文本/结构。
- **A 决策**：维度分桶已探索区块格（压缩/稀疏）+ 发现（维度+类型+锚点幂等）+ 已读章节 id（正文仍从 `STELE_CHAPTERS` 取，不存译文）+ 个人/共享标记；未到区域不显示；打开/缩放地图不生成区块；个人标记仅本人，分享需明确操作，服务器清洗广播；删除/冲突/重建清理明确。
- **B 决策**：只对既有 `aether_tower` 开放，键=天域+类型+锚点；三阶段一次性（重复点击/断线重发/并发不得双重扣料/跳级/重复奖励）；新航标与原荧石照明区分；导航只指向同维确定候选塔，找不到不伪造；航路记录/铭牌/装饰为主，不动终局纹章门控。
- **C 决策**：同维起终点+有序检查点；赛道有稳定 id 与修订号，名称/点位范围/条数/长度受限，跨维点位拒绝；单机存档/联机房间账本（创建者或 op 编辑删除），更新同步；编辑赛道使旧成绩与旧修订分离；方块挖掉要失效提示；主动报名并从起点开始、按序检查点、单调时钟；暂停/死亡/换维/换房/断线/编辑取消；创造飞/纹章飞与鞘翅赛道分别标识或限制；服务器只做结构与上限校验，界面不宣称验证轨迹；公开榜/幽灵回放/防作弊另评审；赛道可在游记中作标记管理。

## Build 35–37：New Horizon Part.2–4（E、D、F-1、F-2、G）

- **拆分判据**：权威面（该新增谁模拟）、世界数据、闭环可验证性、失败隔离。**Build 35 = E（保持 34）+ D（升 35）**——D 奖励发 E 蓝图，闭环「解谜→蓝图→建造」必须同 Build 且 E 先做；**Build 36 = F-1 + F-2**（引入服务器固定节拍权威物品流且熔炉内容首次进账本，最高风险，独占 Build）；**Build 37 = G**（只做可见现象与记录，不新增协议/账本，红线不改地形/水位/方块/光照，最后收尾）。
- **假设/边界**：D 三种机关房分布主世界/下界/天域（末地首版不加）；允许挖掘绕过，不设硬门禁；E 首版上限边长 32/体积 32768/压缩串 16KB/每房 24 张、材料只统计背包、不做自动建造；F 首版不做矿车/分类器，漏斗服务器 tick 权威、客户端只播动画；F-2 熔炉内容入联机账本；G 不动地形/水位/既有生成随机流。
- **结果**：E 蓝图与材料清单（Build 34 保持）、D 可解遗迹（Build 35，三种机关+房间账本+纪念+蓝图）、F-1 漏斗与容器搬运（Build 35 保持）、F-2 熔炉进出料（Build 36）、G 局部潮候（Build 37）。实现见 agent-notes。

## Build 38：局域网打磨三项（L1/L2/L3）

- 来源 LAN 设计阶段 12 候选；**三项合一个 Build**（用户 2026-10-23 决定）：L1 Tab 玩家列表（先补 `player_state.rtt` + `joinInfo.rtt` + `_roster`，按住 Tab；原设计「ping 一览」前提不成立）；L2 服务器性能面板（`server/stats.js` 每秒点/60 点环/空房回收 + `/api/stats` + 面板 canvas 双折线；**出向钩子实际在 `Room.sendTo`**）；L3 私聊与队伍（`CHAT.ch/to` + `TEAM_*`/`TEAMS`，会话级内存、上限 8、队长离队解散）。**废弃**远端玩家盔甲同步；U-1 排到 Build 39 独立成批。约束：三项不落盘/不进 roomSnapshot；协议纯新增不升版本（除非既有字段语义变更）；UI 进 `_anyInputBlockingUI`；i18n 10 包。
- 交付时确认：单人按 Tab 也需 preventDefault；性能面板只读；私聊/队伍重启即清。

## Build 39：U-1 实体方块贪心合并

- **决策 D1**：无法取得真机帧时间基线（开发环境无 GPU、headless 软渲染无参考价值）→ 改用**硬件无关指标**（面数/顶点削减率 + 同环境构建耗时 + 采样公式等价断言）；真机帧时间留给 Windows 侧。**D2**：图集 UV 无 mipmap → 全量合并 + 着色器 UV 平铺（不设跨度上限）。
- 结果：面记录桶 + `_emitGreedyFaces`（`ChunkMesh.js`），四角 sky/blk/ao 全等且非流体/非自发光；六方向切片；顶点属性 `aUvTile`；片元 `fract` 图集平铺；`uAtlasSpan` 构造期推导；Worker 按 `Object.values(g)` 转移属性。实测 solid 顶点/四边形各 −31.0%，`_collectData` +2.1%。偏差：多排除流体/自发光面；新增 `RenderQuality.greedyMesh` 调试开关（默认 true）；视觉等价改用可复算证据（属性逐位 + 采样公式最大偏差 3.1e-7）；跨度走 uniform。回归 `tests/rendering.mjs`。

## Build 40：贪心合并贴图拉伸修复

- **结论**：几何与光照判据正确，仅 `FACE_UV_AXIS` 把纹理 u/v 物理轴写反（`u=axisOf(c0,c1)`/`v=axisOf(c0,c2)`），导致非方形合并区 `repU/repV` 互换、16×1 长条拉伸；方形合并区（w=d）前后逐像素相同，B39 只测 16×16 平板故漏检。
- **改动**：`FACE_UV_AXIS` 改为 `u: axisOf(c0,c2)` / `v: axisOf(c0,c1)`；补 `greedyMesh` 随 quality 下发到 `MeshWorker`（此前 Worker 恒默认 true，调试开关无效）；**新增 RenderQuality 开关必须同步派发链路**。回归用独立 oracle（从 position 反推 rep 跨度，不复用 FACE_UV_AXIS），覆盖 8×16/薄板六面/天光切分；负控回退 B39 写法必红。A/B 对拍修复前 19.09% → 0.16%。未改 `fract` 方案/图集；远处掠射角闪烁属 B39 既有特性，待另立批次。

## Build 41：灵魂出窍 / 第一人称手臂 / 皮肤链路

- **范围**：M1 灵魂出窍（用户原话「在不移动人物、人物视角的情况下，摄像机离体查看（可穿墙）」）+ M2 第一人称手臂 + M3 Pages 按用户名取皮肤 + M4 皮肤映射复查；顺序 M4 → M2 → M3 → M1。用户拍板：快捷键 P + 面板按钮；出窍期间身体无敌+不饿不淹；相机基础 10 m/s、Ctrl ×2；CI 绿后直发 `beta-build-41`。
- **M4**：以 skinview3d 3.4.2 `setUVs` 为 oracle 比对 6 部件×6 面×4 角=144 点；B41 前 72 点不一致全在 back/top/bottom；唯一零差异方案 `top[U,V]/bottom[U]/back[无]`；`partRects` 本身正确；legacy 64×32 补位规则（左肢 base 镜像右肢、overlay 直拷 base、head hat 保留原样；image 源算子先于 canvas 源算子）。
- **M2**：长轴 Z 误配 Y 皮肤；改 `BoxGeometry(0.16,0.42,0.16)` + `buildPartBox` 按 FACE_MAP 逐面写入 + 绕 X 转 π/2+0.55；偏差：手臂抬到 (0.42,-0.30,-0.60) 进视野、手持挂点 z=0.12/scale 0.20。
- **M3**：跨域图片必须 `crossOrigin='anonymous'`（否则 toDataURL SecurityError）；候选链收敛 `buildSkinCandidates`（联机代理→本机 3001→minotar→mc-heads→上传；Pages 不再请求必被拦的 :3001；镜像不给 slim 判定）；偏差：mc-heads 的 ACAO 浏览器被拒，minotar 排前。
- **M1**：位姿分离（`SoulView` 自持 position/yaw/pitch + `Player.updateCamera(world,view)` + `Controls.lookTarget`），绝不临时改 player.yaw；身体冻结清单；区块卸载跳过身体区块；6 处幂等收口；门控 cheatsEnabled（默认单机）；面板按钮先 hide 再 toggleSoul。新增 5 套件。

## Build 43：单人存档导出 / 导入（.tidersave）

- 用户拍板：gzip 单文件 .tidersave / 仅单人页槽位入口 / 弹窗选槽且覆盖二次确认 / 不做批量备份 / build 高于客户端一律拒绝。
- 范围：按槽位导出 gzip、导入任意槽、全链路校验净化、10 语言、node 回归。不做联机房间存档、云端、批量整机备份、缩略图、导入后自动开局。
- 格式：gzip(UTF-8 JSON 信封 `{format:'tiderift-save',fileVersion:1,app,build,exportedAt,slot,save}`)；save 原样搬运；识别顺序 magic→文本，信封/裸存档/not-a-save；文件名 `Tiderift-save-<槽>-<YYYYMMDD-HHmm>.tidersave`；无 CompressionStream 降级未压缩 .json。数据层 / UI 流程 / 校验红线 / i18n / 回归见 [ui.md](../agent-notes/ui.md) 与 `tests/content.mjs`。

## Build 48：村庄双格床 / 门可通行 / TNT

- 诊断实测：村庄床只一格（写的是 `white_bed` = 床尾朝北）；开门门洞可用横向窗口仅 0.2125m 且偏心（近 V 形）；TNT 几乎空壳。
- **方案**：A 村庄床写头尾双格（坐标写死零 rng，不改方块 ID/形制表）；B 开门态 `passable`（`solid` 保持 true，三个碰撞函数跳过），`SMALL_STEP=0.6` 恒可踏越（0.6~1.0 才受 autoJump 门控），关门仍不可踏越（`maxBlockTopIsDoor`）；C TNT：新方块 `tnt_primed`（ID 223 尾部追加，`baseBlock:'tnt'`，提亮三面，存档归一化回 tnt）、打火石/红石/连锁三激活（红石只回调）、引信 4.0s 帧率无关/未加载冻结/挖换取消、爆炸半径 4 跳过 hardness<0 与 blastResist≥1200、伤害 26(1-d/8)、击退 14/7、玩家 `knockback` 独立通道、怪物伤害专用入口、表现（白罩/火球/烟/白闪/震屏/音效）、联机走既有 block_set + BLOCK_SET_BATCH。
- 红线：新方块尾部追加；村庄 rng 零变化；不加设置开关、不改地形/水位/光照、不升协议；发布前 BUILD=48。回归 `build48-bed-door`/`build48-tnt`。

## Build 58：教程与成就 + 创造栏行距修复

- 用户指派三项一个 Build。**决策**：D1 进度按存档独立（存 `save.progress`，联机会话级）；D2 未解锁显示「??? + 解锁提示」（教程章显示标题+提示）；D3 H 键+暂停菜单「手册」两页；D4 教程只写怎么做、不解读世界观。实际 12 章（基础 10+额外 2）、成就 19 项；未升存档版本（纯附加字段）；文本/事件接线/持久化/额外内容闸口/横幅/手册/行距 CSS 见 [progression.md](../agent-notes/progression.md)。红线回退：不解读世界观（禁用词绊线）、不改存档语义、不做协议同步、不改内容/地形/光照、额外内容 fail-closed、一次性判定、UI 门控、版本只改 BUILD。

## Build 59：光照系统重构（完整档接近原版风格光影）

- 用户口径「原版光影，特指原版 mod 光影」（BSL / Complementary / Photon 一类），不是 MC 原生无光影画面；目标是把同一套光贯穿地形/水/实体/后处理。
- **目标特征表**：lightmap LUT（天光/方块光分色、vanilla 曲线）、天空渐变+地平线暖光、统一方向光+软阴影+月光、实体与地形同套光照、彩色方块光（D2，可降级）、水深度色/法线/反射分层、重新标定泛光/曝光、保留体积光/云影；不做 SSAO/光追/体积云/天气/景深/运动模糊/TAA。
- **红线**：关闭档逐像素不变、基础档只保留现状（实体例外：统一实体材质对所有档生效，跟随同档公式）；地形继续 MeshBasic+onBeforeCompile（不 Lambert/Standard、不每区块新建、不切档 markAllDirty）；光照纯客户端不进存档/协议；不改方块 ID/生成/存档/协议；性能 draw call ≤3.0×（现 2.76×）且新 pass 有门控，单区块 ≤9ms，新增顶点属性 ≤4 字节；共享材质/uniform 纪律。
- **交付偏差**：彩色方块光未做（独立一轮，后由 B60 完成）；曝光重标定未做（实测过曝 0.06%，保持 1.0，正午偏白源于 ACES/太阳光晕，通过加深天顶色处理）；设置面板只新增软阴影；高度雾用 `<fog_fragment>` 逐片段实现。
- 验收 7 组固定机位、定量阈值（off/basic 差 <0.3%、过曝 <1.5%、晨昏 R−B>8、天顶↔地平线 >8%、实体/地形 ≤5%、阴影方向 <5°、水浅深 >10%）与新增 5 套件。实现见 [rendering-animation.md](../agent-notes/rendering-animation.md)。

## Build 60：彩色方块光 / 色调映射曲线 / Release 构建去重

- **决策**：D1 只覆盖 `def.light>=13` 光源；D2 每格 1 字节调色板索引懒分配、仅完整档；D3 同强度多源调色板近似混合；D4 颜色归一化 max=1 亮度守恒；D5 先试 Khronos Neutral，不达标回落 AgX；D6 CI 去重去掉 tag 触发。**红线**：关闭/基础档逐像素不变；光照不进存档/协议；不改方块 ID/顺序；色号存储 ≤3 字节/格；LightingModel 是唯一曲线真相；`_flood` 标量路径逐字不变；不做 SSAO/体积云等。
- **结果与偏差**：彩色光达成（开彩色 海晶灯侧 R−B −25.9/火把 +42.3；关彩色 +11.2/+35.6；总亮度 158→158）；**R3 未换曲线**（实测 ACES 最保色，Khronos Neutral/AgX 更灰；`ToneMap.js` 与套件撤除，不留死代码）；R4 docker.yml 去重（后续 B63 又统一改为 tag 触发，因 GitHub GITHUB_TOKEN 防递归）；新增坑：`addPortalPane` 被批量正则误伤（游戏行为套件抓出）、GLSL 双下划线保留标识符；天空蓝度入口是 `SkyGradient.SKY_STOPS`/太阳光晕，不动色调映射。

## Build 61：背光面阴影条纹修复

- 现象：村庄雪块背光面水平条纹（深色方块看不出，雪块近白才明显）。用玩家 .tidersave 原场景复现 + 逐项切断：关太阳阴影消失（detStd 5.42→1.24）、PCSS/偏移/LUT/云影均非原因；根因 = 阴影项施加在背光面（方向项已压暗仍查 shadow map，方块顶面深度阶梯导致逐 texel 翻转）。
- 修法：`#ifdef USE_SHADOWMAP` 内加 `dot(nrmW, shadowL) > 0` 门控，`shadowL = sunD.y>=0 ? sunD : -sunD`（白天太阳/夜间月亮，与 SunShadow 取反一致）；实体材质同源；**不得用 sunD 门控**（月光阴影失效）。不做 `smoothstep(0,0.12,ndl)` 强度缩放（另立项）。红线：关闭/基础档逐字节不变（uShadowOn 恒 0）、受光面阴影逐字不变、光照纯客户端。回归 `rendering.mjs`。

## Build 64：交叉面双面绕向 + GitLab 发布自动化

- **交叉面**：solid/light 为 FrontSide 单层薄片，旧实现每交叉面只写一组绕向，-x 象限两片全背面被剔除（作物/火把整片消失或变细线）；修法每面追加反向索引；**不改材质为 DoubleSide**；同类 21 个 cross 方块一次覆盖；回归 `tests/rendering.mjs`。
- **GitLab**：`.gitlab-ci.yml` 改为 tag 触发（release + pages 两作业），`scripts/gitlab-release.mjs` 走 REST API 建/改 Release（不附产物），`scripts/release-notes.mjs --platform gitlab`；细节与陷阱见 [infrastructure.md](../agent-notes/infrastructure.md)。回归 `net-tooling.mjs`。

## 其他归档说明

- 原 `wiki-handover-prompt.md`（GitHub Wiki 增量更新交接提示词）为一次性操作提示，不承载设计/防回退结论，已移除；Wiki 内容以 README/docs 现行文档为准。
- 原逐 Build 的交付记录（含提交号、测试计数、行号、过程日志）不再保留；现行行为与本文件「红线/偏差」冲突时，以 AGENTS.md + agent-notes 与代码为准。
