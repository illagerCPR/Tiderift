// store.mjs -- 服务端世界落盘 / 配置 / 文件名单射回归（纯 node，无需服务器）
// 由旧 server/tests/test-*.mjs 合并；每段在 isolated() 沙箱内执行，保留分段断言与原输出。
import { finish, counts } from './test-lib.mjs';
import { isolated } from '../../tests/lib/isolate.mjs';

// ── test-store：世界落盘模块往返测试（阶段 3，不依赖运行中的服务器） ────────────────────────────────────────────────────────────────────
// test-store.mjs -- 世界落盘模块往返测试（阶段 3，不依赖运行中的服务器）
// 用法：node server/tests/store.mjs
// 验证 store.saveRoom / store.loadRooms / Room.restore 的序列化往返与过期清理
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
const store = await import('../store.js');


const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-world-'));

// 造一个房间并写入若干状态（onSave 用临时目录）
const room = new Room('测试世界', (r) => store.saveRoom(r, dir));
room.restore({
  seed: 777, time: 0.5, nextDropId: 3, nextMobId: 2,
  blocks: [['10,64,20', 1]],
  drops: [{ id: 1, x: 1, y: 2, z: 3, name: 'stone', count: 2, spawnedAt: Date.now() }],
});
room.save();

assert('落盘文件存在', fs.existsSync(path.join(dir, store.roomFileName('测试世界') + '.json')));
const loaded = store.loadRooms(dir);
assert('恢复出 1 个房间', loaded.length === 1);
const r = loaded[0];
assert('恢复 seed=777', r.seed === 777);
assert('恢复 time=0.5', r.time === 0.5);
assert('恢复 nextDropId=3', r.nextDropId === 3);
assert('恢复 nextMobId=2', r.nextMobId === 2);
assert('恢复方块账本（旧版平铺格式迁移到 overworld 桶）', Array.isArray(r.dimensionBlocks?.overworld) && r.dimensionBlocks.overworld.length === 1 && r.dimensionBlocks.overworld[0][1] === 1);
assert('恢复掉落物', Array.isArray(r.drops) && r.drops.length === 1 && r.drops[0].name === 'stone');

// Room.restore 完整还原成可用房间对象
const revived = new Room('测试世界', null);
revived.restore(r);
assert('restore 后 blocks Map 有 1 项', revived.dimensionBlocks.get('overworld')?.size === 1 && revived.dimensionBlocks.get('overworld').get('10,64,20') === 1);
assert('restore 后 drops Map 有 1 项', revived.drops.size === 1 && revived.drops.get(1).count === 2);
assert('restore 后 hostId 复位为 null(由新玩家接管)', revived.hostId === null);

// 显式空气账本通过真实文件写入/读取往返，且不改变旧版平铺格式迁移覆盖。
const airRoom = new Room('空气世界', (r) => store.saveRoom(r, dir));
airRoom.restore({ seed: 778, dimensionBlocks: { overworld: [['11,64,20', 0]] } });
airRoom.save();
const loadedAir = store.loadRooms(dir).find((entry) => entry.name === '空气世界');
assert('JSON 文件落盘与读取保留显式空气值 0',
  loadedAir?.dimensionBlocks?.overworld?.some(([key, id]) => key === '11,64,20' && id === 0));
const revivedAir = new Room('空气世界', null);
revivedAir.restore(loadedAir);
assert('恢复空气世界后账本仍有显式 0',
  revivedAir.dimensionBlocks.get('overworld')?.has('11,64,20') &&
  revivedAir.dimensionBlocks.get('overworld')?.get('11,64,20') === 0);

// 过期掉落物在恢复时被丢弃（5 分钟）
const room2 = new Room('过期世界', () => {});
room2.restore({
  seed: 1, time: 0.35, nextDropId: 2, nextMobId: 1, blocks: [],
  drops: [{ id: 5, x: 0, y: 0, z: 0, name: 'iron_ingot', count: 1, spawnedAt: Date.now() - 400000 }],
});
assert('过期掉落物被丢弃', room2.drops.size === 0);

// 房间名 -> 文件名安全化
assert('房间名安全化（非单射旧口径改百分号编码）', store.roomFileName('a/b\\c:*.json') === 'a%2Fb%5Cc%3A%2A%2Ejson');
assert('房间名编码单射（a:b 与 a?b 不撞文件）', store.roomFileName('a:b') !== store.roomFileName('a?b') && store.roomFileName('a:b') !== store.roomFileName('a_b'));
assert('空房间名回退 default', store.roomFileName('') === 'default');
assert('中文房间名保留', store.roomFileName('测试世界') === '测试世界');

