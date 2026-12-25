# AGENTS.md

## 语言

- 对话回复使用简体中文。
- 代码标识符用英文，不用汉语拼音。

## 开发命令

```bash
# Windows (PowerShell)
.\start.cmd start    # 启动 Vite 开发服务器 (127.0.0.1:5173)，后台常驻
.\start.cmd stop     # 停止服务器
.\start.cmd restart  # 重启
.\start.cmd status   # 查看是否在跑

# Linux / macOS
./start.sh start     # 同上（默认动作，可省略参数）
./start.sh stop      # 停止服务器
./start.sh restart   # 重启
./start.sh status    # 查看是否在跑

npm run build        # 生产构建
npm run preview      # 预览构建产物
npm test             # 一键回归（= ./server/tests/run-all-tests.sh，需 bash）
node --check <file>  # 语法检查（唯一可自动化验证手段）
```

- 不走 `npm run dev`：`start.cmd`（Windows，最小化窗口标题 `vite-dev-server`）/ `start.sh`（Linux，`nohup` 后台常驻 + 日志 `dev-out.log`/`dev-err.log`）都直接后台拉起 `node node_modules/vite/bin/vite.js`。端口 5173 无响应时先 `status`，必要时 `restart`。
- 无 lint、无 typecheck；回归套件由 `npm test` 跑批，两侧各有**唯一** runner 框架（`tests/harness.mjs` / `server/tests/test-lib.mjs`，B30 轮 7 收敛），套件内禁止再写 runner 样板与 `process.exit`（`tests/framework-guard.mjs` 会静态拦下）。修改后必须 `node --check` 改动的每个文件，再用浏览器/playwright 手测。
- `npm test` 与 `./server/tests/run-all-tests.sh` 等价（纯 node 套件→清状态→起服→跑联机套件→停服，任一失败退出 1，跑前须 3001 空闲）；脚本是 bash，Windows 原生 cmd/PowerShell 下无 bash 会直接失败，须在 Git Bash / WSL 中执行或手动 `bash server/tests/run-all-tests.sh`。
- Vite 5 + Three.js 0.160，ESM 原生导入，无打包工具链额外配置。

## 验证 / playwright-cli

- （Windows）不要直接 `playwright-cli open <url>`（启动失败）。要用带 `.cmd` 扩展的完整路径：
  `& "$env:APPDATA\npm\playwright-cli.cmd" reload|click|eval|console <args>`（npm 全局 bin 目录，路径随用户名变化，勿硬编码）
- （Linux/macOS）直接 `playwright-cli reload|click|eval|console <args>`，无 `.cmd` 后缀问题。
- `playwright-cli eval` 中的字符串字面量常被 PowerShell 吃掉引号/反引号（Windows）；传含 `name: "torch"` 之类参数时改用 `String.fromCharCode(...)` 拼接，或把脚本写到临时文件再 `eval --filename`。Linux/macOS 下 bash 引号规则正常，此陷阱不适用。
- playwright 无 pointer lock 能力，ESC 暂停 / 死亡屏幕等 pointer-lock 相关流程只能 `eval` 直接调用 `pauseMenu.show()`/`deathScreen.show()` 验证。
- PNG 截图可直接用 Read 工具（read_image）查看，用于画面级渲染验证。

## 验证 / agent-browser（可真实操作 3D 世界，已实测 2026-08-31）

agent-browser（实测 0.35.2，`npm i -g agent-browser`）是本项目的**第二套浏览器冒烟工具**，与 playwright-cli 互补。核心差异：**能捕获指针锁 + 真实键盘/鼠标输入 → 单机与联机都能真实移动/转向/挖/放/聊天**（playwright-cli 做不到）。DOM UI 用快照 + `@eN` 语义引用（无需选择器），HUD DOM 直接桥接实时 3D 状态（坐标/生物群系/时间/准星方块）。详细实测见 `docs/development.md`。

**PowerShell 使用注意（仅 Windows，每条命令都要记住；Linux/macOS 下会话变量用内联前缀 `AGENT_BROWSER_SESSION=my-session agent-browser <cmd>`，bash 不吃 `@` 但建议引号）**：
- `$env:AGENT_BROWSER_SESSION` 在**每次 pwsh 调用间不保留**（新进程）——每条命令内联设置：`$env:AGENT_BROWSER_SESSION="my-session"; agent-browser <cmd>`。
- `@eN` 参数会被 PowerShell 吃掉 `@`——必须加引号：`agent-browser click '@e7'`。
- `eval` 要传**表达式** `"(...)"`；传函数 `() => {...}` 会返回函数本身（显示 `{}`）而非结果。等价于 playwright-cli 的 eval，可读任意 game 状态。
- 会话隔离是硬要求：联机多会话（host/join）必须用不同命名会话，否则共享浏览器互抢页面。

**世界内交互（实测有效命令面）**：
- 指针锁：`click 'canvas[data-engine]'` 捕获（`canvas` 裸选择器命中 10 个元素 → strict mode 违规，必须精确定位主渲染 canvas）。
- 移动：`press w`（单次按压位移很小 ~0.01m，连续多按才有明显位移）；转向：`mouse move <dx> <dy>`。
- 挖/放：`mouse down left` + 延迟 + `mouse up left`（挖）；`mouse down right` + up（放）。CDP 鼠标事件能到达游戏 handler 并同步置位 `controls.mouseLeft/mouseRight`（已用同步监听器验证）。
- **高陷阱：用 eval 改 `player.pitch/yaw` 不会可靠同步相机 → 射线指偏、挖/放打不中目标**。瞄准必须用真实 `mouse move`，命中块以 `game.selectedBlock` 为准。
- 在自己脚下/身上放方块会被玩家重叠检查拒绝（游戏设计行为，非失败）；对墙放置即成功。
- 联机链路（已实测全通）：host/join 建/加入房间 → 互见（`game.remotePlayers`，位置在 `rp.group.position`）→ 挖方块同步 → 双向聊天（`press t` + `keyboard type` + `press Enter`，输入框自动聚焦）→ 移动同步。
- 服务端残留：联机测试房间落盘 `server/world/<房间名>.json`，用一次性房间名（如 `ab-eval-<ts>`）或测完删除；先起服务（Vite/LAN）再开会话，否则 `ERR_CONNECTION_REFUSED`。

**定位与边界**：覆盖并超出 playwright-cli 三会话冒烟（真实输入驱动）；不替代 `npm test`（server/tests 合并套件）确定性回归；agent 驱动**不可重复**，产出需人工复核，不能进 CI 回归门槛。

## 架构要点

### 入口与主循环

- `src/main.js` -> 创建 `Game` 实例和 `MenuScreen`，`window.game`、`window.BlockRegistry`、`window.ItemRegistry`、`window.SaveSystem` 暴露用于调试。
- `src/player/Game.js` 是中央枢纽：持有所有子系统（World、Renderer、Physics、Controls、Inventory、MobManager、RedstoneSystem、Hotbar、InventoryScreen、Hud、InfoBar、PauseMenu、DeathScreen），`update(dt)` 每帧驱动所有子系统。
- **F3 上帝类拆分已完成（B30 轮 8；拆分时 Game.js 3769 → 2273 行，此后随功能增长约 3455 行）**：形态 = **门面委托**——逻辑迁入 `src/player/` 域模块（Summoning/GlideWind/Endgame/Projectiles/Beacon/Placement/PortalSystem/AetherFinale/InteractionController），Game 保留同名薄门面（签名不变），外部依赖面（NetworkManager/CommandPanel/BeaconScreen/`window.game`/tests 绊线）不变。InteractionController 用四态「点击已消费」协议（`CONSUMED/ABORT/CONSUMED_PASS/PASS`+`exitsMethod()`），30 处 `controls.mouse*` 置位语句原位置逐字保留；H1 修复：放置重叠守卫只在 `if (blockDef)` 内。跨域基础设施（constructor/start/update/_disposeWorld/_frameRay/updateRaycast/_anyInputBlockingUI）不动。迁移顺序、不变量与验收见 `docs/archives/build-plans.md`（Build 30 · F3 拆分）。
- 主循环受 `this.paused` 门控：暂停 / 死亡 / 物品栏打开时 `loop()` 仍渲染但跳过 `update()`。
- `game.onExit = () => menu.show()` 由 `main.js` 注册；`game.start(mode, seed, loadData, slot)` 启动，`game.returnToMenu(save=true)` 关闭所有 UI 并触发 `onExit`。`controls.enabled` 是 UI 进入/退出的统一开关，新加 UI 必须在 show/hide 中维护它。

### 调试信息（F3，B49）

