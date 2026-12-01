// GuideScreen.js -- 玩家手册（教程章节 / 成就，Build 58）
// 入口：游戏内 H 键、暂停菜单「手册」按钮。左列表 + 右正文；未解锁条目按用户口径
// （2026-12-01 拍板）显示「??? 或标题 + 解锁提示」，已解锁条目可读正文。
// 教程不解读世界观：正文只讲操作与门槛，内容全部来自 core/Tutorial.js。
// 新建型 UI：Game.start 创建、_disposeWorld 释放；打开时禁输入并在 _anyInputBlockingUI 登记。
import { ensureStoneStyles } from './StoneStyle.js';
import { t, onLocaleChange } from '../i18n/index.js';
import { TUTORIAL_CHAPTERS, chapterEnabled } from '../core/Tutorial.js';
import { ACHIEVEMENTS, achievementEnabled } from '../core/Achievements.js';

const TAB_TUTORIAL = 'tutorial';
const TAB_ACHIEVEMENTS = 'achievements';

export class GuideScreen {
  constructor(game) {
    ensureStoneStyles();
    this.game = game;
    this.visible = false;
    this.tab = TAB_TUTORIAL;
    this.selectedChapter = null;
    this.onHide = null;
    this._wasPaused = false;

    this.el = document.createElement('div');
    this.el.style.cssText = `position:absolute;inset:0;display:none;align-items:center;justify-content:center;z-index:56;
      background:rgba(0,0,0,.72);color:#eee;font-family:'Segoe UI','Microsoft YaHei',sans-serif;`;
    this.panel = document.createElement('div');
    this.panel.style.cssText = `width:min(860px,96vw);height:min(620px,90vh);background:#242a2d;border:3px solid #74817a;
      box-shadow:0 0 0 2px #101312;display:flex;flex-direction:column;padding:14px;gap:10px;box-sizing:border-box;`;
    this.el.appendChild(this.panel);
    this._onKey = (e) => {
      if (e.key === 'Escape' && this.visible) { e.stopPropagation(); e.preventDefault(); this.hide(); }
    };
    document.addEventListener('keydown', this._onKey, true);
    this.el.addEventListener('click', (e) => { if (e.target === this.el) this.hide(); });
    this._unbindLocale = onLocaleChange(() => { if (this.visible) this.render(); });
    document.body.appendChild(this.el);
  }

  // ── 生命周期（与 JournalScreen 同款：接管 controls、释放指针锁、关闭恢复）──
  show(tab = TAB_TUTORIAL) {
    this.tab = tab === TAB_ACHIEVEMENTS ? TAB_ACHIEVEMENTS : TAB_TUTORIAL;
    this._wasPaused = !!this.game.paused;
    this.visible = true;
    this.el.style.display = 'flex';
    this.selectedChapter = this.selectedChapter || null;
    this.render();
    if (this.game.controls) {
      this.game.controls.enabled = false;
      this.game.controls.mouseLeft = false;
      this.game.controls.mouseRight = false;
    }
    if (document.pointerLockElement) document.exitPointerLock();
  }

  hide() {
    if (!this.visible) return;
    this.visible = false;
    this.el.style.display = 'none';
    if (this.game.controls) this.game.controls.enabled = this._wasPaused ? false : true;
    if (this.onHide) { const fn = this.onHide; this.onHide = null; fn(); }
  }

  dispose() {
    if (this.visible) this.hide();
    document.removeEventListener('keydown', this._onKey, true);
    if (this._unbindLocale) { this._unbindLocale(); this._unbindLocale = null; }
    this.el.remove();
    this.onHide = null;
  }

  // 进度变化（解锁发生）时若正开着则重绘，避免列表与状态不一致
  refreshIfVisible() {
    if (this.visible) this.render();
  }

  // ── 数据 ──
  _extras() {
    return (this.game.world && this.game.world.extraContent) || null;
  }

