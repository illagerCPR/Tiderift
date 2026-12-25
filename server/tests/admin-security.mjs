// admin-security.mjs -- 管理面板 / 限速 / 备份 / 安全加固回归（需已启动 server/index.mjs）
// 由旧 server/tests/test-*.mjs 合并；每段在 isolated() 沙箱内执行，保留分段断言与原输出。
import { finish, counts } from './test-lib.mjs';
import { isolated } from '../../tests/lib/isolate.mjs';
import { closeTrackedSockets } from './lib/ws-track.mjs';

// ── test-admin：阶段 4 服务器管理面板回归：房间上限 / 踢出 / 清掉落物 / 配置 ────────────────────────────────────────────────────────────────────
// test-admin.mjs -- 阶段 4 服务器管理面板回归：房间上限 / 踢出 / 清掉落物 / 配置
// 用法：node server/tests/admin-security.mjs   （先启动 server/index.mjs，端口 3001）
// 依赖 ws（server/package.json 已声明）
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


configure({ style: 'admin' });

const WS_URL = 'ws://127.0.0.1:3001/ws';
const API = 'http://127.0.0.1:3001/api';

function connect(name) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(WS_URL);
    const p = { ws, id: null, inbox: [], waiters: [] };
    ws.on('message', (raw) => {
      const m = JSON.parse(raw.toString());
      p.inbox.push(m);
      for (let i = p.waiters.length - 1; i >= 0; i--) {
        if (p.waiters[i](m)) p.waiters.splice(i, 1);
      }
    });
    ws.on('open', () => {
      ws.send(JSON.stringify({ t: 'hello', name, version: PROTOCOL_VERSION }));
    });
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

function send(p, type, data = {}) { p.ws.send(JSON.stringify({ t: type, ...data })); }

function waitFor(p, pred, timeout = 3000) {
  return new Promise((resolve) => {
    const hit = p.inbox.find(pred);
    if (hit) return resolve(hit);
    const t = setTimeout(() => resolve(null), timeout);
    p.waiters.push((m) => { if (pred(m)) { clearTimeout(t); resolve(m); return true; } return false; });
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

console.log('阶段 4 管理面板回归 ================');

// 先重置配置为宽松值（上限 10），避免影响其它用例
await fetch(API + '/config', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ dropTtlMs: 300000, maxPlayersPerRoom: 10 }),
});

// --- 用例 1：房间人数上限 ---
{
  console.log('[1] 房间人数上限 (maxPlayersPerRoom=2)');
  await fetch(API + '/config', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ maxPlayersPerRoom: 2 }),
  });
  const a = await connect('上限A');
  const b = await connect('上限B');
  const c = await connect('上限C');
  send(a, 'create_room', { room: 'cap-room', seed: 777, mode: 'survival' });
  await sleep(100);
  send(b, 'join_room', { room: 'cap-room' });
  await sleep(100);
  send(c, 'join_room', { room: 'cap-room' });
  await sleep(300);
  const cKicked = await waitFor(c, (m) => m.t === 'kicked');
  ok('第 3 人收到 kicked（房间已满）', !!cKicked, JSON.stringify(cKicked || {}));
  ok('第 1 人仍在房间（未收到 kicked）', !a.inbox.some((m) => m.t === 'kicked'));
  a.ws.close(); b.ws.close(); c.ws.close();
  await sleep(100);
}

// --- 用例 2：踢出玩家 ---
{
  console.log('[2] 管理面板踢出玩家');
  const a = await connect('踢出A');
  const b = await connect('踢出B');
  send(a, 'create_room', { room: 'kick-room', seed: 888, mode: 'survival' });
  await sleep(100);
  send(b, 'join_room', { room: 'kick-room' });
  await sleep(200);
  const st = await (await fetch(API + '/status')).json();
  const target = st.rooms.find((r) => r.name === 'kick-room').players.find((p) => p.name === '踢出B');
  ok('面板能看到玩家 B', !!target, JSON.stringify(target || {}));
  const kr = await (await fetch(API + '/kick', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ playerId: target.id }),
  })).json();
  ok('kick 接口返回 ok', kr.ok === true, JSON.stringify(kr));
  await sleep(200);
  const st2 = await (await fetch(API + '/status')).json();
  const still = st2.rooms.find((r) => r.name === 'kick-room').players.some((p) => p.id === target.id);
  ok('被踢玩家从房间移除', !still);
  // 被踢玩家收到 kicked（若连接尚在）——这里 B 可能已被服务端 close
  ok('kick 响应含房间名', kr.room === 'kick-room');
  a.ws.close();
  await sleep(100);
}

// --- 用例 3：清空掉落物 ---
{
  console.log('[3] 清空房间掉落物');
  const a = await connect('掉落A');
  send(a, 'create_room', { room: 'drop-room', seed: 999, mode: 'survival' });
  await sleep(150);
  send(a, 'drop_spawn', { x: 1, y: 65, z: 1, name: 'apple', count: 1 });
  await sleep(150);
  let st = await (await fetch(API + '/status')).json();
  const before = st.rooms.find((r) => r.name === 'drop-room').drops;
  ok('掉落物已记录', before >= 1, `drops=${before}`);
  const cr = await (await fetch(API + '/room/drop-room/clear-drops', { method: 'POST' })).json();
  ok('清空接口返回数量', Number.isInteger(cr.removed) && cr.removed >= 1, JSON.stringify(cr));
  await sleep(150);
  st = await (await fetch(API + '/status')).json();
  const after = st.rooms.find((r) => r.name === 'drop-room').drops;
  ok('掉落物已清空', after === 0, `drops=${after}`);
  a.ws.close();
  await sleep(100);
}

// --- 用例 4：删除房间（重置世界） ---
{
  console.log('[4] 删除房间并重置世界存档');
  const a = await connect('删除A');
  send(a, 'create_room', { room: 'del-room', seed: 1111, mode: 'survival' });
  await sleep(150);
  send(a, 'block_set', { x: 5, y: 64, z: 5, id: 1 });
  await sleep(150);
  let st = await (await fetch(API + '/status')).json();
  ok('房间存在且方块已记录', !!st.rooms.find((r) => r.name === 'del-room'));
  const dr = await (await fetch(API + '/room/del-room/delete', { method: 'POST' })).json();
  ok('删除接口返回 ok', dr.ok === true, JSON.stringify(dr));
  await sleep(200);
  st = await (await fetch(API + '/status')).json();
  ok('房间已从内存移除', !st.rooms.find((r) => r.name === 'del-room'));
  // 房间内玩家被踢出
  ok('玩家收到 kicked（房间被删）', a.inbox.some((m) => m.t === 'kicked'));
  // 重新加入同名房间应新建世界（seed 变化/新）
  const b = await connect('删除B');
  send(b, 'join_room', { room: 'del-room' });
  await sleep(200);
  const wi = await waitFor(b, (m) => m.t === 'world_info');
  ok('重新加入同名房间自动重建世界', !!wi && Number.isInteger(wi.seed), JSON.stringify(wi || {}));
  b.ws.close();
  await sleep(100);
}

// --- 用例 5：配置读写 ---
{
  console.log('[5] 配置读写与非法值过滤');
  const g = await (await fetch(API + '/config')).json();
  ok('GET config 返回全部字段', !!g.config && Number.isInteger(g.config.dropTtlMs));
  const r = await (await fetch(API + '/config', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ dropTtlMs: 999999999, maxPlayersPerRoom: 5 }), // 非法 + 合法
  })).json();
  ok('非法值被忽略、合法值生效', r.config.dropTtlMs !== 999999999 && r.config.maxPlayersPerRoom === 5, JSON.stringify(r.config));
  // 恢复默认
  await fetch(API + '/config', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ dropTtlMs: 300000, maxPlayersPerRoom: 10 }),
  });
}

// --- 用例 6：广播 ---
{
  console.log('[6] 管理面板广播');
  const a = await connect('广播A');
  send(a, 'create_room', { room: 'bcast-room', seed: 2222, mode: 'survival' });
  await sleep(150);
  const br = await (await fetch(API + '/broadcast', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: '服务器即将维护' }),
  })).json();
  ok('广播接口 ok', br.ok === true, JSON.stringify(br));
  const chat = await waitFor(a, (m) => m.t === 'chat');
  ok('房间内玩家收到系统广播', !!chat && chat.fromId === 0 && chat.text.includes('服务器即将维护'), JSON.stringify(chat || {}));
  a.ws.close();
  await sleep(100);
}

// --- 用例 7：管理面板鉴权（阶段5） ---
{
  console.log('[7] 管理面板鉴权 adminToken');
  // 开启鉴权（当前未开启，无需口令即可设置）
  const set = await (await fetch(API + '/config', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ adminToken: 's3cret' }),
  })).json();
  ok('开启鉴权成功（adminToken 返回掩码）', set.ok === true && set.config.adminToken === '****', JSON.stringify(set.config));

  const noAuth = await fetch(API + '/status');
  ok('无口令访问 /api/status -> 401', noAuth.status === 401);
  const badAuth = await fetch(API + '/status', { headers: { 'Authorization': 'Bearer wrong' } });
  ok('错误口令访问 -> 401', badAuth.status === 401);
  const okAuth = await fetch(API + '/status', { headers: { 'Authorization': 'Bearer s3cret' } });
  ok('正确口令访问 -> 200', okAuth.status === 200);
  const cfg = await (await fetch(API + '/config', { headers: { 'Authorization': 'Bearer s3cret' } })).json();
  ok('config 中 adminToken 被掩码', cfg.config.adminToken === '****', JSON.stringify(cfg.config.adminToken));
  const kickNoAuth = await fetch(API + '/kick', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  ok('无口令踢人 -> 401', kickNoAuth.status === 401);

  // 关闭鉴权（用口令清空），否则后续清理请求会 401
  const clear = await (await fetch(API + '/config', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer s3cret' },
    body: JSON.stringify({ adminToken: '' }),
  })).json();
  ok('用正确口令关闭鉴权', clear.ok === true && clear.config.adminToken === '');
  const again = await fetch(API + '/status');
  ok('关闭鉴权后无口令恢复访问', again.status === 200);
}

