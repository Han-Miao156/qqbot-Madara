/**
 * 会话历史：私聊 / 群聊各自的 sessionKey 互不可见。
 * 只存文本与角色，不存头像、昵称等额外信息。
 */
export function createHistory(db) {
  const insert = db.prepare(
    'INSERT OR IGNORE INTO messages (msg_id, session_key, role, content, created_at) VALUES (?, ?, ?, ?, ?)',
  );
  const selectRecent = db.prepare(
    'SELECT role, content FROM messages WHERE session_key = ? ORDER BY id DESC LIMIT ?',
  );
  const selectOne = db.prepare('SELECT 1 AS hit FROM messages WHERE msg_id = ? LIMIT 1');
  const countAll = db.prepare('SELECT COUNT(*) AS n FROM messages');

  return {
    /** 同一条 msg_id 可能被平台重复推送 */
    has: (msgId) => Boolean(msgId) && Boolean(selectOne.get(msgId)),

    /** 最近 N 条，按时间正序返回，可直接喂给模型 */
    recent(sessionKey, limit = 12) {
      if (!limit || limit <= 0) return [];
      return selectRecent
        .all(sessionKey, limit)
        .reverse()
        .map((row) => ({ role: row.role, content: row.content }));
    },

    appendUser({ msgId, sessionKey, content }) {
      insert.run(msgId ?? null, sessionKey, 'user', content, Date.now());
    },

    appendAssistant({ sessionKey, content }) {
      insert.run(null, sessionKey, 'assistant', content, Date.now());
    },

    get size() {
      return countAll.get().n;
    },
  };
}
