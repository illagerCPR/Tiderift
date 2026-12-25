// net-lifecycle.mjs -- 联机协议 / 房间生命周期 / 玩家同步回归（需已启动 server/index.mjs）
// 由旧 server/tests/test-*.mjs 合并；每段在 isolated() 沙箱内执行，保留分段断言与原输出。
import { finish, counts } from './test-lib.mjs';
import { isolated } from '../../tests/lib/isolate.mjs';
import { closeTrackedSockets } from './lib/ws-track.mjs';

// ── test-mp：局域网服务器协议端到端验证脚本（阶段 0~3 回归，正式回归套件） ───────────────────────────────────────────────────────────────────────
// test-mp.mjs -- 局域网服务器协议端到端验证脚本（阶段 0~3 回归，正式回归套件）
// 用法：node server/tests/net-lifecycle.mjs  （需已启动 node server/index.mjs）
// 说明：id 从 welcome 动态读取，不依赖绝对 id；房间状态由本脚本自建（先 create_room）
await isolated(async () => {
const __lib = await import('./test-lib.mjs');
const { assert, ok, finish, configure } = __lib;
configure({ style: 'plain' });
const __sectionBase = __lib.counts();
const counts = () => {
  const c = __lib.counts();
  return { total: c.total - __sectionBase.total, passed: c.passed - __sectionBase.passed, failed: c.failed - __sectionBase.failed };
};
try {
const WebSocket = (await import('./lib/ws-track.mjs')).WebSocket;
const { PROTOCOL_VERSION } = await import('../protocol.js');


const URL = 'ws://127.0.0.1:3001/ws';

function connect(name) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(URL);
    ws._queue = [];
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', name, version: PROTOCOL_VERSION })));
    ws.on('message', (d) => ws._queue.push(JSON.parse(d.toString())));
    ws.on('error', reject);
    // 等 welcome 后 resolve，返回 {ws, selfId, queue}
    const timer = setInterval(() => {
      const w = ws._queue.find(m => m.t === 'welcome');
      if (w) {
        clearInterval(timer);
        resolve({ ws, selfId: w.selfId, queue: ws._queue });
      }
    }, 20);
    setTimeout(() => { clearInterval(timer); reject(new Error('timeout waiting welcome')); }, 3000);
  });
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// A 创建房间
const A = await connect('Alice');
assert('A 收到 welcome', !!A);
A.ws.send(JSON.stringify({ t: 'create_room', seed: 12345, mode: 'survival', biomeScale: 'large' }));
await sleep(200);
assert('A 收到 room_created', !!A.queue.find(m => m.t === 'room_created'));
const aWorld = A.queue.find(m => m.t === 'world_info');
assert('A 收到 world_info seed=12345', !!aWorld && aWorld.seed === 12345);
assert('A world_info 带回 biomeScale=large', !!aWorld && aWorld.biomeScale === 'large');

// B 加入
const B = await connect('Bob');
assert('B 收到 welcome', !!B && !!B.queue.find(m => m.t === 'welcome'));
B.ws.send(JSON.stringify({ t: 'join_room' }));
await sleep(250);
const bWorld = B.queue.find(m => m.t === 'world_info');
assert('B 收到 world_info seed=12345', !!bWorld && bWorld.seed === 12345);
assert('B world_info 沿用房间 biomeScale=large（加入者自动跟随）', !!bWorld && bWorld.biomeScale === 'large');
assert('B 收到 A 的 player_join 回放（进房后回放已有玩家）', !!B.queue.find(m => m.t === 'player_join' && m.id === A.selfId));
assert('A 收到 player_join Bob', !!A.queue.find(m => m.t === 'player_join' && m.id === B.selfId && m.name === 'Bob'));

// A 改方块 -> B 收到
A.ws.send(JSON.stringify({ t: 'block_set', x: 10, y: 64, z: 20, id: 1 }));
await sleep(200);
const bBlock = B.queue.find(m => m.t === 'block_change' && m.x === 10 && m.y === 64 && m.z === 20);
assert('B 收到 block_change(10,64,20)->1 by=A', !!bBlock && bBlock.id === 1 && bBlock.by === A.selfId);

// B 断开，C 加入应收到方块账本回放
B.ws.close();
await sleep(150);
const C = await connect('Carol');
C.ws.send(JSON.stringify({ t: 'join_room' }));
await sleep(250);
// S9：账本回放改为 block_change_batch 分块（元素形状 [x,y,z,id]）
const cReplay = C.queue.filter(m => m.t === 'block_change_batch').flatMap(m => m.list || []);
assert('C 加入收到方块账本回放 block_change_batch(10,64,20)->1',
  cReplay.some(([x, y, z, id]) => x === 10 && y === 64 && z === 20 && id === 1));

// C 玩家状态 -> A 收到
C.ws.send(JSON.stringify({ t: 'player_state', x: 5, y: 70, z: 5, yaw: 1.5, pitch: 0.2, onGround: true, flying: false, inWater: false }));
await sleep(200);
assert('A 收到 player_state(C)', !!A.queue.find(m => m.t === 'player_state' && m.id === C.selfId && m.x === 5));

// C 聊天 -> A 收到
C.ws.send(JSON.stringify({ t: 'chat', text: 'hello world' }));
await sleep(200);
const aChat = A.queue.find(m => m.t === 'chat');
assert('A 收到 chat from Carol', !!aChat && aChat.text === 'hello world' && aChat.from === 'Carol');

// 互殴：A 打 C -> C 收到 attack_player 且扣血
A.ws.send(JSON.stringify({ t: 'attack_player', targetId: C.selfId, damage: 5 }));
await sleep(200);
const cAttack = C.queue.find(m => m.t === 'attack_player' && m.targetId === C.selfId);
assert('C 收到 attack_player 5', !!cAttack && cAttack.damage === 5 && cAttack.fromId === A.selfId);

// host 设时间 -> C 收到 time
A.ws.send(JSON.stringify({ t: 'set_time', time: 0.75 }));
await sleep(300);
console.log('[debug] A.queue time:', JSON.stringify(A.queue.filter(m => m.t === 'time')));
console.log('[debug] C.queue time:', JSON.stringify(C.queue.filter(m => m.t === 'time')));
assert('C 收到 time=0.75', !!C.queue.find(m => m.t === 'time' && m.time === 0.75));

// 非 host 设时间应被忽略
const before = C.queue.filter(m => m.t === 'time').length;
C.ws.send(JSON.stringify({ t: 'set_time', time: 0.1 }));
await sleep(200);
const after = C.queue.filter(m => m.t === 'time').length;
assert('非 host set_time 被忽略', before === after);

// --- 阶段 1：掉落物与拾取同步 ---
A.ws.send(JSON.stringify({ t: 'drop_spawn', x: 10, y: 70, z: 10, name: 'stone', count: 1 }));
await sleep(200);
const cDrop = C.queue.find(m => m.t === 'drop_spawn' && m.name === 'stone');
assert('C 收到 drop_spawn stone(含 id)', !!cDrop && cDrop.id > 0 && cDrop.x === 10 && cDrop.count === 1);
const dropId = cDrop.id;

// 无效 id 的 drop_taken 应被忽略（账本无此项，不广播）
C.ws.send(JSON.stringify({ t: 'drop_taken', id: 99999 }));
await sleep(150);
assert('无效 drop_taken 被忽略', !C.queue.some(m => m.t === 'drop_taken'));

// C 拾取 -> A 收到 drop_taken(by=C)
C.ws.send(JSON.stringify({ t: 'drop_taken', id: dropId }));
await sleep(200);
const aTaken = A.queue.filter(m => m.t === 'drop_taken' && m.id === dropId);
assert('A 收到 drop_taken by=C', aTaken.length === 1 && aTaken[0].by === C.selfId);

// 重复取同一 id 不再广播（账本已删除）
C.ws.send(JSON.stringify({ t: 'drop_taken', id: dropId }));
await sleep(150);
assert('重复 drop_taken 不再广播', A.queue.filter(m => m.t === 'drop_taken' && m.id === dropId).length === 1);

// 新掉落 + 新玩家 E 加入应收到掉落物回放
A.ws.send(JSON.stringify({ t: 'drop_spawn', x: 12, y: 70, z: 12, name: 'iron_ingot', count: 2 }));
await sleep(150);
const E = await connect('Eve');
E.ws.send(JSON.stringify({ t: 'join_room' }));
await sleep(250);
const eDrop = E.queue.find(m => m.t === 'drop_spawn' && m.name === 'iron_ingot');
assert('E 加入收到掉落物回放 iron_ingot', !!eDrop && eDrop.count === 2 && eDrop.id > 0);

// --- 阶段 1：玩家离开广播带 name ---
C.ws.close();
await sleep(150);
const leaveMsg = A.queue.filter(m => m.t === 'player_leave').find(m => m.id === C.selfId);
assert('A 收到 player_leave(C) 带 name', !!leaveMsg && leaveMsg.name === 'Carol');

// --- 阶段 2：怪物事件同步（host 生成 / 受击 / 死亡广播） ---
A.ws.send(JSON.stringify({ t: 'mob_spawn', type: 'zombie', x: 20, y: 70, z: 20 }));
await sleep(200);
const eMob = E.queue.find(m => m.t === 'mob_spawn' && m.type === 'zombie');
assert('E 收到 mob_spawn zombie(含 id)', !!eMob && eMob.id > 0 && eMob.x === 20);
const mobId = eMob.id;

E.ws.send(JSON.stringify({ t: 'mob_attack', id: mobId, damage: 5, x: 21, y: 70, z: 21 }));
await sleep(200);
const aAttack = A.queue.find(m => m.t === 'mob_attack' && m.id === mobId);
assert('A 收到 mob_attack 5', !!aAttack && aAttack.damage === 5 && aAttack.fromId === E.selfId);

E.ws.send(JSON.stringify({ t: 'mob_died', id: mobId }));
await sleep(200);
assert('A 收到 mob_died', !!A.queue.find(m => m.t === 'mob_died' && m.id === mobId));

// --- 阶段 2：红石源状态转发 ---
A.ws.send(JSON.stringify({ t: 'redstone_state', x: 30, y: 65, z: 30, on: true }));
await sleep(200);
const eRs = E.queue.find(m => m.t === 'redstone_state' && m.x === 30);
assert('E 收到 redstone_state on', !!eRs && eRs.on === true);

// --- 阶段 3：多房间隔离 + 世界落盘协议 + 服务器命令 ---
// F 创建房间 alpha（seed=555）
const F = await connect('Frank');
F.ws.send(JSON.stringify({ t: 'create_room', seed: 555, mode: 'survival', room: 'alpha' }));
await sleep(250);
const fWorld = F.queue.find(m => m.t === 'world_info');
assert('F 创建房间 alpha seed=555', !!fWorld && fWorld.seed === 555 && fWorld.room === 'alpha');

// G 加入 alpha
const G = await connect('Grace');
G.ws.send(JSON.stringify({ t: 'join_room', room: 'alpha' }));
await sleep(250);
const gWorld = G.queue.find(m => m.t === 'world_info');
assert('G 加入 alpha 收到 seed=555', !!gWorld && gWorld.seed === 555 && gWorld.room === 'alpha');
assert('G world_info biomeScale 回落 small（alpha 建房未带档位）', !!gWorld && (gWorld.biomeScale || 'small') === 'small');

// 重复开房 alpha 换档位：房间群系规模与 seed 同语义，仅首次固定，不得被覆盖
F.ws.send(JSON.stringify({ t: 'create_room', seed: 666, mode: 'survival', room: 'alpha', biomeScale: 'huge' }));
await sleep(250);
const fWorld2 = F.queue.filter(m => m.t === 'world_info').pop();
assert('重复开房 alpha 不改 seed', !!fWorld2 && fWorld2.seed === 555);
assert('重复开房 alpha 不改 biomeScale（仍 small 非 huge）', !!fWorld2 && (fWorld2.biomeScale || 'small') === 'small');
assert('G 收到 alpha 内已有玩家 F 的 player_join 回放', !!G.queue.find(m => m.t === 'player_join' && m.id === F.selfId));
assert('F 收到 G 加入 alpha 的 player_join', !!F.queue.find(m => m.t === 'player_join' && m.id === G.selfId));

// alpha 内改方块 -> G 收到
F.ws.send(JSON.stringify({ t: 'block_set', x: 50, y: 64, z: 50, id: 3 }));
await sleep(200);
assert('G 收到 alpha 内 block_change(50,64,50)', !!G.queue.find(m => m.t === 'block_change' && m.x === 50 && m.y === 64 && m.z === 50));

// 房间隔离：默认房间的 E 收不到 alpha 的方块改动；G 收不到默认房间的方块回放
assert('默认房间 E 未收到 alpha 方块改动',
  !E.queue.some(m => m.t === 'block_change' && m.x === 50) &&
  !E.queue.some(m => m.t === 'block_change_batch' && (m.list || []).some(it => it[0] === 50)));
assert('G 未收到默认房间方块(10,64,20)回放',
  !G.queue.some(m => (m.t === 'block_change' && m.x === 10 && m.y === 64 && m.z === 20) ||
    (m.t === 'block_change_batch' && (m.list || []).some(it => it[0] === 10 && it[1] === 64 && it[2] === 20))));

// 加入不存在房间 beta -> 自动创建，首个加入者成为 host
const H = await connect('Harry');
H.ws.send(JSON.stringify({ t: 'join_room', room: 'beta' }));
await sleep(250);
const hWorld = H.queue.find(m => m.t === 'world_info');
assert('H 加入 beta 自动创建且成为 host', !!hWorld && Number.isInteger(hWorld.seed) && hWorld.hostId === H.selfId);

// 服务器命令 /seed 与 /rooms（从 F 发起，F 在 alpha）
F.ws.send(JSON.stringify({ t: 'chat', text: '/seed' }));
await sleep(200);
const seedReply = F.queue.find(m => m.t === 'chat' && m.fromId === 0 && m.text.includes('seed=555'));
assert('F 收到 /seed 回复(seed=555)', !!seedReply);
F.ws.send(JSON.stringify({ t: 'chat', text: '/rooms' }));
await sleep(200);
assert('F 收到 /rooms 回复(含 alpha)', !!F.queue.find(m => m.t === 'chat' && m.fromId === 0 && m.text.includes('alpha')));

// B38 L1：延迟透传——A 自报 player_state.rtt，同房间的 J 收到；更晚加入者还要能从 player_join 回放里拿到
const J = await connect('Jack');
J.ws.send(JSON.stringify({ t: 'join_room' }));
await sleep(250);
J.queue.length = 0; // 只看自己发 rtt 之后到达的包（进房回放里的旧状态不应参与断言）
A.ws.send(JSON.stringify({ t: 'player_state', x: 1, y: 64, z: 2, yaw: 0, pitch: 0, rtt: 137 }));
await sleep(200);
const jState = J.queue.filter(m => m.t === 'player_state' && m.id === A.selfId).pop();
assert('B38 L1：player_state 透传 rtt', !!jState && jState.rtt === 137);
const I = await connect('Iris');
I.ws.send(JSON.stringify({ t: 'join_room' }));
await sleep(250);
const iJoin = I.queue.find(m => m.t === 'player_join' && m.id === A.selfId);
assert('B38 L1：player_join 回放带 rtt', !!iJoin && iJoin.rtt === 137);
I.ws.close(); J.ws.close();

// 断开
A.ws.close(); E.ws.close(); F.ws.close(); G.ws.close(); H.ws.close();
await sleep(100);

const { total, passed } = counts();
console.log(`---\n${passed}/${total} PASS`);

} catch (err) {
  assert('[test-mp] 段内未捕获异常', false, (err && err.stack) || String(err));
} finally {
  await closeTrackedSockets();
}
});