// 清理：删除测试房间
for (const name of ['cap-room', 'kick-room', 'drop-room', 'del-room', 'bcast-room']) {
  await fetch(API + '/room/' + name + '/delete', { method: 'POST' }).catch(() => {});
}

const { total, passed } = counts();
console.log(`\n结果: ${passed}/${total} PASS`);

} catch (err) {
  assert('[test-admin] 段内未捕获异常', false, (err && err.stack) || String(err));
} finally {
  await closeTrackedSockets();
}
});

// ── test-idea4：Idea-4 服务器回归：A 房间配置开关（PvP/怪物）+ B 世界备份 + C 消息速率限制 ────────────────────────────────────────────────────────────────────
// test-idea4.mjs -- Idea-4 服务器回归：A 房间配置开关（PvP/怪物）+ B 世界备份 + C 消息速率限制
// 覆盖：API 校验/落盘、world_info.settings 下发、服务器权威过滤（攻击/怪物）、
//       room_settings 热广播（异房间不串扰）、重开生效、默认全开、
//       备份导出（内存/磁盘/404/权限）、store 备份修剪、限速丢包/热恢复/心跳豁免/日志聚合
// 用法：node server/tests/admin-security.mjs   （先启动 server/index.mjs，端口 3001）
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
const fs = (await import('node:fs')).default;
const os = (await import('node:os')).default;
const path = (await import('node:path')).default;
const store = await import('../store.js');
const { CONFIG_PATH, WORLD_DIR } = await import('./lib/server-paths.mjs');


configure({ style: 'spaced' });

// 命名避开全局类（const URL 会遮蔽全局 URL 构造器，new URL 在 try 内静默炸掉的教训）
const WS_URL = 'ws://127.0.0.1:3001/ws';
const API = 'http://127.0.0.1:3001/api';

function connect(name) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(WS_URL);
    const p = { ws, id: null, name, inbox: [], waiters: [], closed: false };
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

// 管理接口可能已开鉴权（跑批中前序套件建号并持久化 config）：
// op 测试用未过期 op 账号；viewer 403 用 role='viewer' 账号（无账号则该条走"未开启鉴权放行"分支）
const cfgPath = CONFIG_PATH;
let opToken = null, viewerToken = null, authOn = false;
try {
  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  const accs = Array.isArray(cfg.adminAccounts) ? cfg.adminAccounts : [];
  const live = accs.filter((a) => !a.expires || Date.now() / 1000 < a.expires);
  opToken = (live.find((a) => a.role !== 'viewer') || live[0] || {}).token || null;
  viewerToken = (live.find((a) => a.role === 'viewer') || {}).token || null;
  authOn = live.length > 0;
} catch { /* 无 config = 未开鉴权 */ }

const api = async (method, p, body = null, token = opToken) => {
  const res = await fetch(API + p, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
};

// Idea-4B：备份接口返回附件，需要原始 headers/text
const rawApi = async (method, p, token = opToken) => {
  const res = await fetch(API + p, { method, headers: token ? { Authorization: `Bearer ${token}` } : {} });
  return { status: res.status, headers: res.headers, text: await res.text() };
};

const ROOM = `i4a-${Date.now()}`;
const ROOM_DEF = `i4a-def-${Date.now()}`;
const ROOM_OTHER = `i4a-other-${Date.now()}`;

// ---- 1. API 基础：GET 全表 + 非法 body 拒绝 ----
{
  const r0 = await api('GET', '/settings');
  assert('GET /api/settings 200 且 roomSettings 为对象', r0.status === 200 && r0.data.roomSettings && typeof r0.data.roomSettings === 'object');

  const bad1 = await api('POST', `/room/${encodeURIComponent(ROOM)}/settings`, { pvp: 1 });
  assert('pvp 非 boolean → 400', bad1.status === 400, `got ${bad1.status}`);
  const bad2 = await api('POST', `/room/${encodeURIComponent(ROOM)}/settings`, {});
  assert('空 patch → 400', bad2.status === 400, `got ${bad2.status}`);
}

// ---- 2. 关闭 PvP + 怪物 → 落盘 + 回显 ----
{
  const r = await api('POST', `/room/${encodeURIComponent(ROOM)}/settings`, { pvp: false, mobs: false });
  assert('POST 关闭 pvp+mobs → 200 回显', r.status === 200 && r.data.ok && r.data.settings.pvp === false && r.data.settings.mobs === false);
  let persisted = false;
  try {
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    persisted = cfg.roomSettings && cfg.roomSettings[ROOM] && cfg.roomSettings[ROOM].pvp === false && cfg.roomSettings[ROOM].mobs === false;
  } catch { /* config 不存在 */ }
  assert('配置已落盘 config.json', persisted);
}

// ---- 3. world_info.settings 下发（创建/加入两条路径）----
const A = await connect('i4a-甲');
send(A, 'create_room', { room: ROOM, seed: 4451, mode: 'survival' });
const wiA = await waitFor(A, (m) => m.t === 'world_info');
assert('创建者 world_info 带 settings pvp=false', !!wiA && wiA.settings && wiA.settings.pvp === false && wiA.settings.mobs === false);

const B = await connect('i4a-乙');
send(B, 'join_room', { room: ROOM });
const wiB = await waitFor(B, (m) => m.t === 'world_info');
assert('加入者 world_info 带 settings pvp=false', !!wiB && wiB.settings && wiB.settings.pvp === false && wiB.settings.mobs === false);

// 对照组：另一房间在线玩家（热广播不得串扰）
const C = await connect('i4a-丙');
send(C, 'create_room', { room: ROOM_OTHER, seed: 4452, mode: 'survival' });
await waitFor(C, (m) => m.t === 'world_info');

// ---- 4. PvP 关闭：服务器权威短路 ----
{
  await sleep(150);
  send(A, 'attack_player', { targetId: B.id, damage: 5 });
  const hitB = await waitFor(B, (m) => m.t === 'attack_player', 1200);
  assert('PvP 关：受害者收不到 attack_player', hitB === null);
  const hint = await waitFor(A, (m) => m.t === 'chat' && m.from === '系统' && /PvP/.test(m.text || ''), 1500);
  assert('PvP 关：攻击者收到系统提示', !!hint);
}

// ---- 5. 怪物生成关闭：不分配 id 不转发 ----
{
  await sleep(150);
  send(A, 'mob_spawn', { type: 'zombie', x: 1, y: 66, z: 1 });
  const mA = await waitFor(A, (m) => m.t === 'mob_spawn', 1200);
  const mB = await waitFor(B, (m) => m.t === 'mob_spawn', 300);
  assert('mobs 关：发起者收不到 mob_spawn 回执', mA === null);
  assert('mobs 关：他人收不到 mob_spawn', mB === null);
  const hint = await waitFor(A, (m) => m.t === 'chat' && m.from === '系统' && /怪物/.test(m.text || ''), 1500);
  assert('mobs 关：发起者收到系统提示', !!hint);
}

// ---- 6. 热广播：同房间收到、异房间不串扰；随后恢复生效 ----
{
  const r = await api('POST', `/room/${encodeURIComponent(ROOM)}/settings`, { pvp: true });
  const rsA = await waitFor(A, (m) => m.t === 'room_settings', 1500);
  const rsB = await waitFor(B, (m) => m.t === 'room_settings', 300);
  const rsC = C.inbox.find((m) => m.t === 'room_settings');
  assert('热广播：同房间玩家收到 room_settings', !!rsA && rsA.pvp === true && rsA.mobs === false && rsA.room === ROOM);
  assert('热广播：同房间第二人收到', !!rsB);
  assert('热广播：异房间玩家不串扰', !rsC);

  // 恢复后 PvP 攻击照常中继
  await sleep(150);
  send(A, 'attack_player', { targetId: B.id, damage: 5 });
  const hitB = await waitFor(B, (m) => m.t === 'attack_player' && m.fromId === A.id, 1500);
  assert('PvP 开：attack_player 正常中继', !!hitB);
}

// ---- 7. mobs 单独恢复 → 怪物转发恢复（含发起者回执）----
{
  const r = await api('POST', `/room/${encodeURIComponent(ROOM)}/settings`, { mobs: true });
  assert('POST 单独开 mobs → 200（pvp 保持开）', r.status === 200 && r.data.settings.pvp === true && r.data.settings.mobs === true);
  const rsB = await waitFor(B, (m) => m.t === 'room_settings' && m.mobs === true, 1500);
  assert('热广播：mobs 恢复送达', !!rsB);
  await sleep(150);
  send(A, 'mob_spawn', { type: 'zombie', x: 2, y: 66, z: 2 });
  const mA = await waitFor(A, (m) => m.t === 'mob_spawn' && m.type === 'zombie', 1500);
  const mB = await waitFor(B, (m) => m.t === 'mob_spawn' && m.type === 'zombie', 300);
  assert('mobs 开：发起者收到回执', !!mA);
  assert('mobs 开：他人收到广播', !!mB);
}

// ---- 8. 未配置房间 = 默认全开 ----
{
  const D = await connect('i4a-丁');
  send(D, 'create_room', { room: ROOM_DEF, seed: 4453, mode: 'survival' });
  const wi = await waitFor(D, (m) => m.t === 'world_info');
  assert('未配置房间 world_info.settings 默认全开', !!wi && wi.settings && wi.settings.pvp === true && wi.settings.mobs === true);
  D.ws.close();
}

// ---- 9. viewer 角色 POST → 403（鉴权开启时）----
{
  if (authOn && viewerToken) {
    const r = await api('POST', `/room/${encodeURIComponent(ROOM)}/settings`, { pvp: false }, viewerToken);
    assert('viewer POST settings → 403', r.status === 403, `got ${r.status}`);
    const g = await api('GET', '/settings', null, viewerToken);
    assert('viewer GET settings → 200', g.status === 200, `got ${g.status}`);
  } else {
    assert('viewer 403（跳过：鉴权未开启）', true);
  }
}

// ---- 10. Idea-4B：世界备份导出 ----
{
  // 房间在内存（A 在线）→ 内存快照
  const r = await rawApi('GET', `/room/${encodeURIComponent(ROOM)}/backup`);
  const disp = r.headers.get('content-disposition') || '';
  let snap = null;
  try { snap = JSON.parse(r.text); } catch { /* 非法 JSON */ }
  assert('备份导出 200 + attachment 头', r.status === 200 && /attachment/.test(disp), `got ${r.status}`);
  assert('备份内容为完整快照（name/seed/dimensionBlocks）', !!snap && snap.name === ROOM && Number.isInteger(snap.seed) && typeof snap.dimensionBlocks === 'object');

  // 房间不在内存、无磁盘存档 → 404
  const r404 = await rawApi('GET', `/room/${encodeURIComponent('i4a-nope-' + Date.now())}/backup`);
  assert('未知房间备份 → 404', r404.status === 404, `got ${r404.status}`);

  // 磁盘存档回读（房间未被本次启动触碰）
  const diskName = 'i4b-diskroom';
  fs.writeFileSync(
    path.join(WORLD_DIR, store.roomFileName(diskName) + '.json'),
    JSON.stringify({ name: diskName, seed: 777, time: 0.5, nextDropId: 1, nextMobId: 1, dimensionBlocks: {}, dimensionContainers: {}, drops: [] }),
  );
  const rDisk = await rawApi('GET', `/room/${encodeURIComponent(diskName)}/backup`);
  let diskSnap = null;
  try { diskSnap = JSON.parse(rDisk.text); } catch { /* 非法 JSON */ }
  assert('磁盘存档回读导出（无内存房间）', rDisk.status === 200 && !!diskSnap && diskSnap.seed === 777);
  fs.unlinkSync(path.join(WORLD_DIR, store.roomFileName(diskName) + '.json'));

  // viewer 权限（鉴权开启时）
  if (authOn && viewerToken) {
    const rv = await rawApi('GET', `/room/${encodeURIComponent(ROOM)}/backup`, viewerToken);
    assert('viewer 备份导出 → 403（op 专属）', rv.status === 403, `got ${rv.status}`);
  } else {
    assert('viewer 备份 403（跳过：鉴权未开启）', true);
  }

  // store 层：备份写入 / 列表排序 / 修剪保留份数
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'i4b-backup-'));
  const fakeRoom = { name: 'i4b-单测', seed: 1, biomeScale: null, time: 0.5, nextDropId: 1, nextMobId: 1, dimensionBlocks: new Map(), dimensionContainers: new Map(), drops: new Map() };
  const f1 = store.backupRoom(fakeRoom, tmp);
  await sleep(5);
  const f2 = store.backupRoom(fakeRoom, tmp);
  await sleep(5);
  const f3 = store.backupRoom(fakeRoom, tmp);
  const list = store.listBackups('i4b-单测', tmp);
  assert('backupRoom 写入 + listBackups 排序（最新在前）', list.length === 3 && list[0].file === f3 && list[1].file === f2 && list[2].file === f1);
  const removed = store.pruneBackups('i4b-单测', 1, tmp);
  assert('pruneBackups 只保留最新 1 份', removed.length === 2 && store.listBackups('i4b-单测', tmp).length === 1);
  fs.rmSync(tmp, { recursive: true, force: true });

  // 自动备份配置读写与范围校验（非法值忽略）
  const cfgSet = await api('POST', '/config', { backupIntervalMinutes: 30, backupKeep: 5 });
  assert('自动备份配置保存 → 200', cfgSet.status === 200 && cfgSet.data.config.backupIntervalMinutes === 30 && cfgSet.data.config.backupKeep === 5);
  const cfgBad = await api('POST', '/config', { backupIntervalMinutes: 99999, backupKeep: 0 });
  assert('自动备份非法值忽略（保持原值）', cfgBad.status === 200 && cfgBad.data.config.backupIntervalMinutes === 30 && cfgBad.data.config.backupKeep === 5);
}

