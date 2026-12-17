// gameplay-systems.mjs -- 玩法系统回归：游记 / 航标 / 竞速 / 蓝图 / 遗迹 / 漏斗 / 熔炉 / 现象 / 教程 / 成就（纯 node）
// 由旧 buildNN 回归套件合并；每段在 isolated() 沙箱内执行，保持断言与全局状态隔离。
import { finish } from './harness.mjs';
import { isolated } from './lib/isolate.mjs';

// ── journal-unit ────────────────────────────────────────────────────────
await isolated(async () => {
// tests/gameplay-systems.mjs -- Build 34「A：四界游记」Journal 数据模型确定性单元测试（纯 node，无服务器/无 DOM）
// 七组：deserialize 清洗 / 幂等 / 上限 / 序列化往返 / observe 揭图 / 标记 / isExplored 边界
const { Journal } = await import('../src/core/Journal.js');
const { ok, finish, configure } = await import('./harness.mjs');


const DIMS = ['overworld', 'nether', 'end', 'aether'];
const CELL_LIMIT = 12000;
const DISCOVERY_LIMIT = 512;
const MARKER_LIMIT = 64;
const SHARED_MARKER_LIMIT = 256;
const COORD_LIMIT = 30000000;

// 最小 game 桩：observe 只读 game.world?.generator?.getBiome(x, z)
function gameStub(biome = 'plains') {
  const sample = typeof biome === 'function' ? biome : () => biome;
  return { world: { generator: { getBiome: sample } } };
}

function makeJournal(biome) {
  return new Journal(gameStub(biome));
}

// 稳定序列化：对象键排序后比较，避免插入顺序造成假红
function stableJson(value) {
  if (Array.isArray(value)) return '[' + value.map(stableJson).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort()
      .map((k) => JSON.stringify(k) + ':' + stableJson(value[k])).join(',') + '}';
  }
  return JSON.stringify(value);
}

function isBlank(j) {
  return DIMS.every((d) => j.explored[d] instanceof Map && j.explored[d].size === 0) &&
    j.discoveries.length === 0 &&
    j.readSteles.size === 0 &&
    j.markers.length === 0 &&
    j.sharedMarkers.length === 0 &&
    Object.keys(j.lastPosition).length === 0;
}

function cellsOf(j, dim) {
  return [...j.explored[dim].keys()];
}

// ── 一、deserialize 清洗：脏数据丢弃、缺字段回落空游记 ──
for (const raw of [null, undefined, 0, '', 'not-an-object', 42, true]) {
  const j = makeJournal();
  j.deserialize(raw);
  ok(isBlank(j), '一·非对象 raw 回落空游记：' + String(raw));
}

{
  const j = makeJournal();
  j.deserialize([1, 2, 3]);
  ok(isBlank(j), '一·数组 raw 无嵌套字段时回落空游记');
}

{
  const j = makeJournal();
  ok(isBlank(j), '一·构造函数默认空游记');
  ok(DIMS.every((d) => j.explored[d] instanceof Map), '一·explored 按四个已实现维度分桶');
  ok(Object.keys(j.explored).length === 4, '一·explored 只含已实现维度');
}

{
  const j = makeJournal();
  j.deserialize({ version: 1 });
  ok(isBlank(j), '一·旧存档缺字段（仅 version）回落空游记');
}

{
  const j = makeJournal();
  j.deserialize({
    explored: { bogus: '1,2,plains' },
    discoveries: [{ dim: 'bogus', type: 'ruin', x: 0, z: 0 }],
    markers: [{ id: 'm', dim: 'bogus', x: 0, y: 0, z: 0, label: 'L' }],
    lastPosition: { bogus: { x: 1, z: 2 } },
  });
  ok(isBlank(j) && !('bogus' in j.explored), '一·非法维度（未实现/未知 dim）字段整体丢弃');
}

{
  const j = makeJournal();
  j.deserialize({
    explored: { overworld: 123, nether: {}, end: null, aether: true },
    discoveries: 'nope', readSteles: { a: 1 }, markers: 7, lastPosition: 'x',
  });
  ok(isBlank(j), '一·字段类型错误（explored 桶非字符串/数组、其余非数组或非对象）整体忽略');
}

{
  const j = makeJournal();
  j.deserialize({ explored: { overworld: [
    '1,2,plains',
    '3,4',
    '5,6,PLAINS',
    '#,7,plains',
    '99999999,1,plains',
    '7,8,oak',
  ].join(';') } });
  ok(stableJson(cellsOf(j, 'overworld')) === stableJson(['1,2', '7,8']),
    '一·explored 字符串行校验列数/群系码/36 进制坐标/格坐标边界');
}

{
  const j = makeJournal();
  j.deserialize({ explored: { nether: [[1, 2, 'plains'], [3, 4], [5.5, 6, 'x'], 'nope', [7, 8, 'BAD!'], [9, 10, 'oak']] } });
  ok(stableJson(cellsOf(j, 'nether')) === stableJson(['1,2', '9,10']),
    '一·explored 数组行丢弃非整数坐标与非法群系码');
}

{
  const j = makeJournal();
  j.deserialize({ discoveries: [
    null, 42, {},
    { dim: 'bogus', type: 'ruin', x: 0, z: 0 },
    { dim: 'overworld', type: 123, x: 0, z: 0 },
    { dim: 'overworld', type: 'ruin', x: NaN, z: 0 },
    { dim: 'overworld', type: 'ruin', x: Infinity, z: 0 },
    { dim: 'overworld', type: 'ruin', x: COORD_LIMIT + 1, z: 0 },
    { dim: 'overworld', type: 'ruin', x: 5, z: 6, label: 'ok' },
  ] });
  ok(j.discoveries.length === 1 && j.discoveries[0].x === 5 && j.discoveries[0].label === 'ok',
    '一·discoveries 脏条目（非对象/非法维度/类型错/非有限或越界坐标）全部丢弃');
}

{
  const j = makeJournal();
  j.deserialize({ discoveries: [
    { dim: 'overworld', type: 'ruin', x: 10.2, z: 3.9, label: 'a' },
    { dim: 'overworld', type: 'ruin', x: 10.8, z: 3.1, label: 'b' },
  ] });
  ok(j.discoveries.length === 1 && j.discoveries[0].label === 'a',
    '一·deserialize 内同 (dim,type,floor 坐标) 的重复发现只保留首条');
}

{
  const j = makeJournal();
  j.deserialize({ readSteles: ['ok_id', 'Bad Id', 'x'.repeat(50), 123, 'a-b_c', ''] });
  ok(stableJson([...j.readSteles]) === stableJson(['ok_id', 'a-b_c']),
    '一·readSteles 只接受 1-40 位小写 id 模式');
}

{
  const j = makeJournal();
  j.deserialize({ markers: [
    null,
    { id: 'm1', dim: 'bogus', x: 0, y: 0, z: 0, label: 'L' },
    { id: 'm2', dim: 'overworld', x: 0, y: 0, z: 0, label: '' },
    { id: 'm3', dim: 'overworld', x: NaN, y: 0, z: 0, label: 'L' },
    { id: 'm4', dim: 'overworld', x: 0, y: COORD_LIMIT + 1, z: 0, label: 'L' },
    { id: 'm5', dim: 'overworld', x: 1, y: 2, z: 3, label: 'ok', color: 'red' },
  ] });
  ok(j.markers.length === 1 && j.markers[0].id === 'm5' && j.markers[0].color === '#f4ca64',
    '一·markers 脏条目被丢弃，非法 color 回落默认色');
}

{
  const j = makeJournal();
  j.deserialize({
    discoveries: [{ dim: 'overworld', type: 'ru\u0001in', x: 1, z: 2, label: 'a\u0000b\u001fc\u007f' }],
    markers: [{ id: 'm\u0002k', dim: 'overworld', x: 0, y: 0, z: 0, label: '\u0007标\u0000记' }],
  });
  ok(j.discoveries[0].type === 'ruin' && j.discoveries[0].label === 'abc',
    '一·发现类型与标签剥离控制字符');
  ok(j.markers[0].id === 'mk' && j.markers[0].label === '标记',
    '一·标记 id 与标签剥离控制字符');
}

{
  const j = makeJournal();
  j.deserialize({
    discoveries: [{ dim: 'overworld', type: 't'.repeat(60), x: 1, z: 2, label: 'L'.repeat(60) }],
    markers: [{ id: 'i'.repeat(60), dim: 'overworld', x: 0, y: 0, z: 0, label: 'M'.repeat(60) }],
  });
  ok(j.discoveries[0].type.length === 32 && j.discoveries[0].label.length === 48,
    '一·发现类型截断 32 字符、标签截断 48 字符');
  ok(j.markers[0].id.length === 48 && j.markers[0].label.length === 48,
    '一·标记 id 截断 48 字符、标签截断 48 字符');
}

{
  const j = makeJournal();
  j.deserialize({ lastPosition: {
    overworld: { x: 5, z: 6, y: 99 },
    nether: { x: NaN, z: 0 },
    end: 'str',
    aether: { x: COORD_LIMIT + 1, z: 0 },
    bogus: { x: 1, z: 2 },
  } });
  ok(stableJson(j.lastPosition) === stableJson({ overworld: { x: 5, z: 6 } }),
    '一·lastPosition 只保留已实现维度的有限 x/z 且丢弃多余字段');
}
// ── 二、幂等：重复记录不入列 ──
{
  const j = makeJournal();
  ok(j.recordDiscovery('overworld', 'ruin', 10.4, 20.7, '遗迹') === true, '二·首次记录发现返回 true');
  ok(j.recordDiscovery('overworld', 'ruin', 10.9, 20.1, '重复') === false, '二·同 (dim,type,floor 坐标) 再次记录返回 false');
  ok(j.discoveries.length === 1, '二·重复发现不重复入列');
  ok(j.recordDiscovery('overworld', 'ruin', 11.0, 20.7, '邻格') === true, '二·floor 坐标不同视为新发现');
  ok(j.recordDiscovery('nether', 'ruin', 10.4, 20.7, '异维') === true, '二·不同维度同坐标视为新发现');
  ok(j.recordDiscovery('overworld', 'tower', 10.4, 20.7, '异型') === true, '二·不同类型同坐标视为新发现');
  ok(j.discoveries.length === 4, '二·四类键互不冲突');
}

{
  const j = makeJournal();
  ok(j.recordStele('aether-ch1') === true, '二·首次记录碑文返回 true');
  ok(j.recordStele('aether-ch1') === false && j.readSteles.size === 1, '二·同 id 碑文重复记录返回 false 且不重复入列');
  ok(j.recordStele('Bad Id') === false && j.recordStele('') === false && j.recordStele(123) === false,
    '二·非法碑文 id 一律返回 false');
}

{
  const source = makeJournal();
  source.observe('overworld', 100, 200);
  source.recordDiscovery('overworld', 'ruin', 10, 20, '遗迹');
  source.recordStele('ow-ch1');
  source.addMarker('overworld', 1, 2, 3, '家');
  const raw = source.serialize();
  const j = makeJournal();
  j.reset(raw);
  j.reset(raw);
  ok(j.discoveries.length === 1 && j.markers.length === 1 && j.readSteles.size === 1,
    '二·同一存档经 reset 连续载入两次不产生重复条目');
  ok(j.explored.overworld.size === source.explored.overworld.size, '二·重复载入后探索格数量不变');
}

{
  const source = makeJournal();
  source.observe('nether', 32, -48);
  source.recordDiscovery('nether', 'fortress', 33, -47, '要塞');
  source.recordStele('ne-ch1');
  source.addMarker('nether', 8, 70, -9, '营地');
  const first = source.serialize();
  const reloaded = makeJournal();
  reloaded.reset(first);
  ok(stableJson(reloaded.serialize()) === stableJson(first), '二·往返后再次序列化与原序列化逐字段一致');
}

{
  const raw = {
    explored: { overworld: '5,11,plains' },
    discoveries: [{ dim: 'overworld', type: 'ruin', x: 1, z: 2, label: 'a' }],
    readSteles: ['ow-ch1'],
    markers: [{ id: 'm1', dim: 'overworld', x: 0, y: 0, z: 0, label: 'L' }],
  };
  const j = makeJournal();
  j.deserialize(raw);
  const once = { cells: j.explored.overworld.size, steles: j.readSteles.size };
  j.deserialize(raw);
  ok(j.explored.overworld.size === once.cells && j.readSteles.size === once.steles,
    '二·重复 deserialize 时探索格与已读碑文保持幂等');
}

// ── 三、上限：超限丢弃最旧 ──
{
  const rows = [];
  for (let i = 0; i < CELL_LIMIT; i++) rows.push([i, 0, 'plains']);
  const j = makeJournal();
  j.deserialize({ explored: { overworld: rows } });
  ok(j.explored.overworld.size === CELL_LIMIT, '三·探索格恰好 CELL_LIMIT 时全部保留');
  j.observe('overworld', 5000 * 16, 5000 * 16);
  ok(j.explored.overworld.size === CELL_LIMIT, '三·observe 越过 CELL_LIMIT 后仍回收至上限');
  ok(!j.explored.overworld.has('0,0') && !j.explored.overworld.has('8,0'), '三·超上限时丢弃最旧的探索格');
  ok(j.explored.overworld.has('9,0'), '三·未越线的较早格保留');
  ok(j.explored.overworld.has('5000,5000'), '三·新揭开的格保留');
}

{
  const rows = [];
  for (let i = 0; i < CELL_LIMIT + 5; i++) rows.push(i.toString(36) + ',0,plains');
  const j = makeJournal();
  j.deserialize({ explored: { overworld: rows.join(';') } });
  ok(j.explored.overworld.size === CELL_LIMIT && !j.explored.overworld.has('0,0') && j.explored.overworld.has('5,0'),
    '三·explored 字符串桶超 CELL_LIMIT 时只保留最后 CELL_LIMIT 行');
}

{
  const j = makeJournal();
  for (let i = 0; i < DISCOVERY_LIMIT + 3; i++) j.recordDiscovery('overworld', 'ruin', i, 0, 'x' + i);
  ok(j.discoveries.length === DISCOVERY_LIMIT, '三·discoveries 超过 DISCOVERY_LIMIT 时回收至上限');
  ok(j.discoveries[0].x === 3 && j.discoveries[DISCOVERY_LIMIT - 1].x === DISCOVERY_LIMIT + 2,
    '三·discoveries 超上限时丢弃最早条目');
}

{
  const j = makeJournal();
  for (let i = 0; i < MARKER_LIMIT + 3; i++) j.addMarker('overworld', i, 64, 0, 'm' + i);
  ok(j.markers.length === MARKER_LIMIT, '三·markers 超过 MARKER_LIMIT 时回收至上限');
  ok(j.markers[0].label === 'm3' && j.markers[MARKER_LIMIT - 1].label === 'm' + (MARKER_LIMIT + 2),
    '三·markers 超上限时丢弃最早标记');
}

{
  const j = makeJournal();
  for (let i = 0; i < SHARED_MARKER_LIMIT + 4; i++) {
    j.upsertSharedMarker({ id: 's' + i, dim: 'overworld', x: i, y: 0, z: 0, label: 'L' + i });
  }
  ok(j.sharedMarkers.length === SHARED_MARKER_LIMIT, '三·sharedMarkers 超过 SHARED_MARKER_LIMIT 时回收至上限');
  ok(j.sharedMarkers[0].id === 's4', '三·sharedMarkers 超上限时丢弃最早条目');
}

{
  const j = makeJournal();
  for (let i = 0; i < DISCOVERY_LIMIT + 8; i++) j.recordStele('st' + i);
  ok(j.readSteles.size === DISCOVERY_LIMIT && !j.readSteles.has('st0') && j.readSteles.has('st8'),
    '三·readSteles 超过 DISCOVERY_LIMIT 时丢弃最早 id');
}
function pickDiscovery(d) {
  return { dim: d.dim, type: d.type, x: d.x, z: d.z, label: d.label };
}

// ── 四、往返：serialize → 新实例 deserialize ──
{
  const source = makeJournal();
  source.observe('overworld', 100, -200);
  source.observe('aether', 320, 512);
  source.recordDiscovery('aether', 'aether_tower', 320.6, -63.2, '潮塔');
  source.recordStele('ae-ch1');
  const marker = source.addMarker('nether', 8, 70, -9, '据点');
  source.setSharedMarkers([{ id: 'room-1', dim: 'overworld', x: 1, y: 2, z: 3, label: '共享', ownerId: 4, owner: 'alice' }]);
  const raw = source.serialize();
  ok(raw.version === 1, '四·序列化版本号为 1');
  ok(!('sharedMarkers' in raw), '四·序列化不含 sharedMarkers（房间账本另行承载）');

  const restored = makeJournal();
  restored.deserialize(raw);
  ok(DIMS.every((d) => stableJson([...restored.explored[d].entries()]) === stableJson([...source.explored[d].entries()])),
    '四·探索格（Map）跨序列化往返一致');
  ok(stableJson(restored.discoveries.map(pickDiscovery)) === stableJson(source.discoveries.map(pickDiscovery)),
    '四·发现条目（维度/类型/坐标/标签）往返一致');
  ok(stableJson([...restored.readSteles]) === stableJson([...source.readSteles]), '四·已读碑文往返一致');
  ok(stableJson(restored.markers) === stableJson(source.markers) && restored.markers[0].id === marker.id,
    '四·个人标记往返一致（含 id 与颜色）');
  ok(stableJson(restored.lastPosition) === stableJson(source.lastPosition), '四·lastPosition 往返一致');
  ok(restored.sharedMarkers.length === 0, '四·共享标记不进入个人存档，载入后为空');
  ok(stableJson(restored.serialize()) === stableJson(raw), '四·往返后再次序列化与原存档逐字段一致');
}

{
  const j = makeJournal();
  j.explored.overworld.set('-5,-7', 'plains');
  j.explored.overworld.set('3,4', 'desert');
  const raw = j.serialize();
  ok(raw.explored.overworld === '-5,-7,plains;3,4,desert',
    '四·explored 序列化为 cx36,cz36,群系 的分号压缩串（负坐标保留符号）');
  const back = makeJournal();
  back.deserialize(raw);
  ok(stableJson([...back.explored.overworld.entries()]) === stableJson([...j.explored.overworld.entries()]),
    '四·压缩串反解析后格键与群系一致');
  ok(back.serialize().explored.overworld === raw.explored.overworld, '四·压缩串反解析后再序列化逐字符一致');
}

// ── 五、observe：跨格揭图、非法入参、lastPosition ──
{
  const j = makeJournal('plains');
  ok(j.observe('overworld', 100, 200) === true, '五·首次跨入新格返回 true');
  ok(j.explored.overworld.size === 9, '五·首次抵达揭开 3×3 格');
  ok(['5,11', '5,12', '5,13', '6,11', '6,12', '6,13', '7,11', '7,12', '7,13']
    .every((k) => j.explored.overworld.has(k)), '五·揭开的格为当前格及其八邻域');
  ok(j.explored.overworld.get('6,12') === 'plains', '五·格群系写入小写群系码');
}

{
  const samples = [];
  const j = new Journal(gameStub((sx, sz) => { samples.push([sx, sz]); return 'Ocean'; }));
  j.observe('overworld', 100, 200);
  ok(samples.length === 9, '五·每揭开一格采样一次群系');
  ok(samples[0][0] === 5 * 16 + 8 && samples[0][1] === 11 * 16 + 8, '五·群系采样点为格中心 ((cx+0.5)*16)');
  ok([...j.explored.overworld.values()].every((b) => b === 'ocean'), '五·群系名统一转小写码');
}

{
  const j = makeJournal();
  j.observe('overworld', 100, 200);
  ok(j.observe('overworld', 108, 200) === false, '五·同格内（含其它坐标）再次调用返回 false');
  ok(j.explored.overworld.size === 9, '五·同格重复调用不新增格');
  ok(j.observe('overworld', 116, 200) === true, '五·跨入相邻格返回 true');
  ok(j.explored.overworld.size === 12, '五·跨格只新增与既有 3×3 不重叠的 3 格');
  ok(!j.explored.overworld.has('4,11') && j.explored.overworld.has('8,12'), '五·新增格位于移动方向新列');
}

{
  const j = makeJournal();
  ok(j.observe('bogus', 0, 0) === false, '五·非法维度返回 false');
  ok(j.observe('overworld', NaN, 0) === false && j.observe('overworld', 0, Infinity) === false,
    '五·非有限坐标返回 false');
  ok(j.observe('overworld', COORD_LIMIT + 1, 0) === false, '五·越界 x 返回 false');
  ok(j.observe('overworld', 0, -(COORD_LIMIT + 1)) === false, '五·越界 z 返回 false');
  ok(Object.keys(j.lastPosition).length === 0 && j.explored.overworld.size === 0,
    '五·非法调用既不写 lastPosition 也不揭开格');
}

{
  const j = makeJournal();
  j.observe('overworld', 100, 200);
  ok(stableJson(j.lastPosition.overworld) === stableJson({ x: 100, z: 200 }), '五·lastPosition 记录当前维度原始坐标');
  j.observe('overworld', 101, 201);
  ok(stableJson(j.lastPosition.overworld) === stableJson({ x: 101, z: 201 }), '五·同格重复调用也更新 lastPosition');
  j.observe('nether', 7, 8);
  ok(j.lastPosition.overworld.x === 101 && stableJson(j.lastPosition.nether) === stableJson({ x: 7, z: 8 }),
    '五·lastPosition 按维度分别记录');
}

{
  const j = makeJournal();
  j.observe('overworld', 0, 0);
  j.observe('nether', 0, 0);
  j.observe('end', 0, 0);
  j.observe('aether', 0, 0);
  ok(DIMS.every((d) => j.explored[d].size === 9), '五·四个维度分别揭图互不影响');
}

{
  const j = new Journal(gameStub(() => 'Nether Wastes'));
  j.observe('nether', 0, 0);
  ok([...j.explored.nether.values()].every((b) => b === 'unknown'), '五·返回的群系码不合规时回落 unknown');
  const k = new Journal({});
  k.observe('end', 0, 0);
  ok(k.explored.end.size === 9 && [...k.explored.end.values()].every((b) => b === 'unknown'),
    '五·game 无世界生成器桩时回落 unknown 而不抛异常');
}
// ── 六、标记：个人标记与房间共享标记 ──
{
  const j = makeJournal();
  const marker = j.addMarker('overworld', 12.5, 64, -30.5, '家');
  ok(marker !== null && j.markers.length === 1, '六·addMarker 合法参数入列并返回标记');
  ok(Object.keys(marker).join(',') === 'id,dim,x,y,z,label,color', '六·标记字段恰为 id/dim/x/y/z/label/color');
  ok(/^p-[0-9a-z]+-[0-9a-z]{0,5}$/.test(marker.id), '六·标记 id 非空且形如 p-<时间戳36>-<随机段>');
  ok(marker.color === '#f4ca64', '六·标记颜色取默认值');
  ok(marker.x === 12.5 && marker.y === 64 && marker.z === -30.5 && marker.label === '家', '六·标记保留原始坐标与标签');
}

{
  const j = makeJournal();
  ok(j.addMarker('bogus', 0, 0, 0, 'x') === null, '六·addMarker 非法维度返回 null');
  ok(j.addMarker('overworld', COORD_LIMIT + 1, 0, 0, 'x') === null, '六·addMarker 越界 x 返回 null');
  ok(j.addMarker('overworld', 0, NaN, 0, 'x') === null, '六·addMarker 非有限 y 返回 null');
  ok(j.addMarker('overworld', 0, 0, Infinity, 'x') === null, '六·addMarker 非有限 z 返回 null');
  ok(j.addMarker('overworld', 0, 0, 0, '   ') === null, '六·addMarker 空白标签返回 null');
  ok(j.addMarker('overworld', 0, 0, 0, '\u0000\u0001') === null, '六·addMarker 纯控制字符标签返回 null');
  ok(j.markers.length === 0, '六·addMarker 失败不写入任何标记');
}

{
  const j = makeJournal();
  const m = j.addMarker('overworld', 1, 2, 3, ' \u0007' + 'x'.repeat(60));
  ok(m.label.length === 48 && m.label.startsWith('xxxx'), '六·addMarker 标签剥离控制字符并截断 48');
  ok(!('ownerId' in m) && !('owner' in m), '六·个人标记不带 ownerId/owner 字段');
}

{
  const j = makeJournal();
  const a = j.addMarker('overworld', 1, 2, 3, 'a');
  const b = j.addMarker('nether', 4, 5, 6, 'b');
  ok(j.removeMarker('missing-id') === false, '六·removeMarker 不存在的 id 返回 false');
  ok(j.markers.length === 2, '六·removeMarker 失败不破坏其它标记');
  ok(j.removeMarker(a.id) === true, '六·removeMarker 命中返回 true');
  ok(j.markers.length === 1 && j.markers[0].id === b.id, '六·removeMarker 只删除目标标记并保留其余');
}

{
  const j = makeJournal();
  j.setSharedMarkers([
    { id: 'a', dim: 'overworld', x: 1, y: 2, z: 3, label: 'A' },
    { id: 'b', dim: 'nether', x: 4, y: 5, z: 6, label: 'B' },
  ]);
  ok(j.sharedMarkers.length === 2, '六·setSharedMarkers 载入房间标记');
  j.setSharedMarkers([{ id: 'c', dim: 'end', x: 7, y: 8, z: 9, label: 'C' }]);
  ok(j.sharedMarkers.length === 1 && j.sharedMarkers[0].id === 'c', '六·setSharedMarkers 是覆盖语义（旧集合整体替换）');
  j.setSharedMarkers('not-an-array');
  ok(j.sharedMarkers.length === 0, '六·setSharedMarkers 非数组清空共享标记');
}

{
  const j = makeJournal();
  ok(j.upsertSharedMarker({ id: 'a', dim: 'overworld', x: 1, y: 2, z: 3, label: 'A' }) === true,
    '六·upsertSharedMarker 新增返回 true');
  const before = j.sharedMarkers.length;
  ok(j.upsertSharedMarker({ id: 'a', dim: 'nether', x: 9, y: 8, z: 7, label: 'A2' }) === true,
    '六·upsertSharedMarker 同 id 更新返回 true');
  ok(j.sharedMarkers.length === before && j.sharedMarkers[0].label === 'A2' && j.sharedMarkers[0].x === 9,
    '六·upsertSharedMarker 同 id 原地更新而非追加');
  ok(j.upsertSharedMarker({ dim: 'overworld', x: 0, y: 0, z: 0, label: 'no-id' }) === false,
    '六·upsertSharedMarker 缺 id 返回 false');
  ok(j.upsertSharedMarker({ id: 'bad', dim: 'bogus', x: 0, y: 0, z: 0, label: 'L' }) === false,
    '六·upsertSharedMarker 脏数据返回 false');
  ok(j.sharedMarkers.length === before, '六·upsertSharedMarker 失败不改动现有集合');
}

{
  const j = makeJournal();
  j.setSharedMarkers([
    { id: 'a', dim: 'overworld', x: 0, y: 0, z: 0, label: 'A', ownerId: 7, owner: '  al\u0000ice  ' },
    { id: 'b', dim: 'overworld', x: 0, y: 0, z: 0, label: 'B', ownerId: 1.5, owner: 'n'.repeat(40) },
    { id: 'c', dim: 'overworld', x: 0, y: 0, z: 0, label: 'C', ownerId: '9', owner: 12 },
  ]);
  ok(j.sharedMarkers[0].ownerId === 7 && j.sharedMarkers[0].owner === 'alice',
    '六·共享标记保留合法 ownerId/owner 并剥离控制字符');
  ok(j.sharedMarkers[1].ownerId === 0, '六·共享标记非整数 ownerId 回落 0');
  ok(j.sharedMarkers[1].owner.length === 24, '六·共享标记 owner 截断 24 字符');
  ok(j.sharedMarkers[2].ownerId === 0 && j.sharedMarkers[2].owner === '12',
    '六·共享标记字符串 ownerId 与数字 owner 归一清洗');
}

{
  const j = makeJournal();
  j.addMarker('overworld', 1, 2, 3, '个人');
  j.upsertSharedMarker({ id: 'r1', dim: 'overworld', x: 1, y: 2, z: 3, label: '共享' });
  ok(j.markers.length === 1 && j.sharedMarkers.length === 1, '六·个人标记与共享标记分列存储互不干扰');
  j.removeSharedMarker('r1');
  ok(j.sharedMarkers.length === 0 && j.markers.length === 1, '六·removeSharedMarker 只移除房间标记');
}

// ── 七、isExplored 边界 ──
{
  const j = makeJournal();
  ok(j.isExplored('overworld', 0, 0) === false, '七·未探索格返回 false');
  ok(j.isExplored('bogus', 0, 0) === false, '七·未知/未实现维度返回 false');
  j.observe('overworld', 100, 200);
  ok(j.isExplored('overworld', 6, 12) === true, '七·已揭开格返回 true');
  ok(j.isExplored('overworld', 5, 11) === true, '七·八邻域格同样命中');
  ok(j.isExplored('nether', 6, 12) === false, '七·同格坐标在未探索维度返回 false');
  ok(j.isExplored('overworld', 100, 200) === false, '七·isExplored 取格坐标而非世界坐标');
  ok(j.isExplored('overworld', 4, 12) === false, '七·已揭区域之外的相邻列不命中');
}

{
  const j = makeJournal();
  j.observe('overworld', -1, -1);
  ok(j.isExplored('overworld', -1, -1) === true && j.isExplored('overworld', -2, 0) === true,
    '七·负格坐标可命中');
  ok(j.isExplored('overworld', 0, 0) === true && j.isExplored('overworld', 1, 1) === false,
    '七·负格揭图边界止于 0 格');
}
});

