// extra-content.mjs -- 额外内容（工业 / 魔法 / 组合矩阵）服务端回归（需已启动 server/index.mjs）
// 由旧 server/tests/test-*.mjs 合并；每段在 isolated() 沙箱内执行，保留分段断言与原输出。
import { finish, counts } from './test-lib.mjs';
import { isolated } from '../../tests/lib/isolate.mjs';
import { closeTrackedSockets } from './lib/ws-track.mjs';

// ── test-extra-content：Build 51 R2 额外内容世界清单（服务器权威）回归 ────────────────────────────────────────────────────────────
// test-extra-content.mjs -- Build 51 R2 额外内容世界清单（服务器权威）回归
// 覆盖：① Room 纯模块（快照恢复/旧快照双关/未知 schema 拒绝/快照落盘/能力判定）
//       ② 端到端（首次固定、重复创建不覆盖、加入忽略本地草稿、重建保留、换房继承）
//       ③ 能力协商（旧客户端/能力不足客户端被拒；双关房间旧客户端可进）
//       ④ 隐式创建（加入不存在房间用草稿）与断线恢复到不存在房间被中止
// 用法：node server/tests/extra-content.mjs（先启动 server/index.mjs，端口 3001）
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
const { Room } = await import('../room.js');
const store = await import('../store.js');


configure({ style: 'spaced' });

const WS_URL = 'ws://127.0.0.1:3001/ws';
const STAMP = Date.now().toString(36);
const ROOM_A = `extra-a-${STAMP}`;
const ROOM_B = `extra-b-${STAMP}`;
const ROOM_C = `extra-c-${STAMP}`;

// ── 连接工具（capabilities 可选：模拟旧客户端不传 extras） ──────────────────
function connect(name, caps) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(WS_URL);
    const p = { ws, id: null, name, inbox: [], waiters: [], closed: false, kicked: null };
    ws.on('message', (raw) => {
      let m;
      try { m = JSON.parse(raw.toString()); } catch { return; }
      p.inbox.push(m);
      if (m.t === 'kicked') p.kicked = m.reason || '被拒绝';
      for (let i = p.waiters.length - 1; i >= 0; i--) {
        if (p.waiters[i](m)) p.waiters.splice(i, 1);
      }
    });
    const hello = { t: 'hello', name, version: PROTOCOL_VERSION };
    if (caps !== undefined) hello.extras = caps;
    ws.on('open', () => ws.send(JSON.stringify(hello)));
    ws.on('message', function h(raw) {
      const m = JSON.parse(raw.toString());
      if (m.t === 'welcome') { ws.off('message', h); p.id = m.selfId; resolve(p); }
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
    const timer = setTimeout(() => resolve(null), timeout);
    p.waiters.push((m) => { if (pred(m)) { clearTimeout(timer); resolve(m); return true; } return false; });
  });
}

const waitWorldInfo = (p) => waitFor(p, (m) => m.t === 'world_info');
const BOTH = { schema: 1, ids: ['industry', 'magic'] };
const LEGACY = undefined;      // 旧客户端：HELLO 不带 extras
const NO_CAPS = { schema: 1, ids: [] }; // 新客户端但一个内容都不支持（模拟落后版本）
const norm = (m) => ({ industry: !!(m && m.industry), magic: !!(m && m.magic) });
const CONNS = []; // 全部已建连接：收尾统一关闭（服务器按 socket 关闭清理玩家）

function track(p) { CONNS.push(p); return p; }

// ══════════════════════════════════════════════════════════════════════════
// ① Room 纯模块
// ══════════════════════════════════════════════════════════════════════════
{
  const capsOf = (ids) => ({ schema: 1, ids: new Set(ids) });

  // 旧快照（无字段）→ 双关
  const old = new Room('pure-old');
  old.restore({ seed: 42, biomeScale: 'small' });
  assert('旧快照无清单字段 → 回落双关', old.extraContent.industry === false && old.extraContent.magic === false);
  assert('旧快照不标记为损坏', old.extraBroken === false);

  // 带清单的快照 → 原样恢复
  const kept = new Room('pure-kept');
  kept.restore({ seed: 7, extraContent: { schema: 1, industry: true, magic: false } });
  assert('快照清单恢复（工业）', kept.extraContent.industry === true && kept.extraContent.magic === false);

  // 未知 schema → 拒绝加入（extraBroken），不静默降级
  const broken = new Room('pure-broken');
  broken.restore({ seed: 9, extraContent: { schema: 2, industry: true, magic: true } });
  assert('未知 schema 快照标记 extraBroken', broken.extraBroken === true);
  assert('未知 schema 快照不启用任何内容', broken.extraContent.industry === false && broken.extraContent.magic === false);

  // 快照序列化携带清单
  const snap = store.roomSnapshot(kept);
  assert('roomSnapshot 携带 extraContent', snap.extraContent && snap.extraContent.industry === true);

  // 能力判定
  const room = new Room('pure-caps');
  room.extraContent = { schema: 1, industry: true, magic: true };
  assert('能力齐备 → 无拒绝项', room.unsupportedExtras({ extraCaps: capsOf(['industry', 'magic']) }).length === 0);
  const partial = room.unsupportedExtras({ extraCaps: capsOf(['industry']) });
  assert('能力不足 → 报告缺魔法', partial.length === 1 && partial[0] === 'magic');
  assert('旧客户端（无能力声明）→ 两个都缺',
    room.unsupportedExtras({}).length === 2);
  room.extraContent = { schema: 1, industry: false, magic: false };
  assert('双关房间旧客户端可进', room.unsupportedExtras({}).length === 0);
}

// ══════════════════════════════════════════════════════════════════════════
// ② 端到端：首次固定 / 不覆盖 / 忽略草稿 / 重建保留 / 换房继承
// ══════════════════════════════════════════════════════════════════════════
const host = track(await connect(`host-${STAMP}`, BOTH));
send(host, 'create_room', {
  room: ROOM_A, seed: 424242, mode: 'creative', biomeScale: 'small',
  extraContent: { schema: 1, industry: true, magic: false },
});
const wi1 = await waitWorldInfo(host);
assert('建房 WORLD_INFO 带清单', !!wi1);
assert('首次开房采用建房者清单（工业）', norm(wi1 && wi1.extraContent).industry === true
  && norm(wi1 && wi1.extraContent).magic === false);

// 另一人重复「创建」同名房间，草稿不同 → 沿用首次清单
const dup = track(await connect(`dup-${STAMP}`, BOTH));
send(dup, 'create_room', { room: ROOM_A, seed: 999, mode: 'survival', extraContent: { schema: 1, industry: false, magic: true } });
const wi2 = await waitWorldInfo(dup);
assert('重复创建不覆盖房间清单', norm(wi2 && wi2.extraContent).industry === true
  && norm(wi2 && wi2.extraContent).magic === false);
assert('重复创建不覆盖种子', wi2 && wi2.seed === 424242);

// 加入已有房间，草稿不同 → 完全忽略
const joiner = track(await connect(`join-${STAMP}`, BOTH));
send(joiner, 'join_room', { room: ROOM_A, extraContent: { schema: 1, industry: false, magic: true } });
const wi3 = await waitWorldInfo(joiner);
assert('加入已有房间忽略本地草稿', norm(wi3 && wi3.extraContent).industry === true
  && norm(wi3 && wi3.extraContent).magic === false);

// 重建世界：地形与账本重置，清单保留
host.inbox.length = 0;
send(host, 'world_reset', {});
const wiReset = await waitFor(host, (m) => m.t === 'world_info' && m.restart === true);
assert('重建世界保留清单', norm(wiReset && wiReset.extraContent).industry === true
  && norm(wiReset && wiReset.extraContent).magic === false);
assert('重建世界换了种子', !!wiReset && wiReset.seed !== 424242);

// 换房到不存在的新房间 → 继承当前房间清单
joiner.inbox.length = 0;
send(joiner, 'chat', { text: `/room ${ROOM_B}` });
const wiSwitch = await waitFor(joiner, (m) => m.t === 'world_info' && m.room === ROOM_B);
assert('换房到新房间继承清单', norm(wiSwitch && wiSwitch.extraContent).industry === true
  && norm(wiSwitch && wiSwitch.extraContent).magic === false);

// ══════════════════════════════════════════════════════════════════════════
// ③ 能力协商：旧客户端 / 能力不足客户端
// ══════════════════════════════════════════════════════════════════════════
{
  const legacy = track(await connect(`legacy-${STAMP}`, LEGACY));
  send(legacy, 'join_room', { room: ROOM_A });
  const kicked = await waitFor(legacy, (m) => m.t === 'kicked');
  assert('旧客户端被拒绝进入启用内容的房间', !!kicked);
  assert('拒绝原因点名缺失内容', !!kicked && String(kicked.reason).includes('工业'));

  const weak = track(await connect(`weak-${STAMP}`, NO_CAPS));
  send(weak, 'join_room', { room: ROOM_A });
  const kicked2 = await waitFor(weak, (m) => m.t === 'kicked');
  assert('能力不足客户端被拒绝', !!kicked2 && String(kicked2.reason).includes('工业'));

  // 双关房间：旧客户端仍可进入（默认体验不变）
  const vanilla = track(await connect(`vanilla-${STAMP}`, BOTH));
  send(vanilla, 'create_room', { room: ROOM_C, seed: 5, mode: 'creative', extraContent: { schema: 1 } });
  await waitWorldInfo(vanilla);
  const legacy2 = track(await connect(`legacy2-${STAMP}`, LEGACY));
  send(legacy2, 'join_room', { room: ROOM_C });
  const wiLegacy = await waitWorldInfo(legacy2);
  assert('双关房间旧客户端可正常加入', !!wiLegacy && norm(wiLegacy.extraContent).industry === false
    && norm(wiLegacy.extraContent).magic === false);
}

