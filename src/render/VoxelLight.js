// VoxelLight.js -- 体素光着色注入：把天光/方块光顶点属性接入 MeshBasicMaterial
// 顶点属性 voxelLight = (skyL, blockL)，均归一化 0..1
// 最终亮度 = max(uSunTint * skyL * uDayLight, uTorchTint * blockL)，再抬底 uMinLight
// uniform 对象全局共享：每帧只改这里，所有区块材质同步生效，无需重建网格
//
// 光照视觉增强（视频设置「光照增强」档位，L1 批次）：
// - 云影（基础/完整档）：solid/water 采样 Sky.cloudTex，云格下的天空光乘衰减
//   （只衰减天空光分量，火把光不受影响）；映射与 Sky 云层 offset 同源：
//   cuv = ((W.x + wind)/1536 + 0.5, W.z/1536 + 0.5)
// - 水面反射（基础/完整档）：菲涅尔天空色混合 + 太阳/月亮镜面高光 +
//   方块光暖色倒影（夜晚岸边火把/岩浆光斑）+ 两轴正弦波纹扰动
// - 平面真反射（完整档子开关，L4-A）：PlanarReflection 渲镜像场景到 RT 后，
//   顶面反射项升级为真场景倒影采样（uReflOn=0 时自动回退上述天空色路径）
// 全部效果由 uniform 开关（uCloudShadow/uWaterFx/uReflOn），着色器编译一次，切换设置零重建；
// 关闭档 uniform 归零，画面与旧管线逐字节一致。
//
// B59 光照重构（R1 光照内核）：完整档改走 Lightmap LUT（uLightMode = 1）——
// 天光/方块光级别先查 16×16 曲线贴图再做 max，暗部层次与受光面对比来自曲线本身；
// 关闭/基础档 uLightMode = 0 走原来的线性表达式（同一份 shader 里的 else 分支，逐字节不变）。
import * as THREE from 'three';
import { skyLutTexture, blockLutTexture } from './light/Lightmap.js';

// 光照增强档位状态（供材质构造期读取；切档由 applySettings/Game.update 同步既有材质）
export const GfxState = {
  lightBoost: 1.0,        // 光源块提亮系数：仅"完整"档 1.9（泛光取源增益，需提过 0.72 阈），其余档 1.0 保持现状
  shadowReceive: false    // solid mesh receiveShadow 初值（完整档+太阳阴影子开关开时 true，SunShadow 批量切换）
};

// L4-B 太阳阴影（完整档子开关 gfxShadows）：three 0.160 的 materialNeedsLights()
// 不认 MeshBasicMaterial，lights shadow uniforms 不会被挂载（探针实证 directionalShadowMatrix
// 恒 0 矩阵）——三件套在 onBeforeCompile 手工挂载（共享引用），SunShadow.update 每帧从
// sunLight.shadow 同步值。uShadowMap 数组元素在 shadow pass 首帧后才就绪（ready 门控）。
export const ShadowUniforms = {
  uShadowOn: { value: 0 },        // 影子总开关 0/1（enabled ∧ ready，Game 每帧写）
  uShadowStrength: { value: 0.5 },// 影子最大压暗比例（批次②调校）
  uShadowMap: { value: [] },      // sampler2D[]（sunLight.shadow.map.texture）
  uShadowMatrix: { value: [ new THREE.Matrix4() ] },                       // shadow 光源投影矩阵
  uShadowPar: { value: [ { shadowBias: 0, shadowNormalBias: 0, shadowRadius: 1, shadowMapSize: new THREE.Vector2(2048, 2048) } ] }
};

