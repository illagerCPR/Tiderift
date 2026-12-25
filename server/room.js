// room.js -- 房间管理：玩家集合 + 维度化方块账本 + 消息路由（多房间，世界按房间名隔离）
// 职责：方块仲裁(last-write-wins)、玩家状态中继、host 权限（改模式/设时间）、世界落盘回调
// 阶段 3：每个房间独立持有世界（seed/blocks/drops/时间），变更即落盘，服务器重启后可恢复
// M4：方块/容器账本按维度分桶（同坐标跨维互不干扰）；掉落物/怪物/状态广播按维度过滤
import { MSG } from './protocol.js';
import { DIMENSIONS, DEFAULT_DIMENSION } from '../src/core/dimensions.js';
import { safeBiomeScale } from '../src/world/biomes.js';
import { CHUNK_HEIGHT } from '../src/core/Chunk.js';
import { toWellFormedText } from './store.js';
// B35 D：遗迹键/维度作用域与客户端共用同一份纯模块（服务器不重复实现一套键规则）
import { isValidRuinKey, parseRuinKey, ruinKindForDim, RUIN_LIMIT, RUIN_NAME_MAX } from '../src/core/Ruins.js';
// B36 F-1：漏斗搬运——方块 id 表与纯搬运算法（服务器权威 tick；客户端只播动画不本地转移）
import { tickHopperFlow, hopperFacingOf, isHopperId, isFilterHopperId, isContainerId, harvesterFacingOf, FLOW_HOPPER_LIMIT, FLOW_HOT_MS } from './flow.js';
import { insertAllIntoSlots } from '../src/core/Harvester.js';
// B36 F-2：熔炉账本——方块 id 表与烧炼推进纯算法（服务器权威进度；客户端只显示不推进）
import { tickFurnaceState, emptyFurnaceState, furnaceInfoOf, isFurnaceId, furnaceBlockId, FURNACE_LIMIT, FURNACE_SYNC_MS } from './furnace.js';
// B51 R3：潮工机器——id 表 + 纯算法（服务器权威推进；客户端只显示）
import {
  tickIndustry, buildNetworks, applyIndustryAction, emptyStateFor, sanitizeMachineState,
  machineSig, spillStacks, industryKindOf, isIndustryId, INDUSTRY_BLOCK_LIMIT, INDUSTRY_SYNC_MS,
  projectedNetworkSize, NETWORK_MAX_NODES,
  netInfoFor, toggleClutch, setClutchPowered, isMachineSlot,
  industryAllowedIn, addOverload, overloadOfKey, attachOverloads,
} from './industry.js';

// B38 L2：消息速率统计（出向计数；与 index.mjs 共用同一份进程级单例）
import { roomStats } from './stats.js';
// B51 R4：四潮回响——法术表与形状校验（本机权威、服务器只做启用/形状/频率硬约束）
import { sanitizeCast, spellDef, isMagicId, MAGIC_PVP_DAMAGE_CAP, checkOverload } from './magic.js';
import { OVERLOAD_SPELL_ID } from '../src/content/magic/defs.js';
// B63：表情动作 id 白名单（与客户端同一份纯模块——服务器只转发合法 id，不解算姿态）
import { isEmoteId } from '../src/entity/anim/Emotes.js';

// B51：额外内容世界清单（与客户端共用同一份纯模块：规范化/启用列表/序列化）
import {
  normalizeExtraContent, serializeExtraContent, enabledExtras,
  EXTRA_CONTENT_SCHEMA, EXTRA_LABEL_KEYS, NONE_EXTRA_CONTENT,
} from '../src/content/ExtraContent.js';

// B38 L3：队伍人数上限（加入时校验；op/配置不入库，保持会话级简单语义）
const TEAM_LIMIT = 8;
// R2：房间级资源上限——房内队伍总数、容器账本条目、掉落物账本条目（防止刷包把内存/快照打满）
export const TEAM_ROOM_LIMIT = 64;
export const CONTAINER_LIMIT = 1024;
export const DROP_LIMIT = 1024;
// S9：账本回放打包粒度（每块最多 512 格，形状与客户端 BLOCK_CHANGE_BATCH 消费一致）
const REPLAY_CHUNK = 512;
// S9：单连接发送缓冲背压阈值（超过则让出事件循环等排空，不丢账本项）
const REPLAY_BACKPRESSURE_BYTES = 1024 * 1024;

// 安全整数/浮点转换，防脏包（Build 65 R8：只接受 typeof number，避免 null→0、"12"→12、true→1 混过）
function safeInt(v, fallback = 0) {
  return typeof v === 'number' && Number.isInteger(v) && Math.abs(v) <= 30000000 ? v : fallback;
}
function safeNum(v, fallback = 0) {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}
// 方块坐标守卫（与客户端 isNetBlockPos 同口径）：x/z 与 safeInt 同界（±3000 万），y 必须在
// 世界高度内 [0, CHUNK_HEIGHT)。越界 y 客户端本来就会丢弃，若服务器仍收进账本，这些永远
// 无法被正常挖掉的条目会永久留在存档里，并随每次进房回放反复下发给所有加入者。
function isWorldPos(x, y, z) {
  return Number.isInteger(x) && Number.isInteger(z) &&
    Math.abs(x) <= 30000000 && Math.abs(z) <= 30000000 &&
    Number.isInteger(y) && y >= 0 && y < CHUNK_HEIGHT;
}
// S2：快照内层账本条目必须是 [键, 值] 数组（畸形档里的 null/数字条目会让解构抛 TypeError）
function safeEntries(v) {
  return Array.isArray(v) ? v.filter((e) => Array.isArray(e) && typeof e[0] === 'string') : [];
}
// S2：坏档告警（畸形快照跳过坏项，不再抛异常崩服）
function warnBadSnapshot(roomName, what) {
  console.warn(`[世界] 房间「${roomName}」快照 ${what}，已跳过`);
}

// Idea-2C：内容跟随物品（潜影盒）——27 槽数组，槽 = null 或 {name,count}；
// 嵌套 data（盒中盒，原版同样禁止）或任一槽非法 → 整体拒绝（视为普通物品）
function sanitizeItemData(v) {
  if (v === undefined || v === null) return null;
  if (!Array.isArray(v) || v.length === 0 || v.length > 27) return null;
  const out = [];
  for (let i = 0; i < v.length; i++) {
    const s = v[i];
    if (!s) { out.push(null); continue; }
    if (typeof s !== 'object' || !s.name || s.data != null) return null;
    const name = String(s.name).slice(0, 32);
    const count = safeInt(s.count, 1);
    if (count < 1) return null;
    out.push({ name, count: Math.min(64, count) });
  }
  return out;
}

// Idea-3C：玩家档案校验——整体通过才收录（任一字段非法 → 整体拒绝，防半套档案污染）。
// 数值一律 typeof number 强校验：JSON 的 NaN/Infinity 序列化为 null，若走 Number(null)=0
// 强转会被洗成合法值（Idea-2B 同款陷阱），这里直接拒绝。
function sanitizeSlotArray(v, maxSlots) {
  if (v === undefined || v === null) return null;
  if (!Array.isArray(v) || v.length > maxSlots) return null;
  const out = [];
  for (let i = 0; i < maxSlots; i++) {
    const s = v[i];
    if (!s) { out.push(null); continue; }
    if (typeof s !== 'object' || typeof s.n !== 'string') return null;
    if (typeof s.c !== 'number' || !Number.isInteger(s.c) || s.c < 1 || s.c > 64) return null;
    const slot = { n: s.n.slice(0, 64), c: s.c };
    if (s.d != null) {
      const d = sanitizeItemData(s.d);
      if (d === null) return null; // 嵌套 data 等非法 → 整档拒绝
      slot.d = d;
    }
    out.push(slot);
  }
  return out;
}

function profileNum(v, lo, hi) {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) return null;
  return v;
}

export function sanitizePlayerProfile(v) {
  if (!v || typeof v !== 'object') return null;
  const inv = v.inventory && typeof v.inventory === 'object' ? v.inventory : {};
  const slots = sanitizeSlotArray(inv.slots, 36);
  const armor = sanitizeSlotArray(inv.armor, 4);
  if (slots === null || armor === null) return null;
  const pos = v.position && typeof v.position === 'object' ? v.position : {};
  const px = profileNum(pos.x, -30000000, 30000000);
  const py = profileNum(pos.y, -300, 1000);
  const pz = profileNum(pos.z, -30000000, 30000000);
  if (px === null || py === null || pz === null) return null;
  const health = profileNum(v.health, 0, 20);
  const food = profileNum(v.food, 0, 20);
  const saturation = profileNum(v.saturation, 0, 20);
  const xp = profileNum(v.xp, 0, 30000000);
  const xpLevel = profileNum(v.xpLevel, 0, 1000);
  // B51 R4：回响（缺省 0；旧档案无字段 → 0，不报错）
  const echo = v.echo === undefined ? 0 : profileNum(v.echo, 0, 100);
  if (health === null || food === null || saturation === null || xp === null || xpLevel === null || echo === null) return null;
  return {
    inventory: { slots, armor },
    position: { x: px, y: py, z: pz },
    dim: typeof v.dim === 'string' && v.dim ? v.dim.slice(0, 16) : 'overworld',
    health, food, saturation, xp, xpLevel, echo,
    savedAt: Date.now(),
  };
}

// ---- B34-A：四界游记共享标记（房间权威账本）----
// 上限与客户端 src/core/Journal.js 对齐：全局 256 条、label 48 字符、owner 24 字符、颜色 #rrggbb
const JOURNAL_MARKER_LIMIT = 256;
const JOURNAL_MARKER_LABEL_MAX = 48;
const JOURNAL_MARKER_OWNER_MAX = 24;
const JOURNAL_MARKER_COORD_MAX = 30000000;
const JOURNAL_MARKER_ID_RE = /^[a-z0-9-]{1,48}$/i;
const JOURNAL_MARKER_COLOR_RE = /^#[0-9a-f]{6}$/i;
const JOURNAL_MARKER_DEFAULT_COLOR = '#f4ca64'; // 与客户端 Journal.sanitizeMarker 的回落色一致
// 分享/删除写入节流：令牌桶突发 90 条 + 每分钟补 30 条（与 chat 档同量级）。
// 未登记进 server/ratelimit.js 的 tierOf（该文件与 config.js 不在 B34-A 可改范围），
// 服务端硬上限（坐标/文本/数量）仍由本文件独立执行，不依赖限速档。
const JOURNAL_BUCKET_CAP = 90;
const JOURNAL_BUCKET_PER_MIN = 30;

// 去控制字符 + trim + 截断（与 src/core/Journal.js 的 cleanText 同口径）
function cleanJournalText(value, max) {
  return String(value == null ? '' : value).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);
}

// 坐标：严格 typeof number + 有限 + |v| <= 30000000（不接受字符串强转）
function journalCoord(v) {
  return typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= JOURNAL_MARKER_COORD_MAX ? v : null;
}

// 维度：只认注册表中 implemented 的维度（未实现/未知维度直接拒绝，不回退主世界）
function journalDim(dim) {
  const d = DIMENSIONS[dim];
  return d && d.implemented ? dim : null;
}

// 客户端字段一律不信任：维度白名单 / 有限坐标 / 文本清洗 / 颜色格式；label 清洗后为空视为非法
export function sanitizeJournalMarker(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const dim = journalDim(raw.dim);
  if (!dim) return null;
  const x = journalCoord(raw.x), y = journalCoord(raw.y), z = journalCoord(raw.z);
  if (x === null || y === null || z === null) return null;
  const label = cleanJournalText(raw.label, JOURNAL_MARKER_LABEL_MAX);
  if (!label) return null;
  const color = typeof raw.color === 'string' && JOURNAL_MARKER_COLOR_RE.test(raw.color)
    ? raw.color : JOURNAL_MARKER_DEFAULT_COLOR;
  return { dim, x, y, z, label, color };
}

// 快照恢复用：客户端字段同样清洗，另要求服务端 id / ownerId / owner 形状合法（坏项跳过，不崩服）
function sanitizeStoredJournalMarker(raw) {
  const marker = sanitizeJournalMarker(raw);
  if (!marker || typeof raw.id !== 'string' || !JOURNAL_MARKER_ID_RE.test(raw.id)) return null;
  const ownerId = Number.isInteger(raw.ownerId) && raw.ownerId > 0 ? raw.ownerId : 0;
  return { id: raw.id, ...marker, ownerId, owner: cleanJournalText(raw.owner, JOURNAL_MARKER_OWNER_MAX) };
}

// 幂等去重键：同一 owner 的同维度同坐标同文本 = 同一条标记（重复分享不再入账）
function journalContentKey(ownerId, marker) {
  return `${ownerId}|${marker.dim}|${marker.x}|${marker.y}|${marker.z}|${marker.label}`;
}

// 写入节流（桶挂在连接对象 player 上，与服务端其余限速同思路；超限静默丢包）
function allowJournalWrite(player, now = Date.now()) {
  let b = player._journalBucket;
  if (!b) b = player._journalBucket = { tokens: JOURNAL_BUCKET_CAP, last: now };
  const elapsed = Math.max(0, now - b.last);
  if (elapsed > 0) {
    b.tokens = Math.min(JOURNAL_BUCKET_CAP, b.tokens + (elapsed / 60000) * JOURNAL_BUCKET_PER_MIN);
    b.last = now;
  }
  if (b.tokens < 1) return false;
  b.tokens -= 1;
  return true;
}

// ---- B34-B：天域旧航路航标进度（房间权威账本）----
// 上限与客户端 src/core/Waymarks.js 对齐：96 座塔、阶段 1..3、归属名 24 字符。
// 键 = "锚点x,锚点z"：维度固定天域、结构类型固定 aether_tower，由客户端结构记录保证。
const WAYMARK_LIMIT = 96;
const WAYMARK_STAGE_LIMIT = 3;
const WAYMARK_OWNER_MAX = 24;
const WAYMARK_COORD_MAX = 30000000;
const WAYMARK_KEY_RE = /^-?\d{1,9},-?\d{1,9}$/;
// 提交节流：令牌桶突发 30 次 + 每分钟补 15 次（三阶段提交是低频操作，超限静默丢弃）
const WAYMARK_BUCKET_CAP = 30;
const WAYMARK_BUCKET_PER_MIN = 15;

// 锚点键：严格 "整数,整数" 字符串，不接受浮点/科学计数法/其它形态
export function sanitizeWaymarkKey(key) {
  if (typeof key !== 'string' || !WAYMARK_KEY_RE.test(key)) return null;
  const [rawX, rawZ] = key.split(',');
  const ax = Number(rawX), az = Number(rawZ);
  if (!Number.isInteger(ax) || !Number.isInteger(az)) return null;
  if (Math.abs(ax) > WAYMARK_COORD_MAX || Math.abs(az) > WAYMARK_COORD_MAX) return null;
  return `${ax},${az}`;
}

// 阶段：只认 1..3 的整数（0/越界/字符串强转一律非法）
export function cleanWaymarkStage(value) {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= WAYMARK_STAGE_LIMIT ? n : 0;
}

// 快照恢复：[key, {stage, byName}] —— 键与阶段都合法才收，坏项跳过不崩服
function sanitizeStoredWaymark(entry) {
  if (!Array.isArray(entry) || entry.length < 2) return null;
  const key = sanitizeWaymarkKey(entry[0]);
  const value = entry[1] && typeof entry[1] === 'object' ? entry[1] : {};
  const stage = cleanWaymarkStage(value.stage);
  if (!key || !stage) return null;
  return [key, { stage, byName: cleanJournalText(value.byName, WAYMARK_OWNER_MAX) }];
}

function allowWaymarkWrite(player, now = Date.now()) {
  let b = player._waymarkBucket;
  if (!b) b = player._waymarkBucket = { tokens: WAYMARK_BUCKET_CAP, last: now };
  const elapsed = Math.max(0, now - b.last);
  if (elapsed > 0) {
    b.tokens = Math.min(WAYMARK_BUCKET_CAP, b.tokens + (elapsed / 60000) * WAYMARK_BUCKET_PER_MIN);
    b.last = now;
  }
  if (b.tokens < 1) return false;
  b.tokens -= 1;
  return true;
}


// ---- B35 D：可动手解开的遗迹（房间权威账本）----
// 判定在客户端（读本地世界），服务器只管「键是否合法 + 维度是否对得上 + 单向入账 + 领取去重」。
// 上限与客户端 src/core/Ruins.js 同口径：96 处机关 / 昵称 24 字 / 坐标 |v| ≤ 30000000。
const RUIN_COORD_MAX = 30000000;
// 写入节流：令牌桶突发 20 次 + 每分钟补 10 次（与 waymarks/races/blueprints 同口径）
const RUIN_BUCKET_CAP = 20;
const RUIN_BUCKET_PER_MIN = 10;

// 键校验：格式由共享纯模块把关，这里再补坐标量级与「类型必须属于该维度」两条服务器硬约束
export function sanitizeRuinKey(raw) {
  if (typeof raw !== 'string' || !isValidRuinKey(raw)) return '';
  const parsed = parseRuinKey(raw);
  if (!parsed) return '';
  if (Math.abs(parsed.ax) > RUIN_COORD_MAX || Math.abs(parsed.az) > RUIN_COORD_MAX) return '';
  if (ruinKindForDim(parsed.dim) !== parsed.kind) return '';
  return raw;
}

// 快照恢复：[key, {state, byName, at}] 形状不合法一律跳过（旧快照无该字段 → 空表，不崩服）
function sanitizeStoredRuin(entry) {
  if (!Array.isArray(entry) || entry.length < 2) return null;
  const key = sanitizeRuinKey(entry[0]);
  if (!key) return null;
  const value = entry[1] && typeof entry[1] === 'object' ? entry[1] : {};
  return [key, {
    state: 'solved',
    byName: cleanJournalText(value.byName, RUIN_NAME_MAX),
    at: Number.isFinite(value.at) ? Math.max(0, Math.floor(value.at)) : 0,
  }];
}

// 领取记录恢复：[key, byId, byName, at]（坏项跳过；byId 必须是正整数）
function sanitizeStoredRuinClaim(entry) {
  if (!Array.isArray(entry) || entry.length < 2) return null;
  const key = sanitizeRuinKey(entry[0]);
  const byId = entry[1];
  if (!key || !Number.isInteger(byId) || byId <= 0) return null;
  return [key, {
    byId,
    byName: cleanJournalText(entry[2], RUIN_NAME_MAX),
    at: Number.isFinite(entry[3]) ? Math.max(0, Math.floor(entry[3])) : 0,
  }];
}

function allowRuinWrite(player, now = Date.now()) {
  let b = player._ruinBucket;
  if (!b) b = player._ruinBucket = { tokens: RUIN_BUCKET_CAP, last: now };
  const elapsed = Math.max(0, now - b.last);
  if (elapsed > 0) {
    b.tokens = Math.min(RUIN_BUCKET_CAP, b.tokens + (elapsed / 60000) * RUIN_BUCKET_PER_MIN);
    b.last = now;
  }
  if (b.tokens < 1) return false;
  b.tokens -= 1;
  return true;
}

// ---- B34-C：御风赛道与成绩（房间权威账本）----
// 上限与客户端 src/core/RaceTracks.js 对齐：24 条赛道、3..12 个点位、单段 ≤512 格、24 字名称。
// 服务器只保证「定义合法 + 成绩结构合法 + 每人每条赛道每修订只留最佳」，不验证真实运动轨迹，
// 客户端界面也不得宣称服务器已验证轨迹（公开榜/幽灵回放/防作弊留待后续单独评审）。
const RACE_LIMIT = 24;
const RACE_NAME_MAX = 24;
const RACE_POINT_MIN = 3;
const RACE_POINT_MAX = 12;
const RACE_COORD_MAX = 30000000;
const RACE_SEGMENT_MAX = 512;
const RACE_RECORD_LIMIT = 240;
const RACE_MIN_MS = 1000;
const RACE_MAX_MS = 3600000;
const RACE_ID_RE = /^[a-z0-9]{6,20}$/;
const RACE_MODES = ['glide', 'free'];
const RACE_DIMS = ['overworld', 'nether', 'end', 'aether'];
// 写入节流：令牌桶突发 20 次 + 每分钟补 10 次（建赛道/上报成绩都是低频操作，超限拒绝并回执）
const RACE_BUCKET_CAP = 20;
const RACE_BUCKET_PER_MIN = 10;

export function cleanRaceId(raw) {
  return (typeof raw === 'string' && RACE_ID_RE.test(raw)) ? raw : '';
}