- **F3 开关屏幕技术读数**：`src/core/DebugInfo.js`（纯逻辑：朝向/区块列/时钟/`FpsMeter`/行组装，node 可测）+ `src/ui/DebugScreen.js`（采集 `game` 状态 + 写 DOM，10Hz 文本节流、帧率按帧推进）。
- **无背景框**是用户硬约束：面板样式只有文字 + `text-shadow`，**不得出现 `background`/`border`**——`tests/ui.mjs` 对源码直接做这两条绊线。
- 标签恒英文（技术面板不进 i18n，字段会持续增加；原版 F3 亦如此），数值里的群系/维度/方块名仍走 `t()`，与 InfoBar 同源。
- 刷新点在 `Game.loop()` 的 `renderer.render()` **之后**（读到的是本帧渲染统计），帧首先 `renderer.resetStats()`；暂停时 loop 照跑 → 面板仍刷新，读到的是冻结的世界状态 + 活的帧率。
- 与 InfoBar 同角落：`debugScreen.onToggle` 打开时让位、关掉后恢复；`Game.stop()` 撤下面板（回菜单不残留）。
- 渲染统计口径见 `docs/agent-notes/rendering-animation.md` 的 B49 节（`info.autoReset=false`，否则反射/掩码/后处理多 pass 只剩最后一遍）。

### 存档切换时的状态清理（高陷阱，曾引发多个 bug）

`Game` 构造时一次性创建的子系统（Renderer/scene、Sky、Player、Physics、Inventory、Hud、InfoBar、highlight、breakMesh）**跨存档共享实例**，不会在 `start()` 中重建。其余（World、MobManager、RedstoneSystem、Hotbar、InventoryScreen、PauseMenu、DeathScreen）每次 `start()` 新建。若新增状态性子系统，必须决定它属于哪一组，否则会泄漏上一存档的状态：

- 共享型：必须在 `start()` 开头显式重置（例：`this.sky.time = 0.35` 在 loadData 覆盖之前；`this.inventory.slots.fill(null)` 在物品栏分支之前）。
- 新建型：必须在 `Game._disposeWorld()` 中从 scene 移除其 Three 资源并 dispose，否则切换存档后旧 mesh 残留为"幽灵方块"。
- `returnToMenu()` 末尾调用 `_disposeWorld()`，确保回到菜单前已释放 mesh 资源，避免下次 `start()` 再 add 时重复。

近期已修复的泄漏案例：Sky.time 沿用上一存档时间（未先重置）；Inventory 残留上一存档的物品（未先清空）；chunk mesh / mob mesh 未从 scene 移除（_disposeWorld 缺失）。

### 纹理管线（SVG 程序化生成为主）

纹理全由 SVG 字符串程序化生成（现存管线以 SVG 为准）：

1. `src/blocks/BlockDefs.js` 和 `src/items/ItemDefs.js` 在注册方块/物品时同时生成 SVG 字符串，分别导出 `BlockSVGDefinitions` 和 `ItemSVGDefinitions`（`{ 纹理名: svgString }`）。方块/物品建议同时填中文 `displayName`（用于 HUD/物品栏悬浮提示/快捷栏切换气泡）。
2. `Game.start()` 合并两个 SVG map，先注入 `MobManager.init()` 添加怪物 SVG，再调用 `SVGTextures.buildAtlas()` 打包为一张 Canvas 图集纹理 + UV map。
- **缺 `textures` 字段陷阱**：`reg(name, def, svgs)` 不传 `def.textures` 时 `BlockRegistry` 默认用 `name` 作 top/side/bottom（例如 `'piston'`），但 SVG map 里只有带后缀的名字（`piston_top/...`）。`ChunkMeshBuilder` 在 `atlasUV.get(name)` 查不到时 fallback 到整张 atlas UV `{0,0,1,1}`，方块面会**显示所有材质拼图**。修复：所有多面带不同纹理的方块必须显式传 `textures: { top, side, bottom }`。
- **方块重复注册陷阱**：BlockDefs.js 中同一 `reg(name,...)` 多次调用会互相覆盖 BlockRegistry 实例和 svgMap。例如曾出现两次 `reg('tnt',...)`，旧版只有 top/side 两张 svg 但带 textures，新版有三张 svg 但缺 textures —— 后注册覆盖前者，导致缺 textures 又全部 fallback 到整图集。修复原则：同一只能注册一次，且必须带 textures + 完整 SVG。
- **SVG 名后缀约定**：多面方块的三张 SVG 名通常用 `<block>_top` / `<block>_side` / `<block>_bottom`，方块名只在 SVG map 里挂带后缀的 key；单面统一方块（如圆石、活塞头 head）直接用 `<block>` 作 SVG key。
- **定向面（B28）**：需要在"六面不完全相同"之外再区分正面（箱子锁扣、熔炉炉口、头颅五官）时，传 `textures: { top, side, bottom, front }` + `facing: 'n'|'s'|'e'|'w'`。`BlockRegistry` 据此派生 `front` 与 `faceTex`（四水平面 → 纹理键表），`ChunkMesh` 逐面查 `faceTex`（`FACES[].key`）。**`icon` 默认取 `front || side`**（物品栏/快捷栏图标要看得出正面），side 不具代表性时（如耕地 side=dirt）显式传 `icon`。可放置朝向的方块（箱子/熔炉/头颅）用 `facingBase` + `baseBlock` + 尾部追加的 `${base}_${facing}` 变体，放置路径按玩家方位换态（`blockShape.facingId`）。
- **新增方块/状态变体一律追加在 `BlockDefs.js` 文件末尾（高危，勿插入中部）**：方块数字 ID 由注册顺序决定（`nextId++`），存档 `modifiedBlocks`、联机账本 `server/world/*.json` 全按数字 ID 落盘——在中部插入注册会让其后所有方块 ID 整体错位，旧存档里的方块变成别的东西（B27 门家族曾整段移位，B28 起改为尾部追加）。既存方块的 `reg(...)` 调用位置不可移动；新状态变体（`chest_e`、`furnace_lit_w`…）追加到文件末尾段，`content.mjs` 有 ID 零漂移钉值断言。
3. `MobManager.buildMaterials()` 必须在 `buildAtlas()` 之后调用（依赖图集 UV）。
4. `ChunkMeshBuilder` 用 `atlasUV` 查询每面的 UV 坐标。
5. UI（Hotbar、InventoryScreen）通过 `game.blockSvgMap` / `game.itemSvgMap` 查 SVG 字符串，用 `SVGTextures.svgToImage()` 绘制到 canvas。**B29 起图标绘制统一走 `src/render/BlockIcon.js` 的 `drawIconInto()`**（物品 SVG 平铺 → 立方方块等轴三面 → 其余单面兜底；等轴判定 `isIsoBlock`、技术方块过滤 `isTechnicalBlock` 均在 `ItemCategories.js`）——新 UI 禁止自绘方块图标链。

新增方块/物品时，必须同时：注册到 Registry + 生成对应 SVG + 确认 SVG map 中纹理名与 `block.textures` 引用一致 + 按需补 `displayName`。

### 区块、网格与光照

- 区块 16×16×256，`Uint8Array` 存储方块 ID，海平面 Y=64。每区块另有 `light` 数组（高 4 位天光 / 低 4 位方块光，0-15），由 `LightEngine` 维护，`hasLight` 标记是否已初始化。
- 渲染距离 6 区块半径，每帧最多重建 2 个脏区块网格。
- 网格构建：实体方块逐块生成面，**只有水顶面**做贪心合并（`_mergeWaterTops`）；build 前先填 18×256×18 局部方块缓存（`_fillCache`，跨构建复用 scratch）+ 不透明 LUT，剔除/AO/光照采样全走缓存查表。
- `World.setBlock` 会把当前 chunk 和边界邻居标记 `dirty=true`；任何写方块的路径必须走 `setBlock`，否则网格不更新。
- `ChunkMeshBuilder.build()` 输出三个 mesh：`solid` / `water`（半透明 DoubleSide） / `light`。`light` 是 `light >= 13` 的方块（火把/红石火把/荧石/海晶灯/岩浆/红石灯）单独用 `MeshBasicMaterial` 重画一遍，使其夜里也明亮。`Game.rebuildDirtyChunks` 和卸载逻辑必须同时处理三者。
- **UV 朝向陷阱**：solid 面 UV 顺序为 `(u0,v0)(u0,v1)(u1,v0)(u1,v1)`（顶点顺序 [底,顶,底,顶]，方块顶部对应 SVG 顶部）。cross 类型（火把/花/按钮）UV 顺序相同。颠倒这顺序会导致草侧面、火把等纹理上下倒置。
- **水体纹理独立于图集**：水面/侧面/底面用 `waterTexture`（独立 `CanvasTexture`，`RepeatWrapping`，16×16），UV 按**世界坐标** `(x+offX, z+offZ)` 平铺，跨 chunk 连续（不要改回图集子区域 UV，否则远处水面会出方格分界）。`ChunkMeshBuilder` 构造函数第 4 个参数接收 `waterTexture`；water mesh 的材质 `map` 必须指向它。
- **水下方块面剔除陷阱**：`ChunkMesh.build()` 中三段面剔除：① 邻居是不透明非流体 → 剔除；② 当前是水且邻居是同 id 水 → 剔除；③ 非水方块相邻流体且流体不透明 → 剔除。**关键**：水和岩浆都是 `transparent: true`，故其二段"剔除"条件包含 `&& !neighborDef.transparent`，否则水下方块（沙子/石头与水相邻的方向）会被错误剔除，导致水里看不到任何方块。曾经 bug 表现为"水下方块不渲染、远处只见 chunk 边界"——远 chunk 未生成时 `getBlock` 返回 0（air），邻居 air 时不触发任何剔除，所以 chunk 边界方块反而画了。
- **交叉面（cross）必须自己写两套绕向（B64）**：`addCross` 画的是单层薄片，solid / light 材质都是 `side: FrontSide`。原来每个交叉面只写一组三角形，两片分别朝 `+x-z` / `+x+z`，于是 **x 为负的那一象限两片全是背面**，整片作物/火把/花草凭空消失，掠射角下只剩另一片的薄边——就是「小麦/火把看着像细线」的视觉错误。修法是每面追加一组反向索引（`idx, idx+2, idx+1 / idx+2, idx+3, idx+1`），**不要把材质改成 DoubleSide**（会连带整个区块双面渲染、也挡不住实体侧的单面假设）。回归网 `tests/rendering.mjs` 对全部 `renderType==='cross'` 方块断言 8 顶点 / 8 三角形 + 8 方位朝向覆盖。
- **跨 chunk 邻居查询**：`ChunkMeshBuilder.build()` 的 `getBlock` 在 `x/z` 越界时调 `world.getBlock(gx,gy,gz)`（line 76-78）；`y` 越界直接返回 0（air）。`World.getBlock` 在 chunk 不存在时也返回 0，远 chunk 边界因此被当成 air 看——这是"远处只见区块边界"的隐藏成因。