// ══════════════════════════════════════════════════════════════════════════
// ④ 隐式创建与断线恢复
// ══════════════════════════════════════════════════════════════════════════
{
  const NEW_ROOM = `extra-new-${STAMP}`;
  const imp = track(await connect(`implicit-${STAMP}`, BOTH));
  send(imp, 'join_room', { room: NEW_ROOM, extraContent: { schema: 1, industry: false, magic: true } });
  const wi = await waitWorldInfo(imp);
  assert('加入不存在房间 → 隐式创建采用草稿', norm(wi && wi.extraContent).magic === true
    && norm(wi && wi.extraContent).industry === false);

  // 断线恢复到不存在的房间：中止恢复（不借恢复包造新规则世界）
  const ghost = track(await connect(`ghost-${STAMP}`, BOTH));
  send(ghost, 'join_room', {
    room: `extra-ghost-${STAMP}`, recoveryId: 'recover-abc', resumeDim: 'overworld',
    resumePos: { x: 0, y: 64, z: 0, yaw: 0, pitch: 0 },
    extraContent: { schema: 1, industry: true, magic: true },
  });
  const kickedGhost = await waitFor(ghost, (m) => m.t === 'kicked');
  assert('恢复到不存在的房间被中止', !!kickedGhost && String(kickedGhost.reason).includes('房间世界已不存在'));
}

// ══════════════════════════════════════════════════════════════════════════
// ⑤ 落盘：清单进快照，重启后一致
// ══════════════════════════════════════════════════════════════════════════
{
  await sleep(200); // 让 save() 落盘
  const rooms = store.loadRooms();
  const saved = rooms.find((r) => r.name === ROOM_A);
  assert('房间世界已落盘', !!saved);
  assert('落盘快照携带清单', !!saved && !!saved.extraContent && saved.extraContent.industry === true);
  const revived = new Room(ROOM_A);
  revived.restore(saved);
  assert('重启恢复后清单一致', revived.extraContent.industry === true && revived.extraContent.magic === false);
}

// 收尾：断开全部连接（服务器按 socket 关闭清理玩家与队伍）
for (const p of CONNS) { try { p.ws.close(); } catch {} }

await sleep(100);
const { total, passed } = counts();
console.log('');
console.log(`${passed}/${total} PASS`);

} catch (err) {
  assert('[test-extra-content] 段内未捕获异常', false, (err && err.stack) || String(err));
} finally {
  await closeTrackedSockets();
}
});

// ── test-industry：Build 51 R3 潮工（工业）服务器权威回归 ─────────────────────────────────────────────────────────────────
// test-industry.mjs -- Build 51 R3 潮工（工业）服务器权威回归
// 覆盖：① 未启用工业的世界拒绝工业方块写入（回滚）
//       ② 放锅炉/轴/碎石机的方块账本 + 投料/取物动作的权威回执
//       ③ 服务器 tick 真的产生产物（客户端不推进，这里只看服务器回执）
//       ④ 两人同时取物不复制（一份产物只能被取走一次）
//       ⑤ 拆机器 → 方块消失 + 剩余内容散落
//       ⑥ 落盘快照携带工业账本，重启恢复后一致
//       ⑦ B52：机器界面协议（INDUSTRY_OPEN 权威状态+网络摘要 / 指定槽位 / 切割机 / 离合闸通断）
// 用法：node server/tests/extra-content.mjs（先启动 server/index.mjs，端口 3001）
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
const { Room } = await import('../room.js');
const store = await import('../store.js');


configure({ style: 'spaced' });

const WS_URL = 'ws://127.0.0.1:3001/ws';
const STAMP = Date.now().toString(36);
const ROOM_ON = `ind-on-${STAMP}`;
const ROOM_OFF = `ind-off-${STAMP}`;
const BOTH = { schema: 1, ids: ['industry', 'magic'] };

// 方块 id（与 BlockDefs 注册顺序一致，tests/extra-content.mjs 有钉值断言）
const ID = { boiler: 224, shaft: 225, crusher: 226, cutter: 228, clutch: 229, air: 0 };
const BX = 8, BY = 70, BZ = 8; // 测试用坐标（远离出生点即可）

const CONNS = [];
function connect(name, caps = BOTH) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(WS_URL);
    const p = { ws, id: null, name, inbox: [], waiters: [], kicked: null };
    ws.on('message', (raw) => {
      let m;
      try { m = JSON.parse(raw.toString()); } catch { return; }
      p.inbox.push(m);
      if (m.t === 'kicked') p.kicked = m.reason || '被拒绝';
      for (let i = p.waiters.length - 1; i >= 0; i--) {
        if (p.waiters[i](m)) p.waiters.splice(i, 1);
      }
    });
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', name, version: PROTOCOL_VERSION, extras: caps })));
    ws.on('message', function h(raw) {
      const m = JSON.parse(raw.toString());
      if (m.t === 'welcome') { ws.off('message', h); p.id = m.selfId; CONNS.push(p); resolve(p); }
    });
    ws.on('error', reject);
  });
}

