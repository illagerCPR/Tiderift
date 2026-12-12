// direction.js -- 界面书写方向（LTR / RTL）唯一收口点（B63）
//
// 背景：阿拉伯语此前只做了文本本地化、界面整体保持 LTR（AR 文本在 LTR 布局里读起来别扭）。
// B63 起把「方向」提升为一条独立状态：
//   · 语言 → 方向的映射只在本文件（RTL_LOCALES），i18n 的 initLocale / setLocale 各调一次
//     applyLocaleDirection——界面代码不要自己判 getLocale() === 'ar'。
//   · 方向落在 <html dir> 上：flex 行、文本对齐、grid 自动排布会跟着镜像，这是 RTL 的主体收益。
//   · 内联样式里的 left/right **不会**被 dir 镜像，所以贴边元素必须用 anchorToSide(el, 'left', '10px')
//     登记：本模块在方向变化时把物理边换成对侧（left:auto; right:10px）。**别再写死 el.style.left**。
//   · 反向需求（顺序不能镜像的元素，如快捷栏槽位 1..9）用 pinLtr(el) 钉死 dir="ltr"。
//
// 边界：只影响 DOM 布局，不进存档、不进联机协议、不动 canvas 渲染（文字纹理方向不镜像）。

// 需要 RTL 布局的语言（后续新增（如 he / fa）只加到这里）
export const RTL_LOCALES = new Set(['ar']);

// <html lang> 用的 BCP 47 代码（浏览器据此选字形/字体回退；与 LOCALES 的 id 不是一一对应）
const LOCALE_LANG = {
  'zh-CN': 'zh-Hans-CN', 'zh-TW': 'zh-Hant-TW',
  en: 'en', fr: 'fr', de: 'de', ja: 'ja', ko: 'ko', ar: 'ar', ru: 'ru', es: 'es', pt: 'pt-BR',
};

export function isRtlLocale(localeId) {
  return RTL_LOCALES.has(String(localeId));
}

let currentDir = 'ltr';
const changeListeners = new Set();

export function getDirection() {
  return currentDir;
}

export function isRtl() {
  return currentDir === 'rtl';
}

// 方向变化监听（返回解绑函数）。常驻 UI 若按方向重排非 CSS 化的东西（如 canvas 文本）可挂这里。
export function onDirectionChange(cb) {
  changeListeners.add(cb);
  return () => changeListeners.delete(cb);
}

// 贴边锚点登记表：Map<Element, { side, offset }>（side 是「逻辑边」：LTR 下的物理边）
const anchors = new Map();

function placeAnchor(el, rec) {
  const mirrored = currentDir === 'rtl' && (rec.side === 'left' || rec.side === 'right');
  const physical = !mirrored ? rec.side : (rec.side === 'left' ? 'right' : 'left');
  const opposite = physical === 'left' ? 'right' : 'left';
  el.style[physical] = rec.offset;
  el.style[opposite] = 'auto';
}

// 把一个贴边元素登记为「逻辑左边/右边」：方向切换时自动换到对侧。
// offset 接受任何 CSS 值（'10px' / 'calc(50% - 430px)'）。
export function anchorToSide(el, side, offset) {
  if (!el || !el.style) return;
  const rec = { side: side === 'right' ? 'right' : 'left', offset: String(offset) };
  anchors.set(el, rec);
  placeAnchor(el, rec);
}

// 解绑（元素销毁前调用；不调也不会错，refresh 时会清掉已脱离文档的元素）
export function releaseAnchor(el) {
  anchors.delete(el);
}

function refreshAnchors() {
  for (const [el, rec] of anchors) {
    // isConnected 在测试假 DOM 里没有这个属性——只有明确为 false 才视为已移除
    if (el.isConnected === false) { anchors.delete(el); continue; }
    placeAnchor(el, rec);
  }
}

// 顺序不能镜像的元素（快捷栏槽位、物品栏底行）：钉死 LTR，方向切换不受影响
export function pinLtr(el) {
  if (el && el.setAttribute) el.setAttribute('dir', 'ltr');
}

// 用户输入/昵称这类混合内容：交给浏览器做 bidi 判定（阿拉伯文自动 RTL、IP 与种子保持可读）
export function autoDirection(el) {
  if (el && el.setAttribute) el.setAttribute('dir', 'auto');
}

// 应用某个语言对应的方向（i18n 的 initLocale / setLocale 调用；幂等，可在启动期直接调）
export function applyLocaleDirection(localeId) {
  const dir = isRtlLocale(localeId) ? 'rtl' : 'ltr';
  const changed = dir !== currentDir;
  currentDir = dir;
  const root = typeof document !== 'undefined' ? document.documentElement : null;
  if (root && root.setAttribute) {
    root.setAttribute('dir', dir);
    root.setAttribute('lang', LOCALE_LANG[localeId] || String(localeId || 'zh-CN'));
  }
  refreshAnchors();
  if (changed) {
    for (const cb of changeListeners) {
      try { cb(dir); } catch { /* 单个界面重排失败不阻断其它界面 */ }
    }
  }
  return dir;
}
