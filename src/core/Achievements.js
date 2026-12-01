// Achievements.js -- 成就表与达成判定（纯模块：无 DOM、无游戏引用，node 可测）
//
// 口径（Build 58）：成就是「做过一件事」的一次性记录，达成时弹右上角横幅 + 播成就音；
// 额外内容归属的成就在关闭该内容的世界里既不显示也不判定（与教程章节同源闸口）。
// 文本只描述做了什么，不解读世界观（回归套件对文本做禁用词绊线）。
import { isContentEnabled } from '../content/ExtraContent.js';
import { conditionMet } from './ProgressState.js';

// 顺序即手册「成就」页的显示顺序：基础 14 项 → 工业 2 项 → 魔法 2 项 → 双开 1 项
export const ACHIEVEMENTS = Object.freeze([
  { id: 'first_steps', name: '初次动手', desc: '破坏第一个方块', cond: { stat: 'blocksBroken', min: 1 } },
  { id: 'timber', name: '第一根原木', desc: '砍下第一根原木', cond: { stat: 'logsBroken', min: 1 } },
  { id: 'workbench', name: '一张工作台', desc: '合成第一张工作台', cond: { crafted: 'crafting_table', min: 1 } },
  { id: 'stone_age', name: '石器时代', desc: '合成一把石镐', cond: { crafted: 'stone_pickaxe', min: 1 } },
  { id: 'furnace_lit', name: '炉火', desc: '合成一个熔炉', cond: { crafted: 'furnace', min: 1 } },
  { id: 'iron_age', name: '铁器时代', desc: '烧出第一块铁锭', cond: { smelted: 'iron_ingot', min: 1 } },
  {
    id: 'diamond', name: '钻石！', desc: '挖到钻石矿',
    cond: { mined: ['diamond_ore', 'deepslate_diamond_ore'], min: 1 },
  },
  { id: 'sound_sleep', name: '安眠', desc: '合成一张床', cond: { crafted: 'white_bed', min: 1 } },
  { id: 'barter', name: '以物易物', desc: '完成一次村民交易', cond: { stat: 'trades', min: 1 } },
  { id: 'into_nether', name: '下界来客', desc: '首次进入下界', cond: { dim: 'nether' } },
  { id: 'beyond_end', name: '末地来客', desc: '首次进入末地', cond: { dim: 'end' } },
  { id: 'dragon_slayer', name: '屠龙者', desc: '击败末影龙', cond: { flag: 'dragonDefeated' } },
  { id: 'sky_dweller', name: '天域来客', desc: '首次进入天域', cond: { dim: 'aether' } },
  { id: 'tide_listener', name: '听潮人', desc: '完成终局仪式', cond: { flag: 'finaleDone' } },
  {
    id: 'tidework', name: '潮工开工', desc: '放置第一台潮工机器',
    requiresExtras: ['industry'], cond: { stat: 'machines', min: 1 },
  },
  {
    id: 'tideflow', name: '传动不息', desc: '与潮工机器完成一次投料或取料',
    requiresExtras: ['industry'], cond: { stat: 'machineOps', min: 1 },
  },
  {
    id: 'first_spell', name: '第一次施法', desc: '成功施放一次法术',
    requiresExtras: ['magic'], cond: { stat: 'spells', min: 1 },
  },
  {
    id: 'resonant', name: '与潮调谐', desc: '在回响仪台调谐一次',
    requiresExtras: ['magic'], cond: { stat: 'tunes', min: 1 },
  },
  {
    id: 'overload', name: '风压超载', desc: '对潮工机器施展风压超载',
    requiresExtras: ['industry', 'magic'], cond: { flag: 'overload' },
  },
]);

// 所有需要在 10 语言包里出现的文本键（i18n-parity 动态键表登记用）
export const ACHIEVEMENT_TEXT_KEYS = Object.freeze(
  ACHIEVEMENTS.reduce((acc, a) => { acc.push(a.name); acc.push(a.desc); return acc; }, []),
);

// 是否对当前世界可显示/可判定（额外内容闸口；未知内容 ID 永不满足）
export function achievementEnabled(achievement, extras) {
  return !!achievement && isContentEnabled(achievement, extras);
}

// 当前世界可见的成就列表（顺序不变）
export function visibleAchievements(extras) {
  return ACHIEVEMENTS.filter(a => achievementEnabled(a, extras));
}

// 求值：返回本次新达成的成就（顺序 = 表内顺序），不就地改动形参集合
export function evaluateAchievements(achievements, snapshot, unlocked, extras) {
  const got = new Set(Array.isArray(unlocked) ? unlocked : []);
  const out = [];
  for (const a of achievements || []) {
    if (!a || got.has(a.id)) continue;
    if (!achievementEnabled(a, extras)) continue;
    if (!conditionMet(a.cond, snapshot)) continue;
    got.add(a.id);
    out.push(a);
  }
  return out;
}
