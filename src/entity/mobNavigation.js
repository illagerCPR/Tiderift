// mobNavigation.js -- 怪物局部寻路纯逻辑（B57）
// 只依赖注入的 solid(bx,by,bz) 查询，不 import World/THREE，便于 node 回归测试。
//
// 解决的问题（Build 57 用户反馈）：
//   ① 敌对生物被 1 格高台阶卡住——旧实现跳速 8，欧拉积分的实际上升只有约 0.94 格，
//      理论上限 1.0 格也够不到台阶顶面；本模块把跳速与玩家统一为 9.0。
//   ② 2 格高挡墙不绕路——旧实现只会朝目标方向硬顶、原地起跳。本模块先把前方
//      切成 open / step / wall 三类：step 起跳，wall 选一条轴向切向贴墙绕行。
//
// 关键设计：**绕行方向永远是轴向单位向量**（±x 或 ±z），不是"目标方向 + 侧偏"的斜向。
// 斜向绕行有两个坑：贴墙时目标方向会随位置漂移，按目标方向算出来的"侧边"会周期性翻转，
// 长墙就左右抖（实测 1.4s 抖一次）；轴向切向只由"哪根轴被挡"决定，沿墙走时不会漂移。
//
// 坐标系约定与 Mob 一致：水平面 x/z，y 向上；nx/nz 为指向目标的单位向量。

export const MOB_JUMP_VELOCITY = 9.0;   // 与玩家 Physics.JUMP_VELOCITY 一致
export const STEP_HEIGHT = 1.0001;      // 可踏越的最大台阶高度（一格整）
export const NEAR_PROBE = 0.55;         // 近距探测距离（约半个身位，先于碰撞发现障碍）
export const FAR_PROBE = 1.15;          // 远距探测距离（绕行结束判定用，避免擦角就回正）
export const SCAN_STEP = 0.6;           // 贴墙方向可行性扫描步长
export const SCAN_LEN = 3.0;            // 贴墙方向可行性扫描长度
export const STUCK_CHECK = 0.6;         // 卡住检测窗口（秒）
export const STUCK_DISTANCE = 0.12;     // 窗口内水平位移低于该值视为卡住

// 单列分类：站在 feetY 高度的实体，若沿该列前进会怎样。
// 返回 { kind: 'open' | 'step' | 'wall', stepTop }。
// 判定顺序：先看实体占据的竖直区间 [feetY, feetY+height) 有没有实心块；
// 有则看最低块的顶面能否作为台阶（≤ STEP_HEIGHT），并检查站上去后的头部净空。
export function classifyColumn(solid, bx, bz, feetY, height) {
  const y0 = Math.floor(feetY + 0.0001);
  const y1 = Math.floor(feetY + height - 0.0001);
  let lowest = -1;
  for (let by = y0; by <= y1; by++) {
    if (solid(bx, by, bz)) { lowest = by; break; }
  }
  // 身体区间内没有实心块：前方是空气（可能是平地，也可能是悬崖/坑，允许走过去）
  if (lowest < 0) return { kind: 'open', stepTop: 0 };
  const stepTop = lowest + 1;
  // 台阶过高：2 格以上的挡墙
  if (stepTop - feetY > STEP_HEIGHT) return { kind: 'wall', stepTop };
  // 台阶高度可接受，但站上去后身体还要有净空（低矮洞穴里的 1 格台阶同样上不去）
  const headY1 = Math.floor(stepTop + height - 0.0001);
  for (let by = stepTop; by <= headY1; by++) {
    if (solid(bx, by, bz)) return { kind: 'wall', stepTop };
  }
  return { kind: 'step', stepTop };
}

