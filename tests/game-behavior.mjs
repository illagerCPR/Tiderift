// tests/game-behavior.mjs -- src/player/Game.js 的 node 级行为回归（轮 8 路标 B：F3 拆分回归网）
//
// 意义：F3 要拆 Game.js 上帝类，但此前 67 个套件里**没有任何一个真正跑过 Game 的运行时行为**
//   （只有 player-world.mjs 借原型调过两个方法，其余全是读源码做字符串断言）。
//   本套件把"拆分前必须保持不变"的现状行为钉成可执行断言。
//
// 覆盖面：
//   A boot（start 完成 / 无意外 console.error，PostFX 回退噪声显式窄化）
//   B 定步长帧循环（零异常 + 区块数/场景对象数落在实测带宽）
//   C 射线链（真实相机方向 → updateRaycast → selectedBlock → 创造瞬破）
//   D 生存挖掘（走真实挖掘路径逐帧累积到挖穿，不借 world.setBlock 抄近路）
//   E 重开生命周期（反复 start：投射物状态复位 + _disposeWorld 收口 + 场景对象无单调增长）
//   F 地形确定性（同 seed 两轮，固定坐标方块 id 逐点相等）
//   G 无人守契约（NetworkManager/BeaconScreen/SkinScreen 依赖但无测试守的接口）
//   H 帧耗时宽松上界（只抓灾难性回归）
//   I 首刀域行为（轮 8 步 1 迁移面：召唤 T 型结构 / 鞘翅滑翔气动 / 上升气流与风阵柱）
//
// 环境实现见 tests/lib/game-env.mjs（放 lib/ 子目录以避开 framework-guard 的单层套件扫描）。

import { assert, ok, finish } from './harness.mjs';
import { boot, createGame, step, quiesce, shutdown, gameClass } from './lib/game-env.mjs';
import { NetworkManager } from '../src/net/NetworkManager.js';
import { SaveSystem } from '../src/core/SaveSystem.js';
import { BlockRegistry } from '../src/core/BlockRegistry.js';
import { SVGTextures } from '../src/render/SVGTextures.js';
import { MSG } from '../server/protocol.js';

const SEED = 12345;

// PostFX 在 node 假 GL 下建不出 EffectComposer，PostFX._ensure 自带 try/catch 回退直渲并打一行
// console.error。这是**已知良性噪声**：窄化到这一条精确模式，其余任何 console.error 都算失败。
const BENIGN_BOOT_ERROR = /^\[PostFX\] 创建失败，回退直渲: /;

const games = [];
const track = (x) => { games.push(x); return x; };

// ── A. boot ──────────────────────────────────────────────────────────────
const b1 = await boot({ mode: 'creative', seed: SEED });
const g = track(b1.g);
ok(b1.running === true,
  'A1 boot：start() 跑完且 running=true（start 内部吞异常，必须用 running 判定而非"没抛错"）');

const recoveryGate = Object.create(gameClass.prototype);
recoveryGate.networkMode = true;
recoveryGate.net = { isRecovering: true };
let recoveryWorldAdvanced = false;
recoveryGate._updateWaterState = () => { recoveryWorldAdvanced = true; };
try { recoveryGate.update(1 / 60); } catch { /* 旧实现会继续进入未构造的世界更新链 */ }
assert('B32-3 重连握手期间 Game.update 不推进世界模拟', !recoveryWorldAdvanced);

assert('A2 boot：worker 桩全部加载成功',
  b1.workerStats.failed === 0 && b1.workerStats.created >= 2,
  'created=' + b1.workerStats.created + ' failed=' + b1.workerStats.failed + ' ' + JSON.stringify(b1.workerStats.errors.slice(0, 1)));

const bootUnexpected = b1.errs.filter((e) => !BENIGN_BOOT_ERROR.test(e));
assert('A3 boot：除已知 PostFX 回退噪声外无 console.error', bootUnexpected.length === 0,
  JSON.stringify(bootUnexpected.slice(0, 2)));
assert('A4 boot：console.error 条数不超过已知噪声 1 条', b1.errs.length <= 1,
  'errs=' + JSON.stringify(b1.errs.slice(0, 3)));

// ── B. 定步长帧循环 ──────────────────────────────────────────────────────
const framesBad = await step(g, 60);
const bDurations = step.lastDurations.slice();   // H 段用这一批，别被后续 step 覆写
assert('B1 帧循环：连续 60 帧 update(1/60) 零异常', framesBad.length === 0, framesBad.slice(0, 2).join(' | '));

const chunks = g.world.chunks.size;
const children = g.renderer.scene.children.length;
assert('B2 帧循环：已加载区块数落在实测带宽内（宽松带，非钉值）',
  chunks >= 20 && chunks <= 500, 'chunks=' + chunks);
assert('B3 帧循环：scene children 落在实测带宽内（宽松带，非钉值）',
  children >= 20 && children <= 2500, 'children=' + children);
assert('B4 帧循环：children/区块数 比值合理（网格泄漏会让它爬升）',
  children / chunks >= 1.0 && children / chunks <= 3.0, 'ratio=' + (children / chunks).toFixed(2));

// ── C. 射线链：真实相机方向 → updateRaycast → 创造瞬破 ────────────────────
// 垂直朝下瞄准，保证射线命中脚下方块；selectedBlock 由 updateRaycast 每帧覆写，不能手工赋值。
g.player.pitch = -Math.PI / 2 + 0.05;
g.player.yaw = 0;
const aimBad = await step(g, 2);

const hitC = g.selectedBlock;
assert('C1 射线链：真实瞄准路径命中方块（updateRaycast 写入 selectedBlock）',
  !!hitC && !!hitC.block, 'selectedBlock=' + JSON.stringify(hitC && hitC.block) + ' ' + aimBad.slice(0, 1).join(''));

if (hitC && hitC.block) {
  const b = hitC.block;
  const before = g.world.getBlock(b.x, b.y, b.z);
  g.controls.mouseLeft = true;
  await step(g, 4);
  const after = g.world.getBlock(b.x, b.y, b.z);
  assert('C2 创造瞬破：左键后目标方块变空气', before !== 0 && after === 0,
    '(' + b.x + ',' + b.y + ',' + b.z + ') id ' + before + ' -> ' + after);
  assert('C3 创造瞬破：点击已被消费（mouseLeft 归位）', g.controls.mouseLeft === false,
    'mouseLeft=' + g.controls.mouseLeft);
} else {
  assert('C2 创造瞬破：左键后目标方块变空气', false, 'C1 未命中，无法判定');
  assert('C3 创造瞬破：点击已被消费（mouseLeft 归位）', false, 'C1 未命中，无法判定');
}

// ── D. 生存挖掘：走真实挖掘路径（不调 world.setBlock 抄近路）──────────────
g.controls.mouseLeft = false;
g.controls.mouseRight = false;
g.player.setMode('survival');
g.player.pitch = -Math.PI / 2 + 0.05;
g.player.yaw = 0;
g.inventory.slots[g.inventory.hotbarSelected] = { name: 'diamond_pickaxe', count: 1, data: null };
await step(g, 2);

const hitD = g.selectedBlock;
assert('D1 生存挖掘：瞄准到可挖方块', !!hitD && !!hitD.block,
  'selectedBlock=' + JSON.stringify(hitD && hitD.block));

if (hitD && hitD.block) {
  const t = hitD.block;
  const idBefore = g.world.getBlock(t.x, t.y, t.z);
  g.controls.mouseLeft = true;
  let mined = false;
  let used = 0;
  for (; used < 150; used++) {
    g.frame++;
    g.update(1 / 60);
    if (g.world.getBlock(t.x, t.y, t.z) === 0) { mined = true; break; }
    if (used % 20 === 19) await new Promise((r) => setTimeout(r, 0));
  }
  assert('D2 生存挖掘：逐帧累积挖掘进度后挖穿', mined && idBefore !== 0,
    '(' + t.x + ',' + t.y + ',' + t.z + ') id ' + idBefore + ' -> ' + g.world.getBlock(t.x, t.y, t.z) + ' frames=' + used);
  assert('D3 生存挖掘：挖掘标志在挖掘期被置起（NetworkManager:656 读取该字段）',
    used > 0 && g._miningActive === true, 'frames=' + used + ' _miningActive=' + g._miningActive);
} else {
  assert('D2 生存挖掘：逐帧累积挖掘进度后挖穿', false, 'D1 未命中，无法判定');
  assert('D3 生存挖掘：挖掘标志在挖掘期被置起（NetworkManager:656 读取该字段）', false, 'D1 未命中，无法判定');
}
g.controls.mouseLeft = false;
g.controls.mouseRight = false;

// ── E. 重开生命周期 ──────────────────────────────────────────────────────
const scene = g.renderer.scene;
const Mesh = g.breakMesh.constructor;
const BoxGeo = g.breakMesh.geometry.constructor;
const BasicMat = g.breakMesh.material.constructor;
const mkMesh = () => new Mesh(new BoxGeo(1, 1, 1), new BasicMat({}));

const lifecycle = [];
const ratios = [];
for (let round = 1; round <= 3; round++) {
  // 注入"上一存档残留"：三个新建型 Three 对象 + 投射物数组条目
  const m1 = mkMesh(), m2 = mkMesh(), m3 = mkMesh();
  scene.add(m1); scene.add(m2); scene.add(m3);
  g.arrows.push({ mesh: m1 });
  g.witherSkulls.push({ mesh: m2 });
  g.eyeFlight = { mesh: m3 };

  await g.start('creative', SEED, null, 1, true);   // 首句即 _disposeWorld()
  g.stop();
  g.controls.mouseLeft = false;
  g.controls.mouseRight = false;

  const cleared = g.arrows.length === 0 && g.witherSkulls.length === 0 && g.eyeFlight === null;
  const removed = !scene.children.includes(m1) && !scene.children.includes(m2) && !scene.children.includes(m3);
  assert('E' + round + ' 重开生命周期：_disposeWorld 收口投射物/末影之眼状态', cleared && removed,
    'arrows=' + g.arrows.length + ' skulls=' + g.witherSkulls.length + ' eyeFlight=' + (g.eyeFlight === null ? 'null' : 'set') +
    ' removed=' + removed);

  // 每轮暖机量必须一致，children/区块数 比值才可比——否则"网格建完没建完"会污染泄漏判定
  await step(g, 20);
  await quiesce(g);
  lifecycle.push({ children: scene.children.length, chunks: g.world.chunks.size });
  ratios.push(scene.children.length / g.world.chunks.size);
}

// 下界放到 1.0：慢机上 20 帧内水/光 mesh 可能还没建完，比值会更低；真正的泄漏检测靠 E5/E6
assert('E4 重开生命周期：children/区块数 比值稳定（泄漏会让比值逐轮爬升）',
  ratios.every((r) => r >= 1.0 && r <= 2.8), 'ratios=' + ratios.map((r) => r.toFixed(2)).join(','));
assert('E5 重开生命周期：比值无单调增长（实测 3 轮约 1.15-1.30；有泄漏会逐轮爬升）',
  ratios[ratios.length - 1] - ratios[0] < 0.35,
  'first=' + ratios[0].toFixed(3) + ' last=' + ratios[ratios.length - 1].toFixed(3));
assert('E6 重开生命周期：场景对象数未随重启次数累积',
  lifecycle[lifecycle.length - 1].children <= lifecycle[0].children * 1.5,
  lifecycle.map((x) => x.children + '/' + x.chunks).join(' '));

shutdown(g);

// ── F. 地形确定性：同 seed 两轮逐点相等 ──────────────────────────────────
const PTS = [];
for (let i = 0; i < 12; i++) {
  PTS.push([((i * 7) % 25) - 12, 58 + ((i * 5) % 14), ((i * 11) % 25) - 12]);
}

async function sampleWorld(seed) {
  const b = await boot({ mode: 'creative', seed });
  track(b.g);
  await step(b.g, 5);
  const ids = PTS.map(([x, y, z]) => b.g.world.getBlock(x, y, z));
  shutdown(b.g);
  return ids;
}

const sampleA = await sampleWorld(SEED);
const sampleB = await sampleWorld(SEED);
const solidCount = sampleA.filter((id) => id !== 0).length;

assert('F1 确定性：采样点非全空（防"全 0 == 全 0"式的空断言）',
  solidCount >= 4, 'solid=' + solidCount + '/' + PTS.length + ' ids=' + JSON.stringify(sampleA));
assert('F2 确定性：同 seed 两轮固定坐标方块 id 逐点相等',
  sampleA.length === sampleB.length && sampleA.every((v, i) => v === sampleB[i]),
  'A=' + JSON.stringify(sampleA) + ' B=' + JSON.stringify(sampleB));

// ── G. 无人守契约 ────────────────────────────────────────────────────────
// 这些接口被别的模块静默依赖（typeof 守卫 / 直接读字段），但此前无任何测试守着。
// 拆分 Game.js 时最容易无声打断的正是这一类。
const Game = await gameClass();

const menu = await createGame();
const mg = track(menu.g);
assert('G1 主菜单期：game.renderer 已存在（main.js:32 bakePanorama 在 start 之前用它）',
  !!mg.renderer, 'renderer=' + typeof mg.renderer);
assert('G2 主菜单期：game.controls 已存在（SkinScreen.js:298 在 start 之前进行为门控）',
  !!mg.controls, 'controls=' + typeof mg.controls);
assert('G3 主菜单期：game.networkMode 已存在且为 false（main.js:104 在 start 之前读它）',
  mg.networkMode === false, 'networkMode=' + String(mg.networkMode));
assert('G4 主菜单期：game.net 已声明（main.js:54 在 start 之前赋值，SkinScreen 读用它）',
  mg.net !== undefined, 'net=' + String(mg.net));
assert('G5 主菜单期：game.playerModel 已存在（皮肤保存路径 window.game.playerModel.refreshSkin）',
  !!mg.playerModel, 'playerModel=' + typeof mg.playerModel);
assert('G6 主菜单期：game.hand 已存在（皮肤保存路径 window.game.hand.loadSkin）',
  !!mg.hand, 'hand=' + typeof mg.hand);
shutdown(mg);

assert('G7 applyAetherDusk 存在（NetworkManager.js:264 / :388 的 typeof 静默守卫）',
  typeof g.applyAetherDusk === 'function', 'typeof=' + typeof g.applyAetherDusk);
assert('G8 _miningActive 存在且为布尔（NetworkManager.js:656 直接读它）',
  '_miningActive' in g && typeof g._miningActive === 'boolean',
  '_miningActive=' + String(g._miningActive) + ' typeof=' + typeof g._miningActive);
assert('G9 _getBeaconPower 存在（BeaconScreen.js:60 直接调用）',
  typeof g._getBeaconPower === 'function', 'typeof=' + typeof g._getBeaconPower);

assert('G10 Game.prototype._frameRay 仍在原型上（player-world.mjs:145 用 Object.create 借原型实调）',
  typeof Game.prototype._frameRay === 'function', 'typeof=' + typeof Game.prototype._frameRay);
assert('G11 _frameRay 不是实例字段（改成类字段箭头函数会让借原型调用失效）',
  !Object.prototype.hasOwnProperty.call(g, '_frameRay'));
assert('G12 Game.prototype._anyInputBlockingUI 仍在原型上',
  typeof Game.prototype._anyInputBlockingUI === 'function', 'typeof=' + typeof Game.prototype._anyInputBlockingUI);
assert('G13 _anyInputBlockingUI 不是实例字段（同上）',
  !Object.prototype.hasOwnProperty.call(g, '_anyInputBlockingUI'));

// 与 player-world.mjs:145 同款：借原型实调，验证契约真的可用而不只是"存在"
const fake = Object.create(Game.prototype);
fake.frame = 7;
fake.player = { position: { x: 1, y: 64, z: -3 } };
fake.renderer = { camera: { getWorldDirection: (v) => v.set(0, 0, -1) } };
const ray = fake._frameRay();
assert('G14 Object.create(Game.prototype) 可实调 _frameRay 且同帧缓存命中',
  !!ray && !!ray.origin && !!ray.dir && !!(ray.dir.z === -1) && fake._frameRay() === ray,
  'origin=' + JSON.stringify(ray && ray.origin) + ' dir.z=' + (ray && ray.dir.z));

// ── H. 帧耗时宽松上界（只抓灾难性回归，CI 机器差异大，不写紧阈值）──────────
const durs = bDurations;
const avgMs = durs.length ? durs.reduce((a, b) => a + b, 0) / durs.length : 0;
const maxMs = durs.length ? Math.max(...durs) : 0;
assert('H1 帧耗时：平均 < 100ms/帧（宽松上界，只抓灾难性回归）', durs.length > 0 && avgMs < 100,
  'avg=' + avgMs.toFixed(1) + 'ms max=' + maxMs.toFixed(1) + 'ms n=' + durs.length);
assert('H2 帧耗时：单帧峰值 < 400ms（含区块网格构建突发）', maxMs < 400,
  'max=' + maxMs.toFixed(1) + 'ms avg=' + avgMs.toFixed(1) + 'ms');

// ── I. 首刀域行为：召唤（T 型结构）+ 滑翔/气流 ────────────────────────────
// 轮 8 步 1 的迁移面（Summoning / GlideWind）。迁移前先把现状行为**逐值**钉住：断言全部走
// Game 上的同名真实入口（_trySummonIronGolem / _trySummonWither / _updateGlideAero /
// _updateGlideFold / _hasGaleCloak / _updateUpdraftState / _writeGaleColumn / _clearGaleColumn），
// 迁到控制器后这些门面必须原样可用、数值逐位不变。
//
// 两处刻意的设计：
//   1) 用独立 boot：召唤会往世界里写方块、往 mobManager 里加实体，借共享的 g 会污染 A-H 段
//      （尤其 E 段的 children/区块数 比值）；本段放最后也保证 A-H 的执行顺序与状态零变化。
//   2) 气动断言的期望值由**源码公式 + 冻结常量**现算，不调被测方法自证——常量漂移即红。
{
  const d = await boot({ mode: 'creative', seed: SEED });
  track(d.g);
  const dg = d.g;
  const dW = dg.world;
  const dp = dg.player;
  const Reg = (await import('../src/core/BlockRegistry.js')).BlockRegistry;
  const ID = {
    iron: Reg.getId('iron_block'), pumpkin: Reg.getId('pumpkin'), sand: Reg.getId('soul_sand'),
    skullN: Reg.getId('wither_skeleton_skull'), skullE: Reg.getId('wither_skeleton_skull_e'),
    skullW: Reg.getId('wither_skeleton_skull_w'), wind: Reg.getId('wind_current'), stone: Reg.getId('stone'),
  };
  const DT = 1 / 60;
  const bx = Math.floor(dp.position.x) + 6;
  const bz = Math.floor(dp.position.z) + 6;
  const m0 = dg.mobManager.mobs.length;

  // ── 召唤：铁傀儡（南瓜头 + 2 格铁块身柱 + 双臂铁块）──
  {
    const y = 140;
    dW.setBlock(bx, y, bz, ID.pumpkin);
    dW.setBlock(bx, y - 1, bz, ID.iron);
    dW.setBlock(bx, y - 2, bz, ID.iron);
    dW.setBlock(bx - 1, y - 1, bz, ID.iron);
    dW.setBlock(bx + 1, y - 1, bz, ID.iron);
    const r = dg._trySummonIronGolem(bx, y, bz);
    const sp = dg.mobManager.mobs[m0];
    assert('I1 召唤：铁傀儡 T 型（南瓜头 + 2 格铁块身柱 + 双臂）就地召唤 iron_golem',
      r === true && dg.mobManager.mobs.length === m0 + 1 && !!sp && sp.typeName === 'iron_golem',
      'ret=' + r + ' mobs=' + m0 + '->' + dg.mobManager.mobs.length + ' type=' + (sp && sp.typeName));
    const cells = [[bx, y, bz], [bx, y - 1, bz], [bx, y - 2, bz], [bx - 1, y - 1, bz], [bx + 1, y - 1, bz]];
    const left = cells.filter((c) => dW.getBlock(c[0], c[1], c[2]) !== 0).length;
    assert('I2 召唤：铁傀儡消耗 5 块结构方块（走 setBlock，自动进账本/广播）', left === 0, 'leftover=' + left);
  }

  // ── 召唤反例：结构不满足一律不得召唤 ──
  {
    const y = 140, x1 = bx + 5, x2 = bx + 9;
    dW.setBlock(x1, y, bz, ID.pumpkin);
    dW.setBlock(x2, y, bz, ID.pumpkin);
    dW.setBlock(x2, y - 1, bz, ID.iron);
    dW.setBlock(x2, y - 2, bz, ID.iron);
    dW.setBlock(x2 - 1, y - 1, bz, ID.iron);   // 只放左臂，右臂缺失
    const before = dg.mobManager.mobs.length;
    const rPumpkin = dg._trySummonIronGolem(x1, y, bz);
    const rOneArm = dg._trySummonIronGolem(x2, y, bz);
    assert('I3 召唤反例：仅南瓜头 / 身柱齐但缺一侧手臂，均不得召唤',
      rPumpkin === false && rOneArm === false && dg.mobManager.mobs.length === before,
      'pumpkinOnly=' + rPumpkin + ' oneArm=' + rOneArm + ' mobs=' + before + '->' + dg.mobManager.mobs.length);
  }

  // ── 召唤：凋灵原版 T 型（3 头颅 + 3 灵魂沙 + 柱底 1）──
  const wz = bz + 6;
  {
    const ty = 140, wx = bx;
    for (let i = -1; i <= 1; i++) dW.setBlock(wx + i, ty, wz, ID.skullN);
    for (let i = -1; i <= 1; i++) dW.setBlock(wx + i, ty - 1, wz, ID.sand);
    dW.setBlock(wx, ty - 2, wz, ID.sand);
    const before = dg.mobManager.mobs.length;
    const r = dg._trySummonWither(wx, ty, wz);
    const sp = dg.mobManager.mobs[before];
    assert('I4 召唤：凋灵 T 型（3 头颅 + 3 灵魂沙 + 柱底 1）就地召唤 wither',
      r === true && dg.mobManager.mobs.length === before + 1 && !!sp && sp.typeName === 'wither',
      'ret=' + r + ' mobs=' + before + '->' + dg.mobManager.mobs.length + ' type=' + (sp && sp.typeName));
    let left = 0;
    for (let i = -1; i <= 1; i++) {
      if (dW.getBlock(wx + i, ty, wz) !== 0) left++;
      if (dW.getBlock(wx + i, ty - 1, wz) !== 0) left++;
    }
    if (dW.getBlock(wx, ty - 2, wz) !== 0) left++;
    assert('I5 召唤：凋灵消耗 7 块结构方块（走 setBlock，自动进账本/广播）', left === 0, 'leftover=' + left);
  }

  // ── 召唤：B28 头颅四朝向家族（曾用基名判层 → 朝东/西头颅的 T 型静默失效）──
  {
    const ty = 145, wx = bx;
    dW.setBlock(wx - 1, ty, wz, ID.skullN);
    dW.setBlock(wx, ty, wz, ID.skullE);        // 本次「放置」的是朝东的头颅变体
    dW.setBlock(wx + 1, ty, wz, ID.skullW);
    for (let i = -1; i <= 1; i++) dW.setBlock(wx + i, ty - 1, wz, ID.sand);
    dW.setBlock(wx, ty - 2, wz, ID.sand);
    const before = dg.mobManager.mobs.length;
    const r = dg._trySummonWither(wx, ty, wz);
    assert('I6 召唤：头颅朝向变体（朝东/朝西）同样触发召唤（B28 家族判定，非基名 === SKULL）',
      r === true && dg.mobManager.mobs.length === before + 1,
      'ret=' + r + ' mobs=' + before + '->' + dg.mobManager.mobs.length);
  }

  // ── 召唤反例：3 头颅 + 3 灵魂沙但缺柱底 ──
  {
    const ty = 150, wx = bx;
    for (let i = -1; i <= 1; i++) dW.setBlock(wx + i, ty, wz, ID.skullN);
    for (let i = -1; i <= 1; i++) dW.setBlock(wx + i, ty - 1, wz, ID.sand);
    const before = dg.mobManager.mobs.length;
    const r = dg._trySummonWither(wx, ty, wz);
    assert('I7 召唤反例：缺柱底灵魂沙的凋灵结构不得召唤',
      r === false && dg.mobManager.mobs.length === before,
      'ret=' + r + ' mobs=' + before + '->' + dg.mobManager.mobs.length);
  }

  // ── 滑翔：门控（装备 / 环境 / 展开门限）──
  const ELYTRA = { name: 'elytra', count: 1 };
  const setAero = (armor, pitch, vy, vz, gliding, extra) => {
    dg.inventory.armor = [null, armor, null, null];
    dp.flying = false; dp.spectator = false; dp.inWater = false; dp.onGround = false;
    dp.gliding = gliding; dp.pitch = pitch; dp.yaw = 0; dp.velocity.set(0, vy, vz);
    if (extra) Object.assign(dp, extra);
  };
  {
    setAero(null, 0, -1, 0, false);                        const rNoArmor = dg._updateGlideAero(DT);
    setAero(ELYTRA, 0, -1, 0, false, { flying: true });    const rFlying = dg._updateGlideAero(DT);
    setAero(ELYTRA, 0, -1, 0, false, { inWater: true });   const rWater = dg._updateGlideAero(DT);
    setAero(ELYTRA, 0, -1, 0, false, { spectator: true }); const rSpec = dg._updateGlideAero(DT);
    setAero(ELYTRA, 0, -1, 0, false, { onGround: true });  const rGround = dg._updateGlideAero(DT);
    assert('I8 滑翔门控：无鞘翅 / 飞行 / 水中 / 旁观 / 在地面 一律不展开',
      [rNoArmor, rFlying, rWater, rSpec, rGround].every((x) => x === false),
      [rNoArmor, rFlying, rWater, rSpec, rGround].join(','));
  }
  {
    setAero(ELYTRA, 0, -0.49, 0, false);   // 高于展开门限 GLIDE_DEPLOY_VY=-0.5
    const rHigh = dg._updateGlideAero(DT);
    const gHigh = dp.gliding;
    setAero(ELYTRA, 0, -0.6, 0, false);    // 低于门限
    const rLow = dg._updateGlideAero(DT);
    const gLow = dp.gliding;
    assert('I9 滑翔门控：vy>-0.5 不展开、vy<-0.5 当帧展开（展开阈值 GLIDE_DEPLOY_VY）',
      rHigh === false && gHigh === false && rLow === true && gLow === true,
      'vy=-0.49 ret=' + rHigh + ' gliding=' + gHigh + ' | vy=-0.6 ret=' + rLow + ' gliding=' + gLow);
  }

  // ── 滑翔：气动结算（期望值由源码公式 + 冻结常量现算）──
  const GLIDE_THRUST = 8, GLIDE_DRAG = 0.994, GLIDE_BRAKE = 0.5, GLIDE_LIFT = 6, GLIDE_GRAVITY = -9;
  const near1 = (a, b) => Math.abs(a - b) < 1e-12;
  {
    // 拉起（俯冲攒速后抬头）：升力被 -GLIDE_GRAVITY*1.35 封顶
    setAero(ELYTRA, 0.5, 0, -9.5, true);
    dg._updateGlideAero(DT);
    const expVy = Math.min(Math.sin(0.5) * 9.5 * GLIDE_LIFT, -GLIDE_GRAVITY * 1.35) * DT;
    const brake = Math.min(1, Math.sin(0.5) * GLIDE_BRAKE * DT);
    const expVz = -9.5 * (1 - brake) * Math.pow(GLIDE_DRAG, DT * 60);
    assert('I10 滑翔气动：抬头升力封顶在 -GLIDE_GRAVITY*1.35，且水平刹车 + 阻尼逐值吻合',
      near1(dp.velocity.y, expVy) && near1(dp.velocity.z, expVz),
      'vy=' + dp.velocity.y + ' exp=' + expVy + ' | vz=' + dp.velocity.z + ' exp=' + expVz);
  }
  {
    // 小迎角：升力未封顶（走 min 的另一支）。必须拿被测方法的**实际输出**去比，
    // 不能自己跟自己比（S1 反证实测：自比写法在 GLIDE_LIFT 6→7 时恒真、漏报）。
    setAero(ELYTRA, 0.1, 0, -2, true);
    dg._updateGlideAero(DT);
    const uncappedVy = dp.velocity.y;
    const expVy = Math.min(Math.sin(0.1) * 2 * GLIDE_LIFT, -GLIDE_GRAVITY * 1.35) * DT;
    // 前进速度不足（vAlong<=1）→ 失速，不加升力
    setAero(ELYTRA, 0.5, 0, -0.5, true);
    dg._updateGlideAero(DT);
    const stallVy = dp.velocity.y;
    assert('I11 滑翔气动：小迎角走未封顶支（实际值 == 常量现算）；前向速度≤1 时失速不加升力',
      near1(uncappedVy, expVy) && near1(stallVy, 0),
      'uncappedVy=' + uncappedVy + ' exp=' + expVy + ' stallVy=' + stallVy);
  }
  {
    // 俯冲推进：thrust = -sin(pitch)*GLIDE_THRUST，沿视线水平方向加速
    setAero(ELYTRA, -0.5, 0, 0, true);
    dg._updateGlideAero(DT);
    const expVz = (0 + (-1) * (-Math.sin(-0.5) * GLIDE_THRUST) * DT) * Math.pow(GLIDE_DRAG, DT * 60);
    assert('I12 滑翔气动：低头俯冲沿视线水平方向推进（yaw=0 时全落在 -z）',
      near1(dp.velocity.z, expVz) && near1(dp.velocity.x, 0) && near1(dp.velocity.y, 0),
      'vz=' + dp.velocity.z + ' exp=' + expVz + ' vx=' + dp.velocity.x + ' vy=' + dp.velocity.y);
  }
  {
    // 爬升上限保护：vy 被钳到 9
    setAero(ELYTRA, 0.5, 8.9, -9.5, true);
    dg._updateGlideAero(DT);
    assert('I13 滑翔气动：垂直速度上限钳到 +9 m/s', dp.velocity.y === 9, 'vy=' + dp.velocity.y);
  }

  // ── 滑翔：折叠判定（环境变化要在移动分支之前收口，gliding 不得跨分支残留）──
  {
    dg.inventory.armor = [null, ELYTRA, null, null];
    dp.gliding = true; dp.flying = false; dp.spectator = false; dp.inWater = false; dp.onGround = true;
    dg._updateGlideFold();
    const foldedGround = dp.gliding;
    dp.gliding = true; dp.onGround = false; dp.inWater = true;
    dg._updateGlideFold();
    const foldedWater = dp.gliding;
    dp.gliding = true; dp.inWater = false; dp.onGround = false;
    dg._updateGlideFold();
    const staysAirborne = dp.gliding;
    dg.inventory.armor = [null, null, null, null];
    dg._updateGlideFold();
    const foldedNoArmor = dp.gliding;
    assert('I14 滑翔折叠：落地/入水/脱下鞘翅折叠，纯空中不折叠',
      foldedGround === false && foldedWater === false && staysAirborne === true && foldedNoArmor === false,
      'ground=' + foldedGround + ' water=' + foldedWater + ' airborne=' + staysAirborne + ' noArmor=' + foldedNoArmor);
  }

  // ── 气流：御风斗篷 / 气流柱判定 / 风阵柱读写 ──
  {
    dg.inventory.armor = [null, { name: 'gale_cloak', count: 1 }, null, null];
    const cloakYes = dg._hasGaleCloak();
    dg.inventory.armor = [null, ELYTRA, null, null];
    const cloakElytra = dg._hasGaleCloak();
    dg.inventory.armor = [null, null, null, null];
    const cloakNone = dg._hasGaleCloak();
    assert('I15 气流：御风斗篷只认胸甲槽 gale_cloak（鞘翅/空槽均不算）',
      cloakYes === true && cloakElytra === false && cloakNone === false,
      'gale_cloak=' + cloakYes + ' elytra=' + cloakElytra + ' null=' + cloakNone);
  }
  {
    const px = Math.floor(dp.position.x), pz = Math.floor(dp.position.z);
    const py = Math.floor(dp.position.y + 0.1);
    dg._updateUpdraftState();
    const air = dg._inUpdraft;
    dW.setBlock(px, py, pz, ID.wind);
    dg._updateUpdraftState();
    const inWind = dg._inUpdraft;
    dW.setBlock(px, py, pz, 0);
    dg._updateUpdraftState();
    const backToAir = dg._inUpdraft;
    assert('I16 气流：足部格为 wind_current 时 _inUpdraft 置位，移走即复位',
      air === false && inWind === true && backToAir === false,
      'air=' + air + ' inWind=' + inWind + ' back=' + backToAir);
  }
  {
    const gx = bx + 4, gz = bz + 12, gy = 140;
    dg._writeGaleColumn(gx, gy, gz);
    let filled = 0;
    for (let h = 1; h <= 12; h++) if (dW.getBlock(gx, gy + h, gz) === ID.wind) filled++;
    const beyond = dW.getBlock(gx, gy + 13, gz);
    dW.setBlock(gx, gy + 5, gz, ID.stone);
    dg._writeGaleColumn(gx, gy, gz);          // 重填：跳过非空气格
    dg._clearGaleColumn(gx, gy, gz);          // 清除：遇非风流格即停
    let remaining = 0;
    for (let h = 1; h <= 12; h++) if (dW.getBlock(gx, gy + h, gz) === ID.wind) remaining++;
    const stoneKept = dW.getBlock(gx, gy + 5, gz) === ID.stone;
    assert('I17 气流：风阵柱向上 12 格只填空气；清除遇非风流格即停（不越界破坏玩家建筑）',
      filled === 12 && beyond === 0 && remaining === 7 && stoneKept,
      'filled=' + filled + ' beyond13=' + beyond + ' remaining=' + remaining + ' stone@5=' + stoneKept);
  }

  shutdown(dg);
}