### 体素光照管线（光影改造，防回退）

- **双通道体素光**：`src/core/LightEngine.js`——天光（日光柱 + BFS 横向扩散）与方块光（`def.light>=13` 作源）各 0-15。天光特例：**垂直向下穿过全透格无衰减（15 保持 15）**；其他方向 -1-不透明度。方块光每步 -1-不透明度。
- **增量更新**：`World.setBlock` 末尾调 `lightEngine.onBlockChanged(oldId, newId)`——移除走**双队列算法**（removal BFS + 前沿重泛洪），天光 removal 有"向下 15 光柱一并移除"特例；挖开方块走"列重播种（`_reseedColumn`）+ 邻居流入"；新光源直接 set+BFS。**任何写方块必须走 `World.setBlock`**，光照才会跟着更新（远程方块改动同样经它，视觉自动同步）。
- **新区块**：`ensureChunk` 生成+应用修改后立即 `initChunkLight`（列播种 + 光源 + 已加载邻居边界光入队，泛洪自然完成双向导入导出并标脏邻居）。未加载区块采样兜底：天光按 15、方块光按 0。
- **着色**：`ChunkMesh.js` 顶点携带 `voxelLight`（skyL/blockL 归一化）+ `color`（面向系数 × AO，水面另叠水深色）。平滑光照 = 面邻格 + AO 三格中不透明格跳过后的均值；AO 用 `AO_SAMPLES` 静态偏移表 + `AO_CURVE`，**各向异性时翻转对角线**（`a[1]+a[2] > a[0]+a[3]` → 换对角索引，绕向不变）。cross 植物取自身格光；合并水顶面取每角上方格光。
- **材质**：solid/water 是 builder 上的**共享 MeshBasicMaterial**（`applyVoxelLight` 注入 onBeforeCompile）。**勿改回 Lambert**（场景方向光/环境光会把洞穴再次照亮），**勿改回每区块新建材质**（泄漏 + uniform 失联）。发光方块 light mesh 保持全亮 Basic，**不乘 AO/voxelLight**。
- **B59 起的两档口径**（`uLightMode`）：完整档先查 `Lightmap` 的 16×16 曲线 LUT 再做 max（`LightingModel.js` 是唯一真相，含 `GFX_TIERS` 能力表）；关闭/基础档走**逐字保留的旧线性式**（画面必须逐像素不变）。改亮度曲线的唯一入口是 `LightingModel.skyLevelCurve / blockLevelCurve`，别在 shader 里另写一份。
- **实体**：全部走 `src/render/light/EntityMaterial.js`（Basic + 同源注入），`entityLight.js` 只做采样。`Material.copy()` **不复制 `onBeforeCompile`**，克隆必须走 `cloneEntityMaterial()`；方块手持物模板的 `material` 是**六面数组**。
- **彩色方块光（B60，完整档专属）**：`src/core/BlockLightColor.js` 是调色板唯一真相（16 色，每色归一化 max=1 保亮度；色号 0 = 未染色，值等于 `uTorchTint`）。`LightEngine` 在 `coloredLight` 打开时让色号随亮度 BFS 传播（色相不随距离衰减、同强度多源按调色板近似混合），存 `Chunk.lightColor`（Uint8Array，**懒分配**，关闭档永不分配）。网格每顶点写 `aBlockColor`（Uint8×3 normalized），shader 侧 `blkTint = mix(uTorchTint, vBlockColor, uColoredLight)` —— 关彩色时逐位等于旧式。**颜色必须参与贪心合并判据**，否则合并后色相错。切开关要对已有区块重跑 `initChunkLight`（色号与亮度同一次 BFS 产生）。
- **阴影只作用于受光面（B61）**：`#ifdef USE_SHADOWMAP` 区的门控是 `dot(nrmW, shadowL) > 0`，
  其中 `shadowL = sunD.y >= 0.0 ? sunD : -sunD`（白天太阳 / 夜间月亮，与 `SunShadow` 取反一致）。
  背光面不查阴影贴图——方向项已把它压暗，再乘阴影只会在贴图阶梯上逐 texel 翻转，
  在浅色面（雪块）上表现为横向条纹。**别把门控改回 `sunD`**（夜间月光阴影会整体失效），
  也别为了"省事"在背光面补阴影。实体材质 `EntityMaterial.js` 有同源门控。
- **昼夜与方向光**：`Game.update` 每帧只更新共享 uniform（`uDayLight`/`uSunTint`/`uSunDir`），时间流逝零网格重建。完整档方向光是"太阳 + 月亮"两路 N·L（不依赖阴影开关），地形与实体系数同源；夜间 shadow 相机自动切到 `-sunDir`。
- **注入 GLSL 的铁律**：任何在片元里用到的 `uXxx` **必须在片元头里有 `uniform` 声明**——漏了会让整块 solid/water 网格静默消失（three 只打 console.error，node 套件与 window.onerror 都看不见）。`tests/rendering.mjs` 有对应绊线。
- **调色板式验收**：完整档的观感指标（晨昏 R−B、天顶/地平线亮度差、过曝率、实体/地形一致性、月光影子、水深层次）与实测值见 `docs/agent-notes/rendering-animation.md` 的 B59 节。
- **边界**：光照纯客户端视觉，**不进存档**（由方块数据重算）、**不进联机协议**；服务器测试零感知。
- **性能锚点**（headless 软渲染）：单 chunk build ≈ 7ms（基线 3.5ms），仍在 2 chunk/帧预算内；真实 GPU 环境更宽裕。改动采样逻辑后必须重测。

### 天空与昼夜（修改前必读）

- `Sky.time` 语义：`sunY = sin(time*2π - π/2)`，即 `0=半夜, 0.25=日出, 0.5=正午, 0.75=日落, 1=半夜`。`Sky.dayLength = 1200` 秒。
- `skyColors` 数组的 t 锚点**必须**与上述太阳位置一一对应（0.25=粉橙日出，0.5=蓝天正午，0.75=粉橙日落，0/1=深夜）。错位会让玩家在白天看到夜空色，全屏偏暗。
- **B59 起天空有两套色彩来源**：`Sky.skyColors`（旧单色表）供关闭/基础档与固定天色维度；`SkyGradient.SKY_STOPS`（天顶 + 地平线双色）供完整档。**两套并存是有意的**——改旧表等于改动低档画面（红线）。雾色跟 `Sky.skyColor` 走（完整档 = 地平线色），雾与天空因此连续。
- 光强：`sunLight = 0.15 + dayFactor*1.3`，`ambient = 0.30 + dayFactor*0.50`，`dayFactor = max(0, sin(angle))`。夜晚保留 0.15 余晖避免伸手不见五指。

### 玩家受击与无敌帧

- 玩家走 `Player.hurt(amount, source, showVignette=true)`，内部 0.5 秒无敌帧（`invulnerable`），创造/旁观模式直接返回 false。`Game.update()` 每帧衰减 `invulnerable`。
- `player.onHurt = (amount, source) => this.hud.flashDamage(amount)` 在 `Game.start()` 中注册。新加伤害源时**所有一次性攻击**（怪物 `Mob.attack`、摔落、爆炸）应调用 `player.hurt(amount, source, true)`；持续/低频伤害（溺水每秒 2 血、饥饿每秒 0.5 血）直接 `player.health -= amount`，**不要**触发红屏（连续闪屏很烦）。
- `Hud.flashDamage(damage)` 内部 set opacity 到 `Math.min(0.9, 0.3 + damage * 0.04)` 后用双层 `requestAnimationFrame` 启动 `transition: opacity 0.5s ease-out` → 0 的淡出。修改时**不要去掉双层 RAF**——少了会让 opacity 0 立刻写回覆盖 intensity。

### 玩家物理与游泳

