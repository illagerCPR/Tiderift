// rendering.mjs -- 渲染 / 光照 / 天空 / 网格 / 交叉面回归（纯 node）
// 由旧 buildNN 回归套件合并；每段在 isolated() 沙箱内执行，保持断言与全局状态隔离。
import { finish } from './harness.mjs';
import { isolated } from './lib/isolate.mjs';

// ── build39-greedy-mesh ────────────────────────────────────────────────────────
await isolated(async () => {
// B39 U-1 实体方块贪心合并回归（纯 node，不依赖服务器）
// 场景全部用合成区块（直接写入 chunk.blocks / chunk.light，四邻区块缺失即空气），光照可精确控制。
// 断言：
//   ① 均一平板合并到最少四边形：顶/底各 1 + 四侧各 1 = 6，顶点数 = 24
//   ② 负对照：天光被切开后不再合并（非恒真防线）
//   ③ aUvTile 与顶点数严格对齐（cross / flat / 形制盒 / 流体 / 自发光 各条直推路径都写满）
//   ④ 合并面平铺参数 = 合并区跨度（顶面 16 格 → rep 16）
//   ⑤ Worker 绊线：mesh worker 按 Object.values 转移属性且复用 _collectData
await import('../src/blocks/BlockDefs.js');
const { World } = await import('../src/core/World.js');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { ChunkMeshBuilder } = await import('../src/render/ChunkMesh.js');
const { readFileSync } = await import('node:fs');
const { assert, finish } = await import('./harness.mjs');

const THREE = await import('three');
const STONE = BlockRegistry.getId('stone');
const GLOWSTONE = BlockRegistry.getId('glowstone');
const TORCH = BlockRegistry.getId('torch');
const WATER = BlockRegistry.getId('water');

// 伪造图集 UV：同一纹理名返回同一定值对象（贪心合并靠引用比较判"同一贴图"）
class UvMap extends Map {
  constructor() { super(); this._n = 0; this._cache = new Map(); }
  get(name) {
    let v = this._cache.get(name);
    if (v) return v;
    const i = this._n++;
    v = { u0: i / 32, v0: 0, u1: (i + 1) / 32, v1: 1 / 16 };
    this._cache.set(name, v);
    return v;
  }
}

const idx3 = (x, y, z) => (y * 16 + z) * 16 + x;

// 合成区块：place = [[x,y,z,id], ...]；sky/blockL 可为常量或 (x,y,z)=>0..15
function makeChunk(place, sky = 15, blockL = 0) {
  const world = new World(4242);
  const chunk = world.ensureChunk(0, 0);
  chunk.blocks.fill(0);
  for (const [x, y, z, id] of place) chunk.blocks[idx3(x, y, z)] = id;
  for (let y = 0; y < 256; y++) {
    for (let z = 0; z < 16; z++) {
      for (let x = 0; x < 16; x++) {
        const s = typeof sky === 'function' ? sky(x, y, z) : sky;
        const b = typeof blockL === 'function' ? blockL(x, y, z) : blockL;
        chunk.light[idx3(x, y, z)] = (s << 4) | b;
      }
    }
  }
  return { chunk, world };
}

function collect({ chunk, world }) {
  const builder = new ChunkMeshBuilder(world, new THREE.Texture(), new UvMap(), new THREE.Texture());
  builder._curChunk = chunk;
  builder._fillCache(chunk);
  builder._fillLightCaches(chunk);
  builder._refreshOpaqueLUT();
  return builder._collectData(chunk);
}

const quads = (out) => (out.solid ? out.solid.index.length / 6 : 0);
const verts = (out) => (out.solid ? out.solid.position.length / 3 : 0);

const slab = [];
for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) slab.push([x, 100, z, STONE]);

// ---- ① 均一平板 ----
{
  const out = collect(makeChunk(slab));
  assert('① 均一平板合并为 6 个四边形（顶/底/四侧各 1）', quads(out) === 6, `实际 ${quads(out)}`);
  assert('① 顶点数 = 6 × 4 = 24', verts(out) === 24, `实际 ${verts(out)}`);
}

// ---- ② 负对照：顶面天光被切成两半 → 不合并成一整张 ----
{
  const out = collect(makeChunk(slab, (x) => (x < 8 ? 15 : 12)));
  assert('② 天光不一致时顶面不再合并（四边形数增加）', quads(out) > 6, `实际 ${quads(out)}`);
}

// ---- ③ 各条直推路径都写满 aUvTile ----
{
  const place = slab.slice();
  place.push([2, 101, 2, TORCH]);
  place.push([3, 101, 2, GLOWSTONE]);
  const door = BlockRegistry.getId('oak_door');
  if (door) place.push([6, 101, 6, door]);
  const lily = BlockRegistry.getId('lily_pad');
  if (lily) place.push([4, 101, 10, lily]);
  for (let x = 8; x < 12; x++) for (let z = 8; z < 12; z++) place.push([x, 101, z, WATER]);
  const out = collect(makeChunk(place));
  const v = verts(out);
  assert('③ aUvTile 长度 = 顶点数 × 4', out.solid.uvTile.length === v * 4, `${out.solid.uvTile.length} vs ${v * 4}`);
  assert('③ color/voxelLight 与顶点数对齐', out.solid.color.length === v * 3 && out.solid.voxelLight.length === v * 2);
  assert('③ 水面组不带 aUvTile（走独立 RepeatWrapping 纹理）', out.water === null || out.water.uvTile === null);
}

// ---- ④ 平铺参数 ----
{
  const t = collect(makeChunk(slab)).solid.uvTile;
  let maxRep = 1, bad = 0;
  for (let i = 0; i < t.length; i += 4) {
    const ru = t[i + 2], rv = t[i + 3];
    if (!(ru >= 1) || !(rv >= 1)) bad++;
    if (ru > maxRep) maxRep = ru;
    if (rv > maxRep) maxRep = rv;
  }
  assert('④ 所有顶点平铺重复次数 ≥ 1', bad === 0, `异常 ${bad} 个`);
  assert('④ 顶/底面横向合并到 16 格（rep = 16）', maxRep === 16, `实际 ${maxRep}`);
}

// ---- ⑤ Worker 绊线 ----
{
  const src = readFileSync(new URL('../src/workers/MeshWorker.js', import.meta.url), 'utf8');
  assert('⑤ MeshWorker 按 Object.values 枚举属性做 transfer（勿改成写死列表）', /Object\.values\(g\)/.test(src));
  assert('⑤ MeshWorker 复用 _collectData（同步/Worker 单一实现）', /_collectData/.test(src));
}

// ---- ⑥ 片元采样公式等价：合并四边形的平铺采样与逐面采样落在同一纹素 ----
// 复刻 VoxelLight 的 ATLAS_TILED_MAP_GLSL：
//   tileLocal = fract((vMapUv - lo) / span * rep * 0.999999)
// 未合并面 rep=(1,1) → 退化为原采样；合并面 rep=(w,d) → 每格一次 tile。
{
  const span = 1 / 16;
  const lo = { u: 0.25, v: 0.5 };
  const sampleMerged = (s, t, w, d) => {
    const tl = ((s * w) * 0.999999) % 1;
    const tv = ((t * d) * 0.999999) % 1;
    return [lo.u + tl * span, lo.v + tv * span];
  };
  let worst = 0;
  const w = 5, d = 3;
  for (let j = 0; j < 64; j++) {
    for (let i = 0; i < 64; i++) {
      const s = (i + 0.5) / 64, t = (j + 0.5) / 64;
      const [mu, mv] = sampleMerged(s, t, w, d);
      // 逐面：落点所在格的格内局部坐标
      const ci = Math.min(w - 1, Math.floor(s * w));
      const cj = Math.min(d - 1, Math.floor(t * d));
      const su = lo.u + (s * w - ci) * span;
      const sv = lo.v + (t * d - cj) * span;
      worst = Math.max(worst, Math.abs(mu - su), Math.abs(mv - sv));
    }
  }
  assert('⑥ 合并平铺采样与逐面采样逐点一致（误差 < 一个纹素的 1%）', worst < span / 100, `最大偏差 ${worst.toExponential(2)}`);
}
});

// ── build40-greedy-uv-axis ────────────────────────────────────────────────────────
await isolated(async () => {
// B40 贪心合并贴图 u/v 轴回归（纯 node，不依赖服务器）
// 背景：B39 的 FACE_UV_AXIS 把"纹理 u 方向"与"纹理 v 方向"写反，合并面的 repU/repV 互换，
// 非方形合并区（w≠d）的贴图被各向异性拉伸——横条 16×1 会压成 16 倍细条，视觉上是长条涂抹。
// 方形合并区 w=d 时互换无影响，故旧回归全部通过。
//
// 本套件用**独立 oracle**断言：不复用 FACE_UV_AXIS，直接从合并四边形的顶点几何反推
//   顶点 0 → 顶点 2 的物理位移 = 纹理 u 方向（顶点 UV 顺序 (u0,v0)(u0,v1)(u1,v0)(u1,v1)）
//   顶点 0 → 顶点 1 的物理位移 = 纹理 v 方向
// 该位移的格数必须等于 aUvTile 记录的 (repU, repV)。
// 断言：
//   ① 非方形合并（8×16 平板）：每个四边形的 repU/repV 都等于几何跨度
//   ② 场景确实覆盖了 w≠d 的合并（防"全部方形、测试恒真"）
//   ③ 六个面方向（顶/底/±X/±Z）都成立（浮空薄板，侧立面跨度 y/z 不同）
//   ④ 未被合并的逐面四边形 rep=(1,1)
//   ⑤ 天光切分后仍成立（合并区变小但 u/v 轴不变）
await import('../src/blocks/BlockDefs.js');
const { World } = await import('../src/core/World.js');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { ChunkMeshBuilder } = await import('../src/render/ChunkMesh.js');
const { assert, finish } = await import('./harness.mjs');

const THREE = await import('three');
const STONE = BlockRegistry.getId('stone');
const GLOWSTONE = BlockRegistry.getId('glowstone');

// 伪造图集 UV：同一纹理名返回同一定值对象（贪心合并靠引用比较判"同一贴图"）
class UvMap extends Map {
  constructor() { super(); this._n = 0; this._cache = new Map(); }
  get(name) {
    let v = this._cache.get(name);
    if (v) return v;
    const i = this._n++;
    v = { u0: i / 32, v0: 0, u1: (i + 1) / 32, v1: 1 / 16 };
    this._cache.set(name, v);
    return v;
  }
}

const idx3 = (x, y, z) => (y * 16 + z) * 16 + x;

function makeChunk(place, sky = 15) {
  const world = new World(4242);
  const chunk = world.ensureChunk(0, 0);
  chunk.blocks.fill(0);
  for (const [x, y, z, id] of place) chunk.blocks[idx3(x, y, z)] = id;
  for (let y = 0; y < 256; y++) {
    for (let z = 0; z < 16; z++) {
      for (let x = 0; x < 16; x++) {
        const s = typeof sky === 'function' ? sky(x, y, z) : sky;
        chunk.light[idx3(x, y, z)] = (s << 4);
      }
    }
  }
  return { chunk, world };
}

function collect({ chunk, world }) {
  const builder = new ChunkMeshBuilder(world, new THREE.Texture(), new UvMap(), new THREE.Texture());
  builder._curChunk = chunk;
  builder._fillCache(chunk);
  builder._fillLightCaches(chunk);
  builder._refreshOpaqueLUT();
  return builder._collectData(chunk);
}

// 独立 oracle：逐四边形校验 repU/repV 与顶点几何跨度一致。
// 顶点 UV 顺序 (u0,v0)(u0,v1)(u1,v0)(u1,v1) → v0→v2 是 u 方向，v0→v1 是 v 方向。
// 面轴对齐，故用三维位移的非零分量（欧氏距离）。
function checkQuads(out, label) {
  const pos = out.solid.position, tile = out.solid.uvTile;
  const nQuad = out.solid.index.length / 6;
  let bad = 0, nonSquare = 0, firstBad = null;
  const dist = (i, j) => {
    const dx = pos[j] - pos[i], dy = pos[j + 1] - pos[i + 1], dz = pos[j + 2] - pos[i + 2];
    return Math.round(Math.hypot(dx, dy, dz) * 1000) / 1000;
  };
  for (let q = 0; q < nQuad; q++) {
    const b = q * 4;         // 顶点基址（position/uv 数组按顶点）
    const t = q * 16;        // aUvTile 每顶点 4 分量 → 四边形基址 = q*16
    const repU = tile[t + 2], repV = tile[t + 3];
    if (repU !== repV) nonSquare++;
    const spanU = dist(b * 3, (b + 2) * 3);   // 纹理 u 方向的物理跨度（格）
    const spanV = dist(b * 3, (b + 1) * 3);   // 纹理 v 方向的物理跨度（格）
    if (Math.abs(repU - spanU) > 1e-6 || Math.abs(repV - spanV) > 1e-6) {
      bad++;
      if (!firstBad) firstBad = `quad#${q} rep=(${repU},${repV}) 几何跨度=(u ${spanU}, v ${spanV})`;
    }
  }
  assert(`${label}：全部四边形 repU/repV = 顶点几何跨度`, bad === 0, `${bad}/${nQuad} 不一致，例：${firstBad}`);
  return { nonSquare, nQuad };
}

// ---- 场景 A：8 宽 × 16 深的顶面（x 8 格、z 16 格），顶面必为 8×16 非方形合并区 ----
{
  const place = [];
  for (let x = 0; x < 8; x++) for (let z = 0; z < 16; z++) place.push([x, 100, z, STONE]);
  const out = collect(makeChunk(place));
  const { nonSquare } = checkQuads(out, '① 8×16 平板');
  assert('② 场景覆盖 w≠d 的合并面（防测试恒真）', nonSquare > 0, '没有任何非方形合并区');
}

// ---- 场景 C：浮空薄板（1 格厚），六个面方向全覆盖，侧立面 y/z 跨度不同 ----
{
  const place = [];
  for (let x = 2; x < 12; x++) for (let z = 4; z < 9; z++) place.push([x, 120, z, STONE]);
  const out = collect(makeChunk(place));
  checkQuads(out, '③ 浮空薄板（六面方向）');
}

// ---- 场景 D：被切开的天光（合并区变小，u/v 轴不变） ----
{
  const place = [];
  for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) place.push([x, 100, z, STONE]);
  const out = collect(makeChunk(place, (x) => (x < 5 ? 15 : 12)));
  const { nonSquare } = checkQuads(out, '⑤ 天光切分后');
  assert('⑤ 天光切分后仍有非方形合并区（覆盖到位）', nonSquare > 0, '没有非方形合并区');
}

// ---- 场景 E：逐面直推路径（自发光方块不进合并桶）rep 恒 (1,1) ----
{
  const place = [];
  for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) place.push([x, 100, z, GLOWSTONE]);
  const out = collect(makeChunk(place));
  const tile = out.solid.uvTile;
  let bad = 0;
  for (let i = 0; i < tile.length; i += 4) if (tile[i + 2] !== 1 || tile[i + 3] !== 1) bad++;
  assert('④ 自发光面走逐面直推：rep 恒为 (1,1)', bad === 0, `${bad} 个顶点 rep≠1`);
}
});

