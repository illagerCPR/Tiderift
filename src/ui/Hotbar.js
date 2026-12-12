// Hotbar.js -- 快捷栏 UI
import { ItemRegistry } from '../core/ItemRegistry.js';
import { getDisplayName } from './itemName.js';
import { drawIconInto } from '../render/BlockIcon.js';
import { pinLtr } from './direction.js'; // B63：槽位顺序与数字键绑定，禁止 RTL 镜像

export class Hotbar {
  constructor(inventory) {
    this.inventory = inventory;
    this.el = document.createElement('div');
    this.el.style.cssText = `
      position: absolute; bottom: 16px; left: 50%; transform: translateX(-50%);
      display: flex; gap: 2px; padding: 4px; background: rgba(0,0,0,0.5);
      border: 2px solid rgba(255,255,255,0.3); border-radius: 2px; z-index: 10;
    `;
    this.slots = [];
    for (let i = 0; i < 9; i++) {
      const slot = document.createElement('div');
      slot.style.cssText = `
        width: 44px; height: 44px; background: rgba(0,0,0,0.4);
        border: 2px solid rgba(255,255,255,0.2); position: relative;
        display: flex; align-items: center; justify-content: center;
        image-rendering: pixelated;
      `;
      const canvas = document.createElement('canvas');
      canvas.width = 32; canvas.height = 32;
      canvas.style.cssText = 'width: 32px; height: 32px; image-rendering: pixelated;';
      slot.appendChild(canvas);
      const count = document.createElement('div');
      count.style.cssText = 'position: absolute; right: 2px; bottom: 0; color: #fff; font-size: 14px; font-weight: bold; text-shadow: 1px 1px 0 #000;';
      slot.appendChild(count);
      this.el.appendChild(slot);
      this.slots.push({ el: slot, canvas, count });
    }
    pinLtr(this.el);           // B63：1..9 从左到右固定（数字键与槽位一一对应）
    document.body.appendChild(this.el);
    this._sig = new Array(9).fill(null); // 槽位内容签名（name|count），未变化不重绘
    this._sel = new Array(9).fill(null); // 选中态缓存

    // 切换物品时的名称提示
    this.namePopup = document.createElement('div');
    this.namePopup.style.cssText = `
      position: absolute; bottom: 96px; left: 50%; transform: translateX(-50%);
      padding: 4px 10px; background: rgba(0,0,0,0.6); color: #fff;
      font-family: monospace; font-size: 14px; z-index: 11;
      pointer-events: none; display: none; text-shadow: 1px 1px 0 #000;
      border-radius: 2px;
    `;
    pinLtr(this.namePopup);    // 物品名不受 RTL 影响
    document.body.appendChild(this.namePopup);
    this._popupTimer = 0;
  }

  flashName() {
    const slot = this.inventory.slots[this.inventory.hotbarSelected];
    if (!slot) return;
    this.namePopup.textContent = getDisplayName(slot.name);
    this.namePopup.style.display = 'block';
    clearTimeout(this._popupTimer);
    this._popupTimer = setTimeout(() => { this.namePopup.style.display = 'none'; }, 2000);
  }

  async update() {
    for (let i = 0; i < 9; i++) {
      const s = this.inventory.slots[i];
      const slot = this.slots[i];
      const selected = i === this.inventory.hotbarSelected;
      // 槽位内容签名：未变化的槽位完全不重绘（滚轮切换/拾取频繁触发 update，
      // 全量清空重画 + 异步图标解码的空窗期就是"物品闪烁"的来源）
      const sig = s ? `${s.name}|${s.count}` : '';
      if (this._sig[i] !== sig) {
        this._sig[i] = sig;
        const ctx = slot.canvas.getContext('2d');
        if (s) {
          // B29：物品 SVG 平铺 / 立方方块等轴三面 / 其余方块单面平铺，统一走 BlockIcon；
          // isStale 守卫延续旧语义——await 期间槽位状态又变化时过期绘制直接放弃
          //（并发 update 下旧图标曾回写覆盖已清空的槽：献证消耗后快捷栏图标残留的来源）
          await drawIconInto(ctx, 32, s.name, (n) => {
            const item = ItemRegistry.getByName(n);
            return item && ItemSVGMap[n] ? ItemSVGMap[n] : null;
          }, () => this._sig[i] !== sig);
          slot.count.textContent = s.count > 1 ? s.count : '';
        } else {
          ctx.clearRect(0, 0, 32, 32);
          slot.count.textContent = '';
        }
      }
      if (this._sel[i] !== selected) {
        this._sel[i] = selected;
        slot.el.style.borderColor = selected ? '#fff' : 'rgba(255,255,255,0.2)';
        slot.el.style.borderWidth = selected ? '3px' : '2px';
      }
    }
  }
}

// 引用：由 main.js 注入（物品 SVG 供 drawIconInto 解析；blockMap 仅为兼容旧注入签名保留）
let ItemSVGMap = {};
let BlockSVGMap = {};
export function setSvgMaps(itemMap, blockMap) {
  ItemSVGMap = itemMap;
  BlockSVGMap = blockMap;
}
