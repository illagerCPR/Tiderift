// room-ledgers.mjs -- Room 账本纯逻辑回归：蓝图 / 游记 / 航标 / 赛道 / 遗迹（纯 node，无需服务器）
// 由旧 server/tests/test-*.mjs 合并；每段在 isolated() 沙箱内执行，保留分段断言与原输出。
import { finish, counts } from './test-lib.mjs';
import { isolated } from '../../tests/lib/isolate.mjs';

// ── test-blueprint：Build 35 E 共享蓝图服务端账本回归 ────────────────────────────────────────────────────────────────
// test-blueprint.mjs -- Build 35 E 共享蓝图服务端账本回归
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
const os = (await import('node:os')).default;
const path = (await import('node:path')).default;
const { Room } = await import('../room.js');
const { roomSnapshot, saveRoom, loadRooms } = await import('../store.js');
const { MSG } = await import('../protocol.js');


function fakeWs() {
  return { readyState: 1, bufferedAmount: 0, sent: [], send(buf) { this.sent.push(JSON.parse(buf)); } };
}

function fakePlayer(id, name, dim = 'overworld') {
  return { id, name, dim, ws: fakeWs(), pos: { x: 0, y: 64, z: 0 } };
}

function join(room, id, name, dim = 'overworld') {
  const player = fakePlayer(id, name, dim);
  room.players.set(player.id, player);
  return player;
}

const sentOfType = (player, type) => player.ws.sent.filter((message) => message.t === type);
const blueprint = (overrides = {}) => ({
  id: 'blue01', name: '蓝图', dim: 'forged-dim', rev: 99999, byId: 'forged-owner',
  size: { x: 1, y: 1, z: 1 }, palette: [0], data: '0.1', ...overrides,
});
const save = (room, player, value) => room.onBlueprintSave(player, { blueprint: value });
const lastDeny = (player) => sentOfType(player, MSG.BLUEPRINT_DENY).at(-1);

assert('消息常量保持客户端 wire contract',
  MSG.BLUEPRINT_SAVE === 'blueprint_save' && MSG.BLUEPRINT_DELETE === 'blueprint_delete' &&
  MSG.BLUEPRINTS === 'blueprints' && MSG.BLUEPRINT_UPDATE === 'blueprint_update' &&
  MSG.BLUEPRINT_REMOVED === 'blueprint_removed' && MSG.BLUEPRINT_DENY === 'blueprint_deny');

const room = new Room('t-blueprint-ledger');
const alice = join(room, 1, 'Alice');
const bob = join(room, 2, 'Bob');
save(room, alice, blueprint());
const created = room.blueprints.get('blue01');
assert('合法蓝图创建入账且服务端生成权威字段',
  created?.rev === 1 && created.byId === '1' && created.dim === 'overworld' &&
  created.name === '蓝图' && !('byName' in created));
assert('创建忽略客户端 dim/byId/rev', created?.dim === alice.dim && created?.byId === String(alice.id) && created?.rev === 1);
assert('创建广播含提交者且 payload 精确为 blueprint',
  sentOfType(alice, MSG.BLUEPRINT_UPDATE).length === 1 &&
  sentOfType(bob, MSG.BLUEPRINT_UPDATE).length === 1 &&
  sentOfType(bob, MSG.BLUEPRINT_UPDATE)[0].blueprint.id === 'blue01' &&
  Object.keys(sentOfType(bob, MSG.BLUEPRINT_UPDATE)[0]).sort().join(',') === 'blueprint,t');

save(room, alice, blueprint({ name: '蓝图改版', rev: 1, byId: 'other' }));
assert('owner 编辑更新字段并将修订递增', room.blueprints.get('blue01')?.name === '蓝图改版' && room.blueprints.get('blue01')?.rev === 2);
assert('owner 编辑保留原 byId', room.blueprints.get('blue01')?.byId === '1');
save(room, bob, blueprint({ name: '越权改写' }));
assert('非 owner 编辑被拒且不改账本', lastDeny(bob)?.reason === 'owner' && room.blueprints.get('blue01')?.name === '蓝图改版');
room.onBlueprintDelete(bob, { id: 'blue01' });
assert('非 owner 删除被拒且不广播移除', lastDeny(bob)?.reason === 'owner' && sentOfType(bob, MSG.BLUEPRINT_REMOVED).length === 0);

room.config = { roomOps: { 't-blueprint-ledger': ['Op'] } };
const op = join(room, 3, 'Op');
save(room, op, blueprint({ name: '管理员编辑', byId: 'forged', rev: 800 }));
assert('operator 可编辑且保留 owner 与服务器修订',
  room.blueprints.get('blue01')?.name === '管理员编辑' && room.blueprints.get('blue01')?.byId === '1' && room.blueprints.get('blue01')?.rev === 3);
room.onBlueprintDelete(op, { id: 'blue01' });
assert('operator 可删除并向全房间广播 blueprint_removed',
  !room.blueprints.has('blue01') && [alice, bob, op].every((player) => sentOfType(player, MSG.BLUEPRINT_REMOVED).some((message) => message.id === 'blue01')));

const dimRoom = new Room('t-blueprint-dim');
const netherPlayer = join(dimRoom, 4, 'Nether', 'nether');
save(dimRoom, netherPlayer, blueprint({ id: 'blue02', dim: 'end' }));
assert('维度取 player.dim 而忽略客户端维度', dimRoom.blueprints.get('blue02')?.dim === 'nether');
netherPlayer.dim = 'void';
save(dimRoom, netherPlayer, blueprint({ id: 'blue03' }));
assert('不支持的服务端维度拒绝', lastDeny(netherPlayer)?.reason === 'dim' && !dimRoom.blueprints.has('blue03'));

const invalidRoom = new Room('t-blueprint-invalid');
const invalidPlayer = join(invalidRoom, 5, 'Validator');
const expectInvalid = (name, value, reason) => {
  invalidPlayer._blueprintBucket = { tokens: 20, last: Date.now() };
  const before = sentOfType(invalidPlayer, MSG.BLUEPRINT_DENY).length;
  save(invalidRoom, invalidPlayer, value);
  assert(name, !invalidRoom.blueprints.has(value?.id) && sentOfType(invalidPlayer, MSG.BLUEPRINT_DENY).length === before + 1 && lastDeny(invalidPlayer)?.reason === reason);
};
expectInvalid('非法 ID（大小写/字符）拒绝', blueprint({ id: 'Bad!' }), 'id');
expectInvalid('短于 6 位的 ID 拒绝', blueprint({ id: 'abcde' }), 'id');
expectInvalid('长于 20 位的 ID 拒绝', blueprint({ id: 'a'.repeat(21) }), 'id');
expectInvalid('空名称拒绝', blueprint({ id: 'blue02', name: '  ' }), 'name');
expectInvalid('名称超过 24 Unicode 码点拒绝', blueprint({ id: 'blue03', name: '界'.repeat(25) }), 'name');
expectInvalid('名称仅控制字符拒绝', blueprint({ id: 'blue04', name: '\u0000\u0001' }), 'name');
expectInvalid('每轴尺寸超过 32 拒绝', blueprint({ id: 'blue05', size: { x: 33, y: 1, z: 1 } }), 'size');
expectInvalid('尺寸轴小于 1 拒绝', blueprint({ id: 'blue23', size: { x: 0, y: 1, z: 1 } }), 'size');
expectInvalid('尺寸不接受数字字符串', blueprint({ id: 'blue06', size: { x: '1', y: 1, z: 1 } }), 'size');
expectInvalid('palette 不可为空', blueprint({ id: 'blue24', palette: [] }), 'palette');
expectInvalid('palette 必须以 air 0 开始', blueprint({ id: 'blue07', palette: [1] }), 'palette');
expectInvalid('palette 拒绝重复 block ID', blueprint({ id: 'blue08', palette: [0, 1, 1] }), 'palette');
expectInvalid('palette 拒绝非整数或越界 block ID', blueprint({ id: 'blue09', palette: [0, 256] }), 'palette');
expectInvalid('palette 超过 256 项拒绝', blueprint({ id: 'blue10', palette: [0, ...Array.from({ length: 256 }, (_, i) => i + 1)] }), 'palette');
expectInvalid('RLE 格式错误拒绝', blueprint({ id: 'blue11', data: 'oops' }), 'data');
expectInvalid('RLE 尾逗号拒绝', blueprint({ id: 'blue12', data: '0.1,' }), 'data');
expectInvalid('RLE 前导零拒绝', blueprint({ id: 'blue13', data: '00.1' }), 'data');
expectInvalid('RLE 大写 base36 非规范形式拒绝', blueprint({ id: 'blue25', data: '0.A' }), 'data');
expectInvalid('RLE 非规范 run 拒绝', blueprint({ id: 'blue14', size: { x: 2, y: 1, z: 1 }, data: '0.01' }), 'data');
expectInvalid('RLE 索引超出 palette 拒绝', blueprint({ id: 'blue15', data: '1.1' }), 'data');
expectInvalid('RLE run 必须为正数', blueprint({ id: 'blue16', data: '0.0' }), 'data');
expectInvalid('RLE 相邻相同索引必须合并', blueprint({ id: 'blue17', size: { x: 2, y: 1, z: 1 }, data: '0.1,0.1' }), 'data');
expectInvalid('RLE 总 run 小于体积拒绝', blueprint({ id: 'blue18', size: { x: 2, y: 1, z: 1 }, data: '0.1' }), 'data');
expectInvalid('RLE 总 run 大于体积拒绝', blueprint({ id: 'blue19', data: '0.2' }), 'data');
expectInvalid('RLE 非 ASCII 字符拒绝', blueprint({ id: 'blue20', data: '0.一' }), 'data');
const oversizedRle = Array.from({ length: 8192 }, (_, index) => (index % 2) + '.4').join(',');
expectInvalid('规范 run 总量正确但 data 超过 16384 字符拒绝',
  blueprint({ id: 'blue21', size: { x: 32, y: 32, z: 32 }, palette: [0, 1], data: oversizedRle }), 'data');

