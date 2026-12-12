#!/usr/bin/env bash
# run-all-tests.sh -- 一键回归：纯 node 套件（无需服务器）→ 清状态 → 起真实服务器 → 跑全部套件 → 停服（套件清单以本脚本内数组/循环为准，勿写死数量）
# 任何套件失败则整体退出 1；CI 与本地共用同一入口（本地须在 3001 空闲时执行）

set -u

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

# ── 纯 node 套件（不依赖服务器，先跑；清单即下面的数组，新增套件只加一行）──
PURE_NODE_SUITES=(
    structure-determinism      # 结构生成确定性回归（纯 node，不依赖服务器；放最前避免占用 3001 端口检查）
    loot-determinism           # T5 战利品/交易表确定性回归（纯 node）
    cave-determinism           # W3 洞穴生成回归（纯 node）
    biome-determinism          # 主世界群系回归（纯 node：确定性/在场占比/高山海拔锚点/相邻列连续性）
    dimension-determinism      # 维度地形生成回归（纯 node：下界等已实现维度的确定性/顺序无关/出生点安全）
    biome-scale-determinism    # 生物群系规模档位回归（纯 node：small 与旧版逐字节一致/档位单调放大/清洗兜底）
    portals-unit               # 传送门逻辑回归（纯 node：框校验/填充/拆门清波/自动返程门/账本搜门）
    nether-fortress            # 下界要塞结构回归（纯 node：维度作用域/记录自洽/布局确定性/区块落地/战利品表）
    nether-mobs                # 下界怪物回归（纯 node：类型注册/模型一致/生成表分布/中立悬浮标记）
    nether-steles              # 下界烬火纪基石（世界观批次 N1：ember_stele/mourn_tear/方块 lore/碑文跨维度 dim 完备）
    nether-structures          # 潮火之炉（世界观批次 N2：选址确定性/落地/三向注册/要塞碑位/FORCED 哀潮之泪）
    overworld-steles           # 主世界雨土纪基石（世界观批次 W1：moss_stele/page_rain/凋灵骷髅头 lore/雨土纪 3 章）
    overworld-structures       # 潮冢（世界观批次 W2：河段锚点选址/显式水填/三向注册/陆地零命中/FORCED 雨潮残页）
    end-islands                # 末地外岛锚点场回归（纯 node：群系在场/密度带宽/锚点确定性/群系方块同源）
    end-steles                 # 末地·无潮彼岸基石（世界观批次 E1：界纹石碑注册/彼岸碑文 2 章/拾遗者体系 lore/龙留白纪律）
    end-structures             # 拾遗者石环 + 主岛守望界碑（世界观批次 E2：密度预案/高原门控/三向注册/对拍/守望碑位/不变量绊线）
    endgame-content            # 终局篇 F1 候潮基石（原初祭坛/原初纹章注册、龙蛋 lore、i18n 盲区键、接线绊线）
    endgame-tide               # 终局篇 F2 四界同潮演出管线（段配置/包络确定性/还原纯度绊线/零持久化）
    endgame-finale             # 终局篇 F3 听潮仪式（门控真值表/状态序列化/协议链路/龙影绊线/BUILD 18）
    whale-barrow               # 鲸骨冢篇 K1（鲸骨块注册/归云章/solve 确定性/选址拒绝/箱表/探索列表绊线）
    build20-fixes              # 终局演出全维度/永昼泄漏修复）
    build21-skins              # 修复 B 挂点/皮肤管线接线/i18n 新键）
    build22-fixes              # Build 22 修复批次（overlay 双层对齐/第一人称手臂缩小/实体体素光染色/皮肤拉取日志绊线/i18n 改版）
    build23-menu-lan           # Build 23（皮肤面板输入框自适应加宽/鉴权账号收尾清理/主界面 LAN 状态组件）
    build24-fixes              # Build 24 wip（LAN 默认服务器设置/积雪针叶林树修复；不 bump BUILD）
    build25-fixes              # Build 25 回归（纯 node：树让位/村庄麦田/单机位多群系全景）
    build26-fluid              # Build 26 流体模拟回归（纯 node：等级往返/扩散/消退/水岩浆生成/批量通道）
    build27-doors-beds         # Build 27 床/门形制回归（纯 node：状态 ID 家族/白名单透传/红石切换/几何/碰撞/村庄配对/迁移）
    build28-block-textures     # B28 方块材质（定向面/多面纠偏 + 状态家族）回归（纯 node）
    build29-rename-icons       # B29 更名 Tiderift（Beta 版本格式/logo/引用面）+ 创造栏技术方块过滤 + 等轴图标回归（纯 node）
    build30-water-exit-air     # B30 水中上岸助推 + 氧气原版口径回归（纯 node：物理场景仿真/助推门限/陆上台阶保持/氧气 15 秒/溺水 2HP/s/接线绊线）
    build39-greedy-mesh        # B39 U-1 实体方块贪心合并（纯 node：均一平板合并到 6 面/天光切分不合并/aUvTile 对齐/平铺跨度/Worker 绊线）
    build40-greedy-uv-axis     # B40 贪心合并 u/v 轴回归（纯 node：独立 oracle 从顶点几何反推纹理 u/v 跨度，守非方形合并面不被拉伸）
    build41-skin-uv            # B41 皮肤六面 UV 回归（纯 node：144 个角色空间角点对拍 skinview3d 参考表 + 旧翻转负控）
    build41-legacy-skin        # B41 legacy 64×32 归一化回归（纯 node：左肢镜像补位/overlay 直拷/hat 不被顶替/无空洞）
    build41-fp-arm-uv          # B41 第一人称手臂朝向回归（纯 node：六面各就各位/长轴 Y/旋转后手在远端/正面朝上/负控）
    build41-skin-candidates    # B41 按用户名取皮肤候选链回归（纯 node：Pages 不再试 3001/镜像顺序/去重/编码/混合内容约束）
    build41-soul-camera        # B41 灵魂出窍回归（纯 node：位姿分离/相机跟随/穿墙/退出复原/门控与区块锚点绊线）
    build42-panel-settings     # B42 命令面板布局 + 自动跳跃设置 + 设置更名（纯 node：物理开关/AI 不受影响/布局与 i18n 绊线）
    build43-save-transfer      # B43 单人存档导出/导入（纯 node：gzip 信封/裸档兼容/V1 迁移/净化/防炸弹/容量/菜单接线/i18n）
    build44-anim-humanoid      # B44 玩家动作第一轮（纯 node：相位=位移积分/停步无阶跃/腾空/游泳/飞行/落地/冲刺/挖掘/姿态落点/确定性）
    build44-anim-fp-hand       # B44 第一人称手（纯 node：bob/挥动/连续挖掘/换手抬起/跳跃下落落地/游泳/冲刺/拉弓/关闭bob）
    build44-mob-rig            # B44 怪物骨架（纯 node：部件几何对拍独立 oracle/pivot 规则/体型判定全表/六种动作模板/攻击受击/确定性/接线绊线）
    build45-slot-backdrop      # B45 盔甲槽空槽纹样（纯 node：空槽显示/有物品隐藏/边界/不写 background 简写/接线绊线）
    build45-mob-turn           # B45 怪物转身平滑（纯 node：角度归一/跨接缝短边/单步限速/180°用时/接线绊线）
    build46-grass-path         # B46 草径（纯 node：尾部追加/形制 15-16/cellBox/创造分类/十一语/村庄两种变体路面/铲子铺径绊线）
    build46-fp-arm-overlay     # B46 第一人称手臂二层皮肤（纯 node：overlay 区域/外扩比例/真手部壳与资源释放/与第三人称同源）
    build47-mob-death          # B47 类原版死亡动画（纯 node：90° 侧倒 sqrt 缓动/单帧推进/躺平姿态语义/去缩放自旋淡出）
    build47-fly-lean           # B47 创造飞行前倾过渡（纯 node：起步与停止阻尼/帧率无关/模式切换连续/旧直映写法绊线）
    build47-grass-path-tex     # B47 草径改形"发黄的草方块"（纯 node：黄化草色/草唇 2~4px/与草方块与土区分/注册零漂移）
    build48-bed-door           # B48 村庄双格床 + 开门可通行（纯 node：床头尾配对/开门 passable 窗口≥0.38/关门挡人/小台阶不受自动跳跃开关）
    build48-tnt                # B48 TNT 激活·引信·爆炸（纯 node：尾部追加 223/衰减与免疫/4s 帧率无关/连锁错峰/红石只点燃/玩家与怪物击退/接线）
    build49-debug-hand          # B49 F3 调试屏 + 手持物品隐藏手臂（纯 node：朝向/区块/时钟/帧率计/行组装/真类手臂显隐/接线绊线）
    build59-lighting-model      # B59 R1 光照内核（纯 node：亮度曲线端点与单调/LUT 量化/粒子与 GPU 同源 evaluate/档位能力表/接线绊线）
    build59-entity-light        # B59 R2 实体光照统一（纯 node：统一材质注入/克隆不丢 onBeforeCompile/闪光通道/采样与地形同式/无 Lambert 绊线）
    build59-sky-atmos           # B59 R3 天空渐变与大气（纯 node：stops 表/插值连续性/光晕色/平色模式兼容/高度雾与接线绊线）
    build59-shadow              # B59 R4 方向光/软阴影/按需渲染（纯 node：昼夜方向/PCSS 结构/月亮影子强度/反射门控 Map 迭代/接线）
    build59-water-lightcolor    # B59 R5 水体观感（纯 node：水深色表单调压暗/四角深度染色/八度波纹/菲涅尔分层反射/零新增顶点属性）
    build60-light-color         # B60 R1 彩色方块光数据层（纯 node：16 色归一化/24 光源名字映射/Chunk 懒分配/带色 BFS 与移除清色/跨 chunk 带色/关闭档零分配）
    build60-light-color-mesh    # B60 R2 彩色方块光渲染层（纯 node：色号缓存/顶点默认暖色与调色板出色/aBlockColor Uint8 normalized/GLSL 声明与 mix 兜底/档位与 i18n/worker 与实体接线）
    build61-shadow-backface     # B61 背光面阴影条纹（纯 node：门控方向取昼夜月/日、位置与前置条件、实体同源、负控与低档位零依赖）
    build62-mob-target          # B62 ① 创造/旁观玩家不再是索敌目标（纯 node：旧目标当场释放/苦力怕引信/管理器即时清理/Boss 不俯冲不齐射/生存对照）
    build62-progress-lock       # B62 ② 命令面板教程与成就锁定（纯 node：冻结语义/解锁全部可见项/存档往返/旧档兼容）
    build62-sneak               # B62 ⑤ 左 Shift 下蹲（纯 node：动作器蹲伏权重与姿态/高度切换/isBlockedAt 几何/联机字段/源码绊线）
    build62-ui                  # B62 ③④⑥ 工作台形态·主界面精简·网页图标（纯 node：渲染分支顺序/卡片接线/文案移除/图标文件）
    build63-emote               # B63 ① 表情动作（纯 node：六种预置姿态特征/权重包络/叠加层接管/单臂外展落点/联机白名单与接线）
    build63-rtl                 # B63 ② 阿拉伯语 RTL（纯 node：语言→方向映射/贴边锚点镜像/钉 LTR 与 bidi/接线与源码绊线）
    build63-release-notes       # B63 ③ Release 自动化（纯 node：提交标题解析/分组/渲染/CLI/三条工作流接线与触发口径）
    build64-cross-double-sided  # B64 ① 交叉面双面绕向（纯 node：全 cross 家族 8 顶点 8 三角形/正反法线相反/8 方位覆盖/材质仍 FrontSide/同族薄片）
    build64-gitlab-release      # B64 ② GitLab CI 自动 Release（纯 node：tag 门控/说明 GitLab 形态/API 根推导/建与改两条路径/无本地泄漏）
    end-dragon                 # 末影龙 Boss 回归（纯 node：类型注册/柱顶水晶/DragonAI 状态机/击败链路/末地门控）
    end-gateway                # 龙败奖励链回归（纯 node：折跃门注册/选址/建门/角度配对/返程喷泉门/幂等门控）
    end-city                   # 末地城结构回归（纯 node：方块/潜影贝注册/选址漏斗/落地/箱子三向/loot 保底/确定性）
    aether-structures          # 天域三结构回归（纯 node：维度作用域/选址漏斗/落地/箱子三向/loot/确定性）
    aether-mobs                # 天域生物回归（纯 node：类型注册/模型/生成表分布/悬浮被动标记）
    aether-content             # 天域叙事基石回归（纯 node：方块/物品注册/分类/碑文章节表/石碑注册表/id 追加纪律）
    aether-boss                # 守誓巨像回归（纯 node：注册/状态机/齐射震地回调/图腾配方）
    i18n-parity                # 语言包三重校验（纯 node：10 包键集对齐/占位符对齐/静态∪动态键覆盖审计/重复键扫描）
    leak-guards                # 资源释放回归守卫（纯 node：unloadChunk 三 mesh 释放 / InventoryScreen dispose 接线 / _disposeWorld 单点收口）
    version-pin                # 版本钉值唯一来源（纯 node：BUILD/VERSION_LABEL 断言 + tests/ 无第二处 BUILD 钉值的元断言）
    framework-guard            # runner 样板唯一性元断言（纯 node：tests/ 与 server/ 各自只有一份框架，无复制粘贴断言样板）
    room-persist-replay        # 落盘节流 + 账本回放打包（纯 node：Room 直接实例化，不依赖服务器进程）
    net-message-guard          # 客户端消息入口防御（纯 node：parseServerMessage 脏输入 + _handle 空值不抛）
    net-block-ledger           # B32-2：远端方块修改写本地账本 + 区块卸载重载后保留且不回环
    net-reconnect              # B32-3：重连恢复握手顺序、档案位置优先级与世界门控
    ray-sphere                 # 共享球体射线纯函数（纯 node：命中/未命中/背向/相切/非单位方向口径 + 帧射线缓存与 UI 阻断清单唯一性）
    game-behavior              # Game.js node 级行为回归（轮 8 路标 B：boot/帧循环/射线链/生存挖掘/重开生命周期/地形确定性/无人守契约；假环境见 tests/lib/game-env.mjs）
    world-mod-index            # 修改方块账本分桶索引与热路径坐标键（纯 node：索引一致性 + 与旧全量扫描实现等价性对照）
    mob-ray-select             # 怪物球体射线选择 + dispose 复用 + Boss 列表（纯 node：与改前逐字实现随机对拍 + 源码唯一性断言）
    cw1-mesh-stability         # CW-1 区块边界稳定态收敛（纯 node：缺邻居构建 → 反向标脏 → 重建与参照构建逐顶点一致）
    ui-audio-smoke             # src/ui + src/audio import 冒烟（纯 node：最小 DOM 壳下全量 import + 跨模块具名导出核对）
    journal-unit               # B34 A 四界游记：Journal 数据模型（纯 node：清洗/幂等/上限/序列化往返/揭图/标记）
    waymarks-unit              # B34 B 旧航路修复：航标进度与塔身份（纯 node：阶段/清洗/递增一次性/材料缺口/同种子双端一致）
    race-unit                  # B34 C 御风竞速：赛道定义与顺序检查点判定（纯 node：清洗/校验/成绩/乱序折返高速穿过取消超时）
    blueprint-unit             # B35 E 蓝图模型/RLE/捕获/材料需求/个人与房间集合（纯 node）
    ruin-unit                  # B35 D 可解开的遗迹（阶段 1）：机关推导/判定/状态机/结构接缝（纯 node）
    ruin-reward                # B35 D 可解开的遗迹（阶段 2）：纪念方块/铭牌/奖励蓝图/领取去重/i18n 动态键（纯 node）
    hopper-unit                # B36 F-1 漏斗搬运纯算法（纯 node：方块 id 钉值/配置白名单/朝向/一堆 tick/满空不可堆叠/touched 去重/确定性）
    furnace-unit               # B36 F-2 熔炉进出料纯算法（纯 node：id 钉值/烧炼语义/追赶有界/漏斗进出料路由/快照恢复/权威 tick）
    phenomena-unit             # B37 G 局部潮候与稀有景象（纯 node：四维窗口/预兆 60 秒/观测累计/游记桶与一次性纪念/铭牌方块/红线守卫）
    extra-content-unit         # B51 R1 额外内容基石（纯 node：清单规范化/旧形态回落/未知 schema 拒绝/归属元数据/配方与结构闸口/World 清单同源/无全局串状态）
    docker-image-files         # 镜像服务器文件清单（纯 node：入口闭包 ⊆ runtime COPY 列表 / COPY src 红线 / 负控）
    industry-unit              # B51 R3 潮工最小闭环（纯 node：方块 ID 钉值/归属与配方/拓扑分量与超限/锅炉点火与空桶回收/供需效率降速/槽位动作/清洗/存档净化/接线绊线）
    build52-industry-unit      # B52 R1 潮工生产网络（纯 node：切割机/离合闸 ID 钉值/配方类型互不回退/网络闸门与环路与跨维/副产物确定性/指定槽位/机器状态原因/清洗与存档/绊线）
    build52-machine-ui         # B52 R2 潮工机器界面（纯 node：原因与槽位文案全覆盖/界面数据同源/右键与潜行分流/INDUSTRY_OPEN 与槽位校验/生命周期接线）
    build52-network            # B52 R3 潮工网络不变量（纯 node：离合闸红石观察/断开保温不丢料/两线并行/拆轴只影响子网/接线绊线）
    build53-filter-hopper      # B53 R1 分拣漏斗（纯 node：id 钉值/27 槽不变量/过滤只认同名/空滤全通/过滤格不流动/满箱回退/26 格缓冲/熔炉两向/守恒与确定性/World 索引/接线绊线）
    build53-harvester           # B53 R2 收割机（纯 node：id 钉值/前后几何/只收成熟作物/产物同源手割/未加载·无容器·放不下三种安全停止/原子入箱/一拍一格/World 索引/接线绊线）
    build53-gauge-limits        # B53 R3 潮压表与两道上限（纯 node：id 钉值 238/读数含锅炉·机器·断路位置/五种表状态/并网规模含断闸口径/512·128 常量/文案覆盖/预检与权威回滚绊线）
    build53-workshop            # B53 R4 潮工断坊（纯 node：注册与工业门控/残墙火把箱子/断坊碑四行/四格形制/箱子三向+loot 桶保底/确定性/旧结构随机流不变/布局无工业方块）
    build53-soak                # B53 R4 长时 soak（纯 node：切割机 64 原木精确守恒/断网保温/槽满即停 + 12000 步整线扰动不变量与确定性）
    magic-unit                 # B51 R4 四潮回响最小闭环（纯 node：仪台与焦点 ID 钉值/归属与配方/回响钳制与调谐/施法五关/风步落点裁剪/冷却/形状校验/存档与档案/接线绊线）
    build54-four-tides         # B54 R1 四潮齐备（纯 node：雨潮/无潮焦点 ID 钉值·11 语·配方只认魔法·四系不依赖工业/四支法术真值表/回潮不溢出/折步最远可站立点与不越墙不落未加载/落点形状校验/失败不扣回响绊线）
    build54-charge-feedback    # B54 R2 蓄力与反馈统一（纯 node：蓄力插值 0→上限·中点取整·脏值钳制·费用冷却不涨/四系都有蓄力收益/失败码表覆盖·10 语文案齐备·HUD 脉冲分路·通道与暂停作废绊线）
    build54-lifecycle-split     # B54 R3 死亡/换维规则与四类分流（纯 node：生命周期表留回响留冷却·清蓄力弹道缓降防护/冷却清洗/自我效果只作用本人/怪物单点结算/魔法 PvP 走既有闸门且服务器封顶/远端只表现/换维透传与重生清理绊线）
    build55-echo-ruins          # B55 R1 四维回响遗迹（纯 node：四类独立盐与维度隔离·关魔法零生成·标志材质与碑位留空·四表残片 FORCED·确定性·旧结构随机流不变·残片 ID 钉值与十语 lore）
    build55-advanced-tides      # B55 R2 四潮进阶（纯 node：四支 handler 复用·费用冷却均高于基础·蓄力上限·残片+基础焦点配方·ID 147~150 钉值与十语·落点上限 22·冷却认进阶 ID·溅射真值表与唯一玩家伤害入口·缓降上限由法术给）
    build55-echo-narrative      # B55 R3 回响碑/游记/蓝图（纯 node：四章追加表尾且旧章不动·十语碑文与蓝图提示·四格碑三向一致·blueprintFromBlocks 合法性/确定性/体素对拍/非法输入·读碑记图接线与游记回响段）
    extra-synergy-unit          # B56 R1/R2 双开联动（纯 node：压印机 id 钉值·双模块归属与单开拒绝·槽位路由·1:1 守恒·缺残片/缺压/产物满·风压超载真值表/账本有界/1.5 倍速·服务端两条写入路径·i18n 九键）
    extra-matrix                # B56 R3 四组合世界规则矩阵（纯 node：四种清单各自的创建/读取/导入导出/屏幕与配方可见性/门控真值表/换维透传/无串扰）
    build56-perf                # B56 R4 性能与资源收尾（纯 node：全关零常驻/满预算 512 方块的 tick 与拓扑预算/过载线性扫描/弹体与粒子池上限/dispose 释放）
    build57-polish               # B57 打磨批次（纯 node：创造栏固定高度/HUD 回响与翅翼去重叠/怪物 1 格台阶与 2 格挡墙绕行/GitLab Pages 流水线形状与本地环境禁词/全景额外内容单机位）
    build58-tutorial             # B58 R1 教程系统（纯 node：章节表与文本键/条件 DSL 真值表/渐进解锁与一次性/额外内容闸口/进度净化/横幅队列/存档与导入/世界观禁用词/接线绊线/ProgressSystem stub 行为）
    build58-achievements         # B58 R2 成就系统（纯 node：19 项表与分组/条件真值/一次性/额外内容闸口/横幅文案与排序/手册成就页/存档净化/事件接线/世界观禁词）
    build58-inventory-gap        # B58 R3 创造栏固定高度行距（纯 node：align-content:start/scrollbar-gutter:stable 绊线 + 44+2 行距几何契约 + 6 行/54 格可见阈值 + B57 固定高度不变量）
)