function cleanRacePoint(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const x = Number(raw.x), y = Number(raw.y), z = Number(raw.z);
  if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(z)) return null;
  if (Math.abs(x) > RACE_COORD_MAX || Math.abs(z) > RACE_COORD_MAX) return null;
  if (y < 0 || y > 255) return null;
  return { x, y, z };
}

function cleanRaceMillis(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return 0;
  const ms = Math.round(n);
  return ms >= RACE_MIN_MS && ms <= RACE_MAX_MS ? ms : 0;
}

// 客户端提交 → 服务端权威赛道：维度/归属/修订号一律由服务器决定，点位做完整校验
function sanitizeRaceTrack(raw, { dim, byId, byName, revision }) {
  if (!raw || typeof raw !== 'object') return null;
  const id = cleanRaceId(raw.id);
  if (!id) return null;
  const name = cleanJournalText(raw.name, RACE_NAME_MAX);
  if (!name) return null;
  if (!RACE_DIMS.includes(dim)) return null;
  if (!Array.isArray(raw.points)) return null;
  if (raw.points.length < RACE_POINT_MIN || raw.points.length > RACE_POINT_MAX) return null;
  const points = [];
  for (const item of raw.points) {
    const point = cleanRacePoint(item);
    if (!point) return null;
    if (points.length) {
      const prev = points[points.length - 1];
      if (prev.x === point.x && prev.y === point.y && prev.z === point.z) return null;
      const dist = Math.hypot(point.x - prev.x, point.y - prev.y, point.z - prev.z);
      if (dist > RACE_SEGMENT_MAX) return null;
    }
    points.push(point);
  }
  return {
    id,
    name,
    dim,
    mode: RACE_MODES.includes(raw.mode) ? raw.mode : RACE_MODES[0],
    revision: Math.max(1, Math.min(99999, Number(revision) | 0)),
    byId,
    byName: cleanJournalText(byName, RACE_NAME_MAX),
    points,
  };
}

// 快照恢复：坏项跳过不崩服（旧快照无 races 字段 → 空表）
function sanitizeStoredRaceTrack(raw) {
  if (!raw || typeof raw !== 'object') return null;
  return sanitizeRaceTrack(raw, {
    dim: raw.dim,
    byId: (raw.byId === null || raw.byId === undefined) ? '' : String(raw.byId).slice(0, 40),
    byName: raw.byName,
    revision: raw.revision,
  });
}

// 快照恢复成绩："id#rev#byId" → { ms, byName }
function sanitizeStoredRaceRecord(entry) {
  if (!Array.isArray(entry) || entry.length < 2) return null;
  const key = typeof entry[0] === 'string' ? entry[0] : '';
  const m = /^([a-z0-9]{6,20})#(\d{1,5})#([A-Za-z0-9_-]{0,40})$/.exec(key);
  if (!m) return null;
  const ms = cleanRaceMillis(entry[1]);
  if (!ms) return null;
  return [key, { ms, byName: cleanJournalText(entry[2], RACE_NAME_MAX) }];
}

function allowRaceWrite(player, now = Date.now()) {
  let b = player._raceBucket;
  if (!b) b = player._raceBucket = { tokens: RACE_BUCKET_CAP, last: now };
  const elapsed = Math.max(0, now - b.last);
  if (elapsed > 0) {
    b.tokens = Math.min(RACE_BUCKET_CAP, b.tokens + (elapsed / 60000) * RACE_BUCKET_PER_MIN);
    b.last = now;
  }
  if (b.tokens < 1) return false;
  b.tokens -= 1;
  return true;
}

// Build 35 E：共享蓝图字段约束与写入令牌桶。
const BLUEPRINT_LIMIT = 24;
const BLUEPRINT_DATA_MAX = 16384;
const BLUEPRINT_BUCKET_CAP = 20;
const BLUEPRINT_BUCKET_PER_MIN = 10;
const BLUEPRINT_ID_RE = /^[a-z0-9]{6,20}$/;
const BLUEPRINT_DIMS = ['overworld', 'nether', 'end', 'aether'];

function cleanBlueprintId(raw) {
  return typeof raw === 'string' && BLUEPRINT_ID_RE.test(raw) ? raw : '';
}

function cleanBlueprintName(raw) {
  if (typeof raw !== 'string') return null;
  const name = raw.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim();
  if (!name || [...name].length > 24) return null;
  for (const char of name) {
    const code = char.codePointAt(0);
    if (code >= 0xd800 && code <= 0xdfff) return null;
  }
  return name;
}

function cleanBlueprintSize(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const { x, y, z } = raw;
  if (![x, y, z].every((value) => typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 32)) return null;
  const volume = x * y * z;
  return volume <= 32768 ? { size: { x, y, z }, volume } : null;
}

function cleanBlueprintPalette(raw) {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 256 || raw[0] !== 0) return null;
  const seen = new Set();
  const palette = [];
  for (const blockId of raw) {
    if (typeof blockId !== 'number' || !Number.isInteger(blockId) || blockId < 0 || blockId > 255 || seen.has(blockId)) return null;
    seen.add(blockId);
    palette.push(blockId === 0 ? 0 : blockId);
  }
  return palette;
}

function isCanonicalBlueprintRle(data, paletteSize, volume) {
  if (typeof data !== 'string' || data.length > BLUEPRINT_DATA_MAX) return false;
  let total = 0;
  let previousIndex = -1;
  for (const token of data.split(',')) {
    const match = /^(0|[1-9a-z][0-9a-z]*)\.([1-9a-z][0-9a-z]*)$/.exec(token);
    if (!match) return false;
    const index = Number.parseInt(match[1], 36);
    const run = Number.parseInt(match[2], 36);
    if (!Number.isSafeInteger(index) || index.toString(36) !== match[1] || index >= paletteSize) return false;
    if (!Number.isSafeInteger(run) || run.toString(36) !== match[2] || run > volume - total) return false;
    if (index === previousIndex) return false;
    previousIndex = index;
    total += run;
  }
  return total === volume;
}

function sanitizeBlueprintContent(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { blueprint: null, reason: 'blueprint' };
  const id = cleanBlueprintId(raw.id);
  if (!id) return { blueprint: null, reason: 'id' };
  const name = cleanBlueprintName(raw.name);
  if (!name) return { blueprint: null, reason: 'name' };
  const dimensions = cleanBlueprintSize(raw.size);
  if (!dimensions) return { blueprint: null, reason: 'size' };
  const palette = cleanBlueprintPalette(raw.palette);
  if (!palette) return { blueprint: null, reason: 'palette' };
  if (!isCanonicalBlueprintRle(raw.data, palette.length, dimensions.volume)) return { blueprint: null, reason: 'data' };
  return { blueprint: { id, name, size: dimensions.size, palette, data: raw.data }, reason: '' };
}

function sanitizeStoredBlueprint(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !BLUEPRINT_DIMS.includes(raw.dim)) return null;
  if (!Number.isInteger(raw.rev) || raw.rev < 1 || raw.rev > 99999 || typeof raw.byId !== 'string' || !raw.byId || raw.byId.length > 40) return null;
  const result = sanitizeBlueprintContent(raw);
  if (!result.blueprint) return null;
  return { ...result.blueprint, dim: raw.dim, rev: raw.rev, byId: raw.byId };
}

function allowBlueprintWrite(player, now = Date.now()) {
  let bucket = player._blueprintBucket;
  if (!bucket) bucket = player._blueprintBucket = { tokens: BLUEPRINT_BUCKET_CAP, last: now };
  const elapsed = Math.max(0, now - bucket.last);
  if (elapsed > 0) {
    bucket.tokens = Math.min(BLUEPRINT_BUCKET_CAP, bucket.tokens + (elapsed / 60000) * BLUEPRINT_BUCKET_PER_MIN);
    bucket.last = now;
  }
  if (bucket.tokens < 1) return false;
  bucket.tokens -= 1;
  return true;
}

export class Room {
  // name: 房间名（同名房间共享同一世界）；onSave: (room) => void 世界变更落盘回调（index.mjs 注入）
  // config: 服务器配置引用（读取 dropTtlMs 等），管理面板可实时改
  constructor(name = 'default', onSave = null, config = null) {
    this.name = toWellFormedText(String(name).trim()) || 'default';
    this.onSave = onSave;
    this.config = config;
    this._worldDirty = false; // S8：世界账本脏标记（高频路径只标脏，由 flushWorld / 后台扫描落盘）
    this.players = new Map();   // id -> player
    // B38 L3：队伍（队名 -> {leaderId, members:Set<id>}）；会话级内存，不落盘、不进快照，重连即清
    this.teams = new Map();
    this._blockReplayTasks = new Map(); // playerId -> 当前方块回放任务
    // M4 维度分桶账本：dim -> Map("x,y,z" -> id)；同坐标跨维度互不干扰
    this.dimensionBlocks = new Map();
    this.dimensionContainers = new Map(); // dim -> Map("x,y,z" -> 27 槽数组)
    // B36 F-1：漏斗索引（dim -> Map("x,y,z" -> 出料口朝向)）纯派生自方块账本，不新增快照字段
    this.dimensionHoppers = new Map();
    this._lastFlowAt = 0;   // 上次搬运 tick 时间戳（flowIntervalMs 节拍门控）
    this._flowHot = new Map(); // "dim|x,y,z" -> 最近被搬运写过的毫秒时间戳（客户端改写拒绝窗口）
    // B36 F-2：熔炉账本（dim -> Map("x,y,z" -> {input,fuel,output,burnTime,burnMax,cookTime})）
    // 服务器权威推进（tickFurnaces）；旧快照无该字段 → 空表，不新增协议版本
    this.dimensionFurnaces = new Map();
    this._lastFurnaceAt = 0;        // 上次推进时间戳（dt 依据，钳 1s 防追赶长跳）
    this._furnaceSyncAt = new Map(); // "dim|x,y,z" -> 上次进度广播毫秒（FURNACE_SYNC_MS 节拍）
    // B51 R3：潮工机器账本（dim -> Map("x,y,z" -> state)）与方块索引（dim -> Map(key -> kind)）。
    // 状态（槽位 + 进度）进快照；索引与拓扑纯派生自方块账本，不落盘。
    this.dimensionIndustry = new Map();
    this.dimensionIndustryBlocks = new Map();
    // B56 R2：风压超载账本（dim -> Map("x,y,z" -> {left, rate})）。临时增益：不进快照、重启即散。
    this.dimensionOverloads = new Map();
    this._industryVersion = 0;        // 方块索引版本（拓扑缓存失效判据）
    this._industryNetCache = new Map(); // dim -> { version, networks }
    this._industrySig = new Map();    // "dim|key" -> 槽位签名（即时广播判据）
    this._industrySyncAt = new Map(); // "dim|key" -> 上次进度广播毫秒
    this._lastIndustryAt = 0;
    // B51 R4：每玩家每法术的最近一次施法时间（服务器硬约束施法间隔）
    this._magicCastAt = new Map();
    this.drops = new Map();     // dropId -> {x,y,z,name,count,dim,spawnedAt,owner?,ownerUntil?}
    this.nextDropId = 1;
    this.nextMobId = 1;         // 怪物 id 分配（事件同步，服务器仅分配/中继不跑 AI）
    this.seed = null;
    this.biomeScale = null; // 群系规模档位：首次开房固定（与 seed 同语义），null=未定（回提 small）
    // B51：额外内容世界清单——与 seed/biomeScale 同生命周期（首次开房固定，重复开房/加入沿用）。
    // null = 世界尚未创建；extraBroken = 快照清单来自不支持的 schema（拒绝任何加入，不静默降级）。
    this.extraContent = null;
    this.extraBroken = false;
    this.time = 0.35;
    this.aetherDusk = false; // 天域复潮状态（批次 D：单向开关，快照落盘 + welcome 下发）
    this.finaleOffered = false; // 终局篇 F3：候潮（献证，单向开关）
    this.finalePos = null; // 候潮祭坛坐标 {x,y,z}
    this.finaleDone = false; // 终局篇 F3：听潮完成（单向开关）
    this.hostId = null;
    this.nextId = 1;
    // Idea-3C：玩家档案（房间→昵称 键；index.mjs 从磁盘装入 + 注入 onSaveProfiles 落盘回调）
    this.playerProfiles = {};
    this._profilesDirty = false;
    this.playerSkins = new Map(); // Build 21 M2：玩家皮肤（id → {data, model}；内存态，重连后客户端重发）
    // B34-A：四界游记共享标记账本（id → marker，服务端权威；落盘随房间快照）
    this.journalMarkers = new Map();
    this.nextJournalMarkerId = 1;
    // B34-B：天域旧航路航标进度（"ax,az" → {stage, byName}；服务器权威，落盘随房间快照）
    this.waymarks = new Map();
    // B34-C：御风赛道（id → track）与逐人最佳成绩（"id#rev#byId" → {ms, byName}）
    this.races = new Map();
    this.raceRecords = new Map();
    // Build 35 E：房间共享蓝图（id → 权威蓝图对象）。
    this.blueprints = new Map();
    // Build 35 D：遗迹解开账本（key → {state:'solved', byName, at}）与领取记录（key → {byId, byName, at}）
    this.ruins = new Map();
    this.ruinClaims = new Map();
  }

  // 取（或建）指定维度的账本桶
  dimBucket(store, dim) {
    let m = store.get(dim);
    if (!m) { m = new Map(); store.set(dim, m); }
    return m;
  }

  // 容器账本总条目（跨维度合计；上限检查用）
  _containerTotal() {
    let n = 0;
    for (const m of this.dimensionContainers.values()) n += m.size;
    return n;
  }

  // 掉落物账本写入：到上限时默认拒绝（客户端可刷的入口），evictOldest=true 供服务器自身散落
  //（熔炉/工业/收割机产物）驱逐最旧一枚，避免正常产物被静默吞掉。
  _addDrop(id, entry, evictOldest = false) {
    if (this.drops.size >= DROP_LIMIT) {
      if (!evictOldest) return false;
      const oldestId = this.drops.keys().next().value;
      const oldest = this.drops.get(oldestId);
      this.drops.delete(oldestId);
      if (oldest) this.broadcastDim(MSG.DROP_TAKEN, { id: oldestId, by: 0 }, oldest.dim || DEFAULT_DIMENSION);
    }
    this.drops.set(id, entry);
    return true;
  }

  _spawnServerDrop(dim, x, y, z, name, count, data = null) {
    const id = this.nextDropId++;
    const entry = {
      x, y, z, dim, spawnedAt: Date.now(),
      name: String(name).slice(0, 32), count: Math.min(64, Math.max(1, safeInt(count, 1))),
    };
    const cleanData = sanitizeItemData(data);
    if (cleanData) entry.data = cleanData;
    if (!this._addDrop(id, entry, true)) return null;
    this.broadcastDim(MSG.DROP_SPAWN, this.dropMessage(id, entry), dim);
    return id;
  }

  // 维度名合法性（只认注册表中 implemented 的维度；非法回退主世界）
  static safeDim(dim) {
    const d = DIMENSIONS[dim];
    return d && d.implemented ? dim : DEFAULT_DIMENSION;
  }

  // 全维度方块总数（info//seed 展示用）
  blocksTotal() {
    let n = 0;
    for (const m of this.dimensionBlocks.values()) n += m.size;
    return n;
  }

  // 掉落物过期毫秒（默认 5 分钟；管理面板配置 dropTtlMs 实时生效）
  dropTtlMs() { return (this.config && this.config.dropTtlMs) || 300000; }