const maxRun = (32 * 32 * 32).toString(36);
const maxIdAndPalette = blueprint({
  id: 'a'.repeat(20), name: '界'.repeat(24), palette: Array.from({ length: 256 }, (_, index) => index),
});
invalidPlayer._blueprintBucket = { tokens: 20, last: Date.now() };
save(invalidRoom, invalidPlayer, maxIdAndPalette);
assert('ID/Unicode 名称/palette 的 20/24/256 项上限值可接受',
  invalidRoom.blueprints.get('a'.repeat(20))?.name === '界'.repeat(24) && invalidRoom.blueprints.get('a'.repeat(20))?.palette.length === 256);
invalidPlayer._blueprintBucket = { tokens: 20, last: Date.now() };
save(invalidRoom, invalidPlayer, blueprint({ id: 'blue22', size: { x: 32, y: 32, z: 32 }, data: '0.' + maxRun }));
assert('32³ 最大体积及 base36 run 上界可接受', invalidRoom.blueprints.get('blue22')?.size.x === 32 && invalidRoom.blueprints.get('blue22')?.size.y === 32 && invalidRoom.blueprints.get('blue22')?.size.z === 32 && invalidRoom.blueprints.get('blue22')?.data === '0.' + maxRun);

const rateRoom = new Room('t-blueprint-rate');
const ratePlayer = join(rateRoom, 6, 'Rate');
for (let i = 0; i < 21; i++) save(rateRoom, ratePlayer, blueprint({ id: 'rate' + String(i).padStart(2, '0') }));
assert('写入桶允许 20 次突发并拒绝第 21 次', rateRoom.blueprints.size === 20 && lastDeny(ratePlayer)?.reason === 'rate');
ratePlayer._blueprintBucket.last -= 6000;
save(rateRoom, ratePlayer, blueprint({ id: 'rate21' }));
assert('每分钟 10 次令牌补充按 elapsed 生效', rateRoom.blueprints.size === 21);

const capRoom = new Room('t-blueprint-cap');
const capPlayer = join(capRoom, 7, 'Cap');
for (let i = 0; i < 24; i++) {
  capPlayer._blueprintBucket = { tokens: 20, last: Date.now() };
  save(capRoom, capPlayer, blueprint({ id: 'cap' + String(i).padStart(3, '0') }));
}
capPlayer._blueprintBucket = { tokens: 20, last: Date.now() };
save(capRoom, capPlayer, blueprint({ id: 'cap999' }));
assert('房间蓝图上限为 24', capRoom.blueprints.size === 24 && lastDeny(capPlayer)?.reason === 'limit');
capRoom.blueprints.get('cap000').rev = 99999;
save(capRoom, capPlayer, blueprint({ id: 'cap000' }));
assert('修订号 99999 不溢出', capRoom.blueprints.get('cap000').rev === 99999 && lastDeny(capPlayer)?.reason === 'revision');

const routeRoom = new Room('t-blueprint-route');
const routePlayer = join(routeRoom, 8, 'Router');
routeRoom.handle(routePlayer, { t: MSG.BLUEPRINT_SAVE, blueprint: blueprint({ id: 'route1' }) });
assert('Room.handle 路由 blueprint_save', routeRoom.blueprints.has('route1'));
routeRoom.handle(routePlayer, { t: MSG.BLUEPRINT_DELETE, id: 'route1' });
assert('owner 删除成功并只发 id removed payload',
  !routeRoom.blueprints.has('route1') && sentOfType(routePlayer, MSG.BLUEPRINT_REMOVED).at(-1)?.id === 'route1');
routeRoom.handle(routePlayer, { t: MSG.BLUEPRINT_DELETE, id: 'missing1' });
assert('删除缺失蓝图返回 deny id/reason', lastDeny(routePlayer)?.id === 'missing1' && lastDeny(routePlayer)?.reason === 'missing');

const flushedSnapshots = [];
const storeRoom = new Room('t-blueprint-store', (savedRoom) => flushedSnapshots.push(roomSnapshot(savedRoom)));
storeRoom.seed = 123;
const storePlayer = join(storeRoom, 9, 'Store');
save(storeRoom, storePlayer, blueprint({ id: 'store01' }));
assert('保存修改走既有 saveSoon 脏标记路径', storeRoom.isWorldDirty());
storeRoom.flushWorld();
assert('flushWorld 回调快照包含蓝图', !storeRoom.isWorldDirty() && flushedSnapshots[0]?.blueprints[0]?.id === 'store01');
const snapshot = roomSnapshot(storeRoom);
assert('roomSnapshot 写出蓝图数组', Array.isArray(snapshot.blueprints) && snapshot.blueprints.length === 1);
const directRestore = new Room('t-blueprint-store');
directRestore.restore(JSON.parse(JSON.stringify(snapshot)));
assert('快照 restore 保留权威字段', directRestore.blueprints.get('store01')?.byId === '9' && directRestore.blueprints.get('store01')?.rev === 1);

directRestore.seed = 1;
const replayPlayer = join(directRestore, 10, 'Replay');
directRestore.joinRoom(replayPlayer, {});
assert('join/rejoin 下发 BLUEPRINTS 完整列表',
  sentOfType(replayPlayer, MSG.BLUEPRINTS).at(-1)?.blueprints[0]?.id === 'store01');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'b35-blueprint-'));
try {
  saveRoom(storeRoom, tempDir);
  const loaded = loadRooms(tempDir);
  assert('saveRoom/loadRooms 磁盘往返蓝图', loaded.length === 1 && loaded[0].blueprints[0].id === 'store01');
} finally {
  fs.rmSync(tempDir, { recursive: true, force: true });
}

const dirty = new Room('t-blueprint-dirty');
dirty.restore({ seed: 1, dimensionBlocks: {}, blueprints: [null, { id: 'Bad!' }, blueprint({ id: 'valid01', dim: 'end', rev: 5, byId: 'owner-5' })] });
assert('restore 跳过畸形项并保留合法蓝图', dirty.blueprints.size === 1 && dirty.blueprints.get('valid01')?.rev === 5);
const tooMany = Array.from({ length: 26 }, (_, i) => ({ ...blueprint({ id: 'rest' + String(i).padStart(3, '0') }), dim: 'end', rev: 1, byId: 'owner' }));
dirty.restore({ seed: 1, dimensionBlocks: {}, blueprints: tooMany });
assert('restore 列表截断到 24 条', dirty.blueprints.size === 24);
const legacy = new Room('t-blueprint-legacy');
legacy.restore({ seed: 1, dimensionBlocks: {} });
assert('旧快照缺 blueprints 时回落空 Map', legacy.blueprints.size === 0);
const badShape = new Room('t-blueprint-bad-shape');
badShape.restore({ seed: 1, dimensionBlocks: {}, blueprints: 'not-array' });
assert('蓝图快照字段形状异常不崩服', badShape.blueprints.size === 0);
const partialSnapshot = roomSnapshot({
  name: 'partial', seed: 1, dimensionBlocks: new Map(), dimensionContainers: new Map(), drops: new Map(),
});
assert('roomSnapshot 对缺省蓝图 Map 返回空数组', Array.isArray(partialSnapshot.blueprints) && partialSnapshot.blueprints.length === 0);

} catch (err) {
  assert('[test-blueprint] 段内未捕获异常', false, (err && err.stack) || String(err));
} finally {
  /* 纯 node 段无需清理连接 */
}
});

