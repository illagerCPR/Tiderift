# Tiderift Beta Build 60 · 彩色方块光 / 色调映射曲线 / Release 构建去重 实施计划

> 状态：**已交付（2026-12-02）**，本文保留为交付记录；R3 的实测结论见「三、分轮拆分」下的 R3 节。
> 交付实现：R1 `510f5fc` / R2 `c184bc6` / R3 `ce56f8c`（实测后判定不做）/ R4（本轮）。
> 上游：用户 2026-12-01 指派「计划 Build 60」，含三项——①B59 遗留的彩色方块光、②B59 遗留的
> 曝光/色调映射曲线、③发布 Release 时 CI 红叉（取消任务被当作失败）。用户当日确认「按默认」，
> **计划暂存、不提交推送**，次日执行。
> 版本：`src/version.js` 的 `BUILD` 保持 **59**，R4 收尾轮统一升 60（一个 Build = 一个 Release）。
> 第 ③ 项**不写入 Release 日志**（用户明示）。

---

## 一、现状诊断

### 1.1 彩色方块光（B59 遗留 ①）

B59 把方块光做成了「单一暖色」：`src/render/VoxelLight.js` 的

```js
uTorchTint: { value: new THREE.Color(1.0, 0.82, 0.58) }, // 方块光暖色
```

所有光源共用一个色调，`Chunk.light` 只有 4 位强度（高 4 位天光 / 低 4 位方块光），**没有任何颜色信息**。
火把、海晶灯、岩浆、末地传送门在夜里看起来是同一种琥珀色——这是当前与光影包观感差距里最明显的一条。

光照链路（B59 定稿，改动必须尊重）：

| 环节 | 现状 |
|---|---|
| 存储 | `Chunk.light`（`Uint8Array` 65536，天光/方块光各 4 位） |
| 传播 | `LightEngine._flood(channel,…)` BFS，方块光种子门限 **`def.light >= 13`** |
| 移除 | `_remove()` 双队列（removal BFS + 前沿重泛洪） |
| 顶点 | `ChunkMesh` 逐顶点平滑光照（面邻 4 格均值）+ AO；属性 `voxelLight` = vec2 (skyL, blkL) |
| 着色 | `torchC = uTorchTint * lutLevel(uBlockLut, blkL)`；`lv = max(skyC, torchC)` |
| 实体 | `entityLight.sampleEntityLight` → `LightingModel.evaluate(..., blockTint: uTorchTint)` |

**光源全集（`def.light >= 13`，共 18 种）**：火把 14、红石火把 14、岩浆 15、流动岩浆 15、荧石 15、
海晶灯 15、信标 15、红石灯点亮 15、末影水晶 15、末地折跃门 15、末地传送门 15、下界传送门 13、
天域传送门 13、原初祭坛 13、候潮祭坛 13、天域祭坛 13、星髓块 13、天域航标 15、熔炉点燃态 13。
门限以下（岩浆块 6、红石矿 9）不进 BFS，**也不染色**。

### 1.2 色调映射曲线（B59 遗留 ②）

`src/render/Renderer.js:51` 已经按档位分离：

```js
this.renderer.toneMapping = full ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping;
this.renderer.toneMappingExposure = 1.0;
```

→ **改曲线只影响完整档，关闭/基础档的红线天然满足**，不需要额外做档位隔离。

问题在 ACES 本身（three r160 实现）：`color *= toneMappingExposure / 0.6` 先抬亮 1.67 倍，
再经 `RRTAndODTFit` 的色域压缩，高亮蓝在压缩段被拉向白——正午天顶因此发白、材质发灰。
B59 已经用「加深正午天顶色」做了缓解，但那是补偿而非根治。

three 0.160.1 内置 `AgXToneMapping`（常量 6），但 AgX 的设计同样让高光趋向白，对蓝天改善有限。
对症的是 **Khronos PBR Neutral**（r163 才进 three），需要自己注入约 15 行 GLSL。

注入点已核实：`OutputPass`（composer 链末端）的 fragment 用

```glsl
#ifdef LINEAR_TONE_MAPPING … #elif defined( ACES_FILMIC_TONE_MAPPING ) gl_FragColor.rgb = ACESFilmicToneMapping(...);
```

