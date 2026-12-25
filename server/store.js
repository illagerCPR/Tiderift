// store.js -- 房间世界落盘：server/world/<房间名>.json 读写
// 服务器重启后从磁盘恢复各房间（方块账本/掉落物/种子/时间/计数器），实现"重启不丢世界"
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// 数据根目录：默认 server/world（本地开发与测试依赖该默认值，勿改）；
// Docker 部署用 TIDERIFT_DATA_DIR 指到挂载卷（世界与配置同卷，避免 config.json 挂载被建成目录）。
const DEFAULT_DIR = process.env.TIDERIFT_DATA_DIR
  ? path.join(process.env.TIDERIFT_DATA_DIR, 'world')
  : path.join(path.dirname(fileURLToPath(import.meta.url)), 'world');

// 孤立代理项（截断 emoji 等留下的半个代理对）统一替换为 U+FFFD。
// Buffer.from 会把任何孤立代理项按替换字符编码，两个不同的孤立代理项会落到同一个文件名
// （破坏 roomFileName 的单射性）；内存房间名（normalizeRoomName / Room 构造器）与落盘文件名
// 共用这一口径，撞名的房间会在内存里先合并，而不是各占一个 key 互相覆盖存档。
// 注意顺序：先截断再 well-form（截断本身可能切出孤立代理项）。
export function toWellFormedText(s) {
  return String(s).replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]|[\uD800-\uDFFF]/g, (m) => (m.length === 2 ? m : '\uFFFD'));
}

// 房间名 -> 安全文件名（字母/数字/下划线/连字符/中文保留，其余按 UTF-8 字节百分号编码，空名回退 default）。
// Build 65 R8：原实现把所有非法字符替换为 _，导致 a:b 与 a_b 落到同一文件、跨房间覆盖；
// 编码口径是单射的（% 本身也会编码为 %25），先截断 40 字符与内存房间名口径一致。
export function roomFileName(name) {
  const s = toWellFormedText((String(name || '').trim() || 'default').slice(0, 40));
  let out = '';
  for (const ch of s) {
    if (/^[A-Za-z0-9_\u4e00-\u9fa5-]$/.test(ch)) { out += ch; continue; }
    for (const b of Buffer.from(ch, 'utf8')) out += '%' + b.toString(16).toUpperCase().padStart(2, '0');
  }
  return out || 'default';
}

// 旧版有损文件名口径：仅用于兼容读取升级前已存在的世界/档案文件（并校验快照 name 防撞名串档）
function legacyRoomFileName(name) {
  const s = String(name || '').trim() || 'default';
  return s.replace(/[^\w\u4e00-\u9fa5-]/g, '_').slice(0, 40);
}

function worldFileOf(name, dir, legacy = false) {
  return path.join(dir, (legacy ? legacyRoomFileName(name) : roomFileName(name)) + '.json');
}
function profilesFileOf(name, dir, legacy = false) {
  return path.join(dir, 'players', (legacy ? legacyRoomFileName(name) : roomFileName(name)) + '.players.json');
}
// 旧世界快照确实属于该房间名时才认旧文件（旧映射非单射，避免把撞名房间的档读进来）
function legacyBelongsTo(name, dir) {
  const legacyWorld = worldFileOf(name, dir, true);
  if (!fs.existsSync(legacyWorld)) return false;
  try {
    const snap = JSON.parse(fs.readFileSync(legacyWorld, 'utf8'));
    return !!snap && snap.name === (String(name || '').trim() || 'default');
  } catch {
    return false;
  }
}

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

// S3：原子落盘——先写同目录临时文件再 rename 替换，避免写入中途崩溃/掉电留下截断档（截断档=静默丢档）
export function writeFileAtomic(file, text) {
  const tmp = `${file}.tmp`;
  try {
    fs.writeFileSync(tmp, text, 'utf8');
    fs.renameSync(tmp, file);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch {}
    throw e;
  }
}

