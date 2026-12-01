// NoticeQueue.js -- 提示横幅队列（纯模块：无 DOM、无计时器，node 可测）
// 同一帧可能同时解锁多个章节/成就，横幅必须排队逐个播放，不能互相覆盖。
// 帧率无关：由调用方按帧传入 dt（秒）；暂停时不推进（由 Game 决定是否调用）。
export const NOTICE_DURATION = 3.2;   // 每条停留秒数
export const NOTICE_FADE = 0.28;      // 首尾淡入淡出窗口（秒）

export function createNoticeQueue() {
  return { pending: [], current: null, elapsed: 0 };
}

// 入队（忽略空项；notice 形态 { kind, title, text, duration? }）
export function pushNotice(queue, notice) {
  if (!queue || !notice || !notice.title) return false;
  queue.pending.push(notice);
  return true;
}

export function noticeDuration(notice) {
  const d = notice && Number(notice.duration);
  return Number.isFinite(d) && d > 0 ? d : NOTICE_DURATION;
}

// 推进一帧：返回 { notice, elapsed, changed, finished }
//   changed=true 表示当前显示项换了（调用方需要重写 DOM/重放滑入动画）
//   finished=true 表示队列已空且没有在显示的项（调用方隐藏横幅）
export function stepNoticeQueue(queue, dt) {
  if (!queue) return { notice: null, elapsed: 0, changed: false, finished: true };
  const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
  const advance = (fromEmpty) => {
    queue.current = queue.pending.length ? queue.pending.shift() : null;
    queue.elapsed = fromEmpty ? 0 : -step; // 新项本帧不消耗时间
    if (!queue.current) return { notice: null, elapsed: 0, changed: true, finished: true };
    return { notice: queue.current, elapsed: 0, changed: true, finished: false };
  };
  if (!queue.current) {
    if (!queue.pending.length) return { notice: null, elapsed: 0, changed: false, finished: true };
    return advance(true);
  }
  queue.elapsed += step;
  if (queue.elapsed >= noticeDuration(queue.current)) return advance(false);
  return { notice: queue.current, elapsed: queue.elapsed, changed: false, finished: false };
}

// 是否处于淡入/淡出窗口（UI 用来决定透明度）
export function noticeOpacity(elapsed, duration) {
  const d = noticeDuration({ duration });
  const t = Math.max(0, Math.min(d, Number(elapsed) || 0));
  if (t < NOTICE_FADE) return t / NOTICE_FADE;
  const outStart = d - NOTICE_FADE;
  if (t > outStart) return Math.max(0, (d - t) / NOTICE_FADE);
  return 1;
}