// ── test-journal：B34-A 四界游记共享标记服务端回归（纯 node：Room 直接实例化，不依赖服务器进程） ──────────────────────────────────────────────────────────────────
// test-journal.mjs -- B34-A 四界游记共享标记服务端回归（纯 node：Room 直接实例化，不依赖服务器进程）
// 覆盖：字段清洗 / 分享广播与幂等 / 删除权限（owner ⇄ operator）/ 账本上限 / 写入限速 / 落盘往返 / 旧档兼容
// 用法：node server/tests/room-ledgers.mjs（跑批时由 run-all-tests.sh 在起服阶段调用）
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
const os = (await import('node:os')).default;
const path = (await import('node:path')).default;
const { Room, sanitizeJournalMarker } = await import('../room.js');
const { roomSnapshot, saveRoom, loadRooms } = await import('../store.js');
const { MSG } = await import('../protocol.js');


function fakeWs() {
  return { readyState: 1, bufferedAmount: 0, sent: [], send(buf) { this.sent.push(JSON.parse(buf)); } };
}
function fakePlayer(id, name) {
  return { id, name, dim: 'overworld', ws: fakeWs(), pos: { x: 0, y: 64, z: 0 } };
}
function join(room, id, name) {
  const p = fakePlayer(id, name);
  room.players.set(p.id, p);
  return p;
}
const sentOfType = (p, type) => p.ws.sent.filter((m) => m.t === type);
const BASE = { dim: 'overworld', x: 10, y: 64, z: 20, label: '家', color: '#ff0000' };

// ── 一、服务端清洗：客户端字段一律不可信 ────────────────────────────────
const clean = sanitizeJournalMarker({ ...BASE });
assert('合法标记通过清洗并保留字段', clean && clean.dim === 'overworld' && clean.x === 10 && clean.y === 64 && clean.z === 20);
assert('清洗结果不含 id/ownerId/owner（入账时才注入）', clean && !('id' in clean) && !('ownerId' in clean) && !('owner' in clean));
assert('非对象 / 数组 / 字符串一律拒绝',
  sanitizeJournalMarker(null) === null && sanitizeJournalMarker([]) === null && sanitizeJournalMarker('x') === null);
assert('未知维度拒绝', sanitizeJournalMarker({ ...BASE, dim: 'nowhere' }) === null);
assert('坐标不接受字符串强转', sanitizeJournalMarker({ ...BASE, x: '10' }) === null);
assert('坐标 NaN / Infinity 拒绝', sanitizeJournalMarker({ ...BASE, y: NaN }) === null && sanitizeJournalMarker({ ...BASE, z: Infinity }) === null);
assert('坐标越界拒绝（|v| > 30000000）', sanitizeJournalMarker({ ...BASE, x: 30000001 }) === null);
assert('label 超长截断到 48 字符', sanitizeJournalMarker({ ...BASE, label: 'a'.repeat(100) }).label.length === 48);
assert('label 去控制字符后为空则拒绝', sanitizeJournalMarker({ ...BASE, label: '\u0000\u0001' }) === null);
assert('非法颜色回落默认色 #f4ca64', sanitizeJournalMarker({ ...BASE, color: 'red' }).color === '#f4ca64');
assert('缺省颜色回落默认色', sanitizeJournalMarker({ ...BASE, color: undefined }).color === '#f4ca64');
assert('合法颜色保留', sanitizeJournalMarker({ ...BASE, color: '#0a1B2c' }).color === '#0a1B2c');

// ── 二、分享、广播与注入 ────────────────────────────────────────────────
const room = new Room('t-journal-share');
const alice = join(room, 1, 'Alice');
const bob = join(room, 2, 'Bob');
room.onJournalMarker(alice, { ...BASE });
assert('分享后账本新增一条', room.journalMarkers.size === 1);
assert('分享者本人收到广播（多端顺序一致）', sentOfType(alice, MSG.JOURNAL_MARKER_ADD).length === 1);
assert('同房间其他人收到广播且内容一致',
  sentOfType(bob, MSG.JOURNAL_MARKER_ADD).length === 1 && sentOfType(bob, MSG.JOURNAL_MARKER_ADD)[0].marker.label === '家');
const firstMarker = [...room.journalMarkers.values()][0];
assert('服务端分配权威 id（j-<n>）', /^j-\d+$/.test(firstMarker.id), firstMarker.id);
assert('服务端注入归属 ownerId/owner', firstMarker.ownerId === 1 && firstMarker.owner === 'Alice');

// ── 三、幂等与多 owner 隔离 ─────────────────────────────────────────────
room.onJournalMarker(alice, { ...BASE });
assert('同 owner 重复分享幂等（账本仍 1 条）', room.journalMarkers.size === 1);
assert('重复分享回发已有标记（不新增 id）', sentOfType(alice, MSG.JOURNAL_MARKER_ADD).length === 2);
room.onJournalMarker(bob, { ...BASE });
assert('不同 owner 同内容各自入账（不互相覆盖）', room.journalMarkers.size === 2);

// ── 四、删除权限：owner 或 operator ─────────────────────────────────────
room.onJournalMarkerDelete(bob, { id: firstMarker.id });
assert('非 owner 删除被拒（账本保留）', room.journalMarkers.has(firstMarker.id));
assert('非 owner 删除不广播', sentOfType(bob, MSG.JOURNAL_MARKER_REMOVED).length === 0);
room.onJournalMarkerDelete(alice, { id: firstMarker.id });
assert('owner 删除成功', !room.journalMarkers.has(firstMarker.id));
assert('删除向全房间广播', sentOfType(bob, MSG.JOURNAL_MARKER_REMOVED).length === 1);
assert('删除不存在的 id 不抛异常', (() => { try { room.onJournalMarkerDelete(alice, { id: 'j-999' }); return true; } catch { return false; } })());

const opRoom = new Room('t-journal-op', null, { roomOps: { 't-journal-op': ['Op'] } });
opRoom.hostId = 99; // Op 不是 host，仅凭 roomOps 授权
const op = join(opRoom, 1, 'Op');
const ownerP = join(opRoom, 2, 'Owner');
opRoom.onJournalMarker(ownerP, { ...BASE });
const opMarker = [...opRoom.journalMarkers.values()][0];
opRoom.onJournalMarkerDelete(op, { id: opMarker.id });
assert('operator 可删除他人标记', !opRoom.journalMarkers.has(opMarker.id));

// ── 五、账本上限 256（绕开写入限速，只测上限语义）──────────────────────
const capRoom = new Room('t-journal-cap');
const capPlayer = join(capRoom, 1, 'Cap');
for (let i = 0; i < 300; i++) {
  capPlayer._journalBucket = null; // 每轮重置令牌桶，隔离限速与本用例
  capRoom.onJournalMarker(capPlayer, { ...BASE, x: i * 10, label: 'm' + i });
}
assert('账本上限 256 条', capRoom.journalMarkers.size === 256, String(capRoom.journalMarkers.size));
assert('超额丢弃最旧（m0 已被挤出）', ![...capRoom.journalMarkers.values()].some((m) => m.label === 'm0'));
assert('最新条目仍保留（m299）', [...capRoom.journalMarkers.values()].some((m) => m.label === 'm299'));

// ── 六、写入限速：突发 90 后丢弃 ────────────────────────────────────────
const rateRoom = new Room('t-journal-rate');
const ratePlayer = join(rateRoom, 1, 'Rate');
for (let i = 0; i < 120; i++) rateRoom.onJournalMarker(ratePlayer, { ...BASE, x: i });
assert('连续超量分享被限速丢弃（账本 = 90 突发额度）', rateRoom.journalMarkers.size === 90, String(rateRoom.journalMarkers.size));

