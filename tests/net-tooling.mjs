// net-tooling.mjs -- 网络消息 / 账本 / 重连 / 落盘回放 / Docker 与发布脚本回归（纯 node）
// 由旧 buildNN 回归套件合并；每段在 isolated() 沙箱内执行，保持断言与全局状态隔离。
import { finish } from './harness.mjs';
import { isolated } from './lib/isolate.mjs';

// ── net-block-ledger ────────────────────────────────────────────────────────
await isolated(async () => {
// B32-2：远端方块修改写入本地账本并经区块重载保留
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { World } = await import('../src/core/World.js');
const { NetworkManager } = await import('../src/net/NetworkManager.js');
await import('../src/blocks/BlockDefs.js');
const { ok, finish } = await import('./harness.mjs');

const stoneId = BlockRegistry.getId('stone');
const planksId = BlockRegistry.getId('oak_planks');
const world = new World(20261019);
world.generator = {
  seed: 20261019,
  biomeScale: null,
  generateChunk(chunk) {
    chunk.generated = true;
    chunk.set(3, 64, 3, stoneId);
  },
};
world.ensureChunk(0, 0);

const game = { world, redstone: null, chestScreen: null };
const network = new NetworkManager(game);
const sent = [];
network.sendBlock = (...args) => sent.push(args);
network.bindWorld(world);

ok(world.getBlock(3, 64, 3) === stoneId, '生成地形在目标位置有天然石头');
network.applyRemoteBlock(3, 64, 3, 0);
ok(world.getBlock(3, 64, 3) === 0, '远端挖掘立即落地为空气');
ok(world.modifiedBlocks.has('3,64,3') && world.modifiedBlocks.get('3,64,3') === 0,
  '远端挖掘以显式 0 写入客户端修改账本');
ok(sent.length === 0, '远端挖掘不回环上报');
world.unloadChunk(0, 0);
world.ensureChunk(0, 0);
ok(world.getBlock(3, 64, 3) === 0, '挖掘记录经区块卸载重载仍为空气');

network.applyRemoteBlock(4, 64, 4, planksId);
ok(world.modifiedBlocks.get('4,64,4') === planksId, '远端放置写入客户端修改账本');
ok(sent.length === 0, '远端放置不回环上报');
world.unloadChunk(0, 0);
world.ensureChunk(0, 0);
ok(world.getBlock(4, 64, 4) === planksId, '放置记录经区块卸载重载仍存在');

world.setBlock(5, 64, 5, stoneId);
ok(sent.length === 1 && sent[0][0] === 5 && sent[0][3] === stoneId,
  '远端应用结束后本地修改仍正常上报');

// Build 66：远端方块落在未加载区块 → 只记账本 + 派生索引，不触发同步地形生成
// （进房回放的是整本账本，逐条 ensureChunk 的进房卡顿随房间改动范围线性增长）
const hopperId = BlockRegistry.getId('hopper');
network.applyRemoteBlock(320, 64, 320, hopperId);
ok(world.modifiedBlocks.get('320,64,320') === hopperId, '未加载区块的远端改动写入账本');
ok(world.chunks.size === 1 && !world.getChunk(20, 20), '未加载区块的远端改动不触发同步地形生成');
ok(world.hoppers.get('320,64,320') === BlockRegistry.getById(hopperId).facing,
  '未加载区块的远端改动同步维护派生索引（漏斗）');
world.ensureChunk(20, 20);
ok(world.getBlock(320, 64, 320) === hopperId, '区块加载后账本里的远端改动被应用');

// Build 66：远端挖掉/换掉容器 → 本地容器账本一并清理（未加载区块与漏斗/潜影盒同口径，
// 否则之后在同一位置新放的容器会开出残留旧物品）
const shulkerId = BlockRegistry.getId('shulker_box');
world.setContainer(336, 64, 336, new Array(27).fill(null));
network.applyRemoteBlock(336, 64, 336, shulkerId);
ok(world.getContainer(336, 64, 336)?.length === 27, '远端换成容器方块时保留容器账本（未加载区块）');
network.applyRemoteBlock(336, 64, 336, 0);
ok(world.getContainer(336, 64, 336) === null, '未加载区块里容器被远端挖掉也清本地容器账本');
world.setContainer(4, 64, 4, new Array(27).fill(null));
network.applyRemoteBlock(4, 64, 4, planksId);
ok(world.getContainer(4, 64, 4) === null, '已加载区块里容器被远端换成非容器方块也清本地容器账本');
});