// ── J. 终局域行为：末地回程垫 / 龙蛋 / 末影龙生成守卫 / 击败链路 / 折跃门 / 水晶 ──
// 轮 8 步 2 的迁移面（Endgame）。迁到控制器后，下列门面必须原样可用、语义逐值不变。
// 末地维经 loadData.dimension 走**真实启动路径**抵达（start 的维度装配 + 真实生成器 + 真实
// mobManager），不伪造世界；龙生成/回程垫/折跃门都按真实账本与真实怪物表判定。
{
  const e = await boot({
    mode: 'creative', seed: SEED,
    loadData: { dimension: 'end', gamemode: 'creative', seed: SEED },   // 有 loadData 时 start 取 loadData.seed/gamemode
  });
  track(e.g);
  const eg = e.g;
  const eW = eg.world;
  const eP = eg.player;
  const EndReg = (await import('../src/core/BlockRegistry.js')).BlockRegistry;
  const EID = {
    portal: EndReg.getId('end_portal'), egg: EndReg.getId('dragon_egg'),
    gateway: EndReg.getId('end_gateway'), crystal: EndReg.getId('end_crystal'),
  };
  const countLedger = (id) => { let n = 0; for (const [, v] of eW.modifiedBlocks) if (v === id) n++; return n; };
  const eggColumn = () => {
    const a = [];
    for (let y = 41; y <= 80; y++) if (eW.getBlock(0, y, 0) === EID.egg) a.push(y);
    return a;
  };
  const dragons = (gm) => gm.mobManager.mobs.filter((m) => m.typeName === 'dragon' && !m.dead).length;

  const padBefore = eg._endPadExists();
  const eggsBefore = eggColumn();

  // ── 末影龙生成守卫：末地内 start() 已生成一条，重复调用不得再生成 ──
  eg._ensureDragon();
  const dragonsOnce = dragons(eg);
  eg._ensureDragon();
  const dragonsTwice = dragons(eg);
  assert('J1 龙生成守卫：末地内 start() 已生成 1 条龙，重复调用 _ensureDragon() 不重复生成',
    e.running === true && dragonsOnce === 1 && dragonsTwice === 1,
    'running=' + e.running + ' 首调后=' + dragonsOnce + ' 再调后=' + dragonsTwice);

  // ── 联机生成守约：非 host 等广播（不生成不广播）；host 走 sendMobSpawn 且本地不生成 ──
  {
    const netCalls = [];
    eg.mobManager.mobs = eg.mobManager.mobs.filter((m) => m.typeName !== 'dragon'); // 腾空位，否则"已有龙"守卫先早退
    eg.networkMode = true;
    eg.net = { isHost: false, sendMobSpawn: (...a) => netCalls.push(a) };
    eg._ensureDragon();
    const nonHost = { 本地龙: dragons(eg), 广播: netCalls.length };
    eg.net = { isHost: true, sendMobSpawn: (...a) => netCalls.push(a) };
    eg._ensureDragon();
    const host = { 本地龙: dragons(eg), 广播: netCalls.length };
    eg.networkMode = false;
    eg.net = null;
    assert('J2 联机生成守约：非 host 不生成不广播；host 广播 sendMobSpawn 且本地不生成',
      nonHost.本地龙 === 0 && nonHost.广播 === 0 && host.本地龙 === 0 && host.广播 === 1,
      '非host=' + JSON.stringify(nonHost) + ' host=' + JSON.stringify(host));
  }

  // ── 折跃门：生成器无 outerAnchors 能力时静默 no-op（不抛错、不写账本）──
  const realGenerator = eW.generator;
  let gatewaysNoAnchor = -1;
  let gatewaysThrew = null;
  try {
    eW.generator = {};
    eg._ensureGateways();
    gatewaysNoAnchor = countLedger(EID.gateway);
  } catch (err) { gatewaysThrew = String(err && err.message); }
  eW.generator = realGenerator;
  assert('J3 折跃门：无锚点（生成器无 outerAnchors）时 no-op——不抛错且不写 end_gateway',
    gatewaysThrew === null && gatewaysNoAnchor === 0,
    'threw=' + gatewaysThrew + ' gateways=' + gatewaysNoAnchor);

  // ── 击败链路①：末地内 → 置标记 + 激活奖励（回程垫 + 折跃门 + 龙蛋）──
  eg._onDragonDefeated({ typeName: 'dragon' });
  const eggsAfterDefeat = eggColumn();
  assert('J4 击败链路：末地内 _onDragonDefeated 置 world.dragonDefeated 并激活末地奖励（回程垫 + 龙蛋）',
    eW.dragonDefeated === true && padBefore === false && eg._endPadExists() === true &&
    eggsBefore.length === 0 && eggsAfterDefeat.length === 1,
    'flag=' + eW.dragonDefeated + ' 垫前=' + padBefore + ' 垫后=' + eg._endPadExists() +
    ' 蛋=' + JSON.stringify(eggsAfterDefeat));

  // ── 回程垫幂等：账本已有 end_portal 时重复调用不再写入 ──
  const portalsBefore = countLedger(EID.portal);
  eg._ensureEndReturnPad();
  const portalsAfter = countLedger(EID.portal);
  assert('J5 回程垫：末地内建垫后 _endPadExists() 为真，重复调用不再写入 end_portal（幂等）',
    portalsBefore > 0 && portalsAfter === portalsBefore,
    'end_portal=' + portalsBefore + '->' + portalsAfter);

  // ── 龙蛋放置语义：主岛 (0,·,0) 从 y=80 下扫首个实心格的顶面 ──
  const eggY = eggsAfterDefeat[0];
  let airAbove = true;
  for (let y = eggY + 1; y <= 80; y++) if (eW.getBlock(0, y, 0) !== 0) airAbove = false;
  const eggBelow = eW.getBlock(0, eggY - 1, 0);
  assert('J6 龙蛋：按 (0,·,0) 从 y=80 下扫首个实心格的**顶面**放置（下方实心、其上到 y=80 全空气）',
    airAbove === true && eggBelow !== 0, 'eggY=' + eggY + ' 下方=' + eggBelow + ' 上方全空气=' + airAbove);

  eg._placeDragonEgg();
  const eggsTwice = eggColumn();
  assert('J7 龙蛋二次调用：现状为在正上方再叠一枚（**非幂等**——源码注释声称幂等但与实测不符，按现状钉住；若有意修为幂等，请同步更新本条）',
    eggsTwice.length === 2 && eggsTwice[0] === eggY && eggsTwice[1] === eggY + 1,
    'eggs=' + JSON.stringify(eggsTwice) + ' 首枚y=' + eggY);

  // ── 折跃门：有锚点则建成阵列，二次调用幂等 ──
  const gwBefore = countLedger(EID.gateway);
  eg._ensureGateways();
  const gwAfter = countLedger(EID.gateway);
  assert('J8 折跃门：有锚点时建成阵列（end_gateway 进账本），二次调用幂等',
    gwBefore > 0 && gwAfter === gwBefore, 'end_gateway=' + gwBefore + '->' + gwAfter);

  // ── 末影水晶：走真实瞄准 + 真实左键路径（创造瞬破）→ 真方块被移除 + 爆炸销毁邻域 ──
  eg.mobManager.mobs = [];   // 清场：怪物在射线上会先抢占左键分支（攻击怪物优先于破方块）
  eP.pitch = -Math.PI / 2 + 0.05;
  eP.yaw = 0;
  await step(eg, 2);
  let crystalResult = null;
  const crystalHit = eg.selectedBlock && eg.selectedBlock.block;
  if (crystalHit) {
    const H = crystalHit;
    const neighbors = [];
    for (let dx = -3; dx <= 3; dx++) {
      for (let dy = -3; dy <= 3; dy++) {
        for (let dz = -3; dz <= 3; dz++) {
          if (dx === 0 && dy === 0 && dz === 0) continue;
          if (eW.getBlock(H.x + dx, H.y + dy, H.z + dz) !== 0) neighbors.push([dx, dy, dz]);
        }
      }
    }
    eW.setBlock(H.x, H.y, H.z, EID.crystal);   // 真方块：末影水晶（创造瞬破按 def.name 分流到 _breakCrystal）
    await step(eg, 2);
    const aimed = eg.selectedBlock;
    const crystalAimed = !!aimed && !!aimed.block && aimed.block.x === H.x &&
      aimed.block.y === H.y && aimed.block.z === H.z && aimed.id === EID.crystal;
    eg.controls.mouseLeft = true;
    eg.frame++;
    eg.update(1 / 60);
    const removed = eW.getBlock(H.x, H.y, H.z) === 0;
    await step(eg, 2);
    let destroyed = 0;
    for (const [dx, dy, dz] of neighbors) if (eW.getBlock(H.x + dx, H.y + dy, H.z + dz) === 0) destroyed++;
    crystalResult = { 瞄准水晶: crystalAimed, 方块移除: removed, 邻域实心: neighbors.length, 被炸毁: destroyed };
  }
  assert('J9 水晶击碎：真实点击路径移除末影水晶方块，且半径 3 的爆炸销毁邻域方块（爆炸确实入队执行）',
    !!crystalResult && crystalResult.瞄准水晶 === true && crystalResult.方块移除 === true &&
    crystalResult.被炸毁 >= 2,
    JSON.stringify(crystalResult));

  // ── 非末地维守卫：不生成龙、也不在当前维度激活末地奖励 ──
  const overDragonsBefore = dragons(g);
  g._ensureDragon();
  g._onDragonDefeated({ typeName: 'dragon' });
  let overPortals = 0;
  for (const [, v] of g.world.modifiedBlocks) if (v === EID.portal) overPortals++;
  assert('J10 非末地维守卫：主世界调用 _ensureDragon() 不生成末影龙；_onDragonDefeated 只置标记、不在本维度激活末地奖励',
    overDragonsBefore === 0 && dragons(g) === 0 && g.world.dragonDefeated === true && overPortals === 0,
    '龙=' + overDragonsBefore + '->' + dragons(g) + ' flag=' + g.world.dragonDefeated + ' end_portal=' + overPortals);

  shutdown(eg);
}

// ── K. 弹射物域行为：末影之眼 / 箭矢 / 凋灵之首与风弹 ──────────────────────
// 轮 8 步 3 的迁移面（Projectiles）。迁移前先把现状行为逐值钉住：断言全部经 Game 上的同名
// 真实入口驱动（_throwEnderEye / _updateEyeFlight / _shootArrow / spawnRemoteArrow /
// _cancelBowCharge / _releaseBow / _updateArrows / _ensureWitherSkullAssets 经弹射路径 /
// _spawnWitherSkullVolley / _spawnGaleVolley / _spawnWitherSkull / spawnRemoteWitherSkull /
// _updateWitherSkulls / _despawnArrow），迁到控制器后这些门面必须原样可用、语义逐值不变。
//
// 两处刻意的设计：
//   1) 用独立 boot（creative 一只 + survival 一只）：建箭/建弹会往 scene 挂 mesh、往
//      arrows/witherSkulls 里加条目，借 A-H 段的共享 g 会污染其 children/区块数 比值。
//   2) 箭命中怪的那一帧用**直接调域入口** _updateArrows(DT)（真实怪 + 真实 findMobByRay +
//      真实 attackMob），避免 mobManager.update 的 AI 位移引入不确定性；
//      「帧循环是否真的消费 arrows/witherSkulls/eyeFlight」由 K1/K7 的整帧驱动守着。
{
  const THREE = await import('three');
  const Reg = (await import('../src/core/BlockRegistry.js')).BlockRegistry;
  const { Mob } = await import('../src/entity/Mob.js');
  const DT = 1 / 60;

  const pj = await boot({ mode: 'creative', seed: SEED });
  track(pj.g);
  const pg = pj.g;
  const pScene = pg.renderer.scene;
  const pW = pg.world;
  pg.mobManager.mobs = [];                      // 箭矢飞行段不得被野怪截胡（K3 单独放一只）

  // ── K1 射箭生命周期：_shootArrow 建 mesh 入 scene + push 进 this.arrows；life 耗尽自动 despawn ──
  const a1 = pg._shootArrow(1, 6);
  const shot = { n: pg.arrows.length, inScene: pScene.children.includes(a1.mesh), dmg: a1.dmg, life: a1.life, stuck: a1.stuck };
  a1.life = 0.005;                              // < dt：紧接着的那一帧必然到期
  await step(pg, 1);
  const gone = { n: pg.arrows.length, inScene: pScene.children.includes(a1.mesh) };
  assert('K1 箭矢生命周期：_shootArrow 建 mesh 入 scene 并 push 进 arrows（dmg 随参数、life=8）；life 耗尽后该帧自动 despawn（mesh 移出 scene）',
    shot.n === 1 && shot.inScene === true && shot.dmg === 6 && shot.life === 8 && shot.stuck === false &&
    gone.n === 0 && gone.inScene === false,
    'shot=' + JSON.stringify(shot) + ' gone=' + JSON.stringify(gone));

  // ── K2 钉墙回退：位移落入实心格 → 位置回退到旧点、速度清零、stuck=true ──
  {
    const solid = (id) => { const d = Reg.getById(id); return !!d && !!d.solid && !d.fluid; };
    const px = Math.floor(pg.player.position.x), pz = Math.floor(pg.player.position.z), py = Math.floor(pg.player.position.y);
    let bx = -1, bz = -1, topY = -1;
    for (let r = 0; r < 8 && topY < 0; r++) {
      for (const [dx, dz] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r], [r, r], [-r, -r], [r, -r], [-r, r]]) {
        for (let y = py + 8; y > py - 12; y--) {
          if (solid(pW.getBlock(px + dx, y, pz + dz))) { bx = px + dx; bz = pz + dz; topY = y; break; }
        }
        if (topY >= 0) break;
      }
    }
    pg.arrows.length = 0;
    const startY = topY + 1.5;                  // 实心顶面上方：单帧下落 1.0 → 落脚格 = 实心格 topY
    const pos = new THREE.Vector3(bx + 0.5, startY, bz + 0.5);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), new THREE.MeshBasicMaterial({}));
    mesh.position.copy(pos);
    pScene.add(mesh);
    pg.arrows.push({ mesh, pos: pos.clone(), vel: new THREE.Vector3(0, -60, 0), life: 9, stuck: false, dmg: 6 });
    await step(pg, 1);
    const sa = pg.arrows[0];
    const st = sa ? { stuck: sa.stuck, vx: sa.vel.x, vy: sa.vel.y, vz: sa.vel.z, y: sa.pos.y, meshY: sa.mesh.position.y } : null;
    assert('K2 钉墙回退：位移落入实心格的箭被判钉住——位置回退到旧点、速度清零、stuck=true（mesh 位置同步回退点）',
      !!st && st.stuck === true && st.vx === 0 && st.vy === 0 && st.vz === 0 &&
      Math.abs(st.y - startY) < 1e-9 && Math.abs(st.meshY - startY) < 1e-9 && topY >= 0 && !!st,
      'grid=' + bx + ',' + topY + ',' + bz + ' startY=' + startY + ' stuck=' + JSON.stringify(st));
    pg.arrows.length = 0;
    pScene.remove(mesh);
  }

  // ── K3 remote 不结算：本地箭命中怪走 attackMob；远端视觉箭命中同一只怪只消失不结算 ──
  {
    const mm = pg.mobManager;
    const calls = [];
    const origAttack = mm.attackMob.bind(mm);
    mm.attackMob = (...args) => { calls.push(args); return origAttack(...args); };
    const mob = new Mob('zombie', pW);          // 真实 Mob 对象 → 真实 findMobByRay / 真实 attackMob
    const R = Math.max(mob.width, mob.height) * 0.5;
    const probe = pg._shootArrow(1, 6);         // 借真实建箭拿到 起点 + 方向口径，随即清空
    const start = probe.pos.clone();
    const dirN = probe.vel.clone().normalize();
    pg.arrows.length = 0;
    mm.mobs = [mob];
    const place = () => {
      const center = start.clone().addScaledVector(dirN, R + 0.3);   // 球心 = position.y + height/2
      mob.position.set(center.x, center.y - mob.height * 0.5, center.z);
    };
    const hp0 = mob.health;
    place();
    pg._shootArrow(1, 6);
    pg._updateArrows(DT);
    const local = { calls: calls.length, arrows: pg.arrows.length, hp: mob.health };
    place();
    pg.spawnRemoteArrow(start.x, start.y, start.z, dirN.x * 60, dirN.y * 60, dirN.z * 60);
    pg._updateArrows(DT);
    const remote = { calls: calls.length, arrows: pg.arrows.length, hp: mob.health };
    mm.attackMob = origAttack;
    mm.mobs = [];
    pg.arrows.length = 0;
    assert('K3 remote 不结算：本地箭命中怪调 attackMob 恰 1 次（伤害随 a.dmg）并自毁；spawnRemoteArrow 的远端箭命中同一只怪只自毁——attackMob 仍 1 次、怪血不变',
      local.calls === 1 && local.arrows === 0 && local.hp === hp0 - 6 &&
      remote.calls === 1 && remote.arrows === 0 && remote.hp === local.hp,
      '本地=' + JSON.stringify(local) + ' 远端=' + JSON.stringify(remote) + ' hp0=' + hp0);
  }

  // ── K4/K5 凋灵之首 / 风弹命中本地玩家：结算分流（须 survival——创造/旁观被 hurt 早退）──
  {
    const sv = await boot({ mode: 'creative', seed: SEED });
    track(sv.g);
    const s2 = sv.g;
    s2.mobManager.mobs = [];
    const vp = s2.player;
    vp.setMode('survival');
    const hurts = [];
    const origHurt = vp.hurt.bind(vp);
    vp.hurt = (amount, source, vignette) => { hurts.push([amount, source, vignette]); return origHurt(amount, source, vignette); };
    const reset = () => { hurts.length = 0; vp.health = 20; vp.invulnerable = 0; vp.velocity.set(0, 0, 0); vp.clearEffects(); };
    const zero = () => new THREE.Vector3(0, 0, 0);

    // ① 凋灵之首：命中 → 8 伤 + 凋零 II（10s）
    reset();
    s2.witherSkulls.length = 0;
    const q0 = vp.position.clone();
    s2._spawnWitherSkull(new THREE.Vector3(q0.x, q0.y + 0.9, q0.z), zero(), 'wither');
    await step(s2, 1);
    const witherHit = {
      amounts: hurts.map((h) => h[0]), mobHits: hurts.filter((h) => h[1] === 'mob').length,
      level: vp.getEffectLevel('wither'), skulls: s2.witherSkulls.length,
    };

    // ② 风弹（gale）：命中 → 6 伤 + 击退（+x 7 / 上抛 3.5）且**不加凋零**
    reset();
    s2.witherSkulls.length = 0;
    const q1 = vp.position.clone();
    s2._spawnWitherSkull(new THREE.Vector3(q1.x - 0.3, q1.y + 0.9, q1.z), zero(), 'gale');
    await step(s2, 1);
    const galeHit = {
      amounts: hurts.map((h) => h[0]), mobHits: hurts.filter((h) => h[1] === 'mob').length,
      level: vp.getEffectLevel('wither'), vx: vp.velocity.x, vy: vp.velocity.y, skulls: s2.witherSkulls.length,
    };
    assert('K4 凋灵之首结算：命中本地玩家恰 1 次 hurt(8, mob)，并附加凋零 II（getEffectLevel=2）；命中后弹自毁',
      witherHit.mobHits === 1 && witherHit.amounts.indexOf(8) >= 0 && witherHit.level === 2 && witherHit.skulls === 0,
      JSON.stringify(witherHit));
    assert('K5 风弹结算：命中本地玩家恰 1 次 hurt(6, mob) + 击退（vx≈+7、vy>2）且**不加凋零**；命中后弹自毁',
      galeHit.mobHits === 1 && galeHit.amounts.indexOf(6) >= 0 && galeHit.level === 0 &&
      Math.abs(galeHit.vx - 7) < 0.5 && galeHit.vy > 2 && galeHit.skulls === 0,
      JSON.stringify(galeHit));
  }

  // ── K6 广播点唯一：_spawnWitherSkull 是发射端唯一广播点（每发恰 1 次）；远端回执不广播 ──
  {
    const net = [];
    pg.arrows.length = 0;
    pg.witherSkulls.length = 0;
    pg.networkMode = true;
    pg.net = { sendWitherSkull: (...a) => net.push(a), sendArrowShot: () => net.push(['arrow']) };
    const origin = pg.player.position.clone().add(new THREE.Vector3(0, 2, 0));
    const dir = new THREE.Vector3(0, 0, 1);
    const shooter = (dy) => ({ position: new THREE.Vector3(origin.x, origin.y + dy, origin.z), height: 3 });
    const target = { position: pg.player.position.clone() };
    pg._spawnWitherSkull(origin.clone(), dir.clone(), 'wither');
    const one = net.length;                                         // 恰 1（发射端唯一广播点）
    pg.spawnRemoteWitherSkull(origin.x + 2, origin.y, origin.z, 0, 0, 1, 'wither');
    const afterRemote = net.length;                                 // 仍 1（远端回执防回声环）
    pg._spawnWitherSkullVolley(shooter(1), target);
    const afterVolley = net.length;                                 // 1 + 3（三发扇，每发 1 次）
    pg._spawnGaleVolley(shooter(1), target, true);
    const afterGale = net.length;                                   // 1 + 3 + 5（裂心五发宽扇）
    pg.networkMode = false;
    pg._spawnWitherSkull(origin.clone(), dir.clone(), 'wither');
    const offline = net.length;                                     // 单机不广播
    pg.net = null;
    assert('K6 广播点唯一：_spawnWitherSkull 单发恰广播 1 次；spawnRemoteWitherSkull 回执不广播（防回声）；凋灵三发扇 = +3、裂心五发宽扇 = +5（每发恰 1 次，无重复广播）；单机不广播',
      one === 1 && afterRemote === 1 && afterVolley === 4 && afterGale === 9 && offline === 9,
      '网络调用序列 1/远端/' + afterRemote + '/扇射' + afterVolley + '/宽扇' + afterGale + '/单机' + offline);
    pg.witherSkulls.length = 0;
  }

  // ── K7 末影之眼：掷出消耗 1 颗并建 eyeFlight；到期 scene.remove + dispose geo/mat；80% 落回背包 ──
  {
    const inv = pg.inventory;
    inv.slots.fill(null);
    inv.hotbarSelected = 0;
    inv.slots[0] = { name: 'ender_eye', count: 2 };
    pg.eyeFlight = null;
    pg._throwEnderEye();
    const f1 = pg.eyeFlight;
    const thrown = { eyes: inv.slots[0] && inv.slots[0].count, inScene: !!f1 && pScene.children.includes(f1.mesh), total: f1 && f1.total };
    let geoDisposed = 0, matDisposed = 0;
    const og = f1.mesh.geometry.dispose.bind(f1.mesh.geometry);
    f1.mesh.geometry.dispose = () => { geoDisposed++; og(); };
    const om = f1.mesh.material.dispose.bind(f1.mesh.material);
    f1.mesh.material.dispose = () => { matDisposed++; om(); };
    f1.t = f1.total - 0.001;                    // 下一帧必然到点
    const rand = Math.random;
    Math.random = () => 0.5;                    // < 0.8 → 落回背包
    await step(pg, 1);
    Math.random = rand;
    const landed = { flight: pg.eyeFlight, inScene: pScene.children.includes(f1.mesh), geoDisposed, matDisposed, eyes: inv.slots[0] ? inv.slots[0].count : 0 };
    inv.slots.fill(null);
    inv.slots[0] = { name: 'ender_eye', count: 1 };
    pg._throwEnderEye();
    const f2 = pg.eyeFlight;
    f2.t = f2.total - 0.001;
    const rand2 = Math.random;
    Math.random = () => 0.9;                    // ≥ 0.8 → 碎裂（不回背包）
    await step(pg, 1);
    Math.random = rand2;
    const broken = { flight: pg.eyeFlight, eyes: inv.slots[0] ? inv.slots[0].count : 0 };
    assert('K7 末影之眼：掷出消耗 1 颗并建 eyeFlight（total=2.5，mesh 入 scene）；到期从 scene 移除并 dispose geo/mat 各 1 次；rand<0.8 落回背包（1→2）、rand≥0.8 碎裂（1→0）',
      thrown.eyes === 1 && thrown.inScene === true && thrown.total === 2.5 &&
      landed.flight === null && landed.inScene === false && landed.geoDisposed === 1 && landed.matDisposed === 1 && landed.eyes === 2 &&
      broken.flight === null && broken.eyes === 0,
      '掷出=' + JSON.stringify(thrown) + ' 落地=' + JSON.stringify(landed) + ' 碎裂=' + JSON.stringify(broken));
  }

  // ── K8 弓：松手按 charge 插值初速/伤害、消耗 1 箭、广播初速；取消路径清标志并复位拉弓姿态 ──
  {
    pg.player.setMode('survival');              // 消耗箭只在非创造分支（创造不扣箭）
    const inv = pg.inventory;
    inv.slots.fill(null);
    inv.hotbarSelected = 0;
    inv.slots[0] = { name: 'bow', count: 1 };
    inv.add('arrow', 3);
    const countArrows = () => inv.slots.filter((x) => x && x.name === 'arrow').reduce((n, x) => n + x.count, 0);
    const arrowsBefore = countArrows();
    const draws = [];
    const origDraw = pg.hand.setBowDraw.bind(pg.hand);
    pg.hand.setBowDraw = (v) => { draws.push(v); return origDraw(v); };
    const sent = [];
    pg.networkMode = true;
    pg.net = { sendArrowShot: (...a) => sent.push(a), sendWitherSkull: () => {} };
    pg.arrows.length = 0;
    pg._bowCharging = true;
    pg._bowCharge = 0.5;
    pg._releaseBow();
    const arrow = pg.arrows[0];
    const released = {
      charging: pg._bowCharging, charge: pg._bowCharge, n: pg.arrows.length,
      dmg: arrow && arrow.dmg, speed: arrow ? Math.hypot(arrow.vel.x, arrow.vel.y, arrow.vel.z) : -1,
      arrows: countArrows(), sent: sent.length, draws: draws.slice(),
    };
    pg._bowCharging = true;
    pg._bowCharge = 1;
    draws.length = 0;
    pg._cancelBowCharge();
    const cancelled = { charging: pg._bowCharging, charge: pg._bowCharge, draws: draws.slice() };
    pg.networkMode = false;
    pg.net = null;
    pg.arrows.length = 0;
    assert('K8 弓：松手按 charge=0.5 插值（初速 28×(0.3+0.7c)=18.2、伤害 2+round(6c)=5）、消耗 1 箭并广播 sendArrowShot 1 次；_cancelBowCharge 清零 _bowCharging/_bowCharge 并 setBowDraw(null)',
      released.n === 1 && released.dmg === 5 && Math.abs(released.speed - 18.2) < 1e-6 &&
      released.arrows === arrowsBefore - 1 && released.charging === false && released.charge === 0 &&
      released.sent === 1 && released.draws.length === 1 && released.draws[0] === null &&
      cancelled.charging === false && cancelled.charge === 0 && cancelled.draws.length === 1 && cancelled.draws[0] === null,
      '释放=' + JSON.stringify(released) + ' 取消=' + JSON.stringify(cancelled));
  }

  // ── K9 静态共享资源：箭/弹几何与材质跨弹共享（懒建一次）、gale 独立材质、despawn 不 dispose ──
  {
    pg.arrows.length = 0;
    const b1 = pg._shootArrow(1, 6);
    const b2 = pg._shootArrow(1, 6);
    const shotShared = b1.mesh.geometry === b2.mesh.geometry && b1.mesh.material === b2.mesh.material;
    let geoDisposed = 0;
    const og = b1.mesh.geometry.dispose.bind(b1.mesh.geometry);
    b1.mesh.geometry.dispose = () => { geoDisposed++; og(); };
    const nBefore = pg.arrows.length;
    pg._despawnArrow(0);
    const despawn = { n: pg.arrows.length, inScene: pScene.children.includes(b1.mesh), geoDisposed };
    pg.witherSkulls.length = 0;
    pg._spawnWitherSkull(new THREE.Vector3(0, 100, 0), new THREE.Vector3(0, 0, 1), 'wither');
    pg.spawnRemoteWitherSkull(0, 100, 0, 0, 0, 1, 'wither');
    pg._spawnWitherSkull(new THREE.Vector3(0, 100, 0), new THREE.Vector3(0, 0, 1), 'gale');
    const [s1, s2, s3] = pg.witherSkulls;
    const skullShared = s1.mesh.geometry === s2.mesh.geometry && s2.mesh.geometry === s3.mesh.geometry &&
      s1.mesh.material === s2.mesh.material && s3.mesh.material !== s1.mesh.material;
    assert('K9 静态共享资源：箭几何/材质跨弹共享（懒建一次）；凋灵之首与远端弹共享几何+材质、gale 复用几何但用独立材质；_despawnArrow 只摘 scene 不 dispose 共享资源',
      shotShared === true && despawn.n === nBefore - 1 && despawn.inScene === false && despawn.geoDisposed === 0 &&
      skullShared === true,
      '箭共享=' + shotShared + ' despawn=' + JSON.stringify(despawn) + ' 弹共享=' + skullShared);
    pg.arrows.length = 0;
    pg.witherSkulls.length = 0;
  }
}