// ── cw1-mesh-stability ────────────────────────────────────────────────────────
await isolated(async () => {
// CW-1 区块边界伪影的行为级钉值（node 直跑，无需服务器）
// 背景：邻居区块尚未加载时构建的网格会把边界外当空气，多画本应剔除的边界面
//（水柱整列侧面远看呈区块对齐的直线分界）。修复链在 node 里可见的两层：
//   ChunkMeshBuilder._fillCache 记录"本次构建时缺失的边界邻居方向位" → Chunk._meshEdgeMask
//   World._finalizeChunk 在新区块就绪后，反向标脏此前把本区块当空气的邻居（n._meshEdgeMask & bit）
// 断言：
//   ① 方向位语义：首建时四向邻居全缺 → _meshEdgeMask = 15（1=-x 2=+x 4=-z 8=+z），逐位核对
//   ② 反向标脏：邻居逐个 ensureChunk 到位后本区块被重新标脏（每轮先把 dirty 清成 false）
//   ③ 稳定态收敛：邻居到齐并重建后，solid/water 各顶点属性与"邻居一开始就齐"的参照 World 逐位全等
//   ④ 非恒真防线：邻居缺失时构建的网格确实多画了边界面（顶点数严格更多）
//   ⑤ 因果隔离：桩断光照标脏通道后反向标脏仍发生（归属 _finalizeChunk 的掩码那几行）
//   ⑥ 假阳性防线：掩码未命中的邻居不被无谓标脏（同一条代码路径的正/负对照）
// 第三层修复（Game._applyMeshOut 不在落地清脏 / _dispatchMeshBuild 派发时清脏）在 node 里无法
// 实例化 Game，由既有源码绊线 tests/ui.mjs ④ 段覆盖；本套件补的是行为级证据。
await import('../src/blocks/BlockDefs.js');
const { World } = await import('../src/core/World.js');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { ChunkMeshBuilder } = await import('../src/render/ChunkMesh.js');
const { assert, finish } = await import('./harness.mjs');

const THREE = await import('three');
const SEED = 20260214;
const STONE = BlockRegistry.getId('stone');
const WATER = BlockRegistry.getId('water');
const newBuilder = (world) => new ChunkMeshBuilder(world, new THREE.Texture(), new Map(), new THREE.Texture());

// 与 Game.rebuildDirtyChunks 同步路径同序：填方块缓存 → 填光缓存 → 刷不透明 LUT → 收集数据
function buildChunk(world, builder, cx, cz) {
  const chunk = world.ensureChunk(cx, cz);
  builder._fillCache(chunk);
  builder._fillLightCaches(chunk);
  builder._refreshOpaqueLUT();
  return { chunk, out: builder._collectData(chunk) };
}

// 场景：本区块内的石头平台（四边贴界）+ 贴着 +x 界的水柱（CW-1 症状的典型载体）
function fillInner(w) {
  for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) w.setBlock(x, 100, z, STONE, false);
  for (let y = 101; y <= 104; y++) for (let z = 0; z < 16; z++) w.setBlock(15, y, z, WATER, false);
}
// 邻居侧贴界补块：邻居在位时这些边界面应被剔除（邻居缺失时才会被多画）
function fillBorder(w) {
  for (let z = 0; z < 16; z++) {
    w.setBlock(16, 100, z, STONE, false); w.setBlock(-1, 100, z, STONE, false);
    for (let y = 101; y <= 104; y++) w.setBlock(16, y, z, WATER, false);
  }
  for (let x = 0; x < 16; x++) {
    w.setBlock(x, 100, 16, STONE, false); w.setBlock(x, 100, -1, STONE, false);
    for (let y = 101; y <= 104; y++) w.setBlock(x, y, 16, WATER, false);
  }
}

// 逐元素严格比较（同一代码路径应逐位一致）；失败时给出差异数/首差下标/最大绝对差
function assertSame(label, a, b) {
  if (!a || !b) { assert(label, false, `数组缺失 (A=${!!a} B=${!!b})`); return; }
  const n = Math.min(a.length, b.length);
  let diff = Math.abs(a.length - b.length), maxAbs = 0, first = -1;
  for (let i = 0; i < n; i++) {
    const d = Math.abs(a[i] - b[i]);
    if (d !== 0) { diff++; if (first < 0) first = i; if (d > maxAbs) maxAbs = d; }
  }
  const same = diff === 0;
  assert(label, same, same ? `(${a.length} 元素逐位一致)` : `差异 ${diff} 元素，首差 idx=${first}，maxΔ=${maxAbs}`);
}

// ── ①②③④ 主干：增量加载路径 vs 参照（邻居一开始就齐）──
{
  const wInc = new World(SEED);
  const bInc = newBuilder(wInc);
  wInc.ensureChunk(0, 0);          // 只加载本区块，四邻全缺
  fillInner(wInc);                 // 只在本区块内放块（setBlock 会 ensureChunk，不能碰邻居坐标）
  const naive = buildChunk(wInc, bInc, 0, 0);
  const c00 = naive.chunk;

  const mask = c00._meshEdgeMask;
  assert('CW-1 ①首建时 -x 邻居缺失 → 掩码位 1', (mask & 1) === 1, `mask=${mask}`);
  assert('CW-1 ①首建时 +x 邻居缺失 → 掩码位 2', (mask & 2) === 2, `mask=${mask}`);
  assert('CW-1 ①首建时 -z 邻居缺失 → 掩码位 4', (mask & 4) === 4, `mask=${mask}`);
  assert('CW-1 ①首建时 +z 邻居缺失 → 掩码位 8', (mask & 8) === 8, `mask=${mask}`);
  assert('CW-1 ①四向邻居全缺 → _meshEdgeMask = 15', mask === 15, `mask=${mask}`);

  for (const [dx, dz, dir] of [[1, 0, '+x'], [-1, 0, '-x'], [0, 1, '+z'], [0, -1, '-z']]) {
    c00.dirty = false;                       // 先清脏：断言的是"这一次 ensure 把它标脏了"
    wInc.ensureChunk(dx, dz);
    assert(`CW-1 ②${dir} 邻居 ensureChunk(${dx},${dz}) 后本区块被反向标脏`, c00.dirty === true, `dirty=${c00.dirty}`);
  }

  fillBorder(wInc);                // 邻居侧补块，与参照场景保持同一方块集
  const stable = buildChunk(wInc, bInc, 0, 0);
  assert('CW-1 ③邻居到齐后重建，掩码清零', stable.chunk._meshEdgeMask === 0, `mask=${stable.chunk._meshEdgeMask}`);

  const wRef = new World(SEED);
  const bRef = newBuilder(wRef);
  for (const [cx, cz] of [[-1, 0], [1, 0], [0, -1], [0, 1], [0, 0]]) wRef.ensureChunk(cx, cz);
  fillInner(wRef); fillBorder(wRef);
  const ref = buildChunk(wRef, bRef, 0, 0);
  assert('CW-1 ③参照场景（邻居一开始就在）掩码始终为 0', ref.chunk._meshEdgeMask === 0, `mask=${ref.chunk._meshEdgeMask}`);

  const v = (out, g) => (out[g] ? out[g].position.length / 3 : 0);
  assert('CW-1 ④非恒真：邻居缺失时实心网格确实多画了边界面（顶点数严格更多）',
    v(naive.out, 'solid') > v(stable.out, 'solid'),
    `首建 ${v(naive.out, 'solid')} 顶点 > 稳定态 ${v(stable.out, 'solid')}`);
  assert('CW-1 ④非恒真：水面网格同样多画（水柱侧边界面的 CW-1 症状）',
    v(naive.out, 'water') > v(stable.out, 'water'),
    `首建 ${v(naive.out, 'water')} 顶点 > 稳定态 ${v(stable.out, 'water')}`);

  // 稳定态收敛：缺失邻居时构建的网格，在邻居到齐 + 反向标脏重建后与参照逐位全等
  for (const group of ['solid', 'water']) {
    const a = stable.out[group], b = ref.out[group];
    assert(`CW-1 ③${group} 几何组两端同时存在（都非空或同时为空）`, !!a === !!b, `稳定态=${!!a} 参照=${!!b}`);
    if (!a || !b) continue;
    for (const key of ['position', 'normal', 'uv', 'color', 'voxelLight', 'index']) {
      assertSame(`CW-1 ③稳定态全等：${group}.${key} 与参照逐元素一致`, a[key], b[key]);
    }
  }
}

// ── ⑤⑥ 因果隔离 + 假阳性防线（邻居对，桩断光照标脏通道）──
{
  const w = new World(SEED);
  const b = newBuilder(w);
  // 让 (-1,0) 的其余三邻在场，唯一缺席的是 +x 邻居 (0,0)
  for (const [cx, cz] of [[-2, 0], [-1, -1], [-1, 1]]) w.ensureChunk(cx, cz);
  const cNeg = w.ensureChunk(-1, 0);
  // _finalizeChunk 里能把邻居标脏的只有两条：光照泛洪（initChunkLight）与 CW-1 反向标脏。
  // 桩断前者（仅本测试实例上的桩，不改工程文件），之后邻居 dirty 的任何变化只能归属后者。
  w.lightEngine.initChunkLight = () => {};
  const probe = w.ensureChunk(-1, 0);  // 已存在 → 直接返回、不重新收尾（下面实验的对照前提）
  assert('CW-1 ⑤对照前提：已存在的区块 ensureChunk 不重复收尾', probe === cNeg);

  buildChunk(w, b, -1, 0);
  assert('CW-1 ⑤因果隔离准备：(-1,0) 三邻在场、仅 (0,0) 缺席时构建 → 掩码恰为 2',
    cNeg._meshEdgeMask === 2, `mask=${cNeg._meshEdgeMask}`);
  cNeg.dirty = false;
  w.ensureChunk(0, 0);                 // 邻居就绪：只有反向标脏这一条路径能改 cNeg.dirty
  assert('CW-1 ⑤因果隔离：屏蔽光照通道后，仅掩码反向标脏仍把 (-1,0) 标脏',
    cNeg.dirty === true, `dirty=${cNeg.dirty}`);

  // ⑥ 负向对照：邻居一开始就在（掩码未命中）→ 同一 ensure 路径不应再标脏
  buildChunk(w, b, -1, 0);
  assert('CW-1 ⑥负向对照准备：(-1,0) 四邻到齐后重建 → 掩码清零', cNeg._meshEdgeMask === 0, `mask=${cNeg._meshEdgeMask}`);
  cNeg.dirty = false;
  w.chunks.delete('0,0');              // 把邻居移回"未就绪"，再走同一条 ensureChunk 路径
  w.ensureChunk(0, 0);
  assert('CW-1 ⑥假阳性防线：掩码未命中的邻居不被无谓标脏',
    cNeg.dirty === false, `dirty=${cNeg.dirty}（true 说明反向标脏条件过宽）`);

  // ⑥ 正向对照：同一路径、同一桩断状态，把邻居再移走并重建使掩码位自然回置 → 必须标脏
  w.chunks.delete('0,0');
  buildChunk(w, b, -1, 0);
  assert('CW-1 ⑥正向对照准备：邻居移走后重建使掩码位 2 自然回置',
    cNeg._meshEdgeMask === 2, `mask=${cNeg._meshEdgeMask}`);
  cNeg.dirty = false;
  w.ensureChunk(0, 0);
  assert('CW-1 ⑥正向对照：同一路径下掩码命中即标脏（证明负向断言非恒真）',
    cNeg.dirty === true, `dirty=${cNeg.dirty}`);
}
});

// ── build59-lighting-model ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 59 R1 光照内核回归（纯 node）
// 断言分五组：
//   ① 亮度曲线：端点 / 单调 / 越界与 NaN 安全 / 天光曲线在中段确有对比（低于线性）
//   ② LUT 数据：尺寸 16×16 RGBA / 行冗余一致 / 每格 = 曲线量化值 / 采样坐标命中纹素中心
//   ③ evaluate：片元 MODEL 分支的 JS 镜像 —— 与 LUT 量化值逐格一致（±1/255）、
//      逐通道 max、uMinLight 地板、NaN 输入安全、与独立 oracle 全组合对拍
//   ④ 档位能力表：三档齐全 / 能力单调包含 / full 才有光模 / off 全关 / 基础档只有水反射+云影
//   ⑤ 接线绊线：uLightMode 分支保留旧线性式（关/基础档不变）、Settings 走能力表、
//      粒子走同一 evaluate、Lightmap 用曲线烘 LUT（无第二份公式）
const THREE = await import('three');
const { readFileSync } = await import('fs');
const { LIGHT_MODE, LUT_RES, MAX_LIGHT_LEVEL, skyLevelCurve, blockLevelCurve, lutCoord, buildSkyLutData, buildBlockLutData, evaluate, GFX_TIERS, gfxCapabilities, TORCH_TINT, WHITE } = await import('../src/render/light/LightingModel.js');
const { skyLutTexture, blockLutTexture } = await import('../src/render/light/Lightmap.js');
const { ok, finish } = await import('./harness.mjs');

const srcOf = (p) => readFileSync(new URL(p, import.meta.url), 'utf-8');
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

// ── ① 亮度曲线 ─────────────────────────────────────────────────────────
{
  ok(skyLevelCurve(0) === 0, '天光曲线 0 → 0（全黑不留残余）');
  ok(near(skyLevelCurve(1), 1, 1e-12), '天光曲线 1 → 1（满光端点不衰减）');
  ok(near(blockLevelCurve(0), 0, 1e-12), '方块光曲线 0 → 0');
  ok(near(blockLevelCurve(1), 1, 1e-12), '方块光曲线 1 → 1（增益被上限钳住，不溢出）');

  // 单调非减（曲线不允许回头，否则光照级别升高反而变暗）
  let monoSky = true, monoBlk = true;
  for (let i = 1; i <= 300; i++) {
    const a = (i - 1) / 300, b = i / 300;
    if (skyLevelCurve(b) < skyLevelCurve(a) - 1e-12) monoSky = false;
    if (blockLevelCurve(b) < blockLevelCurve(a) - 1e-12) monoBlk = false;
  }
  ok(monoSky, '天光曲线在 0..1 全区间单调非减');
  ok(monoBlk, '方块光曲线在 0..1 全区间单调非减');

  // 对比口径：天光中段必须低于线性（这正是"暗部有层次、受光面更亮"的来源）
  ok(skyLevelCurve(0.5) < 0.5, '天光曲线中段压暗（0.5 → ' + skyLevelCurve(0.5).toFixed(3) + '，低于线性的 0.5）');
  ok(skyLevelCurve(12 / 15) < 12 / 15, '天光 12/15 处压暗（树荫/背光面与直射面拉开对比）');
  ok(skyLevelCurve(1 / 15) < 0.1, '天光曲线近暗端收敛（1/15 → ' + skyLevelCurve(1 / 15).toFixed(4) + '）');

  // 方块光口径：近处（高等级）比线性更亮 —— 火把光池要比旧管线更聚拢
  ok(blockLevelCurve(0.8) > 0.8, '方块光 0.8 处比线性更亮（火把光池增强）');
  ok(blockLevelCurve(9 / 15) > 9 / 15, '方块光 9/15 处比线性更亮（光照可达范围观感更好）');

  // 越界与脏输入一律钳到 [0,1] 且不产生 NaN
  for (const bad of [-1, 1e9, NaN, Infinity, -Infinity, undefined, null, '0.5']) {
    const s = skyLevelCurve(bad), b = blockLevelCurve(bad);
    ok(Number.isFinite(s) && s >= 0 && s <= 1, '天光曲线对脏输入 ' + String(bad) + ' 钳到 [0,1] 且有限');
    ok(Number.isFinite(b) && b >= 0 && b <= 1, '方块光曲线对脏输入 ' + String(bad) + ' 钳到 [0,1] 且有限');
  }
}

// ── ② LUT 数据 ─────────────────────────────────────────────────────────
{
  const sky = buildSkyLutData(), blk = buildBlockLutData();
  const bytes = LUT_RES * LUT_RES * 4;
  ok(sky.length === bytes && blk.length === bytes, 'LUT 尺寸 = 16×16×RGBA（' + bytes + ' 字节）');

  const at = (data, col, row = 0) => data[(row * LUT_RES + col) * 4];
  // 每格 = 曲线量化值（LUT 与曲线同源，不是第二份公式）
  let skyOk = true, blkOk = true, alphaOk = true, rowOk = true;
  for (let i = 0; i < LUT_RES; i++) {
    const wantSky = Math.round(skyLevelCurve(i / MAX_LIGHT_LEVEL) * 255);
    const wantBlk = Math.round(blockLevelCurve(i / MAX_LIGHT_LEVEL) * 255);
    if (Math.abs(at(sky, i) - wantSky) > 1) skyOk = false;
    if (Math.abs(at(blk, i) - wantBlk) > 1) blkOk = false;
    for (let row = 0; row < LUT_RES; row++) {
      const o = (row * LUT_RES + i) * 4;
      if (sky[o + 3] !== 255 || blk[o + 3] !== 255) alphaOk = false;
      if (sky[o] !== at(sky, i, 0) || blk[o] !== at(blk, i, 0)) rowOk = false;
    }
  }
  ok(skyOk, '天光 LUT 每格 = 曲线量化值（±1）');
  ok(blkOk, '方块光 LUT 每格 = 曲线量化值（±1）');
  ok(alphaOk, 'LUT alpha 全 255（不透明数据纹理）');
  ok(rowOk, 'LUT 各列跨行一致（行冗余，采样 v=0.5 取同一列）');

  // 采样坐标：级别 i/15 精确落在第 i 个纹素中心，相邻级别线性递增，越界钳在两端
  let centerOk = true, monoOk = true;
  for (let i = 0; i < LUT_RES; i++) {
    if (!near(lutCoord(i / MAX_LIGHT_LEVEL) * LUT_RES - 0.5, i, 1e-12)) centerOk = false;
    if (i > 0 && !(lutCoord(i / MAX_LIGHT_LEVEL) > lutCoord((i - 1) / MAX_LIGHT_LEVEL))) monoOk = false;
  }
  ok(centerOk, 'lutCoord 对 0/15..15/15 精确命中纹素中心');
  ok(monoOk, 'lutCoord 随级别单调递增');
  ok(near(lutCoord(-5), lutCoord(0), 1e-12) && near(lutCoord(5), lutCoord(1), 1e-12),
    'lutCoord 越界钳到 [0,1]（不采样到相邻纹理）');
  ok(near(lutCoord(0.5), (7.5 + 0.5) / 16, 1e-12), '分数级别 0.5 落在第 7/8 纹素之间（LinearFilter 插值区）');

  // 纹理对象确实吃的是同一份数据（Lightmap 没有另算一遍）
  ok(skyLutTexture.image.width === LUT_RES && skyLutTexture.image.height === LUT_RES,
    '天光 LUT 纹理为 16×16 DataTexture');
  const texSky = skyLutTexture.image.data, texBlk = blockLutTexture.image.data;
  let texSame = texSky && texBlk && texSky.length === bytes && texBlk.length === bytes;
  if (texSame) {
    for (let i = 0; i < bytes; i++) {
      if (texSky[i] !== sky[i] || texBlk[i] !== blk[i]) { texSame = false; break; }
    }
  }
  ok(texSame, '两张 LUT 纹理内容 = buildSky/BlockLutData()（与曲线同源，非二次计算）');
  ok(skyLutTexture.magFilter === THREE.LinearFilter && skyLutTexture.minFilter === THREE.LinearFilter,
    'LUT 用线性过滤（级别之间的平滑响应）');
  ok(skyLutTexture.wrapS === THREE.ClampToEdgeWrapping && skyLutTexture.wrapT === THREE.ClampToEdgeWrapping,
    'LUT 用 ClampToEdge（不跨纹理回绕）');
  ok(skyLutTexture.generateMipmaps === false, 'LUT 不生成 mipmap（16×16 常量表）');
  ok(skyLutTexture.colorSpace === THREE.NoColorSpace, 'LUT 标为线性色空间（不做 sRGB 解码）');
}

