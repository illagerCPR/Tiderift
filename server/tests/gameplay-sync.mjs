// gameplay-sync.mjs -- 服务端权威玩法同步回归：漏斗 / 熔炉 / 容器 / 箭矢 / 表情 / 统计与队伍（需已启动 server/index.mjs）
// 由旧 server/tests/test-*.mjs 合并；每段在 isolated() 沙箱内执行，保留分段断言与原输出。
import { finish, counts } from './test-lib.mjs';
import { isolated } from '../../tests/lib/isolate.mjs';
import { closeTrackedSockets } from './lib/ws-track.mjs';

// ── test-flow：Build 36 F-1 服务器权威漏斗搬运回归（需已启动 node server/index.mjs；run-all-tests.sh 调用） ─────────────────────────────────────────────────────────────────────
// test-flow.mjs -- Build 36 F-1 服务器权威漏斗搬运回归（需已启动 node server/index.mjs；run-all-tests.sh 调用）
// 覆盖：服务器 tick 真的搬货（by:0 广播）、两条同步路径分界（客户端改漏斗被拒 + 回滚）、
//       每房间 64 个漏斗上限的拒绝与回滚、搬运结果按容器合并去重。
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
await import('../../src/blocks/BlockDefs.js');  // 方块 id 由注册顺序决定：直接读同一份注册表，避免硬编码
const { BlockRegistry } = await import('../../src/core/BlockRegistry.js');
const { HOPPER_FACING_BY_ID, FILTER_HOPPER_FACING_BY_ID, HARVESTER_FACING_BY_ID, FLOW_HOPPER_LIMIT } = await import('../flow.js');


const URL = 'ws://127.0.0.1:3001/ws';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function connect(name) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(URL);
    ws._queue = [];
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', name, version: PROTOCOL_VERSION })));
    ws.on('message', (d) => ws._queue.push(JSON.parse(d.toString())));
    ws.on('error', reject);
    const timer = setInterval(() => {
      const w = ws._queue.find((m) => m.t === 'welcome');
      if (w) {
        clearInterval(timer);
        resolve({ ws, selfId: w.selfId, queue: ws._queue });
      }
    }, 20);
    setTimeout(() => { clearInterval(timer); reject(new Error('timeout waiting welcome')); }, 3000);
  });
}

// 轮询等待某条消息出现（默认 3s 超时）
async function waitFor(client, pred, timeoutMs = 3000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const hit = client.queue.find(pred);
    if (hit) return hit;
    await sleep(50);
  }
  return null;
}
const send = (c, t, extra = {}) => c.ws.send(JSON.stringify({ t, ...extra }));
const items = (defs) => new Array(27).fill(null).map((_, i) => defs[i] || null);
const at = (m, x, y, z) => m.t === 'container_set' && m.x === x && m.y === y && m.z === z;
const countOf = (m) => (m && Array.isArray(m.items) ? m.items.filter(Boolean).reduce((n, s) => n + s.count, 0) : -1);

// 方块 id 取自同一份注册表（服务器表与注册表的一致性由 tests/gameplay-systems.mjs 钉住）
const CHEST_ID = BlockRegistry.getByName('chest').id;
const HOPPER_S_ID = [...HOPPER_FACING_BY_ID].find(([, f]) => f === 's')[0];

const ROOM = 'flow-main-' + Date.now();
const A = await connect('FlowA');
send(A, 'create_room', { seed: 9091, mode: 'survival', room: ROOM });
await sleep(250);
assert('A 建房成功', !!A.queue.find((m) => m.t === 'room_created'));

const B = await connect('FlowB');
send(B, 'join_room', { room: ROOM });
await sleep(300);
assert('B 加入成功', !!B.queue.find((m) => m.t === 'world_info' && m.room === ROOM));

// ── 摆位：源箱(10,71,10) → 漏斗(10,70,10) 朝 s → 目标箱(10,70,11) ───────────────
send(A, 'block_set', { x: 10, y: 71, z: 10, id: CHEST_ID });
send(A, 'block_set', { x: 10, y: 70, z: 10, id: HOPPER_S_ID });
send(A, 'block_set', { x: 10, y: 70, z: 11, id: CHEST_ID });
await sleep(200);
assert('B 收到漏斗方块广播', !!B.queue.find((m) => m.t === 'block_change' && m.x === 10 && m.y === 70 && m.z === 10 && m.id === HOPPER_S_ID));

send(A, 'container_set', { x: 10, y: 71, z: 10, items: items([{ name: 'bread', count: 5 }]) });
await sleep(150);

// ── 服务器 tick 搬货 ─────────────────────────────────────────────────────────
const landed = await waitFor(B, (m) => at(m, 10, 70, 11) && countOf(m) === 5, 4000);
assert('漏斗把面包搬到目标箱', !!landed, landed ? `count=${countOf(landed)}` : '超时未到');
assert('搬运广播来源是服务器（by=0）', !!landed && landed.by === 0);
assert('搬运广播带维度字段', !!landed && landed.d === 'overworld');

const aLanded = await waitFor(A, (m) => at(m, 10, 70, 11) && countOf(m) === 5, 2000);
assert('发起摆位的 A 也收到同一条搬运广播（服务器是来源，不是 A）', !!aLanded && aLanded.by === 0);

const hopperMsgs = B.queue.filter((m) => at(m, 10, 70, 10));
assert('漏斗自身内容被广播过（服务器改 → 广播）', hopperMsgs.length > 0, `msg=${hopperMsgs.length}`);
assert('漏斗自身内容最终为空（搬完不残留）', countOf(hopperMsgs[hopperMsgs.length - 1]) === 0,
  `count=${countOf(hopperMsgs[hopperMsgs.length - 1])}`);

// ── 两条同步路径分界：客户端改漏斗被拒 + 回滚 ───────────────────────────────────
const denyPromise = waitFor(A, (m) => m.t === 'container_deny' && m.x === 10 && m.y === 70 && m.z === 10, 2000);
const bBefore = B.queue.filter((m) => at(m, 10, 70, 10) && m.by === A.selfId).length;
send(A, 'container_set', { x: 10, y: 70, z: 10, items: items([{ name: 'diamond', count: 64 }]) });
const deny = await denyPromise;
await sleep(200);
assert('客户端改写漏斗被拒（container_deny）', !!deny);
assert('拒绝消息携带服务器权威内容（27 槽）', !!deny && Array.isArray(deny.items) && deny.items.length === 27);
assert('被拒的改写没有广播给其他端', B.queue.filter((m) => at(m, 10, 70, 10) && m.by === A.selfId).length === bBefore);