// ── 七、落盘往返与旧档兼容 ──────────────────────────────────────────────
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'b34-journal-'));
try {
  const saved = new Room('t-journal-store');
  saved.seed = 424242; // 快照校验要求 seed 为整数（真实房间建房时即固定）
  const saver = join(saved, 7, 'Saver');
  saved.onJournalMarker(saver, { ...BASE });
  saved.onJournalMarker(saver, { ...BASE, x: 30, label: '矿洞', color: '#00ff00' });
  saveRoom(saved, dir);

  const file = fs.readdirSync(dir).find((f) => f.endsWith('.json'));
  const raw = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
  assert('快照含 journalMarkers 数组', Array.isArray(raw.journalMarkers) && raw.journalMarkers.length === 2);
  assert('快照记录 nextJournalMarkerId', raw.nextJournalMarkerId === 3, String(raw.nextJournalMarkerId));
  assert('落盘条目带权威归属（不含客户端伪造字段）',
    raw.journalMarkers.every((m) => /^j-\d+$/.test(m.id) && m.ownerId === 7 && m.owner === 'Saver'));

  const loaded = loadRooms(dir);
  assert('loadRooms 读回快照', loaded.length === 1);
  const restored = new Room('t-journal-store');
  restored.restore(loaded[0]);
  assert('restore 后账本条数一致', restored.journalMarkers.size === 2);
  assert('restore 保留 id 与归属',
    [...restored.journalMarkers.values()].every((m) => /^j-\d+$/.test(m.id) && m.ownerId === 7 && m.owner === 'Saver'));
  const nextPlayer = join(restored, 8, 'Next');
  restored.onJournalMarker(nextPlayer, { ...BASE, x: 90, label: '新点' });
  const ids = [...restored.journalMarkers.values()].map((m) => m.id);
  assert('服务端重启后继续分享不撞 id', restored.journalMarkers.size === 3 && new Set(ids).size === 3, ids.join(','));

  const legacy = new Room('t-journal-legacy');
  legacy.restore({ seed: 1, dimensionBlocks: {} });
  assert('旧快照缺 journalMarkers 回落空表不崩', legacy.journalMarkers.size === 0);
  const badShape = new Room('t-journal-badshape');
  badShape.restore({ seed: 1, dimensionBlocks: {}, journalMarkers: 'oops' });
  assert('journalMarkers 非数组时跳过不崩', badShape.journalMarkers.size === 0);

  const dense = new Room('t-journal-dirty');
  dense.restore({
    seed: 1, dimensionBlocks: {}, nextJournalMarkerId: 11,
    journalMarkers: [
      { id: 'bad!', dim: 'overworld', x: 1, y: 2, z: 3, label: '非法 id' },
      { id: 'j-9', dim: 'nowhere', x: 1, y: 2, z: 3, label: '非法维度' },
      { id: 'j-10', dim: 'overworld', x: 1, y: 2, z: 3, label: '合法项', ownerId: 5, owner: 'Old' },
    ],
  });
  assert('坏项跳过、合法项保留', dense.journalMarkers.size === 1 && dense.journalMarkers.has('j-10'));
  assert('恢复后 nextJournalMarkerId 不回退', dense.nextJournalMarkerId >= 11);
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

// ── 八、快照校验拦截非数组 journalMarkers（loadRooms 走 corrupt 流程的依据）──
const badSnapshot = roomSnapshot(new Room('t-journal-shape'));
assert('roomSnapshot 恒输出数组（空账本也不缺字段）',
  Array.isArray(badSnapshot.journalMarkers) && badSnapshot.journalMarkers.length === 0);

} catch (err) {
  assert('[test-journal] 段内未捕获异常', false, (err && err.stack) || String(err));
} finally {
  /* 纯 node 段无需清理连接 */
}
});

// ── test-waymark：B34-B 天域旧航路航标服务端回归（纯 node：Room 直接实例化，不依赖服务器进程） ──────────────────────────────────────────────────────────────────
// test-waymark.mjs -- B34-B 天域旧航路航标服务端回归（纯 node：Room 直接实例化，不依赖服务器进程）
// 覆盖：键/阶段清洗 / 严格顺序与一次性语义 / 身份与维度门控 / 账本上限 / 提交限速 / 落盘往返 / 旧档兼容
// 用法：node server/tests/room-ledgers.mjs（跑批时由 run-all-tests.sh 在起服阶段调用）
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
const os = (await import('node:os')).default;
const path = (await import('node:path')).default;
const { Room, sanitizeWaymarkKey, cleanWaymarkStage } = await import('../room.js');
const { roomSnapshot, saveRoom, loadRooms } = await import('../store.js');
const { MSG } = await import('../protocol.js');


function fakeWs() {
  return { readyState: 1, bufferedAmount: 0, sent: [], send(buf) { this.sent.push(JSON.parse(buf)); } };
}
function fakePlayer(id, name, dim = 'aether') {
  return { id, name, dim, ws: fakeWs(), pos: { x: 0, y: 64, z: 0 } };
}
function join(room, id, name, dim = 'aether') {
  const p = fakePlayer(id, name, dim);
  room.players.set(p.id, p);
  return p;
}
const sentOfType = (p, type) => p.ws.sent.filter((m) => m.t === type);
const KEY = '224,-448';

// ── 一、键与阶段清洗：客户端字段一律不可信 ──────────────────────────────
assert('合法锚点键通过', sanitizeWaymarkKey(KEY) === KEY);
assert('负号与前导零规范化', sanitizeWaymarkKey('-007,16') === '-7,16', sanitizeWaymarkKey('-007,16'));
assert('缺逗号 / 非整数 / 科学计数法一律拒绝',
  sanitizeWaymarkKey('12') === null && sanitizeWaymarkKey('1.5,2') === null && sanitizeWaymarkKey('1e3,2') === null);
assert('非字符串键拒绝', sanitizeWaymarkKey(12) === null && sanitizeWaymarkKey(null) === null && sanitizeWaymarkKey(['1,2']) === null);
assert('坐标越界拒绝（|v| > 30000000）', sanitizeWaymarkKey('30000001,0') === null);
assert('阶段只认 1..3', cleanWaymarkStage(1) === 1 && cleanWaymarkStage(3) === 3);
assert('阶段 0 / 4 / -1 / 非数拒绝',
  cleanWaymarkStage(0) === 0 && cleanWaymarkStage(4) === 0 && cleanWaymarkStage(-1) === 0 && cleanWaymarkStage('x') === 0);

// ── 二、严格顺序 + 一次性语义 ──────────────────────────────────────────
const room = new Room('t-waymark-order');
const alice = join(room, 1, 'Alice');
const bob = join(room, 2, 'Bob');

room.onWaymarkSubmit(alice, { key: KEY, stage: 2 });
assert('越级提交（先 2 后 1）被拒', room.waymarks.size === 0);
assert('拒绝回包带权威当前阶段', sentOfType(alice, MSG.WAYMARK_DENY).length === 1 && sentOfType(alice, MSG.WAYMARK_DENY)[0].current === 0);

room.onWaymarkSubmit(alice, { key: KEY, stage: 1 });
assert('第一阶段入账', room.waymarks.get(KEY)?.stage === 1);
assert('提交者本人收到广播（多端顺序一致）', sentOfType(alice, MSG.WAYMARK_UPDATE).length === 1);
assert('广播带归属与提交者 id',
  sentOfType(bob, MSG.WAYMARK_UPDATE).length === 1 &&
  sentOfType(bob, MSG.WAYMARK_UPDATE)[0].byId === 1 && sentOfType(bob, MSG.WAYMARK_UPDATE)[0].byName === 'Alice');

room.onWaymarkSubmit(alice, { key: KEY, stage: 1 });
assert('重复提交同一阶段被拒（幂等，不重复奖励）', room.waymarks.get(KEY).stage === 1 && sentOfType(alice, MSG.WAYMARK_DENY).length === 2);

room.onWaymarkSubmit(bob, { key: KEY, stage: 2 });
assert('他人可接续下一阶段（多人分头修复）', room.waymarks.get(KEY).stage === 2);
room.onWaymarkSubmit(alice, { key: KEY, stage: 2 });
assert('并发提交同阶段：先到者胜出，后到者被拒', room.waymarks.get(KEY).stage === 2 && sentOfType(alice, MSG.WAYMARK_DENY).length === 3);

room.onWaymarkSubmit(bob, { key: KEY, stage: 3 });
room.onWaymarkSubmit(bob, { key: KEY, stage: 3 });
assert('第三阶段完成后不再接受重复提交', room.waymarks.get(KEY).stage === 3 && sentOfType(bob, MSG.WAYMARK_DENY).length === 1);

// ── 三、维度与参数门控 ────────────────────────────────────────────────
const outsider = join(room, 3, 'Eve', 'overworld');
outsider._waymarkBucket = null;
room.onWaymarkSubmit(outsider, { key: '1,1', stage: 1 });
assert('非天域玩家提交被拒', room.waymarks.has('1,1') === false && sentOfType(outsider, MSG.WAYMARK_DENY)[0].reason === 'dim');

const badKeyPlayer = join(room, 4, 'Mal');
room.onWaymarkSubmit(badKeyPlayer, { key: 'oops', stage: 1 });
assert('非法键被拒且原因明确', sentOfType(badKeyPlayer, MSG.WAYMARK_DENY)[0].reason === 'key');
room.onWaymarkSubmit(badKeyPlayer, { key: '1,1', stage: 9 });
assert('非法阶段被拒', sentOfType(badKeyPlayer, MSG.WAYMARK_DENY)[1].reason === 'stage');
room.onWaymarkSubmit(badKeyPlayer, null);
assert('空消息不崩服', sentOfType(badKeyPlayer, MSG.WAYMARK_DENY).length === 3);

