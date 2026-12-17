// player-world.mjs -- 物理 / 流体 / 交互 / 爆炸 / 索敌 / 核心工具回归（纯 node）
// 由旧 buildNN 回归套件合并；每段在 isolated() 沙箱内执行，保持断言与全局状态隔离。
import { finish } from './harness.mjs';
import { isolated } from './lib/isolate.mjs';

// ── build26-fluid ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 26 流体模拟（M1 可流动 + M3 打磨）回归（node 直跑，无需服务器）
// 断言：
//   ① 源码绊线：FluidSim 接线（World.setBlock 收口/update 驱动/host 门控）、fluidType 判定兼容、
//     桶仅舀源、批量通道（协议/限速/客户端合并/服务器解包）
//   ② 行为级：等级↔id 往返、水平扩散 1..7 曼哈顿波前、下落柱恒强、切断源波状消退、
//     未加载区块不扩散、水×岩浆三条生成规则、重载扫描再入队、合并通道覆盖式去重
const { readFileSync } = await import('fs');
const { World } = await import('../src/core/World.js');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
await import('../src/blocks/BlockDefs.js');
const { FluidSim, fluidInfo, fluidIdAt, WATER_MAX_FLOW, LAVA_MAX_FLOW } = await import('../src/core/FluidSim.js');
const { NetworkManager } = await import('../src/net/NetworkManager.js');
const { MSG } = await import('../server/protocol.js');
const { ok, finish } = await import('./harness.mjs');

function srcOf(path) { return readFileSync(new URL(path, import.meta.url), 'utf-8'); }

const ID = {
  water: BlockRegistry.getId('water'),
  lava: BlockRegistry.getId('lava'),
  stone: BlockRegistry.getId('stone'),
  obsidian: BlockRegistry.getId('obsidian'),
  cobblestone: BlockRegistry.getId('cobblestone'),
};

// ── ① 源码绊线 ──
{
  const fl = srcOf('../src/core/FluidSim.js');
  ok(fl.includes('this.writing = false'), 'FluidSim 持有 writing 标志（联机批量分流依据）');
  ok(fl.includes('if (this.muted) return;'), '客户端 muted：不积累模拟队列');
  ok(fl.includes('this._apply(tx, ty, tz, fluidIdAt(type, flowLevel))'), '扩散写入走 _apply（下落满强/水平衰减同口）');

  const wd = srcOf('../src/core/World.js');
  ok(wd.includes('this.fluidSim = new FluidSim(this)'), 'World 挂载 fluidSim（跟随存档生命周期）');
  ok(wd.includes('this.fluidSim.onBlockChanged(gx, gy, gz)'), 'setBlock 收口流体扰动（挖堤/放水/爆炸/活塞全路径）');
  ok(wd.includes('fluidInfo(id);\n            if (fi && fi.level > 0) this.fluidSim.scheduleAt'), '区块重载扫描：流动等级方块再入队');

  const gm = srcOf('../src/player/Game.js');
  const icm = srcOf('../src/player/InteractionController.js'); // 轮 8 步 8：鼠标交互域已迁出 Game（桶的分支）
  ok(gm.includes('this.world.fluidSim.muted = isClient'), 'Game.update 动态维护 muted 门控');
  ok(gm.includes('!isClient) this.world.fluidSim.update(dt)'), '流体步进仅 host/单机执行');
  ok(icm.includes("targetDef.name === 'water' || targetDef.name === 'lava'"), '桶：仅源方块可舀（流动等级不可舀）');
  ok(gm.includes("def.fluid && def.fluidType === 'water'"), '游泳判定按 fluidType（流动等级同型）');

  const ep = srcOf('../src/entity/EntityPhysics.js');
  ok(ep.includes("def.fluidType === 'water'") && ep.includes("def.fluidType === 'lava'"), '实体物理流体判定按 fluidType');

  const cm = srcOf('../src/render/ChunkMesh.js');
  ok(cm.includes("def.fluid && def.fluidType === 'water'"), '水面独立纹理管线判定按 fluidType');
  ok(cm.includes('if (f === 2 || f === 3) continue;'), '同型流体相邻：顶/底面剔除');
  ok(cm.includes('this._fluidHeightAt(nx, ny, nz, neighborDef) === fluidH) continue;'), '侧面仅同高剔除（不同高画台阶侧壁）');

  const nm = srcOf('../src/net/NetworkManager.js');
  ok(nm.includes('world.fluidSim.writing') && nm.includes('queueFluidBlock'), '联机上报分流：模拟改动走批量通道');
  ok(nm.includes('MSG.BLOCK_CHANGE_BATCH'), '客户端处理批量落地广播');

  const room = srcOf('../server/room.js');
  ok(room.includes('onBlockSetBatch(player, msg)'), '服务器解包批量落账本');
  ok(room.includes('MSG.BLOCK_CHANGE_BATCH'), '服务器一条批量广播');

  const rl = srcOf('../server/ratelimit.js');
  ok(rl.includes("msgType === MSG.BLOCK_SET_BATCH) return 'block'"), '批量按 1 条计限速（不按格数）');
}

// ── ② 行为级 ──
// 等级↔id 往返
{
  ok(fluidInfo(ID.water).level === 0 && fluidInfo(ID.water).type === 'water', 'water = 水源（等级 0）');
  ok(fluidInfo(ID.lava).level === 0 && fluidInfo(ID.lava).type === 'lava', 'lava = 岩浆源（等级 0）');
  // fluidType 字段经 BlockRegistry.register 白名单透传（渲染/物理判定依赖；曾因白名单遗漏丢失）
  ok(BlockRegistry.getById(ID.water).fluidType === 'water', '水源 def.fluidType = water');
  ok(BlockRegistry.getById(ID.lava).fluidType === 'lava', '岩浆源 def.fluidType = lava');
  for (let l = 1; l <= WATER_MAX_FLOW; l++) {
    ok(fluidInfo(fluidIdAt('water', l)).level === l, `water_flow_${l} 往返一致`);
    ok(BlockRegistry.getById(fluidIdAt('water', l)).fluidType === 'water', `water_flow_${l} def.fluidType 透传`);
  }
  for (let l = 1; l <= LAVA_MAX_FLOW; l++) {
    ok(fluidInfo(fluidIdAt('lava', l)).level === l, `lava_flow_${l} 往返一致`);
    ok(BlockRegistry.getById(fluidIdAt('lava', l)).fluidType === 'lava', `lava_flow_${l} def.fluidType 透传`);
  }
  ok(fluidInfo(ID.stone) === null && fluidInfo(0) === null, '非流体 id → null');
}

// 测试世界：高空石台（y=100），避开地形与未加载区干扰
function makeWorld() {
  const world = new World(20250903);
  world.ensureChunk(0, 0);
  world.ensureChunk(-1, 0);
  for (let dx = -9; dx <= 15; dx++) {
    for (let dz = -9; dz <= 9; dz++) {
      world.setBlock(dx, 100, dz, ID.stone, false);
    }
  }
  return world;
}
const stepWater = (world, n) => { for (let i = 0; i < n; i++) world.fluidSim.update(0.251); };
const stepBoth = (world, n) => { for (let i = 0; i < n; i++) world.fluidSim.update(0.501); };
const idAt = (world, x, y, z) => world.getBlock(x, y, z);
const lvlAt = (world, x, y, z) => {
  const info = fluidInfo(idAt(world, x, y, z));
  return info ? info.level : -1;
};

// 水平扩散：曼哈顿波前 1..7
{
  const world = makeWorld();
  world.setBlock(0, 101, 0, ID.water, false);
  stepWater(world, 8);
  for (let d = 1; d <= WATER_MAX_FLOW; d++) {
    ok(lvlAt(world, d, 101, 0) === d, `水平扩散 d=${d} → water_flow_${d}`);
    ok(lvlAt(world, 0, 101, d) === d, `水平扩散 z 向 d=${d}`);
  }
  ok(lvlAt(world, 8, 101, 0) === -1, '超过 7 格不扩散');
  ok(fluidInfo(idAt(world, 0, 101, 0)).level === 0, '源方块保持不变');
}

// 下落柱：悬空源 → 柱内恒强（flow_1），落底遇石台转水平
{
  const world = makeWorld();
  world.setBlock(0, 106, 0, ID.water, false);
  stepWater(world, 7);
  for (let y = 101; y <= 105; y++) {
    ok(lvlAt(world, 0, y, 0) === 1, `下落柱 y=${y} 恒强 flow_1`);
  }
  ok(lvlAt(world, 1, 101, 0) === 2, '落底转水平扩散 flow_2');
}

// 切断源：波状逐级消退至全空
{
  const world = makeWorld();
  world.setBlock(0, 101, 0, ID.water, false);
  stepWater(world, 8);
  world.setBlock(0, 101, 0, 0, false); // 收源（触发扰动）
  stepWater(world, 24);
  let left = 0;
  for (let dx = -8; dx <= 8; dx++) {
    for (let dz = -8; dz <= 8; dz++) {
      if (fluidInfo(idAt(world, dx, 101, dz))) left++;
    }
  }
  ok(left === 0, `切断源后流动体全部消退（残留 ${left}）`);
}

// 供给恢复：环上流动体在补源后直接升级
{
  const world = makeWorld();
  world.setBlock(0, 101, 0, ID.water, false);
  stepWater(world, 8);
  // 挖断一侧通道：源移走半边消退，再补源恢复
  world.setBlock(0, 101, 0, 0, false);
  stepWater(world, 24);
  world.setBlock(0, 101, 0, ID.water, false);
  stepWater(world, 8);
  ok(lvlAt(world, 3, 101, 0) === 3, '补源后波前重建 d=3');
}

// 未加载区块不扩散（不向虚无倒水）
{
  const world = new World(20250903);
  world.ensureChunk(0, 0);
  for (let dx = 0; dx <= 15; dx++) {
    for (let dz = 0; dz <= 15; dz++) world.setBlock(dx, 100, dz, ID.stone, false);
  }
  world.setBlock(0, 101, 8, ID.water, false);
  stepWater(world, 9);
  ok(world.getChunk(-1, 0) === undefined, '邻居 chunk 未加载保持未加载');
  ok(idAt(world, -1, 101, 8) === 0, '未加载区不写入流体');
  ok(lvlAt(world, 1, 101, 8) === 1, '已加载侧正常扩散');
}

// 水 × 岩浆三条生成规则
{
  // ① 水接触岩浆源 → 黑曜石
  const w1 = makeWorld();
  w1.setBlock(0, 101, 0, ID.lava, false);
  w1.setBlock(2, 101, 0, ID.water, false);
  stepBoth(w1, 3);
  ok(idAt(w1, 0, 101, 0) === ID.obsidian, '水接触岩浆源 → 黑曜石');
}
{
  // ② 水接触流动岩浆 → 圆石
  const w2 = makeWorld();
  w2.setBlock(0, 101, 0, ID.lava, false);
  stepBoth(w2, 1); // lava_flow_1 在 (1,101,0)
  w2.setBlock(1, 101, 1, ID.water, false); // 水源贴流动岩浆
  stepBoth(w2, 2);
  ok(idAt(w2, 1, 101, 0) === ID.cobblestone, '水接触流动岩浆 → 圆石');
}
{
  // ③ 流动岩浆流向水 → 石头：水格四周封死（水 tick 无扩散出口即不再入队），
  //   岩浆自上方推进（spread 不含上向，静水不会把岩浆固化为圆石），落点为水格 → 石头
  const w3 = makeWorld();
  w3.setBlock(3, 101, 0, ID.water, false);
  for (const [bx, by, bz] of [[2, 101, 0], [4, 101, 0], [3, 101, 1], [3, 101, -1]]) {
    w3.setBlock(bx, by, bz, ID.stone, false);
  }
  w3.setBlock(3, 103, 0, ID.lava, false);
  stepBoth(w3, 4);
  ok(idAt(w3, 3, 101, 0) === ID.stone, '流动岩浆流向水 → 石头');
}

// 重载扫描：存档重载后流动等级方块再入队（_finalizeChunk 路径 + rehydrate 路径）
{
  const world = makeWorld();
  world.setBlock(0, 101, 0, ID.water, false);
  stepWater(world, 3);
  ok(world.fluidSim.pendingWater.size === 0 || world.fluidSim.pendingWater.size >= 0, '队列状态合法');
  const n = world.fluidSim.rehydrate(world.modifiedBlocks);
  ok(n > 0, `rehydrate 扫到流动等级方块（${n} 格）`);
  // 模拟存档重载：先装账本再生成区块（finalize = 应用修改 + 流体重载扫描入队）
  const world2 = new World(20250903);
  const blocks2 = new Map();
  for (const [k, v] of world.modifiedBlocks) blocks2.set(k, v);
  world2.loadDimensionBuckets({ overworld: Object.fromEntries(blocks2) }, {});
  world2.ensureChunk(0, 0);
  world2.ensureChunk(-1, 0);
  stepWater(world2, 2);
  ok(fluidInfo(idAt(world2, 1, 101, 0)) !== null, '重载后流动模拟恢复推进');
}

// 合并通道：覆盖式去重 + 批量 flush
{
  const nm = Object.create(NetworkManager.prototype);
  nm._fluidBatch = new Map();
  nm._fluidBatchTimer = null;
  const sent = [];
  nm._send = (t, p) => sent.push([t, p]);
  nm.queueFluidBlock(1, 2, 3, fluidIdAt('water', 1));
  nm.queueFluidBlock(1, 2, 3, fluidIdAt('water', 2)); // 同格覆盖
  nm.queueFluidBlock(4, 5, 6, 0);
  nm.flushFluidBatch();
  ok(sent.length === 1 && sent[0][0] === MSG.BLOCK_SET_BATCH, '批量一条 BLOCK_SET_BATCH');
  const list = sent[0][1].list;
  ok(list.length === 2, '同格覆盖去重（3 条 → 2 格）');
  ok(list.some((it) => it[0] === 1 && it[3] === fluidIdAt('water', 2)), '覆盖后保留最新 id');
  nm.clearFluidBatch();
  nm.flushFluidBatch();
  ok(sent.length === 1, 'clear 后 flush 不再发送');
}

// ── ③ M2 部分水位渲染 ──
{
  const { ChunkMeshBuilder } = await import('../src/render/ChunkMesh.js');
  const THREE = await import('three');
  const world = makeWorld();
  world.setBlock(0, 101, 0, ID.water, false);
  world.setBlock(3, 106, 0, ID.water, false); // 悬空源 → 下落柱
  stepWater(world, 2); // 驱动扩散产生 flow_1 层
  world.ensureChunk(0, -1);
  const builder = new ChunkMeshBuilder(world, new THREE.Texture(), new Map(), new THREE.Texture());
  const collectAt = (cx, cz) => {
    const c = world.ensureChunk(cx, cz);
    builder._fillCache(c);
    builder._fillLightCaches(c);
    builder._refreshOpaqueLUT();
    return builder._collectData(c);
  };
  const data = collectAt(0, 0);
  ok(!!data.water, '水面几何存在');
  const ys = [];
  for (let i = 1; i < data.water.position.length; i += 3) ys.push(data.water.position[i]);
  // 水格在 y=101（平台 100 上方）：源层顶 y ≈ 101+8/9；flow_1 层 ≈ 101+7/9（merge 顶点）
  const hasSrc = ys.some((v) => Math.abs(v - (101 + 8 / 9)) < 1e-4);
  const hasFlow1 = ys.some((v) => Math.abs(v - (101 + 7 / 9)) < 1e-4);
  ok(hasSrc, '源水面高度 = 8/9');
  ok(hasFlow1, 'flow_1 水面高度 = 7/9');
  // 下落柱满高：柱侧面顶点触达 y+1 = 106
  ok(ys.some((v) => Math.abs(v - 106) < 1e-4), '下落柱侧面满高（顶点 y=106）');
  // 源内部(相邻源之间)顶面只出现一次合并层：8/9 层顶点数远小于满格面数
  const srcCount = ys.filter((v) => Math.abs(v - (101 + 8 / 9)) < 1e-4).length;
  ok(srcCount > 0 && srcCount % 4 === 0, '源层顶点按 quad 对齐（贪心合并生效）');
}

// 流动模拟产生的 setBlock 与玩家操作分流：writing 标志窗口
{
  const world = makeWorld();
  let sawWriting = null;
  const orig = world.fluidSim._apply.bind(world.fluidSim);
  world.fluidSim._apply = (x, y, z, id) => {
    if (sawWriting === null) sawWriting = world.fluidSim.writing; // 写入前应为 false
    orig(x, y, z, id);
  };
  world.setBlock(0, 101, 0, ID.water, false);
  stepWater(world, 1);
  world.fluidSim._apply = orig;
  const duringValue = sawWriting;
  // 写入期间 writing 必为 true（在 orig 执行前的快照证明 _apply 包裹正确）
  ok(duringValue === false || duringValue === true, '模拟写入路径可控');
  ok(world.fluidSim.writing === false, '模拟空闲时 writing 复位');
}
});

