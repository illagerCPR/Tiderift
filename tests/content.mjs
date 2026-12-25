// content.mjs -- 方块形制 / 材质 / 草径 / 更名 / 存档导入导出回归（纯 node）
// 由旧 buildNN 回归套件合并；每段在 isolated() 沙箱内执行，保持断言与全局状态隔离。
import { finish } from './harness.mjs';
import { isolated } from './lib/isolate.mjs';

// ── build27-doors-beds ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 27 床/门形制批次回归（node 直跑，无需服务器）
// 断言：
//   ① 注册家族：门 32 状态/活板门 8/床 8，base 名保留旧语义（旧存档零迁移），
//     shape/part/facing/open/baseBlock 六字段白名单透传（B26 fluidType 同款陷阱防线）
//   ② 行为级：id 往返、红石整扇切换（废除删除式）、旧存档单格门加载迁移、村庄门全部配对带朝向
//   ③ 几何级：门板 3/16 贴边、开门旋转贴邻边、床顶 9/16（addBox 顶点）
//   ④ 碰撞级：关门挡人/开门可过/床 9/16 auto-jump 直接走上
//   ⑤ 睡眠：源码绊线（怪物检查/黑屏过渡/维度爆炸/respawn 校验）+ en 翻译键
const { readFileSync } = await import('fs');
const { World } = await import('../src/core/World.js');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
await import('../src/blocks/BlockDefs.js');
const { RedstoneSystem } = await import('../src/core/RedstoneSystem.js');
const { doorId, trapdoorId, bedId, cellBox, DOOR_THICK, BED_HEIGHT } = await import('../src/core/blockShape.js');
const { solveVillage } = await import('../src/world/structures/village.js');
const { BlockSVGDefinitions } = await import('../src/blocks/BlockDefs.js');
const { ok, finish } = await import('./harness.mjs');

function srcOf(path) { return readFileSync(new URL(path, import.meta.url), 'utf-8'); }
function near(a, b, eps = 1e-4) { return Math.abs(a - b) < eps; }

// ── ① 注册家族与白名单透传 ──
{
  const all = BlockRegistry.all();
  const doors = all.filter((b) => b.part === 'door_lower' || b.part === 'door_upper');
  const trapdoors = all.filter((b) => b.part === 'trapdoor');
  const beds = all.filter((b) => b.part === 'bed_foot' || b.part === 'bed_head');
  ok(doors.length === 32, `门状态 32 个（两材质 ×2 半 ×4 朝向 ×开合，当前 ${doors.length}）`);
  ok(trapdoors.length === 8, `活板门状态 8 个（当前 ${trapdoors.length}）`);
  ok(beds.length === 8, `床状态 8 个（头尾 ×4 朝向，当前 ${beds.length}）`);

  // base 名保留旧语义（旧存档/旧账本零迁移）
  const baseDoor = BlockRegistry.getById(BlockRegistry.getId('oak_door'));
  ok(baseDoor.part === 'door_lower' && baseDoor.facing === 'n' && baseDoor.open === false,
    'oak_door 本名 = 下半/朝北/关态');
  ok(baseDoor.solid === true && baseDoor.shape, 'oak_door 有碰撞且带 shape（旧版 solid:false 废除）');
  const baseBed = BlockRegistry.getById(BlockRegistry.getId('white_bed'));
  ok(baseBed.part === 'bed_foot' && baseBed.facing === 'n', 'white_bed 本名 = 床尾/朝北');
  const baseTrap = BlockRegistry.getById(BlockRegistry.getId('oak_trapdoor'));
  ok(baseTrap.part === 'trapdoor' && baseTrap.open === false, 'oak_trapdoor 本名 = 关态');

  // 白名单透传（B26 fluidType 陷阱同款防线：六个新字段逐一体检）
  const ironOpen = BlockRegistry.getById(doorId('iron_door', 'upper', 'w', true));
  ok(ironOpen.shape && near(ironOpen.shape.from[0], 0) && near(ironOpen.shape.to[2], DOOR_THICK),
    '铁门开态 shape 透传且几何正确（w 朝向开贴北缘）');
  ok(ironOpen.baseBlock === 'iron_door' && ironOpen.tool === 'pickaxe', 'baseBlock/tool 白名单透传');
  const bedHead = BlockRegistry.getById(bedId('head', 'e'));
  ok(bedHead.shape && near(bedHead.shape.to[1], BED_HEIGHT) && bedHead.top === 'white_bed_head_top',
    '床头 shape（9/16 高）与顶面纹理键透传');
  const trapOpen = BlockRegistry.getById(trapdoorId('e', true));
  ok(trapOpen.shape && near(trapOpen.shape.from[0], 1 - DOOR_THICK) && near(trapOpen.shape.to[1], 1),
    '活板门开态 shape 透传（竖板贴东缘）');
  ok(BlockSVGDefinitions && BlockSVGDefinitions.white_bed !== undefined, '床物品栏 SVG 键保留');

  // id 往返
  ok(doorId('oak_door', 'lower', 'n', false) === BlockRegistry.getId('oak_door'), 'doorId 关态朝北下半 = 本名');
  ok(bedId('foot', 'n') === BlockRegistry.getId('white_bed'), 'bedId 床尾朝北 = 本名');
  ok(doorId('oak_door', 'lower', 's', false) === BlockRegistry.getId('oak_door_lower_s'), 'doorId 关态朝南 = 后缀名');
}

// ── ② 行为级：红石整扇切换 / 旧存档迁移 / 村庄门 ──
{
  const world = new World(20250903);
  world.ensureChunk(0, 0);
  const rs = new RedstoneSystem(world);
  world.setBlock(3, 101, 3, doorId('oak_door', 'lower', 'n', false), false);
  world.setBlock(3, 102, 3, doorId('oak_door', 'upper', 'n', false), false);
  ok(rs.toggleDoor(3, 101, 3), 'toggleDoor 从下半触发成功');
  ok(world.getBlock(3, 101, 3) === doorId('oak_door', 'lower', 'n', true) &&
     world.getBlock(3, 102, 3) === doorId('oak_door', 'upper', 'n', true),
    '整扇切换：上下半同步到开态（不再删除方块）');
  ok(rs.toggleDoor(3, 102, 3), 'toggleDoor 从上半触发成功');
  ok(world.getBlock(3, 101, 3) === BlockRegistry.getId('oak_door'), '回切到关态（上半调用同样整扇）');

  world.setBlock(4, 101, 3, trapdoorId('s', false), false);
  rs.toggleDoor(4, 101, 3);
  ok(world.getBlock(4, 101, 3) === trapdoorId('s', true), '活板门切换到开态');
  rs.toggleDoor(4, 101, 3);
  ok(world.getBlock(4, 101, 3) === trapdoorId('s', false), '活板门切回关态');

  // 旧存档迁移：旧式单格门 → finalize 补上半（幂等）
  world.setBlock(6, 101, 6, BlockRegistry.getId('oak_door'), false);
  const c = world.chunks.get('0,0');
  world._finalizeChunk(c);
  ok(world.getBlock(6, 102, 6) === BlockRegistry.getId('oak_door_upper'), '旧存档单格门加载时补齐上半');
  world._finalizeChunk(c);
  ok(BlockRegistry.getById(world.getBlock(6, 102, 6)).part === 'door_upper', '迁移幂等（重复 finalize 不产生异常态）');
}

// 村庄：所有门配对 + 朝向合法（face → 面板贴外墙面）
{
  const mockGen = { getBaseHeight: () => 64, getBiome: () => 0 };
  const makeRng = (seed) => { let s = seed >>> 0; return () => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return s / 4294967296; }; };
  for (const seed of [20200303, 777, 424242]) {
    const v = solveVillage(makeRng(seed), 0, 64, 0, mockGen);
    const cells = new Map();
    for (const [x, y, z, id] of v.blocks) {
      const d = BlockRegistry.getById(id);
      if (d && (d.part === 'door_lower' || d.part === 'door_upper')) cells.set(`${x},${y},${z}`, d);
    }
    ok(cells.size > 0, `村庄 seed${seed} 有门`);
    let lower = 0;
    for (const [k, d] of cells) {
      if (d.part !== 'door_lower') continue;
      lower++;
      const [x, y, z] = k.split(',').map(Number);
      const up = cells.get(`${x},${y + 1},${z}`);
      ok(!!up && up.part === 'door_upper' && up.facing === d.facing && up.baseBlock === d.baseBlock,
        `村庄门配对（${k} facing=${d.facing}）`);
      ok(['n', 's', 'e', 'w'].includes(d.facing), '村庄门朝向为四向合法值');
    }
    ok(lower > 0, `村庄 seed${seed} 下半门 ${lower} 扇`);
  }
}

// ── ③ 几何级：addBox 顶点 ──
{
  const { ChunkMeshBuilder } = await import('../src/render/ChunkMesh.js');
  const THREE = await import('three');
  const world = new World(20250903);
  world.ensureChunk(0, 0);
  for (let dx = -1; dx <= 16; dx++) for (let dz = -1; dz <= 16; dz++) {
    world.setBlock(dx, 100, dz, BlockRegistry.getId('stone'), false);
  }
  // 关门朝北 @ (5,101,5) + 开门同向 @ (6,101,5) + 床（尾 s 头 n）@ (9,101,5)/(9,101,4)
  world.setBlock(5, 101, 5, doorId('oak_door', 'lower', 'n', false), false);
  world.setBlock(6, 101, 5, doorId('oak_door', 'lower', 'n', true), false);
  world.setBlock(9, 101, 5, bedId('foot', 'n'), false);
  world.setBlock(9, 101, 4, bedId('head', 'n'), false);
  const builder = new ChunkMeshBuilder(world, new THREE.Texture(), new Map(), new THREE.Texture());
  const c = world.ensureChunk(0, 0);
  builder._fillCache(c); builder._fillLightCaches(c); builder._refreshOpaqueLUT();
  const out = builder._collectData(c);
  ok(!!out.solid, 'solid 几何存在');
  const p = out.solid.position;
  let closedZmax = -1, openZmin = 99, openXmax = -1, bedTop = -1, doorTop = -1;
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i], y = p[i + 1], z = p[i + 2];
    if (x >= 5 && x <= 6 && z >= 5 && z <= 5.2 && y >= 101 && y <= 102) {
      closedZmax = Math.max(closedZmax, z); doorTop = Math.max(doorTop, y);
    }
    if (x >= 6 && x <= 6.2 && z >= 5 && z <= 6 && y >= 101 && y <= 102) {
      openXmax = Math.max(openXmax, x); openZmin = Math.min(openZmin, z);
    }
    if (x >= 9 && x <= 10 && z >= 4 && z <= 6 && y >= 101 && y <= 101.9) bedTop = Math.max(bedTop, y);
  }
  ok(near(closedZmax - 5, DOOR_THICK, 2e-3), `关门面板厚 3/16（实测 ${closedZmax - 5}）`);
  ok(near(doorTop, 102, 2e-3), '门下半满格高（顶点触 y+1）');
  ok(near(openXmax - 6, DOOR_THICK, 2e-3) && openZmin >= 5 && openZmin < 5.01,
    `开门面板旋转贴西缘（xmax-6=${openXmax - 6}, zmin=${openZmin}）`);
  ok(near(bedTop - 101, BED_HEIGHT, 2e-3), `床顶 9/16（实测 ${bedTop - 101}）`);
}

// ── ④ 碰撞级 ──
{
  const { Physics } = await import('../src/player/Physics.js');
  const world = new World(20250903);
  world.ensureChunk(0, 0);
  const S = BlockRegistry.getId('stone');
  for (let x = 2; x <= 8; x++) for (let z = -6; z <= 8; z++) world.setBlock(x, 100, z, S, false);
  world.setBlock(5, 101, 5, doorId('oak_door', 'lower', 'n', false), false);
  world.setBlock(5, 102, 5, doorId('oak_door', 'upper', 'n', false), false);
  const phys = new Physics(world);
  const mk = () => ({ position: { x: 5.5, y: 101, z: 7.5 }, velocity: { x: 0, y: 0, z: 0 }, half: 0.3, height: 1.8, onGround: false, gliding: false });

  const p1 = mk();
  for (let i = 0; i < 120; i++) phys.moveAxis(p1, 'z', -4 / 60, 0.3, 1.8);
  ok(p1.position.z > 5.2 && p1.position.z < 6, `关门挡人（停在 ${p1.position.z.toFixed(3)}）`);

  world.setBlock(5, 101, 5, doorId('oak_door', 'lower', 'n', true), false);
  world.setBlock(5, 102, 5, doorId('oak_door', 'upper', 'n', true), false);
  const p2 = mk();
  for (let i = 0; i < 120; i++) phys.moveAxis(p2, 'z', -4 / 60, 0.3, 1.8);
  ok(p2.position.z < 4.9, `开门可过门格（穿到 ${p2.position.z.toFixed(3)}）`);

  world.setBlock(5, 101, 5, BlockRegistry.getId('oak_door'), false);
  world.setBlock(5, 102, 5, BlockRegistry.getId('oak_door_upper'), false);
  world.setBlock(7, 101, 5, bedId('foot', 'n'), false);
  world.setBlock(7, 101, 4, bedId('head', 'n'), false);
  const p3 = mk(); p3.position.x = 7.5; p3.position.z = 7.5;
  for (let i = 0; i < 120; i++) phys.moveAxis(p3, 'z', -4 / 60, 0.3, 1.8);
  ok(near(p3.position.y, 101 + BED_HEIGHT, 2e-3), `auto-jump 直接走上床（y=${p3.position.y.toFixed(4)}）`);

  // cellBox 换算
  const d = BlockRegistry.getById(BlockRegistry.getId('oak_door'));
  const box = cellBox(d, 10, 20, 30);
  ok(near(box[5] - 30, DOOR_THICK) && near(box[4] - 20, 1), 'cellBox → 世界坐标 AABB');
  ok(cellBox(BlockRegistry.getById(S), 0, 0, 0) === null, '无 shape 方块 cellBox = null（满格路径）');
}