// ── 四、账本上限与提交限速 ────────────────────────────────────────────
const capped = new Room('t-waymark-cap');
const caper = join(capped, 9, 'Caper');
for (let i = 0; i < 96; i++) {
  if (i % 20 === 0) caper._waymarkBucket = null; // 令牌桶突发 30：分段重置，专测账本上限
  capped.onWaymarkSubmit(caper, { key: `${i * 16},0`, stage: 1 });
}
assert('账本上限 96 座塔', capped.waymarks.size === 96, String(capped.waymarks.size));
caper._waymarkBucket = null; // 前面 96 次已耗尽令牌，重置后再测上限
capped.onWaymarkSubmit(caper, { key: '9999,9999', stage: 1 });
assert('超出上限拒绝新塔', capped.waymarks.size === 96 && sentOfType(caper, MSG.WAYMARK_DENY).pop().reason === 'limit');

const slow = new Room('t-waymark-rate');
const slower = join(slow, 10, 'Slow');
for (let i = 0; i < 30; i++) slow.onWaymarkSubmit(slower, { key: '16,16', stage: 3 }); // 阶段错 → 走令牌桶并被拒
const denies = sentOfType(slower, MSG.WAYMARK_DENY);
assert('令牌桶前 30 次按顺序拒绝', denies.length === 30 && denies.every((m) => m.reason === 'order'));
slow.onWaymarkSubmit(slower, { key: '16,16', stage: 3 });
assert('第 31 次触发限速', sentOfType(slower, MSG.WAYMARK_DENY).pop().reason === 'rate');

// ── 五、落盘往返 ──────────────────────────────────────────────────────
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tiderift-waymark-'));
try {
  const saved = new Room('t-waymark-store');
  saved.seed = 424242; // 快照校验要求 seed 为整数（真实房间建房时即固定）
  const saver = join(saved, 7, 'Saver');
  saved.onWaymarkSubmit(saver, { key: KEY, stage: 1 });
  saved.onWaymarkSubmit(saver, { key: KEY, stage: 2 });
  saveRoom(saved, dir);

  const file = fs.readdirSync(dir).find((f) => f.endsWith('.json'));
  const raw = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
  assert('快照含 waymarks 数组', Array.isArray(raw.waymarks) && raw.waymarks.length === 1);
  assert('快照条目为 [键, {stage, byName}]',
    raw.waymarks[0][0] === KEY && raw.waymarks[0][1].stage === 2 && raw.waymarks[0][1].byName === 'Saver');

  const loaded = loadRooms(dir);
  assert('loadRooms 读回快照', loaded.length === 1);
  const restored = new Room('t-waymark-store');
  restored.restore(loaded[0]);
  assert('restore 后进度一致', restored.waymarks.get(KEY)?.stage === 2);
  const nextPlayer = join(restored, 8, 'Next');
  restored.onWaymarkSubmit(nextPlayer, { key: KEY, stage: 3 });
  assert('服务端重启后可继续下一阶段', restored.waymarks.get(KEY).stage === 3);

  const legacy = new Room('t-waymark-legacy');
  legacy.restore({ seed: 1, dimensionBlocks: {} });
  assert('旧快照缺 waymarks 回落空表不崩', legacy.waymarks.size === 0);
  const badShape = new Room('t-waymark-badshape');
  badShape.restore({ seed: 1, dimensionBlocks: {}, waymarks: 'oops' });
  assert('waymarks 非数组时跳过不崩', badShape.waymarks.size === 0);
  const dirty = new Room('t-waymark-dirty');
  dirty.restore({
    seed: 1, dimensionBlocks: {},
    waymarks: [
      ['bad-key', { stage: 1 }],
      ['1,2', { stage: 9 }],
      ['3,4', { stage: 2, byName: 'Old' }],
    ],
  });
  assert('坏项跳过、合法项保留', dirty.waymarks.size === 1 && dirty.waymarks.get('3,4').stage === 2);
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

// ── 六、不完整房间对象鲁棒（单测/备份导出路径只给账本字段子集）──────────
const partial = roomSnapshot({
  name: 't-waymark-partial', seed: 1,
  dimensionBlocks: new Map(), dimensionContainers: new Map(), drops: new Map(), // 只给账本字段子集，不提供 waymarks
});
assert('roomSnapshot 对缺账本字段的对象不抛错', partial.waymarks !== undefined);
assert('roomSnapshot 恒输出数组（空账本也不缺字段）', Array.isArray(partial.waymarks) && partial.waymarks.length === 0);

} catch (err) {
  assert('[test-waymark] 段内未捕获异常', false, (err && err.stack) || String(err));
} finally {
  /* 纯 node 段无需清理连接 */
}
});

// ── test-race：B34-C 御风赛道与成绩的服务端回归（纯 node：Room 直接实例化，不依赖服务器进程） ─────────────────────────────────────────────────────────────────────
// test-race.mjs -- B34-C 御风赛道与成绩的服务端回归（纯 node：Room 直接实例化，不依赖服务器进程）
// 覆盖：id 清洗 / 保存与修订 / 归属与 operator 权限 / 定义校验 / 数量与限速 / 成绩只留更快 /
//       删除连带清成绩 / 落盘往返 / 旧档与坏档兼容
// 用法：node server/tests/room-ledgers.mjs（跑批时由 run-all-tests.sh 在起服阶段调用）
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
const { Room, cleanRaceId } = await import('../room.js');
const { roomSnapshot } = await import('../store.js');
const { MSG } = await import('../protocol.js');


function fakeWs() {
  return { readyState: 1, bufferedAmount: 0, sent: [], send(buf) { this.sent.push(JSON.parse(buf)); } };
}
function fakePlayer(id, name, dim = 'aether') {
  return { id, name, dim, ws: fakeWs(), pos: { x: 0, y: 64, z: 0 } };
}
function join(room, id, name, dim = 'aether') {
  const p = fakePlayer(id, name, dim);
  room.players.set(p.id, p);
  return p;
}
const sentOfType = (p, type) => p.ws.sent.filter((m) => m.t === type);
const POINTS = [{ x: 0, y: 64, z: 0 }, { x: 100, y: 64, z: 0 }, { x: 100, y: 64, z: 100 }];
const msg = (over = {}) => ({ id: 'race01', name: '测试赛道', dim: 'aether', mode: 'glide', points: POINTS, ...over });
function freshBucket(...players) { for (const p of players) p._raceBucket = { tokens: 20, last: Date.now() }; }

// ── 一、id 清洗 ──────────────────────────────────────────────────────
assert('合法赛道 id 通过', cleanRaceId('race01') === 'race01');
assert('非字符串 / 大写 / 过短 / 过长一律拒绝',
  cleanRaceId(123) === '' && cleanRaceId('RACE01') === '' && cleanRaceId('ab') === '' && cleanRaceId('a'.repeat(21)) === '');
assert('带特殊字符的 id 拒绝', cleanRaceId('race-01') === '' && cleanRaceId('race 01') === '');

// ── 二、保存：服务端决定维度/归属/修订号 ──────────────────────────────
const room = new Room('t-race-save');
const alice = join(room, 1, 'Alice');
const bob = join(room, 2, 'Bob');

room.onRaceSave(alice, msg({ dim: 'overworld' }));
assert('维度与服务器记录不符直接拒绝', sentOfType(alice, MSG.RACE_DENY)[0]?.reason === 'dim');

room.onRaceSave(alice, msg());
const saved = room.races.get('race01');
assert('保存后入账', !!saved);
assert('首版修订号为 1', saved.revision === 1, String(saved.revision));
assert('归属为提交者', saved.byId === 1, String(saved.byId));
assert('维度取服务器记录', saved.dim === 'aether');
assert('点位原样保留', JSON.stringify(saved.points) === JSON.stringify(POINTS));
assert('保存广播到全房间（含本人）',
  sentOfType(alice, MSG.RACE_UPDATE).length === 1 && sentOfType(bob, MSG.RACE_UPDATE).length === 1);

// 编辑：修订号递增，旧修订成绩作废
room.raceRecords.set('race01#1#1', { ms: 30000, byName: 'Alice' });
freshBucket(alice);
room.onRaceSave(alice, msg({ name: '改名赛道' }));
assert('再次保存递增修订号', room.races.get('race01').revision === 2, String(room.races.get('race01').revision));
assert('编辑后旧修订成绩被清除', room.raceRecords.size === 0);
assert('编辑后名称更新', room.races.get('race01').name === '改名赛道');

// 他人不可改；房间 operator 可以
freshBucket(bob);
room.onRaceSave(bob, msg());
assert('非创建者保存被拒（owner）', sentOfType(bob, MSG.RACE_DENY).some((m) => m.reason === 'owner'));
room.config = { roomOps: { 't-race-save': ['Bob'] } };
freshBucket(bob);
room.onRaceSave(bob, msg({ name: '管理员改' }));
assert('房间 operator 可编辑他人赛道', room.races.get('race01').name === '管理员改');
assert('operator 编辑不改归属', room.races.get('race01').byId === 1);