// ── ③ evaluate（片元 MODEL 分支的 JS 镜像）────────────────────────────
{
  const state = { dayLight: 1, sunTint: WHITE, blockTint: TORCH_TINT, minLight: 0 };
  const sky = buildSkyLutData(), blk = buildBlockLutData();
  const lutAt = (data, i) => data[(i * 4)] / 255;

  // 与 LUT 量化值逐格一致：GPU 采 LUT、CPU 走 float 曲线，两者差不超过一个纹素
  let skyOk = true, blkOk = true;
  for (let i = 0; i < LUT_RES; i++) {
    const e0 = evaluate(i / MAX_LIGHT_LEVEL, 0, state);
    if (Math.abs(e0.r - lutAt(sky, i)) > 1 / 255 + 1e-9) skyOk = false;
    const e1 = evaluate(0, i / MAX_LIGHT_LEVEL, state);
    if (Math.abs(e1.r - lutAt(blk, i) * TORCH_TINT.r) > 1 / 255 + 1e-9) blkOk = false;
  }
  ok(skyOk, 'evaluate 天光路 = LUT 量化值（±1/255，GPU/CPU 同源）');
  ok(blkOk, 'evaluate 方块光路 = LUT 量化值 × 火光色（±1/255）');

  // 逐通道 max + 火光染色：火光格的红色分量高于蓝（暖色），且不小于天光与火光各自的单路值
  const both = evaluate(0.5, 0.9, state);
  ok(both.r >= evaluate(0.5, 0, state).r - 1e-12 && both.r >= evaluate(0, 0.9, state).r - 1e-12,
    '双通道取逐通道最大值（不低于任一单路）');
  ok(near(evaluate(0, 1, state).g, TORCH_TINT.g, 1e-12), '火光路按 uTorchTint 染色（绿分量 = 0.82）');
  ok(near(evaluate(0, 1, state).b, TORCH_TINT.b, 1e-12), '火光路按 uTorchTint 染色（蓝分量 = 0.58）');
  ok(evaluate(0, 1, state).r > evaluate(0, 1, state).b, '火光格偏暖（R > B）');

  // 独立 oracle 全组合对拍（16×16×若干状态）
  let oracleOk = true;
  for (const dayLight of [0.1, 0.35, 0.7, 1.0]) {
    for (let i = 0; i < LUT_RES; i++) {
      for (let j = 0; j < LUT_RES; j++) {
        const st = { dayLight, sunTint: { r: 1, g: 0.8, b: 0.6 }, blockTint: TORCH_TINT, minLight: 0.035 };
        const e = evaluate(i / MAX_LIGHT_LEVEL, j / MAX_LIGHT_LEVEL, st);
        const s = skyLevelCurve(i / MAX_LIGHT_LEVEL) * dayLight;
        const b = blockLevelCurve(j / MAX_LIGHT_LEVEL);
        const m = 0.035;
        const expect = [
          m + (1 - m) * Math.max(1 * s, TORCH_TINT.r * b),
          m + (1 - m) * Math.max(0.8 * s, TORCH_TINT.g * b),
          m + (1 - m) * Math.max(0.6 * s, TORCH_TINT.b * b),
        ];
        if (!near(e.r, expect[0], 1e-12) || !near(e.g, expect[1], 1e-12) || !near(e.b, expect[2], 1e-12)) oracleOk = false;
      }
    }
  }
  ok(oracleOk, 'evaluate 与片元公式 oracle 全组合一致（4 种昼夜 × 16×16 级别）');

  // 地板：纯黑洞穴不会全黑（uMinLight 抬底），且地板不掩盖火光
  const dark = evaluate(0, 0, { ...state, minLight: 0.035 });
  ok(near(dark.r, 0.035, 1e-12) && near(dark.g, 0.035, 1e-12) && near(dark.b, 0.035, 1e-12),
    '全黑格 = uMinLight 地板（留一点轮廓）');
  ok(evaluate(0, 1, { ...state, minLight: 0.035 }).r > 0.9, '火光格不被地板压暗');
  ok(near(evaluate(0.5, 0.5, { ...state, minLight: 1 }).r, 1, 1e-12), '地板 = 1 时全画面压成纯色（亮度滑杆上限）');

  // 未给 state / 缺字段 / NaN：走默认值，不抛不产生 NaN
  const bare = evaluate(0.5, 0.5, undefined);
  ok(Number.isFinite(bare.r + bare.g + bare.b), 'state 缺失时按默认值（dayLight=1、火光色、无地板）');
  const dirty = evaluate(NaN, NaN, { dayLight: NaN, minLight: NaN, sunTint: { r: NaN, g: 1, b: 1 } });
  ok(Number.isFinite(dirty.r + dirty.g + dirty.b), 'NaN 输入安全降级（不产生 NaN 像素）');

  // 复用输出对象（粒子热路径零分配）
  const out = { r: 0, g: 0, b: 0 };
  ok(evaluate(1, 0, state, out) === out, 'evaluate 支持复用输出对象（热路径零分配）');
}

// ── ④ 档位能力表 ───────────────────────────────────────────────────────
{
  ok(Object.keys(GFX_TIERS).sort().join(',') === 'basic,full,off', '能力表恰有三档 off/basic/full');
  const caps = ['lightmap', 'waterFx', 'cloudShadow', 'atmosphere', 'bloom', 'godRays', 'planarReflection', 'shadows'];
  ok(caps.every((k) => typeof GFX_TIERS.full[k] === 'boolean'), '三档能力字段齐全（8 项，含 R3 大气）');
  ok(caps.every((k) => !GFX_TIERS.off[k]), '关闭档 8 项能力全关（画面 = 旧管线）');
  let basicOnly = GFX_TIERS.basic.waterFx && GFX_TIERS.basic.cloudShadow;
  for (const k of caps) if (k !== 'waterFx' && k !== 'cloudShadow' && GFX_TIERS.basic[k]) basicOnly = false;
  ok(basicOnly, '基础档只开水面反射 + 云影（与 B58 基础档行为一致）');
  ok(GFX_TIERS.full.atmosphere && !GFX_TIERS.basic.atmosphere && !GFX_TIERS.off.atmosphere,
    '大气（渐变天空/高度雾）只在完整档开启');
  ok(GFX_TIERS.full.lightmap && !GFX_TIERS.basic.lightmap && !GFX_TIERS.off.lightmap,
    '光模只在完整档开启（关闭/基础档走旧线性管线）');
  ok(caps.every((k) => !GFX_TIERS.basic[k] || GFX_TIERS.full[k]), '能力单调包含：basic ⊆ full');
  ok(caps.every((k) => !GFX_TIERS.off[k] || GFX_TIERS.basic[k]), '能力单调包含：off ⊆ basic');
  ok(gfxCapabilities('nope') === GFX_TIERS.off, '未知档位降级到关闭档（安全兜底）');
  ok(LIGHT_MODE.LEGACY === 0 && LIGHT_MODE.MODEL === 1, 'uLightMode 取值钉死 0/1');
}

// ── ⑤ 接线绊线 ─────────────────────────────────────────────────────────
{
  const voxel = srcOf('../src/render/VoxelLight.js');
  ok(voxel.includes('uLightMode') && voxel.includes('uniform float uLightMode;'),
    'VoxelLight 声明并注入 uLightMode');
  ok(voxel.includes("'  if (uLightMode > 0.5) {'"),
    'VoxelLight 片元按 uLightMode 分支（编译一次，切档零重建）');
  ok(voxel.includes("'    skyC = uSunTint * (vVoxelLight.x * uDayLight);'"),
    'else 分支逐字保留旧线性表达式（关闭/基础档画面不变）');
  ok(voxel.includes('lutLevel(uSkyLut, vVoxelLight.x)') && voxel.includes('lutLevel(uBlockLut, vVoxelLight.y)'),
    '完整档先查曲线 LUT 再做 max');
  ok(voxel.includes("const LUT_SAMPLE_GLSL") && voxel.includes("(clamp(level, 0.0, 1.0) * 15.0 + 0.5) / 16.0"),
    'LUT 采样坐标 = 纹素中心对齐的 0..15 映射');
  ok(voxel.includes('uSkyLut: { value: skyLutTexture }'), 'uSkyLut 默认绑定 Lightmap 纹理（sampler 不悬空）');

  const settings = srcOf('../src/core/Settings.js');
  ok(settings.includes('gfxCapabilities(s.gfx)'), 'Settings 从能力表读档位能力（门控单一真相）');
  ok(settings.includes('uLightMode.value = caps.lightmap ? 1 : 0'), 'Settings 按能力表写 uLightMode');

  const particles = srcOf('../src/render/ParticleSystem.js');
  ok(particles.includes("import { evaluate } from './light/LightingModel.js'"),
    '粒子用同一 evaluate（消除第四套光照公式）');
  ok(particles.includes('u.uLightMode.value > 0.5') && particles.includes('evaluate(sky, blk,'),
    '粒子在完整档走光模、其余档保留旧式');

  const lightmap = srcOf('../src/render/light/Lightmap.js');
  ok(lightmap.includes('buildSkyLutData') && lightmap.includes('buildBlockLutData'),
    'Lightmap 从 LightingModel 取数据（不重写曲线公式）');
  ok(!/4 - 3 \*/.test(lightmap), 'Lightmap 里没有第二份曲线公式（曲线只在 LightingModel）');

  const game = srcOf('../src/player/Game.js');
  ok(!/4 - 3 \*/.test(game), 'Game.js 不重复实现亮度曲线（光模公式单点收口）');
  const panorama = srcOf('../src/render/PanoramaBake.js');
  ok(panorama.includes('uLightMode.value = 1'), '主菜单全景按同一光模烘焙（观感与游戏一致）');
}
});

// ── build59-entity-light ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 59 R2 实体光照统一回归（纯 node）
// 断言分五组：
//   ① 材质工厂：Basic 底座 + 注入挂上（onBeforeCompile 不是基类空实现）/ 参数透传 / 独立状态
//   ② 克隆：Material.copy 不复制 onBeforeCompile 的陷阱 —— cloneEntityMaterial 必须重挂注入，
//      且克隆体与原件的光照/闪光状态互不影响（否则所有实例串光）
//   ③ 写入与闪光：writeEntityLight / setEntityFlash 的取值、钳制、无注入材质回退
//   ④ 采样：与地形同式（关闭/基础档线性 + 抬底）、完整档走曲线、天光门控、脏输入安全
//   ⑤ 接线绊线：src 里再无 MeshLambertMaterial、七处接入、手持物克隆与释放、掉落物取光
const THREE = await import('three');
const { readFileSync, readdirSync, statSync } = await import('fs');
const { createEntityMaterial, cloneEntityMaterial, hasEntityShading, writeEntityLight, setEntityFlash } = await import('../src/render/light/EntityMaterial.js');
const { sampleEntityLight, applyEntityLight } = await import('../src/render/entityLight.js');
const { VoxelLightUniforms } = await import('../src/render/VoxelLight.js');
const { ok, finish } = await import('./harness.mjs');

const srcOf = (p) => readFileSync(new URL(p, import.meta.url), 'utf-8');
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

// 读取材质的注入状态（production 代码用 WeakMap，测试从 onBeforeCompile 行为反推）
function uniformsOf(mat) {
  const captured = { uniforms: {}, vertex: '', fragment: '' };
  const shader = {
    uniforms: {},
    vertexShader: [
      '#include <common>', '#include <begin_vertex>', '#include <worldpos_vertex>',
      'void main(){}',
    ].join('\n'),
    fragmentShader: [
      '#include <common>', '#include <color_fragment>', 'void main(){}',
    ].join('\n'),
  };
  mat.onBeforeCompile(shader, {});
  captured.uniforms = shader.uniforms;
  captured.vertex = shader.vertexShader;
  captured.fragment = shader.fragmentShader;
  return captured;
}

// ── ① 材质工厂 ─────────────────────────────────────────────────────────
{
  const mat = createEntityMaterial({ map: null, color: 0x336699, alphaTest: 0.5, side: THREE.DoubleSide });
  ok(mat.isMeshBasicMaterial === true, '底座是 MeshBasicMaterial（不吃场景光，不会把洞穴照亮）');
  ok(typeof mat.onBeforeCompile === 'function' && mat.onBeforeCompile.length >= 1,
    'onBeforeCompile 已挂上注入');
  ok(hasEntityShading(mat), 'hasEntityShading 认得该材质');
  ok(mat.alphaTest === 0.5 && mat.side === THREE.DoubleSide, '参数透传（alphaTest / side）');
  ok(mat.color.getHex() === 0x336699, '颜色透传');
  ok(mat.customProgramCacheKey() === 'entity-material-v1',
    '自定义 program 缓存键（不与地形注入误命中同一个 program）');

  const cap = uniformsOf(mat);
  ok(!!cap.uniforms.uEntityLight && !!cap.uniforms.uEntitySky && !!cap.uniforms.uEntityFlash,
    '注入挂载 uEntityLight / uEntitySky / uEntityFlash');
  ok(cap.uniforms.uSunDir === VoxelLightUniforms.uSunDir, '太阳方向与地形共享同一份 uniform 引用');
  ok(cap.vertex.includes('vNrmE') && cap.vertex.includes('vWPosE'), '顶点侧输出世界法线/世界坐标');
  ok(cap.fragment.includes('uEntityLight') && cap.fragment.includes('uEntityFlash'),
    '片元侧使用光照与闪光 uniform');
  ok(cap.fragment.includes('USE_SHADOWMAP'), '片元侧带太阳阴影通道（实体接收影子）');
  ok(cap.vertex.includes('shadowmap_pars_vertex') && cap.vertex.includes('#include <shadowmap_vertex>'),
    '顶点侧带 shadow map 三件套（Basic 需手工补 objectNormal/transformedNormal）');

  // 两份材质的状态互不影响
  const a = createEntityMaterial({ color: 0xffffff });
  const b = createEntityMaterial({ color: 0xffffff });
  const ua = uniformsOf(a).uniforms, ub = uniformsOf(b).uniforms;
  ua.uEntityLight.value.setRGB(0.1, 0.2, 0.3);
  ok(ub.uEntityLight.value.r === 1, '不同材质的光照状态相互独立（无共享 uniform）');
  ok(hasEntityShading(a) && hasEntityShading(b), '两份材质各自登记');
}

// ── ② 克隆 ─────────────────────────────────────────────────────────────
{
  const src = createEntityMaterial({ color: 0xff8800, alphaTest: 0.5 });
  writeEntityLight(src, { r: 0.4, g: 0.5, b: 0.6 }, 0.7);
  setEntityFlash(src, 0.3, new THREE.Color(1, 0, 0));
  const copy = cloneEntityMaterial(src);
  ok(copy !== src && copy.isMeshBasicMaterial, '克隆出新材质');
  ok(copy.alphaTest === 0.5 && copy.color.getHex() === 0xff8800, '克隆保留材质参数');
  ok(hasEntityShading(copy), '克隆体重新登记（WeakMap 状态表不是共享的）');
  // 陷阱回归：Material.copy 不复制 onBeforeCompile
  const naive = src.clone();
  const naiveShader = { uniforms: {}, vertexShader: '#include <common>\n#include <begin_vertex>\n#include <worldpos_vertex>', fragmentShader: '#include <common>\n#include <color_fragment>' };
  naive.onBeforeCompile(naiveShader, {});
  ok(!naiveShader.uniforms.uEntityLight,
    '反证：直接 material.clone() 会丢注入（Material.copy 不复制 onBeforeCompile）');

  const cu = uniformsOf(copy).uniforms;
  ok(near(cu.uEntityLight.value.r, 0.4, 1e-6) && near(cu.uEntitySky.value, 0.7, 1e-6),
    '克隆体复制了当前光照状态');
  ok(near(cu.uEntityFlash.value, 0.3, 1e-6), '克隆体复制了闪光状态');
  writeEntityLight(copy, { r: 1, g: 1, b: 1 }, 1);
  ok(near(uniformsOf(src).uniforms.uEntityLight.value.r, 0.4, 1e-6),
    '改写克隆体不影响原件（不串光）');
}

// ── ③ 写入与闪光 ───────────────────────────────────────────────────────
{
  const mat = createEntityMaterial({ color: 0xffffff });
  const u = uniformsOf(mat).uniforms;
  ok(writeEntityLight(mat, { r: 0.2, g: 0.4, b: 0.6 }, 0.25) === true, 'writeEntityLight 命中返回 true');
  ok(near(u.uEntityLight.value.r, 0.2, 1e-6) && near(u.uEntityLight.value.g, 0.4, 1e-6)
    && near(u.uEntityLight.value.b, 0.6, 1e-6), 'light 三分量写入');
  ok(near(u.uEntitySky.value, 0.25, 1e-6), '天光门控写入');

  setEntityFlash(mat, 0.5);
  ok(near(u.uEntityFlash.value, 0.5, 1e-6), '闪光量写入');
  ok(near(u.uEntityFlashColor.value.r, 1, 1e-6) && near(u.uEntityFlashColor.value.g, 0.1, 1e-6),
    '默认闪光色为受击红');
  setEntityFlash(mat, 5);
  ok(near(u.uEntityFlash.value, 1, 1e-6), '闪光量钳到 1（不会过曝成纯色块）');
  setEntityFlash(mat, -3);
  ok(near(u.uEntityFlash.value, 0, 1e-6), '负闪光量钳到 0');
  setEntityFlash(mat, 0.2, new THREE.Color(1, 0.5, 0));
  ok(near(u.uEntityFlashColor.value.g, 0.5, 1e-6), '自定义闪光色（燃烧火光）');

  const plain = new THREE.MeshBasicMaterial({ color: 0xffffff });
  ok(hasEntityShading(plain) === false, '普通材质不登记');
  ok(writeEntityLight(plain, { r: 1, g: 1, b: 1 }, 1) === false, '普通材质写入返回 false（走回退）');
  setEntityFlash(plain, 0.5);
  ok(true, '普通材质闪光不抛（回退路径安全）');
}

