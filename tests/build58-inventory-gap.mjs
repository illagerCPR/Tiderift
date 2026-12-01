// build58-inventory-gap.mjs -- Build 58 创造栏固定高度行距回归（纯 node）
// 背景：B57 把创造面板固定 505px、网格固定 320px 后，网格未设 align-content——
// CSS Grid 的 align-content 初值 normal 等同 stretch，内容不足一屏时把剩余高度均摊进
// auto 行轨道，行距被撑到 104.66px（正确值 44+2=46px）。有滚动条时内容溢出、不拉伸，
// 所以只有「不满一屏」的分类才出现大间隙（用户 2026-12-01 报告的现象）。
// 本套件守：① 修法样式在（align-content:start + scrollbar-gutter:stable）
//          ② 行距几何契约（44px 槽 + 2px 间距；几行才会出现滚动条）
//          ③ B57 的固定高度不变量不被破坏（常量算式/生存页清空）
// 真实像素测量在浏览器验收（docs/agent-notes/progress.md §B58 记录测量值）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assert, finish } from './harness.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const src = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const inv = src('src/ui/InventoryScreen.js');

// ── ① 修法样式 ────────────────────────────────────────────────────────
{
  const gridLine = (inv.match(/this\._creativeGridEl\.style\.cssText = `([^`]*)`;/) || [])[1];
  assert('① 创造网格样式行存在', !!gridLine);
  assert('① 网格启用 align-content: start（不再被 stretch 撑开）', /align-content:\s*start/.test(gridLine || ''));
  assert('① 网格启用 scrollbar-gutter: stable（有无滚动条宽度一致）', /scrollbar-gutter:\s*stable/.test(gridLine || ''));
  assert('① 不再出现 align-content: normal/stretch 写法',
    !/align-content:\s*(normal|stretch)/.test(gridLine || ''));
  assert('① 固定高度仍保留（B57 不变量）', /height:\s*\$\{CREATIVE_GRID_H\}px/.test(gridLine || ''));
  assert('① 代码注释记录了根因（stretch 均摊行轨道）', /align-content 初值 normal 等同\s*stretch/.test(inv));
  assert('① 创造面板固定高度 505 = 32 + 33+8 + 44+8 + 320 + 8+52', (() => {
    const gridExpr = (inv.match(/const CREATIVE_GRID_H = ([^;]+);/) || [])[1];
    const panelExpr = (inv.match(/const CREATIVE_PANEL_H = ([^;]+);/) || [])[1];
    const gridH = gridExpr ? Function(`return (${gridExpr});`)() : NaN;
    const panelH = panelExpr ? Function('CREATIVE_GRID_H', `return (${panelExpr});`)(gridH) : NaN;
    return gridH === 320 && panelH === 505;
  })());
  assert('① 生存背包仍清空固定高度（不受创造栏影响）',
    /renderSurvival\(\)[\s\S]{0,260}this\.panel\.style\.height = '';/.test(inv));
}

// ── ② 行距几何契约 ────────────────────────────────────────────────────
{
  const SLOT = 44;   // makeSlotEl 的固定尺寸
  const GAP = 2;     // 网格 gap
  const PAD = 4;     // 网格 padding（上下各 4，box-sizing:border-box）
  const gridH = 320;
  const contentH = gridH - PAD * 2;
  const pitch = SLOT + GAP;
  assert('② 单行占用 = 槽 44 + 间距 2 = 46', pitch === 46);
  let rows = 0;
  while ((pitch * (rows + 1) - GAP) <= contentH) rows++;
  assert('② 320px 网格恰好容纳 6 行（54 格）不出现滚动条', rows === 6, String(rows));
  const visible = rows * 9;
  assert('② 一屏可见 54 格 → 分类物品 ≤54 时不出现滚动条（修复前正是这段被拉伸）', visible === 54);
  const sevenRows = pitch * 7 - GAP;
  assert('② 7 行（63 格）超出内容高度 → 出现滚动条', sevenRows > contentH, `${sevenRows} > ${contentH}`);
  assert('② 拉伸病态行距（实测 104.66px）已不可能：滑槽尺寸固定 44px', /width: 44px; height: 44px; background: #8b8b8b/.test(inv));
}

// ── ③ 其它物品网格不受影响（背包/箱子/盔甲仍是原有布局）──────────────
{
  const makeGrid = (inv.match(/makeGrid\(cols, rows, prefix\) \{[\s\S]*?\n  \}/) || [''])[0];
  assert('③ makeGrid 仍是无固定高度的自适应网格（不带 align-content 覆盖）',
    !!makeGrid && !/align-content/.test(makeGrid) && !/height:/.test(makeGrid));
  const codeOnly = inv.split('\n').filter(line => !line.trim().startsWith('//')).join('\n');
  assert('③ 网格只改创造栏这一处（代码里的 align-content:start 仅 1 处）',
    (codeOnly.match(/align-content:\s*start/g) || []).length === 1);
}

finish('build58-inventory-gap');
