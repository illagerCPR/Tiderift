// build62-mob-target.mjs -- Build 62 ①：创造/旁观玩家不再是索敌目标
// 断言：
//   ① 通用敌对 AI：已 chase 玩家的怪，玩家切创造后当场释放目标（target/aiState/aggro/fuse 全清）
//   ② 普通生存玩家仍会被索敌（对照，防止把索敌整个关掉）
//   ③ MobManager.clearHostileTargets：模式切换回调用的即时清理（含苦力怕引信）
//   ④ Boss：末影龙在创造玩家下不进俯冲/不咬；凋灵与巨像不齐射
// 纯 node 直跑：真实 Mob 实例 + 桩物理/天空/管理器，不依赖服务器与浏览器。
import * as THREE from 'three';
import '../src/blocks/BlockDefs.js';
import { Mob } from '../src/entity/Mob.js';
import { MobManager } from '../src/entity/MobManager.js';
import { World } from '../src/core/World.js';
import { ok, finish } from './harness.mjs';

const world = new World(7, 'overworld');
const physics = { collide() {} };
const sky = { isDay: () => false, isNight: () => true };
// 敌对 AI 会向管理器查村庄目标（僵尸/骷髅猎村民）——桩返回 null 即"村里没人"
const emptyMgr = { findNearestMob: () => null };

function mkPlayer({ creative = false, spectator = false, x = 8, y = 64, z = 0 } = {}) {
  const hurts = [];
  return {
    hurts,
    position: new THREE.Vector3(x, y, z),
    velocity: new THREE.Vector3(),
    dead: false,
    creative,
    spectator,
    onFire: 0,
    hurt(amount) { hurts.push(amount); return !(creative || spectator); },
    applyWither() {},
  };
}

function mkMob(typeName, x = 0, y = 64, z = 0) {
  const mob = new Mob(typeName, world);
  mob.position.set(x, y, z);
  mob.mesh = null;
  return mob;
}

// ① 已 chase 的怪：玩家切创造 → 当场释放
{
  const player = mkPlayer({ creative: true });
  const mob = mkMob('zombie');
  mob.target = player;
  mob.aiState = 'chase';
  mob.aggro = true;
  mob.aggroTimer = 5;
  mob.update(0.016, player, sky, physics, emptyMgr);
  ok(mob.target === null, '创造玩家：旧目标被释放');
  ok(mob.aiState === 'idle', '创造玩家：AI 回到 idle');
  ok(mob.aggro === false, '创造玩家：激怒状态一并清除');
}

// ①b 苦力怕：引信一并掐掉（防切创造后照旧拆地形）
{
  const player = mkPlayer({ creative: true });
  const mob = mkMob('creeper');
  mob.target = player;
  mob.aiState = 'chase';
  mob.fuseTimer = 1.4;
  mob.update(0.016, player, sky, physics, emptyMgr);
  ok(mob.fuseTimer === 0, '创造玩家：苦力怕引信归零');
}

// ② 对照：生存玩家仍会被索敌并追击
{
  const player = mkPlayer({ creative: false });
  const mob = mkMob('zombie');
  mob.update(0.016, player, sky, physics, emptyMgr);
  ok(mob.target === player, '生存玩家：仍被索敌');
  ok(mob.aiState === 'chase', '生存玩家：进入 chase');
}

// ②b 旁观玩家同样不成为目标
{
  const player = mkPlayer({ spectator: true });
  const mob = mkMob('skeleton');
  mob.target = player;
  mob.aiState = 'chase';
  mob.update(0.016, player, sky, physics, emptyMgr);
  ok(mob.target === null, '旁观玩家：旧目标被释放');
}

// ③ MobManager.clearHostileTargets：同帧清理（不依赖下一次 AI 选敌）
{
  const player = mkPlayer({ creative: true });
  const z = mkMob('zombie');
  const c = mkMob('creeper');
  const other = mkPlayer({ creative: false, x: 9 });
  z.target = player; z.aiState = 'chase';
  c.target = player; c.aiState = 'chase'; c.fuseTimer = 1.2;
  const keep = mkMob('zombie', 5, 64, 5);
  keep.target = other; keep.aiState = 'chase';

  const mgr = Object.create(MobManager.prototype);
  mgr.mobs = [z, c, keep];
  mgr.clearHostileTargets(player);
  ok(z.target === null && z.aiState === 'idle', 'clearHostileTargets：僵尸目标清空');
  ok(c.fuseTimer === 0, 'clearHostileTargets：苦力怕引信清空');
  ok(keep.target === other, 'clearHostileTargets：不影响其他目标');
}

// ④ Boss：创造玩家下不进俯冲 / 不齐射
{
  // 末影龙：盘旋状态保持，且不咬人
  const player = mkPlayer({ creative: true, x: 6, y: 88, z: 0 });
  const dragon = mkMob('dragon', 0, 88, 0);
  dragon.dragonTimer = 0;      // 正常会立刻触发俯冲
  dragon.attackCooldown = 0;
  dragon.update(0.016, player, sky, physics, emptyMgr);
  ok(dragon.dragonState === 'circle', '末影龙：创造玩家下保持盘旋（不俯冲）');
  ok(player.hurts.length === 0, '末影龙：不对创造玩家结算伤害');

  // 凋灵：创造玩家下原地悬停、不齐射
  let witherShots = 0;
  const mgr = { findNearestMob: () => null, onWitherShoot: () => { witherShots++; } };
  const wither = mkMob('wither', 0, 80, 0);
  wither.witherState = 'hover';
  wither.witherShootTimer = 0;
  wither.attackCooldown = 0;
  const p2 = mkPlayer({ creative: true, x: 3, y: 80, z: 0 });
  wither.update(0.016, p2, sky, physics, mgr);
  ok(witherShots === 0, '凋灵：创造玩家下不齐射');
  ok(p2.hurts.length === 0, '凋灵：不对创造玩家结算伤害');

  // 守誓巨像：创造玩家下不齐射
  let colossusShots = 0;
  const mgr2 = { findNearestMob: () => null, onColossusShoot: () => { colossusShots++; }, onColossusSlam: () => {} };
  const colossus = mkMob('storm_colossus', 0, 80, 0);
  colossus.colossusState = 'storm';
  colossus.colossusShootTimer = 0;
  colossus.colossusDiveTimer = 0;
  const p3 = mkPlayer({ creative: true, x: 5, y: 80, z: 0 });
  colossus.update(0.016, p3, sky, physics, mgr2);
  ok(colossusShots === 0, '守誓巨像：创造玩家下不齐射');
}

// ⑤ 行为对照：生存玩家下 Boss 仍会攻击（防止把 Boss 也整体冻死）
{
  const player = mkPlayer({ creative: false, x: 1, y: 88, z: 0 });
  const dragon = mkMob('dragon', 0, 88, 0);
  dragon.attackCooldown = 0;
  dragon.update(0.016, player, sky, physics, emptyMgr);
  ok(player.hurts.length > 0 || dragon.target !== null || dragon.dragonState === 'dive',
    '生存玩家：末影龙保持攻击性（未整体冻结）');
}

finish();
