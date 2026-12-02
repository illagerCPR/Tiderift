// EntityMaterial.js -- 统一实体材质（Build 59 R2）：把实体/手持物接进同一套光
// 背景（B58）：地形走 MeshBasicMaterial + 体素光注入，实体却走 MeshLambertMaterial + 场景
// AmbientLight/DirectionalLight，再用 entityLight.js 做 CPU 颜色染色——同一格火把下
// 方块、怪、手、粒子是四种亮度（夜间手/怪发黑、洞穴里怪比地形亮）。光影包不存在这种割裂。
//
// 本模块的形态：**MeshBasicMaterial 底座 + 与地形同源的注入**——
//   ambient  = 实体所在格的 LightingModel.evaluate()（与地形片元同一个函数/同一份 LUT 曲线）
//   sun 项   = N·L 背光压暗（0.42 系数，与地形 shader 同口径），用 uEntitySky 门控 → 洞穴/夜里不生效
//   shadow   = 太阳阴影贴图（与地形同一套 ShadowUniforms，receiveShadow 门控）
//   flash    = 受击红闪/燃烧火光等临时叠加（替代 Lambert 的 emissive 通道）
// 全部 uniform 是 per-material（同一个材质的部件整只一起变），clone 必须走
// cloneEntityMaterial()：Material.copy() 不复制 onBeforeCompile，直接 clone 会丢掉注入。
import * as THREE from 'three';
import { VoxelLightUniforms, ShadowUniforms } from '../VoxelLight.js';

// 材质 → 光照状态。用 WeakMap 而不是 userData：userData 会被 Object3D/Material.clone 浅拷贝，
// 两份材质会指向同一个状态对象，实体之间的光就串味了。
const STATES = new WeakMap();

const DEFAULTS = {
  uEntityLight: [1, 1, 1],
  uEntitySky: 1,
  uEntityFlash: 0,
  uEntityFlashColor: [1, 0.1, 0.1],
};

function makeState() {
  return {
    uEntityLight: { value: new THREE.Color(1, 1, 1) },
    uEntitySky: { value: 1 },
    uEntityFlash: { value: 0 },
    uEntityFlashColor: { value: new THREE.Color(1, 0.1, 0.1) },
  };
}

// 顶点侧：世界法线（方向光）+ 世界坐标（阴影投影用）+ 手工补 normal 三件套
// （Basic 无 beginnormal/defaultnormal，shadowmap_vertex 需要 objectNormal/transformedNormal）
const VERT_HEAD = [
  'varying vec3 vNrmE;',
  'varying vec3 vWPosE;',
  '#include <shadowmap_pars_vertex>'
].join('\n');

const VERT_BEGIN = [
  '#include <begin_vertex>',
  'vWPosE = (modelMatrix * vec4(transformed, 1.0)).xyz;',
  'vNrmE = normalize(mat3(modelMatrix) * normal);',
  'vec3 objectNormal = vec3( normal );',
  'vec3 transformedNormal = normalMatrix * objectNormal;'
].join('\n');

const FRAG_HEAD = [
  'varying vec3 vNrmE;',
  'varying vec3 vWPosE;',
  'uniform vec3 uEntityLight;',
  'uniform float uEntitySky;',
  'uniform float uEntityFlash;',
  'uniform vec3 uEntityFlashColor;',
  'uniform vec3 uSunDir;',
  'uniform float uShadowOn;',
  'uniform float uShadowStrength;',
  'uniform bool receiveShadow;',
  '#include <packing>',
  '#include <shadowmap_pars_fragment>'
].join('\n');

// 着色主体：albedo × (ambient × 背光压暗 × 阴影) → 受击闪光混合
const FRAG_SHADE = [
  '#include <color_fragment>',
  '{',
  '  vec3 sunD = normalize(uSunDir);',
  '  vec3 nrmE = normalize(vNrmE);',
  // B59 R4：与地形同一套方向光（太阳 + 月亮；受光面提亮、背光面压暗），系数逐项同源
  '  float sunVis = smoothstep(0.0, 0.08, sunD.y) * uEntitySky;',
  '  float moonVis = smoothstep(0.0, 0.08, -sunD.y) * uEntitySky;',
  '  float ndlS = max(dot(nrmE, sunD), 0.0);',
  '  float ndlM = max(dot(nrmE, -sunD), 0.0);',
  '  float shade = 1.0 + sunVis * (0.16 * ndlS - 0.42 * (1.0 - ndlS))',
  '                  + moonVis * (0.10 * ndlM - 0.26 * (1.0 - ndlM));',
  '  vec3 lv = uEntityLight * clamp(shade, 0.10, 1.45);',
  '  #ifdef USE_SHADOWMAP',
  // B61：与地形同源门控——背光面不查阴影贴图（方向项已压暗，再乘阴影只会在贴图阶梯上抖动）
  '  vec3 shadowLE = sunD.y >= 0.0 ? sunD : -sunD;',
  '  if (uShadowOn > 0.5 && receiveShadow && uEntitySky > 0.01 && dot(nrmE, shadowLE) > 0.0) {',
  '    float sraw = getShadow(directionalShadowMap[ 0 ], directionalLightShadows[ 0 ].shadowMapSize, directionalLightShadows[ 0 ].shadowBias, directionalLightShadows[ 0 ].shadowRadius, vDirectionalShadowCoord[ 0 ]);',
  '    lv *= 1.0 - (1.0 - sraw) * uEntitySky * uShadowStrength;',
  '  }',
  '  #endif',
  '  diffuseColor.rgb = mix(diffuseColor.rgb * lv, uEntityFlashColor, uEntityFlash);',
  '}'
].join('\n');