// ── waymarks-unit ────────────────────────────────────────────────────────
await isolated(async () => {
// tests/gameplay-systems.mjs -- Build 34「B：旧航路修复」航标进度与塔身份确定性测试（纯 node，无服务器/无 DOM）
// 六组：阶段定义 / 键与清洗 / 递增一次性 / 序列化往返与上限 / 材料缺口 / 塔身份与下一座航路确定性
await import('../src/blocks/BlockDefs.js');
await import('../src/world/structures/catalog.js');
const { AetherGenerator } = await import('../src/world/dimensions/aether.js');
const { Waymarks, WAYMARK_STAGES, WAYMARK_LIMIT, WAYMARK_STAGE_LIMIT, WAYMARK_NAME_MAX, waymarkKey, isValidWaymarkKey, cleanWaymarkStage, cleanWaymarkName, waymarkStageDef } = await import('../src/core/Waymarks.js');
const { ok, finish, configure } = await import('./harness.mjs');


// ── 一、阶段定义 ─────────────────────────────────────────────────────
ok(WAYMARK_STAGES.length === WAYMARK_STAGE_LIMIT, '三阶段定义与上限一致');
ok(WAYMARK_STAGES.every((d, i) => d.stage === i + 1), '阶段编号从 1 连续递增');
ok(WAYMARK_STAGES.every((d) => d.title && d.hint), '每阶段都有标题与说明');
ok(WAYMARK_STAGES.every((d) => Array.isArray(d.needs) && d.needs.length > 0), '每阶段都有材料需求');
ok(WAYMARK_STAGES.every((d) => d.needs.every((n) => typeof n.name === 'string' && n.name && Number.isInteger(n.count) && n.count > 0)), '材料条目形状合法');
ok(waymarkStageDef(1) === WAYMARK_STAGES[0] && waymarkStageDef(3) === WAYMARK_STAGES[2], 'waymarkStageDef 按阶段取定义');
ok(waymarkStageDef(0) === null && waymarkStageDef(4) === null, '越界阶段返回 null');

// ── 二、键与清洗 ─────────────────────────────────────────────────────
ok(waymarkKey(224, -448) === '224,-448', '锚点键格式');
ok(waymarkKey(12.7, -0.2) === '12,-1', '锚点键向下取整（负值同样 floor）', waymarkKey(12.7, -0.2));
ok(isValidWaymarkKey('0,0') && isValidWaymarkKey('-1234,5678'), '合法键通过');
ok(!isValidWaymarkKey('12') && !isValidWaymarkKey('1.5,2') && !isValidWaymarkKey('a,b') && !isValidWaymarkKey(''), '非法键拒绝');
ok(!isValidWaymarkKey(12) && !isValidWaymarkKey(null), '非字符串键拒绝');
ok(cleanWaymarkStage(1) === 1 && cleanWaymarkStage(3) === 3, '合法阶段保留');
ok(cleanWaymarkStage(0) === 0 && cleanWaymarkStage(4) === 0 && cleanWaymarkStage(-2) === 0 && cleanWaymarkStage('x') === 0, '越界/非数阶段归零');
ok(cleanWaymarkName('  Alice  ') === 'Alice', '归属名去空白');
ok(cleanWaymarkName('a\u0000b\u001fc').length === 3, '归属名去控制字符');
ok(cleanWaymarkName('x'.repeat(80)).length === WAYMARK_NAME_MAX, '归属名截断到上限');

// ── 三、递增与一次性 ─────────────────────────────────────────────────
const w = new Waymarks(null);
ok(w.stageAt(224, -448) === 0, '未记录锚点阶段为 0');
ok(w.setStage(224, -448, 1, 'Alice') === true, '首次写入成功');
ok(w.stageAt(224, -448) === 1, '写入后可读回');
ok(w.setStage(224, -448, 1, 'Bob') === false, '同阶段重复写入被拒（一次性语义）');
ok(w.setStage(224, -448, 0, 'Bob') === false, '阶段不得回退到 0');
ok(w.setStage(224, -448, 2, 'Bob') === true && w.stageAt(224, -448) === 2, '阶段可递增');
ok(w.setStage(224, -448, 3, 'Bob') === true && w.isRepaired(224, -448), '第三阶段后标记为已修复');
ok(w.setStage(224, -448, 1, 'Carl') === false && w.isRepaired(224, -448), '已修复后不接受旧阶段');
ok(w.entries().length === 1 && w.entries()[0].byName === 'Bob', 'entries 反映最终归属');

// ── 四、序列化往返、清洗与上限 ───────────────────────────────────────
const round = new Waymarks(null);
round.setStage(10, 20, 2, 'Ann');
round.setStage(-30, 40, 3, 'Ben');
const restored = new Waymarks(null).reset(round.serialize());
ok(restored.stageAt(10, 20) === 2 && restored.stageAt(-30, 40) === 3, '序列化往返保留阶段');
ok(restored.entries()[0].byName === 'Ann', '序列化往返保留归属名');

const dirty = new Waymarks(null).reset({
  towers: {
    'bad-key': { stage: 1 },
    '1,2': { stage: 9 },
    '3,4': { stage: 0 },
    '5,6': { stage: 1, byName: 'Ok' },
    '7,8': 2,
  },
});
ok(dirty.stageAt(5, 6) === 1 && dirty.entries().length === 2, '坏项跳过、合法项与旧扁平格式保留', String(dirty.entries().length));
ok(dirty.stageAt(1, 2) === 0 && dirty.stageAt(3, 4) === 0, '越界阶段被丢弃');
ok(new Waymarks(null).reset(null).entries().length === 0, 'null 回落空进度（旧档兼容）');
ok(new Waymarks(null).reset('oops').entries().length === 0, '非对象回落空进度');

const capped = new Waymarks(null);
for (let i = 0; i < WAYMARK_LIMIT + 20; i++) capped.setStage(i * 16, 0, 1, '');
ok(capped.entries().length === WAYMARK_LIMIT, '账本上限生效', String(capped.entries().length));
ok(capped.setStage(999999, 0, 1, '') === false, '超限后拒绝新锚点');
ok(capped.setStage(0, 0, 2, '') === true, '超限后仍可推进已有锚点');

// ── 五、材料缺口 ─────────────────────────────────────────────────────
const inv = { slots: [{ name: 'glowstone', count: 4 }, { name: 'compass', count: 1 }, { name: 'iron_ingot', count: 2 }] };
const needs1 = w.missingFor(1, inv);
ok(needs1.length === 0, '阶段一材料齐备');
const needs2 = w.missingFor(2, inv);
ok(needs2.length === 1 && needs2[0].name === 'iron_ingot' && needs2[0].have === 2 && needs2[0].count === 4, '阶段二缺口精确到剩余数量');
ok(w.missingFor(3, { slots: [] }).length === 2, '空背包时阶段三报出全部缺口');
ok(w.missingFor(4, inv).length === 0, '越界阶段不报缺口');
ok(w.missingFor(1, null).length === 1, '无背包时视为全缺');
ok(w.missingFor(1, { slots: [{ name: 'glowstone', count: 2 }, { name: 'glowstone', count: 2 }] }).length === 0, '多槽同物品累加');

// ── 六、塔身份与下一座航路（同种子双端一致）────────────────────────────
const SEED = 12345;
function towerFrom(gen, x, z, r = 4) {
  return gen.structureManager.recordsAround('aether_tower', x, z, r);
}
const genA = new AetherGenerator(SEED);
const genB = new AetherGenerator(SEED);
const towersA = towerFrom(genA, 5000, 5000);
ok(towersA.length > 0, '种子 12345 在 5000,5000 附近存在瞭望塔', String(towersA.length));
const towersB = towerFrom(genB, 5000, 5000);
ok(JSON.stringify(towersA.map((r) => [r.ax, r.az, r.groundY])) === JSON.stringify(towersB.map((r) => [r.ax, r.az, r.groundY])),
  '同种子两端解出完全相同的塔锚点与地面高度');

const tower = towersA[0];
const smA = genA.structureManager;
ok(smA.waymarkTowerAt(tower.ax, tower.groundY + 10, tower.az) === tower, '塔心航标位命中该塔记录');
ok(smA.waymarkTowerAt(tower.ax + 3, tower.groundY + 11, tower.az + 3) === tower, '四角荧石命中该塔记录');
ok(smA.waymarkTowerAt(tower.ax + 5, tower.groundY + 11, tower.az) === null, '偏离角位的荧石不命中（自建荧石塔不被识别）');
ok(smA.waymarkTowerAt(tower.ax + 3, tower.groundY + 10, tower.az + 3) === null, '高度不符的角位不命中');
ok(smA.towerRecordAt(tower.ax, tower.az) === tower, '按锚点取回塔记录（联机回执定位用）');
ok(smA.towerRecordAt(tower.ax + 16, tower.az) !== tower, '错误锚点取不到该塔');

const nextA = smA.nextTowerFrom(tower.ax, tower.az);
ok(nextA !== null, '修复完成后能找到下一座瞭望塔');
ok(nextA && !(nextA.ax === tower.ax && nextA.az === tower.az), '下一座塔不是当前塔');
const nextB = genB.structureManager.nextTowerFrom(tower.ax, tower.az);
ok(nextA && nextB && nextA.ax === nextB.ax && nextA.az === nextB.az, '同种子两端选出同一座下一塔（导航确定性）');
ok(smA.nextTowerFrom(tower.ax, tower.az, 0) === null, '半径为 0 时如实返回 null（不伪造目标）');
});

// ── race-unit ────────────────────────────────────────────────────────
await isolated(async () => {
// tests/gameplay-systems.mjs -- Build 34「C：御风竞速」赛道定义与顺序检查点判定确定性测试（纯 node，无服务器/无 DOM）
// 四组：字段清洗 / 赛道校验 / 赛道表与成绩存取 / 计时状态机（含乱序·折返·高速穿过·取消·超时）
const { RaceTracks, sanitizeTrack, cleanRaceName, cleanRaceMode, cleanRacePoint, cleanRaceMillis, racePointKey, raceRecordKey, trackLength, newRaceId, cleanRaceId, RACE_ID_RE, RACE_NAME_MAX, RACE_POINT_MAX, RACE_SEGMENT_MAX, RACE_TRACK_LIMIT, RACE_RECORD_LIMIT } = await import('../src/core/RaceTracks.js');
const { RaceRun, pointSegmentDistance, formatRaceTime, RACE_TRIGGER_RADIUS, RACE_ARM_TIMEOUT_MS } = await import('../src/core/RaceRun.js');
const { ok, finish, configure } = await import('./harness.mjs');


const POINTS = [{ x: 0, y: 64, z: 0 }, { x: 100, y: 64, z: 0 }, { x: 100, y: 64, z: 100 }];
const rawTrack = (over = {}) => ({
  id: 'race01', name: '测试赛道', dim: 'overworld', mode: 'glide', revision: 1, points: POINTS, ...over,
});
const makeTrack = (over = {}) => sanitizeTrack(rawTrack(over));

// ── 一、字段清洗 ─────────────────────────────────────────────────────
ok(cleanRaceName('  风之试炼  ') === '风之试炼', '名称去首尾空白');
ok(cleanRaceName('a\u0000b\u001fc') === 'a b c', '控制字符压成空格', cleanRaceName('a\u0000b\u001fc'));
ok(cleanRaceName('   ') === '' && cleanRaceName(null) === '' && cleanRaceName(42) === '', '空名/非字符串归一为空串');
ok([...cleanRaceName('一'.repeat(RACE_NAME_MAX + 8))].length === RACE_NAME_MAX, '名称按字符截断到上限');
ok(cleanRaceMode('free') === 'free' && cleanRaceMode('glide') === 'glide', '合法模式保留');
ok(cleanRaceMode('nope') === 'glide' && cleanRaceMode(undefined) === 'glide', '非法模式回落御风');
ok(cleanRacePoint({ x: 1, y: 64, z: -2 }).x === 1, '合法点位保留');
ok(cleanRacePoint({ x: 1.5, y: 64, z: 0 }) === null, '非整数点位拒绝（不静默取整）');
ok(cleanRacePoint({ x: 0, y: 300, z: 0 }) === null && cleanRacePoint({ x: 0, y: -1, z: 0 }) === null, '高度越界拒绝');
ok(cleanRacePoint({ x: 30000001, y: 64, z: 0 }) === null, '世界坐标越界拒绝');
ok(cleanRacePoint(null) === null && cleanRacePoint('0,0,0') === null, '非对象点位拒绝');
ok(racePointKey({ x: 3, y: 4, z: 5 }) === '3,4,5', '点位键格式');
ok(cleanRaceMillis(1000) === 1000 && cleanRaceMillis(3600000) === 3600000, '成绩上下界内保留');
ok(cleanRaceMillis(999) === 0 && cleanRaceMillis(3600001) === 0, '成绩越界归零');
ok(cleanRaceMillis('abc') === 0 && cleanRaceMillis(null) === 0 && cleanRaceMillis(Infinity) === 0, '非数成绩归零');
ok(cleanRaceMillis(1234.6) === 1235, '成绩四舍五入到整数毫秒');
const id = newRaceId();
ok(RACE_ID_RE.test(id), '新赛道 id 合法', id);
ok(cleanRaceId(id) === id && cleanRaceId('AB') === '' && cleanRaceId(123) === '', 'id 清洗');
ok(raceRecordKey('race01', 2, 'p3') === 'race01#2#p3', '成绩键格式');

// ── 二、赛道校验：任一项不合规整条拒绝 ────────────────────────────────
ok(makeTrack() !== null, '合法赛道通过');
ok(trackLength(makeTrack()) === 200, '赛道全长 = 相邻点距离之和', String(trackLength(makeTrack())));
ok(sanitizeTrack(rawTrack({ name: '' })) === null, '空名拒绝');
ok(sanitizeTrack(rawTrack({ dim: 'moon' })) === null, '未知维度拒绝');
ok(sanitizeTrack(rawTrack({ id: 'X' })) === null, '非法 id 拒绝');
ok(sanitizeTrack(rawTrack({ points: POINTS.slice(0, 2) })) === null, '少于 3 个点位拒绝');
const many = Array.from({ length: RACE_POINT_MAX + 1 }, (_, i) => ({ x: i * 10, y: 64, z: 0 }));
ok(sanitizeTrack(rawTrack({ points: many })) === null, '超过点位上拒绝');
ok(sanitizeTrack(rawTrack({ points: [{ x: 0, y: 64, z: 0 }, { x: 0, y: 64, z: 0 }, { x: 10, y: 64, z: 0 }] })) === null, '相邻重复点拒绝');
ok(sanitizeTrack(rawTrack({ points: [{ x: 0, y: 64, z: 0 }, { x: 0, y: 64, z: RACE_SEGMENT_MAX + 1 }, { x: 0, y: 64, z: RACE_SEGMENT_MAX + 20 }] })) === null, '单段超长拒绝');
ok(sanitizeTrack(rawTrack({ points: 'x' })) === null && sanitizeTrack(null) === null, '非数组点位/非对象拒绝');
ok(sanitizeTrack(rawTrack({ byId: 7 })).byId === '7', '数字 byId 归一为字符串（服务器 player.id 是数字）');
ok(sanitizeTrack(rawTrack({ revision: 0 })).revision === 1, '修订号下限为 1');

// ── 三、赛道表与成绩存取 ─────────────────────────────────────────────
const table = new RaceTracks(null);
table.reset({ tracks: [rawTrack()], records: [[raceRecordKey('race01', 1, ''), 61000, '']] });
ok(table.size === 1 && table.get('race01') !== null, '赛道载入');
ok(table.best('race01', 1, '') === 61000, '个人最佳载入');
ok(table.list('overworld').length === 1 && table.list('aether').length === 0, '按维度过滤');
table.applyTrack(rawTrack({ revision: 2, name: '改名' }));
ok(table.size === 1 && table.get('race01').revision === 2 && table.get('race01').name === '改名', '同 id 就地覆盖而非追加');
ok(table.best('race01', 2, '') === null, '新修订没有旧成绩（编辑后旧成绩不充当新纪录）');
ok(table.submitBest('race01', 2, 50000, '').isBest, '首次成绩即最佳');
ok(!table.submitBest('race01', 2, 60000, '').isBest && table.best('race01', 2, '') === 50000, '更慢不覆盖');
ok(table.submitBest('race01', 2, 40000, '').isBest && table.best('race01', 2, '') === 40000, '更快覆盖');
ok(!table.submitBest('race01', 2, 999, '').accepted, '越界成绩不接收');
table.setRecord('race01', 2, 'p2', 45000, 'Bob');
const roomBest = table.roomBest('race01', 2, '');
ok(roomBest && roomBest.ms === 45000 && roomBest.name === 'Bob', '房间最佳排除本人记录');
const solo = new RaceTracks(null);
solo.setRecord('race01', 2, 'p2', 45000, 'Bob');
ok(solo.roomBest('race01', 2, 'p2') === null, '只有自己时不产生房间最佳');
const roundTrip = new RaceTracks(null);
roundTrip.reset(table.serialize());
ok(JSON.stringify(roundTrip.serialize()) === JSON.stringify(table.serialize()), '序列化往返一致');
const removed = new RaceTracks(null);
removed.reset(table.serialize());
ok(removed.remove('race01') && removed.size === 0 && removed.best('race01', 2, '') === null, '删除赛道连带清成绩');
ok(!removed.remove('race01'), '重复删除返回 false');
const limited = new RaceTracks(null);
for (let i = 0; i < RACE_TRACK_LIMIT; i++) {
  ok(limited.applyTrack(rawTrack({ id: 'r' + String(i).padStart(6, '0') })) !== null, '赛道上限内可追加 ' + i);
}
ok(limited.applyTrack(rawTrack({ id: 'rover01' })) === null, '超出赛道上限拒绝');
ok(limited.size === RACE_TRACK_LIMIT, '上限内数量正确');
const recordLimited = new RaceTracks(null);
for (let i = 0; i < RACE_RECORD_LIMIT; i++) recordLimited.setRecord('race01', 1, 'p' + i, 60000 + i, '');
ok(recordLimited.records.size === RACE_RECORD_LIMIT, '成绩条数上限');
ok(recordLimited.setRecord('race01', 1, 'overflow', 60000, '') === null, '超上限的新成绩拒绝');

// ── 四、计时状态机 ───────────────────────────────────────────────────
const track = makeTrack();
const run = new RaceRun(track, { now: 0, pos: { x: 0.5, y: 64, z: 0.5 } });
ok(run.state === 'armed' && run.active, '报名后处于待出发');
ok(run.checkpointTotal === 1, '检查点数 = 点位数 - 2', String(run.checkpointTotal));
let events = run.update(10, { x: 0.5, y: 64, z: 0.5 });
ok(events.length === 1 && events[0].type === 'start', '穿过起点即开始计时');
ok(run.state === 'running', '状态进入计时中');
events = run.update(1000, { x: 100, y: 64, z: 100 });
ok(events.length === 0, '乱序：直接冲到终点不算数（当前应过检查点 1）');
events = run.update(2000, { x: 100, y: 64, z: 0 });
ok(events.length === 1 && events[0].type === 'checkpoint' && events[0].index === 1, '按顺序过检查点');
ok(run.checkpointsPassed === 1 && run.isNextFinish(), '下一目标变为终点');
events = run.update(2500, { x: 100, y: 64, z: 0 });
ok(events.length === 0, '重复触碰已过的检查点无效');
events = run.update(2990, { x: 100, y: 64, z: 100 });
ok(events.length === 1 && events[0].type === 'finish' && events[0].elapsed === 2980, '终点结算用时（起点 10ms）', String(events[0].elapsed));
ok(run.state === 'finished' && !run.active, '完赛后不再计时');
ok(run.update(4000, { x: 0, y: 64, z: 0 }).length === 0, '完赛后的事件被忽略');

// 折返：过检查点后走回头路，不重复计入
const back = new RaceRun(track, { now: 0, pos: { x: 0.5, y: 64, z: 0.5 } });
back.update(10, { x: 0.5, y: 64, z: 0.5 });
back.update(20, { x: 100, y: 64, z: 0 });
const backEvents = back.update(30, { x: 0.5, y: 64, z: 0.5 });
ok(backEvents.length === 0 && back.checkpointsPassed === 1, '折返不重复计入检查点');

// 高速穿过（掉帧/滑翔）：一帧跨过 200 格仍命中检查点
const fast = new RaceRun(track, { now: 0, pos: { x: 0.5, y: 64, z: 0.5 } });
fast.update(10, { x: 0.5, y: 64, z: 0.5 });
const fastEvents = fast.update(20, { x: 200, y: 64, z: 0 });
ok(fastEvents.length === 1 && fastEvents[0].type === 'checkpoint', '一帧跨过 100 格仍命中线段穿过的检查点');

// 偏离：擦肩而过 20 格不算
const miss = new RaceRun(track, { now: 0, pos: { x: 0.5, y: 64, z: 0.5 } });
miss.update(10, { x: 0.5, y: 64, z: 0.5 });
ok(miss.update(20, { x: 100, y: 64, z: 20 }).length === 0, '偏离超过触发半径不命中');

// 取消 / 超时 / 创造模式标记
const cancelled = new RaceRun(track, { now: 0, pos: { x: 0.5, y: 64, z: 0.5 } });
cancelled.update(10, { x: 0.5, y: 64, z: 0.5 });
ok(cancelled.cancel('暂停') && cancelled.state === 'cancelled' && cancelled.reason === '暂停', '取消记录原因');
ok(!cancelled.cancel('死亡'), '重复取消无效');
ok(cancelled.update(20, { x: 100, y: 64, z: 0 }).length === 0, '取消后不再判定');
const timedOut = new RaceRun(track, { now: 0, pos: { x: 500, y: 64, z: 500 } });
const timeoutEvents = timedOut.update(RACE_ARM_TIMEOUT_MS + 1, { x: 500, y: 64, z: 500 });
ok(timeoutEvents.length === 1 && timeoutEvents[0].type === 'timeout' && timedOut.state === 'cancelled', '待出发超时自动取消');
const assisted = new RaceRun(track, { now: 0, pos: { x: 0, y: 64, z: 0 }, assisted: true });
ok(assisted.assisted === true, '创造/旁观尝试带 assisted 标记');
ok(pointSegmentDistance(0, 0, 0, -10, 0, 0, 10, 0, 0) === 0, '点到线段距离（垂足在内）');
ok(Math.abs(pointSegmentDistance(5, 0, 0, 0, 0, 0, 10, 0, 0)) < 1e-9, '点到线段距离（垂足在内为 0）');
ok(Math.abs(pointSegmentDistance(20, 0, 0, 0, 0, 0, 10, 0, 0) - 10) < 1e-9, '点到线段距离（线段外截断到端点）');
ok(formatRaceTime(0) === '0:00.000' && formatRaceTime(61234) === '1:01.234', '用时格式化', formatRaceTime(61234));
ok(RACE_TRIGGER_RADIUS > 0, '触发半径为正');
});