// ── L. 信标域行为：金字塔等级 / 效果选择与 4s 脉冲 / 光柱资源 ──────────────
// 轮 8 步 4 的迁移面（Beacon）。断言全部经 Game 上的同名真实入口驱动
// （_getBeaconPower / setBeaconEffect / _updateBeaconPulse / _ensureBeaconBeam /
// _removeBeaconBeam / _breakBeacon / _clearBeaconState），并单独钉住 BeaconScreen 的两处外部调用面
// （:60 show() 读 _getBeaconPower、:49 确认回调按 min(2,max(1,power)) 调 setBeaconEffect）。
//
// 两处刻意的设计：
//   1) 用独立 boot：本段往世界写方块、往 scene 挂光柱，借 A–H 段的共享 g 会污染其 children/区块数比值。
//   2) 信标塔建在 y=200 的纯空气层（避开地形与结构），玩家位置直接 set 到塔旁做距离判定——
//      本段不驱动帧循环，物理不会把玩家拉走。
{
  const Reg = (await import('../src/core/BlockRegistry.js')).BlockRegistry;
  const IRON = Reg.getId('iron_block');
  const STONE = Reg.getId('stone');
  const lj = await boot({ mode: 'creative', seed: SEED });
  track(lj.g);
  const lg = lj.g;
  const lScene = lg.renderer.scene;
  const bx = Math.floor(lg.player.position.x), bz = Math.floor(lg.player.position.z), by = 200;
  const isBeam = (o) => !!(o && o.isMesh && o.material && o.material.color && o.material.color.getHex() === 0xf2f0dc &&
    o.material.opacity === 0.22 && o.geometry && o.geometry.parameters && o.geometry.parameters.width === 0.4);
  const beams = () => lScene.children.filter(isBeam);
  const inScene = (m) => lScene.children.includes(m);
  const layer = (l, id) => { for (let dx = -l; dx <= l; dx++) for (let dz = -l; dz <= l; dz++) lg.world.setBlock(bx + dx, by - l, bz + dz, id); };

  // ── L1 金字塔真值表：空基座 0 → 逐层 3×3/5×5/7×7/9×9 = 1/2/3/4；断层即停；非白名单方块不算 ──
  const p0 = lg._getBeaconPower(bx, by, bz);
  layer(1, IRON); const p1 = lg._getBeaconPower(bx, by, bz);
  layer(2, IRON); const p2 = lg._getBeaconPower(bx, by, bz);
  layer(3, IRON); const p3 = lg._getBeaconPower(bx, by, bz);
  layer(4, IRON); const p4 = lg._getBeaconPower(bx, by, bz);
  lg.world.setBlock(bx + 1, by - 1, bz + 1, STONE); const cut1 = lg._getBeaconPower(bx, by, bz);
  lg.world.setBlock(bx + 1, by - 1, bz + 1, IRON);
  lg.world.setBlock(bx + 2, by - 2, bz + 2, STONE); const cut2 = lg._getBeaconPower(bx, by, bz);
  lg.world.setBlock(bx + 2, by - 2, bz + 2, IRON);
  const restored = lg._getBeaconPower(bx, by, bz);
  assert('L1 _getBeaconPower 真值表：空基座 0 → 3×3/5×5/7×7/9×9 = 1/2/3/4；首层缺角（换成不在白名单的石头）=0、二层缺角=1、补回=4',
    p0 === 0 && p1 === 1 && p2 === 2 && p3 === 3 && p4 === 4 && cut1 === 0 && cut2 === 1 && restored === 4,
    `p=${[p0, p1, p2, p3, p4].join('/')} 缺角1=${cut1} 缺角2=${cut2} 复原=${restored}`);
  layer(2, 0); layer(3, 0); layer(4, 0); // 收到 3×3（power=1），供后续激活/脉冲段使用

  // ── L2 主菜单期（world 尚未创建）：守卫返回 0 且不抛（构造期漏实例化控制器会在这里炸）──
  const lMenu = await createGame();
  let menuPower = -1;
  try { menuPower = lMenu.g._getBeaconPower(bx, by, bz); } catch (err) { menuPower = 'throw:' + (err && err.message); }
  shutdown(lMenu.g);
  assert('L2 主菜单期 game.world 为 null 时 _getBeaconPower 返回 0', menuPower === 0, 'menuPower=' + String(menuPower));

  // ── L3 BeaconScreen 外部调用面：show() 用 _getBeaconPower 填 power 并吞掉输入，hide() 恢复 ──
  const chat = [];
  const savedChat = lg.chatBox;
  lg.chatBox = { add: (text, color) => chat.push([text, color]) };
  const pulses = [];
  const origApply = lg.player.applyEffect.bind(lg.player);
  lg.player.applyEffect = (n, l, d) => { pulses.push([n, l, d]); return origApply(n, l, d); };
  const snap = () => { const e = lg.player.effects.get('speed'); return { pulses: pulses.length, time: e ? e.time : 0, level: e ? e.level : 0 }; };
  lg.player.effects.clear();
  lg.player.position.set(bx + 0.5, by, bz + 0.5); // 站到塔旁
  layer(1, 0);                                    // 拆掉唯一一层 → 无基座
  lg.beaconScreen.show(bx, by, bz);
  const noBase = { power: lg.beaconScreen.power, visible: lg.beaconScreen.visible, controls: lg.controls.enabled };
  lg.beaconScreen.hide();
  const restoredControls = lg.controls.enabled;
  layer(1, IRON);                                 // 3×3 → power=1
  lg.beaconScreen.show(bx, by, bz);
  const withBase = { power: lg.beaconScreen.power, controls: lg.controls.enabled };
  assert('L3 BeaconScreen 外部面：show() 用 _getBeaconPower 填 power（无基座 0 / 3×3 为 1）并置 controls.enabled=false，hide() 恢复；setBeaconEffect 仍可从外部直接调',
    noBase.power === 0 && noBase.visible === true && noBase.controls === false &&
    restoredControls === true && withBase.power === 1 && withBase.controls === false &&
    typeof lg.setBeaconEffect === 'function',
    '无基座=' + JSON.stringify(noBase) + ' 有基座=' + JSON.stringify(withBase) + ' 恢复=' + restoredControls);

  // ── L4 setBeaconEffect（按 BeaconScreen:49 的调用形态驱动）：写 player.effects + 建光柱 + 立即脉冲 + 播报 ──
  const sceneBefore = lScene.children.length;
  lg.setBeaconEffect(bx, by, bz, 'speed', Math.min(2, Math.max(1, lg.beaconScreen.power)));
  lg.beaconScreen.hide();
  lg.chatBox = savedChat;
  const eff0 = lg.player.effects.get('speed');
  const beam0 = beams();
  const m0 = beam0[0];
  assert('L4 setBeaconEffect：写 player.effects {level=1,time=12} 并立即脉冲一次；建光柱 1 条（高 max(16,250-y)=50、位于 y+h/2、opacity 0.22/transparent/depthWrite=false）；chatBox 存在时播报 1 条含「速度 ×1」的 #ffd 提示',
    !!eff0 && eff0.level === 1 && eff0.time === 12 &&
    pulses.length === 1 && pulses[0][0] === 'speed' && pulses[0][1] === 1 && pulses[0][2] === 12 &&
    beam0.length === 1 && inScene(m0) && lScene.children.length === sceneBefore + 1 &&
    m0.geometry.parameters.height === 50 && m0.position.x === bx + 0.5 && m0.position.y === by + 25 && m0.position.z === bz + 0.5 &&
    m0.material.transparent === true && m0.material.opacity === 0.22 && m0.material.depthWrite === false &&
    chat.length === 1 && chat[0][1] === '#ffd' && chat[0][0].includes('速度') && chat[0][0].includes('×1'),
    'eff=' + JSON.stringify(eff0) + ' pulses=' + JSON.stringify(pulses) + ' beams=' + beam0.length + ' chat=' + JSON.stringify(chat));

  // ── L5 4s 脉冲节奏 + 12s 无缝续期（12s > 4s：效果绝不掉线）──
  const advance = (n, dt) => { for (let i = 0; i < n; i++) { lg.player.tickEffects(dt); lg._updateBeaconPulse(dt); } };
  advance(16, 0.25);                              // t=4.00s：首帧（timer 由 0 起）补第 1 次脉冲
  const at4 = snap();
  advance(1, 0.25);                               // t=4.25s：timer 归零 → 补第 2 次，时长刷回 12s
  const at425 = snap();
  advance(15, 0.25);                              // t=8.00s：周期未到，一次都不补
  const at8 = snap();
  advance(1, 0.25);                               // t=8.25s：补第 3 次
  const at825 = snap();
  assert('L5 脉冲节奏：激活后 4.0s 内只补脉冲 1 次、再 3.75s 一次都不补、t=8.25s 补第 3 次；每次补脉冲把时长刷回 12s（12s > 4s = 无缝续期，等级恒 1）',
    at4.pulses === 2 && at4.time === 8.25 && at425.pulses === 3 && at425.time === 12 &&
    at8.pulses === 3 && at8.time === 8.25 && at825.pulses === 4 && at825.time === 12 &&
    at825.level === 1,
    `4.00s=${JSON.stringify(at4)} 4.25s=${JSON.stringify(at425)} 8.00s=${JSON.stringify(at8)} 8.25s=${JSON.stringify(at825)}`);

  // ── L6 范围 = 10×power 且边界含等号；基座 1→2 级后脉冲按 level=2 续期并重建光柱 ──
  lg.player.effects.clear();
  lg.player.position.set(bx + 0.5 + 10, by, bz + 0.5);   // 距离恰 10
  const nNear = pulses.length;
  lg._updateBeaconPulse(5);
  const ne = lg.player.effects.get('speed');
  const near = { pulses: pulses.length - nNear, level: ne ? ne.level : 0, time: ne ? ne.time : 0 };
  lg.player.effects.clear();
  lg.player.position.set(bx + 0.5 + 10.5, by, bz + 0.5); // 距离 10.5
  const nFar = pulses.length;
  lg._updateBeaconPulse(5);
  const far = { pulses: pulses.length - nFar, has: lg.player.effects.has('speed') };
  lg.player.position.set(bx + 0.5, by, bz + 0.5);
  const mBefore = beams()[0];
  layer(2, IRON);                                        // 基座 1 → 2 级
  lg.player.effects.clear();
  lg._updateBeaconPulse(5);
  const up = { args: pulses[pulses.length - 1], beams: beams().length, replaced: beams()[0] !== mBefore, oldInScene: inScene(mBefore) };
  assert('L6 范围=10×power 且边界含等号：距离 10 生效（level=1/time=12）、10.5 不生效（applyEffect 零调用）；基座 1→2 级后补脉冲按 level=2 续期（范围 20）并重建光柱（旧 mesh 摘除）',
    near.pulses === 1 && near.level === 1 && near.time === 12 && far.pulses === 0 && far.has === false &&
    up.args[0] === 'speed' && up.args[1] === 2 && up.args[2] === 12 &&
    up.beams === 1 && up.replaced === true && up.oldInScene === false,
    '近=' + JSON.stringify(near) + ' 远=' + JSON.stringify(far) + ' 升级=' + JSON.stringify(up));

  // ── L7 _breakBeacon：只清该 key 的激活态与光柱（别的 key 的光柱不动）──
  lg._ensureBeaconBeam('stray', bx + 8, by, bz + 8);
  const keyMesh = beams().find((m) => m.position.x === bx + 0.5);
  const strayMesh = beams().find((m) => m.position.x === bx + 8.5);
  let keyGeoDisposed = 0, keyMatDisposed = 0;
  const okGeo = keyMesh.geometry.dispose.bind(keyMesh.geometry);
  keyMesh.geometry.dispose = () => { keyGeoDisposed++; okGeo(); };
  const okMat = keyMesh.material.dispose.bind(keyMesh.material);
  keyMesh.material.dispose = () => { keyMatDisposed++; okMat(); };
  lg._breakBeacon(bx, by, bz);
  const broken = {
    beams: beams().length, keyGone: !inScene(keyMesh), strayStill: inScene(strayMesh),
    geoDisposed: keyGeoDisposed, matDisposed: keyMatDisposed,
  };
  lg.player.effects.clear();
  const nBroken = pulses.length;
  lg._updateBeaconPulse(5);
  const noMore = { pulses: pulses.length - nBroken, has: lg.player.effects.has('speed') };
  assert('L7 挖掉信标 _breakBeacon：该 key 的光柱摘出 scene 且 geometry/material 各 dispose 1 次、另一 key 的光柱不受影响；激活态被清 → 之后补脉冲不再给玩家上效果',
    broken.beams === 1 && broken.keyGone === true && broken.strayStill === true &&
    broken.geoDisposed === 1 && broken.matDisposed === 1 && noMore.pulses === 0 && noMore.has === false,
    '断后=' + JSON.stringify(broken) + ' 脉冲=' + JSON.stringify(noMore));

  // ── L8 _clearBeaconState：清光柱（含非激活 key 的 stray）+ 激活表，二次调用幂等 ──
  let strayGeoDisposed = 0;
  const osGeo = strayMesh.geometry.dispose.bind(strayMesh.geometry);
  strayMesh.geometry.dispose = () => { strayGeoDisposed++; osGeo(); };
  lg.setBeaconEffect(bx, by, bz, 'haste', 2);            // 重新激活：激活表 + 光柱各 1 条
  const beforeClear = { beams: beams().length, activated: lg.player.effects.has('haste') };
  lg._clearBeaconState();
  lg.player.effects.clear();
  const nClear = pulses.length;
  lg._updateBeaconPulse(5);
  const afterClear = {
    beams: beams().length, strayGone: !inScene(strayMesh), strayDisposed: strayGeoDisposed,
    pulses: pulses.length - nClear, has: lg.player.effects.has('haste'),
  };
  lg._clearBeaconState();                                // 幂等：不抛、不再重复 dispose
  const twice = { beams: beams().length, strayDisposed: strayGeoDisposed };
  lg.player.applyEffect = origApply;
  assert('L8 _clearBeaconState：场景里所有光柱（激活 key + stray）摘出并各 dispose、激活表清空后补脉冲不再触发效果；二次调用幂等（不抛、不重复 dispose）',
    beforeClear.beams === 2 && beforeClear.activated === true &&
    afterClear.beams === 0 && afterClear.strayGone === true && afterClear.strayDisposed === 1 &&
    afterClear.pulses === 0 && afterClear.has === false &&
    twice.beams === 0 && twice.strayDisposed === 1,
    '清前=' + JSON.stringify(beforeClear) + ' 清后=' + JSON.stringify(afterClear) + ' 二次=' + JSON.stringify(twice));
}

