// ProgressState.js -- 教程与成就的进度数据（纯模块：无 DOM、无游戏引用，node 可测）
// 结构（随存档 progress 字段落盘，v=1）：
//   stats   计数器 + 三张「名字 → 次数」表（合成/烧炼/挖到）
//   tutorial 已解锁章节 id（单向一次性）
//   achievements 已达成成就 id（单向一次性）
//   dims    到访过的维度（下界/末地/天域）
//   flags   事件标记（终局完成 / 风压超载等）
//   hints   一次性提示记录（新档首次进入世界的手册提示）
// 纪律：未知 id 与非法字段一律丢弃/夹取，不报错；旧档缺 progress 字段 = 空进度。
export const PROGRESS_SCHEMA = 1;

const COUNTER_KEYS = ['blocksBroken', 'logsBroken', 'oresBroken', 'trades', 'spells', 'tunes', 'machines', 'machineOps'];
const MAP_KEYS = ['crafted', 'smelted', 'mined'];
const DIM_KEYS = ['nether', 'end', 'aether'];
const FLAG_KEYS = ['dragonDefeated', 'finaleDone', 'overload'];
const MAX_COUNT = 1e9;
const MAX_NAME_LEN = 48;
const MAX_MAP_KEYS = 256;

const DANGEROUS = new Set(['__proto__', 'prototype', 'constructor']);

function clampCount(n) {
  const v = Number(n);
  if (!Number.isFinite(v) || v <= 0) return 0;
  return Math.min(MAX_COUNT, Math.floor(v));
}

function safeName(name) {
  if (typeof name !== 'string') return null;
  const s = name.trim();
  if (!s || s.length > MAX_NAME_LEN) return null;
  if (DANGEROUS.has(s)) return null;
  return s;
}

function sanitizeMap(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  let n = 0;
  for (const key of Object.keys(raw)) {
    if (n >= MAX_MAP_KEYS) break;
    const name = safeName(key);
    if (!name) continue;
    const count = clampCount(raw[key]);
    if (count <= 0) continue;
    out[name] = count;
    n++;
  }
  return out;
}

function sanitizeIdList(raw, valid) {
  const out = [];
  if (!Array.isArray(raw)) return out;
  for (const id of raw) {
    if (typeof id !== 'string') continue;
    const s = safeName(id);
    if (!s) continue; // 原型键/超长/空白 id 一律丢弃
    if (valid && !valid.has(s)) continue;
    if (out.indexOf(s) >= 0) continue;
    out.push(s);
  }
  return out;
}

// 新进度（每次世界启动时对象独立；无模块级可变状态）
export function createProgress() {
  const p = {
    v: PROGRESS_SCHEMA,
    stats: {},
    tutorial: [],
    achievements: [],
    dims: {},
    flags: {},
    hints: {},
    // Build 62：冻结开关（命令面板「锁定」用）。true = 该类别不再自动解锁，
    // 已解锁项保留到 clearUnlocks 为止；缺省全 false（旧档兼容）。
    locked: { tutorial: false, achievements: false },
  };
  for (const k of COUNTER_KEYS) p.stats[k] = 0;
  for (const k of MAP_KEYS) p.stats[k] = {};
  return p;
}

// 规范化：缺字段回落空进度；未知章节/成就 id 丢弃（valid 由调用方传入定义表 id 集合）
export function normalizeProgress(raw, valid = null) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return createProgress();
  const out = createProgress();
  const stats = raw.stats && typeof raw.stats === 'object' && !Array.isArray(raw.stats) ? raw.stats : {};
  for (const k of COUNTER_KEYS) out.stats[k] = clampCount(stats[k]);
  for (const k of MAP_KEYS) out.stats[k] = sanitizeMap(stats[k]);
  out.tutorial = sanitizeIdList(raw.tutorial, valid ? valid.tutorial : null);
  out.achievements = sanitizeIdList(raw.achievements, valid ? valid.achievements : null);
  const dims = raw.dims && typeof raw.dims === 'object' && !Array.isArray(raw.dims) ? raw.dims : {};
  for (const k of DIM_KEYS) if (dims[k] === true) out.dims[k] = true;
  const flags = raw.flags && typeof raw.flags === 'object' && !Array.isArray(raw.flags) ? raw.flags : {};
  for (const k of FLAG_KEYS) if (flags[k] === true) out.flags[k] = true;
  const hints = raw.hints && typeof raw.hints === 'object' && !Array.isArray(raw.hints) ? raw.hints : {};
  if (hints.tutorialIntro === true) out.hints.tutorialIntro = true;
  const locked = raw.locked && typeof raw.locked === 'object' && !Array.isArray(raw.locked) ? raw.locked : {};
  if (locked.tutorial === true) out.locked.tutorial = true;
  if (locked.achievements === true) out.locked.achievements = true;
  return out;
}

// 序列化：返回可 JSON 化的新对象（与 normalize 同口径，永不抛）
export function serializeProgress(p) {
  return normalizeProgress(p);
}