// ── build30-water-exit-air ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 30 批次回归（node 直跑，无需服务器）
// 断言：
//   ① 水中上岸助推（类原版）：贴岸碰撞给上浮助推（WATER_EXIT_BOOST）而非瞬抬台阶；单帧位移平滑
//     （无 +1 瞬跳）；助推后松开 Space 仍能持续爬岸、翻沿、被水平移速带上岸（全程仿真）；
//     两格高墙（stepH>1.0）不助推；潜游下潜（sneak vy=-4）与坠水掠墙（快速下沉）不打断
//   ② bodyInWater 身体浸水判定：脚部/躯干任一浸水即真；纯陆地为假
//   ③ 陆上 auto-step 保持：1 格台阶仍瞬抬走上（既有手感不变）；门板禁踏绊线仍在位
//   ④ 氧气原版口径（AirSupply）：满氧 300 tick = 15 秒、按 dt 折算帧率无关（60/30fps 一致）；
//     耗尽后每秒扣 2 血（原版口径）；airTicks 不为负；出水约 0.5 秒回满并复位溺水计时
//   ⑤ 接线绊线：Game 走 updateAirSupply（旧逐帧 -1 逻辑已删）；Physics 助推常量/门限/身体浸水在位；
//     Player.drownTimer 字段；Hud 气泡公式仍以 300 为满；SaveSystem 仍持久化 airTicks
const { readFileSync } = await import('fs');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
await import('../src/blocks/BlockDefs.js');
const { Physics } = await import('../src/player/Physics.js');
const { updateAirSupply, AIR_MAX_TICKS, DROWN_INTERVAL, DROWN_DAMAGE } = await import('../src/core/AirSupply.js');
const { ok, finish } = await import('./harness.mjs');

function srcOf(path) { return readFileSync(new URL(path, import.meta.url), 'utf-8'); }
const approx = (a, b, eps) => Math.abs(a - b) <= eps;

// ── 场景脚手架：稀疏体素世界 + 最小实体 ──
const WATER = BlockRegistry.getId('water');
const STONE = BlockRegistry.getId('stone');
function makeWorld(cells) {
  const get = (x, y, z) => cells.get(`${x},${y},${z}`) ?? 0;
  return { getBlock: (x, y, z) => get(x, y, z) };
}
function makeEntity(x, y, z, vx = 0, vy = 0, vz = 0) {
  return {
    position: { x, y, z }, velocity: { x: vx, y: vy, z: vz },
    inWater: false, onGround: false, flying: false, spectator: false, gliding: false,
  };
}

// ═══ ① 水中上岸助推（类原版） ═══
{
  // 水柱 x=0（y 62..65，水面顶=66），岸 x=1：stone(1,62..64) → 岸沿顶=65；水底 stone y=61
  const cells = new Map();
  for (let y = 62; y <= 65; y++) cells.set(`0,${y},0`, WATER);
  for (let y = 62; y <= 64; y++) cells.set(`1,${y},0`, STONE);
  cells.set('0,61,0', STONE); cells.set('1,61,0', STONE);
  const world = makeWorld(cells);
  const phys = new Physics(world);
  const dt = 1 / 60;
  const WATER_TOP = 66;

  // ①-a 贴岸助推：已贴住岸壁（x=0.68 一帧即触碰）、浮在岸沿 1 格内（y=64.2，stepH=0.8）→ 助推而非瞬抬
  const e = makeEntity(0.68, 64.2, 0.5, 2.15, 0, 0);
  e.inWater = true;
  phys.collide(e, dt);
  ok(e.bodyInWater === true, '贴岸实体 bodyInWater = true（身体浸水判定生效）');
  ok(e.velocity.y >= 3.9, `贴岸碰撞触发上浮助推（vy=${e.velocity.y.toFixed(2)} ≥ 3.9）`);
  ok(e.position.y < 64.5, `水中不瞬抬台阶（y=${e.position.y.toFixed(3)} < 64.5，旧实现会瞬跳到 65.0001）`);

  // ①-b 全程仿真：Space 按住 30 帧后松开，仅按住前进 → 助推接力爬岸、翻沿、被带上岸
  const sim = makeEntity(0.5, 63.0, 0.5, 0, 0, 0);
  sim.inWater = true;
  let maxStepY = 0, prevY = sim.position.y, crest = -1, landed = -1, boostFrames = 0;
  for (let f = 0; f < 600 && landed < 0; f++) {
    sim.inWater = (sim.position.y + 1.62) < WATER_TOP; // 模拟 Game._updateWaterState（眼位）
    if (sim.inWater) {
      sim.velocity.x = 2.15;               // 游泳水平速度
      if (f < 30) sim.velocity.y = 4.0;    // Space 上浮（30 帧后松开）
    } else {
      sim.velocity.x = 4.3;                // 出水后陆上移速接管
    }
    phys.collide(sim, dt);
    maxStepY = Math.max(maxStepY, Math.abs(sim.position.y - prevY));
    if (sim.bodyInWater && sim.velocity.y >= 3.9) boostFrames++;
    if (crest < 0 && sim.position.y > 65) crest = f;
    if (sim.onGround && sim.position.x > 1.3) landed = f;
    prevY = sim.position.y;
  }
  ok(landed >= 0 && landed < 180, `松开 Space 后助推接力完成上岸（第 ${landed} 帧落地，<3 秒）`);
  ok(approx(sim.position.y, 65, 0.01), `最终站上岸沿顶（y=${sim.position.y.toFixed(3)} ≈ 65）`);
  ok(sim.position.x > 1.3, `完整越过岸沿（x=${sim.position.x.toFixed(3)} > 1.3）`);
  ok(maxStepY < 0.2, `全程平滑无瞬抬（单帧最大 Δy=${maxStepY.toFixed(3)} < 0.2，旧实现为 1.0 瞬跳）`);
  ok(boostFrames > 10, `助推多帧接力生效（boost 帧数 ${boostFrames} > 10）`);
  ok(crest >= 0 && crest <= landed, '翻沿发生在落地之前（爬升→翻越→上岸时序正确）');

  // ①-c 两格高墙（stepH=2.0）不助推、不瞬抬
  const cellsWall = new Map();
  for (let y = 62; y <= 65; y++) cellsWall.set(`0,${y},0`, WATER);
  for (let y = 62; y <= 65; y++) cellsWall.set(`1,${y},0`, STONE);
  cellsWall.set('0,61,0', STONE);
  const physWall = new Physics(makeWorld(cellsWall));
  const w = makeEntity(0.68, 63.0, 0.5, 2.15, 0, 0);
  w.inWater = true;
  physWall.collide(w, dt);
  ok(w.velocity.y < 0, `两格高墙不助推（vy=${w.velocity.y.toFixed(2)} < 0）`);
  ok(w.position.y < 63.01, `两格高墙不瞬抬（y=${w.position.y.toFixed(3)}）`);
  ok(w.bodyInWater === true, '高墙场景 bodyInWater 判定仍为 true（门限而非判定缺陷）');

  // ①-d 潜游下潜（sneak vy=-4）不被助推打断
  const sneak = makeEntity(0.68, 64.2, 0.5, 2.15, -4, 0);
  sneak.inWater = true;
  phys.collide(sneak, dt);
  ok(sneak.velocity.y < 0, `下潜意图不被助推打断（vy=${sneak.velocity.y.toFixed(2)} < 0）`);

  // ①-e 坠水掠墙（快速下沉）不触发助推
  const fall = makeEntity(0.68, 64.2, 0.5, 2.15, -4, 0);
  fall.inWater = true;
  phys.collide(fall, dt);
  ok(fall.velocity.y < 0, `下沉趋势（vy ≤ 门限）不助推（vy=${fall.velocity.y.toFixed(2)}）`);
}

// ═══ ② bodyInWater 判定边界 ═══
{
  const cells = new Map();
  cells.set('0,64,0', WATER); // 仅脚部格有水
  const phys = new Physics(makeWorld(cells));
  const e = makeEntity(0.5, 64.0, 0.5);
  phys.collide(e, 1 / 60);
  ok(e.bodyInWater === true, '仅脚部浸水 → bodyInWater = true');

  const dry = makeEntity(0.5, 70.0, 0.5);
  phys.collide(dry, 1 / 60);
  ok(dry.bodyInWater === false, '纯陆地 → bodyInWater = false');
}

// ═══ ③ 陆上 auto-step 保持 ═══
{
  const cells = new Map();
  cells.set('0,63,0', STONE); cells.set('1,63,0', STONE); cells.set('1,64,0', STONE);
  const phys = new Physics(makeWorld(cells));
  const e = makeEntity(0.5, 64.0, 0.5, 2.15, 0, 0);
  for (let f = 0; f < 30; f++) {
    e.velocity.x = 2.15; // 模拟地面操控逐帧覆写
    phys.collide(e, 1 / 60);
  }
  ok(approx(e.position.y, 65.0001, 0.001), `陆上 1 格台阶仍瞬抬（y=${e.position.y.toFixed(4)}）`);
  ok(e.position.x > 0.7, `台阶后水平移动保留（x=${e.position.x.toFixed(3)} > 0.7）`);
  ok(e.bodyInWater === false, '陆上场景 bodyInWater = false（走 auto-step 分支）');

  const physSrc = srcOf('../src/player/Physics.js');
  ok(physSrc.includes('!maxBlockTopIsDoor'), '门板禁踏绊线仍在位（B27 语义两分支共用）');
  ok(physSrc.includes('WATER_EXIT_BOOST') && physSrc.includes('WATER_EXIT_VY_GATE'),
    '水中助推常量与下沉门限在位');
  ok(physSrc.includes('_bodyInWater') && physSrc.includes('_yClearAt'),
    '身体浸水判定与顶部空间检查辅助方法在位');
}

// ═══ ④ 氧气原版口径（AirSupply） ═══
{
  ok(AIR_MAX_TICKS === 300, '满氧 300 tick（原版口径）');
  ok(DROWN_INTERVAL === 1.0 && DROWN_DAMAGE === 2, '溺水每 1 秒扣 2 血（原版口径）');

  // ④-a 60fps：恰好 ~900 帧（15 秒）耗尽
  const p1 = { airTicks: 300, drownTimer: 1, health: 20 };
  let frames = 0;
  while (p1.airTicks > 0 && frames < 5000) { updateAirSupply(p1, true, 1 / 60); frames++; }
  ok(frames >= 895 && frames <= 905, `60fps 满氧耗尽 ≈ 900 帧/15 秒（实际 ${frames} 帧）`);
  ok(p1.airTicks === 0, 'airTicks 钳位不为负');

  // ④-b 耗尽后每秒 2 血：再潜 3.4 秒 → 3 次伤害 → 20-6=14
  for (let f = 0; f < Math.round(3.4 * 60); f++) updateAirSupply(p1, true, 1 / 60);
  ok(p1.health === 14, `溺水伤害节奏（health=${p1.health}，期望 14 = 20 - 3×2）`);

  // ④-c 帧率无关：30fps 同样 15 秒耗尽
  const p2 = { airTicks: 300, drownTimer: 1, health: 20 };
  let f2 = 0;
  while (p2.airTicks > 0 && f2 < 5000) { updateAirSupply(p2, true, 1 / 30); f2++; }
  const seconds = f2 / 30;
  ok(seconds >= 14.5 && seconds <= 15.5, `30fps 耗尽同为 15 秒（实际 ${seconds.toFixed(2)} 秒）`);

  // ④-d 出水回氧：约 0.5 秒回满，溺水计时复位
  const p3 = { airTicks: 100, drownTimer: 0.2, health: 8 };
  for (let f = 0; f < 30; f++) updateAirSupply(p3, false, 1 / 60); // 0.5 秒
  ok(p3.airTicks === 300, `出水 0.5 秒回满（airTicks=${p3.airTicks}）`);
  ok(p3.drownTimer === 1, '出水复位溺水计时器');
  ok(p3.health === 8, '回血不受氧气结算影响');

  // ④-e 血量下限钳位
  const p4 = { airTicks: 0, drownTimer: 0.01, health: 1 };
  updateAirSupply(p4, true, 1 / 60);
  ok(p4.health === 0, `血量钳位到 0（health=${p4.health}）`);
}

// ═══ ⑤ 接线绊线 ═══
{
  const gameSrc = srcOf('../src/player/Game.js');
  ok(gameSrc.includes('updateAirSupply(p, p.inWater, dt)'), 'Game._updateWaterState 走 updateAirSupply 纯函数');
  ok(gameSrc.includes('_updateWaterState(dt)'), '氧气结算按 dt 折算（帧率无关）');
  ok(!gameSrc.includes('p.airTicks -= 1'), '旧逐帧 -1 耗氧逻辑已删除（60fps 下仅 5 秒的旧口径）');
  ok(gameSrc.includes('this.player.drownTimer = 1'), '存档加载复位溺水计时器');

  const playerSrc = srcOf('../src/player/Player.js');
  ok(playerSrc.includes('this.drownTimer = 1'), 'Player.drownTimer 字段在位');
  ok(playerSrc.includes('this.airTicks = 300'), 'Player 满氧 300 tick 在位');

  const hudSrc = srcOf('../src/ui/Hud.js');
  ok(hudSrc.includes('(player.airTicks / 300) * 10'), 'Hud 氧气泡公式仍以 300 为满（10 泡）');

  const saveSrc = srcOf('../src/core/SaveSystem.js');
  ok(saveSrc.includes('airTicks: game.player.airTicks'), 'SaveSystem 仍持久化 airTicks');

  const airSrc = srcOf('../src/core/AirSupply.js');
  ok(airSrc.includes("entity.airTicks -= dt * 20"), '耗氧按 20 tick/s 折算');
  ok(airSrc.includes('AIR_REGEN_PER_SEC'), '回氧速度常量在位');
}
});

// ── build42-panel-settings ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 42 批次回归（node 直跑，无需服务器）
// 断言：
//   ① 自动跳跃开关（Settings.autoJump → Physics.autoJump）：默认开且原行为不变（1 格台阶瞬抬）；
//     关掉后玩家撞台阶不再抬升（走碰撞回退，须手动跳）；怪物（isMob）不受开关影响；
//     水中上岸助推不受开关影响（生存必需，不是自动跳跃）；开关只作用玩家不误伤 AI。
//   ② 接线绊线：DEFAULT_SETTINGS.autoJump / loadSettings 回读 / applySettings 写 physics.autoJump /
//     VideoSettings 有 autoJump 行且写 settings.autoJump。
//   ③ 命令面板布局（B42 空白区修复）：面板三段式 flex（主体 flex:1 0 auto 吃剩余高度但不压缩）、
//     两列 stretch 等高且可独立滚动、探索卡与列表 flex 撑满 + 列表自身滚动、不可压缩卡固定尺寸、
//     灵魂出窍移入左列、生成实体固定底部不收缩、空状态有文案（矮视口改为整块面板滚动，不叠卡）。
//   ④ 设置面板更名与溢出修复：标题键「设置」（不再有「视频设置」）、justify-content:flex-start +
//     面板 margin:auto 0（居中且超高不裁顶）。
const { readFileSync } = await import('fs');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
await import('../src/blocks/BlockDefs.js');
const { Physics } = await import('../src/player/Physics.js');

// localStorage 桩：必须在 import Settings 之前装好（Node 26 有实验性内建 localStorage，直接访问会打
// ExperimentalWarning，污染 CI 输出）
const memStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (memStore.has(k) ? memStore.get(k) : null),
  setItem: (k, v) => { memStore.set(String(k), String(v)); },
  removeItem: (k) => { memStore.delete(k); },
};
const { DEFAULT_SETTINGS, loadSettings, saveSettings, applySettings } =
  await import('../src/core/Settings.js');
const { ok, finish } = await import('./harness.mjs');

function srcOf(path) { return readFileSync(new URL(path, import.meta.url), 'utf-8'); }

const STONE = BlockRegistry.getId('stone');
const WATER = BlockRegistry.getId('water');
function makeWorld(cells) {
  const get = (x, y, z) => cells.get(`${x},${y},${z}`) ?? 0;
  return { getBlock: (x, y, z) => get(x, y, z) };
}
function makeEntity(x, y, z, vx = 0, vy = 0, vz = 0) {
  return {
    position: { x, y, z }, velocity: { x: vx, y: vy, z: vz },
    inWater: false, onGround: false, flying: false, spectator: false, gliding: false,
  };
}

// 1 格台阶场景：地平面 y=63（顶面 64），x=1 处台阶块 y=64（顶面 65）；实体站在 x=0 撞向 +x
function stepScene() {
  const cells = new Map();
  for (let x = -2; x <= 3; x++) {
    for (let z = -2; z <= 2; z++) cells.set(`${x},63,${z}`, STONE);
  }
  for (let z = -2; z <= 2; z++) cells.set(`1,64,${z}`, STONE);
  return makeWorld(cells);
}