// ── test-reconnect：B32-3/4 服务端黑盒：重连维度恢复握手与恢复前消息门控 ────────────────────────────────────────────────────────────────
// test-reconnect.mjs -- B32-3/4 服务端黑盒：重连维度恢复握手与恢复前消息门控
await isolated(async () => {
const __lib = await import('./test-lib.mjs');
const { assert, ok, finish, configure } = __lib;
configure({ style: 'plain' });
const __sectionBase = __lib.counts();
const counts = () => {
  const c = __lib.counts();
  return { total: c.total - __sectionBase.total, passed: c.passed - __sectionBase.passed, failed: c.failed - __sectionBase.failed };
};
try {
const WebSocket = (await import('./lib/ws-track.mjs')).WebSocket;
const { PROTOCOL_VERSION } = await import('../protocol.js');


const URL = 'ws://127.0.0.1:3001/ws';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const ROOM = 'resume-' + Date.now();

function connect(name) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(URL);
    const queue = [];
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', name, version: PROTOCOL_VERSION })));
    ws.on('message', (raw) => queue.push(JSON.parse(raw.toString())));
    ws.on('error', reject);
    const timer = setInterval(() => {
      const welcome = queue.find((msg) => msg.t === 'welcome');
      if (welcome) { clearInterval(timer); resolve({ ws, queue, selfId: welcome.selfId }); }
    }, 10);
    setTimeout(() => { clearInterval(timer); reject(new Error('等待 welcome 超时')); }, 3000);
  });
}

async function waitFor(client, predicate, timeout = 2500) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    const hit = client.queue.find(predicate);
    if (hit) return hit;
    await sleep(10);
  }
  return null;
}

async function waitClosed(client, timeout = 1000) {
  if (client.ws.readyState >= 2) return true;
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), timeout);
    client.ws.once('close', () => { clearTimeout(timer); resolve(true); });
  });
}

const send = (client, t, fields = {}) => client.ws.send(JSON.stringify({ t, ...fields }));
const sockets = [];
const A = await connect('ResumeA');
sockets.push(A);
send(A, 'create_room', { room: ROOM, seed: 7331, mode: 'survival' });
await waitFor(A, (msg) => msg.t === 'world_info');
send(A, 'switch_dimension', { dim: 'nether' });
await waitFor(A, (msg) => msg.t === 'dimension_world' && msg.dim === 'nether');
send(A, 'block_set', { x: 31, y: 68, z: -7, id: 4 });
send(A, 'container_set', { x: 32, y: 68, z: -7, items: new Array(27).fill(null) });
send(A, 'drop_spawn', { x: 33, y: 68, z: -7, name: 'stone', count: 2 });
send(A, 'profile_save', { profile: {
  inventory: { slots: [], armor: [] }, position: { x: 40, y: 71, z: -9 }, dim: 'nether',
  health: 18, food: 17, saturation: 4, xp: 3, xpLevel: 2,
} });
await waitFor(A, (msg) => msg.t === 'drop_spawn' && msg.name === 'stone');

const observer = await connect('ResumeObserver');
sockets.push(observer);
send(observer, 'join_room', { room: ROOM });
await waitFor(observer, (msg) => msg.t === 'world_info');
send(observer, 'switch_dimension', { dim: 'nether' });
await waitFor(observer, (msg) => msg.t === 'dimension_world' && msg.dim === 'nether');

A.ws.close();
await waitFor(observer, (msg) => msg.t === 'player_leave' && msg.id === A.selfId);
const A2 = await connect('ResumeA');
sockets.push(A2);
const recoveryId = 'resume-test-' + Date.now().toString(36);
send(A2, 'join_room', { room: ROOM, recoveryId, resumeDim: 'nether',
  resumePos: { x: 41, y: 72, z: -10, yaw: 1.25, pitch: -0.2 } });
const worldInfo = await waitFor(A2, (msg) => msg.t === 'world_info' && msg.recoveryId === recoveryId);
const snapshot = await waitFor(A2, (msg) => msg.t === 'dimension_world' && msg.recoveryId === recoveryId);
assert('重连 WORLD_INFO 确认恢复目标维度与会话代次',
  !!worldInfo && worldInfo.dim === 'nether' && worldInfo.recoveryId === recoveryId);
assert('下界恢复快照包含下界账本且同维早退不吞回执',
  !!snapshot && snapshot.dim === 'nether' && snapshot.blocks.some((b) => b.x === 31 && b.y === 68 && b.z === -7 && b.id === 4));
assert('恢复快照同时包含该维度容器账本',
  !!snapshot && snapshot.containers.some((c) => c.x === 32 && c.y === 68 && c.z === -7));
assert('重连回放下界掉落物与玩家档案',
  !!await waitFor(A2, (msg) => msg.t === 'drop_spawn' && msg.d === 'nether' && msg.name === 'stone') &&
  !!await waitFor(A2, (msg) => msg.t === 'player_profile' && msg.profile.dim === 'nether'));
const joined = await waitFor(observer, (msg) => msg.t === 'player_join' && msg.id === A2.selfId);
assert('其他玩家看到重连者位于正确维度和断线位置',
  !!joined && joined.dim === 'nether' && joined.pos.x === 41 && joined.pos.y === 72 && joined.pos.z === -10);

const observerChanges = () => observer.queue.filter((msg) => msg.t === 'block_change' && msg.by === A2.selfId);
send(A2, 'block_set', { x: 34, y: 68, z: -7, id: 5 });
send(A2, 'world_ready', { recoveryId: 'stale-recovery', dim: 'nether' });
await sleep(100);
assert('确认前方块写入与过期令牌均被拒绝', observerChanges().length === 0 &&
  !A2.queue.some((msg) => msg.t === 'world_resumed'));
send(A2, 'world_ready', { recoveryId, dim: 'nether' });
const resumed = await waitFor(A2, (msg) => msg.t === 'world_resumed' && msg.recoveryId === recoveryId);
assert('服务端只对匹配的维度/代次确认恢复', !!resumed && resumed.dim === 'nether');
send(A2, 'block_set', { x: 35, y: 68, z: -7, id: 6 });
await waitFor(observer, (msg) => msg.t === 'block_change' && msg.by === A2.selfId && msg.x === 35);
assert('恢复确认后方块修改重新进入正确维度广播', observerChanges().some((msg) => msg.x === 35 && msg.d === 'nether'));

send(A2, 'switch_dimension', { dim: 'overworld' });
await waitFor(A2, (msg) => msg.t === 'dimension_world' && msg.dim === 'overworld');
A2.ws.close();
await waitFor(observer, (msg) => msg.t === 'player_leave' && msg.id === A2.selfId);
const A3 = await connect('ResumeA');
sockets.push(A3);
const mainRecoveryId = 'resume-main-' + Date.now().toString(36);
send(A3, 'join_room', { room: ROOM, recoveryId: mainRecoveryId, resumeDim: 'overworld',
  resumePos: { x: 7, y: 70, z: 8, yaw: 0, pitch: 0 } });
const mainSnapshot = await waitFor(A3, (msg) => msg.t === 'dimension_world' && msg.recoveryId === mainRecoveryId);
assert('主世界同维恢复也收到明确账本确认，不被同维早退截断',
  !!mainSnapshot && mainSnapshot.dim === 'overworld' && Array.isArray(mainSnapshot.blocks));
send(A3, 'world_ready', { recoveryId: mainRecoveryId, dim: 'overworld' });
assert('主世界恢复也能完成服务端确认',
  !!await waitFor(A3, (msg) => msg.t === 'world_resumed' && msg.recoveryId === mainRecoveryId));
A3._testDim = 'overworld';

let observerDim = 'nether';
async function switchObserverDimension(dim) {
  if (observerDim === dim) return;
  send(observer, 'switch_dimension', { dim });
  const snapshot = await waitFor(observer, (msg) => msg.t === 'dimension_world' && msg.dim === dim);
  assert(`${dim} 同维观察端收到维度快照`, !!snapshot);
  observerDim = dim;
}

async function disconnectAndRecover(current, dim, label, pos) {
  if (current._testDim !== dim) {
    send(current, 'switch_dimension', { dim });
    assert(`${label} 断线前完成正常换维`,
      !!await waitFor(current, (msg) => msg.t === 'dimension_world' && msg.dim === dim));
    current._testDim = dim;
  }
  current.ws.close();
  await waitFor(observer, (msg) => msg.t === 'player_leave' && msg.id === current.selfId);
  await switchObserverDimension(dim);
  const next = await connect('ResumeA');
  sockets.push(next);
  const id = `resume-${dim}-${Date.now().toString(36)}`;
  send(next, 'join_room', { room: ROOM, recoveryId: id, resumeDim: dim, resumePos: pos });
  const info = await waitFor(next, (msg) => msg.t === 'world_info' && msg.recoveryId === id);
  const world = await waitFor(next, (msg) => msg.t === 'dimension_world' && msg.recoveryId === id);
  assert(`${label} WORLD_INFO 固定恢复维度`, !!info && info.dim === dim);
  assert(`${label} 恢复快照包含目标维度`, !!world && world.dim === dim && Array.isArray(world.blocks));
  const joinedPlayer = await waitFor(observer, (msg) => msg.t === 'player_join' && msg.id === next.selfId);
  assert(`${label} 同维观察端收到恢复玩家与位置`, !!joinedPlayer && joinedPlayer.dim === dim &&
    joinedPlayer.pos.x === pos.x && joinedPlayer.pos.y === pos.y && joinedPlayer.pos.z === pos.z);
  send(next, 'world_ready', { recoveryId: id, dim });
  assert(`${label} 恢复完成握手`, !!await waitFor(next, (msg) => msg.t === 'world_resumed' && msg.recoveryId === id));
  next._testDim = dim;
  return next;
}

// 连续断线，并覆盖全部已实现维度的服务端恢复握手。
const A4 = await disconnectAndRecover(A3, 'overworld', '连续主世界重连',
  { x: 8, y: 70, z: 9, yaw: 0, pitch: 0 });
const A5 = await disconnectAndRecover(A4, 'end', '末地断线重连',
  { x: 12, y: 65, z: -4, yaw: 0.4, pitch: -0.1 });
const A6 = await disconnectAndRecover(A5, 'aether', '天域断线重连',
  { x: -6, y: 140, z: 3, yaw: -0.4, pitch: 0.1 });

// 恢复期间换房必须退出旧恢复代次，并在新房正常解锁；退出则应干净离房。
const targetRoom = `${ROOM}-switch`;
const targetOwner = await connect('ResumeTarget');
sockets.push(targetOwner);
send(targetOwner, 'create_room', { room: targetRoom, seed: 7442, mode: 'survival' });
await waitFor(targetOwner, (msg) => msg.t === 'world_info' && msg.room === targetRoom);
targetOwner.ws.close();
await sleep(80);

const switcher = await connect('ResumeSwitch');
sockets.push(switcher);
const switchRecovery = `resume-switch-${Date.now().toString(36)}`;
send(switcher, 'join_room', { room: ROOM, recoveryId: switchRecovery, resumeDim: 'aether',
  resumePos: { x: 1, y: 140, z: 1, yaw: 0, pitch: 0 } });
await waitFor(switcher, (msg) => msg.t === 'dimension_world' && msg.recoveryId === switchRecovery);
send(switcher, 'chat', { text: `/room ${targetRoom}` });
assert('恢复期间主动换房收到新房间重启消息',
  !!await waitFor(switcher, (msg) => msg.t === 'world_info' && msg.room === targetRoom && msg.restart === true));
send(switcher, 'block_set', { x: 2, y: 70, z: 2, id: 1 });
send(switcher, 'chat', { text: '/seed' });
assert('换房后旧恢复门控已解除',
  !!await waitFor(switcher, (msg) => msg.t === 'chat' && msg.fromId === 0 && msg.text.includes('方块改动1')));

const leaver = await connect('ResumeLeave');
sockets.push(leaver);
const leaveRecovery = `resume-leave-${Date.now().toString(36)}`;
send(leaver, 'join_room', { room: ROOM, recoveryId: leaveRecovery, resumeDim: 'end',
  resumePos: { x: 0, y: 65, z: 0, yaw: 0, pitch: 0 } });
