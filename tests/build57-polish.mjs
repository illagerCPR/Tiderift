// build57-polish.mjs -- Build 57 打磨批次回归（纯 node，不依赖服务器）
// 断言：
//   ① 创造物品栏：面板固定高度（页签切换不跳动）——常量算式、固定网格高度、生存背包不受影响；
//   ② HUD：回响条/蓄力条与飞行翅翼图标不再重叠（几何计算 + 源码位置绊线）；
//   ③ 怪物寻路纯逻辑：1 格台阶=step、2 格挡墙=wall、低矮洞穴与宽体擦角判定、绕行方向为轴向；
//   ④ 怪物寻路行为：僵尸能上一格台阶、能绕过 2 格高挡墙/柱子，且在挡墙前不原地反复起跳；
//   ⑤ 全景：单机位连续六面、额外内容双开与结构启用、成对遗迹机位选择、六张 512² 贴图存在；
//   ⑥ GitLab Pages 流水线：pages 作业形状齐全，且不包含任何本地环境标记；
//   ⑦ 接线绊线：Mob 使用新跳速/绕行、InventoryScreen/Hud/PanoramaBake 的关键行仍在。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { BlockRegistry } from '../src/core/BlockRegistry.js';
import '../src/blocks/BlockDefs.js';
import { Mob } from '../src/entity/Mob.js';
import { EntityPhysics } from '../src/entity/EntityPhysics.js';
import {
  MOB_JUMP_VELOCITY, STEP_HEIGHT, classifyColumn, probeAhead, dirClearance, chooseDetour,
} from '../src/entity/mobNavigation.js';
import { BUILD } from '../src/version.js';
import { assert, finish } from './harness.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const src = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

// ── ① 创造物品栏固定高度 ────────────────────────────────────────────────
{
  const inv = src('src/ui/InventoryScreen.js');
  const panelExpr = (inv.match(/const CREATIVE_PANEL_H = ([^;]+);/) || [])[1];
  const gridExpr = (inv.match(/const CREATIVE_GRID_H = ([^;]+);/) || [])[1];
  assert('① 创造面板固定高度常量存在', !!panelExpr);
  assert('① 创造网格固定高度常量存在', !!gridExpr);
  const gridH = gridExpr ? Function(`return (${gridExpr});`)() : NaN;
  const panelH = panelExpr ? Function('CREATIVE_GRID_H', `return (${panelExpr});`)(gridH) : NaN;
  assert('① 面板高度 = 边框内边距32 + 页签33+8 + 搜索44+8 + 网格320 + 快捷栏8+52 = 505', panelH === 505, String(panelH));
  assert('① 网格高度 = 320', gridH === 320, String(gridH));
  assert('① 创造栏把固定高度写到 panel.style.height', /this\.panel\.style\.height = `\$\{CREATIVE_PANEL_H\}px`;/.test(inv));
  assert('① 网格使用固定 height 而不是 max-height', /height: \$\{CREATIVE_GRID_H\}px/.test(inv) && !/max-height: 320px/.test(inv));
  assert('① 生存背包 renderSurvival 清掉固定高度（不继承创造栏）', /renderSurvival\(\)[\s\S]{0,260}this\.panel\.style\.height = '';/.test(inv));
}

// ── ② HUD 回响条与飞行翅翼不重叠 ────────────────────────────────────────
{
  const hud = src('src/ui/Hud.js');
  const echo = hud.slice(hud.indexOf('this.echoBar = document.createElement'), hud.indexOf('this.echoFill'));
  const charge = hud.slice(hud.indexOf('this.chargeBar = document.createElement'), hud.indexOf('this.chargeFill'));
  const wing = hud.slice(hud.indexOf('this.wingIcon = document.createElement'), hud.indexOf('document.body.appendChild(this.wingIcon)'));
  assert('② 回响条左移到 calc(50% - 430px)', /left: calc\(50% - 430px\)/.test(echo));
  assert('② 蓄力条与回响条同一左移量', /left: calc\(50% - 430px\)/.test(charge));
  assert('② 飞行翅翼仍在 calc(50% - 252px)', /left: calc\(50% - 252px\)/.test(wing));
  assert('② 回响条不再使用旧的 -390px', !/calc\(50% - 390px\)/.test(echo) && !/calc\(50% - 390px\)/.test(charge));
  // 几何：回响条右缘 = 50%-430+170 = 50%-260，翅翼左缘 = 50%-252 → 间隔 8px
  const echoRight = -430 + 170, wingLeft = -252;
  assert('② 回响条右缘(50%-260) 在翅翼左缘(50%-252) 左侧 8px', echoRight < wingLeft && wingLeft - echoRight === 8, `${echoRight} vs ${wingLeft}`);
}