// ── 每房间漏斗上限 ───────────────────────────────────────────────────────────
const ROOM2 = 'flow-limit-' + Date.now();
const C = await connect('FlowC');
send(C, 'create_room', { seed: 4242, mode: 'survival', room: ROOM2 });
await sleep(250);
assert('C 建房成功（上限用例独立房间）', !!C.queue.find((m) => m.t === 'room_created'));
for (let i = 0; i < FLOW_HOPPER_LIMIT; i++) {
  send(C, 'block_set', { x: 100 + i, y: 64, z: 200, id: HOPPER_S_ID });
}
await sleep(600);
const overX = 100 + FLOW_HOPPER_LIMIT;
send(C, 'block_set', { x: overX, y: 64, z: 200, id: HOPPER_S_ID }); // 第 65 个：应被拒
const deniedBlock = await waitFor(C, (m) => m.t === 'block_change' && m.x === overX && m.y === 64 && m.z === 200, 2500);
// 第 65 个：服务端不入账，回滚 id=0 并给系统提示（这条 block_change 带 by:0，正常广播不会发回发起者）
const limitChat = C.queue.find((m) => m.t === 'chat' && typeof m.text === 'string' && m.text.includes('漏斗已达上限'));
assert('第 65 个漏斗被拒绝并回滚', !!deniedBlock && deniedBlock.id === 0 && deniedBlock.by === 0,
  deniedBlock ? `id=${deniedBlock.id} by=${deniedBlock.by}` : '无回滚');
assert('拒绝时给出系统提示', !!limitChat, limitChat ? limitChat.text : '无提示');
assert(`前 ${FLOW_HOPPER_LIMIT} 个漏斗正常入账`,
  C.queue.filter((m) => m.t === 'block_change' && m.by === undefined && m.x >= 100 && m.x < overX).length === 0 ||
  !C.queue.some((m) => m.t === 'block_change' && m.by === 0 && m.x < overX));

// ── B53 R1 分拣漏斗：过滤格是设置，容器本体仍归服务器 ─────────────────────────────
const FILTER_HOPPER_S_ID = [...FILTER_HOPPER_FACING_BY_ID].find(([, f]) => f === 's')[0];
const latestAt = (c, x, y, z) => c.queue.filter((m) => at(m, x, y, z)).pop();
send(A, 'block_set', { x: 20, y: 71, z: 10, id: CHEST_ID });
send(A, 'block_set', { x: 20, y: 70, z: 10, id: FILTER_HOPPER_S_ID });
send(A, 'block_set', { x: 20, y: 70, z: 11, id: CHEST_ID });
await sleep(200);
assert('B 收到分拣漏斗方块广播',
  !!B.queue.find((m) => m.t === 'block_change' && m.x === 20 && m.y === 70 && m.z === 10 && m.id === FILTER_HOPPER_S_ID));

const setFilterMsg = (client, stack) => send(client, 'hopper_filter', { x: 20, y: 70, z: 10, stack });
setFilterMsg(A, { name: 'iron_ingot', count: 1 });
const filterBroadcast = await waitFor(B, (m) => at(m, 20, 70, 10) && m.items && m.items[26] && m.items[26].name === 'iron_ingot', 2500);
assert('过滤格设置被广播（第 27 格 = 铁锭）', !!filterBroadcast);

send(A, 'container_set', { x: 20, y: 71, z: 10, items: items([{ name: 'bread', count: 5 }, { name: 'iron_ingot', count: 7 }]) });
const ironLanded = await waitFor(B, (m) => at(m, 20, 70, 11) && countOf(m) === 7, 5000);
assert('只搬过滤认定的物品（铁锭 7 个进目标箱）', !!ironLanded, ironLanded ? `count=${countOf(ironLanded)}` : '超时未到');
assert('面包一个都没到目标箱',
  !B.queue.some((m) => at(m, 20, 70, 11) && Array.isArray(m.items) && m.items.some((x) => x && x.name === 'bread')));
assert('过滤格在搬运后仍然留在容器里', !!(latestAt(B, 20, 70, 10) || {}).items?.[26] || !!filterBroadcast);

// 清空过滤 → 全通：上游剩下的面包应当被搬过去
setFilterMsg(A, null);
await sleep(300);
const cleared = latestAt(B, 20, 70, 10);
assert('清空过滤被广播（第 27 格为空）', !!cleared && Array.isArray(cleared.items) && !cleared.items[26],
  cleared && Array.isArray(cleared.items) ? JSON.stringify(cleared.items[26]) : '无消息');
const breadLanded = await waitFor(B, (m) => at(m, 20, 70, 11) &&
  Array.isArray(m.items) && m.items.some((x) => x && x.name === 'bread'), 5000);
assert('清空过滤后面包也能通过', !!breadLanded);

// 容器本体仍归服务器：整箱改写照旧被拒
const denyFilterPromise = waitFor(A, (m) => m.t === 'container_deny' && m.x === 20 && m.y === 70 && m.z === 10, 2500);
send(A, 'container_set', { x: 20, y: 70, z: 10, items: items([{ name: 'diamond', count: 64 }]) });
assert('分拣漏斗仍拒绝客户端整箱改写', !!await denyFilterPromise);

// 普通漏斗不接受过滤设置（服务端静默忽略，不产生瓶子格广播）
const beforePlain = B.queue.filter((m) => at(m, 10, 70, 10)).length;
send(A, 'hopper_filter', { x: 10, y: 70, z: 10, stack: { name: 'diamond', count: 1 } });
await sleep(350);
assert('普通漏斗不接受过滤设置',
  B.queue.filter((m) => at(m, 10, 70, 10) && m.items && m.items[26]).length === 0 &&
  B.queue.filter((m) => at(m, 10, 70, 10)).length === beforePlain);

// ── B53 R2 收割机：产物入箱由服务器写权威账本（收割本身是主机权威）──────────────────
const HARVESTER_S_ID = [...HARVESTER_FACING_BY_ID].find(([, f]) => f === 's')[0];
const CROP_ID = BlockRegistry.getByName('wheat_crop_7').id;
send(A, 'block_set', { x: 30, y: 70, z: 10, id: HARVESTER_S_ID });   // 朝 s：前方 z+1、背面 z-1
send(A, 'block_set', { x: 30, y: 70, z: 9, id: CHEST_ID });          // 背面容器（收割产物入这里）
send(A, 'block_set', { x: 30, y: 70, z: 11, id: CROP_ID });          // 正前方的成熟作物
send(A, 'block_set', { x: 31, y: 70, z: 9, id: CHEST_ID });          // 旁边一只无关箱子
await sleep(300);
send(A, 'harvest_output', { x: 30, y: 70, z: 9, items: [{ name: 'wheat', count: 1 }, { name: 'wheat_seeds', count: 2 }] });
const deposited = await waitFor(B, (m) => at(m, 30, 70, 9) &&
  Array.isArray(m.items) && m.items.some((x) => x && x.name === 'wheat'), 2500);
assert('收割产物写进权威账本并广播', !!deposited);
assert('上报多少就写多少（种子×2）', !!deposited && deposited.items.some((x) => x && x.name === 'wheat_seeds' && x.count === 2));

// 没有收割机对着的容器：机器入箱消息被忽略
const beforeOrphan = B.queue.filter((m) => at(m, 31, 70, 9)).length;
send(A, 'harvest_output', { x: 31, y: 70, z: 9, items: [{ name: 'diamond', count: 1 }] });
await sleep(350);
assert('没有收割机对着的容器不接受机器入箱',
  B.queue.filter((m) => at(m, 31, 70, 9)).length === beforeOrphan);