export const VoxelLightUniforms = {  uDayLight: { value: 1.0 },                        // 天光昼夜系数（含夜晚月光底值）
  uSunTint: { value: new THREE.Color(1, 1, 1) },    // 天光染色（晨昏偏暖/夜晚偏冷）
  uMinLight: { value: 0.035 },                      // 最低环境亮度（纯黑洞穴留一点轮廓）
  uTorchTint: { value: new THREE.Color(1.0, 0.82, 0.58) }, // 方块光暖色（未染色处的兜底色）
  // ---- B60 R2 彩色方块光（仅完整档 uColoredLight=1；关闭/基础档恒 0，走 uTorchTint）----
  uColoredLight: { value: 0 },                             // 1 = 按顶点色号染色
  // ---- B59 R1 光照内核（仅完整档 uLightMode=1 生效；关闭/基础档恒 0）----
  uLightMode: { value: 0 },                                // 0 = 旧线性管线，1 = LUT 曲线光模
  uSkyLut: { value: skyLutTexture },                       // 天光曲线 LUT（16×16，模块加载时烘焙）
  uBlockLut: { value: blockLutTexture },                   // 方块光曲线 LUT
  // ---- B59 R3 大气（仅完整档 uFogHeight=1 生效）----
  uFogHeight: { value: 0 },                                // 高度雾开关 0/1（低处更浓、高空更透）
  // ---- B59 R4 阴影质量（仅完整档 uShadowSoft=1 生效）----
  uShadowSoft: { value: 0 },                               // 1 = PCSS 软阴影（blocker 搜索 + 自适应 PCF）
  // ---- 光照视觉增强（关闭档全部无效，保持现状画面） ----
  uTime: { value: 0 },                                     // 秒（暂停即冻结，波纹静止）
  uSunDir: { value: new THREE.Vector3(0.4, 0.8, 0.2) },    // 指向太阳（归一化，Sky.sunLight.position）
  uSunColor: { value: new THREE.Color(1, 1, 1) },          // 太阳光色（晨昏暖/正午白，日落金光带）
  uSkyColor: { value: new THREE.Color(0.45, 0.7, 1.0) },   // 菲涅尔天空反射色（雾色，Sky.update 同步）
  uWind: { value: 0 },                                     // 云风偏移（Sky.wind，与云层纹理 offset 同源）
  uCloudTex: { value: null },                              // 云纹理（Sky 构造时注入）
  uCloudsY: { value: 140 },                                // 云层高度（高于此不吃云影，山巅/天域岛顶）
  uAtlasSpan: { value: new THREE.Vector2(1, 1) },           // B39：图集单 tile 跨度（片元 UV 平铺用，ChunkMeshBuilder 构造期写入）
  uCloudShadow: { value: 0 },                              // 云影开关 0/1（设置 ∧ 维度云显隐，Game 每帧写）
  uWaterFx: { value: 0 },                                  // 水面反射开关 0/1
  // ---- L4-A 平面真反射（完整档子开关，PlanarReflection 每帧写） ----
  uReflOn: { value: 0 },                                   // 反射 RT 就绪开关 0/1（0 = 走 L1 天空色回退）
  uReflMap: { value: null },                               // 反射场景 RT（半分辨率）
  uTexMatrix: { value: new THREE.Matrix4() }               // 世界坐标 → 反射 RT UV 投影
};

// 片元头：体素光 + 增强效果共用 uniform/varying 声明（未用到的会被编译器裁掉）
const FRAG_HEADER = [
  'varying vec2 vVoxelLight;',
  'varying vec3 vWorldPos;',
  'uniform float uDayLight;',
  'uniform vec3 uSunTint;',
  'uniform float uMinLight;',
  'uniform vec3 uTorchTint;',
  'uniform float uColoredLight;',
  'varying vec3 vBlockColor;',
  'uniform float uTime;',
  'uniform vec3 uSunDir;',
  'uniform vec3 uSunColor;',
  'uniform vec3 uSkyColor;',
  'uniform float uWind;',
  'uniform sampler2D uCloudTex;',
  'uniform float uCloudsY;',
  'uniform float uCloudShadow;',
  'uniform float uWaterFx;',
  'uniform float uLightMode;',
  'uniform sampler2D uSkyLut;',
  'uniform sampler2D uBlockLut;',
  'uniform float uFogHeight;',
  'uniform float uShadowSoft;'
].join('\n');

// 云影：云格下天空光乘 0.72（与云纹理 alpha 阈值 0.60 对应，块状边界与可见云对齐）
const CLOUD_SHADOW_GLSL = [
  'float cloudShadowFactor() {',
  '  if (uCloudShadow < 0.5 || vWorldPos.y >= uCloudsY) return 1.0;',
  '  vec2 cuv = vec2((vWorldPos.x + uWind) / 1536.0 + 0.5, vWorldPos.z / 1536.0 + 0.5);',
  '  float ca = texture2D(uCloudTex, cuv).a;',
  '  return 1.0 - step(0.5, ca) * 0.28;',
  '}'
].join('\n');