// ── blueprint-unit ────────────────────────────────────────────────────────
await isolated(async () => {
// tests/gameplay-systems.mjs -- Build 35 E 蓝图模型、RLE、捕获和材料需求回归
await import('../src/blocks/BlockDefs.js');
await import('../src/items/ItemDefs.js');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { Blueprints, BLUEPRINT_LIMITS, calculateBlueprintMaterials, captureBlueprint, decodeBlueprintRLE, encodeBlueprintRLE, inventoryBlockCount, isWithinCaptureReach, validateBlueprint, validateBlueprintName } = await import('../src/core/Blueprints.js');
const { Chunk } = await import('../src/core/Chunk.js');
const { assert, finish } = await import('./harness.mjs');

function blueprint(overrides = {}) {
  const palette = overrides.palette || [0, BlockRegistry.getId('stone')];
  const data = overrides.data || '0.1,1.1,0.1';
  return { id: 'blueprt1', name: '小屋', dim: 'overworld', rev: 1, byId: '', size: { x: 3, y: 1, z: 1 }, palette, data, ...overrides };
}

function fakeWorld(chunks, dimension = 'overworld') {
  let ensureCalls = 0;
  let getBlockCalls = 0;
  return {
    dimension,
    getChunk(cx, cz) { return chunks.get(cx + ',' + cz) || null; },
    ensureChunk() { ensureCalls++; throw new Error('capture must not generate chunks'); },
    getBlock() { getBlockCalls++; throw new Error('capture reads loaded Chunk data directly'); },
    counts() { return { ensureCalls, getBlockCalls }; },
  };
}

const stone = BlockRegistry.getId('stone');
const dirt = BlockRegistry.getId('dirt');
const torch = BlockRegistry.getId('torch');

{
  const palette = [0, stone, dirt];
  const voxels = Uint8Array.from([0, stone, stone, 0, dirt, 0, 0]);
  const encoded = encodeBlueprintRLE(voxels, palette);
  assert('RLE roundtrip', Buffer.from(decodeBlueprintRLE(encoded, palette, voxels.length)).equals(Buffer.from(voxels)));
  assert('RLE adjacent runs merged', encoded === '0.1,1.2,0.1,2.1,0.2');
  assert('RLE air holes preserved', decodeBlueprintRLE('1.1,0.1,1.1', [0, stone], 3).join(',') === [stone, 0, stone].join(','));
  assert('RLE empty payload rejected', decodeBlueprintRLE('', [0, stone], 1) === null);
  assert('RLE trailing comma rejected', decodeBlueprintRLE('0.1,', [0], 1) === null);
  assert('RLE adjacent duplicate token rejected', decodeBlueprintRLE('0.1,0.1', [0], 2) === null);
  assert('RLE leading zero rejected', decodeBlueprintRLE('00.1', [0], 1) === null);
  assert('RLE uppercase rejected', decodeBlueprintRLE('A.1', [0, stone], 1) === null);
  assert('RLE invalid index rejected', decodeBlueprintRLE('2.1', [0, stone], 1) === null);
  assert('RLE zero length rejected', decodeBlueprintRLE('0.0', [0], 1) === null);
  assert('RLE length overflow rejected', decodeBlueprintRLE('0.2', [0], 1) === null);
  assert('RLE incomplete volume rejected', decodeBlueprintRLE('0.1', [0], 2) === null);
  assert('RLE non-ASCII rejected', decodeBlueprintRLE('0.1雪', [0], 1) === null);
  assert('RLE 16KB compressed limit enforced', decodeBlueprintRLE('0.1'.padEnd(BLUEPRINT_LIMITS.dataBytes + 1, 'x'), [0], 1) === null);
}

{
  assert('name 24 Unicode code points accepted', validateBlueprintName('蓝'.repeat(24)));
  assert('name 25 Unicode code points rejected', !validateBlueprintName('蓝'.repeat(25)));
  assert('name whitespace only rejected', !validateBlueprintName('   '));
  assert('id six lowercase alphanumeric accepted', validateBlueprint({ ...blueprint(), id: 'abcdef' }).ok);
  assert('id uppercase rejected', !validateBlueprint({ ...blueprint(), id: 'ABCDEF' }).ok);
  assert('id five characters rejected', !validateBlueprint({ ...blueprint(), id: 'abcde' }).ok);
  assert('id punctuation rejected', !validateBlueprint({ ...blueprint(), id: 'abcde-' }).ok);
  assert('unknown dimension rejected', !validateBlueprint({ ...blueprint(), dim: 'moon' }).ok);
  assert('revision lower and upper bounds accepted', validateBlueprint({ ...blueprint(), rev: 1 }).ok && validateBlueprint({ ...blueprint(), rev: 99999 }).ok);
  assert('revision over max rejected', !validateBlueprint({ ...blueprint(), rev: 100000 }).ok);
  assert('axis limit accepted', validateBlueprint({ ...blueprint(), size: { x: 32, y: 1, z: 1 }, data: '0.w' }).ok);
  assert('axis over 32 rejected', !validateBlueprint({ ...blueprint(), size: { x: 33, y: 1, z: 1 }, data: '0.x' }).ok);
  assert('volume over 32768 rejected', !validateBlueprint({ ...blueprint(), size: { x: 32, y: 32, z: 33 }, data: '0.wk' }).ok);
  assert('palette air index zero required', !validateBlueprint({ ...blueprint(), palette: [stone, 0] }).ok);
  assert('duplicate palette id rejected', !validateBlueprint({ ...blueprint(), palette: [0, stone, stone], data: '0.1' }).ok);
  assert('noninteger palette id rejected', !validateBlueprint({ ...blueprint(), palette: [0, 1.5], data: '0.1' }).ok);
  assert('palette id greater than 255 rejected', !validateBlueprint({ ...blueprint(), palette: [0, 256], data: '0.1' }).ok);
  assert('palette over 256 rejected', !validateBlueprint({ ...blueprint(), palette: [0, ...Array.from({ length: 256 }, (_, i) => i + 1)], data: '0.1' }).ok);
}

{
  const chunk = new Chunk(0, 0);
  chunk.blocks[Chunk.index(1, 20, 1)] = stone;
  chunk.blocks[Chunk.index(2, 20, 1)] = dirt;
  const world = fakeWorld(new Map([['0,0', chunk]]));
  const captured = captureBlueprint(world, { x: 1, y: 20, z: 1 }, { x: 3, y: 20, z: 1 }, { id: 'capture1', name: '测试' });
  const expectedVoxels = String(stone) + ',' + String(dirt) + ',0';
  assert('capture loaded chunk direct data', captured.ok && captured.blueprint.size.x === 3);
  assert('capture air reserved and hole retained', captured.ok && captured.blueprint.palette[0] === 0 && decodeBlueprintRLE(captured.blueprint.data, captured.blueprint.palette, 3).join(',') === expectedVoxels);
  assert('capture never calls ensureChunk or getBlock', world.counts().ensureCalls === 0 && world.counts().getBlockCalls === 0);
  const missing = fakeWorld(new Map());
  const rejected = captureBlueprint(missing, { x: 0, y: 20, z: 0 }, { x: 0, y: 20, z: 0 }, { id: 'missed1', name: '未加载' });
  assert('capture unloaded chunk rejected', !rejected.ok && rejected.reason === 'unloaded');
  assert('capture unloaded failure no generation', missing.counts().ensureCalls === 0);
  assert('capture oversized selection rejected', captureBlueprint(world, { x: 0, y: 20, z: 0 }, { x: 32, y: 20, z: 0 }, { id: 'over32', name: '超限' }).reason === 'size');
}

{
  // 规格：两次点选各自距玩家 ≤ 32 格（逐次点选判定）
  const origin = { x: 0.5, y: 64.5, z: 0.5 };
  assert('capture reach limit is 32', BLUEPRINT_LIMITS.reach === 32);
  assert('capture reach accepts exactly 32 blocks', isWithinCaptureReach({ x: 32.5, y: 64.5, z: 0.5 }, origin));
  assert('capture reach rejects 33 blocks', !isWithinCaptureReach({ x: 33.5, y: 64.5, z: 0.5 }, origin));
  assert('capture reach is 3D euclidean', !isWithinCaptureReach({ x: 24.5, y: 88.5, z: 0.5 }, origin) && isWithinCaptureReach({ x: 0.5, y: 96.5, z: 0.5 }, origin));
  assert('capture reach rejects missing or non-finite input', !isWithinCaptureReach(null, origin) && !isWithinCaptureReach({ x: Number.NaN, y: 0, z: 0 }, origin));
}

{
  const sample = blueprint({ size: { x: 3, y: 1, z: 1 }, palette: [0, stone, dirt], data: '1.2,2.1' });
  const inventory = { slots: [{ name: 'stone', count: 1 }, { name: 'dirt', count: 1 }, { name: 'redstone_torch_item', count: 3 }], armor: [{ name: 'stone', count: 64 }] };
  const materials = calculateBlueprintMaterials(sample, inventory);
  assert('materials count non-air blocks only', materials.ok && materials.materials.reduce((n, entry) => n + entry.needed, 0) === 3);
  assert('materials inventory quantities subtracted', materials.ok && materials.materials.find((entry) => entry.name === 'stone').owned === 1 && materials.materials.find((entry) => entry.name === 'stone').missing === 1);
  assert('materials excludes armor slots', inventoryBlockCount(inventory, 'stone') === 1);
  assert('materials matches alias items', inventoryBlockCount({ slots: [{ name: 'redstone_torch_item', count: 2 }] }, 'redstone_torch') === 2);
  const torchBlueprint = blueprint({ size: { x: 1, y: 1, z: 1 }, palette: [0, torch], data: '1.1' });
  assert('materials matches item and block names', calculateBlueprintMaterials(torchBlueprint, { slots: [{ name: 'torch', count: 1 }] }).materials[0].missing === 0);
}

{
  const personal = new Blueprints();
  const first = blueprint();
  assert('collections create personal blueprint', personal.createPersonal(first));
  assert('collections serialize personal separately', personal.serializePersonal().length === 1 && personal.shared.length === 0);
  assert('revision edits increment', personal.editPersonal(first.id, { name: '新屋' }) && personal.personal[0].rev === 2);
  assert('revision edit keeps personal byId empty', personal.personal[0].byId === '');
  assert('collections reject server-owned personal entry', !personal.createPersonal({ ...first, id: 'other01', byId: '7' }));
  const shared = { ...first, id: 'shared1', byId: '42', rev: 1 };
  assert('collections shared definitions remain separate', personal.applyShared(shared) && personal.personal.length === 1 && personal.shared.length === 1);
  assert('collections personal delete preserves shared definitions', personal.applyShared({ ...shared, id: first.id }) && personal.removePersonal(first.id) && personal.shared.some((entry) => entry.id === first.id));
  assert('collections stale room revision ignored', !personal.applyShared({ ...shared, rev: 0 }));
  assert('collections remove shared independently', personal.removeShared(shared.id) && personal.shared.every((entry) => entry.id !== shared.id));
  const capped = new Blueprints();
  capped.personal = Array.from({ length: BLUEPRINT_LIMITS.roomCount }, (_, i) => blueprint({ id: 'blue' + String(i).padStart(3, '0') }));
  assert('collections per-set limit enforced', !capped.createPersonal(blueprint({ id: 'lastone' })));
}

console.log('Focused blueprint-unit assertions complete.');
});