// ── M. 传送门域行为：点火 / 逐框嵌眼 / 站门计时与防回弹 / 到达落点与返程门 / 立地面下探 ──
// 轮 8 步 5 的迁移面（PortalSystem）。断言全部经 Game 上的同名真实入口驱动
// （_tryLightPortal / _tryPlaceEndEye / updatePortals / _afterPortalArrival / _resolveArrivalY；
// 折跃门由 updatePortals 触发 _useGatewayPortal 做真实同维瞬移），只 stub 两处**域外**协作面：
// chatBox（单机为 null）与 switchDimension（真跑会整世界重建，属 L17 域，本步不动）。
// 穿越三件套 _portalTimer/_portalArmed/_portalCooldown 按红线留在 Game（start() 复位，禁改区），
// 本段直接读写 Game 字段——这正是要钉住的不变量。
{
  const Reg = (await import('../src/core/BlockRegistry.js')).BlockRegistry;
  const Chunky = await import('../src/core/Chunk.js');
  const Dims = await import('../src/core/dimensions.js');
  const OBS = Reg.getId('obsidian'), GLOW = Reg.getId('glowstone'), STONE = Reg.getId('stone');
  const NETHER_PORTAL = Reg.getId('nether_portal'), AETHER_PORTAL = Reg.getId('aether_portal');
  const FRAME = Reg.getId('end_portal_frame'), EYE = Reg.getId('end_portal_frame_eye');
  const END_PORTAL = Reg.getId('end_portal'), GATEWAY = Reg.getId('end_gateway');

  const m = await boot({ mode: 'creative', seed: SEED });
  track(m.g);
  const mg = m.g;
  const chat = [];
  mg.chatBox = { add: (text, color) => chat.push([text, color]) };
  mg.running = true; // boot() 收尾会 stop()（running=false），真实对局中恒 true——_afterPortalArrival 首行读它
  const lastChat = () => chat[chat.length - 1] || ['', ''];
  const countLedger = (id) => { let n = 0; for (const [, v] of mg.world.modifiedBlocks) if (v === id) n++; return n; };
  const px0 = Math.floor(mg.player.position.x), pz0 = Math.floor(mg.player.position.z);

  // ── M1 打火石点框：黑曜石框 → 下界门 / 萤石框 → 天域门 ──
  // 4×5 框（内 2×3）沿 x 轴：上下整行 + 左右立柱；点底框上表面 → 候选格 = 框内空气
  const buildFrame = (bx, by, bz, frameId) => {
    for (let ix = -1; ix <= 2; ix++) {
      mg.world.setBlock(bx + ix, by - 1, bz, frameId);
      mg.world.setBlock(bx + ix, by + 3, bz, frameId);
    }
    for (let iy = 0; iy <= 2; iy++) {
      mg.world.setBlock(bx - 1, by + iy, bz, frameId);
      mg.world.setBlock(bx + 2, by + iy, bz, frameId);
    }
  };
  const interior = (bx, by, bz) => {
    const a = [];
    for (let ix = 0; ix <= 1; ix++) for (let iy = 0; iy <= 2; iy++) a.push(mg.world.getBlock(bx + ix, by + iy, bz));
    return a;
  };
  const bx1 = px0 + 8, by1 = 200, bz1 = pz0, bz2 = pz0 + 8;
  buildFrame(bx1, by1, bz1, OBS);
  const litNether = mg._tryLightPortal({ block: { x: bx1, y: by1 - 1, z: bz1 }, normal: { x: 0, y: 1, z: 0 } }, Reg.getByName('obsidian'));
  const netherFill = interior(bx1, by1, bz1);
  const netherChat = lastChat();
  const frameKept = mg.world.getBlock(bx1 - 1, by1 + 1, bz1) === OBS && mg.world.getBlock(bx1, by1 - 1, bz1) === OBS;
  buildFrame(bx1, by1, bz2, GLOW);
  const litAether = mg._tryLightPortal({ block: { x: bx1, y: by1 - 1, z: bz2 }, normal: { x: 0, y: 1, z: 0 } }, Reg.getByName('glowstone'));
  const aetherFill = interior(bx1, by1, bz2);
  const aetherChat = lastChat();
  assert('M1 点火：黑曜石框填 6 格 nether_portal、萤石框填 6 格 aether_portal；框材原样保留、返回 true（点击已消费）、播报「…被点亮了…」（#a7f）',
    litNether === true && netherFill.length === 6 && netherFill.every((id) => id === NETHER_PORTAL) && frameKept &&
    litAether === true && aetherFill.length === 6 && aetherFill.every((id) => id === AETHER_PORTAL) &&
    netherChat[0].includes('下界传送门') && netherChat[1] === '#a7f' &&
    aetherChat[0].includes('天域传送门') && aetherChat[1] === '#a7f',
    '下界=' + JSON.stringify(netherFill) + ' 天域=' + JSON.stringify(aetherFill) + ' 播报=' + JSON.stringify([netherChat, aetherChat]));

  // 非法框：独块黑曜石（无框）→ 返回 true（打火石无"生火"语义可回退）但零填充 + 播报「框架不完整」
  const lx1 = bx1, ly1 = by1 + 10, lz1 = bz1;
  mg.world.setBlock(lx1, ly1, lz1, OBS);
  const ledgerBeforeBad = countLedger(NETHER_PORTAL) + countLedger(AETHER_PORTAL);
  const rBad = mg._tryLightPortal({ block: { x: lx1, y: ly1, z: lz1 }, normal: { x: 0, y: 1, z: 0 } }, Reg.getByName('obsidian'));
  const badChat = lastChat();
  const ledgerAfterBad = countLedger(NETHER_PORTAL) + countLedger(AETHER_PORTAL);
  const rNoAir = mg._tryLightPortal({ block: { x: bx1 - 1, y: by1 + 1, z: bz1 }, normal: { x: 1, y: 0, z: 0 } }, Reg.getByName('obsidian'));
  const rNotFrame = mg._tryLightPortal({ block: { x: lx1, y: ly1, z: lz1 }, normal: { x: 0, y: 1, z: 0 } }, Reg.getByName('stone'));
  assert('M1b 点火拒绝路径：非法框返回 true 但账本零新增 + 播报「框架不完整」（#fa8）；候选格非空气返回 false；非框材 targetDef 返回 false',
    rBad === true && ledgerAfterBad === ledgerBeforeBad && badChat[0].includes('框架不完整') && badChat[1] === '#fa8' &&
    rNoAir === false && rNotFrame === false,
    'rBad=' + rBad + ' 账本=' + ledgerBeforeBad + '->' + ledgerAfterBad + ' 播报=' + JSON.stringify(badChat) + ' rNoAir=' + rNoAir + ' rNotFrame=' + rNotFrame);

  // ── M2 末影之眼逐框嵌眼：第 11 眼不激活；第 12 眼取**远边**点击（窗口原点须枚举到 -4）才激活 ──
  const ring5 = (w0x, wy2, w0z) => {
    const pos = [];
    for (let ix = 0; ix < 5; ix++) for (let iz = 0; iz < 5; iz++) {
      const corner = (ix === 0 || ix === 4) && (iz === 0 || iz === 4);
      const edge = ix === 0 || ix === 4 || iz === 0 || iz === 4;
      if (!edge || corner) continue;
      pos.push([ix, iz]);
      mg.world.setBlock(w0x + ix, wy2, w0z + iz, FRAME);
    }
    for (let ix = 1; ix <= 3; ix++) for (let iz = 1; iz <= 3; iz++) mg.world.setBlock(w0x + ix, wy2, w0z + iz, 0);
    return pos;
  };
  const centerIds = (w0x, wy2, w0z) => {
    const a = [];
    for (let ix = 1; ix <= 3; ix++) for (let iz = 1; iz <= 3; iz++) a.push(mg.world.getBlock(w0x + ix, wy2, w0z + iz));
    return a;
  };
  const w0x = px0 + 24, wy2 = 210, w0z = pz0;
  const NEARX = [0, 2], FARX = [4, 2]; // 近边（窗口原点 ox=0）/ 远边（须枚举到 ox=-4）
  const ring = ring5(w0x, wy2, w0z);
  for (const [ix, iz] of ring) {
    if ((ix === NEARX[0] && iz === NEARX[1]) || (ix === FARX[0] && iz === FARX[1])) continue;
    mg.world.setBlock(w0x + ix, wy2, w0z + iz, EYE);
  }
  mg.player.setMode('survival');
  mg.inventory.slots[mg.inventory.hotbarSelected] = { name: 'ender_eye', count: 5, data: null };
  const eyesStart = mg.inventory.getSelected().count;
  chat.length = 0;
  const r11 = mg._tryPlaceEndEye({ block: { x: w0x + NEARX[0], y: wy2, z: w0z + NEARX[1] }, normal: { x: -1, y: 0, z: 0 } }, Reg.getByName('end_portal_frame'));
  const c11 = { center: centerIds(w0x, wy2, w0z), eye: mg.world.getBlock(w0x + NEARX[0], wy2, w0z + NEARX[1]) === EYE, chat: lastChat(), stock: mg.inventory.getSelected().count };
  const r12 = mg._tryPlaceEndEye({ block: { x: w0x + FARX[0], y: wy2, z: w0z + FARX[1] }, normal: { x: 1, y: 0, z: 0 } }, Reg.getByName('end_portal_frame'));
  const c12 = { center: centerIds(w0x, wy2, w0z), eye: mg.world.getBlock(w0x + FARX[0], wy2, w0z + FARX[1]) === EYE, chat: lastChat(), stock: mg.inventory.getSelected().count };
  assert('M2 逐框嵌眼：第 11 眼（近边点击）只嵌框 + 播报「11/12」、中心 3×3 仍全空气；第 12 眼取**远边**点击 → 嵌框 + 中心 3×3 填 end_portal + 播报激活；生存各消耗 1 眼',
    r11 === true && c11.eye === true && c11.center.every((id) => id === 0) && c11.chat[0].includes('11/12') && c11.stock === eyesStart - 1 &&
    r12 === true && c12.eye === true && c12.center.length === 9 && c12.center.every((id) => id === END_PORTAL) &&
    c12.chat[0].includes('末地传送门被激活了') && c12.stock === eyesStart - 2,
    '11眼=' + JSON.stringify(c11) + ' 12眼=' + JSON.stringify(c12));

  // 散框（非环位）不消耗；targetDef 非 end_portal_frame 直接 false
  const scat = px0 + 40;
  mg.world.setBlock(scat, wy2, pz0, FRAME);
  const stockBefore = mg.inventory.getSelected().count;
  const rScat = mg._tryPlaceEndEye({ block: { x: scat, y: wy2, z: pz0 }, normal: { x: 0, y: 1, z: 0 } }, Reg.getByName('end_portal_frame'));
  const scatAfter = { kept: mg.world.getBlock(scat, wy2, pz0) === FRAME, stock: mg.inventory.getSelected().count };
  const rOtherTarget = mg._tryPlaceEndEye({ block: { x: scat, y: wy2, z: pz0 }, normal: { x: 0, y: 1, z: 0 } }, Reg.getByName('stone'));
  assert('M2b 散框不消耗：非环位独框返回 false、方块与眼数量都不变；targetDef 非 end_portal_frame 直接 false',
    rScat === false && scatAfter.kept === true && scatAfter.stock === stockBefore && rOtherTarget === false,
    'rScat=' + rScat + ' 散框=' + JSON.stringify(scatAfter) + ' 原数=' + stockBefore + ' rOther=' + rOtherTarget);

  // ── M3 站门计时与防回弹：下界门 2s 阈值 / 离门才重新武装 / 到达 cooldown 4s 前置拦截 ──
  const switched = [];
  mg.switchDimension = (dim, arrival) => { switched.push([dim, arrival]); return Promise.resolve(true); };
  const sx3 = px0 + 6, sz3 = pz0 + 6, sy3 = 202;
  mg.world.setBlock(sx3, sy3 - 1, sz3, STONE);
  for (let dy = 0; dy <= 2; dy++) mg.world.setBlock(sx3, sy3 + dy, sz3, 0);
  mg.player.position.set(sx3 + 0.5, sy3, sz3 + 0.5);
  mg.player.velocity.set(0, 0, 0);
  mg._portalTimer = 0; mg._portalArmed = true; mg._portalCooldown = 0;
  const drive = (sec, dt = 0.1) => { const n = Math.round(sec / dt); for (let i = 0; i < n; i++) mg.updatePortals(dt); };
  mg.world.setBlock(sx3, sy3, sz3, NETHER_PORTAL);
  chat.length = 0;
  drive(1.9);
  const at19 = { calls: switched.length, timer: mg._portalTimer, armed: mg._portalArmed };
  drive(0.2);
  const at21 = { calls: switched.length, timer: mg._portalTimer, armed: mg._portalArmed, dim: switched[0] && switched[0][0], arrival: switched[0] && switched[0][1], chat: lastChat() };
  assert('M3a 站门 2s 阈值：站入下界门 1.9s 不触发（计时器累积到 1.9+ 且仍武装），2.1s 触发一次 → 目标维度 nether、落点 = 玩家坐标 1/8 换算向下取整 + portal 标记、计时器归零 + 撤武装、播报「传送门轰鸣着将你送往…」（#a7f）',
    at19.calls === 0 && at19.timer > 1.8 && at19.timer < 2.0 && at19.armed === true &&
    at21.calls === 1 && at21.timer === 0 && at21.armed === false && at21.dim === 'nether' &&
    at21.arrival && at21.arrival.x === Math.floor((sx3 + 0.5) / 8) && at21.arrival.z === Math.floor((sz3 + 0.5) / 8) && at21.arrival.portal === 'nether' &&
    at21.chat[0].includes('传送门轰鸣着将你送往') && at21.chat[1] === '#a7f',
    '1.9s=' + JSON.stringify(at19) + ' 2.1s=' + JSON.stringify(at21));

  drive(3.0); // 仍站在门里：未武装 → 计时器零累积，绝不二次触发
  const stayed = { calls: switched.length, timer: mg._portalTimer, armed: mg._portalArmed };
  mg.world.setBlock(sx3, sy3, sz3, 0); // 离门
  drive(0.5);
  const leftDoor = { armed: mg._portalArmed, timer: mg._portalTimer };
  mg.world.setBlock(sx3, sy3, sz3, NETHER_PORTAL); // 再入门
  drive(1.9);
  const re19 = { calls: switched.length };
  drive(0.2);
  const re21 = { calls: switched.length };
  assert('M3b 防回弹：触发后仍站 3s 不二次触发（计时器恒 0）；离门一帧后 _portalArmed 复位为 true；再入门须满 2s 才二次触发（1.9s 时仍未触发）',
    stayed.calls === 1 && stayed.timer === 0 && stayed.armed === false &&
    leftDoor.armed === true && leftDoor.timer === 0 &&
    re19.calls === 1 && re21.calls === 2,
    '停留=' + JSON.stringify(stayed) + ' 离门=' + JSON.stringify(leftDoor) + ' 再入1.9s=' + JSON.stringify(re19) + ' 再入2.1s=' + JSON.stringify(re21));

  // 到达态（无坐标分支）：cooldown=4 且撤武装；冷却期内连"离门重新武装"都被前置拦截、计时器零累积
  mg._afterPortalArrival({ portal: 'nether' });
  const arrived = { cooldown: mg._portalCooldown, armed: mg._portalArmed };
  mg.world.setBlock(sx3, sy3, sz3, 0);
  drive(2.2);
  const inCooldown = { calls: switched.length, timer: mg._portalTimer, armed: mg._portalArmed, cooldown: mg._portalCooldown };
  drive(1.9);
  const cooled = { armed: mg._portalArmed, cooldown: mg._portalCooldown };
  mg.world.setBlock(sx3, sy3, sz3, NETHER_PORTAL);
  drive(2.1);
  const afterCooled = { calls: switched.length };
  assert('M3c 到达 cooldown：无坐标到达置 cooldown=4 + 撤武装；冷却期内（离门 2.2s）计时器零累积且**不**重新武装（2.2s 时冷却还剩 1.8）；冷却归零 + 离门后才武装；此后站门 2.1s 触发第 3 次',
    arrived.cooldown === 4 && arrived.armed === false &&
    inCooldown.calls === 2 && inCooldown.timer === 0 && inCooldown.armed === false && Math.abs(inCooldown.cooldown - 1.8) < 0.01 &&
    cooled.armed === true && cooled.cooldown <= 0 && afterCooled.calls === 3,
    '到达=' + JSON.stringify(arrived) + ' 冷却中=' + JSON.stringify(inCooldown) + ' 冷却尽=' + JSON.stringify(cooled) + ' 再触发=' + JSON.stringify(afterCooled));

  // ── M4 到达落点：24 格内吸附既有门 / 门外自动建 4×5 返程门 / 无坐标与未知种类只置到达态 ──
  mg._portalArmed = true; mg._portalTimer = 0; mg._portalCooldown = 0;
  chat.length = 0;
  const ax4 = px0 + 320, az4 = pz0 + 320;
  const ledgerBuiltBefore = countLedger(NETHER_PORTAL);
  mg._afterPortalArrival({ x: ax4, z: az4, portal: 'nether' });
  const pyA = mg.player.position.y;
  const built = {
    footPortal: mg.world.getBlock(ax4 + 1, pyA, az4) === NETHER_PORTAL,
    leftFrame: mg.world.getBlock(ax4, pyA, az4) === OBS,
    rightFrame: mg.world.getBlock(ax4 + 3, pyA, az4) === OBS,
    atStand: mg.player.position.x === ax4 + 1.5 && mg.player.position.z === az4 + 0.5,
    velZero: mg.player.velocity.length() === 0,
    cooldown: mg._portalCooldown, armed: mg._portalArmed, chat: lastChat(),
  };
  const ledgerBuiltAfter = countLedger(NETHER_PORTAL);
  assert('M4a 无门自动建返程门：落点 24 格内无同类门 → 就地建 4×5 门（账本新增 6 格 nether_portal、左右立柱为黑曜石），玩家被放到门内底格中心（落点 +1.5/+0.5）、速度清零、cooldown=4 + 撤武装，播报「你在落点建造了一座返程传送门」',
    built.footPortal === true && built.leftFrame === true && built.rightFrame === true && built.atStand === true &&
    ledgerBuiltAfter - ledgerBuiltBefore === 6 && built.velZero === true &&
    built.cooldown === 4 && built.armed === false && built.chat[0].includes('你在落点建造了一座返程传送门') && built.chat[1] === '#a7f',
    JSON.stringify(built) + ' 账本=' + ledgerBuiltBefore + '->' + ledgerBuiltAfter);

  const ledgerSnapBefore = countLedger(NETHER_PORTAL);
  mg._afterPortalArrival({ x: ax4 + 20, z: az4, portal: 'nether' }); // 距最近门格 18 格 → 吸附
  const snapPos = { x: mg.player.position.x, y: mg.player.position.y, z: mg.player.position.z };
  const snap = { ledger: countLedger(NETHER_PORTAL), footPortal: mg.world.getBlock(Math.floor(snapPos.x), snapPos.y, Math.floor(snapPos.z)) === NETHER_PORTAL, cooldown: mg._portalCooldown };
  mg._afterPortalArrival({ x: ax4 + 40, z: az4, portal: 'nether' });  // 距最近门格 37 格 → 门外，另建一座
  const farBuild = { ledger: countLedger(NETHER_PORTAL), footPortal: mg.world.getBlock(Math.floor(mg.player.position.x), mg.player.position.y, Math.floor(mg.player.position.z)) === NETHER_PORTAL };
  assert('M4b 24 格吸附半径：落点在既有门 18 格内 → 吸附到账本门格中心（脚格是门方块、位置在门体范围内）且不新建（账本零新增）；37 格外 → 不走吸附、另建一座（账本 +6）',
    snap.ledger === ledgerSnapBefore && snap.footPortal === true && snap.cooldown === 4 &&
    snapPos.x > ax4 && snapPos.x < ax4 + 4 && snapPos.z === az4 + 0.5 &&
    farBuild.ledger === ledgerSnapBefore + 6 && farBuild.footPortal === true,
    '吸附=' + JSON.stringify(snap) + ' 位置=' + JSON.stringify(snapPos) + ' 远建=' + JSON.stringify(farBuild));

  mg.player.position.set(px0 + 0.5, 220, pz0 + 0.5);
  const ledgerNoPos = countLedger(NETHER_PORTAL);
  mg._afterPortalArrival({ portal: 'end' }); // 仅 portal 标记（末地出生点链）
  const noPos = { pos: [mg.player.position.x, mg.player.position.y, mg.player.position.z], ledger: countLedger(NETHER_PORTAL), cooldown: mg._portalCooldown, armed: mg._portalArmed };
  mg._afterPortalArrival({ x: ax4 + 60, z: az4, portal: 'bogus' }); // 未知种类（服务器可回传任意串）
  const bogus = { pos: [mg.player.position.x, mg.player.position.y, mg.player.position.z], ledger: countLedger(NETHER_PORTAL) };
  assert('M4c 只置到达态：无坐标 arrival（末地出生点链）→ 位置不动、不建门、cooldown=4 + 撤武装；未知 portal 种类 → 同样不吸附不建门',
    noPos.pos[0] === px0 + 0.5 && noPos.pos[1] === 220 && noPos.pos[2] === pz0 + 0.5 && noPos.ledger === ledgerNoPos &&
    noPos.cooldown === 4 && noPos.armed === false &&
    bogus.ledger === ledgerNoPos && bogus.pos[0] === px0 + 0.5 && bogus.pos[1] === 220,
    '无坐标=' + JSON.stringify(noPos) + ' 未知种类=' + JSON.stringify(bogus));

  const mMenu = await createGame();
  let menuArrival = 'n/a';
  try { mMenu.g._afterPortalArrival({ x: 0, z: 0, portal: 'nether' }); menuArrival = 'ok'; } catch (err) { menuArrival = 'throw:' + (err && err.message); }
  shutdown(mMenu.g);
  assert('M4d 主菜单期（world/running 皆无）：_afterPortalArrival 早退不抛（构造期漏实例化传送门控制器会在这里炸）',
    menuArrival === 'ok', 'menuArrival=' + menuArrival);

  // ── M5 立地面下探 _resolveArrivalY：与真实生成器重算的"最高可站立空气层"逐值一致 ──
  // 独立样本：用该维度真实生成器现造临时区块重算（断言"最高且合法"，不是复述实现）
  const oracle = (dim, x, z) => {
    const def = Dims.getDimension(dim);
    const gen = def.createGenerator(mg.world.seed, { biomeScale: mg.biomeScale });
    const cx = Math.floor(x / Chunky.CHUNK_SIZE), cz = Math.floor(z / Chunky.CHUNK_SIZE);
    const c = new Chunky.Chunk(cx, cz);
    gen.generateChunk(c);
    const lx = x - cx * Chunky.CHUNK_SIZE, lz = z - cz * Chunky.CHUNK_SIZE;
    const top = Math.min(def.spawnScanTop || 140, Chunky.CHUNK_HEIGHT - 2);
    const valid = [];
    for (let y = top; y >= 1; y--) {
      if (c.get(lx, y, lz) === 0 && c.get(lx, y + 1, lz) === 0) {
        const d = Reg.getById(c.get(lx, y - 1, lz));
        if (d && d.solid) valid.push(y);
      }
    }
    return { max: valid.length ? valid[0] : -1, count: valid.length };
  };
  const qx = px0 + 137, qz = pz0 - 91;
  const owOracle = oracle('overworld', qx, qz);
  const neOracle = oracle('nether', qx, qz);
  const owY = mg._resolveArrivalY('overworld', qx, qz);
  const neY = mg._resolveArrivalY('nether', qx, qz);
  const owAgain = mg._resolveArrivalY('overworld', qx, qz);
  const bogusY = mg._resolveArrivalY('bogus', qx, qz);
  assert('M5 _resolveArrivalY：主世界/下界各一列 = 真实生成器重算的"从扫描顶下探的首个（本格空气 + 上格空气 + 下格实心）"且为最高者；同参二次调用逐值相同；未知维度 -1',
    owY === owOracle.max && owOracle.count >= 1 && neY === neOracle.max && owAgain === owY && bogusY === -1,
    '主世界=' + owY + '/' + JSON.stringify(owOracle) + ' 下界=' + neY + '/' + JSON.stringify(neOracle) + ' 二次=' + owAgain + ' 未知=' + bogusY);

  const ldArr = mg._composeSwitchLoadData('nether', null, null, { x: qx, z: qz, portal: 'nether' });
  const ldSpawn = mg._composeSwitchLoadData('nether', null, null, null);
  assert('M5b 落点装配接缝：带坐标 arrival → dimensionSpawn=false + player.x/z = 落点 +0.5 + player.y = _resolveArrivalY（无立足面回落 ARRIVAL_PLATFORM.nether=40）；无 arrival → dimensionSpawn=true 且不写落点坐标',
    ldArr.dimensionSpawn === false && ldArr.dimension === 'nether' && ldArr.player.x === qx + 0.5 && ldArr.player.z === qz + 0.5 &&
    ldArr.player.y === (neY > 0 ? neY : 40) &&
    ldSpawn.dimensionSpawn === true && ldSpawn.player.x === undefined && ldSpawn.player.z === undefined,
    '带坐标=' + JSON.stringify([ldArr.dimensionSpawn, ldArr.player.x, ldArr.player.y, ldArr.player.z]) + ' 无坐标=' + JSON.stringify([ldSpawn.dimensionSpawn, ldSpawn.player.x]));
}

// ── N. 折跃门域行为：末地同维传送（1s 阈值 + 账本角度最近配对直达）─────────────────
{
  const Reg = (await import('../src/core/BlockRegistry.js')).BlockRegistry;
  const GATEWAY = Reg.getId('end_gateway');
  const e = await boot({ mode: 'creative', seed: SEED, loadData: { dimension: 'end', gamemode: 'creative', seed: SEED } });
  track(e.g);
  const eg = e.g;
  const gchat = [];
  eg.chatBox = { add: (text, color) => gchat.push([text, color]) };
  const gx = Math.floor(eg.player.position.x) + 20, gz = Math.floor(eg.player.position.z) + 20, gy = 200;
  eg.world.setBlock(gx, gy, gz, GATEWAY);          // 脚下这座
  eg.world.setBlock(gx + 40, gy, gz, GATEWAY);     // 配对门（账本内另一座，>6 格）
  eg.player.position.set(gx + 0.5, gy, gz + 0.5);
  eg.player.velocity.set(0, 0, 0);
  eg._portalTimer = 0; eg._portalArmed = true; eg._portalCooldown = 0;
  const gdrive = (sec, dt = 0.05) => { const n = Math.round(sec / dt); for (let i = 0; i < n; i++) eg.updatePortals(dt); };
  gdrive(0.75);
  const gAt075 = { x: eg.player.position.x, y: eg.player.position.y, z: eg.player.position.z, timer: eg._portalTimer };
  gdrive(0.3);
  const gAt105 = {
    x: eg.player.position.x, y: eg.player.position.y, z: eg.player.position.z,
    timer: eg._portalTimer, armed: eg._portalArmed, vel: eg.player.velocity.length(), chat: gchat[gchat.length - 1] || ['', ''],
  };
  assert('N1 折跃门：站入 0.75s 不动（1s 阈值），1.05s 触发 → 直达账本角度最近配对门（门格 +1 高度、格心 +0.5）、速度清零、计时器归零 + 撤武装，播报「折跃门的光束把你送往远方的岛屿……」',
    gAt075.x === gx + 0.5 && gAt075.y === gy && gAt075.z === gz + 0.5 && gAt075.timer > 0.7 && gAt075.timer < 1.0 &&
    gAt105.x === gx + 40.5 && gAt105.y === gy + 1 && gAt105.z === gz + 0.5 &&
    gAt105.timer === 0 && gAt105.armed === false && gAt105.vel === 0 &&
    gAt105.chat[0].includes('折跃门的光束把你送往远方的岛屿') && gAt105.chat[1] === '#a7f',
    '0.75s=' + JSON.stringify(gAt075) + ' 1.05s=' + JSON.stringify(gAt105));
}