- `Physics.moveAxis()` 对每个轴单独移动+碰撞回退，**收集所有碰撞方块取最保守的回退位置**（不要改回"命中即停"的早期实现，曾导致穿墙）。
- **auto-jump（自动台阶，仅陆上）**：`moveAxis` 中水平碰撞时若 `maxBlockTopY - entity.position.y > 0 && <= 1.0+0.01`，且抬升后 `[targetY, targetY+height]` 范围内无碰撞（`_yClearAt`），则直接抬升 y 而不回退水平位置。**B42 起受 `Physics.autoJump` 门控**（设置面板「自动跳跃」，`applySettings` 从 `settings.autoJump` 写入，默认开）：关掉后**玩家**不再踏越、走碰撞回退须手动跳；**怪物（`entity.isMob`）恒开**（否则村民/僵尸卡坡坎）、**水中上岸助推不受门控**（生存必需）。
- **水中上岸（B30 起，类原版，勿改回瞬抬）**：`moveAxis` 水平碰撞且 `entity.bodyInWater && !entity.flying` 时不再瞬抬台阶，改为**上浮助推** `velocity.y = max(vy, WATER_EXIT_BOOST=4.0)`（与 Space 上浮同级）——贴岸逐帧上爬、翻过岸沿后由水平移速自然带上岸；助推门限 `vy > WATER_EXIT_VY_GATE(-0.6)`（潜游下潜/坠水掠墙不打断）。**浸水判定用 `bodyInWater`（脚部+0.05/躯干+0.9 任一格为水，`Physics._bodyInWater`），勿用眼位 `inWater`**——贴岸上爬时头先出水，眼位判定会翻 false 使助推中断。岸沿可越（stepH≤1.0）是助推前置，水面以上的高墙因此爬不上去（原版语义）。
- 水中物理：`inWater` 由 `Game._updateWaterState(dt)` 根据眼睛位置方块 `def.fluid && fluidType==='water'` 判定；水中重力 -8、阻力 0.8、水平速度上限 ~4.3；Space 上浮、Shift 下潜（逻辑在 `Game.update()` 中而非 Physics）。
- 氧气/溺水（B30 起原版口径，`src/core/AirSupply.js` 纯函数，node 可测）：`airTicks` 语义=原版 tick（20 tick/s），满氧 300 = **15 秒**，逐帧按 `dt*20` 折算（帧率无关）；耗尽后 `drownTimer` 每 1 秒扣 2 血；出水约 0.5 秒回满。勿改回逐帧 -1（60fps 下只有 5 秒）。
- Hud 顶部 `airBar` 显示剩余氧气（仅 `inWater && airTicks<300` 时渲染；气泡公式 `(airTicks/300)*10` 以 300 为满）。
- **蹲伏（B62，类原版）**：唯一维护点是 `Game._updateSneaking(dt)`（每帧、移动分支之前）。
  进入条件＝按住 Shift ∧ `!flying` ∧ `!spectator` ∧ `onGround` ∧ `!bodyInWater`（飞行时 Shift 是下降、水里是下潜）。
  `Player.setSneaking(on)` 只翻 `sneaking` + `height`（1.8↔1.5）；**`eyeHeight` 不在那里改**，每帧
  `_updateSneaking` 做指数过渡（1.62↔1.27，≈0.2s），相机不跳变。移速 ×0.3 且禁疾跑（实测 60 帧：站 5.6 / 蹲 1.68 格）。
  站起前 `_canStandUp()` 用 `Physics.isBlockedAt(..., PLAYER_HEIGHT)` 检查头顶，放不下就保持蹲。
  所有"从眼睛出发"的位置**必须读 `player.eyeHeight`**（相机、`_frameRay`、入水判定、箭矢/施法起点、观战相机）；
  所有"玩家 AABB 高度"**必须读 `player.height`**（MagicSystem 落点、投射物命中、放置重叠、传送落点）。
  **潜行防坠边（R3）** 在 `Physics.moveAxis` 末尾：无碰撞的水平位移后若 `hasSupportBelow()` 为假则撤销本次位移并清该轴速度；
  只对玩家生效（怪物无 `sneaking`），起跳后 `onGround=false` 可以正常跳出去。细节与坑见 `docs/agent-notes/gameplay.md`。

### 食物与饥饿

- `Player.eat(itemDef)` 是统一食用入口：创造/旁观 / `food >= maxFood` 时拒绝；否则 `food += itemDef.food`、`saturation += food * 0.6`，都 clamp 到 `maxFood`。返回 true 表示成功吃下。
- `InteractionController`（B30 轮 8 步 8 起；原 `Game.handleMouseInput`）右键分支**优先**检查食物：玩家 survival + 手持物品 `itemDef.food > 0` + `food < maxFood` 时调 `eat` 并消耗 1 个（`inventory.removeSelected(1)` + `hotbar.update()`）。饱腹时跳过食用分支继续走工作台/红石/放方块逻辑（与原版一致）。
- 饥饿衰减在 `Game.updateSurvival()`：`saturation > 0` 优先扣 saturation，否则扣 food；`food >= 18` 缓慢回血，`food <= 0` 持续掉血到 1。
- 物品 `food` 字段在 `ItemDefs.js` 注册：面包=5、苹果=4、牛排=8 等。新增食物必须填 `food` 数值。

### 合成系统

- `src/core/Crafting.js`：`addShaped()` 接受一维或二维 pattern，一维 9 元素=3×3、4 元素=2×2，二维如 `[['a'],['b']]`。内部自动转二维并收缩到最小包围盒。`matchRecipe()` 接受二维网格数组。
- `InventoryScreen.js`：E 键打开 2×2 背包合成；右键点击 `crafting_table` 方块打开 3×3 合成。支持鼠标拖放物品（左键交换/合并，右键取半）。点击输出槽获取合成结果并消耗材料。

### 红石系统

- `src/core/RedstoneSystem.js`：信号传播与方块交互。
- 支持：lever（拉杆切换）、button（1秒后自动关闭）、redstone_wire（信号传播）、redstone_torch/block（恒定电源）、piston/sticky_piston（推出/收回活塞头）、redstone_lamp（充能指示）、TNT（**B48 起只点燃，不当帧爆炸**）、door/trapdoor（切换状态）。
- **B48 TNT**：红石分支只回调 `onTntPowered`（`Game` 接到 `TntSystem.prime`），引信/破坏/伤害/表现为 `src/player/TntSystem.js` + 纯数学 `src/core/Explosion.js`；旧的 `RedstoneSystem.detonateTNT` 已删，别再往里塞爆炸逻辑。
- 右键点击 lever/button 时调用 `redstone.onBlockInteract()`（右键路径 B30 轮 8 步 8 起在 `InteractionController.js`，Game 侧同名门面）；放置/破坏方块时调用 `redstone.onBlockChange()`；`update()` 中每帧调用 `redstone.update(dt)`。

### TNT 与爆炸（B48）

- **激活**：打火石右键 TNT（`InteractionController` 里排在传送门点火之前）、红石通电、爆炸连锁（0.3~0.8s 错峰）。点燃 = 方块换 `tnt_primed`，引信是各端本地的 4.0s 计时（`TntSystem.fuses`），**不新增协议**；点燃态写方块用 `recordMod=false`（不落存档），读档由 `World._finalizeChunk` 归一化回 `tnt`。
- **引信坑**：`update` 必须先快照本轮的引信键——连锁点燃会在爆炸里新增引信，不快照的话新点燃的会在同一帧吃掉整帧 dt（大 dt 下当场自爆）。区块未加载时**冻结**（不推进也不取消），方块被挖/替换即取消。
- **爆炸**：`Explosion.js` 纯函数给衰减/伤害/击退/抗性；半径 4 破坏方块（`hardness<0` 与 `blastResist>=1200` 免疫），伤害 `26*(1-d/8)`、击退 14/7。玩家走 `player.hurt` + `Player.knockback` 冲量通道（地面移动每帧覆写 velocity，直接加 velocity 会被清掉），怪物走 `MobManager.damageMobsInRadius`。
- **联机**：一次爆炸要清上百格，`TntSystem.explode` 期间置 `world._batchBlockWrites`，`NetworkManager.bindWorld` 把它汇进既有 `BLOCK_SET_BATCH`（避开 `rateLimits.block=900/min`）；远端 `applyRemoteBlock` 末尾通知 `TntSystem.onRemoteBlockChange`。
- **表现**：引信白光罩（不触发区块重建）+ 火球 sprite + 火花/烟（按 densityScale）+ `Hud.flashBlast` 白闪 + `Game.addCameraShake` 镜头震动（只偏移相机位置，下一帧 `updateCamera` 覆盖）+ `audio.explosion/fuseLight`。

### 门/床与通行（B27/B48）

- **开门可通行**：16 个 `_open` 门态带 `passable: true`（`BlockRegistry` 白名单透传），`Physics.moveAxis`/`_yClearAt`/`EntityPhysics.moveAxis` 跳过它。**别把 `solid` 改成 false**——`solid` 同时驱动面剔除/AO/体素光/准星选取。1 格门洞的可用横向窗口因此从 0.2125 变成 0.4。
- **小台阶**：`SMALL_STEP = 0.6`（原版步高）——抬升 ≤0.6 恒可踏越，0.6~1.0 的整格台阶才受「自动跳跃」开关门控；否则关掉该设置连村屋 1/16 门槛都进不去。
- **村庄床是头尾双格**：`village.js` 写 `bedId('head','s')` + `bedId('foot','s')`（旧版只写一格 `white_bed`=床尾朝北，看着像单人榻）。坐标写死、零 rng 消耗。