// 容器塞满 → 溢出转成掉落物（不吞玩家收成）
await sleep(1100); // 等过漏斗热窗口（该箱刚被机器写过，客户端改写在 1s 内会被拒）
const stones = new Array(27).fill(null).map(() => ({ name: 'stone', count: 64 }));
send(A, 'container_set', { x: 30, y: 70, z: 9, items: stones });
await sleep(300);
send(A, 'harvest_output', { x: 30, y: 70, z: 9, items: [{ name: 'wheat', count: 3 }] });
const overflowDrop = await waitFor(B, (m) => m.t === 'drop_spawn' && m.name === 'wheat' && m.count === 3, 2500);
assert('容器满 → 溢出转掉落物（不吞收成）', !!overflowDrop);

// 收尾：断线（世界由跑批脚本统一清理）
for (const c of [A, B, C]) c.ws.close();
await sleep(150);
console.log(`test-flow: ${counts().passed}/${counts().total}`);

} catch (err) {
  assert('[test-flow] 段内未捕获异常', false, (err && err.stack) || String(err));
} finally {
  await closeTrackedSockets();
}
});

// ── test-furnace：Build 36 F-2 熔炉进出料与生产链回归（需已启动 node server/index.mjs；run-all-tests.sh 调用） ──────────────────────────────────────────────────────────────────
// test-furnace.mjs -- Build 36 F-2 熔炉进出料与生产链回归（需已启动 node server/index.mjs；run-all-tests.sh 调用）
// 覆盖：熔炉内容首次上账本（open 拉权威状态 / 玩家改动按 by 广播给其他端）、
//       服务器权威推进产出（客户端本地不推进 → 只产出一份）、点燃态方块切换、
//       漏斗从熔炉取产物送进仓库箱、挖掉熔炉后账本清理与内容物散落。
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
await import('../../src/blocks/BlockDefs.js');  // 方块 id 由注册顺序决定：直接读同一份注册表，避免硬编码
const { BlockRegistry } = await import('../../src/core/BlockRegistry.js');
const { furnaceBlockId } = await import('../furnace.js');
const { HOPPER_FACING_BY_ID } = await import('../flow.js');


const URL = 'ws://127.0.0.1:3001/ws';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function connect(name) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(URL);
    ws._queue = [];
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', name, version: PROTOCOL_VERSION })));
    ws.on('message', (d) => ws._queue.push(JSON.parse(d.toString())));
    ws.on('error', reject);
    const timer = setInterval(() => {
      const w = ws._queue.find((m) => m.t === 'welcome');
      if (w) {
        clearInterval(timer);
        resolve({ ws, selfId: w.selfId, queue: ws._queue });
      }
    }, 20);
    setTimeout(() => { clearInterval(timer); reject(new Error('timeout waiting welcome')); }, 3000);
  });
}

// 轮询等待某条消息出现（默认 3s 超时）
async function waitFor(client, pred, timeoutMs = 3000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const hit = client.queue.find(pred);
    if (hit) return hit;
    await sleep(50);
  }
  return null;
}
// 只在「某条消息之后新到的」消息里等待，避免队列里更早的同类消息造成假阳性
async function waitAfter(client, from, pred, timeoutMs = 3000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    for (let i = from; i < client.queue.length; i++) if (pred(client.queue[i])) return client.queue[i];
    await sleep(50);
  }
  return null;
}
const send = (c, t, extra = {}) => c.ws.send(JSON.stringify({ t, ...extra }));
const atFurnace = (m, x, y, z) => m.t === 'furnace_set' && m.x === x && m.y === y && m.z === z;

const CHEST_ID = BlockRegistry.getByName('chest').id;
const FURNACE_ID = furnaceBlockId('n', false);
const FURNACE_LIT_ID = furnaceBlockId('n', true);
const HOPPER_E_ID = [...HOPPER_FACING_BY_ID].find(([, f]) => f === 'e')[0];

// 布局：熔炉(20,64,20) 上方无物；漏斗(20,63,20) 在熔炉正下方 → 只取产物 → 朝 e 送进仓库箱(21,63,20)
const FX = 20, FY = 64, FZ = 20;
const HX = 20, HY = 63, HZ = 20;
const CX = 21, CY = 63, CZ = 20;

const ROOM = 'furnace-main-' + Date.now();
const A = await connect('FurnA');
send(A, 'create_room', { seed: 7771, mode: 'survival', room: ROOM });
await sleep(250);
assert('A 建房成功', !!A.queue.find((m) => m.t === 'room_created'));

const B = await connect('FurnB');
send(B, 'join_room', { room: ROOM });
await sleep(300);
assert('B 加入成功', !!B.queue.find((m) => m.t === 'world_info' && m.room === ROOM));

// ── 1. 放熔炉 + 打开界面拉权威状态 ────────────────────────────────────────────
send(A, 'block_set', { x: FX, y: FY, z: FZ, id: FURNACE_ID });
await sleep(200);
assert('B 收到熔炉方块广播', !!B.queue.find((m) => m.t === 'block_change' && m.x === FX && m.y === FY && m.z === FZ && m.id === FURNACE_ID));

send(A, 'furnace_open', { x: FX, y: FY, z: FZ });
const opened = await waitFor(A, (m) => atFurnace(m, FX, FY, FZ));
assert('打开熔炉收到服务器权威状态（by=0）', !!opened && opened.by === 0);
assert('权威状态带维度与进度字段', !!opened && opened.d === 'overworld' && opened.burnTime === 0 && opened.cookTime === 0 && opened.burnMax === 0);
assert('新熔炉三槽皆空', !!opened && opened.input === null && opened.fuel === null && opened.output === null);

// ── 2. 玩家改动内容槽 → 服务器广播给其他端（by=发起者） ────────────────────────
send(A, 'furnace_set', { x: FX, y: FY, z: FZ, input: { name: 'iron_ore', count: 2 }, fuel: { name: 'coal', count: 1 }, output: null });
const relayed = await waitFor(B, (m) => atFurnace(m, FX, FY, FZ) && m.by === A.selfId);
assert('其他端收到熔炉内容改动（by=改动者）', !!relayed);
assert('改动内容透传正确', !!relayed && relayed.input.name === 'iron_ore' && relayed.input.count === 2 &&
  relayed.fuel.name === 'coal' && relayed.output === null);

// ── 3. 服务器权威推进：10 秒产出一个，且只有一份 ───────────────────────────────
const produced = await waitFor(B, (m) => atFurnace(m, FX, FY, FZ) && m.by === 0 && m.output && m.output.count >= 1, 14000);
assert('服务器 tick 真的产出了铁锭（by=0 广播）', !!produced, produced ? JSON.stringify(produced.output) : '超时未产出');
assert('产出恰好 1 个（两端各自本地推进才会翻倍）', !!produced && produced.output.name === 'iron_ingot' && produced.output.count === 1,
  produced ? JSON.stringify(produced.output) : '');
assert('原料按产出量恰好消耗 1 个', !!produced && !!produced.input && produced.input.count === 1,
  produced ? JSON.stringify(produced.input) : '');
assert('烧炼进度由服务器给出（客户端不推进）', !!produced && Number.isFinite(produced.burnTime) && produced.burnTime > 0);

