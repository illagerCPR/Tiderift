// ProgressSystem.js -- 教程与成就进度域（Build 58）
// 职责：持有进度状态（core/ProgressState 纯数据）、组装条件快照、接收游戏事件、
// 节流轮询维度/世界标记、在「首次满足」时解锁并把提示交给横幅与音效。
// 新建型域：Game.start 创建、_disposeWorld 释放；进度随存档 progress 字段落盘，
// 换维经 _composeSwitchLoadData 透传；联机为会话级（不新增任何协议消息）。
import { audio } from '../audio/AudioEngine.js';
import { t } from '../i18n/index.js';
import {
  createProgress, normalizeProgress, serializeProgress,
  bumpCounter, bumpMap, markDim, markFlag, addUnlock, collectIds,
  clearUnlocks, setLocked,
} from '../core/ProgressState.js';
import { TUTORIAL_CHAPTERS, evaluateChapters, chapterEnabled } from '../core/Tutorial.js';
import { ACHIEVEMENTS, evaluateAchievements, achievementEnabled } from '../core/Achievements.js';

const POLL_INTERVAL = 0.5; // 秒：维度/世界标记轮询节流（事件驱动的计数器不走这里）

export class ProgressSystem {
  constructor(game) {
    this.game = game;
    this.state = createProgress();
    this._pollAt = 0;
    this._started = false;
  }

  // 读档/换维：raw 为存档 progress 字段（缺字段 = 空进度）；未知 id 丢弃
  reset(raw) {
    this.state = normalizeProgress(raw, {
      tutorial: collectIds(TUTORIAL_CHAPTERS),
      achievements: collectIds(ACHIEVEMENTS),
    });
    this._started = false;
    this._pollAt = 0;
  }

  serialize() {
    return serializeProgress(this.state);
  }

  // 世界启动完成后调用一次：静默结算开局章节（基础操作 + 已启用的额外内容引导），
  // 新档首次进入时提示「按 H 查看」（旧档无 progress 字段也会提示一次）。
  begin() {
    if (this._started) return;
    this._started = true;
    const fresh = this.state.hints.tutorialIntro !== true;
    this._evaluate(true);
    this.state.hints.tutorialIntro = true;
    if (fresh) {
      const g = this.game;
      if (g.noticeBanner) {
        g.noticeBanner.push({ kind: 'tutorial', kindText: t('教程已就绪'), title: t('按 H 查看'), text: '' });
      }
    }
  }

  // ── 条件快照（条件 DSL 见 core/ProgressState.js 的 conditionMet）──
  snapshot() {
    const flags = { ...this.state.flags };
    const world = this.game.world;
    if (world) {
      if (world.dragonDefeated) flags.dragonDefeated = true;
      if (world.finaleDone) flags.finaleDone = true;
    }
    return { stats: this.state.stats, dims: this.state.dims, flags };
  }

  // ── 事件入口（都在「成功路径」上调用；事件本身不改世界状态）──
  onBlockBroken(def) {
    if (!def) return;
    const name = typeof def.name === 'string' ? def.name : '';
    bumpCounter(this.state, 'blocksBroken');
    if (/_log$/.test(name)) bumpCounter(this.state, 'logsBroken');
    if (/_ore$/.test(name)) bumpCounter(this.state, 'oresBroken');
    if (name) bumpMap(this.state, 'mined', name);
    this._evaluate(false);
  }

  onBlockPlaced(def) {
    if (def && def.industryKind) bumpCounter(this.state, 'machines');
    this._evaluate(false);
  }

  onCraft(name, count = 1) {
    bumpMap(this.state, 'crafted', name, count);
    this._evaluate(false);
  }

  onSmelt(name, count = 1) {
    bumpMap(this.state, 'smelted', name, count);
    this._evaluate(false);
  }

  onTrade() {
    bumpCounter(this.state, 'trades');
    this._evaluate(false);
  }

  onSpellCast(spellId) {
    bumpCounter(this.state, 'spells');
    if (spellId === 'gale_overload') markFlag(this.state, 'overload');
    this._evaluate(false);
  }

  onEchoTuned() {
    bumpCounter(this.state, 'tunes');
    this._evaluate(false);
  }