for t in "${PURE_NODE_SUITES[@]}"; do
    echo "=== $t ==="
    if node "tests/$t.mjs"; then
        echo "$t: OK"
    else
        echo "$t: FAILED"
        exit 1
    fi
done

# 测试非幂等：先确认 3001 空闲，再清空运行时数据保证干净状态
if (exec 3<>/dev/tcp/127.0.0.1/3001) 2>/dev/null; then
    exec 3>&- 3<&- 2>/dev/null
    echo "ERROR: port 3001 already in use. Stop the LAN server first (./start.sh server-stop)." >&2
    exit 1
fi
rm -rf server/world
rm -f server/config.json

./start.sh server >/dev/null 2>&1

# 等端口 3001 就绪（最多 10 秒）
port_ready=0
for i in $(seq 1 20); do
    if (exec 3<>/dev/tcp/127.0.0.1/3001) 2>/dev/null; then
        exec 3>&- 3<&- 2>/dev/null
        port_ready=1
        break
    fi
    sleep 0.5
done
if [ "$port_ready" -ne 1 ]; then
    echo "ERROR: LAN server did not listen on 3001 in time. See server-err.log." >&2
    ./start.sh server-stop >/dev/null 2>&1
    exit 1
fi

failed=0
for t in test-mp test-store test-admin test-stage5 test-stage6 test-stage10 test-stage11 test-idea2 test-emote test-profile test-idea4 test-t5 test-dim test-reconnect test-skinlog test-hardening-net test-hardening-edge test-hardening-store test-journal test-waymark test-race test-blueprint test-ruin test-flow test-furnace test-stage12 test-extra-content test-industry test-magic test-extra-synergy test-extra-matrix; do
    echo "=== $t ==="
    if node "server/$t.mjs"; then
        echo "$t: OK"
    else
        echo "$t: FAILED"
        failed=1
    fi
done

./start.sh server-stop >/dev/null 2>&1

# Build 23：跑批结束自动清除鉴权账号与测试世界（与跑批前清理对称）。
# 面板/多账号套件会持久化 adminAccounts 到 config.json，遗留鉴权态会让
# 后续人工调用 401；stage11 已有 API 级收尾，此处文件级兜底回到默认无鉴权状态。
rm -rf server/world
rm -f server/config.json
echo "cleanup: 服务器测试数据与鉴权账号已清除"

if [ "$failed" -ne 0 ]; then
    echo "RESULT: FAILED"
    exit 1
fi
echo "RESULT: ALL PASS"