// ── 三、定义校验：任一不合规整条拒绝 ──────────────────────────────────
const bad = new Room('t-race-bad');
const carol = join(bad, 3, 'Carol');
const expectDeny = (label, over, reason = 'track') => {
  freshBucket(carol);
  bad.races.clear();
  bad.onRaceSave(carol, msg(over));
  const denies = sentOfType(carol, MSG.RACE_DENY);
  assert(label, bad.races.size === 0 && denies.length > 0 && denies[denies.length - 1].reason === reason);
};
expectDeny('少于 3 个点位拒绝', { points: POINTS.slice(0, 2) });
expectDeny('相邻重复点拒绝', { points: [POINTS[0], POINTS[0], POINTS[2]] });
expectDeny('单段超长拒绝', { points: [{ x: 0, y: 64, z: 0 }, { x: 0, y: 64, z: 513 }, { x: 0, y: 64, z: 600 }] });
expectDeny('空名拒绝', { name: '   ' });
expectDeny('坐标越界拒绝', { points: [{ x: 40000000, y: 64, z: 0 }, POINTS[1], POINTS[2]] });
expectDeny('高度越界拒绝', { points: [{ x: 0, y: 300, z: 0 }, POINTS[1], POINTS[2]] });
expectDeny('非整数坐标拒绝', { points: [{ x: 0.5, y: 64, z: 0 }, POINTS[1], POINTS[2]] });
expectDeny('非法 id 拒绝', { id: 'BAD' }, 'id');
expectDeny('超过 12 个点位拒绝', { points: Array.from({ length: 13 }, (_, i) => ({ x: i * 10, y: 64, z: 0 })) });
assert('非法模式回落为御风', (() => {
  freshBucket(carol);
  bad.races.clear();
  bad.onRaceSave(carol, msg({ id: 'race02', mode: 'jetpack' }));
  return bad.races.get('race02')?.mode === 'glide';
})());

// ── 四、数量上限与写入限速 ───────────────────────────────────────────
const limitRoom = new Room('t-race-limit');
const dave = join(limitRoom, 4, 'Dave');
for (let i = 0; i < 24; i++) {
  dave._raceBucket = { tokens: 20, last: Date.now() };
  limitRoom.onRaceSave(dave, msg({ id: 'r' + String(i).padStart(6, '0'), name: '赛道' + i }));
}
assert('24 条赛道全部入账', limitRoom.races.size === 24, String(limitRoom.races.size));
dave._raceBucket = { tokens: 20, last: Date.now() };
limitRoom.onRaceSave(dave, msg({ id: 'rover01' }));
assert('超出数量上限拒绝', limitRoom.races.size === 24
  && sentOfType(dave, MSG.RACE_DENY).some((m) => m.reason === 'limit'));

const rateRoom = new Room('t-race-rate');
const erin = join(rateRoom, 5, 'Erin');
erin._raceBucket = { tokens: 2, last: Date.now() };
rateRoom.onRaceSave(erin, msg({ id: 'race10' }));
rateRoom.onRaceSave(erin, msg({ id: 'race11' }));
rateRoom.onRaceSave(erin, msg({ id: 'race12' }));
assert('令牌用尽后拒绝（rate）', rateRoom.races.size === 2
  && sentOfType(erin, MSG.RACE_DENY).some((m) => m.reason === 'rate'));

// ── 五、成绩：每人每条赛道每个修订只留更快 ────────────────────────────
const scoreRoom = new Room('t-race-score');
const frank = join(scoreRoom, 6, 'Frank');
const grace = join(scoreRoom, 7, 'Grace');
freshBucket(frank, grace);
scoreRoom.onRaceSave(frank, msg({ id: 'race20' }));
freshBucket(frank, grace);

scoreRoom.onRaceRecord(frank, { id: 'race20', revision: 1, ms: 42000 });
assert('首次成绩入账', scoreRoom.raceRecords.get('race20#1#6')?.ms === 42000);
assert('成绩广播到全房间', sentOfType(grace, MSG.RACE_RECORD_UPDATE).length === 1);
const beforeBroadcasts = sentOfType(grace, MSG.RACE_RECORD_UPDATE).length;
freshBucket(frank);
scoreRoom.onRaceRecord(frank, { id: 'race20', revision: 1, ms: 50000 });
assert('更慢的成绩不覆盖也不广播',
  scoreRoom.raceRecords.get('race20#1#6').ms === 42000 && sentOfType(grace, MSG.RACE_RECORD_UPDATE).length === beforeBroadcasts);
freshBucket(frank);
scoreRoom.onRaceRecord(frank, { id: 'race20', revision: 1, ms: 39000 });
assert('更快的成绩覆盖', scoreRoom.raceRecords.get('race20#1#6').ms === 39000);
freshBucket(grace);
scoreRoom.onRaceRecord(grace, { id: 'race20', revision: 1, ms: 35000 });
assert('两名玩家各自留各自的最佳', scoreRoom.raceRecords.get('race20#1#7')?.ms === 35000
  && scoreRoom.raceRecords.get('race20#1#6')?.ms === 39000);

freshBucket(frank);
scoreRoom.onRaceRecord(frank, { id: 'race20', revision: 9, ms: 10000 });
assert('旧/错修订号的成绩拒绝', scoreRoom.raceRecords.get('race20#1#6').ms === 39000
  && sentOfType(frank, MSG.RACE_DENY).some((m) => m.reason === 'revision'));
freshBucket(frank);
scoreRoom.onRaceRecord(frank, { id: 'race20', revision: 1, ms: 10 });
assert('越界成绩拒绝（<1s）', sentOfType(frank, MSG.RACE_DENY).some((m) => m.reason === 'time'));
freshBucket(frank);
scoreRoom.onRaceRecord(frank, { id: 'nosuch', revision: 1, ms: 30000 });
assert('无主赛道成绩拒绝（track）', sentOfType(frank, MSG.RACE_DENY).some((m) => m.reason === 'track'));
const otherDim = join(scoreRoom, 8, 'Heidi', 'overworld');
freshBucket(otherDim);
scoreRoom.onRaceRecord(otherDim, { id: 'race20', revision: 1, ms: 30000 });
assert('异维度上报拒绝（dim）', sentOfType(otherDim, MSG.RACE_DENY).some((m) => m.reason === 'dim'));

// ── 六、删除：权限 + 连带清成绩 ──────────────────────────────────────
const delRoom = new Room('t-race-del');
const ivan = join(delRoom, 9, 'Ivan');
const judy = join(delRoom, 10, 'Judy');
freshBucket(ivan, judy);
delRoom.onRaceSave(ivan, msg({ id: 'race30' }));
freshBucket(ivan);
delRoom.onRaceRecord(ivan, { id: 'race30', revision: 1, ms: 25000 });
delRoom.onRaceDelete(judy, { id: 'race30' });
assert('非创建者不能删除', delRoom.races.has('race30'));
assert('越权删除回 owner 拒绝', sentOfType(judy, MSG.RACE_DENY).some((m) => m.reason === 'owner'));
delRoom.onRaceDelete(ivan, { id: 'race30' });
assert('创建者删除成功', !delRoom.races.has('race30'));
assert('删除广播到全房间', sentOfType(judy, MSG.RACE_REMOVED).some((m) => m.id === 'race30'));
assert('删除连带清掉成绩', delRoom.raceRecords.size === 0);

// ── 七、落盘往返与旧档兼容 ───────────────────────────────────────────
const snapRoom = new Room('t-race-store');
const kim = join(snapRoom, 11, 'Kim');
freshBucket(kim);
snapRoom.onRaceSave(kim, msg({ id: 'race40', points: POINTS }));
freshBucket(kim);
snapRoom.onRaceRecord(kim, { id: 'race40', revision: 1, ms: 21000 });
const snap = roomSnapshot(snapRoom);
assert('快照含赛道数组', Array.isArray(snap.races) && snap.races.length === 1);
assert('快照含成绩数组', Array.isArray(snap.raceRecords) && snap.raceRecords.length === 1);
const restored = new Room('t-race-store');
restored.restore(JSON.parse(JSON.stringify(snap)));
assert('restore 后赛道一致', restored.races.get('race40')?.points.length === 3);
assert('restore 后成绩一致', restored.raceRecords.get('race40#1#11')?.ms === 21000);
const nextPlayer = join(restored, 12, 'Next');
freshBucket(nextPlayer);
restored.onRaceRecord(nextPlayer, { id: 'race40', revision: 1, ms: 19000 });
assert('服务端重启后仍可上报成绩', restored.raceRecords.get('race40#1#12')?.ms === 19000);