// 房间世界快照（纯数据，saveRoom 与 Idea-4B 备份导出共用）
// 快照 V2（M4）：blocks/containers 按维度分桶 {dim: [entries]}；旧格式由 Room.restore 迁移
export function roomSnapshot(room) {
  const dimensionBlocks = {};
  for (const [dim, m] of room.dimensionBlocks) dimensionBlocks[dim] = [...m.entries()];
  const dimensionContainers = {};
  for (const [dim, m] of room.dimensionContainers) dimensionContainers[dim] = [...m.entries()];
  // B36 F-2：熔炉账本（dim -> [[key, {input,fuel,output,burnTime,burnMax,cookTime}]）
  // 对不完整房间对象鲁棒：单测/备份导出路径可能只提供账本字段的子集
  const dimensionFurnaces = {};
  for (const [dim, m] of (room.dimensionFurnaces || new Map())) dimensionFurnaces[dim] = [...m.entries()];
  // B51 R3：潮工机器账本（dim -> [[key, {kind,input/fuel/water/output,progress/burnTime}]）
  const dimensionIndustry = {};
  for (const [dim, m] of (room.dimensionIndustry || new Map())) dimensionIndustry[dim] = [...m.entries()];
  return {
    name: room.name,
    seed: room.seed,
    biomeScale: room.biomeScale || null, // 群系规模档位（旧快照无字段 → restore 回落 null→small）
    // B51：额外内容世界清单（首次开房固定；旧快照无字段 → restore 回落双关；
    // 未知 schema 的快照由 Room.restore 标记 extraBroken 并拒绝加入，不静默降级）
    extraContent: room.extraContent || null,
    time: room.time,
    aetherDusk: !!room.aetherDusk, // 天域复潮状态（批次 D，旧快照无字段 → restore 回落 false）
    finaleOffered: !!room.finaleOffered, // 终局篇 F3：候潮/听潮状态（单向开关落盘）
    finalePos: room.finalePos || null,
    finaleDone: !!room.finaleDone,
    nextDropId: room.nextDropId,
    nextMobId: room.nextMobId,
    dimensionBlocks,
    dimensionContainers,
    dimensionFurnaces,
    dimensionIndustry,
    drops: [...room.drops.entries()].map(([id, d]) => ({ id, ...d })),
    // B34-A：四界游记房间共享标记（个人标记不入账，只有明确分享过的才在这里）
    // 对不完整房间对象鲁棒：单测/备份导出路径可能只提供账本字段的子集
    journalMarkers: room.journalMarkers ? [...room.journalMarkers.values()] : [],
    nextJournalMarkerId: room.nextJournalMarkerId || 1,
    // B34-B：天域旧航路航标进度（[ ["ax,az", {stage, byName}], ... ]）
    // 同样对不完整房间对象鲁棒：单测/备份导出路径可能只提供账本字段的子集
    waymarks: room.waymarks ? [...room.waymarks.entries()] : [],
    // B34-C：御风赛道定义（[{id,name,dim,mode,revision,byId,byName,points}]）与逐人最佳成绩（[["id#rev#byId", ms, byName]]）
    races: room.races ? [...room.races.values()] : [],
    raceRecords: room.raceRecords ? [...room.raceRecords.entries()].map(([key, v]) => [key, v.ms, v.byName]) : [],
    // Build 35 E：房间共享蓝图账本（只保存服务端清洗后的权威对象）。
    blueprints: room.blueprints ? [...room.blueprints.values()] : [],
    // B35 D：遗迹解开账本（{ key: {state, byName, at} }）与领取记录（[["key", byId, byName, at]]）。
    // 对不完整房间对象鲁棒：单测/备份导出路径可能只提供账本字段的子集。
    ruins: room.ruins ? Object.fromEntries(room.ruins) : {},
    ruinClaims: room.ruinClaims ? [...room.ruinClaims.entries()].map(([key, v]) => [key, v.byId, v.byName, v.at]) : [],
    savedAt: Date.now(),
  };
}

// 将房间世界写入磁盘 <dir>/<房间名>.json
export function saveRoom(room, dir = DEFAULT_DIR) {
  ensureDir(dir);
  const data = roomSnapshot(room);
  writeFileAtomic(worldFileOf(room.name, dir), JSON.stringify(data, null, 2));
}