// ── O. 放置 / 容器域行为：形制放置与连动破坏 / 箱子与潜影盒内容 / 熔炉推进与点燃态 ──
// 轮 8 步 6 的迁移面（Placement）。断言全部经 Game 上的同名真实入口驱动
// （_tryPlaceShaped / _removeShapedPartner / _facingTowardPlayer / _breakChest / _breakShulkerBox /
// onContainerChanged / updateFurnaces / _syncFurnaceLit / _breakFurnace）；放置与破坏两段走真实
// aim + updateRaycast + handleMouseInput（不手工写 selectedBlock、不调 world.setBlock 补结果）。
//
// 场地：本段自建 boot（独立世界）+ 9×9 石台（顶面 y=200）——玩家站台上不坠落，长挖掘期射线稳定；
// 目标方块一律摆在 y=201 层（眼高 200+1.62 恰落在 y=201 格），yaw=0 朝 -Z（Controls:122 约定）。
{
  const Reg = (await import('../src/core/BlockRegistry.js')).BlockRegistry;
  const Shapes = await import('../src/core/blockShape.js');
  const { SMELT_TIME, getFuelTime } = await import('../src/core/Smelting.js');

  const oj = await boot({ mode: 'survival', seed: SEED });
  track(oj.g);
  const og = oj.g;
  const inv = og.inventory;
  const countOf = (name) => inv.slots.reduce((n, s) => (s && s.name === name ? n + s.count : n), 0);
  const slotOf = (name) => inv.slots.find((s) => s && s.name === name) || null;
  const drops = og.mobManager.droppedItems;
  const hold = (name, count = 1) => { inv.slots[inv.hotbarSelected] = { name, count, data: null }; og.hotbar.update(); };
  // 真实挖掘：mouseLeft 置位后逐帧 update，直到目标格变空（返回帧数 + 本段新增掉落）
  const mineAt = async (x, y, z, maxFrames) => {
    const before = drops.length;
    og.controls.mouseLeft = true;
    let frames = -1;
    for (let i = 0; i < maxFrames; i++) {
      og.frame++;
      og.update(1 / 60);
      if (og.world.getBlock(x, y, z) === 0) { frames = i + 1; break; }
      if (i % 20 === 19) await new Promise((r) => setTimeout(r, 0));
    }
    og.controls.mouseLeft = false;
    return { frames, dropped: drops.slice(before).map((d) => d.name + '×' + d.count).sort() };
  };

  const bx = Math.floor(og.player.position.x) + 8, bz = Math.floor(og.player.position.z) + 8;
  const STONE = Reg.getId('stone');
  for (let dx = -6; dx <= 4; dx++) for (let dz = -4; dz <= 4; dz++) og.world.setBlock(bx + dx, 199, bz + dz, STONE);
  og.world.setBlock(bx, 201, bz - 2, STONE);          // 目标墙：射线打它的 +Z 面 → 放置格 (bx,201,bz-1)
  og.player.position.set(bx + 0.5, 200, bz + 0.5);
  og.player.velocity.set(0, 0, 0);
  og.player.yaw = 0; og.player.pitch = 0;             // 水平朝 -Z
  og.controls.mouseLeft = false; og.controls.mouseRight = false;
  og.player.setMode('survival');
  const doorDef = Reg.getByName('oak_door');

  // ── O1 形制放置（门）：真实 aim + 右键 ──
  hold('oak_door', 1);
  await step(og, 2);
  const aimWall = og.selectedBlock ? { ...og.selectedBlock.block } : null;
  og.controls.mouseRight = true;
  const placeBad = await step(og, 1);
  og.controls.mouseRight = false;
  const loId = og.world.getBlock(bx, 201, bz - 1), upId = og.world.getBlock(bx, 202, bz - 1);
  const loD = Reg.getById(loId), upD = Reg.getById(upId);
  assert('O1 形制放置（门）：真实 aim + 右键 → 目标格生成下半、上一格自动补上半；两格同 baseBlock、facing = 玩家方位（玩家在 +Z → s）、id 与 doorId 家族一致；生存消耗 1 个门',
    placeBad.length === 0 && !!aimWall && aimWall.x === bx && aimWall.y === 201 && aimWall.z === bz - 2 &&
    !!loD && !!upD && loD.part === 'door_lower' && upD.part === 'door_upper' &&
    loD.baseBlock === 'oak_door' && upD.baseBlock === 'oak_door' && loD.facing === 's' && upD.facing === 's' &&
    loId === Shapes.doorId('oak_door', 'lower', 's', false) && upId === Shapes.doorId('oak_door', 'upper', 's', false) &&
    countOf('oak_door') === 0,
    'aim=' + JSON.stringify(aimWall) + ' lo=' + loId + '/' + (loD && loD.name) + ' up=' + upId + '/' + (upD && upD.name) + ' 剩=' + countOf('oak_door'));

  // ── O2 形制放置（床）：脚在目标格、头朝远离玩家方向的邻格（两张床：B 用于打「头」、A 用于打「脚」）──
  const bedDef = Reg.getByName('white_bed');
  const bedOk = og._tryPlaceShaped(bx - 2, 201, bz, bedDef);           // 床 B（玩家在 +X/+Z 侧 → 头朝 w）
  og.player.position.set(bx + 0.5, 200, bz + 2.5);                     // 换位后放床 A（同为头朝 w，保证几何确定）
  const bedAOk = og._tryPlaceShaped(bx - 2, 201, bz + 2, bedDef);
  og.player.position.set(bx + 0.5, 200, bz + 0.5);
  const bFoot = og.world.getBlock(bx - 2, 201, bz), bHead = og.world.getBlock(bx - 3, 201, bz);
  const aFoot = og.world.getBlock(bx - 2, 201, bz + 2), aHead = og.world.getBlock(bx - 3, 201, bz + 2);
  const bFootD = Reg.getById(bFoot), bHeadD = Reg.getById(bHead), aFootD = Reg.getById(aFoot), aHeadD = Reg.getById(aHead);
  assert('O2 形制放置（床）：脚在目标格、头自动补在「远离玩家」方向的邻格（玩家在 +X 侧 → 头朝 w），两张床各自成对且家族一致；均返回 true',
    bedOk === true && bedAOk === true &&
    !!bFootD && !!bHeadD && !!aFootD && !!aHeadD &&
    bFootD.part === 'bed_foot' && bHeadD.part === 'bed_head' && aFootD.part === 'bed_foot' && aHeadD.part === 'bed_head' &&
    bFootD.baseBlock === 'white_bed' && bHeadD.baseBlock === 'white_bed' &&
    bFoot === Shapes.bedId('foot', 'w') && bHead === Shapes.bedId('head', 'w') &&
    aFoot === Shapes.bedId('foot', 'w') && aHead === Shapes.bedId('head', 'w'),
    'ret=' + bedOk + '/' + bedAOk + ' B=' + bFoot + '/' + bHead + ' A=' + aFoot + '/' + aHead + ' ' + (aHeadD && aHeadD.name));

  // ── O2b 连动破坏（床·打头）：从 -X 侧瞄准床 B 的「头」→ 脚同步消失、只掉 1 份 ──
  const bedBefore = countOf('white_bed');
  og.player.position.set(bx - 5.5, 200, bz + 0.5);
  og.player.velocity.set(0, 0, 0);
  og.player.yaw = -Math.PI / 2;                                       // 朝 +X
  await step(og, 1);
  const aimHead = og.selectedBlock ? Reg.getById(og.selectedBlock.id) : null;
  const headMine = await mineAt(bx - 3, 201, bz, 200);
  assert('O2b 连动破坏（床·打头）：从 -X 侧瞄准床「头」→ 脚同步消失（不残留半张床）；床家族掉落规则只产出 1 份 white_bed',
    headMine.frames > 0 && !!aimHead && aimHead.part === 'bed_head' &&
    og.world.getBlock(bx - 3, 201, bz) === 0 && og.world.getBlock(bx - 2, 201, bz) === 0 &&
    countOf('white_bed') === bedBefore + 1,
    'frames=' + headMine.frames + ' aim=' + (aimHead && aimHead.part) + ' head=' + og.world.getBlock(bx - 3, 201, bz) + ' foot=' + og.world.getBlock(bx - 2, 201, bz) + ' 得=' + (countOf('white_bed') - bedBefore));

  // ── O2c 连动破坏（床·打脚）：从 +X 侧瞄准床 A 的「脚」→ 头同步消失、只掉 1 份 ──
  og.player.position.set(bx + 1.5, 200, bz + 2.5);
  og.player.velocity.set(0, 0, 0);
  og.player.yaw = Math.PI / 2;                                        // 朝 -X
  await step(og, 1);
  const aimFoot = og.selectedBlock ? Reg.getById(og.selectedBlock.id) : null;
  const footMine = await mineAt(bx - 2, 201, bz + 2, 200);
  assert('O2c 连动破坏（床·打脚）：从 +X 侧瞄准床「脚」→ 头同步消失（不残留半张床）；床家族掉落规则只产出 1 份 white_bed',
    footMine.frames > 0 && !!aimFoot && aimFoot.part === 'bed_foot' &&
    og.world.getBlock(bx - 2, 201, bz + 2) === 0 && og.world.getBlock(bx - 3, 201, bz + 2) === 0 &&
    countOf('white_bed') === bedBefore + 2,
    'frames=' + footMine.frames + ' aim=' + (aimFoot && aimFoot.part) + ' foot=' + og.world.getBlock(bx - 2, 201, bz + 2) + ' head=' + og.world.getBlock(bx - 3, 201, bz + 2) + ' 得=' + (countOf('white_bed') - bedBefore));

  // ── O3 连动破坏（门·打下半）：真实挖掘打掉下半 → 上半同步消失、掉落只 1 份 ──
  og.player.position.set(bx + 0.5, 200, bz + 0.5);
  og.player.velocity.set(0, 0, 0);
  og.player.yaw = 0; og.player.pitch = 0;
  await step(og, 1);
  const aimDoorD = og.selectedBlock ? Reg.getById(og.selectedBlock.id) : null;
  const doorMine = await mineAt(bx, 201, bz - 1, 200);
  assert('O3 连动破坏（门·打下半）：真实挖掘下半（眼高命中 y=201 格）→ 上半同步消失（不残留半扇门）；门家族掉落规则只产出 1 份 oak_door',
    doorMine.frames > 0 && og.world.getBlock(bx, 201, bz - 1) === 0 && og.world.getBlock(bx, 202, bz - 1) === 0 &&
    !!aimDoorD && aimDoorD.part === 'door_lower' && countOf('oak_door') === 1,
    'frames=' + doorMine.frames + ' lo=' + og.world.getBlock(bx, 201, bz - 1) + ' up=' + og.world.getBlock(bx, 202, bz - 1) + ' 得=' + countOf('oak_door'));

  // ── O3b 连动破坏（门·打上半）：再放一扇门，站高一格（眼高落进 y=202 格）→ 命中上半 → 下半一并消失 ──
  hold('oak_door', 1);
  og.controls.mouseRight = true;
  const placeBad2 = await step(og, 1);
  og.controls.mouseRight = false;
  const door2Lo = og.world.getBlock(bx, 201, bz - 1), door2Up = og.world.getBlock(bx, 202, bz - 1);
  og.world.setBlock(bx, 200, bz, STONE);                            // 台阶：脚 y=201 → 眼 y=202.62
  og.player.position.set(bx + 0.5, 201, bz + 0.5);
  og.player.velocity.set(0, 0, 0);
  await step(og, 1);
  const aimDoorU = og.selectedBlock ? Reg.getById(og.selectedBlock.id) : null;
  const upperMine = await mineAt(bx, 202, bz - 1, 200);
  og.world.setBlock(bx, 200, bz, 0);
  og.player.position.set(bx + 0.5, 200, bz + 0.5);
  assert('O3b 连动破坏（门·打上半）：站高一格后真实挖掘上半 → 下半同步消失（不残留半扇门）；门家族掉落规则只产出 1 份 oak_door',
    placeBad2.length === 0 && door2Lo !== 0 && door2Up !== 0 && !!aimDoorU && aimDoorU.part === 'door_upper' &&
    upperMine.frames > 0 && og.world.getBlock(bx, 202, bz - 1) === 0 && og.world.getBlock(bx, 201, bz - 1) === 0 &&
    countOf('oak_door') === 2,
    '置=' + door2Lo + '/' + door2Up + ' aim=' + (aimDoorU && aimDoorU.part) + ' frames=' + upperMine.frames + ' up=' + og.world.getBlock(bx, 202, bz - 1) + ' lo=' + og.world.getBlock(bx, 201, bz - 1) + ' 得=' + countOf('oak_door'));

  // ── O4 形制放置失败：目标格/上格被占 → 返回 false 且世界零写入（不残留半扇门）──
  og.world.setBlock(bx, 202, bz - 1, STONE);          // 占住「上半」格
  const failUpper = og._tryPlaceShaped(bx, 201, bz - 1, doorDef);
  const wroteUpper = og.world.getBlock(bx, 201, bz - 1) !== 0;
  og.world.setBlock(bx, 202, bz - 1, 0);
  og.world.setBlock(bx, 201, bz - 1, STONE);          // 目标格本身被占
  const failBase = og._tryPlaceShaped(bx, 201, bz - 1, doorDef);
  og.world.setBlock(bx, 201, bz - 1, 0);
  assert('O4 形制放置失败：上半格被占 / 目标格被占 → 返回 false 且不写方块（不残留半扇门、不半成品落地）',
    failUpper === false && wroteUpper === false && failBase === false,
    'upper=' + failUpper + ' wrote=' + wroteUpper + ' base=' + failBase);

  // ── O5 箱子·创造瞬破：内容不掉落、容器条目清空 ──
  const ch = { x: bx, y: 201, z: bz - 2 };
  const chItems = new Array(27).fill(null);
  chItems[0] = { name: 'diamond', count: 3, data: null };
  chItems[7] = { name: 'gold_ingot', count: 5, data: null };
  og.world.setBlock(ch.x, ch.y, ch.z, Reg.getId('chest'));
  og.world.setContainer(ch.x, ch.y, ch.z, chItems);
  og.player.setMode('creative');
  await step(og, 1);
  const aimChest = og.selectedBlock ? Reg.getNameById(og.selectedBlock.id) : null;
  const dropsBeforeC = drops.length;
  og.controls.mouseLeft = true;
  await step(og, 1);
  og.controls.mouseLeft = false;
  assert('O5 箱子破坏·创造瞬破：方块消失、world.containers 条目清空，内容不散落（dropContents=false 不生成任何掉落物）',
    aimChest === 'chest' && og.world.getBlock(ch.x, ch.y, ch.z) === 0 &&
    og.world.getContainer(ch.x, ch.y, ch.z) === null && drops.length === dropsBeforeC,
    'aim=' + aimChest + ' block=' + og.world.getBlock(ch.x, ch.y, ch.z) + ' drops=' + drops.length + '/' + dropsBeforeC);

  // ── O6 箱子·生存破坏：内容逐格掉落到世界 + 容器条目清空 + 箱体自身入背包 ──
  const chItems2 = new Array(27).fill(null);
  chItems2[2] = { name: 'emerald', count: 4, data: null };
  chItems2[11] = { name: 'iron_ingot', count: 9, data: null };
  og.world.setBlock(ch.x, ch.y, ch.z, Reg.getId('chest'));
  og.world.setContainer(ch.x, ch.y, ch.z, chItems2);
  og.player.setMode('survival');
  await step(og, 1);
  const chestBefore = countOf('chest');
  const chestMine = await mineAt(ch.x, ch.y, ch.z, 400);
  assert('O6 箱子破坏·生存破坏：容器内容逐格掉落到世界（名称/数量与容器一致）+ world.containers 条目清空，箱体自身按 家族→基础名 入背包',
    chestMine.frames > 0 && og.world.getContainer(ch.x, ch.y, ch.z) === null &&
    JSON.stringify(chestMine.dropped) === JSON.stringify(['emerald×4', 'iron_ingot×9']) &&
    countOf('chest') === chestBefore + 1,
    'frames=' + chestMine.frames + ' dropped=' + JSON.stringify(chestMine.dropped) + ' chest=' + countOf('chest'));

  // ── O7/O8 潜影盒：内容跟随盒体（data 通道），入背包 vs 掉世界 ──
  const sh1 = { x: bx + 3, y: 201, z: bz - 3 };
  const boxItems = new Array(27).fill(null);
  boxItems[0] = { name: 'diamond', count: 2, data: null };
  boxItems[9] = { name: 'redstone', count: 12, data: null };
  og.world.setBlock(sh1.x, sh1.y, sh1.z, Reg.getId('shulker_box'));
  og.world.setContainer(sh1.x, sh1.y, sh1.z, boxItems);
  og.player.setMode('survival');
  const dropsBeforeBox = drops.length;
  og._breakShulkerBox(sh1, true);
  const boxItem = slotOf('shulker_box');
  assert('O7 潜影盒·入背包（toInventory=true + 生存）：盒体进背包且 data 逐槽保留（27 槽内容跟随），容器条目清空，不成实体掉落',
    og.world.getContainer(sh1.x, sh1.y, sh1.z) === null && !!boxItem && boxItem.count === 1 &&
    JSON.stringify(boxItem.data) === JSON.stringify(boxItems) && drops.length === dropsBeforeBox,
    'box=' + JSON.stringify(boxItem && { name: boxItem.name, count: boxItem.count }) + ' dataEq=' + (!!boxItem && JSON.stringify(boxItem.data) === JSON.stringify(boxItems)) + ' drops=' + (drops.length - dropsBeforeBox));

  const sh2 = { x: bx + 4, y: 201, z: bz - 3 };
  const boxItems2 = new Array(27).fill(null);
  boxItems2[3] = { name: 'emerald', count: 4, data: null };
  og.world.setBlock(sh2.x, sh2.y, sh2.z, Reg.getId('shulker_box'));
  og.world.setContainer(sh2.x, sh2.y, sh2.z, boxItems2);
  const dropsBeforeBox2 = drops.length;
  og._breakShulkerBox(sh2, false);
  const boxDrop = drops.slice(dropsBeforeBox2);
  assert('O8 潜影盒·掉世界（toInventory=false）：生成 1 个内容跟随的盒体掉落（data 与容器逐槽一致），容器条目清空',
    boxDrop.length === 1 && boxDrop[0].name === 'shulker_box' && boxDrop[0].count === 1 &&
    JSON.stringify(boxDrop[0].data) === JSON.stringify(boxItems2) && og.world.getContainer(sh2.x, sh2.y, sh2.z) === null,
    'drops=' + JSON.stringify(boxDrop.map((d) => d.name + '×' + d.count)) + ' dataEq=' + (boxDrop[0] && JSON.stringify(boxDrop[0].data) === JSON.stringify(boxItems2)));

  // ── O9 onContainerChanged（ChestScreen:76/209 的外部调用面）：单机 noop、联机上报 ──
  const sent = [];
  const savedNet = og.net, savedNetMode = og.networkMode;
  og.net = { sendContainerSet: (x, y, z, items) => sent.push([x, y, z, items]) };
  og.networkMode = false;
  og.onContainerChanged({ x: 11, y: 12, z: 13 }, boxItems);
  const singleSent = sent.length;
  og.networkMode = true;
  og.onContainerChanged({ x: 11, y: 12, z: 13 }, boxItems);
  og.net = savedNet; og.networkMode = savedNetMode;
  assert('O9 onContainerChanged：单机（networkMode=false）不抛且零上报；联机时原样上报坐标与 27 槽内容',
    singleSent === 0 && sent.length === 1 && sent[0][0] === 11 && sent[0][1] === 12 && sent[0][2] === 13 &&
    JSON.stringify(sent[0][3]) === JSON.stringify(boxItems),
    'single=' + singleSent + ' net=' + JSON.stringify(sent.map((s) => s.slice(0, 3))));

  // ── O10/O11 熔炉 tick：点火 → 烧炼推进 → 出产物 → 烧尽回落（点燃态方块边沿切换）──
  const fp = { x: bx + 5, y: 201, z: bz - 3 };
  og.world.setBlock(fp.x, fp.y, fp.z, Reg.getId('furnace'));   // 朝北未点燃（facing n）
  const st = og.world.getOrOpenFurnace(fp.x, fp.y, fp.z);
  st.input = { name: 'iron_ore', count: 1, data: null };
  st.fuel = { name: 'coal', count: 1, data: null };
  const FT = getFuelTime('coal');
  const litN = Shapes.furnaceLitId('n', true);
  og.updateFurnaces(1);
  const f1 = { burn: st.burnTime, max: st.burnMax, cook: st.cookTime, fuel: st.fuel, block: og.world.getBlock(fp.x, fp.y, fp.z) };
  og.updateFurnaces(SMELT_TIME - 1);
  const f2 = { burn: st.burnTime, cook: st.cookTime, input: st.input, out: st.output, block: og.world.getBlock(fp.x, fp.y, fp.z) };
  og.updateFurnaces(FT);
  const f3 = { burn: st.burnTime, block: og.world.getBlock(fp.x, fp.y, fp.z) };
  assert('O10 熔炉 tick·点火：燃料点燃即扣 1 个（count 1 → null）、burnMax/burnTime = 煤燃烧时长、cookTime 随 dt 推进；燃烧边沿把方块切成同朝向的点燃态 furnace_lit',
    FT > 0 && f1.burn === FT && f1.max === FT && f1.cook === 1 && f1.fuel === null && f1.block === litN,
    'FT=' + FT + ' f1=' + JSON.stringify(f1) + ' lit=' + litN + ' 原=' + Reg.getId('furnace'));
  assert('O11 熔炉 tick·出产物与熄火：满 SMELT_TIME 产出 iron_ingot×1、输入耗尽并清进度；燃料烧尽后边沿切回未点燃态',
    !!f2.out && f2.out.name === 'iron_ingot' && f2.out.count === 1 && f2.input === null && f2.cook === 0 &&
    f2.burn === FT - (SMELT_TIME - 1) && f2.block === litN && f3.burn <= 0 && f3.block === Reg.getId('furnace'),
    'f2=' + JSON.stringify(f2) + ' f3=' + JSON.stringify(f3));

  // ── O12 B36 F-2：熔炉进度归服务器——联机时客户端一律不推进、不写方块 ──
  const fp2 = { x: bx + 6, y: 201, z: bz - 3 };
  const fid2 = Shapes.facingId('furnace', 'e');               // 朝东家族（点燃态 id 必须保留朝向）
  const litE = Shapes.furnaceLitId('e', true);
  og.world.setBlock(fp2.x, fp2.y, fp2.z, fid2);
  const st2 = og.world.getOrOpenFurnace(fp2.x, fp2.y, fp2.z);
  st2.input = { name: 'iron_ore', count: 1, data: null };
  st2.fuel = { name: 'coal', count: 1, data: null };
  og.networkMode = true; og.net = { isHost: false };
  og.updateFurnaces(1);
  const c1 = { burn: st2.burnTime, cook: st2.cookTime, block: og.world.getBlock(fp2.x, fp2.y, fp2.z) };
  og.net = { isHost: true };
  og.updateFurnaces(1);
  const c2 = { burn: st2.burnTime, cook: st2.cookTime, block: og.world.getBlock(fp2.x, fp2.y, fp2.z) };
  og.net = savedNet; og.networkMode = savedNetMode;
  og.updateFurnaces(0.5);
  const c3 = { burn: st2.burnTime, block: og.world.getBlock(fp2.x, fp2.y, fp2.z) };
  assert('O12 熔炉进度归服务器：联机时客户端（host 与 guest 一视同仁）既不推进进度也不写方块，恢复单机后同一炉子推进并切成保留朝向的 furnace_lit_e',
    c1.burn === 0 && c1.cook === 0 && c1.block === fid2 &&
      c2.burn === 0 && c2.cook === 0 && c2.block === fid2 &&
      c3.burn > 0 && c3.block === litE && litE !== fid2,
    'c1=' + JSON.stringify(c1) + ' c2=' + JSON.stringify(c2) + ' c3=' + JSON.stringify(c3) + ' fid2=' + fid2 + ' litE=' + litE);

  // ── O13 updateFurnaces 早退：无 world（主菜单期）/ 空状态表都不抛 ──
  const menuO = await createGame();
  let menuErr = false;
  try { menuO.g.updateFurnaces(1); } catch (e) { menuErr = String(e && e.message); }
  shutdown(menuO.g);
  og.world.furnaces.clear();
  let emptyErr = false;
  try { og.updateFurnaces(1); } catch (e) { emptyErr = String(e && e.message); }
  assert('O13 updateFurnaces 早退：game.world 为 null（主菜单期）与 world.furnaces 空表都不抛异常',
    menuErr === false && emptyErr === false, 'menu=' + menuErr + ' empty=' + emptyErr);

  // ── O14 _breakFurnace：真实挖掘路径 → 熔炉物品入背包 + 内容逐格掉落 + 状态表条目删除 ──
  const fb = { x: bx, y: 201, z: bz - 2 };
  og.world.setBlock(fb.x, fb.y, fb.z, fid2);                  // 朝东熔炉
  const fst = og.world.getOrOpenFurnace(fb.x, fb.y, fb.z);
  fst.input = { name: 'iron_ore', count: 2, data: null };
  fst.fuel = { name: 'coal', count: 5, data: null };
  fst.output = { name: 'iron_ingot', count: 3, data: null };
  fst.burnTime = 1000; fst.burnMax = 1000;                    // 大余量：3.5s 挖掘期内不点燃消耗、不产出（内容确定性）
  og.player.setMode('survival');
  hold('diamond_pickaxe');
  await step(og, 1);
  const furnBefore = countOf('furnace');
  const furnMine = await mineAt(fb.x, fb.y, fb.z, 500);
  assert('O14 _breakFurnace（真实挖掘路径）：内容三格逐格掉落（input/fuel/output 原样）+ world.furnaces 条目删除；熔炉方块按 家族→基础名 映射成 furnace 物品入背包（镐 tier 门控通过）',
    furnMine.frames > 0 && og.world.getFurnace(fb.x, fb.y, fb.z) === null &&
    JSON.stringify(furnMine.dropped) === JSON.stringify(['coal×5', 'iron_ingot×3', 'iron_ore×2']) &&
    countOf('furnace') === furnBefore + 1,
    'frames=' + furnMine.frames + ' dropped=' + JSON.stringify(furnMine.dropped) + ' state=' + !!og.world.getFurnace(fb.x, fb.y, fb.z) + ' furnace=' + countOf('furnace'));
  // ── O15 形制放置（活板门）：真实 aim + 右键 → 关态、朝向 = 玩家方位，生存消耗 1 个 ──
  og.world.setBlock(bx, 201, bz - 2, STONE);                    // 复位目标墙（O14 把它挖掉了）
  og.player.position.set(bx + 0.5, 200, bz + 0.5);
  og.player.velocity.set(0, 0, 0);
  og.player.yaw = 0; og.player.pitch = 0;
  og.player.setMode('survival');
  hold('oak_trapdoor', 1);
  await step(og, 2);
  const aimTd = og.selectedBlock ? Reg.getById(og.selectedBlock.id) : null;
  og.controls.mouseRight = true;
  const tdBad = await step(og, 1);
  og.controls.mouseRight = false;
  const tdId = og.world.getBlock(bx, 201, bz - 1);
  const tdD = Reg.getById(tdId);
  assert('O15 形制放置（活板门）：真实 aim + 右键 → 目标格写关态活板门（朝向 = 玩家方位 s、open=false），生存消耗 1 个 oak_trapdoor',
    tdBad.length === 0 && !!aimTd && !!tdD && tdD.part === 'trapdoor' && tdD.facing === 's' && tdD.open === false &&
    tdId === Shapes.trapdoorId('s', false) && countOf('oak_trapdoor') === 0,
    'aim=' + (aimTd && aimTd.name) + ' td=' + tdId + '/' + (tdD && tdD.name) + ' 剩=' + countOf('oak_trapdoor'));

  // ── O16 _breakChest 界面收口：破坏正开着的箱子 → 界面关闭、容器已销毁不再上报（_changed 提前清）──
  const cs1 = { x: bx + 8, y: 201, z: bz - 3 };
  og.world.setBlock(cs1.x, cs1.y, cs1.z, Reg.getId('chest'));
  const sentBox = [];
  const netSave2 = og.net, modeSave2 = og.networkMode;
  og.net = { sendContainerSet: (x, y, z, items) => sentBox.push([x, y, z, items]) };
  og.networkMode = true;                                        // 联机态：hide() 若走上报路径会打这里
  og.chestScreen.show(cs1.x, cs1.y, cs1.z);
  const csShown = { visible: og.chestScreen.visible, controls: og.controls.enabled };
  og.chestScreen._changed = true;                               // 模拟玩家已改动容器（尚未上报）
  og._breakChest(cs1, false);
  const csClosed = { visible: og.chestScreen.visible, controls: og.controls.enabled, pos: og.chestScreen.pos };
  og.net = netSave2; og.networkMode = modeSave2;
  assert('O16 _breakChest 界面收口：破坏正开着的箱子 → 界面关闭 / controls 恢复 / pos 清空；容器已销毁时 hide 不再上报（_changed 被提前清掉）→ 零 sendContainerSet',
    csShown.visible === true && csShown.controls === false && csClosed.visible === false &&
    csClosed.controls === true && csClosed.pos === null && sentBox.length === 0,
    'show=' + JSON.stringify(csShown) + ' closed=' + JSON.stringify(csClosed) + ' 上报=' + sentBox.length);
}