const send = (p, t, d = {}) => p.ws.send(JSON.stringify({ t, ...d }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function waitFor(p, pred, timeout = 3000) {
  return new Promise((resolve) => {
    const hit = p.inbox.find(pred);
    if (hit) return resolve(hit);
    const timer = setTimeout(() => resolve(null), timeout);
    p.waiters.push((m) => { if (pred(m)) { clearTimeout(timer); resolve(m); return true; } return false; });
  });
}

// 等一条带 res 的工业回执（只发给动作发起者）；先清空收件箱，避免匹配到上一条回执
const waitRes = (p, timeout = 3000) => {
  p.waiters.length = 0;
  p.inbox.length = 0;
  return waitFor(p, (m) => m.t === 'industry_state' && !!m.res, timeout);
};

async function act(p, x, y, z, op, name = null, count = 1, slot = null) {
  p.inbox.length = 0;
  send(p, 'industry_action', { x, y, z, op, name, count, ...(slot ? { slot } : {}) });
  return waitRes(p);
}

function place(p, x, y, z, id) { send(p, 'block_set', { x, y, z, id }); }
const key = (x, y, z) => `${x},${y},${z}`;

// ══════════════════════════════════════════════════════════════════════════
// ① 未启用工业的房间：拒绝工业方块写入（回滚为空气）
// ══════════════════════════════════════════════════════════════════════════
{
  const p = await connect(`off-${STAMP}`);
  send(p, 'create_room', { room: ROOM_OFF, seed: 111, mode: 'creative', extraContent: { schema: 1 } });
  const wi = await waitFor(p, (m) => m.t === 'world_info');
  assert('双关房间创建成功', !!wi && !!wi.extraContent && wi.extraContent.industry === false);
  p.inbox.length = 0;
  place(p, BX, BY, BZ, ID.boiler);
  const rollback = await waitFor(p, (m) => m.t === 'block_change' && m.x === BX && m.y === BY && m.z === BZ);
  assert('未启用工业：方块写入被拒绝并回滚', !!rollback && rollback.id === 0);
  // 动作也无效（账本里没有这台机器）
  const res = await act(p, BX, BY, BZ, 'insert', 'coal', 1);
  assert('未启用工业：机器动作被忽略（无回执）', !res);
  try { p.ws.close(); } catch {}
}

// ══════════════════════════════════════════════════════════════════════════
// ②/③ 启用工业：放机器 → 投料 → 服务器 tick 产生产物
// ══════════════════════════════════════════════════════════════════════════
const host = await connect(`host-${STAMP}`);
{
  send(host, 'create_room', { room: ROOM_ON, seed: 222, mode: 'creative', extraContent: { schema: 1, industry: true } });
  const wi = await waitFor(host, (m) => m.t === 'world_info');
  assert('启用工业的房间创建成功', !!wi && wi.extraContent.industry === true);

  place(host, BX, BY, BZ, ID.boiler);          // 锅炉
  place(host, BX + 1, BY, BZ, ID.shaft);       // 轴
  place(host, BX + 2, BY, BZ, ID.crusher);     // 碎石机
  await sleep(300);

  // 投燃料 + 水 + 圆石
  const r1 = await act(host, BX, BY, BZ, 'insert', 'coal', 2);
  assert('投燃料回执 inserted', !!r1 && r1.res.code === 'inserted' && r1.res.applied === 2);
  assert('锅炉状态含燃料', !!r1 && r1.state.fuel && r1.state.fuel.name === 'coal' && r1.state.fuel.count === 2);
  const r2 = await act(host, BX, BY, BZ, 'insert', 'water_bucket', 2);
  assert('投桶装水回执 inserted', !!r2 && r2.res.code === 'inserted');
  const r3 = await act(host, BX + 2, BY, BZ, 'insert', 'cobblestone', 4);
  assert('碎石机收圆石', !!r3 && r3.res.code === 'inserted' && r3.state.input.count === 4);
  const bad = await act(host, BX + 2, BY, BZ, 'insert', 'diamond', 1);
  assert('碎石机拒收不可加工物品', !!bad && bad.res.code === 'invalid');

  // 服务器 tick 推进锅炉（点火需要至少一个 tick）
  await sleep(1200);
  const afterBurn = await act(host, BX, BY, BZ, 'extract', null, 1);
  assert('锅炉点火后产出空桶（服务器权威）', !!afterBurn && afterBurn.res.code === 'extracted'
    && afterBurn.res.items[0].name === 'bucket');
  assert('水桶已被消耗（1 个）', !afterBurn.state.water || afterBurn.state.water.count === 1);

  // 等满效率碾完一个圆石（4 秒）
  await sleep(4500);
  const take = await act(host, BX + 2, BY, BZ, 'extract', null, 1);
  assert('碎石机产出了砾石', !!take && take.res.code === 'extracted' && take.res.items[0].name === 'gravel');
  await sleep(4500); // 下一个 4 秒周期
  const take2 = await act(host, BX + 2, BY, BZ, 'extract', null, 1);
  assert('第二块砾石也已产出（服务器持续推进）', !!take2 && take2.res.code === 'extracted');
}

// ══════════════════════════════════════════════════════════════════════════
// ④ 两人同时取物不复制
// ══════════════════════════════════════════════════════════════════════════
{
  // 重放一台全新的碎石机（清空槽位与进度），保证"恰好一份产物"的确定性场景
  place(host, BX + 2, BY, BZ, ID.air);
  await sleep(200);
  place(host, BX + 2, BY, BZ, ID.crusher);
  await sleep(300);
  const guest = await connect(`guest-${STAMP}`);
  send(guest, 'join_room', { room: ROOM_ON });
  const wi = await waitFor(guest, (m) => m.t === 'world_info');
  assert('第二人加入启用工业的房间', !!wi && wi.extraContent.industry === true);
  // 只喂一个圆石 → 5 秒后正好 1 份砾石
  await act(host, BX + 2, BY, BZ, 'insert', 'cobblestone', 1);
  await sleep(5000);
  guest.inbox.length = 0;
  send(guest, 'industry_action', { x: BX + 2, y: BY, z: BZ, op: 'extract', count: 1 });
  const g1 = await waitRes(guest);
  send(host, 'industry_action', { x: BX + 2, y: BY, z: BZ, op: 'extract', count: 64 });
  const h1 = await waitRes(host);
  const grabbed = (g1 && g1.res.ok ? g1.res.applied : 0) + (h1 && h1.res.ok ? h1.res.applied : 0);
  assert('两人同抢一份产物：总量恰好 1（不复制）', grabbed === 1, `grabbed=${grabbed}`);
  assert('后到者拿到 empty 回执', !!h1 && (h1.res.code === 'empty' || !h1.res.ok));
  try { guest.ws.close(); } catch {}
}

// ══════════════════════════════════════════════════════════════════════════
// ⑤ 拆机器 → 方块消失 + 剩余内容散落
// ══════════════════════════════════════════════════════════════════════════
{
  host.inbox.length = 0;
  place(host, BX, BY, BZ, ID.air); // 挖掉锅炉
  const drop = await waitFor(host, (m) => m.t === 'drop_spawn', 3000);
  assert('拆锅炉后剩余内容散落', !!drop && (drop.name === 'coal' || drop.name === 'bucket' || drop.name === 'water_bucket'));
  // 账本条目应已删除：再投料不会再起炉
  const orphan = await act(host, BX, BY, BZ, 'insert', 'coal', 1);
  assert('锅炉账本已清（幽灵机器不会复活）', !orphan);
}

// ══════════════════════════════════════════════════════════════════════════
// ⑦ B52：机器界面协议（打开拉状态 / 指定槽位 / 切割机 / 离合闸）
// ══════════════════════════════════════════════════════════════════════════
{
  // 打开机器界面：定向回一条不带 res 的权威状态 + 网络摘要
  async function openAt(p, x, y, z, timeout = 2500) {
    p.inbox.length = 0;
    p.waiters.length = 0;
    send(p, 'industry_open', { x, y, z });
    return waitFor(p, (m) => m.t === 'industry_state' && m.x === x && m.y === y && m.z === z && !m.res, timeout);
  }
  const CZ = BZ + 4; // 与前面测试错开的一排
  place(host, BX, BY, CZ, ID.boiler);
  place(host, BX + 1, BY, CZ, ID.shaft);
  place(host, BX + 2, BY, CZ, ID.cutter);
  await sleep(300);
  const c1 = await act(host, BX, BY, CZ, 'insert', 'coal', 2);
  const c2 = await act(host, BX, BY, CZ, 'insert', 'water_bucket', 2);
  assert('切割线：锅炉投料成功', !!c1 && c1.res.code === 'inserted' && !!c2 && c2.res.code === 'inserted');

  // 指定槽位投料（机器界面点输入槽）+ 背包槽位回显
  host.inbox.length = 0;
  send(host, 'industry_action', { x: BX + 2, y: BY, z: CZ, op: 'insert', slot: 'input', name: 'oak_log', count: 4, inv: 5 });
  const c3 = await waitRes(host);
  assert('指定输入槽投原木', !!c3 && c3.res.code === 'inserted' && c3.res.applied === 4);
  assert('回执回显背包槽位（客户端扣料用）', !!c3 && c3.res.inv === 5);
  const c4 = await act(host, BX + 2, BY, CZ, 'insert', 'oak_log', 1, 'bonus');
  assert('副产槽只出不进（指定槽位被拒）', !!c4 && c4.res.code === 'invalid');

  // 界面打开：拿到状态与网络摘要
  await sleep(400);
  const opened = await openAt(host, BX + 2, BY, CZ);
  assert('INDUSTRY_OPEN 回一条权威状态（无 res）', !!opened && !!opened.state);
  assert('INDUSTRY_OPEN 带网络摘要', !!opened && !!opened.net && opened.net.nodes >= 3);
  assert('网络供给来自在烧锅炉', !!opened && opened.net.supply > 0);

  // 等切割完成，按指定槽位取主产物
  await sleep(3600);
  const cut = await act(host, BX + 2, BY, CZ, 'extract', null, 64, 'output');
  assert('切割机产出木板（按槽位取出）', !!cut && cut.res.code === 'extracted' && cut.res.items[0].name === 'oak_planks');
  const wrongSlot = await act(host, BX + 2, BY, CZ, 'extract', null, 1, 'water');
  assert('切割机没有 water 槽（非法槽位被拒）', !!wrongSlot && wrongSlot.res.code === 'invalid');

  // 离合闸：串在锅炉与碎石机之间，断开 → 下游无供给
  const DZ = BZ + 8;
  place(host, BX, BY, DZ, ID.boiler);
  place(host, BX + 1, BY, DZ, ID.shaft);
  place(host, BX + 2, BY, DZ, ID.clutch);
  place(host, BX + 3, BY, DZ, ID.crusher);
  await sleep(300);
  await act(host, BX, BY, DZ, 'insert', 'coal', 2);
  await act(host, BX, BY, DZ, 'insert', 'water_bucket', 2);
  await sleep(500);
  const supplyOn = await openAt(host, BX + 3, BY, DZ);
  assert('离合闸接通：下游有潮压', !!supplyOn && !!supplyOn.net && supplyOn.net.supply > 0);
  const tog = await act(host, BX + 2, BY, DZ, 'toggle');
  assert('离合闸手动拨到断开（服务器回执 switched）', !!tog && tog.res.code === 'switched');
  const supplyOff = await openAt(host, BX + 3, BY, DZ);
  assert('离合闸断开：下游没有潮压（网络被锯断）', !!supplyOff && !!supplyOff.net && supplyOff.net.supply === 0);

  // 红石信号优先：手动拨回接通后，通电仍为断开
  await act(host, BX + 2, BY, DZ, 'toggle');
  const signalAt = async (on) => {
    host.inbox.length = 0;
    send(host, 'industry_action', { x: BX + 2, y: BY, z: DZ, op: 'signal', on });
    return waitRes(host);
  };
  const sigOn = await signalAt(true);
  assert('红石信号写入回执', !!sigOn && sigOn.res.code === 'switched');
  const supplySig = await openAt(host, BX + 3, BY, DZ);
  assert('红石信号优先：手动接通也被切断', !!supplySig && !!supplySig.net && supplySig.net.supply === 0);
  await signalAt(false);
  const supplyBack = await openAt(host, BX + 3, BY, DZ);
  assert('红石断电后恢复手动接通', !!supplyBack && !!supplyBack.net && supplyBack.net.supply > 0);
}

// ══════════════════════════════════════════════════════════════════════════
// ⑥ 落盘 / 恢复
// ══════════════════════════════════════════════════════════════════════════
{
  await sleep(600);
  const rooms = store.loadRooms();
  const saved = rooms.find((r) => r.name === ROOM_ON);
  assert('房间世界已落盘', !!saved);
  assert('快照携带工业账本', !!saved && !!saved.dimensionIndustry && Array.isArray(saved.dimensionIndustry.overworld));
  const revived = new Room(ROOM_ON);
  revived.restore(saved);
  const states = revived.dimensionIndustry.get('overworld') || new Map();
  assert('重启恢复后碎石机账本仍在', states.has(key(BX + 2, BY, BZ)),
    [...states.keys()].join('|'));
  assert('重启恢复后锅炉账本已删除（方块也没了）', !states.has(key(BX, BY, BZ)));
  const st = states.get(key(BX + 2, BY, BZ));
  assert('恢复的状态种类正确', !!st && st.kind === 'crusher');
}

// ══════════════════════════════════════════════════════════════════════════
// ⑧ B53 R3：超额网络放置回滚（超限拒绝放置，不静默截断网络）
// ══════════════════════════════════════════════════════════════════════════
{
  // 一条朝 +x 的直线：127 节轴 + 末端一台锅炉 = 恰好 128 节点（锅炉可 openAt 读网络摘要）
  const NX = 40, NY = 70, NZ = 40;
  for (let i = 0; i < 127; i++) place(host, NX + i, NY, NZ, ID.shaft);
  place(host, NX + 127, NY, NZ, ID.boiler);
  await sleep(1200);
  // 第 129 节：服务器必须拒绝并把该格回滚成空气（by:0 的权威回写）
  host.inbox.length = 0;
  place(host, NX + 128, NY, NZ, ID.shaft);
  const denied = await waitFor(host, (m) => m.t === 'block_change' && m.x === NX + 128 && m.y === NY && m.z === NZ, 2500);
  assert('第 129 节轴被拒绝并回滚', !!denied && denied.id === 0 && denied.by === 0,
    denied ? `id=${denied.id} by=${denied.by}` : '无回滚');
  await sleep(200); // 系统提示与回写是两条消息，等一拍再找
  const limitChat = host.inbox.find((m) => m.t === 'chat' && typeof m.text === 'string' && m.text.includes('128'));
  assert('拒绝时给出网络过长的系统提示', !!limitChat, limitChat ? limitChat.text : '无提示');
  // 已建成的 128 节点网络本身仍是"刚好放满"（不是超限态）
  host.inbox.length = 0;
  send(host, 'industry_open', { x: NX + 127, y: NY, z: NZ });
  const at = await waitFor(host, (m) => m.t === 'industry_state' && !!m.net, 2500);
  assert('已建成的 128 节点网络读数正常', !!at && !!at.net && at.net.nodes === 128,
    at && at.net ? `nodes=${at.net.nodes}` : '无 net');
  assert('128 节点网络没有进入超限态', !!at && !!at.net && at.net.overLimit === false);
}

// 收尾
for (const p of CONNS) { try { p.ws.close(); } catch {} }
await sleep(150);
const { total, passed } = counts();
console.log('');
console.log(`${passed}/${total} PASS`);

} catch (err) {
  assert('[test-industry] 段内未捕获异常', false, (err && err.stack) || String(err));
} finally {
  await closeTrackedSockets();
}
});