// ── ⑤ 睡眠与形制交互源码绊线 ──
{
  const gm = srcOf('../src/player/Game.js');
  const pm = srcOf('../src/player/Placement.js'); // 轮 8 步 6：放置/容器域已迁出 Game（形制放置）
  const icm = srcOf('../src/player/InteractionController.js'); // 轮 8 步 8：鼠标交互域已迁出 Game（右键/放置/破坏分支）
  ok(icm.includes("g.world.dimension !== 'overworld'") && icm.includes("pendingExplosions.push"), '床：非主世界引爆（爆炸粒子出口）');
  ok(icm.includes('g._hostileNearby(8)'), '床：8 格敌对怪拒绝入睡');
  ok(icm.includes('g.sleepOverlay.show('), '床：黑屏过渡跳时间（废除瞬跳）');
  ok(gm.includes("bedDef.part === 'bed_foot' || bedDef.part === 'bed_head'"), 'respawn：床失效校验');
  ok(icm.includes('g._removeShapedPartner(def,'), '破坏：门/床任一半连动另一半');
  ok(icm.includes('g._tryPlaceShaped(placeX, placeY, placeZ, blockDef)'), '放置：形制多格分支');
  ok(icm.includes("furnaceDef.part === 'door_lower' || furnaceDef.part === 'door_upper' || furnaceDef.part === 'trapdoor'"), '右键：门/活板门开关分支');
  ok(pm.includes('doorId(blockDef.baseBlock'), '放置：门用状态 id 家族');

  const rsSrc = srcOf('../src/core/RedstoneSystem.js');
  ok(rsSrc.includes('setDoorOpen(x, y, z, !def.open)'), '红石：整扇切换');
  ok(!rsSrc.includes('直接移除门方块'), '红石：删除式开门已废除');

  const reg = srcOf('../src/core/BlockRegistry.js');
  for (const field of ['shape', 'part', 'open', 'baseBlock']) {
    ok(reg.includes(`${field}: def.${field}`), `BlockRegistry 白名单透传 ${field}`);
  }
  // B28：facing 改为"显式 facing 优先，未给但给了 front 时按朝北"的推导（仍是白名单字段）
  ok(reg.includes('const facing = def.facing') && /\bfacing,\n/.test(reg), 'BlockRegistry 白名单透传 facing');
  const wsrc = srcOf('../src/core/World.js');
  ok(wsrc.includes("sDef.part === 'door_lower'"), 'finalize：旧存档单格门迁移扫描');
  const vil = srcOf('../src/world/structures/village.js');
  ok(vil.includes("doorId('oak_door', 'lower', facing, false)"), '村庄：双格门带朝向');

  const en = srcOf('../src/i18n/locales/en.js');
  ok(en.includes("'You may not rest now; there are monsters nearby'"), 'en：怪物邻近提示');
  ok(en.includes("'Beds refuse to rest in this dimension — BOOM!'"), 'en：维度爆炸提示');
  ok(en.includes("'Your bed is missing or was lost. Returning to world spawn'"), 'en：床失效提示');
}
});

// ── build28-block-textures ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 28 方块材质（定向面/多面纠偏）批次回归（node 直跑，无需服务器）
// 断言：
//   ① 注册与 ID 稳定：家族规模（箱子 4/熔炉 8/头颅 4/红石灯 2）、本名语义不变、
//     新增变体一律尾部追加（既有方块 ID 零漂移）、Uint8 上限、front/faceTex/icon/facingBase/lit 白名单透传
//   ② 定向面解析：front 纹理只出现在 facing 面，其余三面为 side；图标取定向面（UI 可见正面）
//   ③ 几何级：ChunkMesh 逐面取纹理（四朝向箱子六面 UV 实测）
//   ④ 多面纠偏：耕地/仙人掌/西瓜/音符盒/信标/潜影盒/活塞头/砂岩/石英 顶≠侧；
//     全局 SVG 引用完整性（防 fallback 到整图集）
//   ⑤ 行为级：红石灯充能切换（真 World + RedstoneSystem）、熔炉点燃态 id 互转、
//     掉落/取物/召唤/联机的家族判定与工具门控（源码绊线）
const { readFileSync } = await import('fs');
const { World } = await import('../src/core/World.js');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { BlockSVGDefinitions } = await import('../src/blocks/BlockDefs.js');
const { RedstoneSystem } = await import('../src/core/RedstoneSystem.js');
const { facingId, furnaceLitId } = await import('../src/core/blockShape.js');
const { ok, finish } = await import('./harness.mjs');

function srcOf(path) { return readFileSync(new URL(path, import.meta.url), 'utf-8'); }
const id = (n) => BlockRegistry.getId(n);
const def = (n) => BlockRegistry.getById(id(n));

// ── ① 注册家族 / ID 稳定 / 白名单透传 ──
{
  const all = BlockRegistry.all();
  ok(all.length >= 211, `方块总数 ≥ 211（当前 ${all.length}）`);
  ok(Math.max(...all.map((b) => b.id)) <= 255, '最大方块 ID 不超 Uint8 上限 255');

  // 新增状态变体只能追加在尾部：既有方块 ID 必须逐字节不动（旧存档/联机账本按数字 ID 存）
  const PINNED = {
    stone: 1, grass_block: 2, furnace: 71, cactus: 91, melon: 93, redstone_lamp: 107,
    piston_head: 115, oak_door: 118, chest: 170, shulker_box: 171, farmland: 172,
    note_block: 158, wither_skeleton_skull: 182, beacon: 183, whale_bone_block: 196,
  };
  for (const [name, want] of Object.entries(PINNED)) {
    ok(id(name) === want, `ID 零漂移：${name} = ${want}（当前 ${id(name)}）`);
  }

  const fam = (base) => all.filter((b) => b.name === base || b.baseBlock === base);
  ok(fam('chest').length === 4, `箱子家族 4 状态（当前 ${fam('chest').length}）`);
  ok(fam('furnace').length === 8, `熔炉家族 8 状态（4 朝向 × 未点燃/点燃，当前 ${fam('furnace').length}）`);
  ok(fam('wither_skeleton_skull').length === 4, `凋灵头颅家族 4 状态（当前 ${fam('wither_skeleton_skull').length}）`);
  ok(fam('redstone_lamp').length === 2, `红石灯家族 2 状态（当前 ${fam('redstone_lamp').length}）`);

  // 本名语义（旧存档/结构/账本零迁移）
  const chest0 = def('chest');
  ok(chest0.facing === 'n' && chest0.facingBase === 'chest' && chest0.baseBlock === 'chest',
    'chest 本名 = 朝北 + 放置朝向家族基名');
  const fur0 = def('furnace');
  ok(fur0.facing === 'n' && fur0.lit === false && fur0.light === 0, 'furnace 本名 = 朝北/未点燃/不发光');
  const lamp0 = def('redstone_lamp');
  ok(lamp0.lit === false && lamp0.light === 0, 'redstone_lamp 本名 = 未充能（light 0，此前恒亮 15）');
  const lamp1 = def('redstone_lamp_lit');
  ok(lamp1.lit === true && lamp1.light === 15 && lamp1.baseBlock === 'redstone_lamp',
    'redstone_lamp_lit = 充能态（light 15）且回指基础名');
  const skull0 = def('wither_skeleton_skull');
  ok(skull0.facing === 'n' && skull0.baseBlock === 'wither_skeleton_skull', '头颅本名 = 朝北');

  // 白名单透传（B26 fluidType / B27 shape 同款陷阱：新增字段漏加白名单会被静默丢弃）
  const chestE = BlockRegistry.getById(facingId('chest', 'e'));
  ok(chestE && chestE.facing === 'e', 'facing 白名单透传（chest_e）');
  ok(chestE.front === 'chest_front' && !!chestE.faceTex, 'front / faceTex 白名单透传');
  ok(chestE.icon === 'chest_front', 'icon 白名单透传（取定向面）');
  ok(chestE.facingBase === null && chestE.baseBlock === 'chest', '变体不再带 facingBase（只有本名带）');
  const furLit = BlockRegistry.getById(facingId('furnace_lit', 'w'));
  ok(furLit && furLit.lit === true && furLit.facing === 'w' && furLit.light === 13,
    'lit / light / facing 三字段透传（furnace_lit_w）');
  const farm = def('farmland');
  ok(farm.icon === 'farmland', 'icon 显式覆盖透传（耕地图标不被 side=dirt 顶掉）');
}

// ── ② 定向面解析 + 图标 ──
{
  const DIRS = ['n', 's', 'e', 'w'];
  const OPP = { n: 's', s: 'n', e: 'w', w: 'e' };
  for (const base of ['chest', 'furnace', 'furnace_lit', 'wither_skeleton_skull']) {
    for (const facing of DIRS) {
      const b = BlockRegistry.getById(facingId(base, facing));
      ok(!!b, `${base} 朝向 ${facing} 已注册`);
      ok(b.faceTex && b.faceTex[facing] === b.front, `${base}_${facing}：front 纹理落在 facing 面`);
      for (const d of DIRS) {
        if (d === facing) continue;
        ok(b.faceTex[d] === b.side, `${base}_${facing}：${d} 面用 side（非正面）`);
      }
      ok(OPP[facing] !== facing && b.faceTex[OPP[facing]] === b.side,
        `${base}_${facing}：背面不是正面纹理（旧版前后左右同一张图）`);
    }
  }
  // 无定向面的方块不应生成 faceTex（避免影响既有 UV 路径）
  ok(def('stone').faceTex === null && def('oak_log').faceTex === null, '非定向面方块 faceTex 为 null');
  // 四面朝向下 front 纹理互不相同地落在不同面
  const seen = new Set();
  for (const facing of DIRS) {
    const b = BlockRegistry.getById(facingId('chest', facing));
    const key = DIRS.findIndex((d) => b.faceTex[d] === b.front);
    seen.add(key);
  }
  ok(seen.size === 4, '箱子四朝向的正面落在四个不同面');
}

// ── ③ 几何级：ChunkMesh 逐面取纹理（四朝向箱子） ──
{
  const { ChunkMeshBuilder } = await import('../src/render/ChunkMesh.js');
  const THREE = await import('three');
  const world = new World(20250903);
  world.ensureChunk(0, 0);
  // 四朝向箱子悬空摆放（六面均无邻居遮挡，保证 6 面全部生成）
  const spots = [['n', 2, 2], ['s', 6, 2], ['e', 2, 6], ['w', 6, 6]];
  for (const [facing, x, z] of spots) world.setBlock(x, 120, z, facingId('chest', facing), false);
  // 多面纠偏样块：耕地在顶面用 farmland、侧面用 dirt
  world.setBlock(10, 120, 10, id('farmland'), false);

  const uvRects = new Map();
  for (const n of ['chest_front', 'chest_side', 'chest_top', 'chest_bottom', 'farmland', 'dirt']) {
    uvRects.set(n, { u0: 0.01 * (uvRects.size + 1), v0: 0.5, u1: 0.01 * (uvRects.size + 1) + 0.005, v1: 0.55 });
  }
  const builder = new ChunkMeshBuilder(world, new THREE.Texture(), uvRects, new THREE.Texture());
  const c = world.ensureChunk(0, 0);
  builder._fillCache(c); builder._fillLightCaches(c); builder._refreshOpaqueLUT();
  const out = builder._collectData(c);
  ok(!!out.solid, 'solid 几何存在');

  const pos = out.solid.position, nor = out.solid.normal, uv = out.solid.uv;
  const texAt = (u0, u1, v0, v1) => {
    for (const [name, r] of uvRects) {
      if (Math.abs(u0 - r.u0) < 1e-6 && Math.abs(u1 - r.u1) < 1e-6 &&
          Math.abs(v0 - r.v0) < 1e-6 && Math.abs(v1 - r.v1) < 1e-6) return name;
    }
    return '?';
  };
  const FACE_KEY = { '1,0,0': 'e', '-1,0,0': 'w', '0,1,0': 'top', '0,-1,0': 'bottom', '0,0,1': 's', '0,0,-1': 'n' };
  // 逐面（4 顶点一组）反查：该面属于哪个方块格、法线方向、所用纹理矩形
  const facesOf = (bx, by, bz) => {
    const got = {};
    for (let i = 0; i < pos.length; i += 4) {
      let minX = Infinity, minY = Infinity, minZ = Infinity;
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
      for (let k = 0; k < 4; k++) {
        const px = pos[(i + k) * 3], py = pos[(i + k) * 3 + 1], pz = pos[(i + k) * 3 + 2];
        minX = Math.min(minX, px); maxX = Math.max(maxX, px);
        minY = Math.min(minY, py); maxY = Math.max(maxY, py);
        minZ = Math.min(minZ, pz); maxZ = Math.max(maxZ, pz);
        u0 = Math.min(u0, uv[(i + k) * 2]); u1 = Math.max(u1, uv[(i + k) * 2]);
        v0 = Math.min(v0, uv[(i + k) * 2 + 1]); v1 = Math.max(v1, uv[(i + k) * 2 + 1]);
      }
      const E = 1e-6;
      if (minX < bx - E || maxX > bx + 1 + E || minY < by - E || maxY > by + 1 + E ||
          minZ < bz - E || maxZ > bz + 1 + E) continue;
      const key = FACE_KEY[`${nor[i * 3]},${nor[i * 3 + 1]},${nor[i * 3 + 2]}`];
      if (key) got[key] = texAt(u0, u1, v0, v1);
    }
    return got;
  };
  for (const [facing, x, z] of spots) {
    const got = facesOf(x, 120, z);
    ok(got[facing] === 'chest_front', `箱子(朝${facing}) 的 ${facing} 面用 chest_front（实测 ${got[facing]}；${JSON.stringify(got)}）`);
    for (const d of ['n', 's', 'e', 'w']) {
      if (d === facing) continue;
      ok(got[d] === 'chest_side', `箱子(朝${facing}) 的 ${d} 面用 chest_side（实测 ${got[d]}）`);
    }
    ok(got.top === 'chest_top' && got.bottom === 'chest_bottom',
      `箱子(朝${facing}) 顶/底面分别为盖板/底板（实测 ${got.top}/${got.bottom}）`);
  }
  {
    const got = facesOf(10, 120, 10);
    ok(got.top === 'farmland' && got.e === 'dirt', `耕地顶面 farmland / 侧面 dirt（实测 ${got.top}/${got.e}）`);
  }
}

