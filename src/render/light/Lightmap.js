// Lightmap.js -- 光照贴图（Build 59 R1）：把 LightingModel 的亮度曲线烘焙成 GPU 侧 LUT 纹理
// 两张 16×16 RGBA8：天光一轴（skyLut）、方块光一轴（blockLut），全部三角形共用。
// 纹理内容只取决于曲线常量（与昼夜/维度/亮度设置无关——那些仍走共享 uniform），
// 因此模块加载时构建一次即可，切档/换昼夜/改亮度都**不需要**重建。
// 采样侧见 VoxelLight.js 的 lutLevel()：坐标落在纹素中心，LinearFilter 负责级别之间的插值，
// 顶点插值出的分数级别因此得到平滑的非线性响应。
import * as THREE from 'three';
import { LUT_RES, buildSkyLutData, buildBlockLutData } from './LightingModel.js';

function makeLutTexture(data, name) {
  const tex = new THREE.DataTexture(data, LUT_RES, LUT_RES, THREE.RGBAFormat);
  tex.name = name;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.NoColorSpace; // 线性光值，不做 sRGB 解码
  tex.needsUpdate = true;
  return tex;
}

export const skyLutTexture = makeLutTexture(buildSkyLutData(), 'skyLut');
export const blockLutTexture = makeLutTexture(buildBlockLutData(), 'blockLut');