// B59 R1 光模：级别 → 亮度曲线查表。级别是顶点插值出的 0..1 分数，坐标对齐纹素中心
// （0/15..15/15 精确命中），中间值由 LinearFilter 插值 → 无需重建网格即得非线性响应。
const LUT_SAMPLE_GLSL = [
  'float lutLevel(sampler2D lut, float level) {',
  '  float u = (clamp(level, 0.0, 1.0) * 15.0 + 0.5) / 16.0;',
  '  return texture2D(lut, vec2(u, 0.5)).r;',
  '}'
].join('\n');

// 天光/方块光两项（solid/water 共用）：完整档查曲线 LUT，其余档走旧线性式
// B60 R2：方块光色相——顶点色（Uint8 normalized）+ 开关混合。
// 顶点色全 0（属性缺失/历史网格）时回落 uTorchTint；uColoredLight=0 时逐位等于旧式。
const BLOCK_TINT_GLSL = 'vec3 blkTint = mix(uTorchTint, length(vBlockColor) > 0.002 ? vBlockColor : uTorchTint, uColoredLight);';

const SKY_TORCH_TERMS_GLSL = [
  '  vec3 skyC;',
  '  vec3 torchC;',
  '  ' + BLOCK_TINT_GLSL,
  '  if (uLightMode > 0.5) {',
  '    skyC = uSunTint * (lutLevel(uSkyLut, vVoxelLight.x) * uDayLight);',
  '    torchC = blkTint * lutLevel(uBlockLut, vVoxelLight.y);',
  '  } else {',
  '    skyC = uSunTint * (vVoxelLight.x * uDayLight);',
  '    torchC = blkTint * vVoxelLight.y;',
  '  }',
  '  skyC *= cloudShadowFactor();'
].join('\n');

// 体素光调制（solid/water 共用基础路径）
// B59 R1：级别 → 亮度的非线性曲线走 LUT（lutLevel），曲线参数集中在 LightingModel.js；
// uLightMode = 0 的 else 分支逐字保留旧表达式（关闭/基础档画面不变）。
const VOXEL_LIGHT_GLSL = [
  '#include <color_fragment>',
  '{',
  SKY_TORCH_TERMS_GLSL,
  '  vec3 lv = max(skyC, torchC);',
  '  lv = uMinLight + (1.0 - uMinLight) * lv;',
  '  diffuseColor.rgb *= lv;',
  '}'
].join('\n');

// B59 R4 方向光：完整档太阳与月亮共用一套 N·L（受光面提亮 + 背光面压暗），
// 不再依赖 uShadowOn——关掉阴影也有立体感；关闭/基础档保留旧式（逐字一致）。
const DIRECTIONAL_GLSL = [
  '  vec3 sunD = normalize(uSunDir);',
  '  vec3 nrmW = normalize(vNrmW);',
  '  if (uLightMode > 0.5) {',
  '    float sVis = smoothstep(0.0, 0.08, sunD.y);',
  '    float mVis = smoothstep(0.0, 0.08, -sunD.y);',
  '    float ndlS = max(dot(nrmW, sunD), 0.0);',
  '    float ndlM = max(dot(nrmW, -sunD), 0.0);',
  '    float sunTerm = sVis * (0.16 * ndlS - 0.42 * (1.0 - ndlS));',
  '    float moonTerm = mVis * (0.10 * ndlM - 0.26 * (1.0 - ndlM));',
  '    skyC *= clamp(1.0 + sunTerm + moonTerm, 0.10, 1.45);',
  '  } else {',
  '    float sunVis = smoothstep(0.0, 0.08, sunD.y) * uShadowOn;',
  '    float ndl = max(dot(nrmW, sunD), 0.0);',
  '    skyC *= 1.0 - 0.40 * sunVis * (1.0 - ndl);',
  '  }'
].join('\n');