await waitFor(leaver, (msg) => msg.t === 'dimension_world' && msg.recoveryId === leaveRecovery);
send(leaver, 'leave_room');
assert('恢复期间主动退出关闭连接', await waitClosed(leaver));

const invalidRecovery = await connect('ResumeInvalid');
sockets.push(invalidRecovery);
send(invalidRecovery, 'join_room', { room: ROOM, recoveryId: 'resume-invalid', resumeDim: 'moon' });
assert('服务端拒绝无效恢复维度并关闭连接',
  !!await waitFor(invalidRecovery, (msg) => msg.t === 'kicked') &&
  await waitClosed(invalidRecovery));

for (const client of sockets) {
  try { client.ws.close(); } catch {}
}
await sleep(80);

} catch (err) {
  assert('[test-reconnect] 段内未捕获异常', false, (err && err.stack) || String(err));
} finally {
  await closeTrackedSockets();
}
});

// ── test-stage5：阶段 5 服务器回归：世界内换房 / 重建世界 / PLAYER_STATE 时间戳 ───────────────────────────────────────────────────────────────────
// test-stage5.mjs -- 阶段 5 服务器回归：世界内换房 / 重建世界 / PLAYER_STATE 时间戳
// 用法：node server/tests/net-lifecycle.mjs   （先启动 server/index.mjs，端口 3001）
await isolated(async () => {
const __lib = await import('./test-lib.mjs');
const { assert, ok, finish, configure } = __lib;
configure({ style: 'plain' });
const __sectionBase = __lib.counts();
const counts = () => {
  const c = __lib.counts();
  return { total: c.total - __sectionBase.total, passed: c.passed - __sectionBase.passed, failed: c.failed - __sectionBase.failed };
};
try {
const { WebSocket } = await import('./lib/ws-track.mjs');
const { PROTOCOL_VERSION } = await import('../protocol.js');


configure({ style: 'spaced' });

const URL = 'ws://127.0.0.1:3001/ws';
const API = 'http://127.0.0.1:3001/api';

function connect(name) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(URL);
    const p = { ws, id: null, inbox: [], waiters: [] };
    ws.on('message', (raw) => {
      const m = JSON.parse(raw.toString());
      p.inbox.push(m);
      for (let i = p.waiters.length - 1; i >= 0; i--) {
        if (p.waiters[i](m)) p.waiters.splice(i, 1);
      }
    });
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', name, version: PROTOCOL_VERSION })));
    ws.on('message', function h(raw) {
      const m = JSON.parse(raw.toString());
      if (m.t === 'welcome') {
        ws.off('message', h);
        p.id = m.selfId;
        resolve(p);
      }
    });
    ws.on('error', reject);
    ws.on('close', () => { p.closed = true; });
  });
}

const send = (p, t, d = {}) => p.ws.send(JSON.stringify({ t, ...d }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function waitFor(p, pred, timeout = 3000) {
  return new Promise((resolve) => {
    const hit = p.inbox.find(pred);
    if (hit) return resolve(hit);
    const t = setTimeout(() => resolve(null), timeout);
    p.waiters.push((m) => { if (pred(m)) { clearTimeout(t); resolve(m); return true; } return false; });
  });
}

console.log('阶段 5 服务器回归 ================');

// --- 用例 1：世界内换房 ---
{
  console.log('[1] 世界内换房 switch_room');
  const A = await connect('换房A');
  send(A, 'create_room', { room: 's5-room1', seed: 1111, mode: 'survival' });
  await sleep(150);
  const aWorld1 = await waitFor(A, (m) => m.t === 'world_info');
  assert('A 创建 s5-room1 seed=1111', !!aWorld1 && aWorld1.seed === 1111 && aWorld1.room === 's5-room1');

  const B = await connect('换房B');
  send(B, 'join_room', { room: 's5-room1' });
  await sleep(150);
  const bWorld1 = await waitFor(B, (m) => m.t === 'world_info');
  assert('B 加入 s5-room1 seed=1111', !!bWorld1 && bWorld1.seed === 1111 && bWorld1.room === 's5-room1');

  // B 世界内换房到不存在的 s5-room2：应自动创建，B 成为 host，且 WORLD_INFO 带 restart 标记
  send(B, 'switch_room', { room: 's5-room2' });
  const bWorld2 = await waitFor(B, (m) => m.t === 'world_info' && m.room === 's5-room2');
  assert('B 换房收到 world_info(restart) room=s5-room2', !!bWorld2 && bWorld2.restart === true, JSON.stringify(bWorld2 || {}));
  assert('B 换房后成为新房间 host', !!bWorld2 && bWorld2.hostId === B.id);
  assert('B 换房后 seed 为新随机整数', !!bWorld2 && Number.isInteger(bWorld2.seed));

  // 旧房间 A 应收到 B 离开；A 的世界未被重启
  const aLeave = await waitFor(A, (m) => m.t === 'player_leave' && m.id === B.id);
  assert('A 收到 B 的 player_leave', !!aLeave);
  const aRestartCount = A.inbox.filter((m) => m.t === 'world_info' && m.restart === true).length;
  assert('A 未因 B 换房而重启世界', aRestartCount === 0, `restart=${aRestartCount}`);

  // B 切回 s5-room1（此时应带 restart 且 seed 仍 1111）
  send(B, 'switch_room', { room: 's5-room1' });
  const bBack = await waitFor(B, (m) => m.t === 'world_info' && m.room === 's5-room1' && m.restart === true);
  assert('B 切回 s5-room1 收到 restart world_info seed=1111', !!bBack && bBack.seed === 1111, JSON.stringify(bBack || {}));
  A.ws.close(); B.ws.close();
  await sleep(150);
}

// --- 用例 2：重建世界（host 权限） ---
{
  console.log('[2] 重建世界 world_reset（仅 host）');
  const A = await connect('重置A');
  send(A, 'create_room', { room: 's5-reset', seed: 2222, mode: 'survival' });
  await sleep(150);
  const B = await connect('重置B');
  send(B, 'join_room', { room: 's5-reset' });
  await sleep(150);

  // 放一个方块让账本非空
  send(A, 'block_set', { x: 7, y: 64, z: 7, id: 1 });
  await sleep(150);
  assert('B 收到重置前 block_change', !!B.inbox.find((m) => m.t === 'block_change' && m.x === 7 && m.y === 64 && m.z === 7));

  // host A 重建世界
  send(A, 'world_reset', {});
  const aReset = await waitFor(A, (m) => m.t === 'world_info' && m.restart === true);
  const bReset = await waitFor(B, (m) => m.t === 'world_info' && m.restart === true);
  assert('A 收到重建 world_info(restart)', !!aReset);
  assert('B 收到重建 world_info(restart)', !!bReset);
  assert('重建后 seed 为新的随机整数', !!aReset && Number.isInteger(aReset.seed) && aReset.seed !== 2222, `seed=${aReset && aReset.seed}`);
  assert('重建后 B 收到 A 的 player_join 重放（远端重建）', !!B.inbox.find((m) => m.t === 'player_join' && m.id === A.id));

  // 重建后账本已清空：再放一个方块，B 应收到（新的账本）
  send(A, 'block_set', { x: 8, y: 64, z: 8, id: 2 });
  await sleep(150);
  assert('重建后新方块 block_change 仍广播', !!B.inbox.find((m) => m.t === 'block_change' && m.x === 8 && m.y === 64 && m.z === 8 && m.id === 2));

  // 非 host B 发起重建应被忽略
  const beforeCount = A.inbox.filter((m) => m.t === 'world_info' && m.restart === true).length;
  send(B, 'world_reset', {});
  await sleep(300);
  const afterCount = A.inbox.filter((m) => m.t === 'world_info' && m.restart === true).length;
  assert('非 host 的 world_reset 被忽略', beforeCount === afterCount, `${beforeCount}->${afterCount}`);
  A.ws.close(); B.ws.close();
  await sleep(150);
}

// --- 用例 3：PLAYER_STATE 携带时间戳 ---
{
  console.log('[3] PLAYER_STATE 带 ts（供客户端时间戳对齐插值）');
  const A = await connect('状态A');
  send(A, 'create_room', { room: 's5-state', seed: 3333, mode: 'survival' });
  await sleep(150);
  const B = await connect('状态B');
  send(B, 'join_room', { room: 's5-state' });
  await sleep(150);
  send(A, 'player_state', { x: 1.5, y: 70, z: 2.5, yaw: 0.5, pitch: 0.1, onGround: true, flying: false, inWater: false });
  const bState = await waitFor(B, (m) => m.t === 'player_state' && m.id === A.id);
  assert('B 收到 player_state 且带 ts', !!bState && typeof bState.ts === 'number' && bState.ts > 0, JSON.stringify(bState || {}));
  A.ws.close(); B.ws.close();
  await sleep(150);
}

// 清理测试房间
for (const name of ['s5-room1', 's5-room2', 's5-reset', 's5-state']) {
  await fetch(API + '/room/' + name + '/delete', { method: 'POST' }).catch(() => {});
}

const { total, passed } = counts();
console.log(`---\n${passed}/${total} PASS`);
// 不用强制退出：Windows libuv 在 socket 关闭态直接退出会触发断言，改用 exitCode 自然退出

} catch (err) {
  assert('[test-stage5] 段内未捕获异常', false, (err && err.stack) || String(err));
} finally {
  await closeTrackedSockets();
}
});

// ── test-stage6：阶段 6 服务器回归：手持物品同步 / 玩家死亡掉落物 / 鉴权过期与操作日志 ───────────────────────────────────────────────────────────────────
// test-stage6.mjs -- 阶段 6 服务器回归：手持物品同步 / 玩家死亡掉落物 / 鉴权过期与操作日志
// 用法：node server/tests/net-lifecycle.mjs   （先启动 server/index.mjs，端口 3001）
await isolated(async () => {
const __lib = await import('./test-lib.mjs');
const { assert, ok, finish, configure } = __lib;
configure({ style: 'plain' });
const __sectionBase = __lib.counts();
const counts = () => {
  const c = __lib.counts();
  return { total: c.total - __sectionBase.total, passed: c.passed - __sectionBase.passed, failed: c.failed - __sectionBase.failed };
};
try {
const { WebSocket } = await import('./lib/ws-track.mjs');
const { PROTOCOL_VERSION } = await import('../protocol.js');


configure({ style: 'spaced' });

const URL = 'ws://127.0.0.1:3001/ws';
const API = 'http://127.0.0.1:3001/api';

function connect(name) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(URL);
    const p = { ws, id: null, inbox: [], waiters: [] };
    ws.on('message', (raw) => {
      const m = JSON.parse(raw.toString());
      p.inbox.push(m);
      for (let i = p.waiters.length - 1; i >= 0; i--) {
        if (p.waiters[i](m)) p.waiters.splice(i, 1);
      }
    });
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', name, version: PROTOCOL_VERSION })));
    ws.on('message', function h(raw) {
      const m = JSON.parse(raw.toString());
      if (m.t === 'welcome') {
        ws.off('message', h);
        p.id = m.selfId;
        resolve(p);
      }
    });
    ws.on('error', reject);
    ws.on('close', () => { p.closed = true; });
  });
}