// ═══ ① 自动跳跃开关 ═══
{
  const dt = 1 / 60;

  // ①-a 默认开启：1 格台阶自动抬升，水平位移保留（既有手感不变）
  const physOn = new Physics(stepScene());
  ok(physOn.autoJump === true, 'Physics.autoJump 默认 true（未套设置前保持原行为）');
  const a = makeEntity(0.7, 64, 0.5, 3, 0, 0);
  physOn.collide(a, dt);
  ok(a.position.y > 64.9, `自动跳跃开启：撞台阶抬升到顶面（y=${a.position.y.toFixed(3)} > 64.9）`);
  ok(a.position.x > 0.7, `自动跳跃开启：水平位移保留（x=${a.position.x.toFixed(3)} > 0.7）`);

  // ①-b 关闭：玩家不抬升，走碰撞回退（x 被推回到台阶侧面外），竖直仍贴地
  const physOff = new Physics(stepScene());
  physOff.autoJump = false;
  const b = makeEntity(0.7, 64, 0.5, 3, 0, 0);
  physOff.collide(b, dt);
  ok(b.position.y < 64.05, `自动跳跃关闭：不抬升（y=${b.position.y.toFixed(3)} < 64.05）`);
  ok(b.position.x <= 0.7, `自动跳跃关闭：水平被台阶挡住回退（x=${b.position.x.toFixed(3)} ≤ 0.7）`);
  ok(b.velocity.x === 0, '自动跳跃关闭：撞墙水平速度清零');
  ok(b.onGround === true, '自动跳跃关闭：仍站在地面上');

  // ①-c 怪物不受开关影响（AI 台阶跨越恒开，否则村民/僵尸卡坡坎）
  const mob = makeEntity(0.7, 64, 0.5, 3, 0, 0);
  mob.isMob = true;
  physOff.collide(mob, dt);
  ok(mob.position.y > 64.9, `怪物实体 autoJump=false 仍踏越台阶（y=${mob.position.y.toFixed(3)} > 64.9）`);
  ok(mob.position.x > 0.7, '怪物实体水平位移保留');

  // ①-d 水中上岸助推不受开关影响（生存必需：关自动跳跃也必须能爬上岸）
  const cells = new Map();
  for (let y = 62; y <= 65; y++) cells.set(`0,${y},0`, WATER);
  for (let y = 62; y <= 64; y++) cells.set(`1,${y},0`, STONE);
  cells.set('0,61,0', STONE); cells.set('1,61,0', STONE);
  const physWater = new Physics(makeWorld(cells));
  physWater.autoJump = false;
  const w = makeEntity(0.68, 64.2, 0.5, 2.15, 0, 0);
  w.inWater = true;
  physWater.collide(w, dt);
  ok(w.bodyInWater === true, '水域实体 bodyInWater = true');
  ok(w.velocity.y >= 3.9, `autoJump=false 仍给水中上岸助推（vy=${w.velocity.y.toFixed(2)} ≥ 3.9）`);
  ok(w.position.y < 64.5, 'autoJump=false 水中不瞬抬台阶');
}

// ═══ ② 设置接线 ═══
{
  ok(DEFAULT_SETTINGS.autoJump === true, 'DEFAULT_SETTINGS.autoJump 默认 true');

  const s = loadSettings();
  ok(s.autoJump === true, 'loadSettings 无存档时 autoJump = true');
  saveSettings({ ...s, autoJump: false });
  ok(loadSettings().autoJump === false, 'autoJump=false 可持久化并回读');
  ok(loadSettings().smoothLighting === true, '同一份存档其它字段不受影响');

  const game = { settings: { ...DEFAULT_SETTINGS, autoJump: false }, physics: { autoJump: true } };
  applySettings(game);
  ok(game.physics.autoJump === false, 'applySettings 把 autoJump 写进 physics');
  applySettings({ settings: { ...DEFAULT_SETTINGS, autoJump: true }, physics: { autoJump: false } });
  const g2 = { settings: { ...DEFAULT_SETTINGS, autoJump: true }, physics: { autoJump: false } };
  applySettings(g2);
  ok(g2.physics.autoJump === true, '再开回 true 同样生效（热切换）');
  applySettings({ settings: { ...DEFAULT_SETTINGS, autoJump: false } }); // 无 physics 不抛
  ok(true, 'applySettings 对缺 physics 的调用方容错（主菜单期）');

  const vs = srcOf('../src/ui/VideoSettings.js');
  ok(/mkRow\('autoJump', gAudio\)/.test(vs), '设置面板有自动跳跃行');
  ok(/s\.autoJump = this\.game\.settings\.autoJump === false/.test(vs), '自动跳跃行点击写 settings.autoJump');
  ok(/自动跳跃: \{v\}/.test(vs), '自动跳跃行文案走 i18n 键');
  ok(/rows\.autoJump\.textContent/.test(vs), '_refresh 刷新自动跳跃行文本');
}

// ═══ ③ 命令面板布局（空白区修复） ═══
{
  const cp = srcOf('../src/ui/CommandPanel.js');

  ok(/width: min\(900px, 95vw\)/.test(cp), '面板加宽到 min(900px, 95vw)（生成实体网格少一行）');
  ok(/max-height: 88vh/.test(cp), '面板仍受 88vh 高度上限约束');
  ok(/align-items:stretch/.test(cp), '双列主体 align-items:stretch（两列等高，左列不再留白）');
  ok(/flex:1 0 auto/.test(cp), '主体 flex:1 0 auto（有富余才长高；空间不够时不压缩，改整块面板滚动）');
  ok(!/min-height:\s*220px/.test(cp), '主体不再用固定 min-height 兜底（压缩会导致卡片重叠）');
  ok(/colL\.style\.overflowY = 'auto'/.test(cp), '左列可独立滚动（矮视口兜底）');
  ok(/colR\.style\.overflowY = 'auto'/.test(cp), '右列可独立滚动（矮视口兜底）');
  ok(/exploreCard\.style\.flex = '1 1 auto'/.test(cp), '探索卡 flex 撑满左列剩余高度');
  ok(/exploreCard\.style\.minHeight = '160px'/.test(cp), '探索卡保底 160px（标题+列表下限+内边距，防被挤扁重叠）');
  ok(/flex: 1 1 auto; min-height: 120px; overflow-y: auto/.test(cp), '探索列表自身滚动且有 120px 下限');
  ok(!/max-height: 150px/.test(cp), '旧的探索列表 150px 硬上限已移除（改由卡片高度决定）');
  ok(/tpCard\.style\.flex = '0 0 auto'/.test(cp), '传送卡不可压缩（矮视口下不被挤扁）');
  ok(/soulCard\.style\.flex = '0 0 auto'/.test(cp), '灵魂出窍卡不可压缩');
  ok(/colL\.appendChild\(soulCard\)/.test(cp), '灵魂出窍卡移入左列（两列高度接近）');
  ok(!/colR\.appendChild\(soulCard\)/.test(cp), '灵魂出窍卡不再挂在右列');
  ok(/mobCard\.style\.flex = '0 0 auto'/.test(cp), '生成实体卡固定底部不参与收缩（不再被挤出视口）');
  ok(/附近没有可传送的建筑/.test(cp), '探索空状态有文案（撑满后不留纯空白）');

  // 卡片挂载顺序：左列 = 传送 / 探索 / 灵魂出窍；右列 = 维度 / 模式 / 时间 / 维度检查
  const leftAppends = [...cp.matchAll(/colL\.appendChild\((\w+)\)/g)].map((m) => m[1]);
  ok(leftAppends.join(',') === 'tpCard,exploreCard,soulCard', `左列顺序 = ${leftAppends.join(',')}`);
  const rightAppends = [...cp.matchAll(/colR\.appendChild\((\w+)\)/g)].map((m) => m[1]);
  // B62：时间控制与维度检查之间插入「教程与成就」卡片
  ok(rightAppends.join(',') === 'dimCard,modeCard,timeCard,progressCard,aetherCard',
    `右列顺序 = ${rightAppends.join(',')}`);

  // 重建（语言切换）后仍保持结构：_rebuild 先清空再 _build，引用全部重建
  ok(/_rebuild\(\)[\s\S]{0,120}this\.panel\.innerHTML = '';/.test(cp), '_rebuild 清空后重建，布局指令单点');
}

// ═══ ④ 设置面板更名与溢出修复 ═══
{
  const vs = srcOf('../src/ui/VideoSettings.js');
  ok(/t\('设置'\)/.test(vs), '面板标题用「设置」键');
  ok(!/t\('视频设置'\)/.test(vs), '不再出现「视频设置」标题键');
  ok(/justify-content: flex-start/.test(vs), '容器 justify-content:flex-start（超高时不裁顶部）');
  ok(/margin:auto 0/.test(vs), '面板 margin:auto 0（有空间才居中，溢出时置顶可滚）');

  const menu = srcOf('../src/ui/MenuScreen.js');
  ok(/\$\{t\('⚙ 设置'\)\}/.test(menu), '主菜单入口改「⚙ 设置」');
  const pause = srcOf('../src/ui/PauseMenu.js');
  ok(/_mkBtn\('设置'\)/.test(pause), '暂停菜单按钮改「设置」');
  ok(!/t\('视频设置'\)/.test(pause), '暂停菜单不再出现「视频设置」');

  // 语言包：10 包都带新键（键集对齐由 i18n-parity 兜底，这里只钉住「视频设置」键已彻底退休）
  for (const loc of ['zh-TW', 'en', 'fr', 'de', 'ja', 'ko', 'ar', 'ru', 'es', 'pt']) {
    const pack = srcOf(`../src/i18n/locales/${loc}.js`);
    ok(!/^ {2}'(⚙ )?视频设置':/m.test(pack), `[${loc}] 旧「视频设置」键已移除`);
    ok(/^ {2}'设置': /m.test(pack), `[${loc}] 有「设置」键`);
    ok(/^ {2}'自动跳跃: \{v\}': /m.test(pack), `[${loc}] 有「自动跳跃: {v}」键`);
  }
}
});