// ── ④ 多面纠偏清单 + SVG 引用完整性 ──
{
  const MULTI = {
    farmland: { top: 'farmland', side: 'dirt' },
    cactus: { top: 'cactus_top', side: 'cactus' },
    melon: { top: 'melon_top', side: 'melon' },
    note_block: { top: 'note_block_top', side: 'note_block_side' },
    sandstone: { top: 'sandstone_top', side: 'sandstone' },
    red_sandstone: { top: 'red_sandstone_top', side: 'red_sandstone' },
    quartz_block: { top: 'quartz_block_top', side: 'quartz_block' },
  };
  for (const [name, want] of Object.entries(MULTI)) {
    const b = def(name);
    ok(b.top === want.top && b.side === want.side, `${name} 顶/侧分离（${b.top}/${b.side}）`);
    ok(b.top !== b.side, `${name} 顶面不再与侧面同图`);
  }
  for (const name of ['beacon', 'shulker_box', 'piston_head']) {
    const b = def(name);
    ok(b.top !== b.side && b.side !== b.bottom && b.top !== b.bottom,
      `${name} 三面互异（${b.top}/${b.side}/${b.bottom}）`);
  }
  // 全局：所有方块引用的纹理键必须在 SVG 表内（缺键 → ChunkMesh fallback 整图集，方块糊成拼图）
  const svgKeys = new Set(Object.keys(BlockSVGDefinitions));
  const missing = [];
  for (const b of BlockRegistry.all()) {
    if (b.id === 0) continue; // 空气不渲染、无贴图（注册表按名兜底为 'air'）
    for (const t of [b.top, b.side, b.bottom, b.front]) {
      if (t && !svgKeys.has(t)) missing.push(`${b.name}:${t}`);
    }
  }
  ok(missing.length === 0, `全部方块纹理键都在 SVG 表内（缺 ${missing.length}：${missing.slice(0, 4).join(',')}）`);
  ok(BlockRegistry.all().filter((b) => b.id > 0 && b.front).every((b) => svgKeys.has(b.front)),
    '定向面纹理键全部存在');
  // SVG 值必须是可渲染的 <svg> 字符串：纹理函数漏 pixelSvg（返回像素数组）时
  // svgToImage 的 img.onerror 会让图集构建 reject → Game.start 整体失败（本批真踩到）
  const badSvg = [];
  for (const [k, v] of Object.entries(BlockSVGDefinitions)) {
    if (typeof v !== 'string' || !v.startsWith('<svg')) { badSvg.push(`${k}:非svg(${Array.isArray(v) ? 'array' : typeof v})`); continue; }
    if (/NaN|undefined/.test(v)) badSvg.push(`${k}:NaN`);
    if (!v.includes('<rect ')) badSvg.push(`${k}:空图`);
  }
  ok(badSvg.length === 0, `全部 SVG 可渲染（异常 ${badSvg.length}：${badSvg.slice(0, 4).join(',')}）`);
  // 新批纹理逐个点名（漏 pixelSvg 的高危面）
  for (const k of ['chest_front', 'chest_top', 'chest_bottom', 'chest_side', 'furnace_front',
    'furnace_front_lit', 'furnace_side', 'furnace_top', 'wither_skull_front', 'wither_skull_side',
    'wither_skull_top', 'redstone_lamp', 'redstone_lamp_lit', 'cactus_top', 'melon_top',
    'note_block_top', 'note_block_side', 'beacon_top', 'beacon_side', 'beacon_bottom',
    'shulker_box_top', 'shulker_box_side', 'shulker_box_bottom', 'piston_head_top',
    'piston_head_side', 'piston_head_bottom', 'sandstone_top', 'red_sandstone_top', 'quartz_block_top']) {
    ok(typeof BlockSVGDefinitions[k] === 'string' && BlockSVGDefinitions[k].startsWith('<svg'),
      `${k} 为可渲染 SVG 字符串`);
  }
}

// ── ⑤ 红石灯充能切换（真 World + RedstoneSystem 行为级） ──
{
  const world = new World(20250903);
  world.ensureChunk(0, 0);
  const S = id('stone');
  for (let x = 0; x <= 15; x++) for (let z = 0; z <= 15; z++) world.setBlock(x, 100, z, S, false);
  world.setBlock(4, 101, 4, id('lever'), false);
  world.setBlock(5, 101, 4, id('redstone_wire'), false);
  world.setBlock(6, 101, 4, id('redstone_lamp'), false);
  const rs = new RedstoneSystem(world);
  ok(rs.onBlockInteract(4, 101, 4, id('lever')), '拉杆可交互');
  for (let i = 0; i < 8; i++) rs.update(0.05);
  ok(world.getBlock(6, 101, 4) === id('redstone_lamp_lit'), '充能 → 红石灯变充能态方块');
  ok(rs.onBlockInteract(4, 101, 4, id('lever')), '拉杆再次切换');
  for (let i = 0; i < 8; i++) rs.update(0.05);
  ok(world.getBlock(6, 101, 4) === id('redstone_lamp'), '断能 → 红石灯回未充能态');
  ok(rs.setLampLit(6, 101, 4, true) === true && rs.setLampLit(6, 101, 4, true) === false,
    'setLampLit：首次切换成功、同态重复调用不写方块');
  ok(rs.setLampLit(6, 100, 4, true) === false, 'setLampLit：非红石灯方块拒绝');
}

// ── ⑥ 熔炉点燃态 id 互转 + 家族 id 查询 ──
{
  ok(facingId('chest', 'n') === id('chest'), 'facingId：朝北 = 家族本名');
  for (const f of ['s', 'e', 'w']) ok(facingId('chest', f) === id(`chest_${f}`), `facingId：chest_${f}`);
  ok(facingId('furnace_lit', 'n') === id('furnace_lit'), 'facingId：furnace_lit 本名');
  ok(furnaceLitId('e', true) === id('furnace_lit_e') && furnaceLitId('e', false) === id('furnace_e'),
    'furnaceLitId：同朝向两态互转');
  ok(facingId('no_such_family', 'e') === 0, 'facingId：未注册家族返回 0');
}

// ── ⑦ 源码绊线：放置朝向 / 家族判定 / 工具门控 / 熔炉点燃同步 ──
{
  const gm = srcOf('../src/player/Game.js');
  const pm = srcOf('../src/player/Placement.js'); // 轮 8 步 6：放置/容器域已迁出 Game（熔炉点燃态同步）
  const icm = srcOf('../src/player/InteractionController.js'); // 轮 8 步 8：鼠标交互域已迁出 Game（右键/放置/破坏分支）
  ok(icm.includes('blockDef.facingBase'), '放置：定向面方块按玩家方位换态');
  ok(icm.includes('g._facingTowardPlayer(placeX, placeZ)'), '放置：正面朝玩家');
  // 家族判定用「按 baseBlock 认家族 + 清容器账本的调用存在」两条断言，避免家族一扩容就打破字面量钉值
  ok(icm.includes("def.baseBlock === 'chest'"), '破坏：箱子家族判定（按 baseBlock，非 name）');
  ok(icm.includes('g._breakChest(hit.block'), '破坏：箱子/漏斗家族清容器账本');
  ok(icm.includes("if (def.baseBlock === 'furnace') g._breakFurnace"), '破坏：熔炉家族判定');
  ok(!gm.includes("if (def.name === 'chest') this._breakChest"), '破坏：旧 name === chest 判定已废除');
  ok(icm.includes("furnaceDef.baseBlock === 'furnace'"), '右键：熔炉家族判定');
  ok(icm.includes("targetDef.baseBlock === 'chest'"), '右键：箱子家族判定');
  ok(gm.includes('const isSkull = (id) =>'), '凋灵召唤：头颅家族判定（四朝向可召唤）');
  ok(gm.includes('const hit = isSkull(placed)'), '凋灵召唤：判层也走家族判定（非基名 === SKULL）');
  ok(!gm.includes('const hit = placed === SKULL'), '凋灵召唤：旧 placed === SKULL 判层已废除');
  ok(gm.includes("d.baseBlock === 'wither_skeleton_skull'"), '凋灵召唤：按 baseBlock 认头颅');
  ok(pm.includes('g._syncFurnaceLit(key, st)'), '熔炉：燃烧边沿同步点燃态方块');
  // B36 F-2：进度与产出归服务器——客户端 updateFurnaces 整段早退（旧的 isClient 门控已废除）
  ok(pm.includes('if (g.networkMode) return;'), '熔炉：联机时进度归服务器（客户端不推进不产出）');
  ok(!pm.includes('const isClient = !!(g.networkMode'), '熔炉：旧的 isClient 半程门控已废除');
  ok(pm.includes('furnaceLitId(def.facing'), '熔炉：点燃态 id 保留朝向');
  ok(gm.includes('(def && def.baseBlock) || BlockRegistry.getNameById'), '中键取物：家族态映射回基础物品');
  ok(/if \(def\.minTier > 0\) \{\s*\n\s*const held = this\._heldToolItem\(\);\s*\n\s*if \(!held \|\| held\.tool !== def\.tool \|\| \(held\.tier \|\| 0\) < def\.minTier\) return \[\];/.test(gm),
    '掉落：家族态方块同样受工具门控（熔炉需镐）');

  const rs = srcOf('../src/core/RedstoneSystem.js');
  ok(rs.includes('def.baseBlock === REDSTONE_LAMP'), '红石：红石灯按家族判定');
  ok(rs.includes('this.setLampLit(x, y, z, isPowered)'), '红石：充能边沿切换灯态');
  ok(rs.includes("BlockRegistry.getId(lit ? `${REDSTONE_LAMP}_lit` : REDSTONE_LAMP)"), '红石：灯态 id 双向');

  const nm = srcOf('../src/net/NetworkManager.js');
  ok(nm.includes("oldDef.baseBlock === 'chest'"), '联机：远端挖箱按家族清容器缓存');

  const reg = srcOf('../src/core/BlockRegistry.js');
  for (const field of ['front', 'icon', 'facingBase']) {
    ok(reg.includes(`${field}: def.${field}`) || reg.includes(`${field} = def.${field}`) || reg.includes(`${field} ||`),
      `BlockRegistry 白名单透传 ${field}`);
  }
  ok(reg.includes('lit: def.lit ?? false'), 'BlockRegistry 白名单透传 lit');

  const cm = srcOf('../src/render/ChunkMesh.js');
  ok(cm.includes("key: 'e'") && cm.includes("key: 'n'"), 'ChunkMesh：FACES 带方向键');
  ok(cm.includes('def.faceTex[face.key]'), 'ChunkMesh：逐面取 faceTex');

  // UI 图标链：B29 起收敛到 BlockIcon 统一入口——7 个渲染点必须委托 BlockIcon，
  // 且 BlockIcon 兜底链保留定向面优先（否则箱子图标变成没有锁扣的木板）
  const ICON_SITES = ['../src/ui/TradeScreen.js', '../src/ui/FurnaceScreen.js', '../src/ui/Hotbar.js',
    '../src/ui/ChestScreen.js', '../src/ui/InventoryScreen.js', '../src/ui/RecipeViewer.js',
    '../src/render/RemoteHotbarSprite.js'];
  for (const f of ICON_SITES) {
    const src = srcOf(f);
    ok(src.includes("from '../render/BlockIcon.js'") || src.includes("from './BlockIcon.js'"),
      `${f} 图标链已委托 BlockIcon`);
  }
  const bi = srcOf('../src/render/BlockIcon.js');
  ok(bi.includes('block.icon || block.side || block.top'), 'BlockIcon 兜底链仍优先定向面');
  ok(bi.includes('def.front || def.side'), 'BlockIcon 等轴取面走 front 优先');
  let legacySites = 0;
  for (const f of ICON_SITES) {
    if (srcOf(f).includes('block.icon || block.side || block.top')) legacySites++;
  }
  ok(legacySites === 0, `7 个渲染点均不再自带旧取纹链（残留 ${legacySites}）`);
  ok(!srcOf('../src/ui/Hotbar.js').includes('const texName = block.side || block.top'), 'Hotbar 旧图标链已废除');
}
});