const send = (p, t, d = {}) => p.ws.send(JSON.stringify({ t, ...d }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function waitFor(p, pred, timeout = 3000) {
  return new Promise((resolve) => {
    const hit = p.inbox.find(pred);
    if (hit) return resolve(hit);
    const t = setTimeout(() => resolve(null), timeout);
    p.waiters.push((m) => { if (pred(m)) { clearTimeout(t); resolve(m); return true; } return false; });
  });
}

console.log('阶段 6 服务器回归 ================');

// --- 用例 1：PLAYER_STATE 携带手持物品（selected + held + ts） ---
{
  console.log('[1] PLAYER_STATE 手持物品同步');
  const A = await connect('手持A');
  send(A, 'create_room', { room: 's6-held', seed: 1111, mode: 'survival' });
  await sleep(150);
  const B = await connect('手持B');
  send(B, 'join_room', { room: 's6-held' });
  await sleep(150);
  send(A, 'player_state', { x: 1.5, y: 70, z: 2.5, yaw: 0.5, pitch: 0.1, onGround: true, flying: false, inWater: false, selected: 3, held: 'wood_sword' });
  const bState = await waitFor(B, (m) => m.t === 'player_state' && m.id === A.id);
  assert('B 收到 player_state 且带 ts', !!bState && typeof bState.ts === 'number' && bState.ts > 0, JSON.stringify(bState || {}));
  assert('player_state 携带 selected=3', !!bState && bState.selected === 3, JSON.stringify(bState && bState.selected));
  assert('player_state 携带 held=wood_sword', !!bState && bState.held === 'wood_sword', JSON.stringify(bState && bState.held));
  // player_full 也带 held（进房初始同步）
  send(A, 'player_full', { health: 20, food: 20, saturation: 5, mode: 'survival', selected: 1, held: 'torch' });
  const bFull = await waitFor(B, (m) => m.t === 'player_full' && m.id === A.id);
  assert('player_full 携带 held=torch', !!bFull && bFull.held === 'torch', JSON.stringify(bFull || {}));
  A.ws.close(); B.ws.close();
  await sleep(150);
}

// --- 用例 2：玩家死亡掉落物同步 ---
{
  console.log('[2] PLAYER_DIED 死亡掉落物');
  const A = await connect('死亡A');
  send(A, 'create_room', { room: 's6-death', seed: 2222, mode: 'survival' });
  await sleep(150);
  const B = await connect('死亡B');
  send(B, 'join_room', { room: 's6-death' });
  await sleep(150);

  send(A, 'player_died', { x: 10, y: 65, z: 20, drops: [{ name: 'apple', count: 3 }, { name: 'iron_ingot', count: 2 }] });
  const bDied = await waitFor(B, (m) => m.t === 'player_died' && m.id === A.id);
  assert('B 收到 player_died(死亡广播)', !!bDied, JSON.stringify(bDied || {}));
  const apple = await waitFor(B, (m) => m.t === 'drop_spawn' && m.name === 'apple');
  const iron = await waitFor(B, (m) => m.t === 'drop_spawn' && m.name === 'iron_ingot');
  assert('死亡掉落 apple x3 广播', !!apple && apple.count === 3, JSON.stringify(apple || {}));
  assert('死亡掉落 iron_ingot x2 广播', !!iron && iron.count === 2, JSON.stringify(iron || {}));
  assert('掉落位置靠近死亡点', !!apple && Math.abs(apple.x - 10) <= 1 && Math.abs(apple.z - 20) <= 1, `(${apple && apple.x},${apple && apple.z})`);

  // 重复上报同一次死亡：不应再产出掉落（_diedDrops 去重）
  const dropCountBefore = B.inbox.filter((m) => m.t === 'drop_spawn').length;
  send(A, 'player_died', { x: 10, y: 65, z: 20, drops: [{ name: 'diamond', count: 1 }] });
  await sleep(250);
  const dropCountAfter = B.inbox.filter((m) => m.t === 'drop_spawn').length;
  assert('重复 player_died 不再刷掉落', dropCountAfter === dropCountBefore, `${dropCountBefore}->${dropCountAfter}`);

  // 服务器账本已记录（管理面板可见）
  const st = await (await fetch(API + '/status')).json();
  const roomInfo = st.rooms.find((r) => r.name === 's6-death');
  assert('死亡掉落进入服务器账本', !!roomInfo && roomInfo.drops >= 2, `drops=${roomInfo && roomInfo.drops}`);

  // 复活后可再次掉落
  send(A, 'respawn', { x: 0.5, y: 66, z: 0.5 });
  await sleep(150);
  send(A, 'player_died', { x: 11, y: 65, z: 21, drops: [{ name: 'bone', count: 1 }] });
  const bone = await waitFor(B, (m) => m.t === 'drop_spawn' && m.name === 'bone');
  assert('复活后再次死亡可再掉落 bone', !!bone, JSON.stringify(bone || {}));
  A.ws.close(); B.ws.close();
  await sleep(150);
}

// --- 用例 3：管理面板鉴权过期 + 操作日志 ---
{
  console.log('[3] 鉴权过期与操作日志（阶段6）');
  // 先确保未鉴权，方便设置
  await fetch(API + '/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ adminToken: '', adminTokenExpires: 0 }) });
  const now = Math.floor(Date.now() / 1000);

  // 开启带过期时间的口令
  const set = await (await fetch(API + '/config', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ adminToken: 'expTkn', adminTokenExpires: now + 120 }),
  })).json();
  assert('设置带过期时间的口令成功', set.ok === true && set.config.adminToken === '****' && set.config.adminTokenExpires === now + 120, JSON.stringify(set.config));

  // 操作日志：config 操作已记录；无口令访问 401 并记录 auth-fail
  const log1 = await (await fetch(API + '/logs', { headers: { 'Authorization': 'Bearer expTkn' } })).json();
  assert('/api/logs 返回操作日志', Array.isArray(log1.logs) && log1.logs.some((l) => l.op === 'config'), JSON.stringify(log1.logs && log1.logs.slice(0, 2)));
  const noAuth = await fetch(API + '/status');
  assert('无口令访问 -> 401', noAuth.status === 401);
  const log2 = await (await fetch(API + '/logs', { headers: { 'Authorization': 'Bearer expTkn' } })).json();
  assert('401 被记录为 auth-fail 日志', log2.logs.some((l) => l.op === 'auth-fail'), JSON.stringify(log2.logs && log2.logs.slice(0, 2)));

  // 口令过期：设为过去时间后正确口令也 401（仅 /api/config POST 可续期）
  await fetch(API + '/config', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer expTkn' },
    body: JSON.stringify({ adminTokenExpires: now - 10 }),
  });
  const expiredStatus = await fetch(API + '/status', { headers: { 'Authorization': 'Bearer expTkn' } });
  const expiredBody = await expiredStatus.json();
  assert('口令过期后 /api/status -> 401', expiredStatus.status === 401, JSON.stringify(expiredBody));
  assert('过期错误提示明确', /过期/.test(expiredBody.error || ''), JSON.stringify(expiredBody));
  const expiredLogs = await fetch(API + '/logs', { headers: { 'Authorization': 'Bearer expTkn' } });
  assert('口令过期后 /api/logs -> 401（仅 config 可续期）', expiredLogs.status === 401);

  // 恢复：过期口令仍可 POST /api/config 清空（避免锁死）
  const clear = await (await fetch(API + '/config', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer expTkn' },
    body: JSON.stringify({ adminToken: '', adminTokenExpires: 0 }),
  })).json();
  assert('过期口令可续期/关闭鉴权（config POST 放行）', clear.ok === true && clear.config.adminToken === '', JSON.stringify(clear.config));
  const restored = await fetch(API + '/status');
  assert('关闭鉴权后无口令恢复访问', restored.status === 200);
}

// --- 用例 4：过期口令只能续期/注销自身（Build 65 R3） ---
{
  console.log('[4] 过期口令自助续期边界');
  const now = Math.floor(Date.now() / 1000);
  const baseAccounts = [
    { token: 'r3expOp', label: 'exp-op', expires: now - 60, role: 'op' },
    { token: 'r3expView', label: 'exp-view', expires: now - 60, role: 'viewer' },
    { token: 'r3liveOp', label: 'live-op', expires: now + 3600, role: 'op' },
  ];
  const postCfg = async (token, body) => {
    const r = await fetch(API + '/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: JSON.stringify(body),
    });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  const seeded = await postCfg(null, { adminAccounts: baseAccounts });
  assert('前置：种植含过期账号的多账号配置', seeded.status === 200 && (seeded.body.config.adminAccounts || []).length === 3);

  const mint = await postCfg('r3expOp', { adminAccounts: [{ token: 'r3hacked', label: 'hacked', expires: 0, role: 'op' }] });
  assert('过期 op 不能整体替换 adminAccounts 铸造新账号', mint.status === 403, `status=${mint.status}`);
  const addOne = await postCfg('r3expOp', { adminAccounts: [...baseAccounts.map((a) => ({ ...a })), { token: 'r3new', label: 'new-op', expires: 0, role: 'op' }] });
  assert('过期 op 不能在 adminAccounts 中新增账号', addOne.status === 403, `status=${addOne.status}`);

  const escalate = await postCfg('r3expView', { adminAccounts: [
    { token: 'r3expOp', label: 'exp-op', expires: now - 60, role: 'op' },
    { token: 'r3expView', label: 'exp-view', expires: now + 600, role: 'op' },
    { token: 'r3liveOp', label: 'live-op', expires: now + 3600, role: 'op' },
  ] });
  assert('过期 viewer 不能通过 adminAccounts 改角色提权', escalate.status === 403, `status=${escalate.status}`);
  const legacyEscalate = await postCfg('r3expView', { adminToken: 'r3newdefault', adminTokenExpires: now + 600 });
  assert('过期 viewer 不能借 adminToken 篡改 default 账号', legacyEscalate.status === 403, `status=${legacyEscalate.status}`);

  const renewOwnBase = baseAccounts.map((a) => ({ ...a }));
  const cap = await postCfg('r3expOp', { adminAccounts: renewOwnBase.map((a) => a.token === 'r3expOp' ? { ...a, expires: now + 10 * 24 * 3600 } : a) });
  assert('过期 op 自助续期超过 24h 上限被拒', cap.status === 403, `status=${cap.status}`);
  const forever = await postCfg('r3expOp', { adminAccounts: renewOwnBase.map((a) => a.token === 'r3expOp' ? { ...a, expires: 0 } : a) });
  assert('过期 op 不能续成永不过期', forever.status === 403, `status=${forever.status}`);
  const noopChange = await postCfg('r3expView', { dropTtlMs: 1234 });
  const stNoop = await (await fetch(API + '/status', { headers: { Authorization: 'Bearer r3liveOp' } })).json();
  assert('过期口令不能修改无关服务器配置（403 且不落库）', noopChange.status === 403 && stNoop.config.dropTtlMs === 300000, `status=${noopChange.status} dropTtlMs=${stNoop.config && stNoop.config.dropTtlMs}`);

  const renewed = renewOwnBase.map((a) => a.token === 'r3expOp' ? { ...a, expires: now + 600 } : a);
  const renew = await postCfg('r3expOp', { adminAccounts: renewed });
  const afterRenew = await fetch(API + '/status', { headers: { Authorization: 'Bearer r3expOp' } });
  assert('过期 op 在上限内续期自身成功并可重新访问', renew.status === 200 && afterRenew.status === 200, `renew=${renew.status} status=${afterRenew.status}`);

  const revoke = await postCfg('r3expView', { adminAccounts: renewed.filter((a) => a.token !== 'r3expView') });
  assert('过期 viewer 可注销自身账号（保留其他账号）', revoke.status === 200 && (revoke.body.config.adminAccounts || []).length === 2, `status=${revoke.status}`);

  const clear = await postCfg('r3liveOp', { adminAccounts: [] });
  const restored = await fetch(API + '/status');
  assert('收尾：liveOp 清空账号关闭鉴权', clear.status === 200 && restored.status === 200, `clear=${clear.status} status=${restored.status}`);
}

// 清理测试房间
for (const name of ['s6-held', 's6-death']) {
  await fetch(API + '/room/' + name + '/delete', { method: 'POST' }).catch(() => {});
}

const { total, passed } = counts();
console.log(`---\n${passed}/${total} PASS`);

} catch (err) {
  assert('[test-stage6] 段内未捕获异常', false, (err && err.stack) || String(err));
} finally {
  await closeTrackedSockets();
}
});

// ── test-stage10：阶段 10 服务器回归：RTT 直测回显 / 完整快捷栏同步 / 死亡掉落归属锁 / 管理多账号与 token 轮换 / 踢出原因 ──────────────────────────────────────────────────────────────────
// test-stage10.mjs -- 阶段 10 服务器回归：RTT 直测回显 / 完整快捷栏同步 / 死亡掉落归属锁 / 管理多账号与 token 轮换 / 踢出原因
// 用法：node server/tests/net-lifecycle.mjs   （先启动 server/index.mjs，端口 3001；跑批前清空 server/world/ 与 server/config.json）
await isolated(async () => {
const __lib = await import('./test-lib.mjs');
const { assert, ok, finish, configure } = __lib;
configure({ style: 'plain' });
const __sectionBase = __lib.counts();
const counts = () => {
  const c = __lib.counts();
  return { total: c.total - __sectionBase.total, passed: c.passed - __sectionBase.passed, failed: c.failed - __sectionBase.failed };
};
try {
const { WebSocket } = await import('./lib/ws-track.mjs');
const { PROTOCOL_VERSION } = await import('../protocol.js');


configure({ style: 'spaced' });

const URL = 'ws://127.0.0.1:3001/ws';
const API = 'http://127.0.0.1:3001/api';

function connect(name) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(URL);
    const p = { ws, id: null, inbox: [], waiters: [] };
    ws.on('message', (raw) => {
      const m = JSON.parse(raw.toString());
      p.inbox.push(m);
      for (let i = p.waiters.length - 1; i >= 0; i--) {
        if (p.waiters[i](m)) p.waiters.splice(i, 1);
      }
    });
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', name, version: PROTOCOL_VERSION })));
    ws.on('message', function h(raw) {
      const m = JSON.parse(raw.toString());
      if (m.t === 'welcome') {
        ws.off('message', h);
        p.id = m.selfId;
        resolve(p);
      }
    });
    ws.on('error', reject);
    ws.on('close', () => { p.closed = true; });
  });
}

