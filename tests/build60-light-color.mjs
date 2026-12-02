// build60-light-color.mjs -- Build 60 R1 彩色方块光数据层回归（纯 node）
// 断言分五组：
//   ① 调色板：尺寸/分量合法/每色归一化(max=1)/0 号与 uTorchTint 同值
//   ② 名字映射：18 种光源 + 状态变体前缀兜底、非光源/未知名回落 0
//   ③ Chunk 懒分配：未写不分配、写非零才分配、清零后保留空数组
//   ④ LightEngine：播种带色、传播带色且色相不随距离衰减、跨 chunk 边界带色、移除清色
//   ⑤ 开关与红线：coloredLight 关闭时零分配且光强与旧路径一致；混合/取色工具函数
import { readFileSync } from 'fs';
import { Chunk, CHUNK_SIZE, CHUNK_HEIGHT } from '../src/core/Chunk.js';
import { LightEngine } from '../src/core/LightEngine.js';
import { BlockRegistry } from '../src/core/BlockRegistry.js';
import {
  PALETTE_SIZE, LIGHT_PALETTE, colorOfName, colorIndexOf,
  mixIndexOf, paletteColor, isColored
} from '../src/core/BlockLightColor.js';
import '../src/blocks/BlockDefs.js';
import { ok, finish } from './harness.mjs';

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

finish('build60-light-color');