  // 从磁盘快照恢复房间世界状态（服务器重启后复活），过期掉落物丢弃；旧 host 已不在线，由新进玩家接管
  // 快照 V2：dimensionBlocks/dimensionContainers {dim: [entries]}；旧格式（平铺 blocks/containers 数组）迁移进主世界桶
  // S2：内层账本逐项校验（entries/containers/drops 非数组或条目畸形 → 告警跳过坏项，不得崩服）
  restore(snap) {
    if (!snap || typeof snap !== 'object') { warnBadSnapshot(this.name, '外层非对象'); return; }
    this.seed = safeInt(snap.seed, this.seed);
    this.biomeScale = snap.biomeScale != null ? safeBiomeScale(snap.biomeScale) : this.biomeScale;
    // B51：清单随快照恢复；旧快照缺字段 → 双关；schema 不受支持 → 拒绝加入（extraBroken）
    const snapExtras = normalizeExtraContent(snap.extraContent);
    if (snapExtras === null) {
      this.extraBroken = true;
      this.extraContent = NONE_EXTRA_CONTENT;
      warnBadSnapshot(this.name, '额外内容清单 schema 不受支持（该房间将拒绝加入）');
    } else {
      this.extraBroken = false;
      this.extraContent = snapExtras;
    }
    this.time = safeNum(snap.time, this.time);
    this.aetherDusk = !!snap.aetherDusk; // 天域复潮状态（批次 D，旧快照无字段回落 false）
    this.finaleOffered = !!snap.finaleOffered; // 终局篇 F3（旧快照无字段回落 false）
    this.finalePos = snap.finalePos || null;
    this.finaleDone = !!snap.finaleDone;
    this.nextDropId = Math.max(1, safeInt(snap.nextDropId, 1));
    this.nextMobId = Math.max(1, safeInt(snap.nextMobId, 1));
    this.dimensionBlocks = new Map();
    if (snap.dimensionBlocks && typeof snap.dimensionBlocks === 'object' && !Array.isArray(snap.dimensionBlocks)) {
      for (const [dim, entries] of Object.entries(snap.dimensionBlocks)) {
        if (!Array.isArray(entries)) { warnBadSnapshot(this.name, `维度 ${dim} 的方块账本非数组`); continue; }
        const m = this.dimBucket(this.dimensionBlocks, Room.safeDim(dim));
        for (const [k, id] of safeEntries(entries)) m.set(k, safeInt(id, 0));
      }
    } else {
      const m = this.dimBucket(this.dimensionBlocks, DEFAULT_DIMENSION);
      for (const [k, id] of safeEntries(snap.blocks)) m.set(k, safeInt(id, 0));
    }
    this.dimensionContainers = new Map();
    if (snap.dimensionContainers && typeof snap.dimensionContainers === 'object' && !Array.isArray(snap.dimensionContainers)) {
      for (const [dim, entries] of Object.entries(snap.dimensionContainers)) {
        if (!Array.isArray(entries)) { warnBadSnapshot(this.name, `维度 ${dim} 的容器账本非数组`); continue; }
        const m = this.dimBucket(this.dimensionContainers, Room.safeDim(dim));
        for (const [k, items] of safeEntries(entries)) {
          if (this._containerTotal() >= CONTAINER_LIMIT) break;
          if (Array.isArray(items) && items.length === 27) m.set(k, items.map((s) => this.sanitizeStack(s)));
        }
      }
    } else {
      const m = this.dimBucket(this.dimensionContainers, DEFAULT_DIMENSION);
      for (const [k, items] of safeEntries(snap.containers)) {
        if (this._containerTotal() >= CONTAINER_LIMIT) break;
        if (Array.isArray(items) && items.length === 27) m.set(k, items.map((s) => this.sanitizeStack(s)));
      }
    }
    // B36 F-1：漏斗索引纯派生自方块账本（旧快照无此字段也能正确重建）
    this.dimensionHoppers = new Map();
    this._flowHot = new Map();
    this._lastFlowAt = 0;
    for (const [dim, m] of this.dimensionBlocks) {
      const hm = this.dimBucket(this.dimensionHoppers, dim);
      for (const [k, id] of m) {
        const facing = hopperFacingOf(id);
        if (facing) hm.set(k, facing);
      }
    }
    // B36 F-2：熔炉账本恢复（旧快照无该字段 → 空表；坏项跳过）
    this.dimensionFurnaces = new Map();
    this._furnaceSyncAt = new Map();
    this._lastFurnaceAt = 0;
    const rawFurnaces = snap.dimensionFurnaces;
    if (rawFurnaces !== undefined && (typeof rawFurnaces !== 'object' || Array.isArray(rawFurnaces))) {
      warnBadSnapshot(this.name, '熔炉账本非对象');
    } else if (rawFurnaces) {
      for (const [dim, entries] of Object.entries(rawFurnaces)) {
        if (!Array.isArray(entries)) { warnBadSnapshot(this.name, `维度 ${dim} 的熔炉账本非数组`); continue; }
        const m = this.dimBucket(this.dimensionFurnaces, Room.safeDim(dim));
        for (const [k, st] of safeEntries(entries)) {
          const clean = this.sanitizeFurnaceState(st);
          if (clean) m.set(k, clean);
        }
      }
    }
    // 方块账本此时已恢复完毕：熔炉已不在账本里的条目一律丢弃（防幽灵槽位）
    for (const [dim, m] of this.dimensionFurnaces) {
      const blocks = this.dimBucket(this.dimensionBlocks, dim);
      for (const k of [...m.keys()]) {
        if (!isFurnaceId(blocks.has(k) ? blocks.get(k) : -1)) m.delete(k);
      }
    }
    // B51 R3：潮工账本恢复（旧快照无该字段 → 空表；坏项跳过）+ 方块索引重建
    this.dimensionIndustry = new Map();
    this.dimensionIndustryBlocks = new Map();
    this.dimensionOverloads = new Map(); // 过载不落盘：读档/重启回到无过载
    this._industryVersion++;
    this._industryNetCache = new Map();
    this._industrySig = new Map();
    this._industrySyncAt = new Map();
    this._lastIndustryAt = 0;
    // B51 R4：每玩家每法术的最近一次施法时间（服务器硬约束施法间隔）
    this._magicCastAt = new Map();
    for (const [dim, m] of this.dimensionBlocks) {
      const im = this.dimBucket(this.dimensionIndustryBlocks, dim);
      for (const [k, id] of m) {
        const kind = industryKindOf(id);
        if (kind) im.set(k, kind);
      }
    }
    const rawIndustry = snap.dimensionIndustry;
    if (rawIndustry !== undefined && (typeof rawIndustry !== 'object' || Array.isArray(rawIndustry))) {
      warnBadSnapshot(this.name, '工业账本非对象');
    } else if (rawIndustry) {
      for (const [dim, entries] of Object.entries(rawIndustry)) {
        if (!Array.isArray(entries)) { warnBadSnapshot(this.name, `维度 ${dim} 的工业账本非数组`); continue; }
        const m = this.dimBucket(this.dimensionIndustry, Room.safeDim(dim));
        for (const [k, st] of safeEntries(entries)) {
          const kind = st && typeof st === 'object' ? st.kind : null;
          const clean = sanitizeMachineState(kind, st);
          if (clean) m.set(k, clean);
        }
      }
    }
    // 账本与状态对不上的条目一律丢弃（防幽灵机器）
    for (const [dim, states] of this.dimensionIndustry) {
      const idx = this.dimensionIndustryBlocks.get(dim);
      for (const k of [...states.keys()]) {
        const kind = idx ? idx.get(k) : null;
        if (!kind || kind === 'shaft') states.delete(k);
      }
    }
    this.drops = new Map();
    const now = Date.now();
    const ttl = this.dropTtlMs();
    if (snap.drops !== undefined && !Array.isArray(snap.drops)) warnBadSnapshot(this.name, '掉落物列表非数组');
    for (const d of (Array.isArray(snap.drops) ? snap.drops : [])) {
      if (!d || typeof d.id !== 'number' || !d.name) continue;
      if (now - safeNum(d.spawnedAt, now) > ttl) continue; // 过期掉落物不恢复
      if (this.drops.size >= DROP_LIMIT) break; // R2：快照超过账本上限时截断
      const data = sanitizeItemData(d.data);
      this.drops.set(d.id, {
        x: safeNum(d.x), y: safeNum(d.y), z: safeNum(d.z),
        name: String(d.name).slice(0, 32),
        count: Math.min(64, Math.max(1, safeInt(d.count, 1))),
        dim: Room.safeDim(d.dim),
        spawnedAt: safeNum(d.spawnedAt, now),
        ...(data ? { data } : {}),
        // 阶段10：归属锁恢复（ownerId 需为正整数；过期锁自动失效）
        owner: Number.isInteger(d.owner) && d.owner > 0 ? d.owner : null,
        ownerUntil: safeNum(d.ownerUntil, 0),
        // Build 10：Q 丢弃抛掷初速恢复（非法值不带 → 客户端按 id 哈希派生）
        ...(typeof d.vx === 'number' && Number.isFinite(d.vx) &&
            typeof d.vy === 'number' && Number.isFinite(d.vy) &&
            typeof d.vz === 'number' && Number.isFinite(d.vz)
          ? { vx: d.vx, vy: d.vy, vz: d.vz } : {}),
      });
    }
    // B34-A：共享标记恢复（旧快照无该字段 → 空表，不崩服；坏项跳过）
    this.journalMarkers = new Map();
    this.nextJournalMarkerId = Math.max(1, safeInt(snap.nextJournalMarkerId, 1));
    if (snap.journalMarkers !== undefined && !Array.isArray(snap.journalMarkers)) {
      warnBadSnapshot(this.name, '共享标记列表非数组');
    }
    for (const raw of (Array.isArray(snap.journalMarkers) ? snap.journalMarkers : [])) {
      const marker = sanitizeStoredJournalMarker(raw);
      if (marker) this.journalMarkers.set(marker.id, marker);
    }
    while (this.journalMarkers.size > JOURNAL_MARKER_LIMIT) this.journalMarkers.delete(this.journalMarkers.keys().next().value);
    // B34-B：航标进度恢复（旧快照无该字段 → 空表，不崩服；坏项跳过）
    this.waymarks = new Map();
    if (snap.waymarks !== undefined && !Array.isArray(snap.waymarks)) {
      warnBadSnapshot(this.name, '航标进度表非数组');
    }
    for (const entry of (Array.isArray(snap.waymarks) ? snap.waymarks : [])) {
      const rec = sanitizeStoredWaymark(entry);
      if (rec) this.waymarks.set(rec[0], rec[1]);
    }
    while (this.waymarks.size > WAYMARK_LIMIT) this.waymarks.delete(this.waymarks.keys().next().value);
    // B34-C：赛道与成绩恢复（旧快照无该字段 → 空表；坏项跳过）
    this.races = new Map();
    if (snap.races !== undefined && !Array.isArray(snap.races)) {
      warnBadSnapshot(this.name, '赛道表非数组');
    }
    for (const raw of (Array.isArray(snap.races) ? snap.races : [])) {
      const track = sanitizeStoredRaceTrack(raw);
      if (track) this.races.set(track.id, track);
    }
    while (this.races.size > RACE_LIMIT) this.races.delete(this.races.keys().next().value);
    this.raceRecords = new Map();
    if (snap.raceRecords !== undefined && !Array.isArray(snap.raceRecords)) {
      warnBadSnapshot(this.name, '成绩表非数组');
    }
    for (const entry of (Array.isArray(snap.raceRecords) ? snap.raceRecords : [])) {
      const rec = sanitizeStoredRaceRecord(entry);
      if (!rec) continue;
      const [recordTrackId, recordRevision] = rec[0].split('#');
      const recordTrack = this.races.get(recordTrackId);
      // 无主赛道、或修订号已过期的成绩不恢复：旧成绩不充当新赛道的纪录
      if (!recordTrack || recordTrack.revision !== Number(recordRevision)) continue;
      this.raceRecords.set(rec[0], rec[1]);
    }
    while (this.raceRecords.size > RACE_RECORD_LIMIT) this.raceRecords.delete(this.raceRecords.keys().next().value);
    // Build 35 E：蓝图恢复（旧快照无字段时为空表；每个坏项独立跳过）。
    this.blueprints = new Map();
    if (snap.blueprints !== undefined && !Array.isArray(snap.blueprints)) {
      warnBadSnapshot(this.name, '蓝图表非数组');
    }
    for (const raw of (Array.isArray(snap.blueprints) ? snap.blueprints : [])) {
      const blueprint = sanitizeStoredBlueprint(raw);
      if (blueprint) this.blueprints.set(blueprint.id, blueprint);
    }
    while (this.blueprints.size > BLUEPRINT_LIMIT) this.blueprints.delete(this.blueprints.keys().next().value);
    // Build 35 D：遗迹账本与领取记录恢复（旧快照无字段 → 空表；坏项逐条跳过）
    this.ruins = new Map();
    if (snap.ruins !== undefined && (!snap.ruins || typeof snap.ruins !== 'object' || Array.isArray(snap.ruins))) {
      warnBadSnapshot(this.name, '遗迹账本非对象');
    } else if (snap.ruins) {
      for (const [rawKey, value] of Object.entries(snap.ruins)) {
        const rec = sanitizeStoredRuin([rawKey, value]);
        if (rec) this.ruins.set(rec[0], rec[1]);
      }
    }
    while (this.ruins.size > RUIN_LIMIT) this.ruins.delete(this.ruins.keys().next().value);
    this.ruinClaims = new Map();
    if (snap.ruinClaims !== undefined && !Array.isArray(snap.ruinClaims)) {
      warnBadSnapshot(this.name, '遗迹领取表非数组');
    }
    for (const entry of (Array.isArray(snap.ruinClaims) ? snap.ruinClaims : [])) {
      const rec = sanitizeStoredRuinClaim(entry);
      if (rec && this.ruins.has(rec[0])) this.ruinClaims.set(rec[0], rec[1]); // 无主机关的领取记录不恢复
    }
    this.hostId = null;
  }

  // 世界状态变更后落盘（回调由 index.mjs 注入为 store.saveRoom）
  // S8：立即全量落盘（结构性变更用）；全量快照已覆盖待落盘内容，故一并清脏标记
  save() { this._worldDirty = false; if (this.onSave) this.onSave(this); }

  // S8：高频路径（方块/容器/掉落）只标脏，由 1s 后台扫描或 flushWorld 落盘
  saveSoon() { this._worldDirty = true; }

  // S8：脏则立即落盘并清标记；不脏时空操作（幂等，供关服强刷/退房强刷复用）
  flushWorld() {
    if (!this._worldDirty) return;
    this._worldDirty = false; // 先清后写：落盘过程中的新写入会重新标脏，不被吞掉
    if (this.onSave) this.onSave(this);
  }

  isWorldDirty() { return this._worldDirty; }

  // T5：容器物品栈校验（name 限长、count 1-64；非法/数量<1 → null 空槽）
  sanitizeStack(s) {
    if (!s || typeof s !== 'object' || !s.name) return null;
    const count = safeInt(s.count, 1);
    if (count < 1) return null;
    const out = { name: String(s.name).slice(0, 32), count: Math.min(64, count) };
    const data = sanitizeItemData(s.data); // Idea-2C：内容跟随物品（容器内潜影盒）
    if (data) out.data = data;
    return out;
  }

  // 房间是否已满（管理面板配置 maxPlayersPerRoom）
  isFull() {
    const cap = (this.config && this.config.maxPlayersPerRoom) || 10;
    return this.players.size >= cap;
  }

  // Idea-4A：房间开关（config.roomSettings[房间名]，未配置/缺字段 = 全开）
  settings() {
    const table = this.config && this.config.roomSettings;
    const s = table && Object.prototype.hasOwnProperty.call(table, this.name) ? table[this.name] : null;
    return { pvp: !s || s.pvp !== false, mobs: !s || s.mobs !== false };
  }

  addPlayer(p) {
    // 管理面板配置的房间人数上限（超出拒绝入房）
    const cap = (this.config && this.config.maxPlayersPerRoom) || 10;
    if (this.players.size >= cap) {
      p._kicked = true;
      p.room = null;
      this.sendTo(p, MSG.KICKED, { reason: `房间「${this.name}」已满（上限 ${cap} 人）` });
      setTimeout(() => { try { p.ws.close(); } catch {} }, 50);
      return false;
    }
    // Build 65 R8：同连接对同房间重进时先摘净旧队伍成员资格（否则 teams 里留幽灵成员）
    if (this.players.has(p.id)) {
      this._cancelBlockReplay(p);
      if (p.team) {
        this.leaveTeam(p);
        this.broadcast(MSG.TEAMS, this.teamsPayload());
      }
    }
    p.mode = 'survival';
    p.team = null; // B38 L3：队伍是会话级内存状态，进房一律从「无队伍」开始
    p.health = 20; p.food = 20; p.saturation = 5;
    p.pos = { x: 0.5, y: 66, z: 0.5, yaw: 0, pitch: 0 };
    p.onGround = false; p.flying = false; p.inWater = false;
    p.dim = DEFAULT_DIMENSION; // M4：加入恒在主世界（此后经 switch_dimension 切换）
    p.selected = 0; p.heldItem = null; p.alive = true;
    p.hotbar = null; // 阶段10：完整快捷栏快照（player_full 上报；joinRoom 回放给新加入者）
    p._diedDrops = false; // 阶段6：本次死亡周期的掉落是否已产出（防重复上报刷掉落）
    p._recovery = null; // B32：重连恢复期间只接受匹配的 world_ready
    this.players.set(p.id, p);
    return true;
  }

  playerList() {
    return [...this.players.values()].map(p => ({
      id: p.id, name: p.name, mode: p.mode, pos: p.pos,
      health: p.health, food: p.food, selected: p.selected,
    }));
  }

  // 阶段10：玩家加入回放信息（含选中槽位/手持物/完整快捷栏 + M4 维度，让新加入者立即看到在线玩家）
  joinInfo(p) {
    const info = { id: p.id, name: p.name, mode: p.mode, pos: p.pos, selected: p.selected, held: p.heldItem, dim: p.dim };
    if (Array.isArray(p.hotbar)) info.hotbar = p.hotbar;
    // B38 L1：延迟随回放下发（新加入者立即能在 Tab 列表看到在线玩家的 ping，不必等下一包 player_state）
    if (typeof p.rtt === 'number') info.rtt = p.rtt;
    return info;
  }

  sendTo(p, type, data) {
    if (!p || !p.ws || p.ws.readyState !== 1) return;
    const payload = JSON.stringify({ t: type, ...data });
    p.ws.send(payload);
    // B38 L2：出向统计挂在这唯一漏斗上（broadcast / broadcastDim 最终都经 sendTo）
    roomStats.add(this.name, { outMsgs: 1, outBytes: Buffer.byteLength(payload) });
  }

  _cancelBlockReplay(player) {
    if (!player) return;
    const task = this._blockReplayTasks.get(player.id);
    if (!task || task.player !== player) return;
    task.cancelled = true;
    if (task.timer) clearTimeout(task.timer);
    this._blockReplayTasks.delete(player.id);
  }

  _cancelAllBlockReplays() {
    for (const task of this._blockReplayTasks.values()) {
      task.cancelled = true;
      if (task.timer) clearTimeout(task.timer);
    }
    this._blockReplayTasks.clear();
  }

  broadcast(type, data, exceptId = null) {
    for (const p of this.players.values()) {
      if (p.id === exceptId) continue;
      this.sendTo(p, type, data);
    }
  }

  // M4：按维度广播（只发给与 dim 相同的在线玩家——异维端不应用别维度的方块/掉落/怪）
  broadcastDim(type, data, dim, exceptId = null) {
    for (const p of this.players.values()) {
      if (p.id === exceptId || p.dim !== dim) continue;
      this.sendTo(p, type, data);
    }
  }

  removePlayer(id) {
    const p = this.players.get(id);
    if (!p) return;
    // B38 L3：退房先离队（队长离开=解散），队伍结构变化要广播给其余在线玩家
    const hadTeam = !!p.team;
    if (hadTeam) this.leaveTeam(p);
    this._cancelBlockReplay(p);
    p._recovery = null;
    // Build 65 R8：施法冷却记账按 player.id 累积，退房一并清掉（player.id 永不复用）
    if (this._magicCastAt && this._magicCastAt.size) {
      const prefix = id + '|';
      for (const key of [...this._magicCastAt.keys()]) {
        if (key.startsWith(prefix)) this._magicCastAt.delete(key);
      }
    }
    this.players.delete(id);
    this.playerSkins.delete(id); // Build 21 M2：皮肤为内存态（重连后客户端重发）
    this.broadcast(MSG.PLAYER_LEAVE, { id, name: p.name });
    if (hadTeam) this.broadcast(MSG.TEAMS, this.teamsPayload());
    // Idea-3C：退房立即刷档案（丢包窗口最小化；断线重连同昵称直接恢复）
    this.saveProfiles();
    // S8：最后一人退房 = 房间清空，脏世界账本立即落盘（不让脏标记随空房悬置）
    if (this.players.size === 0) this.flushWorld();
    if (this.hostId === id) {
      this.hostId = this.players.size ? this.players.keys().next().value : null;
    }
    // Build 65 R8：空房回调——index 收到后从 rooms Map 回收该房间（存档已落盘，下次按名恢复）
    if (this.players.size === 0 && this.onEmpty) this.onEmpty(this);
    console.log(`[!] ${p.name} 离开房间「${this.name}」，剩余 ${this.players.size} 人`);
  }

  // 管理面板操作（阶段 4）--------

  // 踢出玩家：发送 kicked 消息（客户端停止自动重连），再从房间移除
  kickPlayer(id, reason = '被服务器管理员移出') {
    const p = this.players.get(id);
    if (!p) return false;
    this.sendTo(p, MSG.KICKED, { reason });
    p._kicked = true; // Build 65 R8：被踢/被拒后忽略该连接后续消息
    p.room = null;    // 同步清 index 闭包里的房间引用，防止 CLOSING 期间继续派发
    this.removePlayer(id);
    // 让 kicked 消息有时间送达再断开底层连接
    setTimeout(() => { try { p.ws.close(); } catch {} }, 50);
    return true;
  }

  // 清空该房间全部掉落物（广播 drop_taken by=0 让各端移除），返回移除数量
  clearDrops() {
    const n = this.drops.size;
    for (const [id, d] of this.drops) {
      this.broadcastDim(MSG.DROP_TAKEN, { id, by: 0 }, d.dim || DEFAULT_DIMENSION);
    }
    this.drops.clear();
    if (n) this.save();
    return n;
  }

  // 房间状态快照（管理面板展示）
  info() {
    return {
      name: this.name,
      seed: this.seed,
      time: this.time,
      hostId: this.hostId,
      blocks: this.blocksTotal(),
      drops: this.drops.size,
      settings: this.settings(), // Idea-4A：面板房间卡 checkbox 数据源
      extraContent: serializeExtraContent(this.extraContent), // B51：面板/备份可见的世界规则
      players: [...this.players.values()].map((p) => ({
        id: p.id, name: p.name, mode: p.mode, dim: p.dim,
        health: p.health, food: p.food, pos: p.pos, host: p.id === this.hostId,
        dropped: p.dropped || {}, // Idea-4C：限速丢包计数（管理面板展示）
      })),
    };
  }

  // ── B51：额外内容世界规则 ────────────────────────────────────────────────
  // 该玩家客户端不支持的内容 ID 列表（能力声明来自 HELLO；旧客户端缺省 = 只支持双关房间）
  unsupportedExtras(player) {
    const caps = (player && player.extraCaps) || null;
    const out = [];
    for (const id of enabledExtras(this.extraContent)) {
      const ok = !!caps && caps.schema === EXTRA_CONTENT_SCHEMA && caps.ids.has(id);
      if (!ok) out.push(id);
    }
    return out;
  }

  // 拒绝入房并说明原因（沿用 kickPlayer：发 KICKED 后断开，客户端停止自动重连）
  _rejectExtra(player, reason) {
    this.kickPlayer(player.id, reason);
    console.log(`[拒绝] ${player.name} -> 房间「${this.name}」：${reason}`);
    return false;
  }

  // 创建/隐式创建时固定清单：首次采用建房者草稿，之后沿用房间记录；能力不足即拒绝
  _applyCreationExtras(player, msg) {
    if (this.extraBroken) {
      return this._rejectExtra(player, `房间「${this.name}」的世界规则来自更新版本的服务器，当前服务端无法加载`);
    }
    if (this.extraContent === null) {
      const wanted = normalizeExtraContent(msg && msg.extraContent);
      if (wanted === null) {
        return this._rejectExtra(player, '额外内容清单格式不受支持，请刷新页面后重试');
      }
      this.extraContent = wanted;
    }
    const unsupported = this.unsupportedExtras(player);
    if (unsupported.length) {
      const names = unsupported.map((id) => EXTRA_LABEL_KEYS[id] || id).join('、');
      return this._rejectExtra(player, `房间「${this.name}」启用了当前客户端不支持的内容（${names}），请升级游戏后再加入`);
    }
    return true;
  }

