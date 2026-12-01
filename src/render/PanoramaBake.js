// PanoramaBake.js -- 全景图烘焙工具（dev，URL ?bake-panorama=1 触发）
// 在固定种子世界的单一机位，用 6 个 90° 方向各渲染一张 512²，导出 JPEG dataURL。
// 产物保存为 res/panorama/{px,nx,py,ny,pz,nz}.jpg，由 Panorama 播放器加载（贴 cubemap 球面旋转播放）。
// 烘焙时云层隐藏（播放器单独叠加动态云），体素光定格上午。
// Build 25 返工：机位回归"同一地点"（六面共享一个 center → cubemap 连续无分界），
// 选点改为多群系交界（蘑菇岛边缘优先入镜）；烘焙世界禁用结构生成 → 画面零建筑。
// Build 57：全景改为"额外内容展示"——世界清单开启工业+魔法并恢复结构生成，
// 优先找一对相邻的潮工断坊与主世界回响遗迹，机位放在两者连线的延长线上，让两处
// 新内容同框；找不到成对结构时退回 B25 的多群系交界选点。仍是单机位六面 → 连续无分界。
// 完整光照增强档（ACES+PostFX+真反射+太阳阴影，4 子项全开）沿用 Build 24 接线。
import * as THREE from 'three';
import { World } from '../core/World.js';
import { CHUNK_SIZE } from '../core/Chunk.js';
import { ChunkMeshBuilder } from './ChunkMesh.js';
import { Sky } from './Sky.js';
import { SVGTextures } from './SVGTextures.js';
import { BlockSVGDefinitions } from '../blocks/BlockDefs.js';
import { ItemSVGDefinitions } from '../items/ItemDefs.js';
import { VoxelLightUniforms, GfxState, ShadowUniforms } from './VoxelLight.js';
import { PostFX } from './PostFX.js';
import { SunShadow } from './SunShadow.js';
import { Biomes } from '../world/biomes.js';

export const PANO_SIZE = 512;
const SEED = 193;              // B57：该种子下潮工断坊(168,152)与回响遗迹(168,136)仅隔 16 格
const RADIUS = 5;
// B57：全景要展示的额外内容清单（工业 + 魔法双开；结构生成随之恢复）
const EXTRA_CONTENT = Object.freeze({ schema: 1, industry: true, magic: true });

// 六面拍摄方向（普通 2D 语义：up 正常，天在图上方；py/ny 特殊 up 由播放端 BoxGeometry UV 校准）
const FACES = [
  ['px', [1, 0, 0], [0, 1, 0]],
  ['nx', [-1, 0, 0], [0, 1, 0]],
  ['py', [0, 1, 0], [0, 0, -1]],
  ['ny', [0, -1, 0], [0, 0, 1]],
  ['pz', [0, 0, 1], [0, 1, 0]],
  ['nz', [0, 0, -1], [0, 1, 0]],
];

// 自上而下找第一格非空气（实际地表，含树/植被/雪层）
function surfaceTop(world, x, z) {
  for (let y = 110; y > 30; y--) {
    const id = world.getBlock(x, y, z);
    if (id !== 0) return { y, name: (BlockRegistry.getById(id) || {}).name || '' };
  }
  return { y: 40, name: '' };
}