分派，而 `toneMappingExposure` 来自 `#include <tonemapping_pars_fragment>`。**替换
`ShaderChunk.tonemapping_pars_fragment` 里 `ACESFilmicToneMapping()` 的函数体**即可让
composer 链与直渲路径（`PanoramaBake` 全景烘焙）同时生效，`#ifdef` 机制完全不用动。
注意 `OutputPass.render()` 每次会重建 `material.defines`（清空后只加它认识的几种），
所以**不能靠自定义 define**，只能换函数体。

### 1.3 Release 时 CI 红叉（第 ③ 项）

`docker.yml` 的触发面同时含 `push: tags: ['beta-build-*']` 与 `release: published`，
两者 `github.ref` 都是 `refs/tags/beta-build-X`，撞进同一个
`concurrency.group: docker-${{ github.ref }}` 且 `cancel-in-progress: true`。

**实测证据（B59，commit `9fb398d`）**：

| run id | 事件 | 触发来源 | 结论 |
|---|---|---|---|
| 46678066734 | push `master` | 推送收尾提交 | success |
| 46679363746 | push tag `beta-build-59` | `git push origin beta-build-59` | **cancelled**（15:27:52 创建，15:27:57 被杀） |
| 46679371816 | release `published` | `gh release create` | success |

`9fb398d` 的 check-runs 里唯一非 success 的就是这对被取消的
`Build and push image` / `Smoke test image`，GitHub 汇总成 ✗。B57、B58 的发布记录完全同形态——
**这是稳定复现的结构性缺陷，不是偶发**。

修法：让镜像构建只由 `release: published` 触发（一次构建、零取消），镜像 tag 名改从
release 事件取（否则 `beta-build-X` 镜像 tag 会消失，只剩 `:latest`）。

---

## 二、目标架构

### 2.1 彩色方块光的数据流

```
方块 ID ──colorIndexOf──> 色号(0..15) ──> Chunk.lightColor (Uint8Array, 懒分配)
                                              │
                        LightEngine BFS 传播（颜色随亮度继承，不随距离衰减）
                                              │
                     World.getBlockLightColor(gx,gy,gz) ──> ChunkMesh 顶点 / 实体采样
                                              │
        ChunkMesh: 面邻 4 格平均 → 归一化(max=1) → aBlockColor (Uint8×3 normalized)
                                              │
        VoxelLight GLSL: blkTint = mix(uTorchTint, vBlockColor, uColoredLight)
                         torchC  = blkTint * lutLevel(uBlockLut, blkL)
```

**亮度守恒**：调色板每色归一化到 `max(r,g,b) = 1`，染色只改色相不改总亮度；
顶点平均色再归一化一次，保证着色边缘不会因 4 格平均而变暗。

### 2.2 调色板（首版取值，R2 浏览器 A/B 可微调）

| 色号 | 名称 | RGB | 归一化 | 用于 |
|---|---|---|---|---|
| 0 | NONE | — | — | 无方块光（不写色） |
| 1 | torch | 1.00, 0.78, 0.50 | ✔ | 火把 |
| 2 | warm | 1.00, 0.86, 0.62 | ✔ | 荧石、熔炉点燃态、红石灯点亮 |
| 3 | lava | 1.00, 0.42, 0.14 | ✔ | 岩浆、流动岩浆 |
| 4 | redstone | 1.00, 0.28, 0.22 | ✔ | 红石火把 |
| 5 | sea | 0.55, 0.92, 1.00 | ✔ | 海晶灯 |
| 6 | portal_nether | 0.72, 0.34, 1.00 | ✔ | 下界传送门 |
| 7 | portal_aether | 0.45, 0.92, 1.00 | ✔ | 天域传送门 |
| 8 | end | 0.78, 0.62, 1.00 | ✔ | 末地传送门、末影水晶、末地折跃门 |
| 9 | beacon | 1.00, 0.95, 0.85 | ✔ | 信标、天域航标 |
| 10 | altar_gold | 1.00, 0.80, 0.42 | ✔ | 原初祭坛、候潮祭坛 |
| 11 | altar_teal | 0.60, 0.90, 0.86 | ✔ | 天域祭坛、星髓块 |
| 12 | soul | 0.58, 0.86, 0.94 | ✔ | 预留（灵魂火类光源） |
| 13–15 | — | — | — | 预留 |

状态方块（`furnace_lit*`、`redstone_lamp_lit`、`lava_flow_*`）按家族前缀匹配色号，
不逐个列举（新增变体自动跟随）。

### 2.3 色调映射注入

