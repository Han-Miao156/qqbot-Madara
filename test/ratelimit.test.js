import test from 'node:test';
import assert from 'node:assert/strict';
import { createRateLimiter } from '../src/middleware/ratelimit.js';

test('窗口内超过次数被拒，并给出等待时间', () => {
  let clock = 1_000;
  const limiter = createRateLimiter({ windowMs: 10_000, max: 3, now: () => clock });

  assert.equal(limiter.check('k').allowed, true);
  assert.equal(limiter.check('k').allowed, true);
  assert.equal(limiter.check('k').allowed, true);

  const blocked = limiter.check('k');
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterMs > 0 && blocked.retryAfterMs <= 10_000);

  clock += 10_001;
  assert.equal(limiter.check('k').allowed, true);
});

test('不同 key 互不影响', () => {
  const limiter = createRateLimiter({ windowMs: 10_000, max: 1 });
  assert.equal(limiter.check('a').allowed, true);
  assert.equal(limiter.check('a').allowed, false);
  assert.equal(limiter.check('b').allowed, true);
});

test('reset 后重新计数', () => {
  const limiter = createRateLimiter({ windowMs: 10_000, max: 1 });
  limiter.check('k');
  assert.equal(limiter.check('k').allowed, false);
  limiter.reset('k');
  assert.equal(limiter.check('k').allowed, true);
});