// ── ruin-unit ────────────────────────────────────────────────────────
await isolated(async () => {
// tests/gameplay-systems.mjs -- D 可动手解开的遗迹（阶段 1）：机关推导 / 判定 / 状态机 / 结构接缝回归（纯 node）
// 覆盖：注册与盐唯一 / 键与清洗 / 推导确定性 / 几何与判定对齐 / 完整解法 / 半解 / 乱序干扰 /
//       关键件挖毁 / 轮询节流 / 序列化回落 / 解封写入与采样器 / 真实生成器接入与维度过滤
const { default: fs } = await import('node:fs');
await import('../src/blocks/BlockDefs.js');
await import('../src/world/structures/catalog.js');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { RUIN_KINDS, RUIN_KIND_DIM, RUIN_RULE, RUIN_LIMIT, RUIN_POLL_MS, RUIN_NAME_MAX, RUIN_STATE_LOCKED, RUIN_STATE_SOLVED, RACK_MATERIALS, ruinKey, isValidRuinKey, parseRuinKey, cleanRuinName, cleanRuinState, ruinKindForDim, ruinPuzzle, evaluateRuin, applyUnlock, makeWorldSample, Ruins, SLUICE_LAYOUT, EMBER_LAYOUT, RACK_LAYOUT } = await import('../src/core/Ruins.js');
const { TIDE_SLUICE_DEF, solveSluice } = await import('../src/world/structures/tide_sluice.js');
const { EMBER_CIRCUIT_DEF, solveCircuit } = await import('../src/world/structures/ember_circuit.js');
const { FRAME_RACK_DEF, solveRack } = await import('../src/world/structures/frame_rack.js');
const { TerrainGenerator } = await import('../src/world/terrain.js');
const { NetherGenerator } = await import('../src/world/dimensions/nether.js');
const { AetherGenerator } = await import('../src/world/dimensions/aether.js');
const { ok, finish, configure } = await import('./harness.mjs');


const SEED = 20250903;
const id = (name) => BlockRegistry.getId(name);
const AX = 1008, AY = 70, AZ = -2032;   // 任意锚点（纯函数不依赖世界）

function makeRng(seed) {
  let r = seed >>> 0;
  return () => { r = (Math.imul(r, 1664525) + 1013904223) >>> 0; return r / 4294967296; };
}

// 布局数组 → 可读写"假世界"（后写覆盖先写 = 结构最终状态；未写过的格 = 空气 0）
function makeWorld(blocks) {
  const map = new Map();
  for (const b of blocks) map.set(b[0] + ',' + b[1] + ',' + b[2], b[3]);
  const get = (x, y, z) => {
    const v = map.get(x + ',' + y + ',' + z);
    return v === undefined ? 0 : v;
  };
  const set = (x, y, z, v) => { map.set(x + ',' + y + ',' + z, v); };
  return { map, get, set, sample: () => (x, y, z) => get(x, y, z) };
}

const KINDS = [
  {
    kind: 'tide_sluice', dim: 'overworld', def: TIDE_SLUICE_DEF, solve: solveSluice,
    solveCell: (P, world) => {
      // 挖开两处泥塞 → 水沿暗渠流进沉沙池：泥塞位变成流动水，标线列漫水（判据只看"是水"）
      for (const p of P.plugs) world.set(p.x, p.y, p.z, id('water_flow_1'));
      P.cells.forEach((c, i) => world.set(c.x, c.y, c.z, id('water_flow_' + (5 + (i % 2)))));
    },
    halfCell: (P, world) => {
      for (const p of P.plugs) world.set(p.x, p.y, p.z, id('water_flow_1'));
      world.set(P.cells[0].x, P.cells[0].y, P.cells[0].z, id('water'));
    },
  },
  {
    kind: 'ember_circuit', dim: 'nether', def: EMBER_CIRCUIT_DEF, solve: solveCircuit,
    solveCell: (P, world) => {
      for (const g of P.gaps) world.set(g.x, g.y, g.z, id('redstone_wire'));
      for (const c of P.cells) world.set(c.x, c.y, c.z, id('redstone_lamp_lit'));
    },
    halfCell: (P, world) => {
      for (let i = 0; i < 2; i++) world.set(P.cells[i].x, P.cells[i].y, P.cells[i].z, id('redstone_lamp_lit'));
    },
  },
  {
    kind: 'frame_rack', dim: 'aether', def: FRAME_RACK_DEF, solve: solveRack,
    solveCell: (P, world) => {
      for (const s of P.slots) world.set(s.x, s.y, s.z, s.id);
    },
    halfCell: (P, world) => {
      world.set(P.slots[0].x, P.slots[0].y, P.slots[0].z, P.slots[0].id);
    },
  },
];

// ── 一、注册、密度参数与盐唯一 ─────────────────────────────────────────
const catalogSrc = fs.readFileSync(new URL('../src/world/structures/catalog.js', import.meta.url), 'utf8');
for (const k of KINDS) {
  ok(catalogSrc.includes("registerStructureType('" + k.kind + "', "), 'catalog 末尾注册 ' + k.kind);
  ok(k.def.dims.length === 1 && k.def.dims[0] === k.dim, k.kind + ' 只在自己维度参与 (' + k.def.dims.join(',') + ')');
  ok(RUIN_KIND_DIM[k.kind] === k.dim, k.kind + ' 的 RUIN_KIND_DIM 与 def.dims 一致');
  ok(RUIN_RULE[k.kind] === ({ tide_sluice: 'water_line', ember_circuit: 'lamps', frame_rack: 'slots' })[k.kind], k.kind + ' 判定规则名登记');
  ok(Number.isInteger(k.def.cell) && k.def.cell >= 12, k.kind + ' cell 合理');
  ok(Number.isInteger(k.def.attempts) && k.def.attempts >= 1, k.kind + ' attempts 合理');
  ok(k.def.chance > 0 && k.def.chance <= 1, k.kind + ' chance 在 (0,1]');
  ok(k.def.radius >= 12 && k.def.radius <= 32, k.kind + ' radius 覆盖占地');
  ok(typeof k.def.place === 'function' && typeof k.def.solve === 'function', k.kind + ' place/solve 齐备');
}
ok(RUIN_KINDS.length === 3 && new Set(RUIN_KINDS).size === 3, '三种机关类型登记且互不重复');
ok(ruinKindForDim('overworld') === 'tide_sluice' && ruinKindForDim('nether') === 'ember_circuit'
  && ruinKindForDim('aether') === 'frame_rack', '维度 → 机关类型映射');
ok(ruinKindForDim('end') === null && ruinKindForDim('nope') === null, '末地/未知维度没有机关房');

// 盐唯一：扫描全部结构文件（salt: N 与 tide_barrow 的 const SALT = N）
{
  const dir = new URL('../src/world/structures/', import.meta.url);
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.js'));
  const counts = new Map();
  for (const f of files) {
    const src = fs.readFileSync(new URL(f, dir), 'utf8');
    for (const m of src.matchAll(/salt:\s*(\d+)/g)) {
      const v = Number(m[1]);
      counts.set(v, (counts.get(v) || 0) + 1);
    }
    for (const m of src.matchAll(/const SALT = (\d+)/g)) {
      const v = Number(m[1]);
      counts.set(v, (counts.get(v) || 0) + 1);
    }
  }
  for (const k of KINDS) {
    ok(counts.get(k.def.salt) === 1, k.kind + ' 的 salt ' + k.def.salt + ' 全局唯一');
  }
  const salts = [...counts.keys()];
  ok(salts.length === counts.size, '全部结构 salt 无重复（' + salts.length + ' 个）');
}

// ── 二、键与清洗 ───────────────────────────────────────────────────────
ok(ruinKey('overworld', 'tide_sluice', 1008, -2032) === 'overworld|tide_sluice|1008|-2032', '键格式 维度|类型|ax|az');
ok(ruinKey('aether', 'frame_rack', 12.7, -0.2) === 'aether|frame_rack|12|-1', '键坐标向下取整');
ok(isValidRuinKey('nether|ember_circuit|-16|32') && isValidRuinKey('overworld|tide_sluice|0|0'), '合法键通过');
ok(!isValidRuinKey('overworld|tide_sluice|0') && !isValidRuinKey('overworld|village|0|0'), '缺段/未知类型键拒绝');
ok(!isValidRuinKey('overworld|tide_sluice|1.5|0') && !isValidRuinKey('a,b') && !isValidRuinKey(''), '非法字符键拒绝');
ok(!isValidRuinKey(1008) && !isValidRuinKey(null), '非字符串键拒绝');
const parsed = parseRuinKey('nether|ember_circuit|-16|32');
ok(parsed && parsed.dim === 'nether' && parsed.kind === 'ember_circuit' && parsed.ax === -16 && parsed.az === 32, 'parseRuinKey 还原四段');
ok(parseRuinKey('bad') === null, 'parseRuinKey 非法键返回 null');
ok(cleanRuinName('  Alice  ') === 'Alice', '归属名去空白');
ok(cleanRuinName('a\u0000b\u001fc').length === 3, '归属名去控制字符');
ok(cleanRuinName('x'.repeat(80)).length === RUIN_NAME_MAX, '归属名截断到上限');
ok(cleanRuinName(null) === '', '非字符串归属名回落空串');
ok(cleanRuinState('solved') === RUIN_STATE_SOLVED && cleanRuinState('locked') === RUIN_STATE_LOCKED, '状态清洗');
ok(cleanRuinState('SOLVED') === RUIN_STATE_LOCKED && cleanRuinState(null) === RUIN_STATE_LOCKED, '未知状态回落 locked');

// ── 三、推导确定性 ─────────────────────────────────────────────────────
for (const k of KINDS) {
  const a = ruinPuzzle(SEED, k.dim, k.kind, AX, AY, AZ);
  const b = ruinPuzzle(SEED, k.dim, k.kind, AX, AY, AZ);
  ok(a && a.key === b.key && JSON.stringify(a) === JSON.stringify(b), k.kind + ' 同 seed 同锚点两次推导逐字节一致');
  const far = ruinPuzzle(SEED, k.dim, k.kind, AX + 384, AY, AZ + 384);
  ok(far.key !== a.key, k.kind + ' 不同锚点 → 不同键');
  ok(JSON.stringify(far.cells) !== JSON.stringify(a.cells), k.kind + ' 不同锚点 → 参与格坐标不同');
  ok(ruinPuzzle(SEED, k.dim, 'unknown_kind', AX, AY, AZ) === null, '未知机关类型返回 null');
  ok(a.rule === RUIN_RULE[k.kind], k.kind + ' 推导结果带判定规则名');
  ok(a.cells.length > 0 && a.keys.length > 0 && a.unlock.length > 0, k.kind + ' 参与格/关键件/解封格齐备');
  for (const group of [a.cells, a.keys]) {
    ok(group.every((c) => Array.isArray(c.accept) && c.accept.length > 0 && c.accept.every((v) => Number.isInteger(v) && v > 0)),
      k.kind + ' 期望 id 全部解析成功（无名字打错静默成 0）');
  }
}
{
  // 不同 seed：同锚点下材料组合应当发散（构件架房是唯一由 seed 影响的机关）
  const sets = new Set();
  for (let s = 1; s <= 8; s++) {
    const p = ruinPuzzle(s, 'aether', 'frame_rack', AX, AY, AZ);
    sets.add(p.slots.map((x) => x.name).join('+'));
    ok(p.slots.every((x) => RACK_MATERIALS.indexOf(x.name) >= 0), '构件架材料取自调色板');
    ok(new Set(p.slots.map((x) => x.name)).size === p.slots.length, '三槽材料互不相同');
  }
  ok(sets.size >= 2, '不同 seed → 材料组合发散（' + sets.size + ' 种）');
}

// ── 四、几何与判定对齐（真实 solve 出的方块必须与推导定义吻合）───────────
const GEOM = {};
for (const k of KINDS) {
  const layout = k.solve(makeRng(SEED ^ 0x5f5f), AX, AY, AZ, { seed: SEED });
  const world = makeWorld(layout.blocks);
  const P = ruinPuzzle(SEED, k.dim, k.kind, AX, AY, AZ);
  GEOM[k.kind] = { world, P, layout };
  ok(layout.meta && layout.meta.kind === k.kind, k.kind + ' meta.kind 正确');
  ok(layout.meta.ruin && layout.meta.ruin.key === P.key, k.kind + ' meta.ruin.key 与推导键一致（阶段 2 定位接缝）');
  ok(layout.meta.ruin.ax === P.ax && layout.meta.ruin.ay === P.ay && layout.meta.ruin.az === P.az, k.kind + ' meta.ruin 锚点一致');
  ok(P.unlock.every((u) => world.get(u.x, u.y, u.z) !== 0), k.kind + ' 解封格出厂是实体方块（门体未开）');
  ok(P.unlock.every((u) => u.id === 0), k.kind + ' 解封写入目标是空气');
}
{
  const { world, P } = GEOM.tide_sluice;
  ok(world.get(P.keys[0].x, P.keys[0].y, P.keys[0].z) === id('water'), '潮闸房：水口是真空水源');
  ok(P.cells.every((c) => world.get(c.x, c.y, c.z) === 0), '潮闸房：标线格出厂是空的');
  ok(P.plugs.length === 2 && P.plugs.every((p) => world.get(p.x, p.y, p.z) === id('gravel')), '潮闸房：两处泥塞是砂砾（挖开即通水）');
  ok(world.get(AX + SLUICE_LAYOUT.markX, AY, AZ) === id('sea_lantern'), '潮闸房：标线列正下方是荧石标线');
}
{
  const { world, P } = GEOM.ember_circuit;
  ok(world.get(P.keys[0].x, P.keys[0].y, P.keys[0].z) === id('redstone_torch'), '烬火回路房：中央红石火把在场');
  ok(P.wires.length === 4 && P.wires.every((w) => world.get(w.x, w.y, w.z) === id('redstone_wire')), '烬火回路房：四条支路各保留一格导线');
  ok(P.gaps.length === 4 && P.gaps.every((g) => world.get(g.x, g.y, g.z) === 0), '烬火回路房：四条支路各留一处断线（空气）');
  ok(P.cells.every((c) => world.get(c.x, c.y, c.z) === id('redstone_lamp')), '烬火回路房：四盏灯出厂未点亮');
}
{
  const { world, P } = GEOM.frame_rack;
  ok(P.slots.every((s) => world.get(s.x, s.y, s.z) === 0), '构件架房：三槽出厂是空的');
  ok(P.keys.every((k) => world.get(k.x, k.y, k.z) === k.accept[0]), '构件架房：每槽托架镶边 = 该槽所需材料');
  ok(P.rack.every((r) => world.get(r.x, AY + 1, r.z) === r.id && world.get(r.x, AY + 2, r.z) === r.id), '构件架房：料架备 2 块同材料');
  ok(RACK_LAYOUT.slotXs.every((dx, i) => i === 0 || dx - RACK_LAYOUT.slotXs[i - 1] >= 3), '构件架槽距 ≥3（镶边不互相覆盖）');
}

// ── 五、完整解法 → solved ───────────────────────────────────────────────
for (const k of KINDS) {
  const { world, P } = GEOM[k.kind];
  k.solveCell(P, world);
  const res = evaluateRuin(P, world.sample());
  ok(res.state === RUIN_STATE_SOLVED, k.kind + ' 完整解法 → solved');
  ok(res.missing.length === 0 && res.badIndex === -1, k.kind + ' 完整解法无缺失无坏件');
}

// ── 六、半解 → locked 且 missing 非空 ──────────────────────────────────
for (const k of KINDS) {
  const { world, P } = GEOM[k.kind];
  const fresh = makeWorld(k.solve(makeRng(SEED ^ 0x5f5f), AX, AY, AZ, { seed: SEED }).blocks);
  k.halfCell(P, fresh);
  const res = evaluateRuin(P, fresh.sample());
  ok(res.state === RUIN_STATE_LOCKED, k.kind + ' 半解 → locked');
  ok(res.missing.length > 0 && res.missing.length < P.cells.length, k.kind + ' 半解 missing 非空且未满', String(res.missing.length));
  ok(res.badIndex === -1, k.kind + ' 半解不报缺件');
  ok(res.missing.every((m) => typeof m.label === 'string' && m.need), k.kind + ' missing 项带可读提示字段');
}

// ── 七、乱序/干扰不误判 ────────────────────────────────────────────────
{
  // 潮闸房：标线格换成岩浆（有水但不是水）→ 不判定解开
  const { P } = GEOM.tide_sluice;
  const w = makeWorld(GEOM.tide_sluice.layout.blocks);
  for (const c of P.cells) w.set(c.x, c.y, c.z, id('lava'));
  const res = evaluateRuin(P, w.sample());
  ok(res.state === RUIN_STATE_LOCKED, '潮闸房：标线格是岩浆 → 不算水位达标');
  // 干扰：房间里到处放水但标线格仍是空气 → 仍 locked
  const w2 = makeWorld(GEOM.tide_sluice.layout.blocks);
  for (const c of P.cells) w2.set(c.x, c.y, c.z, 0);
  w2.set(P.cells[0].x + 4, P.cells[0].y, P.cells[0].z + 4, id('water_flow_3'));
  ok(evaluateRuin(P, w2.sample()).state === RUIN_STATE_LOCKED, '潮闸房：旁处有水但不达标线 → locked');
}
{
  // 烬火回路房：只点亮三盏 → locked；把漏掉的第三盏灯挖成空气 → 仍 locked 且计入缺件
  const { P } = GEOM.ember_circuit;
  const w = makeWorld(GEOM.ember_circuit.layout.blocks);
  for (let i = 0; i < 3; i++) w.set(P.cells[i].x, P.cells[i].y, P.cells[i].z, id('redstone_lamp_lit'));
  const res = evaluateRuin(P, w.sample());
  ok(res.state === RUIN_STATE_LOCKED && res.missing.length === 1, '烬火回路房：三灯亮一灯暗 → locked（缺 1）');
  ok(res.missing[0].index === 3, '烬火回路房：missing 指向未亮的第 4 盏');
  const w2 = makeWorld(GEOM.ember_circuit.layout.blocks);
  for (let i = 0; i < 3; i++) w2.set(P.cells[i].x, P.cells[i].y, P.cells[i].z, id('redstone_lamp_lit'));
  w2.set(P.cells[3].x, P.cells[3].y, P.cells[3].z, 0);
  const res2 = evaluateRuin(P, w2.sample());
  ok(res2.state === RUIN_STATE_LOCKED && res2.badIndex === 4, '烬火回路房：灯被挖走 → badIndex 指向该灯');
}
{
  // 构件架房：把槽 1 的材料放进槽 2（乱序/错料）→ 两槽都算未满足
  const { P } = GEOM.frame_rack;
  const w = makeWorld(GEOM.frame_rack.layout.blocks);
  w.set(P.slots[1].x, P.slots[1].y, P.slots[1].z, P.slots[0].id);
  w.set(P.slots[2].x, P.slots[2].y, P.slots[2].z, P.slots[2].id);
  const res = evaluateRuin(P, w.sample());
  ok(res.state === RUIN_STATE_LOCKED, '构件架房：错料放进槽位 → locked');
  ok(res.missing.length === 2 && res.missing[0].index === 0 && res.missing[1].index === 1, '构件架房：错料使本槽与目标槽同时缺料');
  ok(res.missing[1].needName === P.slots[1].name, '构件架房：缺料提示带所需材料名');
}

// ── 八、关键件被挖毁 → badIndex ────────────────────────────────────────
for (const k of KINDS) {
  const { P } = GEOM[k.kind];
  const w = makeWorld(k.solve(makeRng(SEED ^ 0x5f5f), AX, AY, AZ, { seed: SEED }).blocks);
  k.solveCell(P, w);
  // 全解状态下挖掉关键件 0 → 只能报缺件（不能算解开）
  w.set(P.keys[0].x, P.keys[0].y, P.keys[0].z, 0);
  const res = evaluateRuin(P, w.sample());
  ok(res.state === RUIN_STATE_LOCKED && res.badIndex === 0, k.kind + ' 关键件被挖 → locked + badIndex=0');
  // 未加载区块（-1）同样视为缺件，绝不默认满足
  const unknown = evaluateRuin(P, () => -1);
  ok(unknown.state === RUIN_STATE_LOCKED && unknown.badIndex === 0 && unknown.missing.length === P.cells.length,
    k.kind + ' 未加载区块一律判未满足');
  const bad = evaluateRuin(P, null);
  ok(bad.state === RUIN_STATE_LOCKED && bad.missing.length === 0 && bad.badIndex === -1, k.kind + ' 无 sample 时安全回落');
}

// ── 九、轮询节流与状态机 ───────────────────────────────────────────────
{
  const { P } = GEOM.tide_sluice;
  const ruins = new Ruins(null);
  ruins.track(P);
  let calls = 0;
  const counting = (x, y, z) => { calls++; return 0; };
  const r1 = ruins.poll(0, counting);
  ok(r1.sampled === true && calls > 0, '首次 poll 采样');
  const after1 = calls;
  const r2 = ruins.poll(RUIN_POLL_MS - 1, counting);
  ok(r2.sampled === false && calls === after1, 'POLL_MS 内不重复采样（一次 sample 都不调）');
  const r3 = ruins.poll(RUIN_POLL_MS, counting);
  ok(r3.sampled === true && calls > after1, '满 POLL_MS 后恢复采样');
  ok(RUIN_POLL_MS === 250, '轮询节拍常量 = 0.25 秒');
  // 解开的机关：poll 报告一次 solved，随后移出待判定集，不再重复上报
  const solvedWorld = makeWorld(GEOM.tide_sluice.layout.blocks);
  KINDS[0].solveCell(P, solvedWorld);
  const r4 = ruins.poll(RUIN_POLL_MS * 2, solvedWorld.sample());
  ok(r4.solved.length === 1 && r4.solved[0] === P.key, 'poll 报告新解开的机关');
  ok(ruins.isSolved(P.key), 'poll 后状态机记为已解开');
  ok(ruins.targetsSize() === 0, '已解开的机关移出待判定集');
  const r5 = ruins.poll(RUIN_POLL_MS * 3, solvedWorld.sample());
  ok(r5.solved.length === 0, '已解开的机关不再重复上报（一次性）');
  ok(ruins.markSolved(P.key, 'Bob') === false, 'markSolved 单向：已解开不再改写');
  ok(ruins.stateAt(P.key) === RUIN_STATE_SOLVED, '状态 locked → solved 单向保持');
  ok(ruins.poll(0, counting).sampled === true, 'reset 前的时钟回退不影响采样（nowMs < last 也采样）');
}

// ── 十、序列化与回落 ───────────────────────────────────────────────────
{
  const ruins = new Ruins(null);
  ruins.markSolved('overworld|tide_sluice|1008|-2032', 'Alice', 1234);
  ruins.markSolved('nether|ember_circuit|-16|32', 'Bob');
  const restored = new Ruins(null).reset(ruins.serialize());
  ok(restored.isSolved('overworld|tide_sluice|1008|-2032') && restored.isSolved('nether|ember_circuit|-16|32'), '序列化往返保留状态');
  ok(restored.entries()[0].byName === 'Alice' && restored.entries()[0].at === 1234, '序列化往返保留归属与时间');
  ok(new Ruins(null).reset(null).size === 0, 'null 回落空账本（旧档兼容）');
  ok(new Ruins(null).reset('oops').size === 0, '非对象回落空账本');
  const dirty = new Ruins(null).reset({
    ruins: {
      'bad-key': { state: 'solved' },
      'overworld|village|0|0': { state: 'solved' },
      'overworld|tide_sluice|1|2': { state: 'locked' },
      'overworld|tide_sluice|3|4': { state: 'solved', byName: 'Ok', at: 7 },
      'aether|frame_rack|5|6': 'solved',
    },
  });
  ok(dirty.size === 2, '坏键/未知类型/未解状态被丢弃，扁平形态保留', String(dirty.size));
  ok(dirty.isSolved('overworld|tide_sluice|3|4') && dirty.isSolved('aether|frame_rack|5|6'), '合法项保留');
  ok(dirty.stateAt('overworld|tide_sluice|1|2') === RUIN_STATE_LOCKED, 'locked 项不入账本');
  ok(new Ruins(null).markSolved('bad-key', 'x') === false, 'markSolved 拒非法键');
  const capped = new Ruins(null);
  for (let i = 0; i < RUIN_LIMIT + 5; i++) capped.markSolved('overworld|tide_sluice|' + i + '|0', '');
  ok(capped.size === RUIN_LIMIT, '账本上限生效', String(capped.size));
  ok(capped.markSolved('overworld|tide_sluice|9999|9999', '') === false, '超限后拒绝新条目');
  capped.clear();
  ok(capped.size === 0 && capped.targetsSize() === 0, 'clear 清空账本与待判定集');
}

// ── 十一、解封写入与采样器 ─────────────────────────────────────────────
{
  const { P, layout } = GEOM.frame_rack;
  const cells = new Map();
  let writes = 0;
  const fakeWorld = {
    setBlock(x, y, z, v) { cells.set(x + ',' + y + ',' + z, v); writes++; },
    getBlock(x, y, z) {
      const v = cells.get(x + ',' + y + ',' + z);
      return v === undefined ? 0 : v;
    },
    getChunk() { return {}; },
    modifiedBlocks: new Map(),
  };
  const n = applyUnlock(fakeWorld, P);
  ok(n === P.unlock.length && writes === n, 'applyUnlock 逐格写入解封列表', String(n));
  ok(P.unlock.every((u) => cells.get(u.x + ',' + u.y + ',' + u.z) === 0), '解封写入后门体为空气');
  ok(applyUnlock(null, P) === 0 && applyUnlock(fakeWorld, null) === 0, 'applyUnlock 空参安全回落');
  // 采样器：账本优先；未加载区块返回 -1（不得读成空气）
  const sample = makeWorldSample(fakeWorld);
  ok(typeof sample === 'function', 'makeWorldSample 返回可调用采样器');
  ok(sample(P.inner.x, P.inner.y, P.inner.z) === 0, '已加载区块读世界方块');
  fakeWorld.modifiedBlocks.set(P.inner.x + ',' + P.inner.y + ',' + P.inner.z, id('stone_bricks'));
  ok(sample(P.inner.x, P.inner.y, P.inner.z) === id('stone_bricks'), '账本优先于已生成方块（挖毁/改动以账本为准）');
  const unloaded = { getBlock: () => 0, getChunk: () => null, modifiedBlocks: new Map() };
  ok(makeWorldSample(unloaded)(0, 0, 0) === -1, '未加载区块返回 -1 而非空气 0');
  ok(makeWorldSample(null) === null, '缺 world 时返回 null');
  ok(layout.blocks.length > 0, '结构布局非空');
}

// ── 十二、真实生成器接入：维度过滤 + 同 seed 双端一致 ──────────────────
function findRecord(gen, name, radius) {
  for (let cx = -radius; cx <= radius; cx++) {
    for (let cz = -radius; cz <= radius; cz++) {
      const rec = gen.structureManager.ensureRecord(name, cx, cz);
      if (rec) return rec;
    }
  }
  return null;
}
function recordPuzzleMatches(k, gen, rec) {
  const P = ruinPuzzle(SEED, k.dim, k.kind, rec.ax, rec.groundY, rec.az);
  if (!P || !rec.meta || !rec.meta.ruin) return false;
  if (rec.meta.ruin.key !== P.key) return false;
  const world = makeWorld(rec.blocks);
  for (const key of P.keys) {
    const accept = key.accept;
    if (accept.indexOf(world.get(key.x, key.y, key.z)) < 0) return false;
  }
  return true;
}
{
  const gens = {
    tide_sluice: [new TerrainGenerator(SEED), 12],
    ember_circuit: [new NetherGenerator(SEED), 10],
    frame_rack: [new AetherGenerator(SEED), 10],
  };
  for (const k of KINDS) {
    const [gen, radius] = gens[k.kind];
    const rec = findRecord(gen, k.kind, radius);
    ok(!!rec, k.kind + ' 在对应维度可被生成器放置（同 seed 定位）');
    if (rec) {
      ok(rec.name === k.kind && rec.blocks.length > 0, k.kind + ' 记录自洽（名称 + 布局非空）');
      ok(rec.minX <= rec.ax && rec.maxX >= rec.ax && rec.minZ <= rec.az && rec.maxZ >= rec.az, k.kind + ' 包围盒覆盖锚点');
      ok(rec.maxX - rec.minX <= k.def.radius * 2 && rec.maxZ - rec.minZ <= k.def.radius * 2, k.kind + ' 包围盒在声明的 radius 内');
      ok(recordPuzzleMatches(k, gen, rec), k.kind + ' 记录几何与 ruinPuzzle 推导一致（阶段 2 可直接接线）');
      const rec2 = new (gen.constructor)(SEED).structureManager.ensureRecord(k.kind, Math.floor(rec.ax / 16 / k.def.cell), Math.floor(rec.az / 16 / k.def.cell));
      ok(!!rec2 && rec2.ax === rec.ax && rec2.az === rec.az && rec2.groundY === rec.groundY, k.kind + ' 同 seed 双端解出同一锚点与地面高度');
      // 维度过滤：别的维度不参与
      if (k.kind !== 'tide_sluice') ok(new TerrainGenerator(SEED).structureManager.ensureRecord(k.kind, 0, 0) === null, k.kind + ' 主世界不参与（dims 过滤）');
      if (k.kind !== 'ember_circuit') ok(new NetherGenerator(SEED).structureManager.ensureRecord(k.kind, 0, 0) === null, k.kind + ' 下界不参与（dims 过滤）');
      if (k.kind !== 'frame_rack') ok(new AetherGenerator(SEED).structureManager.ensureRecord(k.kind, 0, 0) === null, k.kind + ' 天域不参与（dims 过滤）');
    }
  }
}
});

