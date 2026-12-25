// ws-track.mjs -- 合并套件的 WebSocket 追踪：段末关闭本段打开的全部连接
// 旧模型每个 test-*.mjs 一个进程，退出即断开连接；合并到一个进程后，段与段之间必须显式收口，
// 否则上段遗留的在线玩家/房间成员会串到下一段（房间人数、空房回收、统计断言都会受影响）。
// 派发前把套件代码里的 `ws` 导入重定向到本模块（WebSocket 子类 + 默认导出同 ws）。
import { WebSocket as BaseWebSocket } from 'ws';

const opened = new Set();

export class WebSocket extends BaseWebSocket {
  constructor(...args) {
    super(...args);
    opened.add(this);
    this.once('close', () => opened.delete(this));
  }
}

export default WebSocket;

// 关闭本段打开的全部连接，并给服务器一点时间处理 close（离房/落盘/广播）
export async function closeTrackedSockets() {
  for (const ws of [...opened]) {
    try {
      if (ws.readyState === BaseWebSocket.OPEN || ws.readyState === BaseWebSocket.CONNECTING) ws.close();
    } catch { /* 已不可关闭 */ }
  }
  const deadline = Date.now() + 400;
  while (opened.size && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10));
  for (const ws of [...opened]) { try { ws.terminate(); } catch { /* 忽略 */ } }
  opened.clear();
  await new Promise((r) => setTimeout(r, 30)); // 等服务器把 close 处理完（下一段不串味）
}