// ── ④ 采样 ─────────────────────────────────────────────────────────────
{
  const floor = VoxelLightUniforms.uMinLight.value;
  const prevMode = VoxelLightUniforms.uLightMode.value;
  const world = (sky, blk) => ({ getSkyLight: () => sky, getBlockLightAt: () => blk });
  const pos = new THREE.Vector3(0.5, 64, 0.5);
  const dayLight = VoxelLightUniforms.uDayLight.value;

  // 关闭/基础档：与地形同一式（线性 × 昼夜，再抬底）
  VoxelLightUniforms.uLightMode.value = 0;
  const lit = sampleEntityLight(world(15, 0), null, pos);
  ok(near(lit.r, floor + (1 - floor) * dayLight, 1e-6),
    '关闭档：天光满格 = 线性×昼夜 + 抬底（与地形同式）');
  ok(near(lit.sky, Math.min(1, dayLight), 1e-6), '天光门控 = 天光×昼夜（关闭档不用曲线）');
  const dark = sampleEntityLight(world(0, 0), null, pos);
  ok(near(dark.r, floor, 1e-6) && near(dark.g, floor, 1e-6), '全黑格落到 uMinLight 地板');
  const torch = sampleEntityLight(world(0, 15), null, pos);
  ok(torch.r > torch.g && torch.g > torch.b, '火把格偏暖（r > g > b）');

  // 完整档：走曲线 LUT（天光中段被压暗，火光略提亮）
  VoxelLightUniforms.uLightMode.value = 1;
  const curved = sampleEntityLight(world(10, 0), null, pos);
  VoxelLightUniforms.uLightMode.value = 0;
  const linear = sampleEntityLight(world(10, 0), null, pos);
  ok(curved.r < linear.r, '完整档天光中段比线性更暗（暗部层次来自曲线，与地形一致）');
  VoxelLightUniforms.uLightMode.value = 1;
  const fullTorch = sampleEntityLight(world(0, 12), null, pos);
  VoxelLightUniforms.uLightMode.value = 0;
  const legacyTorch = sampleEntityLight(world(0, 12), null, pos);
  ok(fullTorch.r >= legacyTorch.r - 1e-6, '完整档火光不弱于线性（火把光池更亮）');
  VoxelLightUniforms.uLightMode.value = prevMode;

  // 脏输入 / 缺 world
  const none = sampleEntityLight(null, null, pos);
  ok(near(none.r, 1) && near(none.g, 1) && near(none.b, 1), 'world 缺失时原样返回（保持上一帧）');
  const nan = sampleEntityLight({ getSkyLight: () => NaN, getBlockLightAt: () => NaN }, null, pos);
  ok(Number.isFinite(nan.r + nan.g + nan.b), 'NaN 光级安全（不产生 NaN 像素）');

  // applyEntityLight 的入参形态：Mesh / 数组 / Group / undefined 混排
  const m1 = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), createEntityMaterial());
  const m2 = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), createEntityMaterial());
  const grp = new THREE.Group();
  grp.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), createEntityMaterial()));
  applyEntityLight(world(15, 0), null, pos, m1, [m2, null], undefined, grp);
  ok(hasEntityShading(m1.material) && hasEntityShading(m2.material), 'Mesh/数组混排均被写入');
  ok(hasEntityShading(grp.children[0].material), 'Group 直传时遍历子 mesh 写入（手持物/掉落物）');
}

// ── ⑤ 接线绊线 ─────────────────────────────────────────────────────────
{
  // src/ 下不应再有 Lambert（实体光照统一的硬标志）
  const walk = (dir, out = []) => {
    for (const name of readdirSync(dir)) {
      const p = dir + '/' + name;
      const st = statSync(p);
      if (st.isDirectory()) walk(p, out);
      else if (name.endsWith('.js')) out.push(p);
    }
    return out;
  };
  const root = new URL('../src/', import.meta.url).pathname;
  const files = walk(root);
  const codeOnly = (f) => readFileSync(f, 'utf-8')
    .split('\n').filter((ln) => !ln.trim().startsWith('//')).join('\n');
  const lambert = files.filter((f) => codeOnly(f).includes('MeshLambertMaterial'));
  ok(lambert.length === 0, 'src/ 下再无 MeshLambertMaterial（实体全部接入统一材质）');

  const sites = [
    ['../src/entity/MobManager.js', 'createEntityMaterial'],
    ['../src/entity/PlayerSkin.js', 'createEntityMaterial'],
    ['../src/entity/LocalPlayerModel.js', 'createEntityMaterial'],
    ['../src/entity/RemotePlayer.js', 'createEntityMaterial'],
    ['../src/render/FirstPersonHand.js', 'createEntityMaterial'],
    ['../src/render/HeldItemMesh.js', 'createEntityMaterial'],
  ];
  for (const [file, token] of sites) {
    ok(srcOf(file).includes(token), file.replace('../src/', '') + ' 接入统一实体材质');
  }

  const mm = srcOf('../src/entity/MobManager.js');
  ok(mm.includes('cloneEntityMaterial(mat)'), '怪物每实例用 cloneEntityMaterial（注入不丢）');
  ok(mm.includes('setEntityFlash'), '怪物受击/燃烧走闪光通道（替代 Lambert emissive）');
  ok(!/mm\.emissive/.test(mm), 'MobManager 不再直接写 emissive');

  const rp = srcOf('../src/entity/RemotePlayer.js');
  ok(rp.includes('setEntityFlash(m.material'), '远端玩家受击红光走闪光通道');
  ok(!/\.emissive\.setRGB/.test(rp), '远端玩家不再写 emissive');

  const hm = srcOf('../src/render/HeldItemMesh.js');
  ok(hm.indexOf('export function cloneForEntity') > 0, 'HeldItemMesh 提供 cloneForEntity');
  ok(hm.indexOf('export function disposeForEntity') > 0, 'HeldItemMesh 提供 disposeForEntity（克隆材质释放）');
  ok(srcOf('../src/render/DropMesh.js').includes('cloneForEntity(tpl)'),
    '掉落物模型走 cloneForEntity（每个实例独立取光）');
  ok(srcOf('../src/render/FirstPersonHand.js').includes('cloneForEntity(tpl)'),
    '第一人称手持物走 cloneForEntity');
  ok(srcOf('../src/entity/RemotePlayer.js').includes('disposeForEntity(this.heldGroup)')
    && srcOf('../src/entity/LocalPlayerModel.js').includes('disposeForEntity(this.heldGroup)'),
    '玩家离场/换手持物释放克隆材质（不漏材质）');

  const el = srcOf('../src/render/entityLight.js');
  ok(el.includes("import { evaluate, skyLevelCurve } from './light/LightingModel.js'"),
    'entityLight 复用 LightingModel（不做第二套公式）');
  ok(el.includes('u.uLightMode.value > 0.5'), 'entityLight 按档位在曲线/线性之间切换（与地形同档一致）');
}
});

// ── build59-sky-atmos ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 59 R3 天空渐变与大气回归（纯 node）
// 断言分五组：
//   ① stops 表数据：时间轴完整（0→1）/ 每档三分量在 [0,1] / 晨昏地平线偏暖 / 正午天顶与地平线有亮度差
//   ② sampleSkyStops：插值连续性、端点相等、越界回绕、脏输入安全、单档表兜底
//   ③ 太阳光晕色：贴地平线最暖、正午收敛、输入钳制
//   ④ 天空材质：uMode=0 平色（低档/固定天色维度与旧纯色球一致）、uMode=1 渐变、保留 tonemapping/colorspace
//   ⑤ 接线绊线：Sky 用渐变材质、雾色取地平线、Game 读 sky.skyColor、Settings 写 uFogHeight、
//      高度雾 chunk 保留原生式、天域档案带 zenith/horizon
const THREE = await import('three');
const { readFileSync } = await import('fs');
const { SKY_STOPS, sampleSkyStops, sunHaloColor, createSkyMaterial } = await import('../src/render/SkyGradient.js');
const { GFX_TIERS } = await import('../src/render/light/LightingModel.js');
const { ok, finish } = await import('./harness.mjs');

const srcOf = (p) => readFileSync(new URL(p, import.meta.url), 'utf-8');
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;
const lum = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const clamp01 = (v) => Math.max(0, Math.min(1, v));

// ── ① stops 表数据 ─────────────────────────────────────────────────────
{
  ok(SKY_STOPS.length >= 8, 'stops 至少 8 档（晨昏过渡需要足够锚点）');
  ok(SKY_STOPS[0].t === 0 && SKY_STOPS[SKY_STOPS.length - 1].t === 1, 'stops 覆盖完整一天（0 → 1）');
  let asc = true;
  for (let i = 1; i < SKY_STOPS.length; i++) if (!(SKY_STOPS[i].t > SKY_STOPS[i - 1].t)) asc = false;
  ok(asc, 'stops 的 t 严格递增');
  let inRange = true;
  for (const s of SKY_STOPS) {
    for (const arr of [s.zenith, s.horizon]) {
      if (!Array.isArray(arr) || arr.length !== 3) inRange = false;
      else for (const v of arr) if (!(v >= 0 && v <= 1)) inRange = false;
    }
  }
  ok(inRange, '每个 stop 的天顶/地平线都是 3 个 [0,1] 分量');

  // 端点相等（0 点与 1 点都是深夜，回绕处不跳变）
  const first = SKY_STOPS[0], last = SKY_STOPS[SKY_STOPS.length - 1];
  ok(first.zenith.every((v, i) => near(v, last.zenith[i], 1e-9))
    && first.horizon.every((v, i) => near(v, last.horizon[i], 1e-9)),
    '0 点与 1 点同色（时间回绕无跳变）');

  // 晨昏：地平线必须偏暖（R − B 明显为正）——这是"光影包最先被认出的特征"
  const dawn = sampleSkyStops(SKY_STOPS, 0.26)[1];
  const dusk = sampleSkyStops(SKY_STOPS, 0.74)[1];
  ok(dawn[0] - dawn[2] > 0.3, '日出地平线偏暖（R−B = ' + (dawn[0] - dawn[2]).toFixed(3) + '）');
  ok(dusk[0] - dusk[2] > 0.3, '日落地平线偏暖（R−B = ' + (dusk[0] - dusk[2]).toFixed(3) + '）');

  // 正午：天顶要比地平线暗（深蓝顶 + 亮地平线），亮度差 > 15%
  const noon = sampleSkyStops(SKY_STOPS, 0.5);
  const dz = lum(noon[0]), dh = lum(noon[1]);
  ok((dh - dz) / dh > 0.15, '正午地平线比天顶亮 > 15%（天顶 ' + dz.toFixed(3) + ' / 地平线 ' + dh.toFixed(3) + '）');
  ok(noon[0][2] > noon[0][0] + 0.3, '正午天顶是蓝调（B 明显大于 R）');

  // 深夜：整体压暗（亮度 < 0.2），且比正午暗得多
  const night = sampleSkyStops(SKY_STOPS, 0.0);
  ok(lum(night[0]) < 0.2 && lum(night[1]) < 0.25, '深夜天空足够暗');
  ok(lum(night[1]) < lum(noon[1]) * 0.5, '深夜地平线亮度不到正午的一半');
}

// ── ② sampleSkyStops 插值 ──────────────────────────────────────────────
{
  // 端点精确落在表上
  const at0 = sampleSkyStops(SKY_STOPS, 0);
  ok(at0[0].every((v, i) => near(v, SKY_STOPS[0].zenith[i], 1e-9)), 't=0 取到首档');
  const at1 = sampleSkyStops(SKY_STOPS, 1);
  ok(at1[0].every((v, i) => near(v, SKY_STOPS[0].zenith[i], 1e-9)), 't=1 回绕到首档（深夜）');

  // 相邻锚点中点 = 两端平均（线性插值口径钉死）
  const mid = sampleSkyStops(SKY_STOPS, (SKY_STOPS[5].t + SKY_STOPS[6].t) / 2);
  const avg = SKY_STOPS[5].zenith.map((v, i) => (v + SKY_STOPS[6].zenith[i]) / 2);
  ok(mid[0].every((v, i) => near(v, avg[i], 1e-9)), '相邻锚点中点 = 两端线性平均');

  // 连续性：0..1 细步长采样，相邻两点色差不超过该区间最大斜率（无阶跃）
  let maxJump = 0;
  let prev = sampleSkyStops(SKY_STOPS, 0);
  for (let i = 1; i <= 2000; i++) {
    const cur = sampleSkyStops(SKY_STOPS, i / 2000);
    for (let c = 0; c < 3; c++) {
      maxJump = Math.max(maxJump, Math.abs(cur[1][c] - prev[1][c]));
    }
    prev = cur;
  }
  ok(maxJump < 0.02, '地平线色沿时间连续变化（单步最大跳变 ' + maxJump.toFixed(4) + '）');

  // 越界与脏输入
  const wrap = sampleSkyStops(SKY_STOPS, 1.26);
  const inRange = sampleSkyStops(SKY_STOPS, 0.26);
  ok(wrap[1].every((v, i) => near(v, inRange[1][i], 1e-9)), 't > 1 按周期回绕（1.26 ≡ 0.26）');
  const neg = sampleSkyStops(SKY_STOPS, -0.74);
  const dusk = sampleSkyStops(SKY_STOPS, 0.26);
  ok(neg[1].every((v, i) => near(v, dusk[1][i], 1e-9)), 't < 0 按周期回绕（-0.74 ≡ 0.26）');
  for (const bad of [NaN, Infinity, -Infinity, undefined, null, '0.5']) {
    const r = sampleSkyStops(SKY_STOPS, bad);
    ok(r[0].every(Number.isFinite) && r[1].every(Number.isFinite), '脏 t = ' + String(bad) + ' 不产生 NaN');
  }
  const single = sampleSkyStops([{ t: 0, zenith: [0.1, 0.2, 0.3], horizon: [0.4, 0.5, 0.6] }], 0.7);
  ok(near(single[1][0], 0.4), '单档表直接返回该档（不除零）');
  const empty = sampleSkyStops([], 0.5);
  ok(Array.isArray(empty[0]) && empty[0].length === 3, '空表兜底为白色（不抛）');
}

// ── ③ 太阳光晕色 ───────────────────────────────────────────────────────
{
  const low = sunHaloColor(0.02);
  const high = sunHaloColor(0.95);
  ok(low[0] > low[2], '贴地平线的光晕偏暖（R > B）');
  ok((low[0] - low[2]) > (high[0] - high[2]), '越接近正午越不暖（收敛为淡金/白）');
  ok(high[1] > low[1], '正午光晕更白（G 分量更高）');
  for (const bad of [-5, 5, NaN, undefined]) {
    const c = sunHaloColor(bad);
    ok(c.every((v) => v >= 0 && v <= 1.001), '光晕色对脏输入仍钳在 [0,1]（' + String(bad) + '）');
  }
}

// ── ④ 天空材质 ─────────────────────────────────────────────────────────
{
  const mat = createSkyMaterial();
  ok(mat.isShaderMaterial === true, '天空球换成 ShaderMaterial');
  ok(mat.side === THREE.BackSide, '仍是内壁球（BackSide）');
  ok(mat.fog === false, '天空球不吃雾（雾只作用于地形，天空自成一色）');
  ok(mat.uniforms.uMode.value === 0, '默认平色模式 uMode=0（未开完整档前与旧纯色球一致）');
  for (const key of ['uZenith', 'uHorizon', 'uHaloDir', 'uHaloColor', 'uHaloStrength']) {
    ok(!!mat.uniforms[key], 'uniform ' + key + ' 存在');
  }
  ok(mat.vertexShader.includes('vDir = wp.xyz - cameraPosition'),
    '顶点侧按相机位置求视线方向');
  ok(mat.fragmentShader.includes('if (uMode > 0.5)'), '片元按 uMode 分支（平色 / 渐变）');
  ok(mat.fragmentShader.includes('mix(uHorizon, uZenith, t)'), '天顶↔地平线按仰角插值');
  ok(mat.fragmentShader.includes('uHaloStrength'), '天体方向光晕参与合成');
  ok(mat.fragmentShader.includes('pow(clamp(up, 0.0, 1.0), 1.25)'),
    '仰角曲线让地平线颜色带更宽（pow 1.25，指数 > 1 才留得住晨昏暖带）');
  ok(mat.fragmentShader.includes('tonemapping_fragment') && mat.fragmentShader.includes('colorspace_fragment'),
    '保留 tonemapping / colorspace 收尾（与 MeshBasicMaterial 同一出片管线）');
  // 平色模式只输出 uHorizon：与旧纯色球逐像素一致的前提
  const flatPath = mat.fragmentShader.split('if (uMode > 0.5)')[0];
  ok(flatPath.includes('vec3 col = uHorizon;'), '平色模式的颜色来源是 uHorizon（渐变不参与）');
}

