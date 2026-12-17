import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';

const DEFAULT_ENV_FILE = path.resolve(process.cwd(), '.env');
const LOG_LEVELS = ['debug', 'info', 'warn', 'error', 'silent'];

/**
 * 配置校验失败时抛出。只带变量名和原因，绝不携带变量值。
 */
export class ConfigError extends Error {
  constructor(missing, invalid) {
    super('配置检查未通过');
    this.name = 'ConfigError';
    this.missing = missing;
    this.invalid = invalid;
  }

  report() {
    const lines = [];
    if (this.missing.length > 0) {
      lines.push(`  缺少必填项：${this.missing.join(', ')}`);
    }
    if (this.invalid.length > 0) {
      lines.push(`  格式无效：${this.invalid.map(([key, why]) => `${key}（${why}）`).join(', ')}`);
    }
    return lines.join('\n');
  }
}

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

let envFileLoaded = false;

/**
 * 读取并校验环境变量。全部校验通过才返回冻结的配置对象。
 *
 * @param {{ env?: NodeJS.ProcessEnv, envFile?: string, loadEnvFile?: boolean }} [options]
 */
export function loadConfig(options = {}) {
  const { envFile = DEFAULT_ENV_FILE, loadEnvFile = true } = options;
  let { env = process.env } = options;

  if (loadEnvFile && !envFileLoaded) {
    envFileLoaded = true;
    // 没有 .env 也不报错：变量可能来自系统环境或容器注入
    dotenv.config({ path: envFile, quiet: true });
    env = process.env;
  }

  const missing = [];
  const invalid = [];

  const raw = (key) => {
    const value = env[key];
    return typeof value === 'string' ? value.trim() : '';
  };

  const required = (key) => {
    const value = raw(key);
    if (!value) missing.push(key);
    return value;
  };

  const readInt = (key, fallback, { min = 0, max = 2_147_483_647 } = {}) => {
    const value = raw(key);
    if (!value) return fallback;
    if (!/^\d+$/.test(value)) {
      invalid.push([key, '必须是整数']);
      return fallback;
    }
    const parsed = Number(value);
    if (parsed < min || parsed > max) {
      invalid.push([key, `必须在 ${min}~${max} 之间`]);
      return fallback;
    }
    return parsed;
  };

  const readFloat = (key, fallback, { min, max } = {}) => {
    const value = raw(key);
    if (!value) return fallback;
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) {
      invalid.push([key, '必须是数字']);
      return fallback;
    }
    if ((min !== undefined && parsed < min) || (max !== undefined && parsed > max)) {
      invalid.push([key, `必须在 ${min}~${max} 之间`]);
      return fallback;
    }
    return parsed;
  };

  const readBool = (key, fallback) => {
    const value = raw(key).toLowerCase();
    if (!value) return fallback;
    if (['1', 'true', 'yes', 'on'].includes(value)) return true;
    if (['0', 'false', 'no', 'off'].includes(value)) return false;
    invalid.push([key, '必须是 true / false']);
    return fallback;
  };

  const readEnum = (key, fallback, allowed) => {
    const value = raw(key).toLowerCase();
    if (!value) return fallback;
    if (!allowed.includes(value)) {
      invalid.push([key, `必须是 ${allowed.join(' / ')}`]);
      return fallback;
    }
    return value;
  };

  const readList = (key) => {
    const value = raw(key);
    if (!value) return [];
    const items = value
      .split(/[,\s]+/)
      .map((item) => item.trim().replace(/^["']|["']$/g, ''))
      .filter(Boolean);
    return [...new Set(items)];
  };

  const appId = required('QQ_APP_ID');
  const appSecret = required('QQ_APP_SECRET');
  const modelApiKey = required('MODEL_API_KEY');
  const modelBaseUrlRaw = required('MODEL_BASE_URL');
  const modelName = required('MODEL_NAME');

  let baseUrl = '';
  if (modelBaseUrlRaw) {
    try {
      const url = new URL(modelBaseUrlRaw);
      if (!['http:', 'https:'].includes(url.protocol)) throw new Error('protocol');
      baseUrl = `${url.origin}${url.pathname}`.replace(/\/+$/, '');
    } catch {
      invalid.push(['MODEL_BASE_URL', '必须是 http(s) 地址']);
    }
  }

  const dbPathRaw = raw('DB_PATH') || './data/bot.db';

  const config = {
    qq: {
      appId,
      appSecret,
      sandbox: readBool('QQ_SANDBOX', false),
    },
    model: {
      apiKey: modelApiKey,
      baseUrl,
      name: modelName,
      timeoutMs: readInt('MODEL_TIMEOUT_MS', 20_000, { min: 1_000, max: 120_000 }),
      maxTokens: readInt('MODEL_MAX_TOKENS', 300, { min: 16, max: 4_096 }),
      temperature: readFloat('MODEL_TEMPERATURE', 0.8, { min: 0, max: 2 }),
    },
    server: {
      port: readInt('PORT', 3000, { min: 1, max: 65_535 }),
      botEnabled: readBool('BOT_ENABLED', true),
      dbPath: path.resolve(process.cwd(), dbPathRaw),
      logLevel: readEnum('LOG_LEVEL', 'info', LOG_LEVELS),
    },
    limits: {
      historyLimit: readInt('HISTORY_LIMIT', 12, { min: 0, max: 200 }),
      replyMaxChars: readInt('REPLY_MAX_CHARS', 500, { min: 20, max: 4_000 }),
      rateLimitWindowMs: readInt('RATE_LIMIT_WINDOW_MS', 10_000, { min: 1_000, max: 3_600_000 }),
      rateLimitMax: readInt('RATE_LIMIT_MAX', 3, { min: 1, max: 100 }),
    },
    knowledge: {
      dir: path.resolve(process.cwd(), raw('KNOWLEDGE_DIR') || './data/knowledge'),
      topK: readInt('KNOWLEDGE_TOP_K', 3, { min: 0, max: 10 }),
    },
    safety: {
      enabled: readBool('SAFETY_ENABLED', true),
    },
    workbench: {
      enabled: readBool('WORKBENCH_ENABLED', true),
      token: raw('WORKBENCH_TOKEN'),
    },
    allow: {
      users: readList('ALLOWED_USERS'),
      groups: readList('ALLOWED_GROUPS'),
      channels: readList('ALLOWED_CHANNELS'),
      admins: readList('ADMIN_USERS'),
    },
  };

  if (missing.length > 0 || invalid.length > 0) {
    throw new ConfigError(missing, invalid);
  }

  return deepFreeze(config);
}

/**
 * 生成可安全写进日志的配置摘要：不含密钥，只含计数与主机名。
 */
export function describeConfig(config) {
  const { qq, model, server, limits, allow } = config;
  const modelHost = (() => {
    try {
      return new URL(model.baseUrl).host;
    } catch {
      return '(无效地址)';
    }
  })();

  return {
    appId: qq.appId,
    sandbox: qq.sandbox,
    model: `${model.name}@${modelHost}`,
    botEnabled: server.botEnabled,
    port: server.port,
    logLevel: server.logLevel,
    dbPath: server.dbPath,
    historyLimit: limits.historyLimit,
    replyMaxChars: limits.replyMaxChars,
    rateLimit: `${limits.rateLimitMax} 次 / ${limits.rateLimitWindowMs}ms`,
    allow: {
      users: allow.users.length,
      groups: allow.groups.length,
      channels: allow.channels.length,
      admins: allow.admins.length,
    },
  };
}

export function envFileExists(envFile = DEFAULT_ENV_FILE) {
  return fs.existsSync(envFile);
}
