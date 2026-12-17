import test from 'node:test';
import assert from 'node:assert/strict';
import { INTENTS, normalizeMessage, summarizeMessage } from '../src/qq/events.js';

test('intents 位值', () => {
  assert.equal(INTENTS.GROUP_AND_C2C_EVENT, 33_554_432);
  assert.equal(INTENTS.PUBLIC_GUILD_MESSAGES, 1_073_741_824);
});

test('私聊消息归一化', () => {
  const message = normalizeMessage('C2C_MESSAGE_CREATE', {
    id: 'MSG-1',
    content: '  你好  ',
    timestamp: '2026-07-21T10:00:00+08:00',
    author: { id: 'U1', user_openid: 'OPENID-U1', bot: false },
  });

  assert.equal(message.scene, 'c2c');
  assert.equal(message.sessionKey, 'c2c:OPENID-U1');
  assert.equal(message.userId, 'OPENID-U1');
  assert.equal(message.messageId, 'MSG-1');
  assert.equal(message.text, '你好');
  assert.equal(message.groupId, '');
});

test('群消息归一化，会话键按群而不是按人', () => {
  const message = normalizeMessage('GROUP_AT_MESSAGE_CREATE', {
    id: 'MSG-2',
    content: '在吗',
    group_openid: 'GROUP-OPENID',
    author: { id: 'M1', member_openid: 'MEMBER-OPENID', bot: false },
  });

  assert.equal(message.scene, 'group');
  assert.equal(message.sessionKey, 'group:GROUP-OPENID');
  assert.equal(message.userId, 'MEMBER-OPENID');
  assert.equal(message.groupId, 'GROUP-OPENID');
});

test('机器人消息、空消息、未知事件被忽略', () => {
  assert.equal(
    normalizeMessage('C2C_MESSAGE_CREATE', {
      id: 'M',
      content: 'hi',
      author: { user_openid: 'U', bot: true },
    }),
    null,
  );
  assert.equal(
    normalizeMessage('C2C_MESSAGE_CREATE', {
      id: 'M',
      content: '   ',
      author: { user_openid: 'U', bot: false },
    })?.text,
    '',
  );
  assert.equal(normalizeMessage('AT_MESSAGE_CREATE', { id: 'M' }), null);
  assert.equal(normalizeMessage('C2C_MESSAGE_CREATE', null), null);
});

test('超长文本被截断，摘要不含正文', () => {
  const message = normalizeMessage('C2C_MESSAGE_CREATE', {
    id: 'M',
    content: 'a'.repeat(2_500),
    author: { user_openid: 'U', bot: false },
  });
  assert.equal(message.text.length, 2_000);
  assert.equal(message.truncated, true);

  const summary = summarizeMessage(message);
  assert.equal(summary.textLen, 2_000);
  assert.equal(summary.text, undefined);
});
