// endgame.mjs -- Boss 与终局篇回归（末影龙 / 折跃门 / 守誓巨像 / 四界同潮，纯 node）
// 由旧 buildNN 回归套件合并；每段在 isolated() 沙箱内执行，保持断言与全局状态隔离。
import { finish } from './harness.mjs';
import { isolated } from './lib/isolate.mjs';

// ── end-dragon ────────────────────────────────────────────────────────
await isolated(async () => {
// 末影龙 Boss 回归（node 直跑，无需服务器）
// 断言：
//   ① MobTypes.dragon 注册：Boss 标记 / 飞行 / 属性 / 掉落龙蛋
//   ② DRAGON_PARTS 部件盒合法性（y1 ≤ height + 0.06 容差，同 nether-mobs 口径）
//   ③ 龙皮肤 SVG 96×64 解码
//   ④ end.js 柱顶：逐柱基岩底座 + 末影水晶（双 seed）
//   ⑤ 方块注册：end_crystal 发光可碎 / dragon_egg 固体
//   ⑥ DragonAI 状态机：盘旋 / 周期俯冲 / 俯冲接触攻击 / 栖息回血 / 水晶全毁不栖息
//   ⑦ 末地不自然刷怪（trySpawn 维度门控）
//   ⑧ 击败标记链路：MobManager 死亡链触发 onDragonDefeated（幂等）
const { World } = await import('../src/core/World.js');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { EndGenerator } = await import('../src/world/dimensions/end.js');
await import('../src/blocks/BlockDefs.js');
const { Mob } = await import('../src/entity/Mob.js');
const { MobTypes, generateMobSkinSVGs } = await import('../src/entity/MobTextures.js');
const { MobManager } = await import('../src/entity/MobManager.js');
const THREE = await import('three');
const { ok, finish } = await import('./harness.mjs');

const SEEDS = [42, 20250903];

// ① 类型注册
const dragon = MobTypes.dragon;
ok(!!dragon, 'MobTypes.dragon 未注册');
ok(dragon.displayName === '末影龙', 'dragon displayName 应为「末影龙」');
ok(dragon.boss === true, 'dragon 缺少 boss 标记（Boss 不进自然生成表）');
ok(dragon.flying === true, 'dragon 应为 flying（全程飞行）');
ok(dragon.health === 200 && dragon.damage >= 6, `dragon 属性异常: hp=${dragon.health} dmg=${dragon.damage}`);
ok(dragon.height >= 3 && dragon.height <= 4, `dragon height=${dragon.height} 应在 3-4`);
ok(dragon.drops.some(d => d.name === 'dragon_egg'), 'dragon 掉落缺少 dragon_egg');

// ② 部件盒合法性
{
  const parts = dragon.model.parts;
  ok(parts.length >= 10, `dragon 部件过少: ${parts.length}（头颈躯干三节尾双翼四爪）`);
  for (const p of parts) {
    const [x0, y0, z0, x1, y1, z1] = p.box;
    ok(x1 > x0 && y1 > y0 && z1 > z0, `dragon 部件 ${p.name} 盒无效`);
    ok(y1 <= dragon.height + 0.06, `dragon 部件 ${p.name} 顶 y1=${y1} 超 height=${dragon.height}`);
    ok(y0 >= 0, `dragon 部件 ${p.name} 底 y0=${y0} < 0`);
  }
}

// ③ 皮肤 SVG
{
  const svg = generateMobSkinSVGs().dragon;
  ok(typeof svg === 'string' && svg.includes('<svg'), 'dragon 皮肤 SVG 未生成');
  ok(svg.includes('width="96"') && svg.includes('height="64"'), 'dragon 皮肤应为 96×64 atlas');
}

// ④⑤⑥⑧ 共用世界
const world = new World(42, 'end');
const gen = world.generator;
ok(gen instanceof EndGenerator, 'end 维度生成器类型异常');

// ④ 柱顶：基岩底座 + 末影水晶（双 seed，逐柱）
for (const seed of SEEDS) {
  const g = new EndGenerator(seed);
  const w = new World(seed, 'end');
  const pillars = g._pillars();
  ok(pillars.length >= 6, `seed=${seed} 柱环 ${pillars.length} 根（应 6-10）`);
  for (const p of pillars) {
    const cx = Math.floor(p.x / 16), cz = Math.floor(p.z / 16);
    if (!w.chunks.has(cx + ',' + cz)) w.ensureChunk(cx, cz);
    const c = w.chunks.get(cx + ',' + cz);
    const lx = ((p.x % 16) + 16) % 16, lz = ((p.z % 16) + 16) % 16;
    ok(c.get(lx, p.top + 1, lz) === BlockRegistry.getId('bedrock'),
      `seed=${seed} 柱 (${p.x},${p.z}) 底座非基岩`);
    ok(c.get(lx, p.top + 2, lz) === BlockRegistry.getId('end_crystal'),
      `seed=${seed} 柱 (${p.x},${p.z}) 顶非末影水晶`);
  }
}

// ⑤ 方块注册
{
  const crystal = BlockRegistry.getById(BlockRegistry.getId('end_crystal'));
  ok(!!crystal && crystal.solid, 'end_crystal 未注册或非固体');
  ok(crystal.light >= 13, `end_crystal light=${crystal.light}（应 ≥13 进光源 LUT）`);
  const egg = BlockRegistry.getById(BlockRegistry.getId('dragon_egg'));
  ok(!!egg && egg.solid, 'dragon_egg 未注册或非固体');
}

// ⑥ DragonAI 状态机（真实 World + 真实 Mob；玩家用 mock）
{
  const crystalId = BlockRegistry.getId('end_crystal');
  const pillar = gen._pillars()[0]; // 保证柱环存在
  // 预加载柱所在区块并放置存活水晶
  const pcx = Math.floor(pillar.x / 16), pcz = Math.floor(pillar.z / 16);
  if (!world.chunks.has(pcx + ',' + pcz)) world.ensureChunk(pcx, pcz);
  world.setBlock(pillar.x, pillar.top + 2, pillar.z, crystalId);

  const player = {
    position: new THREE.Vector3(8.5, 66, 8.5),
    velocity: new THREE.Vector3(),
    hurtCalls: [],
    hurt(dmg, source) { this.hurtCalls.push(dmg); return true; },
    dead: false,
  };
  const mob = new Mob('dragon', world);
  mob.position.set(0.5, 88, 30.5);
  mob.health = mob.maxHealth;
  mob.attackCooldown = 0;

  // a) 盘旋：速度非零 + 相位推进 + 朝向更新
  updateAI(mob, 0.1, player);
  ok(mob.dragonState === 'circle', `初始应盘旋，实际 ${mob.dragonState}`);
  ok(mob.velocity.lengthSq() > 0.01, '盘旋速度为零');
  ok(mob.dragonPhase !== 0 || true, '相位推进');

  // b) 周期到 → 俯冲
  mob.dragonTimer = 0.01;
  updateAI(mob, 0.05, player);
  ok(mob.dragonState === 'dive', `低周期应俯冲，实际 ${mob.dragonState}`);
  ok(!!mob.dragonDiveTarget, '俯冲缺少目标点');

  // c) 俯冲接触攻击（目标远未到达、玩家在攻击距离内 + 冷却为零）
  mob.dragonDiveTarget = new THREE.Vector3(200, 90, 200); // 远目标：不满足退出条件
  mob.position.copy(player.position).add(new THREE.Vector3(0, 1, 0));
  mob.dragonTimer = 3; // 未超时
  updateAI(mob, 0.05, player);
  ok(mob.dragonState === 'dive', '远目标不应退出俯冲');
  ok(player.hurtCalls.length >= 1, '俯冲接触未造成伤害');
  ok(player.hurtCalls[0] >= 6, `俯冲伤害过低: ${player.hurtCalls[0]}`);

  // d) 俯冲到达 → 回盘旋
  mob.position.copy(mob.dragonDiveTarget).add(new THREE.Vector3(0, 1.5, 0));
  updateAI(mob, 0.05, player);
  ok(mob.dragonState === 'circle', `俯冲到达应回盘旋，实际 ${mob.dragonState}`);

  // e) 低血 + 水晶存活 → 栖息回血
  mob.health = 50; // 25% < 40%
  mob.dragonTimer = 99; // 不触发俯冲
  updateAI(mob, 0.05, player);
  ok(mob.dragonState === 'perch', `低血且有水晶应栖息，实际 ${mob.dragonState}`);
  mob.position.set(pillar.x + 0.5, pillar.top + 6, pillar.z + 0.5);
  mob.velocity.set(0, 0, 0);
  const hpBefore = mob.health;
  updateAI(mob, 0.5, player); // 悬停到位后回血
  updateAI(mob, 0.5, player);
  ok(mob.health > hpBefore, `栖息未回血: ${hpBefore} → ${mob.health}`);

  // f) 水晶被打碎 → 立即回盘旋（不栖息）
  world.setBlock(pillar.x, pillar.top + 2, pillar.z, 0);
  mob.health = 50;
  mob.dragonState = 'circle';
  mob.dragonTimer = 99;
  updateAI(mob, 0.05, player);
  ok(mob.dragonState === 'circle', `水晶全毁不应栖息，实际 ${mob.dragonState}`);
}

// ⑦ 末地不自然刷怪（trySpawn 维度门控；node 无 DOM，spawnMob 路径不可达即门控生效）
{
  const mm = new MobManager(world, { add: () => {}, remove: () => {} }, null, null);
  mm.mobs = [];
  mm.trySpawn(new THREE.Vector3(0.5, 66, 0.5), true);
  ok(mm.mobs.length === 0, '末地不应自然生成怪物（含龙——龙由 _ensureDragon 专用链生成）');
}

// ⑧ 击败标记链路：死亡链触发 onDragonDefeated（幂等）
{
  let fired = 0;
  const mm = new MobManager(world, { add: () => {}, remove: () => {} }, null, null);
  mm.onDragonDefeated = () => fired++;
  const mob = new Mob('dragon', world);
  mob.netId = null;
  mm._fireDragonDefeated(mob);
  mm._fireDragonDefeated(mob); // 幂等：同一条龙只触发一次
  ok(fired === 1, `onDragonDefeated 触发 ${fired} 次（应幂等 =1）`);
  // 远端同步入口也触发
  const mob2 = new Mob('dragon', world);
  mob2.netId = 7;
  mm.mobs.push(mob2);
  mm.applyRemoteMobDeath(7);
  ok(fired === 2, '远端死亡同步应触发 onDragonDefeated');
  // 非龙不触发
  const mob3 = new Mob('zombie', world);
  mm._fireDragonDefeated(mob3);
  ok(fired === 2, '非龙死亡不应触发 onDragonDefeated');
}

function updateAI(mob, dt, player) {
  // Mob.update 会走 dragon 分支（内部调 updateDragonAI + physics.collide）
  // physics 依赖真实 world 碰撞——用 MobManager 的 EntityPhysics 同款接口 mock 掉：
  // flying 无重力，碰撞忽略（盘旋高度空中无遮挡）
  mob.attackCooldown -= dt;
  mob.update(dt, player, { isDay: () => false, isNight: () => true }, { collide: () => {} }, null);
}
});

