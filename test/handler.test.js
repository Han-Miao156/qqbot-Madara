import test from 'node:test';
import assert from 'node:assert/strict';
import { createMessageHandler } from '../src/handlers/message.js';
import { createLogger } from '../src/logger.js';

const silentLog = createLogger({ level: 'silent' });

function makeHandler({ users = [], groups = [], sent = [] } = {}) {
  const sender = {
    async sendText(message, content) {
      sent.push({ message, content });
      return { ok: true };
    },
  };
  const model = {
    async complete() {
      return { content: '模型回复', usage: null };
    },
  };
  const config = { allow: { users, groups, channels: [], admins: [] } };
  return {
    handler: createMessageHandler({
      config,
      log: silentLog,
      sender,
      model,
      systemPrompt: 'SYS',
    }),
    sent,
  };
}

const message = (overrides = {}) => ({
  eventType: 'C2C_MESSAGE_CREATE',
  scene: 'c2c',
  sessionKey: 'c2c:U1',
  userId: 'U1',
  groupId: '',
  messageId: 'MSG-1',
  text: '在吗',
  timestamp: new Date().toISOString(),
  ...overrides,
});

test('白名单内走模型回复', async () => {
  const { handler, sent } = makeHandler({ users: ['U1'] });
  const result = await handler(message());
  assert.deepEqual(result, { replied: true });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].content, '模型回复');
});

test('模型报错时回兜底话术，不静默', async () => {
  const sender = {
    async sendText(message, content) {
      this.sent = content;
      return { ok: true };
    },
  };
  const model = {
    async complete() {
      throw new Error('HTTP 500');
    },
  };
  const config = { allow: { users: ['U1'], groups: [], channels: [], admins: [] } };
  const handler = createMessageHandler({
    config,
    log: silentLog,
    sender,
    model,
    systemPrompt: 'SYS',
  });
  const result = await handler(message());
  assert.equal(result.replied, true);
  assert.match(sender.sent, /等会儿再试/);
});

test('私聊未授权时把 openid 回给本人，方便自助加白名单', async () => {
  const { handler, sent } = makeHandler({ users: [] });
  const result = await handler(message({ userId: 'U-UNKNOWN' }));
  assert.equal(result.denied, true);
  assert.equal(sent.length, 1);
  assert.match(sent[0].content, /白名单/);
  assert.match(sent[0].content, /U-UNKNOWN/);
});

test('群聊未授权时保持静默，不在群里刷屏', async () => {
  const { handler, sent } = makeHandler({ groups: [] });
  const result = await handler(
    message({ scene: 'group', sessionKey: 'group:G1', userId: 'U1', groupId: 'G1' }),
  );
  assert.equal(result.denied, true);
  assert.equal(sent.length, 0);
});

test('超过被动回复窗口的消息直接跳过', async () => {
  const { handler, sent } = makeHandler({ users: ['U1'] });
  const old = new Date(Date.now() - 56 * 60 * 1000).toISOString();
  const result = await handler(message({ timestamp: old }));
  assert.equal(result.stale, true);
  assert.equal(sent.length, 0);
});

test('发送失败不会抛出，只记录', async () => {
  const sender = {
    async sendText() {
      throw new Error('code=40034128 被动回复已超时');
    },
  };
  const model = {
    async complete() {
      return { content: '回复', usage: null };
    },
  };
  const config = { allow: { users: ['U1'], groups: [], channels: [], admins: [] } };
  const handler = createMessageHandler({
    config,
    log: silentLog,
    sender,
    model,
    systemPrompt: 'SYS',
  });
  const result = await handler(message());
  assert.equal(result.replied, false);
  assert.match(result.error, /40034128/);
});

