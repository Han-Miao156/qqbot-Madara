import test from 'node:test';
import assert from 'node:assert/strict';
import { checkAllowlist } from '../src/middleware/allowlist.js';

const config = {
  allow: {
    users: ['USER-OK'],
    groups: ['GROUP-OK'],
    channels: [],
    admins: [],
  },
};

test('私聊命中白名单才放行', () => {
  const allowed = checkAllowlist(config, { scene: 'c2c', userId: 'USER-OK' });
  assert.equal(allowed.allowed, true);

  const denied = checkAllowlist(config, { scene: 'c2c', userId: 'USER-NO' });
  assert.equal(denied.allowed, false);
  assert.equal(denied.openid, 'USER-NO');
});

test('群聊按群判定，同一个群里不同成员共用一条规则', () => {
  const allowed = checkAllowlist(config, { scene: 'group', groupId: 'GROUP-OK' });
  assert.equal(allowed.allowed, true);

  const denied = checkAllowlist(config, { scene: 'group', groupId: 'GROUP-NO' });
  assert.equal(denied.allowed, false);
  assert.equal(denied.openid, 'GROUP-NO');
});

test('未知场景默认拒绝', () => {
  const verdict = checkAllowlist(config, { scene: 'guild' });
  assert.equal(verdict.allowed, false);
  assert.match(verdict.reason, /未支持/);
});