const send = (p, t, d = {}) => p.ws.send(JSON.stringify({ t, ...d }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function waitFor(p, pred, timeout = 3000) {
  return new Promise((resolve) => {
    const hit = p.inbox.find(pred);
    if (hit) return resolve(hit);
    const t = setTimeout(() => resolve(null), timeout);
    p.waiters.push((m) => { if (pred(m)) { clearTimeout(t); resolve(m); return true; } return false; });
  });
}

const api = async (path, method = 'GET', body, token) => {
  const headers = {};
  if (token) headers['Authorization'] = 'Bearer ' + token;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch(API + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  let j = null; try { j = await r.json(); } catch {}
  return { status: r.status, json: j };
};

console.log('阶段 10 服务器回归 ================');

// --- 用例 1：ping/pong RTT 直测回显 ---
{
  console.log('[1] RTT 直测回显');
  const A = await connect('rttA');
  send(A, 'create_room', { room: 's10-rtt', seed: 101, mode: 'survival' });
  await sleep(150);
  send(A, 'ping', { seq: 42, ts: 1234.5 });
  const pong = await waitFor(A, (m) => m.t === 'pong' && m.seq === 42);
  assert('ping(seq=42,ts) -> pong 回显 seq', !!pong && pong.seq === 42, JSON.stringify(pong || {}));
  assert('pong 回显客户端 ts=1234.5', !!pong && pong.ts === 1234.5, JSON.stringify(pong && pong.ts));
  A.ws.close();
  await sleep(120);
}

// --- 用例 2+3：完整快捷栏同步 + joinRoom 回放 ---
const HOTBAR = [
  { name: 'wood_pickaxe', count: 1 }, { name: 'torch', count: 16 }, null,
  { name: 'bread', count: 5 }, null, null, null, null, null,
];
{
  console.log('[2] player_full 完整快捷栏同步');
  const A = await connect('栏A');
  send(A, 'create_room', { room: 's10-hotbar', seed: 202, mode: 'survival' });
  await sleep(150);
  const B = await connect('栏B');
  send(B, 'join_room', { room: 's10-hotbar' });
  await sleep(150);
  send(A, 'player_full', { health: 18, food: 20, saturation: 4, mode: 'survival', selected: 1, held: 'torch', hotbar: HOTBAR });
  const bFull = await waitFor(B, (m) => m.t === 'player_full' && m.id === A.id);
  assert('B 收到 player_full 带 hotbar', !!bFull && Array.isArray(bFull.hotbar), JSON.stringify(bFull || {}));
  assert('hotbar 内容一致（9 槽）', !!bFull && bFull.hotbar.length === 9 && bFull.hotbar[0].name === 'wood_pickaxe' && bFull.hotbar[1].count === 16 && bFull.hotbar[2] === null, JSON.stringify(bFull && bFull.hotbar));

  // 用例 3：新玩家 C 加入 → joinRoom 回放 PLAYER_JOIN 携带 selected/held/hotbar
  const C = await connect('栏C');
  send(C, 'join_room', { room: 's10-hotbar' });
  const cJoin = await waitFor(C, (m) => m.t === 'player_join' && m.id === A.id);
  assert('C 加入收到 A 的 player_join 带 selected', !!cJoin && cJoin.selected === 1, JSON.stringify(cJoin || {}));
  assert('player_join 带 held=torch', !!cJoin && cJoin.held === 'torch', JSON.stringify(cJoin && cJoin.held));
  assert('player_join 带完整 hotbar', !!cJoin && Array.isArray(cJoin.hotbar) && cJoin.hotbar[3].name === 'bread', JSON.stringify(cJoin && cJoin.hotbar));
  // 脏 hotbar 整体丢弃：非法上报不改变服务器状态（保留上一次合法快捷栏）
  send(A, 'player_full', { health: 18, food: 20, saturation: 4, mode: 'survival', selected: 0, held: 'wood_pickaxe', hotbar: [{ name: '', count: 1 }] });
  await sleep(150);
  const bDirty = B.inbox.filter((m) => m.t === 'player_full' && m.id === A.id).pop();
  assert('脏 hotbar（空名）被丢弃，服务器保留旧合法值', !!bDirty && Array.isArray(bDirty.hotbar) && bDirty.hotbar[3] && bDirty.hotbar[3].name === 'bread', JSON.stringify(bDirty && bDirty.hotbar));
  A.ws.close(); B.ws.close(); C.ws.close();
  await sleep(120);
}

// --- 用例 4+5+6：死亡掉落归属锁 ---
{
  console.log('[4] 死亡掉落归属锁');
  const A = await connect('亡A');
  send(A, 'create_room', { room: 's10-owner', seed: 303, mode: 'survival' });
  await sleep(150);
  const B = await connect('亡B');
  send(B, 'join_room', { room: 's10-owner' });
  await sleep(150);

  const boxData = new Array(27).fill(null);
  boxData[0] = { name: 'diamond', count: 3 };
  boxData[13] = { name: 'bread', count: 4 };
  boxData[26] = { name: 'iron_ingot', count: 7 };
  send(A, 'player_died', { x: 5, y: 65, z: 5,
    drops: [{ name: 'diamond', count: 2 }, { name: 'shulker_box', count: 1, data: boxData }] });
  const bSpawn = await waitFor(B, (m) => m.t === 'drop_spawn' && m.name === 'diamond');
  assert('B 收到死亡掉落 drop_spawn', !!bSpawn, JSON.stringify(bSpawn || {}));
  assert('drop_spawn 带 owner=A.id', !!bSpawn && bSpawn.owner === A.id, JSON.stringify(bSpawn && bSpawn.owner));
  assert('drop_spawn 带 ownerLock>0', !!bSpawn && typeof bSpawn.ownerLock === 'number' && bSpawn.ownerLock > 0, JSON.stringify(bSpawn && bSpawn.ownerLock));

  // B（非 owner）在锁定期内拾取 → 拒绝 + 补发实体；不广播 drop_taken
  send(B, 'drop_taken', { id: bSpawn.id });
  const bDeny = await waitFor(B, (m) => m.t === 'drop_deny' && m.id === bSpawn.id);
  assert('B 拾取被拒（drop_deny 带 owner）', !!bDeny && bDeny.owner === A.id, JSON.stringify(bDeny || {}));
  const bRespawn = await waitFor(B, (m) => m.t === 'drop_spawn' && m.id === bSpawn.id && m !== bSpawn);
  assert('拒绝时补发 drop_spawn 供客户端重建实体', !!bRespawn && bRespawn.ownerLock > 0, JSON.stringify(bRespawn || {}));
  const bTaken = await waitFor(B, (m) => m.t === 'drop_taken' && m.id === bSpawn.id, 600);
  assert('锁定期内不广播 drop_taken', !bTaken, JSON.stringify(bTaken || {}));

  // owner 本人拾取 → 成功
  send(A, 'drop_taken', { id: bSpawn.id });
  const aTaken = await waitFor(A, (m) => m.t === 'drop_taken' && m.id === bSpawn.id);
  assert('owner 本人拾取成功（drop_taken 广播）', !!aTaken && aTaken.by === A.id, JSON.stringify(aTaken || {}));

  const boxSpawn = await waitFor(B, (m) => m.t === 'drop_spawn' && m.name === 'shulker_box');
  assert('死亡潜影盒实时掉落保留稀疏 27 槽数据',
    !!boxSpawn && JSON.stringify(boxSpawn.data) === JSON.stringify(boxData));
  send(B, 'drop_taken', { id: boxSpawn.id });
  const boxDeny = await waitFor(B, (m) => m.t === 'drop_deny' && m.id === boxSpawn.id);
  const boxResend = await waitFor(B, (m) => m.t === 'drop_spawn' && m.id === boxSpawn.id && m !== boxSpawn);
  assert('归属锁拒绝后补发潜影盒内容、维度与剩余锁时长',
    !!boxDeny && !!boxResend && JSON.stringify(boxResend.data) === JSON.stringify(boxData) &&
    boxResend.d === 'overworld' && boxResend.ownerLock > 0);
  send(A, 'drop_taken', { id: boxSpawn.id });
  const boxTaken = await waitFor(A, (m) => m.t === 'drop_taken' && m.id === boxSpawn.id);
  const boxTakenB = await waitFor(B, (m) => m.t === 'drop_taken' && m.id === boxSpawn.id);
  assert('主人合法拾取潜影盒只广播一次', !!boxTaken && !!boxTakenB &&
    B.inbox.filter((m) => m.t === 'drop_taken' && m.id === boxSpawn.id).length === 1);

  // 用例 5：普通挖矿掉落（无 owner）先到先得
  send(A, 'drop_spawn', { x: 1.5, y: 65, z: 1.5, name: 'stone', count: 1 });
  const nSpawn = await waitFor(B, (m) => m.t === 'drop_spawn' && m.name === 'stone');
  assert('普通掉落无归属锁', !!nSpawn && nSpawn.owner === undefined, JSON.stringify(nSpawn || {}));
  send(B, 'drop_taken', { id: nSpawn.id });
  const nTaken = await waitFor(B, (m) => m.t === 'drop_taken' && m.id === nSpawn.id);
  assert('普通掉落他人立即可拾取', !!nTaken && nTaken.by === B.id, JSON.stringify(nTaken || {}));

  // 用例 6：对已不存在的掉落物发 drop_taken → deny（防同时拾取复制）
  send(B, 'drop_taken', { id: nSpawn.id });
  const bDeny2 = await waitFor(B, (m) => m.t === 'drop_deny' && m.id === nSpawn.id);
  assert('已移除的掉落物拾取 -> deny 回滚信号', !!bDeny2, JSON.stringify(bDeny2 || {}));
  A.ws.close(); B.ws.close();
  await sleep(120);
}

// --- 用例 7：管理多账号 / token 轮换 / 撤销 / 兼容旧 adminToken ---
{
  console.log('[7] 管理多账号与 token 轮换');
  // 起始态：鉴权关闭（clean config）
  const s0 = await api('/status');
  assert('初始鉴权关闭（无 token 可访问）', s0.status === 200, `status=${s0.status}`);

  // 生成账号 op1（鉴权自动开启）
  const mk1 = await api('/tokens', 'POST', { label: 'op1' });
  assert('生成账号 op1 返回明文 token', mk1.status === 200 && typeof mk1.json.token === 'string' && mk1.json.token.length >= 20, JSON.stringify(mk1.json || {}));
  const t1 = mk1.json.token;
  const noAuth = await api('/status');
  assert('有账号后无口令访问 -> 401', noAuth.status === 401, `status=${noAuth.status}`);
  const ok1 = await api('/status', 'GET', undefined, t1);
  assert('op1 token 可访问 -> 200', ok1.status === 200, `status=${ok1.status}`);

  // 第二账号 op2（多账号共存 + 过期分钟）
  const mk2 = await api('/tokens', 'POST', { label: 'op2', expiresMinutes: 10 }, t1);
  assert('生成账号 op2（10 分钟过期）', mk2.status === 200 && mk2.json.expires > Math.floor(Date.now() / 1000), JSON.stringify(mk2.json || {}));
  const ok2 = await api('/status', 'GET', undefined, mk2.json.token);
  assert('op2 token 亦可访问（多账号并存）', ok2.status === 200, `status=${ok2.status}`);

  // 列表掩码
  const st = await api('/status', 'GET', undefined, t1);
  const accs = st.json.config.adminAccounts || [];
  assert('账号列表含 2 项且 token 掩码', accs.length === 2 && accs.every((a) => a.token === '****' && typeof a.id === 'string' && a.id.length === 8), JSON.stringify(accs));
  assert('default 兼容字段 adminToken 掩码为空（无 default 账号）', st.json.config.adminToken === '', JSON.stringify(st.json.config.adminToken));

  // 轮换 op1：旧失效、新可用、op2 不受影响
  const rot = await api('/tokens/rotate', 'POST', { id: accs.find((a) => a.label === 'op1').id }, t1);
  assert('轮换 op1 返回新明文 token', rot.status === 200 && typeof rot.json.token === 'string' && rot.json.token !== t1, JSON.stringify(rot.json || {}));
  const oldStat = await api('/status', 'GET', undefined, t1);
  assert('轮换后旧 token -> 401', oldStat.status === 401, `status=${oldStat.status}`);
  const t1b = rot.json.token;
  const newStat = await api('/status', 'GET', undefined, t1b);
  assert('轮换后新 token -> 200', newStat.status === 200, `status=${newStat.status}`);
  const op2Stat = await api('/status', 'GET', undefined, mk2.json.token);
  assert('轮换 op1 不影响 op2', op2Stat.status === 200, `status=${op2Stat.status}`);

  // 撤销 op2 → 401；撤销 op1 → 鉴权关闭
  // 注意：id = token 哈希，rotate 后 op1 的 id 已变 → 轮换后重新拉取列表
  const accs2 = (await api('/status', 'GET', undefined, t1b)).json.config.adminAccounts || [];
  const rv2 = await api('/tokens/revoke', 'POST', { id: accs2.find((a) => a.label === 'op2').id }, t1b);
  assert('撤销 op2 成功', rv2.status === 200 && rv2.json.remaining === 1, JSON.stringify(rv2.json || {}));
  const op2After = await api('/status', 'GET', undefined, mk2.json.token);
  assert('撤销后 op2 -> 401', op2After.status === 401, `status=${op2After.status}`);
  const rv1 = await api('/tokens/revoke', 'POST', { id: accs2.find((a) => a.label === 'op1').id }, t1b);
  assert('撤销 op1 成功（剩余 0）', rv1.status === 200 && rv1.json.remaining === 0, JSON.stringify(rv1.json || {}));
  const afterAll = await api('/status');
  assert('全部撤销后鉴权自动关闭', afterAll.status === 200, `status=${afterAll.status}`);

  // 兼容旧接口：adminToken <-> default 账号
  const legacySet = await api('/config', 'POST', { adminToken: 'legacy' });
  assert('旧接口设置 adminToken 成功（掩码 ****）', legacySet.status === 200 && legacySet.json.config.adminToken === '****', JSON.stringify(legacySet.json && legacySet.json.config));
  const legacyOk = await api('/status', 'GET', undefined, 'legacy');
  assert('legacy 口令可访问（default 账号生效）', legacyOk.status === 200, `status=${legacyOk.status}`);
  const legacyList = (legacyOk.json && legacyOk.json.config && legacyOk.json.config.adminAccounts) || [];
  assert('default 账号出现在列表', legacyList.length === 1 && legacyList[0].label === 'default', JSON.stringify(legacyList));
  const legacyClear = await api('/config', 'POST', { adminToken: '' }, 'legacy');
  assert('旧接口清空 adminToken 关闭鉴权', legacyClear.status === 200 && legacyClear.json.config.adminToken === '' && (legacyClear.json.config.adminAccounts || []).length === 0, JSON.stringify(legacyClear.json && legacyClear.json.config));
  const afterClear = await api('/status');
  assert('清空后鉴权关闭', afterClear.status === 200, `status=${afterClear.status}`);
}

// --- 用例 8：踢出原因 ---
{
  console.log('[8] 踢出原因透传');
  const A = await connect('踢A');
  send(A, 'create_room', { room: 's10-kick', seed: 404, mode: 'survival' });
  await sleep(150);
  const kr = await api('/kick', 'POST', { playerId: A.id, reason: '违规建筑' });
  assert('kick API 带原因成功', kr.status === 200, JSON.stringify(kr.json || {}));
  const kicked = await waitFor(A, (m) => m.t === 'kicked');
  assert('客户端收到 kicked 且原因一致', !!kicked && kicked.reason === '违规建筑', JSON.stringify(kicked || {}));
  A.ws.close();
  await sleep(120);
}

const { total, passed } = counts();
console.log(`\n阶段 10 回归：${passed}/${total} 通过`);

} catch (err) {
  assert('[test-stage10] 段内未捕获异常', false, (err && err.stack) || String(err));
} finally {
  await closeTrackedSockets();
}
});

