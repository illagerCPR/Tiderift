// ChatBox.js -- 联机聊天框：消息滚动显示 + T 键打开输入
import { anchorToSide, autoDirection, releaseAnchor } from './direction.js'; // B63：RTL 镜像 + 消息 bidi
export class ChatBox {
  constructor(game, onSend) {
    this.game = game;
    this.onSend = onSend;
    this.messages = [];
    this.input = null;
    this.el = document.createElement('div');
    this.el.style.cssText = `
      position: absolute; bottom: 140px; width: 380px; max-height: 180px;
      overflow: hidden; display: flex; flex-direction: column; gap: 2px;
      pointer-events: none; z-index: 40; font-family: 'Segoe UI', 'Microsoft YaHei', sans-serif;
    `;
    anchorToSide(this.el, 'left', '16px'); // B63：RTL 时聊天框换到右下角
    document.body.appendChild(this.el);
    // T 键打开输入框：保存引用以便 dispose 时移除，防止换房/重建世界反复 start() 堆积监听器
    this._onKey = (e) => {
      // Build 12：文本输入焦点（创造/JEI 搜索框等）或输入法合成中，T 不再抢开聊天
      const t = e.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if (e.isComposing || e.keyCode === 229) return;
      if (e.code === 'KeyT' && this.game.networkMode && this.game.running && !e.repeat) {
        if (this.open()) e.preventDefault();
      }
    };
    document.addEventListener('keydown', this._onKey);
  }

  add(text, color = '#fff') {
    this.messages.push({ text, color });
    if (this.messages.length > 8) this.messages.shift();
    this._render();
  }

  // 分段消息：parts = [{ text, color }, ...]，逐段转义 + 着色（用于"玩家名着色"）
  addSegments(parts) {
    this.messages.push({ parts });
    if (this.messages.length > 8) this.messages.shift();
    this._render();
  }

  _render() {
    this.el.innerHTML = this.messages.map(m => {
      let inner;
      if (m.parts) {
        inner = m.parts.map(p => `<span style="color:${p.color || '#fff'}">${this._esc(p.text)}</span>`).join('');
      } else {
        inner = `<span style="color:${m.color || '#fff'}">${this._esc(m.text)}</span>`;
      }
      return `<div dir="auto" style="font-size:13px; text-shadow:1px 1px 0 #000; line-height:1.4; background:rgba(0,0,0,0.35); padding:2px 6px; border-radius:3px; text-align:start;">${inner}</div>`;
    }).join('');
  }

  _esc(s) {
    return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }

  // T 键在 _bindKeys 中触发；打开时释放指针锁并暂停，关闭时恢复
  // Build 65 R6：打开门控与暂停/死亡/容器界面一致，不能绕过这些界面直接开聊天；
  // 记录打开前的 paused/controls 状态，close() 只恢复自己改动的那部分。
  _canOpen() {
    const g = this.game;
    if (!g) return false;
    if (g.paused) return false;
    if (g.deathScreen && g.deathScreen.visible) return false;
    if (g.pauseMenu && g.pauseMenu.visible) return false;
    if (g.commandPanel && g.commandPanel.visible) return false;
    if (g._anyInputBlockingUI && g._anyInputBlockingUI()) return false;
    return true;
  }

  open() {
    if (this.input) return false;
    if (!this._canOpen()) return false;
    this._wasPaused = !!this.game.paused;
    this._wasControlsEnabled = !!(this.game.controls && this.game.controls.enabled);
    this.game.controls.enabled = false;
    if (document.pointerLockElement) document.exitPointerLock();
    this.game.paused = true;
    this.input = document.createElement('input');
    this.input.style.cssText = `
      position: absolute; bottom: 118px; width: 360px; padding: 6px 10px;
      background: rgba(0,0,0,0.7); border: 1px solid #666; color: #fff; font-size: 14px;
      z-index: 45; outline: none;
    `;
    autoDirection(this.input);               // 阿拉伯文输入自动 RTL，命令/IP 仍是 LTR
    anchorToSide(this.input, 'left', '16px'); // B63：与聊天框同侧
    document.body.appendChild(this.input);
    this.input.focus();
    this.input.addEventListener('keydown', (e) => {
      if (e.code === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        const v = this.input.value.trim();
        if (v && this.onSend) this.onSend(v);
        this.close();
      } else if (e.code === 'Escape') {
        // ESC 只关聊天输入：阻止冒泡到 Game 的兜底 ESC（否则指针锁未恢复时会顺手打开暂停菜单）
        e.preventDefault();
        e.stopPropagation();
        this.close();
      }
    });
    return true;
  }

  close() {
    if (!this.input) return;
    const input = this.input;
    this.input = null;
    input.remove();
    releaseAnchor(input);
    const g = this.game;
    // 打开期间若别的模态界面已起来（暂停/死亡），不要用聊天前的旧状态把它们覆盖掉；
    // 普通容器界面只保持 controls 关闭，paused 仍恢复为打开前的值。
    const modal = !!(g.pauseMenu && g.pauseMenu.visible) ||
      !!(g.deathScreen && g.deathScreen.visible);
    const blockingUI = !!(g._anyInputBlockingUI && g._anyInputBlockingUI());
    if (!modal) {
      if (g.paused !== undefined) g.paused = this._wasPaused;
      if (g.controls && !blockingUI) g.controls.enabled = this._wasControlsEnabled;
    }
    if (g.running && !g.paused && g.controls && g.controls.enabled) g.controls.requestLock();
  }

  toggle() { if (this.input) this.close(); else this.open(); }

  dispose() {
    this.close();
    document.removeEventListener('keydown', this._onKey);
    releaseAnchor(this.el);
    this.el.remove();
  }
}