// ---- 11. Idea-4C：消息速率限制（chat/block/state 分级令牌桶）----
{
  // 收紧三档到 3 次/分钟
  const tighten = await api('POST', '/config', { rateLimits: { chat: 3, block: 3, state: 3 } });
  assert('限速配置收紧 → 200 回显', tighten.status === 200 && tighten.data.config.rateLimits.chat === 3 && tighten.data.config.rateLimits.block === 3 && tighten.data.config.rateLimits.state === 3);
  const badRl = await api('POST', '/config', { rateLimits: '垃圾' });
  assert('rateLimits 非对象 → 保持原值', badRl.status === 200 && badRl.data.config.rateLimits.chat === 3);

  await sleep(150);
  // chat：5 发 3 中
  for (let i = 0; i < 5; i++) send(A, 'chat', { text: `限速${i}` });
  await sleep(500);
  const gotB = B.inbox.filter((m) => m.t === 'chat' && m.fromId === A.id && (m.text || '').startsWith('限速')).length;
  assert('chat 桶：5 条只广播 3 条', gotB === 3, `got ${gotB}`);

  // block：5 发 3 中
  for (let i = 0; i < 5; i++) send(A, 'block_set', { x: 10 + i, y: 70, z: 10, id: 3 });
  await sleep(500);
  const gotBlocks = B.inbox.filter((m) => m.t === 'block_change' && m.by === A.id).length;
  assert('block 桶：5 条只广播 3 条', gotBlocks === 3, `got ${gotBlocks}`);

  // state：5 发 3 中
  for (let i = 0; i < 5; i++) send(A, 'player_state', { x: 1, y: 66, z: 1, yaw: 0, pitch: 0 });
  await sleep(500);
  const gotStates = B.inbox.filter((m) => m.t === 'player_state' && m.id === A.id).length;
  assert('state 桶：5 条只广播 3 条', gotStates === 3, `got ${gotStates}`);

  // PING 豁免：桶耗尽后心跳仍通
  send(A, 'ping', { seq: 4321, ts: 1 });
  const pong = await waitFor(A, (m) => m.t === 'pong' && m.seq === 4321, 1500);
  assert('PING 不受限速（心跳豁免）', !!pong);

  // 丢包计数进 /api/status
  const st = await api('GET', '/status');
  const players = (st.data.rooms || []).find((x) => x.name === ROOM)?.players || [];
  const pa = players.find((x) => x.name === A.name) || {};
  assert('status 携带 dropped 计数（chat/block/state 各≥2）', (pa.dropped?.chat || 0) >= 2 && (pa.dropped?.block || 0) >= 2 && (pa.dropped?.state || 0) >= 2, JSON.stringify(pa.dropped || {}));

  // 聚合日志（10s sweep，轮询最多 13s）
  let logged = false;
  for (let i = 0; i < 13 && !logged; i++) {
    await sleep(1000);
    const lg = await api('GET', '/logs');
    logged = (lg.data.logs || []).some((l) => l.op === 'rate-limit');
  }
  assert('rate-limit 聚合日志落 adminLog', logged);

  // 热恢复：限额回升后立即放行
  const restore = await api('POST', '/config', { rateLimits: { chat: 30, block: 900, state: 1800 } });
  assert('限速恢复默认 → 200', restore.status === 200 && restore.data.config.rateLimits.chat === 30);
  await sleep(150);
  send(A, 'chat', { text: '恢复后通了' });
  const okMsg = await waitFor(B, (m) => m.t === 'chat' && (m.text || '') === '恢复后通了', 1500);
  assert('热生效：恢复后消息不再被丢', !!okMsg);
}

// ---- 清理：删除测试房间 + 还原配置（防污染后续套件/重复跑批）----
for (const rn of [ROOM, ROOM_DEF, ROOM_OTHER]) {
  await api('POST', `/room/${encodeURIComponent(rn)}/delete`, {});
}
await api('POST', '/config', { backupIntervalMinutes: 0, backupKeep: 10, rateLimits: { chat: 30, block: 900, state: 1800 }, roomSettings: {} });
A.ws.close(); B.ws.close(); C.ws.close();

const { total, passed } = counts();
console.log(`\n结果: ${passed}/${total} 通过`);

} catch (err) {
  assert('[test-idea4] 段内未捕获异常', false, (err && err.stack) || String(err));
} finally {
  await closeTrackedSockets();
}
});

// ── test-skinlog：Build 22 ④：皮肤代理拉取写管理日志（面板"操作日志"可见） ──────────────────────────────────────────────────────────────────
// test-skinlog.mjs -- Build 22 ④：皮肤代理拉取写管理日志（面板"操作日志"可见）
// 覆盖：非法格式 400 出口即记日志、detail 带 IP/用户名/结果码；S7 起同一 IP 10s 窗口内聚合为一条汇总
// （重复拉取就地累加计数，不再逐条新增行——防高频入口刷爆 200 条环形缓冲）。
// 用法：node server/tests/admin-security.mjs（先启动 server/index.mjs，端口 3001）
// 不访问外网：用非法格式用户名走 400 快速失败出口验证日志链路；Mojang 三跳链路由浏览器冒烟覆盖。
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
const fs = (await import('node:fs')).default;
const { CONFIG_PATH } = await import('./lib/server-paths.mjs');