// ── test-stage11：阶段 11 服务器回归：房间白名单 / 管理账号 op-viewer 角色分级 / 房间 op 名单 / netStats 抖动纯函数 ──────────────────────────────────────────────────────────────────
// test-stage11.mjs -- 阶段 11 服务器回归：房间白名单 / 管理账号 op-viewer 角色分级 / 房间 op 名单 / netStats 抖动纯函数
// 用法：node server/tests/net-lifecycle.mjs   （先启动 server/index.mjs，端口 3001；跑批前清空 server/world/ 与 server/config.json）
await isolated(async () => {
const __lib = await import('./test-lib.mjs');
const { assert, ok, finish, configure } = __lib;
configure({ style: 'plain' });
const __sectionBase = __lib.counts();
const counts = () => {
  const c = __lib.counts();
  return { total: c.total - __sectionBase.total, passed: c.passed - __sectionBase.passed, failed: c.failed - __sectionBase.failed };
};
try {
const { WebSocket } = await import('./lib/ws-track.mjs');
const { PROTOCOL_VERSION } = await import('../protocol.js');
const { createNetStats, pushRttSample, targetInterpDelay } = await import('../../src/net/netStats.js');


configure({ style: 'spaced' });

const URL = 'ws://127.0.0.1:3001/ws';
const API = 'http://127.0.0.1:3001/api';

function connect(name) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(URL);
    const p = { ws, id: null, inbox: [], waiters: [], closed: false };
    ws.on('message', (raw) => {
      const m = JSON.parse(raw.toString());
      p.inbox.push(m);
      for (let i = p.waiters.length - 1; i >= 0; i--) {
        if (p.waiters[i](m)) p.waiters.splice(i, 1);
      }
    });
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', name, version: PROTOCOL_VERSION })));
    ws.on('message', function h(raw) {
      const m = JSON.parse(raw.toString());
      if (m.t === 'welcome') {
        ws.off('message', h);
        p.id = m.selfId;
        resolve(p);
      }
    });
    ws.on('error', reject);
    ws.on('close', () => { p.closed = true; });
  });
}

const send = (p, t, d = {}) => p.ws.send(JSON.stringify({ t, ...d }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function waitFor(p, pred, timeout = 3000) {
  return new Promise((resolve) => {
    const hit = p.inbox.find(pred);
    if (hit) return resolve(hit);
    const t = setTimeout(() => resolve(null), timeout);
    p.waiters.push((m) => { if (pred(m)) { clearTimeout(t); resolve(m); return true; } return false; });
  });
}

const api = async (path, method = 'GET', body, token) => {
  const headers = {};
  if (token) headers['Authorization'] = 'Bearer ' + token;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch(API + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  let j = null; try { j = await r.json(); } catch {}
  return { status: r.status, json: j };
};

console.log('阶段 11 服务器回归 ================');

// --- 用例 0：netStats 纯函数（无服务器依赖） ---
{
  console.log('[0] netStats：RTT EMA / 抖动 / 目标延迟钳位');
  const st = createNetStats();
  assert('初始 rttMs=null', st.rttMs === null && st.rttJitterMs === null);
  pushRttSample(st, 100);
  assert('首样本直通 rttMs=100', st.rttMs === 100);
  assert('单样本无抖动', st.rttJitterMs === null);
  pushRttSample(st, 200);
  assert('EMA(0.8/0.2)：100,200 → 120', Math.abs(st.rttMs - 120) < 1e-9, String(st.rttMs));
  assert('抖动 |200-100|=100', Math.abs(st.rttJitterMs - 100) < 1e-9, String(st.rttJitterMs));
  pushRttSample(st, 200);
  assert('抖动 EMA：100,0 → 80', Math.abs(st.rttJitterMs - 80) < 1e-9, String(st.rttJitterMs));
  pushRttSample(st, NaN); pushRttSample(st, -5); pushRttSample(st, 20000);
  assert('非法样本（NaN/负/≥10s）被忽略', Math.abs(st.rttJitterMs - 80) < 1e-9);
  assert('目标延迟：无数据 → 0.05 下限', targetInterpDelay(null, null) === 0.05);
  assert('目标延迟：rtt=200 → 0.15', Math.abs(targetInterpDelay(200, 0) - 0.15) < 1e-9);
  assert('目标延迟：rtt=200,jitter=400 → 0.25', Math.abs(targetInterpDelay(200, 400) - 0.25) < 1e-9);
  assert('目标延迟：超大值钳 0.4 上限', targetInterpDelay(5000, 1000) === 0.4);
}

// --- 用例 1：白名单 API + 入房拦截（鉴权未开启阶段） ---
let OP_TOKEN = null;
let VIEWER_TOKEN = null;
{
  console.log('[1] 房间白名单');
  // 设置白名单：昵称带首尾空格，验证清洗 trim；另一房间名单为空 = 不启用
  const w = await api('/whitelist', 'POST', { roomWhitelist: { 's11-wl': [' alice '] } });
  assert('POST /api/whitelist 200', w.status === 200);
  const r = await api('/whitelist');
  assert('GET 回读且 trim 生效', r.json.roomWhitelist['s11-wl'] && r.json.roomWhitelist['s11-wl'][0] === 'alice', JSON.stringify(r.json.roomWhitelist));

  // 名单外昵称 join_room → kicked + 断开
  const outsider = await connect('outsider');
  send(outsider, 'join_room', { room: 's11-wl' });
  const kicked = await waitFor(outsider, (m) => m.t === 'kicked');
  assert('名单外 join_room 被 kicked', !!kicked && /白名单/.test(kicked.reason || ''), JSON.stringify(kicked || {}));
  await sleep(150);
  assert('被拒后服务器关闭连接', outsider.closed === true);

  // 名单外昵称 create_room 同样被拒（房间存在即受名单约束）
  const outsider2 = await connect('outsider');
  send(outsider2, 'create_room', { room: 's11-wl', seed: 11, mode: 'survival' });
  const kicked2 = await waitFor(outsider2, (m) => m.t === 'kicked');
  assert('名单外 create_room 被 kicked', !!kicked2 && /白名单/.test(kicked2.reason || ''));
  outsider2.ws.close();

  // 名单内昵称正常加入
  const alice = await connect('alice');
  send(alice, 'join_room', { room: 's11-wl' });
  const wi = await waitFor(alice, (m) => m.t === 'world_info');
  assert('名单内昵称正常加入（world_info 下发）', !!wi && wi.room === 's11-wl');

  // 游戏内换房到白名单房间（名单外）→ 系统聊天拒绝且留在原房间
  const switcher = await connect('switcher');
  send(switcher, 'create_room', { room: 's11-src', seed: 12, mode: 'survival' });
  await sleep(150);
  send(switcher, 'switch_room', { room: 's11-wl' });
  const rej = await waitFor(switcher, (m) => m.t === 'chat' && /白名单/.test(m.text || ''));
  assert('switch_room 到白名单房间被聊天拒绝', !!rej, JSON.stringify(rej || {}));
  send(switcher, 'chat', { text: '/seed' });
  const seedReply = await waitFor(switcher, (m) => m.t === 'chat' && /当前房间「s11-src」seed=/.test(m.text || ''));
  assert('拒绝后仍留在原房间', !!seedReply && /s11-src/.test(seedReply.text || ''), JSON.stringify(seedReply || {}));

  // 对照组：未启用白名单的房间任何人可进
  const anyone = await connect('anyone');
  send(anyone, 'join_room', { room: 's11-open' });
  const wi2 = await waitFor(anyone, (m) => m.t === 'world_info');
  assert('未启用白名单的房间任何人可进', !!wi2 && wi2.room === 's11-open');
  alice.ws.close(); switcher.ws.close(); anyone.ws.close();
  await sleep(120);

  // 无鉴权阶段 whoami = op（局域网信任）
  const me0 = await api('/whoami');
  assert('无鉴权 whoami role=op', me0.status === 200 && me0.json.role === 'op' && me0.json.authEnabled === false, JSON.stringify(me0.json));

  // 生成 op 账号（此后鉴权开启）→ 用它生成 viewer 账号
  const t1 = await api('/tokens', 'POST', { label: 'op-主', expiresMinutes: 0, role: 'op' });
  assert('生成 op 账号 200', t1.status === 200 && t1.json.token, JSON.stringify({ ...t1.json, token: t1.json.token ? '***' : null }));
  OP_TOKEN = t1.json.token;
  const t2 = await api('/whitelist', 'POST', { roomOps: {} }, OP_TOKEN);
  assert('op token 可写 /api/whitelist', t2.status === 200);
  const t3 = await api('/tokens', 'POST', { label: 'viewer-只读', expiresMinutes: 0, role: 'viewer' }, OP_TOKEN);
  assert('op 可生成 viewer 账号', t3.status === 200 && !!t3.json.token);
  VIEWER_TOKEN = t3.json.token;
}

// --- 用例 2：viewer 角色只读分级 ---
{
  console.log('[2] viewer 只读 / op 全权');
  const meV = await api('/whoami', 'GET', undefined, VIEWER_TOKEN);
  assert('viewer whoami role=viewer', meV.status === 200 && meV.json.role === 'viewer' && meV.json.authEnabled === true, JSON.stringify(meV.json));
  const meO = await api('/whoami', 'GET', undefined, OP_TOKEN);
  assert('op whoami role=op', meO.status === 200 && meO.json.role === 'op');

  const g1 = await api('/status', 'GET', undefined, VIEWER_TOKEN);
  assert('viewer GET /api/status 放行', g1.status === 200);
  const g2 = await api('/whitelist', 'GET', undefined, VIEWER_TOKEN);
  assert('viewer GET /api/whitelist 放行', g2.status === 200);
  const g3 = await api('/logs', 'GET', undefined, VIEWER_TOKEN);
  assert('viewer GET /api/logs 放行', g3.status === 200);

  const w403 = await api('/whitelist', 'POST', { roomWhitelist: {} }, VIEWER_TOKEN);
  assert('viewer POST /api/whitelist 403', w403.status === 403, JSON.stringify(w403.json));
  const c403 = await api('/config', 'POST', { dropTtlMs: 300000 }, VIEWER_TOKEN);
  assert('viewer POST /api/config 403', c403.status === 403);
  const k403 = await api('/kick', 'POST', { playerId: 1 }, VIEWER_TOKEN);
  assert('viewer POST /api/kick 403', k403.status === 403);
  const t403 = await api('/tokens', 'POST', { label: 'x' }, VIEWER_TOKEN);
  assert('viewer POST /api/tokens 403', t403.status === 403);
  const b403 = await api('/broadcast', 'POST', { text: 'hi' }, VIEWER_TOKEN);
  assert('viewer POST /api/broadcast 403', b403.status === 403);

  // 旧账号兼容：无 role 字段提交 → 归一为 op
  const compat = await api('/config', 'POST', {
    adminAccounts: [
      { token: OP_TOKEN, label: 'default', expires: 0 },
      { token: VIEWER_TOKEN, label: 'viewer-只读', expires: 0 },
    ],
  }, OP_TOKEN);
  assert('无 role 旧账号提交 200', compat.status === 200);
  const roles = (compat.json.config.adminAccounts || []).map((a) => a.role);
  assert('缺省 role 归一为 op', roles.length === 2 && roles.every((x) => x === 'op'), JSON.stringify(roles));
  // 恢复 viewer 角色（供后续断言口径一致）
  await api('/config', 'POST', {
    adminAccounts: [
      { token: OP_TOKEN, label: 'default', expires: 0, role: 'op' },
      { token: VIEWER_TOKEN, label: 'viewer-只读', expires: 0, role: 'viewer' },
    ],
  }, OP_TOKEN);
}

// --- 用例 3：房间 op 名单（gamemode / set_time / world_reset 放宽） ---
{
  console.log('[3] 房间 op 名单');
  const w = await api('/whitelist', 'POST', { roomOps: { 's11-ops': ['op甲'] } }, OP_TOKEN);
  assert('POST roomOps 200', w.status === 200 && w.json.roomOps['s11-ops'][0] === 'op甲');

  const host = await connect('房主');
  send(host, 'create_room', { room: 's11-ops', seed: 13, mode: 'survival' });
  await sleep(150);
  const opP = await connect('op甲');
  send(opP, 'join_room', { room: 's11-ops' });
  await sleep(150);
  const plain = await connect('路人');
  send(plain, 'join_room', { room: 's11-ops' });
  await sleep(150);

  // op（非 host）：gamemode 放行
  send(opP, 'gamemode', { mode: 'creative' });
  const gm = await waitFor(opP, (m) => m.t === 'gamemode' && m.id === opP.id);
  assert('op 名单内非 host 可切模式', !!gm && gm.mode === 'creative', JSON.stringify(gm || {}));

  // op（非 host）：set_time 放行
  send(opP, 'set_time', { time: 0.9 });
  const tm = await waitFor(opP, (m) => m.t === 'time');
  assert('op 名单内非 host 可设时间', !!tm && Math.abs(tm.time - 0.9) < 1e-9, JSON.stringify(tm || {}));

  // op（非 host）：world_reset 放行（world_info restart=true）
  send(opP, 'world_reset', {});
  const wr = await waitFor(opP, (m) => m.t === 'world_info' && m.restart === true);
  assert('op 名单内非 host 可重建世界', !!wr, JSON.stringify(wr || {}));

  // 普通玩家：gamemode / set_time / world_reset 均拒（系统聊天提示）
  send(plain, 'gamemode', { mode: 'creative' });
  const rj1 = await waitFor(plain, (m) => m.t === 'chat' && /只有房主\(HOST\)\/op/.test(m.text || ''));
  assert('名单外 gamemode 被拒并提示', !!rj1, JSON.stringify(rj1 || {}));
  send(plain, 'set_time', { time: 0.5 });
  const rj2 = await waitFor(plain, (m) => m.t === 'chat' && /只有房主\(HOST\)\/op/.test(m.text || ''));
  assert('名单外 set_time 被拒并提示', !!rj2);
  send(plain, 'world_reset', {});
  const rj3 = await waitFor(plain, (m) => m.t === 'chat' && /只有房主\(HOST\)\/op/.test(m.text || ''));
  assert('名单外 world_reset 被拒并提示', !!rj3);

  // Build 65 R3：player_full.mode 不能绕过 gamemode 的 op 校验
  send(plain, 'player_full', { health: 20, food: 20, saturation: 5, mode: 'creative', selected: 0, held: '' });
  const pfPlain = await waitFor(opP, (m) => m.t === 'player_full' && m.id === plain.id);
  assert('名单外玩家不能通过 player_full 自封创造模式', !!pfPlain && pfPlain.mode === 'survival', JSON.stringify(pfPlain || {}));

  // Build 65 R3：永久世界状态消息同样只允许 host/op，且非 op 不能广播
  send(plain, 'aether_state', { dusk: true });
  const denyAether = await waitFor(plain, (m) => m.t === 'chat' && /只有房主\(HOST\)\/op 可以触发天域复潮/.test(m.text || ''));
  assert('名单外玩家不能触发天域复潮（系统提示拒绝）', !!denyAether, JSON.stringify(denyAether || {}));
  send(plain, 'finale_state', { offered: true, x: 1, y: 64, z: 1 });
  const denyFinale = await waitFor(plain, (m) => m.t === 'chat' && /只有房主\(HOST\)\/op 可以推进终局仪式/.test(m.text || ''));
  assert('名单外玩家不能推进终局仪式（系统提示拒绝）', !!denyFinale, JSON.stringify(denyFinale || {}));
  await sleep(200);
  assert('被拒的复潮/终局消息不向全房广播',
    !host.inbox.some((m) => m.t === 'aether_state' || m.t === 'finale_state') &&
    !opP.inbox.some((m) => m.t === 'aether_state' || m.t === 'finale_state'));

  // 清理名单后 op 失权（回归：名单为空 = 仅 host）
  await api('/whitelist', 'POST', { roomOps: { 's11-ops': [] } }, OP_TOKEN);
  send(opP, 'gamemode', { mode: 'survival' });
  const rj4 = await waitFor(opP, (m) => m.t === 'chat' && /只有房主\(HOST\)\/op/.test(m.text || ''));
  assert('清空名单后 op 失权', !!rj4);
  host.ws.close(); opP.ws.close(); plain.ws.close();
}

// --- 收尾：清理白名单配置（避免污染后续跑批） ---
{
  const w = await api('/whitelist', 'POST', { roomWhitelist: {}, roomOps: {} }, OP_TOKEN);
  assert('收尾清空白名单配置', w.status === 200);
}

// --- 收尾：清除鉴权账号（Build 23）---
// 面板/多账号测试会持久化 adminAccounts 到 config.json，遗留鉴权态会让
// 跑批后续套件与人工调用 401；清空 = 恢复默认无鉴权状态
{
  const clear = await api('/config', 'POST', { adminAccounts: [] }, OP_TOKEN);
  assert('收尾清除鉴权账号', clear.status === 200 && (clear.json.config.adminAccounts || []).length === 0);
}

const { total, passed } = counts();
console.log(`\n阶段 11 回归：${passed}/${total} 通过`);

} catch (err) {
  assert('[test-stage11] 段内未捕获异常', false, (err && err.stack) || String(err));
} finally {
  await closeTrackedSockets();
}
});

