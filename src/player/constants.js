// constants.js -- 玩家/方块共享常量（F9 魔法数字集中；第二波 MobManager 亦 import 本模块）
export const PLAYER_EYE_HEIGHT = 1.62;  // 眼高：相机视点、准星射线起点、箭矢/粒子起点
export const PLAYER_SNEAK_EYE_HEIGHT = 1.27; // B62 蹲伏眼高（原版口径 1.62 → 1.27）
export const PLAYER_HEIGHT = 1.8;       // B62 站立碰撞高度（AABB 0.6 × 1.8 × 0.6）
export const PLAYER_SNEAK_HEIGHT = 1.5; // B62 蹲伏碰撞高度（原版口径，可钻 1.5 格洞）
export const BLOCK_CENTER = 0.5;        // 方块中心偏移：整数方块坐标 → 方块几何中心（x/y/z 同口径）
export const MOVE_SPEED_FLYING = 12;    // 飞行移速（创造/旁观开启飞行）
export const MOVE_SPEED_SURVIVAL = 4.3; // 生存步行移速
export const MOVE_SPEED_CREATIVE = 5.6; // 创造/旁观未飞行时的步行移速