// ── test-magic：Build 51 R4 四潮回响（服务器侧）回归 ────────────────────────────────────────────────────────────────────
// test-magic.mjs -- Build 51 R4 四潮回响（服务器侧）回归
// 覆盖：① 未启用魔法的世界：仪台写入被拒绝、施法事件被丢弃（B54 R1 起扩到四系：回潮/折步同样受门控）
//       ② 启用魔法：施法表现只广播给同维其他人（发起者本端已结算）
//       ③ 服务器独立硬约束：冷却内重复施法不转发、起点离本人太远不转发、非法法术/方向不转发
//       ④ 回响随 LAN 玩家档案：上报 42 → 断线重连同昵称恢复
//       ⑤ B54 R3：魔法来源的 PvP 伤害走既有闸门并按烬矢满蓄封顶（近战路径不受影响）
// 用法：node server/tests/extra-content.mjs（先启动 server/index.mjs，端口 3001）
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

const WS_URL = 'ws://127.0.0.1:3001/ws';
const STAMP = Date.now().toString(36);
const ROOM_OFF = `mag-off-${STAMP}`;
const ROOM_ON = `mag-on-${STAMP}`;
const BOTH = { schema: 1, ids: ['industry', 'magic'] };
const TABLE_ID = 227;
const CONNS = [];

function connect(name, caps = BOTH) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(WS_URL);
    const p = { ws, id: null, name, inbox: [], waiters: [], kicked: null };
    ws.on('message', (raw) => {
      let m;
      try { m = JSON.parse(raw.toString()); } catch { return; }
      p.inbox.push(m);
      if (m.t === 'kicked') p.kicked = m.reason || '被拒绝';
      for (let i = p.waiters.length - 1; i >= 0; i--) {
        if (p.waiters[i](m)) p.waiters.splice(i, 1);
      }
    });
    const hello = { t: 'hello', name, version: PROTOCOL_VERSION };
    if (caps !== undefined) hello.extras = caps;
    ws.on('open', () => ws.send(JSON.stringify(hello)));
    ws.on('message', function h(raw) {
      const m = JSON.parse(raw.toString());
      if (m.t === 'welcome') { ws.off('message', h); p.id = m.selfId; CONNS.push(p); resolve(p); }
    });
    ws.on('error', reject);
  });
}

