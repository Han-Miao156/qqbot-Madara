/**
 * 滑动窗口限流：同一会话在 windowMs 内最多 max 次。
 * 用内存即可，进程重启清零——第一版够用。
 */
export function createRateLimiter({ windowMs = 10_000, max = 3, now = Date.now } = {}) {
  const hits = new Map();
  const maxKeys = 500;

  function prune(ts) {
    if (hits.size <= maxKeys) return;
    for (const [key, list] of hits) {
      if (list.every((item) => ts - item >= windowMs)) hits.delete(key);
    }
  }

  return {
    check(key) {
      const ts = now();
      const list = (hits.get(key) ?? []).filter((item) => ts - item < windowMs);

      if (list.length >= max) {
        hits.set(key, list);
        return { allowed: false, retryAfterMs: Math.max(0, windowMs - (ts - list[0])) };
      }

      list.push(ts);
      hits.set(key, list);
      prune(ts);
      return { allowed: true, remaining: max - list.length };
    },

    reset(key) {
      hits.delete(key);
    },

    get size() {
      return hits.size;
    },
  };
}