  onMachineInteract() {
    bumpCounter(this.state, 'machineOps');
    this._evaluate(false);
  }

  // ── 每帧推进（维度到访与世界标记只能轮询）──
  update(dt) {
    if (!this._started) return;
    this._pollAt += Number.isFinite(dt) && dt > 0 ? dt : 0;
    if (this._pollAt < POLL_INTERVAL) return;
    this._pollAt = 0;
    const world = this.game.world;
    if (!world) return;
    markDim(this.state, world.dimension);
    this._evaluate(false);
  }

  // ── 命令面板（Build 62）：全解锁 / 锁定（纯数据操作，UI 由 CommandPanel 负责）──
  // 解锁全部：把当前世界可见的 id 全部塞进解锁集合，并解除冻结。
  // 锁定：清空该类别已解锁项并冻结，此后事件/轮询不再自动解锁，直到再次「解锁全部」。
  isLocked(kind) {
    const key = kind === 'achievements' ? 'achievements' : 'tutorial';
    return !!(this.state.locked && this.state.locked[key] === true);
  }

  unlockAll(kind) {
    const key = kind === 'achievements' ? 'achievements' : 'tutorial';
    const extras = this.game.world ? this.game.world.extraContent : null;
    const defs = key === 'achievements' ? ACHIEVEMENTS : TUTORIAL_CHAPTERS;
    let total = 0;
    for (const def of defs) {
      const enabled = key === 'achievements'
        ? achievementEnabled(def, extras)
        : chapterEnabled(def, extras);
      if (!enabled) continue;
      total++;
      addUnlock(this.state, key, def.id);
    }
    setLocked(this.state, key, false);
    if (this.game.guideScreen) this.game.guideScreen.refreshIfVisible();
    return { kind: key, total, unlocked: this.state[key].length, locked: false };
  }

  lockAll(kind) {
    const key = kind === 'achievements' ? 'achievements' : 'tutorial';
    const removed = clearUnlocks(this.state, key);
    setLocked(this.state, key, true);
    if (this.game.guideScreen) this.game.guideScreen.refreshIfVisible();
    return { kind: key, total: 0, unlocked: 0, removed, locked: true };
  }

  // ── 结算：章节 + 成就（同一次快照求值，顺序固定）──
  _evaluate(silent) {
    const g = this.game;
    const world = g.world;
    if (!world) return;
    const snap = this.snapshot();
    const extras = world.extraContent;

    let changed = false;
    // Build 62：被命令面板「锁定」（冻结）的类别跳过自动解锁——否则锁定完下一次
    // 事件/轮询就按已满足的条件全部补回来，锁定等于没锁。
    if (!this.isLocked('tutorial')) {
      const chapters = evaluateChapters(TUTORIAL_CHAPTERS, snap, this.state.tutorial, extras);
      for (const ch of chapters) {
        if (!addUnlock(this.state, 'tutorial', ch.id)) continue;
        changed = true;
        if (!silent) this._emitChapter(ch);
      }
    }

    if (!this.isLocked('achievements')) {
      const achievements = evaluateAchievements(ACHIEVEMENTS, snap, this.state.achievements, extras);
      for (const a of achievements) {
        if (!addUnlock(this.state, 'achievements', a.id)) continue;
        changed = true;
        if (!silent) this._emitAchievement(a);
      }
    }

    if (changed && g.guideScreen) g.guideScreen.refreshIfVisible();
  }

  // 章节解锁提示：标题 + 「按 H 查看」（不带世界观解读，只有操作指引）
  _emitChapter(chapter) {
    const g = this.game;
    if (g.noticeBanner) {
      g.noticeBanner.push({ kind: 'tutorial', kindText: t('章节解锁'), title: t(chapter.title), text: t('按 H 查看') });
    }
    audio.chapterUnlocked();
  }

  // 成就达成提示：名称 + 说明，金色横幅 + 成就音（一次性，同帧多条排队）
  _emitAchievement(achievement) {
    const g = this.game;
    if (g.noticeBanner) {
      g.noticeBanner.push({
        kind: 'achievement',
        kindText: t('成就达成'),
        title: t(achievement.name),
        text: t(achievement.desc),
      });
    }
    audio.achievement();
  }
}
