const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };

// 键名命中即整值打码
const SENSITIVE_KEY = /(token|secret|api[-_]?key|authorization|password|cookie|credential)/i;
// 正文类字段只保留长度，避免用户隐私进日志
const CONTENT_KEY = /^(content|text|reply|prompt|question|answer)$/i;
// Authorization 头、超长 token / openid / msg_id 一律折叠
const TOKENISH = /\b(?:QQBot|Bot)\s+[A-Za-z0-9._-]{6,}|\b[A-Za-z0-9_-]{24,}\b/g;

const RAW = Symbol('raw');

/**
 * 显式声明"这个值原样输出"。只用于 openid 这类需要你复制进配置的标识，
 * 永远不要包 token / secret。
 */
export function unmask(value) {
  return { [RAW]: String(value) };
}

export function maskSecrets(value) {
  if (typeof value !== 'string') return value;
  return value.replace(TOKENISH, (match) => `${match.slice(0, 6)}…(${match.length})`);
}

/** 把 openid / msg_id 之类的长 ID 变成可对照但不可还原的短形式 */
export function shortId(value) {
  const text = String(value ?? '');
  if (text.length <= 8) return text;
  return `${text.slice(0, 6)}…(${text.length})`;
}

export function serializeError(error, { debug = false } = {}) {
  if (!(error instanceof Error)) {
    return { name: 'NonError', message: maskSecrets(String(error)) };
  }
  const out = {
    name: error.name,
    message: maskSecrets(error.message),
  };
  if (error.code !== undefined) out.code = error.code;
  if (error.status !== undefined) out.status = error.status;
  if (debug && error.stack) out.stack = maskSecrets(error.stack);
  return out;
}

function redact(value, depth = 0) {
  if (value && typeof value === 'object' && value[RAW] !== undefined) return value[RAW];
  if (value instanceof Error) return serializeError(value);
  if (value === null || typeof value !== 'object') {
    return typeof value === 'string' ? maskSecrets(value) : value;
  }
  if (depth >= 3) return '[深层对象已省略]';
  if (Array.isArray(value)) return value.map((item) => redact(item, depth + 1));

  const out = {};
  for (const [key, item] of Object.entries(value)) {
    if (SENSITIVE_KEY.test(key)) {
      out[key] = '***';
    } else if (CONTENT_KEY.test(key) && typeof item === 'string') {
      out[key] = `[${item.length} 字]`;
    } else {
      out[key] = redact(item, depth + 1);
    }
  }
  return out;
}

export function redactFields(fields) {
  return fields ? redact(fields) : {};
}

/**
 * 单行 JSON 日志。info/debug 走 stdout，warn/error 走 stderr。
 * 所有字段先过脱敏白名单，再序列化。
 */
export function createLogger({ level = 'info', bindings = {} } = {}) {
  const threshold = LEVELS[level] ?? LEVELS.info;
  const debug = level === 'debug';
  const base = redactFields(bindings);

  const emit = (lvl, msg, fields) => {
    if (LEVELS[lvl] < threshold) return;
    const record = {
      ...base,
      ...redactFields(fields),
      time: new Date().toISOString(),
      level: lvl,
      msg: maskSecrets(String(msg)),
    };
    let line;
    try {
      line = JSON.stringify(record);
    } catch {
      line = JSON.stringify({
        time: record.time,
        level: lvl,
        msg: record.msg,
        fields: '[无法序列化]',
      });
    }
    const stream = LEVELS[lvl] >= LEVELS.warn ? process.stderr : process.stdout;
    stream.write(`${line}\n`);
  };

  return {
    level,
    isEnabled: (lvl) => LEVELS[lvl] >= threshold,
    debug: (msg, fields) => emit('debug', msg, fields),
    info: (msg, fields) => emit('info', msg, fields),
    warn: (msg, fields) => emit('warn', msg, fields),
    error: (msg, fields) => emit('error', msg, fields),
    child: (extra) => createLogger({ level, bindings: { ...bindings, ...extra } }),
    errorOf: (error, fields) =>
      emit('error', error instanceof Error ? error.message : String(error), {
        ...fields,
        err: serializeError(error, { debug }),
      }),
  };
}