// 前方探测：取垂直于前进方向的三条采样（左/中/右）里最坏的结果。
// 单点探测会让"身体会擦到的角"漏判——30cm 宽的僵尸贴着 1×1 柱子侧面时，
// 中心射线落进相邻格，就完全看不见自己身体正撞着的柱子（实测踩到）。
export function probeAhead(solid, x, feetY, z, nx, nz, height, half, dist = NEAR_PROBE) {
  const px = -nz, pz = nx; // 前进方向的左侧单位向量
  const offsets = [-half * 0.85, 0, half * 0.85];
  // 采样线必须落在身体前缘之外：宽体怪（蜘蛛 half=0.7）在 0.55 处采样时，
  // 身体前角（0.7, ±0.7）已经撞上方块，采样线却还在它身后 → 判成 open 然后卡死（实测踩到）。
  const d = Math.max(dist, half + 0.15);
  let result = { kind: 'open', stepTop: 0 };
  for (const off of offsets) {
    const bx = Math.floor(x + nx * d + px * off);
    const bz = Math.floor(z + nz * d + pz * off);
    const c = classifyColumn(solid, bx, bz, feetY, height);
    if (c.kind === 'wall') return c;       // 任一侧撞墙即按墙处理
    if (c.kind === 'step') result = c;      // 记录台阶（有墙优先）
  }
  return result;
}

// 沿某个轴向单位方向 (dx,dz) 的可行距离：逐格 classify，遇墙即停。
// 用于"左绕还是右绕"的选择；轴向扫描沿墙皮走，不会像斜向扫描那样立刻撞上正前方的墙。
export function dirClearance(solid, x, feetY, z, dx, dz, height, half) {
  const px = -dz, pz = dx; // 垂直于该方向的单位向量
  const offsets = [-half * 0.85, 0, half * 0.85];
  let clear = 0;
  for (let d = SCAN_STEP; d <= SCAN_LEN + 1e-6; d += SCAN_STEP) {
    let blocked = false;
    for (const off of offsets) {
      const bx = Math.floor(x + dx * d + px * off);
      const bz = Math.floor(z + dz * d + pz * off);
      if (classifyColumn(solid, bx, bz, feetY, height).kind === 'wall') { blocked = true; break; }
    }
    if (blocked) break;
    clear = d;
  }
  return clear;
}

// 选绕行方向：先确定"哪根轴被挡"→ 切线轴是另一根轴；再看切线两个方向哪边走得远。
// 返回轴向单位向量 { x, z }（±x / ±z），永远不为零向量。
export function chooseDetour(solid, x, feetY, z, nx, nz, height, half) {
  const wallAt = (dx, dz) => probeAhead(solid, x, feetY, z, dx, dz, height, half, NEAR_PROBE).kind === 'wall';
  const xBlocked = wallAt(1, 0) || wallAt(-1, 0);
  const zBlocked = wallAt(0, 1) || wallAt(0, -1);

  let tx = 0, tz = 0;
  if (xBlocked && !zBlocked) { tx = 0; tz = 1; }           // 挡在 x 轴 → 沿 z 走
  else if (zBlocked && !xBlocked) { tx = 1; tz = 0; }      // 挡在 z 轴 → 沿 x 走
  else if (xBlocked && zBlocked) {
    // 拐角：优先选垂直于目标主导轴的切向（前方是斜角时也能给出确定答案）
    if (Math.abs(nx) >= Math.abs(nz)) { tx = 0; tz = 1; } else { tx = 1; tz = 0; }
  } else {
    // 斜向撞角（纯 ±x / ±z 都还没贴墙）：同样按目标主导轴取切向
    if (Math.abs(nx) >= Math.abs(nz)) { tx = 0; tz = 1; } else { tx = 1; tz = 0; }
  }

  const cPlus = dirClearance(solid, x, feetY, z, tx, tz, height, half);
  const cMinus = dirClearance(solid, x, feetY, z, -tx, -tz, height, half);
  let sign = 1;
  if (Math.abs(cPlus - cMinus) > 0.3) {
    sign = cPlus > cMinus ? 1 : -1;
  } else {
    // 两侧一样远：目标在切向的正侧就顺着目标，否则默认正侧（+z / +x）
    const lateral = nx * tx + nz * tz;
    sign = lateral > 0.2 ? 1 : (lateral < -0.2 ? -1 : 1);
  }
  return { x: tx * sign, z: tz * sign };
}
