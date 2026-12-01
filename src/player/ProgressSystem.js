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
} from '../core/ProgressState.js';
import { TUTORIAL_CHAPTERS, evaluateChapters } from '../core/Tutorial.js';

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
      achievements: new Set(), // Build 58 R2 起换成成就定义表 id 集合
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

  // ── 结算：章节（Build 58 R2 追加成就）──
  _evaluate(silent) {
    const g = this.game;
    const world = g.world;
    if (!world) return;
    const snap = this.snapshot();
    const extras = world.extraContent;

    const chapters = evaluateChapters(TUTORIAL_CHAPTERS, snap, this.state.tutorial, extras);
    for (const ch of chapters) {
      if (!addUnlock(this.state, 'tutorial', ch.id)) continue;
      if (!silent) this._emitChapter(ch);
    }

    if (chapters.length && g.guideScreen) g.guideScreen.refreshIfVisible();
  }

  // 章节解锁提示：标题 + 「按 H 查看」（不带世界观解读，只有操作指引）
  _emitChapter(chapter) {
    const g = this.game;
    if (g.noticeBanner) {
      g.noticeBanner.push({ kind: 'tutorial', kindText: t('章节解锁'), title: t(chapter.title), text: t('按 H 查看') });
    }
    audio.chapterUnlocked();
  }
}
