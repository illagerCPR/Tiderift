// entityLight.js -- 实体光照采样与写入（Build 59 R2 重写）
// 背景：B22 起实体走"Lambert 场景光 + CPU 颜色染色"（v = 0.55 + 0.45 × max(天光×昼夜, 方块光)），
// 与地形的体素光 shader 是两套公式——同格火把下方块/怪/手/粒子四种亮度。
// B59 R2 起：实体材质换成 EntityMaterial（Basic + 注入），本文件退化为**采样器**——
// 按实体所在格取体素光，用与地形片元完全相同的式子（完整档 LightingModel.evaluate 的曲线，
// 关闭/基础档沿用旧线性式，与同档地形保持一致）算出 ambient，再写入材质的 uniform；
// 方向项/阴影/受击闪光都在材质注入里做，这里不再调制颜色或 emissive。
import * as THREE from 'three';
import { VoxelLightUniforms } from './VoxelLight.js';
import { evaluate, skyLevelCurve } from './light/LightingModel.js';
import { paletteColor } from '../core/BlockLightColor.js';

// 实体色号 → RGB 的复用缓冲（每帧每实体写一次，避免分配）
const _tint = { r: 1, g: 1, b: 1 };
import { writeEntityLight, hasEntityShading } from './light/EntityMaterial.js';

// 采样体素光，写入 out 并返回：r/g/b = 该格的 ambient 光色（含亮度曲线/昼夜/火光色/抬底），
// sky = 天光门控系数（0..1，供材质决定方向项与阴影权重强弱），skyL/blkL = 原始归一化级别。
// world 缺失（存档切换间隙）时原样返回，调用方保持上一帧的光照。
// 备注：日夜系数直接读共享 uniform uDayLight（Game.update 每帧写入、已含维度覆盖），
// 因此不再需要传 Sky 实例；第二个参数保留只为兼容既有调用签名。
export function sampleEntityLight(world, sky, pos, out = { r: 1, g: 1, b: 1 }) {
  if (!world) return out;
  const bx = Math.floor(pos.x), by = Math.floor(pos.y + 0.5), bz = Math.floor(pos.z);
  // 光级归一化并钳到 [0,1]（脏世界/未初始化区块可能给出 NaN 或越界值）
  const skyL = _level(world.getSkyLight(bx, by, bz));
  const blkL = _level(world.getBlockLightAt(bx, by, bz));
  const u = VoxelLightUniforms;
  const dayLight = u.uDayLight.value;
  const minLight = u.uMinLight.value;
  const full = u.uLightMode.value > 0.5;
  let sr, sg, sb;
  if (full) {
    // 完整档：与地形片元同一条曲线（LightingModel.evaluate 就是它的 JS 镜像）
    // B60 R2：实体取同格色号（与地形同源）——火把旁的怪/手持物泛橙、海晶灯旁泛青；
    // 未染色（0）或关闭彩色时回落 uTorchTint，与关闭档同一观感
    let blockTint = u.uTorchTint.value;
    if (u.uColoredLight.value > 0.5 && typeof world.getBlockLightColor === 'function') {
      const ci = world.getBlockLightColor(bx, by, bz);
      if (ci) blockTint = paletteColor(ci, _tint);
    }
    evaluate(skyL, blkL, {
      dayLight,
      sunTint: u.uSunTint.value,
      blockTint,
      minLight,
    }, out);
    sr = out.r; sg = out.g; sb = out.b;
  } else {
    // 关闭/基础档：逐字保留旧线性式（与同档地形一致，切档零观感割裂）
    const t = u.uSunTint.value, tor = u.uTorchTint.value;
    const lr = Math.max(t.r * skyL * dayLight, tor.r * blkL);
    const lg = Math.max(t.g * skyL * dayLight, tor.g * blkL);
    const lb = Math.max(t.b * skyL * dayLight, tor.b * blkL);
    sr = minLight + (1 - minLight) * lr;
    sg = minLight + (1 - minLight) * lg;
    sb = minLight + (1 - minLight) * lb;
    out.r = sr; out.g = sg; out.b = sb;
  }
  out.sky = Math.min(1, (full ? skyLevelCurve(skyL) : skyL) * dayLight);
  out.skyL = skyL;
  out.blkL = blkL;
  return out;
}

function _level(raw) {
  const v = raw / 15;
  if (!Number.isFinite(v)) return 0;
  return v > 0 ? (v < 1 ? v : 1) : 0;
}

const _sample = { r: 1, g: 1, b: 1, sky: 1, skyL: 1, blkL: 0 };
const _base = new THREE.Color();

// 把当前格的光写进一批材质的 uniform（去重：整只怪的部件共用同一材质，只写一次）。
// entries 接受 Mesh / Mesh 数组 / undefined 混排；材质没有实体光照注入时走旧 CPU 染色回退
// （渐进迁移期与调试用，正常路径不应命中）。
export function applyEntityLight(world, sky, pos, ...entries) {
  if (!world) return;
  sampleEntityLight(world, sky, pos, _sample);
  _write(_sample, entries);
}

function _write(sample, entries) {
  for (const entry of entries) {
    if (!entry) continue;
    if (entry.isMesh) { _writeMesh(entry, sample); continue; }
    if (entry.isObject3D) { entry.traverse((c) => { if (c.isMesh) _writeMesh(c, sample); }); continue; }
    for (const mesh of entry) {
      if (!mesh) continue;
      if (mesh.isMesh) { _writeMesh(mesh, sample); continue; }
      if (mesh.isObject3D) mesh.traverse((c) => { if (c.isMesh) _writeMesh(c, sample); });
    }
  }
}

function _writeMesh(mesh, sample) {
  const mat = mesh.material;
  if (Array.isArray(mat)) { for (const m of mat) _writeMaterial(m, sample); return; }
  _writeMaterial(mat, sample);
}

function _writeMaterial(mat, sample) {
  if (!mat || !mat.color && !hasEntityShading(mat)) return;
  if (hasEntityShading(mat)) {
    writeEntityLight(mat, sample, sample.sky);
    return;
  }
  // 回退：把光色乘进材质基色（基色首帧快照，每帧从基色重算，不累积）
  if (!mat.color) return;
  let base = mat.userData.entityLightBase;
  if (!base) base = mat.userData.entityLightBase = mat.color.clone();
  _base.setRGB(sample.r, sample.g, sample.b);
  mat.color.copy(base).multiply(_base);
}