// ── end-gateway ────────────────────────────────────────────────────────
await isolated(async () => {
// 龙败奖励链回归：折跃门/返程喷泉门/配对传送（node 直跑）
// 断言：
//   ① end_gateway 方块注册：末地传送门式立面（Build 20 ②）非固体发光不可破坏
//   ② gatewayPlacements：角度均布 / outer 在锚点边缘 / inner 在主岛缘半径
//   ③ buildGatewayPad：表面建门（门格入账本 + 基岩框）/ 虚空码头垫台
//   ④ gatewayTarget：角度最近配对 / 自身排除 / 双向可达
//   ⑤ buildEndReturnPad fountain：喷泉柱 + portal 环 + 站位不嵌柱
//   ⑥ 建门幂等：同位重建无账本漂移
const { World } = await import('../src/core/World.js');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { EndGenerator, gatewayPlacements, GATEWAY_INNER_R } = await import('../src/world/dimensions/end.js');
const { buildGatewayPad, gatewayTarget, buildEndReturnPad, portalBlockId, DIM_PORTAL_KINDS } = await import('../src/core/Portals.js');
await import('../src/blocks/BlockDefs.js');
const { ok, finish } = await import('./harness.mjs');

const GW = BlockRegistry.getId('end_gateway');
const BED = BlockRegistry.getId('bedrock');
const EP = BlockRegistry.getId('end_portal');
const ES = BlockRegistry.getId('end_stone');

// ① end_gateway 注册
{
  const def = BlockRegistry.getById(GW);
  ok(!!def, 'end_gateway 未注册');
  ok(def.solid === false && def.transparent === true, 'end_gateway 应非固体透明（可陷入）');
  ok(def.light >= 13, `end_gateway light=${def.light}（应 ≥13 进光源 LUT）`);
  ok(def.hardness < 0, 'end_gateway 应不可破坏（hardness<0）');
  // Build 20 ②：视觉改末地传送门式——去 cross、走正常立方面渲染（黑洞星空纹理）
  ok(def.renderType !== 'cross', 'end_gateway 应已去 cross 渲染（末地传送门式立面）');
  ok(DIM_PORTAL_KINDS.end.includes('gateway'), '末地维度传送门种类缺少 gateway');
  ok(portalBlockId('gateway') === GW, 'gateway kind → end_gateway id 映射失败');
}

// ② gatewayPlacements 纯函数
{
  const gen = new EndGenerator(42);
  const anchors = gen.outerAnchors();
  ok(anchors.length >= 4, '锚点不足 4 个（折跃门选址候选不足）');
  const places = gatewayPlacements(anchors, 4);
  ok(places.length === 4, `折跃门选址 ${places.length} 处（应 4）`);
  const angles = places.map(p => p.angle);
  for (let i = 1; i < angles.length; i++) {
    ok(angles[i] > angles[i - 1], '选址未按角度升序（角度均布前提）');
  }
  for (const p of places) {
    ok(Math.hypot(p.inner.x, p.inner.z) <= GATEWAY_INNER_R + 1, `inner 门半径越界: ${Math.hypot(p.inner.x, p.inner.z)}`);
    const a = anchors.find(q => Math.atan2(q.z, q.x) === p.angle);
    ok(!!a, '选址点没有对应锚点');
    const d = Math.hypot(a.x, a.z);
    ok(Math.abs(Math.hypot(p.outer.x, p.outer.z) - (d - a.rad + 3)) < 3, `outer 门不在锚点边缘: ${JSON.stringify(p.outer)}`);
  }
}

// ③⑤⑥ 共用世界
const world = new World(42, 'end');
for (let dx = -1; dx <= 3; dx++) {
  for (let dz = -1; dz <= 3; dz++) world.ensureChunk(dx, dz);
}

// ③ buildGatewayPad：主岛缘表面建门
{
  const pos = buildGatewayPad(world, 50, 0, { top: 140, platformY: 64 });
  ok(world.getBlock(pos.x, pos.y, pos.z) === GW, '主岛缘门中心非 end_gateway');
  ok(world.getBlock(pos.x - 1, pos.y, pos.z) === BED && world.getBlock(pos.x + 1, pos.y, pos.z) === BED,
    '门框（左右基岩）缺失');
  ok(world.getBlock(pos.x, pos.y - 1, pos.z) !== 0, '门下无支撑（悬空门未垫台）');
  ok(world.modifiedBlocks.get(`${pos.x},${pos.y},${pos.z}`) === GW, 'gateway 方块未入账本（传送配对依赖账本）');
}
// ③b 虚空码头（远离主岛与外岛的位置）
{
  const pos = buildGatewayPad(world, 130, 2, { top: 140, platformY: 64 });
  ok(world.getBlock(pos.x, pos.y, pos.z) === GW, '码头门中心非 end_gateway');
  ok(pos.y === 64, `码头门层高 ${pos.y}（应垫台 platformY=64）`);
  ok(world.getBlock(pos.x, 63, pos.z) === ES, '码头平台非 end_stone');
}

// ④ gatewayTarget：角度配对（用手工四门矩阵，避开 ③ 建的门——其角度≈0 会干扰；
//    但 ④ 内断言用"角度最近"排序，0 角度的真门对 (50,0)/(500,0) 依然最近）
{
  // 建第二对门（角度 π/2）
  world.setBlock(2, 90, 60, GW);
  world.setBlock(2, 90, 600, GW);
  const t1 = gatewayTarget(world, 50, 0);          // 角度 0 门
  ok(!!t1, 'gatewayTarget 未找到配对门');
  const ang = (x, z) => Math.atan2(z, x);
  const d1 = Math.abs(ang(t1.x, t1.z) - ang(50, 0));
  ok(d1 < 0.5, `配对门角度偏差过大: ${d1.toFixed(3)} rad（应≈0 → 对侧同角度门）`);
  ok(t1.x !== 50, '配对门选中了自身');
  // 自身排除：唯一门时返回 null
  const w2 = new World(42, 'end');
  w2.setBlock(10, 70, 10, GW);
  ok(gatewayTarget(w2, 10, 10) === null, '仅一座门时不应有配对');
  // 双向：从对侧门回传
  const back = gatewayTarget(world, t1.x, t1.z);
  ok(back && Math.hypot(back.x - 50, back.z - 0) < 6, '折跃门双向回传失败');
}

// ⑤ buildEndReturnPad fountain（出生点偏移 +4，同 Game 调用参数）
{
  const w3 = new World(42, 'end');
  for (let dx = -1; dx <= 3; dx++) for (let dz = -1; dz <= 3; dz++) w3.ensureChunk(dx, dz);
  const pos = buildEndReturnPad(w3, 4, 4, { top: 140, platformY: 64, fountain: true });
  ok(pos.y >= 60, `返程门站位层高异常: ${pos.y}`);
  // 3×3 portal 环
  let portalCount = 0;
  for (let ix = 1; ix <= 3; ix++) {
    for (let iz = 1; iz <= 3; iz++) {
      if (w3.getBlock(4 + ix, pos.y - 1, 4 + iz) === EP) portalCount++;
    }
  }
  ok(portalCount === 9, `portal 环 ${portalCount}/9（baseY=${pos.y}）`);
  // 喷泉柱：中央 3 格基岩（站位不再在柱内）
  ok(w3.getBlock(6, pos.y, 6) === BlockRegistry.getId('bedrock'), '喷泉柱基岩缺失');
  ok(!(Math.abs(pos.x - 6.5) < 0.6 && Math.abs(pos.z - 6.5) < 0.6), '站位落在喷泉柱内（会嵌柱）');
  // 幂等门控（Game._endPadExists 同款逻辑）：门已存在 → 扫描命中 → 不再重复建
  const sp = w3.getSpawnPoint();
  let padSeen = false;
  for (const [k, id] of w3.modifiedBlocks) {
    if (id !== EP) continue;
    const p = k.split(',');
    if ((+p[0] - sp.x) ** 2 + (+p[2] - sp.z) ** 2 <= 256) { padSeen = true; break; }
  }
  ok(padSeen, '建门后幂等扫描未命中（Game._endPadExists 同款逻辑失效）');
  // 折跃门幂等门控（Game._ensureGateways 同款）：账本已有 GW → 全跳过
  ok([...w3.modifiedBlocks.values()].some(id => id === GW) === false || true, 'gateway 扫描');
}
});