// 坏档归档：移入 <dir>/corrupt/（默认即 server/world/corrupt/，跑批 rm -rf server/world 一并清理）
function archiveCorrupt(dir, file, reason) {
  const target = path.join(dir, 'corrupt', `${file.replace(/\.json$/, '')}-${Date.now()}.json`);
  try {
    ensureDir(path.dirname(target));
    fs.renameSync(path.join(dir, file), target);
    console.error(`[世界] 坏档 ${file}（${reason}）已归档到 ${target}`);
  } catch (e) {
    console.error(`[世界] 坏档 ${file}（${reason}）归档失败: ${e.message}`);
  }
}

// S2：快照形状校验——内层 entries/containers/drops 必须为数组，否则 Room.restore 迭代时抛 TypeError 崩服
export function isRoomSnapshot(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  if (typeof data.name !== 'string' || !Number.isInteger(data.seed)) return false;
  for (const key of ['dimensionBlocks', 'dimensionContainers', 'dimensionFurnaces']) {
    const bucket = data[key];
    if (bucket === undefined) continue;
    if (!bucket || typeof bucket !== 'object' || Array.isArray(bucket)) return false;
    for (const entries of Object.values(bucket)) if (!Array.isArray(entries)) return false;
  }
  for (const key of ['blocks', 'containers', 'drops', 'journalMarkers', 'waymarks', 'races', 'raceRecords', 'blueprints', 'ruinClaims']) { // 含 V1 平铺旧格式（restore 回退分支同样要迭代）
    if (data[key] !== undefined && !Array.isArray(data[key])) return false;
  }
  // B35 D：遗迹账本是对象映射（旧快照无该字段 → 回落空表）
  if (data.ruins !== undefined && (!data.ruins || typeof data.ruins !== 'object' || Array.isArray(data.ruins))) return false;
  return true;
}

// 读取磁盘上全部房间快照（原始对象数组，恢复逻辑在 Room.restore）
// 坏档（解析失败/形状非法）移入 corrupt/ 保留现场并报警，既不让畸形档流进 restore，也不静默丢档
export function loadRooms(dir = DEFAULT_DIR) {
  const rooms = [];
  if (!fs.existsSync(dir)) return rooms;
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.json')) continue;
    let data = null;
    try {
      data = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    } catch (e) {
      archiveCorrupt(dir, f, `JSON 解析失败: ${e.message}`);
      continue;
    }
    if (!isRoomSnapshot(data)) {
      archiveCorrupt(dir, f, '快照结构非法');
      continue;
    }
    rooms.push(data);
  }
  return rooms;
}

// Build 65 R8：按房间名只读取单个世界存档（不再全量解析目录里的所有房间）
// 坏档同样移入 corrupt/ 归档；不存在返回 null。兼容旧版有损文件名（仅当快照 name 匹配）。
export function loadRoomSnapshot(name, dir = DEFAULT_DIR) {
  let target = worldFileOf(name, dir);
  if (!fs.existsSync(target)) {
    const legacy = worldFileOf(name, dir, true);
    if (legacy === target || !legacyBelongsTo(name, dir)) return null;
    target = legacy;
  }
  let data = null;
  try {
    data = JSON.parse(fs.readFileSync(target, 'utf8'));
  } catch (e) {
    archiveCorrupt(dir, path.basename(target), `JSON 解析失败: ${e.message}`);
    return null;
  }
  if (!isRoomSnapshot(data)) {
    archiveCorrupt(dir, path.basename(target), '快照结构非法');
    return null;
  }
  return data;
}

// 磁盘存档原文（管理面板备份导出用；同样只读该房间这一份，并尊重 TIDERIFT_DATA_DIR）
export function loadRoomSnapshotText(name, dir = DEFAULT_DIR) {
  let target = worldFileOf(name, dir);
  if (!fs.existsSync(target)) {
    const legacy = worldFileOf(name, dir, true);
    if (legacy === target || !legacyBelongsTo(name, dir)) return null;
    target = legacy;
  }
  try { return fs.readFileSync(target, 'utf8'); } catch { return null; }
}

// 房间是否在磁盘上留有数据（世界存档/玩家档案/备份任一项；供空房回收后的删房 API 判定存在性）
export function roomDataExists(name, dir = DEFAULT_DIR) {
  if (fs.existsSync(worldFileOf(name, dir)) || fs.existsSync(profilesFileOf(name, dir))) return true;
  if (legacyBelongsTo(name, dir) &&
      (fs.existsSync(worldFileOf(name, dir, true)) || fs.existsSync(profilesFileOf(name, dir, true)))) return true;
  return listBackups(name, dir).length > 0;
}