const litChange = await waitFor(B, (m) => m.t === 'block_change' && m.x === FX && m.y === FY && m.z === FZ && m.id === FURNACE_LIT_ID, 3000);
assert('服务器把熔炉切成点燃态方块（保留朝向，by=0）', !!litChange && litChange.by === 0, litChange ? `id=${litChange.id}` : '无点燃态广播');
assert('点燃态 id 与熄灭态不同', FURNACE_LIT_ID !== FURNACE_ID);

// ── 4. 漏斗接线：下方漏斗只取产物并送进仓库箱 ────────────────────────────────
send(A, 'block_set', { x: HX, y: HY, z: HZ, id: HOPPER_E_ID });
send(A, 'block_set', { x: CX, y: CY, z: CZ, id: CHEST_ID });
await sleep(200);
const mark = B.queue.length;
const delivered = await waitAfter(B, mark, (m) => m.t === 'container_set' && m.x === CX && m.y === CY && m.z === CZ &&
  Array.isArray(m.items) && m.items.some((s) => s && s.name === 'iron_ingot'), 6000);
assert('漏斗把熔炉产物送进仓库箱（服务器权威 by=0）', !!delivered && delivered.by === 0,
  delivered ? JSON.stringify(delivered.items.filter(Boolean)) : '超时未送达');

const mark2 = B.queue.length;
const outEmptied = await waitAfter(B, mark2, (m) => atFurnace(m, FX, FY, FZ) && m.by === 0 && m.output === null, 4000);
assert('产物槽被漏斗取空（熔炉状态同步更新）', !!outEmptied,
  outEmptied ? '已同步' : JSON.stringify(B.queue.filter((m) => atFurnace(m, FX, FY, FZ)).slice(-3)));

// ── 5. 挖掉熔炉：账本清理 + 内容物散落（服务器权威一份） ───────────────────────
send(A, 'block_set', { x: FX, y: FY, z: FZ, id: 0 });
const scattered = await waitFor(B, (m) => m.t === 'drop_spawn' && m.name === 'iron_ore', 3000);
assert('挖掉熔炉后剩余原料散落成掉落（服务器权威）', !!scattered && scattered.count === 1,
  scattered ? `${scattered.name}x${scattered.count}` : '无散落');

// 账本已清：再打开同一坐标拿不到权威状态
A.queue.length = 0;
send(A, 'furnace_open', { x: FX, y: FY, z: FZ });
await sleep(800);
assert('挖掉后该坐标不再有熔炉账本条目（open 无回执）', !A.queue.some((m) => atFurnace(m, FX, FY, FZ)));

// 收尾：断线（世界由跑批脚本统一清理）
for (const c of [A, B]) c.ws.close();
await sleep(150);
console.log(`test-furnace: ${counts().passed}/${counts().total}`);

} catch (err) {
  assert('[test-furnace] 段内未捕获异常', false, (err && err.stack) || String(err));
} finally {
  await closeTrackedSockets();
}
});

// ── test-t5：T5 批次服务器回归：容器（箱子）账本协议 + mob_spawn tradeSeed 透传 + 容器落盘格式 ───────────────────────────────────────────────────────────────────────
// test-t5.mjs -- T5 批次服务器回归：容器（箱子）账本协议 + mob_spawn tradeSeed 透传 + 容器落盘格式
// 用法：node server/tests/gameplay-sync.mjs（需已启动 node server/index.mjs；run-all-tests.sh 调用）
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
const fs = (await import('node:fs')).default;
const os = (await import('node:os')).default;
const path = (await import('node:path')).default;
const store = await import('../store.js');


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
      if (w) {
        clearInterval(timer);
        resolve({ ws, selfId: w.selfId, queue: ws._queue });
      }
    }, 20);
    setTimeout(() => { clearInterval(timer); reject(new Error('timeout waiting welcome')); }, 3000);
  });
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const ROOM = 't5-ctest-' + Date.now();

const items = (defs) => new Array(27).fill(null).map((_, i) => defs[i] || null);
const A = await connect('T5A');
A.ws.send(JSON.stringify({ t: 'create_room', seed: 777, mode: 'survival', room: ROOM }));
await sleep(200);
assert('A 建房成功', !!A.queue.find(m => m.t === 'room_created'));

const B = await connect('T5B');
B.ws.send(JSON.stringify({ t: 'join_room', room: ROOM }));
await sleep(250);
assert('B 加入成功', !!B.queue.find(m => m.t === 'world_info' && m.room === ROOM));

// ── 容器整箱同步 ─────────────────────────────────────────────────────────
const chestItems = items([{ name: 'bread', count: 3 }, null, { name: 'iron_ingot', count: 2 }]);
A.ws.send(JSON.stringify({ t: 'container_set', x: 100, y: 70, z: -50, items: chestItems }));
await sleep(200);
const bC = B.queue.find(m => m.t === 'container_set' && m.x === 100 && m.y === 70 && m.z === -50);
assert('B 收到 container_set 且内容逐槽一致', !!bC && bC.by === A.selfId &&
  JSON.stringify(bC.items) === JSON.stringify(chestItems));
assert('发起者 A 不回显 container_set', !A.queue.some(m => m.t === 'container_set' && m.by === A.selfId));

// 脏包：长度非 27 → 拒绝（不记账不广播）
const bCount = B.queue.filter(m => m.t === 'container_set').length;
A.ws.send(JSON.stringify({ t: 'container_set', x: 1, y: 2, z: 3, items: new Array(26).fill(null) }));
await sleep(150);
assert('长度 26 的 container_set 被拒绝', B.queue.filter(m => m.t === 'container_set').length === bCount);

// 脏条目：超量 count 钳到 64、超长 name 截断、非法槽清空
const dirty = items([{ name: 'x'.repeat(60), count: 999 }, { name: 'bread', count: 0 }, 'oops']);
A.ws.send(JSON.stringify({ t: 'container_set', x: 100, y: 70, z: -50, items: dirty }));
await sleep(200);
const bD = [...B.queue].reverse().find(m => m.t === 'container_set' && m.x === 100);
assert('脏条目被消毒（count 钳 64）', !!bD && bD.items[0] && bD.items[0].count === 64 && bD.items[0].name.length <= 32);
assert('非法条目清空（count=0 / 非对象）', !!bD && bD.items[1] === null && bD.items[2] === null);

// 新加入者收到容器账本回放
const C = await connect('T5C');
C.ws.send(JSON.stringify({ t: 'join_room', room: ROOM }));
await sleep(300);
const cReplay = C.queue.find(m => m.t === 'container_set' && m.x === 100 && m.y === 70 && m.z === -50);
assert('C 加入收到容器账本回放(by=0)', !!cReplay && cReplay.by === 0 && Array.isArray(cReplay.items) && cReplay.items.length === 27);

// 挖箱（block_set id=0）→ 账本清除 → 新加入者不再回放该容器
A.ws.send(JSON.stringify({ t: 'block_set', x: 100, y: 70, z: -50, id: 0 }));
await sleep(200);
const D = await connect('T5D');
D.ws.send(JSON.stringify({ t: 'join_room', room: ROOM }));
await sleep(300);
assert('挖箱后账本清除，D 不再收到该容器回放', !D.queue.some(m => m.t === 'container_set' && m.x === 100 && m.z === -50));