const send = (p, t, d = {}) => p.ws.send(JSON.stringify({ t, ...d }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function waitFor(p, pred, timeout = 1200) {
  return new Promise((resolve) => {
    const hit = p.inbox.find(pred);
    if (hit) return resolve(hit);
    const timer = setTimeout(() => resolve(null), timeout);
    p.waiters.push((m) => { if (pred(m)) { clearTimeout(timer); resolve(m); return true; } return false; });
  });
}

const BX = 6, BY = 70, BZ = 6;

// ══════════════════════════════════════════════════════════════════════════
// ① 关闭魔法的房间
// ══════════════════════════════════════════════════════════════════════════
{
  const host = await connect(`off-host-${STAMP}`);
  const guest = await connect(`off-guest-${STAMP}`);
  send(host, 'create_room', { room: ROOM_OFF, seed: 11, mode: 'creative', extraContent: { schema: 1 } });
  await waitFor(host, (m) => m.t === 'world_info');
  send(guest, 'join_room', { room: ROOM_OFF });
  await waitFor(guest, (m) => m.t === 'world_info');

  host.inbox.length = 0;
  send(host, 'block_set', { x: BX, y: BY, z: BZ, id: TABLE_ID });
  const rollback = await waitFor(host, (m) => m.t === 'block_change' && m.x === BX && m.y === BY && m.z === BZ);
  assert('关闭魔法：仪台写入被拒绝并回滚', !!rollback && rollback.id === 0);

  guest.inbox.length = 0;
  send(host, 'magic_cast', { spell: 'ember_bolt', echo: 50, x: 0, y: 70, z: 0, dx: 0, dy: 0, dz: -1 });
  const leaked = await waitFor(guest, (m) => m.t === 'magic_effect', 600);
  assert('关闭魔法：施法事件被丢弃（不外泄表现）', !leaked);
  try { host.ws.close(); guest.ws.close(); } catch {}
  await sleep(200);
}

// ══════════════════════════════════════════════════════════════════════════
// ②/③ 启用魔法：广播、冷却、位置、形状
// ══════════════════════════════════════════════════════════════════════════
{
  const nameA = `caster-${STAMP}`;
  const caster = await connect(nameA);
  const watcher = await connect(`watch-${STAMP}`);
  send(caster, 'create_room', { room: ROOM_ON, seed: 22, mode: 'survival', extraContent: { schema: 1, magic: true } });
  const wi = await waitFor(caster, (m) => m.t === 'world_info');
  assert('启用魔法的房间创建成功', !!wi && wi.extraContent.magic === true);
  send(watcher, 'join_room', { room: ROOM_ON });
  await waitFor(watcher, (m) => m.t === 'world_info');

  // 定位：服务器用 player_state 记录的位置做形状校验
  send(caster, 'player_state', { x: 0, y: 70, z: 0, yaw: 0, pitch: 0, mode: 'survival' });
  await sleep(200);

  watcher.inbox.length = 0;
  send(caster, 'magic_cast', { spell: 'ember_bolt', echo: 50, x: 0, y: 70, z: 0, dx: 0, dy: 0, dz: -2 });
  const eff = await waitFor(watcher, (m) => m.t === 'magic_effect');
  assert('施法表现广播给同维其他人', !!eff && eff.spell === 'ember_bolt');
  assert('方向被服务器归一化', !!eff && Math.abs(eff.dz + 1) < 1e-9 && Math.abs(eff.dx) < 1e-9);
  assert('事件带发起者 id', !!eff && eff.by === caster.id);

  // 冷却内重复施法：服务器独立记账，不转发
  watcher.inbox.length = 0;
  send(caster, 'magic_cast', { spell: 'ember_bolt', echo: 50, x: 0, y: 70, z: 0, dx: 0, dy: 0, dz: -1 });
  const dup = await waitFor(watcher, (m) => m.t === 'magic_effect', 600);
  assert('冷却内重复施法被服务器丢弃', !dup);

  // 换一种法术不受另一法术冷却影响
  send(caster, 'magic_cast', { spell: 'gale_step', echo: 50, x: 0, y: 70, z: 0, dx: 0, dy: 0, dz: -1 });
  const gale = await waitFor(watcher, (m) => m.t === 'magic_effect' && m.spell === 'gale_step');
  assert('不同法术各有独立冷却', !!gale);

  // B54 R1：四系齐备——回潮与折步也走同一条表现通道
  await sleep(1300);
  watcher.inbox.length = 0;
  send(caster, 'magic_cast', { spell: 'tide_mend', echo: 50, x: 0, y: 70, z: 0, dx: 0, dy: 0, dz: -1 });
  const mend = await waitFor(watcher, (m) => m.t === 'magic_effect' && m.spell === 'tide_mend');
  assert('回潮表现广播给同维其他人', !!mend);

  await sleep(1300);
  watcher.inbox.length = 0;
  send(caster, 'magic_cast', {
    spell: 'void_step', echo: 50, x: 0, y: 70, z: 0, dx: 0, dy: 0, dz: -1,
    x2: 0, y2: 70, z2: -6,
  });
  const blink = await waitFor(watcher, (m) => m.t === 'magic_effect' && m.spell === 'void_step');
  assert('折步表现广播给同维其他人', !!blink);
  assert('折步落点被透传（远端画起止两点）', !!blink && blink.z2 === -6);

  // 落点离谱时只丢落点、不丢法术本身（折步冷却 6 秒，必须等满）
  await sleep(6300);
  watcher.inbox.length = 0;
  send(caster, 'magic_cast', {
    spell: 'void_step', echo: 50, x: 0, y: 70, z: 0, dx: 0, dy: 0, dz: -1,
    x2: 0, y2: 70, z2: -500,
  });
  const blinkFar = await waitFor(watcher, (m) => m.t === 'magic_effect' && m.spell === 'void_step');
  assert('越界的折步落点被清洗掉', !!blinkFar && blinkFar.z2 === undefined);

  // 位置形状：起点离本人太远 → 不转发
  await sleep(1300);
  watcher.inbox.length = 0;
  send(caster, 'magic_cast', { spell: 'ember_bolt', echo: 50, x: 500, y: 70, z: 0, dx: 0, dy: 0, dz: -1 });
  const far = await waitFor(watcher, (m) => m.t === 'magic_effect', 600);
  assert('起点离玩家过远的表现被拒绝', !far);

  // 非法法术 / 零方向
  watcher.inbox.length = 0;
  send(caster, 'magic_cast', { spell: 'nope', echo: 50, x: 0, y: 70, z: 0, dx: 0, dy: 0, dz: -1 });
  send(caster, 'magic_cast', { spell: 'ember_bolt', echo: 50, x: 0, y: 70, z: 0, dx: 0, dy: 0, dz: 0 });
  const bad = await waitFor(watcher, (m) => m.t === 'magic_effect', 600);
  assert('非法法术/零方向都被拒绝', !bad);

  // ⑤ B54 R3：魔法来源的 PvP 伤害——走既有 ATTACK_PLAYER 闸门，服务器按烬矢满蓄封顶
  send(caster, 'player_state', { x: 0, y: 70, z: 0, yaw: 0, pitch: 0, mode: 'survival' });
  await sleep(120);
  watcher.inbox.length = 0;
  send(caster, 'attack_player', { targetId: watcher.id, damage: 999, kind: 'magic' });
  const pvp = await waitFor(watcher, (m) => m.t === 'attack_player');
  assert('魔法 PvP 伤害到达受害者（走既有闸门）', !!pvp && pvp.targetId === watcher.id);
  assert('魔法来源伤害被服务器封顶到烬矢满蓄', !!pvp && pvp.damage === 10);
  assert('攻击消息带发起者 id', !!pvp && pvp.fromId === caster.id);

  // 近战路径不带 kind：口径不变（不被魔法封顶影响）
  watcher.inbox.length = 0;
  send(caster, 'attack_player', { targetId: watcher.id, damage: 999 });
  const melee = await waitFor(watcher, (m) => m.t === 'attack_player');
  assert('近战伤害不受魔法封顶影响', !!melee && melee.damage === 999);

  // ④ 回响随玩家档案
  send(caster, 'profile_save', { profile: {
    inventory: { slots: new Array(36).fill(null), armor: new Array(4).fill(null) },
    position: { x: 0, y: 70, z: 0 }, dim: 'overworld',
    health: 20, food: 20, saturation: 5, xp: 0, xpLevel: 0, echo: 42,
  } });
  await sleep(300);
  try { caster.ws.close(); } catch {}
  try { watcher.ws.close(); } catch {}
  await sleep(400);

  // 同昵称重连 → 服务器下发 PLAYER_PROFILE（emca 42）
  const back = await connect(nameA);
  back.inbox.length = 0;
  send(back, 'join_room', { room: ROOM_ON });
  await waitFor(back, (m) => m.t === 'world_info');
  const prof = await waitFor(back, (m) => m.t === 'player_profile');
  assert('回响随档案恢复（重连同昵称）', !!prof && prof.profile.echo === 42);
  try { back.ws.close(); } catch {}
}

// 收尾
for (const p of CONNS) { try { p.ws.close(); } catch {} }
await sleep(150);
const { total, passed } = counts();
console.log('');
console.log(`${passed}/${total} PASS`);

} catch (err) {
  assert('[test-magic] 段内未捕获异常', false, (err && err.stack) || String(err));
} finally {
  await closeTrackedSockets();
}
});

// ── test-extra-synergy：Build 56 R1 双开联动：刻纹压印机的服务器权威回归（需先起 server/index.mjs，端口 3001） ────────────────────────────────────────────────────────────
// test-extra-synergy.mjs -- Build 56 R1 双开联动：刻纹压印机的服务器权威回归（需先起 server/index.mjs，端口 3001）
// 覆盖：
//   ① 仅工业房间 / 仅魔法房间 / 双关房间：写入刻纹压印机一律回滚（联动只在双开出现）
//   ② 双开房间：压印机进工业账本（INDUSTRY_OPEN 拿得到权威状态与网络摘要）
//   ③ 投料路由：回响残片自动进 shard 槽、基础焦点进 input 槽、其它一律 invalid
//   ④ 服务器 tick 真的压出进阶焦点（客户端不推进），焦点与残片各 -1（1:1，不复制）
//   ⑤ 半份料不推进：只有焦点没残片时服务器不产出、也不报错
//   ⑥ 两人同抢一份产物只成功一次（服务器权威，不复制）
//   ⑦ 风压超载（B56 R2）：单开房间直接丢弃；双开房间写入服务器账本、广播表现与权威摘要；
//      同一条轴不给第二个人再叠一次（不累积）；够不着/轴不是目标一律拒。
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
const { INDUSTRY_ID_INFO, industryAllowedIn } = await import('../industry.js');


configure({ style: 'spaced' });

const WS_URL = 'ws://127.0.0.1:3001/ws';
const STAMP = Date.now().toString(36);
const ROOM_IND = `syn-ind-${STAMP}`;
const ROOM_MAG = `syn-mag-${STAMP}`;
const ROOM_BOTH = `syn-both-${STAMP}`;
const CAPS = { schema: 1, ids: ['industry', 'magic'] };

// 方块 id（与 BlockDefs 注册顺序一致；tests/extra-content.mjs 有钉值断言）
const ID = { air: 0, boiler: 224, shaft: 225, press: 239 };
const BX = 24, BY = 70, BZ = 24; // 与其它套件错开的坐标

const CONNS = [];
function connect(name, caps = CAPS) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(WS_URL);
    const p = { ws, id: null, name, inbox: [], waiters: [], kicked: null };
    ws.on('message', (raw) => {
      let m;
      try { m = JSON.parse(raw.toString()); } catch { return; }
      // 服务器心跳：真客户端会自动回 pong，这里同款（否则长等待会被 terminate）
      if (m.t === 'ping') { try { ws.send(JSON.stringify({ t: 'pong', seq: m.seq })); } catch {} return; }
      p.inbox.push(m);
      if (m.t === 'kicked') p.kicked = m.reason || '被拒绝';
      for (let i = p.waiters.length - 1; i >= 0; i--) {
        if (p.waiters[i](m)) p.waiters.splice(i, 1);
      }
    });
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', name, version: PROTOCOL_VERSION, extras: caps })));
    ws.on('message', function h(raw) {
      const m = JSON.parse(raw.toString());
      if (m.t === 'welcome') { ws.off('message', h); p.id = m.selfId; CONNS.push(p); resolve(p); }
    });
    ws.on('error', reject);
  });
}

