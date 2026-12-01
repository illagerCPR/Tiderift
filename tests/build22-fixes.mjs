// build22-fixes.mjs -- Build 22 修复批次回归（node 直跑，无需服务器）
// 断言：
//   ① overlay 双层对齐：applySkinToRig 后 ovMesh 复制 base 部件局部变换
//     （功能级——真 rig + 假 img 跑完整管线，head/臂/腿/body 逐部件位置一致 + 同父节点）
//   ② 第一人称手臂缩小：0.16×0.16×0.42（构造兜底与 applySkin 贴肤两处一致）
//   ③ 实体体素光染色：sampleEntityLight 三态数值锚点 + applyEntityLight 基色保持/不叠加
//     + 怪物/本地玩家/远端玩家/第一人称手臂四处接线绊线
//   ④ 服务器皮肤拉取管理日志：handleSkinLookup 返回 {code,note} + 路由 logAdmin('skin-fetch') 绊线
//   ⑤ i18n「Minecraft®: Java Edition档案用户名」10 包在场（旧键清除）
//   ⑥ BUILD 号随批次递增，唯一来源 src/version.js（E13：本注释不再钉数字，防漂移）
import { readFileSync } from 'fs';
import * as THREE from 'three';
import { applySkinToRig, partRects } from '../src/entity/PlayerSkin.js';
import { buildParts } from '../src/entity/RemotePlayer.js';
import { sampleEntityLight, applyEntityLight } from '../src/render/entityLight.js';
import { VoxelLightUniforms } from '../src/render/VoxelLight.js';
import { createEntityMaterial, hasEntityShading } from '../src/render/light/EntityMaterial.js';
import { ok, finish } from './harness.mjs';

function srcOf(path) { return readFileSync(new URL(path, import.meta.url), 'utf-8'); }
const near = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;

// 与 LocalPlayerModel._buildRig 同构的最小 rig（pivot 偏移/无 pivot 直挂 group 全一致）
function buildRig(model) {
  const group = new THREE.Group();
  const joints = {};
  const partsByName = {};
  for (const def of buildParts(model)) {
    const [minX, minY, minZ, maxX, maxY, maxZ] = def.box;
    const geo = new THREE.BoxGeometry(maxX - minX, maxY - minY, maxZ - minZ);
    const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: 0xffffff }));
    if (def.pivot) {
      const pivot = new THREE.Group();
      pivot.position.set(def.pivot[0], def.pivot[1], def.pivot[2]);
      mesh.position.set((minX + maxX) / 2 - def.pivot[0], (minY + maxY) / 2 - def.pivot[1], (minZ + maxZ) / 2 - def.pivot[2]);
      pivot.add(mesh);
      group.add(pivot);
      joints[def.role] = { pivot, mesh };
    } else {
      mesh.position.set((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2);
      group.add(mesh);
    }
    partsByName[def.role] = mesh;
  }
  return { group, joints, partsByName };
}

// ── ① overlay 对齐（Build 22 修复①：猫耳眼镜 bug） ──
{
  // 源码绊线：ovMesh 必须复制 base 部件的局部变换
  const ps = srcOf('../src/entity/PlayerSkin.js');
  ok(ps.includes('ovMesh.position.copy(mesh.position)'), 'applySkinToRig：ovMesh 复制 mesh.position');
  ok(ps.includes('ovMesh.rotation.copy(mesh.rotation)'), 'applySkinToRig：ovMesh 复制 mesh.rotation（防御）');

  // 功能级：经典模型完整管线
  for (const model of ['classic', 'slim']) {
    const rig = buildRig(model);
    const fakeImg = { width: 64, height: 64 }; // node 下 CanvasTexture 仅存引用，不上传 GPU
    const handle = applySkinToRig(rig, fakeImg, model);
    ok(handle && handle.dispose, `${model}：applySkinToRig 返回句柄`);
    ok(Array.isArray(rig.overlayMeshes) && rig.overlayMeshes.length === 6,
      `${model}：6 个部件全部生成 overlay`);
    // 逐部件：overlay 与 base 同父节点 + 局部位置一致（错位 bug 的直接断言）
    const expected = {
      head: [0, 0.25, 0],     // pivot 颈部 y=1.5，头中心 1.75
      body: [0, 1.125, 0],    // 无 pivot，相对 group 的中心偏移
      armR: [0, -0.25, 0],    // pivot 肩 y=1.375，臂中心 1.125
      armL: [0, -0.25, 0],
      legR: [0, -0.375, 0],   // pivot 髋 y=0.75，腿中心 0.375
      legL: [0, -0.375, 0],
    };
    for (const [key, exp] of Object.entries(expected)) {
      const base = rig.partsByName[key];
      // overlay 的定位方式：与 base 同父节点、在 overlayMeshes 内且不是 base 本身
      //（head/臂/腿的 pivot 子节点恰为 [base, overlay]；body 的 overlay 是 group 根下唯一 overlay）
      const ovMesh = rig.overlayMeshes.find((m) => m !== base && m.parent === base.parent);
      ok(!!ovMesh, `${model}/${key}：overlay 在场且与 base 同父节点`);
      ok(near(ovMesh.position.x, exp[0]) && near(ovMesh.position.y, exp[1]) && near(ovMesh.position.z, exp[2]),
        `${model}/${key}：overlay 局部位置 (${ovMesh.position.x},${ovMesh.position.y},${ovMesh.position.z}) = (${exp})`);
      ok(near(ovMesh.scale.y, (partRects(model)[key].dims.h + 0.5) / partRects(model)[key].dims.h),
        `${model}/${key}：overlay 外扩 0.5px 壳比例不变`);
    }
    // head overlay 壳必须挂在颈部 pivot（而不是 group 根），随头部俯仰运动
    ok(rig.overlayMeshes.some((m) => m.parent === rig.joints.head.pivot), `${model}：head overlay 挂 head pivot`);
    handle.dispose();
    ok(rig.overlayMeshes.length === 0, `${model}：dispose 清空 overlay`);
  }
}