// ── Q. 鼠标交互域行为：点击消费协议 / 左键链路 / 右键链路 / 弓蓄力通道 ──────────
// 轮 8 步 8 的迁移面（InteractionController）。断言全部经真实入口驱动：真实 aim
// （player 位姿 → update → updateRaycast 写 selectedBlock）→ 真实 controls 置位 → 真实帧；
// 不手工写 selectedBlock、不直接 world.setBlock 造结果（形制/床仅用 _tryPlaceShaped 摆场）。
// 同时钉住「点击已消费」协议：controls.mouseLeft/mouseRight 的置位时机与次数必须与迁移前逐字一致
//（外部 Controls / update / NetworkManager 都读它）——「未消费」的出口不置位（协议里的 abort 态）。
{
  const Reg = (await import('../src/core/BlockRegistry.js')).BlockRegistry;
  const Crops = await import('../src/core/crops.js');

  const qj = await boot({ mode: 'survival', seed: SEED });
  track(qj.g);
  const qg = qj.g;
  const inv = qg.inventory;
  const countOf = (name) => inv.slots.reduce((n, s) => (s && s.name === name ? n + s.count : n), 0);
  const heldName = () => ((inv.slots[inv.hotbarSelected] || {}).name || null);
  const hold = (name, count = 1) => { inv.setSelected(0); inv.slots[0] = name ? { name, count, data: null } : null; qg.hotbar.update(); };
  const giveArrows = (n) => { inv.slots[8] = { name: 'arrow', count: n, data: null }; };

  // 场地：9×9 石台（顶面 y=200，玩家站其上）；准星目标格 T=(qx,201,qz-2)（眼高 201.62 正对），
  // 目标格的 +Z 邻格 P=(qx,201,qz-1) 是普通放置/倒水的落点。yaw=0 朝 -Z（Controls:122 约定）。
  const qx = Math.floor(qg.player.position.x) + 12, qz = Math.floor(qg.player.position.z) + 12;
  const STONE = Reg.getId('stone');
  for (let dx = -6; dx <= 6; dx++) for (let dz = -6; dz <= 6; dz++) qg.world.setBlock(qx + dx, 199, qz + dz, STONE);
  const T = { x: qx, y: 201, z: qz - 2 }, P = { x: qx, y: 201, z: qz - 1 };
  const setT = (name) => { qg.world.setBlock(T.x, T.y, T.z, name ? Reg.getId(name) : 0); qg.world.setBlock(P.x, P.y, P.z, 0); };
  const stand = async (pitch = 0) => { qg.player.position.set(qx + 0.5, 200, qz + 0.5); qg.player.velocity.set(0, 0, 0); qg.player.yaw = 0; qg.player.pitch = pitch; await step(qg, 1); };
  const clickRight = async (frames = 1) => { qg.controls.mouseRight = true; const bad = await step(qg, frames); return bad; };
  const idAtT = () => qg.world.getBlock(T.x, T.y, T.z);
  const UP = Math.PI / 2 - 0.05, DOWN = -Math.PI / 2 + 0.05;
  qg.controls.mouseLeft = false; qg.controls.mouseRight = false;

  // ── Q1 顶层早退：无准星目标 ∧ 手持非弓类 → 整方法退出且不消费 ──
  qg.player.setMode('survival');
  hold('stone', 5);
  setT(null);
  await stand(UP);
  const q1Aim = !!qg.selectedBlock;
  qg._miningActive = true;
  await clickRight();
  assert('Q1 顶层早退（无目标 ∧ 非弓类手持）：整方法退出且**不消费**右键（mouseRight 保持 true）；_miningActive 在方法入口被复位',
    !q1Aim && qg.controls.mouseRight === true && qg._miningActive === false,
    'aim=' + q1Aim + ' mouseRight=' + qg.controls.mouseRight + ' miningActive=' + qg._miningActive);
  qg.controls.mouseRight = false;

  // ── Q2 左键·创造瞬破：消费 mouseLeft ──
  qg.player.setMode('creative');
  setT('stone');
  await stand();
  const q2Aim = qg.selectedBlock && qg.selectedBlock.block ? qg.selectedBlock.block.x === T.x && qg.selectedBlock.block.y === T.y && qg.selectedBlock.block.z === T.z : false;
  qg._miningActive = true;
  qg.controls.mouseLeft = true;
  const q2Bad = await step(qg, 1);
  assert('Q2 左键·创造瞬破：真实瞄准墙面 → 目标格变空气、mouseLeft 被消费（置 false）、_miningActive 复位',
    q2Bad.length === 0 && q2Aim && idAtT() === 0 && qg.controls.mouseLeft === false && qg._miningActive === false,
    'aim=' + q2Aim + ' block=' + idAtT() + ' mouseLeft=' + qg.controls.mouseLeft + ' miningActive=' + qg._miningActive);
  qg.controls.mouseLeft = false;

  // ── Q3 左键·生存挖掘推进：不消费（按住继续挖） ──
  qg.player.setMode('survival');
  hold('diamond_pickaxe', 1);
  setT('stone');
  await stand();
  qg.breakingProgress = 0;
  qg.controls.mouseLeft = true;
  await step(qg, 1);
  const q3 = { prog: qg.breakingProgress, mining: qg._miningActive, mesh: qg.breakMesh.visible, period: qg.hand.miningPeriod };
  assert('Q3 左键·生存挖掘推进：单帧 → 进度累加、_miningActive 置起、破坏网格可见、挥动周期按硬度写入；mouseLeft **不被消费**（按住继续挖）',
    q3.prog > 0 && q3.mining === true && q3.mesh === true && q3.period === 0.25 && qg.controls.mouseLeft === true,
    'prog=' + q3.prog.toFixed(4) + ' mining=' + q3.mining + ' mesh=' + q3.mesh + ' period=' + q3.period + ' mouseLeft=' + qg.controls.mouseLeft);

  // ── Q4 左键·生存挖穿：消费 + 掉落入背包 + 进度/网格收口 ──
  const q4Before = countOf('stone');
  let q4Frames = 0;
  for (; q4Frames < 200; q4Frames++) {
    qg.frame++;
    qg.update(1 / 60);
    if (idAtT() === 0) break;
    if (q4Frames % 20 === 19) await new Promise((r) => setTimeout(r, 0));
  }
  const q4Got = countOf('stone') - q4Before;
  assert('Q4 左键·生存挖穿：逐帧累积到挖穿 → 方块消失、掉落 stone×1 入背包、mouseLeft 被消费、进度归零、破坏网格隐藏',
    q4Frames > 0 && idAtT() === 0 && q4Got === 1 && qg.controls.mouseLeft === false && qg.breakingProgress === 0 && qg.breakMesh.visible === false,
    'frames=' + q4Frames + ' block=' + idAtT() + ' 得=' + q4Got + ' mouseLeft=' + qg.controls.mouseLeft + ' prog=' + qg.breakingProgress + ' mesh=' + qg.breakMesh.visible);

  // ── Q5 左键未按下分支：松开 → 进度复位 + 网格隐藏 ──
  setT('stone');
  await stand();
  qg.controls.mouseLeft = true;
  await step(qg, 1);
  const q5Mid = qg.breakingProgress > 0 && qg.breakMesh.visible === true;
  qg.controls.mouseLeft = false;
  await step(qg, 1);
  assert('Q5 左键未按下分支（松开）：进度复位为 0 + 破坏网格隐藏；mouseLeft 保持 false（不被改写）',
    q5Mid && qg.breakingProgress === 0 && qg.breakMesh.visible === false && qg.controls.mouseLeft === false,
    'mid=' + q5Mid + ' prog=' + qg.breakingProgress + ' mesh=' + qg.breakMesh.visible);
  qg.controls.mouseLeft = false;

  // ── Q6 左键·不可挖（hardness<0）：消费且零进度 ──
  setT('bedrock');
  await stand();
  qg.breakingProgress = 0;
  qg.controls.mouseLeft = true;
  await step(qg, 1);
  assert('Q6 左键·不可挖（bedrock hardness<0）：mouseLeft 被消费、零进度、方块不变、破坏网格不显示',
    qg.controls.mouseLeft === false && qg.breakingProgress === 0 && qg.breakMesh.visible === false && idAtT() === Reg.getId('bedrock'),
    'mouseLeft=' + qg.controls.mouseLeft + ' prog=' + qg.breakingProgress + ' mesh=' + qg.breakMesh.visible + ' block=' + idAtT());
  qg.controls.mouseLeft = false;

  // ── Q7 左键·旁观者：消费且世界零变化 ──
  qg.player.setMode('spectator');
  setT('stone');
  await stand();
  qg.breakingProgress = 0;
  qg.controls.mouseLeft = true;
  await step(qg, 1);
  assert('Q7 左键·旁观者：mouseLeft 被消费、方块不变、零进度',
    qg.controls.mouseLeft === false && idAtT() === STONE && qg.breakingProgress === 0,
    'mouseLeft=' + qg.controls.mouseLeft + ' block=' + idAtT() + ' prog=' + qg.breakingProgress);
  qg.controls.mouseLeft = false;
  qg.player.setMode('survival');

  // ── Q8 左键·攻击怪物：真实怪物 + 真实射线 → 攻击结算 + 消费 ──
  hold('diamond_sword', 1);
  setT(null);
  await stand();
  qg.mobManager._spawnAt('zombie', qx + 0.5, 200, qz - 2.5);
  const q8Mob = qg.mobManager.mobs[qg.mobManager.mobs.length - 1];
  const q8Hp0 = q8Mob ? q8Mob.health : -1;
  qg.controls.mouseLeft = true;
  await step(qg, 1);
  const q8Hp1 = q8Mob ? q8Mob.health : -1;
  assert('Q8 左键·攻击怪物：真实射线命中真实僵尸 → attackMob 结算扣血、mouseLeft 被消费',
    !!q8Mob && q8Mob.typeName === 'zombie' && q8Hp0 === 20 && q8Hp1 < q8Hp0 && qg.controls.mouseLeft === false,
    'hp=' + q8Hp0 + '->' + q8Hp1 + ' mouseLeft=' + qg.controls.mouseLeft);
  qg.controls.mouseLeft = false;
  if (q8Mob) q8Mob.dead = true;

  // ── Q9 左键·联机互殴（远端玩家）：真实 aim 帧后直调真实入口（不跑 update 的联机链路） ──
  const q9Sent = [];
  const q9Rp = { id: 'q-remote', dead: false, group: { position: { x: qx + 0.5, y: 201.2, z: qz - 2.5 } }, update() {}, dispose() {} };
  const q9Net = qg.net, q9Mode = qg.networkMode;
  qg.remotePlayers.set('q-remote', q9Rp);
  qg.networkMode = true;
  qg.net = { roomSettings: { pvp: true }, sendAttackPlayer: (id, dmg) => q9Sent.push([id, dmg]) };
  const q9Damage = qg.getAttackDamage();
  qg.controls.mouseLeft = true;
  qg.handleMouseInput(1 / 60);
  qg.controls.mouseLeft = false;
  qg.net = q9Net; qg.networkMode = q9Mode;
  qg.remotePlayers.delete('q-remote');
  assert('Q9 左键·联机互殴：联机 ∧ PvP 开启 → 远端玩家优先级最高，sendAttackPlayer(远端 id, 本地攻击力) + mouseLeft 被消费',
    q9Sent.length === 1 && q9Sent[0][0] === 'q-remote' && q9Sent[0][1] === q9Damage,
    'sent=' + JSON.stringify(q9Sent) + ' dmg=' + q9Damage);

  // ── Q10 顶层门控 _anyInputBlockingUI：整方法早退且不消费 ──
  hold('stone', 5);
  setT('crafting_table');
  qg.chestScreen.show(qx, 201, qz + 3);        // 容器界面（show 内部会清鼠标键，故置位在其后）
  await stand();
  const q10Visible = qg.chestScreen.visible;
  await clickRight();
  assert('Q10 顶层门控 _anyInputBlockingUI：容器界面开着 → 整方法早退且**不消费**右键（mouseRight 保持 true、合成台界面不开）',
    q10Visible && qg.controls.mouseRight === true && qg.inventoryScreen.visible === false,
    'ui=' + q10Visible + ' mouseRight=' + qg.controls.mouseRight + ' inv=' + qg.inventoryScreen.visible);
  qg.chestScreen.hide();
  qg.controls.mouseRight = false;

  // ── Q11 右键·食物食用（瞄准物时优先于放置） ──
  setT('stone');
  await stand();
  hold('bread', 3);
  qg.player.food = 10;
  const q11Bread0 = countOf('bread');
  await clickRight();
  assert('Q11 右键·食物食用：生存手持面包 → Player.eat 生效（food 10→15）、物品 -1、mouseRight 被消费',
    qg.player.food === 15 && countOf('bread') === q11Bread0 - 1 && qg.controls.mouseRight === false,
    'food=' + qg.player.food + ' bread=' + q11Bread0 + '->' + countOf('bread') + ' mouseRight=' + qg.controls.mouseRight);
  qg.controls.mouseRight = false;

  // ── Q12 右键·饱腹跳过食用：落到末尾兜底消费 ──
  hold('bread', 2);
  qg.player.food = qg.player.maxFood;
  const q12Bread0 = countOf('bread');
  await clickRight();
  assert('Q12 右键·饱腹跳过食用：food = maxFood → 不吃不扣物品，继续走完链路并由末尾兜底消费 mouseRight（原版语义）',
    qg.player.food === qg.player.maxFood && countOf('bread') === q12Bread0 && qg.controls.mouseRight === false,
    'food=' + qg.player.food + ' bread=' + q12Bread0 + '->' + countOf('bread') + ' mouseRight=' + qg.controls.mouseRight);
  qg.controls.mouseRight = false;

  // ── Q13 右键·工作台 → 合成界面 ──
  hold('stone', 3);
  setT('crafting_table');
  await stand();
  await clickRight();
  assert('Q13 右键·工作台：crafting_table → inventoryScreen 打开（3×3）+ mouseRight 被消费（方块不被放置路径覆盖）',
    qg.inventoryScreen.visible === true && idAtT() === Reg.getId('crafting_table') && qg.controls.mouseRight === false,
    'inv=' + qg.inventoryScreen.visible + ' block=' + idAtT() + ' mouseRight=' + qg.controls.mouseRight);
  qg.inventoryScreen.hide();
  qg.controls.mouseRight = false;

  // ── Q14 右键·容器类（箱子 + 潜影盒）→ chestScreen 打开 ──
  setT('chest');
  await stand();
  await clickRight();
  const q14a = { visible: qg.chestScreen.visible, pos: qg.chestScreen.pos && (qg.chestScreen.pos.x === T.x && qg.chestScreen.pos.y === T.y && qg.chestScreen.pos.z === T.z), mr: qg.controls.mouseRight };
  qg.chestScreen.hide();
  qg.controls.mouseRight = false;
  setT('shulker_box');
  await stand();
  await clickRight();
  const q14b = { visible: qg.chestScreen.visible, pos: qg.chestScreen.pos && (qg.chestScreen.pos.x === T.x && qg.chestScreen.pos.y === T.y && qg.chestScreen.pos.z === T.z), mr: qg.controls.mouseRight };
  qg.chestScreen.hide();
  qg.controls.mouseRight = false;
  assert('Q14 右键·容器类：箱子 / 潜影盒 → chestScreen 打开并落在被点方块坐标 + mouseRight 被消费',
    q14a.visible && q14a.pos && q14a.mr === false && q14b.visible && q14b.pos && q14b.mr === false,
    'chest=' + JSON.stringify(q14a) + ' shulker=' + JSON.stringify(q14b));

  // ── Q15 右键·红石拉杆（消费；拉杆方块 id 不变，供电状态在 redstone 账本） ──
  setT('lever');
  await stand();
  const q15Key = qg.redstone.key(T.x, T.y, T.z);
  const q15Before = !!qg.redstone.poweredBlocks.get(q15Key);
  await clickRight();
  const q15After = !!qg.redstone.poweredBlocks.get(q15Key);
  assert('Q15 右键·红石交互（拉杆）：onBlockInteract 返回 true → 供电状态翻转 + mouseRight 被消费',
    q15After === !q15Before && qg.controls.mouseRight === false,
    'powered=' + q15Before + '->' + q15After + ' mouseRight=' + qg.controls.mouseRight);
  qg.redstone.poweredBlocks.delete(q15Key);
  qg.controls.mouseRight = false;

  // ── Q16 右键·活板门开关（整扇切换 + 消费） ──
  setT('oak_trapdoor');
  await stand();
  const q16Id0 = idAtT();
  await clickRight();
  const q16Id1 = idAtT();
  assert('Q16 右键·活板门开关：木活板门 → 切换为 open 变体 + mouseRight 被消费',
    !!Reg.getById(q16Id0) && Reg.getById(q16Id0).part === 'trapdoor' && !!Reg.getById(q16Id1) &&
    Reg.getById(q16Id1).part === 'trapdoor' && Reg.getById(q16Id1).open === true && q16Id1 !== q16Id0 && qg.controls.mouseRight === false,
    'id=' + q16Id0 + '->' + q16Id1 + ' mouseRight=' + qg.controls.mouseRight);
  qg.controls.mouseRight = false;

  // ── Q17 右键·床：设置重生点 + 消费 ──
  qg.world.setBlock(T.x, T.y, T.z, 0);
  const q17Bed = Reg.getByName('white_bed');
  const q17Placed = qg._tryPlaceShaped(T.x, T.y, T.z, q17Bed);
  await stand();
  const q17Aim = qg.selectedBlock ? Reg.getById(qg.selectedBlock.id) : null;
  qg.bedSpawn = null;
  await clickRight();
  const q17Spawn = qg.bedSpawn;
  assert('Q17 右键·床：真实瞄准床家族方块 → bedSpawn 写入被点坐标与维度 + mouseRight 被消费',
    q17Placed === true && !!q17Aim && (q17Aim.part === 'bed_foot' || q17Aim.part === 'bed_head') &&
    !!q17Spawn && q17Spawn.x === T.x && q17Spawn.y === T.y && q17Spawn.z === T.z && q17Spawn.dimension === 'overworld' &&
    qg.controls.mouseRight === false,
    'placed=' + q17Placed + ' part=' + (q17Aim && q17Aim.part) + ' spawn=' + JSON.stringify(q17Spawn) + ' mouseRight=' + qg.controls.mouseRight);
  qg.controls.mouseRight = false;
  for (let dz = -4; dz <= 0; dz++) for (let dx = -2; dx <= 1; dx++) {
    const bd = Reg.getById(qg.world.getBlock(qx + dx, 201, qz + dz));
    if (bd && bd.baseBlock === 'white_bed') qg.world.setBlock(qx + dx, 201, qz + dz, 0);
  }

  // ── Q18 右键·形制放置（活板门）：走 _tryPlaceShaped 分支 + 生存消耗 ──
  setT('stone');
  hold('oak_trapdoor', 1);
  await stand();
  await clickRight();
  const q18Id = qg.world.getBlock(P.x, P.y, P.z);
  const q18Def = Reg.getById(q18Id);
  assert('Q18 右键·形制放置（活板门）：目标邻格生成活板门（part=trapdoor、baseBlock=oak_trapdoor）、生存消耗 1 个、mouseRight 被消费',
    !!q18Def && q18Def.part === 'trapdoor' && q18Def.baseBlock === 'oak_trapdoor' && countOf('oak_trapdoor') === 0 && qg.controls.mouseRight === false,
    'cell=' + q18Id + '/' + (q18Def && q18Def.name) + ' 剩=' + countOf('oak_trapdoor') + ' mouseRight=' + qg.controls.mouseRight);
  qg.controls.mouseRight = false;

  // ── Q18b 形制放置失败不回落普通放置（Build 65 R6）──
  // 门的上半格被占：旧实现 _tryPlaceShaped 返回 false 后继续走普通放置并扣物品。
  qg.world.setBlock(P.x, P.y, P.z, 0);
  qg.world.setBlock(P.x, P.y + 1, P.z, STONE);
  setT('stone');
  hold('oak_door', 1);
  await stand();
  qg.controls.mouseRight = true;
  const q18bBad = await step(qg, 1);
  const q18b = {
    mouse: qg.controls.mouseRight, have: countOf('oak_door'),
    lower: qg.world.getBlock(P.x, P.y, P.z), upper: qg.world.getBlock(P.x, P.y + 1, P.z),
  };
  qg.controls.mouseRight = false;
  qg.world.setBlock(P.x, P.y + 1, P.z, 0);
  setT(null);
  assert('Q18b 形制放置失败不回落普通放置：门上半被占 → 不落门/不扣物品/不消费右键',
    q18bBad.length === 0 && q18b.mouse === true && q18b.have === 1 &&
    q18b.lower === 0 && q18b.upper === STONE,
    JSON.stringify(q18b));

  // ── Q19 右键·满桶倒出（空桶舀水分支见 Q20：射线穿透流体，现不可达） ──
  setT('stone');
  hold('water_bucket', 1);
  await stand();
  await clickRight();
  assert('Q19 右键·满桶倒出：water_bucket 对目标面 → 邻格变 water、手持变空桶、mouseRight 被消费',
    !!Reg.getById(qg.world.getBlock(P.x, P.y, P.z)) && Reg.getById(qg.world.getBlock(P.x, P.y, P.z)).name === 'water' &&
    heldName() === 'bucket' && qg.controls.mouseRight === false,
    'cell=' + (Reg.getById(qg.world.getBlock(P.x, P.y, P.z)) || {}).name + ' held=' + heldName() + ' mouseRight=' + qg.controls.mouseRight);
  qg.controls.mouseRight = false;
  qg.world.setBlock(P.x, P.y, P.z, 0);

  // ── Q20 空桶舀取：仅流体源可选，经过 updateRaycast 与右键交互链 ──
  const q20Back = { x: qx, y: 201, z: qz - 3 };
  qg.world.setBlock(q20Back.x, q20Back.y, q20Back.z, 0);
  setT('water');
  hold('bucket', 1);
  await stand();
  const q20Aim = qg.selectedBlock;
  await clickRight();
  assert('Q20 空桶舀水：真实准星命中 water 源 → 右键后源格为空、手持变 water_bucket、mouseRight 被消费',
    !!q20Aim && q20Aim.block.x === T.x && q20Aim.block.y === T.y && q20Aim.block.z === T.z && q20Aim.id === Reg.getId('water') &&
    idAtT() === 0 && heldName() === 'water_bucket' && qg.controls.mouseRight === false,
    'aim=' + JSON.stringify(q20Aim) + ' block=' + idAtT() + ' held=' + heldName() + ' mouseRight=' + qg.controls.mouseRight);
  qg.controls.mouseRight = false;

  // ── Q20a 岩浆源同链路可舀 ──
  qg.world.setBlock(q20Back.x, q20Back.y, q20Back.z, 0);
  setT('lava');
  hold('bucket', 1);
  await stand();
  const q20aAim = qg.selectedBlock;
  await clickRight();
  assert('Q20a 空桶舀岩浆：真实准星命中 lava 源 → 源格为空、手持变 lava_bucket、mouseRight 被消费',
    !!q20aAim && q20aAim.block.x === T.x && q20aAim.block.y === T.y && q20aAim.block.z === T.z && q20aAim.id === Reg.getId('lava') &&
    idAtT() === 0 && heldName() === 'lava_bucket' && qg.controls.mouseRight === false,
    'aim=' + JSON.stringify(q20aAim) + ' block=' + idAtT() + ' held=' + heldName() + ' mouseRight=' + qg.controls.mouseRight);
  qg.controls.mouseRight = false;

  // ── Q20b 流动等级不是源：不可被空桶选中或取走 ──
  const q20FlowId = Reg.getId('water_flow_3');
  qg.world.setBlock(q20Back.x, q20Back.y, q20Back.z, 0);
  setT('water_flow_3');
  hold('bucket', 1);
  await stand();
  const q20bAim = qg.selectedBlock;
  await clickRight();
  assert('Q20b 空桶对准流动水位：updateRaycast 不选流体、右键不消费，水位与空桶均不变',
    q20bAim === null && idAtT() === q20FlowId && heldName() === 'bucket' && qg.controls.mouseRight === true,
    'aim=' + JSON.stringify(q20bAim) + ' block=' + idAtT() + ' expected=' + q20FlowId + ' held=' + heldName() + ' mouseRight=' + qg.controls.mouseRight);
  qg.controls.mouseRight = false;

  // ── Q20c 普通准星路径穿透水并选择水后方方块 ──
  qg.world.setBlock(q20Back.x, q20Back.y, q20Back.z, Reg.getId('stone'));
  qg.world.setBlock(qx, 200, qz, Reg.getId('water'));
  qg.world.setBlock(qx, 201, qz, Reg.getId('water'));
  setT('water');
  hold('diamond_pickaxe', 1);
  await stand();
  const q20cAim = qg.selectedBlock;
  assert('Q20c 水下方块选择：玩家眼位在水中，普通准星穿透两格水并命中后方 stone',
    qg.player.inWater === true && !!q20cAim && q20cAim.block.x === q20Back.x && q20cAim.block.y === q20Back.y && q20cAim.block.z === q20Back.z &&
    q20cAim.id === Reg.getId('stone') && idAtT() === Reg.getId('water'),
    'inWater=' + qg.player.inWater + ' aim=' + JSON.stringify(q20cAim) + ' water=' + idAtT());

  // ── Q20d 水中左键挖掘：持续驱动真实帧更新，不手工写 selectedBlock/破坏结果 ──
  qg.breakingProgress = 0;
  qg.controls.mouseLeft = true;
  let q20dFrames = 0;
  for (; q20dFrames < 200 && qg.world.getBlock(q20Back.x, q20Back.y, q20Back.z) !== 0; q20dFrames++) {
    await step(qg, 1);
    if (q20dFrames % 20 === 19) await new Promise((r) => setTimeout(r, 0));
  }
  assert('Q20d 水中挖掘：真实左键链挖掉水后 stone，保留水源且消费 mouseLeft',
    qg.player.inWater === true && q20dFrames > 0 && qg.world.getBlock(q20Back.x, q20Back.y, q20Back.z) === 0 &&
    idAtT() === Reg.getId('water') && qg.controls.mouseLeft === false,
    'frames=' + q20dFrames + ' inWater=' + qg.player.inWater + ' back=' + qg.world.getBlock(q20Back.x, q20Back.y, q20Back.z) + ' water=' + idAtT() + ' mouseLeft=' + qg.controls.mouseLeft);
  qg.controls.mouseLeft = false;
  qg.world.setBlock(qx, 200, qz, 0);
  qg.world.setBlock(qx, 201, qz, 0);
  qg.world.setBlock(q20Back.x, q20Back.y, q20Back.z, 0);

  // ── Q20e 水面不拦截弓蓄力：准星仍由 updateRaycast 更新，按住进入真实蓄力通道 ──
  setT('water');
  qg.world.setBlock(q20Back.x, q20Back.y, q20Back.z, 0);
  hold('bow', 1);
  giveArrows(8);
  qg._cancelBowCharge();
  await stand();
  const q20eAim = qg.selectedBlock;
  await clickRight(1);
  await step(qg, 2);
  assert('Q20e 弓对准水面蓄力：水仍不可选，真实右键输入启动蓄力并持续累加',
    q20eAim === null && idAtT() === Reg.getId('water') && qg._bowCharging === true && qg._bowCharge > 0 && qg.controls.mouseRight === true,
    'aim=' + JSON.stringify(q20eAim) + ' water=' + idAtT() + ' charging=' + qg._bowCharging + ' charge=' + qg._bowCharge + ' mouseRight=' + qg.controls.mouseRight);
  qg._cancelBowCharge();
  qg.controls.mouseRight = false;

  // ── Q20f 水面上掷末影之眼：无方块目标时仍走真实掷出分支 ──
  hold('ender_eye', 2);
  qg.eyeFlight = null; qg.projectiles.eyeFlight = null;
  await stand();
  const q20fAim = qg.selectedBlock;
  await clickRight();
  const q20fFlight = !!qg.eyeFlight;
  assert('Q20f 末影之眼对准水面掷出：真实射线穿透水无方块目标，右键仍生成飞行物并消耗 1 颗',
    q20fAim === null && idAtT() === Reg.getId('water') && countOf('ender_eye') === 1 && q20fFlight && qg.controls.mouseRight === true,
    'aim=' + JSON.stringify(q20fAim) + ' water=' + idAtT() + ' eye=' + countOf('ender_eye') + ' flight=' + q20fFlight + ' mouseRight=' + qg.controls.mouseRight);
  qg.controls.mouseRight = false;
  qg.eyeFlight = null; qg.projectiles.eyeFlight = null;

  // ── Q21 右键·打火石对非门框目标：不点火、不写方块 → 末尾兜底消费 ──
  setT('stone');
  hold('flint_and_steel', 1);
  await stand();
  await clickRight();
  assert('Q21 右键·打火石（非门框目标）：_tryLightPortal 返回 false → 不点火、邻格零写入、末尾兜底消费 mouseRight',
    idAtT() === STONE && qg.world.getBlock(P.x, P.y, P.z) === 0 && heldName() === 'flint_and_steel' && qg.controls.mouseRight === false,
    'T=' + idAtT() + ' P=' + qg.world.getBlock(P.x, P.y, P.z) + ' held=' + heldName() + ' mouseRight=' + qg.controls.mouseRight);
  qg.controls.mouseRight = false;

  // ── Q22 右键·末影之眼嵌入失败后掷出（瞄准普通方块） ──
  setT('stone');
  hold('ender_eye', 3);
  await stand();
  qg.eyeFlight = null; qg.projectiles.eyeFlight = null;
  await clickRight();
  const q22Flight = !!qg.eyeFlight;
  assert('Q22 右键·末影之眼（瞄准普通方块）：嵌框分支失败不拦截 → 仍走掷出分支（消耗 1 颗 + 生成飞行物）；mouseRight **不被消费**（掷出分支自身不置位）',
    countOf('ender_eye') === 2 && q22Flight && qg.controls.mouseRight === true,
    'eye=' + countOf('ender_eye') + ' flight=' + q22Flight + ' mouseRight=' + qg.controls.mouseRight);
  qg.controls.mouseRight = false;
  qg.projectiles.eyeFlight = null; qg.eyeFlight = null;

  // ── Q23 右键·耕种播种：耕地 + 种子 → 上方生成 0 阶段作物 ──
  setT('farmland');
  hold('wheat_seeds', 2);
  await stand();
  await clickRight();
  assert('Q23 右键·耕种播种：小麦种子对耕地 → 上方生成 0 阶段作物、消耗 1 粒、mouseRight 被消费',
    qg.world.getBlock(T.x, T.y + 1, T.z) === Crops.cropIdAtStage(0) && countOf('wheat_seeds') === 1 && qg.controls.mouseRight === false,
    'above=' + qg.world.getBlock(T.x, T.y + 1, T.z) + ' 期望=' + Crops.cropIdAtStage(0) + ' seeds=' + countOf('wheat_seeds') + ' mouseRight=' + qg.controls.mouseRight);
  qg.controls.mouseRight = false;

  // ── Q24 右键·普通放置：邻格 + 生存消耗 ──
  setT('stone');
  hold('cobblestone', 4);
  await stand();
  await clickRight();
  assert('Q24 右键·普通放置：邻格放置 cobblestone（走 facingId/放置链）、生存消耗 1 个、mouseRight 被消费',
    qg.world.getBlock(P.x, P.y, P.z) === Reg.getId('cobblestone') && countOf('cobblestone') === 3 && qg.controls.mouseRight === false,
    'cell=' + qg.world.getBlock(P.x, P.y, P.z) + ' 剩=' + countOf('cobblestone') + ' mouseRight=' + qg.controls.mouseRight);
  qg.controls.mouseRight = false;

  // ── Q25 放置重叠守卫只对「手持可放置方块」生效（H1 已修复：守卫移入 if (blockDef) 内） ──
  // 场景：站高处、竖直俯视脚下方块（y=199 顶面）→ 放置邻格（y=200）即玩家自身所在格 → 守卫谓词成立。
  // 以下三个只读观测函数只重现守卫公式（不写 selectedBlock、不写世界），用于证明场景真的命中守卫谓词。
  const placeCellOfAim = () => {
    const s = qg.selectedBlock;
    if (!s || !s.block || !s.normal) return null;
    return { x: s.block.x + s.normal.x, y: s.block.y + s.normal.y, z: s.block.z + s.normal.z };
  };
  const cellOverlapsPlayer = (p) => {
    const pos = qg.player.position;
    return p.x >= Math.floor(pos.x - 0.3) && p.x <= Math.floor(pos.x + 0.3) &&
           p.y >= Math.floor(pos.y) && p.y <= Math.floor(pos.y + 1.8) &&
           p.z >= Math.floor(pos.z - 0.3) && p.z <= Math.floor(pos.z + 0.3);
  };

  // ── Q25 （改写）手持弓同场景：守卫不再吞掉右键 → 照常进入蓄力通道 ──
  qg.world.setBlock(P.x, P.y, P.z, 0);
  setT('stone');
  hold('bow', 1);
  giveArrows(8);
  await stand(DOWN);
  const q25Place = placeCellOfAim();
  qg._cancelBowCharge();
  await clickRight();
  assert('Q25 放置重叠守卫只对手持方块生效（H1 已修复）：手持弓竖直瞄准脚下方块、放置邻格落在玩家 AABB 内 → 不再被吞，仍进入蓄力（_bowCharging=true）且 mouseRight 不被消费',
    q25Place !== null && cellOverlapsPlayer(q25Place) && qg._bowCharging === true && qg.controls.mouseRight === true,
    'place=' + JSON.stringify(q25Place) + ' overlap=' + (q25Place ? cellOverlapsPlayer(q25Place) : 'n/a') +
    ' charging=' + qg._bowCharging + ' mouseRight=' + qg.controls.mouseRight);
  qg._cancelBowCharge();
  qg.controls.mouseRight = false;

  // ── Q25a 正对照（同场景手持真方块 cobblestone）：守卫仍然生效 ──
  setT('stone');
  hold('cobblestone', 4);
  await stand(DOWN);
  const q25aPlace = placeCellOfAim();
  const q25aBefore = q25aPlace ? qg.world.getBlock(q25aPlace.x, q25aPlace.y, q25aPlace.z) : -1;
  await clickRight();
  assert('Q25a 正对照·同场景手持真方块（cobblestone）：放置重叠守卫仍然生效 → 放置邻格零写入（仍为 0）、库存不减、mouseRight 不被消费',
    q25aPlace !== null && cellOverlapsPlayer(q25aPlace) && q25aBefore === 0 &&
    qg.world.getBlock(q25aPlace.x, q25aPlace.y, q25aPlace.z) === 0 &&
    countOf('cobblestone') === 4 && qg.controls.mouseRight === true,
    'place=' + JSON.stringify(q25aPlace) + ' cell=' + (q25aPlace ? qg.world.getBlock(q25aPlace.x, q25aPlace.y, q25aPlace.z) : 'n/a') +
    ' 库存=' + countOf('cobblestone') + ' mouseRight=' + qg.controls.mouseRight);
  qg.controls.mouseRight = false;

  // ── Q25b 同场景手持末影之眼（主世界）：不再被吞 → 掷出分支照常生效 ──
  setT('stone');
  hold('ender_eye', 2);
  inv.slots[8] = null;
  await stand(DOWN);
  const q25bPlace = placeCellOfAim();
  qg.projectiles.eyeFlight = null; qg.eyeFlight = null;
  await clickRight();
  const q25bFlight = !!qg.eyeFlight;
  assert('Q25b 同场景手持末影之眼（主世界）：不再被吞 → 消耗 1 颗、生成 1 个飞行物（eyeFlight）、mouseRight 不被消费',
    q25bPlace !== null && cellOverlapsPlayer(q25bPlace) && countOf('ender_eye') === 1 && q25bFlight && qg.controls.mouseRight === true,
    'place=' + JSON.stringify(q25bPlace) + ' eye=' + countOf('ender_eye') + ' flight=' + q25bFlight +
    ' mouseRight=' + qg.controls.mouseRight);
  qg.projectiles.eyeFlight = null; qg.eyeFlight = null;
  qg.controls.mouseRight = false;

  // ── Q25c 同场景手持非方块杂物（stick）：不再被吞 → 落到末尾兜底分支消费 ──
  setT('stone');
  hold('stick', 1);
  await stand(DOWN);
  const q25cPlace = placeCellOfAim();
  await clickRight();
  assert('Q25c 同场景手持非方块杂物（stick）：不再被吞 → 走完后续分支并由末尾兜底置位消费 mouseRight（放置邻格仍零写入）',
    q25cPlace !== null && cellOverlapsPlayer(q25cPlace) &&
    qg.world.getBlock(q25cPlace.x, q25cPlace.y, q25cPlace.z) === 0 && qg.controls.mouseRight === false,
    'place=' + JSON.stringify(q25cPlace) + ' cell=' + (q25cPlace ? qg.world.getBlock(q25cPlace.x, q25cPlace.y, q25cPlace.z) : 'n/a') +
    ' mouseRight=' + qg.controls.mouseRight);
  qg.controls.mouseRight = false;

  // ── Q26 右键·末尾兜底消费：手持非方块（stick） ──
  setT('stone');
  hold('stick', 1);
  await stand();
  await clickRight();
  assert('Q26 右键·末尾兜底消费：手持非方块（stick）走完整个右键链路 → 邻格零写入、mouseRight 被消费',
    qg.world.getBlock(P.x, P.y, P.z) === 0 && idAtT() === STONE && qg.controls.mouseRight === false,
    'P=' + qg.world.getBlock(P.x, P.y, P.z) + ' mouseRight=' + qg.controls.mouseRight);
  qg.controls.mouseRight = false;

  // ── Q27 右键·信标界面 ──
  setT('beacon');
  hold('stone', 1);
  await stand();
  await clickRight();
  assert('Q27 右键·信标：beacon 方块 → beaconScreen 打开（坐标一致）+ mouseRight 被消费',
    qg.beaconScreen.visible === true && !!qg.beaconScreen.pos && qg.beaconScreen.pos.x === T.x && qg.beaconScreen.pos.y === T.y && qg.beaconScreen.pos.z === T.z &&
    qg.controls.mouseRight === false,
    'visible=' + qg.beaconScreen.visible + ' pos=' + JSON.stringify(qg.beaconScreen.pos) + ' mouseRight=' + qg.controls.mouseRight);
  qg.beaconScreen.hide();
  qg.controls.mouseRight = false;

  // ── Q28/Q29/Q30 右键·石碑 / 原初祭坛 / 潮心祭坛 → 碑文屏 ──
  setT('wind_stele');
  await stand();
  await clickRight();
  const q28 = { visible: qg.steleScreen.visible, mr: qg.controls.mouseRight };
  qg.steleScreen.hide();
  qg.controls.mouseRight = false;
  setT('primordial_altar');
  await stand();
  await clickRight();
  const q29 = { visible: qg.steleScreen.visible, mr: qg.controls.mouseRight };
  qg.steleScreen.hide();
  qg.controls.mouseRight = false;
  setT('tide_altar');
  await stand();
  await clickRight();
  const q30 = { visible: qg.steleScreen.visible, mr: qg.controls.mouseRight };
  qg.steleScreen.hide();
  qg.controls.mouseRight = false;
  assert('Q28-Q30 右键·石碑家族：wind_stele / primordial_altar / tide_altar → 碑文屏打开 + mouseRight 被消费（三支各自独立）',
    q28.visible && q28.mr === false && q29.visible && q29.mr === false && q30.visible && q30.mr === false,
    JSON.stringify({ stele: q28, primordial: q29, tide: q30 }));

  // ── Q31 右键·恒昼祭坛（无图腾）：转交复潮仪式 + 消费（用记录器观察「确经该分支调用」） ──
  const q31Calls = [];
  const q31Saved = qg._tryTideRitual;
  qg._tryTideRitual = (b) => { q31Calls.push(b); return false; };
  setT('aether_altar');
  hold('stick', 1);
  await stand();
  await clickRight();
  const q31Mr = qg.controls.mouseRight;
  qg._tryTideRitual = q31Saved;
  qg.controls.mouseRight = false;
  assert('Q31 右键·恒昼祭坛（无图腾）：转交复潮仪式（被调 1 次、坐标为被点方块）+ mouseRight 被消费',
    q31Calls.length === 1 && !!q31Calls[0] && q31Calls[0].x === T.x && q31Calls[0].y === T.y && q31Calls[0].z === T.z && q31Mr === false,
    'calls=' + JSON.stringify(q31Calls) + ' mouseRight=' + q31Mr);

  // ── Q32 弓蓄力通道：不消费右键（按住继续蓄力） ──
  setT(null);
  hold('bow', 1);
  giveArrows(8);
  await stand(UP);
  await clickRight(1);
  const q32a = { charging: qg._bowCharging, mr: qg.controls.mouseRight };
  await step(qg, 2);
  const q32 = { charging: qg._bowCharging, charge: qg._bowCharge, draw: qg.hand.bowDraw, mr: qg.controls.mouseRight };
  assert('Q32 弓蓄力通道：按住首帧起蓄（_bowCharging 置起、mouseRight **不被消费**）、逐帧累加 charge、拉弓姿态跟随',
    q32a.charging === true && q32a.mr === true && q32.charging === true && q32.charge > 0 && q32.draw === q32.charge && q32.mr === true,
    JSON.stringify({ a: q32a, b: q32 }));

  // ── Q33 蓄力中吞掉全部右键语义：瞄准工作台也不开界面 ──
  setT('crafting_table');
  qg.player.pitch = 0;
  await step(qg, 1);
  const q33Aim = qg.selectedBlock ? Reg.getNameById(qg.selectedBlock.id) : null;
  const q33Charge = qg._bowCharge;
  await step(qg, 1);
  assert('Q33 蓄力中吞掉全部右键语义：准星已落在 crafting_table 上仍不开合成界面、charge 继续累加、mouseRight 保持 true',
    q33Aim === 'crafting_table' && qg.inventoryScreen.visible === false && qg._bowCharge > q33Charge && qg.controls.mouseRight === true,
    'aim=' + q33Aim + ' inv=' + qg.inventoryScreen.visible + ' charge=' + q33Charge.toFixed(3) + '->' + qg._bowCharge.toFixed(3) + ' mr=' + qg.controls.mouseRight);
  setT(null);

  // ── Q34 松手发射：charge 归零 + 建箭 + 扣箭 ──
  const q34Arrows0 = countOf('arrow');
  qg.controls.mouseRight = false;
  await step(qg, 1);
  assert('Q34 弓松手发射：mouseRight=false → 释放蓄力（_bowCharging 归 false）、建 1 支箭、库存箭 -1',
    qg._bowCharging === false && qg._bowCharge === 0 && qg.arrows.length === 1 && countOf('arrow') === q34Arrows0 - 1,
    'charging=' + qg._bowCharging + ' arrows=' + qg.arrows.length + ' 箭=' + q34Arrows0 + '->' + countOf('arrow'));

  // ── Q35 蓄力中换手持物：取消蓄力 + 置位消费 mouseRight ──
  await stand(UP);
  await clickRight(2);
  const q35Charging = qg._bowCharging;
  hold('cobblestone', 2);
  qg.world.setBlock(P.x, P.y, P.z, 0);
  await step(qg, 1);
  assert('Q35 蓄力中换手持物：取消蓄力 + **置位消费** mouseRight（本次按住作废，且不触发放置等其它分支）',
    q35Charging === true && qg._bowCharging === false && qg.controls.mouseRight === false && qg.world.getBlock(P.x, P.y, P.z) === 0,
    'charging=' + q35Charging + '->' + qg._bowCharging + ' mouseRight=' + qg.controls.mouseRight + ' P=' + qg.world.getBlock(P.x, P.y, P.z));
  qg.controls.mouseRight = false;

  // ── Q36 蓄力中开阻断 UI：取消蓄力（拉弓姿态归 null） ──
  hold('bow', 1);
  setT(null);
  await stand(UP);
  await clickRight(2);
  const q36Charging = qg._bowCharging;
  qg.chestScreen.show(qx, 201, qz + 3);
  await step(qg, 1);
  assert('Q36 蓄力中开阻断 UI：_anyInputBlockingUI → _cancelBowCharge（_bowCharging 归 false、拉弓姿态归 null）',
    q36Charging === true && qg._bowCharging === false && qg._bowCharge === 0 && qg.hand.bowDraw === null,
    'charging=' + q36Charging + '->' + qg._bowCharging + ' charge=' + qg._bowCharge + ' draw=' + qg.hand.bowDraw);
  qg.chestScreen.hide();
  qg.controls.mouseRight = false;

  // ── Q37 无箭：置位消费 + 不进蓄力 ──
  setT(null);
  hold('bow', 1);
  for (let i = 0; i < inv.slots.length; i++) if (inv.slots[i] && inv.slots[i].name === 'arrow') inv.slots[i] = null;
  await stand(UP);
  await clickRight();
  assert('Q37 无箭：弓分支不置蓄力、直接**置位消费** mouseRight（不射）',
    qg._bowCharging === false && qg.controls.mouseRight === false && countOf('arrow') === 0,
    'charging=' + qg._bowCharging + ' mouseRight=' + qg.controls.mouseRight + ' 箭=' + countOf('arrow'));
  qg.controls.mouseRight = false;

  // ── Q38 袖末影之眼（对空）：不消费（掷出分支自身不置位） ──
  setT(null);
  hold('ender_eye', 2);
  await stand(UP);
  qg.projectiles.eyeFlight = null; qg.eyeFlight = null;
  await clickRight();
  const q38Flight = !!qg.eyeFlight;
  assert('Q38 右键·掷末影之眼（对空）：无准星目标仍可掷（早退守卫对手持末影之眼放宽）→ 消耗 1 颗 + 生成飞行物；mouseRight **不被消费**',
    countOf('ender_eye') === 1 && q38Flight && qg.controls.mouseRight === true,
    'eye=' + countOf('ender_eye') + ' flight=' + q38Flight + ' mouseRight=' + qg.controls.mouseRight);
  qg.controls.mouseRight = false;
  qg.projectiles.eyeFlight = null; qg.eyeFlight = null;
  qg.world.setBlock(P.x, P.y, P.z, 0);
  setT(null);
}