const API = 'http://127.0.0.1:3001/api';
const SKIN = 'http://127.0.0.1:3001/api/skin/';

// 跑批中前序套件可能开启鉴权（config.json 持久化）——带未过期 op 账号
const cfgPath = CONFIG_PATH;
let opToken = null;
try {
  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  const accs = Array.isArray(cfg.adminAccounts) ? cfg.adminAccounts : [];
  const live = accs.filter((a) => !a.expires || Date.now() / 1000 < a.expires);
  opToken = (live.find((a) => a.role !== 'viewer') || live[0] || {}).token || null;
} catch { /* 无 config = 未开鉴权 */ }

const api = async (p) => {
  const res = await fetch(API + p, {
    headers: opToken ? { Authorization: `Bearer ${opToken}` } : {},
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
};

// 1. 非法格式用户名（2 位）→ 400，代理出口即拒
const bad = await fetch(SKIN + 'xx');
assert('非法格式用户名返回 400', bad.status === 400);

// 2. 管理日志含 skin-fetch 条目：带用户名 + 结果码
const logs = await api('/logs');
assert('/api/logs 200', logs.status === 200);
const entry = (logs.data.logs || []).find((l) => l.op === 'skin-fetch' && l.detail.includes('"xx"'));
assert('日志含 skin-fetch 条目（用户名 "xx"）', !!entry);
assert('日志 detail 带结果码 400', !!entry && entry.detail.includes('400'));
assert('日志 detail 带来源 IP', !!entry && /127\.0\.0\.1/.test(entry.detail));

// 3. S7 日志节流：同一 IP 10s 窗口内重复拉取不再新增行，而是就地更新同一条汇总（计数累加）
await fetch(SKIN + 'xx');
const logs2 = await api('/logs');
const hits = (logs2.data.logs || []).filter((l) => l.op === 'skin-fetch' && l.detail.includes('"xx"'));
assert('10s 窗口内重复拉取聚合为一条（不逐条新增）', hits.length === 1);
assert('汇总含请求数（≥2 次）', !!hits[0] && /拉取皮肤 [2-9]\d* 次/.test(hits[0].detail));
assert('汇总含失败数且保留最近原因（结果码 400）', !!hits[0] && /失败 [1-9]\d*/.test(hits[0].detail) && hits[0].detail.includes('"xx"') && hits[0].detail.includes('400'));

} catch (err) {
  assert('[test-skinlog] 段内未捕获异常', false, (err && err.stack) || String(err));
} finally {
  await closeTrackedSockets();
}
});

// ── test-hardening-net：轮 5 服务器加固网络层回归（S6 限速扩档 / S7 皮肤端点加固 / S10 删房清理 / ────────────────────────────────────────────────────────────
// test-hardening-net.mjs -- 轮 5 服务器加固网络层回归（S6 限速扩档 / S7 皮肤端点加固 / S10 删房清理 /
// S11 协议版本校验 / S12 心跳热生效）。用法：node server/tests/admin-security.mjs（先启动 server/index.mjs，端口 3001）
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
const fs = (await import('node:fs')).default;
const path = (await import('node:path')).default;
const { PROTOCOL_VERSION } = await import('../protocol.js');
const store = await import('../store.js');
const { SERVER_DIR } = await import('./lib/server-paths.mjs');


configure({ style: 'spaced' });

const URL_WS = 'ws://127.0.0.1:3001/ws';
const BASE = 'http://127.0.0.1:3001';
const DIR = SERVER_DIR;
const tag = Date.now().toString(36);
const suiteStart = Date.now();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 管理 API：跑批中前序套件可能开启鉴权（config.json 持久化）——带未过期 op 账号
let opToken = null;
try {
  const cfg = JSON.parse(fs.readFileSync(path.join(DIR, 'config.json'), 'utf8'));
  const accs = Array.isArray(cfg.adminAccounts) ? cfg.adminAccounts : [];
  const live = accs.filter((a) => !a.expires || Date.now() / 1000 < a.expires);
  opToken = (live.find((a) => a.role !== 'viewer') || live[0] || {}).token || null;
} catch { /* 无 config = 未开鉴权 */ }

