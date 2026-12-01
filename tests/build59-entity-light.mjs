// build59-entity-light.mjs -- Build 59 R2 实体光照统一回归（纯 node）
// 断言分五组：
//   ① 材质工厂：Basic 底座 + 注入挂上（onBeforeCompile 不是基类空实现）/ 参数透传 / 独立状态
//   ② 克隆：Material.copy 不复制 onBeforeCompile 的陷阱 —— cloneEntityMaterial 必须重挂注入，
//      且克隆体与原件的光照/闪光状态互不影响（否则所有实例串光）
//   ③ 写入与闪光：writeEntityLight / setEntityFlash 的取值、钳制、无注入材质回退
//   ④ 采样：与地形同式（关闭/基础档线性 + 抬底）、完整档走曲线、天光门控、脏输入安全
//   ⑤ 接线绊线：src 里再无 MeshLambertMaterial、七处接入、手持物克隆与释放、掉落物取光
import * as THREE from 'three';
import { readFileSync, readdirSync, statSync } from 'fs';
import {
  createEntityMaterial, cloneEntityMaterial, hasEntityShading,
  writeEntityLight, setEntityFlash,
} from '../src/render/light/EntityMaterial.js';
import { sampleEntityLight, applyEntityLight } from '../src/render/entityLight.js';
import { VoxelLightUniforms } from '../src/render/VoxelLight.js';
import { ok, finish } from './harness.mjs';

const srcOf = (p) => readFileSync(new URL(p, import.meta.url), 'utf-8');
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

// 读取材质的注入状态（production 代码用 WeakMap，测试从 onBeforeCompile 行为反推）
function uniformsOf(mat) {
  const captured = { uniforms: {}, vertex: '', fragment: '' };
  const shader = {
    uniforms: {},
    vertexShader: [
      '#include <common>', '#include <begin_vertex>', '#include <worldpos_vertex>',
      'void main(){}',
    ].join('\n'),
    fragmentShader: [
      '#include <common>', '#include <color_fragment>', 'void main(){}',
    ].join('\n'),
  };
  mat.onBeforeCompile(shader, {});
  captured.uniforms = shader.uniforms;
  captured.vertex = shader.vertexShader;
  captured.fragment = shader.fragmentShader;
  return captured;
}

// ── ① 材质工厂 ─────────────────────────────────────────────────────────
{
  const mat = createEntityMaterial({ map: null, color: 0x336699, alphaTest: 0.5, side: THREE.DoubleSide });
  ok(mat.isMeshBasicMaterial === true, '底座是 MeshBasicMaterial（不吃场景光，不会把洞穴照亮）');
  ok(typeof mat.onBeforeCompile === 'function' && mat.onBeforeCompile.length >= 1,
    'onBeforeCompile 已挂上注入');
  ok(hasEntityShading(mat), 'hasEntityShading 认得该材质');
  ok(mat.alphaTest === 0.5 && mat.side === THREE.DoubleSide, '参数透传（alphaTest / side）');
  ok(mat.color.getHex() === 0x336699, '颜色透传');
  ok(mat.customProgramCacheKey() === 'entity-material-v1',
    '自定义 program 缓存键（不与地形注入误命中同一个 program）');

  const cap = uniformsOf(mat);
  ok(!!cap.uniforms.uEntityLight && !!cap.uniforms.uEntitySky && !!cap.uniforms.uEntityFlash,
    '注入挂载 uEntityLight / uEntitySky / uEntityFlash');
  ok(cap.uniforms.uSunDir === VoxelLightUniforms.uSunDir, '太阳方向与地形共享同一份 uniform 引用');
  ok(cap.vertex.includes('vNrmE') && cap.vertex.includes('vWPosE'), '顶点侧输出世界法线/世界坐标');
  ok(cap.fragment.includes('uEntityLight') && cap.fragment.includes('uEntityFlash'),
    '片元侧使用光照与闪光 uniform');
  ok(cap.fragment.includes('USE_SHADOWMAP'), '片元侧带太阳阴影通道（实体接收影子）');
  ok(cap.vertex.includes('shadowmap_pars_vertex') && cap.vertex.includes('#include <shadowmap_vertex>'),
    '顶点侧带 shadow map 三件套（Basic 需手工补 objectNormal/transformedNormal）');

  // 两份材质的状态互不影响
  const a = createEntityMaterial({ color: 0xffffff });
  const b = createEntityMaterial({ color: 0xffffff });
  const ua = uniformsOf(a).uniforms, ub = uniformsOf(b).uniforms;
  ua.uEntityLight.value.setRGB(0.1, 0.2, 0.3);
  ok(ub.uEntityLight.value.r === 1, '不同材质的光照状态相互独立（无共享 uniform）');
  ok(hasEntityShading(a) && hasEntityShading(b), '两份材质各自登记');
}

