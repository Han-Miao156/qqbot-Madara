import { EventEmitter } from 'node:events';

const OP = {
  DISPATCH: 0,
  HEARTBEAT: 1,
  IDENTIFY: 2,
  RESUME: 6,
  RECONNECT: 7,
  INVALID_SESSION: 9,
  HELLO: 10,
  HEARTBEAT_ACK: 11,
};

const WS_OPEN = 1;
const MAX_BACKOFF_MS = 60_000;

/** 这些关闭码重试也没用，直接停下并提示人工处理 */
const FATAL_CODES = new Map([
  [4001, '无效的 opcode'],
  [4002, '无效的 payload'],
  [4010, '无效的 shard'],
  [4011, '需要处理的频道过多，请分片'],
  [4012, '无效的 version'],
  [4013, '无效的 intents'],
  [4014, 'intents 无权限（去开放平台申请事件订阅权限）'],
  [4914, '机器人已下架，只能连沙箱（把 QQ_SANDBOX 设为 true）'],
  [4915, '机器人已封禁'],
]);

/** 这类关闭码说明会话本身坏了，必须清掉 session 重新 identify */
const RESET_SESSION_CODES = new Set([4006, 4007]);

export class GatewayError extends Error {
  constructor(message, { status } = {}) {
    super(message);
    this.name = 'GatewayError';
    this.status = status;
  }
}

function restBase(sandbox) {
  return sandbox ? 'https://sandbox.api.sgroup.qq.com' : 'https://api.bot.qq.com';
}

/**
 * QQ 官方 WebSocket 网关客户端：Hello → Identify/Resume → 心跳 → 自动重连。
 * 只做传输与协议，不解析业务消息。
 */
