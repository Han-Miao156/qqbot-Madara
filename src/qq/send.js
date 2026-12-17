const ERROR_HINTS = new Map([
  [40034128, '被动回复已超时或次数用尽（单聊 60 分钟 / 4 次，群 60 分钟 / 5 次）'],
  [40034005, '回复用的 msg_id 已过期'],
  [40034024, 'msg_id 无效或越权'],
  [40034101, '机器人不在该群，先把机器人加进群'],
  [40054002, '机器人被禁言'],
  [40054003, '机器人不是群成员'],
  [40054007, '消息长度超限，需要缩短回复'],
  [40054005, '相同 msg_id + msg_seq 重复发送'],
  [40054016, '机器人已下线'],
]);

export class SendError extends Error {
  constructor(message, { code, status } = {}) {
    super(message);
    this.name = 'SendError';
    this.code = code;
    this.status = status;
  }
}

/**
 * 被动回复：私聊 /v2/users/{openid}/messages，群聊 /v2/groups/{group_openid}/messages。
 * 必须带 msg_id，否则会变成主动消息（第一版明确不做）。
 */
export function createSender(options) {
  const { tokenProvider, log, fetchImpl = fetch, sandbox = false, maxChars = 500 } = options;
  const base = sandbox ? 'https://sandbox.api.sgroup.qq.com' : 'https://api.bot.qq.com';

  async function sendText(message, content, { msgSeq = 1, maxChars: overrideMax } = {}) {
    const text = String(content ?? '').trim();
    if (!text) return { ok: false, skipped: '内容为空' };

    const limit = overrideMax ?? maxChars;
    const clipped = text.length > limit ? `${text.slice(0, Math.max(1, limit - 1))}…` : text;

    const url =
      message.scene === 'c2c'
        ? `${base}/v2/users/${message.userId}/messages`
        : `${base}/v2/groups/${message.groupId}/messages`;

    const token = await tokenProvider.getAccessToken();
    const body = {
      content: clipped,
      msg_type: 0,
      msg_id: message.messageId,
      msg_seq: msgSeq,
    };

    let response;
    try {
      response = await fetchImpl(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `QQBot ${token}`,
        },
        body: JSON.stringify(body),
      });
    } catch {
      throw new SendError('发送消息时网络请求失败', { code: 'NETWORK' });
    }

    const raw = await response.text();
    const data = (() => {
      try {
        return raw ? JSON.parse(raw) : {};
      } catch {
        return {};
      }
    })();

    const businessError = data.code !== undefined && Number(data.code) !== 0 && !data.id;
    if (!response.ok || businessError) {
      const code = data.code ?? response.status;
      const hint = ERROR_HINTS.get(Number(code));
      const suffix = hint ? `：${hint}` : '';
      throw new SendError(`发送失败（code=${code}）${suffix}`, {
        code,
        status: response.status,
      });
    }

    log.info('消息已发送', {
      scene: message.scene,
      chars: clipped.length,
      msgId: data.id,
    });
    return { ok: true, id: data.id, chars: clipped.length };
  }

  return { sendText };
}