fs.rmSync(dir, { recursive: true, force: true });
const { total, passed } = counts();
console.log(`---\n${passed}/${total} PASS`);

} catch (err) {
  assert('[test-store] 段内未捕获异常', false, (err && err.stack) || String(err));
} finally {
  /* 纯 node 段无需清理连接 */
}
});

// ── test-hardening-store：S2/S3/S5 服务端加固回归（纯 node，不需要运行中的服务器） ──────────────────────────────────────────────────────────
// test-hardening-store.mjs -- S2/S3/S5 服务端加固回归（纯 node，不需要运行中的服务器）
// 用法：node server/tests/store.mjs
// 覆盖：① 畸形快照 restore/loadRooms 不崩服（坏项跳过 + 坏档归档保留现场）
//       ② 生产落盘原子化（tmp + renameSync，覆盖写后内容完整、无 .tmp 残留）
//       ③ CREATE_ROOM hostId 守卫（host 在线不夺权 / 原 host 离线可接管，与 joinRoom 同口径）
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
const store = await import('../store.js');
const config = await import('../config.js');
const { SERVER_DIR } = await import('./lib/server-paths.mjs');


configure({ style: 'bracket' });

const serverWorld = path.join(SERVER_DIR, 'world');
const probeName = `hardening-probe-${process.pid}`;
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-hardening-'));
function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

// ---- ① S2：畸形快照 restore 不抛异常、坏项跳过 ----
const origWarn = console.warn;
const origError = console.error;
const badSnaps = [
  ['外层非对象', 'not-an-object'],
  ['外层 null', null],
  ['外层 undefined', undefined],
  ['外层数组', [1, 2, 3]],
  ['entries 非数组', { name: 'x', seed: 1, dimensionBlocks: { overworld: 5 } }],
  ['containers 非数组', { name: 'x', seed: 1, dimensionContainers: { overworld: 5 } }],
  ['drops 非数组', { name: 'x', seed: 1, drops: { 1: {} } }],
  ['entries 内条目为 null', { name: 'x', seed: 1, dimensionBlocks: { overworld: [null] } }],
  ['V1 旧格式 blocks 非数组', { name: 'x', seed: 1, blocks: 7 }],
  ['V1 旧格式 containers 非数组', { name: 'x', seed: 1, blocks: [], containers: 'oops' }],
];
let threw = 0;
console.warn = () => {};
for (const [label, snap] of badSnaps) {
  try {
    new Room('bad-snap').restore(snap);
  } catch (e) {
    threw++;
    console.log(`  restore(${label}) 抛异常: ${e.constructor.name}: ${e.message}`);
  }
}
console.warn = origWarn;
assert('畸形快照 restore 全部不抛异常（S2 崩溃路径）', threw === 0, `抛异常 ${threw} 次`);

const mixed = new Room('mixed');
const warnsSeen = [];
let mixedThrew = false;
console.warn = (...a) => warnsSeen.push(a.join(' '));
try {
  mixed.restore({
    name: 'mixed', seed: 4242,
    dimensionBlocks: { overworld: [null, ['1,64,2', 5]], nether: 99 },
    dimensionContainers: { overworld: 'x' },
    drops: 'nope',
  });
} catch { mixedThrew = true; }
console.warn = origWarn;
assert('好桶 + 坏桶混合档不抛异常', !mixedThrew && mixed.seed === 4242);
assert('好桶保留、坏条目被过滤', mixed.dimensionBlocks.get('overworld')?.get('1,64,2') === 5 && mixed.dimensionBlocks.get('overworld').size === 1);
assert('坏桶被跳过（nether/容器/drops 均不进账本）', !mixed.dimensionBlocks.has('nether') && mixed.dimensionContainers.size === 0 && mixed.drops.size === 0);
assert('坏项有告警输出', warnsSeen.length >= 3, `warn ${warnsSeen.length} 条: ${warnsSeen[0] || ''}`);

// ---- ② S2/S3：loadRooms 对坏档归档（corrupt/）+ 报警 + 跳过 ----
const dir = path.join(tmpRoot, 'world');
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'broken.json'), '{"name":"broken","seed":123,"drops":[{"id":1'); // 模拟写中途崩溃的截断档
fs.writeFileSync(path.join(dir, 'shapebad.json'), JSON.stringify({ name: 'shapebad', seed: 7, dimensionBlocks: { overworld: 5 } }));
const okRoom = new Room('okroom', (r) => store.saveRoom(r, dir));
okRoom.restore({ seed: 99, time: 0.5, blocks: [['1,2,3', 4]], drops: [] });
okRoom.save();

