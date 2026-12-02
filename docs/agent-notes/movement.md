# 玩家移动手感与碰撞口径（movement）

> 走 / 跑 / 蹲 / 游 / 飞的速度与碰撞口径，以及踩过的坑。渲染观感见 `rendering-lighting.md`，
> 动作层见 `animation.md`。

## 一、常量（`src/player/constants.js` 是唯一来源）

| 常量 | 值 | 用途 |
| --- | --- | --- |
| `PLAYER_EYE_HEIGHT` | 1.62 | 站立眼高：相机、准星射线、箭矢/粒子起点、入水判定 |
| `PLAYER_SNEAK_EYE_HEIGHT` | 1.27 | 蹲伏眼高（原版口径） |
| `PLAYER_HEIGHT` | 1.8 | 站立碰撞高度（AABB 0.6 × 1.8 × 0.6） |
| `PLAYER_SNEAK_HEIGHT` | 1.5 | 蹲伏碰撞高度 |
| `MOVE_SPEED_SURVIVAL` | 4.3 | 生存步行 |
| `MOVE_SPEED_CREATIVE` | 5.6 | 创造/旁观步行 |
| `MOVE_SPEED_FLYING` | 12 | 飞行 |

## 二、蹲伏（Build 62）

### 2.1 状态机

- 唯一维护点：`Game._updateSneaking(dt)`（`Game.update` 里在竞速收口之后、移动分支之前调用）。
- 进入条件：按住 Shift ∧ `!flying` ∧ `!spectator` ∧ `onGround` ∧ `!bodyInWater`
  —— 飞行时 Shift 是下降、水里是下潜、空中没有落脚点，三者都不蹲。
- 退出条件：松开 Shift；若头顶放不下站立身高（`_canStandUp()` → `Physics.isBlockedAt(..., PLAYER_HEIGHT)`），
  则**保持蹲**（防止站进方块）。
- 切换入口只有 `Player.setSneaking(on)`：同时翻转 `sneaking` 与 `height`（1.8 ↔ 1.5）。
  `eyeHeight` 不在这里改——它每帧在 `_updateSneaking` 里做指数过渡（`1 - exp(-14*dt)`，≈0.2s 到位），
  相机因此不会在按/松 Shift 的瞬间跳变。
- 跨存档复位：`Game.start` 里 `player.setSneaking(false)` + `eyeHeight = PLAYER_EYE_HEIGHT`
  （`Player` 是跨存档共享实例，不重置会带着上一档的蹲姿进新世界）。

### 2.2 移速

- 在 `Game.update` 的 `speed` 表达式末尾乘 `(player.sneaking ? 0.3 : 1)`（原版 4.317 → 1.295）。
- 冲刺同时被门控：`sprint = (isSprinting() && !player.sneaking) ? 1.3 : 1`——蹲着不能疾跑。
- 实测（真 `Game.update` 固定步长 60 帧 = 1 秒）：站立 5.6 格、蹲伏 1.68 格。

### 2.3 眼高与射线

所有"从玩家眼睛出发"的地方都必须走 `player.eyeHeight`，不要再写 `PLAYER_EYE_HEIGHT` 常量：

- `Player.updateCamera`（第一人称眼点 + 第三人称眼睛基准）
- `Game._frameRay`（准星射线起点，挖掘/攻击/右键共用）
- `Game._updateWaterState`（入水判定：蹲下时头更低，理应更早入水）
- `Projectiles`（末影之眼起点、箭矢起点）、`MagicSystem`（施法起点）
- `Game.updateSpectateCamera`（观战跟随目标时用目标的 `_sneak` 决定眼高）

`SoulView`（灵魂出窍）仍用站立眼高——出窍时身体不参与，不受蹲伏影响。

### 2.4 碰撞高度

- `Physics.collide` 的 `height` 从 `entity.height` 读（缺字段回退 1.8）；玩家 1.8 / 蹲伏 1.5。
- 其他"玩家身高"口径统一改读 `player.height`：`MagicSystem` 的落点 AABB 检查、`Projectiles` 的
  凋灵之首命中判定、`Game` 的放置重叠检测与传送落点检测、`InteractionController` 的放置重叠检测。
  **以后新增"玩家 AABB"逻辑一律读 `player.height`**，别再写死 1.8。
- 注意：方块世界的最小空隙是 1 格（1.0），小于 1.5，所以"蹲着钻 1 格洞"依然不可能——这是原版一致的行为
  （原版蹲伏 1.5 高也进不去 1 格洞）；1.5 的用处是台阶/门/床这类非整格碰撞盒上的边缘情形。

### 2.5 潜行防坠边（R3，原版行为）

- 位置：`Physics.moveAxis` 末尾——**无碰撞、位移已生效**的水平轴移动完成后，若
  `entity.sneaking && entity.onGround && !flying && !gliding && !hasSupportBelow()`，则撤销本次位移并把该轴速度清零。
- `hasSupportBelow(entity, half)` = `isBlockedAt(x, y - 0.1, z, half, 0.1)`：AABB 正下方 0.1 格薄层与固体方块
  相交即算有支撑（形制方块走 `cellBox` 收缩盒，站在床上/台阶上不算悬空）。
- 只对玩家生效（怪物没有 `sneaking` 字段）；起跳后 `onGround=false`，可以正常从边缘跳出去。
- 玩家从边缘离开的瞬时（本身已在空中）不会触发——那时 `onGround` 已经是 false。
- 实测：蹲着朝平台外走会停在 AABB 刚好还压着平台的最后一帧（如平台边缘 13.0 → 停在 x≈13.3），
  站立对照则会直接掉下去。

## 三、踩过的坑

- **别把蹲伏做进 `Controls.isSneaking()`**：那是"按键态"，飞行下降、水中下潜、机器快捷投料都在读它；
  蹲伏是"状态"（还要求落地/非水），两者必须在 `Game._updateSneaking` 里分层。
- **别只改眼高不改射线**：准星射线从相机位置出发，但 `_frameRay` 是独立计算的；只改相机视觉正确、
  射线却从旧高度射出，会出现"准星与命中点错位"。
- **别在 `setSneaking` 里直接改 eyeHeight**：站起/蹲下瞬间相机瞬移，第三人称还会让相机裁剪切线；
  过渡放在每帧的 `_updateSneaking` 里做。