  createRoom(player, msg) {
    const hadSeed = this.seed !== null;
    const hadExtras = this.extraContent !== null;
    // B51：清单先于种子固定——首次开房采用建房者草稿，重复开房/恢复沿用房间记录；
    // 房间清单来自不支持的 schema、或房主客户端不支持该组合时拒绝（不静默降级）
    if (!this._applyCreationExtras(player, msg)) return;
    // 已有世界的房间（重复开房/从磁盘恢复）沿用原 seed，仅首次开房时由 host 决定种子
    if (this.seed === null) this.seed = safeInt(msg.seed, Math.floor(Math.random() * 2147483647));
    // 群系规模与 seed 同语义：仅首次开房固定，重复开房/加入沿用房间记录（两端群系布局一致）
    if (this.biomeScale === null) this.biomeScale = safeBiomeScale(msg.biomeScale);
    player.mode = msg.mode === 'creative' ? 'creative' : (msg.mode === 'spectator' ? 'spectator' : 'survival');
    // S5：hostId 仅在空位或原 host 已离线时接管（与 joinRoom 同口径），防同房二次「创建房间」夺权
    if (this.hostId === null || !this.players.has(this.hostId)) this.hostId = player.id;
    this.sendTo(player, MSG.ROOM_CREATED, { roomId: this.name });
    this.sendTo(player, MSG.TEAMS, this.teamsPayload()); // R8：同房重进后队伍状态以服务器为准
    // restart=true 表示世界内换房到新房间：客户端需重启本地世界（新 seed）
    this.sendTo(player, MSG.WORLD_INFO, { seed: this.seed, mode: player.mode, time: this.time, hostId: this.hostId, room: this.name, restart: !!msg.restart, biomeScale: this.biomeScale, extraContent: serializeExtraContent(this.extraContent), aetherDusk: !!this.aetherDusk, finale: this.finaleInfo(), settings: this.settings() });
    this.sendTo(player, MSG.BLUEPRINTS, this.blueprintsPayload());
    this.sendTo(player, MSG.RUIN_STATE, this.ruinsPayload()); // B35 D：遗迹账本全量
    this.broadcast(MSG.PLAYER_JOIN, this.joinInfo(player), player.id);
    // R8：只有首次固定世界快照（seed/额外内容清单）才立即落盘；重复 create_room 不再全量写盘
    if (!hadSeed || !hadExtras) this.save();
    console.log(`[+] ${player.name} 创建房间「${this.name}」seed=${this.seed} (host)`);
  }

  // opts.restart=true 表示世界内换房/重建：客户端收到 WORLD_INFO 后重启本地世界（保持连接）
  joinRoom(player, msg, opts = {}) {
    let recovery = null;
    if (msg && msg.recoveryId !== undefined) {
      const recoveryId = typeof msg.recoveryId === 'string' ? msg.recoveryId : '';
      const dim = typeof msg.resumeDim === 'string' ? msg.resumeDim : '';
      if (!/^[a-z0-9-]{1,64}$/i.test(recoveryId) || !DIMENSIONS[dim] || !DIMENSIONS[dim].implemented) {
        // Build 65 R8：无效恢复信息也必须摘除玩家登记（原路径只关连接不移除 → 占位幽灵）
        return this._rejectExtra(player, '重连恢复信息无效，请重新连接');
      }
      recovery = { recoveryId, dim };
      player.dim = dim;
      player._recovery = { ...recovery, ready: false };
      const pos = msg.resumePos;
      if (pos && typeof pos === 'object' &&
          ['x', 'y', 'z', 'yaw', 'pitch'].every((key) => typeof pos[key] === 'number' && Number.isFinite(pos[key])) &&
          Math.abs(pos.x) <= 30000000 && Math.abs(pos.z) <= 30000000 && pos.y >= -300 && pos.y <= 1000) {
        player.pos = { x: pos.x, y: pos.y, z: pos.z, yaw: pos.yaw, pitch: pos.pitch };
      }
    }
    // B51：清单不可用的房间一律拒绝（快照 schema 不受支持）
    if (this.extraBroken) {
      return this._rejectExtra(player, `房间「${this.name}」的世界规则来自更新版本的服务器，当前服务端无法加载`);
    }
    // 断线恢复到已不存在的房间：不得借恢复包改清单，也不自动造出另一套规则的世界——
    // 中止恢复，让玩家回主菜单重新创建/加入。
    if (recovery && this.seed === null) {
      return this._rejectExtra(player, '房间世界已不存在（可能已被重建或清理），请重新创建/加入房间');
    }
    // 房间世界不存在（尚未创建/无存档）时，首个加入者自动成为 host 并随机生成世界
    if (this.seed === null) {
      // B51：隐式创建把本地草稿原样传入（与建房同一条固定路径），不能静默双关
      this.createRoom(player, {
        seed: Math.floor(Math.random() * 2147483647),
        mode: 'survival',
        restart: !!opts.restart,
        biomeScale: msg && msg.biomeScale,
        extraContent: msg && msg.extraContent,
      });
      // R8：创建被拒（清单非法/不支持）时 kickPlayer 已摘除玩家，不能报成功
      return this.players.get(player.id) === player && !player._kicked;
    }
    // B51：加入已有房间——本地草稿完全忽略，只按房间权威清单校验客户端能力
    const joinedUnsupported = this.unsupportedExtras(player);
    if (joinedUnsupported.length) {
      const names = joinedUnsupported.map((id) => EXTRA_LABEL_KEYS[id] || id).join('、');
      return this._rejectExtra(player, `房间「${this.name}」启用了当前客户端不支持的内容（${names}），请升级游戏后再加入`);
    }
    // 无 host 时（如房间从磁盘恢复且暂无玩家在线）首个加入者接管 host
    if (this.hostId === null || !this.players.has(this.hostId)) this.hostId = player.id;
    const info = { seed: this.seed, mode: this.modeOfHost(), time: this.time, hostId: this.hostId, room: this.name, restart: !!opts.restart, biomeScale: this.biomeScale, extraContent: serializeExtraContent(this.extraContent), aetherDusk: !!this.aetherDusk, finale: this.finaleInfo(), settings: this.settings() };
    if (recovery) { info.recoveryId = recovery.recoveryId; info.dim = recovery.dim; }
    this.sendTo(player, MSG.WORLD_INFO, info);
    // B34-A：进房/重连下发房间共享标记全量（客户端在世界就绪前会缓存，onWorldStarted 统一应用）
    this.sendTo(player, MSG.JOURNAL_MARKERS, this.journalMarkersPayload());
    // B34-B：进房/重连下发航标进度全量（客户端在世界就绪前缓存，onWorldStarted 统一应用）
    this.sendTo(player, MSG.WAYMARKS, this.waymarksPayload());
    // B34-C：进房/重连下发赛道定义与成绩全量（客户端在世界就绪前会缓存，onWorldStarted 统一应用）
    this.sendTo(player, MSG.RACES, this.racesPayload());
    this.sendTo(player, MSG.BLUEPRINTS, this.blueprintsPayload());
    // B35 D：进房/重连下发遗迹账本全量（客户端在世界就绪前会缓存，onWorldStarted 统一应用）
    this.sendTo(player, MSG.RUIN_STATE, this.ruinsPayload());
    // B38 L3：进房下发队伍结构（会话级内存，重连后服务器侧队伍已清，这里下发的是最新真相）
    this.sendTo(player, MSG.TEAMS, this.teamsPayload());
    if (recovery) {
      this.sendDimensionSnapshot(player, recovery.dim, null, recovery.recoveryId);
    } else {
      // 回放现存玩家：加入者立即可见房间内已有玩家（阶段10：附带手持物/快捷栏）
      for (const p of this.players.values()) {
        if (p.id === player.id) continue;
        this.sendTo(player, MSG.PLAYER_JOIN, this.joinInfo(p));
      }
      // 回放方块账本：按玩家当前维度读取，背压时不丢项。
      this.replayBlocks(player);
      // 回放容器账本（T5）：未动过的箱子由确定性生成对齐。
      for (const [key, items] of this.dimBucket(this.dimensionContainers, player.dim)) {
        const [x, y, z] = key.split(',').map(Number);
        this.sendTo(player, MSG.CONTAINER_SET, { x, y, z, items, by: 0 });
      }
      this.replayDrops(player, player.dim);
    }
    this.broadcast(MSG.PLAYER_JOIN, this.joinInfo(player), player.id);
    // Idea-3C：进房下发该昵称已有档案（仅发本人；客户端在世界就绪后应用）
    const prof = Object.prototype.hasOwnProperty.call(this.playerProfiles, player.name) ? this.playerProfiles[player.name] : null;
    if (prof) this.sendTo(player, MSG.PLAYER_PROFILE, { profile: prof });
    // Build 21 M2：回放房内其他玩家的皮肤（内存账本；新玩家随后 sendSkin 上报自己的）
    for (const [id, sk] of this.playerSkins) {
      if (id === player.id || !this.players.has(id)) continue;
      this.sendTo(player, MSG.SKIN_SET, { id, data: sk.data, model: sk.model });
    }
    console.log(`[+] ${player.name} 加入房间「${this.name}」seed=${this.seed} (${this.players.size}人)`);
    return true;
  }

  // S9：方块账本回放——先快照格位列表，再按 512 格分块发 BLOCK_CHANGE_BATCH（{list:[[x,y,z,id]], by:0, d}）
  // 未超背压阈值时逐块同步推进（首块与既有「加入即见世界」同 tick）；超阈值则 setTimeout 让出事件循环等排空，不丢项
  replayBlocks(player) {
    this._cancelBlockReplay(player);
    const ws = player.ws;
    const dim = player.dim;
    const bucket = this.dimBucket(this.dimensionBlocks, dim);
    const pending = [];
    for (const key of bucket.keys()) {
      const [x, y, z] = key.split(',').map(Number);
      pending.push([key, x, y, z]);
    }
    if (!pending.length) return; // 账本为空不发任何消息（保持既有语义）
    let i = 0;
    const task = { player, ws, dim, timer: null, cancelled: false };
    this._blockReplayTasks.set(player.id, task);
    const finish = () => {
      if (this._blockReplayTasks.get(player.id) === task) this._blockReplayTasks.delete(player.id);
    };
    const active = () => !task.cancelled && this._blockReplayTasks.get(player.id) === task &&
      this.players.get(player.id) === player && player.ws === ws && player.dim === dim && ws?.readyState === 1;
    const step = () => {
      task.timer = null;
      if (!active()) { task.cancelled = true; finish(); return; }
      while (i < pending.length) {
        // 背压：发送缓冲积压超阈值先让出 50ms，再从当前块继续
        if (ws.bufferedAmount > REPLAY_BACKPRESSURE_BYTES) { task.timer = setTimeout(step, 50); return; }
        const list = [];
        while (i < pending.length && list.length < REPLAY_CHUNK) {
          const [key, x, y, z] = pending[i++];
          // 让出期间该格可能已被实时广播改写（那条广播排在本块之前到达），取账本现值避免旧值覆盖新值
          const live = bucket.get(key);
          list.push([x, y, z, live === undefined ? 0 : live]);
        }
        this.sendTo(player, MSG.BLOCK_CHANGE_BATCH, { list, by: 0, d: dim });
      }
      finish();
    };
    step();
  }

  dropMessage(id, drop) {
    const back = { id, x: drop.x, y: drop.y, z: drop.z, name: drop.name,
      count: drop.count, d: drop.dim || DEFAULT_DIMENSION };
    if (drop.data) back.data = drop.data;
    if (drop.vx != null && drop.vy != null && drop.vz != null) {
      back.vx = drop.vx; back.vy = drop.vy; back.vz = drop.vz;
    }
    const remaining = drop.owner && drop.ownerUntil ? Math.ceil(drop.ownerUntil - Date.now()) : 0;
    if (remaining > 0) { back.owner = drop.owner; back.ownerLock = remaining; }
    return back;
  }

  replayDrops(player, dim) {
    for (const [id, d] of this.drops) {
      if ((d.dim || DEFAULT_DIMENSION) !== dim) continue;
      this.sendTo(player, MSG.DROP_SPAWN, this.dropMessage(id, d));
    }
  }

  sendDimensionSnapshot(player, dim, pos = null, recoveryId = null) {
    const blocks = [];
    for (const [key, id] of this.dimBucket(this.dimensionBlocks, dim)) {
      const [x, y, z] = key.split(',').map(Number);
      blocks.push({ x, y, z, id });
    }
    const containers = [];
    for (const [key, items] of this.dimBucket(this.dimensionContainers, dim)) {
      const [x, y, z] = key.split(',').map(Number);
      containers.push({ x, y, z, items });
    }
    const snapshot = { dim, blocks, containers, pos };
    if (recoveryId) snapshot.recoveryId = recoveryId;
    this.sendTo(player, MSG.DIMENSION_WORLD, snapshot);
    this.replayDrops(player, dim);
    for (const p of this.players.values()) {
      if (p.id === player.id || p.dim !== dim) continue;
      this.sendTo(player, MSG.PLAYER_JOIN, this.joinInfo(p));
    }
  }

  onWorldReady(player, msg) {
    const recovery = player && player._recovery;
    if (!recovery || recovery.ready || this.players.get(player.id) !== player ||
        player.ws?.readyState !== 1 || msg.recoveryId !== recovery.recoveryId || msg.dim !== recovery.dim || player.dim !== recovery.dim) return;
    player._recovery = null;
    this.sendTo(player, MSG.WORLD_RESUMED, { recoveryId: recovery.recoveryId, dim: recovery.dim });
  }

  // Idea-3C：档案上报（last-write-wins；只存内存+标脏，10s 扫描节流落盘）
  onProfileSave(player, msg) {
    const prof = sanitizePlayerProfile(msg.profile);
    if (!prof) return; // 非法档案静默丢弃（信任场景下的最低防线）
    // R8：用 defineProperty 写入自有键，昵称恰为 __proto__ 时也不会改档案表原型
    Object.defineProperty(this.playerProfiles, player.name, {
      value: prof, enumerable: true, writable: true, configurable: true,
    });
    this._profilesDirty = true;
  }

  // Build 21 M2：玩家皮肤上报——校验后入账本并广播给其他玩家（S2C 带 id；本人已有，免发）。
  // 皮肤为内存态：退房即删（重连后客户端重发），不进快照/存档。
  onSkinSet(player, msg) {
    const data = typeof msg.data === 'string' ? msg.data : '';
    const model = msg.model === 'slim' ? 'slim' : 'classic';
    if (!data.startsWith('data:image/png;base64,') || data.length > 16384) {
      console.log(`[skin] ${player.name}#${player.id} 上报被拒（格式/体积）`);
      return;
    }
    this.playerSkins.set(player.id, { data, model });
    let sent = 0;
    for (const p of this.players.values()) {
      if (p.id === player.id) continue;
      this.sendTo(p, MSG.SKIN_SET, { id: player.id, data, model });
      sent++;
    }
    console.log(`[skin] ${player.name}#${player.id} 上报 ${model} ${data.length}B → 广播 ${sent} 人（账本 ${this.playerSkins.size}）`);
  }

  // Idea-3C：档案落盘（退房即刷 + 10s 脏扫描共用）；无回调时只清脏标记
  saveProfiles() {
    this._profilesDirty = false;
    if (this.onSaveProfiles) this.onSaveProfiles(this);
  }

  modeOfHost() {
    const h = this.players.get(this.hostId);
    return h ? h.mode : 'survival';
  }

  // 阶段11：游戏内权限——host，或昵称在 config.roomOps[房间名] 名单内的玩家（改模式/设时间/重建世界）
  isOperator(player) {
    if (!player) return false;
    if (player.id === this.hostId) return true;
    const table = this.config && this.config.roomOps;
    const ops = table && Object.prototype.hasOwnProperty.call(table, this.name) ? table[this.name] : null;
    return !!(ops && ops.length && ops.includes(player.name));
  }

  // 重建当前房间世界（阶段5，仅 host 可触发）：新种子 + 清空方块/掉落/时间，
  // 广播 WORLD_INFO(restart) 让所有端重启本地世界，并重放 PLAYER_JOIN 让各端重建远端玩家
  resetWorld() {
    this._cancelAllBlockReplays();
    for (const p of this.players.values()) {
      p._recovery = null;
      p.dim = DEFAULT_DIMENSION;
    }
    this.seed = Math.floor(Math.random() * 2147483647);
    this.dimensionBlocks.clear();
    this.dimensionContainers.clear();
    this.dimensionHoppers.clear();
    this._flowHot.clear();
    this.dimensionFurnaces.clear();
    this._furnaceSyncAt.clear();
    // B51 R3：重建世界 = 新地形，工业机器账本与索引一并作废（世界规则不变）
    this.dimensionIndustry.clear();
    this.dimensionIndustryBlocks.clear();
    this.dimensionOverloads.clear();
    this._industryVersion++;
    this._industryNetCache.clear();
    this._industrySig.clear();
    this._industrySyncAt.clear();
    this._lastIndustryAt = 0;
    // B51 R4：每玩家每法术的最近一次施法时间（服务器硬约束施法间隔）
    this._magicCastAt = new Map();
    this._lastFurnaceAt = 0;
    this.drops.clear();
    // B35 D：重建世界 = 新种子，旧遗迹键（含锚点）全部失效，账本与领取记录一并清空
    this.ruins.clear();
    this.ruinClaims.clear();
    this.time = 0.35;
    this.nextMobId = 1;
    this.nextDropId = 1;
    // B51：重建只重置地形与运行账本，世界规则（额外内容清单）保持不变
    this.broadcast(MSG.WORLD_INFO, { seed: this.seed, mode: this.modeOfHost(), time: this.time, hostId: this.hostId, room: this.name, restart: true, biomeScale: this.biomeScale, extraContent: serializeExtraContent(this.extraContent), aetherDusk: !!this.aetherDusk, finale: this.finaleInfo(), settings: this.settings() });
    for (const p of this.players.values()) {
      this.broadcast(MSG.PLAYER_JOIN, this.joinInfo(p), p.id);
    }
    this.save();
    console.log(`[世界] 房间「${this.name}」已重建 seed=${this.seed} (${this.players.size}人)`);
  }

  // 玩家消息路由
  handle(player, msg) {
    if (player._recovery && msg.t !== MSG.WORLD_READY && msg.t !== MSG.PING) return;
    switch (msg.t) {
      case MSG.BLOCK_SET: this.onBlockSet(player, msg); break;
      case MSG.BLOCK_SET_BATCH: this.onBlockSetBatch(player, msg); break;
      case MSG.CONTAINER_SET: this.onContainerSet(player, msg); break;
      case MSG.HOPPER_FILTER: this.onHopperFilter(player, msg); break; // B53 R1
      case MSG.HARVEST_OUTPUT: this.onHarvestOutput(player, msg); break; // B53 R2
      case MSG.FURNACE_OPEN: this.onFurnaceOpen(player, msg); break;
      case MSG.INDUSTRY_ACTION: this.onIndustryAction(player, msg); break; // B51 R3
      case MSG.INDUSTRY_OPEN: this.onIndustryOpen(player, msg); break;     // B52 R2
      case MSG.MAGIC_CAST: this.onMagicCast(player, msg); break;          // B51 R4
      case MSG.FURNACE_SET: this.onFurnaceSet(player, msg); break;
      case MSG.DROP_SPAWN: this.onDropSpawn(player, msg); break;
      case MSG.DROP_TAKEN: this.onDropTaken(player, msg); break;
      case MSG.MOB_SPAWN: this.onMobSpawn(player, msg); break;
      case MSG.MOB_ATTACK: this.onMobAttack(player, msg); break;
      case MSG.MOB_DIED: this.onMobDied(player, msg); break;
      case MSG.REDSTONE_STATE: this.onRedstoneState(player, msg); break;
      case MSG.ARROW_SHOT: this.onArrowShot(player, msg); break;
      case MSG.WITHER_SKULL: this.onWitherSkull(player, msg); break;
      case MSG.COLOSSUS_SLAM: this.onColossusSlam(player, msg); break;
      case MSG.AETHER_STATE: this.onAetherState(player, msg); break;
      case MSG.FINALE_STATE: this.onFinaleState(player, msg); break;
      case MSG.SKIN_SET: this.onSkinSet(player, msg); break;
      case MSG.PLAYER_STATE: this.onPlayerState(player, msg); break;
      case MSG.EMOTE: this.onEmote(player, msg); break;
      case MSG.PLAYER_FULL: this.onPlayerFull(player, msg); break;
      case MSG.ATTACK_PLAYER: this.onAttack(player, msg); break;
      case MSG.PLAYER_DIED: this.onPlayerDied(player, msg); break;
      case MSG.RESPAWN: this.onRespawn(player, msg); break;
      case MSG.GAMEMODE: this.onGamemode(player, msg); break;
      case MSG.SWITCH_DIMENSION: this.onSwitchDimension(player, msg); break;
      case MSG.WORLD_READY: this.onWorldReady(player, msg); break;
      case MSG.SET_TIME: this.onSetTime(player, msg); break;
      case MSG.CHAT: this.onChat(player, msg); break;
      case MSG.TEAM_JOIN: this.onTeamJoin(player, msg); break;
      case MSG.TEAM_LEAVE: this.onTeamLeave(player); break;
      case MSG.TEAM_LIST: this.sendTo(player, MSG.TEAMS, this.teamsPayload()); break;
      case MSG.JOURNAL_MARKER: this.onJournalMarker(player, msg); break;
      case MSG.JOURNAL_MARKER_DELETE: this.onJournalMarkerDelete(player, msg); break;
      case MSG.WAYMARK_SUBMIT: this.onWaymarkSubmit(player, msg); break;
      case MSG.RUIN_STATE: this.onRuinState(player, msg); break;
      case MSG.RUIN_CLAIM: this.onRuinClaim(player, msg); break;
      case MSG.RACE_SAVE: this.onRaceSave(player, msg); break;
      case MSG.RACE_DELETE: this.onRaceDelete(player, msg); break;
      case MSG.RACE_RECORD: this.onRaceRecord(player, msg); break;
      case MSG.BLUEPRINT_SAVE: this.onBlueprintSave(player, msg); break;
      case MSG.BLUEPRINT_DELETE: this.onBlueprintDelete(player, msg); break;
      case MSG.PING:
        // 阶段10：回显 seq + 客户端时间戳 ts，供客户端直测网络 RTT
        this.sendTo(player, MSG.PONG, { seq: safeInt(msg.seq), ts: safeNum(msg.ts, 0) });
        break;
      default: break;
    }
  }