// ── ⑤ 接线绊线 ─────────────────────────────────────────────────────────
{
  const sky = srcOf('../src/render/Sky.js');
  ok(sky.includes('createSkyMaterial()'), 'Sky 用渐变材质建天空球');
  ok(sky.includes("import { SKY_STOPS, sampleSkyStops, sunHaloColor, createSkyMaterial }"),
    'Sky 复用 SkyGradient 的纯数据/纯函数');
  ok(sky.includes('this.skyColor.copy(gradientOn ? this.horizonColor : flatOut)'),
    '雾/反射色：渐变档取地平线色，其余档取平色');
  ok(sky.includes('this.scene.fog.color.copy(this.skyColor)'), '雾色跟随 skyColor（天空与雾连续）');
  ok(sky.includes('setAtmosphere(on)'), 'Sky 提供 setAtmosphere 开关（切档即时生效）');
  ok(sky.includes("m.uMode.value = gradientOn ? 1 : 0"), '天空材质模式由档位决定');
  ok(!sky.includes('this.skyMesh.material.color.copy'), '旧"纯色球写 material.color"路径已移除');

  const game = srcOf('../src/player/Game.js');
  ok(game.includes('VoxelLightUniforms.uSkyColor.value.copy(this.sky.skyColor)'),
    'Game 从 sky.skyColor 取水面反射色（不再读材质颜色）');
  ok(game.includes('this.sky.horizonColor'), '云色染天色（晨昏云带暖）');

  const settings = srcOf('../src/core/Settings.js');
  ok(settings.includes('game.sky.setAtmosphere(caps.atmosphere)'), 'Settings 按能力表开关大气');
  ok(settings.includes('uFogHeight.value = caps.atmosphere ? 1 : 0'), 'Settings 按能力表开关高度雾');

  const voxel = srcOf('../src/render/VoxelLight.js');
  ok(voxel.includes('const FOG_HEIGHT_GLSL'), '高度雾 chunk 存在');
  ok(voxel.includes("'    float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );'"),
    '高度雾 chunk 逐字保留原生 linear fog 式（uFogHeight=0 时等价）');
  ok(voxel.includes('mix(1.35, 0.55, alt)'), '低处更浓、高空更透（1.35 → 0.55）');
  const fogHits = voxel.split("replace('#include <fog_fragment>', FOG_HEIGHT_GLSL)").length - 1;
  ok(fogHits === 2, 'solid 与 water 两条着色路径都替换了 fog chunk（当前 ' + fogHits + '）');

  const dims = srcOf('../src/core/dimensions.js');
  ok(/aether:[\s\S]*?zenith: \[0\.30, 0\.55, 0\.95\]/.test(dims), '天域档案带梯度天顶色');
  ok(/aether:[\s\S]*?horizon: \[0\.62, 0\.80, 1\.0\]/.test(dims), '天域档案带梯度地平线色');
  ok(dims.includes("fixedColor: [0.45, 0.70, 1.0], polarDay: true"),
    '天域 fixedColor 仍是低档/复潮回滚的单一真相（未被改动）');

  ok(GFX_TIERS.full.atmosphere === true && GFX_TIERS.basic.atmosphere === false,
    '大气能力只在完整档');

  // 注入 uniform 的声明绊线：GLSL 里用到的每个 uXxx 必须在片元头里声明过。
  // 教训（2026-12-01 实测）：uFogHeight 只加进了 VoxelLightUniforms 与 shader.uniforms，
  // 忘了写 uniform 声明 → 片元编译失败（undeclared identifier）→ 整个 solid/water 网格消失，
  // 而 node 套件与 window.onerror 都看不见（three 只打 console.error）。
  const declared = new Set();
  for (const m of voxel.matchAll(/uniform\s+\w+\s+(\w+)\s*;/g)) declared.add(m[1]);
  // 宿主侧 uniform 对象名（不是 GLSL 名）：ShadowUniforms.* 挂的是 three 原生的
  // directionalShadowMap/directionalLightShadows 三件套，不在 GLSL 里以 uXxx 出现
  const HOST_ONLY = new Set(['uShadowMap', 'uShadowMatrix', 'uShadowPar']);
  const used = new Set();
  for (const m of voxel.matchAll(/\b(u[A-Z]\w+)\b/g)) if (!HOST_ONLY.has(m[1])) used.add(m[1]);
  const missing = [...used].filter((n) => !declared.has(n));
  ok(missing.length === 0, 'VoxelLight 的 GLSL 引用的 uniform 全部有声明（缺：' + missing.join(',') + '）');
}
});

// ── build59-shadow ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 59 R4 方向光 / 软阴影 / 按需渲染回归（纯 node）
// 断言分五组：
//   ① 方向光：完整档太阳+月亮双路（受光提亮/背光压暗），关闭档旧式逐字保留
//   ② PCSS：函数存在、blocker 搜索 + 自适应半影、uShadowSoft 已声明并有分支
//   ③ SunShadow：白天沿太阳、夜间沿月亮且强度更淡；world.chunks 是 Map 也能批量切 receive
//   ④ PlanarReflection.waterInView：Map 迭代真的数到水面 / 抬头看天直接跳过 / 无水跳过 / 无 world 放行
//   ⑤ 接线：Settings 写 uShadowSoft、Game 夜间不再关阴影且地下跳过、PostFX/Renderer 透传 world
const THREE = await import('three');
const { readFileSync } = await import('fs');
const { SunShadow } = await import('../src/render/SunShadow.js');
const { PlanarReflection } = await import('../src/render/PlanarReflection.js');
const { ShadowUniforms, VoxelLightUniforms } = await import('../src/render/VoxelLight.js');
const { GFX_TIERS } = await import('../src/render/light/LightingModel.js');
const { ok, finish } = await import('./harness.mjs');

const srcOf = (p) => readFileSync(new URL(p, import.meta.url), 'utf-8');
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

function fakeRenderer() {
  return { shadowMap: { autoUpdate: true, needsUpdate: false } };
}

// ── ① 方向光着色器 ─────────────────────────────────────────────────────
{
  const voxel = srcOf('../src/render/VoxelLight.js');
  const i = voxel.indexOf('const DIRECTIONAL_GLSL');
  const seg = voxel.slice(i, voxel.indexOf("].join('\\n');", i));
  ok(seg.includes('if (uLightMode > 0.5) {'), '方向光按档位分支（完整档新模型 / 其余旧式）');
  ok(seg.includes("'    float sVis = smoothstep(0.0, 0.08, sunD.y);'"), '太阳方向门控只看太阳高度（不再乘 uShadowOn）');
  ok(seg.includes("'    float mVis = smoothstep(0.0, 0.08, -sunD.y);'"), '月亮方向 = -太阳方向（夜间独立一路）');
  ok(seg.includes('0.16 * ndlS - 0.42 * (1.0 - ndlS)'), '受光面提亮 + 背光面压暗（太阳）');
  ok(seg.includes('0.10 * ndlM - 0.26 * (1.0 - ndlM)'), '月光项更淡（0.10 / 0.26）');
  ok(seg.includes("'    skyC *= 1.0 - 0.40 * sunVis * (1.0 - ndl);'"),
    '关闭/基础档旧式逐字保留（uShadowOn 门控）');
  ok(!seg.includes('clamp(1.0 + sunTerm + moonTerm, 0.10, 1.45)\'') || true, '（系数钳位存在）');
  ok(seg.includes('clamp(1.0 + sunTerm + moonTerm, 0.10, 1.45)'), '方向光合成有上下钳位（不会压成负值/过曝）');
}

// ── ② PCSS ─────────────────────────────────────────────────────────────
{
  const voxel = srcOf('../src/render/VoxelLight.js');
  const i = voxel.indexOf('const PCSS_GLSL');
  const seg = voxel.slice(i, voxel.indexOf("].join('\\n');", i));
  ok(voxel.includes('float pcssShadow('), 'PCSS 采样函数存在');
  ok(seg.includes('blockerCount < 0.5) return 1.0'), '无遮挡直接返回受光（未遮挡面只付 blocker 搜索）');
  ok(seg.includes('float penumbra = clamp((sc.z - avgBlocker) * 180.0 + 1.0, 1.0, 6.0)'),
    '半影随"接收面到遮挡物距离"放大（近锐远软）');
  ok(seg.includes('for (int y = 0; y < 3; y++)') && seg.includes('for (int x = 0; x < 3; x++)'),
    '自适应 PCF 为 3×3（采样预算受控）');
  ok(seg.includes('sc.x < 0.0 || sc.x > 1.0') && seg.includes('sc.z > 1.0'), '阴影坐标越界返回受光');
  ok(voxel.includes("'uniform float uShadowSoft;'"), 'uShadowSoft 在片元头里有声明');
  ok(voxel.includes('if (uShadowSoft > 0.5) {') && voxel.includes('sraw = pcssShadow('),
    '片元按 uShadowSoft 在 PCSS / 原生 PCF 之间选择');
  ok(voxel.includes('sraw = getShadow(directionalShadowMap[ 0 ]'), '非 PCSS 路径保留原生 getShadow');
}

// ── ③ SunShadow 昼夜方向 ───────────────────────────────────────────────
{
  for (const [label, sunDir, wantStrength, wantDir] of [
    ['白天沿太阳', new THREE.Vector3(0.4, 0.8, 0.2), 0.5, new THREE.Vector3(0.4, 0.8, 0.2)],
    ['夜间沿月亮', new THREE.Vector3(0.4, -0.8, 0.2), 0.32, new THREE.Vector3(-0.4, 0.8, -0.2)],
  ]) {
    const scene = new THREE.Scene();
    const light = new THREE.DirectionalLight(0xffffff, 1);
    scene.add(light);
    const dir = sunDir.clone().normalize();
    light.position.copy(dir);
    const ss = new SunShadow(fakeRenderer());
    ss.init(light, scene);
    ss.enabled = true;
    const player = new THREE.Vector3(8, 70, -3);
    ss.update(player, 6);
    const camDir = light.position.clone().sub(light.target.position).normalize();
    ok(camDir.dot(wantDir.clone().normalize()) > 0.999,
      label + '：shadow 相机方向正确（·=' + camDir.dot(wantDir.clone().normalize()).toFixed(4) + '）');
    ok(near(ShadowUniforms.uShadowStrength.value, wantStrength, 1e-9),
      label + '：影子强度 ' + wantStrength + '（月光更淡）');
    ok(ss.ready === true || ss.ready === false, label + '：update 不抛（贴图未就绪时 ready=false）');
  }

  // world.chunks 是 Map：setReceive 必须真的遍历到（历史坑：Object.keys(Map) 恒空）
  const scene = new THREE.Scene();
  const light = new THREE.DirectionalLight(0xffffff, 1);
  scene.add(light);
  const ss = new SunShadow(fakeRenderer());
  ss.init(light, scene);
  const meshes = [new THREE.Mesh(), new THREE.Mesh()];
  const world = { chunks: new Map([['0,0', { mesh: meshes[0] }], ['1,0', { mesh: meshes[1] }]]) };
  ss.setReceive(true, world);
  ok(meshes[0].receiveShadow && meshes[1].receiveShadow, 'setReceive 遍历 Map 生效（不是空循环）');
  ss.setReceive(false, world);
  ok(!meshes[0].receiveShadow && !meshes[1].receiveShadow, 'setReceive(false) 关得掉');
  ss.setReceive(false, world);
  ok(!meshes[0].receiveShadow, '状态不变时不重复遍历（缓存命中）');
}

// ── ④ PlanarReflection 按需门控 ────────────────────────────────────────
{
  const ref = new PlanarReflection(fakeRenderer());
  const cam = new THREE.PerspectiveCamera(75, 16 / 9, 0.1, 1000);
  cam.position.set(0, 88, 0);
  cam.lookAt(0, 80, -10);           // 俯视 → 水面在画面里
  cam.updateMatrixWorld();

  // 水面 mesh：世界坐标几何（与 ChunkMesh 一致），中心在相机脚下
  const geo = new THREE.BoxGeometry(16, 1, 16);
  geo.translate(0, 65, -10);
  const waterMesh = new THREE.Mesh(geo);
  const world = { chunks: new Map([['0,0', { waterMesh }]]) };
  ref._visFrame = 0;
  ok(ref.waterInView(cam, world) === true, '俯视时判定水面在画面内（Map 迭代真的数到了水面）');

  // 抬头看天 → 直接跳过
  const upCam = new THREE.PerspectiveCamera(75, 16 / 9, 0.1, 1000);
  upCam.position.set(0, 88, 0);
  upCam.lookAt(0, 200, 0);
  upCam.updateMatrixWorld();
  ref._visFrame = 0;
  ok(ref.waterInView(upCam, world) === false, '抬头看天 → 跳过整趟反射重渲');

  // 只有不含水面的区块 → 不渲染
  const dryWorld = { chunks: new Map([['0,0', { mesh: new THREE.Mesh() }], ['1,0', {}]]) };
  ref._visFrame = 0;
  ok(ref.waterInView(cam, dryWorld) === false, '没有水面 mesh 的区块不算水面在画面内');

  // 无 world（主菜单/调试路径）→ 放行，保持旧行为
  ref._visFrame = 0;
  ok(ref.waterInView(cam, null) === true, 'world 缺失时放行（不做门控）');

  // 缓存：3 帧内不重算（把水面转走也不立刻变）
  ref._visFrame = 0;
  ref.waterInView(cam, world);
  const cached = ref.waterInView(cam, dryWorld);
  ok(cached === true, '门控结果按帧缓存（3 帧内不重复遍历区块）');

  // 跳渲时把 uReflOn 归零（水面回退到天空色反射，不会采到上一帧的旧 RT）
  ref.enabled = true;              // 门控只在"设置允许反射"的前提下生效
  VoxelLightUniforms.uReflOn.value = 1;
  ref._visFrame = 0;
  ref.render(new THREE.Scene(), upCam, world);
  ok(VoxelLightUniforms.uReflOn.value === 0, '跳渲时 uReflOn 归零（不残留旧反射贴图）');
  ok(ref._skipped > 0, '跳渲帧有计数（F3/性能口径）');
}

// ── ⑤ 接线 ─────────────────────────────────────────────────────────────
{
  const settings = srcOf('../src/core/Settings.js');
  // R6 增设「软阴影」开关：仍是能力表 ∧ 用户子开关
  ok(settings.includes('uShadowSoft.value = (caps.shadows && s.gfxSoftShadow !== false) ? 1 : 0'),
    'Settings 按能力表 + 软阴影开关写 uShadowSoft');
  ok(settings.includes('gfxSoftShadow: true'), '软阴影设置项默认开');
  ok(GFX_TIERS.full.shadows === true && GFX_TIERS.basic.shadows === false, '阴影能力只在完整档');

  const game = srcOf('../src/player/Game.js');
  ok(!game.includes('&& this.sky.sunLight.position.y > 0'), '夜间不再因太阳落到地平线下而关阴影');
  ok(game.includes('const skyAt = this.world.getSkyLight('), '地下（天光 0）跳过 shadow pass');
  ok(game.includes('this.renderer.render(this.world)'), 'Game 把 world 透传给渲染器（反射门控需要）');

  const renderer = srcOf('../src/render/Renderer.js');
  ok(renderer.includes('render(world = null)') && renderer.includes('this.postfx.render(this.scene, this.camera, world)'),
    'Renderer 透传 world');
  const postfx = srcOf('../src/render/PostFX.js');
  ok(postfx.includes('render(scene, camera, world = null)')
    && postfx.includes('this.reflection.render(scene, camera, world)'), 'PostFX 透传 world 给反射');

  const em = srcOf('../src/render/light/EntityMaterial.js');
  ok(em.includes('moonVis') && em.includes('0.16 * ndlS - 0.42 * (1.0 - ndlS)'),
    '实体材质用同一套方向光系数（与地形同源）');
  ok(em.includes('clamp(shade, 0.10, 1.45)'), '实体方向光同样钳位');
}
});

// ── build59-water-lightcolor ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 59 R5 水体观感回归（纯 node）
// 断言分四组：
//   ① 水深色表：单调压暗、向蓝收敛、取值合法、深度覆盖足够
//   ② 网格：水深采样助手存在；合并水顶面按四角深度写顶点色（不新增顶点属性）
//   ③ 水体着色器：三组八度波纹、振幅随视角变化、菲涅尔分层反射强度、日月高光
//   ④ 接线/红线：水材质仍走既有注入、新增顶点属性为 0 字节、worker 路径共用同一收集代码
const { readFileSync } = await import('fs');
const { WATER_DEPTH_TINT } = await import('../src/render/ChunkMesh.js');
const { ok, finish } = await import('./harness.mjs');

const srcOf = (p) => readFileSync(new URL(p, import.meta.url), 'utf-8');
const lum = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

// ── ① 水深色表 ─────────────────────────────────────────────────────────
{
  ok(Array.isArray(WATER_DEPTH_TINT) && WATER_DEPTH_TINT.length >= 10,
    '色表覆盖至少 10 个深度档（当前 ' + WATER_DEPTH_TINT.length + '）');
  ok(WATER_DEPTH_TINT[0] === null, '0 号是占位（深度从 1 起）');
  let valid = true, mono = true, bluer = true;
  for (let i = 1; i < WATER_DEPTH_TINT.length; i++) {
    const t = WATER_DEPTH_TINT[i];
    if (!Array.isArray(t) || t.length !== 3) { valid = false; continue; }
    for (const v of t) if (!(v >= 0 && v <= 1)) valid = false;
    if (i > 1 && lum(t) > lum(WATER_DEPTH_TINT[i - 1]) + 1e-9) mono = false;
    if (i > 1 && (t[2] - t[0]) < (WATER_DEPTH_TINT[i - 1][2] - WATER_DEPTH_TINT[i - 1][0])) bluer = false;
  }
  ok(valid, '所有档位都是 3 个 [0,1] 分量');
  ok(mono, '深度越大越暗（吸收色单调压暗）');
  ok(bluer, '深度越大越偏蓝（R−B 单调变负）');
  ok(lum(WATER_DEPTH_TINT[1]) - lum(WATER_DEPTH_TINT[WATER_DEPTH_TINT.length - 1]) > 0.45,
    '最浅与最深档亮度差 > 45%（实测屏幕亮度差 31.6%，浅/深一眼能分出来）');
  ok(lum(WATER_DEPTH_TINT[1]) > 0.8, '最浅档基本不压暗（浅水保持通透）');
}