for (const x of games) shutdown(x);

// ── P. 天域终局 / 复潮域行为：复潮档案 / 巨像震地与裂心拽引 / 复潮仪式 / 候潮献证 /
//      听潮门控三态 / 演出窗口生命周期与天色雾写入 / 四段粒子发射 ──
// 轮 8 步 7 的迁移面（AetherFinale）。断言全部经 Game 上的同名真实入口驱动；世界 / 玩家 /
// 背包 / 碑文屏 / 掉落物一律走真实子系统（只在计数处临时替换 particles 记录器与 Math.random）。
{
  const Reg = (await import('../src/core/BlockRegistry.js')).BlockRegistry;
  const { getDimension } = await import('../src/core/dimensions.js');
  const { FINALE_TIDE_SEGMENTS, FINALE_TIDE_DURATION, finaleEnvelope, finalePulse } = await import('../src/world/finale-tide.js');
  const { STELE_CHAPTERS } = await import('../src/world/steles.js');
  const aether = getDimension('aether');
  const duskSnap = (x) => ({ flag: x.aetherDusk, fixed: JSON.stringify(aether.sky.fixedColor), polar: aether.sky.polarDay, light: aether.light.skyLightLevel, time: x.sky.time });

  // 天域世界（复潮档案 / 仪式 / 演出 / 粒子）+ 主世界生存世界（巨像震地 / 纹章发放）
  const ab = await boot({ mode: 'creative', seed: SEED, loadData: { dimension: 'aether', gamemode: 'creative', seed: SEED } });
  track(ab.g);
  const pg = ab.g;
  const sb = await boot({ mode: 'survival', seed: SEED });
  track(sb.g);
  const sg = sb.g;

  // ── P1–P2 复潮状态切换 ──
  const d0 = duskSnap(pg);
  pg.applyAetherDusk(true);
  const d1 = duskSnap(pg);
  pg.sky.time = 0.75; // 手拨到夜晚（模拟玩家在天域呆到日落）：off 分支不得重写时间
  pg.applyAetherDusk(false);
  const d2 = duskSnap(pg);
  assert('P1 applyAetherDusk（天域）：on 把天域档案切成日落档（fixedColor=null / polarDay=false / skyLightLevel=null）并把时间锚定上午 0.32；off 归位永昼档案但不重写时间（锚定只在 on 分支——此刻手拨的 0.75 原样保留）',
    d0.fixed !== 'null' && d0.polar === true && d0.light === 1 &&
    d1.flag === true && d1.fixed === 'null' && d1.polar === false && d1.light === null && d1.time === 0.32 &&
    d2.flag === false && d2.fixed === d0.fixed && d2.polar === true && d2.light === 1 && d2.time === 0.75,
    JSON.stringify({ d0, d1, d2 }));

  const o0 = duskSnap(sg);
  sg.applyAetherDusk(true);
  const o1 = duskSnap(sg);
  sg.applyAetherDusk(false);
  assert('P2 applyAetherDusk（非天域维度）：状态位照样置位，但档案覆盖与时间锚定被维度门控拦住（天域档案与当前维度时间都不动）',
    o1.flag === true && o1.fixed === o0.fixed && o1.polar === o0.polar && o1.light === o0.light && o1.time === o0.time,
    JSON.stringify({ o0, o1 }));

  // ── P3–P8 守誓巨像：震地结算 / 远端回执 / 门控 / 裂心拽引 ──
  const svec = (x, y, z) => sg.player.position.clone().set(x, y, z);
  const slamSent = [];
  sg.net = { sendColossusSlam: (p) => slamSent.push({ x: p.x, y: p.y, z: p.z }) };
  sg.networkMode = true;
  const px = Math.floor(sg.player.position.x) + 10, py = 200, pz = Math.floor(sg.player.position.z) + 10;
  const bursts = [];
  const sgRealParticles = sg.particles;
  sg.particles = { burstBlockBreak: (...a) => bursts.push(a) };
  const resetP = () => { sg.player.setMode('survival'); sg.player.dead = false; sg.player.health = 20; sg.player.invulnerable = 0; sg.player.velocity.set(0, 0, 0); sg.player.position.set(px, py, pz); };
  resetP();
  sg._colossusSlam({ position: svec(px - 2, py, pz) });
  assert('P3 _colossusSlam：本地按距心 2 格结算 5 点伤害 + 沿背离震心方向 8 水平 / 5 垂直击退，并把震心坐标广播给服务器（networkMode ∧ net）；冲击环只发一次（星髓青爆环）',
    slamSent.length === 1 && slamSent[0].x === px - 2 && slamSent[0].y === py && slamSent[0].z === pz &&
    sg.player.health === 15 && sg.player.velocity.x === 8 && sg.player.velocity.y === 5 && sg.player.velocity.z === 0 &&
    bursts.length === 1 && bursts[0][3] && bursts[0][3].name === 'star_marrow_block',
    JSON.stringify({ sent: slamSent, hp: sg.player.health, vel: sg.player.velocity, bursts: bursts.length }));

  resetP();
  const sent0 = slamSent.length;
  sg.spawnRemoteColossusSlam(px, py + 1, pz);
  assert('P4 spawnRemoteColossusSlam（远端回执）：只做本地结算不回播（零新增广播），伤害口径同震地（距心 1 格 → 5 点）；震心与玩家同列时水平方向退化走 (1,0,0) 兜底，仍给 8/5 击退',
    slamSent.length === sent0 && sg.player.health === 15 &&
    sg.player.velocity.x === 8 && sg.player.velocity.y === 5 && sg.player.velocity.z === 0,
    JSON.stringify({ sent: slamSent.length, hp: sg.player.health, vel: sg.player.velocity }));

  const gateCases = [];
  for (const mode of ['creative', 'spectator']) {
    resetP(); sg.player.setMode(mode);
    sg._applyColossusSlam(svec(px - 2, py, pz));
    gateCases.push([mode, sg.player.health, sg.player.velocity.length()]);
  }
  resetP(); sg.player.dead = true;
  sg._applyColossusSlam(svec(px - 2, py, pz));
  gateCases.push(['dead', sg.player.health, sg.player.velocity.length()]);
  resetP();
  sg._applyColossusSlam(svec(px + 8, py, pz));
  gateCases.push(['far(8)', sg.player.health, sg.player.velocity.length()]);
  assert('P5 _applyColossusSlam 门控：创造 / 旁观 / 死亡 / 距心 ≥6 格四类一律零伤害零击退（不进 hurt 与击退分支）',
    gateCases.every((c) => c[1] === 20 && c[2] === 0), JSON.stringify(gateCases));
  assert('P6 _applyColossusSlam 冲击环在门控之外：上述四次被门控拦下的震地仍然各发一次星髓青爆环（粒子与伤害结算解耦）',
    bursts.length === 6 && bursts.every((b) => b[3] && b[3].name === 'star_marrow_block'),
    'bursts=' + bursts.length + ' names=' + JSON.stringify(bursts.map((b) => b[3] && b[3].name)));

  const auraMob = { dead: false, dyingAnim: false, typeName: 'storm_colossus', health: 10, maxHealth: 100, position: svec(px + 5, py, pz) };
  sg.mobManager.mobs.push(auraMob);
  const auraRun = () => { resetP(); sg.player.flying = false; sg._updateColossusAura(0.5); return { x: sg.player.velocity.x, y: sg.player.velocity.y, z: sg.player.velocity.z }; };
  const auraOk = auraRun();
  const kAura = 9 * (1 - 5 / 11);
  assert('P7 _updateColossusAura：残血巨像（10/100 < 1/3）在 5 格外 → 按 9*(1-d/11) 的拉力把玩家拖向巨像（dt=0.5 → 水平 +k*3）+ 微抬升 2.5*dt',
    Math.abs(auraOk.x - kAura * 3) < 1e-9 && Math.abs(auraOk.z) < 1e-9 && Math.abs(auraOk.y - 1.25) < 1e-9,
    JSON.stringify({ auraOk, expectX: kAura * 3 }));

  const auraCases = [];
  const auraVariant = (mob, player) => {
    Object.assign(auraMob, { dead: false, dyingAnim: false, typeName: 'storm_colossus', health: 10, maxHealth: 100, position: svec(px + 5, py, pz) }, mob);
    resetP(); Object.assign(sg.player, player);
    sg._updateColossusAura(0.5);
    return sg.player.velocity.length();
  };
  auraCases.push(['frac>1/3(health=50)', auraVariant({ health: 50 }, {})]);
  auraCases.push(['d>11(pos+12)', auraVariant({ position: svec(px + 12, py, pz) }, {})]);
  auraCases.push(['d<0.5(pos)', auraVariant({ position: svec(px, py, pz) }, {})]);
  auraCases.push(['dead', auraVariant({ dead: true }, {})]);
  auraCases.push(['dyingAnim', auraVariant({ dyingAnim: true }, {})]);
  auraCases.push(['other mob', auraVariant({ typeName: 'zombie' }, {})]);
  auraCases.push(['flying', auraVariant({}, { flying: true })]);
  assert('P8 _updateColossusAura 门控：血量 >1/3 / 距离 >11 / 距离 <0.5 / 已死 / 死亡动画中 / 非巨像怪物 / 飞行中 七类一律零拉力',
    auraCases.every((c) => c[1] === 0), JSON.stringify(auraCases));
  sg.mobManager.mobs.pop();
  sg.particles = sgRealParticles;

  // ── P9–P11 天域复潮仪式 ──
  const chat = [];
  pg.chatBox = { add: (text, color) => chat.push([text, color]) };
  const sentAether = [], sentFinale = [], sentDrops = [];
  pg.net = {
    sendAetherState: (v) => sentAether.push(v),
    sendFinaleState: (p) => sentFinale.push({ offered: p.offered, done: p.done, x: p.x, y: p.y, z: p.z }),
    sendDropSpawn: (x, y, z, name, count) => sentDrops.push({ x, y, z, name, count }),
  };
  const countOf = (name) => pg.inventory.slots.reduce((n, s) => (s && s.name === name ? n + s.count : n), 0);
  const give = (name, count) => pg.inventory.add(name, count);
  const tx = Math.floor(pg.player.position.x) + 3, ty = 200, tz = Math.floor(pg.player.position.z) + 3;
  const AETHER_ALTAR = Reg.getId('aether_altar'), TIDE_ALTAR = Reg.getId('tide_altar'), PRIMORDIAL_ALTAR = Reg.getId('primordial_altar');
  pg.world.setBlock(tx, ty, tz, AETHER_ALTAR);
  pg.steleScreen.hide();
  pg.aetherDusk = true;
  chat.length = 0;
  pg._tryTideRitual({ x: tx, y: ty, z: tz });
  const p9 = { block: pg.world.getBlock(tx, ty, tz), chat: chat.length, sent: sentAether.length, stele: pg.steleScreen.visible };
  pg.aetherDusk = false;
  assert('P9 _tryTideRitual 早退：已复潮（aetherDusk=true）时整段不执行——祭坛不改写、不消耗、不上报、不提示、不浮碑文',
    p9.block === AETHER_ALTAR && p9.chat === 0 && p9.sent === 0 && p9.stele === false, JSON.stringify(p9));

  chat.length = 0;
  pg.steleScreen.hide();
  pg._tryTideRitual({ x: tx, y: ty, z: tz });
  const p10 = { block: pg.world.getBlock(tx, ty, tz), chat: chat.length ? chat[chat.length - 1] : ['', ''], stele: pg.steleScreen.visible };
  assert('P10 _tryTideRitual 材料不足：祭坛保持原样、零上报零碑文，只在聊天通道提示「祭坛沉默着——集齐三页潮汐残页与三枚心核碎片再来。」（色 #cde）',
    p10.block === AETHER_ALTAR && p10.stele === false && p10.chat[0].includes('祭坛沉默着') && p10.chat[1] === '#cde',
    JSON.stringify(p10));

  give('page_rising', 1); give('page_marrow', 1); give('page_sunder', 1); give('heart_shard', 3);
  pg.steleScreen.hide();
  pg.networkMode = true;
  pg._tryTideRitual({ x: tx, y: ty, z: tz });
  pg.networkMode = false;
  const p11 = {
    block: pg.world.getBlock(tx, ty, tz), dusk: pg.aetherDusk, sent: JSON.stringify(sentAether),
    left: ['page_rising', 'page_marrow', 'page_sunder', 'heart_shard'].map(countOf),
    stele: pg.steleScreen.visible, chapter: pg.steleScreen.chapter === STELE_CHAPTERS.renewal,
    pos: JSON.stringify(pg.steleScreen.pos),
  };
  assert('P11 _tryTideRitual 成功：三页残页 + 三枚心核碎片全数扣除 → 祭坛置换为潮心祭坛（setBlock 进账本）、复潮状态置位并上报 sendAetherState(true)、碑文于祭坛坐标浮现复潮章 renewal',
    p11.block === TIDE_ALTAR && p11.dusk === true && sentAether.length === 1 && sentAether[0] === true &&
    p11.left.every((n) => n === 0) && p11.stele === true && p11.chapter === true &&
    p11.pos === JSON.stringify({ x: tx, y: ty, z: tz }),
    JSON.stringify(p11));
  pg.aetherDusk = false;
  pg.steleScreen.hide();

  // ── P12–P14 候潮献证（三潮之证 → 原初祭坛 + 候潮态）──
  const ox = tx + 2, oy = ty, oz = tz;
  pg.world.setBlock(ox, oy, oz, TIDE_ALTAR);
  pg.world.finalePrimordial = null;
  pg.steleScreen.hide();
  pg._tryPrimordialOffering({ x: ox, y: oy, z: oz });
  const p12 = { block: pg.world.getBlock(ox, oy, oz), fp: pg.world.finalePrimordial, chapter: pg.steleScreen.chapter === STELE_CHAPTERS.renewal, sent: sentFinale.length };
  assert('P12 _tryPrimordialOffering 未集齐：方块保持潮心祭坛、候潮位不置位、零上报，回落复潮章 renewal（不变量 6：复潮行为不回退）',
    p12.block === TIDE_ALTAR && p12.fp === null && p12.chapter === true && p12.sent === 0, JSON.stringify(p12));

  give('storm_core', 1); give('mourn_tear', 1); give('page_rain', 1);
  pg.steleScreen.hide();
  pg.networkMode = true;
  pg._tryPrimordialOffering({ x: ox, y: oy, z: oz });
  pg.networkMode = false;
  const p13 = {
    block: pg.world.getBlock(ox, oy, oz), fp: JSON.stringify(pg.world.finalePrimordial),
    left: ['storm_core', 'mourn_tear', 'page_rain'].map(countOf),
    sent: JSON.stringify(sentFinale), chapter: pg.steleScreen.chapter === STELE_CHAPTERS.tide_waiting,
  };
  assert('P13 _tryPrimordialOffering 三证齐：风暴之核 / 哀潮之泪 / 雨潮残页 各 1 消耗 → 置换原初祭坛、候潮位记祭坛坐标、sendFinaleState({offered:true,坐标}) 上报（F3 候潮状态上服务器）、碑文浮现候潮章 tide_waiting',
    p13.block === PRIMORDIAL_ALTAR && p13.fp === JSON.stringify({ x: ox, y: oy, z: oz }) &&
    p13.left.every((n) => n === 0) && p13.sent === JSON.stringify([{ offered: true, x: ox, y: oy, z: oz }]) &&
    p13.chapter === true,
    JSON.stringify(p13));

  give('storm_core', 1); give('mourn_tear', 1); give('page_rain', 1);
  pg.steleScreen.hide();
  pg._tryPrimordialOffering({ x: ox, y: oy, z: oz });
  const p14 = { left: ['storm_core', 'mourn_tear', 'page_rain'].map(countOf), sent: sentFinale.length, chapter: pg.steleScreen.chapter === STELE_CHAPTERS.renewal };
  assert('P14 _tryPrimordialOffering 已候潮：候潮位已置时不再消耗材料、不重复上报，照旧浮现复潮章（finalePrimordial 只置一次）',
    p14.left.every((n) => n === 1) && p14.sent === 1 && p14.chapter === true, JSON.stringify(p14));
  pg.steleScreen.hide();

  // ── P15–P20 听潮门控三态（守望界碑右键）──
  pg._stopFinaleTide();
  pg.world.finaleDone = false;
  pg.world.finalePrimordial = null;
  const r15 = pg._tryListenTide({ x: tx, y: ty, z: tz });
  const p15 = { ret: r15, done: pg.world.finaleDone, tide: !!pg._finaleTide };
  assert('P15 _tryListenTide 门控 read（真实 structureManager 下无守望章）：返回 false（右键继续走读碑文分支）、不置 finaleDone、不开窗口',
    p15.ret === false && p15.done === false && p15.tide === false, JSON.stringify(p15));

  const smReal = pg.world.generator.structureManager;
  pg.world.generator.structureManager = { steleChapterAt: () => 'end_watch' };
  pg.world.finalePrimordial = null; pg.world.finaleDone = false;
  const r16 = pg._tryListenTide({ x: tx, y: ty, z: tz });
  assert('P16 门控 read（未候潮）：守望碑 ∧ offered=false → 返回 false 且不置位（不变量 6：既有阅读行为不回退）',
    r16 === false && pg.world.finaleDone === false && !pg._finaleTide, JSON.stringify({ r16, done: pg.world.finaleDone }));

  pg.world.finalePrimordial = { x: ox, y: oy, z: oz }; pg.world.finaleDone = true;
  const r17 = pg._tryListenTide({ x: tx, y: ty, z: tz });
  assert('P17 门控 read（已听完）：done=true 优先 → 返回 false（重复右键照旧读守望章），不重播演出',
    r17 === false && !pg._finaleTide, JSON.stringify({ r17, tide: !!pg._finaleTide }));

  pg.world.finaleDone = false;
  pg._startFinaleTide({ startTs: 777 });
  const r18 = pg._tryListenTide({ x: tx, y: ty, z: tz });
  const p18 = { ret: r18, done: pg.world.finaleDone, ts: pg._finaleTide && pg._finaleTide.startTs };
  pg._stopFinaleTide();
  assert('P18 门控 swallow（演出进行中）：返回 true 吞掉右键，且不重触发（窗口 startTs 原样）也不置 finaleDone',
    p18.ret === true && p18.done === false && p18.ts === 777, JSON.stringify(p18));

  pg.world.finaleDone = false;
  const r19 = pg._tryListenTide({ x: tx, y: ty, z: tz });
  const p19 = { ret: r19, done: pg.world.finaleDone, tide: pg._finaleTide, ritual: pg._finaleTide && pg._finaleTide.ritual };
  assert('P19 门控 trigger（单机）：候潮 ∧ 未听过 ∧ 空闲 → 返回 true（右键已被仪式消费），本地 finaleDone 置位并以 ritual=true 开 60s 窗口',
    p19.ret === true && p19.done === true && !!p19.tide && p19.ritual === true, JSON.stringify(p19));

  pg._stopFinaleTide();
  pg.world.finaleDone = false;
  sentFinale.length = 0;
  pg.networkMode = true;
  const r20 = pg._tryListenTide({ x: tx, y: ty, z: tz });
  pg.networkMode = false;
  const p20 = { ret: r20, done: pg.world.finaleDone, sent: JSON.stringify(sentFinale), tide: !!pg._finaleTide };
  assert('P20 门控 trigger（联机）：只上报 sendFinaleState({done:true}) 由广播统一驱动（含发起者），本地不置 finaleDone、不开窗口',
    p20.ret === true && p20.done === false && p20.sent === JSON.stringify([{ offered: undefined, done: true }]) && p20.tide === false,
    JSON.stringify(p20));
  pg.world.generator.structureManager = smReal;

  // ── P21–P25 演出窗口生命周期与纹章发放 ──
  pg._stopFinaleTide();
  pg._startFinaleTide({ startTs: 1234567, ritual: true });
  const w1 = pg._finaleTide;
  const tA = Date.now();
  pg._startFinaleTide();
  const tB = Date.now();
  const w2 = pg._finaleTide;
  assert('P21 _startFinaleTide：显式 startTs 原样采用（LAN 服务器时钟重排口）+ ritual/granted 初值；缺省取本地时钟（落在调用窗口内）且 ritual=false；窗口状态经 game._finaleTide 可读（命令面板调试口契约）',
    w1.startTs === 1234567 && w1.ritual === true && w1.granted === false &&
    w2.startTs >= tA && w2.startTs <= tB && w2.ritual === false && w2.granted === false && pg._finaleTide === w2,
    JSON.stringify({ w1: w1.startTs, w2: w2.startTs, tA, tB }));

  const emblem0 = countOf('primordial_emblem');
  pg.sky.finaleOverride = { sky: [0, 0, 0], strength: 1, fogPull: 0.5 };
  pg._startFinaleTide();
  pg._stopFinaleTide();
  const p22 = { tide: pg._finaleTide, over: pg.sky.finaleOverride, emblem: countOf('primordial_emblem') - emblem0 };
  assert('P22 _stopFinaleTide：窗口置空 + 清 Sky 演出覆盖（停写即回落，零还原动作）；非仪式窗口不发纹章',
    p22.tide === null && p22.over === null && p22.emblem === 0, JSON.stringify(p22));

  const banner = [];
  const realBanner = pg.hud.showFinaleBanner;
  pg.hud.showFinaleBanner = () => banner.push(1);
  chat.length = 0;
  pg._startFinaleTide({ ritual: true });
  pg._stopFinaleTide();
  const e1 = countOf('primordial_emblem') - emblem0;
  pg._stopFinaleTide();
  const e2 = countOf('primordial_emblem') - emblem0;
  pg.hud.showFinaleBanner = realBanner;
  assert('P23 仪式窗口收束：ritual 窗口停止时发放原初纹章（背包 +1、终局横幅触发、聊天文案「潮声落定。碑座上留着一枚纹章。」#bfeee8）；窗口已空后再 stop 不重复发放（granted/空窗口双保险）',
    e1 === 1 && e2 === 1 && banner.length === 1 && chat.length === 1 &&
    chat[0][0].includes('潮声落定') && chat[0][1] === '#bfeee8',
    JSON.stringify({ e1, e2, banner: banner.length, chat }));

  const slotsSave = pg.inventory.slots.map((s) => (s ? { ...s } : null));
  const fillBag = () => { for (let i = 0; i < pg.inventory.slots.length; i++) pg.inventory.slots[i] = { name: 'stone', count: 64, data: null }; };
  const ppos = pg.player.position;
  fillBag();
  const dropsBefore = pg.mobManager.droppedItems.length;
  sentDrops.length = 0;
  pg.networkMode = true;
  pg._grantPrimordialEmblem();
  pg.networkMode = false;
  const sd = sentDrops[sentDrops.length - 1];
  assert('P24 纹章发放·背包满·联机：走 sendDropSpawn(脚下 +1 格, primordial_emblem, 1) 进账本且不生成本地掉落实体',
    sentDrops.length === 1 && !!sd && sd.name === 'primordial_emblem' && sd.count === 1 &&
    sd.x === ppos.x && sd.y === ppos.y + 1 && sd.z === ppos.z &&
    pg.mobManager.droppedItems.length === dropsBefore,
    JSON.stringify({ sentDrops, drops: pg.mobManager.droppedItems.length - dropsBefore }));

  sentDrops.length = 0;
  pg._grantPrimordialEmblem();
  const drop = pg.mobManager.droppedItems[pg.mobManager.droppedItems.length - 1];
  assert('P25 纹章发放·背包满·单机：改走 mobManager.spawnDrop（落点 = 脚下 +1 格再抬 0.5、pickupDelay 0.5），联机发送口零调用',
    pg.mobManager.droppedItems.length === dropsBefore + 1 && sentDrops.length === 0 && !!drop &&
    drop.name === 'primordial_emblem' && drop.count === 1 && drop.pickupDelay === 0.5 &&
    Math.abs(drop.position.x - ppos.x) < 1e-9 && Math.abs(drop.position.y - (ppos.y + 1.5)) < 1e-9 && Math.abs(drop.position.z - ppos.z) < 1e-9,
    JSON.stringify({ n: pg.mobManager.droppedItems.length - dropsBefore, sent: sentDrops.length, drop: drop && { name: drop.name, y: drop.position.y, pick: drop.pickupDelay } }));
  for (let i = 0; i < slotsSave.length; i++) pg.inventory.slots[i] = slotsSave[i];
  pg.hotbar.update();

  // ── P26–P30 演出推进：早退 / 到期 / 未知维度 / 段写入 + 真实帧链路 ──
  pg._stopFinaleTide();
  const sentinel = { sky: [0, 0, 0], strength: 0.42, fogPull: 0 };
  pg.sky.finaleOverride = sentinel;
  pg._updateFinaleTide(1 / 60);
  assert('P26 _updateFinaleTide 无窗口：整段早退——Sky 覆盖哨兵原样留存（不写天色不拉雾不发粒子）',
    pg.sky.finaleOverride === sentinel, JSON.stringify(pg.sky.finaleOverride));

  pg._startFinaleTide({ startTs: Date.now() - (FINALE_TIDE_DURATION * 1000 + 1000) });
  pg._updateFinaleTide(1 / 60);
  const p27 = { tide: pg._finaleTide, over: pg.sky.finaleOverride };
  assert('P27 _updateFinaleTide 到期：t ≥ 60s 立即收束（窗口置空 + Sky 覆盖清除）',
    p27.tide === null && p27.over === null, JSON.stringify(p27));

  const dimReal = pg.world.dimension;
  pg.world.dimension = 'nowhere';
  pg.sky.finaleOverride = sentinel;
  pg._startFinaleTide({ startTs: Date.now() - 30000 });
  pg._updateFinaleTide(1 / 60);
  const p28 = { over: pg.sky.finaleOverride === sentinel, alive: !!pg._finaleTide };
  assert('P28 _updateFinaleTide 未知维度：无段配置直接跳过渲染（Sky 哨兵不动），窗口继续计时不被收束',
    p28.over === true && p28.alive === true, JSON.stringify(p28));
  pg._stopFinaleTide();
  pg.world.dimension = dimReal;
  pg.sky.finaleOverride = null;

  const segA = FINALE_TIDE_SEGMENTS.aether;
  const fog = pg.renderer.scene.fog;
  const fog0 = { near: fog.near, far: fog.far };
  const wA = Date.now();
  pg._startFinaleTide({ startTs: wA - 30000 });
  pg._updateFinaleTide(1 / 60);
  const wB = Date.now();
  const ov = pg.sky.finaleOverride;
  const kFog = ov ? 1 - ov.fogPull : 1;
  // 期望值按调用窗口 [30, 30+(tB-tA)/1000] 用同一组纯函数算紧：基数/相位被改动即越界
  const tHi = (wB - wA) / 1000 + 30;
  const sLo = finaleEnvelope(30) * (0.55 + 0.25 * finalePulse(30));
  const sHi = finaleEnvelope(tHi) * (0.55 + 0.25 * finalePulse(tHi));
  const fLo = segA.fogPull * (0.7 + 0.3 * finalePulse(30));
  const fHi = segA.fogPull * (0.7 + 0.3 * finalePulse(tHi));
  const p29 = {
    water: pg.player.inWater, tint: ov && JSON.stringify(ov.sky), strength: ov && ov.strength, fogPull: ov && ov.fogPull,
    near: fog.near, far: fog.far, near0: fog0.near, far0: fog0.far, k: kFog,
  };
  assert('P29 _updateFinaleTide 天域段（t≈30s 盛放期）：写入 Sky 覆盖 {sky=段色, strength=0.55+0.25·pulse, fogPull=0.25·(0.7+0.3·pulse)}（按同一组纯函数算到调用窗口内，紧界），并把雾按 k=1-fogPull 拉近（near·k / far·(1-(1-k)/2)）——每帧最后写入者语义',
    p29.water === false && !!ov && JSON.stringify(ov.sky) === JSON.stringify(segA.skyTint) &&
    ov.strength >= sLo - 1e-9 && ov.strength <= sHi + 1e-9 &&
    ov.fogPull >= fLo - 1e-9 && ov.fogPull <= fHi + 1e-9 &&
    Math.abs(fog.near - fog0.near * kFog) < 1e-9 && Math.abs(fog.far - fog0.far * (1 - (1 - kFog) * 0.5)) < 1e-9,
    JSON.stringify({ ...p29, sLo, sHi, fLo, fHi }));
  fog.near = fog0.near; fog.far = fog0.far;

  pg.sky.finaleOverride = null; // 清掉直调残留：只有 update() 的每帧推进能把它重新写回来
  const tideFrames = await step(pg, 3);
  const p30 = { bad: tideFrames.length, tint: pg.sky.finaleOverride && JSON.stringify(pg.sky.finaleOverride.sky), alive: !!pg._finaleTide };
  assert('P30 帧链路：窗口存活期间 update() 每帧推进演出（先清覆盖 → 三帧零异常后 Sky 覆盖被重新写入天域段色 + 窗口仍在）',
    tideFrames.length === 0 && p30.tint === JSON.stringify(segA.skyTint) && p30.alive === true, JSON.stringify(p30));
  pg._stopFinaleTide();

  // ── P31–P35 四段粒子发射（记录器 + Math.random 定值 0）──
  const realParticles = pg.particles;
  const P = { densityScale: 1, out: [], spawn(...a) { this.out.push(a); } };
  pg.particles = P;
  const rndSave = Math.random;
  Math.random = () => 0;
  const at = (i) => ({ x: P.out[i][0], y: P.out[i][1], z: P.out[i][2], vx: P.out[i][3], vy: P.out[i][4], vz: P.out[i][5], r: P.out[i][6], g: P.out[i][7], b: P.out[i][8], life: P.out[i][9], grav: P.out[i][10], drag: P.out[i][11] });
  const ppos2 = pg.player.position;
  const fp = pg.world.finalePrimordial;
  P.out.length = 0;
  pg._finaleParticleTick(FINALE_TIDE_SEGMENTS.aether, 1, 0.5, 2 / 90);
  const aetherP = [at(0), at(1)];
  assert('P31 _finaleParticleTick·天域「风涨」：包络 1 × rate 90 × dt=2/90 → 恰 2 粒（整数计数无随机加成）；候潮锚点在场时走原初祭坛涌泉分支——祭坛坐标 + 抖动带、速度 -0.6/rise·0.7/-0.6、寿命 life·0.8、重力 -1.6、阻尼 0.995',
    P.out.length === 2 && !!fp && aetherP.every((q) =>
      Math.abs(q.x - (fp.x + 0.5 - 1.2)) < 1e-9 && Math.abs(q.y - (fp.y + 1)) < 1e-9 && Math.abs(q.z - (fp.z + 0.5 - 1.2)) < 1e-9 &&
      Math.abs(q.vx + 0.6) < 1e-9 && Math.abs(q.vy - 2.2 * 0.7) < 1e-9 && Math.abs(q.vz + 0.6) < 1e-9 &&
      Math.abs(q.life - 2.8 * 0.8) < 1e-9 && q.grav === -1.6 && q.drag === 0.995),
    JSON.stringify({ n: P.out.length, aetherP, fp }));

  P.out.length = 0;
  pg._finaleParticleTick(FINALE_TIDE_SEGMENTS.nether, 1, 0.5, 2 / 80);
  const netherP = [at(0), at(1)];
  assert('P32 _finaleParticleTick·下界「熔岩潮涌」：rate 80 × dt=2/80 → 2 粒，全部走岩浆海面火花分支（y=31.6 固定高度、水平铺开 spread、阻尼 0.99、重力 +2.5 上喷）',
    P.out.length === 2 && netherP.every((q) =>
      Math.abs(q.x - (ppos2.x - 14)) < 1e-9 && Math.abs(q.y - 31.6) < 1e-9 && Math.abs(q.z - (ppos2.z - 14)) < 1e-9 &&
      Math.abs(q.vy - 5.5 * 0.6) < 1e-9 && Math.abs(q.life - 2.2 * 0.7) < 1e-9 && q.grav === 2.5 && q.drag === 0.99),
    JSON.stringify({ n: P.out.length, netherP, p: ppos2 }));

  const WATER = Reg.getId('water');
  const wx = Math.round(ppos2.x - 18), wz = Math.round(ppos2.z - 18);
  P.out.length = 0;
  pg._finaleParticleTick(FINALE_TIDE_SEGMENTS.overworld, 1, 0.5, 2 / 120);
  const dryCount = P.out.length;
  pg.world.setBlock(wx, 62, wz, WATER);
  P.out.length = 0;
  pg._finaleParticleTick(FINALE_TIDE_SEGMENTS.overworld, 1, 0.5, 2 / 120);
  const wetP = [at(0), at(1)];
  pg.world.setBlock(wx, 62, wz, 0);
  assert('P33 _finaleParticleTick·主世界「逆雨」：只在采样列 y=62 是水的格子上发射（y=63.8 贴水面倒落）——无水列 0 粒、有水列 2 粒（rate 120 × dt=2/120）',
    dryCount === 0 && P.out.length === 2 && wetP.every((q) =>
      Math.abs(q.x - (wx + 0.5)) < 1e-9 && Math.abs(q.y - 63.8) < 1e-9 && Math.abs(q.z - (wz + 0.5)) < 1e-9 &&
      Math.abs(q.vx + 0.3) < 1e-9 && Math.abs(q.vy - 4.5 * 0.7) < 1e-9 && q.drag === 0.998),
    JSON.stringify({ dry: dryCount, wet: P.out.length, wx, wz, wetP }));

  const ex = Math.round(ppos2.x + 8), ez = Math.round(ppos2.z);
  for (let y = 61; y <= 72; y++) pg.world.setBlock(ex, y, ez, 0);
  pg.world.setBlock(ex, 60, ez, Reg.getId('stone'));
  P.out.length = 0;
  pg._finaleParticleTick(FINALE_TIDE_SEGMENTS.end, 1, 0.5, 2 / 70);
  const endP = [at(0), at(1)];
  assert('P34 _finaleParticleTick·末地「潮声过岸」：环形采样（半径 8 + spread）向下找首个非空气格 → 在滩涂上方 sy+1.2 沿切线横掠（rise·0.3 微升、阻尼 0.998）；此刻无仪式窗口，不带龙影环',
    P.out.length === 2 && endP.every((q) =>
      Math.abs(q.x - (ex + 0.5)) < 1e-9 && Math.abs(q.y - 61.2) < 1e-9 && Math.abs(q.z - (ez + 0.5)) < 1e-9 &&
      Math.abs(q.vy - 0.4 * 0.3) < 1e-9 && Math.abs(q.life - 3.5 * 0.9) < 1e-9 && q.grav === 0.4 && q.drag === 0.998),
    JSON.stringify({ n: P.out.length, endP, ex, ez }));

  const dragonPos = pg.player.position.clone().set(ex + 40, 88, ez + 40);
  pg.mobManager.mobs.push({ typeName: 'dragon', position: dragonPos, dead: false });
  pg._startFinaleTide({ ritual: true });
  P.out.length = 0;
  pg._finaleParticleTick(FINALE_TIDE_SEGMENTS.end, 1, 0.5, 2 / 70);
  const ringP = [at(1), at(3)];
  const la0 = 0.5 * 1.1, la1 = 0.5 * 1.1 + 1.7;
  const expectRing = [la0, la1];
  assert('P35 听潮仪式附加·龙影低头：ritual 窗口 ∧ 包络 >0.25 时每粒追加一发紫黑垂落环（龙头位置 ±2.6 慢旋、vy=-1.4、颜色 0.42/0.30/0.58、寿命 1.8）',
    P.out.length === 4 && ringP.every((q, i) =>
      Math.abs(q.x - (dragonPos.x + Math.cos(expectRing[i]) * 2.6)) < 1e-9 &&
      Math.abs(q.y - (dragonPos.y - 1.2 - Math.sin(expectRing[i] * 2) * 0.9)) < 1e-9 &&
      Math.abs(q.z - (dragonPos.z + Math.sin(expectRing[i]) * 2.6)) < 1e-9 &&
      q.r === 0.42 && q.g === 0.3 && q.b === 0.58 && q.life === 1.8 && q.vy === -1.4),
    JSON.stringify({ n: P.out.length, ringP }));

  pg.mobManager.mobs.pop();
  P.out.length = 0;
  pg._finaleParticleTick(FINALE_TIDE_SEGMENTS.end, 0.2, 0.5, 2 / 14);
  assert('P36 龙影环门控：ritual 窗口在场但包络 p=0.2 ≤ 0.25（未到盛放期）→ 只发潮雾带 2 粒、不发龙影环',
    P.out.length === 2, 'n=' + P.out.length);
  pg._stopFinaleTide();
  Math.random = rndSave;
  pg.particles = realParticles;
}

