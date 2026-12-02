// BlockLightColor.js -- 彩色方块光调色板与光源着色（Build 60 R1）
// 色号 0 保留为「未染色」：渲染端回落 uTorchTint（暖白），因此关彩色时观感与 B59 逐位一致；
// 每色一律归一化到 max(r,g,b)=1 —— 染色只改色相，不改总亮度（亮度仍由 light 通道的 0-15 决定）。
// 光照是纯客户端视觉数据，不进存档、不进联机协议；色号只在本进程内由方块名派生。

export const PALETTE_SIZE = 16;

// [r, g, b]（sRGB、max=1 归一化）
export const LIGHT_PALETTE = [
  [1.00, 0.82, 0.58], // 0  未染色 —— 与 VoxelLight.uTorchTint 同值（关闭档 / 兜底）
  [1.00, 0.78, 0.50], // 1  火把
  [1.00, 0.86, 0.62], // 2  荧石 / 熔炉点燃态 / 红石灯点亮
  [1.00, 0.42, 0.14], // 3  岩浆
  [1.00, 0.28, 0.22], // 4  红石火把
  [0.55, 0.92, 1.00], // 5  海晶灯
  [0.72, 0.34, 1.00], // 6  下界传送门
  [0.45, 0.92, 1.00], // 7  天域传送门
  [0.78, 0.62, 1.00], // 8  末地传送门 / 末影水晶 / 末地折跃门
  [1.00, 0.95, 0.85], // 9  信标 / 天域航标
  [1.00, 0.80, 0.42], // 10 原初祭坛 / 潮心祭坛
  [0.67, 1.00, 0.96], // 11 天域祭坛 / 星髓块
  [0.62, 0.91, 1.00], // 12 预留（灵魂火类）
  [1.00, 1.00, 1.00], // 13 预留（中性白）
  [1.00, 0.70, 0.30], // 14 预留（橙黄）
  [0.80, 0.88, 1.00]  // 15 预留（冷白）
];

// 方块名 → 色号（与 LightEngine 的 def.light>=13 播种门限同源；新增光源须同时登记此处）
const BY_NAME = {
  lava: 3,
  end_portal: 8,
  glowstone: 2,
  sea_lantern: 5,
  nether_portal: 6,
  aether_portal: 7,
  torch: 1,
  end_crystal: 8,
  end_gateway: 8,
  redstone_torch: 4,
  beacon: 9,
  star_marrow_block: 11,
  aether_altar: 11,
  tide_altar: 10,
  primordial_altar: 10,
  furnace_lit: 2,
  redstone_lamp_lit: 2,
  aether_waymark: 9
};

// 名字前缀兜底（状态变体：lava_flow_1..3 / furnace_lit_n|s|e|w）
const BY_PREFIX = [
  ['lava_flow_', 3],
  ['furnace_lit_', 2]
];

// 方块名 → 色号（未知返回 0 = 未染色）
export function colorOfName(name) {
  if (!name) return 0;
  const exact = BY_NAME[name];
  if (exact !== undefined) return exact;
  for (let i = 0; i < BY_PREFIX.length; i++) {
    if (name.startsWith(BY_PREFIX[i][0])) return BY_PREFIX[i][1];
  }
  return 0;
}

// BlockRegistry 的 def → 色号：只有真光源（def.light>=13）才染色，非光源一律 0
export function colorIndexOf(def) {
  if (!def || !(def.light >= 13)) return 0;
  return colorOfName(def.name);
}

// 两色号混合：取 RGB 均值归一化后最近的调色板项（同强度多源竞争用；0 表示未染色）
export function mixIndexOf(a, b) {
  const ia = a & 15, ib = b & 15;
  if (ia === ib) return ia;
  if (!ia) return ib;
  if (!ib) return ia;
  const ca = LIGHT_PALETTE[ia], cb = LIGHT_PALETTE[ib];
  const ar = (ca[0] + cb[0]) * 0.5;
  const ag = (ca[1] + cb[1]) * 0.5;
  const ab = (ca[2] + cb[2]) * 0.5;
  const m = Math.max(ar, ag, ab);
  if (m <= 0) return 0;
  const nr = ar / m, ng = ag / m, nb = ab / m;
  let best = ia, bestD = Infinity;
  for (let i = 1; i < PALETTE_SIZE; i++) {
    const c = LIGHT_PALETTE[i];
    const dr = c[0] - nr, dg = c[1] - ng, db = c[2] - nb;
    const d = dr * dr + dg * dg + db * db;
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}

// 色号 → RGB（写入 out，避免热路径分配）
export function paletteColor(idx, out = { r: 1, g: 1, b: 1 }) {
  const c = LIGHT_PALETTE[(idx || 0) & 15] || LIGHT_PALETTE[0];
  out.r = c[0]; out.g = c[1]; out.b = c[2];
  return out;
}

// 是否为有效染色（0 = 未染色）
export function isColored(idx) {
  return (idx & 15) !== 0;
}