// 群系机位纯函数扫描：从原点向外环形步进（步长 24），返回首个满足
// "本体+八向探针同群系、陆地、平整"的代表点（用于求蘑菇岛斑块锚点）。
function pickBiomeSpot(gen, biomeId, maxR = 6000, maxSlope = 10) {
  const probe = [[12, 0], [-12, 0], [0, 12], [0, -12], [8, 8], [-8, 8], [8, -8], [-8, -8]];
  for (let r = 0; r <= maxR; r += 24) {
    const steps = Math.max(1, Math.round((r * Math.PI * 2) / 24));
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      const x = Math.round(Math.cos(a) * r), z = Math.round(Math.sin(a) * r);
      if (gen.getBiome(x, z) !== biomeId) continue;
      const h = gen.getBaseHeight(x, z);
      if (h < 62 || h > 90) continue;
      let ok = true, minH = h, maxH = h;
      for (const [dx, dz] of probe) {
        if (gen.getBiome(x + dx, z + dz) !== biomeId) { ok = false; break; }
        const hh = gen.getBaseHeight(x + dx, z + dz);
        if (hh < 60) { ok = false; break; }
        minH = Math.min(minH, hh); maxH = Math.max(maxH, hh);
      }
      if (ok && maxH - minH <= maxSlope) return { x, z, h };
    }
  }
  return null;
}

// 单机位选点：找"多群系交界"——同一地点六面连续拍摄（cubemap 无分界）的前提下
// 让画面尽量覆盖多个群系。打分 = 群系多样性（24 探针 distinct）+ 蘑菇岛入镜优先
// + 陆地机位 + 距离近优先。纯函数，不生成区块。
const SPOT_PROBES = [];
for (const ring of [24, 48, 72]) {
  for (const [dx, dz] of [[ring, 0], [-ring, 0], [0, ring], [0, -ring],
    [ring * 0.71, ring * 0.71], [-ring * 0.71, ring * 0.71],
    [ring * 0.71, -ring * 0.71], [-ring * 0.71, -ring * 0.71]]) {
    SPOT_PROBES.push([Math.round(dx), Math.round(dz)]);
  }
}

function diversityScore(gen, x, z) {
  const set = new Set();
  for (const [dx, dz] of SPOT_PROBES) set.add(gen.getBiome(x + dx, z + dz));
  if (set.has(Biomes.MUSHROOM_FIELDS)) set.add('mushroom-bonus');
  return set.size;
}

function vantageOk(gen, x, z) {
  const h = gen.getBaseHeight(x, z);
  if (h < 62 || h > 84) return false; // 排除高山顶：雾中俯瞰只见远景轮廓，群系交界不可辨
  let minH = h, maxH = h;
  for (const [dx, dz] of [[12, 0], [-12, 0], [0, 12], [0, -12]]) {
    const hh = gen.getBaseHeight(x + dx, z + dz);
    if (hh < 60) return false;
    minH = Math.min(minH, hh); maxH = Math.max(maxH, hh);
  }
  return maxH - minH <= 10;
}