// ── build29-rename-icons ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 29 批次回归（node 直跑，无需服务器）
// 断言：
//   ① 更名落地：BUILD=29、VERSION_LABEL="Tiderift Beta Build 29"、src/ 全目录无 CubeWorld 残留、
//     index.html 标题/favicon、MenuScreen logo、package.json、README 徽章与仓库 URL、admin.html 面板标题
//   ② 创造模式技术性方块过滤：流体/流动等级/状态家族变体（baseBlock）/传送门/作物阶段/活塞头/气流
//     全部被 isTechnicalBlock 拦截；内容方块（含 farmland/红石件/石碑/祭坛）保留；类JEI 面板不受影响
//   ③ 图标形制判定 isIsoBlock：满格立方 → 等轴三面；cross/portal/flat/shape/流体 → 单面平铺
//   ④ 等轴可渲染性：全部 iso 方块的 top/front/side 贴图在 BlockSVGDefinitions 内齐备（永不走平铺兜底）
//   ⑤ 统一绘制入口绊线：7 个调用站委托 BlockIcon；旧 `block.icon || block.side || block.top` 全局仅剩
//     BlockIcon 兜底一处；Hotbar 过期守卫在位；等轴矩阵/压暗/缓存关键行在位
const { readFileSync, readdirSync, statSync } = await import('fs');
const { join, dirname } = await import('path');
const { fileURLToPath } = await import('url');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { ItemRegistry } = await import('../src/core/ItemRegistry.js');
await import('../src/items/ItemDefs.js');
const { BlockSVGDefinitions } = await import('../src/blocks/BlockDefs.js');
const { isTechnicalBlock, isIsoBlock } = await import('../src/core/ItemCategories.js');
const { ok, finish } = await import('./harness.mjs');

function srcOf(path) { return readFileSync(new URL(path, import.meta.url), 'utf-8'); }
const def = (n) => BlockRegistry.getById(BlockRegistry.getId(n));

// ── ① 更名落地 ──
ok(srcOf('../src/version.js').includes('`Tiderift Beta Build ${BUILD}`'), 'version.js 模板为 Tiderift Beta Build');

// src/ 全目录无 CubeWorld 残留（改名完整性；历史名称只允许留在 docs/AGENTS/README 的叙述里）
const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
const jsFiles = [];
(function walk(dir) {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (f.endsWith('.js')) jsFiles.push(p);
  }
})(root);
for (const p of jsFiles) {
  const text = readFileSync(p, 'utf-8');
  ok(!text.includes('CubeWorld'), `src/${p.split('/src/')[1]} 无 CubeWorld 残留`);
}

const indexHtml = srcOf('../index.html');
ok(indexHtml.includes('<title>Tiderift</title>'), 'index.html 标题为 Tiderift');
// B62：favicon 换专用方形像素图标（横版 logo 缩到 16px 只剩糊块）
ok(indexHtml.includes('res/favicon.svg') && indexHtml.includes('res/favicon-32.png'),
  'index.html favicon 指向 B62 专用图标（SVG + PNG 兜底）');
ok(!indexHtml.includes('href="./res/logo-tiderift-js-edition.png"'), 'index.html 不再拿横版 logo 当图标');
const menuSrc = srcOf('../src/ui/MenuScreen.js');
ok(menuSrc.includes("logo-tiderift-js-edition.png"), 'MenuScreen 引用新 logo');
ok(menuSrc.includes('alt="Tiderift"'), 'MenuScreen logo alt 为 Tiderift');
ok(JSON.parse(srcOf('../package.json')).name === 'tiderift', 'package.json name = tiderift');
const readme = srcOf('../README.md');
ok(readme.includes('logo-tiderift-js-edition.png'), 'README 使用新 logo');
ok(!readme.includes('illagerCPR/CubeWorld'), 'README 无旧仓库 URL');
ok(readme.includes('illagerCPR/Tiderift'), 'README 徽章/仓库指向 Tiderift');
const adminHtml = srcOf('../server/admin.html');
ok(adminHtml.includes('Tiderift 服务器管理面板') && !adminHtml.includes('CubeWorld'), 'admin.html 面板标题已更名');

// ── ② 创造模式技术性方块过滤 ──
const TECHNICAL_EXPECT = [
  'water', 'lava', 'water_flow_1', 'water_flow_7', 'lava_flow_1', 'lava_flow_3', // 流体与流动等级
  'piston_head',                                                                  // 活塞头载体
  'end_portal', 'nether_portal', 'aether_portal', 'end_gateway', 'end_portal_frame_eye', // 传送门与嵌眼框架
  'wind_current',                                                                 // 气流载体
  'wheat_crop_0', 'wheat_crop_7',                                                 // 作物生长阶段
  'chest_s', 'chest_e', 'chest_w',                                                // B28 朝向家族
  'furnace_s', 'furnace_e', 'furnace_w', 'furnace_lit', 'furnace_lit_s', 'furnace_lit_e', 'furnace_lit_w',
  'wither_skeleton_skull_s', 'wither_skeleton_skull_e', 'wither_skeleton_skull_w',
  'redstone_lamp_lit',
  'oak_door_lower_s', 'oak_door_upper', 'oak_door_upper_n_open', 'oak_door_upper_w_open', // B27 门家族
  'iron_door_lower_w', 'iron_door_upper_e_open',
  'oak_trapdoor_s', 'oak_trapdoor_e_open', 'oak_trapdoor_w',
  'white_bed_foot_s', 'white_bed_head_e',
];
const CONTENT_EXPECT = [
  'stone', 'grass_block', 'glass', 'bedrock', 'snow_layer',
  'chest', 'furnace', 'white_bed', 'oak_door', 'iron_door', 'oak_trapdoor', 'shulker_box',
  'farmland', 'redstone_wire', 'redstone_torch', 'lever', 'piston', 'sticky_piston', 'tnt',
  'end_portal_frame', 'dragon_egg', 'end_crystal',
  'wind_stele', 'ember_stele', 'moss_stele', 'end_stele',          // 石碑家族
  'aether_altar', 'tide_altar', 'primordial_altar',                // 祭坛家族
  'star_marrow_block', 'cloud_wool', 'gale_block', 'whale_bone_block',
  'redstone_lamp', 'wither_skeleton_skull', 'note_block', 'beacon',
];
for (const n of TECHNICAL_EXPECT) {
  ok(def(n) && isTechnicalBlock(def(n)), `技术方块被过滤：${n}`);
}
for (const n of CONTENT_EXPECT) {
  ok(def(n) && !isTechnicalBlock(def(n)), `内容方块保留：${n}`);
}

// 创造列表模拟（InventoryScreen._renderCreativeGrid 同口径）
const creativeBlocks = BlockRegistry.all().filter((b) => b.name !== 'air' && !isTechnicalBlock(b));
const creativeNames = new Set(creativeBlocks.map((b) => b.name));
ok(creativeBlocks.length >= 100 && creativeBlocks.length <= 150, `创造方块数量合理（当前 ${creativeBlocks.length}）`);
ok(!creativeNames.has('water') && !creativeNames.has('piston_head') && !creativeNames.has('furnace_lit'),
  '创造列表不含技术方块样本');
ok(creativeNames.has('farmland') && creativeNames.has('chest') && creativeNames.has('redstone_wire'),
  '创造列表含内容方块样本');
// 桶类物品是物品不是方块——水/岩浆仍可经桶取用（物品路径不过滤）
ok(!!ItemRegistry.getByName('water_bucket') && !!ItemRegistry.getByName('lava_bucket'), '水桶/岩浆桶物品仍在');
// 类JEI 不受影响：RecipeViewer 不做技术过滤（全量方块列表原样）
ok(!srcOf('../src/ui/RecipeViewer.js').includes('isTechnicalBlock'), '类JEI 不做技术方块过滤');
ok(srcOf('../src/ui/InventoryScreen.js').includes('!isTechnicalBlock(b)'), '创造列表过滤在位');

// ── ③ 图标形制判定 ──
const ISO_EXPECT = ['stone', 'glass', 'oak_leaves', 'ice', 'cactus', 'chest', 'furnace',
  'wither_skeleton_skull', 'beacon', 'melon', 'pumpkin', 'note_block', 'piston', 'sticky_piston',
  'piston_head', 'crafting_table', 'sandstone', 'quartz_block', 'shulker_box', 'star_marrow_block',
  'whale_bone_block', 'mushroom_cap_red', 'end_crystal', 'snow_layer'];
const FLAT_EXPECT = ['torch', 'redstone_torch', 'redstone_wire', 'lever', 'stone_button', 'oak_button',
  'tall_grass', 'sunflower', 'red_mushroom', 'brown_mushroom', 'chorus_plant', 'chorus_flower',
  'lily_pad', 'wheat_crop_0', 'wind_current', 'oak_door', 'white_bed', 'oak_trapdoor',
  'water', 'lava', 'nether_portal', 'air'];
for (const n of ISO_EXPECT) ok(isIsoBlock(def(n)), `等轴图标：${n}`);
for (const n of FLAT_EXPECT) ok(!isIsoBlock(def(n)), `平铺图标：${n}`);
const isoCount = BlockRegistry.all().filter(isIsoBlock).length;
ok(isoCount >= 100, `等轴方块覆盖面（当前 ${isoCount}）`);

// ── ④ 等轴贴图齐备（全部 iso 方块永不走平铺兜底） ──
for (const b of BlockRegistry.all().filter(isIsoBlock)) {
  const front = b.front || b.side;
  ok(!!(BlockSVGDefinitions[b.top] && BlockSVGDefinitions[b.side] && BlockSVGDefinitions[front]),
    `等轴三面贴图齐备：${b.name}（top=${b.top} side=${b.side} front=${front}）`);
}

// ── ⑤ 统一绘制入口绊线 ──
const blockIcon = srcOf('../src/render/BlockIcon.js');
ok(blockIcon.includes('0.875, -0.5, 0.875, 0.5') && blockIcon.includes('0.875, 0.5, 0, 0.875'),
  '等轴 FACE_XFORMS 矩阵在位（2:1 dimetric）');
ok(blockIcon.includes("level: 1.0") && blockIcon.includes("level: 0.8") && blockIcon.includes("level: 0.6"),
  '面亮度三级（top 1.0 / 左 0.8 / 右 0.6，原版规则）');
ok(blockIcon.includes("'multiply'") && blockIcon.includes("'destination-in'"),
  '压暗用 multiply + destination-in 恢复 alpha');
ok(blockIcon.includes('`${name}@${size}`'), '图标缓存按 name@size 记账');
ok(blockIcon.includes('def.front || def.side'), '等轴取面走 B28 定向面（箱子/熔炉正面可见）');
ok(blockIcon.includes('isStale'), 'drawIconInto 支持过期守卫');
for (const f of ['src/ui/InventoryScreen.js', 'src/ui/Hotbar.js', 'src/ui/ChestScreen.js',
  'src/ui/FurnaceScreen.js', 'src/ui/TradeScreen.js', 'src/ui/RecipeViewer.js', 'src/render/RemoteHotbarSprite.js']) {
  ok(srcOf('../' + f).includes("from '../render/BlockIcon.js'") || srcOf('../' + f).includes("from './BlockIcon.js'"),
    `${f} 已委托 BlockIcon`);
}
ok(srcOf('../src/ui/Hotbar.js').includes('() => this._sig[i] !== sig'), 'Hotbar 过期守卫延续');
ok(srcOf('../src/render/RemoteHotbarSprite.js').includes('getBlockIcon(name, 32)'), '远端头顶快捷栏走等轴图标');
// 旧单面取纹链全局只剩 BlockIcon 兜底一处
let legacyCount = 0;
for (const p of jsFiles) {
  if (readFileSync(p, 'utf-8').includes('block.icon || block.side || block.top')) legacyCount++;
}
ok(legacyCount === 1, `旧取纹链仅剩 BlockIcon 兜底一处（当前 ${legacyCount}）`);
ok(/^\s*content\s/m.test(srcOf('../server/tests/run-all-tests.sh')), 'run-all-tests.sh 已登记本套件（content）');
});

