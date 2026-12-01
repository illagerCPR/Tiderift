// build59-lighting-model.mjs -- Build 59 R1 光照内核回归（纯 node）
// 断言分五组：
//   ① 亮度曲线：端点 / 单调 / 越界与 NaN 安全 / 天光曲线在中段确有对比（低于线性）
//   ② LUT 数据：尺寸 16×16 RGBA / 行冗余一致 / 每格 = 曲线量化值 / 采样坐标命中纹素中心
//   ③ evaluate：片元 MODEL 分支的 JS 镜像 —— 与 LUT 量化值逐格一致（±1/255）、
//      逐通道 max、uMinLight 地板、NaN 输入安全、与独立 oracle 全组合对拍
//   ④ 档位能力表：三档齐全 / 能力单调包含 / full 才有光模 / off 全关 / 基础档只有水反射+云影
//   ⑤ 接线绊线：uLightMode 分支保留旧线性式（关/基础档不变）、Settings 走能力表、
//      粒子走同一 evaluate、Lightmap 用曲线烘 LUT（无第二份公式）
import * as THREE from 'three';
import { readFileSync } from 'fs';
import {
  LIGHT_MODE, LUT_RES, MAX_LIGHT_LEVEL,
  skyLevelCurve, blockLevelCurve, lutCoord,
  buildSkyLutData, buildBlockLutData, evaluate, GFX_TIERS, gfxCapabilities,
  TORCH_TINT, WHITE,
} from '../src/render/light/LightingModel.js';
import { skyLutTexture, blockLutTexture } from '../src/render/light/Lightmap.js';
import { ok, finish } from './harness.mjs';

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

finish();