  // Build 65 R8：单条与批量共用的放置准入校验（返回拒绝类型，null=允许）。
  // 规则：模块开关（魔法/工业/联动）→ 每房间漏斗上限 → 潮工方块总数上限 → 单网络节点上限。
  _placementDenied(dim, blocks, key, x, y, z, id) {
    if (isMagicId(id) && !(this.extraContent && this.extraContent.magic === true)) return 'magic';
    if (isIndustryId(id) && !industryAllowedIn(id, this.extraContent)) return 'module';
    const prevId = blocks.has(key) ? blocks.get(key) : 0;
    if (isHopperId(id)) {
      const hoppers = this.dimBucket(this.dimensionHoppers, dim);
      if (!hoppers.has(key) && this._hopperTotal() >= FLOW_HOPPER_LIMIT) return 'hopper';
    }
    // B53 R3：潮工方块两道上限——每房间方块总数 + 单网络节点数（已在该格的工业方块替换不算新增）
    if (isIndustryId(id) && !industryKindOf(prevId)) {
      if (this._industryBlockTotal() >= INDUSTRY_BLOCK_LIMIT) return 'industry';
      const size = projectedNetworkSize(
        this._industryNetworks(dim),
        this.dimBucket(this.dimensionIndustryBlocks, dim), x, y, z,
        this.dimBucket(this.dimensionIndustry, dim),
      );
      if (size > NETWORK_MAX_NODES) return 'network';
    }
    return null;
  }

  _denialChatText(kind) {
    if (kind === 'hopper') return `本房间漏斗已达上限（${FLOW_HOPPER_LIMIT} 个）`;
    if (kind === 'industry') return `本房间潮工方块已达上限（${INDUSTRY_BLOCK_LIMIT} 个）`;
    if (kind === 'network') return `再连一节就超过 ${NETWORK_MAX_NODES} 节点：这条轴太长了`;
    return '';
  }

  onBlockSet(player, msg) {
    const x = safeInt(msg.x), y = safeInt(msg.y), z = safeInt(msg.z), id = safeInt(msg.id);
    if (id < 0 || id > 65535) return;
    if (!isWorldPos(x, y, z)) return;
    const dim = player.dim; // M4：归入发起者当前维度的账本，广播只发同维度玩家
    const blocks = this.dimBucket(this.dimensionBlocks, dim);
    const containers = this.dimBucket(this.dimensionContainers, dim);
    const key = `${x},${y},${z}`;
    const denied = this._placementDenied(dim, blocks, key, x, y, z, id);
    if (denied) {
      this.sendTo(player, MSG.BLOCK_CHANGE, { x, y, z, id: blocks.has(key) ? blocks.get(key) : 0, by: 0, d: dim });
      const text = this._denialChatText(denied);
      if (text) this.sendTo(player, MSG.CHAT, { from: '系统', fromId: 0, text });
      return;
    }
    // 0 是确定性地形上的显式空气修改，不能与“该坐标没有账本项”混为一谈。
    blocks.set(key, id);
    if (id === 0) {
      containers.delete(key); // T5：箱子被挖 → 容器账本一并清除（内容散落由挖掘方 drop_spawn 上报）
    }
    this.trackHopperBlock(dim, key, id); // B36 F-1：漏斗索引与方块账本同步
    // B51 R3：工业方块索引 + 机器消失 → 清账本并散落内容物（服务器权威）
    const prevIndustry = this._industryKindAt(dim, key);
    this.trackIndustryBlock(dim, key, id);
    if (prevIndustry && !isIndustryId(id)) this.dropIndustryAt(dim, key);
    // B36 F-2：熔炉被挖毁/换成非熔炉 → 清账本并散落内容物（服务器权威，联机端不再本地散落）
    if (!isFurnaceId(id)) this.dropFurnaceAt(dim, key);
    this.broadcastDim(MSG.BLOCK_CHANGE, { x, y, z, id, by: player.id, d: dim }, dim, player.id);
    this.saveSoon();
  }

  // B26 流体批量：逐格落账本（与单格同规则）后一条批量广播；限速按消息计（1 条）不按格数
  onBlockSetBatch(player, msg) {
    if (!Array.isArray(msg.list) || msg.list.length === 0 || msg.list.length > 512) return;
    const dim = player.dim;
    const blocks = this.dimBucket(this.dimensionBlocks, dim);
    const containers = this.dimBucket(this.dimensionContainers, dim);
    const changes = [];
    let rollback = null;
    const deniedKinds = new Set();
    for (const it of msg.list) {
      if (!Array.isArray(it) || it.length !== 4) continue;
      const x = safeInt(it[0]), y = safeInt(it[1]), z = safeInt(it[2]), id = safeInt(it[3]);
      if (id < 0 || id > 65535) continue;
      if (!isWorldPos(x, y, z)) continue;
      const key = `${x},${y},${z}`;
      // Build 65 R8：与单条路径共用同一套准入校验（模块开关/漏斗上限/工业方块与网络上限），
      // 被拒的格跳过并记下回滚，防止批量通道绕过单条上限。
      const denied = this._placementDenied(dim, blocks, key, x, y, z, id);
      if (denied) {
        if (!rollback) rollback = [];
        rollback.push([x, y, z, blocks.has(key) ? blocks.get(key) : 0]);
        deniedKinds.add(denied);
        continue;
      }
      // 与单条路径同义：显式保留空气值，容器内容另行清理。
      blocks.set(key, id);
      if (id === 0) {
        containers.delete(key);
      }
      this.trackHopperBlock(dim, key, id); // B36 F-1：漏斗索引与方块账本同步
      // B51 R3：工业方块索引 + 机器消失 → 清账本 + 散落
      const prevIndustry = this._industryKindAt(dim, key);
      this.trackIndustryBlock(dim, key, id);
      if (prevIndustry && !isIndustryId(id)) this.dropIndustryAt(dim, key);
      if (!isFurnaceId(id)) this.dropFurnaceAt(dim, key); // B36 F-2：熔炉消失 → 清账本 + 散落
      changes.push([x, y, z, id]);
    }
    if (rollback) {
      for (const [x, y, z, prevId] of rollback) {
        this.sendTo(player, MSG.BLOCK_CHANGE, { x, y, z, id: prevId, by: 0, d: dim });
      }
      for (const kind of deniedKinds) {
        const text = this._denialChatText(kind);
        if (text) this.sendTo(player, MSG.CHAT, { from: '系统', fromId: 0, text });
      }
    }
    if (!changes.length) return;
    this.broadcastDim(MSG.BLOCK_CHANGE_BATCH, { list: changes, by: player.id, d: dim }, dim, player.id);
    this.saveSoon();
  }

  // T5：容器整箱同步（last-write-wins，与方块账本同仲裁策略；M4：按维度分桶 + 同维广播）
  // B34-A：四界游记共享标记（房间权威账本）----
  // 个人标记只在本端可见；玩家明确点「分享」后才上报，这里统一清洗、分配服务端 id 并注入归属。
  // 上限与客户端 src/core/Journal.js 同口径（256 条 / label 48 / owner 24）。
  journalMarkersPayload() {
    return { markers: [...this.journalMarkers.values()] };
  }

  onJournalMarker(player, msg) {
    if (!allowJournalWrite(player)) return; // 超量分享静默丢弃，不断开连接
    const clean = sanitizeJournalMarker(msg);
    if (!clean) return; // 非法维度/坐标/文本直接忽略（客户端字段一律不可信）
    // 同 owner 的同维度同坐标同文本 = 同一条标记：重复分享幂等，原样回报已有条目
    const contentKey = journalContentKey(player.id, clean);
    for (const marker of this.journalMarkers.values()) {
      if (journalContentKey(marker.ownerId, marker) === contentKey) {
        this.sendTo(player, MSG.JOURNAL_MARKER_ADD, { marker });
        return;
      }
    }
    let id = `j-${this.nextJournalMarkerId}`;
    while (this.journalMarkers.has(id)) id = `j-${++this.nextJournalMarkerId}`;
    this.nextJournalMarkerId++;
    const marker = { id, ...clean, ownerId: player.id, owner: cleanJournalText(player.name, JOURNAL_MARKER_OWNER_MAX) };
    this.journalMarkers.set(id, marker);
    while (this.journalMarkers.size > JOURNAL_MARKER_LIMIT) this.journalMarkers.delete(this.journalMarkers.keys().next().value);
    this.broadcast(MSG.JOURNAL_MARKER_ADD, { marker }); // 含分享者本人：各端顺序一致
    this.saveSoon();
  }

  // 删除共享标记：仅 owner 或房间 operator；越权静默拒绝（不回错误码，避免探测他人标记）
  onJournalMarkerDelete(player, msg) {
    const id = typeof msg.id === 'string' ? msg.id : '';
    const marker = this.journalMarkers.get(id);
    if (!marker) return;
    if (marker.ownerId !== player.id && !this.isOperator(player)) return;
    this.journalMarkers.delete(id);
    this.broadcast(MSG.JOURNAL_MARKER_REMOVED, { id, by: player.id });
    this.saveSoon();
  }

  // B34-B：航标进度全量（进房/重连下发）
  waymarksPayload() {
    return { list: [...this.waymarks.entries()].map(([key, value]) => [key, value.stage, value.byName]) };
  }

  // B34-B：三阶段修复提交。服务器只负责「严格顺序 + 一次性」：
  // 阶段必须恰好等于当前阶段 +1，重复 / 越级 / 两人并发提交一律拒绝，并把权威当前值回给提交者
  // （客户端只在收到自己触发的更新回执后才扣材料，因此不会双重扣料）。
  // 边界：材料由客户端本地扣除——服务器不持有背包，无法校验实物；协议文档注明该限制。
  onWaymarkSubmit(player, msg) {
    const key = sanitizeWaymarkKey(msg && msg.key);
    const stage = cleanWaymarkStage(msg && msg.stage);
    const current = (key && this.waymarks.get(key) ? this.waymarks.get(key).stage : 0);
    const deny = (reason) => this.sendTo(player, MSG.WAYMARK_DENY, { key: key || '', stage, current, reason });
    if (!key) return deny('key');
    if (!stage) return deny('stage');
    if (player.dim !== 'aether') return deny('dim'); // 只能在天域塔顶提交
    if (!allowWaymarkWrite(player)) return deny('rate');
    if (stage !== current + 1) return deny('order');
    if (!this.waymarks.has(key) && this.waymarks.size >= WAYMARK_LIMIT) return deny('limit');
    const byName = cleanJournalText(player.name, WAYMARK_OWNER_MAX);
    this.waymarks.set(key, { stage, byName });
    this.broadcast(MSG.WAYMARK_UPDATE, { key, stage, byId: player.id, byName }); // 含提交者本人：各端顺序一致
    this.saveSoon();
  }

  // B35 D：遗迹全量（进房/重连下发）：{ ruins: { key: { state, byName, at } } }
  ruinsPayload() {
    const ruins = {};
    for (const [key, value] of this.ruins) ruins[key] = { state: value.state, byName: value.byName, at: value.at };
    return { ruins };
  }

  // B35 D：上报解开。服务器不重跑判定（读本地世界），只重算键合法性、维度作用域与一次性语义：
  // 键必须是「维度|类型|锚点x|锚点z」且类型属于该维度；玩家必须在对应维度；已解开则静默幂等。
  onRuinState(player, msg) {
    const key = sanitizeRuinKey(msg && msg.key);
    const deny = (reason) => this.sendTo(player, MSG.RUIN_DENY, { key: key || '', reason });
    if (!key) return deny('key');
    const parsed = parseRuinKey(key);
    if (!parsed || player.dim !== parsed.dim) return deny('dim');
    if (!allowRuinWrite(player)) return deny('rate');
    if (this.ruins.has(key)) return; // 幂等：两人同时解开只记一次，不重复广播
    if (this.ruins.size >= RUIN_LIMIT) return deny('limit');
    const byName = cleanJournalText(player.name, RUIN_NAME_MAX);
    const at = Date.now();
    this.ruins.set(key, { state: 'solved', byName, at });
    this.broadcast(MSG.RUIN_UPDATE, { key, state: 'solved', byId: player.id, byName, at }); // 含提交者本人
    this.saveSoon();
  }

  // B35 D：领取纪念奖励。每处机关全房只发一次（先到者得，其余人 RUIN_DENY reason='claimed'）；
  // 奖励内容由客户端按类型本地生成，服务器只发回执 —— 客户端不能靠构造 key 造出未解锁的奖励。
  onRuinClaim(player, msg) {
    const key = sanitizeRuinKey(msg && msg.key);
    const deny = (reason) => this.sendTo(player, MSG.RUIN_DENY, { key: key || '', reason });
    if (!key) return deny('key');
    const parsed = parseRuinKey(key);
    if (!parsed || player.dim !== parsed.dim) return deny('dim');
    if (!allowRuinWrite(player)) return deny('rate');
    if (!this.ruins.has(key)) return deny('locked');
    if (this.ruinClaims.has(key)) return deny('claimed');
    const byName = cleanJournalText(player.name, RUIN_NAME_MAX);
    const at = Date.now();
    this.ruinClaims.set(key, { byId: player.id, byName, at });
    this.sendTo(player, MSG.RUIN_CLAIMED, { key, byId: player.id, byName, at });
    this.saveSoon();
  }

  // B35 D：重置遗迹账本（单处或全房间）。玩家触发时只有房间 operator 可做；管理面板经鉴权后直接调用。
  // 重置会连带清掉该机关的领取记录——重置后重新解开可以再领一次（op 的显式动作）。
  resetRuins(player, key = null) {
    if (player && !this.isOperator(player)) return { ok: false, reason: 'owner', removed: 0 };
    const raw = typeof key === 'string' && key ? key : '';
    const target = raw ? sanitizeRuinKey(raw) : '';
    if (raw && !target) return { ok: false, reason: 'key', removed: 0 };
    let removed = 0;
    if (target) {
      if (this.ruins.delete(target)) removed = 1;
      this.ruinClaims.delete(target);
    } else {
      removed = this.ruins.size;
      this.ruins.clear();
      this.ruinClaims.clear();
    }
    if (removed) {
      this.broadcast(MSG.RUIN_STATE, this.ruinsPayload()); // 全量覆盖，各端立刻收敛
      this.saveSoon();
    }
    return { ok: true, removed };
  }

  // Build 35 E：蓝图全量（进房/重连下发）。
  blueprintsPayload() {
    return { blueprints: [...this.blueprints.values()] };
  }

  onBlueprintSave(player, msg) {
    const raw = msg && msg.blueprint;
    const id = cleanBlueprintId(raw && raw.id);
    const deny = (reason) => this.sendTo(player, MSG.BLUEPRINT_DENY, { id, reason });
    if (!id) return deny('id');
    const existing = this.blueprints.get(id);
    const ownerId = String(player.id);
    if (existing && existing.byId !== ownerId && !this.isOperator(player)) return deny('owner');
    if (!existing && this.blueprints.size >= BLUEPRINT_LIMIT) return deny('limit');
    if (existing && existing.rev >= 99999) return deny('revision');
    if (!BLUEPRINT_DIMS.includes(player.dim)) return deny('dim');
    if (!allowBlueprintWrite(player)) return deny('rate');
    const result = sanitizeBlueprintContent(raw);
    if (!result.blueprint) return deny(result.reason);
    const blueprint = {
      ...result.blueprint,
      dim: player.dim,
      rev: existing ? existing.rev + 1 : 1,
      byId: existing ? existing.byId : ownerId,
    };
    this.blueprints.set(id, blueprint);
    this.broadcast(MSG.BLUEPRINT_UPDATE, { blueprint });
    this.saveSoon();
  }

  onBlueprintDelete(player, msg) {
    const id = cleanBlueprintId(msg && msg.id);
    const deny = (reason) => this.sendTo(player, MSG.BLUEPRINT_DENY, { id, reason });
    if (!id) return deny('id');
    const existing = this.blueprints.get(id);
    if (!existing) return deny('missing');
    if (existing.byId !== String(player.id) && !this.isOperator(player)) return deny('owner');
    if (!allowBlueprintWrite(player)) return deny('rate');
    this.blueprints.delete(id);
    this.broadcast(MSG.BLUEPRINT_REMOVED, { id });
    this.saveSoon();
  }

  // B34-C：赛道定义 + 成绩全量（进房/重连下发）
  racesPayload() {
    return {
      tracks: [...this.races.values()].map((t) => ({ ...t, points: t.points.map((p) => ({ x: p.x, y: p.y, z: p.z })) })),
      records: [...this.raceRecords.entries()].map(([key, value]) => [key, value.ms, value.byName]),
    };
  }

  // 删除赛道时清掉它的成绩：只清指定修订，或整条赛道（rev=null）
  _purgeRaceRecords(id, revision = null) {
    for (const key of [...this.raceRecords.keys()]) {
      const parts = key.split('#');
      if (parts[0] !== id) continue;
      if (revision !== null && Number(parts[1]) !== revision) continue;
      this.raceRecords.delete(key);
    }
  }

  // 赛道保存：维度/归属/修订号由服务器决定；编辑只有创建者或房间 operator 可做。
  // 编辑会递增修订号，并清掉旧修订的成绩——旧成绩不充当新赛道的纪录。
  onRaceSave(player, msg) {
    const id = cleanRaceId(msg && msg.id);
    const deny = (reason) => this.sendTo(player, MSG.RACE_DENY, { id: id || '', reason });
    if (!id) return deny('id');
    if (!msg || msg.dim !== player.dim) return deny('dim'); // 客户端声明的维度必须与服务器记录一致
    const existing = this.races.get(id);
    if (existing && existing.byId !== player.id && !this.isOperator(player)) return deny('owner');
    if (!existing && this.races.size >= RACE_LIMIT) return deny('limit');
    if (!allowRaceWrite(player)) return deny('rate');
    const revision = existing ? Math.min(99999, existing.revision + 1) : 1;
    const track = sanitizeRaceTrack(msg, {
      dim: player.dim,
      byId: existing ? existing.byId : player.id,
      byName: existing ? existing.byName : player.name,
      revision,
    });
    if (!track) return deny('track');
    this.races.set(track.id, track);
    if (existing) this._purgeRaceRecords(track.id, existing.revision);
    this.broadcast(MSG.RACE_UPDATE, { track }); // 含保存者本人：各端顺序一致
    this.saveSoon();
  }

  onRaceDelete(player, msg) {
    const id = cleanRaceId(msg && msg.id);
    if (!id) return;
    const track = this.races.get(id);
    if (!track) return;
    if (track.byId !== player.id && !this.isOperator(player)) {
      this.sendTo(player, MSG.RACE_DENY, { id, reason: 'owner' });
      return;
    }
    this.races.delete(id);
    this._purgeRaceRecords(id); // 赛道没了，成绩一并清掉
    this.broadcast(MSG.RACE_REMOVED, { id });
    this.saveSoon();
  }

  // 成绩上报：只接受当前修订与本人所在维度；每人每条赛道每修订只留更快的一条。
  // 边界：服务器不验证真实运动轨迹（客户端本地计时），界面不得宣称已验证。
  onRaceRecord(player, msg) {
    const id = cleanRaceId(msg && msg.id);
    const deny = (reason) => this.sendTo(player, MSG.RACE_DENY, { id: id || '', reason });
    const track = id ? this.races.get(id) : null;
    if (!track) return deny('track');
    if (safeInt(msg.revision) !== track.revision) return deny('revision'); // 编辑后的旧修订成绩不接受
    if (track.dim !== player.dim) return deny('dim');
    const ms = cleanRaceMillis(msg.ms);
    if (!ms) return deny('time');
    if (!allowRaceWrite(player)) return deny('rate');
    const key = `${id}#${track.revision}#${player.id}`;
    const prev = this.raceRecords.get(key);
    if (prev && prev.ms <= ms) return; // 不是更快：静默忽略（不重复广播）
    if (!prev && this.raceRecords.size >= RACE_RECORD_LIMIT) return deny('limit');
    const byName = cleanJournalText(player.name, RACE_NAME_MAX);
    this.raceRecords.set(key, { ms, byName });
    this.broadcast(MSG.RACE_RECORD_UPDATE, { id, revision: track.revision, byId: player.id, byName, ms });
    this.saveSoon();
  }

