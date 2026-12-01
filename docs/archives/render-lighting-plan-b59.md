# Tiderift Beta Build 59 · 光照系统重构（完整档接近原版风格光影）实施计划

> 状态：**已交付（2026-12-01）**，本文保留为交付记录。实际落地与计划的两处偏差见文末「交付偏差」。
> 交付实现：R1 `618f2b2` / R2 `be569c9` / R3 `2294b7d` / R4 `85f8801` / R5 `466aa10` / R6（本轮）。
> 上游：用户 2026-12-01 指派「Build 59：重构光照系统，使其在光照增强完整挡拥有接近原版光影的效果」，
> 口径补充：「原版光影，特指原版 mod 光影」＝**原版风格的 Iris/OptiFine 光影包**（BSL / Complementary /
> Photon / Sildur's 一类），不是 MC 原生无光影的画面。
> 版本：`src/version.js` 的 `BUILD` 保持 **58**，收尾轮统一升 59（一个 Build = 一个 Release）。

---

## 一、目标口径：把「原版（风格）光影」翻译成可验收的特征表

光影包（光影 mod）之所以"像光影"，不是单靠一个特效，而是**同一套光——同一套颜色——贯穿天空、地形、水、
实体、后处理**。下表把参照物拆成可实现的条目，并标注我们在 B58 的起点：

| # | 光影包特征 | B58 现状 | 本批目标（完整档） |
|---|---|---|---|
| A | 光照贴图（lightmap）：天光/方块光分色、亮度曲线、暗部有层次 | ❌ 线性 `max()` + 抬底 `uMinLight`，15 级量化直接进 shader | ✅ 16×16 LUT，vanilla `l/(4-3l)` 型曲线 + 天光/方块光分色 |
| B | 天空渐变 + 地平线暖光 + 晨昏过渡 | ❌ 纯色球，雾色＝天空色，晨昏整屏灰白（实测） | ✅ 天顶/地平线双色渐变 + 太阳方向光晕 + 雾色随地平线 |
| C | 太阳/月亮方向光与软阴影（含低角度长影） | ⚠️ 仅地形接收、仅太阳、方向项只在阴影开关时存在 | ✅ 统一方向光模型（地形/水/实体），软阴影 + 月光 |
| D | 实体与地形同一套光照（手、怪、掉落物） | ❌ 实体走 Lambert + 场景 Ambient，夜间手/怪接近全黑（实测） | ✅ 实体材质接入同一 lightmap + 阴影 + 方向光 |
| E | 彩色方块光（火把暖橙 / 海晶青 / 岩浆橙红） | ❌ 单一暖色 `uTorchTint` | ⚠️ 决策项 D2（默认做，可降级为单色） |
| F | 水：波纹法线、深度色、菲涅尔反射、太阳高光 | ⚠️ 有平面反射/高光/正弦扰动，无深度色与法线细节 | ✅ 深度吸收色 + 双轴法线 + 反射强度分层 |
| G | 泛光 / 色调映射 / 曝光标定 | ⚠️ ACES + Bloom(1.05/0.9/0.5)，晨昏过曝、白天发灰 | ✅ 以新光模型重新标定曝光/阈/强度 |
| H | 体积光、云影 | ✅ 已有（24 采样 god rays、云影 0.28） | ✅ 保留并按新天空色标定 |
| ✗ | SSAO / 光线追踪 / 体积云 / 天气 / 景深 / 运动模糊 / TAA | — | **不做**（超出"原版风格"且成本高，见 §五 红线） |

## 二、现状诊断（代码核查 + 2026-12-01 实测）

### 2.1 现有资产（不要推倒重来）

- **体素光**：`Chunk.light` 单字节（高 4 位天光 / 低 4 位方块光），`LightEngine` BFS 泛洪 + 双队列增量更新；
  天光垂直 15 无衰减。