// 删除某房间的世界存档（供测试/管理使用）
export function deleteRoomFile(name, dir = DEFAULT_DIR) {
  try { fs.unlinkSync(worldFileOf(name, dir)); } catch {}
  // 旧文件名仅在快照 name 匹配时清理，避免误删撞名房间的档
  const legacy = worldFileOf(name, dir, true);
  if (legacy !== worldFileOf(name, dir) && legacyBelongsTo(name, dir)) {
    try { fs.unlinkSync(legacy); } catch {}
  }
}

// ---- Idea-3C：玩家档案（server/world/players/<房间名>.players.json）----
// 独立目录存储：档案高频写（每 10s 脏刷新 + 退房即写），与房间世界快照分离避免写放大。
// 结构：{ 昵称: { inventory, position, dim, health, food, saturation, xp, xpLevel, savedAt } }

export function loadPlayerProfiles(roomName, dir = DEFAULT_DIR) {
  const file = profilesFileOf(roomName, dir);
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  } catch {
    // 不存在/损坏 → 尝试旧文件名（仅旧世界快照确实属于该房间名时，防撞名串档）
    const legacy = profilesFileOf(roomName, dir, true);
    if (legacy !== file && legacyBelongsTo(roomName, dir)) {
      try {
        const data = JSON.parse(fs.readFileSync(legacy, 'utf8'));
        return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
      } catch { /* 回退空档案 */ }
    }
    return {}; // 首次进房即建档
  }
}

export function savePlayerProfiles(roomName, profiles, dir = DEFAULT_DIR) {
  const playersDir = path.join(dir, 'players');
  if (!fs.existsSync(playersDir)) fs.mkdirSync(playersDir, { recursive: true });
  const file = profilesFileOf(roomName, dir);
  writeFileAtomic(file, JSON.stringify(profiles, null, 2));
}

export function deletePlayerProfiles(roomName, dir = DEFAULT_DIR) {
  try { fs.unlinkSync(profilesFileOf(roomName, dir)); } catch {}
  const legacy = profilesFileOf(roomName, dir, true);
  if (legacy !== profilesFileOf(roomName, dir) && legacyBelongsTo(roomName, dir)) {
    try { fs.unlinkSync(legacy); } catch {}
  }
}

// ---- Idea-4B：世界备份（<dir>/backups/<房间名>-<毫秒时间戳>.json）----

// 备份目录路径（懒建）
function backupsDir(dir) {
  const d = path.join(dir, 'backups');
  if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
  return d;
}

// 将房间当前世界快照写入备份目录，返回备份文件名（<safe>-<ts>.json）
export function backupRoom(room, dir = DEFAULT_DIR) {
  const ts = Date.now();
  const file = `${roomFileName(room.name)}-${ts}.json`;
  writeFileAtomic(path.join(backupsDir(dir), file), JSON.stringify(roomSnapshot(room), null, 2));
  return file;
}

// 列出某房间的备份（按时间戳降序，最新在前），项 {file, ts}
export function listBackups(roomName, dir = DEFAULT_DIR) {
  const prefix = roomFileName(roomName) + '-';
  const d = path.join(dir, 'backups');
  if (!fs.existsSync(d)) return [];
  const out = [];
  for (const f of fs.readdirSync(d)) {
    if (!f.startsWith(prefix) || !f.endsWith('.json')) continue;
    // Build 65 R8：前缀后的剩余部分必须全是毫秒时间戳数字，避免 room 的备份匹配到 room-1 的备份
    const rest = f.slice(prefix.length, -'.json'.length);
    if (!/^\d+$/.test(rest)) continue;
    out.push({ file: f, ts: Number(rest) });
  }
  return out.sort((a, b) => b.ts - a.ts);
}

// 修剪备份：只保留最新 keep 份，返回删除的文件名数组
export function pruneBackups(roomName, keep, dir = DEFAULT_DIR) {
  const list = listBackups(roomName, dir);
  const removed = [];
  for (let i = keep; i < list.length; i++) {
    try { fs.unlinkSync(path.join(dir, 'backups', list[i].file)); removed.push(list[i].file); } catch {}
  }
  return removed;
}