test('历史会带进模型请求', async () => {
  const sender = {
    async sendText() {
      return { ok: true };
    },
  };
  const seen = [];
  const model = {
    async complete(messages) {
      seen.push(...messages);
      return { content: '接着聊', usage: null };
    },
  };
  const history = {
    has: () => false,
    recent: () => [
      { role: 'user', content: '我昨天说喜欢猫' },
      { role: 'assistant', content: '记着了' },
    ],
    appendUser() {},
    appendAssistant() {},
  };
  const config = {
    allow: { users: ['U1'], groups: [], channels: [], admins: [] },
    limits: { historyLimit: 12 },
  };
  const handler = createMessageHandler({
    config,
    log: silentLog,
    sender,
    model,
    history,
    systemPrompt: 'SYS',
  });

  await handler(message());
  const roles = seen.map((item) => item.role);
  assert.deepEqual(roles, ['system', 'user', 'assistant', 'user']);
  assert.equal(seen[1].content, '我昨天说喜欢猫');
  assert.equal(seen.at(-1).content, '在吗');
});

test('同一条消息重复推送只处理一次', async () => {
  const sender = {
    async sendText() {
      this.count = (this.count ?? 0) + 1;
      return { ok: true };
    },
  };
  const model = {
    async complete() {
      return { content: '回复', usage: null };
    },
  };
  const config = {
    allow: { users: ['U1'], groups: [], channels: [], admins: [] },
    limits: { historyLimit: 12 },
  };
  const history = {
    has: () => true,
    recent: () => [],
    appendUser() {},
    appendAssistant() {},
  };
  const handler = createMessageHandler({
    config,
    log: silentLog,
    sender,
    model,
    history,
    systemPrompt: 'SYS',
  });

  const result = await handler(message());
  assert.equal(result.duplicate, true);
  assert.equal(sender.count, undefined);
});

test('总开关关闭时不调模型，只回休息提示', async () => {
  const sent = [];
  const sender = {
    async sendText(m, content) {
      sent.push(content);
      return { ok: true };
    },
  };
  let modelCalls = 0;
  const model = {
    async complete() {
      modelCalls += 1;
      return { content: '不该出现', usage: null };
    },
  };
  const config = {
    allow: { users: ['U1'], groups: [], channels: [], admins: [] },
    limits: { historyLimit: 12, rateLimitWindowMs: 10_000, rateLimitMax: 3 },
    server: { botEnabled: false },
  };
  const handler = createMessageHandler({
    config,
    log: silentLog,
    sender,
    model,
    systemPrompt: 'SYS',
  });

  const result = await handler(message());
  assert.equal(result.disabled, true);
  assert.equal(modelCalls, 0);
  assert.match(sent[0], /休息/);
});

test('触发限流时不再调模型', async () => {
  const sent = [];
  const sender = {
    async sendText(m, content) {
      sent.push(content);
      return { ok: true };
    },
  };
  let modelCalls = 0;
  const model = {
    async complete() {
      modelCalls += 1;
      return { content: '回复', usage: null };
    },
  };
  const limiter = { check: () => ({ allowed: false, retryAfterMs: 4_000 }) };
  const config = {
    allow: { users: ['U1'], groups: [], channels: [], admins: [] },
    limits: { historyLimit: 12 },
  };
  const handler = createMessageHandler({
    config,
    log: silentLog,
    sender,
    model,
    systemPrompt: 'SYS',
    limiter,
  });

  const result = await handler(message());
  assert.equal(result.rateLimited, true);
  assert.equal(modelCalls, 0);
  assert.match(sent[0], /4 秒/);
});

test('群聊限流时静默，不在群里刷提示', async () => {
  const sent = [];
  const sender = {
    async sendText(m, content) {
      sent.push(content);
      return { ok: true };
    },
  };
  const model = {
    async complete() {
      return { content: '回复', usage: null };
    },
  };
  const limiter = { check: () => ({ allowed: false, retryAfterMs: 3_000 }) };
  const config = {
    allow: { users: [], groups: ['G1'], channels: [], admins: [] },
    limits: { historyLimit: 12 },
  };
  const handler = createMessageHandler({
    config,
    log: silentLog,
    sender,
    model,
    systemPrompt: 'SYS',
    limiter,
  });

  const result = await handler(message({ scene: 'group', sessionKey: 'group:G1', groupId: 'G1' }));
  assert.equal(result.rateLimited, true);
  assert.equal(sent.length, 0);
});