const api = async (method, p, body) => {
  const res = await fetch(BASE + p, {
    method,
    headers: {
      ...(opToken ? { Authorization: 'Bearer ' + opToken } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
};

// 建连接（自动回 pong），不自动握手——版本用例需要观察 kicked
function open() {
  const ws = new WebSocket(URL_WS);
  const p = { ws, id: null, protocol: undefined, legacy: undefined, inbox: [], waiters: [], closed: false, pings: [] };
  ws.on('message', (raw) => {
    let m;
    try { m = JSON.parse(raw.toString()); } catch { return; }
    if (m.t === 'ping') { p.pings.push(Date.now()); ws.send(JSON.stringify({ t: 'pong' })); }
    p.inbox.push(m);
    for (let i = p.waiters.length - 1; i >= 0; i--) if (p.waiters[i](m)) p.waiters.splice(i, 1);
  });
  ws.on('close', () => { p.closed = true; });
  ws.on('error', () => {});
  return p;
}

const opened = (p) => new Promise((res, rej) => {
  if (p.ws.readyState === 1) return res();
  p.ws.on('open', res);
  p.ws.on('error', rej);
});

function waitFor(p, pred, timeout = 3000) {
  return new Promise((resolve) => {
    const hit = p.inbox.find(pred);
    if (hit) return resolve(hit);
    const t = setTimeout(() => resolve(null), timeout);
    p.waiters.push((m) => { if (pred(m)) { clearTimeout(t); resolve(m); return true; } return false; });
  });
}

function waitClosed(p, timeout = 2000) {
  if (p.closed) return Promise.resolve(true);
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(false), timeout);
    p.ws.once('close', () => { clearTimeout(t); resolve(true); });
  });
}

const OMIT = Symbol('omit-version'); // 显式表示「HELLO 不带 version 字段」（旧客户端）

// 握手：version=OMIT 表示省略该字段；null 表示字段值为 null
async function handshake(name, version = PROTOCOL_VERSION) {
  const p = open();
  await opened(p);
  const hello = { t: 'hello', name };
  if (version !== OMIT) hello.version = version;
  p.ws.send(JSON.stringify(hello));
  const w = await waitFor(p, (m) => m.t === 'welcome', 2000);
  if (w) { p.id = w.selfId; p.protocol = w.protocol; p.legacy = w.legacy; }
  return p;
}

const send = (p, t, d = {}) => p.ws.send(JSON.stringify({ t, ...d }));

// 合法档案样例（与 test-profile 同口径的 V2 紧凑格式）
const goodProfile = () => ({
  inventory: { slots: [{ n: 'dirt', c: 12 }, null, null], armor: [null, null, null, null] },
  position: { x: 12.5, y: 64, z: -3.25 },
  dim: 'overworld',
  health: 17.5, food: 18, saturation: 4, xp: 33, xpLevel: 2,
});

const rmRoom = (room) => api('POST', '/api/room/' + encodeURIComponent(room) + '/delete');

console.log('服务器加固（网络层）回归 ================');

// --- 用例 1（S11）：协议版本校验 ---
{
  console.log('[1] S11：协议版本校验');
  for (const bad of ['0.1', PROTOCOL_VERSION + 1]) {
    const p = open();
    await opened(p);
    p.ws.send(JSON.stringify({ t: 'hello', name: 'ver-bad' + tag, version: bad }));
    const kick = await waitFor(p, (m) => m.t === 'kicked', 2000);
    assert('version=' + JSON.stringify(bad) + ' → 收 kicked', !!kick, kick ? 'reason=' + kick.reason : '无 kicked');
    assert('version=' + JSON.stringify(bad) + ' → 连接被关闭', await waitClosed(p));
    assert('version=' + JSON.stringify(bad) + ' → kicked 提示协议版本不一致', !!kick && /协议版本不一致/.test(kick.reason || ''), (kick && kick.reason) || '');
  }

  const ok = await handshake('ver-ok' + tag, PROTOCOL_VERSION);
  assert('version=PROTOCOL_VERSION → 正常收到 welcome', !!ok.id, 'id=' + ok.id);
  assert('welcome.protocol === PROTOCOL_VERSION', ok.protocol === PROTOCOL_VERSION, 'protocol=' + ok.protocol);
  assert('新客户端 welcome.legacy 非 true', ok.legacy !== true, 'legacy=' + ok.legacy);

  const legacy = await handshake('ver-legacy' + tag, OMIT);
  assert('无 version 字段 → welcome.legacy === true（按旧客户端放行）', legacy.legacy === true && !!legacy.id, 'legacy=' + legacy.legacy);
  assert('旧客户端 welcome 仍带 protocol', legacy.protocol === PROTOCOL_VERSION, 'protocol=' + legacy.protocol);
  const nullVer = await handshake('ver-null' + tag, null);
  assert('version: null → 同样按旧客户端放行（welcome.legacy === true）', nullVer.legacy === true && !!nullVer.id, 'legacy=' + nullVer.legacy);
  nullVer.ws.close();
  const lroom = 'hard-net-legacy-' + tag;
  send(legacy, 'join_room', { room: lroom });
  const lwi = await waitFor(legacy, (m) => m.t === 'world_info' && m.room === lroom, 3000);
  assert('旧客户端仍能 join_room（world_info 送达）', !!lwi, 'room=' + (lwi && lwi.room));
  legacy.ws.close(); ok.ws.close();
  await sleep(200);
  assert('清理一次性房间', (await rmRoom(lroom)).status === 200);
}

// --- 用例 2（S6）：join 档限速 ---
{
  console.log('[2] S6：join 档限速（create/join/switch 每条约一次整账本回放）');
  const room = 'hard-net-join-' + tag;
  const nick = 'jl' + tag; // 服务器昵称上限 16 字符：面板检索必须用同一短名
  const p = await handshake(nick, PROTOCOL_VERSION);
  send(p, 'create_room', { room, seed: 4242, mode: 'survival' });
  const w0 = await waitFor(p, (m) => m.t === 'world_info' && m.room === room, 3000);
  assert('建房成功（基线）', !!w0, 'room=' + (w0 && w0.room));
  await sleep(200);
  const before = p.inbox.filter((m) => m.t === 'world_info').length;
  for (let i = 0; i < 40; i++) send(p, 'join_room', { room });
  await sleep(1500);
  const got = p.inbox.filter((m) => m.t === 'world_info').length - before;
  assert('超出 join 档的请求不再产生 world_info', got < 40, 'world_info +' + got);
  assert('放行量与 join 档容量相符（默认 30/分钟）', got >= 15 && got <= 30, '+' + got);

  const st = await api('GET', '/api/status');
  const ri = (st.data.rooms || []).find((r) => r.name === room);
  const me = ri && (ri.players || []).find((pl) => pl.name === nick);
  assert('面板可见 dropped.join > 0（丢包上报口径已扩档）', !!(me && me.dropped && me.dropped.join > 0), JSON.stringify((me && me.dropped) || {}));
  p.ws.close();
  await sleep(200);
  assert('清理一次性房间', (await rmRoom(room)).status === 200);
}

// --- 用例 3（S7）：/api/skin/ 限频 + 日志节流 ---
{
  console.log('[3] S7：皮肤端点 IP 限频 + 日志聚合节流');
  // 可选外网探针：验证「缓存命中」口径（无外网/上游不可用时跳过，不阻塞 CI）
  let liveCache = false;
  try {
    const r1 = await fetch(BASE + '/api/skin/jeb_', { signal: AbortSignal.timeout(9000) });
    if (r1.status === 200) { await fetch(BASE + '/api/skin/jeb_'); liveCache = true; }
  } catch { liveCache = false; }
  if (!liveCache) console.log('SKIP  外网不可达，跳过「缓存命中」口径断言（其余断言不受影响）');

  const codes = [];
  for (let i = 0; i < 40; i++) codes.push((await fetch(BASE + '/api/skin/zz')).status);
  const n400 = codes.filter((c) => c === 400).length;
  const n429 = codes.filter((c) => c === 429).length;
  assert('非法用户名 → 400（校验出口不变）', n400 > 0, '400×' + n400);
  assert('超限 → 429（IP 限频生效）', n429 > 0, '429×' + n429);
  assert('40 连发未全部放行', n400 + n429 === 40 && n429 >= 5, '400×' + n400 + ' 429×' + n429);

  const logs = await api('GET', '/api/logs');
  const skinLogs = (logs.data.logs || []).filter((l) => l.op === 'skin-fetch' && l.time >= suiteStart);
  assert('skin-fetch 日志条目数远小于请求数（10s 窗口聚合）', skinLogs.length > 0 && skinLogs.length <= 3, 'entries=' + skinLogs.length);
  const agg = skinLogs.find((l) => /拉取皮肤 \d+ 次/.test(l.detail));
  assert('聚合日志含请求数/失败数/最近原因', !!agg && /失败 \d+/.test(agg.detail) && /最近：/.test(agg.detail), agg ? agg.detail : '');
  assert('聚合日志保留来源 IP（审计能力未丢）', !!agg && /127\.0\.0\.1/.test(agg.detail), agg ? agg.detail : '');
  if (liveCache) {
    assert('缓存命中计入聚合（第二次拉取走缓存）', skinLogs.some((l) => /缓存命中 [1-9]/.test(l.detail)), (skinLogs.find((l) => /缓存命中 [1-9]/.test(l.detail)) || {}).detail || '无');
  }
}

// --- 用例 3b（Build 66）：畸形百分号编码的路径段 → 400（不得抛 URIError 变 500） ---
{
  console.log('[3b] 畸形 URI 编码：400 而非 500');
  const skin = await fetch(BASE + '/api/skin/%E0%A4%A');
  assert('/api/skin/ 畸形编码返回 400', skin.status === 400, 'status=' + skin.status);
  const badRoom = await api('POST', '/api/room/%ZZ/settings', { pvp: true });
  assert('/api/room/<bad>/settings 畸形编码返回 400（鉴权缺失时 401）',
    badRoom.status === 400 || badRoom.status === 401, 'status=' + badRoom.status);
  const alive = await fetch(BASE + '/admin');
  assert('畸形编码请求后进程仍存活', alive.status === 200, 'status=' + alive.status);
}

// --- 用例 4（S10）：删房清理世界/档案/备份 ---
{
  console.log('[4] S10：删房清理残留');
  const room = 'hard-net-del-' + tag;
  const p = await handshake('delroom' + tag, PROTOCOL_VERSION);
  send(p, 'create_room', { room, seed: 777, mode: 'survival' });
  const wi = await waitFor(p, (m) => m.t === 'world_info' && m.room === room, 3000);
  assert('建房成功', !!wi, 'room=' + (wi && wi.room));
  send(p, 'profile_save', { profile: goodProfile() });
  await sleep(300);
  p.ws.close();
  await sleep(400); // 退房即刷档案落盘
  const worldFile = path.join(DIR, 'world', room + '.json');
  const profFile = path.join(DIR, 'world', 'players', room + '.players.json');
  assert('前置：世界存档已落盘', fs.existsSync(worldFile), worldFile);
  assert('前置：玩家档案已落盘', fs.existsSync(profFile), profFile);

  // 备份：runAutoBackupOnce 每 60s 才跑一轮，这里直接调同一生产函数落一份，断言删房会清干净
  const backupFile = store.backupRoom({
    name: room, seed: 777, time: 0, nextDropId: 1, nextMobId: 1,
    dimensionBlocks: new Map(), dimensionContainers: new Map(), drops: new Map(),
  });
  const backupPath = path.join(DIR, 'world', 'backups', backupFile);
  assert('前置：备份文件已生成', fs.existsSync(backupPath), backupFile);

  const del = await rmRoom(room);
  assert('删房 API 返回 200', del.status === 200, JSON.stringify(del.data));
  assert('世界存档已删除', !fs.existsSync(worldFile));
  assert('玩家档案已删除（同名重建不再复活旧档）', !fs.existsSync(profFile));
  assert('该房间全部备份已删除', !fs.existsSync(backupPath));
  const st2 = await api('GET', '/api/status');
  assert('房间已从内存注册表移除', !(st2.data.rooms || []).some((r) => r.name === room));
}

// --- 用例 5（S12）：心跳热生效 ---
{
  console.log('[5] S12：心跳周期活读');
  const cfg0 = await api('GET', '/api/config');
  const prevHb = cfg0.data.config && cfg0.data.config.heartbeatMs;
  const p = await handshake('hb' + tag, PROTOCOL_VERSION);

  await api('POST', '/api/config', { heartbeatMs: 2000 });
  const t0 = Date.now();
  while (p.pings.filter((t) => t >= t0).length < 2 && Date.now() - t0 < 8000) await sleep(100);
  const fast = p.pings.filter((t) => t >= t0);
  assert('改小后首个 ping ≤3s 到达（新周期立即生效）', fast.length >= 1 && fast[0] - t0 <= 3000, 'first=+' + (fast[0] - t0) + 'ms');
  assert('相邻 ping 间隔≈新周期 2s（pong 往返计时为证）', fast.length >= 2 && (fast[1] - fast[0]) <= 3000, 'gap=' + (fast.length >= 2 ? (fast[1] - fast[0]) : 'n/a') + 'ms');

  await api('POST', '/api/config', { heartbeatMs: 60000 });
  await sleep(1200); // 让「改大前已到期」的 ping 先落地
  const quietFrom = Date.now();
  await sleep(2500);
  const slow = p.pings.filter((t) => t >= quietFrom).length;
  assert('改大后 2.5s 内无 ping（周期确实每轮现读，不是连接建立时固化）', slow === 0, 'pings=' + slow);

  const restore = await api('POST', '/api/config', { heartbeatMs: prevHb || 15000 });
  assert('心跳配置已恢复原值（不污染后续套件）', restore.status === 200 && restore.data.config.heartbeatMs === (prevHb || 15000), 'heartbeatMs=' + (restore.data.config && restore.data.config.heartbeatMs));
  p.ws.close();
}

// --- 用例 6：静态盘点（源码级防回退绊线） ---
{
  console.log('[6] 静态断言：加固点未回退');
  const srv = fs.readFileSync(path.join(DIR, 'index.mjs'), 'utf8');
  assert('三跳 fetch 均带 5s 超时', (srv.match(/AbortSignal\.timeout\(SKIN_FETCH_TIMEOUT_MS\)/g) || []).length === 3);
  assert('皮肤缓存有上限并惰性清扫', srv.includes('const SKIN_CACHE_MAX = 200;') && srv.includes('skinCacheSet(cacheKey, payload)'));
  assert('皮肤 PNG 域名白名单在位（且 http 自动升级 https）', srv.includes("const SKIN_URL_HOST = 'textures.minecraft.net';") && srv.includes('u.hostname === SKIN_URL_HOST') && srv.includes("u.href.replace(/^http:/, 'https:')"));
  assert('skin-fetch 日志走 10s 聚合节流', srv.includes("logAdmin('skin-fetch', skinFetchNote(ip, username, r), ip)"));
  assert('删房清理档案/备份/时间戳齐全', srv.includes('store.deletePlayerProfiles(roomName)') && srv.includes('store.pruneBackups(roomName, 0)') && srv.includes('lastBackupAt.delete(roomName)'));
  assert('丢包上报遍历 dropped 全部键', srv.includes('for (const k of Object.keys(d))'));
  assert('世界账本 1s 强刷扫描已接线', srv.includes('const worldFlushSweep = setInterval(') && srv.includes('clearInterval(worldFlushSweep)'));
  assert('心跳定时器随连接关闭清理', srv.includes('clearTimeout(hbTimer)'));
  assert('WS 传输层上限在位（maxPayload/总连接/未握手帧守卫）',
    srv.includes('maxPayload: WS_MAX_PAYLOAD') && srv.includes('WS_MAX_CONNECTIONS = 256') &&
    srv.includes('PRE_HELLO_MAX_BYTES = 4096') && srv.includes('PRE_HELLO_MAX_FRAMES = 8'));
  assert('消息处理主体有异常兜底（不让单条坏消息逃成全局未捕获）', srv.includes("logAdmin('ws-message',"));

  const rl = fs.readFileSync(path.join(DIR, 'ratelimit.js'), 'utf8');
  assert('join 档覆盖 CREATE/JOIN/SWITCH_ROOM', /MSG\.CREATE_ROOM \|\| msgType === MSG\.JOIN_ROOM \|\| msgType === MSG\.SWITCH_ROOM/.test(rl));
  assert('skin/profile 档已接入 tierOf 与连接限速器组', rl.includes("return 'skin'") && rl.includes("return 'profile'") && rl.includes('join: new RateLimiter') && rl.includes('skin: new RateLimiter') && rl.includes('profile: new RateLimiter'));
  const cfgSrc = fs.readFileSync(path.join(DIR, 'config.js'), 'utf8');
  assert('默认限速四档齐备（join30/skin30/profile60/skinFetch30）', /join: 30,/.test(cfgSrc) && /skin: 30,/.test(cfgSrc) && /profile: 60,/.test(cfgSrc) && /skinFetch: 30,/.test(cfgSrc));
  assert('sanitizeRateLimits 键集含新档', cfgSrc.includes("['chat', 'block', 'state', 'join', 'skin', 'profile', 'skinFetch', 'ruin', 'misc']"));
  assert('默认限速收录 misc 兜底档（300/min）', /misc: 300,/.test(cfgSrc));
  assert('server.listen 有 error 监听（端口占用显式退出）', srv.includes("server.on('error'") && srv.includes('监听失败'));
  assert('管理 API/WS 跨站守卫在位', srv.includes('sameOriginOrNoOrigin(req)') && srv.includes('jsonContentTypeOk(req)') && srv.includes('wsOriginAllowed(info.req)'));
  assert('读体超限/中断必 settle（413/400 且不再悬挂）', srv.includes('BODY_TOO_LARGE') && srv.includes('BODY_ABORTED') && srv.includes("req.on('close'"));
  assert('单房间读档 + 空房回收 + 备份磁盘回退（尊重数据目录）在位',
    srv.includes('store.loadRoomSnapshot(key)') && srv.includes('room.onEmpty =') && srv.includes('store.loadRoomSnapshotText(roomName)'));
  const roomSrc = fs.readFileSync(path.join(DIR, 'room.js'), 'utf8');
  assert('单条/批量方块路径共用同一准入校验',
    roomSrc.includes('_placementDenied(dim, blocks, key, x, y, z, id)') &&
    (roomSrc.match(/_placementDenied\(/g) || []).length >= 3);
  assert('safeInt/safeNum 只接受 typeof number',
    roomSrc.includes("typeof v === 'number' && Number.isInteger(v)") &&
    roomSrc.includes("typeof v === 'number' && Number.isFinite(v)"));
}

// --- 用例 7：R2 WS 传输层上限（大包/未握手垃圾帧/默认 misc 限速） ---
{
  console.log('[7] R2：WS 传输层上限');
  // (a) 未握手连接发送 >4KB 帧：在 JSON.parse 前关闭连接
  const bigPre = open();
  await opened(bigPre);
  bigPre.ws.send('x'.repeat(8192));
  assert('HELLO 前超长帧 → 连接被关闭', await waitClosed(bigPre, 3000));

  // (b) 未握手连接连续发 9 个非 HELLO 帧：超过 8 帧上限即关闭
  const flood = open();
  await opened(flood);
  for (let i = 0; i < 9; i++) flood.ws.send(JSON.stringify({ t: 'not_hello', i }));
  assert('HELLO 前垃圾帧超过 8 个 → 连接被关闭', await waitClosed(flood, 3000));

  // (c) 已握手连接发送超过 maxPayload 的帧：底层关闭连接
  const oversized = await handshake('wsbig' + tag, PROTOCOL_VERSION);
  oversized.ws.send('x'.repeat(1024 * 1024 + 1024));
  assert('超过 maxPayload 的帧 → 连接被关闭', await waitClosed(oversized, 5000));

  // (d) 未归类消息走 misc 兜底档（默认 300/min），超过后 dropped.misc 增长
  const room = 'hard-net-misc-' + tag;
  const p = await handshake('misc' + tag, PROTOCOL_VERSION);
  send(p, 'create_room', { room, seed: 919, mode: 'survival' });
  const wi = await waitFor(p, (m) => m.t === 'world_info' && m.room === room, 3000);
  assert('misc 限速用例前置：建房成功', !!wi, 'room=' + (wi && wi.room));
  for (let i = 0; i < 320; i++) send(p, 'totally_unknown', { i });
  await sleep(600);
  const st = await api('GET', '/api/status');
  const ri = (st.data.rooms || []).find((r) => r.name === room);
  const me = ri && (ri.players || []).find((pl) => pl.name === 'misc' + tag);
  assert('未归类 C2S 消息被 misc 档限速（dropped.misc > 0）',
    !!(me && me.dropped && me.dropped.misc > 0), JSON.stringify((me && me.dropped) || {}));
  // 心跳豁免：misc 桶耗尽后 PING 仍回 PONG
  send(p, 'ping', { seq: 2468, ts: 1 });
  const pong = await waitFor(p, (m) => m.t === 'pong' && m.seq === 2468, 1500);
  assert('misc 桶耗尽后 PING 仍豁免', !!pong);
  // 拒绝/限速之后新连接仍可正常握手（服务进程存活）
  const ok = await handshake('after-limit' + tag, PROTOCOL_VERSION);
  assert('传输层拒绝后服务仍可正常握手', !!ok.id);
  ok.ws.close(); p.ws.close();
  await sleep(200);
  assert('清理一次性房间', (await rmRoom(room)).status === 200);
}

// --- 用例 8：Build 65 R8 房间/管理稳健性 ---
{
  console.log('[8] R8：跨站守卫 / 读体边界 / 长房名白名单 / 踢出与空房回收');
  const withAuth = (extra) => ({ ...(opToken ? { Authorization: 'Bearer ' + opToken } : {}), ...extra });

  // (a) 管理 API：Origin / Content-Type 守卫与读体边界
  const cfgBefore = (await api('GET', '/api/config')).data.config?.dropTtlMs;
  const plain = await fetch(BASE + '/api/config', {
    method: 'POST', headers: withAuth({ 'Content-Type': 'text/plain' }), body: JSON.stringify({ dropTtlMs: 12345 }),
  });
  assert('管理 API 写请求非 application/json → 415', plain.status === 415, 'status=' + plain.status);
  const cfgAfter = (await api('GET', '/api/config')).data.config?.dropTtlMs;
  assert('非 JSON 写请求未生效', cfgAfter === cfgBefore, `before=${cfgBefore} after=${cfgAfter}`);
  const evilOrigin = await fetch(BASE + '/api/config', {
    method: 'POST', headers: withAuth({ 'Content-Type': 'application/json', Origin: 'http://evil.example' }), body: '{}',
  });
  assert('管理 API 跨源 Origin 写请求 → 403', evilOrigin.status === 403, 'status=' + evilOrigin.status);
  const evilGet = await fetch(BASE + '/api/status', { headers: withAuth({ Origin: 'http://evil.example' }) });
  assert('管理 API 跨源 Origin 读请求 → 403', evilGet.status === 403, 'status=' + evilGet.status);
  const sameOrigin = await fetch(BASE + '/api/config', {
    method: 'POST', headers: withAuth({ 'Content-Type': 'application/json', Origin: BASE }), body: '{}',
  });
  assert('同源 Origin + JSON 写请求放行', sameOrigin.status === 200, 'status=' + sameOrigin.status);
  const nullBody = await fetch(BASE + '/api/config', {
    method: 'POST', headers: withAuth({ 'Content-Type': 'application/json' }), body: 'null',
  });
  assert('JSON null 请求体 → 400（不再 500）', nullBody.status === 400, 'status=' + nullBody.status);
  const badJson = await fetch(BASE + '/api/config', {
    method: 'POST', headers: withAuth({ 'Content-Type': 'application/json' }), body: '{bad json',
  });
  assert('非法 JSON 请求体 → 400', badJson.status === 400, 'status=' + badJson.status);
  let bigStatus = 0, bigErr = '';
  try {
    const big = await fetch(BASE + '/api/config', {
      method: 'POST', headers: withAuth({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ adminToken: 'x'.repeat(70000) }), signal: AbortSignal.timeout(5000),
    });
    bigStatus = big.status;
  } catch (e) { bigErr = String((e && e.message) || e); }
  assert('超过 64KB 请求体 → 413 且 Promise 不悬挂', bigStatus === 413, `status=${bigStatus} err=${bigErr}`);

  // (b) WS Origin 校验
  const probeOrigin = (origin) => new Promise((resolve) => {
    const ws = new WebSocket(URL_WS, { origin });
    let done = false;
    const finish = (res) => { if (done) return; done = true; try { ws.close(); } catch {} resolve(res); };
    ws.on('open', () => finish({ open: true, status: 101 }));
    ws.on('unexpected-response', (req, res) => { res.resume(); finish({ open: false, status: res.statusCode }); });
    ws.on('error', () => finish({ open: false, status: 0 }));
    setTimeout(() => finish({ open: false, status: -1 }), 2000);
  });
  const badWs = await probeOrigin('http://evil.example');
  assert('WS 跨源 Origin → 握手拒绝（403）', !badWs.open && badWs.status === 403, JSON.stringify(badWs));
  const okWs = await probeOrigin('http://127.0.0.1:5173');
  assert('WS 同主机异端口 Origin（5173→3001）放行', okWs.open === true, JSON.stringify(okWs));

  // (c) 40 字符房间名白名单不再被 32 字符截断绕过
  const longRoom = ('wl-' + tag).padEnd(40, 'x').slice(0, 40);
  const allowedName = ('al' + tag).slice(0, 16);
  const blockedName = ('bl' + tag).slice(0, 16);
  const wLong = await api('POST', '/api/whitelist', { roomWhitelist: { [longRoom]: [allowedName] }, roomOps: {} });
  assert('40 字符房间白名单可写入且 key 不被截断',
    wLong.status === 200 && !!(wLong.data.roomWhitelist && wLong.data.roomWhitelist[longRoom]), JSON.stringify(wLong.data).slice(0, 120));
  const blocked = await handshake(blockedName, PROTOCOL_VERSION);
  send(blocked, 'join_room', { room: longRoom });
  const blockedKick = await waitFor(blocked, (m) => m.t === 'kicked', 2000);
  assert('40 字符房间白名单拦截非名单玩家', !!blockedKick && /白名单/.test(blockedKick.reason || ''), (blockedKick && blockedKick.reason) || '');
  const allowed = await handshake(allowedName, PROTOCOL_VERSION);
  send(allowed, 'join_room', { room: longRoom });
  const allowedWi = await waitFor(allowed, (m) => m.t === 'world_info' && m.room === longRoom, 3000);
  assert('40 字符房间名单内玩家可加入', !!allowedWi, `room=${allowedWi && allowedWi.room}`);
  allowed.ws.close();
  await sleep(300);
  const wReset = await api('POST', '/api/whitelist', { roomWhitelist: {}, roomOps: {} });
  assert('白名单已复位', wReset.status === 200);
  assert('清理 40 字符一次性房间', (await rmRoom(longRoom)).status === 200);

  // (d) 无效 recoveryId：kicked + 从 players 移除 + 空房回收，删房 API 仍可清理磁盘
  const recRoom = 'hard-net-rec-' + tag;
  const rec = await handshake('recbad' + tag, PROTOCOL_VERSION);
  send(rec, 'create_room', { room: recRoom, seed: 5151, mode: 'survival' });
  const recWi = await waitFor(rec, (m) => m.t === 'world_info' && m.room === recRoom, 3000);
  assert('恢复用例前置：建房成功', !!recWi);
  send(rec, 'join_room', { room: recRoom, recoveryId: 'bad id', resumeDim: 'overworld' });
  const recKick = await waitFor(rec, (m) => m.t === 'kicked', 2000);
  assert('无效 recoveryId → kicked 提示', !!recKick && /重连恢复信息无效/.test(recKick.reason || ''), (recKick && recKick.reason) || '');
  assert('无效 recoveryId → 连接关闭', await waitClosed(rec));
  await sleep(250);
  const stRec = await api('GET', '/api/status');
  assert('无效恢复玩家被移出且空房从内存回收', !(stRec.data.rooms || []).some((r) => r.name === recRoom),
    JSON.stringify((stRec.data.rooms || []).map((r) => r.name)));
  assert('空房回收后删房 API 仍可清理磁盘', (await rmRoom(recRoom)).status === 200);

  // (e) 被踢连接在 CLOSING 窗口内的消息不再写账本/另开房间；最后一人离开回收空房
  const kickRoom = 'hard-net-kick-' + tag;
  const kickAlt = 'hard-net-kick-alt-' + tag;
  const ka = await handshake('kiA' + tag, PROTOCOL_VERSION);
  const kb = await handshake('kiB' + tag, PROTOCOL_VERSION);
  send(ka, 'create_room', { room: kickRoom, seed: 6262, mode: 'survival' });
  const kwi = await waitFor(ka, (m) => m.t === 'world_info' && m.room === kickRoom, 3000);
  send(kb, 'join_room', { room: kickRoom });
  const kwib = await waitFor(kb, (m) => m.t === 'world_info' && m.room === kickRoom, 3000);
  assert('踢出用例前置：双人入房', !!kwi && !!kwib);
  const kickedApi = await api('POST', '/api/kick', { playerId: ka.id, reason: 'r8-kick' });
  assert('踢人接口返回 200', kickedApi.status === 200, JSON.stringify(kickedApi.data));
  try { send(ka, 'block_set', { x: 42, y: 64, z: 42, id: 1 }); } catch { /* 连接可能已关 */ }
  try { send(ka, 'join_room', { room: kickAlt }); } catch { /* 连接可能已关 */ }
  const kaKicked = await waitFor(ka, (m) => m.t === 'kicked', 2000);
  assert('被踢玩家收到 kicked', !!kaKicked);
  await sleep(300);
  assert('被踢连接 CLOSING 窗口消息不再广播方块',
    !kb.inbox.some((m) => m.t === 'block_change' && m.x === 42 && m.y === 64 && m.z === 42));
  const stKick = await api('GET', '/api/status');
  const kickInfo = (stKick.data.rooms || []).find((r) => r.name === kickRoom);
  assert('被踢玩家已不在房间玩家列表', !!kickInfo && !(kickInfo.players || []).some((pl) => pl.id === ka.id));
  assert('被踢连接不能另开房间（后续消息被忽略）', !(stKick.data.rooms || []).some((r) => r.name === kickAlt));
  kb.ws.close();
  await sleep(300);
  const stEmpty = await api('GET', '/api/status');
  assert('最后一人离开后房间从内存回收', !(stEmpty.data.rooms || []).some((r) => r.name === kickRoom));
  assert('回收后删房清理磁盘', (await rmRoom(kickRoom)).status === 200);
}

// 皮肤 IP 令牌桶是跨套件共享的进程内状态：留足补充时间，避免后续套件（test-skinlog）连吃 429
await sleep(5000);

const { total, passed } = counts();
console.log('\n服务器加固（网络层）回归：' + passed + '/' + total + ' 通过');

} catch (err) {
  assert('[test-hardening-net] 段内未捕获异常', false, (err && err.stack) || String(err));
} finally {
  await closeTrackedSockets();
}
});

