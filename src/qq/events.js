/** 事件订阅位（intents） */
export const INTENTS = {
  GUILDS: 1 << 0,
  GROUP_AND_C2C_EVENT: 1 << 25,
  PUBLIC_GUILD_MESSAGES: 1 << 30,
};

/** 单个事件正文的处理上限，防止超长消息把上下文撑爆 */
const MAX_TEXT_LENGTH = 2_000;

export const MESSAGE_EVENTS = new Set(['C2C_MESSAGE_CREATE', 'GROUP_AT_MESSAGE_CREATE']);

/**
 * 把 QQ 事件归一化成内部统一结构。不认识的事件、机器人自己发的消息、
 * 没有文字内容的消息都返回 null。
 */
export function normalizeMessage(eventType, data) {
  if (!MESSAGE_EVENTS.has(eventType) || !data || typeof data !== 'object') return null;

  const author = data.author ?? {};
  // 机器人之间会互相触发，直接忽略
  if (author.bot === true) return null;

  const rawText = typeof data.content === 'string' ? data.content : '';
  const text = rawText.trim();
  const messageId = typeof data.id === 'string' ? data.id : '';
  if (!messageId) return null;

  const timestamp = typeof data.timestamp === 'string' ? data.timestamp : '';
  const truncated = text.length > MAX_TEXT_LENGTH;
  const normalizedText = truncated ? text.slice(0, MAX_TEXT_LENGTH) : text;

  if (eventType === 'C2C_MESSAGE_CREATE') {
    const userId = author.user_openid || author.id || '';
    if (!userId) return null;
    return {
      eventType,
      scene: 'c2c',
      sessionKey: `c2c:${userId}`,
      userId,
      groupId: '',
      channelId: '',
      messageId,
      text: normalizedText,
      truncated,
      timestamp,
    };
  }

  const groupId = typeof data.group_openid === 'string' ? data.group_openid : '';
  const memberId = author.member_openid || author.id || '';
  if (!groupId || !memberId) return null;
  return {
    eventType,
    scene: 'group',
    sessionKey: `group:${groupId}`,
    userId: memberId,
    groupId,
    channelId: '',
    messageId,
    text: normalizedText,
    truncated,
    timestamp,
  };
}

/** 只含长度与 ID 的日志摘要，不含消息正文 */
export function summarizeMessage(message) {
  return {
    eventType: message.eventType,
    scene: message.scene,
    sessionKey: message.sessionKey,
    textLen: message.text.length,
    truncated: message.truncated,
  };
}
