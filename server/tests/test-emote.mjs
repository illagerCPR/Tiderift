// test-emote.mjs -- B63 表情动作服务器回归：白名单 / 同维度转发 / 无回声 / 限速档
// 用法：node server/tests/test-emote.mjs （先启动 server/index.mjs，端口 3001；跑批入口会自动起停）
import { WebSocket } from 'ws';
import { PROTOCOL_VERSION } from '../protocol.js';
import { assert, finish, configure } from './test-lib.mjs';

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

finish();