// ── test-hardening-edge：批次一服务器加固边界回归（S1 畸形 Host 不崩 / S4 房间名 40 字符口径 / S5 入口无幽灵成员 / 面板 XSS 静态断言） ───────────────────────────────────────────────────────────
// test-hardening-edge.mjs -- 批次一服务器加固边界回归（S1 畸形 Host 不崩 / S4 房间名 40 字符口径 / S5 入口无幽灵成员 / 面板 XSS 静态断言）
// 用法：node server/tests/admin-security.mjs   （先启动 server/index.mjs，端口 3001）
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
const http = (await import('node:http')).default;
const fs = (await import('node:fs')).default;
const path = (await import('node:path')).default;
const { SERVER_DIR } = await import('./lib/server-paths.mjs');


configure({ style: 'spaced' });

const URL = 'ws://127.0.0.1:3001/ws';
const BASE = 'http://127.0.0.1:3001';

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

// 原始 Host 头请求：node 客户端允许头值含空格，服务器侧 new URL 会抛 Invalid URL
function hostRequest(host) {
  return new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port: 3001, path: '/api/status', method: 'GET', headers: { Host: host } }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.on('error', (e) => resolve({ status: 0, body: e.message }));
    req.end();
  });
}

const tag = Date.now().toString(36);
console.log('服务器加固边界回归 ================');