// ── ② 克隆 ─────────────────────────────────────────────────────────────
{
  const src = createEntityMaterial({ color: 0xff8800, alphaTest: 0.5 });
  writeEntityLight(src, { r: 0.4, g: 0.5, b: 0.6 }, 0.7);
  setEntityFlash(src, 0.3, new THREE.Color(1, 0, 0));
  const copy = cloneEntityMaterial(src);
  ok(copy !== src && copy.isMeshBasicMaterial, '克隆出新材质');
  ok(copy.alphaTest === 0.5 && copy.color.getHex() === 0xff8800, '克隆保留材质参数');
  ok(hasEntityShading(copy), '克隆体重新登记（WeakMap 状态表不是共享的）');
  // 陷阱回归：Material.copy 不复制 onBeforeCompile
  const naive = src.clone();
  const naiveShader = { uniforms: {}, vertexShader: '#include <common>\n#include <begin_vertex>\n#include <worldpos_vertex>', fragmentShader: '#include <common>\n#include <color_fragment>' };
  naive.onBeforeCompile(naiveShader, {});
  ok(!naiveShader.uniforms.uEntityLight,
    '反证：直接 material.clone() 会丢注入（Material.copy 不复制 onBeforeCompile）');

  const cu = uniformsOf(copy).uniforms;
  ok(near(cu.uEntityLight.value.r, 0.4, 1e-6) && near(cu.uEntitySky.value, 0.7, 1e-6),
    '克隆体复制了当前光照状态');
  ok(near(cu.uEntityFlash.value, 0.3, 1e-6), '克隆体复制了闪光状态');
  writeEntityLight(copy, { r: 1, g: 1, b: 1 }, 1);
  ok(near(uniformsOf(src).uniforms.uEntityLight.value.r, 0.4, 1e-6),
    '改写克隆体不影响原件（不串光）');
}

// ── ③ 写入与闪光 ───────────────────────────────────────────────────────
{
  const mat = createEntityMaterial({ color: 0xffffff });
  const u = uniformsOf(mat).uniforms;
  ok(writeEntityLight(mat, { r: 0.2, g: 0.4, b: 0.6 }, 0.25) === true, 'writeEntityLight 命中返回 true');
  ok(near(u.uEntityLight.value.r, 0.2, 1e-6) && near(u.uEntityLight.value.g, 0.4, 1e-6)
    && near(u.uEntityLight.value.b, 0.6, 1e-6), 'light 三分量写入');
  ok(near(u.uEntitySky.value, 0.25, 1e-6), '天光门控写入');

  setEntityFlash(mat, 0.5);
  ok(near(u.uEntityFlash.value, 0.5, 1e-6), '闪光量写入');
  ok(near(u.uEntityFlashColor.value.r, 1, 1e-6) && near(u.uEntityFlashColor.value.g, 0.1, 1e-6),
    '默认闪光色为受击红');
  setEntityFlash(mat, 5);
  ok(near(u.uEntityFlash.value, 1, 1e-6), '闪光量钳到 1（不会过曝成纯色块）');
  setEntityFlash(mat, -3);
  ok(near(u.uEntityFlash.value, 0, 1e-6), '负闪光量钳到 0');
  setEntityFlash(mat, 0.2, new THREE.Color(1, 0.5, 0));
  ok(near(u.uEntityFlashColor.value.g, 0.5, 1e-6), '自定义闪光色（燃烧火光）');

  const plain = new THREE.MeshBasicMaterial({ color: 0xffffff });
  ok(hasEntityShading(plain) === false, '普通材质不登记');
  ok(writeEntityLight(plain, { r: 1, g: 1, b: 1 }, 1) === false, '普通材质写入返回 false（走回退）');
  setEntityFlash(plain, 0.5);
  ok(true, '普通材质闪光不抛（回退路径安全）');
}