// B57：额外内容展示选点——找最近的一对「潮工断坊 + 主世界回响遗迹」，机位放在两者
// 连线的侧向，让两处大约呈 48° 夹角：同框且不互相遮挡（360° cubemap 仍从同一机位拍）。
// 只有一种结构时放在它斜外侧约 28 格；一处都找不到返回 null（调用方退回多群系交界选点）。
function pickExtraShowcase(gen) {
  const sm = gen && gen.structureManager;
  if (!sm) return null;
  const scan = (typeName, radiusCells) => {
    const out = [];
    for (let cx = -radiusCells; cx <= radiusCells; cx++) {
      for (let cz = -radiusCells; cz <= radiusCells; cz++) {
        const rec = sm.ensureRecord(typeName, cx, cz);
        if (rec) out.push(rec);
      }
    }
    return out;
  };
  const workshops = scan('tide_workshop', 2);
  const echoes = scan('echo_rain', 2);
  let best = null;
  for (const a of workshops) {
    for (const b of echoes) {
      const d = Math.hypot(a.ax - b.ax, a.az - b.az);
      if (!best || d < best.d) best = { d, a, b };
    }
  }
  if (best) {
    const { a, b } = best;
    const midX = (a.ax + b.ax) / 2, midZ = (a.az + b.az) / 2;
    // 机位放在两处遗迹连线的侧面，让两处呈约 48° 的夹角——同框但不互相遮挡。
    // tan(24°) 由目标夹角反推侧向距离；夹在 14~30 格之间，保证近景可辨且不糊在脸上。
    const h = Math.max(14, Math.min(30, (best.d / 2) / Math.tan((24 * Math.PI) / 180)));
    const len = best.d || 1;
    const ux = (b.ax - a.ax) / len, uz = (b.az - a.az) / len;
    const px = -uz, pz = ux;
    const cand = [
      { x: Math.round(midX + px * h), z: Math.round(midZ + pz * h) },
      { x: Math.round(midX - px * h), z: Math.round(midZ - pz * h) },
    ];
    // 选两侧里更平坦、且不在海面以下的一侧（此处尚不能加载区块，只能用地表基准高度）
    const score = (c) => {
      const h0 = gen.getBaseHeight(c.x, c.z);
      let mn = h0, mx = h0;
      for (const [ox, oz] of [[4, 0], [-4, 0], [0, 4], [0, -4]]) {
        const hh = gen.getBaseHeight(c.x + ox, c.z + oz);
        mn = Math.min(mn, hh);
        mx = Math.max(mx, hh);
      }
      return (mx - mn) * 10 + Math.max(0, 64 - h0) * 5;
    };
    cand.sort((p1, p2) => score(p1) - score(p2));
    return {
      x: cand[0].x,
      z: cand[0].z,
      focusX: Math.round(midX),
      focusZ: Math.round(midZ),
      pairDistance: best.d,
      kind: 'pair',
    };
  }
  const only = workshops[0] || echoes[0];
  if (!only) return null;
  return {
    x: only.ax + 20,
    z: only.az + 20,
    focusX: only.ax,
    focusZ: only.az,
    pairDistance: 0,
    kind: workshops.length ? 'workshop' : 'echo',
  };
}

function pickPanoramaSpot(gen) {
  let best = null;
  const consider = (x, z, dist) => {
    if (!vantageOk(gen, x, z)) return;
    const h = gen.getBaseHeight(x, z);
    const score = diversityScore(gen, x, z) * 100 - dist - Math.max(0, h - 76) * 20; // 低地优先
    if (!best || score > best.score) best = { x, z, score };
  };
  // 阶段A：蘑菇岛斑块锚点（至多 4 个，互距 >256）
  const anchors = [];
  const mushroomMaxR = 6000;
  for (let r = 0; r <= mushroomMaxR && anchors.length < 4; r += 24) {
    const steps = Math.max(1, Math.round((r * Math.PI * 2) / 24));
    for (let i = 0; i < steps && anchors.length < 4; i++) {
      const a = (i / steps) * Math.PI * 2;
      const x = Math.round(Math.cos(a) * r), z = Math.round(Math.sin(a) * r);
      if (gen.getBiome(x, z) !== Biomes.MUSHROOM_FIELDS) continue;
      if (anchors.some(p => (p.x - x) * (p.x - x) + (p.z - z) * (p.z - z) < 256 * 256)) continue;
      anchors.push({ x, z });
    }
  }
  // 阶段B：各锚点周边 0~96 格找交界带（机位可站在斑块外的相邻群系上）
  for (const p of anchors) {
    for (let r = 0; r <= 96; r += 8) {
      const steps = Math.max(1, Math.round((r * Math.PI * 2) / 8));
      for (let i = 0; i < steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        consider(Math.round(p.x + Math.cos(a) * r), Math.round(p.z + Math.sin(a) * r), r);
      }
    }
    if (best && best.score >= 500) break; // 已是高多样性交界（≥5 类），不再外扫
  }
  // 阶段C：无蘑菇交界时全局扫"普通多群系交界"（含水/河岸与群系边缘）
  if (!best || best.score < 300) {
    for (let r = 0; r <= 3000 && (!best || best.score < 300); r += 24) {
      const steps = Math.max(1, Math.round((r * Math.PI * 2) / 24));
      for (let i = 0; i < steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        consider(Math.round(Math.cos(a) * r), Math.round(Math.sin(a) * r), r);
      }
    }
  }
  // 阶段D：兜底普通平原机位
  if (!best) best = { x: 8, z: 8 };
  return best;
}

