// build62-progress-lock.mjs -- Build 62 ②：命令面板「锁定/解锁」教程与成就
// 断言：
//   ① ProgressState：locked 字段默认值 / 往返序列化 / 旧档缺省 false / 清空与移除
//   ② ProgressSystem：锁定=冻结核（清空 + 停止自动解锁），解锁全部=填满当前世界可见项
//   ③ 关键语义：锁定后即使条件已满足，事件/轮询也不会把解锁补回来（否则锁定形同虚设）
import { createProgress, normalizeProgress, serializeProgress, addUnlock, removeUnlock, clearUnlocks, setLocked } from '../src/core/ProgressState.js';
import { ProgressSystem } from '../src/player/ProgressSystem.js';
import { TUTORIAL_CHAPTERS, chapterEnabled } from '../src/core/Tutorial.js';
import { ACHIEVEMENTS, achievementEnabled } from '../src/core/Achievements.js';
import { ok, finish } from './harness.mjs';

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

finish();