```js
// src/render/ToneMap.js
const NEUTRAL_GLSL = `
vec3 TideriftToneMapping( vec3 color ) {   // Khronos PBR Neutral
  const float StartCompression = 0.8 - 0.04;
  const float Desaturation = 0.15;
  float x = min(color.r, min(color.g, color.b));
  float offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
  color -= offset;
  float peak = max(color.r, max(color.g, color.b));
  if (peak < StartCompression) return color;
  const float d = 1.0 - StartCompression;
  float newPeak = 1.0 - d * d / (peak + d - StartCompression);
  color *= newPeak / peak;
  float g = 1.0 - 1.0 / (Desaturation * (peak - newPeak) + 1.0);
  return mix(color, vec3(newPeak), g);
}`;
```

替换手法（幂等、可回滚）：

```js
const src = THREE.ShaderChunk.tonemapping_pars_fragment;
THREE.ShaderChunk.tonemapping_pars_fragment = src.replace(
  'vec3 ACESFilmicToneMapping( vec3 color ) {',
  `${NEUTRAL_GLSL}\nvec3 ACESFilmicToneMapping( vec3 color ) { color *= toneMappingExposure; return TideriftToneMapping( color ); }\nvec3 __acesFilmicLegacy( vec3 color ) {`
);
```

`Renderer` 构造期（任何材质编译之前）调用。旧 ACES 实现保留为 `__acesFilmicLegacy` 死代码，
便于 A/B 与回滚。

---

## 三、分轮拆分（4 轮，每轮一个独立提交）

### R1 · 彩色方块光 · 光照数据层

**新增** `src/core/BlockLightColor.js`（纯逻辑，node 可测）：
- `LIGHT_PALETTE`（上表）、`PALETTE_SIZE`
- `colorIndexOf(blockId)`：方块 ID → 色号（含 `_lit` / `_flow_` 家族前缀匹配）
- `mixIndexOf(a, b)`：同强度多源竞争时，两色 RGB 平均后取欧氏距离最近的调色板项
- `normalizeColor(rgb, out)`：归一化 max=1（空向量回落到默认暖色）

**修改**：
- `src/core/Chunk.js`：`lightColor` 字段（`Uint8Array` 65536，**懒分配**）+ `getBlockLightColor` /
  `setBlockLightColor`；`initChunkLight` 重建时复用并 `fill(0)`
- `src/core/LightEngine.js`：
  - `_getBlockC / _setBlockC`
  - `_flood(1, …)` 队列增加颜色维（仅 `coloredLight` 开时分配 `bc` 数组）
  - `_remove()` 清除时同步 `setBlockC(0)`
  - `initChunkLight` 播种颜色、邻居边界导入带色
  - `onBlockChanged` 的三条路径（移除/新光源/列重播种）同步
  - `RenderQuality.coloredLight` 门控（默认关）
- `src/core/World.js`：`getBlockLightColor(gx, gy, gz)`

**红线**：开关关闭时 `lightColor` 恒不分配、BFS 数组不长一维——**现有标量路径逐字不变**。

**验收**：新建 `tests/build60-light-color.mjs`（调色板归一化 / 色号映射含家族前缀 / 传播衰减且色相不变 /
双队列移除清色 / 跨 chunk 边界导入带色 / 关闭时零分配 / 未知方块回落 0），注册进
`server/run-all-tests.sh` 的 `PURE_NODE_SUITES`；全量 `npm test` 绿。

### R2 · 彩色方块光 · 渲染与观感

**修改**：
- `src/render/ChunkMesh.js`：`_fillCache` 多填一份 PAD 色缓存（`_colorCache`，
  18×18×256）；`_collectData` 逐顶点写 `aBlockColor`（`Uint8BufferAttribute`，3 分量、normalized）——
  平滑光照取面邻 4 格颜色，**只对有色的格子求均值**，再归一化 max=1；4 格全无色时写默认暖色
- `src/workers/MeshWorker.js` / `MeshWorkerClient.js`：多传一路 `colorCache`
- `src/render/VoxelLight.js`：
  - 新增 `attribute vec3 aBlockColor` / `varying vec3 vBlockColor` / `uniform float uColoredLight`
  - `vec3 blkTint = mix(uTorchTint, vBlockColor, uColoredLight);` 再乘 LUT 曲线
  - **用 mix 而非 if 分支**：关彩色时数值与现在逐位一致
  - 水面路径同样走 `blkTint`（高光 `torchSpec` 同步）
- `src/render/entityLight.js`：`evaluate()` 的 `blockTint` 改传该格颜色（`getBlockLightColor` 查表，
  关闭时回落 `uTorchTint`）——火把旁的怪/手持物泛橙、海晶灯旁泛青
- `src/core/Settings.js` + `src/ui/VideoSettings.js` + 10 个 `src/i18n/locales/*.js`：
  `gfxColoredLight`（完整档，默认开），`applySettings` 从 `gfxCapabilities` 写 `uColoredLight`
- `tests/build60-light-color-mesh.mjs`（顶点属性存在性 / 单色档回归 / GLSL `uniform`&`attribute`
  声明绊线，沿用 B59 的 uXxx 绊线思路）

**红线**：关闭/基础档逐像素不变（`uColoredLight = 0` → `mix` 取 `uTorchTint`）；光照不入存档、
不进联机协议、服务器零感知。

**验收**：
- 同机位三组夜景截图：火把房 / 海晶灯房 / 岩浆+传送门，量 **R−B 色相偏移**
  （火把区显著为正、海晶灯区为负）与**总亮度变化 ≤5%**
- chunk build 耗时对比基线（现 ≈7ms，仍须在 2 chunk/帧预算内）
- 全量 `npm test` 绿

### R3 · 色调映射曲线替换 —— 实测后判定「不做」（2026-12-02）

**原计划**：换成 Khronos PBR Neutral，理由来自 B59 收尾时的判断「ACES 对高亮蓝去饱和，正午天空偏白」。

**实测过程**：写了完整的 `ToneMap.js`（Neutral GLSL + 替换 `ShaderChunk.tonemapping_pars_fragment` 里
ACES 分派点，覆盖 composer 与直渲两条路径），同机位（seed 42 / creative / `sky.time=0.5` /
`pitch=0.9` 仰视天顶 / 隐藏主菜单）分别量三条曲线的天顶色与平均亮度：

| 曲线 | 曝光 | 天顶 RGB | 饱和度 S | 平均亮度 |
|---|---|---|---|---|
| **ACES（现状）** | 1.00 | (162.9, 183.5, 214.4) | **0.240** | 119.7 |
| Neutral | 1.45 | (192.1, 206.5, 217.9) | 0.118 | 131.9 |
| Neutral | 1.00 | (170.7, 185.3, 198.0) | 0.138 | 104.5 |
| AgX | 1.45 | (175.4, 180.9, 185.0) | 0.052 | 117.6 |
| AgX | 1.00 | (161.3, 167.4, 172.4) | 0.064 | 105.1 |

**结论**：ACES 是三条曲线里保色最好的——它的 Input/Output 色域矩阵在中调会**增强**饱和度，
而 Neutral / AgX 都是显式的「向中性靠拢」设计。B59 那句「ACES 致天空偏白」的假设**不成立**，
换曲线只会让天空更灰。

**进一步定位**：正午仰视（`pitch=0.9`）时相机正对太阳，天顶区的白色来自**太阳光晕**
（`SkyGradient.sunHaloColor` + 太阳光本身的 bloom），属物理正确现象；把视角压到 `pitch=0.45`
避开太阳后，画面看到的是地平线附近的雾层（实测 (131.5, 125.8, 124.1)，S=0.056），
说明天顶↔地平线的分层本身工作正常，只是地平线色 `(0.66,0.82,0.98)` 本来就接近亮白。

**决策**：按 D5 的回退规则**不替换曲线**（保留 ACES），`ToneMap.js` 与其套件一并撤除，
不留死代码；本轮的净交付是上面这组实测数据与「偏白根因不在曲线」的结论。
若将来仍想加强天空蓝度，正确入口是 `SkyGradient.SKY_STOPS` 的色值或太阳光晕强度，
而不是色调映射曲线。

**顺带记录的坑**：GLSL 里以双下划线开头的标识符属于保留字（`__acesFilmicLegacyToneMapping`
直接让 fragment 编译失败、整屏黑屏），回滚用的旧函数已改名 `acesFilmicLegacyToneMapping` 的思路
（本批未落地代码，仅备忘）。

### R4 · 发布构建去重 + 收尾

**修改** `.github/workflows/docker.yml`：

```yaml
on:
  push:
    branches: [master]        # 去掉 tags: ['beta-build-*']
  release:
    types: [published]
  pull_request:
  workflow_dispatch:
```

metadata 补 release 事件的 tag 名（否则 `beta-build-X` 镜像 tag 消失）：

```yaml
tags: |
  type=ref,event=branch
  type=ref,event=pr
  type=sha,prefix=sha-,format=short
  type=raw,value=${{ github.event.release.tag_name }},enable=${{ github.event_name == 'release' }}
  type=raw,value=latest,enable=${{ github.event_name == 'release' }}
```

顶部注释写明「tag 推送不再触发；镜像由 Release published 唯一触发，避免同 ref 双跑被 concurrency 取消」。

**收尾**：
- 本文补「交付记录」与实测数字
- `docs/agent-notes/rendering-lighting.md` 加 B60 节
- `AGENTS.md`：光照段补彩色方块光与色调曲线两条；CI 段补触发面
- `src/version.js`：`BUILD = 60`
- 发布 `beta-build-60`（Pages 随 Release 自动部署）

**Release notes 只写彩色方块光 + 色调映射两项，CI 修复不入日志**。

**验收**：YAML 解析通过 + `gh workflow view docker.yml` 触发条件正确；发布后
`gh run list` 只应有一条 `Docker Image`（release 事件）和一条 `Deploy Pages`，**零 cancelled**。

---

## 四、红线（不动的东西）

1. **关闭/基础档逐像素不变**：彩色光只在完整档启用（`uColoredLight` 仅在 `gfxCapabilities` 里为真时置 1）；
   色调曲线只改完整档（关闭/基础档本来就是 `NoToneMapping`）。
2. **光照不进存档、不进联机协议**：颜色与亮度一样是纯客户端视觉，由方块数据重算；服务器零感知。
3. **不改方块 ID、不动 `BlockDefs.js` 注册顺序**（存档与联机账本按数字 ID 落盘）。
4. **不新增每格 ≥3 字节的存储**：色号 1 字节/格，懒分配。
5. **保持 `LightingModel` 为亮度曲线唯一真相**：不在 shader 里另写一份曲线。
6. **保持 `_flood` 标量路径逐字不变**（关闭彩色时）。
7. 不做：SSAO、体积云、天气、景深、运动模糊、TAA、曝光滑条（避免范围膨胀）。

---

## 五、验收口径（可测指标）

| 指标 | 基线（B59） | B60 目标 |
|---|---|---|
| 关闭档天空区像素差 | 0.000 | 保持 0.000 |
| 火把区 R−B（夜景） | ≈ +22（全局暖色） | ≥ +35（染色后更暖） |
| 海晶灯区 R−B（夜景） | ≈ +22 | ≤ 0（偏青） |
| 染色前后总亮度 | — | 变化 ≤5% |
| chunk build 耗时 | ≈7ms | ≤9ms（2 chunk/帧预算内） |
| 关闭档 / 基础档画面 | — | 逐像素不变 |
| 正午天顶 B 通道趋白程度 | ACES 下明显 | 饱和度上升，B 通道保持 |
| 过曝率（≥0.99） | 0.06% | ≤0.06% |
| 夜晚 / 洞穴亮度 | — | ±5% 内 |
| 发布时 cancelled 的 workflow | 每次 1 条 | **0 条** |

---

## 六、关键取舍（已确认，默认执行）

| # | 决策 | 理由 |
|---|---|---|
| D1 | 彩色光只覆盖 `def.light >= 13` 的 18 种光源 | 与 BFS 播种门限同源；低亮度源染色会在远处失真 |
| D2 | 每格 1 字节调色板索引，懒分配，**仅完整档** | 视距 6 共 169 chunk，满配约 +10.8MB；关闭档零成本 |
| D3 | 同强度多源竞争 → 调色板近似混合 | 三通道 BFS 代价 3 倍，观感收益小 |
| D4 | 颜色归一化 max=1，亮度守恒 | 染色不改整体明暗，避免整片发暗 |
| D5 | 色调曲线默认 **Khronos PBR Neutral**，A/B 不达标回落 AgX | Neutral 保高光色相，最对症「蓝天发白」 |
| D6 | CI 修：去掉 tag 触发 + release 事件补 tag 名 | 一次构建、零取消；不浪费双架构构建配额 |

不做曝光滑条（会扩成第四个功能项）。

---

## 七、风险与回退

| 风险 | 应对 |
|---|---|
| LightEngine 是核心逻辑，改 BFS 可能破坏既有光照 | 开关隔离 + 全量 114 套回归；任一红即回退 R1 提交 |
| 内存 +10.8MB（完整档） | 懒分配；若仍吃紧可压到 4 位（两格一字节），默认不做 |
| 顶点 varying 数量逼近上限 | 已核算约 20 floats，WebGL2 上限 64；若超限把颜色打包进 `voxelLight` 扩位 |
| 彩色后色相被 `max()` 逐分量混合冲淡 | 颜色归一到 max=1；必要时改 `max` 为 `screen` 混合（R2 调） |
| Neutral 整体提亮 / 发灰 | 曝光重校必做；A/B 不达标回 AgX（一行切换） |
| docker.yml 改动后 `gh release create` 失败 | 镜像不构建，用 `gh workflow run docker.yml` 手动补 |

---

## 八、节奏与交付物

- 一轮一提交，四轮结束再推送（同 B59 惯例）。
- 中途可暂停汇报（按用户既有偏好）。
- 交付物：4 个 commit + `beta-build-60` Release + Pages 部署 + 本文「交付记录」+ `AGENTS.md` 更新。
- 提交信息：`feat(light): …` / `feat(render): …` / `ci: …` / `release: …`（第 3 项不写进 Release 日志）。

---

## 九、参考

- 上游计划：`docs/archives/render-lighting-plan-b59.md`（§十一 交付偏差列出了本批两项遗留）
- 光照防回退笔记：`docs/agent-notes/rendering-lighting.md`（B59 节）
- Khronos PBR Neutral Tone Mapper（`KHR_materials_neutral` 规范附录）
- three r160 `OutputPass` / `tonemapping_pars_fragment` 源码（`node_modules/three/…`）
- docker/metadata-action 的 `type=raw,enable=` 语义

---

## 十、交付记录（2026-12-02）

### 提交

| 轮 | 提交 | 内容 |
|---|---|---|
| R1 | `510f5fc` | 彩色方块光数据层（调色板 + 带色 BFS + 懒分配存储），新套件 63 条 |
| R2 | `c184bc6` | 彩色方块光渲染层（顶点色号 + 染色光照 + 设置开关），新套件 49 条 |
| R3 | `ce56f8c` | 色调映射实测结论：ACES 保色最优，**判定不换曲线**（详见 §三 R3） |
| R4 | （本轮） | docker.yml 发布触发去重 + 文档 + BUILD 60 |

### 实测数字

**彩色方块光**（同机位、封闭房间、夜晚 `sky.time=0.02`、天花板左海晶灯右火把）：

| 状态 | 海晶灯侧 R−B | 火把侧 R−B | 左侧平均亮度 |
|---|---|---|---|
| 开彩色 | −25.9 | +42.3 | 158 |
| 关彩色 | +11.2 | +35.6 | 158 |

→ 火把区 ≥ +35、海晶灯区 ≤ 0 的验收口径全部达成；染色前后总亮度不变（158 → 158）。

**色调映射**（正午 `sky.time=0.5`、`pitch=0.9` 仰视天顶）：

| 曲线 | 天顶 RGB | 饱和度 S | 平均亮度 |
|---|---|---|---|
| ACES（保留） | (162.9, 183.5, 214.4) | 0.240 | 119.7 |
| Khronos Neutral | (170.7, 185.3, 198.0) | 0.138 | 104.5 |
| AgX | (161.3, 167.4, 172.4) | 0.064 | 105.1 |

→ ACES 最保色，换曲线只会更灰；「正午偏白」来自太阳光晕（相机正对太阳），非曲线问题。

**CI 去重**：`docker.yml` 去掉 `push: tags` 触发、镜像 tag 改由 release 事件生成。
预期下次发布只有一条 `Docker Image`（release 事件）与一条 `Deploy Pages`，零 cancelled。

### 与计划的偏差

1. **R3 未按原计划换曲线**：按 D5 的回退规则判定不做（ACES 实测最优），`ToneMap.js` 与其套件
   已撤除，不留死代码。净交付是实测数据与「根因不在曲线」的结论。
2. **新增一条计划外的坑**：`addPortalPane` 被批量正则误伤（`blockColors is not defined`），
   由 `game-behavior` 套件抓出——「同一模式多处出现」的代码替换必须逐个确认作用域。
3. **计划里没写但必须记的**：GLSL 双下划线开头标识符是保留字，会导致 fragment 编译失败、整屏黑。

### 遗留

- 若将来仍想加深天空蓝度：入口是 `SkyGradient.SKY_STOPS` 色值或太阳光晕强度，**不要动色调映射曲线**。
- 彩色光的调色板取值（`BlockLightColor.LIGHT_PALETTE`）可在基础上微调，改的是观感不是结构。