// ── test-profile：Idea-3C 服务器回归：玩家档案（上报收录 / 进房下发 / 脏包拒绝 / 管理清理 / 落盘往返） ──────────────────────────────────────────────────────────────────
// test-profile.mjs -- Idea-3C 服务器回归：玩家档案（上报收录 / 进房下发 / 脏包拒绝 / 管理清理 / 落盘往返）
// 用法：node server/tests/net-lifecycle.mjs   （先启动 server/index.mjs，端口 3001；跑批前清空 server/world/ 与 server/config.json）
await isolated(async () => {
const __lib = await import('./test-lib.mjs');
const { assert, ok, finish, configure } = __lib;
configure({ style: 'plain' });
const __sectionBase = __lib.counts();
const counts = () => {
  const c = __lib.counts();
  return { total: c.total - __sectionBase.total, passed: c.passed - __sectionBase.passed, failed: c.failed - __sectionBase.failed };
};
try {
const { WebSocket } = await import('./lib/ws-track.mjs');
const { PROTOCOL_VERSION } = await import('../protocol.js');
const store = await import('../store.js');
const { sanitizePlayerProfile } = await import('../room.js');
const fs = (await import('node:fs')).default;
const os = (await import('node:os')).default;
const path = (await import('node:path')).default;
const { CONFIG_PATH } = await import('./lib/server-paths.mjs');


configure({ style: 'spaced' });

const URL = 'ws://127.0.0.1:3001/ws';
const API = 'http://127.0.0.1:3001/api';

function connect(name) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(URL);
    const p = { ws, id: null, inbox: [], waiters: [], closed: false };
    ws.on('message', (raw) => {
      const m = JSON.parse(raw.toString());
      p.inbox.push(m);
      for (let i = p.waiters.length - 1; i >= 0; i--) {
        if (p.waiters[i](m)) p.waiters.splice(i, 1);
      }
    });
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', name, version: PROTOCOL_VERSION })));
    ws.on('message', function h(raw) {
      const m = JSON.parse(raw.toString());
      if (m.t === 'welcome') {
        ws.off('message', h);
        p.id = m.selfId;
        resolve(p);
      }
    });
    ws.on('error', reject);
    ws.on('close', () => { p.closed = true; });
  });
}

