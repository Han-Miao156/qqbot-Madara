import fs from 'node:fs';
import path from 'node:path';

/**
 * 运行时可调项。只存"覆盖值"，没写的项继续用 .env 里的默认值。
 * 这样工作台改完即时生效，.env 仍是唯一真相来源（不会被页面写坏）。
 */
const FIELDS = {
  botEnabled: { type: 'boolean' },
  replyMaxChars: { type: 'int', min: 20, max: 4_000 },
  historyLimit: { type: 'int', min: 0, max: 200 },
  rateLimitMax: { type: 'int', min: 1, max: 100 },
  rateLimitWindowMs: { type: 'int', min: 1_000, max: 3_600_000 },
  knowledgeTopK: { type: 'int', min: 0, max: 10 },
  safetyEnabled: { type: 'boolean' },
  temperature: { type: 'number', min: 0, max: 2 },
  maxTokens: { type: 'int', min: 16, max: 4_096 },
  allow: { type: 'allow' },
};

export class SettingsError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SettingsError';
  }
}

function parseValue(key, raw, spec) {
  if (spec.type === 'boolean') {
    if (typeof raw !== 'boolean') throw new SettingsError(`${key} 必须是 true / false`);
    return raw;
  }
  if (spec.type === 'int') {
    const value = Number(raw);
    if (!Number.isInteger(value)) throw new SettingsError(`${key} 必须是整数`);
    if (value < spec.min || value > spec.max) {
      throw new SettingsError(`${key} 必须在 ${spec.min}~${spec.max} 之间`);
    }
    return value;
  }
  if (spec.type === 'number') {
    const value = Number(raw);
    if (!Number.isFinite(value)) throw new SettingsError(`${key} 必须是数字`);
    if (value < spec.min || value > spec.max) {
      throw new SettingsError(`${key} 必须在 ${spec.min}~${spec.max} 之间`);
    }
    return value;
  }
  if (spec.type === 'allow') {
    if (!raw || typeof raw !== 'object') throw new SettingsError('allow 必须是对象');
    const out = {};
    for (const scope of ['users', 'groups']) {
      if (raw[scope] === undefined) continue;
      if (!Array.isArray(raw[scope]) || raw[scope].some((item) => typeof item !== 'string')) {
        throw new SettingsError(`allow.${scope} 必须是字符串数组`);
      }
      out[scope] = [...new Set(raw[scope].filter((item) => item.trim()))];
    }
    return out;
  }
  throw new SettingsError(`未知字段 ${key}`);
}

function normalize(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new SettingsError('请求体必须是对象');
  }
  const out = {};
  for (const [key, value] of Object.entries(patch)) {
    const spec = FIELDS[key];
    if (!spec) throw new SettingsError(`未知字段 ${key}`);
    out[key] = parseValue(key, value, spec);
  }
  return out;
}

/**
 * @param {{ path: string, defaults: object, log?: object }} options
 */
export function createSettingsStore({ path: filePath, defaults, log }) {
  let overrides = {};
  let stamp = '';

  function signature() {
    try {
      const stat = fs.statSync(filePath);
      return `${stat.mtimeMs}:${stat.size}`;
    } catch {
      return 'missing';
    }
  }

  function readFileSettings() {
    stamp = signature();
    if (stamp === 'missing') {
      overrides = {};
      return;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      overrides = normalize(parsed);
    } catch (error) {
      log?.warn('settings.json 读取失败，回退到 .env 默认值', { err: { message: error.message } });
      overrides = {};
    }
  }

  function merged() {
    const allow = {
      users: overrides.allow?.users ?? defaults.allow.users,
      groups: overrides.allow?.groups ?? defaults.allow.groups,
    };
    return {
      ...defaults,
      ...overrides,
      allow,
    };
  }

  readFileSettings();

  return {
    /** 当前生效值（文件被外部改动后会自动重读） */
    get() {
      if (signature() !== stamp) readFileSettings();
      return merged();
    },

    /** .env 里的原始默认值，页面用来展示"默认值/已修改" */
    get defaults() {
      return { ...defaults, allow: { ...defaults.allow } };
    },

    /** 只返回被覆盖过的字段 */
    get overrides() {
      if (signature() !== stamp) readFileSettings();
      return JSON.parse(JSON.stringify(overrides));
    },

    /** 合并写入并落盘，返回合并后的值 */
    save(patch) {
      if (signature() !== stamp) readFileSettings();
      const next = normalize({ ...overrides, ...patch });

      // 值和默认值相同的就不落盘，避免 settings.json 里堆一堆没意义的覆盖
      const pruned = {};
      for (const [key, value] of Object.entries(next)) {
        if (key === 'allow') {
          const keep = {};
          if (JSON.stringify(value.users) !== JSON.stringify(defaults.allow.users)) {
            keep.users = value.users;
          }
          if (JSON.stringify(value.groups) !== JSON.stringify(defaults.allow.groups)) {
            keep.groups = value.groups;
          }
          if (Object.keys(keep).length > 0) pruned.allow = keep;
          continue;
        }
        if (JSON.stringify(value) !== JSON.stringify(defaults[key])) pruned[key] = value;
      }
      const stored = Object.keys(pruned).length > 0 ? pruned : {};

      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const tmp = `${filePath}.tmp`;
      fs.writeFileSync(tmp, `${JSON.stringify(stored, null, 2)}\n`, 'utf8');
      fs.renameSync(tmp, filePath);
      overrides = stored;
      stamp = signature();
      log?.info('设置已更新', { keys: Object.keys(patch) });
      return merged();
    },

    reset() {
      fs.rmSync(filePath, { force: true });
      overrides = {};
      stamp = 'missing';
      return merged();
    },
  };
}