// ── ③ 寻路纯逻辑 ────────────────────────────────────────────────────────
const setSolid = (cells) => {
  const set = new Set(cells.map(([x, y, z]) => `${x},${y},${z}`));
  return (bx, by, bz) => set.has(`${bx},${by},${bz}`);
};
const col = (solid, bx, bz, feet = 64, height = 1.95) => classifyColumn(solid, bx, bz, feet, height);
{
  const ground = setSolid([]);
  assert('③ 平地：身体区间无实心块 → open', col((x, y, z) => ground(x, y, z) || y <= 63, 0, 0).kind === 'open');
  const step = setSolid([[0, 64, 0]]);
  const c1 = col(step, 0, 0);
  assert('③ 1 格台阶 → step（stepTop=65）', c1.kind === 'step' && c1.stepTop === 65, `${c1.kind}/${c1.stepTop}`);
  const wall2 = setSolid([[0, 64, 0], [0, 65, 0]]);
  assert('③ 2 格挡墙 → wall（够不到顶面）', col(wall2, 0, 0).kind === 'wall');
  const lowCeil = setSolid([[0, 64, 0], [0, 66, 0]]);
  assert('③ 1 格台阶上方只有 1 格净空 → wall（矮洞里上不去）', col(lowCeil, 0, 0).kind === 'wall');
  const overhang = setSolid([[0, 66, 0]]);
  assert('③ 头顶 2 格高的悬空块：僵尸可走过 → open', col(overhang, 0, 0, 64, 1.95).kind === 'open');
  assert('③ 同一悬空块对末影人（2.9 高）是 wall', col(overhang, 0, 0, 64, 2.9).kind === 'wall');
  const drop = setSolid([[0, 62, 0]]);
  assert('③ 前方地面低一格：允许走过（open）', col(drop, 0, 0).kind === 'open');
  assert('③ 可踏越高度常量 ≈ 1 格', STEP_HEIGHT >= 1 && STEP_HEIGHT <= 1.05, String(STEP_HEIGHT));
  const jumpHeight = (MOB_JUMP_VELOCITY * MOB_JUMP_VELOCITY) / (2 * 32);
  const eulerLoss = MOB_JUMP_VELOCITY / 120; // 60fps 半隐式欧拉的单步损失上限
  assert('③ 跳速提到 9（旧值 8 的实际上升约 0.94 格，上一格台阶失败）', MOB_JUMP_VELOCITY >= 9, String(MOB_JUMP_VELOCITY));
  assert('③ 跳速 9 的理论上升扣掉欧拉损失仍 > 1.05 格', jumpHeight - eulerLoss > 1.05, (jumpHeight - eulerLoss).toFixed(3));
}

{
  // 宽体擦角：蜘蛛半宽 0.7，柱子只在其身体左前角
  const wall = setSolid([[1, 64, 1], [1, 65, 1]]);
  const narrow = probeAhead(wall, 0.5, 64, 0.5, 1, 0, 1.95, 0.3, 0.55);
  const wide = probeAhead(wall, 0.5, 64, 0.5, 1, 0, 0.9, 0.7, 0.55);
  assert('③ 窄体僵尸的射线不碰角落柱 → open', narrow.kind === 'open', narrow.kind);
  assert('③ 宽体蜘蛛会擦到角落柱 → wall（采样线必须在身体前缘外）', wide.kind === 'wall', wide.kind);

  // 1 格宽通道夹在两堵 2 格高墙中间：1.4 宽的蜘蛛身体过不去，探测必须报 wall
  const corridor = setSolid([
    [3, 64, -1], [3, 65, -1], [4, 64, -1], [4, 65, -1],
    [3, 64, 1], [3, 65, 1], [4, 64, 1], [4, 65, 1],
  ]);
  assert('③ 窄通道对蜘蛛报 wall', probeAhead(corridor, 2.3, 64, 0, 1, 0, 0.9, 0.7, 0.55).kind === 'wall');
}