- **网格端**：`ChunkMesh` 逐顶点平滑光照（四角均值）+ AO（4 档 `AO_CURVE`）+ 面向系数
  `FACE_LIGHT=[0.7,0.7,1.0,0.5,0.85,0.85]`，AO 各向异性翻转对角线；贪心合并（B39/B40）。
- **着色**：solid/water 共享 `MeshBasicMaterial` + `onBeforeCompile`（`VoxelLight.js`），
  `lv = max(uSunTint*sky*uDayLight*cloudShadow, uTorchTint*block)`，再 `uMinLight+(1-uMinLight)*lv`。
- **增强层**：云影、水面平面真反射（半分辨率 RT + mipmap）、太阳阴影贴图（2048 / PCFSoft / 每帧 pass）、
  泛光（阈值 1.05 / 强度 0.9 / 半径 0.5）、体积光（24 采样 / 衰减 0.93）、ACES + 调色 + 暗角。
- **档位**：`gfx: off|basic|full`，**默认 full**；子开关 `gfxBloom/gfxGodRays/gfxWaterReflection/gfxShadows`。

### 2.2 实测证据（seed `42`、renderDistance 4、1280×720、headless SwiftShader）

| 场景 | 观察 | 证据 |
|---|---|---|
| 正午平原（full） | 画面发灰、对比度低；材质色偏淡 | `.run/b59/full-noon.png` |
| 黄昏 17:24（full） | **整屏灰白**：天空是 0.68/0.65/0.72 的平灰，雾色同色，地平线无暖光 | `.run/b59/full-dusk.png` |
| 清晨 07:14（full） | 远景整片白雾，天空与地形没有色彩层次 | `.run/b59/shadow-platform.png` 同期截图 |
| 夜晚（full） | 地形统一蓝灰、无月光方向感；**第一人称手持物近乎全黑** | `.run/b59/full-night.png` |
| 火把照墙（full） | 暖色光池只有 2~3 格就陡降，单色，无远处衰减层次 | `.run/b59/full-torch.png` |
| 海面（full） | 平面 + 正弦微扰，缺深度色/法线细节，远处呈条纹 | `.run/b59/full-water.png` |
| 开销（同机位） | 关闭档 **195 calls / 245k tris**；完整档 **539 calls / 857k tris**（2.76× / 3.5×）；单独开阴影 **+247 calls** | `renderer.info`（B49 口径） |

> 说明：headless 软渲染的绝对帧率无参考价值，但 **draw call / 三角数 / 像素差分** 可信。

### 2.3 结构性问题（这才是"重构"要解决的）

1. **四套光照公式并存**：地形/水（GLSL `max()`）、实体（Lambert + 场景 Ambient + `entityLight.js` 的
   `v=0.55+0.45*l` 染色 + emissive 辉光）、粒子（生成时 CPU 采样）、发光方块 light mesh（全亮 ×2.2）。
   → 同一格火把下，方块、怪、手、粒子是四种亮度。
2. **没有"光"的单一真相**：`uDayLight/uSunTint` 由 `Game.update` 写，`uMinLight/uWaterFx` 由
   `Settings.applySettings` 写，`sunTint` 由 `Sky.update` 写，维度档案由 `dimensions.js` 写，
   `lightBoost` 又回到 `Game.update`。任何一处漏写就是一个观感 bug。
3. **天空/雾/环境色没有模型**：天空球是纯色，雾色直接复制天空色 → 晨昏必然"整片同色灰"，
   远景没有地平线暖光（光影包最先被认出的特征）。
4. **实体在光照之外**：Lambert 用 `AmbientLight(0x8090a0)` + `DirectionalLight`，与体素光无关 →
   夜间手持物发黑、洞穴里的怪和地形亮度不匹配；`entityLight.js` 只能近似补一点 color 染色。
5. **方向光不存在于"光模型"里**：背光面压暗项（`1-0.40*sunVis*(1-ndl)`）被塞在 `uShadowOn` 分支里，
   关掉阴影就没有体积感；且只作用于地形，水与实体各走各的。