// ── ruin-reward ────────────────────────────────────────────────────────
await isolated(async () => {
// tests/gameplay-systems.mjs -- B35 D 阶段 2：遗迹奖励（纪念方块/铭牌/蓝图）与领取去重回归（纯 node）
// 覆盖：纪念方块注册与三面纹理 / 蓝图体素表合法性与上限 / 奖励副本不可污染缓存 /
//       Blueprints.addPersonalUnique 去重 / Ruins 领取账本单向与往返 / 奖励链路的"只发一次"语义 /
//       动态 i18n 键（机关名与蓝图名）在 10 个语言包里齐全 / 奖励蓝图可进 E 的材料统计 /
//       解封写入的联机链路（applyUnlock 逐格走 World.setBlock → onLocalBlockChange 上报钩子）
const { readFileSync } = await import('node:fs');
await import('../src/blocks/BlockDefs.js');
await import('../src/items/ItemDefs.js');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { RUIN_KINDS, RUIN_KIND_LABEL, RUIN_REWARD_BLOCK, RUIN_REWARD_PLAQUE, RUIN_REWARD_BLUEPRINT_ID, RUIN_REWARD_BLUEPRINT_NAME, RUIN_LIMIT, ruinKey, ruinReward, ruinPuzzle, applyUnlock } = await import('../src/core/Ruins.js');
const { World } = await import('../src/core/World.js');
const { posKey } = await import('../src/core/posKey.js');
const { Blueprints, validateBlueprint, decodeBlueprintRLE, calculateBlueprintMaterials } = await import('../src/core/Blueprints.js');
const { BlockSVGDefinitions } = await import('../src/blocks/BlockDefs.js');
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
const { ok, finish, configure } = await import('./harness.mjs');


const PACKS = { 'zh-TW': zhTW, en, fr, de, ja, ko, ar, ru, es, pt };

// ── 一、纪念方块与铭牌注册（末尾追加、三面纹理齐全）──────────────────────
{
  const names = [...RUIN_KINDS.map((k) => RUIN_REWARD_BLOCK[k]), RUIN_REWARD_PLAQUE];
  for (const name of names) {
    const def = BlockRegistry.getByName(name);
    ok(!!def, name + ' 已注册');
    if (!def) continue;
    ok(def.id > 0, name + ' 方块 id 非 0');
    ok(!!def.displayName && def.displayName !== name, name + ' 有中文 displayName');
    // BlockRegistry 把显式 textures 规整成 top/side/bottom 三个纹理键；三者互不相同 = 真的传了多面 textures
    ok(def.top !== def.side && def.side !== def.bottom, name + ' 三面纹理互不相同（显式 textures，非单名回落）');
    for (const face of ['top', 'side', 'bottom']) {
      ok(!!def[face] && !!BlockSVGDefinitions[def[face]], name + ' ' + face + ' 纹理有对应 SVG');
    }
  }
  // ID 追加纪律：纪念方块只能排在既存末尾（race_post 之后），不得插进中部
  const racePost = BlockRegistry.getId('race_post');
  ok(names.every((n) => BlockRegistry.getId(n) > racePost), '纪念方块全部追加在 race_post 之后（ID 零漂移）');
  // 后续 Build 仍会往末尾追加方块（如 B36 漏斗），所以这里钉住「铭牌 ID 未被插队顶替」，
  // 而不是钉「铭牌就是最后一个」——追加不是漂移，中部插入才是。
  ok(BlockRegistry.getNameById(216) === RUIN_REWARD_PLAQUE, '铭牌 ID 216 未被后续追加/插队改变', BlockRegistry.getNameById(216));
}

// ── 二、奖励蓝图：合法性、上限、可解码 ─────────────────────────────────
{
  for (const kind of RUIN_KINDS) {
    const reward = ruinReward(kind);
    ok(!!reward && !!reward.blueprint, kind + ' 奖励蓝图可生成');
    if (!reward) continue;
    const bp = reward.blueprint;
    const checked = validateBlueprint(bp);
    ok(checked.ok, kind + ' 奖励蓝图通过 validateBlueprint', checked.reason);
    if (!checked.ok) continue;
    ok(bp.id === RUIN_REWARD_BLUEPRINT_ID[kind], kind + ' 蓝图 id 由固定表决定');
    ok(bp.name === RUIN_REWARD_BLUEPRINT_NAME[kind], kind + ' 蓝图名由固定表决定');
    ok(bp.byId === '' && bp.rev === 1, kind + ' 蓝图是个人集合形态（byId 空、修订 1）');
    ok(bp.size.x <= 16 && bp.size.y <= 16 && bp.size.z <= 16, kind + ' 边长 ≤ 16', JSON.stringify(bp.size));
    const nonAir = checked.voxels.filter((id) => id !== 0).length;
    ok(nonAir <= 1024, kind + ' 实例数 ≤ 1024', String(nonAir));
    ok(bp.palette[0] === 0, kind + ' 调色板以空气 0 打头');
    ok(bp.data.length <= 16384, kind + ' RLE 串在 16KB 内', String(bp.data.length));
    const decoded = decodeBlueprintRLE(bp.data, bp.palette, checked.volume);
    ok(!!decoded && decoded.every((v, i) => v === checked.voxels[i]), kind + ' RLE 往返逐格一致');
    // 蓝图能被 E 的材料清单统计（玩家拿到就能照着建）
    const materials = calculateBlueprintMaterials(bp, { slots: [] });
    ok(materials.ok && materials.materials.length > 0, kind + ' 奖励蓝图可被材料清单统计');
    ok(materials.materials.every((m) => m.missing === m.needed), kind + ' 空背包时全部计入缺失');
    // 纪念物与铭牌是奖励的其余两项
    ok(reward.block === RUIN_REWARD_BLOCK[kind] && reward.plaque === RUIN_REWARD_PLAQUE, kind + ' 奖励三件套齐全');
  }
  ok(ruinReward('end_city') === null, '未知机关类型返回 null');
  ok(ruinReward('tide_sluice', '自定义名').blueprint.name === '自定义名', '可传入自定义蓝图名（i18n 走 t()）');
}

// ── 三、奖励对象是副本：改它不能污染缓存 ───────────────────────────────
{
  const a = ruinReward('tide_sluice');
  a.blueprint.size.x = 1;
  a.blueprint.palette.length = 0;
  const b = ruinReward('tide_sluice');
  ok(b.blueprint.size.x === 7 && b.blueprint.palette.length > 1, '奖励返回副本，缓存不被外部改写');
}

// ── 四、Blueprints.addPersonalUnique：同名/同 id 去重 ───────────────────
{
  const set = new Blueprints();
  const bp = ruinReward('ember_circuit').blueprint;
  ok(set.addPersonalUnique(bp) === true, '首次发放进个人集合');
  ok(set.personal.length === 1, '个人集合 1 张');
  ok(set.addPersonalUnique(bp) === false, '同 id 同名的重复发放被拒（重复解开不重复塞）');
  const renamed = { ...bp, name: '换个名字' };
  ok(set.addPersonalUnique(renamed) === false, '同 id 不同名仍被拒');
  const sameName = { ...bp, id: 'otherid001' };
  ok(set.addPersonalUnique(sameName) === false, '不同 id 同名也被拒（换语言后同名不同串不会重复塞）');
  ok(set.personal.length === 1, '去重后个人集合仍为 1 张');
  // 官方上限内可继续收别的机关奖励
  ok(set.addPersonalUnique(ruinReward('frame_rack').blueprint) === true, '其他机关的蓝图可继续入集');
  ok(set.personal.length === 2, '个人集合 2 张');
}

// ── 五、Ruins 领取账本：单向、上限、序列化往返与旧档回落 ─────────────────
{
  const key = ruinKey('overworld', 'tide_sluice', 1008, -2032);
  const { Ruins } = await import('../src/core/Ruins.js');
  const ruins = new Ruins(null);
  ok(ruins.isClaimed(key) === false, '未领取');
  ok(ruins.markClaimed(key, 'Alice', 1234) === true, '首次领取记账');
  ok(ruins.isClaimed(key) === true, '领取后记账成立');
  ok(ruins.markClaimed(key, 'Bob', 5678) === false, '同一处机关重复领取被拒（单向）');
  ok(ruins.claimEntry(key).byName === 'Alice' && ruins.claimEntry(key).at === 1234, '领取记录保留首个领取者与时间');
  ok(ruins.markClaimed('bad-key') === false, '非法键拒绝');
  const restored = new Ruins(null).reset(ruins.serialize());
  ok(restored.isClaimed(key), '序列化往返保留领取记录');
  ok(new Ruins(null).reset({ ruins: {} }).isClaimed(key) === false, '旧档缺 claims 字段回落为空（不崩）');
  ok(new Ruins(null).reset({ ruins: {}, claims: { 'bad-key': { byName: 'x' } } }).claims.size === 0, '非法领取键被丢弃');
  const capped = new Ruins(null);
  for (let i = 0; i < RUIN_LIMIT + 3; i++) capped.markClaimed(ruinKey('overworld', 'tide_sluice', i, 0), '', 0);
  ok(capped.claims.size === RUIN_LIMIT, '领取记录上限 ' + RUIN_LIMIT, String(capped.claims.size));
  capped.clear();
  ok(capped.claims.size === 0, 'clear 一并清空领取记录');
}

// ── 六、奖励链路「只发一次」语义（与 Game._grantRuinReward 同款门控）────
{
  const { Ruins } = await import('../src/core/Ruins.js');
  const ruins = new Ruins(null);
  const set = new Blueprints();
  let blocks = 0;
  const grant = (key) => {
    if (ruins.isClaimed(key)) return false;
    const parsed = { kind: key.split('|')[1] };
    const reward = ruinReward(parsed.kind);
    if (!reward) return false;
    ruins.markClaimed(key);
    blocks += 2; // 纪念方块 + 铭牌
    set.addPersonalUnique(reward.blueprint);
    return true;
  };
  const key = ruinKey('aether', 'frame_rack', 17, 19);
  ok(grant(key) === true, '首次领取发放纪念物与蓝图');
  ok(grant(key) === false, '重复领取不发第二次（服务器/本地账本同口径）');
  ok(grant(ruinKey('nether', 'ember_circuit', -3, 8)) === true, '不同机关可各领一次');
  ok(blocks === 4, '两次领取共 4 件纪念方块/铭牌', String(blocks));
  ok(set.personal.length === 2, '两张蓝图分别入集');
  ok(set.personal.every((bp) => validateBlueprint(bp).ok), '入集蓝图全部合法');
}

// ── 七、动态 i18n 键：机关名/蓝图名/方块 lore 在 10 包里齐全 ─────────────
{
  // 机关名、蓝图名与方块 lore 都走"动态键"路径（t(表[key]) / 方块 lore 审计），静态扫描看不见
  const dynamic = [...Object.values(RUIN_KIND_LABEL), ...Object.values(RUIN_REWARD_BLUEPRINT_NAME)];
  for (const name of [...RUIN_KINDS.map((k) => RUIN_REWARD_BLOCK[k]), RUIN_REWARD_PLAQUE]) {
    const def = BlockRegistry.getByName(name);
    if (def && Array.isArray(def.lore)) dynamic.push(...def.lore);
  }
  for (const [loc, pack] of Object.entries(PACKS)) {
    for (const key of dynamic) {
      ok(Object.prototype.hasOwnProperty.call(pack, key), '[' + loc + '] 动态键已本地化: ' + key);
    }
  }
}

// ── 八、解封写入的联机链路：applyUnlock 必须逐格走 World.setBlock ─────────
// 联机同步不靠协议字段，靠 World.setBlock 末尾的 onLocalBlockChange 钩子（NetworkManager.bindWorld
// 把它接到 sendBlock → 服务器方块账本 + 广播）。谁绕开 setBlock 直接写 chunk，门就只在本地开。
{
  const world = new World(20250903);
  const seen = [];
  world.onLocalBlockChange = (x, y, z, id) => seen.push([x, y, z, id]); // 替身：bindWorld 接的就是这个钩子
  const P = ruinPuzzle(20250903, 'overworld', 'tide_sluice', 1016, 70, -2032);
  ok(!!P && P.unlock.length === 9, '潮闸房门体 3×3 = 9 格解封', String(P && P.unlock.length));
  const writes = applyUnlock(world, P);
  ok(writes === P.unlock.length, 'applyUnlock 逐格写入', String(writes));
  ok(seen.length === writes, '每一次解封写入都触发 onLocalBlockChange（联机上报钩子）', seen.length + '/' + writes);
  ok(seen.every(([x, y, z, id]) => world.getBlock(x, y, z) === id), '写入后世界读回与写入值一致');
  ok(P.unlock.every((u) => world.modifiedBlocks.get(posKey(u.x, u.y, u.z)) === u.id), '解封格同步进入 modifiedBlocks 账本（重连回放两侧一致）');
  // 反向绊线：钩子接点与"唯一写入口"都要在源码里钉住
  const netSrc = readFileSync(new URL('../src/net/NetworkManager.js', import.meta.url), 'utf8');
  ok(/world\.onLocalBlockChange\s*=/.test(netSrc), 'NetworkManager.bindWorld 仍把 onLocalBlockChange 接到方块上报');
  const ruinSrc = readFileSync(new URL('../src/core/Ruins.js', import.meta.url), 'utf8');
  ok(!/\.chunk\.set\(|chunk\.set\(/.test(ruinSrc), 'Ruins 不直接写 chunk（唯一写入口是 world.setBlock）');
}
});

// ── hopper-unit ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 36 F-1 漏斗搬运纯算法回归（纯 node，不依赖服务器/浏览器）
// 覆盖：方块 id 钉值（服务器 id 表 vs BlockRegistry）、配置白名单、朝向出料、先出后进、
//       一堆/tick、满/空/不可堆叠/上限边界、touched 每容器一条、确定性。
const { ok, finish } = await import('./harness.mjs');
await import('../src/blocks/BlockDefs.js');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { tickHopperFlow, flowTarget, HOPPER_MAX_STACK } = await import('../src/core/HopperFlow.js');
const { HOPPER_FACING_BY_ID, CONTAINER_BLOCK_IDS, FLOW_HOPPER_LIMIT } = await import('../server/flow.js');
const { loadConfig, applyConfig } = await import('../server/config.js');

// ── 1. 方块 id 钉值：服务器 id 表必须与 BlockDefs 注册顺序一致 ──────────────────
const expectedNames = { n: 'hopper', s: 'hopper_s', e: 'hopper_e', w: 'hopper_w' };
for (const [id, facing] of HOPPER_FACING_BY_ID) {
  const def = BlockRegistry.getById(id);
  ok(!!def && def.name === expectedNames[facing],
    `漏斗 id ${id} 仍是 ${expectedNames[facing]}（实际 ${def ? def.name : 'MISSING'}）`);
  ok(!!def && def.baseBlock === 'hopper' && def.facing === facing,
    `漏斗 id ${id} 的 baseBlock/facing 一致（${def && def.baseBlock}/${def && def.facing}）`);
}
ok(HOPPER_FACING_BY_ID.size === 4, '漏斗朝向表恰好四档');
for (const id of CONTAINER_BLOCK_IDS) {
  const def = BlockRegistry.getById(id);
  // B53 R1 起容器表还含分拣漏斗家族（def.filterHopper 标记）
  const isContainer = !!def && (def.baseBlock === 'chest' || def.baseBlock === 'hopper' || def.filterHopper || def.name === 'shulker_box');
  ok(isContainer, `容器 id ${id} 仍是容器方块（${def ? def.name : 'MISSING'}）`);
}
ok(FLOW_HOPPER_LIMIT === 64, '每房间漏斗上限 64');
// ID 追加纪律：钉**漏斗家族自己的 ID**（217~220），不做「是否当前末尾」这种脆断言——
// B37 G 的 tide_plaque 合法追加在 hopper_w 之后，旧写法当场误报。新方块只能排在 hopper_w 之后，
// 而 hopper 家族 ID 必须永久不变（存档/联机账本按数字 ID 落盘）。
{
  ok(BlockRegistry.getId('hopper') === 217, '漏斗本名 ID 不变（217）', String(BlockRegistry.getId('hopper')));
  ok(BlockRegistry.getId('hopper_w') === 220, '漏斗家族末位 ID 不变（220）', String(BlockRegistry.getId('hopper_w')));
  ok(BlockRegistry.getId('ruin_plaque') === 216, '前序末尾（遗迹铭牌）ID 未被插队改变', String(BlockRegistry.getId('ruin_plaque')));
  ok(BlockRegistry.getId('tide_plaque') > 220, 'B37 新方块追加在漏斗家族之后', String(BlockRegistry.getId('tide_plaque')));
}
const hopperDef = BlockRegistry.getByName('hopper');
ok(!!hopperDef && hopperDef.facingAway === true, '漏斗是 facingAway 家族（出料口背对玩家）');
ok(!!hopperDef && hopperDef.front === 'hopper_front', '漏斗定向面纹理已注册');

// ── 2. 配置白名单：flowEnabled / flowIntervalMs 必须真正落到配置里 ─────────────
const cfg0 = loadConfig();
ok(cfg0.flowEnabled === true, '默认 flowEnabled=true');
ok(cfg0.flowIntervalMs === 200, '默认 flowIntervalMs=200');
ok(applyConfig(cfg0, { flowEnabled: false }).flowEnabled === false, 'applyConfig 接受 flowEnabled=false');
ok(applyConfig(cfg0, { flowEnabled: 'false' }).flowEnabled === true, 'flowEnabled 只认 boolean（字符串被忽略）');
ok(applyConfig(cfg0, { flowIntervalMs: 1000 }).flowIntervalMs === 1000, 'applyConfig 接受 flowIntervalMs');
ok(applyConfig(cfg0, { flowIntervalMs: 50 }).flowIntervalMs === 200, 'flowIntervalMs 低于 200 被拒（保持原值）');
ok(applyConfig(cfg0, { flowIntervalMs: 999999 }).flowIntervalMs === 200, 'flowIntervalMs 超上限被拒（保持原值）');

// ── 3. 搬运算法 ────────────────────────────────────────────────────────────
const stack = (name, count, data = null) => ({ name, count, data });
const emptySlots = () => new Array(27).fill(null);
// 容器恒为 27 槽（协议不变量）：短数组会让「空槽判定」失效，测试统一用 box() 造
const box = (...items) => {
  const a = emptySlots();
  items.forEach((s, i) => { if (s) a[i] = s; });
  return a;
};
const key = (x, y, z) => `${x},${y},${z}`;

// 造一个账本：containers = Map("x,y,z" -> 27 槽)；createAllowed 决定哪些位置允许凭空建容器
function makeIo(containers, createAllowed = null) {
  return {
    getContainer: (x, y, z) => containers.get(key(x, y, z)) || null,
    ensureContainer: (x, y, z) => {
      const k = key(x, y, z);
      const cur = containers.get(k);
      if (cur) return cur;
      if (createAllowed && !createAllowed.has(k)) return null;
      const items = emptySlots();
      containers.set(k, items);
      return items;
    },
  };
}
const get = (containers, x, y, z) => containers.get(key(x, y, z)) || null;
const contentsOf = (items) => items.filter(Boolean).map((s) => `${s.name}x${s.count}`).join(',');

// 3.1 朝向映射
ok(JSON.stringify(flowTarget(5, 70, 5, 'n')) === JSON.stringify({ x: 5, y: 70, z: 4 }), '朝向 n → z-1');
ok(JSON.stringify(flowTarget(5, 70, 5, 's')) === JSON.stringify({ x: 5, y: 70, z: 6 }), '朝向 s → z+1');
ok(JSON.stringify(flowTarget(5, 70, 5, 'e')) === JSON.stringify({ x: 6, y: 70, z: 5 }), '朝向 e → x+1');
ok(JSON.stringify(flowTarget(5, 70, 5, 'w')) === JSON.stringify({ x: 4, y: 70, z: 5 }), '朝向 w → x-1');
ok(JSON.stringify(flowTarget(5, 70, 5, 'bogus')) === JSON.stringify({ x: 5, y: 69, z: 5 }), '非法朝向退化为向下');

// 3.2 空源：不动任何东西
{
  const c = new Map();
  c.set(key(0, 0, 0), emptySlots());
  c.set(key(0, 1, 0), emptySlots());
  c.set(key(0, 0, 1), emptySlots());
  const touched = tickHopperFlow([{ x: 0, y: 0, z: 0, facing: 's' }], makeIo(c));
  ok(touched.size === 0, '空源不产生任何搬运与广播');
}

// 3.3 先出后进：第一 tick 进货，第二 tick 出货
{
  const c = new Map();
  c.set(key(0, 1, 0), box(stack('bread', 8)));
  const io = makeIo(c);
  const hoppers = [{ x: 0, y: 0, z: 0, facing: 's' }];
  let touched = tickHopperFlow(hoppers, io);
  ok(contentsOf(get(c, 0, 0, 0)) === 'breadx8', 'tick1 上方箱子 → 漏斗缓冲');
  ok(contentsOf(get(c, 0, 1, 0)) === '', 'tick1 上方箱子被搬空');
  ok(touched.has(key(0, 0, 0)) && touched.has(key(0, 1, 0)), 'tick1 touched 含漏斗与来源');
  touched = tickHopperFlow(hoppers, io);
  ok(contentsOf(get(c, 0, 0, 1)) === 'breadx8', 'tick2 漏斗缓冲 → 出料口目标箱');
  ok(contentsOf(get(c, 0, 0, 0)) === '', 'tick2 漏斗缓冲清空');
  ok(touched.has(key(0, 0, 0)) && touched.has(key(0, 0, 1)), 'tick2 touched 含漏斗与目标');
}

// 3.4 目标满：只囤不吐（不丢物品）
{
  const full = emptySlots().map(() => stack('stone', HOPPER_MAX_STACK));
  const c = new Map();
  c.set(key(0, 1, 0), box(stack('bread', 3)));
  c.set(key(0, 0, 1), full);
  const io = makeIo(c);
  const hoppers = [{ x: 0, y: 0, z: 0, facing: 's' }];
  for (let i = 0; i < 3; i++) tickHopperFlow(hoppers, io);
  ok(contentsOf(get(c, 0, 0, 0)) === 'breadx3', '目标满时物品停在漏斗缓冲（不丢）');
  ok(get(c, 0, 0, 1).filter(Boolean).length === 27, '目标箱 27 槽仍是石头未破坏');
  ok(get(c, 0, 1, 0).filter(Boolean).length === 0, '上方箱子已搬空');
}

// 3.5 堆叠上限：并入同类未满堆只补到 64
{
  const c = new Map();
  c.set(key(0, 0, 0), box(stack('bread', HOPPER_MAX_STACK)));
  c.set(key(0, 0, 1), box(stack('bread', HOPPER_MAX_STACK - 4)));
  tickHopperFlow([{ x: 0, y: 0, z: 0, facing: 's' }], makeIo(c));
  ok(contentsOf(get(c, 0, 0, 1)) === 'breadx64', '同类未满堆补满到 64');
  ok(contentsOf(get(c, 0, 0, 0)) === 'breadx60', '补满后剩余留在源容器');
}

// 3.6 带 data（潜影盒）不堆叠：进空槽而非并入同名堆
{
  const c = new Map();
  c.set(key(0, 0, 0), box(stack('shulker_box', 1, { items: [] })));
  c.set(key(0, 0, 1), box(stack('shulker_box', 5)));
  tickHopperFlow([{ x: 0, y: 0, z: 0, facing: 's' }], makeIo(c));
  const dst = get(c, 0, 0, 1);
  ok(dst[0].count === 5, '带 data 的物品不并入同名堆');
  ok(!!dst[1] && dst[1].name === 'shulker_box' && dst[1].count === 1 && !!dst[1].data, '带 data 的物品独占空槽且 data 保留');
}

// 3.7 每 tick 每漏斗只搬一堆
{
  const c = new Map();
  c.set(key(0, 1, 0), box(stack('bread', 5), null, stack('iron_ingot', 3)));
  tickHopperFlow([{ x: 0, y: 0, z: 0, facing: 's' }], makeIo(c));
  ok(contentsOf(get(c, 0, 0, 0)) === 'breadx5', '一 tick 只搬第一堆（iron 未动）');
  ok(get(c, 0, 1, 0)[2].count === 3, '第二堆原样留在上方容器');
}

// 3.8 朝向错误不搬运（出料方向没有容器 → 只囤不吐，且不凭空造容器）
{
  const c = new Map();
  c.set(key(0, 1, 0), box(stack('bread', 2)));
  const io = makeIo(c, new Set([key(0, 0, 0), key(0, 0, 1)])); // 只允许漏斗自身与 s 方向
  const hoppers = [{ x: 0, y: 0, z: 0, facing: 'e' }];
  for (let i = 0; i < 3; i++) tickHopperFlow(hoppers, io);
  ok(contentsOf(get(c, 0, 0, 0)) === 'breadx2', '朝向 e 无处可出 → 物品囤在漏斗里');
  ok(!c.has(key(1, 0, 0)), '不会凭空给不存在的目标建容器');
  ok(!c.has(key(0, 0, 1)), '错误方向的容器未被创建');
}

// 3.9 touched 每容器一条（同 tick 两条漏斗共用一个目标）
{
  const c = new Map();
  c.set(key(0, 1, 0), box(stack('bread', 1)));
  c.set(key(1, 1, 0), box(stack('iron_ingot', 1)));
  c.set(key(1, 0, 1), emptySlots()); // 两条漏斗的共用目标
  const touched = tickHopperFlow([
    { x: 0, y: 0, z: 0, facing: 's' },  // 目标 (0,0,1) → 需自建
    { x: 1, y: 0, z: 1, facing: 's' },  // 自身缓冲有货则先出
  ], makeIo(c));
  ok(touched instanceof Set, 'tickHopperFlow 返回 Set（天然按容器去重）');
  ok([...touched].length === touched.size, '同 tick 每容器最多一条键');
  ok([...touched].every((k) => c.has(k)), 'touched 里的键都是真实存在于账本的容器');
}

// 3.10 确定性：同一初始状态下重复跑得到同样结果
{
  const build = () => {
    const c = new Map();
    c.set(key(0, 1, 0), box(stack('bread', 7)));
    c.set(key(0, 0, 1), box(stack('bread', 60)));
    return c;
  };
  const a = build(), b = build();
  const t1 = tickHopperFlow([{ x: 0, y: 0, z: 0, facing: 's' }], makeIo(a));
  const t2 = tickHopperFlow([{ x: 0, y: 0, z: 0, facing: 's' }], makeIo(b));
  ok(contentsOf(get(a, 0, 0, 1)) === contentsOf(get(b, 0, 0, 1)), '两次运行目标箱内容一致');
  ok([...t1].sort().join('|') === [...t2].sort().join('|'), '两次运行 touched 一致');
}
});

// ── furnace-unit ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 36 F-2 熔炉进出料纯算法回归（纯 node，不依赖服务器/浏览器）
// 覆盖：熔炉方块 id 钉值（服务器 id 表 vs BlockRegistry/furnaceLitId）、烧炼推进语义
//       （点火扣燃料/满 10s 产出/输出满停烧/断料清进度/大步长追赶有界/进度回退）、
//       漏斗进出料路由（燃料槽优先/只取产物/一堆 tick/槽满不动）、服务器账本快照与恢复、
//       房间权威 tick 的产出与点燃态方块切换。
const { ok, finish } = await import('./harness.mjs');
await import('../src/blocks/BlockDefs.js');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { furnaceLitId } = await import('../src/core/blockShape.js');
const { SMELT_TIME } = await import('../src/core/Smelting.js');
const { tickFurnaceState, emptyFurnaceState } = await import('../src/core/FurnaceTick.js');
const { tickHopperFlow, HOPPER_MAX_STACK } = await import('../src/core/HopperFlow.js');
const { FURNACE_ID_INFO, FURNACE_LIMIT, FURNACE_SYNC_MS, isFurnaceId, furnaceInfoOf, furnaceBlockId } = await import('../server/furnace.js');
const { CONTAINER_BLOCK_IDS } = await import('../server/flow.js');
const { roomSnapshot, isRoomSnapshot } = await import('../server/store.js');
const { Room } = await import('../server/room.js');

const key = (x, y, z) => `${x},${y},${z}`;
const box = (...slots) => {
  const a = new Array(27).fill(null);
  slots.forEach((s, i) => { a[i] = s; });
  return a;
};
const stack = (name, count = 1) => ({ name, count, data: null });
const totalOf = (arr) => (Array.isArray(arr) ? arr.filter(Boolean).reduce((n, s) => n + s.count, 0) : -1);

// ── 1. 方块 id 钉值：服务器 id 表必须与 BlockDefs 注册顺序一致 ──────────────────
for (const [id, info] of FURNACE_ID_INFO) {
  const def = BlockRegistry.getById(id);
  ok(!!def && def.baseBlock === 'furnace', `熔炉 id ${id} 仍是熔炉家族（${def ? def.name : 'MISSING'}）`);
  ok(def.facing === info.facing && !!def.lit === info.lit,
    `熔炉 id ${id} 的 facing/lit 一致（${def.facing}/${def.lit} vs ${info.facing}/${info.lit}）`);
  // 服务器 id 表必须与客户端同一套派生函数同源，防止两处各自维护后漂移
  ok(furnaceLitId(info.facing, info.lit) === id, `熔炉 id ${id} 与 furnaceLitId(${info.facing},${info.lit}) 同源`);
  ok(isFurnaceId(id) && !!furnaceInfoOf(id), `furnaceInfoOf(${id}) 可查`);
  ok(furnaceBlockId(info.facing, info.lit) === id, `furnaceBlockId 反查回 ${id}`);
}
ok(FURNACE_ID_INFO.size === 8, '熔炉家族恰好 8 个 id（4 朝向 × 点燃/熄灭）');
ok(furnaceBlockId('n', false) !== furnaceBlockId('n', true), '点燃态与熄灭态是两个不同方块 id');
ok(furnaceBlockId('x', false) === 0 && furnaceInfoOf(0) === null, '非法朝向/未知 id 一律回落 0/null');
ok(FURNACE_LIMIT === 256, '每房间熔炉账本上限 256');
ok(FURNACE_SYNC_MS === 500, '烧炼进度同步节拍 500ms');
// F-1 的 27 槽容器表不能混进熔炉：两条路径（container_set 与 furnace_set）必须各管各的
for (const [id, info] of FURNACE_ID_INFO) {
  ok(!CONTAINER_BLOCK_IDS.has(id), `熔炉 id ${id}（${info.facing}/${info.lit}）不在 27 槽容器表里`);
}

// ── 2. 烧炼推进语义 ────────────────────────────────────────────────────────
const mkSt = (patch = {}) => Object.assign(emptyFurnaceState(), patch);

// 2.1 没有燃料不推进
{
  const st = mkSt({ input: stack('iron_ore', 1) });
  const r = tickFurnaceState(st, 5);
  ok(st.cookTime === 0 && st.burnTime === 0, '无燃料：不点火也不推进进度');
  ok(r.slotsChanged === false && r.litChanged === false, '无燃料：两项变化标志都为 false');
}

// 2.2 点火即扣 1 个燃料，点燃态翻转
{
  const st = mkSt({ input: stack('iron_ore', 1), fuel: stack('coal', 2) });
  const r = tickFurnaceState(st, 0.1);
  ok(st.burnTime > 0 && st.burnMax === 80, '点火：coal 燃烧 80 秒，burnTime/burnMax 就位');
  ok(st.fuel.count === 1, '点火：燃料立刻扣 1 个（2 → 1）');
  ok(r.litChanged === true && r.slotsChanged === true, '点火：litChanged 与 slotsChanged 都置位');
}

// 2.3 满 SMELT_TIME 产出 1 个，输入耗尽清进度
{
  const st = mkSt({ input: stack('iron_ore', 1), fuel: stack('coal', 1) });
  tickFurnaceState(st, 0.05);              // 点火
  tickFurnaceState(st, SMELT_TIME - 0.05); // 补满一个烧炼周期
  ok(!!st.output && st.output.name === 'iron_ingot' && st.output.count === 1, '满 10s 产出 1 个铁锭');
  ok(st.input === null, '输入耗尽后槽位清空');
  ok(st.cookTime === 0, '断料清进度（不残留 cookTime）');
}

// 2.4 输出槽同类满 64 → 停止烧炼，进度回退
{
  const st = mkSt({ input: stack('iron_ore', 64), fuel: stack('coal', 1), output: stack('iron_ingot', 64), cookTime: 4 });
  tickFurnaceState(st, 1);
  ok(st.output.count === 64 && st.cookTime < 4, '输出槽满：不再产出且进度回退');
  ok(st.input.count === 64, '输出槽满：输入一个也不消耗');
}

// 2.5 不可烧物品：有火也不推进
{
  const st = mkSt({ input: stack('bread', 3), fuel: stack('coal', 1) });
  tickFurnaceState(st, 8);
  ok(st.cookTime === 0 && st.output === null, '非可烧物品不产生任何产物');
}

// 2.6 大步长追赶有界：一次 tick 最多产出一堆（guard 64），原料按量精确消耗
{
  const st = mkSt({ input: stack('iron_ore', 64), fuel: stack('coal_block', 1) });
  tickFurnaceState(st, 0.05);   // 点火（coal_block 800s）
  tickFurnaceState(st, 700);    // 单帧 700 秒：仍在燃烧窗口内，理论可烧 70 个
  ok(st.output && st.output.count === 64, '单帧最多产出 64 个（一堆 = 追赶上限）');
  ok(st.input === null, '原料按产出量精确消耗干净（不留残料）');
  ok(st.burnTime > 0, '大步长追赶后燃烧计时仍单调（不因追赶反复重置）');
  ok(st.cookTime === 0, '断料后进度归零');
}