// 避水偏航：8 方向 × 3 距离采样实测地表，选水面占比最低的方向（水平面取景用）
function avoidWaterYaw(world, x0, z0) {
  let bestYaw = 0, bestW = Infinity;
  for (let k = 0; k < 8; k++) {
    const yaw = (k / 8) * Math.PI * 2;
    let w = 0;
    for (const r of [24, 40, 56]) {
      const sx = Math.round(x0 + Math.cos(yaw) * r), sz = Math.round(z0 + Math.sin(yaw) * r);
      if (surfaceTop(world, sx, sz).fluidType === 'water') w++;
    }
    if (w < bestW) { bestW = w; bestYaw = yaw; }
    if (w === 0) break;
  }
  return bestYaw;
}

// 构建烘焙场景（单机位一次成型）：禁结构 → 选点 → 加载 ±RADIUS → 建全部 mesh
async function buildWorldScene() {
  const scene = new THREE.Scene();
  const sky = new Sky(scene);
  // 雾在边缘前收掉：地形远端融进天色，遮住 ±80 格的世界边缘
  if (scene.fog) { scene.fog.near = 38; scene.fog.far = 90; }
  sky.time = 0.42; // 上午光线

  // B57：开启额外内容清单并恢复结构生成（全景要展示潮工断坊与回响遗迹）
  const world = new World(SEED, undefined, { extraContent: EXTRA_CONTENT });
  const allSvgs = { ...BlockSVGDefinitions, ...ItemSVGDefinitions };
  const { atlasTexture, atlasUV } = await SVGTextures.buildAtlas(allSvgs);
  let builder = null;
  try {
    const waterTexture = await SVGTextures.buildRepeatTexture(allSvgs['water'] || '', 'water');
    builder = new ChunkMeshBuilder(world, atlasTexture, atlasUV, waterTexture);

    console.log('[Bake] 阶段1: 图集完成(结构生成已开启; 额外内容=' + JSON.stringify(EXTRA_CONTENT) + ')');
    const showcase = pickExtraShowcase(world.generator);
    const spot = showcase || pickPanoramaSpot(world.generator);
    if (showcase) {
      console.log('[Bake] 额外内容机位: 两处遗迹间距', showcase.pairDistance,
        '机位', showcase.x, showcase.z, '焦点', showcase.focusX, showcase.focusZ);
    }
    const cx0 = Math.floor(spot.x / CHUNK_SIZE), cz0 = Math.floor(spot.z / CHUNK_SIZE);
    let i = 0;
    for (let dx = -RADIUS; dx <= RADIUS; dx++) {
      for (let dz = -RADIUS; dz <= RADIUS; dz++) {
        world.ensureChunk(cx0 + dx, cz0 + dz);
        if (++i % 4 === 0) await new Promise(r => setTimeout(r, 0));
      }
    }
    console.log('[Bake] 阶段2: 数据区块完成', world.chunks.size);
    // 相机架在脚下实测最高点上（±3 小范围；12 格探针已保证周边平整，大范围 max 会
    // 把远处的山体高度算进机位，导致"山顶俯瞰雾中远景"）
    let top = 0;
    for (let dx = -3; dx <= 3; dx++) {
      for (let dz = -3; dz <= 3; dz++) {
        top = Math.max(top, surfaceTop(world, spot.x + dx, spot.z + dz).y);
      }
    }
    const center = new THREE.Vector3(spot.x + 0.5, top + 6, spot.z + 0.5);
    // B57：展示机位时把 +Z 面正对两处遗迹（yaw=0 时 +Z 面朝 +Z 方向）；
    // 普通机位仍用避水 yaw，延续 B25 的取景口径。
    const yaw = showcase
      ? Math.atan2(showcase.focusX - showcase.x, showcase.focusZ - showcase.z)
      : avoidWaterYaw(world, spot.x, spot.z);
    if (showcase) {
      console.log('[Bake] 阶段3: 展示机位', spot.x, spot.z, '焦点朝向 yaw', yaw.toFixed(2));
    } else {
      console.log('[Bake] 阶段3: 机位选定', spot.x, spot.z, '多样性分', spot.score, '避水yaw', yaw.toFixed(2));
    }
    sky.clouds.visible = false;
    i = 0;
    for (const [, chunk] of world.chunks) {
      for (const key of ['mesh', 'waterMesh', 'lightMesh']) {
        if (chunk[key]) { scene.remove(chunk[key]); chunk[key].geometry.dispose(); chunk[key] = null; }
      }
      const meshes = builder.build(chunk);
      if (meshes.solid) { chunk.mesh = meshes.solid; scene.add(meshes.solid); }
      if (meshes.water) { chunk.waterMesh = meshes.water; scene.add(meshes.water); }
      if (meshes.light) { chunk.lightMesh = meshes.light; scene.add(meshes.light); }
      chunk.dirty = false;
      if (++i % 6 === 0) await new Promise(r => setTimeout(r, 0));
    }
    console.log('[Bake] 阶段4: mesh 完成');
    // 天空状态落地一次：天色 / 雾色 / 太阳月亮位置 / sunTint 都在 update 里初始化
    sky.setAtmosphere(true);                       // B59 R3：与游戏内完整档同一套渐变天空
    VoxelLightUniforms.uFogHeight.value = 1;
    sky.update(0.016, center);
    // 体素光定格上午
    VoxelLightUniforms.uDayLight.value = 0.10 + 0.90 * sky.getLightLevel();
    VoxelLightUniforms.uSunTint.value.copy(sky.sunTint);
    return { scene, sky, world, builder, atlasTexture, center, yaw };
  } catch (error) {
    for (const chunk of world.chunks.values()) {
      for (const key of ['mesh', 'waterMesh', 'lightMesh']) {
        if (!chunk[key]) continue;
        scene.remove(chunk[key]);
        chunk[key].geometry.dispose();
        chunk[key] = null;
      }
    }
    builder?.dispose();
    atlasTexture.dispose();
    throw error;
  }
}