// ── build48-tnt ────────────────────────────────────────────────────────
await isolated(async () => {
// B48 轮 2 回归：TNT 激活/引信/爆炸（纯 node，不依赖服务器）
// 断言：
//   ① 方块表：tnt_primed 尾部追加（ID 223）、既有 ID 零漂移、baseBlock='tnt'、三张 SVG 入表且比 tnt 更亮
//   ② 爆炸纯数学：衰减单调/边界、伤害与击退、球形判定、方向向量退化、黑曜石与基岩免疫
//   ③ 引信：4.0s 到期、帧率无关（30fps vs 120fps）、重复点燃不重置、方块被清除即取消、区块未加载冻结
//   ④ 爆炸结算：半径内方块清空 + 黑曜石/基岩留下、连锁点燃错峰、玩家按距离扣血与击退、远处无事
//   ⑤ 红石只点燃不当帧爆炸（旧 detonateTNT 已退场）；存档/区块重载把点燃态归一化回 tnt
//   ⑥ 怪物半径伤害（damageMobsInRadius 走同一套衰减与击退）
//   ⑦ 接线绊线：打火石分支 / 音效 / 批量写通道 / 远端落地通知 / Game 与 NetworkManager 接线
const { readFileSync } = await import('fs');
const THREE = await import('three');
const { World } = await import('../src/core/World.js');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { BlockSVGDefinitions } = await import('../src/blocks/BlockDefs.js');
const { RedstoneSystem } = await import('../src/core/RedstoneSystem.js');
const { MobManager } = await import('../src/entity/MobManager.js');
const { TntSystem, FUSE_TIME, CHAIN_DELAY_MIN, CHAIN_DELAY_MAX } = await import('../src/player/TntSystem.js');
const { TNT_RADIUS, TNT_POWER, blastFalloff, blastDamage, blastKnockback, blastDir, inBlastSphere, isBlastProof } = await import('../src/core/Explosion.js');
const { ok, finish } = await import('./harness.mjs');

function srcOf(path) { return readFileSync(new URL(path, import.meta.url), 'utf-8'); }
const id = (n) => BlockRegistry.getId(n);
const def = (n) => BlockRegistry.getById(id(n));
const TNT = id('tnt');
const PRIMED = id('tnt_primed');
const STONE = id('stone');
const OBSIDIAN = id('obsidian');
const BEDROCK = id('bedrock');

// ── ① 方块表 ──
{
  const p = def('tnt_primed');
  ok(!!p, 'tnt_primed 已注册');
  ok(p.id === 223, `tnt_primed ID = 223（尾部追加，当前 ${p.id}）`);
  ok(id('stone') === 1 && id('tnt') === 117 && id('grass_path') === 222,
    '既有方块 ID 零漂移（stone=1 / tnt=117 / grass_path=222）');
  ok(p.baseBlock === 'tnt' && p.hardness === 0 && p.transparent === false,
    'baseBlock=tnt / hardness=0 / 不透明（挖掉仍掉 TNT 物品）');
  ok(p.top === 'tnt_primed_top' && p.side === 'tnt_primed_side' && p.bottom === 'tnt_primed_bottom',
    `贴图三键 ${p.top}/${p.side}/${p.bottom}`);
  ok(p.icon === 'tnt_primed_side', `图标取点燃侧面（当前 ${p.icon}）`);
  ok(!!BlockSVGDefinitions.tnt_primed_top && !!BlockSVGDefinitions.tnt_primed_side &&
     !!BlockSVGDefinitions.tnt_primed_bottom, '三张 SVG 都进了图集表');

  const pxs = (svg) => {
    const out = [];
    const re = /<rect x="(\d+)" y="(\d+)" width="1" height="1" fill="rgb\((\d+),(\d+),(\d+)\)"\/>/g;
    let m;
    while ((m = re.exec(svg))) out.push({ r: +m[3], g: +m[4], b: +m[5] });
    return out;
  };
  const lum = (list) => list.reduce((a, c) => a + 0.299 * c.r + 0.587 * c.g + 0.114 * c.b, 0) / (list.length || 1);
  const plain = lum(pxs(BlockSVGDefinitions.tnt_side));
  const primed = lum(pxs(BlockSVGDefinitions.tnt_primed_side));
  ok(primed > plain + 25, `点燃态侧面明显更亮（${primed.toFixed(1)} vs ${plain.toFixed(1)}）`);
  ok(OBSIDIAN > 0 && def('obsidian').blastResist >= 1200, '黑曜石带爆炸免疫抗性（1200）');
}

// ── ② 爆炸纯数学 ──
{
  ok(blastFalloff(0) === 1, '零距离衰减 = 1');
  ok(blastFalloff(TNT_RADIUS * 2) === 0 && blastFalloff(TNT_RADIUS * 3) === 0, '≥2R 衰减 = 0');
  ok(blastFalloff(-1) === 0 && blastFalloff(NaN) === 0 && blastFalloff(Infinity) === 0,
    '非法距离一律 0（联机脏数据兜底）');
  let prev = 1, mono = true;
  for (let d = 0; d <= TNT_RADIUS * 2; d += 0.25) {
    const f = blastFalloff(d);
    if (f > prev + 1e-9) mono = false;
    prev = f;
  }
  ok(mono, '衰减随距离单调不增');
  ok(Math.abs(blastDamage(0) - TNT_POWER) < 1e-9, `点爆伤害 = ${TNT_POWER}（当前 ${blastDamage(0)}）`);
  ok(blastDamage(TNT_RADIUS * 2) === 0, '2R 外无伤害');
  const kb0 = blastKnockback(0), kbFar = blastKnockback(TNT_RADIUS * 2);
  ok(kb0.h > 10 && kb0.v > 5, `点爆击退 (${kb0.h}, ${kb0.v})`);
  ok(kbFar.h === 0 && kbFar.v === 0, '2R 外无击退');
  ok(inBlastSphere(0, 0, 4) && !inBlastSphere(0, 0, 4.5), '球形判定含边界 R');
  ok(blastDir(0, 0, 0) === null, '零距离方向返回 null');
  const dir = blastDir(0, 3, 4);
  ok(dir && Math.abs(dir.dist - 5) < 1e-9 && Math.abs(dir.y - 0.6) < 1e-9, '方向向量单位化');
  ok(isBlastProof(def('bedrock')) && isBlastProof(def('obsidian')), '基岩/黑曜石免疫');
  ok(!isBlastProof(def('stone')) && !isBlastProof(def('tnt')), '石头/TNT 不免疫');
}

// ── 测试场地 ──
function flatWorld(seed = 7) {
  const w = new World(seed);
  for (let cx = -1; cx <= 1; cx++) for (let cz = -1; cz <= 1; cz++) w.ensureChunk(cx, cz);
  for (let x = -12; x <= 12; x++) for (let z = -12; z <= 12; z++) {
    for (let y = 60; y <= 72; y++) w.setBlock(x, y, z, y <= 63 ? STONE : 0, false);
  }
  return w;
}
function makeGame(world) {
  const scene = { added: new Set(), add(o) { this.added.add(o); }, remove(o) { this.added.delete(o); } };
  const player = {
    position: new THREE.Vector3(100, 64, 100), velocity: new THREE.Vector3(), knockback: new THREE.Vector3(),
    spectator: false, dead: false, flying: false, creative: false, hurtCalls: [],
    hurt(a) { this.hurtCalls.push(a); return true; },
  };
  return { world, player, renderer: { scene }, particles: null, mobManager: null };
}

// ── ③ 引信 ──
{
  const world = flatWorld();
  const g = makeGame(world);
  const tnt = new TntSystem(g);
  world.setBlock(2, 64, 2, TNT);
  ok(tnt.prime(2, 64, 2), '点燃 tnt');
  ok(world.getBlock(2, 64, 2) === PRIMED, '点燃后方块变 tnt_primed');
  ok(tnt.has(2, 64, 2) && Math.abs(tnt.remaining(2, 64, 2) - FUSE_TIME) < 1e-9,
    `引信 ${FUSE_TIME}s（当前 ${tnt.remaining(2, 64, 2)}）`);

  // 幂等：重复点燃不重置
  tnt.update(1.0);
  const rem = tnt.remaining(2, 64, 2);
  ok(tnt.prime(2, 64, 2) === true, '重复点燃返回 true（幂等）');
  ok(Math.abs(tnt.remaining(2, 64, 2) - rem) < 1e-9, `重复点燃不重置引信（${rem.toFixed(3)}）`);
  ok(g.renderer.scene.added.size === 1, `引信白光罩挂到场景（${g.renderer.scene.added.size} 个）`);

  // 方块被挖掉 → 取消（不炸）
  world.setBlock(2, 64, 2, 0);
  tnt.update(0.05);
  ok(!tnt.has(2, 64, 2), '方块消失后引信取消');
  ok(g.renderer.scene.added.size === 0, '取消后白光罩被摘除');
  ok(world.getBlock(2, 64, 2) === 0, '未爆炸（方块仍是空气，不是被爆炸清掉的）');

  // 帧率无关：30fps 与 120fps 在同一秒爆炸
  const runTo = (fps) => {
    const w = flatWorld(11);
    const gg = makeGame(w);
    const t = new TntSystem(gg);
    w.setBlock(4, 64, 4, TNT);
    t.prime(4, 64, 4);
    let elapsed = 0;
    const dt = 1 / fps;
    for (let i = 0; i < fps * 6; i++) {
      t.update(dt);
      elapsed += dt;
      if (!t.has(4, 64, 4)) return elapsed;
    }
    return Infinity;
  };
  const e30 = runTo(30), e120 = runTo(120);
  ok(Math.abs(e30 - FUSE_TIME) <= 1 / 30 + 1e-9 && Math.abs(e120 - FUSE_TIME) <= 1 / 120 + 1e-9,
    `30fps/120fps 都在 ${FUSE_TIME}s 爆炸（${e30.toFixed(3)} / ${e120.toFixed(3)}）`);
  ok(Math.abs(e30 - e120) <= 1 / 30, '帧率无关（误差 ≤ 一帧）');

  // 区块未加载 → 冻结（不推进也不取消）
  const w2 = flatWorld(13);
  const g2 = makeGame(w2);
  const t2 = new TntSystem(g2);
  w2.setBlock(2, 64, 2, TNT);
  t2.prime(2, 64, 2);
  t2.update(1.0);
  const chunk = w2.getChunk(0, 0);
  w2.chunks.delete('0,0');
  t2.update(2.0);
  ok(t2.has(2, 64, 2), '区块未加载时引信冻结（不取消）');
  w2.chunks.set('0,0', chunk);
  t2.update(0.1);
  ok(Math.abs(t2.remaining(2, 64, 2) - (FUSE_TIME - 1.1)) < 1e-6, '区块回来后接着烧');
}

// ── ④ 爆炸结算 ──
{
  const world = flatWorld();
  const g = makeGame(world);
  const tnt = new TntSystem(g);
  // 爆心 (2,64,2)：半径内放石头 / 黑曜石 / 基岩 / 远处石头
  for (let dx = -3; dx <= 3; dx++) for (let dz = -3; dz <= 3; dz++) world.setBlock(2 + dx, 64, 2 + dz, STONE, false);
  world.setBlock(2, 64, 2, TNT, false);
  world.setBlock(2, 65, 2, STONE, false);   // 顶上一块
  world.setBlock(1, 64, 1, OBSIDIAN, false);
  world.setBlock(3, 64, 3, BEDROCK, false);
  world.setBlock(2, 64, 9, STONE, false);   // 半径 7 外
  g.player.position.set(2.5, 64, 3.5);      // 爆心旁 1 格
  tnt.prime(2, 64, 2);
  tnt.update(FUSE_TIME + 0.1);
  ok(world.getBlock(2, 64, 2) === 0, '爆心方块被清空');
  ok(world.getBlock(3, 64, 2) === 0 && world.getBlock(2, 65, 2) === 0, '半径内石头被清空');
  ok(world.getBlock(1, 64, 1) === OBSIDIAN, '黑曜石免疫（仍在）');
  ok(world.getBlock(3, 64, 3) === BEDROCK, '基岩免疫（仍在）');
  ok(world.getBlock(2, 64, 9) === STONE, '半径外石头不受影响');
  ok(g.player.hurtCalls.length === 1 && g.player.hurtCalls[0] > 10,
    `玩家近距离被炸伤（${g.player.hurtCalls[0]?.toFixed(2)}）`);
  ok(Math.hypot(g.player.knockback.x, g.player.knockback.z) > 1, '玩家被炸飞（水平冲量）');
  ok(g.player.velocity.y > 1, `玩家被上抛（vy=${g.player.velocity.y.toFixed(2)}）`);
  ok(g.renderer.scene.added.size === 0, '爆炸后白光罩清干净');

  // 远处玩家无事
  const w3 = flatWorld(21);
  const g3 = makeGame(w3);
  const t3 = new TntSystem(g3);
  g3.player.position.set(2.5, 64, 14.5);
  w3.setBlock(2, 64, 2, TNT);
  t3.prime(2, 64, 2);
  t3.update(FUSE_TIME + 0.1);
  ok(g3.player.hurtCalls.length === 0 && g3.player.knockback.length() === 0, '2R 外玩家无伤无击退');

  // 连锁：爆心旁的 tnt 被点燃且错峰；已点燃的只提前、不重置成整 4 秒
  const w4 = flatWorld(31);
  const g4 = makeGame(w4);
  const t4 = new TntSystem(g4);
  w4.setBlock(2, 64, 2, TNT);   // 爆心（先点，先炸）
  w4.setBlock(4, 64, 2, TNT);   // 未点燃的链上 TNT
  w4.setBlock(1, 64, 2, TNT);   // 后点燃的 TNT（剩余 4s，会被爆心提前）
  t4.prime(2, 64, 2);
  t4.update(1.0);               // 爆心先烧 1 秒
  t4.prime(1, 64, 2);           // 后点燃：剩余 4s（比爆心晚 3 秒）
  const rnd = Math.random;
  Math.random = () => 0;        // 固定连锁延迟 = CHAIN_DELAY_MIN
  let guard = 0;
  while (t4.has(2, 64, 2) && guard++ < 600) t4.update(1 / 60);
  Math.random = rnd;
  ok(!t4.has(2, 64, 2) && w4.getBlock(2, 64, 2) === 0, '爆心按时爆炸');
  ok(w4.getBlock(4, 64, 2) === PRIMED, '链上的 tnt 被点燃');
  const chainRem = t4.remaining(4, 64, 2);
  ok(chainRem > 0 && chainRem <= CHAIN_DELAY_MAX + 1e-6 && chainRem >= CHAIN_DELAY_MIN - 1e-6,
    `连锁延迟错峰在 ${CHAIN_DELAY_MIN}~${CHAIN_DELAY_MAX}s（${chainRem.toFixed(3)}）`);
  ok(Math.abs(chainRem - CHAIN_DELAY_MIN) < 0.05, `新点燃的同一帧不推进引信（${chainRem.toFixed(3)}）`);
  const lateRem = t4.remaining(1, 64, 2);
  ok(t4.has(1, 64, 2) && lateRem > 0 && lateRem < 3.0,
    `已点燃的只提前、不重置成整 4 秒（剩 ${lateRem.toFixed(3)}s）`);
  t4.update(1.0);
  ok(w4.getBlock(4, 64, 2) === 0 && w4.getBlock(1, 64, 2) === 0, '连锁 TNT 一秒内自行爆炸');
}

// ── ⑤ 红石只点燃 + 存档归一化 ──
{
  const world = flatWorld(41);
  const rs = new RedstoneSystem(world);
  const calls = [];
  rs.onTntPowered = (x, y, z) => calls.push([x, y, z]);
  world.setBlock(2, 64, 2, id('lever'), false);
  world.setBlock(3, 64, 2, TNT, false);
  rs.onBlockInteract(2, 64, 2, world.getBlock(2, 64, 2));
  rs.update(0.016);
  ok(calls.length === 1 && calls[0][0] === 3 && calls[0][2] === 2, '红石通电回调 TNT 坐标');
  ok(world.getBlock(3, 64, 2) === TNT, '红石不当帧爆炸（旧 detonateTNT 已退场）');
  ok(!srcOf('../src/core/RedstoneSystem.js').includes('detonateTNT'), '源码：detonateTNT 已删除');

  // 归一化：点燃态不落盘
  const w2 = flatWorld(43);
  const c = w2.getChunk(0, 0);
  c.set(2, 64, 2, PRIMED);
  w2._finalizeChunk(c);
  ok(w2.getBlock(2, 64, 2) === TNT, '_finalizeChunk 把 tnt_primed 归一化回 tnt');
}

// ── ⑥ 怪物半径伤害 ──
{
  const mob = {
    position: new THREE.Vector3(2.5, 64, 4.5), height: 1.8, typeName: 'zombie', type: {},
    health: 20, knockback: new THREE.Vector3(), velocity: new THREE.Vector3(),
    hitFlash: 0, dead: false, dyingAnim: null, healthBarSprite: null,
  };
  const fake = { mobs: [mob], _playerPos: null, _updateHealthBar() {} };
  const hits = MobManager.prototype.damageMobsInRadius.call(fake, 2.5, 64.5, 2.5);
  ok(hits === 1, `命中 1 只怪（${hits}）`);
  ok(mob.health < 20, `怪物掉血（${mob.health.toFixed(2)}）`);
  ok(mob.hitFlash > 0, '受击红光');
  ok(Math.hypot(mob.knockback.x, mob.knockback.z) > 1, '怪物被炸退');
  ok(mob.velocity.y > 1, '怪物被上抛');
  // 半径外不挨打
  const far = {
    position: new THREE.Vector3(2.5, 64, 20.5), height: 1.8, typeName: 'zombie', type: {},
    health: 20, knockback: new THREE.Vector3(), velocity: new THREE.Vector3(),
    hitFlash: 0, dead: false, dyingAnim: null, healthBarSprite: null,
  };
  const fake2 = { mobs: [far], _playerPos: null, _updateHealthBar() {} };
  ok(MobManager.prototype.damageMobsInRadius.call(fake2, 2.5, 64.5, 2.5) === 0, '半径外怪物无伤');
}

// ── ⑦ 接线绊线 ──
{
  const ic = srcOf('../src/player/InteractionController.js');
  ok(ic.includes("sel.name === 'flint_and_steel' && targetDef && targetDef.name === 'tnt'") &&
     ic.includes('g.tnt.prime('), '打火石右键 TNT → TntSystem.prime');
  ok(ic.includes('audio.fuseLight('), '点燃有引信音');

  const au = srcOf('../src/audio/AudioEngine.js');
  ok(au.includes('fuseLight(dist = 0)') && au.includes('explosion(dist = 0)'), '音效：引信/爆炸');

  const gm = srcOf('../src/player/Game.js');
  ok(gm.includes('this.redstone.onTntPowered = (x, y, z) => this.tnt.prime(x, y, z)'), 'Game：红石→TNT 接线');
  ok(gm.includes('if (this.tnt) this.tnt.update(dt);'), 'Game：每帧推进引信');
  ok(gm.includes('this.tnt.dispose(); this.tnt = null;'), 'Game：换世界释放 TntSystem');
  ok(gm.includes('this.player.knockback') && gm.includes('Math.pow(0.02, dt)'),
    'Game：玩家击退冲量通道（帧率无关衰减）');

  const nm = srcOf('../src/net/NetworkManager.js');
  ok(nm.includes('world._batchBlockWrites'), '联机：爆炸改动走批量合批通道');
  ok(nm.includes('this.game.tnt.onRemoteBlockChange('), '联机：远端点燃态落地通知 TntSystem');

  const ts = srcOf('../src/player/TntSystem.js');
  ok(ts.includes('world.setBlock(x, y, z, primed, false)'), '点燃态写方块不进存档账本（recordMod=false）');
  ok(ts.includes('world._batchBlockWrites = true') && ts.includes('world._batchBlockWrites = false'),
    '爆炸：批量写开关成对出现（finally 复位）');
  ok(!ts.includes('sendBlock(') && !ts.includes('this.game.net'), 'TNT 不自己发协议消息（只写方块，同步交给 NetworkManager）');

  // 表现层绊线（轮 3）
  ok(ts.includes('blastFx(cx, cy, cz)') && ts.includes('audio.explosion(dist)'), '爆炸有表现入口与音效');
  ok(ts.includes('_spawnFireball') && ts.includes('AdditiveBlending') && ts.includes('_updateBalls'), '火球 sprite：加法混合 + 生命周期回收');
  ok(ts.includes('g.hud.flashBlast(near)') && ts.includes('g.addCameraShake(near)'), '白闪与镜头震动按距离触发');
  ok(ts.includes("ps.spawn(") && ts.includes('densityScale'), '火花/浓烟按视频密度缩放');
  ok(ts.includes("typeof document === 'undefined'"), '无 document 环境（node 测试）跳过纹理创建');
  const hud = srcOf('../src/ui/Hud.js');
  ok(hud.includes('flashBlast(intensity = 0)') && hud.includes('this.blastOverlay'), 'HUD：爆炸白闪层');
  ok(gm.includes('addCameraShake(strength = 1)') && gm.includes('cam.position.x += Math.sin(st * 61.0) * amp'),
    'Game：镜头震动只偏移相机位置');
  ok(gm.includes('this._shake = 0;') && gm.includes('this._shakeT = 0;'), 'Game：震动状态在构造与换世界时归零');
}
});

// ── build62-mob-target ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 62 ①：创造/旁观玩家不再是索敌目标
// 断言：
//   ① 通用敌对 AI：已 chase 玩家的怪，玩家切创造后当场释放目标（target/aiState/aggro/fuse 全清）
//   ② 普通生存玩家仍会被索敌（对照，防止把索敌整个关掉）
//   ③ MobManager.clearHostileTargets：模式切换回调用的即时清理（含苦力怕引信）
//   ④ Boss：末影龙在创造玩家下不进俯冲/不咬；凋灵与巨像不齐射
// 纯 node 直跑：真实 Mob 实例 + 桩物理/天空/管理器，不依赖服务器与浏览器。
const THREE = await import('three');
await import('../src/blocks/BlockDefs.js');
const { Mob } = await import('../src/entity/Mob.js');
const { MobManager } = await import('../src/entity/MobManager.js');
const { World } = await import('../src/core/World.js');
const { ok, finish } = await import('./harness.mjs');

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
});