const send = (p, t, d = {}) => p.ws.send(JSON.stringify({ t, ...d }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function waitFor(p, pred, timeout = 3000) {
  return new Promise((resolve) => {
    const hit = p.inbox.find(pred);
    if (hit) return resolve(hit);
    const timer = setTimeout(() => resolve(null), timeout);
    p.waiters.push((m) => { if (pred(m)) { clearTimeout(timer); resolve(m); return true; } return false; });
  });
}

const place = (p, x, y, z, id) => send(p, 'block_set', { x, y, z, id });

// 工业动作回执：清收件箱后等一条带 res 的 industry_state（只发给发起者）
function act(p, x, y, z, op, name = null, count = 1, slot = null, timeout = 3000) {
  p.inbox.length = 0;
  p.waiters.length = 0;
  send(p, 'industry_action', { x, y, z, op, name, count, ...(slot ? { slot } : {}) });
  return waitFor(p, (m) => m.t === 'industry_state' && !!m.res, timeout);
}

function openAt(p, x, y, z, timeout = 2500) {
  p.inbox.length = 0;
  p.waiters.length = 0;
  send(p, 'industry_open', { x, y, z });
  return waitFor(p, (m) => m.t === 'industry_state' && m.x === x && m.y === y && m.z === z && !m.res, timeout);
}

// 写入被接受：自己不发自己的 block_change（广播排除发起者），所以「没收到回滚」就是被接受
async function expectAccepted(p, x, y, z, id, timeout = 600) {
  p.inbox.length = 0;
  p.waiters.length = 0;
  place(p, x, y, z, id);
  const rollback = await waitFor(p, (e) => e.t === 'block_change' && e.x === x && e.y === y && e.z === z, timeout);
  return !rollback;
}

// 等方块写入的回滚（服务器拒绝 → 广播回原地块 id）
async function expectRollback(p, x, y, z, wantId = 0, timeout = 3000) {
  p.inbox.length = 0;
  p.waiters.length = 0;
  place(p, x, y, z, ID.press);
  const m = await waitFor(p, (e) => e.t === 'block_change' && e.x === x && e.y === y && e.z === z, timeout);
  return m && m.id === wantId;
}

// ══════════════════════════════════════════════════════════════════════════
// ① 单开 / 双关房间拒绝写入联动方块
// ══════════════════════════════════════════════════════════════════════════
{
  assert('服务端 id 表：239 → press', INDUSTRY_ID_INFO.get(239) === 'press');
  assert('双开允许写入压印机', industryAllowedIn(239, { schema: 1, industry: true, magic: true }));
  assert('仅工业拒绝写入压印机', !industryAllowedIn(239, { schema: 1, industry: true, magic: false }));

  const p = await connect(`only-industry-${STAMP}`);
  send(p, 'create_room', { room: ROOM_IND, seed: 511, mode: 'creative', extraContent: { schema: 1, industry: true } });
  const wi = await waitFor(p, (m) => m.t === 'world_info');
  assert('仅工业房间创建成功', !!wi && wi.extraContent.industry === true && wi.extraContent.magic === false);
  assert('仅工业：写入刻纹压印机被回滚为空气', await expectRollback(p, BX, BY, BZ, 0));
  // 对照：同一格的普通潮工方块照常允许
  assert('仅工业：潮压锅炉照常允许写入', await expectAccepted(p, BX, BY, BZ, ID.boiler));
  try { p.ws.close(); } catch {}
}
{
  const p = await connect(`only-magic-${STAMP}`);
  send(p, 'create_room', { room: ROOM_MAG, seed: 512, mode: 'creative', extraContent: { schema: 1, magic: true } });
  const wi = await waitFor(p, (m) => m.t === 'world_info');
  assert('仅魔法房间创建成功', !!wi && wi.extraContent.magic === true && wi.extraContent.industry === false);
  assert('仅魔法：写入刻纹压印机被回滚为空气', await expectRollback(p, BX, BY + 2, BZ, 0));
  try { p.ws.close(); } catch {}
}

// ══════════════════════════════════════════════════════════════════════════
// ②～⑥ 双开房间：完整链路
// ══════════════════════════════════════════════════════════════════════════
const host = await connect(`host-${STAMP}`);
{
  send(host, 'create_room', { room: ROOM_BOTH, seed: 513, mode: 'creative', extraContent: { schema: 1, industry: true, magic: true } });
  const wi = await waitFor(host, (m) => m.t === 'world_info');
  assert('双开房间创建成功', !!wi && wi.extraContent.industry === true && wi.extraContent.magic === true);

  // 锅炉 → 轴 → 压印机（自己收不到自己的 block_change：没回滚 = 写入被接受）
  place(host, BX, BY, BZ, ID.boiler);
  place(host, BX + 1, BY, BZ, ID.shaft);
  assert('双开：刻纹压印机写入成功（不回落）', await expectAccepted(host, BX + 2, BY, BZ, ID.press));
  await sleep(300);
  assert('双开：压印机确实进了工业方块账本',
    !!(await openAt(host, BX + 2, BY, BZ))?.state);

  // ② 工业账本认识这台机器（INDUSTRY_OPEN 定向回权威状态 + 网络摘要）
  const opened = await openAt(host, BX + 2, BY, BZ);
  assert('压印机在工业账本里（INDUSTRY_OPEN 有回包）', !!opened && !!opened.state && opened.state.kind === 'press');
  assert('机器界面能拿到网络摘要', !!opened && !!opened.net && opened.net.nodes >= 3);

  // ③ 投料路由
  const rShard = await act(host, BX + 2, BY, BZ, 'insert', 'echo_shard', 2);
  assert('残片进 shard 槽（自动路由）', !!rShard && rShard.res.code === 'inserted'
    && !!rShard.state.shard && rShard.state.shard.name === 'echo_shard' && rShard.state.shard.count === 2);
  const rFocus = await act(host, BX + 2, BY, BZ, 'insert', 'gale_focus', 2);
  assert('基础焦点进 input 槽', !!rFocus && rFocus.res.code === 'inserted'
    && !!rFocus.state.input && rFocus.state.input.name === 'gale_focus');
  const rBad = await act(host, BX + 2, BY, BZ, 'insert', 'stone', 1);
  assert('压印机拒收别的东西', !!rBad && rBad.res.code === 'invalid');
  const rBadSlot = await act(host, BX + 2, BY, BZ, 'insert', 'gale_focus', 1, 'shard');
  assert('残片槽拒收焦点（显式指定错槽位）', !!rBadSlot && rBadSlot.res.code === 'invalid');

  // 锅炉点火与供水
  const rb = await act(host, BX, BY, BZ, 'insert', 'coal', 4);
  assert('锅炉投燃料成功', !!rb && rb.res.code === 'inserted');
  const rw = await act(host, BX, BY, BZ, 'insert', 'water_bucket', 4);
  assert('锅炉投桶装水成功', !!rw && rw.res.code === 'inserted');

  // ④ 服务器 tick 压印（5 秒满效率 + 点火一拍；给足余量）
  await sleep(7000);
  const take = await act(host, BX + 2, BY, BZ, 'extract', null, 1, 'output');
  assert('服务器压出一支风渡焦点', !!take && take.res.code === 'extracted'
    && take.res.items[0].name === 'gale_cross_focus');
  assert('焦点与残片各 -1（1:1，不复制）', !!take
    && (!take.state.input || take.state.input.count === 1)
    && (!take.state.shard || take.state.shard.count === 1),
  `input=${JSON.stringify(take && take.state.input)} shard=${JSON.stringify(take && take.state.shard)}`);
  assert('产物槽已空（取走的就是唯一一份）', !!take && !take.state.output);

  // ⑤ 只有焦点没残片：不推进也不报错
  const guest = await connect(`guest-${STAMP}`);
  send(guest, 'join_room', { room: ROOM_BOTH });
  const gwi = await waitFor(guest, (m) => m.t === 'world_info');
  assert('第二人加入双开房间', !!gwi && gwi.extraContent.industry === true && gwi.extraContent.magic === true);
  const g1 = await act(guest, BX + 2, BY, BZ, 'extract', null, 64, 'shard');
  assert('客人取走剩余残片', !!g1 && g1.res.code === 'extracted');
  await sleep(2500);
  const g2 = await act(guest, BX + 2, BY, BZ, 'extract', null, 64, 'output');
  assert('缺残片期间不产出', !!g2 && g2.res.code === 'empty');

  // 补一份残片 → 服务器继续压印
  await act(guest, BX + 2, BY, BZ, 'insert', 'echo_shard', 1);
  await sleep(6500);
  const g3 = await act(guest, BX + 2, BY, BZ, 'extract', null, 64, 'output');
  assert('补齐残片后继续压印', !!g3 && g3.res.code === 'extracted'
    && g3.res.items[0].name === 'gale_cross_focus');

  // ⑥ 两人同抢一份产物：只成功一次（先把两种料都补上，确保确实会产出一份）
  await act(host, BX + 2, BY, BZ, 'insert', 'echo_shard', 1);
  await act(host, BX + 2, BY, BZ, 'insert', 'gale_focus', 1);
  await sleep(6500);
  const g4 = await act(guest, BX + 2, BY, BZ, 'extract', null, 64, 'output');
  const h4 = await act(host, BX + 2, BY, BZ, 'extract', null, 64, 'output');
  const grabbed = (g4 && g4.res.ok ? g4.res.applied : 0) + (h4 && h4.res.ok ? h4.res.applied : 0);
  assert('两人同抢一份产物：总量恰好 1（不复制）', grabbed === 1, `grabbed=${grabbed}`);

  // ── ⑦ 风压超载（B56 R2）──────────────────────────────────────────────
  // 在 BZ + 6 另起一条线，避免影响上面的拆机断言
  const OZ = BZ + 6;
  place(host, BX, BY, OZ, ID.boiler);
  place(host, BX + 1, BY, OZ, ID.shaft);
  await expectAccepted(host, BX + 2, BY, OZ, ID.press);
  await sleep(300);
  await act(host, BX, BY, OZ, 'insert', 'coal', 8);
  await act(host, BX, BY, OZ, 'insert', 'water_bucket', 8);
  await act(host, BX + 2, BY, OZ, 'insert', 'gale_focus', 2);
  await act(host, BX + 2, BY, OZ, 'insert', 'echo_shard', 2);

  // 玩家先站到机器旁边（服务器按自己手里的玩家位置算距离）
  const standNear = (p, x, y, z) => send(p, 'player_state', {
    x, y, z, yaw: 0, pitch: 0, onGround: true, flying: false, inWater: false,
  });
  standNear(host, BX + 2.5, BY, OZ + 2.5);
  await sleep(200);

  // 开局前：摘要里没有过载
  const before = await openAt(host, BX + 2, BY, OZ);
  assert('过载前：网络摘要里没有过载', !!before && !!before.net && before.net.overload === null);

  guest.inbox.length = 0;
  guest.waiters.length = 0;
  const fx = [];
  const collectFx = (m) => { if (m.t === 'magic_effect') fx.push(m); return false; };
  guest.waiters.push(collectFx);
  // 客人的视角：站在同一条轴旁边施放（他本地也会发自己的状态，但这里是代客操作）
  standNear(guest, BX + 2.5, BY, OZ + 2.5);
  send(host, 'magic_cast', {
    spell: 'gale_overload', echo: 60,
    x: BX + 2.5, y: BY + 1.62, z: OZ + 2.5, dx: 0, dy: -0.2, dz: -1,
    tx: BX + 2, ty: BY, tz: OZ,
  });
  await sleep(700);
  const withOv = await openAt(host, BX + 2, BY, OZ);
  assert('双开：施放后服务器账本里有过载', !!withOv && !!withOv.net && !!withOv.net.overload);
  assert('过载速率取平衡表（×1.5）', !!withOv && withOv.net.overload.rate === 1.5);
  assert('过载剩余时间接近满额', !!withOv && withOv.net.overload.left > 18);
  assert('同维其他人收到过载表现（带目标格）',
    fx.some((m) => m.spell === 'gale_overload' && m.tx === BX + 2 && m.tz === OZ),
    `fx=${JSON.stringify(fx)}`);

  // 第二条：客人对同一条轴再放一次 → 拒绝（不累积、也不重置计时）
  const leftBefore = withOv.net.overload.left;
  guest.inbox.length = 0;
  guest.waiters.length = 0;
  const fx2 = [];
  guest.waiters.push((m) => { if (m.t === 'magic_effect') fx2.push(m); return false; });
  host.inbox.length = 0;
  host.waiters.length = 0;
  const fx3 = [];
  host.waiters.push((m) => { if (m.t === 'magic_effect') fx3.push(m); return false; });
  send(guest, 'magic_cast', {
    spell: 'gale_overload', echo: 60,
    x: BX + 2.5, y: BY + 1.62, z: OZ + 2.5, dx: 0, dy: -0.2, dz: -1,
    tx: BX + 2, ty: BY, tz: OZ,
  });
  await sleep(900);
  const after2 = await openAt(host, BX + 2, BY, OZ);
  assert('同一条轴再放一次：计时不重置（不累积）',
    !!after2 && after2.net.overload.left < leftBefore, `before=${leftBefore} after=${after2 && after2.net.overload.left}`);
  assert('被拒的施放不广播表现', fx2.length === 0 && fx3.length === 0,
    `guest=${fx2.length} host=${fx3.length}`);

  // 第三条：够不着的机器 → 拒（客人换一个远处目标）
  place(guest, BX, BY, OZ + 30, ID.press);
  await sleep(300);
  guest.inbox.length = 0;
  guest.waiters.length = 0;
  const fx4 = [];
  guest.waiters.push((m) => { if (m.t === 'magic_effect') fx4.push(m); return false; });
  send(guest, 'magic_cast', {
    spell: 'gale_overload', echo: 60,
    x: BX + 2.5, y: BY + 1.62, z: OZ + 2.5, dx: 0, dy: -0.2, dz: 1,
    tx: BX, ty: BY, tz: OZ + 30,
  });
  await sleep(800);
  assert('够不着的机器：过载被拒（无表现广播）', fx4.length === 0, `fx=${fx4.length}`);
  place(guest, BX, BY, OZ + 30, ID.air);

  // 第四条：目标指着传动轴 → 拒（轴不是"机器"）
  send(guest, 'magic_cast', {
    spell: 'gale_overload', echo: 60,
    x: BX + 2.5, y: BY + 1.62, z: OZ + 2.5, dx: 0, dy: -0.2, dz: -1,
    tx: BX + 1, ty: BY, tz: OZ,
  });
  await sleep(500);
  const axisCheck = await openAt(host, BX + 2, BY, OZ);
  assert('指着传动轴：不给过载（账本没多一条）',
    !!axisCheck && axisCheck.net.overload.left < leftBefore + 1e-6 && axisCheck.net.overload.left > 0);

  // 第五条：过载真的让服务器更快出货（5 秒的活 4.2 秒内完成）
  send(host, 'player_state', { x: BX + 1, y: BY, z: OZ + 1, yaw: 0, pitch: 0, onGround: true, flying: false, inWater: false });
  await sleep(3900); // 距上次施放约 4.2 秒（含上面几步的等待）
  host.inbox.length = 0;
  host.waiters.length = 0;
  send(host, 'ping', { seq: 7, ts: Date.now() });
  const pong = await waitFor(host, (m) => m.t === 'pong', 1500);
  assert('施放后连接仍然活着', !!pong, `readyState=${host.ws.readyState}`);
  const fast = await act(host, BX + 2, BY, OZ, 'extract', null, 1, 'output');
  assert('过载期间产出快于 5 秒（服务器按 ×1.5 推进）', !!fast && fast.res.code === 'extracted'
    && fast.res.items[0].name === 'gale_cross_focus', `res=${JSON.stringify(fast && fast.res)}`);

  // 第六条：仅工业 / 仅魔法房间直接丢弃这条法术
  const onlyMagic = await connect(`mag-cast-${STAMP}`);
  send(onlyMagic, 'join_room', { room: ROOM_MAG });
  const omwi = await waitFor(onlyMagic, (m) => m.t === 'world_info');
  assert('仅魔法房间可加入（用于放联动法术）', !!omwi && omwi.extraContent.magic === true);
  onlyMagic.inbox.length = 0;
  onlyMagic.waiters.length = 0;
  const fx5 = [];
  onlyMagic.waiters.push((m) => { if (m.t === 'magic_effect') fx5.push(m); return false; });
  send(onlyMagic, 'magic_cast', {
    spell: 'gale_overload', echo: 60, x: 0, y: 64, z: 0, dx: 0, dy: 0, dz: -1,
    tx: 0, ty: 63, tz: -3,
  });
  await sleep(700);
  assert('仅魔法房间：联动法术被丢弃（没有表现广播）', fx5.length === 0, `fx=${fx5.length}`);
  try { onlyMagic.ws.close(); } catch {}

  // 拆机器：剩余内容必须散落（不吞料）；散落的只能是这台机器三种槽位里的东西
  // 先留一份残片在机器里（只有残片 → 不会推进，保证拆的时候确实有内容物）
  await act(host, BX + 2, BY, BZ, 'insert', 'echo_shard', 1);
  const drops = [];
  const collect = (m) => { if (m.t === 'drop_spawn') drops.push(m.name); return false; };
  host.waiters.push(collect);
  host.inbox.length = 0;
  place(host, BX + 2, BY, BZ, ID.air);
  await sleep(900);
  const allowed = new Set(['gale_focus', 'echo_shard', 'gale_cross_focus']);
  assert('拆压印机后剩余内容散落', drops.length > 0 && drops.every((n) => allowed.has(n)),
    `drops=${drops.join(',')}`);
}

for (const p of CONNS) { try { p.ws.close(); } catch {} }

} catch (err) {
  assert('[test-extra-synergy] 段内未捕获异常', false, (err && err.stack) || String(err));
} finally {
  await closeTrackedSockets();
}
});

