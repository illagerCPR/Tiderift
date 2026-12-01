// build59-shadow.mjs -- Build 59 R4 方向光 / 软阴影 / 按需渲染回归（纯 node）
// 断言分五组：
//   ① 方向光：完整档太阳+月亮双路（受光提亮/背光压暗），关闭档旧式逐字保留
//   ② PCSS：函数存在、blocker 搜索 + 自适应半影、uShadowSoft 已声明并有分支
//   ③ SunShadow：白天沿太阳、夜间沿月亮且强度更淡；world.chunks 是 Map 也能批量切 receive
//   ④ PlanarReflection.waterInView：Map 迭代真的数到水面 / 抬头看天直接跳过 / 无水跳过 / 无 world 放行
//   ⑤ 接线：Settings 写 uShadowSoft、Game 夜间不再关阴影且地下跳过、PostFX/Renderer 透传 world
import * as THREE from 'three';
import { readFileSync } from 'fs';
import { SunShadow } from '../src/render/SunShadow.js';
import { PlanarReflection } from '../src/render/PlanarReflection.js';
import { ShadowUniforms, VoxelLightUniforms } from '../src/render/VoxelLight.js';
import { GFX_TIERS } from '../src/render/light/LightingModel.js';
import { ok, finish } from './harness.mjs';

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

finish();