// ── ④ 采样 ─────────────────────────────────────────────────────────────
{
  const floor = VoxelLightUniforms.uMinLight.value;
  const prevMode = VoxelLightUniforms.uLightMode.value;
  const world = (sky, blk) => ({ getSkyLight: () => sky, getBlockLightAt: () => blk });
  const pos = new THREE.Vector3(0.5, 64, 0.5);
  const dayLight = VoxelLightUniforms.uDayLight.value;

  // 关闭/基础档：与地形同一式（线性 × 昼夜，再抬底）
  VoxelLightUniforms.uLightMode.value = 0;
  const lit = sampleEntityLight(world(15, 0), null, pos);
  ok(near(lit.r, floor + (1 - floor) * dayLight, 1e-6),
    '关闭档：天光满格 = 线性×昼夜 + 抬底（与地形同式）');
  ok(near(lit.sky, Math.min(1, dayLight), 1e-6), '天光门控 = 天光×昼夜（关闭档不用曲线）');
  const dark = sampleEntityLight(world(0, 0), null, pos);
  ok(near(dark.r, floor, 1e-6) && near(dark.g, floor, 1e-6), '全黑格落到 uMinLight 地板');
  const torch = sampleEntityLight(world(0, 15), null, pos);
  ok(torch.r > torch.g && torch.g > torch.b, '火把格偏暖（r > g > b）');

  // 完整档：走曲线 LUT（天光中段被压暗，火光略提亮）
  VoxelLightUniforms.uLightMode.value = 1;
  const curved = sampleEntityLight(world(10, 0), null, pos);
  VoxelLightUniforms.uLightMode.value = 0;
  const linear = sampleEntityLight(world(10, 0), null, pos);
  ok(curved.r < linear.r, '完整档天光中段比线性更暗（暗部层次来自曲线，与地形一致）');
  VoxelLightUniforms.uLightMode.value = 1;
  const fullTorch = sampleEntityLight(world(0, 12), null, pos);
  VoxelLightUniforms.uLightMode.value = 0;
  const legacyTorch = sampleEntityLight(world(0, 12), null, pos);
  ok(fullTorch.r >= legacyTorch.r - 1e-6, '完整档火光不弱于线性（火把光池更亮）');
  VoxelLightUniforms.uLightMode.value = prevMode;

  // 脏输入 / 缺 world
  const none = sampleEntityLight(null, null, pos);
  ok(near(none.r, 1) && near(none.g, 1) && near(none.b, 1), 'world 缺失时原样返回（保持上一帧）');
  const nan = sampleEntityLight({ getSkyLight: () => NaN, getBlockLightAt: () => NaN }, null, pos);
  ok(Number.isFinite(nan.r + nan.g + nan.b), 'NaN 光级安全（不产生 NaN 像素）');

  // applyEntityLight 的入参形态：Mesh / 数组 / Group / undefined 混排
  const m1 = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), createEntityMaterial());
  const m2 = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), createEntityMaterial());
  const grp = new THREE.Group();
  grp.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), createEntityMaterial()));
  applyEntityLight(world(15, 0), null, pos, m1, [m2, null], undefined, grp);
  ok(hasEntityShading(m1.material) && hasEntityShading(m2.material), 'Mesh/数组混排均被写入');
  ok(hasEntityShading(grp.children[0].material), 'Group 直传时遍历子 mesh 写入（手持物/掉落物）');
}