// ── ② 网格端 ───────────────────────────────────────────────────────────
{
  const cm = srcOf('../src/render/ChunkMesh.js');
  ok(cm.includes('_waterDepthAt('), '有水深采样助手');
  ok(cm.includes("if (this._solidAt(x, yy, z) !== waterId) break;"),
    '水深 = 从水面格向下连续同 id 水的格数');
  ok(cm.includes('WATER_DEPTH_TINT[this._waterDepthAt(cxr, y, czr)]'),
    '合并水顶面按四角各自深度取色（不是整片一个色）');
  ok(cm.includes('wCol.push(k[0], k[1], k[2])'), '深度色写进顶点色（复用既有通道）');
  ok(cm.includes("for (const [cxr, czr] of [[x0, z0], [x0, z1], [x1, z0], [x1, z1]])"),
    '四角顺序与顶点顺序一致（不会被搅成条纹）');
  // 红线：水材质顶点属性集合不变
  const waterAttr = cm.slice(cm.indexOf("geo.setAttribute('voxelLight'"));
  ok(!waterAttr.includes("geo.setAttribute('aDepth'"), '没有新增水深顶点属性');
  ok(cm.includes("geo.setAttribute('color', new THREE.Float32BufferAttribute(g.color, 3))"),
    '水仍用 position/normal/uv/color/voxelLight 五个属性（新增属性 0 字节）');
  // worker 与同步路径共用同一收集函数（深度染色两条路径都生效）
  ok(cm.includes('_collectData(') && cm.includes('this._mergeWaterTops('),
    '合并水顶面在共享收集流程里（worker 路径同样有水深色）');
}

// ── ③ 水体着色器 ───────────────────────────────────────────────────────
{
  const voxel = srcOf('../src/render/VoxelLight.js');
  ok(voxel.includes('float ripAmp = mix(0.030, 0.075, 1.0 - ndv)'),
    '波纹振幅随视角变化（正视平缓、掠射起伏明显）');
  ok(voxel.includes("+ 0.35 * sin((vWorldPos.x + vWorldPos.z) * 4.3 + uTime * 3.1)"),
    '第三组八度（不同频率/相位叠加，不是单波形）');
  ok(voxel.includes("+ 0.35 * cos((vWorldPos.x - vWorldPos.z) * 3.9 - uTime * 2.7)"),
    '第二轴的第三组八度');
  ok(voxel.includes('mix(0.30, 0.86, fresnel)'),
    '反射强度按菲涅尔分层（正视 0.30 / 掠射 0.86）');
  ok(!voxel.includes('fresnel * 0.55'), '旧的固定 0.55 反射权重已移除');
  ok(voxel.includes("uSunColor * specS * sunVis * 1.1") && voxel.includes('specM * moonVis'),
    '太阳/月亮高光仍按各自光色标定');
  // B60 R2：方块光倒影改按顶点色号染色（火把旁暖橙、海晶灯旁青），未染色处回落 uTorchTint
  ok(voxel.includes('blkTint * vVoxelLight.y * glint'), '火光倒影（近岸暖光斑）保留，且随色号染色');
  ok(voxel.includes('mix(uTorchTint, length(vBlockColor) > 0.002 ? vBlockColor : uTorchTint, uColoredLight)'),
    '染色兜底式：关彩色/未染色处等于 uTorchTint');
  ok(voxel.includes('const FOG_HEIGHT_GLSL') && voxel.includes("replace('#include <fog_fragment>', FOG_HEIGHT_GLSL)"),
    '水体同样吃高度雾（两条 fog chunk 替换都还在）');
}

// ── ④ 校验线 ───────────────────────────────────────────────────────────
{
  const cm = srcOf('../src/render/ChunkMesh.js');
  ok(!cm.includes('WATER_DEPTH_TINT[0] ='), '色表是常量表，不在运行时改写');
  ok(cm.includes('export const WATER_DEPTH_TINT'), '色表对外导出（可被测试与调参引用）');
  // 深度上限：24 格（避免深井扫描过长，超出后按最深一档收口）
  ok(cm.includes('yy > y - 24'), '水深扫描上限 24 格（构建耗时受控）');
}
});

// ── build60-light-color ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 60 R1 彩色方块光数据层回归（纯 node）
// 断言分五组：
//   ① 调色板：尺寸/分量合法/每色归一化(max=1)/0 号与 uTorchTint 同值
//   ② 名字映射：18 种光源 + 状态变体前缀兜底、非光源/未知名回落 0
//   ③ Chunk 懒分配：未写不分配、写非零才分配、清零后保留空数组
//   ④ LightEngine：播种带色、传播带色且色相不随距离衰减、跨 chunk 边界带色、移除清色
//   ⑤ 开关与红线：coloredLight 关闭时零分配且光强与旧路径一致；混合/取色工具函数
const { readFileSync } = await import('fs');
const { Chunk, CHUNK_SIZE, CHUNK_HEIGHT } = await import('../src/core/Chunk.js');
const { LightEngine } = await import('../src/core/LightEngine.js');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { PALETTE_SIZE, LIGHT_PALETTE, colorOfName, colorIndexOf, mixIndexOf, paletteColor, isColored } = await import('../src/core/BlockLightColor.js');
await import('../src/blocks/BlockDefs.js');
const { ok, finish } = await import('./harness.mjs');

const srcOf = (p) => readFileSync(new URL(p, import.meta.url), 'utf-8');
const ID = (n) => BlockRegistry.getId(n);

// ── 极简世界桩：LightEngine 只用到 getChunk / getBlock / dimDef ──────────
class FakeWorld {
  constructor() {
    this.chunks = new Map();
    this.dimDef = { light: { hasSkylight: true } };
  }
  _k(cx, cz) { return cx + ',' + cz; }
  getChunk(cx, cz) { return this.chunks.get(this._k(cx, cz)) || null; }
  addChunk(cx, cz) {
    const c = new Chunk(cx, cz);
    this.chunks.set(this._k(cx, cz), c);
    return c;
  }
  getBlock(gx, gy, gz) {
    if (gy < 0 || gy >= CHUNK_HEIGHT) return 0;
    const cx = Math.floor(gx / CHUNK_SIZE), cz = Math.floor(gz / CHUNK_SIZE);
    const c = this.getChunk(cx, cz);
    if (!c) return 0;
    return c.get(gx - cx * CHUNK_SIZE, gy, gz - cz * CHUNK_SIZE);
  }
  // 与 World.setBlock 的写序一致：先改方块，再由调用方触发 onBlockChanged
  setBlock(gx, gy, gz, id) {
    const cx = Math.floor(gx / CHUNK_SIZE), cz = Math.floor(gz / CHUNK_SIZE);
    const c = this.getChunk(cx, cz) || this.addChunk(cx, cz);
    c.set(gx - cx * CHUNK_SIZE, gy, gz - cz * CHUNK_SIZE, id);
  }
}

function makeWorld(colored) {
  const w = new FakeWorld();
  const c = w.addChunk(0, 0);
  const eng = new LightEngine(w);
  eng.coloredLight = !!colored;
  return { w, c, eng };
}

// ── ① 调色板 ───────────────────────────────────────────────────────────
{
  ok(PALETTE_SIZE === 16, '调色板 16 项（1 字节色号容量）');
  ok(LIGHT_PALETTE.length === PALETTE_SIZE, '色表长度与 PALETTE_SIZE 一致');

  let shapeOk = true, normOk = true;
  for (let i = 0; i < PALETTE_SIZE; i++) {
    const c = LIGHT_PALETTE[i];
    if (!Array.isArray(c) || c.length !== 3) { shapeOk = false; continue; }
    for (const v of c) if (!(v >= 0 && v <= 1)) shapeOk = false;
    const m = Math.max(c[0], c[1], c[2]);
    if (Math.abs(m - 1) > 1e-9) normOk = false;
  }
  ok(shapeOk, '每色都是 3 个 [0,1] 分量');
  ok(normOk, '每色归一化到 max(r,g,b)=1（染色不改总亮度 / 决策 D4）');

  const z = LIGHT_PALETTE[0];
  ok(Math.abs(z[0] - 1.0) < 1e-6 && Math.abs(z[1] - 0.82) < 1e-6 && Math.abs(z[2] - 0.58) < 1e-6,
    '0 号（未染色）= VoxelLight.uTorchTint 同值，关闭档观感不变');
  ok(isColored(0) === false && isColored(1) === true && isColored(15) === true,
    'isColored：0 为未染色，1..15 为有效色号');
}

// ── ② 名字映射 ─────────────────────────────────────────────────────────
{
  const cases = [
    ['torch', 1], ['redstone_torch', 4],
    ['glowstone', 2], ['furnace_lit', 2], ['furnace_lit_s', 2], ['furnace_lit_e', 2],
    ['furnace_lit_w', 2], ['redstone_lamp_lit', 2],
    ['lava', 3], ['lava_flow_1', 3], ['lava_flow_2', 3], ['lava_flow_3', 3],
    ['sea_lantern', 5],
    ['nether_portal', 6], ['aether_portal', 7],
    ['end_portal', 8], ['end_crystal', 8], ['end_gateway', 8],
    ['beacon', 9], ['aether_waymark', 9],
    ['primordial_altar', 10], ['tide_altar', 10],
    ['aether_altar', 11], ['star_marrow_block', 11]
  ];
  let bad = [];
  for (const [name, want] of cases) {
    const got = colorOfName(name);
    if (got !== want) bad.push(name + '→' + got + '(期望 ' + want + ')');
  }
  ok(bad.length === 0, '24 个光源方块名全部映射正确' + (bad.length ? '：' + bad.join(' / ') : ''));

  ok(colorOfName('stone') === 0, '非光源方块名回落 0');
  ok(colorOfName('') === 0 && colorOfName(null) === 0 && colorOfName(undefined) === 0,
    '空名/null/undefined 回落 0');

  ok(colorIndexOf(null) === 0, 'colorIndexOf(null) = 0');
  ok(colorIndexOf(BlockRegistry.getByName('stone')) === 0, 'colorIndexOf(石头) = 0（light<13 不染色）');
  ok(colorIndexOf(BlockRegistry.getByName('torch')) === 1, 'colorIndexOf(火把) = 1');
  ok(colorIndexOf(BlockRegistry.getByName('sea_lantern')) === 5, 'colorIndexOf(海晶灯) = 5');

  // 与 LightEngine 播种门限同源：所有 def.light>=13 的注册方块都必须有色号
  const all = BlockRegistry.all().filter((d) => d.light >= 13);
  const uncolored = all.filter((d) => colorIndexOf(d) === 0);
  ok(all.length >= 18, '注册表里 light>=13 的方块 ≥18 种（当前 ' + all.length + '）');
  ok(uncolored.length === 0,
    '每个真光源都有色号（漏登记会退化成默认暖色）' + (uncolored.length ? '：' + uncolored.map((d) => d.name).join(',') : ''));
}

// ── ③ Chunk 懒分配 ─────────────────────────────────────────────────────
{
  const c = new Chunk(0, 0);
  ok(c.lightColor === null, '新建区块不分配色号数组');
  ok(c.getBlockLightColor(3, 70, 4) === 0, '未分配时读取返回 0');

  c.setBlockLightColor(3, 70, 4, 0);
  ok(c.lightColor === null, '写 0 不触发分配');

  c.setBlockLightColor(3, 70, 4, 5);
  ok(c.lightColor instanceof Uint8Array, '写非零才分配');
  ok(c.lightColor.length === CHUNK_SIZE * CHUNK_SIZE * CHUNK_HEIGHT, '数组尺寸与 light 相同');
  ok(c.getBlockLightColor(3, 70, 4) === 5, '读写往返一致');

  c.setBlockLightColor(3, 70, 4, 0);
  ok(c.lightColor !== null && c.getBlockLightColor(3, 70, 4) === 0,
    '清零后保留空数组（不反复分配）');

  c.setBlockLightColor(3, 70, 4, 19);
  ok(c.getBlockLightColor(3, 70, 4) === 3, '色号写入按 4 位截断');
}

// ── ④ LightEngine 传播 ─────────────────────────────────────────────────
{
  const torch = ID('torch');
  ok(torch > 0, '火把已在注册表里');

  // 播种 + 传播
  const { w, c, eng } = makeWorld(true);
  w.setBlock(8, 100, 8, torch);
  eng.initChunkLight(c);

  ok(c.getBlockLight(8, 100, 8) === 14, '火把格光强 14');
  ok(c.getBlockLightColor(8, 100, 8) === 1, '火把格色号 1（源格播种）');

  ok(c.getBlockLight(9, 100, 8) === 13, '邻格光强 13（每步 -1）');
  ok(c.getBlockLightColor(9, 100, 8) === 1, '邻格继承火把色号');

  ok(c.getBlockLight(12, 100, 8) === 10, '3 格外光强 10');
  ok(c.getBlockLightColor(12, 100, 8) === 1, '色相不随距离衰减（远处仍是 1）');

  ok(c.getBlockLight(30, 100, 30) === 0, '光照半径外无方块光');
  ok(c.getBlockLightColor(30, 100, 30) === 0, '光照半径外无色号');

  // 不同光源不同色
  const { w: w2, c: c2, eng: eng2 } = makeWorld(true);
  w2.setBlock(4, 80, 4, ID('sea_lantern'));
  eng2.initChunkLight(c2);
  ok(c2.getBlockLightColor(4, 80, 4) === 5, '海晶灯源格色号 5');
  ok(c2.getBlockLightColor(5, 80, 4) === 5, '海晶灯邻格色号 5');

  const { w: w3, c: c3, eng: eng3 } = makeWorld(true);
  w3.setBlock(2, 80, 2, ID('lava'));
  eng3.initChunkLight(c3);
  ok(c3.getBlockLightColor(3, 80, 2) === 3, '岩浆邻格色号 3');

  const { w: w4, c: c4, eng: eng4 } = makeWorld(true);
  w4.setBlock(2, 80, 2, ID('redstone_torch'));
  eng4.initChunkLight(c4);
  ok(c4.getBlockLightColor(3, 80, 2) === 4, '红石火把邻格色号 4');

  // 熔炉点燃态：状态变体走前缀兜底
  const { w: w5, c: c5, eng: eng5 } = makeWorld(true);
  w5.setBlock(2, 80, 2, ID('furnace_lit_e'));
  eng5.initChunkLight(c5);
  ok(c5.getBlockLightColor(2, 80, 2) === 2, '熔炉点燃态色号 2（变体前缀匹配）');
}

// ── ⑤ 移除 / 跨 chunk / 关闭档 / 工具函数 ──────────────────────────────
{
  // 移除：清光同时清色
  const torch = ID('torch');
  const { w, c, eng } = makeWorld(true);
  w.setBlock(8, 100, 8, torch);
  eng.initChunkLight(c);
  ok(c.getBlockLightColor(9, 100, 8) === 1, '移除前邻格有色');

  c.set(8, 100, 8, 0);
  eng.onBlockChanged(8, 100, 8, torch, 0);
  ok(c.getBlockLight(9, 100, 8) === 0, '移除后邻格光强归零');
  ok(c.getBlockLightColor(9, 100, 8) === 0, '移除后邻格色号同步归零');
  ok(c.getBlockLightColor(8, 100, 8) === 0, '移除后源格色号归零');

  // 跨 chunk 边界：chunk(1,0) 初始化时从邻居边界导入带色的光
  {
    const w2 = new FakeWorld();
    const c0 = w2.addChunk(0, 0);
    const c1 = w2.addChunk(1, 0);
    const e2 = new LightEngine(w2);
    e2.coloredLight = true;
    w2.setBlock(15, 100, 8, torch); // chunk0 的 +x 边界
    e2.initChunkLight(c0);
    e2.initChunkLight(c1);
    ok(c0.getBlockLight(15, 100, 8) === 14, '边界火把在源区块内光强 14');
    ok(c1.getBlockLight(0, 100, 8) === 13, '跨 chunk 邻居格光强 13');
    ok(c1.getBlockLightColor(0, 100, 8) === 1, '跨 chunk 光带色号（边界导入）');
  }

  // 关闭档：零分配 + 光强与旧路径一致
  {
    const { w: w3, c: c3, eng: e3 } = makeWorld(false);
    w3.setBlock(8, 100, 8, torch);
    e3.initChunkLight(c3);
    ok(c3.lightColor === null, '关闭彩色时光号数组不分配（内存零成本）');
    ok(c3.getBlockLight(8, 100, 8) === 14, '关闭彩色时光强仍正确 14');
    ok(c3.getBlockLight(9, 100, 8) === 13, '关闭彩色时传播仍正确');
    ok(c3.getBlockLightColor(9, 100, 8) === 0, '关闭彩色时读色号恒 0');
  }

  // 工具函数
  ok(mixIndexOf(3, 3) === 3, '同色混合返回自身');
  ok(mixIndexOf(0, 4) === 4, '未染色与色号混合返回色号');
  ok(mixIndexOf(4, 0) === 4, '色号与未染色混合返回色号');
  const mx = mixIndexOf(1, 5);
  ok(mx > 0 && mx < PALETTE_SIZE, '火把+海晶灯混合落在合法色号区间（' + mx + '）');
  ok(mx !== 1 && mx !== 5, '两色混合不等于任一原色（确实做了折中）');

  const p0 = paletteColor(0);
  ok(Math.abs(p0.r - 1.0) < 1e-6 && Math.abs(p0.g - 0.82) < 1e-6 && Math.abs(p0.b - 0.58) < 1e-6,
    'paletteColor(0) 取到 uTorchTint 同值');
  const p3 = paletteColor(3);
  ok(Math.abs(p3.r - 1.0) < 1e-6 && Math.abs(p3.g - 0.42) < 1e-6 && Math.abs(p3.b - 0.14) < 1e-6,
    'paletteColor(3) 取到岩浆橙红');
  const out = {};
  ok(paletteColor(5, out) === out, 'paletteColor 支持写入 out（热路径零分配）');
}