// ── test-extra-matrix：Build 56 R3 四组合世界规则矩阵（服务器侧：创建/加入/换房/重建/恢复） ─────────────────────────────────────────────────────────────
// test-extra-matrix.mjs -- Build 56 R3 四组合世界规则矩阵（服务器侧：创建/加入/换房/重建/恢复）
// 对「双关 / 仅工业 / 仅魔法 / 双开」四种清单各跑同一套操作，断言规则在每一步都不走样：
//   ① 创建：world_info 的清单 = 请求的清单
//   ② 加入：能力不足的客户端被拒（缺失内容被点名）；旧客户端只在双关房间放行
//   ③ 联动门控：刻纹压印机只可能在双开房间入账；其余房间写入被回滚
//   ④ 联动法术：风压超载只在双开房间写进账本（其余房间无过载）
//   ⑤ 换房：换到新房间继承当前清单，门的判定跟着新房间走
//   ⑥ 重建：清单保留、种子变化，门的判定不变
//   ⑦ 恢复：离开后重新加入同一房间，清单从落盘恢复（不回落双关）
// 用法：node server/tests/extra-content.mjs（先启动 server/index.mjs，端口 3001）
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

const WS_URL = 'ws://127.0.0.1:3001/ws';
const STAMP = Date.now().toString(36);
const CAPS = { schema: 1, ids: ['industry', 'magic'] };
const CAPS_IND = { schema: 1, ids: ['industry'] };
const CAPS_NONE = { schema: 1, ids: [] };

const ID = { air: 0, boiler: 224, shaft: 225, press: 239 };
const BX = 40, BY = 70, BZ = 40;

const COMBOS = [
  { slug: 'none', name: '双关', raw: { schema: 1 }, industry: false, magic: false },
  { slug: 'ind', name: '仅工业', raw: { schema: 1, industry: true }, industry: true, magic: false },
  { slug: 'mag', name: '仅魔法', raw: { schema: 1, magic: true }, industry: false, magic: true },
  { slug: 'both', name: '双开', raw: { schema: 1, industry: true, magic: true }, industry: true, magic: true },
];