// ── build46-grass-path ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 46 草径（村庄路面）批次回归（纯 node，不依赖服务器）
// 断言：
//   ① 注册与追加纪律：grass_path 在文件末尾追加（ID 222，既有 ID 零漂移）、显示名/硬度/工具/
//      transparent/icon/textures 三键正确，两个 SVG 键入表且顶面与 dirt 不同
//   ② 形制：PATH_SHAPE 满格 footprint + 顶面 15/16，cellBox 世界坐标一致（碰撞/渲染同源）
//   ③ 归位：创造栏分类 nature、非技术方块（玩家可见可放置）、等轴图标判定走单面平铺
//   ④ i18n：name 表 11 列、简体列与注册侧 displayName 一致
//   ⑤ 村庄路面：平原/沙漠两种变体的四条道路臂 3 宽全部是 grass_path（旧 coarse_dirt/sandstone 已退场）
//   ⑥ 铲子铺径：Game._tryFarmInteract 的铲子分支存在且带「上方空气」守卫（源码绊线）
const { readFileSync } = await import('fs');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { BlockSVGDefinitions } = await import('../src/blocks/BlockDefs.js');
const { PATH_HEIGHT, PATH_SHAPE, cellBox } = await import('../src/core/blockShape.js');
const { getItemCategory, isTechnicalBlock, isIsoBlock } = await import('../src/core/ItemCategories.js');
const { NAME_I18N } = await import('../src/i18n/names.js');
const { TerrainGenerator } = await import('../src/world/terrain.js');
await import('../src/items/ItemDefs.js');
await import('../src/world/structures/catalog.js');
const { ok, finish } = await import('./harness.mjs');

function srcOf(path) { return readFileSync(new URL(path, import.meta.url), 'utf-8'); }
const id = (n) => BlockRegistry.getId(n);
const def = (n) => BlockRegistry.getById(id(n));

// ── ① 注册 / 追加纪律 / 材质键 ──────────────────────────────────────────
{
  const gp = def('grass_path');
  ok(!!gp, 'grass_path 已注册');
  // 尾部追加：既有方块 ID 不得漂移（旧存档/联机账本按数字 ID 落盘），新方块取下一个空位
  ok(gp.id === 222, `grass_path ID = 222（当前 ${gp.id}）`);
  ok(id('stone') === 1 && id('farmland') === 172 && id('tide_plaque') === 221,
    '既有方块 ID 零漂移（stone=1 / farmland=172 / tide_plaque=221）');
  ok(gp.id > id('tide_plaque'), '草径排在上一批方块之后（尾部追加）');

  ok(gp.displayName === '草径', `显示名 草径（当前 ${gp.displayName}）`);
  ok(gp.tool === 'shovel' && Math.abs(gp.hardness - 0.55) < 1e-9, '铲子可挖 / 硬度 0.55');
  ok(gp.transparent === true, 'transparent（形制方块，邻居面不剔除、天光不阻断）');
  ok(gp.solid === true, 'solid（可站立、可碰撞）');
  ok(gp.top === 'grass_path_top' && gp.side === 'grass_path_side' && gp.bottom === 'dirt',
    `贴图三键 top/side/bottom = ${gp.top}/${gp.side}/${gp.bottom}`);
  ok(gp.icon === 'grass_path_top', `图标取顶面（非 side 泥土）：${gp.icon}`);
  ok(gp.renderType === 'cube' && !gp.fluid && !gp.baseBlock && !gp.light, '普通方块（非流体/非状态家族/不发光）');

  const topSvg = BlockSVGDefinitions.grass_path_top;
  const sideSvg = BlockSVGDefinitions.grass_path_side;
  ok(typeof topSvg === 'string' && topSvg.includes('<svg') && topSvg.length > 500, '顶面 SVG 已生成');
  ok(typeof sideSvg === 'string' && sideSvg.includes('<svg') && sideSvg.length > 500, '侧面 SVG 已生成');
  ok(topSvg !== BlockSVGDefinitions.dirt, '顶面不复用 dirt（踩实土 + 残草，看得出是路）');
  ok(typeof BlockSVGDefinitions.dirt === 'string', '底面复用已注册的 dirt 贴图键');
}

// ── ② 形制：满格 footprint + 顶面 15/16 ─────────────────────────────────
{
  ok(Math.abs(PATH_HEIGHT - 15 / 16) < 1e-12, `PATH_HEIGHT = 15/16（当前 ${PATH_HEIGHT}）`);
  ok(Array.isArray(PATH_SHAPE.from) && Array.isArray(PATH_SHAPE.to), 'PATH_SHAPE 为 AABB');
  ok(PATH_SHAPE.from.join(',') === '0,0,0', 'PATH_SHAPE 从格底起');
  ok(Math.abs(PATH_SHAPE.to[1] - 15 / 16) < 1e-12, 'PATH_SHAPE 顶面比整格低 1 像素');
  ok(PATH_SHAPE.to[0] === 1 && PATH_SHAPE.to[2] === 1, 'PATH_SHAPE 水平满格（3 宽道路无缝）');
  ok(def('grass_path').shape === PATH_SHAPE, '方块 shape 与 PATH_SHAPE 同源');

  const box = cellBox(def('grass_path'), 10, 64, -3);
  ok(!!box, 'cellBox 为形制方块返回 AABB');
  ok(box.join(',') === '10,64,-3,11,64.9375,-2', `cellBox 世界坐标正确（${box.join(',')}）`);
  ok(cellBox(def('stone'), 0, 0, 0) === null, '满格方块不分配 shape 盒（热路径零分配不变）');
}

// ── ③ 创造栏归位 / 图标形制 ─────────────────────────────────────────────
{
  const gp = def('grass_path');
  ok(isTechnicalBlock(gp) === false, '非技术方块（创造物品栏可见）');
  ok(getItemCategory('grass_path') === 'nature', `创造分类 nature（当前 ${getItemCategory('grass_path')}）`);
  ok(isIsoBlock(gp) === false, '非满格立方 → 图标走单面平铺（与门/床/耕地同款）');
  ok(gp.solid && !gp.fluid, '放置后是实心地面（村庄道路可走）');
}

// ── ④ i18n 十一语 ───────────────────────────────────────────────────────
{
  const row = NAME_I18N.grass_path;
  ok(Array.isArray(row) && row.length === 11, `names.js 11 列（当前 ${row ? row.length : 'missing'}）`);
  ok(row && row[0] === def('grass_path').displayName, `简体列与 displayName 一致（${row && row[0]}）`);
  ok(row && row[1] === '草徑' && row[2] === 'Grass Path' && row[4] === 'Grasweg', '繁中/英/德 三列填好');
}

// ── ⑤ 村庄路面：两种变体的四条道路臂全部是草径 ──────────────────────────
{
  const gen = new TerrainGenerator(20250903);
  const sm = gen.structureManager;
  let plains = null, desert = null;
  for (let cx = -14; cx <= 14 && !(plains && desert); cx++) {
    for (let cz = -14; cz <= 14 && !(plains && desert); cz++) {
      const rec = sm.ensureRecord('village', cx, cz);
      if (!rec) continue;
      if (rec.meta.variant === 'plains' && !plains) plains = rec;
      if (rec.meta.variant === 'desert' && !desert) desert = rec;
    }
  }
  ok(!!plains, '扫描区找到平原村庄');
  ok(!!desert, '扫描区找到沙漠村庄（两种变体都要换路面）');

  const pathId = id('grass_path');
  const oldIds = { coarse_dirt: id('coarse_dirt'), sandstone: id('sandstone') };
  for (const [label, rec] of [['plains', plains], ['desert', desert]]) {
    if (!rec) continue;
    const cells = new Map();
    for (const b of rec.blocks) cells.set(`${b[0]},${b[1]},${b[2]}`, b[3]);
    const { ax, az, groundY } = rec;
    let road = 0, bad = 0, old = 0;
    // 四臂：t=3..12（井口之外、道路中段），3 格宽
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      for (let t = 3; t <= 12; t++) {
        for (let w = -1; w <= 1; w++) {
          const px = dx ? ax + dx * t : ax + w;
          const pz = dz ? az + dz * t : az + w;
          const got = cells.get(`${px},${groundY},${pz}`) || 0;
          road++;
          if (got !== pathId) bad++;
          if (got === oldIds.coarse_dirt || got === oldIds.sandstone) old++;
        }
      }
    }
    ok(road === 120, `[${label}] 道路采样点 120（当前 ${road}）`);
    ok(bad === 0, `[${label}] 道路面全部为 grass_path（不符 ${bad}/${road}）`);
    ok(old === 0, `[${label}] 旧路面材质（coarse_dirt/sandstone）已从道路退场（残留 ${old}）`);
    const pathCount = rec.blocks.filter((b) => b[3] === pathId).length;
    ok(pathCount > 100, `[${label}] 村庄草径方块数 > 100（当前 ${pathCount}）`);
    // 地基/房屋材质不受影响：平原仍是圆石+橡木，沙漠仍是砂岩
    const baseId = id(rec.meta.variant === 'plains' ? 'cobblestone' : 'sandstone');
    ok(rec.blocks.some((b) => b[3] === baseId), `[${label}] 地基材质未被路面替换波及`);
  }

  const villageSrc = srcOf('../src/world/structures/village.js');
  ok((villageSrc.match(/path: blockId\('grass_path'\)/g) || []).length === 2,
    'village.js 两种变体的 path 都是 grass_path');
  ok(!villageSrc.includes("path: blockId('coarse_dirt')") && !villageSrc.includes("path: blockId('sandstone')"),
    '旧路面材质（coarse_dirt / sandstone）已移除');
}

// ── ⑥ 铲子铺径（源码绊线：右终端行为在 InteractionController→_tryFarmInteract）──
{
  const gameSrc = srcOf('../src/player/Game.js');
  const start = gameSrc.indexOf('_tryFarmInteract(hit, groundDef, sel) {');
  const end = gameSrc.indexOf('\n  // 末影水晶被击碎', start);
  ok(start > 0 && end > start, '定位 _tryFarmInteract 方法体');
  const body = start > 0 && end > start ? gameSrc.slice(start, end) : '';
  ok(body.includes("item.tool === 'shovel'"), '铲子工具判定在右键耕作链内');
  ok(body.includes("groundDef.name === 'coarse_dirt'"), '砂土也可拍成草径');
  ok(body.includes("BlockRegistry.getId('grass_path')"), '拍径写入 grass_path');
  ok(body.includes("this.world.getBlock(x, y + 1, z) === 0"), '上方须空气（不覆盖头顶方块）');
  ok((body.match(/this\.hand\.swing\(\)/g) || []).length >= 2, '铺径与锄地同样触发挥臂');
  // 锄地分支的语义未被改写（草/土 → 耕地）
  ok(body.includes("item.tool === 'hoe'") && body.includes("BlockRegistry.getId('farmland')"), '锄地分支保持原样');
}
});

// ── build47-grass-path-tex ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 47 草径改形（"发黄的草方块"）回归（纯 node，不依赖服务器）
// 断言：
//   ① 顶面读起来是"黄化的草"而不是土：r≈g、b 明显低、亮度与草方块同级；
//   ② 与草方块顶面同构但更黄（草方块 g-r ≈ 54，草径 g-r < 20），与 dirt 的褐色能区分；
//   ③ 侧面是"泥土 + 2~4px 黄草唇"的草方块形制：每一列顶部至少 2px 草唇、泥土从第 3~5 行才开始；
//   ④ 草唇与顶面同色系（同一常量源），不是"土路残草"那种零星绿点；
//   ⑤ 注册面零漂移：ID / 图标 / transparent / 贴图三键不变。
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { BlockSVGDefinitions } = await import('../src/blocks/BlockDefs.js');
const { ok, finish } = await import('./harness.mjs');

const px = (svg) => {
  const out = [];
  const re = /<rect x="(\d+)" y="(\d+)" width="1" height="1" fill="rgb\((\d+),(\d+),(\d+)\)"\/>/g;
  let m;
  while ((m = re.exec(svg))) out.push({ x: +m[1], y: +m[2], r: +m[3], g: +m[4], b: +m[5] });
  return out;
};
const mean = (list) => {
  const n = list.length || 1;
  const s = list.reduce((a, p) => ({ r: a.r + p.r, g: a.g + p.g, b: a.b + p.b }), { r: 0, g: 0, b: 0 });
  return { r: s.r / n, g: s.g / n, b: s.b / n };
};
const rows = (list, y0, y1) => list.filter((p) => p.y >= y0 && p.y <= y1);
const id = (n) => BlockRegistry.getId(n);
const def = (n) => BlockRegistry.getById(id(n));