6. **完整档开销无门控**：反射每帧全量重渲（哪怕屏幕里没有水）、阴影每帧全量 pass、god rays 已有门控。
7. **光照相关的档位逻辑散落五处**：`Settings.applySettings` / `Renderer.setGraphicsMode` / `Game.update` /
   `PostFX` / `SunShadow`，新增效果必须同时改五处，极易漂移。

## 三、目标架构（重构后的形态）

```
                ┌────────────── LightState（每帧一次）──────────────┐
                │ time / dimension / sunDir / sunColor / moon /    │
                │ exposure / tier / 玩家位置                        │
                └───────────────┬──────────────────────────────────┘
                                │
        ┌───────────────────────┼───────────────────────────┐
        ▼                       ▼                           ▼
  LightingModel(JS)        Lightmap(16×16 LUT)         SkyGradient / Fog
  曲线/色表/tier 能力表     DataTexture，脏标记重建      天顶/地平线/雾色/水下
        │                       │                           │
        ├── JS 镜像（实体采样、粒子、掉落物、HUD 校色）       │
        └── GLSL chunk（lightmap 采样 + 方向光 + 阴影 + 雾）  │
                                │
        ┌───────────────┬───────┴────────┬──────────────┐
        ▼               ▼                ▼              ▼
   地形/水注入      EntityMaterial    粒子/掉落物     后处理标定
   (VoxelLight)    (统一实体材质)    (CPU 同式)      (Bloom/曝光/ACES)
```

关键设计（逐条对应 §2.3）：

1. **`LightingModel.js`（纯函数，node 可测）**：亮度曲线 `curve(l)`（默认 vanilla 型 `l/(4-3l)`，
   按 tier 可退化为现行线性）、天光色 `skyColor(dayFactor, sunTint)`、方块光色表（`torch/lava/glowstone/
   sea_lantern/redstone` 调色板）、`evaluate(skyL, blockL)` → 线性 RGB；**GPU 与 CPU 共用同一份参数**。
2. **`Lightmap.js`**：16×16 RGBA `DataTexture`（sky × block 双轴），时间/维度/亮度设置变化时重建
   （8 位精度，肉眼无断层；重建 < 0.1ms，不需要更高分辨率）。地形/水/实体/粒子全部吃这张表。
3. **`LightState.js`**：每帧只算一次的天光/太阳/月光/曝光，写入共享 uniform；
   `Game.update` 里那一大段 gfx 门控收口到这里（档位能力表驱动）。
4. **`EntityMaterial.js`**：以 `MeshBasicMaterial` 为底座 + 统一注入（lightmap × 面向系数 + 太阳 N·L × 阴影 +
   受击/燃烧 emissive 通道），替换现有 Lambert 实体材质；`entityLight.js` 降级为"采样器"。
   （备选：保留 Lambert 只注入 lightmap——改动小但会和 Lambert 自身光照打架，见 D3。）
5. **`SkyGradient`**：天空球改为渐变 shader（天顶色/地平线色/太阳方向光晕），维度档案扩展
   `sky.zenith/horizon`；雾色取地平线色，水下雾色单独档。
6. **渲染按需**：反射只在"相机在水面之上 且 水面在视锥内（等价包围判定）"时渲；阴影按 sun 可见性 +
   投影物数量门控；god rays 沿用现门控。目标是**完整档相对关闭档的 draw call 倍率不升反降**。
7. **档位能力表**：`GFX_TIERS = { off, basic, full }` 每档列出启用的能力（lightmap/渐变天空/实体光照/
   软阴影/彩色光/后处理），所有门控从这张表派生，新增效果只改一处。

## 四、分轮拆分（6 轮，每轮一个独立提交）