function attachShading(material, state) {
  STATES.set(material, state);
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uEntityLight = state.uEntityLight;
    shader.uniforms.uEntitySky = state.uEntitySky;
    shader.uniforms.uEntityFlash = state.uEntityFlash;
    shader.uniforms.uEntityFlashColor = state.uEntityFlashColor;
    shader.uniforms.uSunDir = VoxelLightUniforms.uSunDir;
    // 阴影三件套与地形共用同一份引用（SunShadow.update 每帧同步值）
    shader.uniforms.uShadowOn = ShadowUniforms.uShadowOn;
    shader.uniforms.uShadowStrength = ShadowUniforms.uShadowStrength;
    shader.uniforms.directionalShadowMap = ShadowUniforms.uShadowMap;
    shader.uniforms.directionalShadowMatrix = ShadowUniforms.uShadowMatrix;
    shader.uniforms.directionalLightShadows = ShadowUniforms.uShadowPar;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + VERT_HEAD)
      .replace('#include <begin_vertex>', VERT_BEGIN)
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n#include <shadowmap_vertex>');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + FRAG_HEAD)
      .replace('#include <color_fragment>', FRAG_SHADE);
  };
  // 注入不同的材质必须各自一份 program 缓存键（默认实现取 onBeforeCompile.toString()，
  // 与地形材质同串 → 会误命中地形 program；加上自己的 tag 保证互不干扰）
  material.customProgramCacheKey = () => 'entity-material-v1';
  return material;
}

// 创建统一实体材质（参数与 MeshBasicMaterial 同名同义）
export function createEntityMaterial(opts = {}) {
  const mat = new THREE.MeshBasicMaterial({
    map: opts.map || null,
    color: opts.color !== undefined ? opts.color : 0xffffff,
    vertexColors: !!opts.vertexColors,
    transparent: !!opts.transparent,
    opacity: opts.opacity !== undefined ? opts.opacity : 1,
    alphaTest: opts.alphaTest || 0,
    side: opts.side !== undefined ? opts.side : THREE.FrontSide,
    depthWrite: opts.depthWrite !== undefined ? opts.depthWrite : true,
    fog: opts.fog !== false,
  });
  return attachShading(mat, makeState());
}

// 克隆实体材质：重新注入（Material.copy 不复制 onBeforeCompile）并复制当前光照状态
export function cloneEntityMaterial(material) {
  const clone = material.clone();
  const prev = STATES.get(material);
  const state = makeState();
  if (prev) {
    state.uEntityLight.value.copy(prev.uEntityLight.value);
    state.uEntitySky.value = prev.uEntitySky.value;
    state.uEntityFlash.value = prev.uEntityFlash.value;
    state.uEntityFlashColor.value.copy(prev.uEntityFlashColor.value);
  }
  return attachShading(clone, state);
}

// 该材质是否有实体光照注入（没有则调用方走 CPU 染色回退）
export function hasEntityShading(material) {
  return STATES.has(material);
}

// 逐材质写光照状态：light = { r, g, b }（LightingModel.evaluate 的输出），sky ∈ [0,1]
export function writeEntityLight(material, light, sky) {
  const st = STATES.get(material);
  if (!st) return false;
  st.uEntityLight.value.setRGB(light.r, light.g, light.b);
  st.uEntitySky.value = sky;
  return true;
}

// 受击/燃烧等临时闪光：amount 0..1，color 省略时用默认红。
// 与旧的 Lambert emissive 通道等价（旧代码写 emissive/emissiveIntensity）
export function setEntityFlash(material, amount, color) {
  const st = STATES.get(material);
  if (!st) {
    // 回退：仍支持给普通材质写 emissive（调试/渐进迁移期）
    if (material.emissive) {
      if (color) material.emissive.copy(color);
      material.emissiveIntensity = amount || 0;
    }
    return;
  }
  st.uEntityFlash.value = Math.max(0, Math.min(1, amount || 0));
  if (color) st.uEntityFlashColor.value.copy(color);
}