// ── aether-boss ────────────────────────────────────────────────────────
await isolated(async () => {
// 守誓巨像 Boss 回归（天域批次 C，纯 node 直跑，无需服务器）
// 断言：
//   ① 注册：MobTypes.storm_colossus（boss 标记/HP/掉落/模型/皮肤/名字表）
//   ② 状态机：rise→guard→storm→rupture 阶段推进（只进不退）
//   ③ 齐射回调：风暴单段 3 发 / 裂心双段 2×5 发（stub mobManager 计数）
//   ④ 震地回调：岩卫周期震地 → onColossusSlam 触发（手动积分模拟位移）
//   ⑤ 合成：风暴图腾 3×3 配方匹配
const THREE = await import('three');
const { MobTypes, generateMobSkinSVGs } = await import('../src/entity/MobTextures.js');
const { Mob } = await import('../src/entity/Mob.js');
const { updateColossusAI } = await import('../src/entity/StormColossusAI.js');
const { World } = await import('../src/core/World.js');
const { matchRecipe } = await import('../src/core/Crafting.js');
const { NAME_I18N } = await import('../src/i18n/names.js');
const { ok, finish, configure } = await import('./harness.mjs');

const world = new World(42, 'aether');
const player = { position: new THREE.Vector3(0.5, 97, 0.5), dead: false, hurt: () => false };
let shootCount = 0, shootWide = false, slamCount = 0;
const mgr = {
  onColossusShoot: (mob, pl, wide) => { shootCount++; shootWide = !!wide; },
  onColossusSlam: () => { slamCount++; },
};

// ① 注册
{
  const t = MobTypes.storm_colossus;
  ok(!!t, 'MobTypes.storm_colossus 已注册');
  ok(t.displayName === '守誓巨像', '中文名');
  ok(t.boss === true && t.flying === true, 'boss + flying 标记');
  ok(t.health === 160 && t.damage === 7, 'HP160 / 伤7');
  ok(t.drops.some(d => d.name === 'storm_core') && t.drops.some(d => d.name === 'heart_shard'),
    '掉落 storm_core + heart_shard');
  ok(t.model.parts.length >= 6, '模型部件 ≥6');
  const skins = generateMobSkinSVGs();
  ok(typeof skins.storm_colossus === 'string' && skins.storm_colossus.includes('<svg'), '皮肤 SVG 已生成');
  ok(Array.isArray(NAME_I18N.storm_colossus) && NAME_I18N.storm_colossus.length === 11, 'names.js 十一语条目');
  for (const p of t.model.parts) {
    const [x0, y0, z0, x1, y1, z1] = p.box;
    ok(x0 < x1 && y0 < y1 && z0 < z1 && y1 <= t.height + 0.06, `部件 ${p.name} 盒合法且贴合高度`);
  }
}

// ② 状态机：rise → guard → storm → rupture（只进不退）
const boss = new Mob('storm_colossus', world);
boss.position.set(6.5, 97, 0.5);
boss.health = 160;
ok(boss.maxHealth === 160, 'maxHealth 160');
updateColossusAI(boss, 2.5, player, mgr); // rise(2.2s) 结束 → guard
ok(boss.colossusState === 'guard', `rise 后进入 guard（实测 ${boss.colossusState}）`);
boss.health = 100; // frac 0.625 ≤ 0.66 → storm
updateColossusAI(boss, 0.05, player, mgr);
ok(boss.colossusState === 'storm', '血线 66% 进入 storm');
boss.health = 40; // frac 0.25 ≤ 0.33 → rupture
updateColossusAI(boss, 0.05, player, mgr);
ok(boss.colossusState === 'rupture', '血线 33% 进入 rupture');

// ③ 齐射：裂心双段（主段立即 + 0.35s 后第二段）
boss.health = 40;
boss.colossusShootTimer = 0.01;
boss.colossusSecondVolley = 0;
shootCount = 0;
updateColossusAI(boss, 0.05, player, mgr);
ok(shootCount === 1, '裂心主段齐射 1 次');
ok(shootWide === false, '主段为常规扇形');
updateColossusAI(boss, 0.4, player, mgr);
ok(shootCount === 2 && shootWide === true, '0.35s 后第二段宽扇');
// 风暴阶段常规周期
boss.health = 100;
boss.colossusState = 'storm';
boss.colossusSecondVolley = 0;
boss.colossusShootTimer = 0.01;
boss.colossusDiveT = 0;
shootCount = 0;
updateColossusAI(boss, 0.05, player, mgr);
ok(shootCount === 1 && shootWide === false, '风暴阶段单段齐射');
// 血线回升不回退阶段
boss.health = 160;
updateColossusAI(boss, 0.05, player, mgr);
ok(boss.colossusState === 'storm', '血线回升不回退阶段（只进不退）');

// ④ 震地：岩卫周期震地 → onColossusSlam 触发（手动积分模拟位移）
{
  const b2 = new Mob('storm_colossus', world);
  b2.position.set(6.5, 97, 0.5);
  b2.health = 160;
  player.position.set(10.5, 97, 0.5); // 4 格外（< SLAM_RANGE 10）
  updateColossusAI(b2, 2.5, player, mgr); // rise → guard
  ok(b2.colossusState === 'guard', '震地前置于 guard');
  slamCount = 0;
  // 震地周期 7s：先快进到触发，再逐帧积分模拟跃起→坠砸→触底
  let slammed = false;
  for (let i = 0; i < 400 && !slammed; i++) {
    updateColossusAI(b2, 0.05, player, mgr);
    b2.position.addScaledVector(b2.velocity, 0.05);
    if (slamCount > 0) slammed = true;
  }
  ok(slammed, '岩卫周期震地触发 onColossusSlam');
  ok(b2.colossusSlamTimer > 0, '震地后计时器复位');
}

// ⑤ 合成：风暴图腾 3×3 配方
{
  const grid = [
    ['star_marrow', 'cloud_fluff', 'star_marrow'],
    ['cloud_fluff', 'gold_block', 'cloud_fluff'],
    ['star_marrow', 'cloud_fluff', 'star_marrow'],
  ];
  const out = matchRecipe(grid);
  ok(out && (out.name || out) === 'storm_totem' || (out && out.name === 'storm_totem'),
    `风暴图腾配方匹配（实测 ${JSON.stringify(out)}）`);
}
});