  onContainerSet(player, msg) {
    const x = safeInt(msg.x), y = safeInt(msg.y), z = safeInt(msg.z);
    if (!isWorldPos(x, y, z)) return;
    if (!Array.isArray(msg.items) || msg.items.length !== 27) return;
    const items = msg.items.map((s) => this.sanitizeStack(s));
    const dim = player.dim;
    const key = `${x},${y},${z}`;
    const containers = this.dimBucket(this.dimensionContainers, dim);
    // B36 F-1：两条同步路径共存的关键分界——漏斗管理中的容器由服务器权威（服务器改 → 广播）；
    // 客户端改写一律拒绝，并回发权威内容让对方回滚（照 drop_deny 的做法）。
    if (this._isFlowManaged(dim, key)) {
      this.sendTo(player, MSG.CONTAINER_DENY, {
        x, y, z, d: dim, by: 0,
        items: containers.get(key) || new Array(27).fill(null),
      });
      return;
    }
    if (!containers.has(key) && this._containerTotal() >= CONTAINER_LIMIT) {
      this.sendTo(player, MSG.CONTAINER_DENY, { x, y, z, d: dim, by: 0, items: new Array(27).fill(null) });
      return;
    }
    containers.set(key, items);
    this.broadcastDim(MSG.CONTAINER_SET, { x, y, z, items, by: player.id, d: dim }, dim, player.id);
    this.saveSoon();
  }

  // B53 R1：分拣漏斗的过滤槽设置。漏斗容器本体仍归服务器（CONTAINER_SET 对它整箱拒绝），
  // 这里只允许写最后一格——过滤槽是"设置"，不是搬运内容，所以单独开一条消息。
  // 校验：目标必须是本维度的分拣漏斗；stack 走 sanitizeStack（name 限长 / count 1-64）；
  // data 不被采信（过滤只认物品名，带 data 也按名字判定，写进去没有意义）。
  onHopperFilter(player, msg) {
    const x = safeInt(msg.x), y = safeInt(msg.y), z = safeInt(msg.z);
    if (!isWorldPos(x, y, z)) return;
    const dim = player.dim;
    const key = `${x},${y},${z}`;
    const blocks = this.dimBucket(this.dimensionBlocks, dim);
    if (!isFilterHopperId(blocks.has(key) ? blocks.get(key) : -1)) return; // 只认分拣漏斗本身
    const containers = this.dimBucket(this.dimensionContainers, dim);
    let items = containers.get(key);
    if (!items) {
      if (this._containerTotal() >= CONTAINER_LIMIT) return;
      items = new Array(27).fill(null);
      containers.set(key, items);
    }
    const st = msg.stack ? this.sanitizeStack({ name: msg.stack.name, count: msg.stack.count }) : null;
    items[26] = st;
    // 广播给全维度（**含发起者**）：发起者的本地视图是乐观写入，由这条权威内容收敛
    this.broadcastDim(MSG.CONTAINER_SET, { x, y, z, items, by: player.id, d: dim }, dim);
    this.saveSoon();
  }

  // B53 R2：收割机产物入箱。联机收割是**主机权威**（服务器看不到地形作物，只有方块账本），
  // 所以产物由主机上报，服务器只做三件事：认容器格、认旁边那台朝外开刀的收割机、
  // 把物品写进权威账本并广播。校验不过就静默丢弃（轻信任模型下与 block_set 同级）；
  // 装不下的部分转成掉落物——宁可掉在地上，也不吞掉玩家收成。
  onHarvestOutput(player, msg) {
    const x = safeInt(msg.x), y = safeInt(msg.y), z = safeInt(msg.z);
    if (!isWorldPos(x, y, z)) return;
    if (!Array.isArray(msg.items) || !msg.items.length || msg.items.length > 4) return;
    const dim = player.dim;
    const key = `${x},${y},${z}`;
    const blocks = this.dimBucket(this.dimensionBlocks, dim);
    if (!isContainerId(blocks.has(key) ? blocks.get(key) : -1)) return;
    // 容器必须在某台收割机的正背面：机器在「容器 + 朝向」那一格，且机器朝向就是那个方向
    let fromHarvester = false;
    for (const [dx, dz, facing] of [[0, 1, 's'], [0, -1, 'n'], [1, 0, 'e'], [-1, 0, 'w']]) {
      const mid = blocks.get(`${x + dx},${y},${z + dz}`);
      if (mid && harvesterFacingOf(mid) === facing) { fromHarvester = true; break; }
    }
    if (!fromHarvester) return;
    const drops = [];
    for (const raw of msg.items) {
      const st = this.sanitizeStack(raw);
      if (st) drops.push(st);
    }
    if (!drops.length) return;
    const containers = this.dimBucket(this.dimensionContainers, dim);
    let items = containers.get(key);
    if (!items) {
      if (this._containerTotal() >= CONTAINER_LIMIT) {
        // 账本已满：不建新容器，产物全部落地（绝不吞玩家收成）
        for (const left of drops) this._spawnServerDrop(dim, x + 0.5, y + 0.5, z + 0.5, left.name, left.count, left.data);
        this.saveSoon();
        return;
      }
      items = new Array(27).fill(null);
      containers.set(key, items);
    }
    const leftover = insertAllIntoSlots(items, drops);
    this.broadcastDim(MSG.CONTAINER_SET, { x, y, z, items, by: player.id, d: dim }, dim);
    this._flowHot.set(`${dim}|${key}`, Date.now()); // 刚被机器写过：客户端旧视图不许覆盖
    for (const left of leftover) {
      this._spawnServerDrop(dim, x + 0.5, y + 0.5, z + 0.5, left.name, left.count, left.data);
    }
    this.saveSoon();
  }

  // ── B36 F-1 漏斗搬运（服务器权威节拍）────────────────────────────────────────
  // 漏斗索引随方块账本维护：写入/挖掉/批量同步/世界重建/快照恢复五条入口全部收敛到 trackHopperBlock。
  trackHopperBlock(dim, key, id) {
    const bucket = this.dimBucket(this.dimensionHoppers, dim);
    const facing = hopperFacingOf(id);
    if (facing) bucket.set(key, facing);
    else bucket.delete(key);
  }

  _hopperTotal() {
    let n = 0;
    for (const m of this.dimensionHoppers.values()) n += m.size;
    return n;
  }

  // 该容器是否归服务器搬运所有：漏斗自身恒为服务器内容；
  // 其余容器在「最近被搬运写过」的窗口内也算（避免客户端用旧视图覆盖刚搬过去的物品）。
  _isFlowManaged(dim, key) {
    if (this.dimBucket(this.dimensionHoppers, dim).has(key)) return true;
    const ts = this._flowHot.get(`${dim}|${key}`);
    return !!ts && (Date.now() - ts) <= FLOW_HOT_MS;
  }

  // 搬运 tick（index.mjs 每 200ms 调用；实际节拍由 config.flowIntervalMs 门控，flowEnabled=false 整段短路）。
  // 每 tick 每漏斗最多搬一堆；自动产生的 CONTAINER_SET 每容器一条（by: 0 + d 维度）。
  tickFlow(now = Date.now()) {
    const cfg = this.config || {};
    if (cfg.flowEnabled === false) return;
    const interval = Math.max(200, safeInt(cfg.flowIntervalMs, 200));
    if (now - this._lastFlowAt < interval) return;
    this._lastFlowAt = now;
    for (const [k, ts] of this._flowHot) {
      if (now - ts > FLOW_HOT_MS) this._flowHot.delete(k);
    }
    let dirty = false;
    for (const [dim, map] of this.dimensionHoppers) {
      if (!map.size) continue;
      const blocks = this.dimBucket(this.dimensionBlocks, dim);
      const containers = this.dimBucket(this.dimensionContainers, dim);
      const list = [];
      for (const [key, facing] of map) {
        const parts = key.split(',');
        const x = Number(parts[0]), y = Number(parts[1]), z = Number(parts[2]);
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
        list.push({ x, y, z, facing });
      }
      if (!list.length) continue;
      // 固定顺序 → 同 tick 结果确定（两条漏斗共用一个目标容器时也不抖）
      list.sort((a, b) => (a.x - b.x) || (a.y - b.y) || (a.z - b.z));
      const io = {
        getContainer: (x, y, z) => containers.get(`${x},${y},${z}`) || null,
        ensureContainer: (x, y, z) => {
          const k = `${x},${y},${z}`;
          const cur = containers.get(k);
          if (cur) return cur;
          // 只对「玩家放下过的容器方块」建账：未在方块账本里的位置（结构箱子/普通地形）不凭空造容器
          if (!isContainerId(blocks.has(k) ? blocks.get(k) : -1)) return null;
          if (this._containerTotal() >= CONTAINER_LIMIT) return null;
          const items = new Array(27).fill(null);
          containers.set(k, items);
          return items;
        },
        // B53 R1：搬运算法需要的"这一格是不是分拣漏斗"（过滤槽 = 容器最后一格）
        isFilterHopper: (x, y, z) => isFilterHopperId(blocks.has(`${x},${y},${z}`) ? blocks.get(`${x},${y},${z}`) : -1),
      };
      // B36 F-2：熔炉接线（出料口进内容槽，正上方熔炉只取产物）
      const furnaces = this.dimBucket(this.dimensionFurnaces, dim);
      const furnaceTouched = new Set();
      io.getFurnace = (x, y, z) => furnaces.get(x + ',' + y + ',' + z) || null;
      io.ensureFurnace = (x, y, z) => this.getOrCreateFurnace(dim, x + ',' + y + ',' + z);
      io.onFurnaceChanged = (x, y, z) => furnaceTouched.add(x + ',' + y + ',' + z);
      const touched = tickHopperFlow(list, io);
      // 熔炉按格合并广播（每格每 tick 最多一条）
      for (const fk of furnaceTouched) {
        const st = furnaces.get(fk);
        if (!st) continue;
        const fp = fk.split(',');
        this.broadcastDim(MSG.FURNACE_SET, this.furnaceMessage(Number(fp[0]), Number(fp[1]), Number(fp[2]), dim, st, 0), dim);
        this._furnaceSyncAt.set(dim + '|' + fk, now);
        dirty = true;
      }
      if (!touched.size) continue;
      dirty = true;
      for (const k of touched) {
        const items = containers.get(k);
        if (!items) continue;
        const parts = k.split(',');
        const x = Number(parts[0]), y = Number(parts[1]), z = Number(parts[2]);
        this.broadcastDim(MSG.CONTAINER_SET, { x, y, z, items, by: 0, d: dim }, dim);
        this._flowHot.set(`${dim}|${k}`, now);
      }
    }
    if (dirty) this.saveSoon();
  }

  // ── B36 F-2 熔炉账本（服务器权威烧炼与内容同步）──────────────────────────────
  // 消息形状：{x,y,z,d,by, input,fuel,output, burnTime,burnMax,cookTime}
  furnaceMessage(x, y, z, dim, st, by) {
    return {
      x, y, z, d: dim, by,
      input: st.input, fuel: st.fuel, output: st.output,
      burnTime: st.burnTime, burnMax: st.burnMax, cookTime: st.cookTime,
    };
  }

  // 快照恢复与客户端写入共用的状态清洗（进度是服务器自己的字段，非法值一律归 0）
  sanitizeFurnaceState(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    return {
      input: this.sanitizeStack(raw.input),
      fuel: this.sanitizeStack(raw.fuel),
      output: this.sanitizeStack(raw.output),
      burnTime: Math.max(0, safeNum(raw.burnTime, 0)),
      burnMax: Math.max(0, safeNum(raw.burnMax, 0)),
      cookTime: Math.max(0, safeNum(raw.cookTime, 0)),
    };
  }

  _furnaceTotal() {
    let n = 0;
    for (const m of this.dimensionFurnaces.values()) n += m.size;
    return n;
  }

  // 该坐标在当前维度是否是「方块账本里的熔炉」——熔炉账本只对真实存在的熔炉建条目
  _furnaceBlockInfo(dim, key) {
    const blocks = this.dimBucket(this.dimensionBlocks, dim);
    return furnaceInfoOf(blocks.has(key) ? blocks.get(key) : -1);
  }

  // 取（或建）熔炉账本条目：位置不是熔炉 / 已达房间上限 → null（不凭空造账）
  getOrCreateFurnace(dim, key) {
    const furnaces = this.dimBucket(this.dimensionFurnaces, dim);
    const cur = furnaces.get(key);
    if (cur) return cur;
    if (!this._furnaceBlockInfo(dim, key)) return null;
    if (this._furnaceTotal() >= FURNACE_LIMIT) return null;
    const st = emptyFurnaceState();
    furnaces.set(key, st);
    return st;
  }

  // C2S：打开熔炉界面 → 只回本人一条权威状态（不进广播面，避免每次开界面打扰别人）
  onFurnaceOpen(player, msg) {
    const x = safeInt(msg.x), y = safeInt(msg.y), z = safeInt(msg.z);
    if (!isWorldPos(x, y, z)) return;
    const dim = player.dim;
    const key = `${x},${y},${z}`;
    const st = this.getOrCreateFurnace(dim, key);
    if (!st) {
      if (this._furnaceBlockInfo(dim, key) && this._furnaceTotal() >= FURNACE_LIMIT) {
        this.sendTo(player, MSG.CHAT, { from: '系统', fromId: 0, text: `本房间熔炉账本已满（${FURNACE_LIMIT} 台）` });
      }
      return;
    }
    this.sendTo(player, MSG.FURNACE_SET, this.furnaceMessage(x, y, z, dim, st, 0));
  }

  // C2S：玩家改动熔炉内容槽 → 服务器只接受三个内容槽，进度字段一律以服务器为准
  onFurnaceSet(player, msg) {
    const x = safeInt(msg.x), y = safeInt(msg.y), z = safeInt(msg.z);
    if (!isWorldPos(x, y, z)) return;
    const dim = player.dim;
    const key = `${x},${y},${z}`;
    const st = this.getOrCreateFurnace(dim, key);
    if (!st) return;
    st.input = this.sanitizeStack(msg.input);
    st.fuel = this.sanitizeStack(msg.fuel);
    st.output = this.sanitizeStack(msg.output);
    this.broadcastDim(MSG.FURNACE_SET, this.furnaceMessage(x, y, z, dim, st, player.id), dim, player.id);
    this.saveSoon();
  }

  // 熔炉方块消失 → 账本条目删除 + 内容物散落（联机端不再本地散落，避免双份）
  dropFurnaceAt(dim, key) {
    if (!this.dimensionFurnaces.size) return;
    const furnaces = this.dimBucket(this.dimensionFurnaces, dim);
    const st = furnaces.get(key);
    if (!st) return;
    furnaces.delete(key);
    this._furnaceSyncAt.delete(`${dim}|${key}`);
    const parts = key.split(',');
    const x = Number(parts[0]), y = Number(parts[1]), z = Number(parts[2]);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
    let n = 0;
    for (const s of [st.input, st.fuel, st.output]) {
      if (!s || !s.name) continue;
      const id = this.nextDropId++;
      const entry = {
        x: x + 0.5, y: y + 0.5, z: z + 0.5, dim, spawnedAt: Date.now(),
        name: String(s.name).slice(0, 32), count: Math.min(64, Math.max(1, safeInt(s.count, 1))),
      };
      const data = sanitizeItemData(s.data);
      if (data) entry.data = data;
      if (!this._addDrop(id, entry, true)) continue;
      this.broadcastDim(MSG.DROP_SPAWN, this.dropMessage(id, entry), dim);
      n++;
    }
    if (n) this.saveSoon();
  }

  // 烧炼推进（index.mjs 每 200ms 调用）。进度与产出全部归服务器：
  // 内容物变化即时广播，其余按 FURNACE_SYNC_MS 节拍同步进度；点燃态与方块家族随时对齐。
  tickFurnaces(now = Date.now()) {
    if (!this.dimensionFurnaces.size) { this._lastFurnaceAt = now; return; }
    const dt = this._lastFurnaceAt ? Math.min(1, Math.max(0, (now - this._lastFurnaceAt) / 1000)) : 0;
    this._lastFurnaceAt = now;
    if (dt <= 0) return;
    let dirty = false;
    for (const [dim, furnaces] of this.dimensionFurnaces) {
      if (!furnaces.size) continue;
      const blocks = this.dimBucket(this.dimensionBlocks, dim);
      for (const [key, st] of furnaces) {
        const info = furnaceInfoOf(blocks.has(key) ? blocks.get(key) : -1);
        // 方块已不在这一格（被挖/被换）→ 条目作废（内容散落由方块改动路径处理过）
        if (!info) { furnaces.delete(key); this._furnaceSyncAt.delete(`${dim}|${key}`); dirty = true; continue; }
        const r = tickFurnaceState(st, dt);
        if (r.slotsChanged) dirty = true;
        const parts = key.split(',');
        const x = Number(parts[0]), y = Number(parts[1]), z = Number(parts[2]);
        // 点燃态与方块家族对齐（重启后自愈：账本说在烧而方块是熄灭态也会被纠正）
        const lit = st.burnTime > 0;
        if (info.lit !== lit) {
          blocks.set(key, furnaceBlockId(info.facing, lit));
          this.broadcastDim(MSG.BLOCK_CHANGE, { x, y, z, id: blocks.get(key), by: 0, d: dim }, dim);
          dirty = true;
        }
        const syncKey = `${dim}|${key}`;
        const lastSync = this._furnaceSyncAt.get(syncKey) || 0;
        if (r.slotsChanged || ((lit || st.cookTime > 0) && now - lastSync >= FURNACE_SYNC_MS)) {
          this._furnaceSyncAt.set(syncKey, now);
          this.broadcastDim(MSG.FURNACE_SET, this.furnaceMessage(x, y, z, dim, st, 0), dim);
        }
      }
    }
    if (dirty) this.saveSoon();
  }


  // ── B51 R3 潮工账本（服务器权威推进与内容同步）───────────────────────────────
  // 消息形状：{x,y,z,d,by,state,res?}；res 只随发起者的那一份下发（投料/取物回执）。
  industryMessage(x, y, z, dim, st, by, net = null) {
    const msg = { x, y, z, d: dim, by, state: st };
    if (net) msg.net = net; // B52 R2：供机器界面显示供需（省略字段 = 不提供，旧客户端忽略）
    return msg;
  }

  // 某台机器所在网络的供需摘要（机器界面用；只读，不重建拓扑）
  _industryNetInfo(dim, key) {
    const idx = this.dimBucket(this.dimensionIndustryBlocks, dim);
    if (!idx.has(key)) return null;
    const nets = this._industryNetworks(dim);
    // 过载可能在两次拓扑重建之间加入/到点：摘要前重贴一次（O(节点数)，只在界面读时发生）
    attachOverloads(nets, this.dimBucket(this.dimensionOverloads, dim));
    return netInfoFor(nets, key);
  }

  // 方块索引与账本同步（单格与批量路径共用）：进入/离开工业家族都要更新
  trackIndustryBlock(dim, key, id) {
    const bucket = this.dimBucket(this.dimensionIndustryBlocks, dim);
    const kind = industryKindOf(id);
    const prev = bucket.get(key);
    if (kind) bucket.set(key, kind);
    else bucket.delete(key);
    if (prev !== kind) this._industryVersion++;
  }

  _industryKindAt(dim, key) {
    const idx = this.dimBucket(this.dimensionIndustryBlocks, dim);
    return idx.get(key) || null;
  }

  _industryTotal() {
    let n = 0;
    for (const m of this.dimensionIndustry.values()) n += m.size;
    return n;
  }

  // B53 R3：工业**方块**总数（跨维度合计）——放置上限用它；上面的 _industryTotal 数的是状态条目
  _industryBlockTotal() {
    let n = 0;
    for (const m of this.dimensionIndustryBlocks.values()) n += m.size;
    return n;
  }

  // 取（或建）机器条目：位置不是可交互机器（传动轴/普通方块）或已达房间上限 → null
  getOrCreateIndustry(dim, key) {
    const states = this.dimBucket(this.dimensionIndustry, dim);
    const cur = states.get(key);
    if (cur) return cur;
    const kind = this._industryKindAt(dim, key);
    if (!kind || kind === 'shaft') return null;
    if (this._industryTotal() >= INDUSTRY_BLOCK_LIMIT) return null;
    const st = emptyStateFor(kind);
    states.set(key, st);
    return st;
  }

