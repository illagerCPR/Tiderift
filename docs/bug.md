# Tiderift 历史缺陷记录

> 条目前缀 `CW-` 为历史编号延续：B29 更名 Tiderift 后不重置、继续递增。`CW-1`–`CW-4` 均已解决；新问题按 `CW-5 …` 依序追加。详细防回退实现见对应 `docs/agent-notes/` 主题文件。

## CW-1 — 水体在距玩家固定距离处出现直线分界（已解决，Build 24）

- **现象**：大片水域距玩家固定距离出现区块对齐的笔直分界；分界一侧透见水下地形，另一侧均匀纯色。放方块后附近分界消失，颜色随光照档位变化。
- **根因（三层叠加，与雾无关）**：① 区块边界邻居未生成被当空气 → 多画边界面（水整列侧面叠加成纯色竖带）；② 邻居就绪后光照价差不足，`initChunkLight` 的价差过滤不标脏，全 15 海面无价差边界永不重建，多余面残留；③ worker 在途窗口 `_applyMeshOut` 无条件清 dirty，吞掉异步重建期间的标脏。
- **修复**：`Chunk._meshEdgeMask` 记录缺失边界邻居方向；`World._finalizeChunk` 新区块就绪后反向标脏曾把它当空气构建过的邻居；`_dispatchMeshBuild` 派发时清 dirty（快照吸收），`_applyMeshOut` 不再清 dirty；渲染圈最外缘界界面保留靠雾遮盖。历史缓解：水 opacity 0.7→0.48；雾距随渲染距离 `near=0.5d/far=0.95d`。
- **验证**：初载 169 区块稳定态顶点数 === 强制全量重建（solid/water/light 三通道）；远处传送一致；`_meshEdgeMask` 残留闭环为 0。回归 `tests/rendering.mjs` 等。

## CW-2 — 大片地表方块顶面材质异常拉伸（已解决，Build 40）

- **现象**：大平原/缓坡草方块顶面长条涂抹，方形合并区正常。
- **根因**：B39 贪心合并的 `FACE_UV_AXIS` 把纹理 u/v 物理轴写反，`repU/repV` 互换；平坦地表产出 16×1 长条合并区 → 16 倍压缩/拉长。方形区 w=d 不受影响，B39 自检只测方形平板漏检。附带 `RenderQuality.greedyMesh` 未下发 Worker（调试开关无效）。
- **修复**：`FACE_UV_AXIS` 改为 `u: axisOf(c0,c2)`/`v: axisOf(c0,c1)`；`greedyMesh` 随 quality 下发 `MeshWorker`。回归 `tests/rendering.mjs` 用独立 oracle（从 position 反推 rep），覆盖 8×16 平板/薄板六面/天光切分。细节见 [agent-notes/rendering-animation.md](agent-notes/rendering-animation.md)。

## CW-3 — 皮肤三个面朝向错误 / 旧版 64×32 皮肤左肢黑块（已解决，Build 41）

- **根因**：`PlayerSkin.FACE_MAP` 中 `back` 多翻 u、`top` 少翻 v、`bottom` 多翻 v（以 skinview3d 3.4.2 `setUVs` 为 oracle 逐点比对 144 点，72 点不一致全在 back/top/bottom）；`normalizeSkin` 只下移 y16..31，左臂/左腿 base/overlay 仍透明 → `transparent:false` 渲染成黑。
- **修复**：`FACE_MAP` 改为 `top[flipU,flipV] / bottom[flipU] / back[无]`（穷举 64 组合唯一零差异）；`normalizeSkin` 按 1.8 语义补位——左肢 base ← 右肢 base 几何镜像，overlay ← 自身 base 直拷，head hat 保留原样；`legacySkinOps()` 纯算子与执行器分离。回归 `tests/player-animation.mjs`、`player-animation.mjs`。

## CW-4 — GitHub Pages 上按用户名获取皮肤失败（已解决，Build 41）

- **根因**：① `loadImageFromURL` 未设 `crossOrigin='anonymous'` → 画布污染 → `toDataURL` 抛 SecurityError 被 catch 吞掉；② 候选链在静态托管上仍请求 `http://<pages-host>:3001/api/skin`（HTTPS 混合内容被拦且主机无 3001）。
- **修复**：http(s) 设 `crossOrigin='anonymous'` + 8s 超时；候选链收敛 `buildSkinCandidates`（联机代理→本机 3001（仅 localhost/127.0.0.1 或 http 页面）→minotar→mc-heads→提示上传；URL 去重；镜像不给 slim 判定）；面板显示来源，失败文案改「网络不可用或用户名不存在」。回归 `tests/player-animation.mjs`。

<!-- 新问题按 CW-5、CW-6 … 追加 -->