// 2.7 半程分两次推进与一次推进等价（帧率无关）
{
  const a = mkSt({ input: stack('iron_ore', 1), fuel: stack('coal', 1) });
  const b = mkSt({ input: stack('iron_ore', 1), fuel: stack('coal', 1) });
  tickFurnaceState(a, 0.05); tickFurnaceState(a, SMELT_TIME);
  tickFurnaceState(b, 0.05); tickFurnaceState(b, SMELT_TIME / 2); tickFurnaceState(b, SMELT_TIME / 2);
  ok(a.output.count === b.output.count && a.cookTime === b.cookTime, '分两次推进与一次推进产出等价（帧率无关）');
}

// 2.8 dt<=0 与脏状态不抛
{
  const st = mkSt();
  const r0 = tickFurnaceState(st, 0);
  ok(r0.slotsChanged === false && r0.litChanged === false, 'dt=0 不产生任何变化');
  ok(tickFurnaceState(null, 1).slotsChanged === false, '空状态不抛且返回空变化');
}

// ── 3. 漏斗 ↔ 熔炉进出料路由 ────────────────────────────────────────────────
function makeIo(containers, furnaces) {
  const changed = [];
  return {
    changed,
    io: {
      getContainer: (x, y, z) => containers.get(key(x, y, z)) || null,
      ensureContainer: (x, y, z) => {
        const k = key(x, y, z);
        let c = containers.get(k);
        if (!c) { c = new Array(27).fill(null); containers.set(k, c); }
        return c;
      },
      getFurnace: (x, y, z) => furnaces.get(key(x, y, z)) || null,
      ensureFurnace: (x, y, z) => {
        const k = key(x, y, z);
        let f = furnaces.get(k);
        if (!f) { f = emptyFurnaceState(); furnaces.set(k, f); }
        return f;
      },
      onFurnaceChanged: (x, y, z) => changed.push(key(x, y, z)),
    },
  };
}

// 3.1 出料口正对熔炉：燃料先进燃料槽
{
  const containers = new Map([[key(0, 0, 0), box(stack('coal', 5))]]);
  const furnaces = new Map([[key(1, 0, 0), emptyFurnaceState()]]);
  const { io, changed } = makeIo(containers, furnaces);
  const touched = tickHopperFlow([{ x: 0, y: 0, z: 0, facing: 'e' }], io);
  const f = furnaces.get(key(1, 0, 0));
  ok(!!f.fuel && f.fuel.name === 'coal' && f.fuel.count === 5, '燃料物品进燃料槽');
  ok(f.input === null, '燃料物品不进输入槽');
  ok(changed.join('|') === key(1, 0, 0), '熔炉变更回调带出被改写的熔炉坐标');
  ok(touched.has(key(0, 0, 0)) && !touched.has(key(1, 0, 0)), '漏斗自身进 touched，熔炉不进容器 touched');
}

// 3.2 可烧物品进输入槽
{
  const containers = new Map([[key(0, 0, 0), box(stack('iron_ore', 3))]]);
  const furnaces = new Map([[key(0, 0, 1), emptyFurnaceState()]]);
  const { io } = makeIo(containers, furnaces);
  tickHopperFlow([{ x: 0, y: 0, z: 0, facing: 's' }], io);
  const f = furnaces.get(key(0, 0, 1));
  ok(!!f.input && f.input.name === 'iron_ore' && f.input.count === 3, '可烧物品进输入槽');
  ok(f.fuel === null, '可烧物品不进燃料槽');
}

// 3.3 既是燃料又可烧（原木）：燃料槽优先；燃料槽满了才退到输入槽
{
  const c1 = new Map([[key(0, 0, 0), box(stack('oak_log', 2))]]);
  const f1 = new Map([[key(1, 0, 0), emptyFurnaceState()]]);
  const io1 = makeIo(c1, f1).io;
  tickHopperFlow([{ x: 0, y: 0, z: 0, facing: 'e' }], io1);
  ok(f1.get(key(1, 0, 0)).fuel && f1.get(key(1, 0, 0)).fuel.name === 'oak_log', '双料物品优先进燃料槽');

  const c2 = new Map([[key(0, 0, 0), box(stack('oak_log', 2))]]);
  const f2 = new Map([[key(1, 0, 0), Object.assign(emptyFurnaceState(), { fuel: stack('coal', 64) })]]);
  const io2 = makeIo(c2, f2).io;
  tickHopperFlow([{ x: 0, y: 0, z: 0, facing: 'e' }], io2);
  ok(!!f2.get(key(1, 0, 0)).input && f2.get(key(1, 0, 0)).input.name === 'oak_log', '燃料槽满时双料物品退到输入槽');
}

// 3.4 熔炉在漏斗正上方：只取输出槽
{
  const containers = new Map([[key(0, 1, 0), new Array(27).fill(null)]]);
  const furnaces = new Map([[key(0, 2, 0), Object.assign(emptyFurnaceState(), {
    input: stack('iron_ore', 9), fuel: stack('coal', 9), output: stack('iron_ingot', 4),
  })]]);
  const { io, changed } = makeIo(containers, furnaces);
  tickHopperFlow([{ x: 0, y: 1, z: 0, facing: 's' }], io);
  const self = containers.get(key(0, 1, 0));
  const f = furnaces.get(key(0, 2, 0));
  ok(totalOf(self) === 4, '漏斗从熔炉只取到产物 4 个');
  ok(self.some((s) => s && s.name === 'iron_ingot'), '取到的确实是产物');
  ok(f.output === null, '产物槽被取空');
  ok(f.input.count === 9 && f.fuel.count === 9, '输入/燃料槽一个也不外流');
  ok(changed.join('|') === key(0, 2, 0), '取产物同样触发熔炉变更回调');
}

// 3.5 输出槽为空：什么也不发生
{
  const containers = new Map([[key(0, 1, 0), new Array(27).fill(null)]]);
  const furnaces = new Map([[key(0, 2, 0), emptyFurnaceState()]]);
  const { io, changed } = makeIo(containers, furnaces);
  const touched = tickHopperFlow([{ x: 0, y: 1, z: 0, facing: 's' }], io);
  ok(totalOf(containers.get(key(0, 1, 0))) === 0, '产物槽空：漏斗保持空');
  ok(changed.length === 0 && touched.size === 0, '产物槽空：无变更回调、无 touched');
}

// 3.6 每 tick 只搬一堆（受目标槽剩余空间限制）
{
  const containers = new Map([[key(0, 0, 0), box(stack('coal', 64))]]);
  const furnaces = new Map([[key(1, 0, 0), Object.assign(emptyFurnaceState(), { fuel: stack('coal', 60) })]]);
  const { io } = makeIo(containers, furnaces);
  tickHopperFlow([{ x: 0, y: 0, z: 0, facing: 'e' }], io);
  ok(furnaces.get(key(1, 0, 0)).fuel.count === HOPPER_MAX_STACK, '目标槽补满 64');
  ok(containers.get(key(0, 0, 0))[0].count === 60, '只搬 4 个（一堆 = 目标剩余空间）');
}

// 3.7 燃料槽满且物品不可烧：一动不动
{
  const containers = new Map([[key(0, 0, 0), box(stack('coal', 5))]]);
  const furnaces = new Map([[key(1, 0, 0), Object.assign(emptyFurnaceState(), { fuel: stack('coal', 64) })]]);
  const { io, changed } = makeIo(containers, furnaces);
  tickHopperFlow([{ x: 0, y: 0, z: 0, facing: 'e' }], io);
  ok(containers.get(key(0, 0, 0))[0].count === 5, '燃料槽满：燃料原封不动');
  ok(changed.length === 0, '没搬动就不发熔炉变更回调');
}

// ── 4. 服务器账本：快照 / 恢复 / 权威 tick ──────────────────────────────────
const FURNACE_N = furnaceBlockId('n', false);
const FURNACE_N_LIT = furnaceBlockId('n', true);

// 4.1 roomSnapshot 带上熔炉账本
{
  const room = new Room('t-snap', null, {});
  room.seed = 4321; // isRoomSnapshot 要求 seed 是整数（未开房的房间 seed=null）
  room.dimensionBlocks.set('overworld', new Map([['0,0,0', FURNACE_N]]));
  room.dimensionFurnaces.set('overworld', new Map([['0,0,0', Object.assign(emptyFurnaceState(), { input: stack('iron_ore', 2) })]]));
  const snap = roomSnapshot(room);
  ok(Array.isArray(snap.dimensionFurnaces.overworld) && snap.dimensionFurnaces.overworld.length === 1, '快照含 dimensionFurnaces');
  ok(snap.dimensionFurnaces.overworld[0][1].input.name === 'iron_ore', '快照保留了熔炉内容物');
  ok(isRoomSnapshot(snap), 'isRoomSnapshot 接受带熔炉账本的快照');
  ok(!isRoomSnapshot({ ...snap, dimensionFurnaces: [] }), 'isRoomSnapshot 拒绝数组形式的熔炉账本');
  ok(!isRoomSnapshot({ ...snap, dimensionFurnaces: { overworld: 'x' } }), 'isRoomSnapshot 拒绝非数组的维度条目');
}

// 4.2 旧快照（无 dimensionFurnaces）恢复为空表，不抛
{
  const room = new Room('t-old', null, {});
  room.restore({ name: 't-old', seed: 1, dimensionBlocks: { overworld: [] } });
  ok(room.dimensionFurnaces.size === 0, '旧快照无熔炉字段 → 空表');
}

// 4.3 恢复：方块账本里仍是熔炉 → 状态与进度都回来；方块已不是熔炉 → 条目被剪掉
{
  const room = new Room('t-restore', null, {});
  room.restore({
    name: 't-restore',
    seed: 7,
    dimensionBlocks: { overworld: [['0,0,0', FURNACE_N], ['5,0,0', 1]] },
    dimensionFurnaces: {
      overworld: [
        ['0,0,0', { input: { name: 'iron_ore', count: 3 }, fuel: null, output: null, burnTime: 12.5, burnMax: 80, cookTime: 3.5 }],
        ['5,0,0', { input: { name: 'iron_ore', count: 9 }, fuel: null, output: null, burnTime: 0, burnMax: 0, cookTime: 0 }],
        ['9,9,9', { input: null, fuel: null, output: null, burnTime: 0, burnMax: 0, cookTime: 0 }],
      ],
    },
  });
  const m = room.dimensionFurnaces.get('overworld');
  ok(m.size === 1, `只保留方块账本里仍是熔炉的条目（实际 ${m.size}）`);
  const st = m.get('0,0,0');
  ok(!!st && st.input.name === 'iron_ore' && st.input.count === 3, '恢复内容物');
  ok(st.burnTime === 12.5 && st.burnMax === 80 && st.cookTime === 3.5, '恢复燃烧/烧炼进度');
  ok(!m.has('5,0,0') && !m.has('9,9,9'), '方块不是熔炉的条目被剪掉（防幽灵槽位）');
}

// 4.4 sanitizeFurnaceState：脏状态一律清洗，不崩
{
  const room = new Room('t-san', null, {});
  ok(room.sanitizeFurnaceState(null) === null, 'null 状态 → null');
  ok(room.sanitizeFurnaceState([]) === null, '数组状态 → null');
  const st = room.sanitizeFurnaceState({
    input: { name: 'iron_ore', count: 999 }, fuel: { name: '', count: 3 },
    output: null, burnTime: -5, burnMax: 'x', cookTime: NaN,
  });
  ok(st.input.count === 64, '超限数量钳到 64');
  ok(st.fuel === null, '无名物品栈清洗成空槽');
  ok(st.burnTime === 0 && st.burnMax === 0 && st.cookTime === 0, '非法进度字段归 0');
}

// 4.5 房间权威 tick：进度推进 + 产出 + 点燃态方块切换
{
  const room = new Room('t-tick', null, {});
  room.restore({
    name: 't-tick',
    seed: 9,
    dimensionBlocks: { overworld: [['0,0,0', FURNACE_N]] },
    dimensionFurnaces: {
      overworld: [['0,0,0', { input: { name: 'iron_ore', count: 2 }, fuel: { name: 'coal', count: 1 }, output: null, burnTime: 0, burnMax: 0, cookTime: 0 }]],
    },
  });
  const st = room.dimensionFurnaces.get('overworld').get('0,0,0');
  let t = 1_000_000;
  room.tickFurnaces(t); // 第一帧只对齐 dt
  ok(st.burnTime === 0, '首帧只对齐时间基准，不推进');
  room.tickFurnaces(t + 200);
  ok(st.burnTime > 0 && st.fuel === null, '第二个 tick 点火并扣掉最后一个燃料');
  const litId = room.dimensionBlocks.get('overworld').get('0,0,0');
  ok(litId === FURNACE_N_LIT, `点燃态方块已切到 furnace_lit（实际 ${litId}）`);
  for (let i = 1; i <= 11; i++) room.tickFurnaces(t + 200 + i * 1000);
  ok(!!st.output && st.output.name === 'iron_ingot' && st.output.count === 1, '11 秒后产出恰好 1 个铁锭（不多不少）');
  ok(st.input.count === 1, '原料按产出量恰好消耗 1 个');
  // 挖掉熔炉：方块变成空气 → 账本条目在下一次 tick 自动作废
  room.onBlockSet({ id: 1, dim: 'overworld', name: 'x' }, { x: 0, y: 0, z: 0, id: 0 });
  ok(room.dimensionFurnaces.get('overworld').size === 0, '方块被挖 → 熔炉账本条目立刻清掉');
  // 此时燃料已被消耗，剩下「1 个铁矿石 + 1 个铁锭」两组内容物
  const dropNames = [...room.drops.values()].map((d) => d.name).sort().join(',');
  ok(room.drops.size === 2 && dropNames === 'iron_ingot,iron_ore', `内容物按服务器权威散落成掉落（${dropNames}）`);
}
});

// ── phenomena-unit ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 37 G 局部潮候与稀有景象的纯逻辑回归（纯 node，不依赖服务器/浏览器）
// 覆盖：四维现象定义与窗口、预兆 60 秒（随 dayLength 折算）、阶段/强度/倒计时边界、观测累计语义、
//       游记 phenomena 桶（去重/集齐/一次性纪念/序列化/旧档回落）、潮候铭牌方块 ID 与纹理、
//       红线守卫（表现层不得写方块）、开关默认值，以及 PhenomenaView 的真实累计与发放路径。
const { default: fs } = await import('node:fs');
const { default: path } = await import('node:path');
const { fileURLToPath } = await import('node:url');
const { ok, assert, finish } = await import('./harness.mjs');
await import('../src/blocks/BlockDefs.js');
const { BlockRegistry } = await import('../src/core/BlockRegistry.js');
const { BlockSVGDefinitions } = await import('../src/blocks/BlockDefs.js');
const { DEFAULT_SETTINGS } = await import('../src/core/Settings.js');
const { Journal } = await import('../src/core/Journal.js');
const { PhenomenaView } = await import('../src/player/PhenomenaView.js');
const { PHENOMENA, PHENOMENON_ORDER, OBSERVE_SECONDS, OMEN_SECONDS, advanceDwell, anchorKeyOf, observable, omenFraction, phaseAt, phenomenonFor } = await import('../src/core/Phenomena.js');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (rel) => fs.readFileSync(path.join(HERE, '..', rel), 'utf8');

// ── 1. 定义表 ────────────────────────────────────────────────────────────────
assert('四维各一种现象', PHENOMENON_ORDER.length === 4 && PHENOMENON_ORDER.every((d) => !!phenomenonFor(d)));
const kinds = PHENOMENON_ORDER.map((d) => PHENOMENA[d].kind);
assert('四种现象种类互不相同', new Set(kinds).size === 4, kinds.join(','));
assert('未实现的维度没有现象定义', phenomenonFor('nowhere') === null);
for (const dim of PHENOMENON_ORDER) {
  const [start, end] = PHENOMENA[dim].window;
  ok(start > 0 && end <= 1 && start < end, `${dim} 窗口在 (0,1] 内且不跨午夜：${start}~${end}`);
  ok(Array.isArray(PHENOMENA[dim].color) && PHENOMENAS_COLOR_OK(PHENOMENA[dim].color), `${dim} 有合法配色`);
}
function PHENOMENAS_COLOR_OK(c) {
  return c.length === 3 && c.every((v) => typeof v === 'number' && v >= 0 && v <= 1);
}

// ── 2. 预兆 60 秒：按 dayLength 折算成当日时间比例 ───────────────────────────
ok(Math.abs(omenFraction(1200) - 60 / 1200) < 1e-9, '一天 1200 秒时预兆占 0.05 日');
ok(Math.abs(omenFraction(1200) * 1200 - OMEN_SECONDS) < 1e-6, '预兆秒数恒为 60 秒（1200 秒一天）');
ok(Math.abs(omenFraction(2400) * 2400 - OMEN_SECONDS) < 1e-6, '一天 2400 秒时预兆仍是 60 秒');
ok(omenFraction(0) > 0 && omenFraction(NaN) > 0, '非法 dayLength 回落到默认 1200 秒');

// ── 3. 阶段边界 ──────────────────────────────────────────────────────────────
{
  const [start, end] = PHENOMENA.overworld.window;
  const day = 1200, om = omenFraction(day);
  const idle = phaseAt('overworld', start - om - 0.01, day);
  ok(idle.phase === 'idle' && idle.kind === 'shore_glow', '预兆窗口之前 = idle');
  const omen = phaseAt('overworld', start - om / 2, day);
  ok(omen.phase === 'omen' && omen.kind === 'shore_glow', '预兆窗口内 = omen');
  ok(Math.abs(omen.secondsToStart - (om / 2) * day) < 1e-6, `预兆剩余秒数按比例折算（${omen.secondsToStart}）`);
  const justStarted = phaseAt('overworld', start, day);
  ok(justStarted.phase === 'active' && justStarted.progress === 0, '窗口起点 = active 且进度 0');
  ok(justStarted.intensity === 0, '起点强度 0（淡入）');
  const mid = phaseAt('overworld', (start + end) / 2, day);
  ok(mid.phase === 'active' && Math.abs(mid.progress - 0.5) < 1e-9 && mid.intensity === 1, '中点强度拉满');
  ok(Math.abs(mid.secondsLeft - ((end - start) / 2) * day) < 1e-6, '剩余秒数按窗口折算');
  const after = phaseAt('overworld', end, day);
  ok(after.phase === 'idle', '窗口结束回到 idle');
  ok(Math.abs(after.secondsToOmen - ((start - om) + 1 - end) * day) < 1e-6, '跨午夜的下一次预兆倒计时正确');
  const wrapped = phaseAt('overworld', 0.01, day);
  ok(wrapped.phase === 'idle' && wrapped.secondsToOmen > 0 && wrapped.secondsToOmen < 0.75 * day, '午夜后倒计时不越界');
  ok(phaseAt('overworld', 1.25, day).phase === phaseAt('overworld', 0.25, day).phase, '当日时间按小数回绕');
  ok(phaseAt('nowhere', 0.5, day).phase === 'idle' && phaseAt('nowhere', 0.5, day).kind === null, '未知维度恒为 idle');
  ok(phaseAt('overworld', 0.5, day).phase === 'idle', '正午不在任何潮候窗口内');
  assert('四维窗口互不重叠（不会同时两种现象）', nonOverlap(), PHENOMENON_ORDER.join(','));
}
function nonOverlap() {
  const spans = PHENOMENON_ORDER.map((d) => PHENOMENA[d].window).sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < spans.length; i++) if (spans[i][0] < spans[i - 1][1]) return false;
  return true;
}

// ── 4. 观测累计语义 ──────────────────────────────────────────────────────────
{
  let s = advanceDwell(0, true, 0.5, 2);
  ok(Math.abs(s.dwell - 0.5) < 1e-9 && !s.ready, 'ok 时累加未到门槛不结算');
  s = advanceDwell(s.dwell, true, 2, 2);
  ok(s.ready && Math.abs(s.dwell - 2) < 1e-9, '满门槛即 ready 且不超过门槛');
  s = advanceDwell(2, true, 10, 2);
  ok(s.dwell === 2, '已满时继续累计不越界');
  s = advanceDwell(2, false, 0.5, 2);
  ok(Math.abs(s.dwell - 1) < 1e-9 && !s.ready, '离开视野按两倍速回退');
  s = advanceDwell(0.2, false, 5, 2);
  ok(s.dwell === 0, '回退到 0 不出现负数');
  ok(advanceDwell(0, true, 0, 2).dwell === 0, 'dt=0 不推进');
  ok(OBSERVE_SECONDS > 0 && OBSERVE_SECONDS <= 15, `观测门槛在合理区间（${OBSERVE_SECONDS}s）`);
}

// ── 5. 强度门槛与锚点 ───────────────────────────────────────────────────────
{
  const [start, end] = PHENOMENA.nether.window;
  const fading = phaseAt('nether', start + (end - start) * 0.02, 1200);
  ok(fading.phase === 'active' && fading.intensity < 0.45, '淡入期强度不足');
  ok(!observable(fading), '淡入期不计数');
  ok(observable(phaseAt('nether', (start + end) / 2, 1200)), '正盛期计数');
  ok(!observable(phaseAt('nether', 0.9, 1200)), 'idle 不计数');
  ok(anchorKeyOf(63, -1) === '0,-1' && anchorKeyOf(64, -65) === '1,-2', '锚键按 64 格取整（含负数）');
}

// ── 6. 游记 phenomena 桶 ────────────────────────────────────────────────────
{
  const journal = new Journal({});
  ok(journal.phenomena.length === 0 && journal.phenomenaCount() === 0, '新游记无潮候记录');
  ok(journal.recordPhenomenon('overworld', 'shore_glow', '3,-2') === true, '合法记录写入成功');
  ok(journal.recordPhenomenon('overworld', 'shore_glow', '9,9') === false, '同维度同现象只记一次');
  ok(journal.recordPhenomenon('overworld', 'ash_tide', '0,0') === false, '维度与现象种类不匹配被拒');
  ok(journal.recordPhenomenon('nowhere', 'ash_tide', '0,0') === false, '未知维度被拒');
  ok(journal.recordPhenomenon('nether', 'ash_tide', 'not-a-key') === true, '非法锚键仍记录但锚点回落');
  ok(journal.phenomena[1].anchor === '0,0', '非法锚键回落 0,0');
  ok(journal.hasPhenomenon('overworld') && !journal.hasPhenomenon('end'), 'hasPhenomenon 判定正确');
  ok(journal.phenomenaCount() === 2 && !journal.phenomenaComplete(), '两条记录未集齐');
  ok(journal.claimPhenomenaSouvenir() === false, '未集齐不能领纪念');
  journal.recordPhenomenon('end', 'silent_tide', '5,5');
  journal.recordPhenomenon('aether', 'aurora_flow', '7,7');
  ok(journal.phenomenaComplete(), '四种集齐');
  ok(journal.claimPhenomenaSouvenir() === true, '集齐后第一次可领');
  ok(journal.claimPhenomenaSouvenir() === false, '纪念只发一次');

  const snap = journal.serialize();
  ok(Array.isArray(snap.phenomena) && snap.phenomena.length === 4, '序列化包含四条记录');
  ok(snap.phenomenaSouvenir === true, '序列化包含纪念发放标记');
  const restore = new Journal({});
  restore.reset(snap);
  ok(restore.phenomenaCount() === 4 && restore.phenomenaSouvenir === true, '反序列化完整还原');
  ok(restore.phenomena.every((p) => typeof p.dim === 'string' && typeof p.kind === 'string' && typeof p.anchor === 'string'), '记录字段齐全');

  const legacy = new Journal({});
  legacy.reset({ explored: {}, discoveries: [] });
  ok(legacy.phenomena.length === 0 && legacy.phenomenaSouvenir === false, '旧档缺 phenomena 字段回落空表');

  const dirty = new Journal({});
  dirty.reset({ phenomena: [
    { dim: 'nether', kind: 'shore_glow' },              // 种类不匹配
    { dim: 'nowhere', kind: 'ash_tide' },               // 维度非法
    { dim: 'nether', kind: 'ash_tide', anchor: 'bad' }, // 合法但锚键脏
    { dim: 'nether', kind: 'ash_tide', anchor: '1,1' }, // 重复
  ] });
  ok(dirty.phenomena.length === 1, `脏数据只保留合法项（${dirty.phenomena.length}）`);
  ok(dirty.phenomena[0].anchor === '0,0', '脏锚键回落 0,0');
  dirty.phenomenaSouvenir = false;
  ok(dirty.claimPhenomenaSouvenir() === false, '未集齐时即使标记被篡改也发不出纪念');
}