// ── ⑤ 接线绊线 ─────────────────────────────────────────────────────────
{
  // src/ 下不应再有 Lambert（实体光照统一的硬标志）
  const walk = (dir, out = []) => {
    for (const name of readdirSync(dir)) {
      const p = dir + '/' + name;
      const st = statSync(p);
      if (st.isDirectory()) walk(p, out);
      else if (name.endsWith('.js')) out.push(p);
    }
    return out;
  };
  const root = new URL('../src/', import.meta.url).pathname;
  const files = walk(root);
  const codeOnly = (f) => readFileSync(f, 'utf-8')
    .split('\n').filter((ln) => !ln.trim().startsWith('//')).join('\n');
  const lambert = files.filter((f) => codeOnly(f).includes('MeshLambertMaterial'));
  ok(lambert.length === 0, 'src/ 下再无 MeshLambertMaterial（实体全部接入统一材质）');

  const sites = [
    ['../src/entity/MobManager.js', 'createEntityMaterial'],
    ['../src/entity/PlayerSkin.js', 'createEntityMaterial'],
    ['../src/entity/LocalPlayerModel.js', 'createEntityMaterial'],
    ['../src/entity/RemotePlayer.js', 'createEntityMaterial'],
    ['../src/render/FirstPersonHand.js', 'createEntityMaterial'],
    ['../src/render/HeldItemMesh.js', 'createEntityMaterial'],
  ];
  for (const [file, token] of sites) {
    ok(srcOf(file).includes(token), file.replace('../src/', '') + ' 接入统一实体材质');
  }

  const mm = srcOf('../src/entity/MobManager.js');
  ok(mm.includes('cloneEntityMaterial(mat)'), '怪物每实例用 cloneEntityMaterial（注入不丢）');
  ok(mm.includes('setEntityFlash'), '怪物受击/燃烧走闪光通道（替代 Lambert emissive）');
  ok(!/mm\.emissive/.test(mm), 'MobManager 不再直接写 emissive');

  const rp = srcOf('../src/entity/RemotePlayer.js');
  ok(rp.includes('setEntityFlash(m.material'), '远端玩家受击红光走闪光通道');
  ok(!/\.emissive\.setRGB/.test(rp), '远端玩家不再写 emissive');

  const hm = srcOf('../src/render/HeldItemMesh.js');
  ok(hm.indexOf('export function cloneForEntity') > 0, 'HeldItemMesh 提供 cloneForEntity');
  ok(hm.indexOf('export function disposeForEntity') > 0, 'HeldItemMesh 提供 disposeForEntity（克隆材质释放）');
  ok(srcOf('../src/render/DropMesh.js').includes('cloneForEntity(tpl)'),
    '掉落物模型走 cloneForEntity（每个实例独立取光）');
  ok(srcOf('../src/render/FirstPersonHand.js').includes('cloneForEntity(tpl)'),
    '第一人称手持物走 cloneForEntity');
  ok(srcOf('../src/entity/RemotePlayer.js').includes('disposeForEntity(this.heldGroup)')
    && srcOf('../src/entity/LocalPlayerModel.js').includes('disposeForEntity(this.heldGroup)'),
    '玩家离场/换手持物释放克隆材质（不漏材质）');

  const el = srcOf('../src/render/entityLight.js');
  ok(el.includes("import { evaluate, skyLevelCurve } from './light/LightingModel.js'"),
    'entityLight 复用 LightingModel（不做第二套公式）');
  ok(el.includes('u.uLightMode.value > 0.5'), 'entityLight 按档位在曲线/线性之间切换（与地形同档一致）');
}

finish();