// ── ② 第一人称手臂尺寸（Build 22 修复②） ──
{
  const src = srcOf('../src/render/FirstPersonHand.js');
  // B41：手臂盒长轴改为 Y（0.16×0.42×0.16），尺寸收敛成文件头常量，几何由 buildPartBox 生成
  ok(src.includes('const ARM_W = 0.16') && src.includes('const ARM_DEPTH = 0.16') && src.includes('const ARM_LEN = 0.42'),
    '手臂截面 0.16×0.16、臂长 0.42（Build 22 缩小后的尺寸保持）');
  ok(src.includes("buildPartBox('armR'"), '手臂几何走 buildPartBox（与第三人称同一套皮肤 UV，B41）');
  ok(!src.includes('0.25, 0.25, 0.5'), '旧尺寸 0.25×0.25×0.5 已移除');
  ok(!src.includes('new THREE.BoxGeometry(0.16, 0.16, 0.42)'), 'B41 前的 Z 长轴几何已移除');
  const posCount = src.split('this.armMesh.position.set(0, -0.07, 0.30)').length - 1;
  ok(posCount === 2, `手臂挂位 (0,-0.07,0.30) 恰好两处，当前 ${posCount}`);
  ok(!src.includes('0.13, 0.13, 0.48'), 'Build 21 前旧兜底几何已同步，不再残留双尺寸');
}