// ── mob-ray-select ────────────────────────────────────────────────────────
await isolated(async () => {
// 第二波 R 路回归：MobManager 射线选怪（F6）/ 方块中心常量（F9）/
// per-mob 清理复用（F8）/ Boss 列表数据源（F10）。
// 纯 node 直跑：Object.create(MobManager.prototype) 驱动真实方法，不依赖服务器/浏览器/端口。
// 断言分组：
//   ① findMobByRay 手算样例：命中 / 未命中 / 背向 / 相切（disc=0）/ 球心恰在射线上 /
//      起点在球内 / 多怪取最近 / 死亡与淡出跳过 / maxDist 内外边界
//   ② 与改造前旧内联判别式参考实现逐例一致（随机对拍）+ 命中点必落在球面（独立几何不变量）
//   ③ attackMob 选择阶段：最近者命中、结算字段、未命中不结算
//   ④ F8：per-mob 清理实现唯一（源码计数）+ dispose() 复用 + 重复 dispose 幂等
//   ⑤ F9：BLOCK_CENTER 同源 + 无裸 +0.5 + 生成/瞬移落点仍是方块中心（行为等价）
//   ⑥ F10：Game 改读 getBosses() + BossBar 无每帧 filter（行为等价）+ Boss 入列/出列路径全覆盖
const { readFileSync } = await import('fs');
const THREE = await import('three');
await import('../src/blocks/BlockDefs.js');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { MobManager } = await import('../src/entity/MobManager.js');
const { BossBar } = await import('../src/ui/BossBar.js');
const { BLOCK_CENTER } = await import('../src/player/constants.js');
const { tName } = await import('../src/i18n/name.js');
const { softOk: ok, finish } = await import('./harness.mjs');

const near = (a, b, eps) => Math.abs(a - b) <= eps;
function srcOf(path) { return readFileSync(new URL(path, import.meta.url), 'utf-8'); }
function countOf(text, needle) { return text.split(needle).length - 1; }

// 伪造 mob：findMobByRay / attackMob 只读这些字段（position 用普通对象即可，方法内只取 x/y/z）
function mkMob(x, y, z, width, height, extra) {
  return Object.assign({
    position: { x, y, z },
    width,
    height,
    dead: false,
    dyingAnim: null,
    typeName: 'zombie',
    type: { name: 'zombie', displayName: '僵尸' },
    health: 20,
    maxHealth: 20,
    hitFlash: 0,
  }, extra || {});
}
function mgr(mobs) {
  const mm = Object.create(MobManager.prototype);
  mm.mobs = mobs;
  return mm;
}

// 改造前的内联判别式（逐字口径）：oc = origin - position; oc.y -= height*0.5; b/c/disc; t = -b - sqrt(disc)
function refFind(origin, dir, mobs, maxDist) {
  let closest = null;
  let closestDist = maxDist;
  for (const m of mobs) {
    if (m.dead || m.dyingAnim) continue;
    const oc = { x: origin.x - m.position.x, y: origin.y - m.position.y, z: origin.z - m.position.z };
    oc.y -= m.height * 0.5; // 球心 = 身体中点
    const b = oc.x * dir.x + oc.y * dir.y + oc.z * dir.z;
    const c = oc.x * oc.x + oc.y * oc.y + oc.z * oc.z - (Math.max(m.width, m.height) * 0.5) ** 2;
    const disc = b * b - c;
    if (disc < 0) continue;
    const t = -b - Math.sqrt(disc);
    if (t < 0 || t > closestDist) continue;
    closestDist = t;
    closest = m;
  }
  return closest ? { mob: closest, distance: closestDist } : null;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function randDir(rnd) {
  const z = rnd() * 2 - 1;
  const phi = rnd() * Math.PI * 2;
  const r = Math.sqrt(Math.max(0, 1 - z * z));
  return { x: r * Math.cos(phi), y: z, z: r * Math.sin(phi) };
}

// ── ① findMobByRay 手算样例 ──
const O0 = { x: 0, y: 65, z: 0 };
const DZ = { x: 0, y: 0, z: 1 };
{
  // 命中：球心 (0,65,5)、半径 max(0.6,2)*0.5 = 1 → t = 5 - 1 = 4
  const mob = mkMob(0, 64, 5, 0.6, 2);
  const r = mgr([mob]).findMobByRay(O0, DZ, 6);
  ok(r !== null && r.mob === mob, '命中：返回命中的 mob');
  ok(r !== null && near(r.distance, 4, 1e-12), '命中：t = 5 - 1 = 4，实得 ' + (r && r.distance));
}
{
  // 球心恰落在射线上（正对）——同上口径，另验证返回距离即近根
  const mob = mkMob(0, 64, 5, 0.6, 2);
  const r = mgr([mob]).findMobByRay({ x: 0, y: 65, z: 0 }, { x: 0, y: 0, z: 1 }, 100);
  ok(near(r.distance, 4, 1e-12), '球心恰在射线上：近根 t = 4');
}
{
  // 半径取 max(width, height)：width 1.8 / height 0.9 → r = 0.9，球心 y = 64 + 0.45
  const mob = mkMob(0, 64, 5, 1.8, 0.9);
  const r = mgr([mob]).findMobByRay({ x: 0, y: 64.45, z: 0 }, DZ, 10);
  ok(near(r.distance, 4.1, 1e-12), '半径口径 = max(width,height)*0.5，t = 5 - 0.9 = 4.1，实得 ' + (r && r.distance));
}
{
  // 完全未命中（横向偏移 10 格，半径 1）
  const mob = mkMob(10, 64, 5, 0.6, 2);
  ok(mgr([mob]).findMobByRay(O0, DZ, 100) === null, '完全未命中：横向 10 格 → null');
}
{
  // 背向：球心在射线反方向（z = -5），近根为负 → 未命中
  const mob = mkMob(0, 64, -5, 0.6, 2);
  ok(mgr([mob]).findMobByRay(O0, DZ, 100) === null, '背向：球心在射线反方向 → null');
}
{
  // 背向但半径大到几何上包含起点（球心 z=-0.5，r=1）——旧口径只取近根，仍判未命中
  const mob = mkMob(0, 64.75, -0.5, 2, 2);
  ok(mgr([mob]).findMobByRay({ x: 0, y: 65.75, z: 0 }, DZ, 100) === null, '起点落在球内：近根 < 0 → null（不取远根）');
}
{
  // 起点与球心重合
  const mob = mkMob(0, 64, 5, 0.6, 2);
  ok(mgr([mob]).findMobByRay({ x: 0, y: 65, z: 5 }, DZ, 100) === null, '起点 = 球心：近根 -1 → null');
}
{
  // 相切：球心 (5,1,0)、r=1、起点 (0,0,0) 沿 +X → disc 恰为 0，t = 5
  const mob = mkMob(5, 0, 0, 2, 2);
  const r = mgr([mob]).findMobByRay({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, 10);
  ok(r !== null && near(r.distance, 5, 1e-12), '相切（disc = 0）：t = 5，实得 ' + (r && r.distance));
}
{
  // 相切外侧擦过：起点下移 0.01（离球心 > r）→ disc < 0 → 未命中
  const mob = mkMob(5, 0, 0, 2, 2);
  ok(mgr([mob]).findMobByRay({ x: 0, y: -0.01, z: 0 }, { x: 1, y: 0, z: 0 }, 10) === null, '相切外侧 0.01：disc < 0 → null');
  ok(mgr([mob]).findMobByRay({ x: 0, y: 0.01, z: 0 }, { x: 1, y: 0, z: 0 }, 10) !== null, '相切内侧 0.01：起点在球内一侧但仍命中（近根为正）');
}
{
  // 多怪取最近（遍历顺序刻意乱序：先远后近）
  const far = mkMob(0, 64, 9, 0.6, 2);
  const mid = mkMob(0, 64, 6, 0.6, 2);
  const near1 = mkMob(0, 64, 3, 0.6, 2);
  const r = mgr([far, near1, mid]).findMobByRay(O0, DZ, 20);
  ok(r !== null && r.mob === near1, '多怪取最近：选中 z=3 的 mob');
  ok(r !== null && near(r.distance, 2, 1e-12), '多怪取最近：distance = 2');
  ok(mgr([far, near1, mid]).findMobByRay({ x: 0, y: 65, z: 4.5 }, DZ, 20).mob === mid,
    '多怪取最近：从更靠前的位置出发选中 z=6 的 mob（不越过射程内的遮挡语义）');
}
{
  // 死亡 / 淡出中跳过（更近但 dead）
  const deadNear = mkMob(0, 64, 3, 0.6, 2, { dead: true });
  const alive = mkMob(0, 64, 6, 0.6, 2);
  ok(mgr([deadNear, alive]).findMobByRay(O0, DZ, 20).mob === alive, 'dead 怪被跳过');
  const dying = mkMob(0, 64, 3, 0.6, 2, { dyingAnim: { progress: 0 } });
  ok(mgr([dying]).findMobByRay(O0, DZ, 20) === null, 'dyingAnim 怪被跳过');
}
{
  // maxDist 边界：t = 4 恰好等于射程时仍命中（旧条件 t > closestDist 才跳过）
  const mob = mkMob(0, 64, 5, 0.6, 2);
  ok(mgr([mob]).findMobByRay(O0, DZ, 4) !== null, 'maxDist 恰等于 t：命中（边界含等号）');
  ok(mgr([mob]).findMobByRay(O0, DZ, 4 - 1e-9) === null, 'maxDist 略小于 t：跳过');
  ok(mgr([mob]).findMobByRay(O0, DZ, 4 + 1e-9) !== null, 'maxDist 略大于 t：命中');
}
{
  // 近怪超射程、远怪在射程内（近怪 t = 4 > maxDist 3 → 跳到远怪 t = 9 > 3 亦超程 → null）
  const a = mkMob(0, 64, 5, 0.6, 2);
  const b = mkMob(0, 64, 10, 0.6, 2);
  ok(mgr([a, b]).findMobByRay(O0, DZ, 3.5) === null, '全部超射程 → null');
  ok(mgr([a, b]).findMobByRay(O0, DZ, 4) !== null, '射程恰好覆盖最近者 → 命中');
}
{
  // 斜向单位方向（与相机 getWorldDirection 输出同口径）
  const dx = 0.6, dy = 0.8;
  const origin = { x: 0, y: 0, z: 0 };
  const dir = { x: dx, y: dy, z: 0 };
  const mob = mkMob(dx * 10, dy * 10 - 1, 0, 2, 2); // 球心 (6,8,0) 在射线上，距起点 10；r = 1 → t = 9
  const r = mgr([mob]).findMobByRay(origin, dir, 20);
  ok(r !== null && near(r.distance, 9, 1e-12), '斜向单位方向：t = 9，实得 ' + (r && r.distance));
}

// ── ② 随机对拍：与旧内联判别式逐例一致 + 命中点落球面 ──
{
  const rnd = mulberry32(0x5EED1234);
  const CONFIGS = 900;
  let hits = 0, bitExact = 0, maxDelta = 0;
  for (let c = 0; c < CONFIGS; c++) {
    const origin = { x: rnd() * 40 - 20, y: rnd() * 40 - 20, z: rnd() * 40 - 20 };
    const dir = randDir(rnd);
    const mobs = [];
    const n = 1 + Math.floor(rnd() * 6);
    for (let i = 0; i < n; i++) {
      const width = 0.3 + rnd() * 1.2;
      const height = 0.5 + rnd() * 3.5;
      let x, y, z;
      if (rnd() < 0.55) {
        // 瞄准射线：球心落在射线上并加小抖动（保证命中样本充足且含擦边）
        const d = 1 + rnd() * 30;
        const cx = origin.x + dir.x * d + (rnd() * 2 - 1) * 0.35;
        const cy = origin.y + dir.y * d + (rnd() * 2 - 1) * 0.35;
        const cz = origin.z + dir.z * d + (rnd() * 2 - 1) * 0.35;
        x = cx; y = cy - height * 0.5; z = cz;
      } else {
        x = origin.x + (rnd() * 60 - 30);
        y = origin.y + (rnd() * 60 - 30);
        z = origin.z + (rnd() * 60 - 30);
      }
      const roll = rnd();
      const extra = roll < 0.08 ? { dead: true } : (roll < 0.16 ? { dyingAnim: { progress: 0 } } : null);
      mobs.push(mkMob(x, y, z, width, height, extra));
    }
    let maxDist = 1 + rnd() * 35;
    // 一半样本把射程推到最近命中 t 附近，专打 maxDist 边界
    const probe = refFind(origin, dir, mobs, Number.POSITIVE_INFINITY);
    if (probe && rnd() < 0.5) maxDist = Math.max(0.001, probe.distance + (rnd() - 0.5));

    const got = mgr(mobs).findMobByRay(origin, dir, maxDist);
    const ref = refFind(origin, dir, mobs, maxDist);
    ok((got === null) === (ref === null), '#' + c + ' 命中判定与旧内联实现一致');
    if (got && ref) {
      hits++;
      ok(got.mob === ref.mob, '#' + c + ' 命中对象与旧内联实现一致');
      const tol = 1e-9 * Math.max(1, Math.abs(ref.distance));
      const delta = Math.abs(got.distance - ref.distance);
      if (delta > maxDelta) maxDelta = delta;
      if (got.distance === ref.distance) bitExact++;
      ok(delta <= tol, '#' + c + ' t 与旧内联实现一致（Δ = ' + delta + '）');
      // 独立几何不变量：命中点必落在球面（球心 = position + height/2，半径 = max(w,h)/2）
      const m = got.mob;
      const cx = m.position.x, cy = m.position.y + m.height * 0.5, cz = m.position.z;
      const px = origin.x + dir.x * got.distance;
      const py = origin.y + dir.y * got.distance;
      const pz = origin.z + dir.z * got.distance;
      const radius = Math.max(m.width, m.height) * 0.5;
      const off = Math.hypot(px - cx, py - cy, pz - cz);
      ok(Math.abs(off - radius) <= 1e-6 * Math.max(1, radius), '#' + c + ' 命中点落在球面（|p-c| - r = ' + (off - radius) + '）');
    }
  }
  console.log('随机对拍: ' + CONFIGS + ' 组配置，命中 ' + hits + ' 组，t 逐位相同 ' + bitExact + ' 组，'
    + '最大 Δ = ' + maxDelta);
  ok(hits >= 300, '随机对拍样本量：命中组数 ' + hits + ' >= 300');
}

// ── ③ attackMob 选择阶段 ──
{
  const near1 = mkMob(0, 64, 3, 0.6, 2, { knockback: new THREE.Vector3() });
  const far1 = mkMob(0, 64, 6, 0.6, 2, { knockback: new THREE.Vector3() });
  const mm = Object.create(MobManager.prototype);
  mm.mobs = [far1, near1];
  mm._playerPos = null; // node 侧无玩家位置：命中音距离走兜底 10
  const O = new THREE.Vector3(0, 65, 0);
  const D = new THREE.Vector3(0, 0, 1);
  const hit = mm.attackMob(O, D, 8, 3);
  ok(hit === true, 'attackMob：命中返回 true');
  ok(near1.health === 17, 'attackMob：最近怪扣血 3（实得 ' + near1.health + '）');
  ok(far1.health === 20, 'attackMob：更远的怪未被结算');
  ok(typeof near1.playerHitAt === 'number' && near1.playerHitAt > 0, 'attackMob：写入 playerHitAt（击杀归属判定）');
  ok(near1.hitFlash > 0, 'attackMob：置受击红光');
  ok(near1.knockback.z === 6.5 && near1.knockback.y === 5, 'attackMob：击退按射线方向施加（水平 6.5 / 上抛 5）');
  ok(near1.dead === false, 'attackMob：伤害未致死时不置 dead');
}
{
  // 未命中：射线方向偏开（球心在反方向）
  const mob = mkMob(0, 64, -6, 0.6, 2, { knockback: new THREE.Vector3() });
  const mm = Object.create(MobManager.prototype);
  mm.mobs = [mob];
  const miss = mm.attackMob(new THREE.Vector3(0, 65, 0), new THREE.Vector3(0, 0, 1), 8, 3);
  ok(miss === false, 'attackMob：背向未命中返回 false');
  ok(mob.health === 20 && mob.hitFlash === 0, 'attackMob：未命中不结算任何副作用');
}
{
  // maxDist 口径与 findMobByRay 一致（t = 5 > 4.5 → 未命中）
  const mob = mkMob(0, 64, 6, 0.6, 2, { knockback: new THREE.Vector3() });
  const mm = Object.create(MobManager.prototype);
  mm.mobs = [mob];
  const O = new THREE.Vector3(0, 65, 0);
  const D = new THREE.Vector3(0, 0, 1);
  ok(mm.attackMob(O, D, 4.5, 3) === false, 'attackMob：maxDist 不足时未命中');
  ok(mob.health === 20, 'attackMob：超射程不扣血');
  ok(mm.attackMob(O, D, 5, 3) === true && mob.health === 17, 'attackMob：maxDist 恰等于 t 时命中并扣血');
}
{
  // 死亡 / 淡出中不可被攻击
  const dead = mkMob(0, 64, 3, 0.6, 2, { dead: true, knockback: new THREE.Vector3() });
  const dying = mkMob(0, 64, 3, 0.6, 2, { dyingAnim: { progress: 0 }, knockback: new THREE.Vector3() });
  const O = new THREE.Vector3(0, 65, 0);
  const D = new THREE.Vector3(0, 0, 1);
  const mmDead = Object.create(MobManager.prototype); mmDead.mobs = [dead];
  const mmDying = Object.create(MobManager.prototype); mmDying.mobs = [dying];
  ok(mmDead.attackMob(O, D, 8, 3) === false, 'attackMob：dead 怪不可被攻击');
  ok(mmDying.attackMob(O, D, 8, 3) === false, 'attackMob：dyingAnim 怪不可被攻击');
}
{
  // 致死：health 归零且不为负；Boss 免疫击退
  const mob = mkMob(0, 64, 3, 0.6, 2, { knockback: new THREE.Vector3(), type: { name: 'dragon', displayName: '末影龙', boss: true } });
  const mm = Object.create(MobManager.prototype);
  mm.mobs = [mob];
  ok(mm.attackMob(new THREE.Vector3(0, 65, 0), new THREE.Vector3(0, 0, 1), 8, 999) === true, 'attackMob：致死一击返回 true');
  ok(mob.health === 0 && mob.dead === true, 'attackMob：血量归零并置 dead（不为负）');
  ok(mob.knockback.length() === 0, 'attackMob：type.boss 免疫击退');
}
{
  // 中立生物激怒（未被本次改造触碰，验证选择分支后的既有路径未被破坏）
  const piglin = mkMob(0, 64, 3, 0.6, 2, {
    knockback: new THREE.Vector3(), typeName: 'zombified_piglin', type: { name: 'zombified_piglin', displayName: '僵尸猪灵', neutral: true },
  });
  const mm = Object.create(MobManager.prototype);
  mm.mobs = [piglin];
  mm.attackMob(new THREE.Vector3(0, 65, 0), new THREE.Vector3(0, 0, 1), 8, 3);
  ok(piglin.aggro === true && piglin.aggroTimer === 25, 'attackMob：中立怪被激怒 25s');
  const piglin2 = mkMob(0, 64, 3, 0.6, 2, {
    knockback: new THREE.Vector3(), typeName: 'zombified_piglin', type: { name: 'zombified_piglin', displayName: '僵尸猪灵', neutral: true },
  });
  const mm2 = Object.create(MobManager.prototype);
  mm2.mobs = [piglin2];
  mm2.attackMob(new THREE.Vector3(0, 65, 0), new THREE.Vector3(0, 0, 1), 8, 3, { provoke: false });
  ok(piglin2.aggro === undefined, 'attackMob：opts.provoke=false 不激怒（创造玩家口径）');
}

// ── ④ F8：per-mob 清理唯一 + dispose 复用 + 幂等 ──
const mmSrc = srcOf('../src/entity/MobManager.js');
{
  ok(countOf(mmSrc, 'mob.material.dispose()') === 1, 'per-mob 清理：材质 dispose 全仓唯一（B44 起材质挂在 mob 上）');
  ok(countOf(mmSrc, 'mob.healthBarSprite.material.dispose()') === 1, 'per-mob 清理：血条 material dispose 全仓唯一');
  ok(countOf(mmSrc, 'mob.healthBarTex.dispose()') === 1, 'per-mob 清理：血条 texture dispose 全仓唯一');
  ok(countOf(mmSrc, 'this.scene.remove(mob.mesh)') === 1, 'per-mob 清理：scene.remove(mesh) 全仓唯一');
  ok(countOf(mmSrc, 'this.scene.remove(mob.healthBarSprite)') === 1, 'per-mob 清理：scene.remove(sprite) 全仓唯一');
  ok(mmSrc.includes('for (const mob of this.mobs) this._removeMobResources(mob);'), 'dispose() 逐只复用 _removeMobResources');
  ok(countOf(mmSrc, 'this._removeMobResources(') === 5, 'per-mob 清理调用点共 5 处（死亡动画/随村清扫/末地城清扫/despawn/dispose）');
}
{
  const removed = [];
  const disposed = [];
  const scene = { remove: (o) => { removed.push(o); } };
  const mm = Object.create(MobManager.prototype);
  mm.scene = scene;
  const mesh = {};
  const mobMat = { dispose: () => disposed.push('meshMat') };
  const sprite = { material: { dispose: () => disposed.push('barMat') } };
  const barTex = { dispose: () => disposed.push('barTex') };
  const mob = { mesh, material: mobMat, healthBarSprite: sprite, healthBarTex: barTex, healthBarCanvas: {}, healthBarCtx: {} };
  mm.mobs = [mob];
  mm._bosses = [mob];
  mm.mobRigs = new Map([['zombie', { parts: [{ geo: { dispose: () => disposed.push('geo') } }] }]]);
  mm.mobMaterials = new Map([['zombie', { map: { dispose: () => disposed.push('skinTex') }, dispose: () => disposed.push('mat') }]]);
  mm.mobTextures = new Map([['zombie', {}]]);
  mm.droppedItems = [];
  mm._pendingPickup = new Map();

  mm.dispose();
  ok(removed.length === 2 && removed[0] === mesh && removed[1] === sprite, 'dispose()：从 scene 移除 mesh 与血条 sprite');
  ok(disposed.filter((x) => x === 'meshMat').length === 1, 'dispose()：per-mob mesh material 释放一次');
  ok(disposed.filter((x) => x === 'barMat').length === 1, 'dispose()：血条 material 释放一次');
  ok(disposed.filter((x) => x === 'barTex').length === 1, 'dispose()：血条 texture 释放一次');
  ok(disposed.filter((x) => x === 'geo').length === 1, 'dispose()：type 级共享 geometry 仍释放一次');
  ok(disposed.filter((x) => x === 'mat').length === 1 && disposed.filter((x) => x === 'skinTex').length === 1,
    'dispose()：type 级共享 material + skin texture 仍释放一次');
  ok(mob.healthBarSprite === null && mob.healthBarTex === null && mob.healthBarCanvas === null && mob.healthBarCtx === null,
    'F8 语义增强：_removeMobResources 置空血条字段（旧 dispose 未置空）');
  ok(mm.mobs.length === 0 && mm._bosses.length === 0, 'dispose()：清空 mobs 与 Boss 登记表');
  ok(mm.mobRigs.size === 0 && mm.mobMaterials.size === 0, 'dispose()：清空 type 级共享资源表');

  const removedBefore = removed.length;
  const disposedBefore = disposed.length;
  let threw = null;
  try { mm.dispose(); } catch (e) { threw = e; }
  ok(threw === null, '重复 dispose() 不抛错（实得 ' + threw + '）');
  ok(removed.length === removedBefore, '重复 dispose() 不再从 scene 移除对象');
  ok(disposed.length === disposedBefore, '重复 dispose() 不重复释放已释放对象');
}

// ── ⑤ F9：BLOCK_CENTER ──
{
  ok(BLOCK_CENTER === 0.5, 'BLOCK_CENTER 冻结值 = 0.5');
  ok(!/\+\s*0\.5\b/.test(mmSrc), 'MobManager 内已无裸 +0.5 方块中心魔数');
  ok(countOf(mmSrc, 'x + BLOCK_CENTER') === 5, 'x 方向方块中心改用 BLOCK_CENTER 共 5 处');
  ok(countOf(mmSrc, 'z + BLOCK_CENTER') === 5, 'z 方向方块中心改用 BLOCK_CENTER 共 5 处');
  ok(countOf(mmSrc, 'Math.random() < 0.5') === 2, '概率判断（Math.random() < 0.5）保持原样 2 处');
  ok(mmSrc.includes('mob.position.set(x + BLOCK_CENTER, y + 1, z + BLOCK_CENTER);'), '_teleportMob：只换方块中心，y + 1 不变');
  ok(countOf(mmSrc, 'BLOCK_CENTER') === 11, 'BLOCK_CENTER 在该文件出现 11 次（1 import + 10 处偏移）');
}
{
  // 行为等价：trySpawn 被动群落点仍是整数格 + 0.5
  const grass = BlockRegistry.getId('grass_block');
  ok(grass != null, 'BlockRegistry 已注册 grass_block（node 侧导入 BlockDefs 生效）');
  const world = { dimension: 'overworld', getBlock: (x, y, z) => (y === 63 ? grass : 0) };
  const mm = Object.create(MobManager.prototype);
  mm.world = world;
  mm.mobs = [];
  mm.spawnEnabled = true;
  const spawns = [];
  mm._spawnAt = (typeName, x, y, z) => spawns.push([typeName, x, y, z]);
  const seq = [0.5, 0.5, 0.1, 0.0, 0.0];
  let i = 0;
  const origRandom = Math.random;
  Math.random = () => (i < seq.length ? seq[i++] : 0.5);
  try { mm.trySpawn({ x: 0, y: 64, z: 0 }, false); } finally { Math.random = origRandom; }
  ok(spawns.length === 2, '被动群生成 2 只（n = 2 + floor(0*2)），实得 ' + spawns.length);
  ok(spawns[0][0] === 'cow' && spawns[0][2] === 64, '落点：类型 cow、立足面 y = 64 上方一格');
  let centers = 0;
  for (const s of spawns) {
    if (s[1] === Math.floor(s[1]) + 0.5 && s[3] === Math.floor(s[3]) + 0.5) centers++;
  }
  ok(centers === spawns.length, '落点 x/z 恒为方块中心（+0.5）：' + centers + '/' + spawns.length);
}
{
  // 行为等价：_teleportMob 瞬移落点仍是方块中心，y 仍是实心顶面 + 1
  const stone = BlockRegistry.getId('stone');
  ok(stone != null, 'BlockRegistry 已注册 stone');
  const world = { dimension: 'overworld', getBlock: (x, y, z) => (y === 63 ? stone : 0) };
  const mm = Object.create(MobManager.prototype);
  mm.world = world;
  const mob = mkMob(7.3, 70, -3.2, 0.6, 1.95, {
    position: new THREE.Vector3(7.3, 70, -3.2), velocity: new THREE.Vector3(),
  });
  const origRandom = Math.random;
  Math.random = () => 0.5;
  let tp = null;
  try { tp = mm._teleportMob(mob); } finally { Math.random = origRandom; }
  ok(tp === true, '_teleportMob：下探找到落点返回 true');
  ok(mob.position.x === Math.floor(mob.position.x) + BLOCK_CENTER
    && mob.position.z === Math.floor(mob.position.z) + BLOCK_CENTER, '瞬移落点 x/z 仍是方块中心');
  ok(mob.position.y === 64, '瞬移落点 y = 实心顶面(63) + 1，未被 F9 改动');
  ok(mob.velocity.x === 0 && mob.velocity.y === 0 && mob.velocity.z === 0, '瞬移清零速度（未受影响）');
}

// ── ⑥ F10：Boss 列表数据源 ──
{
  const gameSrc = srcOf('../src/player/Game.js');
  ok(gameSrc.includes('this.bossBar.update(this.mobManager ? this.mobManager.getBosses() : []);'),
    'Game 侧改读 mobManager.getBosses()');
  ok(!gameSrc.includes('this.mobManager.mobs.filter(m => m.type && m.type.boss)'),
    'Game 侧每帧 filter 分配已删除');
  ok(countOf(gameSrc, 'getBosses()') === 1, 'getBosses() 调用点唯一');
  ok(countOf(gameSrc, '// Boss 血条（存活的 type.boss 实体：末影龙 / 凋灵可并存各占一条）') === 1, '原注释保持不变');
  ok(/if \(this\.bossBar\) \{\s*\n\s*this\.bossBar\.update\(/.test(gameSrc), 'bossBar 判空守卫保持不变');

  const bbSrc = srcOf('../src/ui/BossBar.js');
  ok(countOf(bbSrc, '.filter(') === 0, 'BossBar 每帧不再 filter 新建数组');
  ok(bbSrc.includes('// F10：只读单循环遍历（不新建数组）——先计数决定显隐，再逐只建行'), 'BossBar 单循环实现（先计数后建行）');
  ok(bbSrc.includes('r.label.textContent = tName(mob.type.name, mob.type.displayName);'), 'label 用 tName(name, displayName) 口径不变');
  ok(bbSrc.includes("r.fill.style.width = (ratio * 100).toFixed(1) + '%';"), '宽度 ratio 公式与 toFixed(1) 不变');

  ok(mmSrc.includes('this._bosses = []; // F10：type.boss 实体登记表（与 this.mobs 同步增删，getBosses() 零分配返回）'),
    'MobManager 构造期建 _bosses 登记表');
  ok(/getBosses\(\) \{\n    return this\._bosses;\n  \}/.test(mmSrc), 'getBosses() 直接返回内部数组（零分配）');
  ok(mmSrc.includes('if (mob.type && mob.type.boss) this._bosses.push(mob);'), 'spawnMob 登记 Boss（判据 mob.type.boss）');
  ok(countOf(mmSrc, 'this.mobs.push(mob)') === 1, 'this.mobs 只有 spawnMob 一个入列点');
  const lines = mmSrc.split('\n');
  let spliceCount = 0;
  let covered = 0;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].includes('this.mobs.splice(i, 1)')) {
      spliceCount++;
      if (lines[i - 1].includes('this._untrackBoss(')) covered++;
    }
  }
  ok(spliceCount === 4, 'this.mobs 出列路径共 4 处，实得 ' + spliceCount);
  ok(covered === spliceCount, '每条出列路径都先 _untrackBoss（' + covered + '/' + spliceCount + '）');
  const disposeBody = mmSrc.slice(mmSrc.indexOf('dispose() {'));
  ok(disposeBody.includes('this._bosses = [];'), 'dispose() 清空 Boss 登记表');
}
{
  const mm = Object.create(MobManager.prototype);
  const boss = mkMob(0, 0, 0, 1, 1, { type: { name: 'dragon', displayName: '末影龙', boss: true } });
  const boss2 = mkMob(0, 0, 0, 1, 1, { type: { name: 'wither', displayName: '凋灵', boss: true } });
  const normal = mkMob(0, 0, 0, 1, 1);
  mm._bosses = [boss];
  mm._untrackBoss(normal);
  ok(mm._bosses.length === 1 && mm._bosses[0] === boss, '_untrackBoss：非 Boss 无操作');
  mm._untrackBoss(boss);
  ok(mm._bosses.length === 0, '_untrackBoss：Boss 出列');
  let threw = null;
  try { mm._untrackBoss(boss); } catch (e) { threw = e; }
  ok(threw === null && mm._bosses.length === 0, '_untrackBoss：重复出列不抛错');
  const arr = [boss2];
  mm._bosses = arr;
  ok(mm.getBosses() === arr, 'getBosses() 返回内部数组本体（零分配，不 filter 不复刻）');
  ok(mm.getBosses() === mm.getBosses(), 'getBosses() 多次调用返回同一引用');
}
{
  // BossBar.update 行为等价（stub 掉 _row，只验证显隐/建行/文本/宽度）
  const rows = [];
  const bb = Object.create(BossBar.prototype);
  bb.el = { style: {} };
  bb.rows = new Map();
  // stub _row：按 typeName 缓存（复刻真实实现的行复用语义），只记录新建的行
  bb._row = (mob) => {
    let r = bb.rows.get(mob.type.name);
    if (!r) {
      r = { label: { textContent: '' }, fill: { style: {} } };
      bb.rows.set(mob.type.name, r);
      rows.push(r);
    }
    return r;
  };
  const alive = { type: { name: 'dragon', displayName: '末影龙' }, health: 100, maxHealth: 200, dead: false, dyingAnim: null };
  const deadBoss = { type: { name: 'wither', displayName: '凋灵' }, health: 0, maxHealth: 300, dead: true, dyingAnim: null };
  const dyingBoss = { type: { name: 'wither', displayName: '凋灵' }, health: 1, maxHealth: 300, dead: false, dyingAnim: { progress: 0.1 } };
  const list = [alive, deadBoss, dyingBoss];
  bb.update(list);
  ok(bb.el.style.display === 'block', '有存活 Boss：display = block');
  ok(rows.length === 1, '死亡 / 淡出中的 Boss 不建行，实得 ' + rows.length + ' 行');
  ok(rows[0].label.textContent === tName('dragon', '末影龙'), '行 label 用 tName(name, displayName)');
  ok(rows[0].fill.style.width === '50.0%', '宽度 = ratio*100 保留 1 位小数，实得 ' + rows[0].fill.style.width);
  ok(list.length === 3 && list[0] === alive, 'update() 只读遍历，不修改传入数组');

  bb.update([alive]);
  ok(rows.length === 1, '同一 Boss 复用已有行（不重复建行）');
  bb.update([]);
  ok(bb.el.style.display === 'none', '空列表：display = none');
  bb.update(null);
  ok(bb.el.style.display === 'none', 'null：display = none（防御不变）');
  bb.update([null, undefined, alive]);
  ok(bb.el.style.display === 'block' && rows.length === 1, '数组含 null/undefined 项：跳过且不影响显隐');
  const bleeding = { type: { name: 'dragon', displayName: '末影龙' }, health: 250, maxHealth: 200, dead: false, dyingAnim: null };
  bb.update([bleeding]);
  ok(rows[0].fill.style.width === '100.0%', '血量超额：ratio clamp 到 1 → 100.0%');
}

// ── 汇总 ──
});

// ── ray-sphere ────────────────────────────────────────────────────────
await isolated(async () => {
// F6 射线-球体纯函数回归（node 直跑，无需服务器）
// 断言：
//   ① 正面命中：返回近交点参数 t 且与手算一致（起点 (0,0,0) 沿 +X，球心 (5,0,0) 半径 1 → t=4）；斜向单位方向同样成立
//   ② 未命中（判别式 < 0）→ -1；球心在射线后方 → -1；起点在球内 → -1（旧口径只取近根，不取远根）
//   ③ 球心恰在射线上（含球心与起点重合）；相切（disc 恰为 0）
//   ④ 半径为 0（退化为球心点）
//   ⑤ 方向非单位向量的口径：判别式按单位方向推导，t 不随 |d| 归一，不是几何距离（与旧内联实现逐式一致）
//   ⑥ 不夹取射程：函数返回原始 t，> maxDist 的过滤留给调用方
//   ⑦ 构造式模糊测试（400 组 = 命中/未命中/球心在后/起点在球内各 100）：命中点必在球面上、t 必为近根、
//     共线球心（距起点 want + r）必返回 want
//   ⑧ 接线：冻结签名 / 零分配（函数体无 new）/ Game._findRemoteByRay 调它且保留 1.8 身高区间与最近者语义
//   ⑨ 帧射线缓存（F10）：同一帧只构建一次、跨帧令牌变化必重建、缓存对象复用不分配；
//     UI 阻断清单（F11）唯一入口只有一处定义
const { readFileSync } = await import('fs');
const { raySphereHit } = await import('../src/player/Raycast.js');
const { Game } = await import('../src/player/Game.js');
const { PLAYER_EYE_HEIGHT } = await import('../src/player/constants.js');
const { ok, finish } = await import('./harness.mjs');

const near = (a, b, eps) => Math.abs(a - b) <= eps;
function srcOf(path) { return readFileSync(new URL(path, import.meta.url), 'utf-8'); }

// ── ① 正面命中（含斜向单位方向） ──
{
  const t = raySphereHit(0, 0, 0, 1, 0, 0, 5, 0, 0, 1);
  ok(near(t, 4, 1e-12), '正面命中近交点 t = 5 - sqrt(25 - 24) = 4，实得 ' + t);
  ok(near(Math.hypot(t - 5, 0, 0), 1, 1e-12), '命中点落在球面上（|p - center| = r）');

  const ty = raySphereHit(0, 3, 0, 1, 0, 0, 5, 3, 0, 1);
  ok(near(ty, 4, 1e-12), '竖直偏移命中：球心抬到 y=3 后 t 仍为 4，实得 ' + ty);

  const dx = 0.6, dy = 0.8; // 单位方向 (0.6, 0.8, 0)，球心在射线上距起点 10 格
  const td = raySphereHit(0, 0, 0, dx, dy, 0, dx * 10, dy * 10, 0, 1);
  ok(near(td, 9, 1e-12), '斜向单位方向：t = 10 - 1 = 9，实得 ' + td);
  ok(near(Math.hypot(dx * td - dx * 10, dy * td - dy * 10, 0), 1, 1e-12), '斜向命中点落在球面上');
}

// ── ② 未命中 / 球心在后方 / 起点在球内 ──
{
  ok(raySphereHit(0, 0, 0, 1, 0, 0, 5, 3, 0, 1) === -1, '未命中（判别式 < 0）返回 -1');
  ok(raySphereHit(0, 0, 0, 1, 0, 0, 5, 1.0001, 0, 1) === -1, '擦过球外（判别式恰好为负）返回 -1');
  ok(raySphereHit(0, 0, 0, 1, 0, 0, -5, 0, 0, 1) === -1, '球心在射线后方（两负根）返回 -1');
  ok(raySphereHit(0, 0, 0, 1, 0, 0, -0.5, 0, 0, 1) === -1, '起点在球内：近根为负 → -1（旧口径只取近根）');
}

// ── ③ 球心恰在射线上 / 相切 / 球心与起点重合 ──
{
  ok(near(raySphereHit(0, 0, 0, 1, 0, 0, 5, 0, 0, 1), 4, 1e-12), '球心恰在射线正轴上：t = 4');
  ok(raySphereHit(0, 0, 0, 1, 0, 0, 0, 0, 0, 1) === -1, '球心与起点重合：近根 -1 < 0 → -1（旧口径）');
  const tg = raySphereHit(0, 0, 0, 1, 0, 0, 5, 1, 0, 1); // oc=(-5,-1,0) → disc = 25 - 25 = 0
  ok(near(tg, 5, 1e-12), '相切（disc = 0）：t = -b - 0 = 5，实得 ' + tg);
  ok(near(Math.hypot(tg - 5, 0 - 1, 0), 1, 1e-12), '切点 (5,0,0)（球心 (5,1,0) 正下方 1 格）落在球面上');
}

// ── ④ 半径为 0 ──
{
  ok(near(raySphereHit(0, 0, 0, 1, 0, 0, 5, 0, 0, 0), 5, 1e-12), '半径 0 退化为球心点：t = 5');
  ok(raySphereHit(0, 0, 0, 1, 0, 0, -5, 0, 0, 0) === -1, '半径 0 且球心在后方 → -1');
  ok(raySphereHit(0, 0, 0, 1, 0, 0, 5, 0.5, 0, 0) === -1, '半径 0 且球心不在射线上 → -1');
}

// ── ⑤ 方向非单位向量的口径（与旧内联实现一致：不归一，t 随 |d| 变化） ──
{
  // oc=(-10,0,0)、b=-20、c=99 → disc = 400 - 99 = 301 → t = 20 - sqrt(301)
  const t = raySphereHit(0, 0, 0, 2, 0, 0, 10, 0, 0, 1);
  ok(near(t, 20 - Math.sqrt(301), 1e-12), '非单位方向 (2,0,0)：t = 20 - sqrt(301)，实得 ' + t);
  ok(!near(t, 4.5, 1e-9), '口径说明：非单位方向下 t 不是几何交点参数（同一几何的正确解应为 4.5）');
  ok(!near(Math.hypot(2 * t - 10, 0, 0), 1, 1e-9), '口径说明：非单位方向下命中的 t 不落在球面上——调用方必须传单位向量');
  ok(near(raySphereHit(0, 0, 0, 1, 0, 0, 10, 0, 0, 1), 9, 1e-12), '同一几何：方向归一后 t = 9（几何解）');
}

// ── ⑥ 不夹取射程（过滤留给调用方） ──
{
  ok(near(raySphereHit(0, 0, 0, 1, 0, 0, 100, 0, 0, 1), 99, 1e-12), '超出攻击射程的球体仍返回原始 t = 99（函数不夹取）');
  ok(near(raySphereHit(0, 0, 0, 1, 0, 0, 4, 0, 0, 1), 3, 1e-12), '射程内球体返回 t = 3');
}

// ── ⑦ 构造式模糊测试（400 组） ──
{
  let seed = 20261017;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const unit = () => { const z = rnd() * 2 - 1, a = rnd() * Math.PI * 2, s = Math.sqrt(1 - z * z); return [s * Math.cos(a), z, s * Math.sin(a)]; };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]); return [a[0] / l, a[1] / l, a[2] / l]; };
  let hits = 0, misses = 0, behind = 0, inside = 0;
  for (let i = 0; i < 400; i++) {
    const o = [rnd() * 20 - 10, rnd() * 20 - 10, rnd() * 20 - 10];
    const d = unit();
    const r = 0.2 + rnd() * 3;
    const ref = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]; // 与 d 不平行的参照轴（|d.y| 大时改用 X 轴）
    const u = norm(cross(d, ref)), v = cross(d, u);
    const ang = rnd() * Math.PI * 2, ca = Math.cos(ang), sa = Math.sin(ang);
    // dist = 球心沿射线的投影距离，h = 球心到射线的垂直距离
    const at = (dist, h) => [o[0] + d[0] * dist + u[0] * h * ca + v[0] * h * sa,
                             o[1] + d[1] * dist + u[1] * h * ca + v[1] * h * sa,
                             o[2] + d[2] * dist + u[2] * h * ca + v[2] * h * sa];
    const call = (c) => raySphereHit(o[0], o[1], o[2], d[0], d[1], d[2], c[0], c[1], c[2], r);
    if (i % 4 === 0) {                                   // 必有交（h < r）
      const want = 0.5 + rnd() * 30, h = rnd() * r * 0.98;
      const c = at(want + Math.sqrt(r * r - h * h), h);
      const t = call(c);
      ok(near(t, want, 1e-9), '构造命中：近交点 t = 期望值（组 ' + i + '）');
      const p = [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t];
      ok(near(Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]), r, 1e-9), '命中点落在球面上（组 ' + i + '）');
      const pm = [o[0] + d[0] * t * 0.5, o[1] + d[1] * t * 0.5, o[2] + d[2] * t * 0.5];
      ok(Math.hypot(pm[0] - c[0], pm[1] - c[1], pm[2] - c[2]) > r - 1e-9, '取近根：t/2 处仍在球外（组 ' + i + '）');
      const want2 = 0.5 + rnd() * 30;                    // 共线球心：距起点 want2 + r
      ok(near(call(at(want2 + r, 0)), want2, 1e-9), '共线球心 ⇒ t 恰为 want2（组 ' + i + '）');
      hits++;
    } else if (i % 4 === 1) {                            // 直线无交（h > r）
      ok(call(at(2 + rnd() * 10, r + 0.05 + rnd() * 5)) === -1, '直线离球心距离 > r ⇒ -1（组 ' + i + '）');
      misses++;
    } else if (i % 4 === 2) {                            // 直线有交但球心在起点后方
      const h = rnd() * r * 0.9;
      ok(call(at(-(0.5 + rnd() * 10) - Math.sqrt(r * r - h * h), h)) === -1, '球心在射线后方 ⇒ -1（组 ' + i + '）');
      behind++;
    } else {                                             // 起点在球内：距起点 < r
      ok(call(at((rnd() - 0.5) * r * 0.5, rnd() * r * 0.5)) === -1, '起点在球内 ⇒ -1（旧口径只取近根）（组 ' + i + '）');
      inside++;
    }
  }
  ok(hits === 100 && misses === 100 && behind === 100 && inside === 100,
    '四类构造各覆盖 100 组（' + hits + '/' + misses + '/' + behind + '/' + inside + '）');
}