  // C2S：投料 / 取产物——服务器权威结算，先回发起者（带 res），再广播给同维其他人
  onIndustryAction(player, msg) {
    const x = safeInt(msg.x), y = safeInt(msg.y), z = safeInt(msg.z);
    if (!isWorldPos(x, y, z)) return;
    const dim = player.dim;
    const key = `${x},${y},${z}`;
    const kind = this._industryKindAt(dim, key);
    if (!kind || kind === 'shaft') return;
    const st = this.getOrCreateIndustry(dim, key);
    if (!st) {
      if (this._industryTotal() >= INDUSTRY_BLOCK_LIMIT) {
        this.sendTo(player, MSG.CHAT, { from: '系统', fromId: 0, text: `本房间工业机器账本已满（${INDUSTRY_BLOCK_LIMIT} 台）` });
      }
      return;
    }
    // B52 R2：离合闸——手动拨杆 / 红石信号（红石优先）都只改通断，不动任何槽位
    if (kind === 'clutch') {
      let ok = false;
      if (msg.op === 'toggle') { toggleClutch(st); ok = true; }
      else if (msg.op === 'signal') ok = setClutchPowered(st, msg.on === true || msg.on === 1);
      if (!ok) return;
      this._industryVersion++; // 导流可能变化 → 下游拓扑缓存作废
      const payload = this.industryMessage(x, y, z, dim, st, player.id, null);
      this.broadcastDim(MSG.INDUSTRY_STATE, payload, dim, player.id);
      this.sendTo(player, MSG.INDUSTRY_STATE, { ...payload, res: { ok: true, code: 'switched', applied: 0, items: [], name: null, inv: -1 } });
      this._industrySyncAt.set(`${dim}|${key}`, Date.now());
      this._industrySig.set(`${dim}|${key}`, machineSig(st));
      this.saveSoon();
      return;
    }
    const op = msg.op === 'extract' ? 'extract' : (msg.op === 'insert' ? 'insert' : null);
    if (!op) return;
    const name = typeof msg.name === 'string' ? msg.name.slice(0, 64) : null;
    // 不允许带 data 的物品进机器（潜影盒等；工业槽位是无 data 的 64 堆叠）
    if (op === 'insert' && msg.data) return;
    // B52 R2：指定槽位（机器界面点格）。显式给了不属于这台机器的槽位 → 直接拒，
    // 不悄悄回落到输出槽（否则一次点错会取走别的东西）
    const inv = safeInt(msg.inv, -1);
    if (typeof msg.slot === 'string' && msg.slot && !isMachineSlot(kind, msg.slot)) {
      const payload = this.industryMessage(x, y, z, dim, st, player.id, this._industryNetInfo(dim, key));
      this.sendTo(player, MSG.INDUSTRY_STATE,
        { ...payload, res: { ok: false, code: 'invalid', applied: 0, items: [], name, inv } });
      return;
    }
    const slot = typeof msg.slot === 'string' && msg.slot ? msg.slot : null;
    const res = applyIndustryAction(kind, st, op, name, safeInt(msg.count, 1), slot);
    const payload = this.industryMessage(x, y, z, dim, st, player.id, this._industryNetInfo(dim, key));
    this.broadcastDim(MSG.INDUSTRY_STATE, payload, dim, player.id);
    this.sendTo(player, MSG.INDUSTRY_STATE, { ...payload, res: { ...res, name, inv } });
    this._industrySyncAt.set(`${dim}|${key}`, Date.now());
    this._industrySig.set(`${dim}|${key}`, machineSig(st));
    if (res.ok) this.saveSoon();
  }

  // B52 R2：机器界面打开/刷新——只回给发起者一条权威状态 + 网络摘要，不广播
  onIndustryOpen(player, msg) {
    const x = safeInt(msg.x), y = safeInt(msg.y), z = safeInt(msg.z);
    if (!isWorldPos(x, y, z)) return;
    const dim = player.dim;
    const key = `${x},${y},${z}`;
    const kind = this._industryKindAt(dim, key);
    if (!kind || kind === 'shaft') return;
    const states = this.dimBucket(this.dimensionIndustry, dim);
    const st = states.get(key) || emptyStateFor(kind);
    this.sendTo(player, MSG.INDUSTRY_STATE,
      this.industryMessage(x, y, z, dim, st, 0, this._industryNetInfo(dim, key)));
  }

  // 机器方块消失 → 账本条目删除 + 内容物散落（联机端不再本地散落，避免双份）
  dropIndustryAt(dim, key) {
    // B56 R2：机器没了，挂在它身上的过载也一并作废（不留幽灵增益）
    const ov = this.dimensionOverloads.get(dim);
    if (ov) ov.delete(key);
    if (!this.dimensionIndustry.size) return;
    const states = this.dimBucket(this.dimensionIndustry, dim);
    const st = states.get(key);
    states.delete(key);
    this._industrySig.delete(`${dim}|${key}`);
    this._industrySyncAt.delete(`${dim}|${key}`);
    if (!st) return;
    const parts = key.split(',');
    const x = Number(parts[0]), y = Number(parts[1]), z = Number(parts[2]);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
    let n = 0;
    for (const it of spillStacks(st)) {
      const id = this.nextDropId++;
      const entry = {
        x: x + 0.5, y: y + 0.5, z: z + 0.5, dim, spawnedAt: Date.now(),
        name: String(it.name).slice(0, 32), count: Math.min(64, Math.max(1, it.count | 0)),
      };
      if (!this._addDrop(id, entry, true)) continue;
      this.broadcastDim(MSG.DROP_SPAWN, this.dropMessage(id, entry), dim);
      n++;
    }
    if (n) this.saveSoon();
  }

  // 拓扑缓存：只在方块索引变化后重建（不得每 tick 全图 BFS）
  _industryNetworks(dim) {
    let entry = this._industryNetCache.get(dim);
    if (entry && entry.version === this._industryVersion) return entry.networks;
    const idx = this.dimBucket(this.dimensionIndustryBlocks, dim);
    // 传状态：离合闸通断参与导流，且建图即算供需（界面摘要不会读到 0）
    const networks = buildNetworks(
      idx,
      this.dimBucket(this.dimensionIndustry, dim),
      this.dimBucket(this.dimensionOverloads, dim),
    );
    entry = { version: this._industryVersion, networks };
    this._industryNetCache.set(dim, entry);
    return networks;
  }

  // 潮工推进（index.mjs 每 200ms 调用）：供给/需求/效率与碎石产出全部归服务器。
  // 槽位变化即时广播；只有进度变化时按 INDUSTRY_SYNC_MS 节流。
  tickIndustrySweep(now = Date.now()) {
    if (!this.dimensionIndustry.size) { this._lastIndustryAt = now; return; }
    const dt = this._lastIndustryAt ? Math.min(1, Math.max(0, (now - this._lastIndustryAt) / 1000)) : 0;
    this._lastIndustryAt = now;
    if (dt <= 0) return;
    let dirty = false;
    for (const [dim, states] of this.dimensionIndustry) {
      if (!states.size) continue;
      const idx = this.dimBucket(this.dimensionIndustryBlocks, dim);
      const networks = this._industryNetworks(dim);
      // 方块已不在这一格 → 条目作废（内容散落由方块改动路径处理过）
      for (const [key, st] of [...states]) {
        const kind = idx.get(key);
        if (!kind) {
          states.delete(key);
          this._industrySig.delete(`${dim}|${key}`);
          this._industrySyncAt.delete(`${dim}|${key}`);
          dirty = true;
        } else if (st.kind !== kind) {
          states.delete(key);
          this._industrySig.delete(`${dim}|${key}`);
          this._industrySyncAt.delete(`${dim}|${key}`);
          dirty = true;
        }
      }
      if (!states.size) continue;
      // B56 R1：把世界清单交给 tick——联动机器（压印机）在缺任一模块时不产不耗
      const overloads = this.dimBucket(this.dimensionOverloads, dim);
      const r = tickIndustry(idx, states, dt, networks, this.extraContent, overloads);
      for (const key of r.changed) {
        const st = states.get(key);
        if (!st) continue;
        const syncKey = `${dim}|${key}`;
        const sig = machineSig(st);
        const lastSync = this._industrySyncAt.get(syncKey) || 0;
        const slotsChanged = this._industrySig.get(syncKey) !== sig;
        const active = (st.burnTime > 0) || (st.progress > 0);
        if (!slotsChanged && !(active && now - lastSync >= INDUSTRY_SYNC_MS)) continue;
        this._industrySig.set(syncKey, sig);
        this._industrySyncAt.set(syncKey, now);
        const parts = key.split(',');
        const x = Number(parts[0]), y = Number(parts[1]), z = Number(parts[2]);
        this.broadcastDim(MSG.INDUSTRY_STATE,
          this.industryMessage(x, y, z, dim, st, 0, netInfoFor(networks, key)), dim);
        dirty = true;
      }
    }
    if (dirty) this.saveSoon();
  }

  // ── B51 R4 四潮回响（本机权威结算；服务器只做启用/形状/频率硬约束并转发表现）─────────
  // 边界：服务器不扣回响、不判伤害、不改地形——回响与背包沿用项目轻信任玩家档案模型。
  onMagicCast(player, msg) {
    if (!this.extraContent || this.extraContent.magic !== true) return; // 关闭魔法的房间：静默丢弃
    const cast = sanitizeCast(msg);
    if (!cast) return;
    const def = spellDef(cast.spell);
    if (!def) return;
    // 频率硬约束：服务器独立记账，不信任客户端冷却
    const key = `${player.id}|${cast.spell}`;
    const now = Date.now();
    const last = this._magicCastAt.get(key) || 0;
    if (now - last < def.cooldown * 1000) return;
    // 位置形状：起始点必须在服务器记录的玩家位置附近（防跨图乱放表现）
    const px = safeNum(player.pos && player.pos.x, 0);
    const py = safeNum(player.pos && player.pos.y, 0);
    const pz = safeNum(player.pos && player.pos.z, 0);
    const dist = Math.hypot(cast.x - px, cast.y - py, cast.z - pz);
    if (dist > 12) return;
    this._magicCastAt.set(key, now);
    // B56 R2：联动法术（风压超载）走自己的权威路径——要查双开关、目标机器与网络预算
    if (cast.spell === OVERLOAD_SPELL_ID) { this.onOverloadCast(player, cast); return; }
    // 只广播表现给同维其他人（发起者本端已自行结算）；折步可带落点供远端画起止两团尘
    const fx = {
      by: player.id, spell: cast.spell,
      x: cast.x, y: cast.y, z: cast.z,
      dx: cast.dx, dy: cast.dy, dz: cast.dz,
    };
    if (typeof cast.x2 === 'number') { fx.x2 = cast.x2; fx.y2 = cast.y2; fx.z2 = cast.z2; }
    this.broadcastDim(MSG.MAGIC_EFFECT, fx, player.dim, player.id);
  }

  // B56 R2 风压超载：服务器权威维护过载账本（客户端只发目标格）
  //   校验顺序：双开关 → 目标格是工业机器且不是传动轴 → 距离 → 该网络是否已过载 → 每维度上限。
  //   通过后写账本（到时自动散，不累积），再广播表现与目标机器的权威状态（别人的压力表能看到）。
  onOverloadCast(player, cast) {
    if (!this.extraContent || this.extraContent.industry !== true || this.extraContent.magic !== true) return;
    const def = spellDef(OVERLOAD_SPELL_ID);
    if (!def || !def.target) return;
    const tx = cast.tx, ty = cast.ty, tz = cast.tz;
    if (!Number.isInteger(tx) || !Number.isInteger(ty) || !Number.isInteger(tz)) return;
    const dim = player.dim;
    const key = `${tx},${ty},${tz}`;
    const kind = this._industryKindAt(dim, key);
    const px = safeNum(player.pos && player.pos.x, 0);
    const py = safeNum(player.pos && player.pos.y, 0);
    const pz = safeNum(player.pos && player.pos.z, 0);
    // 距离按方块中心到玩家眼睛（服务器手里的玩家位置）——客户端报的坐标只当"哪一格"
    const dist = Math.hypot(tx + 0.5 - px, ty + 0.5 - (py + 1.62), tz + 0.5 - pz);
    const ledger = this.dimBucket(this.dimensionOverloads, dim);
    const nets = this._industryNetworks(dim);
    attachOverloads(nets, ledger);
    const gate = checkOverload({
      dualEnabled: true, // 上面已按两个开关判过
      kind,
      dist,
      overloaded: !!overloadOfKey(nets, ledger, key),
      active: ledger.size,
      range: def.target.range,
      maxActive: def.target.maxActive,
    });
    if (!gate.ok) return;
    const added = addOverload(ledger, key, {
      duration: def.target.duration, rate: def.target.rate, maxActive: def.target.maxActive,
    });
    if (!added.ok) return;
    // 表现：同维其他人看到目标处一团风尘（不含发起者，他自己已结算表现）
    this.broadcastDim(MSG.MAGIC_EFFECT, {
      by: player.id, spell: OVERLOAD_SPELL_ID,
      x: cast.x, y: cast.y, z: cast.z,
      dx: cast.dx, dy: cast.dy, dz: cast.dz,
      tx, ty, tz,
    }, dim, player.id);
    // 权威状态：摘要里带上刚写入的过载，别人的压力表不用等下一拍
    const st = this.dimBucket(this.dimensionIndustry, dim).get(key) || emptyStateFor(kind);
    this.broadcastDim(MSG.INDUSTRY_STATE,
      this.industryMessage(tx, ty, tz, dim, st, 0, this._industryNetInfo(dim, key)), dim);
  }

  // 掉落物：客户端请求生成 -> 服务器分配唯一 id 并广播（含发起者，各端据此创建同一实体；M4：同维度广播）
  onDropSpawn(player, msg) {
    const x = safeNum(msg.x), y = safeNum(msg.y), z = safeNum(msg.z);
    const count = Math.min(64, Math.max(1, safeInt(msg.count, 1)));
    const name = String(msg.name || '').slice(0, 32);
    if (!name) return;
    if (this.drops.size >= DROP_LIMIT) return; // R2：掉落物账本封顶，防刷包打满内存/快照
    // Idea-2C：内容跟随物品（潜影盒），校验失败整体丢弃（视为普通掉落）
    const data = sanitizeItemData(msg.data);
    const id = this.nextDropId++;
    const dim = player.dim;
    const entry = { x, y, z, name, count, dim, spawnedAt: Date.now() };
    if (data) entry.data = data;
    // Build 10：可选真实初速（Q 丢弃抛掷透传）；非法/缺省不带 → 各端按 id 哈希派生，向后兼容旧客户端
    if ([msg.vx, msg.vy, msg.vz].every(v => typeof v === 'number' && Number.isFinite(v))) {
      const clamp = (v) => Math.max(-16, Math.min(16, v));
      entry.vx = clamp(msg.vx); entry.vy = clamp(msg.vy); entry.vz = clamp(msg.vz);
    }
    this.drops.set(id, entry);
    this.broadcastDim(MSG.DROP_SPAWN, this.dropMessage(id, entry), dim);
    this.saveSoon();
    console.log(`[掉落] ${player.name} 生成 ${name}x${count} @(${x},${y},${z}) id=${id} [${dim}]`);
  }

  // 掉落物拾取：从账本删除并广播
  // 阶段10：死亡掉落物有归属锁——锁定期内只有 owner 本人可拾取，他人拾取被拒（回 drop_deny，账本保留）
  // M4：跨维度拾取一律拒绝（掉落物只存在于其生成维度）
  onDropTaken(player, msg) {
    const id = safeInt(msg.id);
    const d = this.drops.get(id);
    if (!d) {
      // 账本中已不存在（他人抢先拾取/过期移除/管理清空）→ 通知请求者回滚本地拾取，防物品复制
      this.sendTo(player, MSG.DROP_DENY, { id, owner: 0 });
      return;
    }
    if ((d.dim || DEFAULT_DIMENSION) !== player.dim) {
      this.sendTo(player, MSG.DROP_DENY, { id, owner: 0 });
      return;
    }
    if (d.owner && d.ownerUntil > Date.now() && player.id !== d.owner) {
      this.sendTo(player, MSG.DROP_DENY, { id, owner: d.owner });
      // 补发实体数据（客户端若已抢先本地拾取移除，凭此重建；数据以服务器账本为准）
      this.sendTo(player, MSG.DROP_SPAWN, this.dropMessage(id, d));
      return;
    }
    this.drops.delete(id);
    this.broadcastDim(MSG.DROP_TAKEN, { id, by: player.id, d: player.dim }, player.dim);
    this.saveSoon();
  }

  // 清理过期掉落物（默认 5 分钟，取配置值），广播移除（by=0 表示过期自然消失；M4：按掉落物维度广播）
  expireDrops() {
    const now = Date.now();
    const ttl = this.dropTtlMs();
    let changed = false;
    for (const [id, d] of this.drops) {
      if (now - d.spawnedAt > ttl) {
        this.drops.delete(id);
        this.broadcastDim(MSG.DROP_TAKEN, { id, by: 0 }, d.dim || DEFAULT_DIMENSION);
        changed = true;
      }
    }
    if (changed) this.saveSoon();
  }

  // 怪物事件（阶段 2 方案①：服务器只分配 id + 中继，不跑 AI）
  // host 端请求生成 -> 分配唯一 id 广播（含发起者，各端据此创建同一怪物实体；M4：同维度广播）
  onMobSpawn(player, msg) {
    // Idea-4A：怪物生成关闭时拒绝分配 id 不转发（发起者端实体由回执创建，故各端一致不出现）
    if (!this.settings().mobs) {
      this.sendTo(player, MSG.CHAT, { from: '系统', fromId: 0, text: '本房间已关闭怪物生成' });
      return;
    }
    const type = String(msg.type || '').slice(0, 24);
    const x = safeNum(msg.x), y = safeNum(msg.y), z = safeNum(msg.z);
    if (!type) return;
    const id = this.nextMobId++;
    const dim = player.dim;
    // T5：tradeSeed 透传（村民交易表派生种子，服务器不解释；缺省 = 旧客户端不带）
    const back = { id, type, x, y, z, d: dim };
    if (msg.tradeSeed !== undefined) back.tradeSeed = safeInt(msg.tradeSeed, 0);
    this.broadcastDim(MSG.MOB_SPAWN, back, dim);
    console.log(`[怪] ${player.name} 生成 ${type} @(${x},${y},${z}) id=${id} [${dim}]`);
  }

  // 玩家攻击怪物：转发（except 发起者，发起者端已本地处理；M4：同维度）
  onMobAttack(player, msg) {
    const id = safeInt(msg.id);
    const damage = Math.max(0, safeNum(msg.damage, 1));
    const x = safeNum(msg.x), y = safeNum(msg.y), z = safeNum(msg.z);
    this.broadcastDim(MSG.MOB_ATTACK, { id, fromId: player.id, damage, x, y, z }, player.dim, player.id);
  }

  // 怪物死亡：转发（except 发起者，掉落物由击杀端产出；M4：同维度）
  onMobDied(player, msg) {
    const id = safeInt(msg.id);
    this.broadcastDim(MSG.MOB_DIED, { id }, player.dim, player.id);
  }

  // 红石源状态（lever/button）：转发 except 发起者，各端对齐 poweredBlocks（M4：同维度）
  onRedstoneState(player, msg) {
    const x = safeInt(msg.x), y = safeInt(msg.y), z = safeInt(msg.z);
    if (!isWorldPos(x, y, z)) return;
    this.broadcastDim(MSG.REDSTONE_STATE, { x, y, z, on: !!msg.on, by: player.id }, player.dim, player.id);
  }

  // 箭矢射击（Idea-2B）：事件转发 except 发起者（射端已本地生成）——只传初速，
  // 各端本地积分；不进方块/掉落账本（钉墙/寿命消失各端本地处理）；M4：同维度
  onArrowShot(player, msg) {
    // 先类型检查再放行：JSON 无 NaN（stringify 成 null，Number(null)=0 会混过 isFinite 转换）
    const raw = [msg.x, msg.y, msg.z, msg.dx, msg.dy, msg.dz];
    if (!raw.every((v) => typeof v === 'number' && Number.isFinite(v))) return; // 脏包丢弃
    const [x, y, z, dx, dy, dz] = raw;
    this.broadcastDim(MSG.ARROW_SHOT, { id: player.id, x, y, z, dx, dy, dz }, player.dim, player.id);
  }