// B59 R4 PCSS 软阴影：① 8 点 blocker 搜索估平均遮挡深度 → ② 半影随"接收面到遮挡物距离"放大，
// 用 4×4 PCF 采样。近处接触阴影锐、远处长影边缘软（B58 的固定 3×3 PCF 只有 ~1 texel 宽，
// 长影边缘是一条硬边）。阴影贴图未就绪/坐标越界一律返回 1（受光）。
const PCSS_GLSL = [
  'float pcssShadow(sampler2D shadowMap, vec2 mapSize, float bias, vec4 coord) {',
  '  vec3 sc = coord.xyz / coord.w;',
  '  if (sc.x < 0.0 || sc.x > 1.0 || sc.y < 0.0 || sc.y > 1.0 || sc.z > 1.0) return 1.0;',
  '  sc.z += bias;',
  '  vec2 texel = 1.0 / mapSize;',
  // ① blocker 搜索：5 点（中心 + 4 个旋转对角），半径 6 texel。未遮挡的面只付这 5 次采样。
  '  float blockerSum = 0.0;',
  '  float blockerCount = 0.0;',
  '  vec2 base = texel * 6.0;',
  '  float d0 = unpackRGBAToDepth(texture2D(shadowMap, sc.xy));',
  '  if (d0 < sc.z - 0.0008) { blockerSum += d0; blockerCount += 1.0; }',
  '  for (int i = 0; i < 4; i++) {',
  '    float a = float(i) * 1.5707963 + 0.7853982;',
  '    vec2 off = vec2(cos(a), sin(a)) * base;',
  '    float d = unpackRGBAToDepth(texture2D(shadowMap, sc.xy + off));',
  '    if (d < sc.z - 0.0008) { blockerSum += d; blockerCount += 1.0; }',
  '  }',
  '  if (blockerCount < 0.5) return 1.0;',
  '  float avgBlocker = blockerSum / blockerCount;',
  // ② 半影随"接收面到遮挡物距离"放大 → 3×3 自适应 PCF（近处接触影锐、远处长影软）
  '  float penumbra = clamp((sc.z - avgBlocker) * 180.0 + 1.0, 1.0, 6.0);',
  '  float sum = 0.0;',
  '  for (int y = 0; y < 3; y++) {',
  '    for (int x = 0; x < 3; x++) {',
  '      vec2 o = (vec2(float(x), float(y)) - 1.0) * texel * penumbra * 0.7;',
  '      float d = unpackRGBAToDepth(texture2D(shadowMap, sc.xy + o));',
  '      sum += (d < sc.z) ? 0.0 : 1.0;',
  '    }',
  '  }',
  '  return sum / 9.0;',
  '}'
].join('\n');

// B59 R3 高度雾：迷雾按碎片高度加权——低处更浓、山巅更透（uFogHeight=0 时逐字等价于
// three 原生 <fog_fragment>，关闭/基础档画面不变）。基准海平面 58、过渡带 64 格。
const FOG_HEIGHT_GLSL = [
  '#ifdef USE_FOG',
  '  #ifdef FOG_EXP2',
  '    float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );',
  '  #else',
  '    float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );',
  '  #endif',
  '  if (uFogHeight > 0.5) {',
  '    float alt = clamp((vWorldPos.y - 58.0) / 64.0, 0.0, 1.0);',
  '    fogFactor = clamp(fogFactor * mix(1.35, 0.55, alt), 0.0, 1.0);',
  '  }',
  '  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );',
  '#endif'
].join('\n');

// 公共 uniform 挂载
function injectCommonUniforms(shader) {  shader.uniforms.uDayLight = VoxelLightUniforms.uDayLight;
  shader.uniforms.uSunTint = VoxelLightUniforms.uSunTint;
  shader.uniforms.uMinLight = VoxelLightUniforms.uMinLight;
  shader.uniforms.uTorchTint = VoxelLightUniforms.uTorchTint;
  shader.uniforms.uColoredLight = VoxelLightUniforms.uColoredLight;
  shader.uniforms.uAtlasSpan = VoxelLightUniforms.uAtlasSpan;
  shader.uniforms.uTime = VoxelLightUniforms.uTime;
  shader.uniforms.uSunDir = VoxelLightUniforms.uSunDir;
  shader.uniforms.uSunColor = VoxelLightUniforms.uSunColor;
  shader.uniforms.uSkyColor = VoxelLightUniforms.uSkyColor;
  shader.uniforms.uWind = VoxelLightUniforms.uWind;
  shader.uniforms.uCloudTex = VoxelLightUniforms.uCloudTex;
  shader.uniforms.uCloudsY = VoxelLightUniforms.uCloudsY;
  shader.uniforms.uCloudShadow = VoxelLightUniforms.uCloudShadow;
  shader.uniforms.uWaterFx = VoxelLightUniforms.uWaterFx;
  // B59 R1 光模：曲线 LUT 与模式开关（sampler 在声明后即需绑定，恒指两张 LUT）
  shader.uniforms.uLightMode = VoxelLightUniforms.uLightMode;
  shader.uniforms.uSkyLut = VoxelLightUniforms.uSkyLut;
  shader.uniforms.uBlockLut = VoxelLightUniforms.uBlockLut;
  shader.uniforms.uFogHeight = VoxelLightUniforms.uFogHeight;
  shader.uniforms.uShadowSoft = VoxelLightUniforms.uShadowSoft;
  shader.uniforms.uReflOn = VoxelLightUniforms.uReflOn;
  shader.uniforms.uReflMap = VoxelLightUniforms.uReflMap;
  shader.uniforms.uTexMatrix = VoxelLightUniforms.uTexMatrix;
  // L4-B 阴影三件套（uShadowMap/uShadowMatrix/uShadowPar）+ 开关（未用到的被编译器裁掉）
  shader.uniforms.uShadowOn = ShadowUniforms.uShadowOn;
  shader.uniforms.uShadowStrength = ShadowUniforms.uShadowStrength;
  shader.uniforms.directionalShadowMap = ShadowUniforms.uShadowMap;
  shader.uniforms.directionalShadowMatrix = ShadowUniforms.uShadowMatrix;
  shader.uniforms.directionalLightShadows = ShadowUniforms.uShadowPar;
}