  _chapters() {
    const extras = this._extras();
    return TUTORIAL_CHAPTERS.filter(ch => chapterEnabled(ch, extras));
  }

  _unlocked() {
    const st = this.game.progress && this.game.progress.state;
    return new Set((st && st.tutorial) || []);
  }

  // ── 渲染 ──
  render() {
    this.panel.replaceChildren();
    const header = document.createElement('div');
    header.style.cssText = 'display:flex;align-items:center;gap:10px;flex:0 0 auto;';
    const title = document.createElement('div');
    title.textContent = t('手册');
    title.style.cssText = 'font-size:22px;font-weight:bold;letter-spacing:2px;margin-right:auto;color:#e4d39b;';
    header.appendChild(title);

    const hint = document.createElement('div');
    hint.textContent = t('按 ESC 或 H 关闭');
    hint.style.cssText = 'font-size:12px;color:#9aa7a0;';
    header.appendChild(hint);

    const close = document.createElement('button');
    close.className = 'cw-stone-btn';
    close.textContent = t('关闭');
    close.style.cssText = 'padding:6px 12px;font-size:13px;';
    close.addEventListener('click', () => this.hide());
    header.appendChild(close);
    this.panel.appendChild(header);

    // 页签
    const tabs = document.createElement('div');
    tabs.style.cssText = 'display:flex;gap:6px;flex:0 0 auto;';
    const tabDefs = [[TAB_TUTORIAL, '教程']];
    if (this._achievementsTabEnabled()) tabDefs.push([TAB_ACHIEVEMENTS, '成就']);
    for (const [id, label] of tabDefs) {
      const b = document.createElement('button');
      b.textContent = t(label);
      const active = this.tab === id;
      b.style.cssText = 'padding:6px 16px;font-size:13px;cursor:pointer;border:2px solid #555;font-family:inherit;' +
        (active ? 'background:#e8e8e8;color:#222;font-weight:bold;' : 'background:#9a9a9a;color:#333;');
      b.addEventListener('click', () => { this.tab = id; this.render(); });
      tabs.appendChild(b);
    }
    this.panel.appendChild(tabs);

    const body = document.createElement('div');
    body.style.cssText = 'display:flex;gap:12px;min-height:0;flex:1;';
    if (this.tab === TAB_ACHIEVEMENTS && this._achievementsTabEnabled()) {
      body.appendChild(this._renderAchievements());
    } else {
      body.appendChild(this._renderChapterList());
      body.appendChild(this._renderChapterDetail());
    }
    this.panel.appendChild(body);
  }

  // 成就页（Build 58 R2）
  _achievementsTabEnabled() {
    return typeof this._renderAchievements === 'function';
  }

  _achievements() {
    const extras = this._extras();
    return ACHIEVEMENTS.filter(a => achievementEnabled(a, extras));
  }

  _unlockedAchievements() {
    const st = this.game.progress && this.game.progress.state;
    return new Set((st && st.achievements) || []);
  }

  _renderAchievements() {
    const wrap = document.createElement('div');
    wrap.style.cssText = 'flex:1;min-width:0;overflow-y:auto;display:flex;flex-direction:column;gap:10px;padding-right:4px;';
    const list = this._achievements();
    const unlocked = this._unlockedAchievements();
    let done = 0;
    for (const a of list) if (unlocked.has(a.id)) done++;

    const head = document.createElement('div');
    head.textContent = t('已达成 {n} / {m}', { n: done, m: list.length });
    head.style.cssText = 'font-size:13px;color:#c9b46a;letter-spacing:1px;padding-bottom:6px;border-bottom:1px solid #4a5560;flex:0 0 auto;';
    wrap.appendChild(head);

    const grid = document.createElement('div');
    grid.style.cssText = 'display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;';
    for (const a of list) {
      const isDone = unlocked.has(a.id);
      const card = document.createElement('div');
      card.style.cssText = `padding:9px 11px;border:2px solid ${isDone ? '#8a7433' : '#3c454c'};
        background:${isDone ? '#2f3033' : '#22262a'};display:flex;flex-direction:column;gap:3px;`;
      const name = document.createElement('div');
      name.textContent = isDone ? t(a.name) : '???';
      name.style.cssText = `font-size:14px;font-weight:bold;color:${isDone ? '#f0d489' : '#7d878d'};`;
      card.appendChild(name);
      const desc = document.createElement('div');
      desc.textContent = isDone ? t(a.desc) : t('未解锁');
      desc.style.cssText = `font-size:12px;line-height:1.5;color:${isDone ? '#d6ded8' : '#6f787e'};`;
      card.appendChild(desc);
      grid.appendChild(card);
    }
    wrap.appendChild(grid);
    return wrap;
  }