// --- 用例 1（S1）：畸形 Host 头返回 4xx，且进程不死 ---
{
  console.log('[1] S1：畸形 Host 头');
  const bad = await hostRequest('a b');
  assert('畸形 Host 返回 4xx（解析失败不抛出）', bad.status >= 400 && bad.status < 500, `status=${bad.status} body=${String(bad.body).slice(0, 80)}`);
  const root = await fetch(BASE + '/');
  assert('随后 HTTP 请求仍成功（进程存活）', root.status === 200, `status=${root.status}`);
  const alive = await connect('alive' + tag);
  assert('随后 WebSocket 握手仍成功（连接层存活）', !!alive.id, `id=${alive.id}`);
  alive.ws.close();
}

// --- 用例 2（S4）：房间名口径 trim + 40 字符截断 ---
{
  console.log('[2] S4：房间名口径');
  const long = 'H'.repeat(60);
  const p1 = await connect('longname' + tag);
  send(p1, 'create_room', { room: long, seed: 11, mode: 'survival' });
  const w1 = await waitFor(p1, (m) => m.t === 'world_info');
  assert('超长房间名按 40 字符口径截断', !!w1 && w1.room === 'H'.repeat(40), `room=${w1 && w1.room}`);

  // 同前缀的超长名（41+ 字符）必须归并到同一房间（内存 key 与磁盘文件名口径一致）
  const p2 = await connect('longjoin' + tag);
  send(p2, 'join_room', { room: 'H'.repeat(41) + 'tail' });
  const w2 = await waitFor(p2, (m) => m.t === 'world_info');
  assert('同前缀超长名归并到同一房间', !!w2 && w2.room === w1.room, `room=${w2 && w2.room}`);

  // 服务端房间注册表（/rooms 命令）里不出现超长 key
  send(p1, 'chat', { text: '/rooms' });
  const rooms = await waitFor(p1, (m) => m.t === 'chat' && /现有房间/.test(m.text || ''));
  assert('房间列表含截断后的名字', !!rooms && rooms.text.includes('「' + 'H'.repeat(40) + '」'), `text=${(rooms && rooms.text || '').slice(0, 60)}…`);
  assert('房间列表不含超长名字', !!rooms && !rooms.text.includes('H'.repeat(41)));

  const okName = 'edge-ok-' + tag;
  const p3 = await connect('okname' + tag);
  send(p3, 'create_room', { room: okName, seed: 12, mode: 'survival' });
  const w3 = await waitFor(p3, (m) => m.t === 'world_info');
  assert('合法房间名不被改写', !!w3 && w3.room === okName, `room=${w3 && w3.room}`);

  const p4 = await connect('trimname' + tag);
  send(p4, 'join_room', { room: '  edge-trim-' + tag + '  ' });
  const w4 = await waitFor(p4, (m) => m.t === 'world_info');
  assert('首尾空白仍被 trim（合法名行为不变）', !!w4 && w4.room === 'edge-trim-' + tag, `room=${w4 && w4.room}`);

  p1.ws.close(); p2.ws.close(); p3.ws.close(); p4.ws.close();
}

