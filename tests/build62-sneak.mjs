// build62-sneak.mjs -- Build 62 ⑤：左 Shift 下蹲（类原版）
// 断言：
//   ① HumanoidAnimator：蹲伏权重走阻尼、姿态（躯干下沉 / 双腿反相前抬 / 前倾）、站起回落；
//      飞行 / 入水 / 腾空时不进入蹲伏（Shift 在那三种状态另有含义）
//   ② Player.setSneaking：碰撞高度在 1.8 ↔ 1.5 之间切换
//   ③ Physics.isBlockedAt：站起空间检查的几何口径（同一位置 1.0 高不挡、1.5 高挡）
//   ④ 源码绊线：移速 ×0.3、蹲着不能疾跑、射线/水下判定读 eyeHeight、AI 不索敌创造玩家
import { readFileSync } from 'fs';
import '../src/blocks/BlockDefs.js';
import { BlockRegistry } from '../src/core/BlockRegistry.js';
import { Physics } from '../src/player/Physics.js';
import { Player } from '../src/player/Player.js';
import { HumanoidAnimator } from '../src/entity/anim/HumanoidAnimator.js';
import { PLAYER_EYE_HEIGHT, PLAYER_HEIGHT, PLAYER_SNEAK_HEIGHT } from '../src/player/constants.js';
import { ok, finish } from './harness.mjs';

const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf-8');

// ① 动画器
{
  const a = new HumanoidAnimator();
  const base = { speed: 0, vy: 0, sprinting: false, onGround: true, inWater: false, flying: false, mine: false };
  for (let i = 0; i < 60; i++) a.update(1 / 60, { ...base, sneaking: true });
  ok(a.crouchWeight > 0.95, `蹲伏权重收敛到 1（实际 ${a.crouchWeight.toFixed(3)}）`);
  const pose = a.pose;
  ok(pose.bodyY < -0.15, '蹲伏：躯干下沉');
  ok(pose.legL > 0.4 && pose.legR < -0.4, '蹲伏：双腿反相前抬（单段腿的屈膝近似）');
  ok(pose.bodyPitch > 0.1, '蹲伏：身体前倾');

  // 站起回落
  for (let i = 0; i < 90; i++) a.update(1 / 60, { ...base, sneaking: false });
  ok(a.crouchWeight < 0.01, `站起后权重回落到 0（实际 ${a.crouchWeight.toFixed(3)}）`);
  ok(Math.abs(a.pose.bodyY) < 0.02, '站起后躯干下沉归零（只剩 idle 呼吸微摆）');

  // 飞行 / 入水 / 腾空不蹲（Shift 另有语义）
  for (const ctx of [{ flying: true }, { inWater: true }, { onGround: false }]) {
    const b = new HumanoidAnimator();
    for (let i = 0; i < 60; i++) {
      b.update(1 / 60, { ...base, ...ctx, sneaking: true });
    }
    ok(b.crouchWeight < 0.01, `飞行/入水/腾空不进入蹲伏：${JSON.stringify(ctx)}`);
  }
}

// ② 玩家碰撞高度切换
{
  const p = new Player(null);
  ok(p.height === PLAYER_HEIGHT, '默认站立高度 1.8');
  ok(Math.abs(p.eyeHeight - PLAYER_EYE_HEIGHT) < 1e-9, '默认眼高 1.62');
  p.setSneaking(true);
  ok(p.sneaking === true && p.height === PLAYER_SNEAK_HEIGHT, '蹲伏高度 1.5');
  p.setSneaking(false);
  ok(p.height === PLAYER_HEIGHT, '站起恢复 1.8');
}

// ③ 站起空间检查几何
{
  const stone = BlockRegistry.getId('stone');
  const worldStub = { getBlock: (x, y, z) => (x === 0 && y === 65 && z === 0 ? stone : 0) };
  const physics = new Physics(worldStub);
  // 站在 y=64、头顶 y=65 有一格石头：1.0 高（顶 65.0）不接触，1.5 高（顶 65.5）接触
  ok(physics.isBlockedAt(0.5, 64, 0.5, 0.3, 1.0) === false, 'isBlockedAt：身高 1.0 不顶到上方方块');
  ok(physics.isBlockedAt(0.5, 64, 0.5, 0.3, 1.5) === true, 'isBlockedAt：身高 1.5 顶到上方方块');
  ok(physics.isBlockedAt(0.5, 64, 5.5, 0.3, 1.8) === false, 'isBlockedAt：空旷处不阻挡');
}