export function createGateway(options) {
  const {
    tokenProvider,
    intents,
    log,
    WebSocketImpl = WebSocket,
    fetchImpl = fetch,
    sandbox = false,
    autoReconnect = true,
  } = options;

  const base = restBase(sandbox);
  const events = new EventEmitter();

  let socket = null;
  let heartbeatTimer = null;
  let reconnectTimer = null;
  let heartbeatInterval = 45_000;
  let seq = null;
  let sessionId = '';
  let gotAck = true;
  let stopped = false;
  let attempts = 0;

  function clearHeartbeat() {
    if (heartbeatTimer) clearTimeout(heartbeatTimer);
    heartbeatTimer = null;
  }

  function send(payload) {
    if (!socket || socket.readyState !== WS_OPEN) {
      log.debug('WS 未就绪，丢弃待发数据', { op: payload.op });
      return;
    }
    try {
      socket.send(JSON.stringify(payload));
    } catch (error) {
      log.errorOf(error, { phase: 'send', op: payload.op });
    }
  }

  async function resolveGatewayUrl() {
    const token = await tokenProvider.getAccessToken();
    let response;
    try {
      response = await fetchImpl(`${base}/gateway/bot`, {
        headers: { Authorization: `QQBot ${token}` },
      });
    } catch {
      throw new GatewayError('获取 WebSocket 网关地址失败（网络错误）');
    }
    const data = await response.json().catch(() => ({}));
    if (!data.url) {
      throw new GatewayError(`获取 WebSocket 网关地址失败（HTTP ${response.status}）`, {
        status: response.status,
      });
    }
    log.info('已获取网关地址', { url: data.url, shards: data.shards });
    return data.url;
  }

  async function authenticate() {
    const token = await tokenProvider.getAccessToken();
    if (sessionId && seq !== null) {
      send({ op: OP.RESUME, d: { token: `QQBot ${token}`, session_id: sessionId, seq } });
      log.info('发送 RESUME', { seq });
      return;
    }
    send({
      op: OP.IDENTIFY,
      d: {
        token: `QQBot ${token}`,
        intents,
        shard: [0, 1],
        properties: { $os: process.platform, $browser: 'qq-bot', $device: 'qq-bot' },
      },
    });
    log.info('发送 IDENTIFY', { intents });
  }

  function startHeartbeat() {
    clearHeartbeat();
    gotAck = true;
    const tick = () => {
      if (stopped) return;
      if (!gotAck) {
        log.warn('上一个心跳没有收到 ACK，连接可能已经失效');
      }
      gotAck = false;
      send({ op: OP.HEARTBEAT, d: seq });
      heartbeatTimer = setTimeout(tick, heartbeatInterval);
    };
    tick();
  }

  function scheduleReconnect(reason) {
    if (stopped || !autoReconnect) return;
    attempts += 1;
    const delay =
      Math.min(MAX_BACKOFF_MS, 1_000 * 2 ** (attempts - 1)) + Math.floor(Math.random() * 400);
    log.warn('准备重连', { attempt: attempts, delayMs: delay, reason });
    reconnectTimer = setTimeout(() => {
      connect().catch((error) => {
        log.errorOf(error, { phase: 'reconnect' });
        scheduleReconnect('connect failed');
      });
    }, delay);
  }

  function onClose(code) {
    clearHeartbeat();
    socket = null;
    events.emit('close', { code });

    if (stopped) return;

    if (FATAL_CODES.has(code)) {
      const reason = FATAL_CODES.get(code);
      log.error('连接被永久关闭，不再重试', { code, reason });
      stopped = true;
      events.emit('fatal', { code, reason });
      return;
    }

    if (RESET_SESSION_CODES.has(code)) {
      log.warn('会话不可恢复，将重新 identify', { code });
      sessionId = '';
      seq = null;
    }

    scheduleReconnect(`close ${code}`);
  }

  async function handleMessage(event) {
    const raw = typeof event.data === 'string' ? event.data : await event.data?.text?.();
    if (!raw) return;

    let payload;
    try {
      payload = JSON.parse(raw);
    } catch {
      log.warn('WS 收到非 JSON 数据，已忽略');
      return;
    }

    switch (payload.op) {
      case OP.HELLO:
        heartbeatInterval = Number(payload.d?.heartbeat_interval) || 45_000;
        log.info('WS Hello', { heartbeatInterval });
        await authenticate();
        return;
      case OP.HEARTBEAT_ACK:
        gotAck = true;
        return;
      case OP.RECONNECT:
        log.warn('服务端要求重连');
        socket?.close(4900);
        return;
      case OP.INVALID_SESSION:
        log.warn('会话失效，将重新 identify');
        sessionId = '';
        seq = null;
        socket?.close(4009);
        return;
      case OP.DISPATCH: {
        if (typeof payload.s === 'number') seq = payload.s;
        const type = payload.t;
        if (!type) return;
        if (type === 'READY') {
          sessionId = payload.d?.session_id ?? '';
          attempts = 0;
          log.info('鉴权通过 READY', {
            sessionId: sessionId.slice(0, 8),
            shard: payload.d?.shard,
          });
          startHeartbeat();
        } else if (type === 'RESUMED') {
          attempts = 0;
          log.info('会话已恢复 RESUMED');
          startHeartbeat();
        }
        events.emit('event', { type, data: payload.d, id: payload.id, seq });
        return;
      }
      default:
        log.debug('WS 未知 opcode', { op: payload.op });
    }
  }

  async function connect() {
    const url = await resolveGatewayUrl();
    if (stopped) return;

    const ws = new WebSocketImpl(url);
    socket = ws;

    ws.addEventListener('open', () => {
      log.info('WS 已连接', { url });
    });
    ws.addEventListener('message', (event) => {
      handleMessage(event).catch((error) => log.errorOf(error, { phase: 'message' }));
    });
    ws.addEventListener('close', (event) => {
      onClose(event?.code ?? 1006);
    });
    ws.addEventListener('error', () => {
      log.warn('WS 连接错误');
    });
  }

  return {
    on(eventName, listener) {
      events.on(eventName, listener);
      return this;
    },
    async start() {
      stopped = false;
      await connect();
    },
    stop() {
      stopped = true;
      clearHeartbeat();
      if (reconnectTimer) clearTimeout(reconnectTimer);
      reconnectTimer = null;
      const ws = socket;
      socket = null;
      if (ws) {
        try {
          ws.close(1000, 'shutdown');
        } catch {
          // 关闭失败无需处理
        }
      }
    },
    get state() {
      return { sessionId, seq, heartbeatInterval, attempts, connected: socket !== null };
    },
  };
}