const legacy = new Room('t-race-legacy');
legacy.restore({ seed: 1, dimensionBlocks: {} });
assert('旧快照无 races 字段回落空表', legacy.races.size === 0 && legacy.raceRecords.size === 0);
const badShape = new Room('t-race-bad-shape');
badShape.restore({ seed: 1, dimensionBlocks: {}, races: 'oops', raceRecords: { a: 1 } });
assert('坏形状不崩服且回落空表', badShape.races.size === 0 && badShape.raceRecords.size === 0);
const dirty = new Room('t-race-dirty');
dirty.restore({
  seed: 1, dimensionBlocks: {},
  races: [null, { id: 'nope' }, { id: 'race50', name: '好赛道', dim: 'aether', points: POINTS, revision: 1, byId: 'x' }],
  raceRecords: [['race50#1#x', 20000, 'X'], ['race50#9#y', 20000, 'Y'], ['bad-key', 20000, 'Z'], ['race50#1#z', 10, 'Z']],
});
assert('坏赛道项跳过、好项保留', dirty.races.size === 1 && dirty.races.get('race50')?.name === '好赛道');
assert('坏成绩项与无主赛道的成绩跳过', dirty.raceRecords.size === 1 && dirty.raceRecords.has('race50#1#x'));

const partial = roomSnapshot({
  name: 't-race-partial', seed: 1,
  dimensionBlocks: new Map(), dimensionContainers: new Map(), drops: new Map(),
});
assert('roomSnapshot 对缺账本字段的对象不抛错', partial.races !== undefined && Array.isArray(partial.races));
assert('roomSnapshot 恒输出空数组', partial.races.length === 0 && partial.raceRecords.length === 0);

} catch (err) {
  assert('[test-race] 段内未捕获异常', false, (err && err.stack) || String(err));
} finally {
  /* 纯 node 段无需清理连接 */
}
});

// ── test-ruin：B35 D 可动手解开的遗迹：房间权威账本回归（纯 node：Room 直接实例化，不依赖服务器进程） ─────────────────────────────────────────────────────────────────────
// test-ruin.mjs -- B35 D 可动手解开的遗迹：房间权威账本回归（纯 node：Room 直接实例化，不依赖服务器进程）
// 覆盖：消息常量 wire contract / 键与维度校验 / 上报入账与幂等 / 限速桶 / 领取去重与越权拒绝 /
//       账本上限 / op 重置（单处与全房）/ 快照往返 / 旧快照缺字段回落 / 坏项跳过 / 限速档接入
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
const os = (await import('node:os')).default;
const path = (await import('node:path')).default;
const { Room, sanitizeRuinKey } = await import('../room.js');
const { roomSnapshot, saveRoom, loadRooms, isRoomSnapshot } = await import('../store.js');
const { MSG } = await import('../protocol.js');
const { tierOf, createConnectionLimiters } = await import('../ratelimit.js');
const { sanitizeRateLimits } = await import('../config.js');


function fakeWs() {
  return { readyState: 1, bufferedAmount: 0, sent: [], send(buf) { this.sent.push(JSON.parse(buf)); } };
}
function fakePlayer(id, name, dim = 'overworld') {
  return { id, name, dim, ws: fakeWs(), pos: { x: 0, y: 64, z: 0 } };
}
function join(room, id, name, dim = 'overworld') {
  const p = fakePlayer(id, name, dim);
  room.players.set(p.id, p);
  return p;
}
const sentOfType = (p, type) => p.ws.sent.filter((m) => m.t === type);
const KEY = 'overworld|tide_sluice|1008|-2032';
const EMBER_KEY = 'nether|ember_circuit|-16|32';

// ── 一、消息常量保持客户端 wire contract ─────────────────────────────────
assert('遗迹消息常量与客户端一致',
  MSG.RUIN_STATE === 'ruin_state' && MSG.RUIN_UPDATE === 'ruin_update' &&
  MSG.RUIN_CLAIM === 'ruin_claim' && MSG.RUIN_CLAIMED === 'ruin_claimed' && MSG.RUIN_DENY === 'ruin_deny');

// ── 二、键校验：客户端字段一律不可信 ────────────────────────────────────
assert('合法键原样通过', sanitizeRuinKey(KEY) === KEY);
assert('未知维度拒绝', sanitizeRuinKey('void|tide_sluice|0|0') === '');
assert('未知机关类型拒绝', sanitizeRuinKey('overworld|village|0|0') === '');
assert('类型与维度不匹配拒绝（烬火回路不在主世界）', sanitizeRuinKey('overworld|ember_circuit|0|0') === '');
assert('坐标越界拒绝', sanitizeRuinKey('overworld|tide_sluice|30000001|0') === '');
assert('非字符串/空/缺段拒绝',
  sanitizeRuinKey(null) === '' && sanitizeRuinKey(12) === '' && sanitizeRuinKey('overworld|tide_sluice|1') === '');

// ── 三、上报入账与幂等 ──────────────────────────────────────────────────
const room = new Room('t-ruin-state');
const alice = join(room, 1, 'Alice');
const bob = join(room, 2, 'Bob');

room.onRuinState(alice, { key: KEY });
assert('上报后入账', room.ruins.get(KEY)?.state === 'solved');
assert('入账广播发全房（含提交者本人）',
  sentOfType(alice, MSG.RUIN_UPDATE).length === 1 && sentOfType(bob, MSG.RUIN_UPDATE).length === 1);
assert('广播带归属昵称与 id',
  sentOfType(bob, MSG.RUIN_UPDATE)[0].byId === 1 && sentOfType(bob, MSG.RUIN_UPDATE)[0].byName === 'Alice');
const atBefore = room.ruins.get(KEY).at;
room.onRuinState(alice, { key: KEY });
room.onRuinState(bob, { key: KEY });
assert('重复/他人重复上报幂等：不重复广播、不改写',
  room.ruins.size === 1 && sentOfType(alice, MSG.RUIN_UPDATE).length === 1 && room.ruins.get(KEY).at === atBefore);

// ── 四、维度与键门控 ────────────────────────────────────────────────────
room.onRuinState(bob, { key: EMBER_KEY });
assert('维度不符拒绝（主世界玩家上报下界机关）',
  !room.ruins.has(EMBER_KEY) && sentOfType(bob, MSG.RUIN_DENY).at(-1).reason === 'dim');
const netherPlayer = join(room, 3, 'Nether', 'nether');
room.onRuinState(netherPlayer, { key: EMBER_KEY });
assert('同维度上报通过', room.ruins.get(EMBER_KEY)?.byName === 'Nether');
room.onRuinState(netherPlayer, { key: 'oops' });
assert('非法键被拒且原因明确', sentOfType(netherPlayer, MSG.RUIN_DENY).at(-1).reason === 'key');
room.onRuinState(netherPlayer, null);
assert('空消息不崩服（按非法键拒绝）',
  sentOfType(netherPlayer, MSG.RUIN_DENY).length === 2 && sentOfType(netherPlayer, MSG.RUIN_DENY).at(-1).reason === 'key');

// ── 五、领取：单向去重 + 未解开拒绝 ─────────────────────────────────────
const claimKey = 'overworld|tide_sluice|2000|2000';
room.onRuinClaim(alice, { key: claimKey });
assert('未解开的机关不能领取', sentOfType(alice, MSG.RUIN_DENY).at(-1).reason === 'locked' && !room.ruinClaims.has(claimKey));
room.onRuinState(alice, { key: claimKey });
room.onRuinClaim(alice, { key: claimKey });
const claimed = sentOfType(alice, MSG.RUIN_CLAIMED);
assert('领取成功只回执领取者本人', claimed.length === 1 && sentOfType(bob, MSG.RUIN_CLAIMED).length === 0);
assert('回执带 key/领取者与时间', claimed[0].key === claimKey && claimed[0].byId === 1 && claimed[0].byName === 'Alice' && claimed[0].at > 0);
room.onRuinClaim(alice, { key: claimKey });
assert('同一人重复领取被拒（claimed）', sentOfType(alice, MSG.RUIN_DENY).at(-1).reason === 'claimed');
room.onRuinClaim(bob, { key: claimKey });
assert('两人同时解开只有一人拿到奖励（第二人 claimed）',
  sentOfType(bob, MSG.RUIN_CLAIMED).length === 0 && sentOfType(bob, MSG.RUIN_DENY).at(-1).reason === 'claimed');
room.onRuinClaim(bob, { key: EMBER_KEY });
assert('跨维领取被拒', sentOfType(bob, MSG.RUIN_DENY).at(-1).reason === 'dim');

