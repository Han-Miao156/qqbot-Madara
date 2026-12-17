/**
 * 白名单判定：默认拒绝。
 * - 私聊看 ALLOWED_USERS（user_openid）
 * - 群聊看 ALLOWED_GROUPS（group_openid）
 * - 频道第一版未启用
 */
export function checkAllowlist(config, message) {
  if (message.scene === 'c2c') {
    if (config.allow.users.includes(message.userId)) {
      return { allowed: true, reason: '私聊白名单命中' };
    }
    return {
      allowed: false,
      reason: '用户不在 ALLOWED_USERS',
      openid: message.userId,
    };
  }

  if (message.scene === 'group') {
    if (config.allow.groups.includes(message.groupId)) {
      return { allowed: true, reason: '群白名单命中' };
    }
    return {
      allowed: false,
      reason: '群不在 ALLOWED_GROUPS',
      openid: message.groupId,
    };
  }

  return { allowed: false, reason: `未支持的场景 ${message.scene}` };
}