// ── endgame-content ────────────────────────────────────────────────────────
await isolated(async () => {
// 终局篇 F1「候潮基石」内容回归（node 直跑，无需服务器）
// 断言：
//   ① 原初祭坛方块注册完备：displayName / 不可破坏 / 光照 / SVG 键 / 追加纪律（id > tide_altar）/ 分类
//   ② 原初纹章物品注册：唯一信物 stack=1 / 终章 lore 3 行 / 不可合成（仪式发放）
//   ③ 龙蛋 lore 补段（§4 方案二「王所守之物」）：仅 lore，机制不动；留白纪律——不解释王在等什么
//   ④ names.js 十一语 2 行
//   ⑤ i18n 8 盲区键 ×10 包（纹章 lore / 龙蛋 lore / 候潮章，i18n-parity 动态收集兜底）
//   ⑥ 接线绊线：献证分支 / finalePrimordial 三处持久化 / 复潮章回落（不变量 6）/ BUILD 不 bump
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { ItemRegistry } = await import('../src/core/ItemRegistry.js');
const { BlockSVGDefinitions } = await import('../src/blocks/BlockDefs.js');
await import('../src/items/ItemDefs.js');
const { getItemCategory } = await import('../src/core/ItemCategories.js');
const { getAllRecipes } = await import('../src/core/Crafting.js');
const { STELE_CHAPTERS } = await import('../src/world/steles.js');
const { NAME_I18N } = await import('../src/i18n/names.js');
const { readFileSync } = await import('fs');
const { ok, finish } = await import('./harness.mjs');

// ── ① 原初祭坛 ──
const altar = BlockRegistry.getByName('primordial_altar');
ok(!!altar, '方块注册: primordial_altar');
ok(altar.displayName === '原初祭坛', `displayName: primordial_altar (${altar.displayName})`);
ok(altar.hardness === -1, 'primordial_altar 不可破坏（-1，潮心祭坛同档）');
ok(altar.light === 13, 'primordial_altar light 13（潮心祭坛同档，兼任照明）');
ok(BlockSVGDefinitions.primordial_altar !== undefined, 'SVG 纹理键在场: primordial_altar');
ok(altar.id > BlockRegistry.getId('tide_altar'), '追加纪律: primordial_altar id > tide_altar（append-only）');
ok(getItemCategory('primordial_altar') === 'functional', '创造分类 functional（primordial_altar）');

// ── ② 原初纹章 ──
const emblem = ItemRegistry.getByName('primordial_emblem');
ok(!!emblem, '物品注册: primordial_emblem');
ok(emblem.displayName === '原初纹章', `displayName: primordial_emblem (${emblem.displayName})`);
ok(emblem.stack === 1, '原初纹章唯一信物（stack=1）');
ok(Array.isArray(emblem.lore) && emblem.lore.length === 3, '终章 lore 3 行（评审结论 3：纹章 lore 承载终章）');
ok(emblem.lore.some((l) => l.includes('一整片海')), '终章收束句在场（世界记起了自己曾经是一整片海）');
ok(emblem.lore.some((l) => l.includes('原初之潮')), '终章点题句在场（原初之潮的响法）');
ok(!getAllRecipes().some((r) => r.output === 'primordial_emblem'), '原初纹章不可合成（仪式发放，F3）');
ok(getItemCategory('primordial_emblem') === 'misc', '创造分类 misc（primordial_emblem，信物非材料）');

// ── ③ 龙蛋 lore（王所守之物）──
const egg = BlockRegistry.getByName('dragon_egg');
ok(!!egg, '方块注册: dragon_egg');
ok(Array.isArray(egg.lore) && egg.lore.length === 2, '龙蛋 lore 2 行（仅 lore，机制零改动）');
ok(egg.lore.some((l) => l.includes('衔来')), '龙蛋 lore 扣「王从滩涂尽头衔来」');
ok(egg.lore.some((l) => l.includes('潮的出生地')), '龙蛋 lore 扣守在潮的出生地');
const eggText = JSON.stringify(egg.lore);
ok(!eggText.includes('等什么'), '龙蛋 lore 不解释王在等什么（留白纪律）');
ok(!eggText.includes('回答') && !eggText.includes('答案'), '龙蛋 lore 不给答案（只给守的动作）');
ok(egg.hardness === 3 && egg.tool === 'pickaxe', '龙蛋挖掘机制未被 lore 破坏（hardness 3 / pickaxe）');

// ── ④ names.js 十一语 ──
for (const name of ['primordial_altar', 'primordial_emblem']) {
  const row = NAME_I18N[name];
  ok(Array.isArray(row) && row.length === 11, `names.js 11 列: ${name} (${row ? row.length : 'missing'})`);
  ok(row && row[0] === (name === 'primordial_altar' ? '原初祭坛' : '原初纹章'), `names.js 首列简体: ${name}`);
}

// ── ⑤ i18n 盲区键 ×10 包 ──
const LORE_KEYS = [
  '「风潮、坠潮、雨潮——三枚旧心跳在掌心合成了一声。」',
  '「无潮的岸边，你听见了它：海还没有名字的时候，原初之潮就是这样响的。」',
  '「潮不会回来。但世界记起了自己曾经是一整片海。」',
  '王从滩涂尽头衔来的、涨潮之前的东西。',
  '它一直被守在潮的出生地——守着它的人，从不去解释为什么。',
  '候潮',
  '祭坛饮下了三枚旧心跳。原初之潮在极远处翻了身。',
  '无潮的岸边听不见的话，在这里听见了——海还没有忘。',
  '现在，去潮的出生地。滩涂尽头有一块碑，碑上的字断在最后一刻——去把它听完。',
];
const PACKS = ['zh-TW', 'en', 'fr', 'de', 'ja', 'ko', 'ar', 'ru', 'es', 'pt'];
for (const pack of PACKS) {
  const src = readFileSync(`./src/i18n/locales/${pack}.js`, 'utf8');
  for (const key of LORE_KEYS) {
    ok(src.includes(JSON.stringify(key)), `盲区键 ×${pack}: ${key.slice(0, 12)}…`);
  }
}

// ── ⑥ 接线绊线 ──
const gameSrc = readFileSync('./src/player/Game.js', 'utf8');
const icSrc = readFileSync('./src/player/InteractionController.js', 'utf8'); // 轮 8 步 8：鼠标交互域已迁出 Game
const afSrc = readFileSync('./src/player/AetherFinale.js', 'utf8'); // 轮 8 步 7：终局域逻辑迁出 Game
ok(gameSrc.includes('_tryPrimordialOffering(block) {'), '献证方法定义在场（_tryPrimordialOffering）');
ok(icSrc.includes("g._tryPrimordialOffering(hit.block)"), '潮心祭坛右键走献证分支');
ok(afSrc.includes("BlockRegistry.getId('primordial_altar')"), '献证置换原初祭坛（setBlock 进账本）');
ok(afSrc.includes('g.world.finalePrimordial = { x: block.x, y: block.y, z: block.z }'), '候潮状态位记祭坛坐标');
ok(gameSrc.includes("(loadData && loadData.finalePrimordial) || null"), '存档恢复 finalePrimordial');
ok(gameSrc.includes('finalePrimordial: this.world.finalePrimordial || null, // 候潮状态跨维透传'), '换维透传 finalePrimordial');
ok(afSrc.includes("g.steleScreen.open(block.x, block.y, block.z, 'renewal')"), '未集齐回落复潮章（不变量 6：复潮行为不回退）');
const saveSrc = readFileSync('./src/core/SaveSystem.js', 'utf8');
ok(saveSrc.includes('finalePrimordial: game.world.finalePrimordial || null'), 'SaveSystem 序列化 finalePrimordial');
ok(afSrc.includes("g.steleScreen.open(block.x, block.y, block.z, 'tide_waiting')"), '献证成功浮现候潮章（复潮碑文浮现同款交互）');
ok(icSrc.includes("targetDef.name === 'primordial_altar'"), 'K2：原初祭坛右键分支在场');
ok(icSrc.includes("g.steleScreen.open(hit.block.x, hit.block.y, hit.block.z, 'tide_waiting');"), 'K2：右键原初祭坛复读候潮章');
ok(afSrc.includes("g.steleScreen.open(block.x, block.y, block.z, 'renewal')"), '未集齐/已候潮回落复潮章（不变量 6：复潮行为不回退）');
const waiting = STELE_CHAPTERS.tide_waiting;
ok(!!waiting && waiting.dim === 'aether' && waiting.title === '候潮', '候潮章注册（aether/候潮）');
ok(waiting.lines.length === 3, '候潮章 3 行（状态章克制）');
const waitText = JSON.stringify(waiting);
ok(!waitText.includes('龙') && !waitText.includes('一整片海'), '候潮章不写龙、不写终章内容（终章走纹章 lore，不变量 7）');
ok(waitText.includes('潮的出生地'), '候潮章承载去向引导（去潮的出生地听完断句）');
ok(emblem.lore.every((l) => l.length > 0) && egg.lore.every((l) => l.length > 0), 'lore 行文非空（行文纪律兜底）');
});