| 轮 | 主题 | 主要文件 | 交付标志 |
|---|---|---|---|
| R1 | 光照内核（模型 + lightmap + 地形/水/粒子） | 新增 `src/render/light/{LightingModel,Lightmap,lighting.glsl}.js`；改 `VoxelLight.js`、`Game.js`、`ParticleSystem.js` | 夜/洞穴/火把/正午四组 A/B，off 档逐字节不变 |
| R2 | 实体与手持物光照统一 | 新增 `src/render/light/EntityMaterial.js`；改 `MobManager/PlayerSkin/RemotePlayer/LocalPlayerModel/FirstPersonHand/HeldItemMesh/DropMesh/entityLight` | 夜间手/怪/玩家与地形同亮度 |
| R3 | 天空渐变与大气 | 新增 `src/render/SkyGradient.js`；改 `Sky.js`、`dimensions.js`、`Settings.js` | 晨昏出暖色地平线，雾与天空连续，无过曝 |
| R4 | 方向光、阴影质量、按需渲染 | 改 `SunShadow.js`、`VoxelLight.js`、`PlanarReflection.js`、`Game.js` | 软阴影 + 月光；完整档 calls 倍率下降 |
| R5 | 水体观感 + 彩色光源（决策 D2） | 改 `ChunkMesh.js`、`VoxelLight.js`；按需改 `LightEngine.js`/`Chunk.js` | 水深色/波纹/彩色光；无区块接缝 |
| R6 | 后处理标定、设置面板、文档与收尾 | 改 `PostFX.js`、`VideoSettings.js`、11 语言包、`version.js`、文档 | BUILD=59、套件全绿、Release |

### R1 · 光照内核

- **新增 `LightingModel`**：`curve(l)`、`skyColor()`、`blockColor()`、`evaluate(sky, block)`、tier 能力表；
  全部纯函数 + 常量色板，node 可测。
- **新增 `Lightmap`**：16×16 RGBA LUT；脏标记（时间跨 1/64 天、维度切换、亮度/档位变化）才重建；
  `LinearFilter + ClampToEdge`；提供 `update(state)` 与 `texture`。
- **`VoxelLight.js`**：full 档改采样 lightmap（一次 texture fetch 替代 max/抬底运算）；off/basic 保持
  现行公式（`uLightMode` 分支，shader 编译一次，切档零重建）。
- **粒子 / 掉落物**：CPU 侧改用 `LightingModel.evaluate` 的 JS 镜像（消除第四套公式）。
- **验收**：① `tests/build59-lighting-model.mjs`（曲线单调/端点/NaN/色板/档位表/LUT 与 JS 逐格一致 ±1）；
  ② 固定机位 A/B：off 档像素差 ≤ 0.3%（B58 基线）；③ 夜景/火把/洞穴截图亮度直方图对比（暗部占比、层次数）。

### R2 · 实体与手持物光照统一

- **`EntityMaterial`**：`createEntityMaterial({map, color, alphaTest, side, vertexColors})` 工厂
  = Basic + 统一注入：`lightmap(采样点光值) × 面向系数 + 太阳 N·L × 阴影 + 受击 emissive`。
- 接入 7 处：`MobManager`（怪物，含受击红闪/燃烧）、`PlayerSkin`（本地/远端皮肤双材质 + overlay）、
  `LocalPlayerModel`、`FirstPersonHand`（手臂 + 二层袖子）、`HeldItemMesh`（手/远端/掉落）、`DropMesh`。
- `entityLight.js` 只保留 `sampleEntityLight()`（供 CPU 侧取光值），删除染色/emissive 公式。
- **验收**：① 夜/火把下实体采样点亮度与地形同格差 ≤ 5%（readPixels）；② 受击红闪、凋零/信标效果、
  皮肤换肤、联机远端玩家外观零回归（`tests/build41-skin-uv`、`build46-fp-arm-overlay` 全绿）；
  ③ 手持物在洞穴/夜晚可见（亮度 ≥ 地形的 90%）。

### R3 · 天空渐变与大气

- **`SkyGradient`**：天空球改 ShaderMaterial：`zenith`/`horizon` 双色按视线仰角插值 + 太阳方向暖晕 +
  夜间星空/月亮保留；维度档案扩展 `sky.zenith/horizon`（下界/末地沿用固定色路径）。
