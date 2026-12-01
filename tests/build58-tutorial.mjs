// build58-tutorial.mjs -- Build 58 教程系统回归（纯 node，不依赖服务器/浏览器）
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
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  TUTORIAL_CHAPTERS, TUTORIAL_TEXT_KEYS, chapterEnabled, evaluateChapters,
} from '../src/core/Tutorial.js';
import {
  PROGRESS_SCHEMA, createProgress, normalizeProgress, serializeProgress,
  bumpCounter, bumpMap, markDim, markFlag, addUnlock, conditionMet, collectIds,
} from '../src/core/ProgressState.js';
import {
  createNoticeQueue, pushNotice, stepNoticeQueue, noticeOpacity, noticeDuration, NOTICE_DURATION,
} from '../src/core/NoticeQueue.js';
import { ProgressSystem } from '../src/player/ProgressSystem.js';
import { normalizeSaveData } from '../src/core/SaveSystem.js';
import { sanitizeSaveData } from '../src/core/SaveTransfer.js';
import { NONE_EXTRA_CONTENT, normalizeExtraContent } from '../src/content/ExtraContent.js';
import { assert, finish } from './harness.mjs';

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

finish('build58-tutorial');
