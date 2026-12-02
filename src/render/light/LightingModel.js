// LightingModel.js -- 光照内核（Build 59 R1）：亮度曲线 / 光色评估 / 档位能力表
// 纯函数模块（不依赖 three / DOM），node 可测；GPU 与 CPU 共用同一份参数，单一真相。
//
// 口径（用户 2026-12-01）：「原版光影，特指原版 mod 光影」＝ Iris/OptiFine 光影包（BSL / Complementary 一类）。
// 光影包与旧管线的关键差别不是特效数量，而是"同一套光"贯穿地形/水/实体/后处理，且亮度曲线自带对比：
// 受光面更亮、背光与阴影保留层次（而不是整屏线性抬灰）。本模块只负责"级别 → 线性光色"这一段，
// 天空渐变（R3）、方向光与软阴影（R4）、水体与彩色光（R5）都在这套口径上叠加。
//
// 用法：
//   GPU：Lightmap 把曲线烘焙成 16×16 LUT 纹理，片元按顶点插值后的级别采样——
//        非线性响应不需要重建任何区块网格（这也是必须走贴图而不能逐顶点算的原因）。
//   CPU：evaluate() 是同一式的 JS 镜像（粒子等 CPU 侧采样点光），防出现第二套公式。

// 光照模式（uLightMode）：0 = 旧线性管线（关闭/基础档，画面逐字节不变）；1 = 新光模（完整档）
export const LIGHT_MODE = { LEGACY: 0, MODEL: 1 };

// LUT 分辨率：级别 0..15 共 16 档，天光一轴、方块光一轴，各一张 16×16 RGBA（行冗余便于采样 v=0.5）
export const LUT_RES = 16;
export const MAX_LIGHT_LEVEL = 15;

const clamp01 = (v) => {
  const x = typeof v === 'number' ? v : Number(v);
  return x > 0 ? (x < 1 ? x : 1) : 0; // NaN/负/undefined 一律 0，+∞ 钳 1
};
const num = (v, d) => {
  const x = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(x) ? x : d;
};

// ── 亮度曲线 ──────────────────────────────────────────────────────────
// 天光曲线：vanilla lightmap 型 l/(4-3l)（端点 0→0 / 1→1，中段压暗 → 受光面与背光面拉开对比）。
// SKY_CURVE_MIX 是"线性 ↔ vanilla"的混合系数（1 = 纯 vanilla），集中调参口：
// 调低即整体更接近旧管线的平灰观感，调高则对比更强。
export const SKY_CURVE_MIX = 1.0;

// 方块光曲线：轻度幂次 + 增益。火光/岩浆不是"压暗"而是"更聚拢更亮"——
// 火把光池在 2~3 格内陡降是旧管线的老问题（1.0 线性 + 阈值感），幂次 + 增益让近处更亮、
// 远处梯度更缓，单色暖光的层次因此来自亮度而不是色相。
export const BLOCK_CURVE_GAMMA = 1.15;
export const BLOCK_CURVE_GAIN = 1.25;

export function skyLevelCurve(level) {
  const l = clamp01(level);
  const curved = l / (4 - 3 * l);
  return l + (curved - l) * SKY_CURVE_MIX;
}

export function blockLevelCurve(level) {
  const l = clamp01(level);
  return clamp01(Math.pow(l, BLOCK_CURVE_GAMMA) * BLOCK_CURVE_GAIN);
}

// ── 光色常量（与 VoxelLightUniforms 默认值同源）─────────────────────────
export const TORCH_TINT = { r: 1.0, g: 0.82, b: 0.58 };
export const WHITE = { r: 1, g: 1, b: 1 };

// ── LUT 数据（Uint8Array RGBA，行冗余）─────────────────────────────────
function buildLut(fn) {
  const data = new Uint8Array(LUT_RES * LUT_RES * 4);
  for (let i = 0; i < LUT_RES; i++) {
    const v = Math.round(clamp01(fn(i / MAX_LIGHT_LEVEL)) * 255);
    for (let row = 0; row < LUT_RES; row++) {
      const o = (row * LUT_RES + i) * 4;
      data[o] = v; data[o + 1] = v; data[o + 2] = v; data[o + 3] = 255;
    }
  }
  return data;
}

export function buildSkyLutData() { return buildLut(skyLevelCurve); }
export function buildBlockLutData() { return buildLut(blockLevelCurve); }

// 级别（0..1 归一化）→ LUT 采样坐标（落在纹素中心，0..15 精确命中，中间值由 LinearFilter 插值）
export function lutCoord(level) {
  return (clamp01(level) * MAX_LIGHT_LEVEL + 0.5) / LUT_RES;
}

// ── JS 镜像：与片元着色器 MODEL 分支逐项对应 ───────────────────────────
// 片元（solid/water 共用）：
//   skyC   = uSunTint * (lutLevel(uSkyLut, skyL) * uDayLight)   [随后乘云影/方向项]
//   torchC = uTorchTint * lutLevel(uBlockLut, blockL)
//   lv     = max(skyC, torchC)   ← 逐通道 max
//   lv     = uMinLight + (1 - uMinLight) * lv
// 本函数不含云影（云影是逐片段的空间调制，CPU 侧没有云图）与方向项。
export function evaluate(skyLevel, blockLevel, state, out = { r: 0, g: 0, b: 0 }) {
  const st = (state && state.sunTint) || WHITE;
  const bt = (state && state.blockTint) || TORCH_TINT;
  const dayLight = Math.max(0, num(state && state.dayLight, 1));
  const minLight = clamp01(num(state && state.minLight, 0));
  const s = skyLevelCurve(num(skyLevel, 0)) * dayLight;
  const b = blockLevelCurve(num(blockLevel, 0));
  const r = Math.max(num(st.r, 1) * s, num(bt.r, 1) * b);
  const g = Math.max(num(st.g, 1) * s, num(bt.g, 1) * b);
  const bl = Math.max(num(st.b, 1) * s, num(bt.b, 1) * b);
  out.r = minLight + (1 - minLight) * r;
  out.g = minLight + (1 - minLight) * g;
  out.b = minLight + (1 - minLight) * bl;
  return out;
}

// ── 档位能力表（新增效果只改这一处的门控真相）────────────────────────────
// off   = 旧管线原样（任何增强都不参与）
// basic = 旧管线 + 水面反射 + 云影（与 B58 基础档行为一致）
// full  = 全部增强（光模 / 大气 / 后处理 / 平面真反射 / 阴影 / 体积光）
// atmosphere = 渐变天空 + 雾色取地平线 + 高度雾（B59 R3）
export const GFX_TIERS = {
  off: {
    lightmap: false, waterFx: false, cloudShadow: false, atmosphere: false,
    bloom: false, godRays: false, planarReflection: false, shadows: false,
    coloredLight: false
  },
  basic: {
    lightmap: false, waterFx: true, cloudShadow: true, atmosphere: false,
    bloom: false, godRays: false, planarReflection: false, shadows: false,
    coloredLight: false
  },
  full: {
    lightmap: true, waterFx: true, cloudShadow: true, atmosphere: true,
    bloom: true, godRays: true, planarReflection: true, shadows: true,
    coloredLight: true
  }
};

export function gfxCapabilities(tier) {
  return GFX_TIERS[tier] || GFX_TIERS.off;
}