{
  // 绕行方向必须是轴向单位向量
  const facing = setSolid([[1, 64, 0], [1, 65, 0]]);
  const d1 = chooseDetour(facing, 0, 64, 0, 1, 0, 1.95, 0.3);
  assert('③ 正对一面 x 向挡墙 → 取 z 轴切向', d1.x === 0 && Math.abs(d1.z) === 1, JSON.stringify(d1));

  const facingZ = setSolid([[0, 64, 1], [0, 65, 1]]);
  const d2 = chooseDetour(facingZ, 0, 64, 0, 0, 1, 1.95, 0.3);
  assert('③ 正对一面 z 向挡墙 → 取 x 轴切向', d2.z === 0 && Math.abs(d2.x) === 1, JSON.stringify(d2));

  // 一侧被堵：+z 侧多一段墙 → 必须选 -z
  const oneSide = setSolid([
    [1, 64, 0], [1, 65, 0],           // 正前方
    [0, 64, 2], [0, 65, 2], [1, 64, 2], [1, 65, 2], // +z 侧被堵
  ]);
  const d3 = chooseDetour(oneSide, 0, 64, 0, 1, 0, 1.95, 0.3);
  assert('③ 一侧被堵时选更开阔的一侧（-z）', d3.z === -1, JSON.stringify(d3));
  assert('③ 侧向可行距离：+z 被堵 < -z 开阔', dirClearance(oneSide, 0, 64, 0, 0, 1, 1.95, 0.3) < dirClearance(oneSide, 0, 64, 0, 0, -1, 1.95, 0.3));
}

// ── ④ 寻路行为：真实 Mob + EntityPhysics 仿真 ───────────────────────────
const STONE = BlockRegistry.getByName('stone').id;
const DT = 1 / 60;
const makeWorld = (extra) => ({
  getBlock(x, y, z) {
    if (y <= 63) return STONE;
    for (const b of extra) {
      if (x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1 && z >= b.z0 && z <= b.z1) return STONE;
    }
    return 0;
  },
});
const makePlayer = (x, y, z) => ({
  position: new THREE.Vector3(x, y, z),
  dead: false, creative: false, spectator: false, health: 20,
  hurt: () => false,
});
// 直接驱动 chase + 物理（模拟已锁定目标、正在追击的瞬间；绕开视线判定）
function runChase(extra, start, target, seconds, type = 'zombie') {
  const world = makeWorld(extra);
  const physics = new EntityPhysics(world);
  const mob = new Mob(type, world);
  mob.position.set(start.x, start.y, start.z);
  const player = makePlayer(target.x, target.y, target.z);
  let t = 0, maxY = -Infinity;
  while (t < seconds) {
    mob.chase(DT, player, physics, null);
    physics.collide(mob, DT);
    maxY = Math.max(maxY, mob.position.y);
    t += DT;
    if (mob.position.distanceTo(player.position) < 1.5) break;
  }
  return { mob, dist: mob.position.distanceTo(player.position), t, maxY, x: mob.position.x, y: mob.position.y, z: mob.position.z };
}

