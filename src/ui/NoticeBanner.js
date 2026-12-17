// NoticeBanner.js -- 右上角提示横幅（成就达成 / 教程章节解锁）
// 队列推进逻辑在 core/NoticeQueue.js（纯模块、帧率无关）；本文件只负责 DOM 与动画。
// 新建型 UI：Game.start 创建、_disposeWorld 移除；每帧由 Game.update 调 update(dt)，
// 暂停时 Game 仍调用（横幅继续播完，不冻结）。
import { createNoticeQueue, pushNotice, stepNoticeQueue } from '../core/NoticeQueue.js';
import { anchorToSide, releaseAnchor } from './direction.js'; // B63：RTL 时横幅换到左上角

const KIND_STYLE = {
  achievement: { accent: '#e2c168', title: '#f0d489', bg: 'rgba(24, 20, 14, 0.92)', border: '#8a7433' },
  tutorial: { accent: '#7fd4dd', title: '#a9e8ee', bg: 'rgba(14, 24, 26, 0.92)', border: '#3f6d73' },
};

export class NoticeBanner {
  constructor() {
    this.queue = createNoticeQueue();
    this._kind = null;

    this.el = document.createElement('div');
    this.el.style.cssText = `
      position: fixed; top: 14px; width: 300px; z-index: 42;
      display: none; flex-direction: column; gap: 3px;
      padding: 10px 14px; box-sizing: border-box;
      font-family: 'Segoe UI', 'Microsoft YaHei', sans-serif;
      border: 2px solid #8a7433; border-inline-start-width: 6px; /* B63：逻辑属性跟随 dir */
      box-shadow: 0 6px 20px rgba(0,0,0,0.55);
      pointer-events: none; opacity: 0;
    `;
    this.kindEl = document.createElement('div');
    this.kindEl.style.cssText = 'font-size: 11px; letter-spacing: 3px; font-weight: bold;';
    this.titleEl = document.createElement('div');
    this.titleEl.style.cssText = 'font-size: 15px; font-weight: bold; color: #fff; line-height: 1.35;';
    this.textEl = document.createElement('div');
    this.textEl.style.cssText = 'font-size: 12px; color: #d8d8d8; line-height: 1.45;';
    this.el.appendChild(this.kindEl);
    this.el.appendChild(this.titleEl);
    this.el.appendChild(this.textEl);
    anchorToSide(this.el, 'right', '14px'); // B63：LTR 在右上、RTL 自动换到左上
    document.body.appendChild(this.el);
  }

  // notice: { kind: 'achievement'|'tutorial', title, text, duration? }（文案由调用方翻译好）
  push(notice) {
    pushNotice(this.queue, notice);
  }

  // 每帧推进：返回当前是否有横幅在显示（供调试/测试断言）
  update(dt) {
    const r = stepNoticeQueue(this.queue, dt);
    if (r.finished) {
      this.el.style.display = 'none';
      this.el.style.opacity = '0';
      this._kind = null;
      return false;
    }
    const kind = r.notice.kind === 'tutorial' ? 'tutorial' : 'achievement';
    if (r.changed || kind !== this._kind) {
      const st = KIND_STYLE[kind];
      this._kind = kind;
      this.el.style.background = st.bg;
      this.el.style.borderColor = st.border;
      this.kindEl.style.color = st.accent;
      this.kindEl.textContent = r.notice.kindText || '';
      this.titleEl.textContent = r.notice.title;
      this.textEl.textContent = r.notice.text || '';
      this.textEl.style.display = r.notice.text ? 'block' : 'none';
      this.el.style.display = 'flex';
      // 滑入：先放到右侧一点，下一帧回位（transition 在 display 切换后需强制回流才生效）
      this.el.style.transition = 'none';
      this.el.style.transform = 'translateX(26px)';
      void this.el.offsetWidth;
      this.el.style.transition = 'opacity 0.28s ease-out, transform 0.28s ease-out';
      this.el.style.transform = 'translateX(0)';
    }
    // 首尾淡入淡出（elapsed 由队列给出，帧率无关）
    const dur = r.notice.duration || 3.2;
    const t = r.elapsed;
    const fade = 0.28;
    let op = 1;
    if (t < fade) op = t / fade;
    else if (t > dur - fade) op = Math.max(0, (dur - t) / fade);
    this.el.style.opacity = String(Math.max(0, Math.min(1, op)));
    return true;
  }

  // 换存档/回菜单：清空队列并隐藏（幂等）
  clear() {
    this.queue.pending.length = 0;
    this.queue.current = null;
    this.queue.elapsed = 0;
    this._kind = null;
    this.el.style.display = 'none';
    this.el.style.opacity = '0';
  }

  dispose() {
    this.clear();
    releaseAnchor(this.el);
    this.el.remove();
  }
}