// ── 7. 开关默认值与红线守卫 ─────────────────────────────────────────────────
ok(DEFAULT_SETTINGS.phenomena === true, '潮候现象默认开启');
ok(!read('src/player/PhenomenaView.js').includes('setBlock('), '表现层不写方块（红线）');
ok(!/from '\.\.\/core\/(World|FluidSim)/.test(read('src/player/PhenomenaView.js')), '表现层不引入世界写入口');
const pure = read('src/core/Phenomena.js');
ok(!/import .*World|import .*FluidSim|import .*BlockRegistry/.test(pure), '阶段推导是纯函数（不依赖世界）');
ok(!/Math\.random\s*\(/.test(pure), '阶段推导不使用随机数（两端一致）');

// ── 8. 纪念方块 ─────────────────────────────────────────────────────────────
{
  const plaque = BlockRegistry.getByName('tide_plaque');
  ok(!!plaque, '潮候铭牌已注册');
  ok(plaque.id > 220, `铭牌 ID 追加在末尾（${plaque && plaque.id}）`);
  ok(plaque.displayName === '潮候铭牌', '铭牌有中文显示名');
  ok(!!BlockRegistry.getByName('hopper') && BlockRegistry.getByName('hopper').id === 217, '既有方块 ID 零漂移（hopper=217）');
  ok(!!BlockRegistry.getByName('furnace') && BlockRegistry.getByName('furnace').id === 71, '既有方块 ID 零漂移（furnace=71）');
  for (const tex of ['tide_plaque_top', 'tide_plaque_side', 'tide_plaque_bottom']) {
    ok(typeof BlockSVGDefinitions[tex] === 'string' && BlockSVGDefinitions[tex].startsWith('<svg'), `纹理 ${tex} 已生成`);
  }
}

// ── 9. 表现层集成：真实累计、预兆不计数、纪念发放 ────────────────────────────
{
  const waterId = BlockRegistry.getByName('water').id;
  const makeGame = (opts = {}) => {
    const spawns = [], toasts = [];
    const game = {
      settings: { phenomena: opts.enabled !== false },
      sky: { time: opts.time ?? 0.82, dayLength: 1200 },
      world: { dimension: opts.dim ?? 'overworld', getBlock: () => (opts.water === false ? 0 : waterId) },
      player: { position: { x: 3, y: 70, z: -5 }, dead: false, spectator: false },
      spectating: false,
      particles: { densityScale: 1, spawn: (...args) => spawns.push(args) },
      inventory: { add: () => (opts.invFull ? 1 : 0) },
      hotbar: { update: () => {} },
      hud: { showToast: (msg) => toasts.push(msg) },
      journal: new Journal({}),
      _inUpdraft: false,
    };
    return { game, spawns, toasts };
  };
  const run = (view, seconds, dt = 0.5) => { for (let t = 0; t < seconds; t += dt) view.update(dt); };

  const a = makeGame();
  const viewA = new PhenomenaView(a.game);
  ok(viewA._emitAt < 0, '首次发射不被节流初值吞掉（_emitAt 初值取负）');
  run(viewA, OBSERVE_SECONDS * 0.5);
  ok(a.game.journal.phenomenaCount() === 0, '未达门槛不记录');
  ok(viewA.dwell > 0, '观测累计在推进');
  ok(a.spawns.length > 0, '涌现期生成粒子');
  run(viewA, OBSERVE_SECONDS + 2);
  ok(a.game.journal.phenomenaCount() === 1, `持续观测后记录一条（${a.game.journal.phenomenaCount()}）`);
  ok(a.game.journal.phenomena[0].kind === 'shore_glow', '记录的现象种类正确');
  ok(a.toasts.some((m) => m.includes('游记')), '记录后给出提示');
  run(viewA, OBSERVE_SECONDS * 2);
  ok(a.game.journal.phenomenaCount() === 1, '已记录后不再重复计数');

  const b = makeGame({ water: false });
  const viewB = new PhenomenaView(b.game);
  run(viewB, OBSERVE_SECONDS * 2);
  ok(b.game.journal.phenomenaCount() === 0, '不在景观附近不计（无水面）');
  ok(viewB.dwell === 0, '看不见时累计回退到 0');

  const omenTime = PHENOMENA.overworld.window[0] - omenFraction(1200) / 2;
  const c = makeGame({ time: omenTime });
  const viewC = new PhenomenaView(c.game);
  run(viewC, OBSERVE_SECONDS * 2);
  ok(c.game.journal.phenomenaCount() === 0, '预兆期不计数');
  ok(viewC.state.phase === 'omen' && viewC.hintText().includes('预兆'), '预兆期文案正确');

  const d = makeGame({ enabled: false });
  const viewD = new PhenomenaView(d.game);
  run(viewD, OBSERVE_SECONDS * 2);
  ok(d.spawns.length === 0 && d.toasts.length === 0, '关闭开关后无粒子与提示');
  ok(d.game.journal.phenomenaCount() === 0, '关闭开关后不计数');

  const e = makeGame();
  for (const [dim, kind] of [['nether', 'ash_tide'], ['end', 'silent_tide'], ['aether', 'aurora_flow']]) {
    e.game.journal.recordPhenomenon(dim, kind, '0,0');
  }
  const viewE = new PhenomenaView(e.game);
  run(viewE, OBSERVE_SECONDS + 2);
  ok(e.game.journal.phenomenaCount() === 4, '集齐第四种');
  ok(e.game.journal.phenomenaSouvenir === true, '集齐后纪念已发放');
  ok(e.toasts.some((m) => m.includes('潮候铭牌')), '发放时提示铭牌');

  const f = makeGame({ invFull: true });
  for (const [dim, kind] of [['nether', 'ash_tide'], ['end', 'silent_tide'], ['aether', 'aurora_flow']]) {
    f.game.journal.recordPhenomenon(dim, kind, '0,0');
  }
  const viewF = new PhenomenaView(f.game);
  run(viewF, OBSERVE_SECONDS + 2);
  ok(f.game.journal.phenomenaCount() === 4 && f.game.journal.phenomenaSouvenir === false, '背包满时纪念退回未领取');
  ok(f.toasts.some((m) => m.includes('背包已满')), '背包满时给出提示');

  const g2 = makeGame({ dim: 'end' });
  const viewG = new PhenomenaView(g2.game);
  viewG.update(0.5);
  ok(viewG.state.kind === 'silent_tide', '末地取无声之潮');
  viewG.dispose();
  ok(viewG.state === null && viewG.dwell === 0, 'dispose 清空表现层状态');
}
});

// ── build58-tutorial ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 58 教程系统回归（纯 node，不依赖服务器/浏览器）
// 守什么：
//   ① 章节表完整性（id 唯一/顺序/正文形态/文本键表）
//   ② 条件 DSL 真值表（stat/crafted/smelted/mined/dim/flag/always/min）
//   ③ 渐进解锁（新档只开基础章；砍树/合成/交易/到访维度按序解锁；一次性）
//   ④ 额外内容闸口（关闭=不显示不判定；未知内容 ID fail-closed）
//   ⑤ 进度状态净化（未知 id 丢弃/计数夹取/原型键跳过/序列化往返）
//   ⑥ 提示横幅队列（同帧多条排队、停留时长、淡入淡出、帧率无关）
//   ⑦ 存档与导入净化（缺字段=空进度；脏输入不炸；换维透传）
//   ⑧ 素材红线：教程文本不解读世界观（禁用词绊线）
//   ⑨ 接线绊线（H 键/暂停菜单/输入阻断/释放/事件钩子）
const { default: fs } = await import('node:fs');
const { default: path } = await import('node:path');
const { fileURLToPath } = await import('node:url');
const { TUTORIAL_CHAPTERS, TUTORIAL_TEXT_KEYS, chapterEnabled, evaluateChapters } = await import('../src/core/Tutorial.js');
const { PROGRESS_SCHEMA, createProgress, normalizeProgress, serializeProgress, bumpCounter, bumpMap, markDim, markFlag, addUnlock, conditionMet, collectIds } = await import('../src/core/ProgressState.js');
const { createNoticeQueue, pushNotice, stepNoticeQueue, noticeOpacity, noticeDuration, NOTICE_DURATION } = await import('../src/core/NoticeQueue.js');
const { ProgressSystem } = await import('../src/player/ProgressSystem.js');
const { normalizeSaveData } = await import('../src/core/SaveSystem.js');
const { sanitizeSaveData } = await import('../src/core/SaveTransfer.js');
const { NONE_EXTRA_CONTENT, normalizeExtraContent } = await import('../src/content/ExtraContent.js');
const { assert, finish } = await import('./harness.mjs');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const src = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

// ── ① 章节表完整性 ──────────────────────────────────────────────────────
{
  assert('① 章节数量 = 基础 10 章 + 额外内容 2 章', TUTORIAL_CHAPTERS.length === 12, String(TUTORIAL_CHAPTERS.length));
  const ids = TUTORIAL_CHAPTERS.map(c => c.id);
  assert('① 章节 id 唯一', new Set(ids).size === ids.length, ids.join(','));
  assert('① 首章为 basics 且条件恒真', TUTORIAL_CHAPTERS[0].id === 'basics' && TUTORIAL_CHAPTERS[0].cond.always === true);
  assert('① 每章都有标题/解锁提示/3 行正文/条件',
    TUTORIAL_CHAPTERS.every(c => typeof c.title === 'string' && c.title
      && typeof c.hint === 'string' && c.hint
      && Array.isArray(c.lines) && c.lines.length === 3
      && c.lines.every(l => typeof l === 'string' && l.length > 0)
      && c.cond && typeof c.cond === 'object'));
  assert('① 文本键表 = 章节数 × (标题+3 行+提示)', TUTORIAL_TEXT_KEYS.length === TUTORIAL_CHAPTERS.length * 5,
    String(TUTORIAL_TEXT_KEYS.length));
  assert('① 文本键表无重复', new Set(TUTORIAL_TEXT_KEYS).size === TUTORIAL_TEXT_KEYS.length);
  const extrasChapters = TUTORIAL_CHAPTERS.filter(c => c.requiresExtras);
  assert('① 额外内容章节恰为工业/魔法两章',
    extrasChapters.length === 2
    && extrasChapters.some(c => c.id === 'industry' && c.requiresExtras.includes('industry'))
    && extrasChapters.some(c => c.id === 'magic' && c.requiresExtras.includes('magic')));
}

// ── ② 条件 DSL 真值表 ──────────────────────────────────────────────────
{
  const snap = {
    stats: {
      logsBroken: 3, blocksBroken: 9, trades: 0,
      crafted: { wood_pickaxe: 1 },
      smelted: {},
      mined: { diamond_ore: 2 },
    },
    dims: { nether: true },
    flags: { dragonDefeated: true },
  };
  assert('② always 恒真', conditionMet({ always: true }, snap) === true);
  assert('② stat 达阈值', conditionMet({ stat: 'logsBroken', min: 1 }, snap) === true);
  assert('② stat 未达阈值', conditionMet({ stat: 'trades', min: 1 }, snap) === false);
  assert('② crafted 命中', conditionMet({ crafted: 'wood_pickaxe' }, snap) === true);
  assert('② crafted 未命中', conditionMet({ crafted: 'stone_pickaxe' }, snap) === false);
  assert('② mined 数组任一命中', conditionMet({ mined: ['deepslate_diamond_ore', 'diamond_ore'] }, snap) === true);
  assert('② mined 未命中', conditionMet({ mined: 'coal_ore' }, snap) === false);
  assert('② dim 命中', conditionMet({ dim: 'nether' }, snap) === true);
  assert('② dim 未到访为假（旧档缺字段）', conditionMet({ dim: 'aether' }, { stats: {}, dims: {}, flags: {} }) === false);
  assert('② flag 命中', conditionMet({ flag: 'dragonDefeated' }, snap) === true);
  assert('② 非法条件/空快照一律假', conditionMet(null, snap) === false && conditionMet({ stat: 'logsBroken' }, null) === false
    && conditionMet({ weird: 1 }, snap) === false);
}

// ── ③ 渐进解锁 ─────────────────────────────────────────────────────────
{
  const empty = { stats: createProgress().stats, dims: {}, flags: {} };
  const first = evaluateChapters(TUTORIAL_CHAPTERS, empty, [], NONE_EXTRA_CONTENT);
  assert('③ 新档只解锁「基础操作」', first.length === 1 && first[0].id === 'basics', first.map(c => c.id).join(','));

  const p = createProgress();
  const snap1 = { stats: p.stats, dims: p.dims, flags: p.flags };
  let got = evaluateChapters(TUTORIAL_CHAPTERS, snap1, p.tutorial, NONE_EXTRA_CONTENT);
  for (const ch of got) addUnlock(p, 'tutorial', ch.id);
  assert('③ 初始集合只含 basics', p.tutorial.length === 1);

  bumpCounter(p, 'logsBroken', 1);
  got = evaluateChapters(TUTORIAL_CHAPTERS, { stats: p.stats, dims: p.dims, flags: p.flags }, p.tutorial, NONE_EXTRA_CONTENT);
  for (const ch of got) addUnlock(p, 'tutorial', ch.id);
  assert('③ 砍一根原木 → 解锁木材章', p.tutorial.includes('wood'), p.tutorial.join(','));
  assert('③ 同一条条件下不重复解锁',
    evaluateChapters(TUTORIAL_CHAPTERS, { stats: p.stats, dims: p.dims, flags: p.flags }, p.tutorial, NONE_EXTRA_CONTENT).length === 0);

  bumpMap(p, 'crafted', 'wood_pickaxe', 1);
  bumpMap(p, 'crafted', 'stone_pickaxe', 1);
  bumpMap(p, 'crafted', 'furnace', 1);
  bumpMap(p, 'crafted', 'white_bed', 1);
  bumpCounter(p, 'trades', 1);
  got = evaluateChapters(TUTORIAL_CHAPTERS, { stats: p.stats, dims: p.dims, flags: p.flags }, p.tutorial, NONE_EXTRA_CONTENT);
  for (const ch of got) addUnlock(p, 'tutorial', ch.id);
  assert('③ 工具/石料/熔炉/夜晚/村庄按序解锁',
    ['tools', 'stone', 'furnace', 'night', 'village'].every(id => p.tutorial.includes(id)), p.tutorial.join(','));

  markDim(p, 'nether');
  markDim(p, 'end');
  markDim(p, 'aether');
  got = evaluateChapters(TUTORIAL_CHAPTERS, { stats: p.stats, dims: p.dims, flags: p.flags }, p.tutorial, NONE_EXTRA_CONTENT);
  for (const ch of got) addUnlock(p, 'tutorial', ch.id);
  assert('③ 到访三界解锁对应章节',
    ['nether', 'end', 'aether'].every(id => p.tutorial.includes(id)), p.tutorial.join(','));
  assert('③ 全关世界不出现额外内容章节', !p.tutorial.includes('industry') && !p.tutorial.includes('magic'));
  assert('③ 全关时章节表过滤后只剩基础章', TUTORIAL_CHAPTERS.filter(c => chapterEnabled(c, NONE_EXTRA_CONTENT)).length === 10);
}

// ── ④ 额外内容闸口 ─────────────────────────────────────────────────────
{
  const industryOnly = normalizeExtraContent({ schema: 1, industry: true, magic: false });
  const magicOnly = normalizeExtraContent({ schema: 1, industry: false, magic: true });
  const both = normalizeExtraContent({ schema: 1, industry: true, magic: true });
  const enabledIds = (m) => TUTORIAL_CHAPTERS.filter(c => chapterEnabled(c, m)).map(c => c.id);
  assert('④ 工业开 → 出现潮工章、不出现回响章',
    enabledIds(industryOnly).includes('industry') && !enabledIds(industryOnly).includes('magic'));
  assert('④ 魔法开 → 出现回响章、不出现潮工章',
    enabledIds(magicOnly).includes('magic') && !enabledIds(magicOnly).includes('industry'));
  assert('④ 双开 → 两章都在', enabledIds(both).includes('industry') && enabledIds(both).includes('magic'));
  assert('④ 未知内容 ID 的章节永不启用',
    chapterEnabled({ id: 'x', requiresExtras: ['typo_extra'], title: 't', hint: 'h', lines: ['a', 'b', 'c'], cond: { always: true } }, both) === false);
  const industryChapter = TUTORIAL_CHAPTERS.find(c => c.id === 'industry');
  assert('④ 非法清单（unknown schema）下带归属的章节不可用',
    chapterEnabled(industryChapter, { schema: 99 }) === false);
}

// ── ⑤ 进度状态净化 ─────────────────────────────────────────────────────
{
  const p = createProgress();
  assert('⑤ 新进度 v = schema', p.v === PROGRESS_SCHEMA);
  assert('⑤ 新进度各计数为 0', p.stats.blocksBroken === 0 && p.stats.logsBroken === 0);
  assert('⑤ 计数器累加与夹取（负增量不倒退）',
    bumpCounter(p, 'blocksBroken', 5) === 5 && bumpCounter(p, 'blocksBroken', -9) === 0);
  assert('⑤ 名字表累加', bumpMap(p, 'crafted', 'wood_pickaxe', 2) === 2 && p.stats.crafted.wood_pickaxe === 2);
  assert('⑤ 名字表拒绝原型污染键', bumpMap(p, 'crafted', '__proto__', 1) === 0);
  assert('⑤ 名字表拒绝非法名字', bumpMap(p, 'mined', '', 1) === 0 && bumpMap(p, 'mined', 42, 1) === 0);
  assert('⑤ 维度/标记幂等', markDim(p, 'nether') === true && markDim(p, 'nether') === false
    && markFlag(p, 'dragonDefeated') === true && markFlag(p, 'dragonDefeated') === false);
  assert('⑤ 解锁单向一次性', addUnlock(p, 'tutorial', 'basics') === true && addUnlock(p, 'tutorial', 'basics') === false);

  const dirty = {
    v: 99,
    stats: { logsBroken: -3, trades: 1.7, crafted: { 'wood_pickaxe': 2, '': 5, '__proto__': 9, 'stone_pickaxe': -1 } },
    tutorial: ['basics', 'basics', 42, 'not_a_chapter'],
    achievements: ['whatever'],
    dims: { nether: true, moon: true },
    flags: { finaleDone: 1 },
    hints: { tutorialIntro: true, other: true },
  };
  const norm = normalizeProgress(dirty, { tutorial: new Set(['basics', 'wood']), achievements: new Set() });
  assert('⑤ 负计数夹到 0', norm.stats.logsBroken === 0);
  assert('⑤ 小数计数向下取整', norm.stats.trades === 1);
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  assert('⑤ 名字表丢弃非法键与空键', !own(norm.stats.crafted, '') && !own(norm.stats.crafted, '__proto__')
    && norm.stats.crafted.stone_pickaxe === undefined);
  assert('⑤ 未知章节 id 被定义表过滤', norm.tutorial.length === 1 && norm.tutorial[0] === 'basics');
  assert('⑤ 维度只认白名单', norm.dims.nether === true && norm.dims.moon === undefined);
  assert('⑤ 标记只认严格 true', norm.flags.finaleDone === undefined);
  assert('⑤ 提示标记只保留已知项', norm.hints.tutorialIntro === true && norm.hints.other === undefined);
  const round = serializeProgress(norm);
  assert('⑤ 序列化往返稳定', JSON.stringify(round) === JSON.stringify(normalizeProgress(round)));
  assert('⑤ 非对象输入回落空进度', normalizeProgress('x').tutorial.length === 0 && normalizeProgress(null).v === PROGRESS_SCHEMA);
  assert('⑤ collectIds 只收字符串 id', collectIds([{ id: 'a' }, { id: 2 }, null]).size === 1);
}

// ── ⑥ 提示横幅队列 ─────────────────────────────────────────────────────
{
  const q = createNoticeQueue();
  assert('⑥ 空队列无当前项', stepNoticeQueue(q, 0.1).finished === true);
  pushNotice(q, { kind: 'tutorial', title: 'A' });
  pushNotice(q, { kind: 'achievement', title: 'B' });
  const first = stepNoticeQueue(q, 0.016);
  assert('⑥ 首帧弹出第一条', first.notice.title === 'A' && first.changed === true);
  let t = 0;
  let guard = 0;
  while (t < NOTICE_DURATION - 0.1 && guard++ < 10000) { stepNoticeQueue(q, 0.1); t += 0.1; }
  assert('⑥ 停留期内仍是第一条', q.current && q.current.title === 'A');
  const next = stepNoticeQueue(q, 0.3);
  assert('⑥ 到点切到下一条（同帧入队的不会被吞）', next.notice && next.notice.title === 'B' && next.changed === true);
  let done = { finished: false };
  for (let i = 0; i < 40 && !done.finished; i++) done = stepNoticeQueue(q, 0.2);
  assert('⑥ 队列耗尽返回 finished', done.finished === true && done.notice === null);
  assert('⑥ 空项被忽略', pushNotice(q, null) === false && pushNotice(q, {}) === false);
  assert('⑥ 自定义时长生效', noticeDuration({ duration: 1.5 }) === 1.5 && noticeDuration({}) === NOTICE_DURATION);
  assert('⑥ 淡入从 0 起、稳定期 1、末尾回落',
    noticeOpacity(0, 3.2) === 0 && noticeOpacity(3.2 / 2, 3.2) === 1 && noticeOpacity(3.2, 3.2) === 0);
}

// ── ⑦ 存档与导入净化 ───────────────────────────────────────────────────
{
  const save = normalizeSaveData({ version: 2, extraContent: { schema: 1, industry: false, magic: false } });
  assert('⑦ 旧档缺 progress 字段 → 空进度', save.progress && Array.isArray(save.progress.tutorial)
    && save.progress.tutorial.length === 0 && save.progress.stats.blocksBroken === 0);
  const dirtySave = normalizeSaveData({
    version: 2,
    extraContent: { schema: 1, industry: false, magic: false },
    progress: { stats: { logsBroken: 7 }, tutorial: ['basics'], dims: { nether: true } },
  });
  assert('⑦ 存档进度被保留', dirtySave.progress.stats.logsBroken === 7
    && dirtySave.progress.tutorial.includes('basics') && dirtySave.progress.dims.nether === true);

  const { data } = sanitizeSaveData({
    version: 2, seed: 123, gamemode: 'creative', extraContent: { schema: 1 },
    progress: { stats: { logsBroken: 3, crafted: { wood_pickaxe: 1 } }, tutorial: ['basics'], dims: { nether: true } },
  });
  assert('⑦ 导入净化后进度仍在', data.progress.stats.logsBroken === 3
    && data.progress.stats.crafted.wood_pickaxe === 1 && data.progress.tutorial.includes('basics'));
  const { data: junk } = sanitizeSaveData({ version: 2, progress: { stats: 'x', tutorial: 'y', dims: 3 } });
  assert('⑦ 垃圾进度不炸且回落空进度', junk.progress.tutorial.length === 0 && junk.progress.stats.logsBroken === 0);
  const { data: proto } = sanitizeSaveData({ version: 2, progress: { stats: { crafted: { '__proto__': 2, 'ok_item': 1 } } } });
  assert('⑦ 导入进度跳过原型键', proto.progress.stats.crafted.ok_item === 1
    && !Object.prototype.hasOwnProperty.call(proto.progress.stats.crafted, '__proto__'));
}

// ── ⑧ 不解读世界观：禁用词绊线 ─────────────────────────────────────────
{
  const BANNED = ['裂潮', '原初', '一潮三分', '誓约', '候潮', '潮冢', '拾遗者', '纪元', '末潮', '彼岸'];
  const hit = TUTORIAL_TEXT_KEYS.filter(k => BANNED.some(w => k.includes(w)));
  assert('⑧ 教程文本不含世界观解读词', hit.length === 0, hit.join(' | '));
  const tutorialSrc = src('src/core/Tutorial.js');
  assert('⑧ 教程模块文件头写明口径（只讲怎么做）', /不解读世界观/.test(tutorialSrc));
}