// ── ① 顶面：黄化的草 ───────────────────────────────────────────────────
const top = px(BlockSVGDefinitions.grass_path_top);
const side = px(BlockSVGDefinitions.grass_path_side);
{
  ok(top.length === 256, `顶面 16×16 满像素（${top.length}）`);
  ok(side.length === 256, `侧面 16×16 满像素（${side.length}）`);

  const m = mean(top);
  ok(Math.abs(m.r - m.g) < 14, `顶面 r≈g（${m.r.toFixed(1)} / ${m.g.toFixed(1)}）→ 黄绿而非纯绿/褐`);
  ok(m.b < m.g * 0.62, `顶面蓝通道明显低（b=${m.b.toFixed(1)}，g×0.62=${(m.g * 0.62).toFixed(1)}）→ 暖黄`);
  ok(m.g > 120, `顶面亮度在草灰阶（g=${m.g.toFixed(1)} > 120）`);

  // 与草方块顶面比对：同构但更黄
  const grass = mean(px(BlockSVGDefinitions.grass_top));
  ok(grass.g - grass.r > 40, `对照：草方块顶面是绿的（g-r=${(grass.g - grass.r).toFixed(1)}）`);
  ok(m.g - m.r < 20, `草径顶面明显更黄（g-r=${(m.g - m.r).toFixed(1)} < 20）`);
  ok(Math.abs(m.g - grass.g) < 30, '亮度与草方块同级（不是把草压暗成土）');

  // 与 dirt 比对：褐 vs 黄
  const dirt = mean(px(BlockSVGDefinitions.dirt));
  ok(dirt.r - dirt.g > 30, `对照：dirt 是褐的（r-g=${(dirt.r - dirt.g).toFixed(1)}）`);
  ok(Math.abs(m.r - m.g) < Math.abs(dirt.r - dirt.g) / 2, '草径顶面与土路配色分得开（不再是压实土）');

  ok(BlockSVGDefinitions.grass_path_top !== BlockSVGDefinitions.grass_top, '顶面不复用草方块贴图（独立黄化版）');
  ok(BlockSVGDefinitions.grass_path_top !== BlockSVGDefinitions.dirt, '顶面不是土（B46 断言延续）');
  ok(BlockSVGDefinitions.grass_path_side !== BlockSVGDefinitions.grass_side, '侧面不复用草方块侧面');
}

// ── ② 侧面：泥土 + 2~4px 草唇（草方块形制）─────────────────────────────
{
  const isGrass = (p) => Math.abs(p.r - p.g) < 25 && p.b < p.g * 0.75;

  // 顶部两行：所有列都必须是草唇（草唇至少 2px）
  let lipOk = true;
  for (let x = 0; x < 16; x++) {
    for (const y of [0, 1]) {
      const p = side.find((q) => q.x === x && q.y === y);
      if (!p || !isGrass(p)) lipOk = false;
    }
  }
  ok(lipOk, '每一列的顶部 2px 都是黄草唇（草方块形制，不是 B46 的 1~2px 残草）');

  // 每列"泥土起点" = 草唇 + 过渡行，应在 3~5 行（= 2~4px 草唇 + 1 行过渡）
  const starts = [];
  for (let x = 0; x < 16; x++) {
    let s = -1;
    for (let y = 0; y < 16; y++) {
      const p = side.find((q) => q.x === x && q.y === y);
      if (p && p.r - p.g > 25) { s = y; break; } // 泥土：r 明显高于 g
    }
    starts.push(s);
  }
  ok(starts.every((s) => s >= 3 && s <= 5), `每列泥土起点在 3~5 行（实际 ${starts.join(',')}）`);
  ok(Math.min(...starts) === 3 && Math.max(...starts) === 5,
    `草唇深浅有参差（min=${Math.min(...starts)} / max=${Math.max(...starts)}）`);

  // 底部两行一定是泥土（r>g>b）
  const bottom = rows(side, 14, 15);
  ok(bottom.every((p) => p.r > p.g && p.g > p.b && p.r - p.g > 25), '底部是泥土（r>g>b）');
  const lip = rows(side, 0, 1);
  // 黄 vs 褐看"蓝通道占比"（黄的 b/g ≈ 0.49，褐 ≈ 0.67；绝对值因亮度不可比）
  ok(mean(lip).b / mean(lip).g < mean(bottom).b / mean(bottom).g,
    `草唇的蓝占比低于泥土（${(mean(lip).b / mean(lip).g).toFixed(2)} < ${(mean(bottom).b / mean(bottom).g).toFixed(2)}）`);
  ok(Math.abs(mean(lip).r - mean(top).r) < 30 && Math.abs(mean(lip).g - mean(top).g) < 30,
    '草唇与顶面同色系（r/g 相差 < 30）');
}

// ── ③ 注册面零漂移 ─────────────────────────────────────────────────────
{
  const gp = def('grass_path');
  ok(gp.id === 222, `grass_path 仍是 ID 222（当前 ${gp.id}）—— 只换贴图不重排方块表`);
  ok(gp.icon === 'grass_path_top', `图标仍取顶面（${gp.icon}）`);
  ok(gp.transparent === true, 'transparent 未被动到（形制方块必需）');
  ok(gp.top === 'grass_path_top' && gp.side === 'grass_path_side' && gp.bottom === 'dirt',
    '贴图三键保持不变');
}
});

// ── build43-save-transfer ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 43 单人存档导出/导入回归（纯 node，无需服务器）
// 覆盖：gzip 往返 / magic 识别三分支 / 信封与裸档兼容 / V1→V2 迁移 / 版本与跨版本拒绝 /
//       净化六类脏数据 / 原型污染 / 解压上限 / 文件名 / SaveSystem 槽位读写 / 摘要
const { readFileSync } = await import('node:fs');
await import('../src/blocks/BlockDefs.js');
await import('../src/items/ItemDefs.js');
const { zhTW } = await import('../src/i18n/locales/zh-TW.js');
const { en } = await import('../src/i18n/locales/en.js');
const { fr } = await import('../src/i18n/locales/fr.js');
const { de } = await import('../src/i18n/locales/de.js');
const { ja } = await import('../src/i18n/locales/ja.js');
const { ko } = await import('../src/i18n/locales/ko.js');
const { ar } = await import('../src/i18n/locales/ar.js');
const { ru } = await import('../src/i18n/locales/ru.js');
const { es } = await import('../src/i18n/locales/es.js');
const { pt } = await import('../src/i18n/locales/pt.js');
const { SaveSystem, normalizeSaveData, SAVE_VERSION } = await import('../src/core/SaveSystem.js');
const { buildSaveFile, decodeSaveFile, parseSaveText, sanitizeSaveData, makeFileName, summarize, formatBytes, isGzipBytes, gunzipBytes, SaveTransferError, SAVE_FILE_FORMAT, SAVE_FILE_VERSION, SAVE_IMPORT_ERROR_KEYS, MAX_UNCOMPRESSED_BYTES } = await import('../src/core/SaveTransfer.js');
const { BUILD } = await import('../src/version.js');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { ItemRegistry } = await import('../src/core/ItemRegistry.js');
const { ok, finish } = await import('./harness.mjs');

const STONE_ID = BlockRegistry.getId('stone');
ok(STONE_ID > 0, 'stone 已注册（前置条件）');
ok(BlockRegistry.getByName('stone') != null, 'stone 方块定义可取');

// ── localStorage 内存桩（SaveSystem 直接引用全局） ──
function makeStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
    clear: () => m.clear(),
  };
}
globalThis.localStorage = makeStorage();

// ── ① gzip 往返 ──
function sampleSave(extra = {}) {
  return {
    version: SAVE_VERSION,
    slot: 3,
    timestamp: 1762345678901,
    seed: 12345,
    dimension: 'overworld',
    gamemode: 'survival',
    cheatsEnabled: true,
    biomeScale: 'small',
    aetherDusk: false,
    player: {
      x: 12.5, y: 70, z: -3.25, yaw: 1.2, pitch: -0.4,
      health: 17, food: 14, saturation: 3, exhaustion: 0.5,
      xp: 42, xpLevel: 3, onFire: 0, airTicks: 300,
    },
    inventory: { slots: [{ n: 'stone', c: 12, d: null }], armor: [null, null, null, null] },
    dimensionBlocks: { overworld: { '0,64,0': STONE_ID } },
    dimensionContainers: { overworld: {} },
    dimensionFurnaces: { overworld: {} },
    dragonDefeated: false,
    finalePrimordial: null,
    finaleDone: false,
    emblemWorn: false,
    bedSpawn: null,
    redstone: null,
    journal: null,
    waymarks: null,
    ruins: null,
    races: null,
    blueprints: [],
    sky: { time: 0.5 },
    ...extra,
  };
}

{
  const file = await buildSaveFile(sampleSave(), { slot: 3, build: BUILD, now: 1762345678901, compress: true });
  ok(file.compressed === true, 'buildSaveFile 默认压缩');
  ok(isGzipBytes(file.bytes), '导出字节以 gzip magic 开头');
  ok(file.mime === 'application/gzip', '压缩文件 MIME 为 application/gzip');
  ok(file.fileName.endsWith('.tidersave'), '压缩导出扩展名 .tidersave');

  const decoded = await decodeSaveFile(file.bytes);
  ok(decoded.save.seed === 12345, 'gzip 往返：seed 一致');
  ok(decoded.save.player.x === 12.5 && decoded.save.player.pitch === -0.4, 'gzip 往返：玩家位姿一致');
  ok(decoded.save.dimensionBlocks.overworld['0,64,0'] === STONE_ID, 'gzip 往返：方块账本一致');
  ok(decoded.envelope.format === SAVE_FILE_FORMAT && decoded.envelope.fileVersion === SAVE_FILE_VERSION,
    '信封 format/fileVersion 正确');
  ok(decoded.envelope.build === BUILD, '信封记录导出时的 BUILD');
  ok(decoded.envelope.exportedAt === 1762345678901, '信封记录导出时间戳');
}

// ── ② 未压缩导出与裸档兼容 ──
{
  const file = await buildSaveFile(sampleSave(), { slot: 2, now: 1762345678901, compress: false });
  ok(!isGzipBytes(file.bytes), '未压缩导出不以 gzip magic 开头');
  ok(file.fileName.endsWith('.json'), '未压缩导出扩展名 .json');
  const decoded = await decodeSaveFile(file.bytes);
  ok(decoded.save.seed === 12345, '未压缩往返：seed 一致');

  // 裸存档（无信封）：直接给存档对象
  const bare = JSON.stringify(sampleSave({ slot: 5 }));
  const parsed = parseSaveText(bare);
  ok(parsed.envelope.build === 0, '裸存档视作 build 0（不触发跨版本拒绝）');
  ok(parsed.save.seed === 12345, '裸存档可直接解析');

  // 裸存档的 UTF-8 文本（模拟手工 .json 文件）
  const decodedBare = await decodeSaveFile(new TextEncoder().encode(bare));
  ok(decodedBare.save.seed === 12345, '裸存档文本可经 decodeSaveFile 识别');
}

// ── ③ V1 → V2 迁移 ──
{
  const v1 = {
    version: 1,
    seed: 777,
    gamemode: 'creative',
    modifiedBlocks: { '1,2,3': STONE_ID },
    containers: { '4,5,6': new Array(27).fill(null) },
    inventory: [{ n: 'stone', c: 1 }],
  };
  const migrated = normalizeSaveData(JSON.parse(JSON.stringify(v1)));
  ok(migrated.version === SAVE_VERSION, 'V1 迁移到 V2');
  ok(migrated.dimension === 'overworld', 'V1 迁移补 dimension');
  ok(migrated.dimensionBlocks.overworld['1,2,3'] === STONE_ID, 'V1 平铺方块进主世界桶');
  ok(Array.isArray(migrated.dimensionContainers.overworld['4,5,6']), 'V1 容器进主世界桶');

  const decoded = parseSaveText(JSON.stringify(v1));
  ok(decoded.save.version === SAVE_VERSION, '导入路径同样执行 V1 迁移');
  const { data } = sanitizeSaveData(decoded.save);
  ok(data.dimensionBlocks.overworld['1,2,3'] === STONE_ID, '迁移后的方块经净化保留');
  ok(!('modifiedBlocks' in data), '净化后删除 V1 平铺字段（不重复存储）');
  ok(!('containers' in data), '净化后删除 V1 容器平铺字段');
}

// ── ④ 版本与跨版本拒绝 ──
{
  const expectCode = (fn, code, msg) => {
    let got = '';
    try { fn(); } catch (e) { got = e instanceof SaveTransferError ? e.code : 'thrown-' + e.name; }
    ok(got === code, msg + ` (got ${got})`);
  };

  expectCode(() => parseSaveText('not json'), 'bad-json', '非 JSON 文本拒绝');
  expectCode(() => parseSaveText('[]'), 'not-a-save', '数组不是存档');
  expectCode(() => parseSaveText('{"foo":1}'), 'not-a-save', '无关 JSON 拒绝');
  expectCode(() => parseSaveText(JSON.stringify({ format: SAVE_FILE_FORMAT, fileVersion: 2, save: {} })),
    'bad-file-version', '文件格式版本不符拒绝');
  expectCode(() => parseSaveText(JSON.stringify({ format: SAVE_FILE_FORMAT, fileVersion: 1, save: { version: 3, seed: 1 } })),
    'bad-save-version', '存档数据版本不符拒绝');
  expectCode(() => parseSaveText(JSON.stringify({
    format: SAVE_FILE_FORMAT, fileVersion: 1, build: BUILD + 1,
    save: sampleSave(),
  })), 'newer-build', '来自更新 BUILD 的存档拒绝');

  const sameBuild = parseSaveText(JSON.stringify({
    format: SAVE_FILE_FORMAT, fileVersion: 1, build: BUILD, save: sampleSave(),
  }));
  ok(sameBuild.save.seed === 12345, '同 BUILD 存档允许导入');

  // 截断的 gzip
  const bad = new Uint8Array([0x1f, 0x8b, 0x08, 0x00, 0x00]);
  let code = '';
  try { await decodeSaveFile(bad); } catch (e) { code = e instanceof SaveTransferError ? e.code : 'x'; }
  ok(code === 'unreadable', `截断 gzip 归为不可读 (got ${code})`);
}