// --- 用例 3（S5）：同一连接 CREATE_ROOM 后 JOIN_ROOM 另一房间，旧房间不留幽灵成员 ---
{
  console.log('[3] S5：入口换房无幽灵成员');
  const r1 = 'ghost-r1-' + tag;
  const r2 = 'ghost-r2-' + tag;

  const pA = await connect('ghA' + tag);
  send(pA, 'create_room', { room: r1, seed: 21, mode: 'survival' });
  const wa = await waitFor(pA, (m) => m.t === 'world_info');
  assert('玩家 A 创建 R1', !!wa && wa.room === r1, `room=${wa && wa.room}`);

  const pB = await connect('ghB' + tag);
  send(pB, 'join_room', { room: r1 });
  const wb = await waitFor(pB, (m) => m.t === 'world_info');
  const seenA = await waitFor(pB, (m) => m.t === 'player_join' && m.id === pA.id);
  assert('B 加入 R1 后可见 A（房间内确有 A 的登记）', !!wb && wb.room === r1 && !!seenA, `room=${wb && wb.room} seenA=${!!seenA}`);

  // A 同连接改投 R2：旧房必须先移除 A
  send(pA, 'join_room', { room: r2 });
  const wa2 = await waitFor(pA, (m) => m.t === 'world_info' && m.room === r2);
  assert('A 改投 R2 成功', !!wa2, `room=${wa2 && wa2.room}`);
  const left = await waitFor(pB, (m) => m.t === 'player_leave' && m.id === pA.id, 2000);
  assert('R1 内 B 收到 A 的 player_leave', !!left);

  // 第三人加入 R1：回放列表必须含 B、不含 A（幽灵成员直查）
  const pC = await connect('ghC' + tag);
  send(pC, 'join_room', { room: r1 });
  const replayB = await waitFor(pC, (m) => m.t === 'player_join' && m.id === pB.id);
  const replayA = await waitFor(pC, (m) => m.t === 'player_join' && m.id === pA.id, 600);
  assert('R1 回放仍含 B（回放机制正常）', !!replayB);
  assert('R1 回放不再含 A（旧房无幽灵成员）', !replayA, replayA ? '仍回放了 A' : '');

  // 第四人加入 R2：A 确实登记在 R2（正向对照）
  const pD = await connect('ghD' + tag);
  send(pD, 'join_room', { room: r2 });
  const replayA2 = await waitFor(pD, (m) => m.t === 'player_join' && m.id === pA.id, 2000);
  assert('R2 回放含 A（换房后登记在新房）', !!replayA2);

  pA.ws.close(); pB.ws.close(); pC.ws.close(); pD.ws.close();
}

// --- 用例 4：静态断言（面板 XSS + 进程级兜底入口存在） ---
{
  console.log('[4] 静态断言：面板转义 / 进程兜底');
  const dir = SERVER_DIR;
  const adminSrc = fs.readFileSync(path.join(dir, 'admin.html'), 'utf8');
  assert('admin.html 无裸拼 ${room.name}', !adminSrc.includes('${room.name}'));
  assert('admin.html 无裸拼 ${p.name}', !adminSrc.includes('${p.name}'));
  assert('admin.html 房间名/玩家名已过 esc()', adminSrc.includes('${esc(room.name)}') && adminSrc.includes('${esc(p.name)}'));

  const idxSrc = fs.readFileSync(path.join(dir, 'index.mjs'), 'utf8');
  assert('index.mjs 注册 uncaughtException 兜底', idxSrc.includes("process.on('uncaughtException'"));
  assert('index.mjs 注册 unhandledRejection 兜底', idxSrc.includes("process.on('unhandledRejection'"));
  assert('SIGINT/SIGTERM 优雅退出保留', idxSrc.includes("process.on('SIGINT', shutdown)") && idxSrc.includes("process.on('SIGTERM', shutdown)"));
}

// --- 用例 5（Build 66）：方块坐标 y 越界不落账本 / 昵称控制字符清洗 ---
{
  console.log('[5] 坐标守卫与昵称清洗');
  const r = 'yspan-' + tag;
  const pA = await connect('ysA' + tag);
  send(pA, 'create_room', { room: r, seed: 31, mode: 'survival' });
  const wa = await waitFor(pA, (m) => m.t === 'world_info');
  assert('房间创建', !!wa && wa.room === r, `room=${wa && wa.room}`);
  const pB = await connect('ysB' + tag);
  send(pB, 'join_room', { room: r });
  await waitFor(pB, (m) => m.t === 'world_info');
  await waitFor(pB, (m) => m.t === 'player_join' && m.id === pA.id);

  // y 越界（-1 / 1000）与边界内（255）混发：只有合法条目应进账本并广播
  send(pA, 'block_set', { x: 5, y: 1000, z: 5, id: 1 });
  send(pA, 'block_set', { x: 5, y: -1, z: 5, id: 1 });
  send(pA, 'block_set_batch', { list: [[6, 1000, 6, 1], [6, 255, 6, 1]] });
  send(pA, 'block_set', { x: 5, y: 255, z: 5, id: 1 });
  const badChange = await waitFor(pB, (m) => m.t === 'block_change' && (m.y === 1000 || m.y === -1), 700);
  assert('y 越界的 block_set 不广播', !badChange, badChange ? `y=${badChange.y}` : '');
  const okBatch = await waitFor(pB, (m) => m.t === 'block_change_batch' && Array.isArray(m.list), 2000);
  assert('批量里越界的格被跳过、边界内的格正常落账本',
    !!okBatch && okBatch.list.length === 1 && okBatch.list[0][1] === 255 && okBatch.list[0][0] === 6,
    `list=${JSON.stringify(okBatch && okBatch.list)}`);
  const okSingle = await waitFor(pB, (m) => m.t === 'block_change' && m.y === 255 && m.x === 5, 2000);
  assert('y=255 的单条写入正常广播', !!okSingle);

  // 迟到的加入者：回放里只有合法 y 的条目
  const pC = await connect('ysC' + tag);
  send(pC, 'join_room', { room: r });
  await waitFor(pC, (m) => m.t === 'world_info');
  const replay = await waitFor(pC, (m) => m.t === 'block_change_batch' && Array.isArray(m.list), 2000);
  const flat = replay ? replay.list : [];
  assert('进房回放只含合法 y 条目（越界坐标未污染账本）',
    flat.some((e) => e[0] === 5 && e[1] === 255 && e[2] === 5) &&
    flat.some((e) => e[0] === 6 && e[1] === 255 && e[2] === 6) &&
    !flat.some((e) => e[1] === 1000 || e[1] === -1),
    `list=${JSON.stringify(flat)}`);
  pA.ws.close(); pB.ws.close(); pC.ws.close();

  // 昵称里的控制字符（ESC/换行）在握手时剥掉——昵称会进入控制台日志与聊天/列表
  const r2 = 'ysname-' + tag;
  const dirty = 'ev\u001b[2Jil' + tag;
  const pD = await connect(dirty);
  send(pD, 'create_room', { room: r2, seed: 32, mode: 'survival' });
  await waitFor(pD, (m) => m.t === 'world_info');
  const pE = await connect('clean' + tag);
  send(pE, 'join_room', { room: r2 });
  const seen = await waitFor(pE, (m) => m.t === 'player_join' && m.id === pD.id, 2000);
  assert('昵称控制字符被剥离（ESC 不再进入广播）',
    !!seen && seen.name === 'ev[2Jil' + tag && !/[\u0000-\u001f\u007f]/.test(seen.name),
    `name=${JSON.stringify(seen && seen.name)}`);
  pD.ws.close(); pE.ws.close();
}

await sleep(100);
const { total, passed } = counts();
console.log(`\n服务器加固边界回归：${passed}/${total} 通过`);

} catch (err) {
  assert('[test-hardening-edge] 段内未捕获异常', false, (err && err.stack) || String(err));
} finally {
  await closeTrackedSockets();
}
});

const { total, passed } = counts();
console.log(`\nadmin-security: ${passed}/${total} PASS`);
finish();
