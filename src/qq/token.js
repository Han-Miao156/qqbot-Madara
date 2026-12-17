const DEFAULT_BASE_URL = 'https://api.bot.qq.com';
const REFRESH_MARGIN_MS = 60_000;

export class TokenError extends Error {
  constructor(message, { code, status } = {}) {
    super(message);
    this.name = 'TokenError';
    this.code = code;
    this.status = status;
  }
}

/**
 * access_token 获取与缓存。
 * - 有效期 7200 秒，提前 60 秒刷新
 * - 并发调用只发一次请求
 * - 报错信息只带 code / HTTP 状态，不带 secret
 */
export function createTokenProvider(options) {
  const {
    appId,
    appSecret,
    log,
    fetchImpl = fetch,
    baseUrl = DEFAULT_BASE_URL,
    now = Date.now,
  } = options;

  let accessToken = '';
  let expiresAt = 0;
  let inflight = null;

  async function requestToken() {
    let response;
    try {
      response = await fetchImpl(`${baseUrl}/app/getAppAccessToken`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ appId, clientSecret: appSecret }),
      });
    } catch {
      throw new TokenError('获取 access_token 时网络请求失败（检查网络或代理）', {
        code: 'NETWORK',
      });
    }

    const text = await response.text();
    let payload;
    try {
      payload = JSON.parse(text);
    } catch {
      throw new TokenError(`获取 access_token 返回了非 JSON 内容（HTTP ${response.status}）`, {
        status: response.status,
      });
    }

    // 业务错误即使 HTTP 200 也可能出现在 code 里
    if (payload.code !== undefined && Number(payload.code) !== 0) {
      const message = payload.message ? `：${payload.message}` : '';
      throw new TokenError(`获取 access_token 失败（code=${payload.code}）${message}`, {
        code: payload.code,
        status: response.status,
      });
    }

    if (!payload.access_token) {
      throw new TokenError('获取 access_token 的响应缺少 access_token 字段', {
        status: response.status,
      });
    }

    const ttlMs = Number(payload.expires_in) * 1000;
    if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
      throw new TokenError('获取 access_token 的响应中 expires_in 无效');
    }

    accessToken = payload.access_token;
    expiresAt = now() + ttlMs;
    log?.info('access_token 已获取', { expiresInSec: Math.round(ttlMs / 1000) });
    return accessToken;
  }

  return {
    async getAccessToken() {
      if (accessToken && now() < expiresAt - REFRESH_MARGIN_MS) {
        return accessToken;
      }
      if (!inflight) {
        inflight = requestToken().finally(() => {
          inflight = null;
        });
      }
      return inflight;
    },
    invalidate() {
      accessToken = '';
      expiresAt = 0;
    },
    get expiresAt() {
      return expiresAt;
    },
  };
}