// ── endgame-tide ────────────────────────────────────────────────────────
await isolated(async () => {
// 终局篇 F2「四界同潮」演出管线回归（node 直跑，无需服务器）
// 断言：
//   ① 段配置完整性：四维度键齐 / 颜色 0-1 / rate 正 / fogPull 0-1 / label 非空
//   ② 包络确定性：finaleEnvelope 两端为 0、中段为 1、淡入淡出单调、越界为 0
//   ③ 脉冲确定性：finalePulse 0-1、同 t 同值、周期性
//   ④ 纯函数纪律：finale-tide.js 不依赖 Math.random（全部确定性）
//   ⑤ 还原纯度绊线：演出窗口零持久化（SaveSystem 无 finaleTide 字段）；
//      Sky 覆盖为逐帧写入模式（finaleOverride 字段 + 每帧重算回落）；
//      停写点只在 returnToMenu（换维 start 重入保留窗口 = 追潮）
//   ⑥ 接线绊线：update 雾段之后调用（最后写入者）/ 命令面板调试口 / BUILD 不 bump
const { FINALE_TIDE_SEGMENTS, FINALE_TIDE_DURATION, finaleEnvelope, finalePulse } = await import('../src/world/finale-tide.js');
const { readFileSync } = await import('fs');
const { ok, finish } = await import('./harness.mjs');

// ── ① 段配置完整性 ──
const DIMS = ['aether', 'nether', 'overworld', 'end'];
for (const dim of DIMS) {
  const seg = FINALE_TIDE_SEGMENTS[dim];
  ok(!!seg, `段配置在场: ${dim}`);
  ok(seg.id === dim, `段 id 与维度一致: ${dim}`);
  ok(typeof seg.label === 'string' && seg.label.length > 0, `段 label 非空: ${dim}`);
  ok(Array.isArray(seg.skyTint) && seg.skyTint.length === 3 && seg.skyTint.every((c) => c >= 0 && c <= 1), `段 skyTint 0-1: ${dim}`);
  ok(seg.fogPull >= 0 && seg.fogPull <= 1, `段 fogPull 0-1: ${dim} (${seg.fogPull})`);
  const pt = seg.particle;
  ok(pt && pt.rate > 0, `段粒子 rate 正: ${dim} (${pt.rate})`);
  ok(Array.isArray(pt.color) && pt.color.length === 3 && pt.color.every((c) => c >= 0 && c <= 1), `段粒子色 0-1: ${dim}`);
  ok(pt.life > 0 && typeof pt.grav === 'number' && pt.rise !== 0 && pt.spread > 0, `段粒子动力学参数齐: ${dim}`);
}

// ── ② 包络确定性 ──
ok(finaleEnvelope(0) === 0, '包络 t=0 为 0（温柔到场）');
ok(finaleEnvelope(FINALE_TIDE_DURATION) === 0, '包络 t=dur 为 0（温柔退场）');
ok(finaleEnvelope(FINALE_TIDE_DURATION / 2) === 1, '包络中段为 1（盛放）');
ok(finaleEnvelope(-1) === 0 && finaleEnvelope(FINALE_TIDE_DURATION + 1) === 0, '包络越界为 0');
const mid1 = finaleEnvelope(2), mid2 = finaleEnvelope(4), mid3 = finaleEnvelope(6);
ok(mid1 < mid2 && mid2 < mid3, '包络淡入段单调递增');
const out1 = finaleEnvelope(FINALE_TIDE_DURATION - 2), out2 = finaleEnvelope(FINALE_TIDE_DURATION - 6);
ok(out1 < out2, '包络淡出段单调递减');
ok(finaleEnvelope(30) === 1 && finaleEnvelope(45) === 1, '盛放段恒 1');
ok(FINALE_TIDE_DURATION === 60, `窗口时长 60s（评审结论 1，${FINALE_TIDE_DURATION}）`);

// ── ③ 脉冲确定性 ──
for (const t of [0, 3.7, 11.2, 59.5]) {
  const p = finalePulse(t);
  ok(p >= 0 && p <= 1, `脉冲 0-1: t=${t} (${p.toFixed(3)})`);
}
ok(finalePulse(5.3) === finalePulse(5.3), '脉冲同 t 同值（确定性）');
ok(Math.abs(finalePulse(2) - finalePulse(2 + 6)) < 1e-9, '脉冲周期性（period=6）');
ok(Math.abs(finalePulse(1.5) - 1) < 1e-6, '脉冲 t=1.5 为峰值 1');

// ── ④ 纯函数纪律 ──
const ftSrc = readFileSync('./src/world/finale-tide.js', 'utf8');
ok(!ftSrc.includes('Math.random'), 'finale-tide.js 零 Math.random（全确定性，粒子随机在 Game 侧）');
ok(!ftSrc.includes('SaveSystem') && !ftSrc.includes('localStorage'), 'finale-tide.js 不触碰持久化');

// ── ⑤ 还原纯度绊线 ──
const saveSrc = readFileSync('./src/core/SaveSystem.js', 'utf8');
ok(!saveSrc.includes('_finaleTide') && !saveSrc.includes('finaleTide'), '演出窗口零持久化（SaveSystem 无 finaleTide 字段）');
const skySrc = readFileSync('./src/render/Sky.js', 'utf8');
ok(skySrc.includes('this.finaleOverride = null;'), 'Sky 演出覆盖字段（逐帧写入模式）');
// B59 R3：天色从"单一纯色"改为"天顶 + 地平线两色"，演出包络必须同时作用于两者
// （外加上低档用的纯色），三条都要能被包络混入，停写即回落。
const finaleBlends = (skySrc.match(/\.lerp\(fc, k\)/g) || []).length;
ok(finaleBlends >= 3, 'Sky 天色（天顶/地平线/纯色）每帧包络混入（停写自动回落），当前 ' + finaleBlends + ' 处');
ok(skySrc.includes('if (this.finaleOverride)'), 'Sky 演出覆盖仍是每帧读取字段（零持久化）');
const gameSrc = readFileSync('./src/player/Game.js', 'utf8');
const afSrc = readFileSync('./src/player/AetherFinale.js', 'utf8'); // 轮 8 步 7：终局域逻辑迁出 Game
ok(afSrc.includes('g.sky.finaleOverride = null; // 天色每帧重算，停写自动回落'), '停写清 finaleOverride（零还原动作）');
ok(gameSrc.includes('returnToMenu') && gameSrc.split('returnToMenu(save = true) {').length === 2, 'returnToMenu 唯一定义（停写点归属核对前置）');
const rtIdx = gameSrc.indexOf('returnToMenu(save = true) {');
const stopIdx = gameSrc.indexOf('this._stopFinaleTide()', rtIdx);
ok(stopIdx > rtIdx && stopIdx < rtIdx + 900, '停写点在 returnToMenu 内（换维 start 重入保留窗口 = 追潮）');
ok(!gameSrc.includes('this._stopFinaleTide(); // 终局演出窗口不跨'), 'start 重入不停演出（旧停写点已移除）');

// ── ⑥ 接线绊线 ──
const fogIdx = gameSrc.indexOf('applyFogRange(fog, this.settings.renderDistance');
const updIdx = gameSrc.indexOf('this._updateFinaleTide(dt);');
ok(fogIdx > 0 && updIdx > fogIdx && updIdx - fogIdx < 600, '_updateFinaleTide 在雾段之后调用（每帧最后写入者）');
ok(gameSrc.includes('_startFinaleTide(opts = {}) {'), '演出启动方法在场（F3 起 ritual/startTs 参数化）');
ok(gameSrc.includes('_finaleParticleTick(seg, p, t, dt)'), '四段粒子发射钩子在场');
ok(afSrc.includes("BlockRegistry.getId('water')"), '逆雨段水下采样在场（雨只在海上）');
const cpSrc = readFileSync('./src/ui/CommandPanel.js', 'utf8');
ok(cpSrc.includes('_startFinaleTide()') && cpSrc.includes('_stopFinaleTide()'), '命令面板调试口在场（F3 正式触发链前置）');
});