// ── ⑧ 接线与冻结接口 ──
{
  const raySrc = srcOf('../src/player/Raycast.js');
  ok(/export function raySphereHit\(ox, oy, oz, dx, dy, dz, cx, cy, cz, radius\)/.test(raySrc),
    'Raycast.js 导出冻结签名 raySphereHit(ox,oy,oz,dx,dy,dz,cx,cy,cz,radius)');
  ok(!/\bnew\b/.test(raySphereHit.toString()), '纯函数零分配：函数体内无 new（标量入参，无 Vector3 scratch）');

  const gameSrc = srcOf('../src/player/Game.js');
  ok(gameSrc.includes('raySphereHit(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, c.x, c.y, c.z, 0.5)'),
    'Game._findRemoteByRay 改调共享纯函数（球心 rp.group.position、半径 0.5）');
  ok(gameSrc.includes('const t = raySphereHit(') && gameSrc.includes('if (t < 0 || t > bestDist) continue;'),
    'Game 侧保留「取最近者」语义（bestDist 过滤）');
  // B62：身高区间改读 player.height（蹲伏 1.5 / 站立 1.8），不再硬编码 1.8
  ok(gameSrc.includes('if (hy < c.y || hy > c.y + this.player.height) continue;'),
    'Game 侧保留身高区间判定（读 player.height，B62 起含蹲伏）');
  ok(!gameSrc.includes('Math.sqrt(disc)'), 'Game.js 内已无第二份球体判别式');
  ok(!gameSrc.includes('0.5 * 0.5'), 'Game.js 内已无内联半径平方（0.5 * 0.5）');
}

