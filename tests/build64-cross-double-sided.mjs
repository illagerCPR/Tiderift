// build64-cross-double-sided.mjs -- B64 交叉面（cross）双面绕向回归（纯 node，不依赖服务器）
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
import '../src/blocks/BlockDefs.js';
import { World } from '../src/core/World.js';
import { BlockRegistry } from '../src/core/BlockRegistry.js';
import { ChunkMeshBuilder } from '../src/render/ChunkMesh.js';
import { assert, finish } from './harness.mjs';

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

finish('build64-cross-double-sided');