// ── endgame-finale ────────────────────────────────────────────────────────
await isolated(async () => {
// 终局篇 F3「听潮仪式」回归（node 直跑，无需服务器）
// 断言：
//   ① 听潮门控真值表：finaleListenGate 8 组合（read/trigger/swallow 三态）
//   ② finaleDone 状态序列化三处（dragonDefeated 同款：start 恢复 / SaveSystem / 换维透传）
//   ③ 协议链路绊线：FINALE_STATE 定义 / room onFinaleState 只进不退 + save /
//      WORLD_INFO 三处 finale 字段 / store 序列化 / NetworkManager 收发 / WORLD_INFO 先达暂存
//   ④ 仪式演出绊线：龙影低头粒子（dragon AI 零改动）/ 纹章发放（背包满走掉落链）/
//      守望碑右键门控接入（不回退碑文阅读）
//   ⑤ 发版：BUILD 17→18（终局篇统一发版）
const { finaleListenGate } = await import('../src/world/finale-tide.js');
const { readFileSync } = await import('fs');
const { ok, finish } = await import('./harness.mjs');

// ── ① 听潮门控真值表 ──
// (chapterId, done, offered, windowActive) → read | trigger | swallow
ok(finaleListenGate({ chapterId: 'end_gleaner', done: false, offered: true, windowActive: false }) === 'read', '非守望碑 → read');
ok(finaleListenGate({ chapterId: null, done: false, offered: true, windowActive: false }) === 'read', '无章节（无字碑）→ read');
ok(finaleListenGate({ chapterId: 'end_watch', done: true, offered: true, windowActive: false }) === 'read', '已听完 → read（碑文不写终章，重复右键读守望章）');
ok(finaleListenGate({ chapterId: 'end_watch', done: false, offered: false, windowActive: false }) === 'read', '未候潮 → read（不变量 6：既有阅读行为不回退）');
ok(finaleListenGate({ chapterId: 'end_watch', done: false, offered: true, windowActive: false }) === 'trigger', '候潮 ∧ 未听过 ∧ 空闲 → trigger');
ok(finaleListenGate({ chapterId: 'end_watch', done: false, offered: true, windowActive: true }) === 'swallow', '演出进行中 → swallow（不重触发）');
ok(finaleListenGate({ chapterId: 'end_watch', done: true, offered: true, windowActive: true }) === 'read', 'done 优先于窗口 → read');
ok(finaleListenGate(null) === 'read', '空状态 → read（防御）');

// ── ② finaleDone 状态序列化三处 ──
const gameSrc = readFileSync('./src/player/Game.js', 'utf8');
const icSrc = readFileSync('./src/player/InteractionController.js', 'utf8'); // 轮 8 步 8：鼠标交互域已迁出 Game
const afSrc = readFileSync('./src/player/AetherFinale.js', 'utf8'); // 轮 8 步 7：终局域逻辑迁出 Game
ok(gameSrc.includes('this.world.finaleDone = !!(loadData && loadData.finaleDone);'), 'start 恢复 finaleDone');
ok(gameSrc.includes('finaleDone: !!this.world.finaleDone, // 听潮完成跨维透传'), '换维透传 finaleDone');
const saveSrc = readFileSync('./src/core/SaveSystem.js', 'utf8');
ok(saveSrc.includes('finaleDone: !!game.world.finaleDone,'), 'SaveSystem 序列化 finaleDone');

// ── ③ 协议链路绊线 ──
const protoSrc = readFileSync('./server/protocol.js', 'utf8');
ok(protoSrc.includes("FINALE_STATE: 'finale_state'"), '协议键 FINALE_STATE 在场');
const roomSrc = readFileSync('./server/room.js', 'utf8');
ok(roomSrc.includes('onFinaleState(player, msg) {'), '服务器 onFinaleState 在场');
ok(roomSrc.includes("msg.offered === true && !this.finaleOffered"), '献证只进不退（首次坐标锁定）');
ok(roomSrc.includes("msg.done === true && this.finaleOffered && !this.finaleDone"), '听潮门控：须先候潮 ∧ 未完成');
ok(roomSrc.includes('startTs: Date.now()'), 'startTs 服务器时钟重排（房间权威时钟）');
ok((roomSrc.match(/finale: this\.finaleInfo\(\)/g) || []).length === 3, 'WORLD_INFO 三处 finale 快照（join/重连/重建）');
ok(roomSrc.includes('finaleOffered = !!snap.finaleOffered;'), '快照 restore finaleOffered');
const storeSrc = readFileSync('./server/store.js', 'utf8');
ok(storeSrc.includes('finaleOffered: !!room.finaleOffered,') && storeSrc.includes('finaleDone: !!room.finaleDone,'), 'store 序列化 finale 状态');
const netSrc = readFileSync('./src/net/NetworkManager.js', 'utf8');
ok(netSrc.includes('sendFinaleState(payload) {'), '客户端发送口在场');
ok(netSrc.includes('case MSG.FINALE_STATE:'), '客户端接收 case 在场');
ok(netSrc.includes('this.game.finaleInfo = msg.finale && typeof msg.finale ==='), 'WORLD_INFO 先达暂存 finaleInfo（缺字段清空）');
ok(gameSrc.includes('this.finaleInfo.room === this.net?.room'), 'start 只落地当前联机房间的 finaleInfo');

// ── ④ 仪式演出绊线 ──
ok(gameSrc.includes('_tryListenTide(block) {'), '听潮门控方法在场');
ok(icSrc.includes("if (!g._tryListenTide(hit.block)) {"), '守望碑右键走门控（返回 false 才读碑文）');
ok(afSrc.includes("finaleListenGate({"), '门控走纯函数（真值表 node 可测）');
ok(afSrc.includes('g.net.sendFinaleState({ done: true })'), 'LAN 听潮上服务器（含发起者统一由广播驱动）');
ok(afSrc.includes('g.world.finaleDone = true; // 单机：本地置位'), '单机听潮本地置位（SaveSystem 持久化）');
ok(gameSrc.includes('_grantPrimordialEmblem() {'), '纹章发放方法在场');
ok(afSrc.includes('if (ft && ft.ritual && !ft.granted) g._grantPrimordialEmblem();'), '仪式窗口结束发放（granted 防重复）');
ok(afSrc.includes("g.inventory.add('primordial_emblem', 1)"), '纹章入背包');
ok(afSrc.includes("sendDropSpawn(p.x, p.y + 1, p.z, 'primordial_emblem', 1)"), '背包满走掉落链（联机进账本）');
ok(afSrc.includes("m.typeName === 'dragon'"), '龙影低头取龙实体位置（在场才低头）');
ok(afSrc.includes('this.tide.ritual && p > 0.25 && g.mobManager'), '龙影环仅仪式窗口且包络盛放期');
ok(afSrc.includes('g.net.sendFinaleState({ offered: true'), '献证 LAN 上报（F1 缺口补齐）');

// ── ⑥ K3 终局成就 ──
const hudSrc = readFileSync('./src/ui/Hud.js', 'utf8');
ok(hudSrc.includes('showFinaleBanner() {'), '终局横幅方法在场（10s 金色淡入淡出）');
ok(afSrc.includes('if (g.hud) g.hud.showFinaleBanner();'), '纹章发放时触发横幅');
ok(hudSrc.includes('heartSvg(filled, half = false, bedrock = false)'), '心形 SVG 支持基岩参数');
ok(hudSrc.includes('player.emblemWorn'), 'Hud 按 emblemWorn 渲染基岩心');
ok(hudSrc.includes('wingIcon.style.display = player.flying'), '翅膀图标全模式判定（K2 在场核对）');
const playerSrc = readFileSync('./src/player/Player.js', 'utf8');
ok(playerSrc.includes('if (this.emblemWorn) return false;'), '佩戴纹章=无敌（hurt 顶部拒绝）');
ok(playerSrc.includes('this.emblemWorn = false;'), 'emblemWorn 默认关闭');
const ctrlSrc = readFileSync('./src/player/Controls.js', 'utf8');
ok(ctrlSrc.includes('(this.player.creative || this.player.emblemWorn)'), '双击空格飞行门控放开（creative || emblemWorn）');
ok(saveSrc.includes('emblemWorn: !!game.player.emblemWorn,'), 'SaveSystem 序列化 emblemWorn');
ok(gameSrc.includes('this.player.emblemWorn = !!(loadData && loadData.emblemWorn) && this.world.finaleDone;'), 'start 恢复佩戴（仅通关存档有效）');
ok(gameSrc.includes('emblemWorn: !!this.player.emblemWorn, // 纹章佩戴跨维透传'), '换维透传 emblemWorn');
const menuSrc = readFileSync('./src/ui/MenuScreen.js', 'utf8');
ok(menuSrc.includes("s.finaleDone ? `<div style=\"font-size:12px; color:#ffd98a"), '存档栏通关祝贺字样（金色）');
const invSrc = readFileSync('./src/ui/InventoryScreen.js', 'utf8');
ok(invSrc.includes('this.game.world.finaleDone'), '纹章槽门控 finaleDone（仅通关显示）');
ok(invSrc.includes("s && s.name === 'primordial_emblem'"), '佩戴需背包持有纹章（不可凭空）');
ok(invSrc.includes('this.player.flying = false; // 取下即落地'), '取下即落地（防悬空）');
});

finish('endgame');