- **雾**：颜色取地平线色（不再复制天空球色），距离雾沿用 `applyFogRange`；完整档增加高度衰减项
  （低处更浓，山巅更透）；水下单独雾色/雾距。
- **太阳/月亮/云**：晨昏暖色（吸收现行 `sunTint`），移除已被隐藏的 `sunGlow` sprite 依赖；
  云色调制并入光模型。
- **验收**：① 07:00/12:00/17:30/00:00 四时刻截图：晨昏 R−B > +8（暖），正午天顶/地平线亮度差 > 8%；
  ② 雾色与地平线连续（接缝处色差 < 4/255）；③ 过曝率（>250 像素）< 1.5%。

### R4 · 方向光、阴影质量、按需渲染

- **方向光统一**：`sunDir/sunColor/moonColor` 进 `LightState`；地形/水/实体共用
  `NdotL` 项（背光压暗不再依赖 `uShadowOn`），月光单独一路（低强度、冷色）。
- **软阴影**：PCSS 式可变半影（3×3 blocker 搜索 + 自适应 PCF）或 4×4 PCF（二选一，按实测）；
  阴影颜色 = 太阳色 × 天光，水/实体接收；**月光阴影**复用同一 shadow 相机（夜间切到月亮方向）。
- **按需渲染**：反射只在"水面在视锥内"时渲（等价包围/深度判定）；阴影在无投影物时跳过；
  统计 `stats` 记录各 pass 的 calls，作为性能回归口径。
- **验收**：① 平台+石柱场景影子方向与太阳方位偏差 < 5°、边缘梯度宽度 ≥ 2px；② 夜间月光影子 A/B
  像素差 > 6/255 的占比 > 3%；③ 完整档 calls 相对 R3 不增加（目标下降 ≥ 10%）。

### R5 · 水体观感 + 彩色光源（决策 D2）

- **水体**：网格构建期记录水面到河床的深度 → 深度吸收色（浅青/深蓝）；双轴滚动法线替代正弦微扰；
  反射强度按菲涅尔 + 视角分层；太阳/月亮高光按新光色标定。
- **彩色光源（若 D2 拍板做）**：发射源调色板（火把暖橙 / 岩浆橙红 / 荧石金黄 / 海晶青 / 红石红），
  以**稀疏 per-chunk 颜色数组**在 `LightEngine` 泛洪中传播（无发射源区块不分配，控制内存）；
  网格端输出 per-vertex 光色，与 lightmap 相乘。若性能/内存不达标 → 降级为"最近源调色"（无传播）。
- **验收**：① 浅水/深水亮度差 > 10%；② 波纹随视角变化（两个 pitch 的像素差 > 6/255 占比 > 10%）；
  ③ 彩色光：火把/海晶/岩浆三处色相角差 > 15°，区块边界色差 < 1%；④ 单区块构建耗时 ≤ 9ms（现 ~7ms）。

### R6 · 后处理标定、设置面板与收尾

- **曝光/泛光重标**：以新光模型重新定标曝光、Bloom 阈值/强度（现 1.05/0.9/0.5）、ACES vs 自定义曲线的选择；
  完整档提供"曝光"滑杆（若 D8 拍板）。
- **设置面板**：`光影增强` 分组重排——档位 + 子开关（泛光/体积光/反射/阴影/水波/彩色光）+ 质量档。
- **i18n**：11 个语言包补齐新键，`tests/i18n-parity` 动态键表登记。
- **收尾**：`docs/agent-notes/rendering-lighting.md` 新章节 + `AGENTS.md` 光照节改写；全套件绿；
  `BUILD` 58 → 59；push + CI 绿 + `beta-build-59` Release + Pages 核验。

## 五、红线（不动的东西）