// ── 六、账本上限与写入限速 ──────────────────────────────────────────────
const capped = new Room('t-ruin-cap');
const caper = join(capped, 9, 'Caper');
for (let i = 0; i < 96; i++) {
  if (i % 20 === 0) caper._ruinBucket = null; // 令牌桶突发 20：分段重置，专测账本上限
  capped.onRuinState(caper, { key: `overworld|tide_sluice|${i * 16}|0` });
}
assert('账本上限 96 处机关', capped.ruins.size === 96, String(capped.ruins.size));
caper._ruinBucket = null;
capped.onRuinState(caper, { key: 'overworld|tide_sluice|9999|9999' });
assert('超出上限拒绝新条目', capped.ruins.size === 96 && sentOfType(caper, MSG.RUIN_DENY).at(-1).reason === 'limit');

const slow = new Room('t-ruin-rate');
const slower = join(slow, 10, 'Slow');
for (let i = 0; i < 20; i++) slow.onRuinState(slower, { key: `overworld|tide_sluice|${i}|0` });
assert('令牌桶突发 20 次放行', slow.ruins.size === 20);
slow.onRuinState(slower, { key: 'overworld|tide_sluice|777|0' });
assert('第 21 次写入触发限速', sentOfType(slower, MSG.RUIN_DENY).at(-1).reason === 'rate' && !slow.ruins.has('overworld|tide_sluice|777|0'));

// ── 七、op 重置：单处与全房 ────────────────────────────────────────────
const opRoom = new Room('t-ruin-reset');
opRoom.config = { roomOps: { 't-ruin-reset': ['Op'] } };
const normal = join(opRoom, 11, 'Normal');
const op = join(opRoom, 12, 'Op');
opRoom.onRuinState(normal, { key: 'overworld|tide_sluice|64|0' });
opRoom.onRuinState(normal, { key: 'overworld|tide_sluice|128|0' });
opRoom.onRuinClaim(normal, { key: 'overworld|tide_sluice|64|0' });
assert('非 op 重置被拒', opRoom.resetRuins(normal).ok === false && opRoom.ruins.size === 2);
const one = opRoom.resetRuins(op, 'overworld|tide_sluice|64|0');
assert('op 可重置单处（连带清领取记录）',
  one.ok === true && one.removed === 1 && !opRoom.ruins.has('overworld|tide_sluice|64|0') && !opRoom.ruinClaims.has('overworld|tide_sluice|64|0'));
assert('重置广播全量账本', sentOfType(normal, MSG.RUIN_STATE).at(-1).ruins && Object.keys(sentOfType(normal, MSG.RUIN_STATE).at(-1).ruins).length === 1);
const all = opRoom.resetRuins(op);
assert('op 可重置全房', all.ok === true && all.removed === 1 && opRoom.ruins.size === 0 && opRoom.ruinClaims.size === 0);
opRoom.onRuinState(normal, { key: 'overworld|tide_sluice|64|0' });
opRoom.resetRuins(op, 'garbage');
assert('非法键重置被拒且不动账本', opRoom.ruins.size === 1);

// ── 八、快照往返与旧档回落 ─────────────────────────────────────────────
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tiderift-ruin-'));
try {
  const saved = new Room('t-ruin-store');
  saved.seed = 424242; // 快照校验要求 seed 为整数
  const saver = join(saved, 7, 'Saver');
  saved.onRuinState(saver, { key: KEY });
  saved.onRuinClaim(saver, { key: KEY });
  saveRoom(saved, dir);

  const file = fs.readdirSync(dir).find((f) => f.endsWith('.json'));
  const raw = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
  assert('快照含 ruins 对象', raw.ruins && typeof raw.ruins === 'object' && raw.ruins[KEY]?.state === 'solved');
  assert('快照含 ruinClaims 数组 [key, byId, byName, at]',
    Array.isArray(raw.ruinClaims) && raw.ruinClaims[0][0] === KEY && raw.ruinClaims[0][1] === 7 && raw.ruinClaims[0][2] === 'Saver');
  assert('快照形状校验通过（isRoomSnapshot 语义）', isRoomSnapshot(raw) === true);

  const loaded = loadRooms(dir);
  assert('loadRooms 读回快照', loaded.length === 1);
  const restored = new Room('t-ruin-store');
  restored.restore(loaded[0]);
  assert('restore 后账本与领取记录一致',
    restored.ruins.get(KEY)?.byName === 'Saver' && restored.ruinClaims.get(KEY)?.byId === 7);
  restored.onRuinState(join(restored, 8, 'Next'), { key: KEY });
  assert('服务端重启后重复上报仍幂等', restored.ruins.size === 1);

  const legacy = new Room('t-ruin-legacy');
  legacy.restore({ seed: 1, dimensionBlocks: {} });
  assert('旧快照缺 ruins 字段回落空表不崩', legacy.ruins.size === 0 && legacy.ruinClaims.size === 0);
  const badShape = new Room('t-ruin-badshape');
  badShape.restore({ seed: 1, dimensionBlocks: {}, ruins: 'oops', ruinClaims: 'oops' });
  assert('ruins/ruinClaims 形状非法时跳过不崩', badShape.ruins.size === 0 && badShape.ruinClaims.size === 0);
  const dirty = new Room('t-ruin-dirty');
  dirty.restore({
    seed: 1, dimensionBlocks: {},
    ruins: {
      'bad-key': { state: 'solved' },
      'overworld|ember_circuit|0|0': { state: 'solved' }, // 类型与维度不匹配
      [KEY]: { state: 'solved', byName: 'Old', at: 11 },
    },
    ruinClaims: [
      ['bad-key', 5, 'X', 1],
      ['overworld|tide_sluice|99999|0', 5, 'X', 1], // 无主机关：领取记录不恢复
      [KEY, 'not-an-id', 'X', 1],
      [KEY, 5, 'Old', 11],
    ],
  });
  assert('坏项跳过、合法项保留', dirty.ruins.size === 1 && dirty.ruins.get(KEY).byName === 'Old');
  assert('无主/非法领取记录不恢复', dirty.ruinClaims.size === 1 && dirty.ruinClaims.get(KEY).byId === 5);
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

// ── 九、全量 payload 与不完整房间对象鲁棒 ──────────────────────────────
{
  const payload = room.ruinsPayload();
  assert('ruinsPayload 形如 { ruins: { key: {state, byName, at} } }',
    payload.ruins[KEY]?.state === 'solved' && payload.ruins[KEY]?.byName === 'Alice' && typeof payload.ruins[KEY]?.at === 'number');
  const partial = roomSnapshot({
    name: 't-ruin-partial', seed: 1,
    dimensionBlocks: new Map(), dimensionContainers: new Map(), drops: new Map(), // 只给账本字段子集
  });
  assert('roomSnapshot 对缺账本字段的对象不抛错', partial.ruins !== undefined && Array.isArray(partial.ruinClaims));
  assert('roomSnapshot 恒输出缺省空值', Object.keys(partial.ruins).length === 0 && partial.ruinClaims.length === 0);
}

// ── 十、限速档接入（tierOf + 连接限速器组）──────────────────────────────
assert('RUIN_STATE/RUIN_CLAIM 归入 ruin 档',
  tierOf(MSG.RUIN_STATE, MSG) === 'ruin' && tierOf(MSG.RUIN_CLAIM, MSG) === 'ruin');
{
  const limiters = createConnectionLimiters({ rateLimits: {} });
  assert('连接限速器组含 ruin 档（config 未收录时走代码兜底）', !!limiters.ruin && typeof limiters.ruin.allow === 'function');
  // 兜底 120/min：前 120 次放行，第 121 次拒绝（同一时刻结算，不补令牌）
  let allowed = 0;
  const now = Date.now();
  for (let i = 0; i < 130; i++) if (limiters.ruin.allow(now)) allowed++;
  assert('ruin 兜底额度为 120 次/分钟', allowed === 120, String(allowed));
  const hot = createConnectionLimiters({ rateLimits: { ruin: 5 } });
  let hotAllowed = 0;
  for (let i = 0; i < 10; i++) if (hot.ruin.allow(now)) hotAllowed++;
  assert('config 收紧后活读新额度', hotAllowed === 5, String(hotAllowed));
  // server/config.js 必须收录该档，否则管理面板改不动（只能吃 ratelimit.js 的兜底值）
  const defaults = sanitizeRateLimits(null);
  assert('限速默认值收录 ruin 档', defaults.ruin === 120, String(defaults.ruin));
  assert('sanitizeRateLimits 保留 ruin（管理面板可改）',
    sanitizeRateLimits({ ruin: 15 }).ruin === 15 && sanitizeRateLimits({ ruin: -1 }, { ruin: 120 }).ruin === 120);
}

} catch (err) {
  assert('[test-ruin] 段内未捕获异常', false, (err && err.stack) || String(err));
} finally {
  /* 纯 node 段无需清理连接 */
}
});

const { total, passed } = counts();
console.log(`\nroom-ledgers: ${passed}/${total} PASS`);
finish();
