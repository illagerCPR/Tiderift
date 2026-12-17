// SkyGradient.js -- 天空渐变与大气（Build 59 R3）
// 背景（B58）：天空球是一整块纯色，雾色直接复制天空色 → 晨昏必然"整屏同色灰"，
// 远景没有地平线暖光（光影包最先被认出的特征）。本模块把天空拆成"天顶色 + 地平线色"
// 两色按视线仰角插值，并叠加太阳/月亮方向的光晕；雾色取地平线色，与天空连续。
//
// 口径：stops 表是纯数据（node 可测），材质是 ShaderMaterial。
// uMode = 0 走**平色**路径（关闭/基础档、以及下界/末地/天域这类固定天色维度）——
// 与旧 MeshBasicMaterial + 纯色球逐像素一致；uMode = 1 才启用渐变与光晕（完整档）。
import * as THREE from 'three';

// 天空 stops（完整档）：t 锚点与太阳位置一一对应（0=半夜 0.25=日出 0.5=正午 0.75=日落 1=半夜）。
// 与 Sky.skyColors（旧单色表，关闭/基础档仍在用）**并存而非替换**：旧表是低档画面的基线，
// 动它等于改动关闭档，属 B59 红线。
export const SKY_STOPS = [
  { t: 0.00, zenith: [0.012, 0.020, 0.062], horizon: [0.045, 0.070, 0.155] }, // 深夜
  { t: 0.20, zenith: [0.045, 0.070, 0.190], horizon: [0.150, 0.175, 0.330] }, // 黎明前
  { t: 0.24, zenith: [0.090, 0.120, 0.290], horizon: [0.620, 0.330, 0.280] }, // 日出前地平线泛红
  { t: 0.26, zenith: [0.130, 0.180, 0.400], horizon: [0.950, 0.450, 0.220] }, // 日出：地平线橙红
  { t: 0.32, zenith: [0.150, 0.300, 0.690], horizon: [0.600, 0.730, 0.900] }, // 清晨
  { t: 0.50, zenith: [0.110, 0.250, 0.620], horizon: [0.660, 0.820, 0.980] }, // 正午：深蓝天顶 + 亮地平线
  { t: 0.68, zenith: [0.160, 0.310, 0.690], horizon: [0.680, 0.740, 0.880] }, // 下午
  { t: 0.74, zenith: [0.120, 0.170, 0.400], horizon: [0.960, 0.470, 0.230] }, // 日落：地平线橙红
  { t: 0.78, zenith: [0.070, 0.100, 0.250], horizon: [0.480, 0.240, 0.270] }, // 日落余晖
  { t: 0.84, zenith: [0.025, 0.040, 0.120], horizon: [0.090, 0.090, 0.200] }, // 暮色
  { t: 1.00, zenith: [0.012, 0.020, 0.062], horizon: [0.045, 0.070, 0.155] }, // 深夜
];

const clamp01 = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);

// 在 stops 表里按 t 线性插值，返回 [zenith, horizon] 两条 [r,g,b]。
// 纯函数：t 越界回绕/钳制，n 越界安全，非法 stop 数据跳过。
export function sampleSkyStops(stops, t, out = null) {
  const table = Array.isArray(stops) ? stops : SKY_STOPS;
  const n = table.length;
  const write = (z, h) => {
    if (!out) return [[z[0], z[1], z[2]], [h[0], h[1], h[2]]];
    out.zenith[0] = z[0]; out.zenith[1] = z[1]; out.zenith[2] = z[2];
    out.horizon[0] = h[0]; out.horizon[1] = h[1]; out.horizon[2] = h[2];
    return out;
  };
  if (n === 0) return write([1, 1, 1], [1, 1, 1]);
  if (n === 1) return write(table[0].zenith, table[0].horizon);
  const tt = Number.isFinite(t) ? ((t % 1) + 1) % 1 : 0;
  let prev = table[0], next = table[n - 1];
  for (let i = 0; i < n - 1; i++) {
    if (tt >= table[i].t && tt <= table[i + 1].t) { prev = table[i]; next = table[i + 1]; break; }
  }
  const span = next.t - prev.t;
  const k = span > 1e-9 ? clamp01((tt - prev.t) / span) : 0;
  if (out) {
    for (let i = 0; i < 3; i++) {
      out.zenith[i] = prev.zenith[i] + (next.zenith[i] - prev.zenith[i]) * k;
      out.horizon[i] = prev.horizon[i] + (next.horizon[i] - prev.horizon[i]) * k;
    }
    return out;
  }
  const mix = (a, b) => [
    a[0] + (b[0] - a[0]) * k,
    a[1] + (b[1] - a[1]) * k,
    a[2] + (b[2] - a[2]) * k,
  ];
  return [mix(prev.zenith, next.zenith), mix(prev.horizon, next.horizon)];
}