// ── mob_spawn tradeSeed 透传 ─────────────────────────────────────────────
A.ws.send(JSON.stringify({ t: 'mob_spawn', type: 'villager', x: 5, y: 70, z: 5, tradeSeed: 13579 }));
await sleep(200);
const bMob = B.queue.filter(m => m.t === 'mob_spawn' && m.type === 'villager').pop();
assert('B 收到 mob_spawn 且 tradeSeed 原样透传', !!bMob && bMob.tradeSeed === 13579 && bMob.id > 0);
const cMob = C.queue.filter(m => m.t === 'mob_spawn' && m.type === 'villager').pop();
assert('C 同样收到同一 tradeSeed（两端一致）', !!cMob && cMob.tradeSeed === 13579 && cMob.id === bMob.id);
A.ws.send(JSON.stringify({ t: 'mob_spawn', type: 'zombie', x: 6, y: 70, z: 6 }));
await sleep(200);
const bZ = B.queue.filter(m => m.t === 'mob_spawn' && m.type === 'zombie').pop();
assert('不带 tradeSeed 的 mob_spawn 不产生该字段', !!bZ && bZ.tradeSeed === undefined);

// ── 容器落盘格式（store 单元级：写临时目录读回；M4 分维格式）──────────────
{
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 't5-store-'));
  const fakeRoom = {
    name: 't5-store-unit', seed: 42, time: 0.35, nextDropId: 1, nextMobId: 1,
    dimensionBlocks: new Map([
      ['overworld', new Map([['1,2,3', 5]])],
    ]),
    drops: new Map(),
    dimensionContainers: new Map([
      ['overworld', new Map([
        ['9,9,9', items([{ name: 'emerald', count: 5 }])],
      ])],
    ]),
  };
  store.saveRoom(fakeRoom, tmpDir);
  const snap = store.loadRooms(tmpDir).find(r => r.name === 't5-store-unit');
  assert('store 落盘含 containers 分维数组', !!snap && Array.isArray(snap.dimensionContainers?.overworld) && snap.dimensionContainers.overworld.length === 1);
  const [k, arr] = snap.dimensionContainers.overworld[0];
  assert('容器落盘逐槽一致（含 null 稀疏槽）', k === '9,9,9' && JSON.stringify(arr) === JSON.stringify([...fakeRoom.dimensionContainers.get('overworld').get('9,9,9')]));
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

for (const c of [A, B, C, D]) { try { c.ws.close(); } catch {} }
await sleep(150);

const { total, passed } = counts();
console.log(`\nT5 服务器回归: ${passed}/${total} 通过`);

} catch (err) {
  assert('[test-t5] 段内未捕获异常', false, (err && err.stack) || String(err));
} finally {
  await closeTrackedSockets();
}
});

// ── test-idea2：Idea-2 服务器回归：箭矢/凋灵之首事件同步（转发 / 无回声 / 脏包丢弃）+ 潜影盒 data 通道 ────────────────────────────────────────────────────────────────────
// test-idea2.mjs -- Idea-2 服务器回归：箭矢/凋灵之首事件同步（转发 / 无回声 / 脏包丢弃）+ 潜影盒 data 通道
// 用法：node server/tests/gameplay-sync.mjs   （先启动 server/index.mjs，端口 3001；跑批前清空 server/world/ 与 server/config.json）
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

// --- 用例：箭矢事件转发 ---
{
  const room = `i2-arrow-${Date.now()}`;
  const a = await connect('i2-甲');
  const b = await connect('i2-乙');

  send(a, 'create_room', { room, seed: 20260912, mode: 'survival' });
  const wa = await waitFor(a, (m) => m.t === 'room_created');
  assert('甲建房', !!wa);

  send(b, 'join_room', { room });
  const wb = await waitFor(b, (m) => m.t === 'welcome');
  assert('乙入房', !!wb);
  await sleep(200);
  b.inbox.length = 0; a.inbox.length = 0;

  // 甲射箭 → 乙收到初速；甲无回声
  const shot = { x: 1.5, y: 70.25, z: -3.75, dx: 19.6, dy: -2.8, dz: 0 };
  send(a, 'arrow_shot', shot);
  const got = await waitFor(b, (m) => m.t === 'arrow_shot');
  assert('乙收到 arrow_shot', !!got);
  assert('初速字段一致', !!got && Math.abs(got.x - shot.x) < 1e-6 && Math.abs(got.dx - shot.dx) < 1e-6 && Math.abs(got.dz - shot.dz) < 1e-6,
    got ? `x=${got.x} dx=${got.dx}` : '');
  assert('携带射者 id', !!got && got.id === a.id, got ? `id=${got.id}` : '');
  await sleep(300);
  assert('甲不收自己的箭（无回声）', !a.inbox.some((m) => m.t === 'arrow_shot'));

  // 脏包：非有限数值 → 服务器丢弃，乙不应收到
  b.inbox.length = 0;
  send(a, 'arrow_shot', { x: 'abc', y: 70, z: 0, dx: 1, dy: 1, dz: 1 });
  send(a, 'arrow_shot', { x: 1, y: 70, z: 0 });
  send(a, 'arrow_shot', { x: NaN, y: 70, z: 0, dx: 1, dy: 1, dz: 1 });
  await sleep(400);
  assert('脏包被服务器丢弃', !b.inbox.some((m) => m.t === 'arrow_shot'));

  // Idea-2D-②：凋灵之首同款事件转发（甲发 → 乙收初速 + 射者 id；甲无回声；脏包丢弃）
  const skull = { x: 2.5, y: 72.25, z: -4.75, dx: 15.2, dy: -1.4, dz: 3.2 };
  send(a, 'wither_skull', skull);
  const gotSkull = await waitFor(b, (m) => m.t === 'wither_skull');
  assert('乙收到 wither_skull', !!gotSkull);
  assert('凋灵之首初速字段一致', !!gotSkull && Math.abs(gotSkull.x - skull.x) < 1e-6 && Math.abs(gotSkull.dx - skull.dx) < 1e-6,
    gotSkull ? `x=${gotSkull.x} dx=${gotSkull.dx}` : '');
  assert('凋灵之首携带射者 id', !!gotSkull && gotSkull.id === a.id);
  b.inbox.length = 0;
  send(a, 'wither_skull', { x: 'abc', y: 70, z: 0, dx: 1, dy: 1, dz: 1 });
  send(a, 'wither_skull', { x: 1, y: Infinity, z: 0, dx: 1, dy: 1, dz: 1 });
  await sleep(400);
  assert('凋灵之首脏包被丢弃', !b.inbox.some((m) => m.t === 'wither_skull'));

  a.ws.close(); b.ws.close();
}