### 存档系统（多槽位）

- `src/core/SaveSystem.js`：localStorage 多槽位存档，`SAVE_PREFIX='project-mc-save-'`，`MAX_SAVE_SLOTS=6`，旧版无后缀键自动迁移到槽 1。API：`save(game, slot)` / `load(slot)` / `hasSave(slot)` / `listSaves()` / `deleteSave(slot)` / `findEmptySlot()`。
- `Game.currentSlot` 跟踪当前槽位，`Game.start(mode, seed, loadData, slot=1)` 接受槽位参数。
- `update()` 每 30 秒自动保存；**F6** 手动保存（B20 起 F5 改为视角循环；保存键要 `e.preventDefault()` 否则浏览器刷新）。
- `MenuScreen.js` 是三页主菜单（`page` 状态机：`main`/`single`/`lan`）：主页 = Logo + 「单人游戏」「局域网游戏」两颗石质大按钮 + 设置；单人页 = 6 个槽位列表（有存档显示模式/维度/时间/种子并可继续或删除，空槽用选定的模式+种子新建）+ 种子/模式/启用命令设置区；局域网页 = 昵称/服务器/房间名 + 创建/加入房间。`show()` 重置回主页。构造时默认 `display:flex`。按钮统一石质材质：模块级 `stoneSvgDataUri()`（确定性哈希噪点，同 BlockDefs `stoneTex` 风格）生成 data-URI 背景，构造期 `ensureMenuStyles()` 向 head 注入一次 `.cw-stone-btn` 样式表（hover/active/selected 伪类必须走 class，内联样式写不了）；页面导航与设置入口走构造期事件委托（render() 重建 innerHTML 无需重绑）。`setMpStatus` 暂存到 `mpStatus` 字段，非 LAN 页先存、进 LAN 页回显（DOM 存在时同步直更）。
- `cheatsEnabled` 持久化字段：存档数据 `data.cheatsEnabled` 由 `SaveSystem.save` 在 `game.cheatsEnabled` 上读取，`listSaves()` 返回项含 `cheatsEnabled`；`MenuScreen` 单人页"启用命令"复选框 → `selectedCheats` 状态 → `onStart(mode,seed,loadData,slot,cheatsEnabled)` 第 5 参数 → `Game.start(mode,seed,loadData,slot=1,cheatsEnabled=false)` 第 5 参数；加载存档时由 `loadData.cheatsEnabled` 覆盖（`Game.start` 的 loadData 分支：有 loadData 走 `loadData.cheatsEnabled`，否则走函数参数）。改 API 要同步这 5 处签名。
- **B43 单人存档导出/导入**：`src/core/SaveTransfer.js`（纯逻辑）+ `SaveSystem` 增补 `exportSlotRaw / importData / rawSize`，V1→V2 迁移抽成 `normalizeSaveData`（`load` 与导入共用单点）。文件格式 `.tidersave` = gzip(信封 JSON `{ format:'tiderift-save', fileVersion:1, build, exportedAt, slot, save }`)，`save` 原样搬运、未知字段不丢；无 `CompressionStream` 的浏览器降级导出未压缩 `.json`，导入端兼容裸存档 JSON。**红线**：`save.version` 1/2 可入（V1 自动迁移），其它拒绝；`build > BUILD` 一律拒绝（旧客户端缺新方块 ID 会崩区块网格）；解压上限 32MB（流式累计防压缩炸弹）；未知方块 ID / 未注册物品名 / 非法坐标键丢弃并计数；`__proto__`/`prototype`/`constructor` 键跳过；`QuotaExceededError` 转 `'quota'` 不回抛；`createObjectURL` 必回收。UI 只在**主菜单单人页**（槽位「导出」+「⬆ 导入存档」+ 摘要选槽弹窗，覆盖已有槽需二次确认）；失败码 → 文案键映射 `SAVE_IMPORT_ERROR_KEYS`（`SaveTransfer` 导出，`tests/i18n-parity.mjs` 动态键表登记）。回归网 `tests/content.mjs`。

### 玩家/实体动作（B44 起）

- 玩家动作统一由 `src/entity/anim/HumanoidAnimator.js`（**纯数学**模块）驱动，远端玩家与本地第三人称模型共用；**禁止再写第二份正弦摆腿**。相位按水平位移积分（`STRIDE_RATE=2.6 rad/m`）而不是时间；walk/sprint/air/swim/fly 五条权重走指数趋近，起停/起跳/入水/落地不阶跃；落地是 0.22s 包络 + `|vy|/10` 冲击；挖掘挥臂是 21 rad/s 的叠加层。
- 两个玩家模型都多一层 `bodyRoot`（`group → bodyRoot → 关节 pivot`）：世界位姿仍在 `group`（位置 / `rotation.y`），bodyRoot 只吃 bob（position.y）与前倾/侧倾。名字牌与头顶快捷栏 sprite 挂 scene，不受 bob 影响。
- 符号约定（改前必读，见 `docs/agent-notes/rendering-animation.md` §四·4.1）：模型朝 -Z；四肢 `rotation.x` 正 = 向前摆；`bodyPitch` 正 = 前倾（落点写 `rotation.x = -bodyPitch`）；`bodyRoll` 正 = 向右倾（`rotation.z = -bodyRoll`）；左右臂外展用 `armSpread`（`armL.z=-s`、`armR.z=+s`）。
- 第一人称由 `src/render/fpHandPose.js` 的 `HandPose` 解算（bob / 挥动 / 换手抬起 / 起跳下沉 / 下落上抬 / 落地缓冲 / 游泳 / 冲刺侧倾 / 拉弓），`FirstPersonHand` 只把结果写到相机子节点；`hand.miningPeriod` 是转发到 pose 的访问器，`InteractionController` 的写法不变。
- 联机：`player_state` 可选 `sprint` 0/1（服务端 `Room.onPlayerState` 清洗后透传，**不升 `PROTOCOL_VERSION`**；旧端缺省 false 向后兼容）。
- **B44 第二轮怪物骨架**：`src/entity/anim/MobRig.js`（部件几何数据/pivot/体型判定/`applyMobPose`，纯逻辑）+ `src/entity/anim/MobAnimator.js`（biped/quadruped/spider/flying/floating/static 六模板）。`MobManager` 由「每类型一个合并 Mesh」改为 `group → bodyRoot → 关节 pivot → mesh`；**几何顶点已是模型坐标，mesh 相对 pivot 只平移 `-pivot`**（曾误减部件中心导致整只怪散架）。体型靠部件名推导（`wing→flying`、`flying 且无腿无臂→floating`、`legs≥6→spider`…），传 `flyingHint`。怪物模型朝 +Z（与玩家相反），`bodyPitch` 正=前倾直接写正，**勿套玩家侧取负的 `applyBodyOffset`**。头部追视 ±1.1rad 偏航 / ±0.8 俯仰。
- **B45 转身平滑**：AI 仍只写 `mob.yaw`（期望朝向），`MobManager.update` 每帧用 `src/entity/anim/YawTurn.js` 的 `turnToward` 把渲染朝向 `mob.displayYaw` 按 `mob.turnRate` 追上去（敌对 4.0 / 被动 2.6 rad/s，Boss 1.2~2.0，表在 `Mob.js` 顶部）；`mesh.rotation.y` 与头部追视基线都改用 `displayYaw`（转身期间头先到、身子后到）。纯视觉层：不动移动方向与攻击判定，怪物朝向本就不进联机协议。
- **B46 第一人称二层皮肤**：第三人称早有 overlay 壳（hat/jacket/sleeve/pant），第一人称手臂此前只有 base 层 → 袖子在第一人称消失。现 `FirstPersonHand._buildArmOverlay` 用 `PlayerSkin.buildPartBox(..., 'overlay')`（同一套面表、只换 UV 区域）建同尺寸盒，外扩比例走共享纯函数 `overlayScaleFactor(px)=(px+0.5)/px`（第三人称同源），作为 `armMesh` 子节点随手臂动；材质 `transparent + alphaTest 0.01 + DoubleSide`，与 base 共用一张贴图，换肤时旧几何/材质/贴图各释放一次。默认皮肤第二层全透明 → 默认外观无袖子属原版语义。
- **B47 类原版死亡动画**：怪物死亡改为原版"侧倒躺平 → 到点消失"——`src/entity/anim/DeathPose.js`（纯数学）给 `deathTilt/stepDeathAnim/makeDeathAnim`，曲线复刻 `LivingEntityRenderer`（`sqrt(min(1,(tick-1)/20*1.6))`，90°，20 tick = 1s，约 0.675s 触地）。`MobManager` 的 `dyingAnim` 分支**只写 `mob.bodyRoot.rotation.z`**（bodyRoot 在脚部、怪物朝 +Z → 以脚为支点侧躺）；旧的 `scale.setScalar` 缩小 / `rotation.y += dt*8` 自旋 / `opacity` 渐隐三件套已删，别加回来。红光余辉仍走 `emissive`（前 0.5s 衰减）。
- **B47 飞行前倾过渡**：`HumanoidAnimator` 的 `_flyLean`（`damp` + `FLY_LEAN_RATE=6`，速度按 `FLY_LEAN_REF=8` 归一化）替代旧的 `clamp(speed*0.03)` 直映——创造飞行 0↔12m/s 是输入直给，直映会让身体秒趴/秒起；实测单帧 ≤0.021rad、1s 到 0.32rad。仅 `flying` 时累积，地面高速不吃。
- **B49 手持物品隐藏手臂**：`FirstPersonHand.currentName` 是唯一真相，`_syncArmVisible()` 单入口（`armMesh.visible = !currentName`）——`setItem` 在异步建模**之前**先切（切手当帧生效）、`update` 每帧自愈、`resetForWorld` 换存档复位（`currentName=undefined` + `_buildSeq++` 丢弃在途构建）。只切 `armMesh.visible`：B46 袖子是它的子节点随之隐藏（**别去动 `armOverlay.visible`**），`itemGroup` 不受影响。模板构建失败回退显示手臂。
- 回归网 `tests/player-animation.mjs`（B44 动作/骨架、B47 死亡/前倾、B62 蹲伏、B63 表情）+ `tests/ui.mjs`（F3 调试屏 + 手持隐藏手臂）；浏览器截帧手法（自建平台 + `game.paused=true` 冻结帧 + 注意后台节流）见 `docs/agent-notes/rendering-animation.md` 的「动作系统·实机验证」。