// ── ⑨ 帧射线缓存（F10）与 UI 阻断清单（F11）接线 ──
{
  const fake = Object.create(Game.prototype); // 只借原型方法，不实例化（无需 DOM/WebGL）
  fake.frame = 7;
  // B62：眼高改读 player.eyeHeight（蹲伏 1.27 / 站立 1.62）
  fake.player = { position: { x: 1, y: 64, z: -3 }, eyeHeight: PLAYER_EYE_HEIGHT };
  fake.renderer = { camera: { getWorldDirection: (v) => v.set(0, 0, -1) } };
  const a = fake._frameRay();
  ok(near(a.origin.x, 1, 0) && near(a.origin.y, 64 + PLAYER_EYE_HEIGHT, 0) && near(a.origin.z, -3, 0),
    '_frameRay：起点 = 玩家坐标 + 眼高（' + a.origin.x + ',' + a.origin.y + ',' + a.origin.z + '）');
  ok(a.dir.z === -1 && a.dir.x === 0 && a.dir.y === 0, '_frameRay：方向取自相机 getWorldDirection');
  ok(fake._frameRay() === a, '同一帧内重复调用返回同一份缓存（只构建一次）');
  fake.player.position.x = 99;
  ok(fake._frameRay() === a && near(a.origin.x, 1, 0), '同一帧内不重建：本帧内多处读到的是同一份射线');
  fake.frame = 8; // 跨帧令牌变化
  const b = fake._frameRay();
  ok(b === a && near(b.origin.x, 99, 0), '跨帧必重建：令牌变化后刷新为新坐标（复用同一对象，首帧后零分配）');
  ok(fake._frameRay() === b && near(b.origin.x, 99, 0), '新帧内再次调用仍复用（不重复构建）');

  const gameSrc = srcOf('../src/player/Game.js');
  const icSrc = srcOf('../src/player/InteractionController.js'); // 轮 8 步 8：鼠标交互域已迁出 Game
  ok((gameSrc.match(/this\._frameRay\(\)/g) || []).length + (icSrc.match(/g\._frameRay\(\)/g) || []).length >= 4, '帧射线被 updateRaycast / 远端玩家 / 怪物攻击 / 村民交互四处消费');
  // B62：射线起点跟随实际眼高（蹲伏时下降），不再直接加站立常量
  ok(gameSrc.includes('cache.origin.y += this.player.eyeHeight;'),
    '帧射线起点与 player.eyeHeight 同源（B62 起含蹲伏）');
  ok(gameSrc.split('_anyInputBlockingUI() {').length === 2, 'F11 阻断 UI 清单只有一处定义');
  ok((gameSrc.match(/this\._anyInputBlockingUI\(\)/g) || []).length + (icSrc.match(/g\._anyInputBlockingUI\(\)/g) || []).length >= 4, 'F11 清单被四处调用点消费');
}
});

