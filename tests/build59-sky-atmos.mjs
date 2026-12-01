// build59-sky-atmos.mjs -- Build 59 R3 天空渐变与大气回归（纯 node）
// 断言分五组：
//   ① stops 表数据：时间轴完整（0→1）/ 每档三分量在 [0,1] / 晨昏地平线偏暖 / 正午天顶与地平线有亮度差
//   ② sampleSkyStops：插值连续性、端点相等、越界回绕、脏输入安全、单档表兜底
//   ③ 太阳光晕色：贴地平线最暖、正午收敛、输入钳制
//   ④ 天空材质：uMode=0 平色（低档/固定天色维度与旧纯色球一致）、uMode=1 渐变、保留 tonemapping/colorspace
//   ⑤ 接线绊线：Sky 用渐变材质、雾色取地平线、Game 读 sky.skyColor、Settings 写 uFogHeight、
//      高度雾 chunk 保留原生式、天域档案带 zenith/horizon
import * as THREE from 'three';
import { readFileSync } from 'fs';
import { SKY_STOPS, sampleSkyStops, sunHaloColor, createSkyMaterial } from '../src/render/SkyGradient.js';
import { GFX_TIERS } from '../src/render/light/LightingModel.js';
import { ok, finish } from './harness.mjs';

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

finish();
