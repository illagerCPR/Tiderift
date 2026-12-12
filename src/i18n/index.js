// i18n/index.js -- 本地化核心（Build 5）
// t() 以简体中文原文为键：zh-CN 直接返回原文（零字典）；其余语言查语言包，缺项回落原文。
// 语言选择持久化在 Settings.language（VideoSettings 下拉切换，即选即存）。
import { zhTW } from './locales/zh-TW.js';
import { en } from './locales/en.js';
import { fr } from './locales/fr.js';
import { de } from './locales/de.js';
import { ja } from './locales/ja.js';
import { ko } from './locales/ko.js';
import { ar } from './locales/ar.js';
import { ru } from './locales/ru.js';
import { es } from './locales/es.js';
import { pt } from './locales/pt.js';
import { applyLocaleDirection } from '../ui/direction.js';

// 语言清单（顺序即 VideoSettings 语言行循环顺序；label 各用本语言自称）
export const LOCALES = [
  { id: 'zh-CN', label: '简体中文' },
  { id: 'zh-TW', label: '繁體中文' },
  { id: 'en', label: 'English' },
  { id: 'fr', label: 'Français' },
  { id: 'de', label: 'Deutsch' },
  { id: 'ja', label: '日本語' },
  { id: 'ko', label: '한국어' },
  { id: 'ar', label: 'العربية' },
  { id: 'ru', label: 'Русский' },
  { id: 'es', label: 'Español' },
  { id: 'pt', label: 'Português' },
];

const PACKS = { 'zh-TW': zhTW, 'en': en, 'fr': fr, 'de': de, 'ja': ja, 'ko': ko, 'ar': ar, 'ru': ru, 'es': es, 'pt': pt };

let locale = 'zh-CN';
const changeListeners = new Set();

// 启动时由 Settings.language 调用；非法值忽略保持 zh-CN（不触发监听器）。
// B63：方向（<html dir>）也在这里落地——阿拉伯语走 RTL，其余 LTR。
export function initLocale(id) {
  if (id === 'zh-CN' || PACKS[id]) locale = id;
  applyLocaleDirection(locale);
}

// 用户切换语言（VideoSettings 语言行）：更新并通知各常驻 UI 重绘文本
export function setLocale(id) {
  if (id !== 'zh-CN' && !PACKS[id]) return;
  if (locale === id) return;
  locale = id;
  applyLocaleDirection(id); // B63：先换方向再通知重绘，界面重渲染时拿到的就是新 dir
  for (const cb of changeListeners) {
    try { cb(); } catch { /* 单个界面刷新失败不阻断其它界面 */ }
  }
}

// 注册语言切换监听（返回解绑函数）；常驻 UI（主菜单/暂停菜单/死亡屏）用
export function onLocaleChange(cb) {
  changeListeners.add(cb);
  return () => changeListeners.delete(cb);
}

export function getLocale() {
  return locale;
}

// 取某语言的界面自称（VideoSettings 行文本用）
export function localeLabel(id) {
  const l = LOCALES.find(x => x.id === id);
  return l ? l.label : id;
}

// 翻译：查当前语言包 → 回落键本身（简体中文原文）；params 做 {name} 插值
export function t(key, params) {
  let s = (PACKS[locale] && PACKS[locale][key]) || key;
  if (params) {
    for (const k of Object.keys(params)) s = s.split(`{${k}}`).join(String(params[k]));
  }
  return s;
}