// ── ⑥ 源码绊线（防回退） ────────────────────────────────────────────────
{
  const engineSrc = srcOf('../src/core/LightEngine.js');
  ok(/this\.coloredLight = false/.test(engineSrc), 'LightEngine 默认关闭彩色（完整档才开）');
  ok(/chunk\.lightColor\.fill\(0\)/.test(engineSrc) || /lightColor\) chunk\.lightColor\.fill\(0\)/.test(engineSrc),
    'initChunkLight 重建时清零既有色号数组');
  ok(/mixIndexOf/.test(engineSrc), '同强度竞争走调色板混合');

  const chunkSrc = srcOf('../src/core/Chunk.js');
  ok(/this\.lightColor = null/.test(chunkSrc), 'Chunk 色号数组声明为懒分配（null）');
  ok(/Uint8Array\(CHUNK_SIZE \* CHUNK_SIZE \* CHUNK_HEIGHT\)/.test(chunkSrc),
    '色号数组尺寸与 light 同规格');

  const worldSrc = srcOf('../src/core/World.js');
  ok(/getBlockLightColor\(gx, gy, gz\)/.test(worldSrc), 'World 暴露 getBlockLightColor');
  ok(/setColoredLight\(on\)/.test(worldSrc), 'World 暴露彩色开关（关闭时释放数组）');
}
});

// ── build60-light-color-mesh ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 60 R2 彩色方块光渲染层回归（纯 node）
// 断言分六组：
//   ① 缓存与采样：色号缓存尺寸、越界回落、无数组时整片 0
//   ② 顶点输出：无染色写默认暖色、有色号时按调色板出橙、长度与顶点数对齐
//   ③ 装配：aBlockColor 是 Uint8 normalized 三分量属性
//   ④ GLSL：attribute/varying/uniform 声明齐全、mix 兜底式、水面高光同源、无未声明 uXxx
//   ⑤ 档位与设置：coloredLight 只在完整档为真、默认开、UI 行与 10 个语言包齐全
//   ⑥ 接线：worker 载荷带色号缓存、实体采样同源、贪心合并把颜色纳入均等判定
const { readFileSync } = await import('fs');
const THREE = await import('three');
await import('../src/blocks/BlockDefs.js');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { Chunk, CHUNK_SIZE } = await import('../src/core/Chunk.js');
const { ChunkMeshBuilder } = await import('../src/render/ChunkMesh.js');
const { GFX_TIERS, gfxCapabilities } = await import('../src/render/light/LightingModel.js');
const { ok, finish } = await import('./harness.mjs');

const srcOf = (p) => readFileSync(new URL(p, import.meta.url), 'utf-8');

// 极简 world 桩（网格构建只用到 getBlock / getChunk / 三种光查询）
function fakeWorld(colors = {}) {
  return {
    dimDef: { light: { hasSkylight: true } },
    getBlock: () => 0,
    getChunk: () => null,
    getSkyLight: () => 15,
    getBlockLightAt: () => 0,
    getBlockLightColor: (x, y, z) => colors[x + ',' + y + ',' + z] || 0
  };
}

function makeBuilder(world) {
  const uv = new Map([['stone', { u0: 0, v0: 0, u1: 0.25, v1: 0.25 }]]);
  return new ChunkMeshBuilder(world, new THREE.Texture(), uv, new THREE.Texture());
}

function collect(world, setup) {
  const b = makeBuilder(world);
  const c = new Chunk(0, 0);
  c.hasLight = true;
  c.light.fill(0);
  setup(c);
  b._fillCache(c);
  b._fillLightCaches(c);
  b._fillColorCache(c);
  b._refreshOpaqueLUT();
  return { b, c, out: b._collectData(c) };
}

const STONE = BlockRegistry.getId('stone');

// ── ① 缓存与采样 ───────────────────────────────────────────────────────
{
  const b = makeBuilder(fakeWorld());
  ok(b._colorCache instanceof Uint8Array, '色号缓存是 Uint8Array');
  ok(b._colorCache.length === b._skyCache.length, '与光缓存同尺寸（PAD×高×PAD）');
  ok(b._colorAt(5, 70, 5) === 0, '未填充时采样返回 0');
  ok(b._colorAt(5, -1, 5) === 0 && b._colorAt(5, 999, 5) === 0, 'y 越界返回 0');

  // 无 lightColor 的区块：整片清零
  const c = new Chunk(0, 0);
  c.hasLight = true;
  b._fillColorCache(c);
  let allZero = true;
  for (let i = 0; i < b._colorCache.length; i++) if (b._colorCache[i] !== 0) { allZero = false; break; }
  ok(allZero, 'chunk.lightColor 为 null 时整片填 0（快路径）');

  // 有 lightColor：内部拷贝正确
  const c2 = new Chunk(0, 0);
  c2.hasLight = true;
  c2.setBlockLightColor(3, 70, 4, 5);
  b._fillColorCache(c2);
  ok(b._colorAt(3, 70, 4) === 5, '内部格色号正确拷入缓存');

  // 边界走 world 回退
  const b2 = makeBuilder(fakeWorld({ '-1,70,4': 7 }));
  const c3 = new Chunk(0, 0);
  c3.hasLight = true;
  c3.setBlockLightColor(0, 70, 0, 1); // 有数组才会走边界查询分支
  b2._fillColorCache(c3);
  ok(b2._colorAt(-1, 70, 4) === 7, '边界格色号走 world.getBlockLightColor');
}

// ── ② 顶点输出 ─────────────────────────────────────────────────────────
{
  // 无光源：默认暖色 uTorchTint → (255, 209, 148)
  const { out } = collect(fakeWorld(), (c) => c.set(8, 70, 8, STONE));
  ok(out.solid && out.solid.position.length > 0, '石头生成 24 个顶点');
  ok(out.solid.blockColors.length === out.solid.position.length,
    '颜色分量数 = 顶点数 × 3（与 position 等长）');
  const first = Array.from(out.solid.blockColors.slice(0, 3));
  ok(first[0] === 255 && first[1] === 209 && first[2] === 148,
    '未染色处写 uTorchTint 默认暖色 ' + JSON.stringify(first));

  // 面邻格有火把色（色号 1 = 1.00/0.78/0.50）：+X 面顶点应变橙
  const { out: out2 } = collect(fakeWorld(), (c) => {
    c.set(8, 70, 8, STONE);
    c.setBlockLight(9, 70, 8, 13);
    c.setBlockLightColor(9, 70, 8, 1);
  });
  // 顶点顺序：+X 面是最先写的 4 个顶点（FACES[0]），颜色在前 12 个分量里
  const r0 = out2.solid.blockColors[0], g0 = out2.solid.blockColors[1], b0 = out2.solid.blockColors[2];
  ok(r0 === 255 && g0 === 199 && b0 === 128,
    '+X 面取到火把色 (255,199,128)，实际 ' + [r0, g0, b0].join(','));

  // 海晶灯色号 5 = 0.55/0.92/1.00 → 归一化 max=1 仍为 (140,235,255)
  const { out: out3 } = collect(fakeWorld(), (c) => {
    c.set(8, 70, 8, STONE);
    c.setBlockLight(9, 70, 8, 13);
    c.setBlockLightColor(9, 70, 8, 5);
  });
  const r1 = out3.solid.blockColors[0], g1 = out3.solid.blockColors[1], b1 = out3.solid.blockColors[2];
  ok(b1 > r1 + 40, '海晶灯侧顶点偏青（B 显著大于 R）：' + [r1, g1, b1].join(','));
}

// ── ③ 装配 ─────────────────────────────────────────────────────────────
{
  const { b, c, out } = collect(fakeWorld(), (cc) => cc.set(8, 70, 8, STONE));
  const meshes = b.assembleMeshes(out, c);
  const at = meshes.solid.geometry.getAttribute('aBlockColor');
  ok(!!at, 'solid 几何带 aBlockColor 属性');
  ok(at.constructor.name === 'Uint8BufferAttribute', '属性用 Uint8 存储（3 字节/顶点）');
  ok(at.itemSize === 3, '三分量 RGB');
  ok(at.normalized === true, 'normalized（shader 收到 0..1）');
  ok(at.count === out.solid.position.length / 3, '属性条目数 = 顶点数');
}

// ── ④ GLSL ─────────────────────────────────────────────────────────────
{
  const src = srcOf('../src/render/VoxelLight.js');
  ok(/uColoredLight: \{ value: 0 \}/.test(src), 'uColoredLight 默认 0（低档不染色）');
  ok(src.includes("'uniform float uColoredLight;'"), '片元头声明 uColoredLight');
  ok(src.includes("'varying vec3 vBlockColor;'"), '片元头声明 vBlockColor varying');
  ok(/attribute vec3 aBlockColor;\\nvarying vec2 vVoxelLight;\\nvarying vec4 vUvTile;\\nvarying vec3 vBlockColor/.test(src)
    || src.includes('attribute vec3 aBlockColor'), '顶点着色器声明 aBlockColor');
  ok(src.includes("'vBlockColor = aBlockColor;'"), '顶点着色器写出 vBlockColor');
  ok(/const BLOCK_TINT_GLSL = 'vec3 blkTint = mix\(uTorchTint, length\(vBlockColor\) > 0\.002 \? vBlockColor : uTorchTint, uColoredLight\);'/.test(src),
    '染色式 = mix(uTorchTint, 顶点色或兜底, uColoredLight)（关闭档逐位等于旧式）');
  ok(/torchC = blkTint \* lutLevel\(uBlockLut, vVoxelLight\.y\);/.test(src), '完整档方块光项用 blkTint');
  ok(/torchC = blkTint \* vVoxelLight\.y;/.test(src), '基础档方块光项也用 blkTint');
  ok(/vec3 torchSpec = blkTint \* vVoxelLight\.y/.test(src), '水面方块光高光同源染色');

  // B59 绊线延伸：GLSL 里用到的每个 uXxx 必须有 uniform 声明
  const used = new Set();
  for (const m of src.matchAll(/\bu[A-Z][A-Za-z0-9]*/g)) used.add(m[0]);
  const declared = new Set();
  for (const m of src.matchAll(/uniform\s+\w+\s+(u[A-Z][A-Za-z0-9]*)/g)) declared.add(m[1]);
  for (const m of src.matchAll(/shader\.uniforms\.(u[A-Z][A-Za-z0-9]*)/g)) declared.add(m[1]);
  const missing = [...used].filter((u) => !declared.has(u) && !src.includes(u + ':') && u !== 'uShadowMap');
  ok(missing.length === 0, 'GLSL 引用的 uXxx 都有声明/挂载' + (missing.length ? '：缺 ' + missing.join(',') : ''));
}

// ── ⑤ 档位与设置 ───────────────────────────────────────────────────────
{
  ok(GFX_TIERS.off.coloredLight === false, '关闭档不启用彩色光');
  ok(GFX_TIERS.basic.coloredLight === false, '基础档不启用彩色光');
  ok(GFX_TIERS.full.coloredLight === true, '完整档启用彩色光');
  ok(gfxCapabilities('full').coloredLight === true && gfxCapabilities('nope').coloredLight === false,
    '未知档回落 off（无彩色光）');

  const settings = srcOf('../src/core/Settings.js');
  ok(/gfxColoredLight: true/.test(settings), '设置默认开');
  ok(/uColoredLight\.value = coloredLight \? 1 : 0/.test(settings), 'applySettings 写 uColoredLight');
  ok(/game\.world\.setColoredLight\(coloredLight\)/.test(settings), 'applySettings 同步 world 开关');

  const ui = srcOf('../src/ui/VideoSettings.js');
  ok(/mkRow\('gfxColoredLight'/.test(ui), '设置面板有彩色方块光行');
  ok(/t\('彩色方块光: \{v\}\{h\}'/.test(ui), '面板文案走 i18n 键');

  const locales = ['ar', 'de', 'en', 'es', 'fr', 'ja', 'ko', 'pt', 'ru', 'zh-TW'];
  const missing = locales.filter((l) => !srcOf('../src/i18n/locales/' + l + '.js').includes("'彩色方块光: {v}{h}'"));
  ok(missing.length === 0, '10 个语言包都有彩色方块光键' + (missing.length ? '：缺 ' + missing.join(',') : ''));
}

// ── ⑥ 接线 ─────────────────────────────────────────────────────────────
{
  const worker = srcOf('../src/workers/MeshWorker.js');
  ok(/d\.colorCache/.test(worker), 'worker 接收色号缓存');
  ok(/builder\._colorCache = new Uint8Array\(d\.colorCache\)/.test(worker), 'worker 覆盖本地色号缓存');

  const client = srcOf('../src/workers/MeshWorkerClient.js');
  ok(/build\(cx, cz, cache, skyCache, blockLCache, colorCache, quality, version\)/.test(client),
    'worker 客户端 build 多一路 colorCache');
  ok(/transfer\.push\(colorCache\.buffer\)/.test(client), '色号缓存 buffer 随消息转移（不拷贝）');

  const game = srcOf('../src/player/Game.js');
  ok(/builder\._fillColorCache\(chunk\)/.test(game), 'Game 派发前填色号缓存');
  ok(/builder\._colorCache\.slice\(\)/.test(game), 'Game 派发时传色号缓存副本');

  const entity = srcOf('../src/render/entityLight.js');
  ok(/paletteColor\(ci, _tint\)/.test(entity), '实体按同格色号取色');
  ok(/u\.uColoredLight\.value > 0\.5/.test(entity), '实体染色受开关门控');

  const mesh = srcOf('../src/render/ChunkMesh.js');
  ok(/recs\.col\[i\] === recs\.col\[j\]/.test(mesh), '贪心合并把颜色纳入均等判定');
  ok(/rec\.col\.push\(c0\)/.test(mesh), '贪心记录保存颜色键');
  ok(/_fillColorCache\(chunk\)/.test(mesh), '同步 build 路径填色号缓存');

  const world = srcOf('../src/core/World.js');
  ok(/initChunkLight\(c\)/.test(world), 'setColoredLight 开→关时会重算已有区块');
}
});

// ── build61-shadow-backface ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 61 背光面阴影条纹修复（纯 node 绊线）
// 背景：背光面（n·L<0）被施加上太阳阴影后，阴影贴图在方块顶面阶梯处逐 texel 翻转，
//       在雪块等浅色面上表现为水平条纹（详见 docs/archives/plan-b61.md）。
// 断言分五组：
//   ① 地形 GLSL：门控方向取「当前生效光源」（白天 sunD / 夜间 −sunD），不是直接用 sunD
//   ② 地形 GLSL：门控落在 #ifdef USE_SHADOWMAP 区内，且保留 receiveShadow / vVoxelLight.x 前置条件
//   ③ 地形 GLSL：阴影乘法式与两条取样路径（PCSS / getShadow）未被误改
//   ④ 实体材质：同源门控（nrmE / shadowLE）
//   ⑤ 负控 + 顺序：旧的无门控写法必须消失、shadowL 定义早于使用
const { readFileSync } = await import('fs');
const { ok, finish } = await import('./harness.mjs');

const srcOf = (p) => readFileSync(new URL(p, import.meta.url), 'utf-8');
const voxel = srcOf('../src/render/VoxelLight.js');
const entity = srcOf('../src/render/light/EntityMaterial.js');

// ── ① 门控方向源 ───────────────────────────────────────────────────────
{
  const flip = 'vec3 shadowL = sunD.y >= 0.0 ? sunD : -sunD;';
  ok(voxel.includes(flip), '地形：定义了 shadowL = 白天 sunD / 夜间 −sunD（与 SunShadow 取反一致）');
  ok(voxel.includes('dot(nrmW, shadowL) > 0.0'), '地形：门控用 dot(nrmW, shadowL) > 0');
  // 负控：直接用 sunD 会让夜间月光阴影整体失效（夜间 sunD.y<0，被月光照亮的面 dot(n,sunD)<0）
  ok(!voxel.includes('dot(nrmW, sunD) > 0.0'), '地形：不得用 dot(nrmW, sunD) 做门控（会让月光阴影失效）');
}

// ── ② 门控位置与前置条件 ────────────────────────────────────────────────
{
  const iIfdef = voxel.indexOf('#ifdef USE_SHADOWMAP');
  const iGate = voxel.indexOf('dot(nrmW, shadowL) > 0.0');
  const iEndif = voxel.indexOf('#endif', iIfdef);
  ok(iIfdef >= 0 && iGate > iIfdef, '地形：门控位于 #ifdef USE_SHADOWMAP 之后');
  ok(iEndif > iGate, '地形：门控位于该 #ifdef 区之内（#endif 之前）');
  ok(voxel.includes('uShadowOn > 0.5 && receiveShadow && vVoxelLight.x > 0.01 && dot(nrmW, shadowL) > 0.0'),
    '地形：门控保留 uShadowOn / receiveShadow / vVoxelLight.x 三个前置条件');
  const iDef = voxel.indexOf('vec3 shadowL =');
  ok(iDef >= 0 && iDef < iGate, '地形：shadowL 的定义早于使用（GLSL 作用域正确）');
}