// ── net-message-guard ────────────────────────────────────────────────────────
await isolated(async () => {
// S13 客户端消息入口防御 + S11 协议版本上报（纯 node，不依赖浏览器/服务器）
const { default: fs } = await import('node:fs');
const { default: path } = await import('node:path');
const { fileURLToPath } = await import('node:url');
const { parseServerMessage } = await import('../src/net/netMessage.js');
const { assert, finish } = await import('./harness.mjs');

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

// ① parseServerMessage：脏包/空值/非对象/无字符串 t 一律 null
const REJECTS = ['null', '[]', '1', '"x"', '{}', '{"t":1}', '{bad json', '', 'true', 'null null', '[{"t":"chat"}]'];
for (const raw of REJECTS) {
  assert(`parseServerMessage(${JSON.stringify(raw)}) → null`, parseServerMessage(raw) === null, String(parseServerMessage(raw)));
}

// ② 合法消息：返回解析结果本体（字段可读、不做结构改写）
const parsed = parseServerMessage(JSON.stringify({ t: 'chat', from: 'Bob', text: 'hi' }));
assert('合法消息返回对象且字段可读', !!parsed && parsed.t === 'chat' && parsed.from === 'Bob' && parsed.text === 'hi');
assert('合法消息不做结构改写（原样返回解析结果）',
  JSON.stringify(parseServerMessage('{"t":"pong","seq":7}')) === JSON.stringify({ t: 'pong', seq: 7 }));

const src = fs.readFileSync(path.join(ROOT, 'src/net/NetworkManager.js'), 'utf8');
const GUARD_SRC = /_handle\(msg\) \{[\s\S]{0,240}?if \(!msg \|\| typeof msg !== 'object' \|\| Array\.isArray\(msg\) \|\| typeof msg\.t !== 'string'\) return;/;

// ③ 客户端入口防御：优先真调用 _handle（JSON.parse 层已由 ① 覆盖，_handle 不抛只有真调用能证明）；
//    NetworkManager 依赖 N1 的 server/protocol.js 的 PROTOCOL_VERSION——常量尚未落地时降级为源码断言并标注 SKIP，不静默通过
let NetworkManager = null;
try {
  ({ NetworkManager } = await import('../src/net/NetworkManager.js'));
} catch (e) {
  console.log(`SKIP  NetworkManager 暂不可加载（${String(e.message).split('\n')[0]}）——待 PROTOCOL_VERSION 落地后由联合验收复核`);
}
if (NetworkManager) {
  const nm = new NetworkManager({});
  let threw = null;
  try {
    nm._handle(null); nm._handle({}); nm._handle([]);
    nm._handle(0); nm._handle('chat'); nm._handle({ t: 1 }); nm._handle(undefined);
  } catch (e) { threw = e; }
  assert('_handle(null/{}/[]/0/字符串/t 非字符串) 不抛异常', threw === null, threw ? String(threw.message) : '');
} else {
  assert('_handle 入口防御存在（源码断言，降级）', GUARD_SRC.test(src));
}

// ④ onmessage 接线（无浏览器环境无法触发真实 ws 事件，故用单条源码断言覆盖接线点）
assert('ws.onmessage 走 parseServerMessage 且空值不派发',
  /ws\.onmessage = \(ev\) => \{[\s\S]{0,240}?parseServerMessage\(ev\.data\)[\s\S]{0,80}?if \(m\) this\._handle\(m\);/.test(src));
assert('onmessage 内无裸 JSON.parse 残留', !/ws\.onmessage[\s\S]{0,240}?JSON\.parse/.test(src));

// ⑤ S11：客户端握手上报 PROTOCOL_VERSION（不得回落到字面量版本号）
assert('HELLO 上报 version: PROTOCOL_VERSION', src.includes('version: PROTOCOL_VERSION'));
assert('HELLO 无字面量 version: \'0.1\'', !src.includes("version: '0.1'"));
});

// ── net-reconnect ────────────────────────────────────────────────────────
await isolated(async () => {
// B32-3：断线恢复先收敛维度账本，再恢复联机状态
const { NetworkManager } = await import('../src/net/NetworkManager.js');
const { MSG } = await import('../server/protocol.js');
const { assert, finish } = await import('./harness.mjs');

const sent = [];
const inventory = {
  slots: new Array(9).fill(null), hotbarSelected: 0,
  getSelected() { return null; },
  deserialize(data) { this.restored = data; },
};
const game = {
  running: true,
  world: { dimension: 'nether' },
  sky: { time: 0 },
  player: {
    position: { x: 123, y: 70, z: -45, set(x, y, z) { this.x = x; this.y = y; this.z = z; } },
    velocity: { set() {} }, setMode(mode) { this.mode = mode; },
  },
  inventory,
  hotbar: { update() {} },
  remotePlayers: new Map(),
  renderer: { scene: { add() {}, remove() {} } },
};
const net = new NetworkManager(game);
net.selfId = 7;
net.connected = true;
net.ws = { readyState: 1 };
net._ready = false;
net.isRecovering = true;
net._recoveryId = 'resume-1';
net._recoveryDim = 'nether';
net._recoveryPhase = 'joining';
net._send = (type, data) => sent.push({ t: type, ...data });

let worldInfoCount = 0;
let dimensionSnapshot = null;
net.on('world_info', () => { worldInfoCount++; });
net.on('dimension_world', (msg) => { dimensionSnapshot = msg; });
game.finaleInfo = { room: 'resume-room', offered: false, done: false };
net.room = 'resume-room';
net._handle({ t: MSG.WORLD_INFO, room: 'stale-room', seed: 4, finale: { offered: true, done: true },
  recoveryId: 'stale-id', dim: 'nether' });
assert('过时恢复消息不能改写房间或终局缓存',
  net.room === 'resume-room' && game.finaleInfo.room === 'resume-room' && !game.finaleInfo.done);
net._handle({ t: MSG.WORLD_INFO, room: 'resume-room', seed: 4, mode: 'survival', time: 0.6,
  hostId: 7, recoveryId: 'resume-1', dim: 'nether',
  finale: { offered: true, x: 9, y: 80, z: -4, done: true } });
assert('重连 WORLD_INFO 不直接解锁旧世界', net.isRecovering && !net._ready);
assert('恢复中的 WORLD_INFO 不触发首次进房建世界事件', worldInfoCount === 0);
assert('同房重连保留当前房间权威终局状态',
  game.finaleInfo?.room === 'resume-room' && game.finaleInfo.done && game.finaleInfo.x === 9);

const profile = {
  inventory: { slots: [], armor: [] }, position: { x: 900, y: 90, z: 900 }, dim: 'nether',
  health: 16, food: 14, saturation: 3, xp: 2, xpLevel: 1,
};
net._handle({ t: MSG.PLAYER_PROFILE, profile });
assert('权威档案在世界确认前只暂存', net._pendingProfile === profile && !inventory.restored);
net._handle({ t: MSG.DIMENSION_WORLD, recoveryId: 'resume-1', dim: 'nether', blocks: [], containers: [] });
assert('收到同维恢复快照并交给世界落地入口', dimensionSnapshot?.recoveryId === 'resume-1');

net._handle({ t: MSG.WORLD_RESUMED, recoveryId: 'stale-id', dim: 'nether' });
assert('过期恢复确认不能解锁', net.isRecovering && !net._ready);
const completionSupported = typeof net.completeWorldRecovery === 'function';
if (completionSupported) net.completeWorldRecovery('resume-1', true);
assert('本地快照应用完成后发送服务端确认',
  sent.some((m) => m.t === MSG.WORLD_READY && m.recoveryId === 'resume-1' && m.dim === 'nether'));
assert('等待服务端确认期间仍保持恢复门控', net.isRecovering && !net._ready);
net._handle({ t: MSG.WORLD_RESUMED, recoveryId: 'resume-1', dim: 'nether' });
assert('服务端确认后才恢复世界消息处理', !net.isRecovering && net._ready && net.dim === 'nether');
assert('恢复先收敛维度再应用玩家档案，沿用本地断线位置',
  inventory.restored === profile.inventory && game.player.position.x === 123 && game.player.position.y === 70);
assert('完成恢复后发送玩家完整状态', sent.some((m) => m.t === MSG.PLAYER_FULL));

sent.length = 0;
net.isRecovering = true;
net._ready = false;
net.update(1);
net.sendPlayerFull();
assert('恢复门控期间不广播位置、档案或快捷栏状态', sent.length === 0);
});

// ── room-persist-replay ────────────────────────────────────────────────────────
await isolated(async () => {
// S8 世界落盘节流 + S9 回放批量打包/背压（纯 node，不依赖服务器进程）
const { Room } = await import('../server/room.js');
const { roomSnapshot } = await import('../server/store.js');
const { assert, finish } = await import('./harness.mjs');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 假连接：记录 send 载荷（readyState=1 供 sendTo 放行）；bufferedAmount 可调以驱动背压分支
function fakeWs() {
  return {
    readyState: 1, bufferedAmount: 0, sent: [],
    send(buf) { this.sent.push(JSON.parse(buf)); },
  };
}
function fakePlayer(id, name, dim = 'overworld') {
  return { id, name, dim, ws: fakeWs(), pos: { x: 0, y: 64, z: 0 }, alive: true };
}

// ── 节流原语：saveSoon 只标脏 / flushWorld 幂等 / save 即时 ──────────────
const saved = [];
const room = new Room('t-persist', (r) => saved.push(r));
for (let i = 0; i < 200; i++) room.saveSoon();
assert('saveSoon × 200 不落盘（onSave 计数 0）', saved.length === 0, `saved=${saved.length}`);
assert('saveSoon 后 isWorldDirty() 为真', room.isWorldDirty() === true);
room.flushWorld();
assert('flushWorld 立即落盘一次', saved.length === 1, `saved=${saved.length}`);
assert('flushWorld 后脏标记复位', room.isWorldDirty() === false);
room.flushWorld();
assert('重复 flushWorld 幂等（不脏时不落盘）', saved.length === 1, `saved=${saved.length}`);
room.save();
assert('save() 立即落盘（计数 +1）', saved.length === 2, `saved=${saved.length}`);

// 每个操作前先 flushWorld 清脏，确保脏标记确实由本次操作置位
function checkThrottled(name, fn) {
  room.flushWorld();
  const before = saved.length;
  fn();
  assert(name, saved.length === before && room.isWorldDirty() === true,
    `saved+${saved.length - before} dirty=${room.isWorldDirty()}`);
}
function checkImmediate(name, fn) {
  room.flushWorld();
  const before = saved.length;
  fn();
  assert(name, saved.length === before + 1 && room.isWorldDirty() === false,
    `saved+${saved.length - before} dirty=${room.isWorldDirty()}`);
}

// ── 行为级接线：高频路径（方块/容器/掉落）走 saveSoon ────────────────────
const A = fakePlayer(1, 'Alice');
room.addPlayer(A);
checkThrottled('方块单条落账本走 saveSoon', () => room.onBlockSet(A, { x: 1, y: 64, z: 1, id: 1 }));
checkThrottled('方块批量落账本走 saveSoon', () => room.onBlockSetBatch(A, { list: [[2, 64, 2, 1], [3, 64, 3, 2]] }));
checkThrottled('容器落账本走 saveSoon', () => room.onContainerSet(A, { x: 4, y: 64, z: 4, items: new Array(27).fill(null) }));
checkThrottled('掉落物生成走 saveSoon', () => room.onDropSpawn(A, { x: 5, y: 64, z: 5, name: 'dirt', count: 1 }));
const dropId = [...room.drops.keys()].pop();
checkThrottled('掉落物拾取走 saveSoon', () => room.onDropTaken(A, { id: dropId }));
room.drops.set(999999, { x: 0, y: 0, z: 0, name: 'dirt', count: 1, dim: 'overworld', spawnedAt: Date.now() - 10 * 60 * 1000 });
checkThrottled('掉落物过期清理走 saveSoon', () => room.expireDrops());
checkThrottled('玩家死亡掉落走 saveSoon',
  () => room.onPlayerDied(A, { x: 6, y: 64, z: 6, drops: [{ name: 'dirt', count: 1 }] }));

// ── 结构性变更仍即时 save（等价语义不变）────────────────────────────────
checkImmediate('建房走即时 save', () => room.createRoom(A, { seed: 12345, mode: 'survival' }));
checkImmediate('世界重建走即时 save', () => room.resetWorld());
checkImmediate('换维走即时 save', () => room.onSwitchDimension(A, { dim: 'nether' }));
checkImmediate('设时间走即时 save', () => room.onSetTime(A, { time: 0.5 }));

// ── 退房强刷：房间清空时 flushWorld ────────────────────────────────────
const B = fakePlayer(2, 'Bob');
room.addPlayer(B);
room.saveSoon();
const beforeLeave = saved.length;
room.removePlayer(B.id);
assert('非最后一名玩家退房不触发世界强刷', saved.length === beforeLeave && room.isWorldDirty() === true,
  `saved+${saved.length - beforeLeave}`);
room.onBlockSet(A, { x: 7, y: 64, z: 7, id: 1 });
const beforeEmpty = saved.length;
room.removePlayer(A.id);
assert('最后一名玩家退房触发世界强刷（onSave +1 且脏标记复位）',
  saved.length === beforeEmpty + 1 && room.isWorldDirty() === false, `saved+${saved.length - beforeEmpty}`);

// ── B32-1：空气修改必须作为账本值跨快照与加入回放保留 ───────────────────
const airLedger = new Room('t-air-ledger');
airLedger.seed = 4242; // 真实房间有 seed；restore 严格 safeInt 不再把 null 强转为 0
const miner = fakePlayer(1, 'Miner');
airLedger.addPlayer(miner);
airLedger.onBlockSet(miner, { x: 11, y: 64, z: -2, id: 0 });
assert('单条挖掘以显式 0 保留天然方块坐标',
  airLedger.dimensionBlocks.get('overworld')?.has('11,64,-2') &&
  airLedger.dimensionBlocks.get('overworld')?.get('11,64,-2') === 0);
airLedger.onBlockSetBatch(miner, { list: [[12, 64, -2, 0], [13, 64, -2, 4]] });
assert('批量挖掘保留 0 且同批放置值仍在账本',
  airLedger.dimensionBlocks.get('overworld')?.get('12,64,-2') === 0 &&
  airLedger.dimensionBlocks.get('overworld')?.get('13,64,-2') === 4);
airLedger.dimensionContainers.set('overworld', new Map([['11,64,-2', new Array(27).fill(null)]]));
airLedger.onBlockSet(miner, { x: 11, y: 64, z: -2, id: 0 });
assert('挖掉容器时清除容器内容但保留空气账本项',
  airLedger.dimensionBlocks.get('overworld')?.get('11,64,-2') === 0 &&
  !airLedger.dimensionContainers.get('overworld')?.has('11,64,-2'));
const savedAir = JSON.parse(JSON.stringify(roomSnapshot(airLedger)));
const restoredAir = new Room('t-air-ledger');
restoredAir.restore(savedAir);
assert('JSON 快照恢复保留空气值 0',
  restoredAir.dimensionBlocks.get('overworld')?.has('11,64,-2') &&
  restoredAir.dimensionBlocks.get('overworld')?.get('11,64,-2') === 0);
const lateJoiner = fakePlayer(2, 'LateJoiner');
restoredAir.addPlayer(lateJoiner);
restoredAir.joinRoom(lateJoiner, {}, {});
const airReplay = lateJoiner.ws.sent.filter((m) => m.t === 'block_change_batch').flatMap((m) => m.list);
assert('新玩家回放包含显式空气修改',
  airReplay.some(([x, y, z, id]) => x === 11 && y === 64 && z === -2 && id === 0));

// ── S9 回放打包：1200 格账本 → 512/512/176 三条 block_change_batch ──────
const LEDGER = [];
for (let i = 0; i < 1200; i++) LEDGER.push([`${i},64,0`, 1 + (i % 7)]);
const replay = new Room('t-replay');
replay.addPlayer(fakePlayer(1, 'Host'));
replay.restore({ seed: 4242, dimensionBlocks: { overworld: LEDGER } });
const joiner = fakePlayer(2, 'Joiner');
replay.addPlayer(joiner);
replay.joinRoom(joiner, {}, {});

const batches = joiner.ws.sent.filter((m) => m.t === 'block_change_batch');
assert('回放同步发出 3 条 block_change_batch（512/512/176）',
  batches.map((b) => b.list.length).join(',') === '512,512,176', batches.map((b) => b.list.length).join(','));
assert('回放无逐格 block_change', !joiner.ws.sent.some((m) => m.t === 'block_change'));
assert('每条 list.length ≤ 512', batches.every((b) => (b.list || []).length <= 512));
assert('载荷形状 {list:[[x,y,z,id]], by:0, d:维度}',
  batches.every((b) => b.by === 0 && b.d === 'overworld' &&
    (b.list || []).every((it) => Array.isArray(it) && it.length === 4 && it.every((v) => typeof v === 'number'))));
const expectFlat = LEDGER.map(([k, id]) => { const [x, y, z] = k.split(',').map(Number); return [x, y, z, id]; });
const gotFlat = batches.flatMap((b) => b.list);
assert('回放总格数 = 账本格数且取值一致', JSON.stringify(gotFlat) === JSON.stringify(expectFlat),
  `total=${gotFlat.length}`);

// 账本为空时不发任何回放消息（保持既有语义）
const empty = new Room('t-empty');
empty.addPlayer(fakePlayer(1, 'Host'));
empty.restore({ seed: 1, dimensionBlocks: {} });
const emptyJoiner = fakePlayer(2, 'J');
empty.addPlayer(emptyJoiner);
empty.joinRoom(emptyJoiner, {}, {});
assert('账本为空不发方块回放消息',
  !emptyJoiner.ws.sent.some((m) => m.t === 'block_change_batch' || m.t === 'block_change'));

// ── S9 背压：超阈值异步等待，不丢项 ────────────────────────────────────
const bp = new Room('t-backpressure');
bp.addPlayer(fakePlayer(1, 'Host'));
bp.restore({ seed: 7, dimensionBlocks: { overworld: LEDGER } });
const slow = fakePlayer(2, 'Slow');
bp.addPlayer(slow);
slow.ws.bufferedAmount = 2 * 1024 * 1024; // 超 1MB 阈值
bp.joinRoom(slow, {}, {});
assert('背压超阈值：本 tick 不发任何块（异步推进）',
  slow.ws.sent.filter((m) => m.t === 'block_change_batch').length === 0);
await sleep(150);
assert('缓冲未排空：继续等待且不丢块（仍 0 条）',
  slow.ws.sent.filter((m) => m.t === 'block_change_batch').length === 0);
slow.ws.bufferedAmount = 0; // 模拟排空
await sleep(150);
const bpBatches = slow.ws.sent.filter((m) => m.t === 'block_change_batch');
assert('缓冲排空后全部块送达（3 条 / 1200 格）',
  bpBatches.length === 3 && bpBatches.reduce((n, b) => n + b.list.length, 0) === 1200,
  `${bpBatches.length}条/${bpBatches.reduce((n, b) => n + b.list.length, 0)}格`);

// ── B32-4：等待背压时状态变化必须取消旧维度/旧房间回放 ──────────────────
const staleWorld = new Room('t-replay-stale');
staleWorld.addPlayer(fakePlayer(1, 'Host'));
staleWorld.restore({ seed: 17, dimensionBlocks: { overworld: LEDGER, nether: [['9,64,9', 4]] } });
const moving = fakePlayer(2, 'Moving');
staleWorld.addPlayer(moving);
moving.ws.bufferedAmount = 2 * 1024 * 1024;
staleWorld.joinRoom(moving, {}, {});
staleWorld.onSwitchDimension(moving, { dim: 'nether' });
moving.ws.bufferedAmount = 0;
await sleep(120);
const staleDimBatches = moving.ws.sent.filter((m) => m.t === 'block_change_batch' && m.by === 0);
assert('背压等待期间换维会取消旧回放，不把主世界批次标成下界', staleDimBatches.length === 0,
  `旧回放批次数=${staleDimBatches.length}`);

const movedRoom = new Room('t-replay-moved-room');
const movingRoom = fakePlayer(4, 'MovingRoom');
staleWorld.addPlayer(movingRoom);
movingRoom.ws.bufferedAmount = 2 * 1024 * 1024;
staleWorld.joinRoom(movingRoom, {}, {});
staleWorld.removePlayer(movingRoom.id);
movedRoom.addPlayer(movingRoom);
movedRoom.joinRoom(movingRoom, {}, {});
movingRoom.ws.bufferedAmount = 0;
await sleep(120);
assert('离开旧房间后该房间的等待回放不再发包',
  !movingRoom.ws.sent.some((m) => m.t === 'block_change_batch' && m.by === 0));

const replayAgain = new Room('t-replay-again');
replayAgain.addPlayer(fakePlayer(1, 'Host'));
replayAgain.restore({ seed: 18, dimensionBlocks: { overworld: LEDGER } });
const replayTwice = fakePlayer(3, 'ReplayTwice');
replayAgain.addPlayer(replayTwice);
replayTwice.ws.bufferedAmount = 2 * 1024 * 1024;
replayAgain.joinRoom(replayTwice, {}, {});
replayAgain.replayBlocks(replayTwice);
replayTwice.ws.bufferedAmount = 0;
await sleep(120);
const twiceBatches = replayTwice.ws.sent.filter((m) => m.t === 'block_change_batch' && m.by === 0);
assert('同一玩家启动新回放会替代旧任务，账本不重复发送',
  twiceBatches.length === 3 && twiceBatches.reduce((n, b) => n + b.list.length, 0) === 1200,
  `${twiceBatches.length}条/${twiceBatches.reduce((n, b) => n + b.list.length, 0)}格`);

const resetReplay = new Room('t-replay-reset');
resetReplay.addPlayer(fakePlayer(1, 'Host'));
resetReplay.restore({ seed: 19, dimensionBlocks: { overworld: LEDGER } });
const resetJoiner = fakePlayer(5, 'ResetJoiner');
resetReplay.addPlayer(resetJoiner);
resetJoiner.ws.bufferedAmount = 2 * 1024 * 1024;
resetReplay.joinRoom(resetJoiner, {}, {});
resetReplay.resetWorld();
resetJoiner.ws.bufferedAmount = 0;
await sleep(120);
assert('房间世界重建取消全部旧账本回放',
  !resetJoiner.ws.sent.some((m) => m.t === 'block_change_batch' && m.by === 0));

const contents = new Array(27).fill(null);
contents[0] = { name: 'diamond', count: 3 };
contents[8] = { name: 'bread', count: 5 };
contents[26] = { name: 'iron_ingot', count: 12 };
const contentEq = (m) => JSON.stringify(m?.data) === JSON.stringify(contents);
const dropsRoom = new Room('t-shulker-replay');
dropsRoom.seed = 123;
const owner = fakePlayer(1, 'Owner', 'nether');
const visitor = fakePlayer(2, 'Visitor', 'nether');
dropsRoom.addPlayer(owner);
dropsRoom.addPlayer(visitor);
owner.dim = 'nether'; visitor.dim = 'nether';
dropsRoom.onDropSpawn(owner, { x: 2, y: 70, z: 3, name: 'shulker_box', count: 1,
  data: contents, vx: 1.25, vy: 2, vz: -0.5 });
const live = visitor.ws.sent.find((m) => m.t === 'drop_spawn');
assert('实时掉落含逐槽内容、维度和初速', contentEq(live) && live.d === 'nether' && live.vx === 1.25);
const late = fakePlayer(3, 'Late', 'nether');
dropsRoom.addPlayer(late);
late.dim = 'nether';
dropsRoom.joinRoom(late, {}, {});
const joined = late.ws.sent.find((m) => m.t === 'drop_spawn' && m.id === live?.id);
assert('晚加入回放保留潜影盒逐槽内容与初速', contentEq(joined) && joined.vz === -0.5);
const switcher = fakePlayer(4, 'Switcher', 'overworld');
dropsRoom.addPlayer(switcher);
dropsRoom.onSwitchDimension(switcher, { dim: 'nether' });
const switched = switcher.ws.sent.find((m) => m.t === 'drop_spawn' && m.id === live?.id);
assert('换维回放保留潜影盒逐槽内容', contentEq(switched) && switched.d === 'nether');
const deathOwner = fakePlayer(5, 'DeathOwner', 'nether');
dropsRoom.addPlayer(deathOwner);
deathOwner.dim = 'nether';
dropsRoom.onPlayerDied(deathOwner, { x: 4, y: 70, z: 5,
  drops: [{ name: 'shulker_box', count: 1, data: contents }] });
const deathDrop = visitor.ws.sent.find((m) => m.t === 'drop_spawn' && m.owner === deathOwner.id);
assert('死亡实时掉落含逐槽内容和归属锁', contentEq(deathDrop) && deathDrop.ownerLock > 0);
dropsRoom.onDropTaken(visitor, { id: deathDrop?.id });
const denial = visitor.ws.sent.find((m) => m.t === 'drop_deny' && m.id === deathDrop?.id);
const resent = visitor.ws.sent.filter((m) => m.t === 'drop_spawn' && m.id === deathDrop?.id).at(-1);
assert('锁内拒绝后账本仍在，补发完整内容、维度和剩余锁时长',
  !!denial && dropsRoom.drops.has(deathDrop?.id) && contentEq(resent) && resent.d === 'nether' && resent.ownerLock > 0);
dropsRoom.onDropTaken(deathOwner, { id: deathDrop?.id });
assert('合法拾取只广播一次并移除账本',
  !dropsRoom.drops.has(deathDrop?.id) &&
  visitor.ws.sent.filter((m) => m.t === 'drop_taken' && m.id === deathDrop?.id).length === 1);
const restoredDrops = new Room('t-shulker-replay');
restoredDrops.restore(JSON.parse(JSON.stringify(roomSnapshot(dropsRoom))));
const restoredJoiner = fakePlayer(6, 'Restored', 'nether');
restoredDrops.addPlayer(restoredJoiner);
restoredJoiner.dim = 'nether';
restoredDrops.joinRoom(restoredJoiner, {}, {});
const restoredMsg = restoredJoiner.ws.sent.find((m) => m.t === 'drop_spawn' && m.id === live?.id);
assert('快照恢复后的回放仍保留逐槽内容', contentEq(restoredMsg) && restoredMsg.d === 'nether');
dropsRoom.onDropSpawn(owner, { x: 8, y: 70, z: 8, name: 'stone', count: 2 });
const plain = visitor.ws.sent.filter((m) => m.t === 'drop_spawn' && m.name === 'stone').at(-1);
assert('普通掉落不附加 data 与归属锁', plain && !('data' in plain) && !('owner' in plain));
});

// ── docker-image-files ────────────────────────────────────────────────────────
await isolated(async () => {
// Docker 运行镜像的服务器文件清单回归（纯 node，不需要 docker）
// 教训（B51 R3）：Dockerfile 的服务器源码是**精确列举**拷贝，新增一个 server/*.js 而忘了加一行，
// 镜像构建照常成功、容器启动才 ERR_MODULE_NOT_FOUND（CI 只会在 Docker workflow 冒烟阶段暴露）。
// 断言：
//   ① 从 server/index.mjs 出发沿 ./xxx.js 相对导入做传递闭包，得到的每个文件都必须出现在
//      runtime 阶段的 COPY 列表里（含 server/ 前缀）；
//   ② 客户端共享模块走 `COPY src ./src`（AGENTS「Dockerfile 必须 COPY src ./src」的红线）；
//   ③ builder 阶段必须拷 server/protocol.js（NetworkManager 反向依赖它）。
const { readFileSync, readdirSync } = await import('node:fs');
const { join, dirname, basename } = await import('node:path');
const { fileURLToPath } = await import('node:url');
const { ok, finish } = await import('./harness.mjs');

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const dockerfile = readFileSync(join(ROOT, 'Dockerfile'), 'utf8');

// runtime 阶段（最后一个 stage）里 COPY 落地的 server/* 文件清单
function runtimeServerFiles(text) {
  const runtimeStart = text.lastIndexOf('FROM ');
  const runtime = text.slice(runtimeStart);
  const files = new Set();
  // 把续行拼接起来再扫 COPY 行
  const joined = runtime.replace(/\\\n/g, ' ');
  for (const line of joined.split('\n')) {
    const m = line.match(/^\s*COPY\s+(?:--[a-z-]+=\S+\s+)*([^#]*)$/i);
    if (!m) continue;
    const parts = m[1].trim().split(/\s+/).filter(Boolean);
    if (parts.length < 2) continue;
    const dest = parts[parts.length - 1];
    for (const src of parts.slice(0, -1)) {
      if (/^--/.test(src)) continue;
      const norm = src.replace(/^\.\//, '');
      if (!norm.startsWith('server/')) continue;
      const target = dest === './server/' || dest === './server' ? norm.replace(/^server\//, '') : basename(norm);
      files.add(`server/${target}`);
    }
  }
  return files;
}

const inImage = runtimeServerFiles(dockerfile);

// 从入口出发做传递闭包（只跟 ./ 开头的同目录相对导入）
const SERVER_DIR = join(ROOT, 'server');
const seen = new Set();
const stack = ['index.mjs'];
while (stack.length) {
  const name = stack.pop();
  const key = `server/${name}`;
  if (seen.has(key)) continue;
  seen.add(key);
  let text;
  try { text = readFileSync(join(SERVER_DIR, name), 'utf8'); } catch { continue; }
  for (const m of text.matchAll(/from\s+'(\.\/[^']+\.(?:js|mjs))'/g)) {
    const next = m[1].replace(/^\.\//, '');
    if (!seen.has(`server/${next}`)) stack.push(next);
  }
}

const missing = [...seen].filter((f) => !inImage.has(f)).sort();
ok(seen.size >= 8, `入口闭包含足够多的服务器模块（${seen.size}）`);
ok(inImage.has('server/index.mjs'), '镜像包含入口 index.mjs');
ok(missing.length === 0, `runtime COPY 列表覆盖全部服务器模块（缺: ${missing.join(', ') || '无'}）`);
ok(!inImage.has('server/client-sim.mjs'), '运行镜像不包含开发用模拟客户端 client-sim.mjs');

// 客户端共享模块与反向依赖
ok(/COPY\s+--chown=node:node\s+src\s+\.\/src/.test(dockerfile), 'runtime 阶段 COPY src ./src（共享纯模块）');
ok(/COPY\s+server\/protocol\.js\s+\.\/server\/protocol\.js/.test(dockerfile), 'builder 阶段拷 server/protocol.js');
ok(/COPY\s+src\s+\.\/src/.test(dockerfile), 'builder 阶段 COPY src ./src（NetworkManager 反向依赖）');

// 反向绊线：server 目录下存在多少个非测试源码，镜像里至少覆盖它们的入口闭包
const allServerSources = readdirSync(SERVER_DIR)
  .filter((n) => (n.endsWith('.js') || n.endsWith('.mjs')) && !n.startsWith('test-'));
ok(allServerSources.length >= seen.size, '镜像清单不小于入口闭包规模');
for (const name of allServerSources) {
  if (!seen.has(`server/${name}`)) continue;
  ok(inImage.has(`server/${name}`), `模块已入镜像: ${name}`);
}
});

// ── build63-release-notes ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 63 ③：Release 自动化（说明生成 + 工作流接线）
// 断言：
//   ① 提交标题解析：type/scope/破坏性标记/非规范标题兜底
//   ② --log 解析：三种字段分隔符、CRLF、空行、sha 截断
//   ③ 分组：时间线顺序（旧→新）、merge 噪音过滤、只输出非空分组、破坏性变更单列
//   ④ 渲染：标题/分组/产物表/对比链接/确定性；批次号 scope 不重复出现在条目里
//   ⑤ CLI：--log 写文件、--help、未知参数退出码
//   ⑥ 工作流：release.yml 的全部关键步骤；Pages/Docker 改由 tag push 触发且不再挂 release 事件
const { readFileSync, writeFileSync, mkdtempSync } = await import('fs');
const { execFileSync } = await import('child_process');
const { tmpdir } = await import('os');
const { join } = await import('path');
const { fileURLToPath } = await import('url');
const { parseCommitSubject, parseLog, groupCommits, renderReleaseNotes, tagLabel, SECTIONS } = await import('../scripts/release-notes.mjs');
const { ok, finish } = await import('./harness.mjs');

const ROOT = new URL('..', import.meta.url);
const src = (p) => readFileSync(new URL(p, ROOT), 'utf-8');
const SCRIPT = fileURLToPath(new URL('../scripts/release-notes.mjs', import.meta.url));

// ── ① 标题解析 ────────────────────────────────────────────────
{
  const a = parseCommitSubject('feat(emote): 表情动作系统');
  ok(a.type === 'feat' && a.scope === 'emote' && a.desc === '表情动作系统' && !a.breaking, '解析 type(scope): subject');

  const b = parseCommitSubject('fix(ui,mobs)!: 同时改两处');
  ok(b.type === 'fix' && b.scope === 'ui,mobs' && b.breaking === true, '解析多 scope 与破坏性标记');

  const c = parseCommitSubject('docs: 更新 README');
  ok(c.type === 'docs' && c.scope === '' && c.desc === '更新 README', '解析无 scope');

  const d = parseCommitSubject('随便写的一个标题');
  ok(d.type === 'chore' && d.conventional === false && d.desc === '随便写的一个标题', '非规范标题：兜底到 chore 且保留原文');

  const e = parseCommitSubject('weird: 自创 type');
  ok(e.type === 'chore' && e.conventional === false, '自创 type 归入「其他」');

  ok(parseCommitSubject('') === null && parseCommitSubject(null) === null, '空标题返回 null');
  ok(parseCommitSubject('feat:   多个空格  ').desc === '多个空格', '标题折叠空白');

  ok(SECTIONS.length >= 9 && SECTIONS[0].type === 'feat', '分组表至少 9 类且 feat 在最前');
  ok(new Set(SECTIONS.map((s) => s.type)).size === SECTIONS.length, '分组表 type 不重复');
}

// ── ② --log 解析 ──────────────────────────────────────────────
{
  const text = [
    'abc1234\u001ffeat(a): 甲',
    'def5678\tfix(b): 乙',
    'chore: 丙',
    '',
    '   ',
    'ghi9012\u001fdocs: 丁\r',
  ].join('\n');
  const entries = parseLog(text);
  ok(entries.length === 4, `跳过空行（解析到 ${entries.length} 条）`);
  ok(entries[0].sha === 'abc1234' && entries[0].desc === '甲', '\\x1f 分隔符');
  ok(entries[1].sha === 'def5678' && entries[1].type === 'fix', '\\t 分隔符');
  ok(entries[2].sha === '' && entries[2].type === 'chore', '纯标题（无 sha）');
  ok(entries[3].desc === '丁', 'CRLF 结尾不残留 \\r');

  const long = parseLog('0123456789abcdef\u001ffeat: x');
  ok(long[0].sha === '0123456789ab', 'sha 截断到 12 位');
}

// ── ③ 分组 ────────────────────────────────────────────────────
{
  const entries = parseLog([
    'h5\u001ffeat: 最新',
    'h4\u001fMerge pull request #9 from foo/bar',
    'h3\u001ffix: 中间',
    'h2\u001ffeat(save)!: 破坏性',
    'h1\u001fdocs: 最早',
  ].join('\n'));
  const { sections, breaking } = groupCommits(entries);
  const feat = sections.find((s) => s.type === 'feat');
  ok(feat.items.map((e) => e.desc).join(',') === '破坏性,最新', '组内按时间线（旧→新）排列');
  ok(!sections.some((s) => s.items.some((e) => /Merge pull request/.test(e.desc))), 'merge 提交被过滤');
  ok(sections.every((s) => s.items.length > 0), '只保留非空分组');
  ok(breaking.length === 1 && breaking[0].desc === '破坏性', '破坏性变更单独收集');
}

// ── ④ 渲染 ────────────────────────────────────────────────────
{
  const entries = parseLog([
    'a1\u001ffeat(b63): 表情动作',
    'a2\u001ffix(render): 修阴影',
    'a3\u001frelease: B63 收尾',
  ].join('\n'));
  const md = renderReleaseNotes({
    tag: 'beta-build-63', from: 'beta-build-62', to: 'beta-build-63', entries,
    repo: 'illagerCPR/Tiderift', url: 'https://example.test/game/',
  });
  ok(md.startsWith('## Tiderift Beta Build 63'), '标题用 VERSION_LABEL 口径');
  ok(/### ✨ 新功能 \/ Features/.test(md), '有「新功能」分组');
  ok(/### 🐛 修复 \/ Bug Fixes/.test(md), '有「修复」分组');
  ok(/### 🚀 发布 \/ Release/.test(md), '有「发布」分组');
  ok(/本批共 3 项改动/.test(md), '统计条目数');
  ok(/- 表情动作 \(`a1`\)/.test(md), '批次号 scope 不重复显示');
  ok(/tiderift-beta-build-63-dist\.tar\.gz/.test(md) && /tiderift-beta-build-63-dist\.zip/.test(md), '产物表带 tag 名');
  ok(/SHA256SUMS\.txt/.test(md), '产物表含校验和');
  ok(/ghcr\.io\/illagercpr\/tiderift-server:beta-build-63/.test(md), 'Docker 拉取命令带 tag');
  ok(/compare\/beta-build-62\.\.\.beta-build-63/.test(md), '附对比链接');
  ok(/example\.test\/game\//.test(md), '附在线试玩链接');
  ok(renderReleaseNotes({ tag: 'beta-build-63', from: 'beta-build-62', entries, repo: 'x/y' })
    === renderReleaseNotes({ tag: 'beta-build-63', from: 'beta-build-62', entries, repo: 'x/y' }), '渲染确定性');

  const empty = renderReleaseNotes({ tag: 'beta-build-63', from: '', entries: [], repo: '' });
  ok(/没有可归类的提交/.test(empty) && !/compare\//.test(empty), '空批次：有提示、不生成对比链接');

  ok(tagLabel('beta-build-63') === 'Tiderift Beta Build 63', 'tag 名 → 版本标签');
  ok(tagLabel('other-tag') === 'other-tag', '非发布 tag 原样返回');

  // 竖线与反引号等 Markdown 敏感字符不能破坏表格/行内代码
  const risky = parseLog('b1\u001ffeat: a | b `c`');
  const md2 = renderReleaseNotes({ tag: 'beta-build-1', entries: risky });
  ok(/- a \\\| b `c` \(`b1`\)/.test(md2), '条目内竖线被转义');
}

// ── ⑤ CLI ─────────────────────────────────────────────────────
{
  const dir = mkdtempSync(join(tmpdir(), 'tiderift-notes-'));
  const logFile = join(dir, 'commits.txt');
  const outFile = join(dir, 'NOTES.md');
  writeFileSync(logFile, 'c1\u001ffeat: 甲\nc2\u001ffix: 乙\n', 'utf8');

  const stdout = execFileSync(process.execPath, [SCRIPT, '--tag', 'beta-build-99', '--log', logFile], { encoding: 'utf8' });
  ok(/Tiderift Beta Build 99/.test(stdout) && /甲/.test(stdout), 'CLI：--log 输出到 stdout');

  execFileSync(process.execPath, [SCRIPT, '--tag', 'beta-build-99', '--log', logFile, '--out', outFile], { encoding: 'utf8' });
  const written = readFileSync(outFile, 'utf8');
  ok(/乙/.test(written) && written.includes('## Tiderift Beta Build 99'), 'CLI：--out 落盘');

  const help = execFileSync(process.execPath, [SCRIPT, '--help'], { encoding: 'utf8' });
  ok(/用法：node scripts\/release-notes\.mjs/.test(help), 'CLI：--help 打印用法');

  let code = 0;
  try {
    execFileSync(process.execPath, [SCRIPT, '--bogus'], { encoding: 'utf8', stdio: 'pipe' });
  } catch (e) {
    code = e.status;
  }
  ok(code === 1, 'CLI：未知参数退出码 1');
}

// ── ⑥ 工作流接线 ──────────────────────────────────────────────
{
  const release = src('.github/workflows/release.yml');
  ok(/^\s*tags:\s*\n\s*-\s*'beta-build-\*'/m.test(release), 'release.yml：由 beta-build-* tag 触发');
  ok(/workflow_dispatch:/.test(release), 'release.yml：支持手动重跑');
  ok(/permissions:\s*\n\s*contents:\s*write/.test(release), 'release.yml：需要 contents: write');
  ok(/fetch-depth:\s*0/.test(release), 'release.yml：全历史（生成区间说明）');
  ok(/src\/version\.js/.test(release) && /BUILD_NUMBER/.test(release), 'release.yml：核对版本常量与 tag 一致');
  ok(/npm run build/.test(release), 'release.yml：构建前端');
  ok(/tar -C dist -czf/.test(release) && /zip -rq/.test(release), 'release.yml：打包 tar.gz + zip');
  ok(/sha256sum/.test(release) && /SHA256SUMS\.txt/.test(release), 'release.yml：生成校验和');
  ok(/scripts\/release-notes\.mjs/.test(release) && /--notes-file release\/RELEASE_NOTES\.md/.test(release),
    'release.yml：用脚本生成说明并交给 gh');
  ok(/gh release create/.test(release) && /gh release edit/.test(release) && /--clobber/.test(release),
    'release.yml：创建或更新 Release 并覆盖产物');

  const pages = src('.github/workflows/deploy-pages.yml');
  ok(/^\s*tags:\s*\n\s*-\s*'beta-build-\*'/m.test(pages), 'deploy-pages.yml：由 tag push 触发');
  ok(!/^\s*release:\s*\n\s*types:\s*\[published\]/m.test(pages), 'deploy-pages.yml：不再挂 release 事件（GITHUB_TOKEN 不递归）');

  const docker = src('.github/workflows/docker.yml');
  ok(/branches:\s*\[master\]/.test(docker) && /tags:\s*\n\s*-\s*'beta-build-\*'/.test(docker), 'docker.yml：master + tag push 两条入口');
  ok(!/^\s*release:\s*\n\s*types:\s*\[published\]/m.test(docker), 'docker.yml：不再挂 release 事件（避免同 ref 双触发互相取消）');
  ok(/value=\$\{\{ github\.ref_name \}\},enable=\$\{\{ startsWith\(github\.ref, 'refs\/tags\/'\) \}\}/.test(docker),
    'docker.yml：正式版镜像 tag 取 ref_name');
  ok(/value=latest,enable=\$\{\{ startsWith\(github\.ref, 'refs\/tags\/'\) \}\}/.test(docker), 'docker.yml：正式版同时打 latest');
  ok(!/github\.event\.release\.tag_name/.test(docker), 'docker.yml：不再依赖 release 事件字段（负控）');
}
});

// ── build64-gitlab-release ────────────────────────────────────────────────────────
await isolated(async () => {
// B64 ② GitLab CI 自动 Release（纯 node，不依赖服务器/网络）
//
// 背景：GitLab 侧是主仓库的镜像，推发布 tag 时只做两件事——生成 Release note 并创建 Release（不附产物）、
// 构建并发布 Pages。这里钉住四件事：
//   ① 流水线只在发布 tag 上跑（workflow 与两个作业双门控），分支提交零作业；
//   ② 发布说明走 scripts/release-notes.mjs 的 GitLab 形态（不列产物表、对比链接用 /-/compare/）；
//   ③ Release 走 REST API 脚本而不是 release: 关键字（该关键字要外网取 release-cli/glab，且只用
//      CI_SERVER_URL 访问 API，作业容器里未必可达）；
//   ④ API 根地址从作业里真实的 git remote 推导、鉴权用 CI_JOB_TOKEN，建/改两条路径都覆盖。
const { default: fs } = await import('node:fs');
const { default: path } = await import('node:path');
const { ok, finish } = await import('./harness.mjs');
const { renderReleaseNotes } = await import('../scripts/release-notes.mjs');
const { apiRootFromRemote, releaseUrl, releasePayload, upsertRelease } = await import('../scripts/gitlab-release.mjs');

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const ci = fs.readFileSync(path.join(ROOT, '.gitlab-ci.yml'), 'utf8');
const script = fs.readFileSync(path.join(ROOT, 'scripts/gitlab-release.mjs'), 'utf8');

// ── ① 流水线形状：只在发布 tag 上跑 ────────────────────────────────────
{
  ok(/workflow:[\s\S]*?\$CI_COMMIT_TAG =~ \/\^beta-build-\\d\+\$\//.test(ci), '① workflow 只放行 beta-build-<N> tag');
  ok(/workflow:[\s\S]*?- when: never/.test(ci), '① 其余来源一律不建流水线');
  ok(!/CI_COMMIT_BRANCH == \$CI_DEFAULT_BRANCH/.test(ci), '① 不再按默认分支部署 Pages');
  ok(!/CI_COMMIT_BRANCH/.test(ci), '① 全文不再有任何分支门控');
  const rules = ci.match(/- if: \$CI_COMMIT_TAG =~ \/\^beta-build-\\d\+\$\//g) || [];
  ok(rules.length >= 3, '① workflow 之外 release / pages 各自再门控一次（至少 3 处）');
  ok(/^pages:/m.test(ci) && /^\s+pages: true\s*$/m.test(ci), '① pages 作业与 pages: true 声明保留');
  ok(/^\s+- mv dist public\s*$/m.test(ci), '① 产物仍改名到 public/');
  ok(/^\s+- npm ci\s*$/m.test(ci) && /^\s+- npm run build\s*$/m.test(ci), '① Pages 仍走 npm ci + build');
  ok(!/release:\s*\n\s+tag_name:/.test(ci), '① 不用 release: 关键字（外网取 release-cli，且 API 地址在容器内未必可达）');
  ok(!/localhost|127\.0\.0\.1|docker|rhel|wsl/.test(ci), '① 流水线文件不含任何本地环境标记');
}

// ── ② release 作业的步骤顺序与接线 ─────────────────────────────────────
{
  const job = ci.slice(ci.indexOf('\nrelease:\n'));
  ok(/GIT_DEPTH: 0/.test(job), '② release 取全量历史（生成说明要读区间提交）');
  ok(/apk add --no-cache git/.test(job), '② 镜像里没有 git，显式安装');
  ok(/ALPINE_MIRROR/.test(job) && /sed -i "s\|dl-cdn\.alpinelinux\.org/.test(job), '② apk 走镜像源');
  ok(/BUILD=\$actual/.test(job) && /exit 1/.test(job), '② 版本常量与 tag 不一致时直接失败');
  ok(/scripts\/release-notes\.mjs[\s\S]*--platform gitlab/.test(job), '② 用 GitLab 形态生成说明');
  ok(/--repo-url "\$CI_PROJECT_URL"/.test(job), '② 对比链接用 CI_PROJECT_URL（不写死仓库地址）');
  ok(/scripts\/gitlab-release\.mjs[\s\S]*--notes-file RELEASE_NOTES\.md/.test(job), '② 用 API 脚本发布说明');
  ok(/--project-id "\$CI_PROJECT_ID"/.test(job) && /--remote "\$\(git remote get-url origin\)"/.test(job), '② 项目 id 与 remote 都由 CI 注入');
  // stage 顺序：release 必须排在 pages 之前，版本核对失败时站点不被发出去
  const stageLine = ci.match(/^stages: \[(.*)\]$/m);
  ok(!!stageLine && stageLine[1].trim() === 'release, deploy', '② release 阶段在 deploy 之前');
  ok(script.includes('JOB-TOKEN'), '② API 鉴权头是 JOB-TOKEN（CI_JOB_TOKEN 可用）');
}

// ── ③ GitLab 形态的说明文本 ────────────────────────────────────────────
{
  const entries = [
    { sha: 'a1', type: 'feat', scope: 'b64', breaking: false, desc: '交叉面双面绕向', conventional: true },
    { sha: 'a2', type: 'ci', scope: '', breaking: false, desc: 'GitLab 流水线', conventional: true },
  ];
  const md = renderReleaseNotes({
    tag: 'beta-build-64', from: 'beta-build-63', to: 'beta-build-64', entries,
    platform: 'gitlab', repoUrl: 'https://gitlab.example/ns/proj', url: 'https://pages.example/proj/',
  });
  ok(/## Tiderift Beta Build 64/.test(md), '③ 标题口径不变');
  ok(/本批共 2 项改动/.test(md), '③ 条目统计不变');
  ok(!/tiderift-beta-build-64-dist\.tar\.gz/.test(md) && !/SHA256SUMS\.txt/.test(md), '③ 不列构建产物表（GitLab 侧不附产物）');
  ok(/不构建、不附加构建产物/.test(md), '③ 明确说明产物在主仓库 Release');
  ok(/gitlab\.example\/ns\/proj\/-\/compare\/beta-build-63\.\.\.beta-build-64/.test(md), '③ 对比链接走 GitLab 的 /-/compare/');
  ok(/ghcr\.io\/illagercpr\/tiderift-server:beta-build-64/.test(md), '③ Docker 镜像行保留（镜像确实在 GHCR）');
  ok(/pages\.example\/proj\//.test(md), '③ 在线试玩链接照旧');
  // 默认（Github）形态不受影响：产物表还在
  const gh = renderReleaseNotes({ tag: 'beta-build-64', from: 'beta-build-63', entries, repo: 'o/r' });
  ok(/tiderift-beta-build-64-dist\.tar\.gz/.test(gh), '③ 默认平台仍是 GitHub 形态（有产物表）');
  ok(/github\.com\/o\/r\/compare\/beta-build-63\.\.\.beta-build-64/.test(gh), '③ 默认平台对比链接仍是 GitHub');
}

// ── ④ API 根地址推导 ───────────────────────────────────────────────────
{
  ok(apiRootFromRemote('http://ci-token:abc@gitlab/group/proj.git') === 'http://gitlab/api/v4', '④ 带凭据的 clone 地址：去凭据、留协议与主机');
  ok(apiRootFromRemote('https://gitlab.example.com/group/sub/proj.git') === 'https://gitlab.example.com/api/v4', '④ 多级命名空间同样正确');
  ok(apiRootFromRemote('http://gitlab/proj.git') === 'http://gitlab/api/v4', '④ 单级路径正确');
  ok(apiRootFromRemote('git@gitlab:group/proj.git', 'https://fallback/api/v4') === 'https://fallback/api/v4', '④ SSH 地址推不出 API 时退回 CI_API_V4_URL');
  ok(apiRootFromRemote('', 'https://fallback/api/v4/') === 'https://fallback/api/v4', '④ 空 remote 退回 fallback 且去掉尾斜杠');
  ok(apiRootFromRemote('', '') === '', '④ 两者皆空时返回空串（调用方会报错而不是乱发请求）');
}

// ── ⑤ Release URL 与载荷 ───────────────────────────────────────────────
{
  ok(releaseUrl('http://gitlab/api/v4', 11) === 'http://gitlab/api/v4/projects/11/releases', '⑤ 集合地址');
  ok(releaseUrl('http://gitlab/api/v4/', 11, 'beta-build-64') === 'http://gitlab/api/v4/projects/11/releases/beta-build-64', '⑤ 单条地址（去掉尾斜杠）');
  ok(releaseUrl('http://gitlab/api/v4', 'ns/proj', 'v1') === 'http://gitlab/api/v4/projects/ns%2Fproj/releases/v1', '⑤ 项目标识做 URL 编码');
  const payload = releasePayload({ tag: 'beta-build-64', notes: '## x\n- y' });
  ok(payload.tag_name === 'beta-build-64', '⑤ tag_name 必填');
  ok(payload.name === 'Tiderift Beta Build 64', '⑤ 标题与说明标题同源（tagLabel）');
  ok(payload.description === '## x\n- y', '⑤ 说明原样作为 description');
  ok(releasePayload({ tag: 'other', notes: 'n', name: '自定义' }).name === '自定义', '⑤ 允许覆盖标题');
}

// ── ⑥ 建/改两条路径 + 鉴权头 ───────────────────────────────────────────
{
  const calls = [];
  const mk = (status, body) => ({
    status, ok: status >= 200 && status < 300,
    text: async () => JSON.stringify(body),
    json: async () => body,
  });
  const fake = (queue) => async (url, init) => { calls.push({ url, init }); return queue.shift(); };

  const created = await upsertRelease({
    api: 'http://gitlab/api/v4', projectId: 11, tag: 'beta-build-64', notes: 'notes', token: 'jobtok',
    fetchImpl: fake([mk(404, { message: '404 Not Found' }), mk(201, { name: 'Tiderift Beta Build 64', tag_name: 'beta-build-64' })]),
  });
  ok(created.action === 'created', '⑥ 不存在时走新建');
  ok(calls[0].init.method === 'GET' && calls[1].init.method === 'POST', '⑥ 先查后建（GET → POST）');
  ok(calls[0].init.headers['JOB-TOKEN'] === 'jobtok', '⑥ 鉴权头带 JOB-TOKEN');
  ok(calls[1].url === 'http://gitlab/api/v4/projects/11/releases', '⑥ 新建打到集合地址');
  ok(JSON.parse(calls[1].init.body).tag_name === 'beta-build-64', '⑥ 新建载荷带 tag_name');

  calls.length = 0;
  const updated = await upsertRelease({
    api: 'http://gitlab/api/v4', projectId: 11, tag: 'beta-build-64', notes: 'notes2', token: 'jobtok',
    fetchImpl: fake([mk(200, { tag_name: 'beta-build-64' }), mk(200, { name: 'Tiderift Beta Build 64', tag_name: 'beta-build-64' })]),
  });
  ok(updated.action === 'updated', '⑥ 已存在时走更新');
  ok(calls[1].init.method === 'PUT' && calls[1].url === 'http://gitlab/api/v4/projects/11/releases/beta-build-64', '⑥ 更新打到单条地址');
  ok(JSON.parse(calls[1].init.body).description === 'notes2', '⑥ 更新会覆盖说明');

  let threw = '';
  try {
    await upsertRelease({
      api: 'http://gitlab/api/v4', projectId: 11, tag: 't', notes: 'n', token: 'jobtok',
      fetchImpl: fake([mk(403, { message: '403 Forbidden' })]),
    });
  } catch (e) { threw = String(e.message || e); }
  ok(/403/.test(threw), '⑥ 查询被拒（403）时报错而不是静默新建');

  let threw2 = '';
  try {
    await upsertRelease({ api: '', projectId: 11, tag: 't', notes: 'n', token: 'jobtok', fetchImpl: fake([]) });
  } catch (e) { threw2 = String(e.message || e); }
  ok(/API 根地址/.test(threw2), '⑥ 缺 API 根地址时明确报错');

  let threw3 = '';
  try {
    await upsertRelease({ api: 'http://gitlab/api/v4', projectId: 11, tag: 't', notes: 'n', token: '', fetchImpl: fake([]) });
  } catch (e) { threw3 = String(e.message || e); }
  ok(/JOB-TOKEN/.test(threw3), '⑥ 缺 token 时明确报错（不会发匿名请求）');
}
});

// ── server-transport-hardening (Build 65 R2) ─────────────────────────────
await isolated(async () => {
  const { ok } = await import('./harness.mjs');
  const { MSG, C2S_TYPES } = await import('../server/protocol.js');
  const { tierOf, createConnectionLimiters, RATE_LIMIT_EXEMPT } = await import('../server/ratelimit.js');
  const { sanitizeRateLimits } = await import('../server/config.js');
  const { Room, DROP_LIMIT, CONTAINER_LIMIT, TEAM_ROOM_LIMIT } = await import('../server/room.js');

  const exempt = new Set(RATE_LIMIT_EXEMPT);
  const limiters = createConnectionLimiters({ rateLimits: {} });
  const bad = [];
  for (const t of C2S_TYPES) {
    const tier = tierOf(t, MSG);
    if (tier === null) {
      if (!exempt.has(t)) bad.push(t + ':null');
    } else if (!limiters[tier] || typeof limiters[tier].allow !== 'function') {
      bad.push(t + ':' + tier);
    }
  }
  ok(C2S_TYPES.length > 0 && C2S_TYPES.every((t) => typeof t === 'string'), 'C2S_TYPES 是字符串数组');
  ok(bad.length === 0, '所有 C2S 协议消息都归类到限速档或显式豁免' + (bad.length ? ' / ' + bad.join(',') : ''));
  ok(tierOf('totally_unknown', MSG) === 'misc', '未归类/未知消息落入 misc 兜底档');
  ok(tierOf(MSG.PING, MSG) === null && tierOf(MSG.PONG, MSG) === null &&
    tierOf(MSG.HELLO, MSG) === null && tierOf(MSG.WORLD_READY, MSG) === null, '握手/心跳/恢复握手显式豁免');
  ok(tierOf(MSG.CONTAINER_SET, MSG) === 'misc' && tierOf(MSG.FURNACE_SET, MSG) === 'misc' &&
    tierOf(MSG.DROP_SPAWN, MSG) === 'misc', '容器/熔炉/掉落等原先漏网消息归入 misc');
  const defaults = sanitizeRateLimits(null);
  ok(defaults.misc === 300, '默认配置收录 misc 300');
  const fresh = createConnectionLimiters({ rateLimits: {} });
  let allowed = 0;
  const now = Date.now();
  for (let i = 0; i < 310; i++) if (fresh.misc.allow(now)) allowed++;
  ok(allowed === 300, 'misc 兜底额度 300 次/分钟（config 未收录也生效）');

  const origLog = console.log;
  const room = new Room('r2-drops', null, { dropTtlMs: 300000 });
  const fakePlayer = { id: 1, name: 'A', ws: { readyState: 1, send() {} }, dim: 'overworld' };
  console.log = () => {};
  try {
    for (let i = 0; i < DROP_LIMIT + 5; i++) {
      room.onDropSpawn(fakePlayer, { x: 1, y: 64, z: 1, name: 'stone', count: 1 });
    }
  } finally { console.log = origLog; }
  ok(room.drops.size === DROP_LIMIT, `drop_spawn 在房间掉落账本上限 ${DROP_LIMIT} 处封顶（实测 ${room.drops.size}）`);
  const extraId = room.nextDropId++;
  ok(room._addDrop(extraId, { x: 0, y: 64, z: 0, name: 'coal', count: 1, dim: 'overworld', spawnedAt: Date.now() }, true) === true &&
    room.drops.size === DROP_LIMIT, '服务器散落驱逐最旧一枚并保持上限（不吞新产物）');

  const cRoom = new Room('r2-containers', null, {});
  let denies = 0;
  const cPlayer = { id: 2, name: 'B', ws: { readyState: 1, send(payload) { if (String(payload).includes('container_deny')) denies++; } }, dim: 'overworld' };
  const empty = new Array(27).fill(null);
  for (let i = 0; i < CONTAINER_LIMIT + 3; i++) cRoom.onContainerSet(cPlayer, { x: i, y: 64, z: 0, items: empty });
  ok(cRoom._containerTotal() === CONTAINER_LIMIT, `容器账本跨维度合计封顶 ${CONTAINER_LIMIT}`);
  ok(denies === 3, `超出上限的容器写入被拒并回 container_deny（实测 ${denies}）`);

  const tRoom = new Room('r2-teams', null, {});
  console.log = () => {};
  try {
    for (let i = 0; i < TEAM_ROOM_LIMIT + 2; i++) {
      tRoom.onTeamJoin({ id: 100 + i, name: 'P' + i, ws: { readyState: 0 }, dim: 'overworld' }, { team: 't' + i });
    }
  } finally { console.log = origLog; }
  ok(tRoom.teams.size === TEAM_ROOM_LIMIT, `房间队伍总数封顶 ${TEAM_ROOM_LIMIT}`);
});

// ── auth-and-state-authority (Build 65 R3) ───────────────────────────────
await isolated(async () => {
  const { ok } = await import('./harness.mjs');
  const { Room } = await import('../server/room.js');
  const { applyExpiredSelfService, EXPIRED_RENEW_MAX_SECONDS } = await import('../server/config.js');

  const now = Math.floor(Date.now() / 1000);
  const cur = {
    adminAccounts: [
      { token: 'd', label: 'default', expires: now - 60, role: 'op' },
      { token: 'v', label: 'v', expires: now - 60, role: 'viewer' },
    ],
    adminToken: 'd', adminTokenExpires: now - 60,
  };
  const accD = cur.adminAccounts[0];
  const accV = cur.adminAccounts[1];
  let r = applyExpiredSelfService(cur, { adminTokenExpires: now + 600 }, accD);
  ok(r.ok && r.action === 'renew' && r.config.adminAccounts[0].expires === now + 600 &&
    r.config.adminAccounts[1].expires === now - 60, 'default 过期账号可续期自身且不改其他账号');
  r = applyExpiredSelfService(cur, { adminTokenExpires: now + EXPIRED_RENEW_MAX_SECONDS + 1 }, accD);
  ok(!r.ok, 'default 续期超过 24h 上限被拒');
  r = applyExpiredSelfService(cur, { adminTokenExpires: 0 }, accD);
  ok(!r.ok, 'default 过期时不能续成永不过期');
  r = applyExpiredSelfService(cur, { adminToken: '', adminTokenExpires: 0 }, accD);
  ok(r.ok && r.action === 'revoke' && r.config.adminAccounts.length === 1 &&
    r.config.adminAccounts[0].token === 'v', 'default 过期可注销自身（保留其他账号）');
  r = applyExpiredSelfService(cur, { adminToken: 'new-default', adminTokenExpires: now + 600 }, accD);
  ok(r.ok && r.config.adminAccounts[0].token === 'new-default' && r.config.adminToken === 'new-default',
    'default 过期可在上限内换口令并续期自身');
  r = applyExpiredSelfService(cur, { adminToken: 'hijack', adminTokenExpires: now + 600 }, accV);
  ok(!r.ok, '非 default 过期账号不能借 adminToken 改 default 账号');
  r = applyExpiredSelfService(cur, { adminAccounts: [
    { ...accD, expires: now + 600 },
    { ...accV, role: 'op', expires: now + 600 },
  ] }, accV);
  ok(!r.ok, '过期账号不能借 adminAccounts 提权');
  r = applyExpiredSelfService(cur, { adminToken: 'hijack', adminTokenExpires: now + 600 }, { token: 'missing', label: 'default' });
  ok(!r.ok, '不存在的账号不可自助续期');

  const room = new Room('r3-state', null, {});
  room.hostId = 1;
  const host = { id: 1, name: 'Host', dim: 'overworld', ws: { readyState: 0 }, pos: { x: 0, y: 64, z: 0 } };
  const guest = { id: 2, name: 'Guest', dim: 'aether', ws: { readyState: 0 }, pos: { x: 0, y: 64, z: 0 } };
  room.players.set(1, host);
  room.players.set(2, guest);
  room.onAetherState(guest, { dusk: true });
  ok(room.aetherDusk === false, '非 op 不能触发天域复潮');
  room.onAetherState(host, { dusk: true });
  ok(room.aetherDusk === false, 'host 不在天域时不能触发复潮');
  host.dim = 'aether';
  room.onAetherState(host, { dusk: true });
  ok(room.aetherDusk === true, 'host 在天域可触发复潮');
  room.onFinaleState(guest, { offered: true, x: 1, y: 2, z: 3 });
  ok(room.finaleOffered === false, '非 op 不能推进终局');
  room.onFinaleState(host, { offered: true, x: 1.5, y: 2, z: 3 });
  ok(room.finaleOffered === false, '候潮坐标须为合法整数');
  room.onFinaleState(host, { offered: true, x: 1, y: 2, z: 3 });
  ok(room.finaleOffered === true && room.finalePos?.x === 1, 'host 在天域可献证候潮');
  host.dim = 'overworld';
  room.onFinaleState(host, { done: true });
  ok(room.finaleDone === false, '不在末地不能听潮');
  host.dim = 'end';
  room.onFinaleState(host, { done: true });
  ok(room.finaleDone === true, 'host 在末地且已候潮可完成听潮');
});

// ── client-network-boundary (Build 65 R5) ────────────────────────────────
await isolated(async () => {
  const { readFileSync } = await import('node:fs');
  const { ok } = await import('./harness.mjs');
  const { World } = await import('../src/core/World.js');
  const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
  await import('../src/blocks/BlockDefs.js');
  const { NetworkManager } = await import('../src/net/NetworkManager.js');
  const { parseServerMessage, isNetBlockPos, isValidNetBlockId, NET_COORD_LIMIT } =
    await import('../src/net/netMessage.js');
  const { MSG } = await import('../server/protocol.js');

  const stoneId = BlockRegistry.getId('stone');
  const planksId = BlockRegistry.getId('oak_planks');

  // ① 边界校验纯函数
  ok(isNetBlockPos(0, 64, 0) && isNetBlockPos(-NET_COORD_LIMIT, 0, NET_COORD_LIMIT),
    '合法整数坐标（含边界 ±30000000 与 y=0/255）通过');
  ok(!isNetBlockPos(NaN, 64, 0) && !isNetBlockPos(0, 64, Infinity) && !isNetBlockPos(1.5, 64, 0) &&
    !isNetBlockPos(0, -1, 0) && !isNetBlockPos(0, 256, 0) && !isNetBlockPos(NET_COORD_LIMIT + 1, 64, 0) &&
    !isNetBlockPos('0', 64, 0),
    'NaN/Infinity/小数/越界/字符串坐标一律拒绝');
  ok(isValidNetBlockId(0) && isValidNetBlockId(255) && !isValidNetBlockId(-1) &&
    !isValidNetBlockId(256) && !isValidNetBlockId(1.5) && !isValidNetBlockId('1'),
    '方块 ID 只接受 0..255 整数');
  ok(parseServerMessage(JSON.stringify({ t: 'block_change', x: 1, y: 2, z: 3, id: stoneId }))?.t === 'block_change',
    '合法消息解析保持原样');

  // ② World.setBlock 入口守卫
  const w = new World(20261217);
  w.generator = { seed: 20261217, biomeScale: null, generateChunk() {} };
  ok(w.setBlock(NaN, 64, 0, stoneId) === false && w.setBlock(0, 64, Infinity, stoneId) === false &&
    w.setBlock(0.5, 64, 0, stoneId) === false && w.setBlock(0, 64, 0, 999) === false &&
    w.setBlock(0, 256, 0, stoneId) === false && w.setBlock(NET_COORD_LIMIT + 1, 64, 0, stoneId) === false,
    'World.setBlock 拒绝 NaN/小数/越界坐标与非法 ID');
  ok(w.chunks.size === 0 && w.modifiedBlocks.size === 0,
    '非法写入不会建出 NaN 区块或污染账本');
  ok(w.setBlock(0, 64, 0, stoneId) === true && w.getBlock(0, 64, 0) === stoneId,
    '合法写入仍正常落区块与账本');

  // ③ 网络 BLOCK_CHANGE / BLOCK_CHANGE_BATCH 校验（未就绪缓存也只留合法项）
  const game = { world: w, redstone: null, chestScreen: null, tnt: null };
  const net = new NetworkManager(game);
  net._ready = false;
  net._handle({ t: MSG.BLOCK_CHANGE, x: NaN, y: 64, z: 0, id: stoneId });
  net._handle({ t: MSG.BLOCK_CHANGE, x: 0, y: 64, z: 0, id: 999 });
  net._handle({ t: MSG.BLOCK_CHANGE, x: 1.5, y: 64, z: 0, id: stoneId });
  net._handle({ t: MSG.BLOCK_CHANGE, x: 1, y: 64, z: 1, id: stoneId });
  ok(net._pendingBlocks.length === 1 && net._pendingBlocks[0].x === 1,
    '单条 block_change 只缓存合法坐标/ID');
  net._handle({ t: MSG.BLOCK_CHANGE_BATCH, list: [
    [2, 64, 2, planksId], [2.5, 64, 2, planksId], [3, 64, 2, 999], ['4', 64, 2, stoneId], [5, 64, 2, stoneId],
  ] });
  ok(net._pendingBlocks.length === 3, '批量 block_change 逐项丢弃非法项，合法项保留');
  net.onWorldStarted();
  ok(w.modifiedBlocks.get('1,64,1') === stoneId && w.modifiedBlocks.get('2,64,2') === planksId &&
    w.modifiedBlocks.get('5,64,2') === stoneId && !w.modifiedBlocks.has('3,64,2') && !w.modifiedBlocks.has('4,64,2'),
    '世界就绪后只落地合法方块修改');
  const chunksBefore = w.chunks.size;
  net.applyRemoteBlock(NaN, 64, 0, stoneId);
  net.applyRemoteBlock(0, 64, 0, 999);
  net.applyRemoteBlock(0, 64, 0, stoneId);
  ok(w.chunks.size === chunksBefore && w.modifiedBlocks.get('1,64,1') === stoneId,
    'applyRemoteBlock 非法参数不建新区块/不改账本');

  // ④ 容器 / 熔炉任意坐标不建账本
  net._applyContainer({ x: NaN, y: 64, z: 0, items: new Array(27).fill(null) });
  net._applyContainer({ x: 0, y: -1, z: 0, items: new Array(27).fill(null) });
  ok(w.containers.size === 0, '非法坐标的 container 消息不建容器账本');
  net._applyContainer({ x: 2, y: 64, z: 3, items: new Array(27).fill(null) });
  ok(w.getContainer(2, 64, 3)?.length === 27, '合法坐标的 container 消息正常落地');
  net._applyFurnace({ x: 2, y: NaN, z: 3, input: null, fuel: null, output: null });
  net._applyFurnace({ x: 2, y: 64.5, z: 3, input: null, fuel: null, output: null });
  ok(w.furnaces.size === 0, '非法坐标的 furnace 消息不建熔炉账本');
  net._applyFurnace({ x: 2, y: 64, z: 3, input: null, fuel: null, output: null, burnTime: 0, burnMax: 0, cookTime: 0 });
  ok(w.furnaces.has('2,64,3'), '合法坐标的 furnace 消息正常落地');

  // ⑤ on/off 多监听 + connect/close 清空 pending
  const handlers = new NetworkManager({});
  const fired = [];
  const h1 = () => fired.push('a');
  const h2 = () => fired.push('b');
  handlers.on('evt', h1);
  handlers.on('evt', h2);
  handlers._emit('evt', null);
  ok(fired.join('') === 'ab', 'on 同类型多监听全部触发（不再单 handler 覆盖）');
  handlers.off('evt', h1);
  handlers._emit('evt', null);
  ok(fired.join('') === 'abb', 'off(type, fn) 只移除指定监听');
  handlers.off('evt');
  handlers._emit('evt', null);
  ok(fired.join('') === 'abb', 'off(type) 清空该类型全部监听');

  class FakeSocket {
    constructor(url) { this.url = url; this.readyState = 0; this.closed = false; }
    close() { this.closed = true; }
    send() {}
  }
  globalThis.WebSocket = FakeSocket;
  const gameStub = { finaleInfo: null };
  const conn = new NetworkManager(gameStub);
  conn._pendingProfile = { position: { x: 1 } };
  conn._pendingJournalMarkers = [{ id: 'x' }];
  conn._pendingJournalAdds = [{ id: 'x' }];
  conn._pendingWaymarks = { '1,2': { stage: 1 } };
  conn._pendingRaces = { tracks: [], records: [] };
  conn._pendingBlueprints = [{}];
  conn._pendingRuins = { 'overworld:1:2': {} };
  conn._pendingBlocks = [{ x: 1, y: 64, z: 1, id: stoneId }];
  conn._pendingContainers = [{ x: 1, y: 64, z: 1, items: [] }];
  conn._pendingDrops = [{ type: 'spawn', msg: {} }];
  conn._pendingMobs = [{ id: 1 }];
  conn._pendingPlayers = [{ id: 2 }];
  conn._pendingOpen = [{ type: 'x', data: {} }];
  conn.connect('ws://example.invalid', 'Me');
  ok(conn._pendingProfile === null && conn._pendingJournalMarkers === null &&
    conn._pendingJournalAdds.length === 0 && conn._pendingWaymarks === null &&
    conn._pendingRaces === null && conn._pendingBlueprints === null && conn._pendingRuins === null &&
    conn._pendingBlocks.length === 0 && conn._pendingContainers.length === 0 &&
    conn._pendingDrops.length === 0 && conn._pendingMobs.length === 0 &&
    conn._pendingPlayers.length === 0 && conn._pendingOpen.length === 0,
    'connect() 清空上一连接的 pending 缓存与共享账本队列');
  conn._pendingBlocks.push({ x: 1, y: 64, z: 1, id: stoneId });
  conn._pendingProfile = { position: { x: 2 } };
  conn.close();
  ok(conn._pendingBlocks.length === 0 && conn._pendingProfile === null && conn._pendingRaces === null,
    'close() 同时清空 pending 缓存');

  // ⑥ Worker 客户端 dispose：reject 在途请求与后续新请求
  class FakeWorker {
    constructor(url, opts) {
      this.url = String(url); this.opts = opts; this.onmessage = null; this.onerror = null;
      this.terminated = false; this.messages = [];
      FakeWorker.instances.push(this);
    }
    postMessage(msg, transfer) { this.messages.push({ msg, transfer }); }
    terminate() { this.terminated = true; }
  }
  FakeWorker.instances = [];
  globalThis.Worker = FakeWorker;
  const { TerrainWorkerClient } = await import('../src/workers/TerrainWorkerClient.js');
  const { MeshWorkerClient } = await import('../src/workers/MeshWorkerClient.js');
  const tc = new TerrainWorkerClient(1);
  let terrErr = null;
  const tp = tc.generate(0, 0, 1, null, null).catch((e) => { terrErr = e; });
  tc.dispose();
  await tp;
  ok(terrErr instanceof Error && /disposed/.test(terrErr.message),
    'TerrainWorkerClient.dispose reject 在途请求（Promise 不再悬空）');
  ok(FakeWorker.instances.at(-1)?.terminated === true, 'TerrainWorkerClient.dispose 终止 Worker');
  let terrAfter = null;
  await tc.generate(1, 1, 1, null, null).catch((e) => { terrAfter = e; });
  ok(terrAfter instanceof Error, '已销毁的 TerrainWorkerClient 拒绝新请求');
  const mc = new MeshWorkerClient([], 1);
  let meshErr = null;
  const mp = mc.build(0, 0, new Uint8Array(4), new Uint8Array(4), new Uint8Array(4), null, {}, 1)
    .catch((e) => { meshErr = e; });
  mc.dispose();
  await mp;
  ok(meshErr instanceof Error && /disposed/.test(meshErr.message),
    'MeshWorkerClient.dispose reject 在途请求');
  let meshAfter = null;
  await mc.build(0, 0, new Uint8Array(4), new Uint8Array(4), new Uint8Array(4), null, {}, 1)
    .catch((e) => { meshAfter = e; });
  ok(meshAfter instanceof Error, '已销毁的 MeshWorkerClient 拒绝新请求');

  // ⑦ Game.applyDimensionWorld 识别过期 start
  const { Game } = await import('../src/player/Game.js');
  const staleCalls = [];
  const fakeGame = Object.assign(Object.create(Game.prototype), {
    running: true,
    world: { dimension: 'overworld' },
    _dimSwitchJob: null,
    start: async () => false,
    _composeSwitchLoadData: () => ({ gamemode: 'creative', seed: 1, cheatsEnabled: false }),
    _afterPortalArrival: () => staleCalls.push('arrival'),
    chatBox: { add: () => staleCalls.push('chat') },
  });
  const applied = await Game.prototype.applyDimensionWorld.call(
    fakeGame, 'nether', [], [], { x: 1, z: 2, portal: 'nether' });
  ok(applied === false && staleCalls.length === 0,
    'applyDimensionWorld 识别过期 start：不执行到达/建门/聊天');

  // ⑧ main.js 联机启动守卫接线
  const mainSrc = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  ok(mainSrc.includes('const started = await game.start(mode, seed, null, 0, false, true, { biomeScale, extraContent });'),
    'main.js 联机世界启动检查 game.start 返回值');
  ok(/if \(!started \|\| seq !== networkStartSeq\) return false;/.test(mainSrc),
    'main.js 用代次 + start 结果双重门控旧 handler');
  ok((mainSrc.match(/startNetworkWorld\(msg\)/g) || []).length >= 2,
    'world_info 与 restart_world 共用同一启动守卫');
  ok(/Promise\.resolve\(applied\)[\s\S]{0,240}?\.then\([\s\S]{0,240}?\.catch\(/.test(mainSrc),
    'dimension_world 无论是否带 recoveryId 都挂 catch');
});

// ── net-r8-server-hardening ──────────────────────────────────────────────────
await isolated(async () => {
  const { ok } = await import('./harness.mjs');
  const { Room } = await import('../server/room.js');
  const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
  await import('../src/blocks/BlockDefs.js');
  const { HOPPER_FACING_BY_ID, FLOW_HOPPER_LIMIT } = await import('../server/flow.js');
  const { INDUSTRY_BLOCK_LIMIT, NETWORK_MAX_NODES } = await import('../src/content/industry/defs.js');

  const fakeWs = () => ({ readyState: 1, bufferedAmount: 0, sent: [], send(buf) { this.sent.push(JSON.parse(buf)); } });
  const fakePlayer = (id, name) => ({ id, name, dim: 'overworld', ws: fakeWs(), pos: { x: 0, y: 66, z: 0 }, alive: true });
  const roomWith = (name, extras = null) => {
    const room = new Room(name);
    room.seed = 4242;
    room.extraContent = extras;
    const p = fakePlayer(1, 'Tester');
    room.addPlayer(p);
    return { room, p };
  };

  // ① 批量通道必须执行与单条相同的漏斗上限（64）
  {
    const { room, p } = roomWith('r8-batch-hopper');
    const hopperId = [...HOPPER_FACING_BY_ID.keys()][0];
    const list = [];
    for (let i = 0; i < FLOW_HOPPER_LIMIT + 6; i++) list.push([i, 64, 0, hopperId]);
    room.onBlockSetBatch(p, { list });
    ok(room._hopperTotal() === FLOW_HOPPER_LIMIT, `批量写漏斗不超过 ${FLOW_HOPPER_LIMIT} 上限`, room._hopperTotal());
    ok(room.dimBucket(room.dimensionBlocks, 'overworld').size === FLOW_HOPPER_LIMIT, '超限漏斗不进入方块账本');
    ok(p.ws.sent.filter((m) => m.t === 'block_change').length === 6, '被拒的 6 格逐格回滚发起者');
    ok(p.ws.sent.some((m) => m.t === 'chat' && /漏斗已达上限/.test(m.text || '')), '批量超限同样收到上限提示');
  }

  // ② 批量通道必须执行工业方块总数上限（512）
  {
    const { room, p } = roomWith('r8-batch-industry', { schema: 1, industry: true, magic: false });
    const boilerId = BlockRegistry.getId('tide_boiler');
    const list = [];
    // 间距 3 让每台机器各自成网，避免先撞 128 节点单网上限
    for (let i = 0; i < INDUSTRY_BLOCK_LIMIT; i++) list.push([i * 3, 64, 0, boilerId]);
    room.onBlockSetBatch(p, { list });
    ok(room._industryBlockTotal() === INDUSTRY_BLOCK_LIMIT, `批量写入工业方块至 ${INDUSTRY_BLOCK_LIMIT} 上限`, room._industryBlockTotal());
    room.onBlockSetBatch(p, { list: [[6000, 64, 0, boilerId]] });
    ok(room._industryBlockTotal() === INDUSTRY_BLOCK_LIMIT &&
        !room.dimBucket(room.dimensionBlocks, 'overworld').has('6000,64,0'), '第 513 个工业方块经批量通道被拒');
    ok(p.ws.sent.some((m) => m.t === 'chat' && /潮工方块已达上限/.test(m.text || '')), '批量工业超限收到提示');
  }

  // ③ 批量通道必须执行单网络节点上限（128），且只限制同一网络
  {
    const { room, p } = roomWith('r8-batch-network', { schema: 1, industry: true, magic: false });
    const shaftId = BlockRegistry.getId('drive_shaft');
    const list = [];
    for (let i = 0; i < NETWORK_MAX_NODES; i++) list.push([i, 64, 0, shaftId]);
    room.onBlockSetBatch(p, { list });
    ok(room._industryBlockTotal() === NETWORK_MAX_NODES, '批量写入 128 节传动轴全部通过', room._industryBlockTotal());
    room.onBlockSetBatch(p, { list: [[NETWORK_MAX_NODES, 64, 0, shaftId]] });
    const over = `${NETWORK_MAX_NODES},64,0`;
    ok(!room.dimBucket(room.dimensionBlocks, 'overworld').has(over), '第 129 节同网传动轴经批量通道被拒');
    ok(p.ws.sent.some((m) => m.t === 'chat' && /节点/.test(m.text || '')), '批量并网超限收到提示');
    // 另一张独立网络的起点仍然允许（上限按单网络计）
    room.onBlockSetBatch(p, { list: [[0, 64, 50, shaftId]] });
    ok(room.dimBucket(room.dimensionBlocks, 'overworld').has('0,64,50'), '独立新网络不受旧网络满额影响');
  }

  // ④ safeInt/safeNum 只接受 number：JSON null/字符串/布尔不再被 Number() 强转
  {
    const { room, p } = roomWith('r8-numeric-strict');
    p.pos = { x: 1.5, y: 64, z: -2.5, yaw: 0.25, pitch: 0.5 };
    p.health = 17; p.food = 18; p.saturation = 4;
    room.onPlayerState(p, { x: null, y: null, z: null, yaw: null, pitch: null, health: null, food: null, saturation: null });
    ok(p.pos.x === 1.5 && p.pos.y === 64 && p.pos.z === -2.5 && p.pos.yaw === 0.25 && p.pos.pitch === 0.5,
      'player_state 的 null 坐标/朝向回落旧值（不再归 0）');
    room.onPlayerState(p, { x: '12', y: '64', z: '0', yaw: '1', pitch: '0' });
    ok(p.pos.x === 1.5 && p.pos.y === 64 && p.pos.z === -2.5, 'player_state 的字符串坐标被忽略');
    room.onPlayerFull(p, { health: null, food: '5', saturation: true, mode: 'survival' });
    ok(p.health === 17 && p.food === 18 && p.saturation === 4, 'player_full 的非数字数值不会覆盖档案');
  }

  // ⑤ 同房重进：先摘净旧队伍成员资格（不再留幽灵队伍/成员）
  {
    const { room } = roomWith('r8-team-rejoin');
    const a = room.players.get(1);
    const b = fakePlayer(2, 'Buddy');
    const c = fakePlayer(3, 'Other');
    room.addPlayer(b); room.addPlayer(c);
    room.onTeamJoin(a, { team: 'alpha' });
    room.onTeamJoin(b, { team: 'alpha' });
    room.onTeamJoin(c, { team: 'beta' });
    ok(room.teams.size === 2 && room.teams.get('alpha').members.size === 2, '前置：两支队伍各有人在' );
    // 同连接对当前房间重发 join_room：index 先 addPlayer 再 joinRoom
    room.addPlayer(a);
    ok(!room.teams.has('alpha') && a.team === null && b.team === null, '队长重进同房：旧队解散、无幽灵成员');
    ok(room.teams.has('beta') && room.teams.get('beta').members.size === 1, '其他队伍不受影响');
    ok(room.teamsPayload().teams.every((t) => t.members.every((m) => room.players.has(m.id))), '队伍列表不含幽灵成员');
  }
});

finish('net-tooling');
