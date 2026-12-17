// netMessage.js -- 服务器消息入口解析（S13）：脏包/空值一律返回 null，调用方据此整条丢弃
export const NET_COORD_LIMIT = 30000000;

// 客户端网络边界的方块坐标/ID 校验（与服务器 safeInt 同口径；y 必须在区块高度内）
export function isNetBlockPos(x, y, z) {
  return Number.isInteger(x) && Number.isInteger(y) && Number.isInteger(z) &&
    Math.abs(x) <= NET_COORD_LIMIT && Math.abs(z) <= NET_COORD_LIMIT &&
    y >= 0 && y < 256;
}

// 方块 ID 只接受 Uint8Array 能容纳的整数（0 = 空气）
export function isValidNetBlockId(id) {
  return Number.isInteger(id) && id >= 0 && id <= 255;
}

export function parseServerMessage(raw) {
  let m;
  try { m = JSON.parse(raw); } catch { return null; }
  if (!m || typeof m !== 'object' || Array.isArray(m)) return null;
  if (typeof m.t !== 'string') return null;
  return m;
}