### 表情动作（B63）

- **姿态在 `src/entity/anim/Emotes.js`（纯数学）**：`EMOTES` 六种预置（`wave/bow/cheer/dance/point/laugh`，**id 是联机载荷，只能追加不能改名**）、`emoteWeight` 起手/收势包络（0.24s / 0.32s，任何表情时长必须大于两者之和）、`emotePose(id,t,dur)` 返回绝对姿态。
- **动作器只在最上层混合**：`HumanoidAnimator.startEmote(id)` / `stopEmote()` / `emoteId`；每帧在所有基础层（行走/腾空/游泳/飞行/蹲伏/落地/挖掘）之后按权重用 `mix` 接管姿态通道，`armSpreadL/R` 是**单臂**增量通道（`applyHumanoidPose` 相加到对称 `armSpread` 上）。不要把它写进基础层——那会让"边走边挥手"的手臂被步态正弦带偏。
- **入口唯一**：`Game.playEmote(id)`（本地第三人称动作器 + `hud.showToast(t(label))` + `audio.emote()` + 联机 `net.sendEmote`）。窗口 `src/ui/EmoteScreen.js` 只负责选择；第一人称看不到自己，靠冒泡提示给反馈。
- **联机**：`MSG.EMOTE` 纯新增消息（C2S `{id}` → 服务器 `isEmoteId` 白名单 + `broadcastDim` 转发不含本人 → 各端 `RemotePlayer.playEmote`），**不升 `PROTOCOL_VERSION`**、不进账本、不落盘；限速走 `chat` 档。
- 回归网 `tests/player-animation.mjs`。

### 书写方向（LTR / RTL，B63）

- **唯一收口点 `src/ui/direction.js`**：语言→方向映射只有 `RTL_LOCALES`（当前只有 `ar`）；`i18n` 的 `initLocale` / `setLocale` 各调一次 `applyLocaleDirection`，**界面代码不要自己判 `getLocale() === 'ar'`**。方向落在 `<html dir>` 上（flex 行、文本对齐、grid 排布随之镜像）。
- **内联 `left/right` 不会被 `dir` 镜像**：贴边常驻元素必须用 `anchorToSide(el, 'left'|'right', offset)` 登记（方向变化时自动换成对侧 `left:auto`），不要再写死 `el.style.left`；已接线的有主菜单版本号/许可入口、HUD 版本号、InfoBar、DebugScreen、ChatBox（含输入框）、NoticeBanner。
- **反向需求**：槽位顺序类（快捷栏 1..9、背包两条快捷栏行）用 `pinLtr(el)` 钉死；用户输入与聊天消息用 `autoDirection(el)` / `dir="auto"` 交给浏览器 bidi。间距类用逻辑属性（`margin-inline-end`、`border-inline-start-width`）。
- **边界**：只影响 DOM 布局，不改 canvas 绘制（物品图标、头顶快捷栏精灵文字不镜像）、不进存档与协议。
- 回归网 `tests/ui.mjs`。

## 代码风格

- 纯 vanilla JS（.js），无 TypeScript，无 JSX。
- 注释用中文，代码标识符用英文；不添加注释除非明确要求。
- 文件头部有简短中文说明注释（如 `// Game.js -- 游戏主类`），新文件保持此习惯。

## 平台

- 双平台开发环境：Windows（PowerShell 5.1，脚本 `start.cmd`）与 Linux/macOS（bash，脚本 `start.sh`），两脚本动作与语义对标。
- Windows：链式命令用 `;` + `if ($?)`，不要用 `&&`；路径含空格的可执行文件用 call 操作符 `& "..."`。
- Linux/macOS：标准 bash 语法，链式命令可用 `&&`；后台常驻进程由 `start.sh` 用 `nohup` 封装（pid 兜底在 `.run/`，日志落 `*.log`，均已 gitignore）。
- `Read` 工具对长文件有重复返回前几行的 bug，长文件请改用 `Read` 的 offset/limit 分段，或 `Select-String`（Windows）/ `grep`（Linux）。

## Docker 部署（B50 起）

- **形态**：单端口一体化——镜像内同时含客户端静态站与联机服务器，同一 Node 进程同一端口（3001）提供。`GET /` = 客户端（`dist/index.html`），`GET /admin` = 管理面板，`/api/*` 与 `WS /ws` 行为不变。
- **`HAS_STATIC` 启动时求值一次**：本地未 `npm run build` 时 `GET /` 回退管理面板——这是本地开发与跑批的行为基线，不能改。静态兜底必须排在 `/api/*` 之后，否则抢占接口路径。
- **目录穿越防护**：`serveStatic()` 用 `path.resolve` 后做前缀比对（`target.startsWith(STATIC_DIR + sep)`），不要改成 `path.join`——`../` 会逃逸。
- **数据目录**：`store.js`/`config.js` 支持 `TIDERIFT_DATA_DIR`（容器内 `/data`），**默认值必须保持不变**（`server/tests/store.mjs` 断言默认目录归档位置）。世界与配置同卷，避免单独挂 `config.json` 时被 Docker 建成目录导致 `EISDIR`。
- **前端同源推导**：`lanStatus.js` 的 `defaultLanHost()` 在 http(s) 页面返回 `location.hostname`，容器部署后玩家无需手填 IP；`DEFAULT_LAN_HOST` 常量保留供测试引用，但 `getLanHost()` 不得直接返回它。
- **Dockerfile 必须 `COPY src ./src`**：`server/room.js`/`flow.js`/`furnace.js` 直接 `import '../src/…'`，依赖闭包 33 个文件且随功能增长，逐个列举会静默漏拷。反向也成立：`src/net/NetworkManager.js` 依赖 `server/protocol.js`，builder 阶段必须拷它。
- **runtime 阶段零 `RUN`**：`RUN` 在目标架构执行，本地无 QEMU binfmt 时 arm64 直接 `exec format error`。所有准备放 `--platform=$BUILDPLATFORM` 的 builder/deps 阶段，runtime 只用 `COPY --chown=node:node` 落地（**漏 `--chown` 会 EACCES 读不了 src**）。
- **健康检查用 `/admin`**：`/api/status` 在开启管理口令后返回 401，不能作探针。
- **GHCR**：`.github/workflows/docker.yml` 在 push master / 推发布 tag（`beta-build-*`）时构建推送，PR 只构建不推送；多架构 `linux/amd64,linux/arm64`。**首次推送后需人工在包设置确认 Public**，否则匿名拉取 401。
- **发布触发的坑（B60 修 → B63 再改）**：**同一条流水线绝不能同时挂 `push: tags: ['beta-build-*']` 与 `release: published`** —— 两者 `github.ref` 同为 `refs/tags/<tag>`，撞进同一个 `concurrency.group` 且 `cancel-in-progress: true`，后到的那条会取消前者，被取消的 run 计入 commit checks，仓库首页显示红叉。B63 起 Release 由 `release.yml` 用仓库 `GITHUB_TOKEN` 创建，而 **GITHUB_TOKEN 触发的事件不会再生 workflow run**（GitHub 防递归规则），`release: published` 收不到自动创建的那条 Release —— 所以三条流水线（release / deploy-pages / docker）统一以 **tag push** 为触发点，各挂一条，互不取消。镜像 tag 用 `type=raw,value=${{ github.ref_name }},enable=${{ startsWith(github.ref, 'refs/tags/') }}`（`github.event.release.*` 已不再存在，别再用）。
- 防回退细节见 `docs/agent-notes/infrastructure.md`。