// solid 材质的体素光融合 + L4-B 太阳阴影 + 太阳方向面着色：
// - 影子=太阳直射差：权重随天光 skyL 衰减，树冠下 skyL 低影子弱、洞穴自动无影，防双重变暗；
// - 方向着色：背光立面白天变暗且随太阳方向实时变化（山体/地形获得真实立体感；正午太阳近
//   头顶时所有立面 ndl→0 只剩环境分量，属物理正确）；太阳低于地平线渐隐(sunVis)、
//   夜晚(uShadowOn=0)/洞穴(skyL 低)自动无效果。方向项不依赖 shadow chunk（uShadowOn
//   是无条件声明的 uniform，基础/关闭档恒 0 = 逐字节现状）。
const VOXEL_LIGHT_SOLID_GLSL = [
  '#include <color_fragment>',
  '{',
  SKY_TORCH_TERMS_GLSL,
  DIRECTIONAL_GLSL,
  '  vec3 lv = max(skyC, torchC);',
  '  lv = uMinLight + (1.0 - uMinLight) * lv;',
  '  #ifdef USE_SHADOWMAP',
  // B61：背光面（n·L<0）不查阴影贴图。方向项已把它压暗，阴影再乘上去等于给环境光打直射阴影；
  // 而阴影贴图在方块顶面阶梯处相邻 texel 相差数格，接收面又与遮挡物只隔不到 1 格 →
  // 逐 texel 的 lit/shadow 判定在阈值两侧来回翻，PCF 平均后表现为横向条纹（雪块等浅色面最明显）。
  // 门控方向必须取「当前生效光源」：白天太阳、夜间月亮（SunShadow 在 dir.y<0 时取反），
  // 直接用 sunD 会让月光阴影整体失效。
  '  vec3 shadowL = sunD.y >= 0.0 ? sunD : -sunD;',
  '  if (uShadowOn > 0.5 && receiveShadow && vVoxelLight.x > 0.01 && dot(nrmW, shadowL) > 0.0) {',
  '    float sraw;',
  '    if (uShadowSoft > 0.5) {',
  '      sraw = pcssShadow(directionalShadowMap[ 0 ], directionalLightShadows[ 0 ].shadowMapSize, directionalLightShadows[ 0 ].shadowBias, vDirectionalShadowCoord[ 0 ]);',
  '    } else {',
  '      sraw = getShadow(directionalShadowMap[ 0 ], directionalLightShadows[ 0 ].shadowMapSize, directionalLightShadows[ 0 ].shadowBias, directionalLightShadows[ 0 ].shadowRadius, vDirectionalShadowCoord[ 0 ]);',
  '    }',
  '    lv *= 1.0 - (1.0 - sraw) * vVoxelLight.x * uShadowStrength;',
  '  }',
  '  #endif',
  '  diffuseColor.rgb *= lv;',
  '}'
].join('\n');