// ── ③ 实体体素光采样（Build 22 修复③；Build 59 R2 重写口径） ──
// R2 起实体材质换成 EntityMaterial（Basic + 注入），entityLight.js 退化为采样器：
// 采样值 = **与地形片元同一个式子**（关闭/基础档旧线性式、完整档曲线 LUT），
// 不再是 Lambert 时代的 v = 0.55 + 0.45×l（那套让实体与地形两套光照并存）。
{
  const torchWorld = { getSkyLight: () => 0, getBlockLightAt: () => 15 }; // 黑暗洞穴火把旁
  const darkWorld = { getSkyLight: () => 0, getBlockLightAt: () => 0 };   // 全黑
  const dayWorld = { getSkyLight: () => 15, getBlockLightAt: () => 0 };   // 正午地表
  const nightSky = { getLightLevel: () => 0 };
  const daySky = { getLightLevel: () => 1 };
  const floor = VoxelLightUniforms.uMinLight.value; // 关闭档走旧线性式 + 抬底（与地形同式）
  const mix = (v) => floor + (1 - floor) * v;

  const tTorch = sampleEntityLight(torchWorld, nightSky, new THREE.Vector3(0, 64, 0));
  ok(near(tTorch.r, mix(1.0), 1e-9) && near(tTorch.g, mix(0.82), 1e-9) && near(tTorch.b, mix(0.58), 1e-9),
    '火把旁（夜）= 火光色 × 抬底（与地形同一式）');
  ok(tTorch.r > tTorch.g && tTorch.g > tTorch.b, '方块光暖色：r > g > b');
  const tDark = sampleEntityLight(darkWorld, nightSky, new THREE.Vector3(0, 64, 0));
  ok(near(tDark.r, floor, 1e-9) && near(tDark.g, floor, 1e-9) && near(tDark.b, floor, 1e-9),
    '全黑格 = uMinLight 地板（与地形同样留一点轮廓）');
  const tDay = sampleEntityLight(dayWorld, daySky, new THREE.Vector3(0, 64, 0));
  ok(near(tDay.r, 1, 1e-9) && near(tDay.g, 1, 1e-9) && near(tDay.b, 1, 1e-9), '正午地表：全亮中性色');
  ok(near(tDay.sky, 1, 1e-9) && near(tDark.sky, 0, 1e-9), '天光门控系数 sky：地表 1 / 洞穴 0（方向项与阴影权重用）');
  // 混合态：天光 10/15 × 昼 0.5 = 0.333 < 方块光 6/15 = 0.4 → 取方块光
  const mixWorld = { getSkyLight: () => 10, getBlockLightAt: () => 6 };
  const tMix = sampleEntityLight(mixWorld, { getLightLevel: () => 0.5 }, new THREE.Vector3(0, 64, 0));
  ok(tMix.g > floor, '混合光照有光（不会掉到地板）');
  const noWorld = sampleEntityLight(null, daySky, new THREE.Vector3(0, 64, 0));
  ok(near(noWorld.r, 1) && near(noWorld.g, 1) && near(noWorld.b, 1), 'world 缺失时原样返回（安全跳过）');

  // 写入：EntityMaterial 走 uniform，不再改颜色；无注入的材质走旧 CPU 染色回退
  const em = createEntityMaterial({ color: 0xff0000 });
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), em);
  const base = em.color.clone();
  ok(hasEntityShading(em), 'createEntityMaterial 产出带光照注入的材质');
  applyEntityLight(torchWorld, nightSky, new THREE.Vector3(0, 64, 0), mesh);
  ok(em.color.equals(base), '实体材质颜色不被改写（光照走 uniform，贴图/基色保持原样）');
  const legacyMat = new THREE.MeshLambertMaterial({ color: 0xff0000 });
  const legacyMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), legacyMat);
  applyEntityLight(torchWorld, nightSky, new THREE.Vector3(0, 64, 0), legacyMesh);
  ok(near(legacyMat.color.r, base.r * mix(1.0), 1e-9) && legacyMat.color.g < 1,
    '未注入材质走 CPU 染色回退（渐进迁移/调试安全网）');
  // 数组项与 undefined 混合、单 mesh 直传、Group 直传三种入参形态
  const g2 = createEntityMaterial({ color: 0xffffff });
  const grp = new THREE.Group();
  grp.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), g2));
  applyEntityLight(dayWorld, daySky, new THREE.Vector3(0, 64, 0), [mesh, null], legacyMesh, undefined, grp);
  ok(true, '数组/单 mesh/undefined/Group 混合入参不抛');
  applyEntityLight(null, null, new THREE.Vector3(0, 64, 0), mesh);
  ok(true, 'world 缺失时整段跳过');

  // 接线绊线：四处模型/怪物每帧调用
  ok(srcOf('../src/entity/LocalPlayerModel.js').includes('applyEntityLight(this.game.world'),
    'LocalPlayerModel 第三人称接入体素光');
  ok(srcOf('../src/entity/RemotePlayer.js').includes('applyEntityLight(this.game.world'),
    'RemotePlayer 联机远端玩家接入体素光');
  const fpH = srcOf('../src/render/FirstPersonHand.js');
  ok(fpH.includes('applyEntityLight(this.game.world'), 'FirstPersonHand 第一人称手臂接入体素光');
  const mm = srcOf('../src/entity/MobManager.js');
  ok(mm.includes('applyEntityLight(this.world, sky, mob.mesh.position, mob.meshes)'),
    'MobManager 走共享采样（单一来源）');
  ok(mm.includes('applyEntityLight(this.world, null, drop.position, drop.inner)'),
    '掉落物也吃同一套光（B59 R2）');
  ok(!mm.includes('const v = 0.55 + 0.45 * l'), 'MobManager 内联旧公式已移除（防漂移）');
  const elCode = srcOf('../src/render/entityLight.js')
    .split('\n').filter((ln) => !ln.trim().startsWith('//')).join('\n');
  ok(!/0\.55\s*\+\s*0\.45/.test(elCode),
    '旧实体公式（0.55+0.45l）已从 entityLight 代码里移除（注释里的历史说明不算）');
}

finish();
