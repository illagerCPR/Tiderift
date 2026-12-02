// build62-ui.mjs -- Build 62 ③④⑥：工作台形态 / 主界面精简 / 网页图标
// 断言：
//   ① 工作台：InventoryScreen.render 里 craftSize===3 的工作台分支排在创造模式分流之前
//   ② 命令面板：教程/成就卡片接线（unlockAll/lockAll + 四个按钮文案 + 状态行刷新）
//   ③ 主界面：副标题与键位块已移除、皮肤按钮改用 T 恤图样
//   ④ 网页图标：index.html 指向专用 SVG/PNG，文件真实存在且体积可控
import { readFileSync, existsSync, statSync } from 'node:fs';
import { ok, finish } from './harness.mjs';

const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf-8');
const root = (p) => new URL(p, import.meta.url);

// ① 工作台形态
{
  const inv = src('../src/ui/InventoryScreen.js');
  const renderIdx = inv.indexOf('  render() {');
  const branchIdx = inv.indexOf('if (this.craftSize === 3)', renderIdx);
  const creativeIdx = inv.indexOf('if (this.player.creative)', renderIdx);
  ok(renderIdx >= 0 && branchIdx > renderIdx, 'render()：存在工作台（craftSize===3）分支');
  ok(branchIdx > 0 && branchIdx < creativeIdx, 'render()：工作台分支排在创造模式分流之前');
  ok(/this\.renderSurvival\(\);\s*\n\s*return;/.test(inv.slice(branchIdx, branchIdx + 120)),
    'render()：工作台分支走生存布局并提前返回');
  ok(/this\.craftSize === 3 \? t\('工作台'\) : t\('背包'\)/.test(inv), '标题：craftSize=3 显示「工作台」');
}

// ② 命令面板卡片
{
  const cmd = src('../src/ui/CommandPanel.js');
  ok(/this\._mkCard\('教程与成就'\)/.test(cmd), '命令面板：教程与成就卡片');
  ok(/_setProgress\(kind, true\)/.test(cmd) && /_setProgress\(kind, false\)/.test(cmd), '命令面板：解锁/锁定按钮接线');
  ok(/ps\.unlockAll\(kind\)/.test(cmd) && /ps\.lockAll\(kind\)/.test(cmd), '命令面板：调用域层 unlockAll/lockAll');
  ok(/paint\(this\.tutorialState/.test(cmd) && /paint\(this\.achievementState/.test(cmd), '命令面板：两条状态行都刷新');
  ok(/this\._refreshProgress\(\)/.test(cmd), '命令面板：打开时刷新进度状态');

  const prog = src('../src/player/ProgressSystem.js');
  ok(/isLocked\(kind\)/.test(prog) && /if \(!this\.isLocked\('tutorial'\)\)/.test(prog),
    'ProgressSystem：冻结类别跳过自动解锁');
  ok(/if \(!this\.isLocked\('achievements'\)\)/.test(prog), 'ProgressSystem：成就类别同样跳过');
}

// ③ 主界面
{
  const menu = src('../src/ui/MenuScreen.js');
  ok(!menu.includes("JavaScript 版 3D 沙盒游戏"), '主界面：副标题已移除');
  ok(!menu.includes('WASD 移动 / 空格 跳跃'), '主界面：键位指导文本已移除');
  ok(menu.includes('shirtIconDataUri'), '主界面：皮肤按钮用 T 恤图样');
  ok(!menu.includes('personIconDataUri()'), '主界面：不再引用小人图样');

  const skin = src('../src/ui/SkinScreen.js');
  ok(/export function shirtIconDataUri/.test(skin), 'SkinScreen：导出 shirtIconDataUri');
  ok(/viewBox="0 0 16 16"/.test(skin.slice(skin.indexOf('shirtIconDataUri') - 200)), 'T 恤图标是 16×16 像素网格');
}

// ④ 网页图标
{
  const html = src('../index.html');
  ok(/rel="icon" type="image\/svg\+xml" href="\.\/res\/favicon\.svg"/.test(html), 'index.html：SVG favicon');
  ok(/rel="icon" type="image\/png" sizes="32x32" href="\.\/res\/favicon-32\.png"/.test(html), 'index.html：32px PNG 兜底');
  ok(!html.includes('href="./res/logo-tiderift-js-edition.png"'), 'index.html：不再拿横版 logo 当图标');

  ok(existsSync(root('../res/favicon.svg')), 'res/favicon.svg 存在');
  ok(existsSync(root('../res/favicon-32.png')), 'res/favicon-32.png 存在');
  const svgSize = statSync(root('../res/favicon.svg')).size;
  const pngSize = statSync(root('../res/favicon-32.png')).size;
  ok(svgSize < 8192 && pngSize < 4096, `图标体积可控（svg ${svgSize}B / png ${pngSize}B）`);
  ok(/viewBox="0 0 16 16"/.test(src('../res/favicon.svg')), 'SVG 图标是 16×16 网格');
}

finish();