  _renderChapterList() {
    const list = document.createElement('div');
    list.style.cssText = 'width:210px;flex:0 0 auto;overflow-y:auto;display:flex;flex-direction:column;gap:6px;padding-right:4px;';
    const chapters = this._chapters();
    const unlocked = this._unlocked();
    if (!this.selectedChapter || !chapters.some(ch => ch.id === this.selectedChapter)) {
      this.selectedChapter = (chapters[0] && chapters[0].id) || null;
    }
    for (const ch of chapters) {
      const isOpen = unlocked.has(ch.id);
      const item = document.createElement('button');
      item.style.cssText = `text-align:left;padding:8px 10px;cursor:pointer;font-family:inherit;font-size:13px;
        border:2px solid ${this.selectedChapter === ch.id ? '#c9b46a' : '#4a5560'};
        background:${isOpen ? '#333c42' : '#262b2f'};color:${isOpen ? '#eee' : '#8b969c'};
        display:flex;flex-direction:column;gap:3px;`;
      const name = document.createElement('div');
      name.style.cssText = 'font-weight:bold;';
      name.textContent = t(ch.title);
      item.appendChild(name);
      if (!isOpen) {
        const lock = document.createElement('div');
        lock.style.cssText = 'font-size:11px;color:#a08a55;line-height:1.35;';
        lock.textContent = this.game.progress ? t(ch.hint) : t('未解锁');
        item.appendChild(lock);
      }
      item.addEventListener('click', () => { this.selectedChapter = ch.id; this.render(); });
      list.appendChild(item);
    }
    return list;
  }

  _renderChapterDetail() {
    const wrap = document.createElement('div');
    wrap.style.cssText = 'flex:1;min-width:0;overflow-y:auto;background:#1d2224;border:1px solid #4a5560;padding:16px 18px;box-sizing:border-box;';
    const chapters = this._chapters();
    const ch = chapters.find(c => c.id === this.selectedChapter) || chapters[0];
    if (!ch) {
      wrap.textContent = t('全部章节已解锁');
      return wrap;
    }
    const unlocked = this._unlocked().has(ch.id);
    const head = document.createElement('div');
    head.textContent = unlocked ? t(ch.title) : '???';
    head.style.cssText = 'font-size:20px;font-weight:bold;color:#e4d39b;letter-spacing:1px;margin-bottom:12px;';
    wrap.appendChild(head);

    if (!unlocked) {
      const lock = document.createElement('div');
      lock.textContent = t('未解锁');
      lock.style.cssText = 'font-size:14px;color:#a08a55;margin-bottom:8px;';
      wrap.appendChild(lock);
      const hint = document.createElement('div');
      hint.textContent = t(ch.hint);
      hint.style.cssText = 'font-size:13px;color:#c8d2c8;line-height:1.7;';
      wrap.appendChild(hint);
      return wrap;
    }
    for (const line of ch.lines) {
      const p = document.createElement('div');
      p.textContent = t(line);
      p.style.cssText = 'font-size:13px;color:#d6ded8;line-height:1.85;margin-bottom:8px;';
      wrap.appendChild(p);
    }
    return wrap;
  }
}

export { TAB_TUTORIAL, TAB_ACHIEVEMENTS };
