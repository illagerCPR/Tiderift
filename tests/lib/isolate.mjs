// tests/lib/isolate.mjs -- 合并套件的段间隔离：还原测试对 globalThis 的改动
// 合并前的独立套件各自在一个进程里跑；合并后同一文件内多段共进程，
// 某段安装的 document / window / localStorage / location 等桩若泄漏会污染后续段。
export async function isolated(fn) {
  const saved = new Map();
  for (const key of Reflect.ownKeys(globalThis)) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  }
  try {
    return await fn();
  } finally {
    for (const key of Reflect.ownKeys(globalThis)) {
      if (!saved.has(key)) {
        try { delete globalThis[key]; } catch {}
        continue;
      }
      const before = saved.get(key);
      const now = Object.getOwnPropertyDescriptor(globalThis, key);
      if (!now || now.value !== before.value || now.get !== before.get || now.set !== before.set) {
        try { Object.defineProperty(globalThis, key, before); } catch {}
      }
    }
  }
}