const logs = [];
let loadThrew = false;
let loaded = [];
console.error = (...a) => logs.push(a.join(' '));
try { loaded = store.loadRooms(dir); } catch { loadThrew = true; }
console.error = origError;
assert('loadRooms 不抛异常', !loadThrew);
assert('坏档被跳过、正常档照常加载', loaded.length === 1 && loaded[0].name === 'okroom', `返回 ${loaded.length} 条`);
assert('坏档报警（console.error）', logs.filter((l) => l.includes('坏档')).length === 2, logs.join(' | ').slice(0, 160));
const corruptDir = path.join(dir, 'corrupt');
const archived = fs.existsSync(corruptDir) ? fs.readdirSync(corruptDir) : [];
assert('归档目录位于 world 之下（<dir>/corrupt/）', archived.length === 2, archived.join(', '));
assert('归档保留现场（原名 + 时间戳）', archived.some((f) => f.startsWith('broken-')) && archived.some((f) => f.startsWith('shapebad-')));
assert('坏档已从 world 根移走', !fs.existsSync(path.join(dir, 'broken.json')) && !fs.existsSync(path.join(dir, 'shapebad.json')));
const shapeArchived = archived.find((f) => f.startsWith('shapebad-'));
assert('归档内容原样保留（可再解析）', !!readJson(path.join(corruptDir, shapeArchived)));

// 生产默认目录：server/world 下的坏档同样归档到 server/world/corrupt/（跑批 rm -rf server/world 一并清理）
fs.mkdirSync(serverWorld, { recursive: true });
fs.writeFileSync(path.join(serverWorld, probeName + '.json'), '{"name":"probe","seed":');
console.error = () => {};
try { store.loadRooms(); } catch { /* 兜底 */ }
console.error = origError;
const probeArchive = fs.existsSync(path.join(serverWorld, 'corrupt'))
  ? fs.readdirSync(path.join(serverWorld, 'corrupt')).find((f) => f.startsWith(probeName))
  : null;
assert('默认目录归档位于 server/world/corrupt/', !!probeArchive, String(probeArchive));

// ---- ③ S3：生产落盘路径原子化（tmp + renameSync） ----
const atomicDir = path.join(tmpRoot, 'atomic');
const room = new Room('原子世界', (r) => store.saveRoom(r, atomicDir));
room.restore({ seed: 5, time: 0.25, blocks: [['0,64,0', 9]], drops: [] });
room.save();
room.restore({ seed: 6, time: 0.75, blocks: [['0,64,0', 10], ['1,64,0', 11]], drops: [] });
room.save(); // 覆盖写：原子替换后必须是新的完整快照，而非截断/半旧半新
const worldFile = path.join(atomicDir, store.roomFileName('原子世界') + '.json');
const worldSnap = readJson(worldFile);
assert('saveRoom 覆盖写后内容完整（无截断）', !!worldSnap && worldSnap.seed === 6 && worldSnap.dimensionBlocks.overworld.length === 2, worldSnap ? 'seed=' + worldSnap.seed : '解析失败');

store.savePlayerProfiles('原子世界', { alice: { xp: 1 } }, atomicDir);
const profFile = path.join(atomicDir, 'players', store.roomFileName('原子世界') + '.players.json');
assert('savePlayerProfiles 落盘完整', readJson(profFile)?.alice?.xp === 1);

const bkFile = store.backupRoom(room, atomicDir);
const bkSnap = readJson(path.join(atomicDir, 'backups', bkFile));
assert('backupRoom 落盘完整', !!bkSnap && bkSnap.seed === 6 && bkSnap.name === '原子世界');

const tmpLeft = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.tmp')) tmpLeft.push(p);
  }
})(atomicDir);
assert('落盘后无 .tmp 残留', tmpLeft.length === 0, tmpLeft.join(', '));