1. **关闭档与基础档的「地形 / 水体 / 后处理」画面不得改变**：off 档逐像素兼容（老玩家/联机/截图对比零影响），
   basic 档只保留现有水反射 + 云影。**实体（怪/玩家/手/手持物/掉落物）例外**（用户 2026-12-01 拍板）：
   D3 选定的统一实体材质对所有档位生效——否则低档要保留一套 Lambert，等于把「四套光照并存」原样留下；
   实体在低档也跟随同档地形公式（关闭/基础档走线性式、完整档走曲线 LUT），保证同档内实体与地形一致。
2. **地形继续走 `MeshBasicMaterial + onBeforeCompile`**：不回到 Lambert/Standard（场景光会把洞穴重新照亮），
   不每区块新建材质，不在切档时 `markAllDirty`。
3. **光照仍是纯客户端视觉**：不进存档、不进联机协议、不影响服务器与确定性生成。
4. **不改方块 ID / 地形生成 / 存档格式 / 协议版本**（本批不新增任何协议与存档字段）。
5. **不加 SSAO / 光追 / 体积云 / 天气 / 景深 / 运动模糊 / TAA**（超出"原版风格"、成本高，且与像素风冲突）。
6. **性能红线**：完整档相对关闭档的 draw call 倍率 ≤ 3.0（现 2.76×）且**新增 pass 必须有按需门控**；
   单区块网格构建 ≤ 9ms；新增顶点属性 ≤ 4 字节/顶点。
7. **共享材质/共享 uniform 纪律不变**：切档、换昼夜、改亮度都不触发区块重建。

## 六、验收口径

**A. 视觉（固定机位，7 组）**：正午平原 / 清晨海面 / 黄昏海岸 / 夜晚村庄 / 洞穴火把 / 水下 / 雨雾远景。
每组与"光影包参照特征"逐项打勾（渐变天空、地平线暖光、影子方向、实体光照一致性、水色层次）。

**B. 定量（readPixels / 截图差分）**：

| 指标 | 阈值 |
|---|---|
| off/basic 档回归（同版本前后） | 像素差 > 6/255 的占比 < 0.3% |
| 过曝率（>250） | 白天/晨昏 < 1.5% |
| 晨昏色温 | R − B > +8（暖色向） |
| 天空渐变 | 天顶 vs 地平线亮度差 > 8% |
| 实体/地形一致性 | 同格亮度差 ≤ 5% |
| 阴影方向 | 与太阳方位偏差 < 5° |
| 水色层次 | 浅/深亮度差 > 10% |
| 完整档开销 | calls 倍率 ≤ 3.0×；新增 pass 全部有门控 |

**C. 回归套件**：新增 `tests/build59-lighting-model.mjs`、`build59-entity-light.mjs`、
`build59-sky-atmos.mjs`、`build59-shadow.mjs`、`build59-water-lightcolor.mjs`；现有 100+ 套件全绿；
`node --check` 全部改动文件。

**D. 性能**：headless 只做相对 A/B；真机帧时间由用户在 Windows 侧抽测（F3 面板已含 `fps / frameMs /
calls / tris`）。

## 七、关键取舍（待你拍板）

| 编号 | 取舍 | 默认（推荐） | 备选 |
|---|---|---|---|
| D1 | 目标参照 | **原版风格光影包（BSL/Complementary 一类）**：保留方块质感，不做电影化 | 更电影化（SEUS 风） |
| D2 | 彩色方块光 | **做**（R5，稀疏传播，可关） | 不做 / 只做单色暖光微调 |
| D3 | 实体光照实现 | **统一替换为 Basic + 注入（`EntityMaterial`）** | 保留 Lambert，仅注入 lightmap |
| D4 | 阴影 | **PCSS 软阴影 + 月光阴影** | 只提升现有 PCF 清晰度 |
| D5 | 天空 | **自研双色渐变 + 太阳光晕** | 引入 Preetham 简化大气模型 |
| D6 | 性能取舍 | **先按需渲染降开销，再谈新增效果** | 允许完整档开销上浮（保观感） |
| D7 | off/basic 档 | **逐字节不变（红线）** | 允许 basic 档跟随新光模型 |
| D8 | 新设置项 | **新增：曝光 / 阴影质量 / 水波 / 彩色光** | 只用现有 4 个子开关 |