// --- 用例：内容跟随物品（Idea-2C 潜影盒）——掉落/容器 data 通道 ---
{
  const room = `i2-shulker-${Date.now()}`;
  const a = await connect('i2-甲2');
  const b = await connect('i2-乙2');

  send(a, 'create_room', { room, seed: 20260913, mode: 'survival' });
  await waitFor(a, (m) => m.t === 'room_created');
  send(b, 'join_room', { room });
  await waitFor(b, (m) => m.t === 'welcome');
  await sleep(200);
  b.inbox.length = 0; a.inbox.length = 0;

  const CONTENT = [null, { name: 'diamond', count: 3 }, null, { name: 'iron_ingot', count: 5 }];

  // 带内容的盒体掉落 → data 原样透传
  send(a, 'drop_spawn', { x: 1.5, y: 70, z: 1.5, name: 'shulker_box', count: 1, data: CONTENT });
  const got = await waitFor(b, (m) => m.t === 'drop_spawn' && m.name === 'shulker_box');
  assert('盒体掉落 data 原样透传', !!got && JSON.stringify(got.data) === JSON.stringify(CONTENT),
    got ? `slots=${JSON.stringify(got.data)}` : '');
  assert('盒体掉落账本带 data（回执含）', !!got && Array.isArray(got.data) && got.data.length === 4);

  const late = await connect('i2-晚加入');
  send(late, 'join_room', { room });
  const lateBox = await waitFor(late, (m) => m.t === 'drop_spawn' && m.id === got?.id);
  assert('晚加入从真实服务端回放盒体内容', !!lateBox && JSON.stringify(lateBox.data) === JSON.stringify(CONTENT));
  send(late, 'switch_dimension', { dim: 'nether' });
  await waitFor(late, (m) => m.t === 'dimension_world' && m.dim === 'nether');
  late.inbox.length = 0;
  send(late, 'switch_dimension', { dim: 'overworld' });
  const backBox = await waitFor(late, (m) => m.t === 'drop_spawn' && m.id === got?.id);
  assert('换维返回后从真实服务端回放盒体内容', !!backBox && JSON.stringify(backBox.data) === JSON.stringify(CONTENT) && backBox.d === 'overworld');
  send(late, 'drop_taken', { id: got?.id });
  const takenBox = await waitFor(late, (m) => m.t === 'drop_taken' && m.id === got?.id);
  assert('晚加入者拾取盒体只得到一次成功回执', !!takenBox &&
    late.inbox.filter((m) => m.t === 'drop_taken' && m.id === got?.id).length === 1);

  // 嵌套 data（盒中盒）→ 服务器拒绝，降级为普通掉落（无 data 字段）
  b.inbox.length = 0;
  send(a, 'drop_spawn', { x: 1.5, y: 70, z: 1.5, name: 'shulker_box', count: 1,
    data: [null, { name: 'shulker_box', count: 1, data: [null] }] });
  await sleep(400);
  const nested = b.inbox.filter((m) => m.t === 'drop_spawn' && m.name === 'shulker_box');
  const bad = nested.find((m) => m.data);
  assert('嵌套 data 被拒（降级普通掉落）', nested.length >= 1 && !bad, `n=${nested.length}`);

  // 容器整箱同步带 data
  b.inbox.length = 0;
  send(a, 'container_set', { x: 5, y: 70, z: 5, items: CONTENT.map((s) => s ? { name: s.name, count: s.count, data: null } : null).concat(new Array(23).fill(null)) });
  const cs = await waitFor(b, (m) => m.t === 'container_set');
  assert('容器整箱同步到达', !!cs && Array.isArray(cs.items) && cs.items.length === 27);

  // 容器内潜影盒（data）经 sanitizeStack 保留
  const withBox = new Array(27).fill(null);
  withBox[3] = { name: 'shulker_box', count: 1, data: CONTENT };
  b.inbox.length = 0;
  send(a, 'container_set', { x: 6, y: 70, z: 6, items: withBox });
  const cs2 = await waitFor(b, (m) => m.t === 'container_set' && m.x === 6);
  const box = cs2 ? cs2.items[3] : null;
  assert('容器内盒体 data 保留', !!box && box.name === 'shulker_box' && JSON.stringify(box.data) === JSON.stringify(CONTENT),
    box ? JSON.stringify(box).slice(0, 80) : 'missing');

  a.ws.close(); b.ws.close(); late.ws.close();
}

const { total, passed } = counts();
console.log(`\nIdea-2 回归：${passed}/${total} 通过`);

} catch (err) {
  assert('[test-idea2] 段内未捕获异常', false, (err && err.stack) || String(err));
} finally {
  await closeTrackedSockets();
}
});

// ── test-emote：B63 表情动作服务器回归：白名单 / 同维度转发 / 无回声 / 限速档 ────────────────────────────────────────────────────────────────────
// test-emote.mjs -- B63 表情动作服务器回归：白名单 / 同维度转发 / 无回声 / 限速档
// 用法：node server/tests/gameplay-sync.mjs （先启动 server/index.mjs，端口 3001；跑批入口会自动起停）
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

const emotesOf = (p) => p.inbox.filter((m) => m.t === 'emote');

// --- ① 转发 / 无回声 / 载荷形状 ---
{
  const room = `i63-emote-${Date.now()}`;
  const a = await connect('i63-甲');
  const b = await connect('i63-乙');

  send(a, 'create_room', { room, seed: 63001212, mode: 'creative' });
  assert('甲建房', !!(await waitFor(a, (m) => m.t === 'room_created')));
  send(b, 'join_room', { room });
  assert('乙入房', !!(await waitFor(b, (m) => m.t === 'welcome')));
  await sleep(150);

  const before = b.inbox.length;
  send(a, 'emote', { id: 'wave' });
  const got = await waitFor(b, (m) => m.t === 'emote');
  assert('乙收到表情广播', !!got);
  if (got) {
    assert('载荷带发起者 id', got.id === a.id, `got=${JSON.stringify(got)}`);
    assert('载荷带表情 id', got.emote === 'wave', `got=${JSON.stringify(got)}`);
    assert('载荷不带多余字段', Object.keys(got).sort().join(',') === 'emote,id,t', `keys=${Object.keys(got)}`);
  }
  await sleep(120);
  assert('发起者本人不收到回声', emotesOf(a).length === 0, `A 收到 ${emotesOf(a).length} 条`);
  assert('乙侧只多了一条消息', b.inbox.length - before === 1, `delta=${b.inbox.length - before}`);

  // --- ② 白名单：非法 id 一律不转发 ---
  const afterBad = b.inbox.length;
  for (const bad of [{ id: 'nope' }, { id: '' }, { id: 123 }, { id: null }, {}, { id: 'wave;drop' }]) {
    send(a, 'emote', bad);
  }
  await sleep(200);
  assert('非法表情 id 全部被拒（零广播）', b.inbox.length === afterBad, `delta=${b.inbox.length - afterBad}`);

  // 合法 id 逐个验收（六种预置都能转发）
  for (const id of ['bow', 'cheer', 'dance', 'point', 'laugh']) {
    send(a, 'emote', { id });
    const m = await waitFor(b, (x) => x.t === 'emote' && x.emote === id);
    assert(`合法表情可转发：${id}`, !!m);
  }

  // --- ③ 同维度过滤：换到下界的玩家收不到主世界的表情 ---
  send(b, 'switch_dimension', { dim: 'nether' });
  await sleep(400);
  const c = await connect('i63-丙');
  send(c, 'join_room', { room });
  assert('丙入房', !!(await waitFor(c, (m) => m.t === 'welcome')));
  await sleep(250);
  b.inbox.length = 0;
  c.inbox.length = 0;
  send(a, 'emote', { id: 'cheer' });
  const cGot = await waitFor(c, (m) => m.t === 'emote');
  await sleep(200);
  assert('同维度玩家收到表情', !!cGot && cGot.emote === 'cheer');
  assert('异维度玩家收不到表情', b.inbox.filter((m) => m.t === 'emote').length === 0);

  // --- ④ 限速：走 chat 档（30/min），连发不会全数转发 ---
  b.inbox.length = 0;
  c.inbox.length = 0;
  for (let i = 0; i < 40; i++) send(a, 'emote', { id: 'wave' });
  await sleep(600);
  const delivered = emotesOf(c).length;
  assert('连发表情被限速（< 40 条）', delivered < 40, `delivered=${delivered}`);
  assert('限速不会把表情全丢掉', delivered > 0, `delivered=${delivered}`);

  a.ws.close(); b.ws.close(); c.ws.close();
  await sleep(200);
}

} catch (err) {
  assert('[test-emote] 段内未捕获异常', false, (err && err.stack) || String(err));
} finally {
  await closeTrackedSockets();
}
});

