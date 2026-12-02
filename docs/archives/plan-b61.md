# Build 61 计划 —— 背光面阴影条纹修复

## 1. 背景与现象

玩家截图（2026-12-02，`~/tmp/屏幕截图 2026-12-02 124348.png` 等三张）里，村庄空地上的
2×2 雪块墙上出现**水平条纹/斑马纹**。换成深色方块看不出来，雪块近白才明显。

## 2. 根因（用玩家 `.tidersave` 原场景复现后按项切断得出）

场景：seed 1395291981，雪块 `(68, 66..67, 229..230)`（2 宽 × 2 高 × 1 厚），机位
`(71.54, 66, 229.93)` 朝西，`sky.time=0.6074`，太阳 `(-0.625, 0.781, 0)`（西、仰角 51°）。
**看到的是朝东的 +X 面 = 背光面。**

| 变体（同机位，雪面逐行亮度 detStd / 极差） | 结果 |
|---|---|
| 基线 | 5.42 / 24.0（有） |
| **关太阳阴影** | **1.24 / 11.3（消失）**，亮度 133 → 164 |
| 关软阴影 | 4.17 / 18.8（仍在，周期相同） |
| `bias`/`normalBias = 0` | 5.89 / 24.6（几乎不变） |
| `uLightMode=0` | 5.41 / 24（不变） |
| `uCloudShadow=0` | 5.42 / 24（不变） |
| 太阳移到东侧（时间 0.35） | 该面变受光面 → 干净 |

读 shadow map 那一行（换算成距近平面格数）：`193.5 ×54 … 196.7 192.8 196.7 198.3 … 281.9`
—— **相邻 texel 深度阶梯相差 2~5 格**（281.9 = 背景），而该墙只有 1 格厚、
接收面与遮挡物只隔 **0.6~1 格**。于是逐 texel 的 `mapDepth < receiverDepth` 判定在
"挡住/没挡住"之间来回翻，PCF 平均后就是横条纹（周期 ≈1.5~3 texel）。

**结论：阴影项被施加在背光面上**。背光面本来只有环境光（方向项已压暗 0.42），
却仍去查 shadow map；map 在该处是方块顶面阶梯，判定必然在阈值附近抖动。
B60 之前怀疑的「PCSS 半影量化」**作废**（关软阴影条纹仍在、周期不变）。

## 3. 改动范围

1. `src/render/VoxelLight.js` —— `VOXEL_LIGHT_SOLID_GLSL` 的 `#ifdef USE_SHADOWMAP` 块加门控：
   ```glsl
   vec3 shadowL = sunD.y >= 0.0 ? sunD : -sunD;   // 白天太阳 / 夜间月亮（与 SunShadow 取反一致）
   if (uShadowOn > 0.5 && receiveShadow && vVoxelLight.x > 0.01 && dot(nrmW, shadowL) > 0.0) { … }
   ```
   直接用 `sunD` 会让夜间月光阴影整体失效（夜间 `sunD.y<0`，被月光照亮的面 `dot(n, sunD) < 0`）。
2. `src/render/light/EntityMaterial.js` —— 同一门控（`nrmE` / `shadowLE`），实体与地形同源。
3. `tests/build61-shadow-backface.mjs` —— 新纯 node 套件（下面第 4 节）。
4. `docs/agent-notes/rendering-lighting.md` 新增 B61 节；`AGENTS.md` 体素光照管线加一条。
5. `src/version.js`：`BUILD = 61`（同批提交）。

**不做**：`* smoothstep(0, 0.12, ndl)` 的强度缩放——它会在晨昏改变所有掠射面的阴影浓度，
超出本次"修条纹"的范围；门控已足够，若日后要更平再单独立项。

## 4. 验收

- 套件断言（`tests/build61-shadow-backface.mjs`）：
  ① 地形 GLSL 含 `shadowL` 定义与 `dot(nrmW, shadowL) > 0.0` 门控，且门控在 `#ifdef USE_SHADOWMAP` 区内；
  ② 门控保留原有两个前置条件 `receiveShadow` / `vVoxelLight.x > 0.01`（无回退）；
  ③ 实体材质同源门控（`dot(nrmE, shadowLE) > 0.0`）；
  ④ 负控：不得出现 `dot(nrmW, sunD) > 0.0`（那版会让月光阴影失效）；
  ⑤ `shadowL` 定义位置早于使用位置。
- `npm test` 全绿；改动文件 `node --check`。
- 浏览器同机位复验（玩家存档）：条纹消失，detStd 5.42 → 1.24（与"关太阳阴影"同级），
  受光面阴影不变。

## 5. 红线

- 关闭/基础档（`uLightMode=0`）**逐字节不变**：门控只影响"背光面是否乘阴影"，
  而这两档的 `uShadowOn` 恒 0（阴影本来就不生效），分支不进入。
- 受光面（`dot(n,L) > 0`）的阴影计算与之前逐字相同。
- 光照仍纯客户端视觉，不进存档、不进联机协议。

## 6. 交付

单个批次 = 单次提交 + `BUILD=61` + `beta-build-61` Release（与既有约定一致）。