// ── ⑨ 接线绊线 ─────────────────────────────────────────────────────────
{
  const game = src('src/player/Game.js');
  assert('⑨ Game 导入 ProgressSystem/GuideScreen/NoticeBanner',
    /import \{ ProgressSystem \}/.test(game) && /import \{ GuideScreen \}/.test(game) && /import \{ NoticeBanner \}/.test(game));
  assert('⑨ start 创建进度域并从 loadData.progress 读入',
    /this\.progress = new ProgressSystem\(this\)/.test(game) && /this\.progress\.reset\(loadData \? loadData\.progress : null\)/.test(game));
  assert('⑨ start 末尾 begin() 静默结算开局章节', /if \(this\.progress\) this\.progress\.begin\(\);/.test(game));
  assert('⑨ H 键打开手册且互斥', /e\.code === 'KeyH'/.test(game) && /this\.guideScreen\.show\(\);/.test(game));
  assert('⑨ 输入阻断清单包含手册', /\(this\.guideScreen && this\.guideScreen\.visible\) \|\|/.test(game));
  assert('⑨ ESC 关闭手册', /if \(this\.guideScreen && this\.guideScreen\.visible\) \{[\s\S]{0,80}this\.guideScreen\.hide\(\);/.test(game)
    || /\/\/ B58 手册：ESC 合上[\s\S]{0,120}this\.guideScreen\.hide\(\);/.test(game));
  assert('⑨ 每帧推进进度与横幅',
    /if \(this\.progress\) this\.progress\.update\(dt\);/.test(game) && /if \(this\.noticeBanner\) this\.noticeBanner\.update\(dt\);/.test(game));
  assert('⑨ 换维透传 progress', /progress: this\.progress \? this\.progress\.serialize\(\) : null/.test(game));
  assert('⑨ _disposeWorld 释放横幅/手册/进度', /this\.noticeBanner\.dispose\(\)/.test(game)
    && /this\.guideScreen\.dispose\(\)/.test(game) && /this\.progress = null;/.test(game));

  const pause = src('src/ui/PauseMenu.js');
  assert('⑨ 暂停菜单有「手册」按钮', /this\.guideBtn = this\._mkBtn\('手册'\)/.test(pause)
    && /this\.game\.guideScreen\.show\(\);/.test(pause));

  const ic = src('src/player/InteractionController.js');
  assert('⑨ 挖穿（创造/生存）与放置都上报进度', (ic.match(/g\.progress\?\.onBlockBroken\(def\)/g) || []).length === 2
    && /g\.progress\?\.onBlockPlaced\(blockDef\)/.test(ic));

  const inv = src('src/ui/InventoryScreen.js');
  assert('⑨ 合成输出取走上报进度', /this\.game\.progress\.onCraft\(result\.name, result\.count\)/.test(inv));
  const trade = src('src/ui/TradeScreen.js');
  assert('⑨ 交易成立上报进度', /this\.game\.progress\.onTrade\(\)/.test(trade));

  const save = src('src/core/SaveSystem.js');
  assert('⑨ 存档写入 progress 字段', /progress: game\.progress \? game\.progress\.serialize\(\)/.test(save));
  const transfer = src('src/core/SaveTransfer.js');
  assert('⑨ 导入净化调用 normalizeProgress', /out\.progress = normalizeProgress\(raw\.progress\)/.test(transfer));

  const serverHits = ['server/index.mjs', 'server/room.js', 'server/protocol.js', 'server/protocol.js']
    .filter(p => /tutorial|achievement/i.test(src(p)));
  assert('⑨ 不新增联机协议面（server 侧零命中）', serverHits.length === 0, serverHits.join(','));
}

// ── ⑩ ProgressSystem 行为（stub 世界）──────────────────────────────────
{
  const makeGame = (extraContent, opts = {}) => {
    const notices = [];
    const game = {
      world: {
        extraContent, dimension: opts.dimension || 'overworld',
        dragonDefeated: false, finaleDone: false,
      },
      inventory: { slots: [] },
      noticeBanner: { push: (n) => notices.push(n) },
      guideScreen: { refreshed: 0, refreshIfVisible() { this.refreshed++; } },
    };
    return { game, notices };
  };

  const { game, notices } = makeGame(NONE_EXTRA_CONTENT);
  const sys = new ProgressSystem(game);
  sys.reset(null);
  sys.begin();
  assert('⑩ 开局静默解锁基础章（不弹章节横幅，只弹一次「按 H 查看」）',
    sys.state.tutorial.includes('basics') && notices.length === 1 && /H/.test(notices[0].title || ''),
    JSON.stringify(notices));
  const before = notices.length;
  sys.onBlockBroken({ name: 'oak_log' });
  const added = notices.slice(before);
  const chapterNotice = added.find(n => n.kind === 'tutorial' && n.title === '木材与工作台');
  assert('⑩ 砍原木解锁木材章并弹横幅', sys.state.tutorial.includes('wood') && !!chapterNotice, JSON.stringify(added));
  assert('⑩ 横幅文案是章节标题 + 「按 H 查看」', chapterNotice.kindText === '章节解锁' && chapterNotice.text === '按 H 查看');
  assert('⑩ 同一次砍树也能带出成就横幅（成就与章节互不吞并）',
    added.some(n => n.kind === 'achievement'), JSON.stringify(added.map(n => n.kind)));
  assert('⑩ 统计了原木与方块数', sys.state.stats.logsBroken === 1 && sys.state.stats.blocksBroken === 1
    && sys.state.stats.mined.oak_log === 1);
  assert('⑩ 非原木方块不计数原木', (sys.onBlockBroken({ name: 'stone' }), sys.state.stats.logsBroken === 1));

  sys.onCraft('wood_pickaxe', 1);
  assert('⑩ 合成上报 → 工具章解锁', sys.state.tutorial.includes('tools'));
  sys.onTrade();
  assert('⑩ 交易计数', sys.state.stats.trades === 1);

  // 维度轮询：0.5s 节流，换维后推进两次即记录
  game.world.dimension = 'nether';
  sys.update(0.4);
  assert('⑩ 0.5s 内不重复轮询', sys.state.dims.nether !== true);
  sys.update(0.2);
  assert('⑩ 轮询记录维度到访并解锁下界章', sys.state.dims.nether === true && sys.state.tutorial.includes('nether'));

  // 序列化 → 新系统读档后不重复解锁
  const saved = sys.serialize();
  const g2 = makeGame(NONE_EXTRA_CONTENT);
  const sys2 = new ProgressSystem(g2.game);
  sys2.reset(saved);
  sys2.begin();
  assert('⑩ 读档后不重复弹开局提示', g2.notices.length === 0, JSON.stringify(g2.notices));
  assert('⑩ 读档保留已解锁章节', sys2.state.tutorial.includes('wood') && sys2.state.tutorial.includes('nether'));

  // 额外内容世界：开局即含引导章
  const both = normalizeExtraContent({ schema: 1, industry: true, magic: true });
  const { game: g3 } = makeGame(both);
  const sys3 = new ProgressSystem(g3);
  sys3.reset(null);
  sys3.begin();
  assert('⑩ 双开世界开局含潮工与回响引导章',
    sys3.state.tutorial.includes('industry') && sys3.state.tutorial.includes('magic'), sys3.state.tutorial.join(','));
  const { game: g4 } = makeGame(both, { dimension: 'nether' });
  const sys4 = new ProgressSystem(g4);
  sys4.reset(null);
  sys4.begin();
  sys4.update(0.6);
  assert('⑩ 换维启动也会记录当前维度', sys4.state.dims.nether === true);
}
});

// ── build58-achievements ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 58 成就系统回归（纯 node，不依赖服务器/浏览器）
// 守什么：
//   ① 成就表完整性（19 项 / id 唯一 / 归属分组 / 文本键表）
//   ② 判定真值（复用条件 DSL；一次性；同帧多项按表内顺序）
//   ③ 额外内容闸口（关闭不显示不判定；双开专属项只在双开世界出现）
//   ④ ProgressSystem 行为（事件 → 横幅 kind/文案；世界标记轮询；统计写入）
//   ⑤ 手册成就页（??? 隐藏未达成、计数、额外内容过滤）
//   ⑥ 存档与导入（achievements 随进度落盘/净化）
//   ⑦ 事件接线绊线（熔炉取料/施法/调谐/机器交互）
//   ⑧ 素材红线：成就文本不解读世界观
const { default: fs } = await import('node:fs');
const { default: path } = await import('node:path');
const { fileURLToPath } = await import('node:url');
const { ACHIEVEMENTS, ACHIEVEMENT_TEXT_KEYS, achievementEnabled, visibleAchievements, evaluateAchievements } = await import('../src/core/Achievements.js');
const { createProgress, normalizeProgress, addUnlock } = await import('../src/core/ProgressState.js');
const { ProgressSystem } = await import('../src/player/ProgressSystem.js');
const { NONE_EXTRA_CONTENT, normalizeExtraContent } = await import('../src/content/ExtraContent.js');
const { normalizeSaveData } = await import('../src/core/SaveSystem.js');
const { sanitizeSaveData } = await import('../src/core/SaveTransfer.js');
const { assert, finish } = await import('./harness.mjs');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const src = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const BOTH = normalizeExtraContent({ schema: 1, industry: true, magic: true });
const INDUSTRY = normalizeExtraContent({ schema: 1, industry: true, magic: false });
const MAGIC = normalizeExtraContent({ schema: 1, industry: false, magic: true });

// ── ① 成就表完整性 ─────────────────────────────────────────────────────
{
  assert('① 成就总数 = 19', ACHIEVEMENTS.length === 19, String(ACHIEVEMENTS.length));
  const ids = ACHIEVEMENTS.map(a => a.id);
  assert('① 成就 id 唯一', new Set(ids).size === ids.length, ids.join(','));
  assert('① 每项都有名称/说明/条件',
    ACHIEVEMENTS.every(a => typeof a.name === 'string' && a.name
      && typeof a.desc === 'string' && a.desc && a.cond && typeof a.cond === 'object'));
  assert('① 文本键表 = 19 × 2', ACHIEVEMENT_TEXT_KEYS.length === ACHIEVEMENTS.length * 2,
    String(ACHIEVEMENT_TEXT_KEYS.length));
  const base = ACHIEVEMENTS.filter(a => !a.requiresExtras);
  const industry = ACHIEVEMENTS.filter(a => a.requiresExtras && a.requiresExtras.join('+') === 'industry');
  const magic = ACHIEVEMENTS.filter(a => a.requiresExtras && a.requiresExtras.join('+') === 'magic');
  const both = ACHIEVEMENTS.filter(a => a.requiresExtras && a.requiresExtras.length === 2);
  assert('① 归属分组 = 基础 14 / 工业 2 / 魔法 2 / 双开 1',
    base.length === 14 && industry.length === 2 && magic.length === 2 && both.length === 1,
    `${base.length}/${industry.length}/${magic.length}/${both.length}`);
  assert('① 双开专属项 = 风压超载', both[0].id === 'overload');
  assert('① 首次进入三界的条件是 dim', ['into_nether', 'beyond_end', 'sky_dweller']
    .every(id => { const a = ACHIEVEMENTS.find(x => x.id === id); return a && typeof a.cond.dim === 'string'; }));
}

// ── ② 判定真值 ─────────────────────────────────────────────────────────
{
  const empty = { stats: createProgress().stats, dims: {}, flags: {} };
  assert('② 空快照零达成', evaluateAchievements(ACHIEVEMENTS, empty, [], BOTH).length === 0);

  const snap = {
    stats: {
      blocksBroken: 1, logsBroken: 1, trades: 0, machines: 0, machineOps: 0, spells: 0, tunes: 0,
      crafted: { crafting_table: 1, stone_pickaxe: 1, furnace: 1, white_bed: 1 },
      smelted: { iron_ingot: 1 },
      mined: { deepslate_diamond_ore: 1 },
    },
    dims: { nether: true },
    flags: { dragonDefeated: true },
  };
  const got = evaluateAchievements(ACHIEVEMENTS, snap, [], NONE_EXTRA_CONTENT).map(a => a.id);
  assert('② 基础条件命中对应成就（顺序同表）',
    ['first_steps', 'timber', 'workbench', 'stone_age', 'furnace_lit', 'iron_age', 'diamond', 'sound_sleep', 'into_nether', 'dragon_slayer']
      .every(id => got.includes(id)), got.join(','));
  assert('② 未满足条件不误判（交易/末地/天域/终局/额外内容）',
    !got.includes('barter') && !got.includes('beyond_end') && !got.includes('sky_dweller')
    && !got.includes('tide_listener') && !got.includes('tidework'));
  assert('② 一次性：已达成集合不再返回', evaluateAchievements(ACHIEVEMENTS, snap, got, NONE_EXTRA_CONTENT).length === 0);

  const p = createProgress();
  const first = evaluateAchievements(ACHIEVEMENTS, snap, p.achievements, NONE_EXTRA_CONTENT);
  for (const a of first) addUnlock(p, 'achievements', a.id);
  assert('② 达成写入集合', p.achievements.length === first.length && p.achievements.length > 0);
}

// ── ③ 额外内容闸口 ─────────────────────────────────────────────────────
{
  assert('③ 全关只显示基础 14 项', visibleAchievements(NONE_EXTRA_CONTENT).length === 14);
  assert('③ 工业开 = 14 + 2', visibleAchievements(INDUSTRY).length === 16);
  assert('③ 魔法开 = 14 + 2', visibleAchievements(MAGIC).length === 16);
  assert('③ 双开 = 19', visibleAchievements(BOTH).length === 19);

  const machineSnap = {
    stats: { ...createProgress().stats, machines: 3, machineOps: 2, spells: 5, tunes: 1 },
    dims: {}, flags: { overload: true },
  };
  const offIds = evaluateAchievements(ACHIEVEMENTS, machineSnap, [], NONE_EXTRA_CONTENT).map(a => a.id);
  assert('③ 全关世界统计再高也不解锁额外内容成就',
    !offIds.includes('tidework') && !offIds.includes('tideflow') && !offIds.includes('first_spell')
    && !offIds.includes('resonant') && !offIds.includes('overload'), offIds.join(','));
  const onIds = evaluateAchievements(ACHIEVEMENTS, machineSnap, [], BOTH).map(a => a.id);
  assert('③ 双开世界解锁对应成就',
    ['tidework', 'tideflow', 'first_spell', 'resonant', 'overload'].every(id => onIds.includes(id)), onIds.join(','));
  const industryOnlyIds = evaluateAchievements(ACHIEVEMENTS, machineSnap, [], INDUSTRY).map(a => a.id);
  assert('③ 只开工业：工业成就可达成，双开专属不可达成',
    industryOnlyIds.includes('tidework') && !industryOnlyIds.includes('first_spell')
    && !industryOnlyIds.includes('overload'), industryOnlyIds.join(','));
  assert('③ 未知内容 ID 永不启用',
    achievementEnabled({ id: 'x', requiresExtras: ['typo_extra'], name: 'n', desc: 'd', cond: { always: true } }, BOTH) === false);
  assert('③ 非法清单下带归属的成就不显示',
    visibleAchievements({ schema: 99 }).length === 14);
}

// ── ④ ProgressSystem 行为（stub 世界）──────────────────────────────────
{
  const makeGame = (extraContent) => {
    const notices = [];
    const game = {
      world: { extraContent, dimension: 'overworld', dragonDefeated: false, finaleDone: false },
      inventory: { slots: [] },
      noticeBanner: { push: (n) => notices.push(n) },
      guideScreen: { refreshIfVisible() {} },
    };
    return { game, notices };
  };

  const { game, notices } = makeGame(NONE_EXTRA_CONTENT);
  const sys = new ProgressSystem(game);
  sys.reset(null);
  sys.begin();
  const baseLen = notices.length;
  sys.onBlockBroken({ name: 'oak_log' });
  const added = notices.slice(baseLen);
  const achNotices = added.filter(n => n.kind === 'achievement');
  assert('④ 砍树同时达成两项成就（初次动手 + 第一根原木）', achNotices.length === 2, JSON.stringify(added.map(n => n.title)));
  assert('④ 成就横幅标题 = 成就名、说明 = 成就说明、kindText = 成就达成',
    achNotices.some(n => n.title === '初次动手' && n.desc === undefined && n.text === '破坏第一个方块')
    && achNotices.every(n => n.kindText === '成就达成'));
  assert('④ 统计写入进度', sys.state.stats.blocksBroken === 1 && sys.state.stats.logsBroken === 1);

  sys.onCraft('crafting_table', 1);
  assert('④ 合成工作台 → 成就', sys.state.achievements.includes('workbench'));
  sys.onSmelt('iron_ingot', 1);
  assert('④ 烧炼铁锭 → 铁器时代', sys.state.achievements.includes('iron_age'));
  sys.onTrade();
  assert('④ 交易 → 以物易物', sys.state.achievements.includes('barter'));

  game.world.dragonDefeated = true;
  sys.update(0.6);
  assert('④ 世界标记轮询 → 屠龙者', sys.state.achievements.includes('dragon_slayer'));

  // 额外内容世界：机器 / 施法 / 调谐 / 双开
  const { game: g2 } = makeGame(BOTH);
  const sys2 = new ProgressSystem(g2);
  sys2.reset(null);
  sys2.begin();
  assert('④ 双开世界开局不误解锁额外内容成就',
    !sys2.state.achievements.includes('tidework') && !sys2.state.achievements.includes('first_spell'));
  sys2.onBlockPlaced({ industryKind: 'boiler' });
  assert('④ 放置潮工机器 → 潮工开工', sys2.state.achievements.includes('tidework'));
  sys2.onMachineInteract();
  assert('④ 机器交互 → 传动不息', sys2.state.achievements.includes('tideflow'));
  sys2.onSpellCast('gale_step');
  assert('④ 施法 → 第一次施法', sys2.state.achievements.includes('first_spell'));
  sys2.onEchoTuned();
  assert('④ 调谐 → 与潮调谐', sys2.state.achievements.includes('resonant'));
  sys2.onSpellCast('gale_overload');
  assert('④ 风压超载 → 双开专属成就', sys2.state.achievements.includes('overload')
    && sys2.state.flags.overload === true);

  // 读档：成就保留且不再重复解锁
  const saved = sys2.serialize();
  const { game: g3, notices: n3 } = makeGame(BOTH);
  const sys3 = new ProgressSystem(g3);
  sys3.reset(saved);
  sys3.begin();
  assert('④ 读档保留成就且不重播', sys3.state.achievements.includes('overload') && n3.length === 0);
  sys3.onBlockPlaced({ industryKind: 'boiler' });
  assert('④ 已达成项不再重复触发横幅', n3.filter(n => n.kind === 'achievement').length === 0);
}

// ── ⑤ 手册成就页 ───────────────────────────────────────────────────────
{
  const guide = src('src/ui/GuideScreen.js');
  assert('⑤ 手册含成就页签渲染', /_renderAchievements\(\)/.test(guide) && /已达成 \{n\} \/ \{m\}/.test(guide));
  assert('⑤ 未达成显示 ??? 与未解锁', /isDone \? t\(a\.name\) : '\?\?\?'/.test(guide) && /isDone \? t\(a\.desc\) : t\('未解锁'\)/.test(guide));
  assert('⑤ 成就页按额外内容过滤', /ACHIEVEMENTS\.filter\(a => achievementEnabled\(a, extras\)\)/.test(guide));
  assert('⑤ 页签出现条件为成就页已接入', /_achievementsTabEnabled\(\)/.test(guide));
  const fmt = /head\.textContent = t\('已达成 \{n\} \/ \{m\}', \{ n: done, m: list\.length \}\);/.test(guide);
  assert('⑤ 计数行使用已达成 n / m', fmt);
}

// ── ⑥ 存档与导入 ───────────────────────────────────────────────────────
{
  const p = createProgress();
  addUnlock(p, 'achievements', 'timber');
  addUnlock(p, 'achievements', 'not_a_real_achievement');
  const norm = normalizeProgress(p, { tutorial: new Set(), achievements: new Set(ACHIEVEMENTS.map(a => a.id)) });
  assert('⑥ 规范化按定义表过滤未知成就 id', norm.achievements.length === 1 && norm.achievements[0] === 'timber');

  const save = normalizeSaveData({
    version: 2, extraContent: { schema: 1 },
    progress: { achievements: ['first_steps', 'timber'], stats: { blocksBroken: 2 } },
  });
  assert('⑥ 存档保留成就列表', save.progress.achievements.includes('first_steps') && save.progress.achievements.includes('timber'));
  const { data } = sanitizeSaveData({ version: 2, progress: { achievements: ['first_steps', 42, '__proto__'] } });
  assert('⑥ 导入净化只留字符串成就 id', data.progress.achievements.length === 1 && data.progress.achievements[0] === 'first_steps');
}

// ── ⑦ 事件接线绊线 ─────────────────────────────────────────────────────
{
  const furnace = src('src/ui/FurnaceScreen.js');
  assert('⑦ 熔炉取料上报烧炼', /this\.game\.progress\.onSmelt\(out\.name, take\)/.test(furnace));
  const magic = src('src/player/MagicSystem.js');
  assert('⑦ 施法成功上报', /g\.progress\.onSpellCast\(spellId\)/.test(magic));
  assert('⑦ 风压超载上报', /g\.progress\.onSpellCast\(OVERLOAD_SPELL_ID\)/.test(magic));
  assert('⑦ 仪台调谐上报', /g\.progress\.onEchoTuned\(\)/.test(magic));
  const industry = src('src/player/IndustrySystem.js');
  assert('⑦ 机器交互成功上报（单机与服务器回执共用 _settle）',
    /if \(g\.progress\) g\.progress\.onMachineInteract\(\);/.test(industry)
    && industry.indexOf('onMachineInteract') > industry.indexOf('_settle(res, inv = -1)'));
  const progress = src('src/player/ProgressSystem.js');
  assert('⑦ 成就横幅走同一条 noticeBanner 队列', /g\.noticeBanner\.push\(\{[\s\S]{0,160}kind: 'achievement'/.test(progress));
  assert('⑦ 成就音与章节音分开', /audio\.achievement\(\)/.test(progress) && /audio\.chapterUnlocked\(\)/.test(progress));
  const audio = src('src/audio/AudioEngine.js');
  assert('⑦ 音频引擎提供 achievement/chapterUnlocked', /achievement\(\) \{/.test(audio) && /chapterUnlocked\(\) \{/.test(audio));
}

// ── ⑧ 不解读世界观 ─────────────────────────────────────────────────────
{
  const BANNED = ['裂潮', '原初', '一潮三分', '誓约', '候潮', '潮冢', '拾遗者', '纪元', '末潮', '彼岸'];
  const hit = ACHIEVEMENT_TEXT_KEYS.filter(k => BANNED.some(w => k.includes(w)));
  assert('⑧ 成就文本不含世界观解读词', hit.length === 0, hit.join(' | '));
}

// ── ⑨ 文案与语言包（动态键已被 i18n-parity 登记）────────────────────────
{
  const parity = src('tests/i18n-parity.mjs');
  assert('⑨ i18n-parity 登记了成就文本键', /ACHIEVEMENT_TEXT_KEYS/.test(parity));
}
});

// ── build62-progress-lock ────────────────────────────────────────────────────────
await isolated(async () => {
// Build 62 ②：命令面板「锁定/解锁」教程与成就
// 断言：
//   ① ProgressState：locked 字段默认值 / 往返序列化 / 旧档缺省 false / 清空与移除
//   ② ProgressSystem：锁定=冻结核（清空 + 停止自动解锁），解锁全部=填满当前世界可见项
//   ③ 关键语义：锁定后即使条件已满足，事件/轮询也不会把解锁补回来（否则锁定形同虚设）
const { createProgress, normalizeProgress, serializeProgress, addUnlock, removeUnlock, clearUnlocks, setLocked } = await import('../src/core/ProgressState.js');
const { ProgressSystem } = await import('../src/player/ProgressSystem.js');
const { TUTORIAL_CHAPTERS, chapterEnabled } = await import('../src/core/Tutorial.js');
const { ACHIEVEMENTS, achievementEnabled } = await import('../src/core/Achievements.js');
const { ok, finish } = await import('./harness.mjs');

// ① 纯数据层
{
  const p = createProgress();
  ok(p.locked && p.locked.tutorial === false && p.locked.achievements === false, 'locked 默认全 false');

  addUnlock(p, 'tutorial', 'basics');
  addUnlock(p, 'achievements', 'first_steps');
  setLocked(p, 'tutorial', true);
  const round = normalizeProgress(JSON.parse(JSON.stringify(p)));
  ok(round.locked.tutorial === true, 'locked 往返序列化保留');
  ok(round.locked.achievements === false, '未冻结的类别不受影响');
  ok(round.tutorial.length === 1 && round.achievements.length === 1, '解锁列表往返保留');

  ok(clearUnlocks(p, 'tutorial') === 1, 'clearUnlocks 返回移除条数');
  ok(p.tutorial.length === 0, 'clearUnlocks 清空');
  ok(removeUnlock(p, 'achievements', 'first_steps') === true, 'removeUnlock 命中');
  ok(removeUnlock(p, 'achievements', 'first_steps') === false, 'removeUnlock 重复调用返回 false');
  ok(setLocked(p, 'bogus', true) === false, 'setLocked 拒绝未知类别');

  const legacy = normalizeProgress({ v: 1, tutorial: ['basics'] });
  ok(legacy.locked.tutorial === false && legacy.locked.achievements === false, '旧档缺 locked → 默认不冻结');
  ok(legacy.tutorial.length === 1, '旧档解锁列表不丢');

  const bad = normalizeProgress({ locked: { tutorial: 'yes', achievements: 1 } });
  ok(bad.locked.tutorial === false && bad.locked.achievements === false, '非法 locked 值被丢弃');
}

// ② 域层：冻结 / 解锁全部
{
  const game = {
    world: { extraContent: null, dragonDefeated: false, finaleDone: false },
    guideScreen: null,
    noticeBanner: { push() {} },
  };
  const ps = new ProgressSystem(game);
  ps.reset(null);

  // 条件满足（砍过木头）→ 静默结算应解锁「木材与工作台」
  ps.state.stats.logsBroken = 3;
  ps._evaluate(true);
  ok(ps.state.tutorial.includes('wood'), '条件满足自动解锁章节');

  // 锁定：清空 + 冻结
  ps.lockAll('tutorial');
  ok(ps.state.tutorial.length === 0, 'lockAll 清空解锁列表');
  ok(ps.isLocked('tutorial') === true, 'lockAll 置冻结');

  // 冻结后再结算：不会再被补回来（这是「锁定」与「单纯清空」的分水岭）
  ps._evaluate(true);
  ok(ps.state.tutorial.length === 0, '冻结后事件结算不再自动解锁');

  // 解锁全部：填满当前世界可见项并解冻
  const r = ps.unlockAll('tutorial');
  const visible = TUTORIAL_CHAPTERS.filter(ch => chapterEnabled(ch, null)).length; // 未启用额外内容的可见章节
  ok(r.total === visible, `unlockAll 覆盖全部可见章节（${r.total}）`);
  ok(ps.state.tutorial.length === visible, 'unlockAll 填满解锁列表');
  ok(ps.isLocked('tutorial') === false, 'unlockAll 解除冻结');

  // 解冻后恢复自动解锁：清空再结算应重新补回
  clearUnlocks(ps.state, 'tutorial');
  ps._evaluate(true);
  ok(ps.state.tutorial.length > 0, '解冻后恢复自动解锁');

  // 成就类别同口径
  ps.lockAll('achievements');
  ok(ps.isLocked('achievements') === true && ps.state.achievements.length === 0, '成就锁定同样清空并冻结');
  const ra = ps.unlockAll('achievements');
  ok(ra.total === ACHIEVEMENTS.filter(a => achievementEnabled(a, null)).length, '成就解锁全部只覆盖当前世界可见项');
}

// ③ 序列化：冻结状态进存档
{
  const game = { world: { extraContent: null }, guideScreen: null, noticeBanner: { push() {} } };
  const ps = new ProgressSystem(game);
  ps.reset(null);
  ps.lockAll('achievements');
  const saved = ps.serialize();
  ok(saved.locked.achievements === true, '冻结状态进存档字段');
  const ps2 = new ProgressSystem(game);
  ps2.reset(saved);
  ok(ps2.isLocked('achievements') === true, '读档后冻结状态保持');
}
});

finish('gameplay-systems');