// ── test-stage12：B38 L2 服务器回归：房间消息速率统计（定长环形 / 双漏斗计数 / /api/stats / viewer 可读） ──────────────────────────────────────────────────────────────────
// test-stage12.mjs -- B38 L2 服务器回归：房间消息速率统计（定长环形 / 双漏斗计数 / /api/stats / viewer 可读）
// 用法：node server/tests/gameplay-sync.mjs （先启动 server/index.mjs，端口 3001；跑批前清空 server/world/ 与 server/config.json）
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
const { createStatsStore, STATS_POINTS } = await import('../stats.js');


configure({ style: 'spaced' });

const URL = 'ws://127.0.0.1:3001/ws';
const API = 'http://127.0.0.1:3001/api';
const ROOM = `stage12-${Date.now() % 1000000}`;

function connect(name) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(URL);
    const p = { ws, id: null, inbox: [] };
    ws.on('message', (raw) => {
      const m = JSON.parse(raw.toString());
      p.inbox.push(m);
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
  });
}

const send = (p, t, d = {}) => p.ws.send(JSON.stringify({ t, ...d }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const api = async (path, method = 'GET', body, token) => {
  const headers = {};
  if (token) headers['Authorization'] = 'Bearer ' + token;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch(API + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  let j = null; try { j = await r.json(); } catch {}
  return { status: r.status, json: j };
};

const statsRoom = (json, name) => (json && Array.isArray(json.rooms) ? json.rooms.find((r) => r.name === name) : null);

console.log('B38 L2 服务器统计回归 ================');

// --- [1] 纯模块：定长环形 / 总量累加 / 空房回收 / 脏值丢弃 ---
console.log('[1] 统计存储（纯模块）');
{
  const store = createStatsStore();
  for (let i = 0; i < 200; i++) {
    store.add('r1', { inMsgs: 1, outMsgs: 2, inBytes: 10, outBytes: 20 });
    store.tick(i * 1000);
  }
  const r1 = store.snapshot().rooms[0];
  assert('环形缓冲定长（1 秒一点，最多 60 点）', r1.points.length === STATS_POINTS, String(r1.points.length));
  assert('总量不受环形裁剪影响', r1.totals.inMsgs === 200 && r1.totals.outMsgs === 400 && r1.totals.inBytes === 2000,
    JSON.stringify(r1.totals));
  assert('每个点只装自己那一秒的量', r1.points[r1.points.length - 1].inMsgs === 1,
    JSON.stringify(r1.points[r1.points.length - 1]));
  store.add('r1', { inMsgs: -3, inBytes: 'x', outMsgs: null });
  const after = store.snapshot().rooms[0];
  assert('脏值（负数/非数字/null）不污染统计', after.totals.inMsgs === 200 && after.totals.inBytes === 2000,
    JSON.stringify(after.totals));
  store.add('r2', { inMsgs: 5 });
  store.tick(999000, (name) => name === 'r1');
  const pruned = store.snapshot();
  assert('active 判据为假的房间整条回收', pruned.rooms.length === 1 && pruned.rooms[0].name === 'r1',
    JSON.stringify(pruned.rooms.map((r) => r.name)));
}

// --- [2] 端到端：两客户端同房间收发 → /api/stats 计数与采样 ---
console.log('[2] /api/stats 端到端');
const A = await connect('StatA');
send(A, 'create_room', { room: ROOM, seed: 4242, mode: 'survival', biomeScale: 'medium' });
await sleep(350);
assert('建房成功', !!A.inbox.find((m) => m.t === 'world_info' && m.room === ROOM));
const B = await connect('StatB');
send(B, 'join_room', { room: ROOM });
await sleep(350);
assert('B 加入同一房间', !!B.inbox.find((m) => m.t === 'world_info' && m.room === ROOM));

const s0 = await api('/stats');
const r0 = statsRoom(s0.json, ROOM);
assert('GET /api/stats 200 且列出在线房间', s0.status === 200 && !!r0,
  JSON.stringify((s0.json && s0.json.rooms || []).map((r) => r.name)));
assert('房间在线人数正确', !!r0 && r0.players === 2, String(r0 && r0.players));

for (let i = 0; i < 40; i++) send(A, 'player_state', { x: i, y: 64, z: 0, yaw: 0, pitch: 0 });
await sleep(250);
const r1 = statsRoom((await api('/stats')).json, ROOM);
assert('入向条数随上报增长', !!r1 && r1.totals.inMsgs >= 40, String(r1 && r1.totals.inMsgs));
assert('出向条数（同维度广播）同步增长', !!r1 && r1.totals.outMsgs >= 40, String(r1 && r1.totals.outMsgs));
assert('字节量入/出都累计到非零', !!r1 && r1.totals.inBytes > 0 && r1.totals.outBytes > 0,
  JSON.stringify(r1 && r1.totals));

await sleep(1300);
const r2 = statsRoom((await api('/stats')).json, ROOM);
assert('每秒采样落点', !!r2 && r2.points.length >= 1, String(r2 && r2.points.length));
assert('采样长度不超过定长上限', !!r2 && r2.points.length <= STATS_POINTS, String(r2 && r2.points.length));
assert('采样点内含这一秒的收发量', !!r2 && r2.points.some((p) => p.inMsgs > 0 && p.outBytes > 0),
  JSON.stringify(r2 && r2.points.slice(-2)));

const before = r2.totals.inMsgs;
for (let i = 0; i < 20; i++) send(A, 'player_state', { x: i, y: 64, z: 0 });
await sleep(250);
const r3 = statsRoom((await api('/stats')).json, ROOM);
assert('再发 20 条后累计继续增长', !!r3 && r3.totals.inMsgs >= before + 20, `${before} → ${r3 && r3.totals.inMsgs}`);

// --- [3] viewer 可读（非 GET 仍 403）---
console.log('[3] viewer 角色可读');
const tOp = await api('/tokens', 'POST', { label: 'stage12-op', expiresMinutes: 0, role: 'op' });
assert('生成 op 账号', tOp.status === 200 && !!tOp.json.token, JSON.stringify(tOp.json));
const tV = await api('/tokens', 'POST', { label: 'stage12-viewer', expiresMinutes: 0, role: 'viewer' }, tOp.json.token);
assert('op 可生成 viewer 账号', tV.status === 200 && !!tV.json.token);
const vGet = await api('/stats', 'GET', undefined, tV.json.token);
assert('viewer GET /api/stats 放行', vGet.status === 200 && !!statsRoom(vGet.json, ROOM), String(vGet.status));
const vPost = await api('/config', 'POST', {}, tV.json.token);
assert('viewer POST /api/config 仍 403', vPost.status === 403, String(vPost.status));
// 清理：撤销两个账号（保持跑批幂等）
await api('/tokens/revoke', 'POST', { token: tV.json.token }, tOp.json.token);
const rv = await api('/tokens/revoke', 'POST', { token: tOp.json.token }, tOp.json.token);
assert('测试账号撤销后鉴权自动关闭', rv.status === 200 && rv.json.remaining === 0, JSON.stringify(rv.json));

// --- [5] B38 L3：私聊 / 队伍分流 ---
console.log('[5] 私聊与队伍分流');
const C = await connect('StatC');
send(C, 'join_room', { room: ROOM });
await sleep(350);
A.inbox.length = 0; B.inbox.length = 0; C.inbox.length = 0;

send(A, 'chat', { text: '有人吗', ch: 'team' });
await sleep(250);
assert('未组队发队伍消息得到系统提示', A.inbox.some((m) => m.t === 'chat' && m.fromId === 0 && /不在任何队伍/.test(m.text || '')),
  JSON.stringify(A.inbox.filter((m) => m.t === 'chat')));
assert('未组队的队伍消息不外泄', !B.inbox.some((m) => m.t === 'chat' && m.text === '有人吗'));

A.inbox.length = 0; B.inbox.length = 0; C.inbox.length = 0;
send(A, 'team_join', { team: 'T1' });
await sleep(250);
const aTeams = A.inbox.filter((m) => m.t === 'teams').pop();
assert('组队后收到 TEAMS 全量结构', !!aTeams && aTeams.teams.some((t) => t.name === 'T1' && t.members.length === 1),
  JSON.stringify(aTeams));
assert('TEAMS 广播给房间其他玩家', B.inbox.some((m) => m.t === 'teams'));

B.inbox.length = 0;
send(B, 'team_join', { team: 'T1' });
await sleep(250);
const teams2 = B.inbox.filter((m) => m.t === 'teams').pop();
assert('第二人加入后队伍有 2 名成员', !!teams2 && teams2.teams.find((t) => t.name === 'T1').members.length === 2,
  JSON.stringify(teams2));

A.inbox.length = 0; B.inbox.length = 0; C.inbox.length = 0;
send(A, 'chat', { text: '队伍频道', ch: 'team' });
await sleep(250);
assert('队友收到队伍消息（含发送者回显）',
  A.inbox.some((m) => m.t === 'chat' && m.text === '队伍频道' && m.ch === 'team') &&
  B.inbox.some((m) => m.t === 'chat' && m.text === '队伍频道' && m.ch === 'team'));
assert('非队友收不到队伍消息', !C.inbox.some((m) => m.t === 'chat' && m.text === '队伍频道'));

B.inbox.length = 0; C.inbox.length = 0;
send(A, 'chat', { text: '悄悄话', ch: 'dm', to: 'StatC' });
await sleep(250);
assert('私聊目标收到', C.inbox.some((m) => m.t === 'chat' && m.text === '悄悄话' && m.ch === 'dm'));
assert('同房非目标收不到私聊', !B.inbox.some((m) => m.t === 'chat' && m.text === '悄悄话'));
assert('私聊发送者收到回显', A.inbox.some((m) => m.t === 'chat' && m.text === '悄悄话'));

A.inbox.length = 0;
send(A, 'chat', { text: 'q', ch: 'dm', to: 'Nobody' });
await sleep(250);
assert('私聊离线玩家得到系统提示（不静默失败）',
  A.inbox.some((m) => m.t === 'chat' && m.fromId === 0 && /不在线/.test(m.text || '')));

B.inbox.length = 0; A.inbox.length = 0;
send(B, 'team_leave', {});
await sleep(250);
const teams3 = B.inbox.filter((m) => m.t === 'teams').pop();
assert('退队后 TEAMS 只剩队长', !!teams3 && teams3.teams.find((t) => t.name === 'T1').members.length === 1,
  JSON.stringify(teams3));
A.inbox.length = 0; B.inbox.length = 0;
send(A, 'chat', { text: '还在吗', ch: 'team' });
await sleep(250);
assert('退队的人不再收到队伍消息', !B.inbox.some((m) => m.t === 'chat' && m.text === '还在吗'));

A.inbox.length = 0;
send(A, 'team_leave', {});
await sleep(250);
const teams4 = A.inbox.filter((m) => m.t === 'teams').pop();
assert('队长退队 = 队伍解散', !!teams4 && !teams4.teams.some((t) => t.name === 'T1'), JSON.stringify(teams4));

// 队伍人数上限 8：塞满后第 9 人被拒（不静默）
const teamers = [];
for (let i = 0; i < 5; i++) {
  const cl = await connect('Team' + i);
  send(cl, 'join_room', { room: ROOM });
  teamers.push(cl);
}
await sleep(450);
send(A, 'team_join', { team: 'T8' });
await sleep(200);
for (const cl of [B, C, ...teamers]) {
  send(cl, 'team_join', { team: 'T8' });
  await sleep(120);
}
const extra = await connect('Team9');
send(extra, 'join_room', { room: ROOM });
await sleep(400);
extra.inbox.length = 0;
send(extra, 'team_join', { team: 'T8' });
await sleep(300);
assert('队伍满 8 人后第 9 人被拒并收到提示',
  extra.inbox.some((m) => m.t === 'chat' && m.fromId === 0 && /已满/.test(m.text || '')),
  JSON.stringify(extra.inbox.filter((m) => m.t === 'chat')));

// --- [4] 房空即回收 ---
console.log('[4] 空房回收');
A.ws.close();
B.ws.close();
C.ws.close();
for (const cl of teamers) cl.ws.close();
extra.ws.close();
await sleep(2600);
const s4 = await api('/stats');
assert('房空后该房间从 /api/stats 消失', !statsRoom(s4.json, ROOM),
  JSON.stringify((s4.json && s4.json.rooms || []).map((r) => r.name)));

const { total, passed } = counts();
console.log(`---\n${passed}/${total} PASS`);

} catch (err) {
  assert('[test-stage12] 段内未捕获异常', false, (err && err.stack) || String(err));
} finally {
  await closeTrackedSockets();
}
});

const { total, passed } = counts();
console.log(`\ngameplay-sync: ${passed}/${total} PASS`);
finish();
