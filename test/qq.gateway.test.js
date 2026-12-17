import test from 'node:test';
import assert from 'node:assert/strict';
import { createGateway } from '../src/qq/gateway.js';
import { createLogger } from '../src/logger.js';

const silentLog = createLogger({ level: 'silent' });

class FakeSocket {
  static last = null;

  constructor(url) {
    this.url = url;
    this.readyState = 1;
    this.sent = [];
    this.listeners = new Map();
    this.closedWith = null;
    FakeSocket.last = this;
  }

  addEventListener(type, listener) {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  send(text) {
    this.sent.push(JSON.parse(text));
  }

  close(code) {
    this.closedWith = code;
    this.readyState = 3;
    this.emit('close', { code });
  }

  emit(type, event) {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }

  receive(payload) {
    this.emit('message', { data: JSON.stringify(payload) });
  }
}

const fakeFetch = async () => ({
  status: 200,
  json: async () => ({ url: 'wss://example.test/websocket', shards: 1 }),
});

const tokenProvider = { getAccessToken: async () => 'test-token' };

const flush = () => new Promise((resolve) => setTimeout(resolve, 5));

test('Hello 后按协议发送 IDENTIFY，READY 后开始心跳', async () => {
  const gateway = createGateway({
    tokenProvider,
    intents: 33_554_432,
    log: silentLog,
    WebSocketImpl: FakeSocket,
    fetchImpl: fakeFetch,
    autoReconnect: false,
  });

  await gateway.start();
  const socket = FakeSocket.last;
  assert.equal(socket.url, 'wss://example.test/websocket');

  socket.receive({ op: 10, d: { heartbeat_interval: 45_000 } });
  await flush();

  const identify = socket.sent.find((item) => item.op === 2);
  assert.ok(identify, '应发送 IDENTIFY');
  assert.equal(identify.d.token, 'QQBot test-token');
  assert.equal(identify.d.intents, 33_554_432);
  assert.deepEqual(identify.d.shard, [0, 1]);

  socket.receive({ op: 0, t: 'READY', s: 1, d: { session_id: 'sess-1', shard: [0, 0] } });
  await flush();

  const heartbeat = socket.sent.find((item) => item.op === 1);
  assert.ok(heartbeat, 'READY 后应立即发一次心跳');
  assert.equal(heartbeat.d, 1);

  gateway.stop();
  assert.equal(socket.closedWith, 1000);
});

test('READY 之后的事件被转发并带上 ID', async () => {
  const gateway = createGateway({
    tokenProvider,
    intents: 33_554_432,
    log: silentLog,
    WebSocketImpl: FakeSocket,
    fetchImpl: fakeFetch,
    autoReconnect: false,
  });

  const received = [];
  gateway.on('event', (payload) => received.push(payload));

  await gateway.start();
  const socket = FakeSocket.last;
  socket.receive({ op: 10, d: { heartbeat_interval: 45_000 } });
  await flush();
  socket.receive({
    id: 'EVENT-1',
    op: 0,
    s: 7,
    t: 'C2C_MESSAGE_CREATE',
    d: { id: 'MSG-1', content: '你好', author: { user_openid: 'U1' } },
  });
  await flush();

  assert.equal(received.length, 1);
  assert.equal(received[0].type, 'C2C_MESSAGE_CREATE');
  assert.equal(received[0].id, 'EVENT-1');
  assert.equal(received[0].data.content, '你好');

  gateway.stop();
});