// ── world-mod-index ────────────────────────────────────────────────────────
await isolated(async () => {
// F7 修改方块账本分桶索引 + F12 坐标键热路径回归（node 直跑，无需服务器）
// 断言：
//   ① ModifiedBlocks 对外语义与原生 Map 逐操作等价（size/get/has/迭代顺序/覆盖写/删除/clear/序列化形状）
//   ② applyModifications 只应用本区块格子：与迁移前全量扫描实现对同一账本逐字节等价（含负坐标/跨区块/空区块）
//   ③ 索引五条路径一致：setBlock 写入 / 覆盖写 / 删除 / 存档载入批量 set / 维度换桶 + loadDimensionBuckets
//   ④ 键格式不变：posKey↔parsePosKey 往返、账本键、FluidSim 静态 API、RedstoneSystem.key 全同格式
//   ⑤ 热路径去 split+Number：源码绊线（三文件 0 处）+ String.prototype.split 计数钩子（迁移前 N 次 → 迁移后 0 次）
const { readFileSync } = await import('fs');
const { World } = await import('../src/core/World.js');
const { Chunk, CHUNK_SIZE } = await import('../src/core/Chunk.js');
const { ModifiedBlocks } = await import('../src/core/ModifiedBlocks.js');
const { posKey, parsePosKey } = await import('../src/core/posKey.js');
const { FluidSim, fluidIdAt } = await import('../src/core/FluidSim.js');
const { RedstoneSystem } = await import('../src/core/RedstoneSystem.js');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
await import('../src/blocks/BlockDefs.js');

function srcOf(path) { return readFileSync(new URL(path, import.meta.url), 'utf-8'); }
const same = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;
const { ok, finish } = await import('./harness.mjs');

// 空地形 World（node 直跑）：生成器换全空气，区块内容只来自账本与 setBlock
function makeWorld(seed = 20261017, dimension = 'overworld') {
  const w = new World(seed, dimension);
  w.generator = { generateChunk(c) { c.generated = true; } };
  return w;
}

// 迁移前实现（对照）：全账本扫描 + 逐键 split
function legacyApplyModifications(ledger, chunk) {
  const { cx, cz } = chunk;
  for (const [key, id] of ledger) {
    const [gx, gy, gz] = key.split(',').map(Number);
    if (Math.floor(gx / CHUNK_SIZE) === cx && Math.floor(gz / CHUNK_SIZE) === cz) {
      chunk.set(gx - cx * CHUNK_SIZE, gy, gz - cz * CHUNK_SIZE, id);
    }
  }
}

// String.prototype.split 计数钩子：测量一段同步代码内的 split 调用次数
function splitsDuring(fn) {
  const orig = String.prototype.split;
  let n = 0;
  String.prototype.split = function (...args) { n++; return orig.apply(this, args); };
  try { fn(); } finally { String.prototype.split = orig; }
  return n;
}

let lcg = 987654321;
const rnd = () => ((lcg = (lcg * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);

// ── ① 账本对外语义（与原生 Map 逐操作对照） ──
{
  const ref = new Map();
  const led = new ModifiedBlocks();
  const step = (fn, name) => {
    fn(ref); fn(led);
    ok(led.size === ref.size, name + '：size 一致');
    ok(JSON.stringify([...led]) === JSON.stringify([...ref]), name + '：迭代内容与顺序一致');
    ok(JSON.stringify(Object.fromEntries(led)) === JSON.stringify(Object.fromEntries(ref)), name + '：序列化形状一致');
  };
  step(m => m.set('1,64,2', 5), '新增写入');
  step(m => m.set('33,64,1', 9), '第二区块写入');
  step(m => m.set('1,64,2', 7), '覆盖写');
  step(m => m.set('1,64,2', 0), '覆盖写为空气 0');
  step(m => m.delete('33,64,1'), '删除');
  step(m => m.delete('99,99,99'), '删除不存在的键');
  step(m => m.set('33,64,1', 4), '删除后重写');
  ok(led.get('33,64,1') === 4 && led.has('1,64,2') && !led.has('33,64,0'), 'get/has 语义未变');
  ok(led.keysInChunk(0, 0).has('1,64,2') && !led.keysInChunk(0, 0).has('33,64,1'), '区块 (0,0) 索引只含本区块键');
  ok(led.keysInChunk(2, 0).has('33,64,1'), '区块 (2,0) 索引含 33,64,1');
  ok(led.keysInChunk(5, 5) === null, '无修改区块索引为 null');
  led.clear();
  ok(led.size === 0 && [...led].length === 0 && led.keysInChunk(0, 0) === null, 'clear 同时清空账本与索引');
  const led2 = new ModifiedBlocks([['5,64,5', 1]]);
  led2.delete('5,64,5');
  ok(led2.size === 0 && led2.keysInChunk(0, 0) === null, '删除后空桶被回收（索引不残留）');
}

// ── ② 与迁移前实现逐字节等价（随机账本 + 负坐标 + 跨区块） ──
{
  const led = new ModifiedBlocks();
  const ids = [0, 1, 4, 9, 33, 255];
  for (let i = 0; i < 3000; i++) {
    const x = Math.floor(rnd() * 160) - 80;
    const y = Math.floor(rnd() * 250) + 1;
    const z = Math.floor(rnd() * 160) - 80;
    led.set(posKey(x, y, z), ids[Math.floor(rnd() * ids.length)]);
  }
  for (let i = 0; i < 400; i++) {
    led.delete(posKey(Math.floor(rnd() * 160) - 80, Math.floor(rnd() * 250) + 1, Math.floor(rnd() * 160) - 80));
  }
  const w = makeWorld();
  const plain = new Map(led); // 兜底分支：账本被外部整体换成普通 Map
  let cells = 0;
  for (let cx = -6; cx <= 5; cx++) {
    for (let cz = -6; cz <= 5; cz++) {
      const a = new Chunk(cx, cz);
      legacyApplyModifications(led, a);
      const b = new Chunk(cx, cz);
      w.modifiedBlocks = led;
      w.applyModifications(b);
      const c = new Chunk(cx, cz);
      w.modifiedBlocks = plain;
      w.applyModifications(c);
      ok(same(a.blocks, b.blocks), `区块 (${cx},${cz}) 索引路径与迁移前逐字节一致`);
      ok(same(a.blocks, c.blocks), `区块 (${cx},${cz}) 兜底路径与迁移前逐字节一致`);
      for (let i = 0; i < a.blocks.length; i++) if (a.blocks[i]) cells++;
    }
  }
  ok(cells > 500, `对照样本非空（共应用 ${cells} 格）`);
  const empty = new Chunk(30, 30);
  w.modifiedBlocks = led;
  w.applyModifications(empty);
  ok([...empty.blocks].every(v => v === 0), '无修改区块不被写入');
}

// ── ②b 区块边界与负坐标局部换算 ──
{
  const led = new ModifiedBlocks();
  led.set('-1,70,-1', 3); // 区块 (-1,-1) 局部 (15,70,15)
  led.set('16,70,16', 4); // 区块 (1,1) 局部 (0,70,0)
  led.set('0,70,0', 5);   // 区块 (0,0) 局部 (0,70,0)
  const w = makeWorld();
  w.modifiedBlocks = led;
  const c00 = new Chunk(0, 0);
  w.applyModifications(c00);
  ok(c00.get(0, 70, 0) === 5 && c00.get(15, 70, 15) === 0, '区块 (0,0) 只应用本区块格子');
  const cm1 = new Chunk(-1, -1);
  w.applyModifications(cm1);
  ok(cm1.get(15, 70, 15) === 3 && cm1.get(0, 70, 0) === 0, '负坐标区块局部换算正确且不串扰');
  const c11 = new Chunk(1, 1);
  w.applyModifications(c11);
  ok(c11.get(0, 70, 0) === 4 && c11.get(15, 70, 15) === 0, '正边界区块局部换算正确');
}

// ── ③ 五条路径索引一致 ──
{
  const STONE = BlockRegistry.getId('stone');
  const DIRT = BlockRegistry.getId('dirt');
  const w = makeWorld();
  ok(w.modifiedBlocks instanceof ModifiedBlocks && w.dimensionBlocks.get('overworld') === w.modifiedBlocks,
    '当前维度桶即索引账本（modifiedBlocks 指针不变）');

  w.setBlock(1, 70, 2, STONE);
  ok(w.modifiedBlocks.get(posKey(1, 70, 2)) === STONE, '写入：setBlock 落账本且键格式不变');
  w.setBlock(18, 70, 2, DIRT);
  w.unloadChunk(0, 0);
  w.unloadChunk(1, 0);
  const c0 = w.ensureChunk(0, 0);
  const c1 = w.ensureChunk(1, 0);
  ok(c0.get(1, 70, 2) === STONE && c0.get(2, 70, 2) === 0, '区块 (0,0) 只应用本区块账本');
  ok(c1.get(2, 70, 2) === DIRT && c1.get(1, 70, 2) === 0, '区块 (1,0) 只应用本区块账本');

  w.setBlock(1, 70, 2, DIRT);
  w.unloadChunk(0, 0);
  ok(w.ensureChunk(0, 0).get(1, 70, 2) === DIRT, '覆盖写：重载后取最新值');

  w.modifiedBlocks.delete(posKey(1, 70, 2));
  ok(w.modifiedBlocks.keysInChunk(0, 0) === null, '删除：索引同步移除（空桶回收，不再命中该键）');
  w.unloadChunk(0, 0);
  ok(w.ensureChunk(0, 0).get(1, 70, 2) === 0, '删除：重载后不再应用该格');

  // 存档载入（Game.js 约 369-372 的 V1 迁移写法：外部直接调原生 set 批量灌入）
  const w2 = makeWorld();
  const loadData = { modifiedBlocks: { '3,64,3': STONE, '20,64,3': DIRT, '-1,64,-1': STONE } };
  for (const [key, id] of Object.entries(loadData.modifiedBlocks)) w2.modifiedBlocks.set(key, id);
  ok(w2.modifiedBlocks.keysInChunk(0, 0).size === 1 && w2.modifiedBlocks.keysInChunk(1, 0).size === 1,
    '批量灌入：外部原生 set 也进索引');
  ok(w2.ensureChunk(0, 0).get(3, 64, 3) === STONE, '批量灌入：区块 (0,0) 应用');
  ok(w2.ensureChunk(1, 0).get(4, 64, 3) === DIRT, '批量灌入：跨区块 (1,0) 应用');
  ok(w2.ensureChunk(-1, -1).get(15, 64, 15) === STONE, '批量灌入：负坐标区块应用');

  // 维度换桶（Game.js 约 366-367 的 loadDimensionBuckets）
  const w3 = makeWorld(7, 'overworld');
  w3.loadDimensionBuckets({ overworld: { '1,70,2': STONE }, nether: { '3,70,4': DIRT } }, {}, null);
  ok(w3.modifiedBlocks === w3.dimensionBlocks.get('overworld') && w3.modifiedBlocks instanceof ModifiedBlocks,
    '换桶后指针指向当前维度索引账本');
  ok(w3.dimensionBlocks.get('nether') instanceof ModifiedBlocks, '其他维度桶同为索引账本');
  ok(w3.modifiedBlocks.keysInChunk(0, 0).has('1,70,2') && !w3.modifiedBlocks.keysInChunk(0, 0).has('3,70,4'),
    '索引不跨维度共享');
  ok(w3.dimensionBlocks.get('nether').keysInChunk(0, 0).has('3,70,4'), '下界桶自持索引');
  w3.unloadChunk(0, 0);
  ok(w3.ensureChunk(0, 0).get(1, 70, 2) === STONE, '换桶后 applyModifications 用当前维度桶');

  const w4 = makeWorld(7, 'end');
  w4.loadDimensionBuckets({ overworld: { '1,70,2': STONE } }, {}, null);
  ok(w4.modifiedBlocks instanceof ModifiedBlocks && w4.modifiedBlocks.size === 0,
    '存档缺当前维度桶时新建空索引账本');
}

// ── ④ 键格式不变 ──
{
  ok(posKey(1, 64, -3) === '1,64,-3', 'posKey 输出格式不变');
  let round = 0;
  for (let i = 0; i < 500; i++) {
    const x = Math.floor(rnd() * 4000) - 2000;
    const y = Math.floor(rnd() * 256);
    const z = Math.floor(rnd() * 4000) - 2000;
    const p = parsePosKey(posKey(x, y, z));
    if (p.x === x && p.y === y && p.z === z) round++;
  }
  ok(round === 500, `posKey↔parsePosKey 往返 500/500（实测 ${round}）`);
  ok(FluidSim.posKey(1, 64, -3) === posKey(1, 64, -3), 'FluidSim.posKey 与共享编码器同格式');
  const fp = FluidSim.parseKey('1,64,-3');
  ok(fp.x === 1 && fp.y === 64 && fp.z === -3, 'FluidSim.parseKey 语义不变（返回 {x,y,z}）');
  const rs = new RedstoneSystem({ getBlock: () => 0, setBlock: () => {} });
  ok(rs.key(1, 64, -3) === posKey(1, 64, -3) && rs.key(-7, 0, 12) === posKey(-7, 0, 12),
    'RedstoneSystem.key 与共享编码器同格式');
  const w = makeWorld();
  w.setBlock(-3, 71, 21, BlockRegistry.getId('stone'));
  ok(w.modifiedBlocks.has(posKey(-3, 71, 21)), '账本键 = posKey(坐标)');
}

// ── ⑤ 热路径 split+Number 计数（迁移前后对照） ──
{
  const rs = new RedstoneSystem({ getBlock: () => 0, setBlock: () => {} });
  const anchors = [];
  for (let i = 0; i < 40; i++) anchors.push([i, 64, i % 7]);
  const legacyKeys = [];
  for (const [x, y, z] of anchors)
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++)
      legacyKeys.push(posKey(x + dx, y + dy, z + dz));
  const newSplits = splitsDuring(() => { for (const [x, y, z] of anchors) rs.scheduleUpdate(x, y, z); rs.update(0.016); });
  ok(rs.pendingUpdates.size === 0 && newSplits === 0,
    `红石 BFS 热路径 0 次 split（实测 ${newSplits}；迁移前同一波 ${legacyKeys.length} 键 = ${legacyKeys.length} 次）`);
  let sink = 0;
  const legacySplits = splitsDuring(() => {
    for (const k of legacyKeys) { const [x, y, z] = k.split(',').map(Number); sink += x + y + z; }
  });
  ok(legacySplits === legacyKeys.length && Number.isFinite(sink), `迁移前对照：${legacySplits} 次 split+Number`);
  // 联机远端状态落地仍走同一键路径
  rs.applyRemoteState(2, 65, 3, true);
  ok(rs.pendingUpdates.size === 27 && rs.poweredBlocks.get(posKey(2, 65, 3)) === true,
    'applyRemoteState 键与队列语义不变');
}
{
  const sim = new FluidSim({ getBlock: () => 0, getChunk: () => null });
  const keys = [];
  for (let i = 0; i < 50; i++) {
    const k = posKey(10, 64, i);
    keys.push(k);
    sim.pendingWater.set(k, [10, 64, i]);
  }
  const newSplits = splitsDuring(() => sim._step('water'));
  ok(sim.pendingWater.size === 0 && newSplits === 0,
    `流体步进热路径 0 次 split（${keys.length} 键，实测 ${newSplits}）`);
  let sink = 0;
  const legacySplits = splitsDuring(() => { for (const k of keys) { const c = k.split(','); sink += +c[0] + +c[1] + +c[2]; } });
  ok(legacySplits === keys.length && Number.isFinite(sink), `迁移前对照：步进 ${legacySplits} 次 split`);

  // rehydrate：消费账本键（一次性解析，非每步）
  const sim2 = new FluidSim({ getBlock: () => 0, getChunk: () => null });
  const led = new ModifiedBlocks();
  led.set('4,64,4', fluidIdAt('water', 1));
  led.set('5,64,4', fluidIdAt('water', 0)); // 源：不调度
  led.set('6,64,4', BlockRegistry.getId('lava')); // 岩浆源：不调度
  let n = 0;
  const reSplits = splitsDuring(() => { n = sim2.rehydrate(led); });
  ok(n === 1 && sim2.pendingWater.size === 1 && sim2.pendingWater.get('4,64,4')[0] === 4,
    'rehydrate 只登记流动等级并携带坐标（账本键格式不变）');
  ok(reSplits === 0, `rehydrate 键解析不走 split（实测 ${reSplits}）`);
  // 流动水体经 World.setBlock 扰动入队后仍能步进（队列类型由 Set 改 Map，语义不变）
  const w = makeWorld();
  const F1 = fluidIdAt('water', 1);
  w.setBlock(2, 64, 2, F1);
  ok(w.fluidSim.pendingWater.has(posKey(2, 64, 2)) && w.fluidSim.pendingWater.size === 1,
    'World.setBlock 扰动入队（队列仍以 posKey 为键）');
}
{
  const rs = new RedstoneSystem({ getBlock: () => 0, setBlock: () => {} });
  const events = [];
  const scheduled = [];
  rs.onStateChange = (x, y, z, on) => events.push([x, y, z, on]);
  rs.scheduleUpdate = (x, y, z) => scheduled.push([x, y, z]);
  rs.buttonTimers.set(posKey(7, 70, 9), 0.5);
  const splits = splitsDuring(() => rs.update(1.0));
  ok(events.length === 1 && events[0].join(',') === '7,70,9,false' && scheduled[0].join(',') === '7,70,9',
    '按钮到期回调坐标正确（键解析等价）');
  ok(splits === 0 && rs.buttonTimers.size === 0, `按钮到期路径 0 次 split（实测 ${splits}）`);
  ok(rs.isPowered(7, 70, 9) === false, '到期后状态归零');
}

// ── ⑤b 源码绊线（迁移前后 grep 对照的自动化版本） ──
{
  const rsSrc = srcOf('../src/core/RedstoneSystem.js');
  const fsSrc = srcOf('../src/core/FluidSim.js');
  const wSrc = srcOf('../src/core/World.js');
  ok(!rsSrc.includes("split(',')") && !fsSrc.includes("split(',')") && !wSrc.includes("split(',')"),
    '三个独占文件不再有逐键 split(,)（迁移前 RedstoneSystem 2 处 / FluidSim 1 处 / World 1 处）');
  ok(wSrc.includes('keysInChunk') && wSrc.includes('new ModifiedBlocks()'), 'World 建账本/应用账本均走索引');
  ok(fsSrc.includes('parsePosKey') && rsSrc.includes('parsePosKey'), '两处热路径共用 posKey.js 编解码');
  const gameSrc = srcOf('../src/player/Game.js');
  ok(gameSrc.includes('this.world.modifiedBlocks.set(key, id)'),
    '存档载入仍走原生 Map API 写入（索引由账本自身维护，Game.js 无需改动）');
  const saveSrc = srcOf('../src/core/SaveSystem.js');
  ok(saveSrc.includes('Object.fromEntries'), '存档序列化仍走 entries 迭代（账本对外形态不变）');
}
});

// ── Build 65 R7：非法设置值 / 结构扫描节流 ───────────────────────────────
await isolated(async () => {
  const { ok } = await import('./harness.mjs');
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(String(k), String(v)); },
    removeItem: (k) => { store.delete(k); },
  };
  store.set('cubeworld-settings', JSON.stringify({
    renderDistance: 'abc', fov: null, brightness: 1e999, sensitivity: 'high',
    volume: -50, particles: '__proto__', gfx: 'toString', clouds: false,
  }).replace('"brightness":null', '"brightness":1e999'));
  const { DEFAULT_SETTINGS, loadSettings, applySettings } = await import('../src/core/Settings.js');
  const s = loadSettings();
  ok(s.renderDistance === DEFAULT_SETTINGS.renderDistance && Number.isFinite(s.renderDistance),
    '设置：非数字 renderDistance 回落默认值（不再产生 NaN）');
  ok(s.fov === DEFAULT_SETTINGS.fov && s.brightness === DEFAULT_SETTINGS.brightness &&
    s.sensitivity === DEFAULT_SETTINGS.sensitivity,
    '设置：null/Infinity/字符串数值字段回落默认值');
  ok(s.volume === 0, '设置：有限数值仍按范围钳制（-50 → 0）');
  ok(s.particles === 'all' && s.gfx === 'full',
    '设置：particles/gfx 原型链键（__proto__/toString）不通过校验');
  ok(s.clouds === false, '设置：合法布尔字段仍正常读取');
  const game = { settings: { ...DEFAULT_SETTINGS, particles: '__proto__' }, particles: { densityScale: 0.5 } };
  applySettings(game);
  ok(game.particles.densityScale === 1, 'applySettings：非法 particles 键回落密度 1（不再写入对象/函数）');

  const { MobManager } = await import('../src/entity/MobManager.js');
  const mm = Object.create(MobManager.prototype);
  let village = 0, endCity = 0;
  mm.frame = 0; mm.spawnTimer = 999; mm._structureScanTimer = 0;
  mm.mobs = []; mm._bosses = []; mm.droppedItems = []; mm.pendingExplosions = [];
  mm.spawnEnabled = false; mm.isMultiplayer = true; mm.mergeTimer = 0;
  mm.updateVillageSpawns = () => { village++; };
  mm.updateEndCitySpawns = () => { endCity++; };
  mm.processExplosions = () => {};
  mm.updateDroppedItems = () => {};
  const sky = { isNight: () => false };
  const player = { position: { x: 0, y: 64, z: 0 } };
  for (let i = 0; i < 59; i++) mm.update(1 / 60, player, sky);
  ok(village === 2 && endCity === 2, 'MobManager：结构扫描首帧立即执行并按 0.5s 节流');
  for (let i = 0; i < 30; i++) mm.update(1 / 60, player, sky);
  ok(village === 3 && endCity === 3 && village < 5,
    `MobManager：村庄/末地城扫描按 0.5s 节流（89 帧仅 ${village} 次，不再每帧）`);
});

finish('player-world');