{
  const flat = runChase([], { x: 0, y: 64, z: 0 }, { x: 8, y: 64, z: 0 }, 6);
  assert('④ 平地直追：约 3 秒内到达目标', flat.dist < 1.6 && flat.t < 4, `dist=${flat.dist.toFixed(2)} t=${flat.t.toFixed(2)}`);

  // 1 格高台：旧实现卡在台阶下（跳速 8 的涨幅 < 1 格）
  const step = runChase([{ x0: 3, x1: 20, y0: 64, y1: 64, z0: -20, z1: 20 }], { x: 0, y: 64, z: 0 }, { x: 8, y: 65, z: 0 }, 8);
  assert('④ 1 格高台阶：僵尸能上去并到达', step.dist < 1.6, `dist=${step.dist.toFixed(2)} y=${step.y.toFixed(2)}`);
  assert('④ 1 格高台阶：确实站上了 65 高度', step.maxY >= 65, step.maxY.toFixed(2));

  // 2 格高挡墙（z=-2..2）：必须绕过去，不能原地顶墙
  const wall = runChase([{ x0: 3, x1: 3, y0: 64, y1: 65, z0: -2, z1: 2 }], { x: 0, y: 64, z: 0 }, { x: 8, y: 64, z: 0 }, 10);
  assert('④ 2 格高挡墙：绕行后到达目标', wall.dist < 1.6, `dist=${wall.dist.toFixed(2)} pos=${wall.x.toFixed(2)},${wall.z.toFixed(2)}`);
  assert('④ 2 格高挡墙：全程没有靠原地起跳硬顶（maxY 不高于地面）', wall.maxY <= 64.2, wall.maxY.toFixed(2));

  // 1×1 的 2 格高柱子：也要绕开（贴墙绕行的最短用例）
  const pillar = runChase([{ x0: 3, x1: 3, y0: 64, y1: 65, z0: 0, z1: 0 }], { x: 0, y: 64, z: 0 }, { x: 8, y: 64, z: 0 }, 8);
  assert('④ 1×1 两格高柱子：绕过并到达', pillar.dist < 1.6, `dist=${pillar.dist.toFixed(2)}`);

  // 确定性：同一场景跑两遍结果一致（无随机分支）
  const a = runChase([{ x0: 3, x1: 3, y0: 64, y1: 65, z0: -2, z1: 2 }], { x: 0, y: 64, z: 0 }, { x: 8, y: 64, z: 0 }, 2);
  const b = runChase([{ x0: 3, x1: 3, y0: 64, y1: 65, z0: -2, z1: 2 }], { x: 0, y: 64, z: 0 }, { x: 8, y: 64, z: 0 }, 2);
  assert('④ 绕行确定性：两遍同帧位置/朝向一致', a.x === b.x && a.z === b.z && a.mob.yaw === b.mob.yaw);
}

// ── ⑤ 全景：连续单机位 + 额外内容 ──────────────────────────────────────
{
  const bake = src('src/render/PanoramaBake.js');
  assert('⑤ 烘焙种子换成额外内容相邻的 193', /const SEED = 193;/.test(bake));
  assert('⑤ 烘焙世界开启工业+魔法双清单', /const EXTRA_CONTENT = Object\.freeze\(\{ schema: 1, industry: true, magic: true \}\);/.test(bake));
  assert('⑤ 烘焙世界传入 extraContent', /new World\(SEED, undefined, \{ extraContent: EXTRA_CONTENT \}\)/.test(bake));
  assert('⑤ 不再禁用结构生成（否则画面零建筑）', !/structureManager\.disabled = true/.test(bake));
  assert('⑤ 存在额外内容成对机位选择 pickExtraShowcase', /function pickExtraShowcase\(gen\)/.test(bake));
  assert('⑤ 找到成对遗迹时走展示机位，否则退回多群系交界', /const showcase = pickExtraShowcase\(world\.generator\);/.test(bake) && /const spot = showcase \|\| pickPanoramaSpot\(world\.generator\);/.test(bake));
  // 连续性：六面共用同一个 center（不得为每个面各自选点）
  assert('⑤ 六面共用单一 center（连续 cubemap）', (bake.match(/camera\.position\.copy\(center\)/g) || []).length === 1 && /const center = new THREE\.Vector3\(/.test(bake));
  assert('⑤ 旧的"六面各自机位"实现不再存在', !/FACE_PLANS|prepareFace/.test(bake));

  const jpegSize = (buf) => {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) { i++; continue; }
      const marker = buf[i + 1];
      if (marker === 0xd8 || marker === 0xd9 || marker === 0xda) { i += 2; continue; }
      const len = buf.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
      }
      i += 2 + len;
    }
    return null;
  };
  for (const name of ['px', 'nx', 'py', 'ny', 'pz', 'nz']) {
    const file = path.join(ROOT, 'res', 'panorama', `${name}.jpg`);
    assert(`⑤ 全景贴图存在：${name}.jpg`, fs.existsSync(file), file);
    if (!fs.existsSync(file)) continue;
    const buf = fs.readFileSync(file);
    const size = jpegSize(buf);
    assert(`⑤ ${name}.jpg 是 JPEG 且为 512×512`, !!size && size.w === 512 && size.h === 512, JSON.stringify(size));
    // py 是正上方天空（大面积纯色），压缩后天然很小；其余五面必须有足够的画面信息量
    const minBytes = name === 'py' ? 2_000 : 15_000;
    assert(`⑤ ${name}.jpg 体积 > ${minBytes}（不是占位图）`, buf.length > minBytes, String(buf.length));
  }
}

