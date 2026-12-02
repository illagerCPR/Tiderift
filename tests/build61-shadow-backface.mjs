// build61-shadow-backface.mjs -- Build 61 背光面阴影条纹修复（纯 node 绊线）
// 背景：背光面（n·L<0）被施加上太阳阴影后，阴影贴图在方块顶面阶梯处逐 texel 翻转，
//       在雪块等浅色面上表现为水平条纹（详见 docs/archives/plan-b61.md）。
// 断言分五组：
//   ① 地形 GLSL：门控方向取「当前生效光源」（白天 sunD / 夜间 −sunD），不是直接用 sunD
//   ② 地形 GLSL：门控落在 #ifdef USE_SHADOWMAP 区内，且保留 receiveShadow / vVoxelLight.x 前置条件
//   ③ 地形 GLSL：阴影乘法式与两条取样路径（PCSS / getShadow）未被误改
//   ④ 实体材质：同源门控（nrmE / shadowLE）
//   ⑤ 负控 + 顺序：旧的无门控写法必须消失、shadowL 定义早于使用
import { readFileSync } from 'fs';
import { ok, finish } from './harness.mjs';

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

finish();
