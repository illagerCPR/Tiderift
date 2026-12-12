// build63-rtl.mjs -- Build 63 ②：阿拉伯语 RTL 布局
// 断言：
//   ① 语言→方向映射：只有 ar 走 RTL；<html dir/lang> 落地正确、切回 LTR 能复原
//   ② 贴边锚点：anchorToSide 在方向切换时把物理边换到对侧（left<->right），右锚点同理，卸载后可回收
//   ③ 钉死 LTR（快捷栏槽位）与 bidi 自动方向（输入框/聊天消息）两个反向工具
//   ④ i18n 接线：initLocale / setLocale 都应用方向，且「先换方向、再通知重绘」
//   ⑤ 源码绊线：贴边常驻 UI 一律走 anchorToSide（不再写死 left）、快捷栏与背包快捷栏行钉 LTR
import { readFileSync } from 'fs';
import { ok, finish } from './harness.mjs';

// 最小 document 桩：direction.js 只在函数调用期读 document.documentElement
const attrs = new Map();
globalThis.document = {
  documentElement: {
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
  },
};

const {
  RTL_LOCALES, isRtlLocale, isRtl, getDirection, applyLocaleDirection,
  anchorToSide, releaseAnchor, pinLtr, autoDirection, onDirectionChange,
} = await import('../src/ui/direction.js');
const { initLocale, setLocale, onLocaleChange, t } = await import('../src/i18n/index.js');

const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf-8');
const fakeEl = () => ({ style: {}, attrs: new Map(), setAttribute(k, v) { this.attrs.set(k, String(v)); }, getAttribute(k) { return this.attrs.get(k) ?? null; } });

// ── ① 语言 → 方向 ─────────────────────────────────────────────
{
  ok(RTL_LOCALES.has('ar'), 'RTL 语言集合包含 ar');
  for (const id of ['zh-CN', 'zh-TW', 'en', 'fr', 'de', 'ja', 'ko', 'ru', 'es', 'pt']) {
    ok(isRtlLocale(id) === false, `${id} 保持 LTR`);
  }
  ok(isRtlLocale('ar') === true, 'ar 走 RTL');

  ok(applyLocaleDirection('en') === 'ltr' && attrs.get('dir') === 'ltr', 'en：<html dir=ltr>');
  ok(attrs.get('lang') === 'en', 'en：<html lang=en>');
  ok(isRtl() === false && getDirection() === 'ltr', 'en：方向状态为 ltr');

  ok(applyLocaleDirection('ar') === 'rtl' && attrs.get('dir') === 'rtl', 'ar：<html dir=rtl>');
  ok(attrs.get('lang') === 'ar', 'ar：<html lang=ar>');
  ok(isRtl() === true, 'ar：方向状态为 rtl');

  applyLocaleDirection('zh-CN');
  ok(attrs.get('dir') === 'ltr' && attrs.get('lang') === 'zh-Hans-CN', '切回中文：方向复原且 lang 用 BCP 47');
}

// ── ② 贴边锚点 ────────────────────────────────────────────────
{
  applyLocaleDirection('en');
  const el = fakeEl();
  anchorToSide(el, 'left', '10px');
  ok(el.style.left === '10px' && el.style.right === 'auto', 'LTR：逻辑左边 = 物理 left:10px');

  applyLocaleDirection('ar');
  ok(el.style.left === 'auto' && el.style.right === '10px', 'RTL：同一条锚点自动换到 right:10px');

  applyLocaleDirection('en');
  ok(el.style.left === '10px' && el.style.right === 'auto', '切回 LTR：锚点复原');

  const right = fakeEl();
  anchorToSide(right, 'right', '14px');
  ok(right.style.right === '14px' && right.style.left === 'auto', 'LTR：右锚点留在右侧');
  applyLocaleDirection('ar');
  ok(right.style.left === '14px' && right.style.right === 'auto', 'RTL：右锚点镜像到左侧');

  // 已脱离文档的元素在下次刷新时被回收（不再持有引用）
  const gone = fakeEl();
  gone.isConnected = false;
  anchorToSide(gone, 'left', '8px');
  applyLocaleDirection('ar');
  releaseAnchor(gone); // 显式解绑不报错（幂等）
  ok(true, 'releaseAnchor 幂等');
  applyLocaleDirection('en');
}

// ── ③ 钉 LTR / 自动方向 ───────────────────────────────────────
{
  const bar = fakeEl();
  pinLtr(bar);
  ok(bar.getAttribute('dir') === 'ltr', 'pinLtr：钉 dir=ltr（快捷栏槽位顺序不镜像）');
  const input = fakeEl();
  autoDirection(input);
  ok(input.getAttribute('dir') === 'auto', 'autoDirection：钉 dir=auto（阿拉伯文自动 RTL）');
}

// ── ④ 方向监听 ────────────────────────────────────────────────
{
  applyLocaleDirection('en');
  const seen = [];
  const off = onDirectionChange((d) => seen.push(d));
  applyLocaleDirection('en');
  ok(seen.length === 0, '方向未变化时不触发监听');
  applyLocaleDirection('ar');
  ok(seen.length === 1 && seen[0] === 'rtl', '方向变化时通知监听者');
  off();
  applyLocaleDirection('en');
  ok(seen.length === 1, '解绑后不再通知');
}