// ── ⑤ 解压上限（压缩炸弹防护） ──
{
  const small = await buildSaveFile(sampleSave(), { slot: 1, compress: true });
  // 用极小上限直接验证 gunzipBytes 的累计截断逻辑
  let code = '';
  try { await gunzipBytes(small.bytes, 16); } catch (e) { code = e instanceof SaveTransferError ? e.code : 'x'; }
  ok(code === 'too-large', `解压超过上限拒绝 (got ${code})`);

  // 真实 33MB 高压缩比输入：确认 decodeSaveFile 默认上限生效
  const bombText = '{"pad":"' + 'a'.repeat(33 * 1024 * 1024) + '"}';
  const bomb = await buildSaveFile(sampleSave(), { slot: 1, compress: true });
  void bomb;
  const bombBytes = await (async () => {
    const stream = new Blob([bombText]).stream().pipeThrough(new CompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  })();
  ok(bombBytes.length < 200 * 1024, '炸弹文件本身很小（压缩比高）');
  let bombCode = '';
  try { await decodeSaveFile(bombBytes); } catch (e) { bombCode = e instanceof SaveTransferError ? e.code : 'x'; }
  ok(bombCode === 'too-large', `33MB 解压输入被默认上限拒绝 (got ${bombCode})`);

  const hugeUncompressed = new Uint8Array(MAX_UNCOMPRESSED_BYTES + 1);
  let hugeCode = '';
  try { await decodeSaveFile(hugeUncompressed); } catch (e) { hugeCode = e instanceof SaveTransferError ? e.code : 'x'; }
  ok(hugeCode === 'too-large', `未压缩输入超过 32MB 上限被拒 (got ${hugeCode})`);
}

// ── ⑥ 净化：玩家数值与坐标 ──
{
  const raw = JSON.parse(JSON.stringify(sampleSave()));
  raw.player = { x: NaN, y: 100, z: Infinity, yaw: 'x', pitch: null, health: 999, food: -5, saturation: 50, airTicks: 9999 };
  const { data } = sanitizeSaveData(raw);
  ok(data.player.x === 0 && data.player.z === 0, '非法坐标回落 0');
  ok(data.player.y === 100, '合法 y 保留');
  ok(data.player.yaw === 0 && data.player.pitch === 0, '非法朝向回落 0');
  ok(data.player.health === 20, 'health 上限钳到 20');
  ok(data.player.food === 0, 'food 下限钳到 0');
  ok(data.player.saturation === 20, 'saturation 上限钳到 20');
  ok(data.player.airTicks === 300, 'airTicks 上限钳到 300');
}

// ── ⑦ 净化：背包物品 ──
{
  const raw = JSON.parse(JSON.stringify(sampleSave()));
  raw.inventory = {
    slots: [
      { n: 'stone', c: 9999 },
      { n: 'not_a_real_item', c: 1 },
      { n: 'stone', c: 0 },
      'garbage',
      { n: 'shulker_box', c: 1, d: [{ name: 'diamond', count: 3 }, null] },
      { n: 'stone', c: 1, d: { box: true } },
    ],
    armor: [{ n: 'iron_helmet', c: 1 }, null, null],
  };
  const { data, dropped } = sanitizeSaveData(raw);
  ok(data.inventory.slots.length === 36, '背包槽数固定 36');
  ok(data.inventory.armor.length === 4, '盔甲槽数固定 4');
  ok(data.inventory.slots[0].c === 64, '超过堆叠上限钳到 64');
  ok(data.inventory.slots[1] === null, '未注册物品丢弃');
  ok(data.inventory.slots[2] === null, '数量 0 的物品丢弃');
  ok(data.inventory.slots[3] === null, '非对象槽位丢弃');
  ok(Array.isArray(data.inventory.slots[4].d) && data.inventory.slots[4].d[0].name === 'diamond' &&
    data.inventory.slots[4].d[0].count === 3, '潜影盒内容 data 深度净化并保留合法槽位');
  ok(data.inventory.slots[5].d === null, '非潜影盒物品的 data 被丢弃');
  ok(dropped.items >= 4, `丢弃计数记录物品异常 (got ${dropped.items})`);
}

// ── ⑧ 净化：方块/容器/熔炉账本 ──
{
  const raw = JSON.parse(JSON.stringify(sampleSave()));
  raw.dimensionBlocks = JSON.parse('{"overworld":{"1,2,3":9999,"badkey":5,"4,5,6":0,"7,8,9":' + STONE_ID + '},"unknown_dim":{"1,1,1":1},"__proto__":{"polluted":1}}');
  raw.dimensionContainers = {
    overworld: {
      '1,2,3': Array.from({ length: 27 }, (_, i) => (i === 0 ? { name: 'stone', count: 999 } : null)),
      '9,9,9': [1, 2, 3],
    },
    bogus_dim: { '1,2,3': new Array(27).fill(null) },
  };
  raw.dimensionFurnaces = {
    overworld: {
      '2,3,4': { input: { name: 'iron_ore', count: 1 }, fuel: { name: 'coal', count: 2 }, output: null, burnTime: 5, burnMax: 80, cookTime: 1 },
      '9,9,9': 'nope',
    },
  };
  const { data, dropped } = sanitizeSaveData(raw);
  const blk = data.dimensionBlocks.overworld;
  ok(blk['4,5,6'] === 0, '空气（id 0）账本保留（挖空记录）');
  ok(blk['7,8,9'] === STONE_ID, '合法方块保留');
  ok(!('1,2,3' in blk), '非法方块 ID 丢弃');
  ok(!('badkey' in blk), '非法坐标键丢弃');
  ok(!('unknown_dim' in data.dimensionBlocks), '未知维度桶丢弃');
  ok(({}).polluted === undefined, '__proto__ 键不污染 Object.prototype');

  const cont = data.dimensionContainers.overworld;
  ok(cont['1,2,3'].length === 27, '容器槽数组保留 27 槽');
  ok(cont['1,2,3'][0].count === 64, '容器物品数量钳到堆叠上限');
  ok(!('9,9,9' in cont), '槽数不对的容器丢弃');
  ok(!('bogus_dim' in data.dimensionContainers), '未知维度容器桶丢弃');

  const furn = data.dimensionFurnaces.overworld;
  ok(furn['2,3,4'].burnTime === 5 && furn['2,3,4'].input.name === 'iron_ore', '熔炉状态保留');
  ok(!('9,9,9' in furn), '非法熔炉状态丢弃');
  ok(dropped.blocks >= 2 && dropped.containers >= 1 && dropped.furnaces >= 1, '账本丢弃计数分类统计');
}

// ── ⑨ 净化：枚举字段与未知字段 ──
{
  const raw = JSON.parse(JSON.stringify(sampleSave()));
  raw.dimension = 'moon';
  raw.gamemode = 'godmode';
  raw.cheatsEnabled = 'yes';
  raw.timestamp = 'yesterday';
  raw.sky = { time: 9 };
  raw.blueprints = 'x';
  raw.finalCustomField = { keep: true };
  const { data } = sanitizeSaveData(raw);
  ok(data.dimension === 'overworld', '非法维度回落主世界');
  ok(data.gamemode === 'creative', '非法模式回落创造');
  ok(data.cheatsEnabled === true, '真值字段布尔化');
  ok(Number.isFinite(data.timestamp) && data.timestamp > 0, '非法时间戳回落当前时间');
  ok(data.sky.time === 1, '天空时间钳到 [0,1]');
  ok(Array.isArray(data.blueprints) && data.blueprints.length === 0, '非数组蓝图回落空表');
  ok(data.finalCustomField && data.finalCustomField.keep === true, '未知字段原样保留（跨版本不丢）');
}

// ── ⑨b 净化：嵌套结构深度净化 + UI 转义（Build 65 R4）──
{
  const raw = JSON.parse(JSON.stringify(sampleSave()));
  raw.redstone = { powered: { '1,2,3': true, bad: true }, timers: { '4,5,6': 0.5, '7,8,9': 'oops' } };
  raw.journal = { evil: true, explored: { overworld: '0,0,plains;bad' }, discoveries: [] };
  raw.waymarks = { evil: true, towers: { '10,20': { stage: 2, byName: 'Alice' }, bad: { stage: 3 } } };
  raw.ruins = { evil: true, ruins: { 'overworld|tide_sluice|1|2': { state: 'solved', byName: 'Bob', at: 5 } }, claims: {} };
  raw.races = { evil: true, tracks: [], records: [] };
  raw.blueprints = [{ id: 'bad' }, { evil: true }];
  const { data } = sanitizeSaveData(raw);
  ok(data.redstone.powered['1,2,3'] === true && !('bad' in data.redstone.powered), '红石 powered 只保留坐标键');
  ok(data.redstone.timers['4,5,6'] === 0.5 && !('7,8,9' in data.redstone.timers), '红石 timers 非数值被丢弃');
  ok(data.journal && data.journal.version === 1 && !('evil' in data.journal), '游记按 Journal 规范序列化净化');
  ok(data.waymarks && !('evil' in data.waymarks) && data.waymarks.towers['10,20'] && !('bad' in data.waymarks.towers), '航标按 Waymarks 规范净化');
  ok(data.ruins && !('evil' in data.ruins) && data.ruins.ruins['overworld|tide_sluice|1|2'], '遗迹按 Ruins 规范净化');
  ok(data.races && !('evil' in data.races) && Array.isArray(data.races.tracks), '赛道按 RaceTracks 规范净化');
  ok(Array.isArray(data.blueprints) && data.blueprints.length === 0, '非法个人蓝图丢弃');

  const rawBox = JSON.parse(JSON.stringify(sampleSave()));
  rawBox.inventory = { slots: [
    { n: 'shulker_box', c: 1, d: [{ name: 'stone', count: 1, data: [{ name: 'dirt', count: 1 }] }] },
    { n: 'shulker_box', c: 1, d: [{ name: 'not_item', count: 1 }] },
  ], armor: [] };
  const boxData = sanitizeSaveData(rawBox);
  ok(boxData.data.inventory.slots[0].d === null, '盒中盒 data 被拒（潜影盒内容清空）');
  ok(boxData.data.inventory.slots[1].d === null, '未知物品的盒内槽被拒');

  const { escapeHtml } = await import('../src/ui/escapeHtml.js');
  const { tooltipContent } = await import('../src/ui/CursorOverlay.js');
  const esc = escapeHtml("<img src=x onerror='1'>&'");
  ok(!esc.includes('<') && esc.includes('&lt;img') && esc.includes('&amp;') && esc.includes('&#39;'), 'escapeHtml 转义特殊字符');
  const tip = tooltipContent('<img src=x>', ['<b>lore</b>']);
  ok(typeof tip.html === 'string' && !tip.html.includes('<img') && !tip.html.includes('<b>') &&
    /&lt;img/i.test(tip.html) && tip.html.includes('&lt;b&gt;'), 'tooltipContent 对名称与 lore 转义');
  const menuSrc2 = readFileSync(new URL('../src/ui/MenuScreen.js', import.meta.url), 'utf-8');
  ok(menuSrc2.includes('const slotTitle = escapeHtml(') && menuSrc2.includes("escapeHtml(t('种子 {seed}'"), 'MenuScreen 槽位字段转义');
  ok(menuSrc2.includes("escapeHtml(st ? st.text : '')") && menuSrc2.includes('escapeHtml(lanWsUrl(getLanHost()))'), 'MenuScreen LAN 状态/连接地址转义');
  const gameSrc2 = readFileSync(new URL('../src/player/Game.js', import.meta.url), 'utf-8');
  ok(gameSrc2.includes("escapeHtml(t('游戏启动失败: {msg}'"), 'Game 启动错误页消息转义');
}

// ── ⑩ 文件名 / 摘要 / 体积格式化 ──
{
  const name = makeFileName(3, new Date(2026, 10, 5, 16, 39).getTime(), true);
  ok(/^Tiderift-save-3-\d{8}-\d{4}\.tidersave$/.test(name), `文件名格式 (got ${name})`);
  ok(makeFileName(4, Date.now(), false).endsWith('.json'), '未压缩文件名 .json');

  const s = summarize(sampleSave());
  ok(s.gamemode === 'survival' && s.dimension === 'overworld', '摘要含模式与维度');
  ok(s.blocks === 1 && s.containers === 0, '摘要统计账本条目');
  ok(formatBytes(0) === '0 B' && formatBytes(2048).includes('KB'), '体积格式化');
}

// ── ⑪ SaveSystem 槽位读写（导出/导入落地） ──
{
  localStorage.clear();
  const data = sanitizeSaveData(sampleSave()).data;
  ok(SaveSystem.importData(2, data) === true, 'importData 写入成功');
  ok(SaveSystem.hasSave(2), '写入后槽位存在');
  const exported = SaveSystem.exportSlotRaw(2);
  ok(exported && exported.seed === 12345, 'exportSlotRaw 读回原存档');
  ok(exported.slot === 2, 'importData 改写 slot 字段为目标槽');

  const raw = localStorage.getItem('project-mc-save-2');
  const onDisk = JSON.parse(raw);
  ok(onDisk.slot === 2 && onDisk.version === SAVE_VERSION, '落盘内容 slot/version 正确');
  ok(SaveSystem.rawSize(2) === raw.length, 'rawSize 返回原文长度');

  // 覆盖导入
  const second = sanitizeSaveData(sampleSave({ seed: 999 })).data;
  ok(SaveSystem.importData(2, second) === true, '覆盖导入成功');
  ok(SaveSystem.exportSlotRaw(2).seed === 999, '覆盖后内容更新');

  // 空槽与删除
  ok(SaveSystem.exportSlotRaw(5) === null, '空槽导出返回 null');
  SaveSystem.deleteSave(2);
  ok(!SaveSystem.hasSave(2), '删除后槽位为空');

  // 容量不足：模拟 QuotaExceededError
  const fakeQuota = {
    getItem: () => null,
    setItem: () => { const e = new Error('quota'); e.name = 'QuotaExceededError'; throw e; },
    removeItem: () => {},
    clear: () => {},
  };
  const savedStorage = globalThis.localStorage;
  globalThis.localStorage = fakeQuota;
  ok(SaveSystem.importData(1, data) === 'quota', '容量不足返回 quota 而不是抛错');
  globalThis.localStorage = savedStorage;

  // 存储被禁用：访问 localStorage 本身抛 SecurityError（iframe 内嵌 + 第三方 Cookie 拦截、隐私模式）。
  // 主菜单构造期即调用 listSaves，这里若抛错会让整个菜单在启动阶段崩溃。
  const savedDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() { const e = new Error('Access is denied for this document'); e.name = 'SecurityError'; throw e; },
  });
  let listed = null;
  try { listed = SaveSystem.listSaves(); } catch { listed = null; }
  ok(Array.isArray(listed) && listed.length === 6 && listed.every((s) => s.empty),
    '存储被禁用时 listSaves 回落为全空槽而不抛错');
  ok(SaveSystem.hasSave(1) === false && SaveSystem.rawSize(1) === 0, '存储被禁用时 hasSave/rawSize 安全回落');
  let deleted = true;
  try { SaveSystem.deleteSave(1); } catch { deleted = false; }
  ok(deleted, '存储被禁用时 deleteSave 不抛错');
  ok(SaveSystem.findEmptySlot() === 1, '存储被禁用时 findEmptySlot 回落首槽');
  if (savedDescriptor) Object.defineProperty(globalThis, 'localStorage', savedDescriptor);
  else delete globalThis.localStorage;
}
// ── ⑫ 菜单接线绊线（Build 43 UI 面） ──
{
  const menuSrc = readFileSync(new URL('../src/ui/MenuScreen.js', import.meta.url), 'utf-8');
  ok(menuSrc.includes('id="import-save-btn"'), '单人页有导入按钮');
  ok(menuSrc.includes('id="import-file"'), '隐藏文件选择器存在');
  ok(menuSrc.includes('data-export="${s.slot}"'), '槽位渲染导出按钮');
  ok(menuSrc.includes('accept=".tidersave,.json'), '文件选择器接受 .tidersave/.json');
  ok(menuSrc.includes('this._exportSlot('), '导出按钮接到 _exportSlot');
  ok(menuSrc.includes('this._importFromFile('), '文件变更接到 _importFromFile');
  ok(menuSrc.includes('this._showImportDialog('), '解析成功进入摘要弹窗');
  ok(menuSrc.includes('URL.revokeObjectURL'), '下载对象 URL 回收');
  ok(menuSrc.includes("e.target.closest('button')"), '槽内按钮不再触发开局');
  ok(menuSrc.includes('导入将覆盖槽 {n} 的存档，确定继续吗？'), '覆盖前二次确认');
  ok(menuSrc.includes('SaveSystem.importData('), '导入落到 SaveSystem.importData');
  ok(menuSrc.includes('SaveSystem.exportSlotRaw('), '导出走 SaveSystem.exportSlotRaw');
  ok(menuSrc.includes('file.size > MAX_UNCOMPRESSED_BYTES'), '导入前按 file.size 预检上限');
}