## 局域网联机（LAN 多人，阶段 0–12 已完成）

- **架构 thin-host**：Node 服务器 = 房间/玩家管理 + 方块/容器/熔炉/掉落/工业/魔法等账本 + 消息中继 + 时间权威 + 服务器固定节拍模拟；各客户端同 seed 自生成世界（确定性 `TerrainGenerator(seed)`，不用 Math.random）、自跑物理，只同步增量。消息键 `t`，`server/protocol.js` 集中定义；消息表与全部协议细则见 `docs/agent-notes/multiplayer.md`。
- **端口与房间**：服务器 3001、前端 5173（Vite 仅监听 127.0.0.1，局域网其它玩家走 3001 同源静态托管）、管理面板 `http://127.0.0.1:3001/`；`RoomManager = Map<房间名,Room>`，同名房同世界、seed 首建固定；房间名 trim 后截断 40 字符（config 名单 key 同口径 40）；空房即时回收（最后一人退房落盘后从内存 `rooms` 删除，存档保留；删房 API 支持仅磁盘房间）；`getRoom` 只读本房间单文件快照（`store.loadRoomSnapshot`），重复 `create_room` 仅首次固定 seed/清单时落盘；文件名 `store.roomFileName` 单射百分号编码，备份列表要求前缀后全为时间戳数字；`welcome.players` 恒空、joinRoom 用 `player_join` 回放；落盘 `server/world/<房间>.json` 与 `server/world/players/<房间>.players.json`；游戏内 `/room`、`/rebuild`；重连必须 `JOIN_ROOM { room: this.room }`；被踢 `kicked` → `_explicitClose` 停自动重连。
- **网络契约**：结构/箱表确定性两端一致（见 world.md）；`World.setBlock` 唯一方块写入入口、`net.bindWorld` 在 `new World` 后立即执行、`applyRemoteBlock` 用 `_applyingRemote` 防回环；协议纯新增字段/消息不升 `PROTOCOL_VERSION`，改既有字段语义才升；`parseServerMessage` 单点入口防御；脏包校验先 `typeof` 再 `isFinite`（JSON NaN→null）；服务端对坐标/数量/文本/结构设上限，坏包/坏快照不崩服。
- **远端与生命周期**：RemotePlayer 关节模型 + 时间戳样本插值（缓冲≤40、时钟偏移 0.9/0.1、**下标 i 钳到 len-2**、SNAP>4 清空）+ netStats 自适应延迟（RTT EMA + 抖动 EMA，`0.05+rtt/2000+jitter/4000` 钳 0.05~0.4，头余量仅无 RTT 兜底）；player_state 可选 `held/selected/hotbar/sprint/mine/sneak/rtt`，服务端清洗透传、旧端缺省兼容；观战不广播位置、F5 切目标、R 重生、相机指数平滑；死亡掉落归属锁 3s（锁内拒绝 `drop_deny`+补发+`takePendingPickup` 回滚），同次死亡 `_diedDrops` 去重；`_pending*` 缓存统一在 `onWorldStarted()` 冲掉；重连清 `_roster/_sentRtt`。
- **管理/运维**：`server/admin.html` + `/api/status|config|broadcast|kick|logs|tokens*|whoami|whitelist|settings|stats|room/<name>/...`；`adminToken/adminTokenExpires` 兼容 default 账号，`adminAccounts`（op/viewer）任一未过期即可鉴权；过期仅放行 `POST /api/config` 且只能自助续期（≤24h）/注销当前账号自身（`applyExpiredSelfService`）；viewer 非 GET 403（备份 GET 也显式拒）；adminLog 200 环形 + 10s WeakMap 聚合；白名单/op 名单/roomSettings 存 config（不搬 roomSnapshot，保留键拒绝）；roomSettings 服务器权威 + 客户端发送口短路；`rateLimits` 九档 `{chat:30,block:900,state:1800,join:30,skin:30,profile:60,skinFetch:30,ruin:120,misc:300}`（**getLimit 活读 config**，新增档同步 tierOf/连接限速器/sanitize）；流量统计挂 `Room.sendTo` 出向与 `raw.length` 入向；队伍会话级、上限 8（每房队伍上限 64）、队长离队解散；玩家档案数值 typeof 强校验、10s 节流落盘、同维应用位置；备份仅 op、ASCII 文件名；世界落盘三分法（`save`/`saveSoon`/`flushWorld`）。
- **阶段 11 关键**：挖掘周期写 `hand.miningPeriod = hardness/speedMul` 钳 0.25~1.0s；`player_state.mine` 驱动远端摆臂；`RemoteHotbarSprite` 每实例 texture/material dispose；Tab 列表按住显示、keydown 处 preventDefault（单机也吞）、blur 收起，名单用 `NetworkManager._roster` 不遍历 `remotePlayers`。
- **机制同步**：TNT 点燃态走既有 block_set、引信各端本地 4s、爆炸置 `world._batchBlockWrites` 走 `BLOCK_SET_BATCH`；箭矢/凋灵之首事件广播（初速/纯视觉）、伤害由射端或命中端本地结算、不进账本；潜影盒 data 通道 `sanitizeItemData` 盒中盒整体拒绝、带 data 不堆叠；`MSG.EMOTE` 白名单同维转发不含本人、chat 限速、不落盘；B36 F-1 漏斗 `flowSweep` 权威 + `_isFlowManaged` 拒绝回 `CONTAINER_DENY` + 每房 64；F-2 熔炉账本 + `FURNACE_OPEN/FURNACE_SET`、服务器 `tickFurnaces`（dt 钳 1s）、客户端只显示；工业/魔法协议与权威见 `extra-content.md`。
- **服务端加固（B65 审查修复）**：`onBlockSet` 与 `onBlockSetBatch` 共用 `_placementDenied`（模块开关/漏斗 64/工业方块 512/单网络 128 节点，批量被拒逐格回滚+提示）；`safeInt/safeNum` 只接受 `typeof number`（null/字符串/布尔不再强转覆盖 fallback）；管理 API（皮肤代理除外）校验 Origin 与 Host 同源、写请求须 `application/json`；WS 握手 `verifyClient` 校验 Origin（同主机异端口/回环放行，跨源 403）；`readBody` >64KB→413、非法 JSON/null/非对象→400 且 error/aborted/close 必 settle；`server.listen` error 显式退出；被踢/被拒/无效 recoveryId 玩家立即从 `room.players` 移除并置 `_kicked`，CLOSING/被拒连接消息不再派发；同房重进 `addPlayer` 先 `leaveTeam`；`player_full.mode` 与 `aether_state/finale_state` 同 host/op 与维度校验。细节与回归见 `docs/agent-notes/multiplayer.md`、`docs/agent-notes/infrastructure.md`。
- **测试/CI**：`npm test`（= `./server/tests/run-all-tests.sh`，纯 node 套件→清状态→起服→联机套件→停服；**套件清单与计数以脚本输出为准，不维护 N/N**）；server 测试全部在 `server/tests/`（仿照 `tests/` 按领域合并为 6 个套件：纯 node `store`/`room-ledgers`，联机 `net-lifecycle`/`admin-security`/`gameplay-sync`/`extra-content`，每段 `isolated()` 分节、联机段末 `server/tests/lib/ws-track.mjs` 关闭本段连接；纯 node 套件 `SERVER_PURE_SUITES` 在前、联机套件 `SERVER_LIVE_SUITES` 起服后按序；共享路径模块 `server/tests/lib/server-paths.mjs`）；同 live 服务器非幂等（重复跑前清 `server/world/` 与 `server/config.json`）；runner 唯一（`tests/harness.mjs`/`server/tests/test-lib.mjs`，禁止自写样板/`process.exit`），新增套件必须在 `server/tests/run-all-tests.sh` 注册；`tests/lib/game-env.mjs`+`tests/game-behavior.mjs` 是 Game 行为安全网（共享环境模块必须放 `tests/lib/`，边界见 build-plans）；CI 全量 `node --check` + `npm run build` + 跑批；agent 驱动冒烟不进 CI。

## 任务进度（Roadmap）

LAN 联机阶段 0–12、叙事篇章（Build 14–19）、额外内容（Build 51–56）与后续 Build 30–65 均已交付；各阶段交付内容与提交号用 `git log --oneline` 查看。仓库：`https://github.com/illagerCPR/Tiderift.git`（原 Web-MC → CubeWorld → **Tiderift（裂潮，B29 定名，世界观见 `docs/worldview.md`）**；localStorage 前缀 `project-mc-save-` 为兼容保留不动）。**提交信息一律使用英文（Conventional Commits，见 `CONTRIBUTING.md`）**。

**交付约定（2026-09-12 起）**：每完成一个阶段性批次即 `git push origin master`，并用 `gh run watch <runId> --repo illagerCPR/Tiderift --exit-status` 确认 CI 绿后再收尾汇报；不积压未推送的本地提交。