## 八、风险与回退

| 风险 | 影响 | 应对 |
|---|---|---|
| 实体材质替换破坏受击闪烁 / 皮肤 / 首人称 | 高 | 分两步（先手/手持/掉落，再怪物/玩家）；`EntityMaterial` 保留 Lambert 回退调试开关 |
| PCSS 阴影开销超预算 | 中 | 默认 4×4 PCF，PCSS 只在"完整档 + 高质量"开启；无投影物时跳过 |
| 彩色光传播内存/CPU 上升 | 中 | 稀疏分配（无发射源区块不分配）+ 性能门控 + 可关 |
| 新天空色与现有泛光/体积光冲突（晨昏过曝） | 中 | R3 与 R6 各做一次过曝率检查；沿用 B58 的蓝天掩除思路 |
| 视觉"像不像光影包"主观 | 高 | 每轮输出固定机位截图给用户确认；D1 口径先对齐 |
| 改光模型污染 off/basic 档 | 高 | `uLightMode` 运行时分支 + 每轮像素差回归 |

## 九、节奏与交付物

- 每轮一个提交（保持 `BUILD=58`），R6 收尾统一升 59 并发布 `beta-build-59`。
- 每轮结束给出：改动条目、验收数据（含截图）、性能读数、遗留问题。
- 文档：本计划在 R6 转为交付记录；`docs/agent-notes/rendering-lighting.md` 增补 B59 节（防回退细节）；
  `AGENTS.md` 的光照节同步改写。

## 十、参考（外部资料，仅作口径对照）

- vanilla 1.21.x `assets/minecraft/shaders/core/lightmap.fsh` 的亮度曲线与天光/方块光分色（`get_brightness`、
  `notGamma`、4% 向 0.75 混合）——可作为 lightmap 曲线的参照实现。
- BSL Shaders 选项表（Ambient Occlusion / Colored Lighting / MINLIGHT / BLOCKLIGHT / SKY / FOG 等分组）
  <https://mcmodwiki.com/shader/bsl-shaders/1.20.1>
- Photon Shaders 特性表（体素彩色光、屏幕空间反射、云层、天气）
  <https://github.com/Mandruyd/photon-shaders>
- 1.21.11 客户端 lightmap 行为描述（SkyFactor / SkyLightColor / BrightnessFactor / notGamma）
  <https://docs.rs/delvec/latest/delvec/compiler/view/scene/fn.lightmap_sky.html>

---

## 十一、交付偏差（2026-12-01 收尾补记）

1. **彩色方块光未做**（D2 的另一半）。原因：需要在 `LightEngine` 的 BFS 里再携带一条颜色通道
   （泛洪/移除/重播种三处都要改）+ 每区块稀疏颜色数组 + `ChunkMesh` worker 载荷 + 顶点属性
   （红线只允许 ≤ 4 字节/顶点，1 字节调色板索引可行但需 worker 序列化配合）。这是一整轮的工作量，
   塞进 R5 会让水体重构的风险与它混在一起，故按计划里写明的「可降级」处置，留作后续独立一轮。
2. **曝光重标定**：实测过曝率 0.06%（阈值 1.5%），没有过曝证据，故 `toneMappingExposure` 保持 1.0。
   正午天空的"发白"来自 ACES 对高亮蓝色的去饱和，属曲线选择问题（计划里 D 项的"ACES vs 自定义曲线"），
   留给后续；本轮通过加深正午天顶色（0.11/0.25/0.62）把对比拉回来。
3. **设置面板**只新增了「软阴影」一项（D8 原计划四项：曝光/阴影质量/水波/彩色光）：
   曝光无标定需求、水波无条件开关需求、彩色光未做。
4. **高度雾**用 `<fog_fragment>` 替换实现（逐片段按世界高度加权），不是相机高度近似——
   比计划描述更强，代价是 solid/water 两条注入都要维护同一份 chunk。
