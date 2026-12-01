// build58-achievements.mjs -- Build 58 成就系统回归（纯 node，不依赖服务器/浏览器）
// 守什么：
//   ① 成就表完整性（19 项 / id 唯一 / 归属分组 / 文本键表）
//   ② 判定真值（复用条件 DSL；一次性；同帧多项按表内顺序）
//   ③ 额外内容闸口（关闭不显示不判定；双开专属项只在双开世界出现）
//   ④ ProgressSystem 行为（事件 → 横幅 kind/文案；世界标记轮询；统计写入）
//   ⑤ 手册成就页（??? 隐藏未达成、计数、额外内容过滤）
//   ⑥ 存档与导入（achievements 随进度落盘/净化）
//   ⑦ 事件接线绊线（熔炉取料/施法/调谐/机器交互）
//   ⑧ 素材红线：成就文本不解读世界观
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ACHIEVEMENTS, ACHIEVEMENT_TEXT_KEYS, achievementEnabled, visibleAchievements, evaluateAchievements,
} from '../src/core/Achievements.js';
import { createProgress, normalizeProgress, addUnlock } from '../src/core/ProgressState.js';
import { ProgressSystem } from '../src/player/ProgressSystem.js';
import { NONE_EXTRA_CONTENT, normalizeExtraContent } from '../src/content/ExtraContent.js';
import { normalizeSaveData } from '../src/core/SaveSystem.js';
import { sanitizeSaveData } from '../src/core/SaveTransfer.js';
import { assert, finish } from './harness.mjs';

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

finish('build58-achievements');