const CONNS = [];
function connect(name, caps) {  // caps === undefined = 旧客户端（HELLO 不带 extras）
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(WS_URL);
    const p = { ws, id: null, name, inbox: [], waiters: [], kicked: null };
    ws.on('message', (raw) => {
      let m;
      try { m = JSON.parse(raw.toString()); } catch { return; }
      // 服务器心跳：真客户端会自动回 pong；不回会被 terminate（长等待时尤其致命）
      if (m.t === 'ping') { try { ws.send(JSON.stringify({ t: 'pong', seq: m.seq })); } catch {} return; }
      p.inbox.push(m);
      if (m.t === 'kicked') p.kicked = m.reason || '被拒绝';
      for (let i = p.waiters.length - 1; i >= 0; i--) {
        if (p.waiters[i](m)) p.waiters.splice(i, 1);
      }
    });
    const hello = { t: 'hello', name, version: PROTOCOL_VERSION };
    if (caps !== undefined) hello.extras = caps;
    ws.on('open', () => ws.send(JSON.stringify(hello)));
    ws.on('message', function h(raw) {
      const m = JSON.parse(raw.toString());
      if (m.t === 'welcome') { ws.off('message', h); p.id = m.selfId; CONNS.push(p); resolve(p); }
    });
    ws.on('error', reject);
  });
}

const send = (p, t, d = {}) => p.ws.send(JSON.stringify({ t, ...d }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function waitFor(p, pred, timeout = 3000) {
  return new Promise((resolve) => {
    const hit = p.inbox.find(pred);
    if (hit) return resolve(hit);
    const timer = setTimeout(() => resolve(null), timeout);
    p.waiters.push((m) => { if (pred(m)) { clearTimeout(timer); resolve(m); return true; } return false; });
  });
}

const waitWorldInfo = (p) => waitFor(p, (m) => m.t === 'world_info');
const norm = (m) => (m && typeof m === 'object' ? m : { industry: false, magic: false });

// 写入被接受：自己收不到自己的 block_change（广播排除发起者），没收到回滚就是接受
async function expectAccepted(p, x, y, z, id, timeout = 700) {
  p.inbox.length = 0;
  p.waiters.length = 0;
  send(p, 'block_set', { x, y, z, id });
  const rollback = await waitFor(p, (e) => e.t === 'block_change' && e.x === x && e.y === y && e.z === z, timeout);
  return !rollback;
}
// 写入被拒绝：服务器定向回一条原地块 id
async function expectRollback(p, x, y, z, timeout = 2000) {
  p.inbox.length = 0;
  p.waiters.length = 0;
  send(p, 'block_set', { x, y, z, id: ID.press });
  const m = await waitFor(p, (e) => e.t === 'block_change' && e.x === x && e.y === y && e.z === z, timeout);
  return m && m.id === 0;
}

function openAt(p, x, y, z, timeout = 2000) {
  p.inbox.length = 0;
  p.waiters.length = 0;
  send(p, 'industry_open', { x, y, z });
  return waitFor(p, (m) => m.t === 'industry_state' && m.x === x && m.y === y && m.z === z && !m.res, timeout);
}

// 玩家站到机器旁（服务器按自己手里的玩家位置算距离）
const standNear = (p, x, y, z) => send(p, 'player_state', {
  x, y, z, yaw: 0, pitch: 0, onGround: true, flying: false, inWater: false,
});

// ── 逐组合跑完整矩阵 ────────────────────────────────────────────────────
for (const combo of COMBOS) {
  const tag = `[${combo.name}]`;
  const room = `mx-${combo.slug}-${STAMP}`;
  const room2 = `mx2-${combo.slug}-${STAMP}`;
  const host = await connect(`h-${combo.slug}-${STAMP}`, CAPS);

  // ① 创建
  send(host, 'create_room', { room, seed: 900, mode: 'creative', extraContent: combo.raw });
  const wi = await waitWorldInfo(host);
  const m = norm(wi && wi.extraContent);
  assert(`${tag} 创建：清单与请求一致`,
    !!wi && m.industry === combo.industry && m.magic === combo.magic,
    `got=${JSON.stringify(m)}`);

  // ② 加入：能力协商
  const weak = await connect(`w-${combo.slug}-${STAMP}`, CAPS_IND);
  send(weak, 'join_room', { room });
  if (combo.magic) {
    const kicked = await waitFor(weak, (x) => x.t === 'kicked');
    assert(`${tag} 加入：缺魔法的客户端被拒（点名魔法）`,
      !!kicked && String(kicked.reason).includes('魔法'), kicked && kicked.reason);
  } else {
    const wi2 = await waitWorldInfo(weak);
    assert(`${tag} 加入：缺魔法的客户端可进入`, !!wi2);
  }
  try { weak.ws.close(); } catch {}

  const legacy = await connect(`l-${combo.slug}-${STAMP}`, undefined);
  send(legacy, 'join_room', { room });
  if (combo.industry || combo.magic) {
    const kicked = await waitFor(legacy, (x) => x.t === 'kicked');
    assert(`${tag} 加入：旧客户端（不报能力）被拒`, !!kicked);
  } else {
    const wi3 = await waitWorldInfo(legacy);
    assert(`${tag} 加入：双关房间旧客户端可进入`, !!wi3);
  }
  try { legacy.ws.close(); } catch {}

  // ③ 联动方块门控
  const pressOk = combo.industry && combo.magic;
  if (pressOk) {
    send(host, 'block_set', { x: BX, y: BY, z: BZ, id: ID.boiler });
    send(host, 'block_set', { x: BX + 1, y: BY, z: BZ, id: ID.shaft });
    assert(`${tag} 方块：刻纹压印机可写入`, await expectAccepted(host, BX + 2, BY, BZ, ID.press));
  } else {
    assert(`${tag} 方块：刻纹压印机写入被回滚`, await expectRollback(host, BX + 2, BY, BZ));
  }

  // ④ 联动法术门控：只有双开房间会真的产生过载
  const target = { x: pressOk ? BX + 2 : BX, y: BY, z: BZ };
  standNear(host, target.x + 0.5, target.y, target.z + 2.5);
  await sleep(150);
  send(host, 'magic_cast', {
    spell: 'gale_overload', echo: 60,
    x: target.x + 0.5, y: target.y + 1.62, z: target.z + 2.5,
    dx: 0, dy: -0.2, dz: -1, tx: target.x, ty: target.y, tz: target.z,
  });
  await sleep(600);
  const opened = await openAt(host, target.x, target.y, target.z);
  if (pressOk) {
    assert(`${tag} 法术：双开房间写进过载账本`, !!opened && !!opened.net && !!opened.net.overload);
  } else {
    assert(`${tag} 法术：非双开房间不产生过载`,
      !opened || !opened.net || !opened.net.overload);
  }

  // ⑤ 换房：新房间继承当前清单，门控跟着走
  send(host, 'switch_room', { room: room2 });
  const wiSwitch = await waitFor(host, (x) => x.t === 'world_info' && x.seed !== undefined);
  const sw = norm(wiSwitch && wiSwitch.extraContent);
  assert(`${tag} 换房：新房间继承清单`, !!wiSwitch && sw.industry === combo.industry && sw.magic === combo.magic,
    `got=${JSON.stringify(sw)}`);
  if (pressOk) {
    assert(`${tag} 换房后：压印机仍可写入`, await expectAccepted(host, BX, BY, BZ, ID.press));
  } else {
    assert(`${tag} 换房后：压印机仍被回滚`, await expectRollback(host, BX, BY, BZ));
  }

  // ⑥ 重建：清单保留、种子变化、门控不变
  host.inbox.length = 0;
  host.waiters.length = 0;
  send(host, 'world_reset', {});
  const wiReset = await waitFor(host, (x) => x.t === 'world_info');
  const rs = norm(wiReset && wiReset.extraContent);
  assert(`${tag} 重建：清单保留`, !!wiReset && rs.industry === combo.industry && rs.magic === combo.magic);
  assert(`${tag} 重建：换了种子`, !!wiReset && wiReset.seed !== 900);
  if (pressOk) {
    assert(`${tag} 重建后：压印机仍可写入`, await expectAccepted(host, BX + 2, BY, BZ, ID.press));
  } else {
    assert(`${tag} 重建后：压印机仍被回滚`, await expectRollback(host, BX + 2, BY, BZ));
  }

  // ⑦ 恢复：离开房间后重新加入，清单从落盘恢复
  send(host, 'leave_room', {});
  await sleep(300);
  try { host.ws.close(); } catch {}
  const back = await connect(`b-${combo.slug}-${STAMP}`, CAPS);
  send(back, 'join_room', { room: room2 });
  const wiBack = await waitWorldInfo(back);
  const bk = norm(wiBack && wiBack.extraContent);
  assert(`${tag} 恢复：重新加入后清单不变`, !!wiBack && bk.industry === combo.industry && bk.magic === combo.magic,
    `got=${JSON.stringify(bk)}`);
  if (pressOk) {
    assert(`${tag} 恢复后：压印机仍可写入`, await expectAccepted(back, BX, BY, BZ, ID.press));
  } else {
    assert(`${tag} 恢复后：压印机仍被回滚`, await expectRollback(back, BX, BY, BZ));
  }
  try { back.ws.close(); } catch {}
  await sleep(120);
}

for (const p of CONNS) { try { p.ws.close(); } catch {} }

} catch (err) {
  assert('[test-extra-matrix] 段内未捕获异常', false, (err && err.stack) || String(err));
} finally {
  await closeTrackedSockets();
}
});

const { total, passed } = counts();
console.log(`\nextra-content: ${passed}/${total} PASS`);
finish();