  // 凋灵之首/天域风弹（Idea-2D-② + 批次 C）：同箭矢事件转发 except 发起者（发射端已本地生成）；不进账本
  onWitherSkull(player, msg) {
    const raw = [msg.x, msg.y, msg.z, msg.dx, msg.dy, msg.dz];
    if (!raw.every((v) => typeof v === 'number' && Number.isFinite(v))) return; // 脏包丢弃
    const [x, y, z, dx, dy, dz] = raw;
    const payload = { id: player.id, x, y, z, dx, dy, dz };
    if (msg.k === 'gale') payload.k = 'gale'; // 天域风弹标记透传（缺省 = 凋灵之首）
    this.broadcastDim(MSG.WITHER_SKULL, payload, player.dim, player.id);
  }

  // 守誓巨像震地（批次 C）：同款事件转发 except 发起者；不进账本
  onColossusSlam(player, msg) {
    const raw = [msg.x, msg.y, msg.z];
    if (!raw.every((v) => typeof v === 'number' && Number.isFinite(v))) return;
    const [x, y, z] = raw;
    this.broadcastDim(MSG.COLOSSUS_SLAM, { id: player.id, x, y, z }, player.dim, player.id);
  }

  // 天域复潮状态（批次 D）：服务器权威单向开关（只进不退）；广播全房间 + 落盘
  onAetherState(player, msg) {
    // Build 65 R3：永久世界状态的权限与前置校验——仅 host/op，且必须身处天域仪式现场
    if (!this.isOperator(player)) {
      this.sendTo(player, MSG.CHAT, { from: '系统', fromId: 0, text: '只有房主(HOST)/op 可以触发天域复潮' });
      return;
    }
    if (player.dim !== 'aether') return;
    if (msg.dusk !== true || this.aetherDusk) return;
    this.aetherDusk = true;
    this.broadcast(MSG.AETHER_STATE, { dusk: true });
    this.save(); // 状态进快照（onSave → store.saveRoom），重启恢复
  }

  // 终局篇 F3 候潮/听潮状态：服务器权威只进不退（aetherState 同款三件套）
  // WORLD_INFO 下发的 finale 快照对象（新加入/重连/重建统一恢复）
  finaleInfo() {
    return {
      offered: !!this.finaleOffered,
      x: this.finalePos ? this.finalePos.x : 0,
      y: this.finalePos ? this.finalePos.y : 0,
      z: this.finalePos ? this.finalePos.z : 0,
      done: !!this.finaleDone,
    };
  }

  onFinaleState(player, msg) {
    // Build 65 R3：候潮/听潮同属永久世界状态——仅 host/op，并校验所在维度与坐标
    if (!this.isOperator(player)) {
      this.sendTo(player, MSG.CHAT, { from: '系统', fromId: 0, text: '只有房主(HOST)/op 可以推进终局仪式' });
      return;
    }
    if (msg.offered === true && !this.finaleOffered) {
      if (player.dim !== 'aether') return;
      // 献证候潮：坐标取首个献证者（方块置换本身走账本同步）
      const raw = [msg.x, msg.y, msg.z];
      const ok = raw.every((v) => typeof v === 'number' && Number.isInteger(v) && Math.abs(v) <= 30000000);
      if (!ok) return;
      this.finaleOffered = true;
      this.finalePos = { x: raw[0], y: raw[1], z: raw[2] };
      this.broadcast(MSG.FINALE_STATE, { offered: true, x: this.finalePos ? this.finalePos.x : 0, y: this.finalePos ? this.finalePos.y : 0, z: this.finalePos ? this.finalePos.z : 0 });
      this.save();
      return;
    }
    if (msg.done === true && this.finaleOffered && !this.finaleDone) {
      if (player.dim !== 'end') return;
      // 听潮完成：startTs 以服务器时钟重排（房间权威时钟，各端窗口相位同源对齐）
      this.finaleDone = true;
      this.broadcast(MSG.FINALE_STATE, { done: true, startTs: Date.now() });
      this.save();
    }
  }

  onPlayerState(player, msg) {
    const p = player.pos;
    p.x = safeNum(msg.x, p.x); p.y = safeNum(msg.y, p.y); p.z = safeNum(msg.z, p.z);
    p.yaw = safeNum(msg.yaw, p.yaw); p.pitch = safeNum(msg.pitch, p.pitch);
    player.onGround = !!msg.onGround; player.flying = !!msg.flying; player.inWater = !!msg.inWater;
    player.mining = !!msg.mine; // 阶段11：挖掘中标志（瞬时状态，不进 joinInfo）
    player.sprint = !!msg.sprint; // B44：冲刺状态（可选字段，旧客户端缺省 false）
    player.sneak = !!msg.sneak;   // B62：蹲伏状态（可选字段，旧客户端缺省 false）
    // 阶段6：手持物品同步——广播当前快捷栏槽位与物品名（远端模型据此渲染手持物）
    if (msg.selected !== undefined) player.selected = safeInt(msg.selected, player.selected);
    if (typeof msg.held === 'string') player.heldItem = msg.held.slice(0, 32);
    // B38 L1：客户端自报延迟（Tab 玩家列表用）——只钳范围后透传，不参与任何判定
    if (msg.rtt !== undefined) {
      const rtt = safeInt(msg.rtt, -1);
      if (rtt >= 0) player.rtt = Math.min(9999, rtt);
    }
    const state = {
      id: player.id, x: p.x, y: p.y, z: p.z, yaw: p.yaw, pitch: p.pitch,
      onGround: player.onGround, flying: player.flying, inWater: player.inWater,
      selected: player.selected, held: player.heldItem, mine: player.mining ? 1 : 0,
      sprint: player.sprint ? 1 : 0, // B44：冲刺状态（远端动作器据此区分走/跑）
      sneak: player.sneak ? 1 : 0,   // B62：蹲伏状态（远端动作器据此播放蹲姿）
      ts: Date.now(), // 阶段5：服务器时间戳，客户端做时间对齐的缓冲插值
    };
    if (typeof player.rtt === 'number') state.rtt = player.rtt;
    this.broadcastDim(MSG.PLAYER_STATE, state, player.dim, player.id);
  }

  // B63：表情动作广播（纯表现层事件）。服务器只做白名单校验 + 同维度转发（不含发起者本人）：
  // 不结算任何数值、不进账本、不落盘——重连或新加入者不会"重播"别人上一次的表情。
  onEmote(player, msg) {
    const id = String(msg.id || '');
    if (!isEmoteId(id)) return;
    this.broadcastDim(MSG.EMOTE, { id: player.id, emote: id }, player.dim, player.id);
  }

  // 阶段10：校验客户端上报的完整快捷栏（≤9 槽，每项 null 或 {name,count}），非法整体丢弃
  sanitizeHotbar(raw) {
    if (!Array.isArray(raw) || raw.length === 0 || raw.length > 9) return null;
    const out = [];
    for (const s of raw) {
      if (!s) { out.push(null); continue; }
      const name = typeof s.name === 'string' ? s.name.slice(0, 32) : '';
      if (!name) return null; // 脏包：一项非法则整条丢弃
      out.push({ name, count: Math.min(64, Math.max(1, safeInt(s.count, 1))) });
    }
    return out;
  }

  onPlayerFull(player, msg) {
    player.health = safeNum(msg.health, player.health);
    player.food = safeNum(msg.food, player.food);
    player.saturation = safeNum(msg.saturation, player.saturation);
    // Build 65 R3：模式变更必须与 gamemode 同权限——非 host/op 不能借 player_full 自封创造/旁观
    if (msg.mode) {
      const want = msg.mode === 'creative' ? 'creative' : (msg.mode === 'spectator' ? 'spectator' : 'survival');
      if (want === player.mode || this.isOperator(player)) player.mode = want;
    }
    if (msg.selected !== undefined) player.selected = safeInt(msg.selected, player.selected);
    if (typeof msg.held === 'string') player.heldItem = msg.held.slice(0, 32);
    const hotbar = this.sanitizeHotbar(msg.hotbar);
    if (hotbar) player.hotbar = hotbar; // 阶段10：记录完整快捷栏（joinRoom 回放给新加入者）
    const back = {
      id: player.id, health: player.health, food: player.food,
      saturation: player.saturation, mode: player.mode, selected: player.selected, held: player.heldItem,
    };
    if (player.hotbar) back.hotbar = player.hotbar;
    this.broadcastDim(MSG.PLAYER_FULL, back, player.dim, player.id);
  }

  onAttack(player, msg) {
    // Idea-4A：PvP 关闭时服务器权威短路——不结算不广播，给攻击者系统提示
    if (!this.settings().pvp) {
      this.sendTo(player, MSG.CHAT, { from: '系统', fromId: 0, text: '本房间已关闭 PvP（玩家间伤害无效）' });
      return;
    }
    const target = this.players.get(safeInt(msg.targetId));
    if (!target || target.id === player.id || !target.alive) return;
    // B54 R3：魔法来源（kind:'magic'）按烬矢满蓄封顶——法术伤害不允许被改包放大；
    // 近战路径不带 kind，沿用原有轻信任口径（行为不变）。
    let damage = Math.max(0, safeNum(msg.damage, 1));
    if (msg.kind === 'magic') damage = Math.min(damage, MAGIC_PVP_DAMAGE_CAP);
    target.health = Math.max(0, target.health - damage);
    this.broadcast(MSG.ATTACK_PLAYER, { fromId: player.id, targetId: target.id, damage });
    if (target.health <= 0) {
      target.health = 0;
      target.alive = false;
      this.broadcast(MSG.PLAYER_DIED, { id: target.id });
    }
  }

  // 玩家死亡（阶段6）：广播死亡 + 把客户端上报的背包物品生成世界掉落物（drop_spawn 广播，各端一致可拾取）
  // 由客户端在本地检测到死亡时上报（携带死亡位置 + 背包掉落列表）；PvP 致死时 alive 已 false，此处只产出掉落
  onPlayerDied(player, msg) {
    if (player.alive) {
      player.alive = false;
      this.broadcast(MSG.PLAYER_DIED, { id: player.id });
    }
    // 同一死亡周期只产出一次掉落（防重复上报刷掉落）
    if (player._diedDrops) return;
    player._diedDrops = true;
    const x = safeNum(msg.x, player.pos.x);
    const y = safeNum(msg.y, player.pos.y);
    const z = safeNum(msg.z, player.pos.z);
    const drops = Array.isArray(msg.drops) ? msg.drops : [];
    let n = 0;
    for (let i = 0; i < drops.length && n < 64; i++) {
      if (this.drops.size >= DROP_LIMIT) break; // R2：与 drop_spawn 共用房间级上限
      const d = drops[i] || {};
      const name = String(d.name || '').slice(0, 32);
      const count = Math.min(64, Math.max(1, safeInt(d.count, 1)));
      if (!name) continue;
      // Idea-2C：死亡掉落透传内容跟随物品（潜影盒），校验失败视为普通掉落
      const data = sanitizeItemData(d.data);
      // 掉落位置做微小确定性偏移，避免整叠重叠成一点
      const ox = ((i % 5) - 2) * 0.3;
      const oz = ((Math.floor(i / 5) % 5) - 2) * 0.3;
      const id = this.nextDropId++;
      // 阶段10：死亡掉落归属锁——3 秒内只有死者本人可拾取（防止别人的死亡掉落被路过玩家瞬间抢走）
      const ownerLockMs = 3000;
      const ownerUntil = Date.now() + ownerLockMs;
      const dim = player.dim; // M4：死亡掉落落在死者当前维度
      const entry = { x: x + ox, y, z: z + oz, name, count, dim, spawnedAt: Date.now(), owner: player.id, ownerUntil };
      if (data) entry.data = data;
      this.drops.set(id, entry);
      this.broadcastDim(MSG.DROP_SPAWN, this.dropMessage(id, entry), dim);
      n++;
    }
    if (n) this.saveSoon();
    console.log(`[死亡] ${player.name} 死亡 @(${x.toFixed(1)},${y.toFixed(1)},${z.toFixed(1)}) 掉落 ${n} 组`);
  }

  onRespawn(player, msg) {
    player.health = 20; player.food = 20; player.saturation = 5; player.alive = true;
    player._diedDrops = false; // 阶段6：新死亡周期允许再次产出掉落
    player.pos.x = safeNum(msg.x, 0.5); player.pos.y = safeNum(msg.y, 66); player.pos.z = safeNum(msg.z, 0.5);
    this.broadcast(MSG.RESPAWN, {
      id: player.id, x: player.pos.x, y: player.pos.y, z: player.pos.z,
      health: player.health, food: player.food,
    });
  }

  onGamemode(player, msg) {
    if (!this.isOperator(player)) { // 阶段11：host/op 可改自己的模式；拒绝给系统提示（原为静默忽略）
      this.sendTo(player, MSG.CHAT, { from: '系统', fromId: 0, text: '只有房主(HOST)/op 可以切换游戏模式' });
      return;
    }
    player.mode = msg.mode === 'creative' ? 'creative' : (msg.mode === 'spectator' ? 'spectator' : 'survival');
    this.broadcast(MSG.GAMEMODE, { id: player.id, mode: player.mode });
  }

  // M4：维度切换（联机）。流程：核对维度合法 → 记账 player.dim → 全体广播 player_dimension
  // → 向切换者下发目标维度账本（dimension_world）→ 回放同维度玩家列表（切换者本地世界重建远端玩家）
  onSwitchDimension(player, msg) {
    const raw = String(msg.dim || '');
    const def = DIMENSIONS[raw];
    if (!def || !def.implemented) {
      this.sendTo(player, MSG.CHAT, { from: '系统', fromId: 0, text: `未知维度「${raw}」` });
      return;
    }
    const dim = raw;
    if (player.dim === dim) return;
    this._cancelBlockReplay(player);
    player.dim = dim;
    // 广播给所有人（含切换者）：异维端移除其实体、同维端重建
    this.broadcast(MSG.PLAYER_DIMENSION, { id: player.id, dim, name: player.name, pos: player.pos, selected: player.selected, held: player.heldItem });
    // 传送门落点（迭代 M2/M3）：原样回传给换维者本人。带 x/z（下界/天域换算落点）或仅 portal
    // 标记（末地出生点链）均可；服务器不校验语义，非法类型清洗
    let pos = null;
    if (msg.pos && (typeof msg.pos.portal === 'string' || (Number.isFinite(msg.pos.x) && Number.isFinite(msg.pos.z)))) {
      pos = {
        x: Number.isFinite(msg.pos.x) ? (msg.pos.x | 0) : null,
        z: Number.isFinite(msg.pos.z) ? (msg.pos.z | 0) : null,
        portal: typeof msg.pos.portal === 'string' ? msg.pos.portal.slice(0, 16) : null,
      };
    }
    this.sendDimensionSnapshot(player, dim, pos);
    this.save();
    console.log(`[维度] ${player.name} → ${dim}（房间「${this.name}」）`);
  }

  onSetTime(player, msg) {
    if (!this.isOperator(player)) { // 阶段11：host/op 可设时间；拒绝给系统提示（原为静默忽略）
      this.sendTo(player, MSG.CHAT, { from: '系统', fromId: 0, text: '只有房主(HOST)/op 可以设定时间' });
      return;
    }
    this.time = Math.min(1, Math.max(0, safeNum(msg.time, this.time)));
    this.broadcast(MSG.TIME, { time: this.time });
    this.save();
    console.log(`[时间] host=${this.hostId} 设定 time=${this.time}`);
  }

  // B38 L3：频道分流——room 全房广播（原行为）、team 只发队友（含发送者回显）、dm 只发目标 + 发送者回显
  onChat(player, msg) {
    const text = String(msg.text || '').slice(0, 120);
    if (!text) return;
    const ch = msg.ch === 'team' || msg.ch === 'dm' ? msg.ch : 'room';
    if (ch === 'team') {
      const team = player.team ? this.teams.get(player.team) : null;
      if (!team) {
        this.sendTo(player, MSG.CHAT, { from: '系统', fromId: 0, text: '你不在任何队伍中（/team join <队名>）' });
        return;
      }
      console.log(`[队伍] ${player.name}(${player.team}): ${text}`);
      const payload = { from: player.name, fromId: player.id, text, ch: 'team' };
      for (const id of team.members) {
        const p = this.players.get(id);
        if (p) this.sendTo(p, MSG.CHAT, payload);
      }
      return;
    }
    if (ch === 'dm') {
      const to = String(msg.to || '').trim().slice(0, 16);
      const target = to ? [...this.players.values()].find((p) => p.name === to) : null;
      if (!target) {
        this.sendTo(player, MSG.CHAT, { from: '系统', fromId: 0, text: `玩家「${to || '?'}」不在线，私聊未送达` });
        return;
      }
      if (target.id === player.id) {
        this.sendTo(player, MSG.CHAT, { from: '系统', fromId: 0, text: '不能私聊自己' });
        return;
      }
      console.log(`[私聊] ${player.name} → ${target.name}: ${text}`);
      const payload = { from: player.name, fromId: player.id, text, ch: 'dm', to };
      this.sendTo(player, MSG.CHAT, payload);
      this.sendTo(target, MSG.CHAT, payload);
      return;
    }
    console.log(`[聊天] ${player.name}: ${text}`);
    this.broadcast(MSG.CHAT, { from: player.name, fromId: player.id, text });
  }

  // ===== B38 L3：队伍（会话级内存）=====
  // 队名就是组队标识：加入不存在的队名 = 以自己为队长新建。队长退出即解散（其余成员一并清空）。
  teamsPayload() {
    const teams = [];
    for (const [name, team] of this.teams) {
      const members = [];
      for (const id of team.members) {
        const p = this.players.get(id);
        if (p) members.push({ id, name: p.name, leader: id === team.leaderId });
      }
      teams.push({ name, members });
    }
    return { teams };
  }

  leaveTeam(player) {
    const key = player.team;
    player.team = null;
    const team = key ? this.teams.get(key) : null;
    if (!team) return;
    team.members.delete(player.id);
    if (team.leaderId === player.id) {
      for (const id of [...team.members]) {
        const p = this.players.get(id);
        if (!p) continue;
        p.team = null;
        this.sendTo(p, MSG.CHAT, { from: '系统', fromId: 0, text: `队伍「${key}」已解散（队长离开）` });
      }
      this.teams.delete(key);
      return;
    }
    if (team.members.size === 0) this.teams.delete(key);
  }

  onTeamJoin(player, msg) {
    const key = String(msg.team || '').trim().slice(0, 16);
    if (!key) {
      this.sendTo(player, MSG.CHAT, { from: '系统', fromId: 0, text: '队名不能为空（/team join <队名>）' });
      return;
    }
    if (player.team === key) {
      this.sendTo(player, MSG.CHAT, { from: '系统', fromId: 0, text: `你已在队伍「${key}」中` });
      return;
    }
    if (player.team) this.leaveTeam(player); // 换队：先退旧队（旧队可能因此解散）
    let team = this.teams.get(key);
    const created = !team;
    if (!team) {
      if (this.teams.size >= TEAM_ROOM_LIMIT) {
        this.sendTo(player, MSG.CHAT, { from: '系统', fromId: 0, text: `本房间队伍数量已达上限（${TEAM_ROOM_LIMIT} 支）` });
        return;
      }
      team = { leaderId: player.id, members: new Set() };
      this.teams.set(key, team);
    }
    if (team.members.size >= TEAM_LIMIT) {
      if (created) this.teams.delete(key); // 自建的空队已在上面的 size 判断外，这里只为保险
      this.sendTo(player, MSG.CHAT, { from: '系统', fromId: 0, text: `队伍「${key}」已满（上限 ${TEAM_LIMIT} 人）` });
      return;
    }
    team.members.add(player.id);
    player.team = key;
    this.sendTo(player, MSG.CHAT, {
      from: '系统', fromId: 0,
      text: created ? `已创建并加入队伍「${key}」（你是队长，用 /t 发言）` : `已加入队伍「${key}」（用 /t 发言）`,
    });
    this.broadcast(MSG.TEAMS, this.teamsPayload());
    console.log(`[队伍] ${player.name} 加入「${key}」${created ? '（新建）' : ''}，共 ${team.members.size} 人`);
  }

  onTeamLeave(player) {
    if (!player.team) {
      this.sendTo(player, MSG.CHAT, { from: '系统', fromId: 0, text: '你不在任何队伍中' });
      return;
    }
    const key = player.team;
    this.leaveTeam(player);
    this.sendTo(player, MSG.CHAT, { from: '系统', fromId: 0, text: `已退出队伍「${key}」` });
    this.broadcast(MSG.TEAMS, this.teamsPayload());
    console.log(`[队伍] ${player.name} 退出「${key}」`);
  }
}