// 计数器 +n（网页端事件钩子唯一入口）
export function bumpCounter(p, key, n = 1) {
  if (!p || !p.stats || COUNTER_KEYS.indexOf(key) < 0) return 0;
  p.stats[key] = clampCount((p.stats[key] | 0) + (Number(n) | 0));
  return p.stats[key];
}

// 名字表 +n（合成/烧炼/挖到）
export function bumpMap(p, key, name, n = 1) {
  if (!p || !p.stats || MAP_KEYS.indexOf(key) < 0) return 0;
  const safe = safeName(name);
  if (!safe) return 0;
  const map = p.stats[key];
  const next = clampCount((map[safe] | 0) + (Number(n) | 0));
  if (next <= 0) delete map[safe];
  else map[safe] = next;
  return next;
}

export function markDim(p, dim) {
  if (!p || !p.dims || DIM_KEYS.indexOf(dim) < 0) return false;
  if (p.dims[dim] === true) return false;
  p.dims[dim] = true;
  return true;
}

export function markFlag(p, flag) {
  if (!p || !p.flags || FLAG_KEYS.indexOf(flag) < 0) return false;
  if (p.flags[flag] === true) return false;
  p.flags[flag] = true;
  return true;
}

// 解锁集合（tutorial/achievements）单向追加；返回 true = 本次新解锁
export function addUnlock(p, listKey, id) {
  if (!p || (listKey !== 'tutorial' && listKey !== 'achievements')) return false;
  if (typeof id !== 'string' || !id) return false;
  const list = p[listKey];
  if (!Array.isArray(list)) return false;
  if (list.indexOf(id) >= 0) return false;
  list.push(id);
  return true;
}

// Build 62：命令面板「锁定」的配套操作（纯函数，node 可测）。
// removeUnlock 移除单个 id（返回 true = 确有移除）；clearUnlocks 清空整类并返回条数。
export function removeUnlock(p, listKey, id) {
  if (!p || (listKey !== 'tutorial' && listKey !== 'achievements')) return false;
  const list = p[listKey];
  if (!Array.isArray(list)) return false;
  const i = list.indexOf(id);
  if (i < 0) return false;
  list.splice(i, 1);
  return true;
}

export function clearUnlocks(p, listKey) {
  if (!p || (listKey !== 'tutorial' && listKey !== 'achievements')) return 0;
  const list = p[listKey];
  if (!Array.isArray(list)) return 0;
  const n = list.length;
  list.length = 0;
  return n;
}

// 冻结开关：true = 该类别不再自动解锁（只影响后续判定，不动已解锁项）
export function setLocked(p, listKey, locked) {
  if (!p || (listKey !== 'tutorial' && listKey !== 'achievements')) return false;
  if (!p.locked || typeof p.locked !== 'object') p.locked = { tutorial: false, achievements: false };
  p.locked[listKey] = locked === true;
  return true;
}

// ── 条件求值（章节与成就共用一套 DSL，纯函数）──────────────────────────────
// 条件形态（缺省 min = 1）：
//   { always: true }
//   { stat: 'logsBroken', min: 1 }
//   { crafted: 'wood_pickaxe' } / { smelted: 'iron_ingot' }
//   { mined: 'diamond_ore' } 或 { mined: ['diamond_ore', 'deepslate_diamond_ore'] }
//   { dim: 'nether' } / { flag: 'dragonDefeated' }
export function conditionMet(cond, snapshot) {
  if (!cond || typeof cond !== 'object' || !snapshot) return false;
  const min = cond.min === undefined ? 1 : Number(cond.min) || 0;
  if (cond.always === true) return true;
  if (typeof cond.stat === 'string') {
    const stats = snapshot.stats || {};
    return (stats[cond.stat] | 0) >= min;
  }
  if (typeof cond.crafted === 'string') {
    const map = (snapshot.stats && snapshot.stats.crafted) || {};
    return (map[cond.crafted] | 0) >= min;
  }
  if (typeof cond.smelted === 'string') {
    const map = (snapshot.stats && snapshot.stats.smelted) || {};
    return (map[cond.smelted] | 0) >= min;
  }
  if (typeof cond.mined === 'string' || Array.isArray(cond.mined)) {
    const map = (snapshot.stats && snapshot.stats.mined) || {};
    const list = Array.isArray(cond.mined) ? cond.mined : [cond.mined];
    for (const name of list) if ((map[name] | 0) >= min) return true;
    return false;
  }
  if (typeof cond.dim === 'string') return !!(snapshot.dims && snapshot.dims[cond.dim] === true);
  if (typeof cond.flag === 'string') return !!(snapshot.flags && snapshot.flags[cond.flag] === true);
  return false;
}

// 定义表 id 集合（规范化存档时过滤未知 id 用）
export function collectIds(defs) {
  const set = new Set();
  for (const d of defs || []) if (d && typeof d.id === 'string') set.add(d.id);
  return set;
}