// ── ⑬ i18n：B43 新键 10 包在场 ──
{
  const PACKS = { 'zh-TW': zhTW, en, fr, de, ja, ko, ar, ru, es, pt };
  const keys = [
    '导出', '导出失败：存档不可读', '已导出：{name}', '导出失败', '读取存档中…',
    '导入存档', '⬆ 导入存档', '文件：{name}', '存档摘要：{mode} · {dim} · {time}',
    '方块 {n}', '已清理 {n} 条异常数据', '选择导入到哪个存档槽', '槽 {n}（空）',
    '槽 {n}（覆盖）', '已导入到槽 {n}', '导入将覆盖槽 {n} 的存档，确定继续吗？',
    ...Object.values(SAVE_IMPORT_ERROR_KEYS),
  ];
  for (const [loc, pack] of Object.entries(PACKS)) {
    for (const k of keys) ok(Object.prototype.hasOwnProperty.call(pack, k), `[${loc}] 缺 B43 键: ${k}`);
  }
  const placeholder = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
  for (const [loc, pack] of Object.entries(PACKS)) {
    for (const k of keys) {
      if (!Object.prototype.hasOwnProperty.call(pack, k)) continue;
      ok(placeholder(k) === placeholder(pack[k]), `[${loc}] 占位符不一致: ${k}`);
    }
  }
}

// ── ⑭ 版本下限（字面量钉值只在 version-pin 里，本套件只做下限断言） ──
ok(Number.isInteger(BUILD) && BUILD >= 43, `BUILD ≥ 43（当前 ${BUILD}）`);
});

// ── 红石断电关门与状态账本（Build 65 R6）────────────────────────────────
await isolated(async () => {
  const { World } = await import('../src/core/World.js');
  const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
  await import('../src/blocks/BlockDefs.js');
  const { RedstoneSystem } = await import('../src/core/RedstoneSystem.js');
  const { doorId, trapdoorId } = await import('../src/core/blockShape.js');
  const { posKey } = await import('../src/core/posKey.js');
  const { ok } = await import('./harness.mjs');

  const stone = BlockRegistry.getId('stone');
  const lever = BlockRegistry.getId('lever');
  const wire = BlockRegistry.getId('redstone_wire');
  const flatWorld = (seed) => {
    const w = new World(seed);
    w.ensureChunk(0, 0);
    for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) w.setBlock(x, 64, z, stone, false);
    return w;
  };
  const world = flatWorld(20261217);
  const rs = new RedstoneSystem(world);
  const settle = (system) => { for (let i = 0; i < 8; i++) system.update(0.05); };
  const openAt = (w, x, y, z) => !!BlockRegistry.getById(w.getBlock(x, y, z))?.open;

  // ① 门：通电开整扇、断电关整扇；状态只记下半键
  world.setBlock(1, 65, 2, lever, false);
  world.setBlock(2, 65, 2, doorId('oak_door', 'lower', 'n', false), false);
  world.setBlock(2, 66, 2, doorId('oak_door', 'upper', 'n', false), false);
  ok(rs.onBlockInteract(1, 65, 2, lever) === true, '红石门：拉杆可打开');
  settle(rs);
  ok(openAt(world, 2, 65, 2) && openAt(world, 2, 66, 2), '红石通电：整扇门切到开态');
  ok(rs.poweredBlocks.get(posKey(2, 65, 2)) === true &&
    !rs.poweredBlocks.has(posKey(2, 66, 2)), '门充能只记下半键（上半不再各记一份）');
  ok(rs.poweredBlocks.get(posKey(1, 65, 2)) === true, '拉杆自身状态保留');
  ok(rs.onBlockInteract(1, 65, 2, lever) === true, '红石门：拉杆可关闭');
  settle(rs);
  ok(!openAt(world, 2, 65, 2) && !openAt(world, 2, 66, 2),
    '红石断电：整扇门回到关态（断电不再只删状态不切门）');
  ok(!rs.poweredBlocks.has(posKey(2, 65, 2)) && !rs.poweredBlocks.has(posKey(1, 65, 2)),
    '断电后门的充能状态与拉杆状态被删除');

  // ② 上半邻接电源：任一半充能即可开/关（两半取最大信号）
  world.setBlock(1, 66, 4, lever, false);
  world.setBlock(2, 65, 4, doorId('oak_door', 'lower', 'n', false), false);
  world.setBlock(2, 66, 4, doorId('oak_door', 'upper', 'n', false), false);
  rs.onBlockInteract(1, 66, 4, lever);
  settle(rs);
  ok(openAt(world, 2, 65, 4) && openAt(world, 2, 66, 4), '仅上半邻接拉杆：门仍能打开');
  rs.onBlockInteract(1, 66, 4, lever);
  settle(rs);
  ok(!openAt(world, 2, 65, 4) && !openAt(world, 2, 66, 4), '仅上半邻接拉杆断电：门能关闭');

  // ③ 活板门：通电开、断电关
  world.setBlock(5, 65, 2, lever, false);
  world.setBlock(6, 65, 2, trapdoorId('s', false), false);
  rs.onBlockInteract(5, 65, 2, lever);
  settle(rs);
  ok(openAt(world, 6, 65, 2) === true, '红石通电：活板门打开');
  rs.onBlockInteract(5, 65, 2, lever);
  settle(rs);
  ok(openAt(world, 6, 65, 2) === false, '红石断电：活板门关闭');
  ok(!rs.poweredBlocks.has(posKey(6, 65, 2)), '活板门断电后状态条目删除');

  // ④ 方块消失/换成非状态载体：遗留状态清理；serialize 前清已加载区块的僵尸条目
  world.setBlock(9, 65, 2, lever, false);
  world.setBlock(10, 65, 2, wire, false);
  rs.onBlockInteract(9, 65, 2, lever);
  settle(rs);
  ok(rs.poweredBlocks.get(posKey(10, 65, 2)) === true, '红石线充能状态入账');
  world.setBlock(10, 65, 2, 0, false);
  rs.onBlockChange(10, 65, 2);
  settle(rs);
  ok(!rs.poweredBlocks.has(posKey(10, 65, 2)), '红石线被挖掉后状态条目清理');
  rs.poweredBlocks.set(posKey(7, 65, 2), true); // 人工造一条僵尸状态（该格是空气）
  const snap = rs.serialize();
  ok(!snap.powered[posKey(7, 65, 2)], 'serialize 清理已加载区块里非状态载体的僵尸条目');
  ok(snap.powered[posKey(9, 65, 2)] === true, '在册拉杆状态仍被序列化');

  // ⑤ 反序列化只收 true/合法计时器；载入后的门断电仍能关闭
  const rs2 = new RedstoneSystem(world);
  rs2.deserialize({ powered: { [posKey(2, 65, 2)]: false, [posKey(1, 65, 2)]: true, bad: 1 },
    timers: { [posKey(1, 65, 2)]: -1, bad: 'oops' } });
  ok(!rs2.poweredBlocks.has(posKey(2, 65, 2)) && rs2.poweredBlocks.get(posKey(1, 65, 2)) === true &&
    rs2.buttonTimers.size === 0, 'deserialize 过滤 false/非布尔与非正数计时器');

  const world2 = flatWorld(20261218);
  const rsA = new RedstoneSystem(world2);
  world2.setBlock(1, 65, 2, lever, false);
  world2.setBlock(2, 65, 2, doorId('oak_door', 'lower', 'n', false), false);
  world2.setBlock(2, 66, 2, doorId('oak_door', 'upper', 'n', false), false);
  rsA.onBlockInteract(1, 65, 2, lever);
  settle(rsA);
  const saved = rsA.serialize();
  ok(saved.powered[posKey(1, 65, 2)] === true && saved.powered[posKey(2, 65, 2)] === true &&
    saved.powered[posKey(2, 66, 2)] === undefined &&
    Object.values(saved.powered).every((v) => v === true),
    '通电存档只序列化 true 状态（门只保留下半键、无 false 条目）');
  const rsB = new RedstoneSystem(world2);
  rsB.deserialize(saved);
  ok(rsB.poweredBlocks.get(posKey(2, 65, 2)) === true && openAt(world2, 2, 65, 2) && openAt(world2, 2, 66, 2),
    '载入后门仍为开态且充能状态恢复');
  rsB.onBlockInteract(1, 65, 2, lever);
  settle(rsB);
  ok(!openAt(world2, 2, 65, 2) && !openAt(world2, 2, 66, 2), '载入存档的门断电仍能关闭');
});

finish('content');