// 渲染 6 面并返回 { faces: { px: dataURL, ... }, spot }
export async function bakePanorama(rendererWrapper) {
  const renderer = rendererWrapper.renderer; // Game.renderer 是封装类，THREE 实例在 .renderer
  const { scene, sky, world, builder, atlasTexture, center, yaw } = await buildWorldScene();
  const oldSize = new THREE.Vector2();
  let oldPixelRatio;
  let oldToneMapping;
  let oldShadowEnabled;
  try {
    const camera = new THREE.PerspectiveCamera(90, 1, 0.1, 1000);
    // 完整档：体积光天体在 layer 1、反射排除层水面在 layer 2（与 Game 相机分层一致）
    camera.layers.enable(1);
    camera.layers.enable(2);
    renderer.getSize(oldSize);
    oldPixelRatio = renderer.getPixelRatio();
    oldToneMapping = renderer.toneMapping;
    oldShadowEnabled = renderer.shadowMap.enabled;
    renderer.setPixelRatio(1);
    renderer.setSize(PANO_SIZE, PANO_SIZE);
    camera.aspect = 1;
    camera.updateProjectionMatrix();
    console.log('[Bake] 完整档接线: ACES + PostFX + 真反射 + 太阳阴影');
    // ---- 光照增强完整档（4 子项全开）----
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.shadowMap.enabled = true;
    const postfx = new PostFX(renderer);          // 泛光 + 体积光 + 色彩分级（512² RT 同步尺寸）
    postfx.setSceneCamera(scene, camera);
    postfx.setEnabled(true);
    postfx.reflectionEnabled = true;              // 水面真反射（planar RT）
    const sunShadow = new SunShadow(renderer);
    sunShadow.init(sky.sunLight, scene);
    sunShadow.enabled = true;
    sunShadow.setReceive(true, world);
    GfxState.shadowReceive = true;
    // HDR 提亮供泛光取源（与 Game.update 完整档同参）：光源块 2.2 / 太阳盘 1.25；日晕隐藏
    GfxState.lightBoost = 2.2;
    builder.lightMaterial.color.setScalar(2.2);
    if (sky.sun) sky.sun.material.color.setScalar(1.25);
    if (sky.sunGlow) sky.sunGlow.visible = false;
    VoxelLightUniforms.uCloudShadow.value = 0;    // 云已隐藏（播放器动态叠加），云影关闭
    VoxelLightUniforms.uLightMode.value = 1;      // B59 R1：与游戏内完整档同一套光模烘焙
    // 预热一帧：首次 shadow pass 建 map，之后 uShadowOn 生效、正式面全带影子
    sunShadow.update(center, 5);
    postfx.render(scene, camera);
    sunShadow.update(center, 5);
    ShadowUniforms.uShadowOn.value = sunShadow.ready ? 1 : 0;
    console.log('[Bake] 阶段5: 六面渲染开始 (shadow ready=' + sunShadow.ready + ')');
    const out = {};
    for (const [name, dir, up] of FACES) {
      camera.position.copy(center);
      camera.rotation.set(0, 0, 0);
      camera.up.set(up[0], up[1], up[2]);
      // 水平面按避水 yaw 绕 y 轴旋转各自的基准方向（四向保持正交）；py/ny 保持天顶/天底
      const cs = Math.cos(yaw), sn = Math.sin(yaw);
      const d = dir[1] !== 0 ? dir : [dir[0] * cs + dir[2] * sn, 0, -dir[0] * sn + dir[2] * cs];
      camera.lookAt(center.x + d[0], center.y + d[1], center.z + d[2]);
      // 逐面刷新体积光投影与 shadow 相机（map 与矩阵同帧），PostFX 链完成反射/泛光/分级
      postfx.updateGodRays(sky, camera);
      sunShadow.update(center, 5);
      postfx.render(scene, camera);
      const gl = renderer.getContext();
      const px = new Uint8Array(PANO_SIZE * PANO_SIZE * 4);
      gl.readPixels(0, 0, PANO_SIZE, PANO_SIZE, gl.RGBA, gl.UNSIGNED_BYTE, px);
      const cv = document.createElement('canvas');
      cv.width = PANO_SIZE; cv.height = PANO_SIZE;
      const ctx = cv.getContext('2d');
      const img = ctx.createImageData(PANO_SIZE, PANO_SIZE);
      for (let y = 0; y < PANO_SIZE; y++) {
        img.data.set(px.subarray(y * PANO_SIZE * 4, (y + 1) * PANO_SIZE * 4), (PANO_SIZE - 1 - y) * PANO_SIZE * 4);
      }
      ctx.putImageData(img, 0, 0);
      out[name] = cv.toDataURL('image/jpeg', 0.88);
      await new Promise(r => setTimeout(r, 0));
    }
    return { faces: out, spot: [center.x, center.y, center.z], yaw };
  } finally {
    if (oldPixelRatio !== undefined) {
      renderer.setPixelRatio(oldPixelRatio);
      renderer.setSize(oldSize.x, oldSize.y);
    }
    if (oldToneMapping !== undefined) renderer.toneMapping = oldToneMapping;
    if (oldShadowEnabled !== undefined) renderer.shadowMap.enabled = oldShadowEnabled;
    for (const chunk of world.chunks.values()) {
      for (const key of ['mesh', 'waterMesh', 'lightMesh']) {
        if (!chunk[key]) continue;
        scene.remove(chunk[key]);
        chunk[key].geometry.dispose();
        chunk[key] = null;
      }
    }
    builder.dispose();
    atlasTexture.dispose();
  }
}