// 太阳方向光晕的暖色标定：贴地平线最暖（橙红），正午收敛为淡金
export function sunHaloColor(sunHeight, out = null) {
  const h = clamp01(Math.abs(sunHeight));
  const k = clamp01(1 - h / 0.35);
  const r = 1.0;
  const g = 0.52 + 0.38 * (1 - k);
  const b = 0.22 + 0.50 * (1 - k);
  if (out) { out[0] = r; out[1] = g; out[2] = b; return out; }
  return [r, g, b];
}

const SKY_VERT = [
  'varying vec3 vDir;',
  'void main() {',
  '  vec4 wp = modelMatrix * vec4(position, 1.0);',
  '  vDir = wp.xyz - cameraPosition;',
  '  gl_Position = projectionMatrix * viewMatrix * wp;',
  '}'
].join('\n');

// 平色模式（uMode = 0）必须与 MeshBasicMaterial 纯色球逐像素一致：
// 只输出 uHorizon，并沿用与 Basic 相同的 tonemapping / colorspace 收尾。
const SKY_FRAG = [
  'varying vec3 vDir;',
  'uniform vec3 uZenith;',
  'uniform vec3 uHorizon;',
  'uniform vec3 uHaloDir;',
  'uniform vec3 uHaloColor;',
  'uniform float uHaloStrength;',
  'uniform float uMode;',
  'void main() {',
  '  vec3 col = uHorizon;',
  '  if (uMode > 0.5) {',
  '    vec3 d = normalize(vDir);',
  '    float up = clamp(d.y, -1.0, 1.0);',
  // 天顶 → 地平线：pow 1.25 让地平线附近的颜色带更宽（光影包的地平线暖带是明显的一条宽带；
  // 指数 < 1 时仰角十几度就被天顶色冲淡，实测晨昏只剩贴地一条线）
  '    float t = pow(clamp(up, 0.0, 1.0), 1.25);',
  '    col = mix(uHorizon, uZenith, t);',
  // 地平线以下（飞天/高台俯视时可见）：压暗一档，避免下半球与上半球同样亮
  '    col = mix(col, uHorizon * 0.68, smoothstep(0.0, -0.25, up));',
  // 天体方向光晕：宽晕（pow 5）+ 紧核（pow 32），晨昏在地平线拉出暖带
  '    float sd = max(dot(d, normalize(uHaloDir)), 0.0);',
  '    float halo = (pow(sd, 5.0) * 0.55 + pow(sd, 32.0) * 0.45) * uHaloStrength;',
  '    col += uHaloColor * halo;',
  '  }',
  '  gl_FragColor = vec4(col, 1.0);',
  '  #include <tonemapping_fragment>',
  '  #include <colorspace_fragment>',
  '}'
].join('\n');

// 创建天空球材质（替换旧的 MeshBasicMaterial 纯色球）
export function createSkyMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uZenith: { value: new THREE.Color(0.45, 0.70, 1.0) },
      uHorizon: { value: new THREE.Color(0.45, 0.70, 1.0) },
      uHaloDir: { value: new THREE.Vector3(0, 1, 0) },
      uHaloColor: { value: new THREE.Color(1.0, 0.7, 0.4) },
      uHaloStrength: { value: 0 },
      uMode: { value: 0 },
    },
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    side: THREE.BackSide,
    fog: false,
    depthWrite: true,
  });
}