const send = (p, t, d = {}) => p.ws.send(JSON.stringify({ t, ...d }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function waitFor(p, pred, timeout = 3000) {
  return new Promise((resolve) => {
    const hit = p.inbox.find(pred);
    if (hit) return resolve(hit);
    const t = setTimeout(() => resolve(null), timeout);
    p.waiters.push((m) => { if (pred(m)) { clearTimeout(t); resolve(m); return true; } return false; });
  });
}

// 管理接口可能已开鉴权（跑批中前序 test-admin 会建号并持久化 config）：
// 从 config.json 取一个未过期账号口令带 Bearer 头；无账号则裸调
let adminToken = null;
try {
  const cfg = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  const accs = Array.isArray(cfg.adminAccounts) ? cfg.adminAccounts : [];
  const acc = accs.find((a) => !a.expires || Date.now() / 1000 < a.expires);
  if (acc) adminToken = acc.token;
} catch { /* 无 config = 未开鉴权 */ }

const api = async (method, path, body = null) => {
  const res = await fetch(API + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(adminToken ? { Authorization: `Bearer ${adminToken}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
};

// 合法档案样例（客户端 SaveSystem serialize() 的 V2 紧凑格式）
const goodProfile = () => ({
  inventory: {
    slots: [
      { n: 'dirt', c: 12 }, { n: 'shulker_box', c: 1, d: [{ name: 'diamond', count: 3 }, null, null] },
      null, null, null, null, null, null, null,
    ],
    armor: [null, null, null, null],
  },
  position: { x: 12.5, y: 64, z: -3.25 },
  dim: 'overworld',
  health: 17.5,
  food: 18,
  saturation: 4,
  xp: 33,
  xpLevel: 2,
});

// --- 用例 1：sanitizePlayerProfile 单元校验 ---
{
  const ok = sanitizePlayerProfile(goodProfile());
  assert('sanitize 合法档案通过', !!ok && ok.position.x === 12.5 && ok.health === 17.5);
  assert('sanitize 槽位补齐 36', ok && Array.isArray(ok.inventory.slots) && ok.inventory.slots.length === 36);
  assert('sanitize 盒内容保留', ok && ok.inventory.slots[1] && Array.isArray(ok.inventory.slots[1].d) && ok.inventory.slots[1].d[0].name === 'diamond');
  assert('sanitize 拒绝缺位置', !sanitizePlayerProfile({ ...goodProfile(), position: null }));
  assert('sanitize 拒绝非有限坐标', !sanitizePlayerProfile({ ...goodProfile(), position: { x: 'NaN串', y: 0, z: 0 } }));
  assert('sanitize 拒绝过深坐标', !sanitizePlayerProfile({ ...goodProfile(), position: { x: 0, y: 5000, z: 0 } }));
  assert('sanitize 拒绝盒中盒', !sanitizePlayerProfile({
    ...goodProfile(),
    inventory: { slots: [{ n: 'shulker_box', c: 1, d: [{ n: 'shulker_box', c: 1, d: [] }] }], armor: [] },
  }));
  assert('sanitize 拒绝 armor 超长', !sanitizePlayerProfile({
    ...goodProfile(),
    inventory: { slots: [], armor: [null, null, null, null, null, null] },
  }));
  assert('sanitize 拒绝非对象', !sanitizePlayerProfile('垃圾') && !sanitizePlayerProfile(null));
}

// --- 用例 2：上报收录 → 断线 → 重进下发（核心闭环） ---
const room = `profile-test-${Date.now()}`;
{
  const a = await connect('档案甲');
  send(a, 'create_room', { room, seed: 20260912, mode: 'survival' });
  assert('甲建房', !!(await waitFor(a, (m) => m.t === 'room_created')));

  send(a, 'profile_save', { profile: goodProfile() });
  await sleep(300); // 等服务器收录

  // 未退房强制看内存（走管理 API）：档案已收录
  const list1 = await api('GET', `/room/${encodeURIComponent(room)}/players`);
  assert('上报后档案可查', list1.status === 200 && list1.data.players.length === 1 && list1.data.players[0].nick === '档案甲',
    `status=${list1.status} data=${JSON.stringify(list1.data).slice(0, 120)} token=${adminToken ? '有' : '无'}`);

  a.ws.close(); // 退房 → removePlayer 立即刷盘
  await sleep(300);

  const a2 = await connect('档案甲');
  send(a2, 'join_room', { room });
  assert('重进房间', !!(await waitFor(a2, (m) => m.t === 'room_created' || m.t === 'world_info')));
  const profMsg = await waitFor(a2, (m) => m.t === 'player_profile');
  assert('重进收到 player_profile', !!profMsg && !!profMsg.profile);
  assert('下发档案含背包', !!profMsg && profMsg.profile.inventory.slots[0] && profMsg.profile.inventory.slots[0].n === 'dirt');
  assert('下发档案含盒内容', !!profMsg && profMsg.profile.inventory.slots[1] && Array.isArray(profMsg.profile.inventory.slots[1].d) && profMsg.profile.inventory.slots[1].d[0].name === 'diamond');
  a2.ws.close();
  await sleep(200);
}

// --- 用例 3：脏档案整体拒绝（不下发、不落库） ---
{
  const b = await connect('档案乙');
  send(b, 'join_room', { room });
  await waitFor(b, (m) => m.t === 'room_created' || m.t === 'world_info');

  const bad1 = goodProfile();
  bad1.inventory.slots = '不是数组';
  send(b, 'profile_save', { profile: bad1 });
  const bad2 = goodProfile();
  bad2.position = { x: Infinity, y: 0, z: 0 }; // JSON.stringify(Infinity) → null → safeNum(null)=null? 注意：null → fallback(null) → null → 拒绝
  send(b, 'profile_save', { profile: bad2 });
  await sleep(300);

  const list2 = await api('GET', `/room/${encodeURIComponent(room)}/players`);
  const nicks = list2.data.players.map((p) => p.nick);
  assert('脏档案不入库', list2.status === 200 && !nicks.includes('档案乙'), `当前档案: ${nicks.join(',') || '无'}`);
  b.ws.close();
  await sleep(200);
}

// --- 用例 4：管理 API 清除档案（伪造昵称覆盖的清理入口） ---
{
  const c = await connect('档案丙');
  send(c, 'join_room', { room });
  await waitFor(c, (m) => m.t === 'room_created' || m.t === 'world_info');
  send(c, 'profile_save', { profile: goodProfile() });
  await sleep(300);

  const del = await api('DELETE', `/room/${encodeURIComponent(room)}/players/${encodeURIComponent('档案丙')}`);
  assert('DELETE 清除档案', del.status === 200 && del.data.ok);
  const del2 = await api('DELETE', `/room/${encodeURIComponent(room)}/players/${encodeURIComponent('档案丙')}`);
  assert('重复 DELETE 返回 404', del2.status === 404);

  const d = await connect('档案丁');
  send(d, 'join_room', { room });
  await waitFor(d, (m) => m.t === 'room_created' || m.t === 'world_info');
  const profMsg = await waitFor(d, (m) => m.t === 'player_profile' && m.profile && m.profile.savedAt);
  // 丁没有上报过档案 → 不应收到丙的（已删）也不应收到自己的（从未有）
  assert('已删档案不再下发', !profMsg);
  d.ws.close();
  await sleep(200);
}

// --- 用例 5：store 文件往返（独立 players 目录） ---
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-'));
  store.savePlayerProfiles('往返房间', { 甲: goodProfile() }, tmp);
  const back = store.loadPlayerProfiles('往返房间', tmp);
  assert('档案文件往返一致', back && back['甲'] && back['甲'].position.x === 12.5);
  store.deletePlayerProfiles('往返房间', tmp);
  assert('删除后读回为空', Object.keys(store.loadPlayerProfiles('往返房间', tmp)).length === 0);
  fs.rmSync(tmp, { recursive: true, force: true });
}

// --- 用例 6：换维档案不串位置（dim 不同 → 客户端逻辑职责，服务器只存 dim 字段） ---
{
  const e = await connect('档案戊');
  send(e, 'join_room', { room });
  await waitFor(e, (m) => m.t === 'room_created' || m.t === 'world_info');
  const nether = goodProfile();
  nether.dim = 'nether';
  nether.position = { x: 100, y: 40, z: 100 };
  send(e, 'profile_save', { profile: nether });
  await sleep(300);
  const list = await api('GET', `/room/${encodeURIComponent(room)}/players`);
  const row = list.data.players.find((p) => p.nick === '档案戊');
  assert('异维档案 dim 落库', !!row && row.dim === 'nether');
  e.ws.close();
  await sleep(200);
}

// 清理：房间文件 + 档案文件
store.deleteRoomFile(room);
store.deletePlayerProfiles(room);
store.deleteRoomFile(room.replace('profile-test-', 'profile-test-')); // 幂等兜底

const { total, passed } = counts();
console.log(`\n=== test-profile: ${passed}/${total} 通过 ===`);

} catch (err) {
  assert('[test-profile] 段内未捕获异常', false, (err && err.stack) || String(err));
} finally {
  await closeTrackedSockets();
}
});

// ── test-dim：M4 联机维度同步回归：维度化账本隔离 / 按维度过滤广播 / 换维账本下发 / 快照迁移 ──────────────────────────────────────────────────────────────────────
// test-dim.mjs -- M4 联机维度同步回归：维度化账本隔离 / 按维度过滤广播 / 换维账本下发 / 快照迁移
// 用法：node server/tests/net-lifecycle.mjs（需已启动 node server/index.mjs；run-all-tests.sh 调用）
await isolated(async () => {
const __lib = await import('./test-lib.mjs');
const { assert, ok, finish, configure } = __lib;
configure({ style: 'plain' });
const __sectionBase = __lib.counts();
const counts = () => {
  const c = __lib.counts();
  return { total: c.total - __sectionBase.total, passed: c.passed - __sectionBase.passed, failed: c.failed - __sectionBase.failed };
};
try {
const WebSocket = (await import('./lib/ws-track.mjs')).WebSocket;
const fs = (await import('node:fs')).default;
const path = (await import('node:path')).default;
const { Room } = await import('../room.js');
const { PROTOCOL_VERSION } = await import('../protocol.js');
const { WORLD_DIR } = await import('./lib/server-paths.mjs');


const URL = 'ws://127.0.0.1:3001/ws';

function connect(name) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(URL);
    ws._queue = [];
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', name, version: PROTOCOL_VERSION })));
    ws.on('message', (d) => ws._queue.push(JSON.parse(d.toString())));
    ws.on('error', reject);
    const timer = setInterval(() => {
      const w = ws._queue.find(m => m.t === 'welcome');
      if (w) { clearInterval(timer); resolve({ ws, selfId: w.selfId, queue: ws._queue }); }
    }, 20);
    setTimeout(() => { clearInterval(timer); reject(new Error('timeout waiting welcome')); }, 3000);
  });
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const ROOM = 'dim-ctest-' + Date.now();

const A = await connect('DimA');
A.ws.send(JSON.stringify({ t: 'create_room', seed: 888, mode: 'survival', room: ROOM }));
await sleep(200);
assert('A 建房成功', !!A.queue.find(m => m.t === 'room_created'));

const B = await connect('DimB');
B.ws.send(JSON.stringify({ t: 'join_room', room: ROOM }));
await sleep(250);
assert('B 加入成功（join_info 带 dim=overworld）',
  !!B.queue.find(m => m.t === 'player_join' && m.id === A.selfId && m.dim === 'overworld'));

// ── A 切换到下界 ─────────────────────────────────────────────────────────
A.ws.send(JSON.stringify({ t: 'switch_dimension', dim: 'nether' }));
await sleep(250);
const aDimWorld = A.queue.find(m => m.t === 'dimension_world' && m.dim === 'nether');
assert('A 收到 dimension_world(nether) 账本下发', !!aDimWorld && Array.isArray(aDimWorld.blocks) && Array.isArray(aDimWorld.containers));
const bDimMsg = B.queue.find(m => m.t === 'player_dimension' && m.id === A.selfId);
assert('B 收到 player_dimension(A→nether) 广播', !!bDimMsg && bDimMsg.dim === 'nether');

// ── 账本隔离：A 在下界放方块，B（主世界）不得收到 ────────────────────────
A.ws.send(JSON.stringify({ t: 'block_set', x: 10, y: 70, z: 10, id: 1 }));
await sleep(250);
assert('B 未收到 A 的下界 block_change', !B.queue.some(m => m.t === 'block_change' && m.x === 10 && m.y === 70 && m.z === 10));
assert('发起者 A 不回显自己的 block_change', !A.queue.some(m => m.t === 'block_change' && m.by === A.selfId));

// ── 掉落物维度过滤：A 在下界丢掉落，B（主世界）不得收到 ──────────────────
A.ws.send(JSON.stringify({ t: 'drop_spawn', x: 11, y: 70, z: 11, name: 'dirt', count: 2 }));
await sleep(250);
const bDrop = B.queue.find(m => m.t === 'drop_spawn' && m.name === 'dirt');
assert('B 未收到 A 的下界 drop_spawn', !bDrop);
const aDrop = A.queue.find(m => m.t === 'drop_spawn' && m.name === 'dirt');
assert('A 自己收到 drop_spawn 回执（同维含发起者）', !!aDrop && aDrop.d === 'nether');
const dropId = aDrop ? aDrop.id : -1;

// ── C 加入（主世界）：回放不含 A 的下界方块 ─────────────────────────────
const C = await connect('DimC');
C.ws.send(JSON.stringify({ t: 'join_room', room: ROOM }));
await sleep(300);
assert('C 加入（主世界）回放不含下界方块',
  !C.queue.some(m => (m.t === 'block_change' && m.x === 10 && m.y === 70 && m.z === 10) ||
    (m.t === 'block_change_batch' && (m.list || []).some(it => it[0] === 10 && it[1] === 70 && it[2] === 10))));

// ── C 换到下界：dimension_world 含 A 的下界方块 + 回放同维玩家 A ─────────
C.ws.send(JSON.stringify({ t: 'switch_dimension', dim: 'nether' }));
await sleep(300);
const cDimWorld = C.queue.find(m => m.t === 'dimension_world' && m.dim === 'nether');
const cLedgerHit = !!cDimWorld && cDimWorld.blocks.some(b => b.x === 10 && b.y === 70 && b.z === 10 && b.id === 1);
assert('C 换维账本含 A 的下界方块 (10,70,10)', cLedgerHit);
assert('C 收到同维玩家 A 的 player_join 回放', !!C.queue.find(m => m.t === 'player_join' && m.id === A.selfId && m.dim === 'nether'));

// ── 同维掉落可见 + 跨维拾取拒绝 ────────────────────────────────────────
const cDrop = C.queue.find(m => m.t === 'drop_spawn' && m.name === 'dirt' && m.d === 'nether');
assert('C（同维）收到 A 的下界 drop_spawn', !!cDrop);
C.ws.send(JSON.stringify({ t: 'drop_taken', id: dropId }));
await sleep(250);
assert('A 收到同维 drop_taken（账本移除广播）', !!A.queue.find(m => m.t === 'drop_taken' && m.id === dropId));

// ── 主世界方块与下界互不干扰：B 放方块，A/C（下界）不得收到 ─────────────
B.ws.send(JSON.stringify({ t: 'block_set', x: 20, y: 70, z: 20, id: 4 }));
await sleep(250);
assert('A（下界）未收到 B 的主世界 block_change',
  !A.queue.some(m => m.t === 'block_change' && m.x === 20 && m.y === 70 && m.z === 20));
assert('C（下界）未收到 B 的主世界 block_change',
  !C.queue.some(m => m.t === 'block_change' && m.x === 20 && m.y === 70 && m.z === 20));

// 新加入者 D（主世界）回放含 B 的方块、不含 A 的下界方块
const D = await connect('DimD');
D.ws.send(JSON.stringify({ t: 'join_room', room: ROOM }));
await sleep(300);
// S9：回放改为 block_change_batch（by=0 表示账本回放，元素形状 [x,y,z,id]）
const dReplay = D.queue.filter(m => m.t === 'block_change_batch' && m.by === 0 && m.d === 'overworld');
assert('D（主世界）回放含 B 的方块',
  dReplay.some(m => (m.list || []).some(([x, y, z, id]) => x === 20 && y === 70 && z === 20 && id === 4)));
assert('D 回放不含 A 的下界方块',
  !D.queue.some(m => (m.t === 'block_change' && m.x === 10 && m.y === 70 && m.z === 10) ||
    (m.t === 'block_change_batch' && (m.list || []).some(it => it[0] === 10 && it[1] === 70 && it[2] === 10))));

// ── player_state 按维度过滤 ─────────────────────────────────────────────
const cStateCount = C.queue.filter(m => m.t === 'player_state').length;
B.ws.send(JSON.stringify({ t: 'player_state', x: 1, y: 2, z: 3, yaw: 0, pitch: 0 }));
await sleep(250);
assert('C（下界）未收到 B 的 player_state（主世界）', C.queue.filter(m => m.t === 'player_state').length === cStateCount);

// ── A 切回主世界：账本含 B 的方块 + 回放同维玩家 B ──────────────────────
A.ws.send(JSON.stringify({ t: 'switch_dimension', dim: 'overworld' }));
await sleep(300);
const aBack = A.queue.filter(m => m.t === 'dimension_world' && m.dim === 'overworld').pop();
assert('A 切回主世界账本含 B 的方块', !!aBack && aBack.blocks.some(b => b.x === 20 && b.y === 70 && b.z === 20));
assert('A 收到同维玩家 B 的 player_join 回放', !!A.queue.find(m => m.t === 'player_join' && m.id === B.selfId && m.dim === 'overworld'));

// ── 非法维度拒绝 ───────────────────────────────────────────────────────
const aDimCount = A.queue.filter(m => m.t === 'dimension_world').length;
A.ws.send(JSON.stringify({ t: 'switch_dimension', dim: 'moon' }));
await sleep(250);
assert('非法维度 moon 被拒（无 dimension_world）', A.queue.filter(m => m.t === 'dimension_world').length === aDimCount);
assert('非法维度收到系统提示', !!A.queue.find(m => m.t === 'chat' && m.fromId === 0 && m.text.includes('moon')));

// ── 传送门落点回传（迭代 M2）：switch_dimension.pos 原样回传 dimension_world.pos ──
{
  const cnt0 = A.queue.filter(m => m.t === 'dimension_world').length;
  A.ws.send(JSON.stringify({ t: 'switch_dimension', dim: 'nether', pos: { x: 123, z: -45, portal: 'nether' } }));
  await sleep(300);
  const pw = A.queue.filter(m => m.t === 'dimension_world' && m.dim === 'nether').pop();
  assert('带 pos 换维：dimension_world.pos 原样回传（仅本人）',
    A.queue.filter(m => m.t === 'dimension_world').length === cnt0 + 1 &&
    !!pw && pw.pos && pw.pos.x === 123 && pw.pos.z === -45 && pw.pos.portal === 'nether');
  // 非法 pos 清洗为 null（不落账、不广播他人）
  A.ws.send(JSON.stringify({ t: 'switch_dimension', dim: 'aether', pos: { x: 'bad', z: null } }));
  await sleep(300);
  const pw2 = A.queue.filter(m => m.t === 'dimension_world' && m.dim === 'aether').pop();
  assert('非法 pos 清洗为 null', !!pw2 && pw2.pos === null);
}

// ── 快照落盘：分维度账本进 store ───────────────────────────────────────
// S8：落盘节流后不再依赖固定 sleep——轮询等待快照内容就绪（最多 3s，超时判失败）
const snapPath = path.join(WORLD_DIR, ROOM + '.json');
let snap = null;
for (let t = 0; t < 30 && !snap; t++) {
  await sleep(100);
  try {
    const s = JSON.parse(fs.readFileSync(snapPath, 'utf8'));
    const nb = s.dimensionBlocks && s.dimensionBlocks.nether;
    const ow = s.dimensionBlocks && s.dimensionBlocks.overworld;
    if (nb && nb.some(([k, id]) => k === '10,70,10' && id === 1) &&
        ow && ow.some(([k, id]) => k === '20,70,20' && id === 4)) snap = s;
  } catch {} // 快照尚未落盘/写入中：继续轮询
}
assert('快照含 dimensionBlocks.nether 且有 A 的方块（3s 内落盘）',
  !!snap && snap.dimensionBlocks.nether.some(([k, id]) => k === '10,70,10' && id === 1));
assert('快照含 dimensionBlocks.overworld 且有 B 的方块',
  !!snap && snap.dimensionBlocks.overworld.some(([k, id]) => k === '20,70,20' && id === 4));

// ── Room.restore：旧平铺快照迁移进主世界桶 / 新分维快照直读 ─────────────
{
  const legacy = new Room('legacy-test', null, null);
  legacy.restore({
    seed: 1, time: 0.35,
    blocks: [['1,2,3', 5]],
    containers: [['4,5,6', new Array(27).fill(null).map((_, i) => (i === 0 ? { name: 'bread', count: 1 } : null))]],
    drops: [{ id: 9, name: 'dirt', count: 1, x: 0, y: 0, z: 0, spawnedAt: Date.now() }],
  });
  const ow = legacy.dimensionBlocks.get('overworld');
  assert('旧平铺快照迁移：overworld 桶含方块', !!ow && ow.get('1,2,3') === 5);
  const owc = legacy.dimensionContainers.get('overworld');
  assert('旧平铺快照迁移：overworld 桶含容器', !!owc && !!owc.get('4,5,6'));
  const dr = [...legacy.drops.values()][0];
  assert('旧掉落迁移：dim=overworld', dr && dr.dim === 'overworld');

  const mod = new Room('mod-test', null, null);
  mod.restore({
    seed: 2, time: 0.35,
    dimensionBlocks: { nether: [['7,8,9', 3]] },
    dimensionContainers: {},
    drops: [{ id: 5, name: 'stone', count: 1, x: 1, y: 1, z: 1, dim: 'nether', spawnedAt: Date.now() }],
  });
  assert('新分维快照直读：nether 桶含方块', mod.dimensionBlocks.get('nether')?.get('7,8,9') === 3);
  assert('新掉落恢复：dim=nether', [...mod.drops.values()][0]?.dim === 'nether');
}

// ── 汇总 ───────────────────────────────────────────────────────────────
const { total, passed } = counts();
console.log(passed < total ? `维度联机回归: ${passed}/${total} 通过（FAILED）` : `维度联机回归: ${passed}/${total} 通过`);

} catch (err) {
  assert('[test-dim] 段内未捕获异常', false, (err && err.stack) || String(err));
} finally {
  await closeTrackedSockets();
}
});

const { total, passed } = counts();
console.log(`\nnet-lifecycle: ${passed}/${total} PASS`);
finish();