// B39 U-1：图集 UV 平铺采样——实体方块贪心合并后一张四边形跨多格，片元按 aUvTile.zw 平铺。
// vMapUv 仍是图集子区域坐标（未合并面 rep=(1,1)，此式退化为原采样）；
// aUvTile = (u0, v0, repU, repV)，uAtlasSpan = 单 tile 在图集中的跨度（图集为等距网格，所有 tile 等大）。
// 0.999999 压缩：避免 fract(1.0)=0 让四边形远边采到对侧纹素。
const ATLAS_TILED_MAP_GLSL = [
  '#ifdef USE_MAP',
  '  vec2 tileLocal = ( vMapUv - vUvTile.xy ) / uAtlasSpan;',
  '  tileLocal = fract( tileLocal * vUvTile.zw * 0.999999 );',
  '  vec4 sampledDiffuseColor = texture2D( map, vUvTile.xy + tileLocal * uAtlasSpan );',
  '  diffuseColor *= sampledDiffuseColor;',
  '#endif'
].join('\n');

// solid 材质：体素光 + 云影 + 太阳阴影（L4-B）
// 阴影 vertex 侧：shadowmap_pars_vertex/shadowmap_vertex 是 three 原生 chunk（自带
// USE_SHADOWMAP 防护）；Basic 无 beginnormal/defaultnormal，手工补 objectNormal/
// transformedNormal（shadowmap_vertex 用 transformedNormal 计算 shadowNormalBias 偏移）。
export function applyVoxelLight(material) {
  material.onBeforeCompile = (shader) => {
    injectCommonUniforms(shader);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 voxelLight;\nattribute vec4 aUvTile;\nattribute vec3 aBlockColor;\nvarying vec2 vVoxelLight;\nvarying vec4 vUvTile;\nvarying vec3 vBlockColor;\nvarying vec3 vWorldPos;\nvarying vec3 vNrmW;\n#include <shadowmap_pars_vertex>')
      .replace('#include <begin_vertex>', [
        '#include <begin_vertex>',
        'vVoxelLight = voxelLight;',
        'vBlockColor = aBlockColor;',
        'vUvTile = aUvTile;',
        'vWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;',
        'vNrmW = normalize(mat3(modelMatrix) * normal);',
        'vec3 objectNormal = vec3( normal );',
        'vec3 transformedNormal = normalMatrix * objectNormal;'
      ].join('\n'))
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n#include <shadowmap_vertex>');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + FRAG_HEADER + '\nvarying vec4 vUvTile;\nuniform vec2 uAtlasSpan;\nvarying vec3 vNrmW;\n' + CLOUD_SHADOW_GLSL + '\n' + LUT_SAMPLE_GLSL + '\nuniform float uShadowOn;\nuniform float uShadowStrength;\n#include <packing>\nuniform bool receiveShadow;\n#include <shadowmap_pars_fragment>\n' + PCSS_GLSL)
      .replace('#include <map_fragment>', ATLAS_TILED_MAP_GLSL)
      .replace('#include <color_fragment>', VOXEL_LIGHT_SOLID_GLSL)
      .replace('#include <fog_fragment>', FOG_HEIGHT_GLSL);
  };
}