const cfgTmp = path.join(tmpRoot, 'cfg.json');
store.writeFileAtomic(cfgTmp, '{"a":1}');
store.writeFileAtomic(cfgTmp, '{"a":2}');
assert('writeFileAtomic 覆盖写为最新完整内容 + 无 tmp 残留', fs.readFileSync(cfgTmp, 'utf8') === '{"a":2}' && !fs.existsSync(cfgTmp + '.tmp'));
const configSrc = fs.readFileSync(path.join(SERVER_DIR, 'config.js'), 'utf8');
assert('config.saveConfig 已改走原子写（无 writeFileSync 直写）', /writeFileAtomic\(CONFIG_PATH/.test(configSrc) && !/writeFileSync\(/.test(configSrc));

// ---- ④ S5：CREATE_ROOM hostId 守卫 ----
const hroom = new Room('host-guard');
hroom.sendTo = () => {};
hroom.broadcast = () => {};
const pA = { id: 1, name: 'A', mode: 'survival', dim: 'overworld', pos: { x: 0, y: 66, z: 0 }, selected: 0, heldItem: null };
const pB = { id: 2, name: 'B', mode: 'survival', dim: 'overworld', pos: { x: 1, y: 66, z: 1 }, selected: 0, heldItem: null };
hroom.players.set(pA.id, pA);
hroom.players.set(pB.id, pB);
hroom.createRoom(pA, { seed: 111, mode: 'survival', biomeScale: 'small' });
assert('首个创建者成为 host', hroom.hostId === pA.id);
const firstScale = hroom.biomeScale;
hroom.createRoom(pB, { seed: 222, mode: 'creative', biomeScale: 'large' });
assert('host 在线时二次 CREATE_ROOM 不夺权（S5）', hroom.hostId === pA.id, `hostId=${hroom.hostId}`);
assert('二次 CREATE_ROOM 不改 seed/biomeScale（仅首次固定）', hroom.seed === 111 && hroom.biomeScale === firstScale, `seed=${hroom.seed}`);
assert('非 host 仍在房内、模式按请求更新', hroom.players.size === 2 && pB.mode === 'creative');
hroom.hostId = 9999; // 原 host 已离线（不在 players 中，如重启后残留记录）
hroom.createRoom(pB, { seed: 333, mode: 'survival' });
assert('原 host 离线时 CREATE_ROOM 允许接管', hroom.hostId === pB.id, `hostId=${hroom.hostId}`);
const pC = { id: 3, name: 'C', mode: 'survival', dim: 'overworld', pos: { x: 2, y: 66, z: 2 }, selected: 0, heldItem: null };
hroom.players.set(pC.id, pC);
hroom.hostId = null;
hroom.joinRoom(pC, {});
assert('joinRoom 空位接管（与 createRoom 同口径）', hroom.hostId === pC.id, `hostId=${hroom.hostId}`);

// ---- ⑤ Build 65 R8：文件名单射 / 备份前缀精确 / 单房间读取 / 配置映射表保留键 ----
{
  const names = ['a:b', 'a?b', 'a_b', 'a b', 'a/b', 'a\\b', '测试 世界', '测试_世界'];
  const files = names.map((n) => store.roomFileName(n));
  assert('roomFileName 为单射（特殊字符编码不再与下划线撞名）', new Set(files).size === names.length, files.join(' | '));
  assert('roomFileName 百分号自身也会编码（% 不产生歧义）', store.roomFileName('a%3Ab') !== store.roomFileName('a:b'));

  // Build 66：孤立代理项（截断 emoji 切出的半个代理对）按 U+FFFD 折叠——Buffer.from 会把任何
  // 孤立代理项编码成同一个替换字符；内存房间名（normalizeRoomName / Room 构造器）与落盘文件名
  // 共用 well-form 口径，撞名输入在内存里先合并为同一房间，而不是各占一个 key 互相覆盖存档
  const loneHigh = 'a'.repeat(39) + '\uD83D';
  const loneLow = 'a'.repeat(39) + '\uDE00';
  assert('孤立代理项折叠为 U+FFFD（高/低代理项结果一致）',
    store.toWellFormedText(loneHigh) === 'a'.repeat(39) + '\uFFFD' &&
    store.toWellFormedText(loneLow) === 'a'.repeat(39) + '\uFFFD');
  assert('toWellFormedText 保留完整代理对', store.toWellFormedText('😀a') === '😀a');
  assert('roomFileName 先截断再折叠（截断切出的高代理项落为 U+FFFD）',
    store.roomFileName('a'.repeat(39) + '😀') === 'a'.repeat(39) + '%EF%BF%BD' &&
    store.roomFileName('a'.repeat(40)) === 'a'.repeat(40));
  assert('Room 构造器同样折叠孤立代理项（内存 key 与文件名一致）',
    new Room(loneHigh).name === store.toWellFormedText(loneHigh));

  const fakeRoom = (name) => ({
    name, seed: 1, time: 0.5, nextDropId: 1, nextMobId: 1,
    dimensionBlocks: new Map(), dimensionContainers: new Map(), drops: new Map(),
  });
  const bdir = path.join(tmpRoot, 'backup-prefix');
  const aFile = store.backupRoom(fakeRoom('a'), bdir);
  const a1File = store.backupRoom(fakeRoom('a-1'), bdir);
  const listA = store.listBackups('a', bdir);
  assert('listBackups(room) 不匹配 room-1 的备份（前缀精确到时间戳）',
    listA.length === 1 && listA[0].file === aFile, JSON.stringify(listA));
  store.pruneBackups('a', 0, bdir);
  assert('pruneBackups(room) 不误删 room-1 的备份',
    !fs.existsSync(path.join(bdir, 'backups', aFile)) && fs.existsSync(path.join(bdir, 'backups', a1File)));
  assert('roomDataExists 识别磁盘备份', store.roomDataExists('a-1', bdir) === true && store.roomDataExists('nope', bdir) === false);

  const sdir = path.join(tmpRoot, 'single-read');
  fs.mkdirSync(sdir, { recursive: true });
  const snapA = { name: 'room-a', seed: 11, time: 0.5, dimensionBlocks: {}, dimensionContainers: {}, drops: [] };
  fs.writeFileSync(path.join(sdir, store.roomFileName('room-a') + '.json'), JSON.stringify(snapA));
  fs.writeFileSync(path.join(sdir, 'unrelated-broken.json'), '{"name":"x","seed":');
  const single = store.loadRoomSnapshot('room-a', sdir);
  assert('loadRoomSnapshot 只读目标房间并返回快照', !!single && single.name === 'room-a' && single.seed === 11);
  assert('loadRoomSnapshot 不扫描/归档其它房间坏档',
    fs.existsSync(path.join(sdir, 'unrelated-broken.json')) && !fs.existsSync(path.join(sdir, 'corrupt')));
  assert('loadRoomSnapshot 对不存在的房间返回 null', store.loadRoomSnapshot('missing-room', sdir) === null);

  const longRoom = 'n'.repeat(40);
  const rawMap = JSON.parse('{"__proto__":["hacker"],"constructor":["c"],"' + longRoom + '":["alice"]}');
  const cleanMap = config.sanitizeRoomNameMap(rawMap);
  assert('sanitizeRoomNameMap 拒绝 __proto__/constructor 保留键',
    Object.getPrototypeOf(cleanMap) === Object.prototype &&
    !Object.prototype.hasOwnProperty.call(cleanMap, '__proto__') &&
    !Object.prototype.hasOwnProperty.call(cleanMap, 'constructor') &&
    !Object.prototype.hasOwnProperty.call(cleanMap, 'prototype'));
  assert('房间名单 key 上限 40 与 ROOM_NAME_MAX 对齐（不再截成 32）',
    Object.prototype.hasOwnProperty.call(cleanMap, longRoom) && cleanMap[longRoom][0] === 'alice');
  const rawSettings = JSON.parse('{"__proto__":{"pvp":false},"constructor":{"mobs":false},"' + longRoom + '":{"mobs":false}}');
  const cleanSettings = config.sanitizeRoomSettings(rawSettings);
  assert('sanitizeRoomSettings 拒绝保留键且保留 40 字符房间名',
    Object.getPrototypeOf(cleanSettings) === Object.prototype &&
    !Object.prototype.hasOwnProperty.call(cleanSettings, '__proto__') &&
    Object.prototype.hasOwnProperty.call(cleanSettings, longRoom) &&
    cleanSettings[longRoom].mobs === false);
}

// ---- 清理：只清本套件产生的文件 ----
fs.rmSync(tmpRoot, { recursive: true, force: true });
try {
  const cd = path.join(serverWorld, 'corrupt');
  if (fs.existsSync(cd)) {
    for (const f of fs.readdirSync(cd)) if (f.startsWith(probeName)) fs.unlinkSync(path.join(cd, f));
    if (fs.readdirSync(cd).length === 0) fs.rmdirSync(cd);
  }
  if (fs.readdirSync(serverWorld).length === 0) fs.rmdirSync(serverWorld); // 仅空目录才删，绝不动他人文件
} catch { /* 清理尽力而为 */ }

const { total, passed } = counts();
console.log(`---\n${passed}/${total} PASS`);

} catch (err) {
  assert('[test-hardening-store] 段内未捕获异常', false, (err && err.stack) || String(err));
} finally {
  /* 纯 node 段无需清理连接 */
}
});

const { total, passed } = counts();
console.log(`\nstore: ${passed}/${total} PASS`);
finish();
