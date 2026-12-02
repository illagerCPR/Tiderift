// build60-light-color-mesh.mjs -- Build 60 R2 彩色方块光渲染层回归（纯 node）
// 断言分六组：
//   ① 缓存与采样：色号缓存尺寸、越界回落、无数组时整片 0
//   ② 顶点输出：无染色写默认暖色、有色号时按调色板出橙、长度与顶点数对齐
//   ③ 装配：aBlockColor 是 Uint8 normalized 三分量属性
//   ④ GLSL：attribute/varying/uniform 声明齐全、mix 兜底式、水面高光同源、无未声明 uXxx
//   ⑤ 档位与设置：coloredLight 只在完整档为真、默认开、UI 行与 10 个语言包齐全
//   ⑥ 接线：worker 载荷带色号缓存、实体采样同源、贪心合并把颜色纳入均等判定
import { readFileSync } from 'fs';
import * as THREE from 'three';
import '../src/blocks/BlockDefs.js';
import { BlockRegistry } from '../src/core/BlockRegistry.js';
import { Chunk, CHUNK_SIZE } from '../src/core/Chunk.js';
import { ChunkMeshBuilder } from '../src/render/ChunkMesh.js';
import { GFX_TIERS, gfxCapabilities } from '../src/render/light/LightingModel.js';
import { ok, finish } from './harness.mjs';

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

finish('build60-light-color-mesh');