// water 材质：体素光 + 云影 + 水面反射（菲涅尔/太阳月亮高光/方块光倒影/波纹）
// 注入点在 #include <opaque_fragment> 之后、tonemapping/colorspace/fog 之前——
// 反射高光同样被雾衰减，深夜远景不会出现突兀亮点。
export function applyVoxelLightWater(material) {
  material.onBeforeCompile = (shader) => {
    injectCommonUniforms(shader);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', [
        '#include <common>',
        'attribute vec2 voxelLight;',
        'attribute vec3 aBlockColor;',
        'varying vec2 vVoxelLight;',
        'varying vec3 vBlockColor;',
        'varying vec3 vWorldPos;',
        'varying vec3 vNrmW;',
        'uniform mat4 uTexMatrix;',
        'varying vec4 vReflUv;'
      ].join('\n'))
      .replace('#include <begin_vertex>', [
        '#include <begin_vertex>',
        'vVoxelLight = voxelLight;',
        'vBlockColor = aBlockColor;',
        'vWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;',
        'vNrmW = normalize(mat3(modelMatrix) * normal);',
        'vReflUv = uTexMatrix * vec4(vWorldPos, 1.0);'
      ].join('\n'));
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + FRAG_HEADER + '\nvarying vec3 vNrmW;\nuniform sampler2D uReflMap;\nuniform float uReflOn;\nvarying vec4 vReflUv;\n' + CLOUD_SHADOW_GLSL + '\n' + LUT_SAMPLE_GLSL)
      .replace('#include <color_fragment>', VOXEL_LIGHT_GLSL)
      .replace('#include <fog_fragment>', FOG_HEIGHT_GLSL)
      .replace('#include <opaque_fragment>', [
        '#include <opaque_fragment>',
        'if (uWaterFx > 0.5) {',
        '  vec3 V = normalize(cameraPosition - vWorldPos);',
        '  vec3 N0 = normalize(vNrmW);',
        '  float isTop = step(0.5, N0.y);',
        '  float ndv = max(dot(N0, V), 0.0);',
        '  float fresnel = pow(1.0 - ndv, 3.0);',
        // B59 R5 波纹法线：三组不同频率/相位的滚动波叠加（uTime 暂停冻结）；
        // 振幅随视角变化——正视水面平缓、掠射时起伏明显（真实水面就是这样，且不碎块状风格）
        '  float ripAmp = mix(0.030, 0.075, 1.0 - ndv);',
        '  vec2 rip = vec2(',
        '    sin(vWorldPos.x * 1.9 + uTime * 1.7) + 0.6 * sin(vWorldPos.z * 3.1 - uTime * 2.3)',
        '      + 0.35 * sin((vWorldPos.x + vWorldPos.z) * 4.3 + uTime * 3.1),',
        '    cos(vWorldPos.z * 2.3 + uTime * 1.3) + 0.6 * cos(vWorldPos.x * 2.7 + uTime * 1.9)',
        '      + 0.35 * cos((vWorldPos.x - vWorldPos.z) * 3.9 - uTime * 2.7)',
        '  ) * ripAmp;',
        '  vec3 N = mix(N0, normalize(vec3(rip.x, 1.0, rip.y)), isTop);',
        // 反射色：L4-A 有反射 RT 时顶面用真场景倒影（波纹扰动采样 + 越界回退天空色），
        // 其余（关闭/基础档、水中、侧面）维持 L1 菲涅尔天空色
        '  vec3 reflC = uSkyColor;',
        '  if (uReflOn > 0.5 && isTop > 0.5) {',
        '    vec2 ruv = vReflUv.xy / max(vReflUv.w, 0.0001);',
        '    vec2 oob = max(abs(ruv) - vec2(1.0), vec2(0.0));',
        '    float fade = 1.0 - smoothstep(0.0, 0.06, oob.x + oob.y);',
        '    vec2 suv = clamp(ruv + rip * 0.02, vec2(0.0), vec2(1.0));',
        '    reflC = mix(uSkyColor, min(texture2D(uReflMap, suv).rgb, vec3(1.0)), fade);',
        '  }',
        // 菲涅尔混合：掠射角水面混入反射色（夜晚雾色即夜空色，自动变暗）
        '  gl_FragColor.rgb = mix(gl_FragColor.rgb, reflC, mix(0.30, 0.86, fresnel));',
        // 太阳镜面高光（日照）+ 月亮镜面（夜，方向 = -uSunDir）
        '  vec3 sunD = normalize(uSunDir);',
        '  vec3 Hs = normalize(V + sunD);',
        '  float specS = pow(max(dot(N, Hs), 0.0), 160.0);',
        '  float sunVis = smoothstep(0.02, 0.10, sunD.y);',
        '  vec3 Hm = normalize(V - sunD);',
        '  float specM = pow(max(dot(N, Hm), 0.0), 220.0);',
        '  float moonVis = smoothstep(0.02, 0.10, -sunD.y);',
        // 方块光暖色倒影：vVoxelLight.y（顶点方块光）调制 glint，掠射角增强——
        // 夜晚岸边火把/岩浆在水面拉出暖色光斑
        '  vec3 Ht = normalize(V + vec3(0.15, 1.0, 0.1));',
        '  float glint = pow(max(dot(N, Ht), 0.0), 45.0);',
        '  float grazing = 0.35 + 0.65 * fresnel;',
        '  ' + BLOCK_TINT_GLSL,
        '  vec3 torchSpec = blkTint * vVoxelLight.y * glint * grazing * 1.4;',
        '  gl_FragColor.rgb += uSunColor * specS * sunVis * 1.1',
        '    + vec3(0.70, 0.76, 0.95) * specM * moonVis * 0.30',
        '    + torchSpec;',
        '}'
      ].join('\n'));
  };
}