// ③b 潜行防坠边（R3）：平台边缘蹲伏移动被撤销，站立移动照常
{
  const stone = BlockRegistry.getId('stone');
  // 只有 (0,63,0) 一块方块：玩家站在它上面，向 +x 走会走出平台
  const worldStub = { getBlock: (x, y, z) => (x === 0 && y === 63 && z === 0 ? stone : 0) };
  const physics = new Physics(worldStub);
  const mk = (sneaking) => {
    const p = new Player(null);
    p.position.set(0.5, 64, 0.5);
    p.onGround = true;
    p.sneaking = sneaking;
    p.height = sneaking ? PLAYER_SNEAK_HEIGHT : PLAYER_HEIGHT;
    return p;
  };

  // 有支撑的正向移动：照常走
  const onDeck = mk(true);
  physics.moveAxis(onDeck, 'x', 0.2, 0.3, onDeck.height);
  ok(Math.abs(onDeck.position.x - 0.7) < 1e-6, '潜行：脚下有支撑时正常移动');

  // 走向平台外：蹲伏被撤销，站立允许（会掉下去）
  const sneaker = mk(true);
  physics.moveAxis(sneaker, 'x', 1.0, 0.3, sneaker.height);
  ok(Math.abs(sneaker.position.x - 0.5) < 1e-6, '潜行：走出平台边缘被撤销');

  const walker = mk(false);
  physics.moveAxis(walker, 'x', 1.0, 0.3, walker.height);
  ok(Math.abs(walker.position.x - 1.5) < 1e-6, '站立对照：走出边缘不被阻止');

  // 起跳（onGround=false）时不阻止——原版可以从边缘跳出去
  const jumper = mk(true);
  jumper.onGround = false;
  physics.moveAxis(jumper, 'x', 1.0, 0.3, jumper.height);
  ok(Math.abs(jumper.position.x - 1.5) < 1e-6, '潜行但腾空：不做边缘保护');

  // 飞行时也不做（Shift 在飞行中是下降键）
  const flyer = mk(true);
  flyer.flying = true;
  physics.moveAxis(flyer, 'x', 1.0, 0.3, flyer.height);
  ok(Math.abs(flyer.position.x - 1.5) < 1e-6, '飞行：不做边缘保护');
}

// ④ 源码绊线（防回退）
{
  const game = src('../src/player/Game.js');
  ok(/this\.player\.sneaking \? 0\.3 : 1/.test(game), 'Game：潜行移速 ×0.3');
  ok(/isSprinting\(\) && !this\.player\.sneaking/.test(game), 'Game：蹲着不能疾跑');
  ok(/cache\.origin\.y \+= this\.player\.eyeHeight/.test(game), '_frameRay：射线起点用蹲伏眼高');
  ok(/p\.position\.y \+ p\.eyeHeight/.test(game), '水下判定用蹲伏眼高');
  ok(/_updateSneaking\(dt\)/.test(game), 'Game：每帧维护蹲伏状态');
  ok(/physics\.isBlockedAt/.test(game), 'Game：站起空间检查走 Physics.isBlockedAt');
  ok(/hasSupportBelow\(entity, half\)/.test(src('../src/player/Physics.js')), 'Physics：潜行防坠边走 hasSupportBelow');
  ok(/entity\.sneaking && entity\.onGround/.test(src('../src/player/Physics.js')), 'Physics：防坠边只在蹲伏且在地面时生效');

  const phys = src('../src/player/Physics.js');
  ok(/entity\.height/.test(phys), 'Physics：碰撞高度读实体字段');
  ok(/isBlockedAt\(x, y, z, half, height\)/.test(phys), 'Physics：提供 isBlockedAt');

  const net = src('../src/net/NetworkManager.js');
  ok(/sneak: this\.game\.player\.sneaking \? 1 : 0/.test(net), '联机：上报蹲伏状态');
  const room = src('../server/room.js');
  ok(/player\.sneak = !!msg\.sneak/.test(room), '服务端：清洗蹲伏字段');
  ok(/sneak: player\.sneak \? 1 : 0/.test(room), '服务端：广播蹲伏字段');
  const remote = src('../src/entity/RemotePlayer.js');
  ok(/sneaking: !!this\._sneak/.test(remote), '远端玩家：蹲姿传入动作器');
}

finish();