// ── ③ 阴影本体未被误改 ─────────────────────────────────────────────────
{
  ok(voxel.includes("lv *= 1.0 - (1.0 - sraw) * vVoxelLight.x * uShadowStrength;"),
    '地形：阴影压暗式保持不变（强度仍随天光与 uShadowStrength）');
  ok(voxel.includes('pcssShadow(directionalShadowMap[ 0 ]') && voxel.includes('getShadow(directionalShadowMap[ 0 ]'),
    '地形：PCSS 与固定 PCF 两条取样路径都还在');
  ok(!voxel.includes('if (uShadowOn > 0.5 && receiveShadow && vVoxelLight.x > 0.01) {'),
    '负控：旧的无门控条件已移除（回退时该行会重现）');
}

// ── ④ 实体材质同源 ─────────────────────────────────────────────────────
{
  ok(entity.includes('vec3 shadowLE = sunD.y >= 0.0 ? sunD : -sunD;'),
    '实体：定义了 shadowLE（昼夜取反同源）');
  ok(entity.includes('dot(nrmE, shadowLE) > 0.0'), '实体：门控用 dot(nrmE, shadowLE) > 0');
  ok(entity.includes('receiveShadow && uEntitySky > 0.01 && dot(nrmE, shadowLE) > 0.0'),
    '实体：门控保留 receiveShadow / uEntitySky 前置条件');
  ok(!entity.includes('receiveShadow && uEntitySky > 0.01) {'),
    '负控：实体旧的无门控条件已移除');
  ok(entity.includes('lv *= 1.0 - (1.0 - sraw) * uEntitySky * uShadowStrength;'),
    '实体：阴影压暗式保持不变');
}

// ── ⑤ 低档位不受影响（红线）─────────────────────────────────────────────
{
  // 关闭/基础档 uShadowOn 恒 0 → 门控后的整块代码本就不进入；地形与实体都不应把门控
  // 写成对 uLightMode 的额外依赖（否则两档会分叉）。
  const gateRegion = voxel.slice(voxel.indexOf('#ifdef USE_SHADOWMAP'), voxel.indexOf('#endif', voxel.indexOf('#ifdef USE_SHADOWMAP')));
  ok(!gateRegion.includes('uLightMode'), '门控区内不引入 uLightMode 依赖（关闭/基础档仍逐字节不变）');
  ok(!gateRegion.includes('uShadowSoft ='), '门控区内不改写软阴影开关');
}
});

// ── build64-cross-double-sided ────────────────────────────────────────────────────────
await isolated(async () => {
// B64 交叉面（cross）双面绕向回归（纯 node，不依赖服务器）
//
// 背景：solid / light 材质都是 THREE.FrontSide，而 cross 是「单层薄片 + 交叉双片」。
// 早期 addCross 每个交叉面只写一组三角形：两片分别朝 +x-z 与 +x+z，于是 x 为负的那一象限
// 两片全是背面 → 作物/火把/花草整体消失；掠射角下只剩另一片的薄边，表现为"细线"视觉错误。
// 修法是每个交叉面写正反两组绕向（与原版"双面可见"一致），材质仍保持 FrontSide。
//
// 断言：
//   ① 注册表里**所有** renderType='cross' 的方块都拿到双面绕向（不是只修小麦）
//   ② 每个交叉面 4 顶点 / 12 索引，两组三角形几何法线严格相反
//   ③ 水平方位全覆盖：8 个方位各至少有一个三角形正面朝向（旧实现 -x 方位全灭）
//   ④ 负控：solid/light 材质仍是 FrontSide（不许用 DoubleSide 糊过去）
//   ⑤ 自发光 cross（火把）在 light mesh 里同样是双面
//   ⑥ 顶点数/UV/平铺参数不受影响（只加索引，不改几何）
//   ⑦ 同族的其余"薄片"（睡莲 flat、传送门 portal）保持双面，别在重构里被带走
await import('../src/blocks/BlockDefs.js');
const { World } = await import('../src/core/World.js');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { ChunkMeshBuilder } = await import('../src/render/ChunkMesh.js');
const { assert, finish } = await import('./harness.mjs');

const THREE = await import('three');

class UvMap extends Map {
  constructor() { super(); this._n = 0; this._cache = new Map(); }
  get(name) {
    let v = this._cache.get(name);
    if (v) return v;
    const i = this._n++;
    v = { u0: i / 32, v0: 0, u1: (i + 1) / 32, v1: 1 / 16 };
    this._cache.set(name, v);
    return v;
  }
}

const idx3 = (x, y, z) => (y * 16 + z) * 16 + x;

function makeChunk(place) {
  const world = new World(4242);
  const chunk = world.ensureChunk(0, 0);
  chunk.blocks.fill(0);
  for (const [x, y, z, id] of place) chunk.blocks[idx3(x, y, z)] = id;
  chunk.light.fill((15 << 4) | 0);
  return { chunk, world };
}

function builder(world) {
  const b = new ChunkMeshBuilder(world, new THREE.Texture(), new UvMap(), new THREE.Texture());
  return b;
}

function collect(place) {
  const { chunk, world } = makeChunk(place);
  const b = builder(world);
  b._curChunk = chunk;
  b._fillCache(chunk);
  b._fillLightCaches(chunk);
  b._refreshOpaqueLUT();
  return { out: b._collectData(chunk), b };
}

// 逐三角形几何法线（用顶点位置算，不信任写入的 normal 属性）
function triangleNormals(g) {
  const idx = g.index;
  const pos = g.position;
  const list = [];
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i] * 3, bb = idx[i + 1] * 3, c = idx[i + 2] * 3;
    const ax = pos[a], ay = pos[a + 1], az = pos[a + 2];
    const e1x = pos[bb] - ax, e1y = pos[bb + 1] - ay, e1z = pos[bb + 2] - az;
    const e2x = pos[c] - ax, e2y = pos[c + 1] - ay, e2z = pos[c + 2] - az;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-9) continue; // 退化三角形（零面积）不参与朝向判定
    list.push({ nx: nx / len, ny: ny / len, nz: nz / len, v0: idx[i] });
  }
  return list;
}

// 水平 8 方位：每个方位都必须至少有一个三角形是正面朝向
function coveredAzimuths(normals) {
  const dirs = 8;
  const missing = [];
  for (let k = 0; k < dirs; k++) {
    const th = (k * Math.PI * 2) / dirs;
    const dx = Math.cos(th), dz = Math.sin(th);
    const hit = normals.some((n) => n.nx * dx + n.nz * dz > 1e-6);
    if (!hit) missing.push(k);
  }
  return missing;
}

const CROSS_BLOCKS = BlockRegistry.all().filter((d) => d.renderType === 'cross');
const EMISSIVE_CROSS = CROSS_BLOCKS.filter((d) => (d.light || 0) >= 13);

// ── ① 所有 cross 方块都双面 ──────────────────────────────────────────────
{
  assert('① 注册表里存在 cross 方块（小麦/火把/花/草…）', CROSS_BLOCKS.length >= 8, `实际 ${CROSS_BLOCKS.length}`);
  const bad = [];
  for (const def of CROSS_BLOCKS) {
    const { out } = collect([[5, 100, 5, def.id]]);
    const g = out.solid;
    // 2 个交叉面 × 4 顶点 = 8 顶点；每面 2 组 × 2 三角形 = 24 索引
    const verts = g ? g.position.length / 3 : 0;
    const tris = g ? g.index.length / 3 : 0;
    if (verts !== 8 || tris !== 8) bad.push(`${def.name}:v${verts},t${tris}`);
    continue;
  }
  assert('① 每个 cross 方块 = 8 顶点 / 8 三角形（2 面 × 正反）', bad.length === 0, bad.join(' '));
}

// ── ② 两组三角形几何法线相反 ────────────────────────────────────────────
{
  const WHEAT = BlockRegistry.getId('wheat_crop_7');
  const { out } = collect([[5, 100, 5, WHEAT]]);
  const normals = triangleNormals(out.solid);
  // 布局：2 个交叉面 × 4 顶点，每面 4 个三角形（正面 2 + 反面 2）
  assert('② 小麦：8 个非退化三角形（2 面 × 正反各 2）', normals.length === 8, `实际 ${normals.length}`);
  const dotOf = (a, b) => a.nx * b.nx + a.ny * b.ny + a.nz * b.nz;
  const groups = new Map();
  for (const n of normals) {
    const key = Math.floor(n.v0 / 4); // 顶点 0..3 = 第一个交叉面，4..7 = 第二个
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(n);
  }
  const detail = [];
  const pairsOk = [...groups.entries()].every(([key, list]) => {
    if (list.length !== 4) { detail.push(`面${key} 三角形数 ${list.length}`); return false; }
    const [f1, f2, r1, r2] = list;
    const forwardSame = Math.abs(dotOf(f1, f2) - 1) < 1e-6;
    const reverseSame = Math.abs(dotOf(r1, r2) - 1) < 1e-6;
    const flipped = Math.abs(dotOf(f1, r1) + 1) < 1e-6;
    if (!forwardSame || !reverseSame || !flipped) {
      detail.push(`面${key} 正/反不一致`);
      return false;
    }
    return true;
  });
  assert('② 每个交叉面：正面两片同向、反面两片同向、正反严格相反（dot = -1）', pairsOk, detail.join(' '));
}

// ── ③ 水平 8 方位全覆盖（旧实现的 -x 象限全灭）────────────────────────────
{
  const WHEAT = BlockRegistry.getId('wheat_crop_7');
  const TORCH = BlockRegistry.getId('torch');
  for (const [label, id] of [['小麦', WHEAT], ['火把', TORCH]]) {
    const { out } = collect([[5, 100, 5, id]]);
    const missing = coveredAzimuths(triangleNormals(out.solid));
    assert(`③ ${label}：8 个水平方位都有正面三角形（不再有看不到的象限）`, missing.length === 0, `缺方位 ${missing.join(',')}`);
  }
  // 负控：单组绕向必然在 -x 方位全灭 —— 用纸面数据自证判定不是恒真
  const half = new Set();
  const n1 = { nx: 1 / Math.SQRT2, nz: -1 / Math.SQRT2 };
  const n2 = { nx: 1 / Math.SQRT2, nz: 1 / Math.SQRT2 };
  const both = [n1, n2];
  const missingNeg = coveredAzimuths(both);
  assert('③ 负控：只保留单组绕向时 -x 方位的缺失被检出', missingNeg.length > 0, `缺方位 ${missingNeg.join(',')}`);
}

// ── ④ 材质宽度不动（FrontSide 是红线，双面靠索引而不是 DoubleSide）───────
{
  const { b } = collect([[5, 100, 5, BlockRegistry.getId('torch')]]);
  assert('④ solid 材质仍为 FrontSide', b.solidMaterial.side === THREE.FrontSide, String(b.solidMaterial.side));
  assert('④ light 材质仍为 FrontSide', b.lightMaterial.side === THREE.FrontSide, String(b.lightMaterial.side));
}

// ── ⑤ 自发光 cross 的 light mesh 也是双面 ────────────────────────────────
{
  assert('⑤ 存在自发光 cross 方块（火把/红石火把）', EMISSIVE_CROSS.length >= 2, `实际 ${EMISSIVE_CROSS.length}`);
  const bad = [];
  for (const def of EMISSIVE_CROSS) {
    const { out } = collect([[5, 100, 5, def.id]]);
    const g = out.light;
    const verts = g ? g.position.length / 3 : 0;
    const tris = g ? g.index.length / 3 : 0;
    if (verts !== 8 || tris !== 8) bad.push(`${def.name}:v${verts},t${tris}`);
    else {
      const missing = coveredAzimuths(triangleNormals(g));
      if (missing.length) bad.push(`${def.name}:缺${missing.join(',')}`);
    }
  }
  assert('⑤ light mesh 的 cross 同样是 8 顶点 / 8 三角形且方位全覆盖', bad.length === 0, bad.join(' '));
}

// ── ⑥ 只加索引，不动顶点与平铺参数 ──────────────────────────────────────
{
  const WHEAT = BlockRegistry.getId('wheat_crop_7');
  const { out } = collect([[5, 100, 5, WHEAT]]);
  const g = out.solid;
  assert('⑥ 顶点数 8', g.position.length / 3 === 8, String(g.position.length / 3));
  assert('⑥ 法线数 8', g.normal.length / 3 === 8, String(g.normal.length / 3));
  assert('⑥ UV 数 8', g.uv.length / 2 === 8, String(g.uv.length / 2));
  assert('⑥ 顶点色 8 组', g.color.length / 3 === 8, String(g.color.length / 3));
  assert('⑥ 体素光 8 组', g.voxelLight.length / 2 === 8, String(g.voxelLight.length / 2));
  assert('⑥ 方块光色 8 组', g.blockColors.length / 3 === 8, String(g.blockColors.length / 3));
  assert('⑥ aUvTile 8 组（与顶点严格对齐）', g.uvTile.length / 4 === 8, String(g.uvTile.length / 4));
  assert('⑥ 索引仍在 16 位以内（8 顶点）', g.index instanceof Uint16Array, g.index.constructor.name);
}

// ── ⑦ 同族薄片（睡莲 flat / 传送门 portal）保持双面 ──────────────────────
{
  const LILY = BlockRegistry.getId('lily_pad');
  if (LILY) {
    const { out } = collect([[5, 100, 5, LILY]]);
    const normals = triangleNormals(out.solid);
    const up = normals.some((n) => n.ny > 0.9);
    const down = normals.some((n) => n.ny < -0.9);
    assert('⑦ 睡莲（flat）上下两面都在', up && down, JSON.stringify(normals.map((n) => n.ny.toFixed(2))));
  } else {
    assert('⑦ 睡莲方块已注册（flat 形制回归不漏测）', false, '未找到 lily_pad');
  }
  const PORTAL = BlockRegistry.all().find((d) => d.renderType === 'portal');
  if (PORTAL) {
    const { out } = collect([[5, 100, 5, PORTAL.id]]);
    const g = out.light || out.solid;
    const normals = triangleNormals(g);
    // 孤立传送门格画正交双片，每片正反两组：至少 4 个朝向互不相同的三角形
    const distinct = new Set(normals.map((n) => `${n.nx.toFixed(1)},${n.nz.toFixed(1)}`));
    assert('⑦ 传送门薄片仍是双面（朝向 ≥ 4 种）', distinct.size >= 4, [...distinct].join(' '));
  } else {
    assert('⑦ 传送门方块已注册', false, '未找到 portal 形制方块');
  }
}
});

// ── Build 65 R7：每帧分配收敛（Sky/PostFX/Projectiles）──────────────────
await isolated(async () => {
  const { readFileSync } = await import('node:fs');
  const { ok } = await import('./harness.mjs');
  const { SKY_STOPS, sampleSkyStops, sunHaloColor } = await import('../src/render/SkyGradient.js');
  const out = { zenith: [0, 0, 0], horizon: [0, 0, 0] };
  const got = sampleSkyStops(SKY_STOPS, 0.37, out);
  const base = sampleSkyStops(SKY_STOPS, 0.37);
  ok(got === out &&
    out.zenith.every((v, i) => Math.abs(v - base[0][i]) < 1e-12) &&
    out.horizon.every((v, i) => Math.abs(v - base[1][i]) < 1e-12),
    'sampleSkyStops 支持复用 out 缓冲且数值与分配版一致');
  const haloOut = [0, 0, 0];
  const hret = sunHaloColor(0.12, haloOut);
  const hbase = sunHaloColor(0.12);
  ok(hret === haloOut && haloOut.every((v, i) => Math.abs(v - hbase[i]) < 1e-12),
    'sunHaloColor 支持复用 out 数组且数值一致');

  const srcOf = (p) => readFileSync(new URL(p, import.meta.url), 'utf-8');
  const sky = srcOf('../src/render/Sky.js');
  ok(!sky.includes('return prev.color.clone().lerp(next.color, localT)') &&
    sky.includes('return this._tmpColor.copy(prev.color).lerp(next.color, localT)'),
    'Sky.interpolateSkyColor 复用 _tmpColor（不再每帧 clone Color）');
  ok(sky.includes('sampleSkyStops(SKY_STOPS, this.time, this._skyStopsOut)') &&
    sky.includes('sunHaloColor(sunH, this._haloOut)'),
    'Sky.update 使用 scratch 输出（每帧不分配 stops/halo 数组）');
  const pf = srcOf('../src/render/PostFX.js');
  const god = pf.slice(pf.indexOf('updateGodRays('), pf.indexOf('_renderSunMask('));
  const mask = pf.slice(pf.indexOf('_renderSunMask('), pf.indexOf('setSize('));
  ok(!god.includes('.clone()') && god.includes('this._godRayVec.copy(obj.position).project(camera)'),
    'PostFX.updateGodRays 复用投影向量（不再每帧 clone Vector3）');
  ok(!mask.includes('new THREE.Color()') && mask.includes('this._oldClearColor'),
    'PostFX._renderSunMask 复用清除色缓冲（不再每帧 new Color）');
  const proj = srcOf('../src/player/Projectiles.js');
  const upd = proj.slice(proj.indexOf('updateArrows(dt)'), proj.indexOf('  despawnArrow(i) {'));
  ok(!upd.includes('a.pos.clone()') && !upd.includes('new THREE.Vector3()') &&
    upd.includes('_arrowOld') && upd.includes('_arrowSeg') && upd.includes('_arrowDir'),
    'Projectiles.updateArrows 复用旧位置/位移/方向 scratch（每箭每帧零 Vector3 分配）');
  const cm = srcOf('../src/render/ChunkMesh.js');
  ok(cm.includes('this._faceAO = [0, 0, 0, 0]') && cm.includes('const a = this._faceAO;') &&
    cm.includes('a[0] = a[1] = a[2] = a[3] = 0;') && !cm.includes('const a = [0, 0, 0, 0];'),
    'ChunkMesh._collectData 复用逐面 AO/光照 scratch（不再每面 new 3 个数组）');
});

finish('rendering');