const finaleGame = track((await createGame()).g);
const finaleNet = new NetworkManager(finaleGame);
finaleGame.net = finaleNet;
const doneInfo = { offered: true, x: 17, y: 82, z: -9, done: true };
finaleNet._handle({ t: MSG.WORLD_INFO, room: 'finished-room', seed: SEED, finale: doneInfo });
await finaleGame.start('creative', SEED, null, 0, false, true);
finaleGame.stop();
assert('B32-6 联机 WORLD_INFO 先于 start 到达仍恢复同房终局',
  finaleGame.running === false && finaleGame.world?.finaleDone === true &&
  JSON.stringify(finaleGame.world.finalePrimordial) === JSON.stringify({ x: 17, y: 82, z: -9 }));
finaleGame.returnToMenu(false);
assert('B32-6 返回菜单清除联机终局缓存', finaleGame.finaleInfo === null);
await finaleGame.start('creative', SEED + 1, null, 1, false, false);
finaleGame.stop();
assert('B32-6 新建单机未继承联机完成标记与祭坛坐标',
  !finaleGame.world.finaleDone && finaleGame.world.finalePrimordial === null);
SaveSystem.save(finaleGame, 6);
const cleanSave = SaveSystem.load(6);
assert('B32-6 新单机保存不持久化污染', cleanSave?.finaleDone === false && cleanSave?.finalePrimordial === null);
finaleGame.returnToMenu(false);
await finaleGame.start('creative', SEED + 1, cleanSave, 6, false, false);
finaleGame.stop();
assert('B32-6 未通关单机加载后仍未通关', !finaleGame.world.finaleDone && finaleGame.world.finalePrimordial === null);
finaleGame.world.finaleDone = true;
finaleGame.world.finalePrimordial = { x: 4, y: 75, z: 4 };
SaveSystem.save(finaleGame, 5);
const ownSave = SaveSystem.load(5);
finaleGame.returnToMenu(false);
await finaleGame.start('creative', SEED + 1, ownSave, 5, false, false);
finaleGame.stop();
assert('B32-6 已通关单机仍从自身存档恢复终局',
  finaleGame.world.finaleDone && JSON.stringify(finaleGame.world.finalePrimordial) === JSON.stringify({ x: 4, y: 75, z: 4 }));
finaleNet._handle({ t: MSG.WORLD_INFO, room: 'empty-room', seed: SEED + 2, restart: true });
await finaleGame.start('creative', SEED + 2, null, 0, false, true);
finaleGame.stop();
assert('B32-6 换房且消息缺终局字段时不沿用上一房间状态',
  !finaleGame.world.finaleDone && finaleGame.world.finalePrimordial === null);
const filledBox = new Array(27).fill(null);
filledBox[2] = { name: 'diamond', count: 2 };
filledBox[24] = { name: 'bread', count: 5 };
const otherBox = new Array(27).fill(null);
otherBox[2] = { name: 'stone', count: 1 };
finaleGame.inventory.add('shulker_box', 1, otherBox);
finaleNet.selfId = 7;
const pickMsgs = [];
finaleNet._send = (t, payload) => pickMsgs.push({ t, ...payload });
const px = finaleGame.player.position;
finaleGame.mobManager.spawnRemoteDrop(912, px.x, px.y, px.z, 'shulker_box', 1, null, 0, filledBox);
const pickupDrop = finaleGame.mobManager.droppedItems.find((d) => d.id === 912);
pickupDrop.pickupDelay = 0;
pickupDrop.velocity.set(0, 0, 0);
finaleGame.mobManager.onPickup = (name, count, data) => finaleGame.inventory.add(name, count, data);
finaleGame.mobManager.updateDroppedItems(0, finaleGame.player);
const pendingBox = finaleGame.mobManager._pendingPickup.get(912);
assert('B32-5 客户端拾取完整盒子时留档数量和内容',
  pendingBox?.count === 1 && JSON.stringify(pendingBox.data) === JSON.stringify(filledBox) &&
  pickMsgs.filter((m) => m.t === MSG.DROP_TAKEN && m.id === 912).length === 1);
finaleNet._emit('drop_deny', { id: 912 });
const boxesAfterDeny = finaleGame.inventory.slots.filter((s) => s?.name === 'shulker_box');
assert('B32-5 拒绝拾取只扣回目标盒子，保留原背包另一盒',
  boxesAfterDeny.length === 1 && JSON.stringify(boxesAfterDeny[0].data) === JSON.stringify(otherBox));
finaleNet._spawnDrop({ id: 912, x: px.x, y: px.y, z: px.z,
  name: 'shulker_box', count: 1, d: 'overworld', data: filledBox });
const respawnBox = finaleGame.mobManager.droppedItems.find((d) => d.id === 912);
assert('B32-5 拒绝补发后客户端实体内容逐槽完整',
  JSON.stringify(respawnBox?.data) === JSON.stringify(filledBox));
finaleGame.returnToMenu(false);

const bedGame = g;
const initialBuilder = bedGame.chunkBuilder;
const initialAtlas = initialBuilder.atlasTexture;
let initialBuilderDisposeCount = 0;
let initialAtlasDisposeCount = 0;
for (const material of [initialBuilder.solidMaterial, initialBuilder.waterMaterial, initialBuilder.lightMaterial]) {
  material.addEventListener('dispose', () => { initialBuilderDisposeCount++; });
}
initialAtlas.addEventListener('dispose', () => { initialAtlasDisposeCount++; });
await bedGame.start('survival', SEED + 31);
const bedPos = { x: 4, y: 120, z: 4, dimension: 'overworld' };
bedGame.world.setBlock(bedPos.x, bedPos.y, bedPos.z, BlockRegistry.getId('white_bed'));
bedGame.bedSpawn = { ...bedPos };
const switchSnapshot = bedGame._composeSwitchLoadData('nether', null, null);
assert('B32-7 换维快照保留独立床重生点及原维度',
  JSON.stringify(switchSnapshot.bedSpawn) === JSON.stringify(bedPos) && switchSnapshot.bedSpawn !== bedGame.bedSpawn);
await bedGame.switchDimension('nether');
assert('B32-7 切入下界后保留主世界床重生点',
  bedGame.world.dimension === 'nether' && JSON.stringify(bedGame.bedSpawn) === JSON.stringify(bedPos));
assert('B32-8 换维释放旧图集与三种 builder 材质各一次',
  initialAtlasDisposeCount === 1 && initialBuilderDisposeCount === 3,
  `atlas=${initialAtlasDisposeCount} materials=${initialBuilderDisposeCount}`);
SaveSystem.save(bedGame, 5);
const bedSave = SaveSystem.load(5);
assert('B32-7 下界存档包含原维度床重生点',
  JSON.stringify(bedSave?.bedSpawn) === JSON.stringify(bedPos));
await bedGame.start(bedSave.gamemode, bedSave.seed, bedSave, 5, bedSave.cheatsEnabled);
assert('B32-7 从下界存档加载后仍保留床重生点',
  JSON.stringify(bedGame.bedSpawn) === JSON.stringify(bedPos));
await bedGame.switchDimension('overworld');
bedGame.respawn();
assert('B32-7 回主世界死亡重生落在床边',
  bedGame.world.dimension === 'overworld' && bedGame.player.position.x === bedPos.x + 0.5 &&
  bedGame.player.position.y === bedPos.y + 1 && bedGame.player.position.z === bedPos.z + 0.5);
bedGame.world.setBlock(bedPos.x, bedPos.y, bedPos.z, 0);
bedGame.respawn();
assert('B32-7 拆床后重生点失效并清除床记录', bedGame.bedSpawn === null &&
  bedGame.player.position.x === bedGame.world.getSpawnPoint().x);
SaveSystem.deleteSave(5);
const legacyBedSave = { ...bedSave };
delete legacyBedSave.bedSpawn;
await bedGame.start(legacyBedSave.gamemode, legacyBedSave.seed, legacyBedSave, 5, legacyBedSave.cheatsEnabled);
assert('B32-7 缺 bedSpawn 的旧存档加载为 null', bedGame.bedSpawn === null);

const failedStartGame = track((await createGame()).g);
const originalBuildAtlas = SVGTextures.buildAtlas;
let failedStartWorld = null;
let failedStartErrors = [];
const savedConsoleError = console.error;
console.error = (...args) => { failedStartErrors.push(args.map(String).join(' ')); };
SVGTextures.buildAtlas = async () => {
  failedStartWorld = failedStartGame.world;
  throw new Error('injected atlas failure');
};
try {
  await failedStartGame.start('creative', SEED + 32);
} finally {
  SVGTextures.buildAtlas = originalBuildAtlas;
  console.error = savedConsoleError;
}
assert('B32-8 start 中途失败会释放世界、worker 与 mob manager',
  failedStartGame.world === null && failedStartGame.mobManager === null &&
  failedStartGame.chunkBuilder === null && failedStartGame.running === false &&
  failedStartWorld?.terrainWorker === null &&
  failedStartErrors.some((line) => line.includes('injected atlas failure')));

const cancelStartGame = track((await createGame()).g);
let atlasReadyResolve;
let releaseAtlasResolve;
const atlasReady = new Promise((resolve) => { atlasReadyResolve = resolve; });
const atlasGate = new Promise((resolve) => { releaseAtlasResolve = resolve; });
let canceledAtlasDisposeCount = 0;
SVGTextures.buildAtlas = async (...args) => {
  const result = await originalBuildAtlas(...args);
  result.atlasTexture.addEventListener('dispose', () => { canceledAtlasDisposeCount++; });
  atlasReadyResolve();
  await atlasGate;
  return result;
};
const pendingStart = cancelStartGame.start('creative', SEED + 33);
try {
  await atlasReady;
  cancelStartGame.returnToMenu(false);
  releaseAtlasResolve();
  await pendingStart;
} finally {
  releaseAtlasResolve();
  SVGTextures.buildAtlas = originalBuildAtlas;
}
assert('B32-8 退出期间完成的异步图集不会重新挂回世界',
  canceledAtlasDisposeCount === 1 && cancelStartGame.world === null &&
  cancelStartGame.atlasTexture === null && cancelStartGame.running === false,
  `atlasDispose=${canceledAtlasDisposeCount} world=${cancelStartGame.world} texture=${cancelStartGame.atlasTexture}`);

const resourceBuilder = bedGame.chunkBuilder;
const resourceAtlas = resourceBuilder.atlasTexture;
const sharedWater = resourceBuilder.waterTexture;
let resourceMaterialDisposals = 0;
let resourceAtlasDisposals = 0;
let sharedWaterDisposals = 0;
for (const material of [resourceBuilder.solidMaterial, resourceBuilder.waterMaterial, resourceBuilder.lightMaterial]) {
  material.addEventListener('dispose', () => { resourceMaterialDisposals++; });
}
resourceAtlas.addEventListener('dispose', () => { resourceAtlasDisposals++; });
sharedWater.addEventListener('dispose', () => { sharedWaterDisposals++; });
bedGame.returnToMenu(false);
bedGame._disposeWorld();
const cachedWater = await SVGTextures.buildRepeatTexture(bedGame.blockSvgMap.water, 'water');
assert('B32-8 重复清理只释放 builder 材质和世界图集一次，水纹理缓存仍可复用',
  resourceMaterialDisposals === 3 && resourceAtlasDisposals === 1 && sharedWaterDisposals === 0 &&
  cachedWater === sharedWater && bedGame.chunkBuilder === null && bedGame.atlasTexture === null,
  `materials=${resourceMaterialDisposals} atlas=${resourceAtlasDisposals} water=${sharedWaterDisposals}`);

// ── R1 loop 异常续链（Build 65 审查修复）─────────────────────────────────
{
  const loopGame = track((await createGame()).g);
  const renderer = loopGame.renderer;
  const hadOwnRender = Object.prototype.hasOwnProperty.call(renderer, 'render');
  const origRender = renderer.render;
  const hadOwnReset = Object.prototype.hasOwnProperty.call(renderer, 'resetStats');
  const origReset = renderer.resetStats;
  let renders = 0;
  renderer.resetStats = () => {};
  renderer.render = () => { renders++; throw new Error('R1 loop boom'); };
  const scheduled = [];
  const origRAF = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (cb) => { scheduled.push(cb); return scheduled.length; };
  loopGame.running = true;
  loopGame._loopToken = 77;
  loopGame.lastTime = performance.now();
  loopGame.paused = true;
  let caught = null;
  try { loopGame.loop(); } catch (e) { caught = e; }
  assert('R1-1 loop 单帧异常仍续链 rAF（不会永久冻结整局）',
    !!caught && caught.message === 'R1 loop boom' && renders === 1 && scheduled.length === 1,
    `caught=${caught && caught.message} renders=${renders} scheduled=${scheduled.length}`);
  renderer.render = () => { renders++; };
  if (scheduled[0]) scheduled[0]();
  assert('R1-2 续链回调可继续驱动下一帧',
    renders === 2 && scheduled.length === 2,
    `renders=${renders} scheduled=${scheduled.length}`);
  globalThis.requestAnimationFrame = origRAF;
  loopGame.running = false;
  if (hadOwnRender) renderer.render = origRender; else delete renderer.render;
  if (hadOwnReset) renderer.resetStats = origReset; else delete renderer.resetStats;
  shutdown(loopGame);
}

// ── R1 新世界 Player 状态复位（Build 65 审查修复）─────────────────────────
{
  const resetGame = track((await createGame()).g);
  await resetGame.start('survival', SEED, null, 1, false);
  const p = resetGame.player;
  p.health = 0; p.food = 0; p.saturation = 0; p.exhaustion = 9;
  p.xp = 12; p.xpLevel = 3; p.armor = 17;
  p.onFire = 2; p.airTicks = 0; p.drownTimer = 0.2;
  p.echo = 5; p.velocity.set(3, 4, 5); p.knockback.set(1, 2, 3);
  p.yaw = 1.1; p.pitch = -0.4;
  p.applyEffect('speed', 2, 30);
  p.setSneaking(true); p.eyeHeight = 1.27;
  p.inWater = true; p.viewMode = 2; p.gliding = true;
  p.invulnerable = 0.4; p.slowFall = 3; p.slowFallVy = 2;
  await resetGame.start('survival', SEED, null, 1, false);
  const q = resetGame.player;
  // start() 末尾会同步跑一帧 loop：体力消耗/重力速度可能有极小漂移，这里只钉“已复位”的语义
  const resetOk = q.health === 20 && q.food === 20 && q.saturation === 5 && q.exhaustion < 0.01 &&
    q.xp === 0 && q.xpLevel === 0 && q.armor === 0 && q.onFire === 0 && q.airTicks === 300 &&
    q.drownTimer === 1 && q.echo === 0 && q.velocity.x === 0 && q.velocity.z === 0 &&
    Math.abs(q.velocity.y) < 0.05 && q.knockback.length() === 0 &&
    q.yaw === 0 && q.pitch === 0 && q.effects.size === 0 && q.sneaking === false &&
    q.eyeHeight === 1.62 && q.height === 1.8 && q.inWater === false && q.viewMode === 0 &&
    q.gliding === false && q.invulnerable === 0 && q.slowFall === 0 && q.slowFallVy === 0 &&
    q.flying === false;
  assert('R1-3 新世界 start 重置全部共享 Player 运行时状态（死亡后不再 0 血开局）',
    resetOk && resetGame.running === true,
    JSON.stringify({ health: q.health, food: q.food, xp: q.xp, armor: q.armor, effects: q.effects.size,
      sneak: q.sneaking, eye: q.eyeHeight, height: q.height, view: q.viewMode, echo: q.echo,
      vel: q.velocity.toArray(), ex: q.exhaustion, kb: q.knockback.length(), yaw: q.yaw, pitch: q.pitch,
      gliding: q.gliding, inv: q.invulnerable, flying: q.flying, running: resetGame.running }));
  await resetGame.start('survival', SEED, {
    version: 2, seed: SEED, gamemode: 'survival', dimension: 'overworld', dimensionSpawn: true,
    cheatsEnabled: false,
    player: { yaw: 0.6, pitch: -0.2, health: 7, food: 4, saturation: 2, exhaustion: 1.5,
      xp: 3, xpLevel: 1, onFire: 0, airTicks: 300, echo: 2 },
  }, 1, false);
  const r = resetGame.player;
  const spawn = resetGame.world ? resetGame.world.getSpawnPoint() : { x: NaN };
  assert('R1-4 dimensionSpawn 读档仍恢复 player 字段且落到维度出生点',
    resetGame.running === true && r.health === 7 && r.food === 4 && r.saturation === 2 &&
    Math.abs(r.exhaustion - 1.5) < 0.01 && r.xp === 3 && r.xpLevel === 1 && r.echo === 2 &&
    Math.abs(r.yaw - 0.6) < 1e-9 && Math.abs(r.pitch + 0.2) < 1e-9 &&
    r.position.x === spawn.x,
    JSON.stringify({ health: r.health, food: r.food, saturation: r.saturation, ex: r.exhaustion, xp: r.xp, echo: r.echo, yaw: r.yaw,
      pitch: r.pitch, x: r.position.x, spawn: spawn.x, running: resetGame.running }));
  shutdown(resetGame);
}
// ── R5 并发 start / 网络监听生命周期（Build 65 审查修复）─────────────────
{
  const raceGame = track((await createGame()).g);
  const p1 = raceGame.start('creative', SEED + 40, null, 1, false);
  const p2 = raceGame.start('creative', SEED + 41, null, 2, false);
  const [r1, r2] = await Promise.all([p1, p2]);
  assert('R5-1 并发 start 只让最后一次落地（过期 start 返回 false）',
    r1 === false && r2 === true && raceGame.running === true && raceGame.currentSlot === 2 &&
    raceGame.world?.seed === SEED + 41,
    JSON.stringify({ r1, r2, running: raceGame.running, slot: raceGame.currentSlot, seed: raceGame.world?.seed }));
  shutdown(raceGame);
}
{
  const netGame = track((await createGame()).g);
  const net = new NetworkManager(netGame);
  netGame.net = net;
  const started1 = await netGame.start('creative', SEED + 42, null, 0, false, true, {});
  const chatBefore = net._handlers.get('chat')?.size || 0;
  const started2 = await netGame.start('creative', SEED + 42, null, 0, false, true, {});
  const chatSet = net._handlers.get('chat');
  assert('R5-2 网络监听器重开局不累积（_disposeWorld 解绑旧登记）',
    started1 === true && started2 === true && chatBefore === 1 && chatSet?.size === 1,
    JSON.stringify({ started1, started2, chatBefore, chatAfter: chatSet?.size }));
  netGame.returnToMenu(false);
  assert('R5-3 回主菜单后 Game 注册的网络监听全部解绑',
    !net._handlers.has('chat') && !net._handlers.has('drop_deny') &&
    !net._handlers.has('system') && !net._handlers.has('attacked'),
    JSON.stringify([...net._handlers.keys()]));
  shutdown(netGame);
}
for (const x of games) shutdown(x);
finish('game-behavior');