// ── ⑤ i18n 接线（先换方向、再通知重绘） ───────────────────────
{
  initLocale('ar');
  ok(attrs.get('dir') === 'rtl', 'initLocale(ar)：启动即落地 RTL');
  ok(t('表情') === 'تعبيرات', 'initLocale(ar)：翻译生效');

  const order = [];
  const off = onLocaleChange(() => order.push(attrs.get('dir')));
  setLocale('ja');
  ok(order.length === 1 && order[0] === 'ltr', 'setLocale：重绘监听器看到的已是新方向（先换方向再通知）');
  ok(attrs.get('dir') === 'ltr' && attrs.get('lang') === 'ja', 'setLocale(ja)：方向与 lang 同步更新');
  off();
  initLocale('zh-CN');
}

// ── ⑥ 源码绊线 ────────────────────────────────────────────────
{
  const menu = src('../src/ui/MenuScreen.js');
  ok(/anchorToSide\(this\.versionEl, 'left', '10px'\)/.test(menu), '主菜单：版本号走锚点');
  ok(/anchorToSide\(this\.legalEl, 'left', '10px'\)/.test(menu), '主菜单：许可证/源码入口走锚点');
  ok(!/position: fixed; left: 10px; bottom: 8px/.test(menu), '主菜单：不再写死 left（负控）');

  const hud = src('../src/ui/Hud.js');
  ok(/anchorToSide\(this\.versionTag, 'left', '10px'\)/.test(hud), '游戏内：版本号走锚点');
  ok(/margin-inline-end: 80px/.test(hud), '游戏内：血条/饥饿间距用逻辑属性');

  for (const [name, path, needle] of [
    ['InfoBar', '../src/ui/InfoBar.js', /anchorToSide\(this\.el, 'left', '8px'\)/],
    ['DebugScreen', '../src/ui/DebugScreen.js', /anchorToSide\(this\.el, 'left', '8px'\)/],
    ['ChatBox', '../src/ui/ChatBox.js', /anchorToSide\(this\.el, 'left', '16px'\)/],
    ['NoticeBanner', '../src/ui/NoticeBanner.js', /anchorToSide\(this\.el, 'right', '14px'\)/],
  ]) {
    ok(needle.test(src(path)), `${name}：贴边元素走 anchorToSide`);
  }

  const chat = src('../src/ui/ChatBox.js');
  ok(/autoDirection\(this\.input\)/.test(chat), '聊天输入框：按内容自动判方向');
  ok(/<div dir="auto"/.test(chat), '聊天消息：逐条 bidi 自动方向');
  ok(/anchorToSide\(this\.input, 'left', '16px'\)/.test(chat), '聊天输入框：与聊天框同侧');

  const hotbar = src('../src/ui/Hotbar.js');
  ok(/pinLtr\(this\.el\)/.test(hotbar), '快捷栏：槽位顺序钉 LTR');
  ok(/pinLtr\(this\.namePopup\)/.test(hotbar), '快捷栏：物品名提示钉 LTR');

  const inv = src('../src/ui/InventoryScreen.js');
  ok((inv.match(/hb\.setAttribute\('dir', 'ltr'\)/g) || []).length === 2, '背包：两条快捷栏行都钉 LTR');

  const banner = src('../src/ui/NoticeBanner.js');
  ok(/border-inline-start-width: 6px/.test(banner), '横幅：左侧强调边用逻辑属性（跟随 dir）');

  // 顺序绊线：anchorToSide 会写 inline left/right，而 style.cssText 会**整块替换**内联样式——
  // 锚点必须排在 cssText 赋值之后，否则构造期就被清掉（只在方向切换的 refresh 时才回来）。
  const before = (text, first, second) => {
    const a = text.indexOf(first);
    const b = text.indexOf(second);
    return a >= 0 && b >= 0 && a < b;
  };
  ok(before(menu, 'this.versionEl.style.cssText', 'anchorToSide(this.versionEl'), '主菜单：版本号锚点在 cssText 之后');
  ok(before(menu, 'this.legalEl.style.cssText', 'anchorToSide(this.legalEl'), '主菜单：许可入口锚点在 cssText 之后');
  ok(before(hud, 'this.versionTag.style.cssText', 'anchorToSide(this.versionTag'), '游戏内：版本号锚点在 cssText 之后');
  ok(before(src('../src/ui/InfoBar.js'), 'this.el.style.cssText', 'anchorToSide(this.el'), 'InfoBar：锚点在 cssText 之后');
  ok(before(src('../src/ui/DebugScreen.js'), 'this.el.style.cssText', 'anchorToSide(this.el'), 'DebugScreen：锚点在 cssText 之后');
  ok(before(src('../src/ui/NoticeBanner.js'), 'this.el.style.cssText', 'anchorToSide(this.el'), 'NoticeBanner：锚点在 cssText 之后');
  ok(before(chat, 'this.el.style.cssText', 'anchorToSide(this.el'), 'ChatBox：聊天框锚点在 cssText 之后');
  ok(before(chat, 'this.input.style.cssText', 'anchorToSide(this.input'), 'ChatBox：输入框锚点在 cssText 之后');

  const i18n = src('../src/i18n/index.js');
  ok((i18n.match(/applyLocaleDirection\(/g) || []).length >= 2, 'i18n：initLocale 与 setLocale 都应用方向');
  ok(/applyLocaleDirection\(id\);[\s\S]{0,80}for \(const cb of changeListeners\)/.test(i18n), 'i18n：先换方向再通知重绘');

  ok(/RTL/.test(src('../src/i18n/locales/ar.js').split('\n').slice(0, 4).join('\n')), 'ar.js 头注释已更新（不再是 LTR 限制）');
}

finish();
