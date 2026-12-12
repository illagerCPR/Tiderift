// EmoteScreen.js -- 表情动作选择窗口（B63：O 键打开，点选后立即播放并关闭）
// 生命周期与 ChestScreen / BeaconScreen 同款：show 置 controls.enabled=false + 退指针锁，
// hide 恢复；世界不暂停（与容器界面一致，动作只影响姿态与表现层）。
import { t } from '../i18n/index.js';
import { EMOTES } from '../entity/anim/Emotes.js';

// 卡片图标：表情本身是有时序的动作，窗口里只用一眼能认出的符号（六种预置各一个）
const EMOTE_ICON = {
  wave: '👋',
  bow: '🙇',
  cheer: '🙌',
  dance: '💃',
  point: '👉',
  laugh: '😂',
};

export class EmoteScreen {
  constructor(game) {
    this.game = game;
    this.visible = false;

    this.el = document.createElement('div');
    this.el.style.cssText = `
      position: absolute; inset: 0; display: none; z-index: 32;
      background: rgba(0,0,0,0.5); align-items: center; justify-content: center;
    `;
    this.panel = document.createElement('div');
    this.panel.style.cssText = `
      background: #242a34; border: 4px solid #555; padding: 16px 20px 14px;
      box-shadow: 0 0 0 2px #000; font-family: 'Segoe UI', 'Microsoft YaHei', sans-serif;
      user-select: none; width: 460px; max-width: 94vw; color: #fff; text-align: center;
    `;
    this.el.appendChild(this.panel);
    document.body.appendChild(this.el);
    // 点遮罩关闭（与信标界面同款）
    this.el.addEventListener('click', (e) => { if (e.target === this.el) this.hide(); });

    // 卡片走事件委托：render() 重建 innerHTML 无需重绑
    this.panel.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('button') : null;
      if (!btn) return;
      if (btn.dataset.emote) {
        // 由 Game.playEmote 统一收口（本地动作器 + 冒泡提示 + 联机广播），窗口只负责选择
        if (this.game.playEmote(btn.dataset.emote)) this.hide();
        return;
      }
    });
    // 键盘（O 切换 / ESC 关闭）统一由 Game.setupKeyBindings 收口：
    // 这里再挂一条 document 监听会让 ESC 同时被"关窗"和"开暂停菜单"两条路径命中。
  }

  show() {
    if (this.visible) return;
    if (!this.game || !this.game.running) return;
    this.visible = true;
    this.el.style.display = 'flex';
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
    if (this.game && this.game.controls && this.game.running) this.game.controls.enabled = true;
  }

  render() {
    const cards = EMOTES.map((e) => `
      <button data-emote="${e.id}" style="
        display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px;
        width: 132px; height: 92px; cursor: pointer; color: #e8eef6;
        background: #34404f; border: 2px solid #6b7a8c; border-radius: 3px;
        font-family: inherit; font-size: 13px; letter-spacing: 1px;
      ">
        <span style="font-size: 30px; line-height: 1;">${EMOTE_ICON[e.id] || '✨'}</span>
        <span>${t(e.label)}</span>
      </button>`).join('');
    this.panel.innerHTML = `
      <div style="font-size: 20px; font-weight: bold; letter-spacing: 3px; margin-bottom: 12px;">${t('表情')}</div>
      <div style="display: flex; flex-wrap: wrap; gap: 10px; justify-content: center;">${cards}</div>
      <div style="margin-top: 12px; font-size: 12px; color: #9fb0c2;">${t('点选动作，Esc 或点击空白处关闭')}</div>
    `;
  }

  // 新建型界面：随世界重建/退出回收 DOM（监听器与元素一并摘掉，避免 _disposeWorld 后残留）
  dispose() {
    this.visible = false;
    if (this.el.parentNode) this.el.parentNode.removeChild(this.el);
    this.game = null;
  }
}