**版本号与发布规则（2026-09-13 确立；B29 起更新）**：
- 版本格式 **Tiderift Beta Build X**（B29 前为 `CubeWorld Alpha Build X`；前缀变动 Build 数不重置）；X 从 1 起，**每次功能交付完成（批次 push + CI 绿）递增 1**，一个批次 = 一个 Release。
- 版本常量唯一来源 `src/version.js`（`BUILD` 数字 + `VERSION_LABEL` 模板）：递增版本只改这一个数字，其他地方一律引用常量，禁止硬编码版本文本。
- **版本号同步纪律**：每次递增 BUILD **必须在同一批次提交内更新 `src/version.js`**；发布前核对 BUILD = 目标 Build 号（曾发生 Release 连发而常量未升的失误）。
- 显示规则：主界面（`MenuScreen.versionEl`）与游戏内（`Hud.versionTag`）**左下角**常驻文本 `Tiderift Beta Build X`，格式勿改；新增 UI 不得遮挡/移除（主菜单元素挂 body 勿挂 `MenuScreen.el`——`render()` 重建 innerHTML 会清除）。
- 发布（B63 起自动化）：每批 CI 绿后 `git tag -s beta-build-<X> -m "Tiderift Beta Build <X>"` + `git push origin beta-build-<X>`，tag 指向已绿的 master 提交（B29 前 tag `alpha-build-1..28` 保留不改）。推 tag 触发 `.github/workflows/release.yml`：构建 → 打包 `dist`（`.tar.gz`+`.zip`+`SHA256SUMS.txt`）→ `scripts/release-notes.mjs` 按 Conventional Commits 生成说明 → 创建/更新 Release 并上传产物。**不要手工 `gh release create`**；补发就重跑 Release 工作流（dispatch 选目标 tag）。`release.yml` 硬校验 `src/version.js` 的 BUILD 与 tag 号一致，不一致失败。
- **GitHub Pages 部署（B63 起）**：由 `.github/workflows/deploy-pages.yml` 在**推发布 tag** 时触发，产物取自该 tag；push master 只跑 CI、不再部署，**不打 tag 的批次不会更新线上站点**。不要改回 `release: published`（GITHUB_TOKEN 防递归）。手动补发/回滚：`gh workflow run deploy-pages.yml --repo illagerCPR/Tiderift --ref <tag 或 master>`。
- **GitLab 镜像侧（B64 起）**：`.gitlab-ci.yml` 只在推发布 tag 时跑两个作业——`release`（版本常量核对 → GitLab 形态说明 → `scripts/gitlab-release.mjs` 用 `CI_JOB_TOKEN` 调 REST API 建/改 Release，**不附构建产物**）与 `pages`（构建并发布站点）；分支提交零作业。**不要改回 `release:` 关键字**（要外网下载 release-cli/glab，且只用 `CI_SERVER_URL`）。细节见 `docs/agent-notes/infrastructure.md`。
- **发布授权（2026-10-23 用户确认；B63 起流程简化）**：只要本轮交付已明确包含发布（用户点名"这一轮要发版"，或计划写明某轮发布 `beta-build-X`），CI 全绿后即**直接 `git tag -s` + push tag**，无需再向用户逐次确认；计划未提及发布时才需要先问。
- **文档过时检查（2026-12-12 用户要求）**：**打 tag 之前必须通读并核对会过时的内容**——README（中英两版）的键位表/功能条目/已知限制/语言与 RTL 说明、`docs/development.md` 的命令与发布流程、AGENTS.md 的版本号与触发口径；发现过时内容就在同一批次里改掉。
- **更名落地（B29）**：游戏内显示名/README/徽章/package.json 已改 Tiderift；仓库已 `gh repo rename`（旧 URL 自动重定向）；**本地工作区目录名 `project-mc` 保留**；`res/logo-tiderift-js-edition.png` 为当前 logo。
- **候选状态**：阶段 12 三项（Tab 玩家列表/服务器性能面板/私聊与队伍）已交付 Build 38；「远端玩家盔甲外观同步」已废弃（2026-10-23）；历史计划与审计见 `docs/archives/build-plans.md`。

**已交付批次速查（细节在对应主题文档）**：Build 30–33 改进审查与修复（F3 拆分/行为回归网/安全加固）→ `archives/build-plans.md`；Build 34–37 New Horizon A–G → `agent-notes/progression.md`、`world.md`、`multiplayer.md`；Build 38 LAN 三项、Build 39–40 贪心合并与修复 → `rendering-animation.md`、`multiplayer.md`、`ui.md`；Build 41–49 灵魂出窍/皮肤/手臂/命令面板/存档导出/调试屏/床门/TNT → 对应主题文档；Build 51–56 额外内容 → `extra-content.md`；Build 57–64 教程成就/光照重构/彩色光/阴影修复/交叉面/GitLab → `rendering-animation.md`、`progression.md`、`ui.md`、`infrastructure.md`；Build 65 全量代码审查修复（9 轮：运行时/服务端/鉴权/UI XSS/网络边界/玩法门控/性能资源/服务端稳健性/文档与依赖）→ 各主题文档与本文；Build 66 代码审查修复（远端方块落在未加载区块只记账不生成地形、容器账本残留清理、存储禁用时存档读写容错、服务端坐标 y 范围 / 畸形 URI 编码 / 昵称控制字符 / 房间名孤立代理项）→ `agent-notes/multiplayer.md`。

## 文档索引（按需必读，防回退）

本文件只保留每轮会话必需内容；各批次踩坑备忘已按主题合并进 `docs/agent-notes/`（历史计划/审计在 `docs/archives/`）。**改动对应子系统前必须先读对应文件**；新批次备忘写入对应主题文件并同步更新下表，禁止把历史批次叙事追加到本文件（全局级陷阱除外）。

**文档归档约定**：已交付的审计/计划/设计稿移入 `docs/archives/`（只读留档，不再续写）；活文档不进归档——`README.md`、`AGENTS.md`、`docs/TODO.md`、`docs/bug.md`、`docs/development.md`、`docs/worldview.md`、`docs/agent-notes/` 与在办计划。归档/合并后必须同步改完仓库内所有引用路径（含 `src/` 注释里的文档引用）。

| 文件 | 何时必读 |
|---|---|
| `docs/development.md` | 环境/命令/项目结构/测试与 CI/发布/浏览器验证工具 |
| `docs/worldview.md` | 叙事/命名/机制差异红线/术语表 |
| `docs/agent-notes/world.md` | 地形生成、结构、群系、村庄、战利品/交易、维度/传送门、下界/末地/天域生成、流体、modifiedBlocks 账本 |
| `docs/agent-notes/rendering-animation.md` | 渲染、光照/后处理/阴影、材质与 BlockIcon、网格/贪心合并、皮肤 UV、第一人称手、动作/怪物骨架/表情 |
| `docs/agent-notes/gameplay.md` | 生存物品/工具盔甲/经验、门床/TNT、物理/游泳/氧气/自动跳跃/蹲伏、进食、怪物 AI/寻路/索敌、Boss、信标、滑翔 |
| `docs/agent-notes/progression.md` | 教程/成就、游记、航标、竞速、蓝图、遗迹、潮候 |
| `docs/agent-notes/ui.md` | 菜单/设置/全景/粒子、容器界面/JEI/命令面板/调试屏、输入门控/鼠标交互域、音频、地形 Worker、i18n/RTL、存档导入导出、灵魂出窍 |
| `docs/agent-notes/multiplayer.md` | 联机架构、协议表、服务器配置/鉴权/档案/白名单/备份/限速、插值、掉落/容器/漏斗/熔炉、Tab 列表/队伍/统计、表情、TNT/箭矢/潜影盒 |
| `docs/agent-notes/extra-content.md` | 工业/魔法额外内容（世界清单、五道闸、B51–B56 全部规则） |
| `docs/agent-notes/infrastructure.md` | Docker、GitHub/GitLab 流水线、发布自动化、托管/数据目录 |
| `docs/archives/narrative-design.md` / `extra-content-design.md` / `build-plans.md` | 只读设计/历史计划背景（不覆盖现行防回退规则） |

核心防回退速查（详见各主题文档）：worker 图必须副作用导入 `BlockDefs.js`（否则全空气）；`BlockRegistry/ItemRegistry` 是字段白名单（新 def 字段漏加即静默丢弃）；服务端数值字段先 `typeof === 'number' && Number.isFinite`（JSON NaN→null、`Number(null)=0`）；eval 探针警惕 Vite `?t=` 实例分裂（走真实 UI 或页面实际 URL）；不写本地环境信息；不改既有测试断言语义（迁移须同步改绊线）。

历史高危 bug 快查（细节见对应主题文件）：`EntityPhysics.moveAxis` z 轴碰撞回退曾误用 `bx` 致实体瞬移（回退坐标必须取当前轴 `bc`）；`Mob` 攻击分流用 `target.isMob` 鸭子标记而非 instanceof（HMR 双模块实例下 instanceof 失效）；`NetworkManager` 重连必须 `JOIN_ROOM { room: this.room }`（空 payload 会静默掉进 default 房）；`_placeDragonEgg` 非幂等（现状由回归钉住，修时同步更新测试）；`ChunkMesh.addCross` 必须自写正反绕向；`geo.setIndex(TypedArray)` 必须包 `BufferAttribute`；`addCross` 调用处必须接收返回值。