// ── ⑥ GitLab Pages 流水线：形状齐全且不泄露本地环境 ────────────────────
{
  const ciPath = path.join(ROOT, '.gitlab-ci.yml');
  assert('⑥ .gitlab-ci.yml 存在', fs.existsSync(ciPath));
  const ci = fs.readFileSync(ciPath, 'utf8');
  const required = [
    ['顶层 pages 作业', /^pages:/m],
    ['pages: true 声明', /^\s+pages: true\s*$/m],
    ['npm ci 安装依赖', /^\s+- npm ci\s*$/m],
    ['npm run build 构建', /^\s+- npm run build\s*$/m],
    ['产物改名到 public/', /^\s+- mv dist public\s*$/m],
    ['artifacts 收集 public', /artifacts:[\s\S]*paths:\s*\n\s+- public/],
    ['只在发布 tag 部署（tag 门控）', /\$CI_COMMIT_TAG =~ \/\^beta-build-/],
    ['设置作业超时', /timeout:\s*\d+\s*minutes/],
  ];
  for (const [label, re] of required) assert(`⑥ ${label}`, re.test(ci));
  assert('⑥ pages 不再按默认分支部署', !/CI_COMMIT_BRANCH == \$CI_DEFAULT_BRANCH/.test(ci));
  assert('⑥ workflow 只放行发布 tag', /workflow:[\s\S]*\$CI_COMMIT_TAG =~ \/\^beta-build-\\d\+\$\//.test(ci));
  const forbidden = ['localhost', '127.0.0.1', 'rhel', 'wsl', 'pages.localhost', '3022', '4022', 'gitlab_default', '/srv/compose', 'docker'];
  const leaked = forbidden.filter((w) => ci.toLowerCase().includes(w.toLowerCase()));
  assert('⑥ 流水线不含任何本地环境标记', leaked.length === 0, leaked.join(','));
}

// ── ⑦ 版本与接线绊线 ────────────────────────────────────────────────────
{
  assert('⑦ BUILD 已升到 57 及以上', BUILD >= 57, String(BUILD));
  // VERSION_LABEL 与 BUILD 的同步由 tests/version-pin.mjs 唯一钉值（本套件不得再写字面量钉值）。
  const mob = src('src/entity/Mob.js');
  assert('⑦ Mob 从 mobNavigation 引入绕行与跳速', /from '\.\/mobNavigation\.js'/.test(mob) && /chooseDetour/.test(mob) && /MOB_JUMP_VELOCITY/.test(mob));
  assert('⑦ chase 不再使用旧跳速 8', !/this\.velocity\.y = 8;/.test(mob));
  assert('⑦ chase 走 _steerDirection 局部寻路', /_steerDirection\(dt, nx, nz\)/.test(mob));
  assert('⑦ 绕行方向使用轴向切向（无斜向 detour 函数）', !/detourDirection/.test(mob));
}

finish('build57-polish');
