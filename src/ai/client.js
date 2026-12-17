export class ModelError extends Error {
  constructor(message, { code, status } = {}) {
    super(message);
    this.name = 'ModelError';
    this.code = code;
    this.status = status;
  }
}

/**
 * OpenAI 兼容的 /chat/completions 调用。
 * 配置只来自后端环境变量，用户消息里的 model / baseUrl 一律不参与。
 */
export function createModelClient(options) {
  const {
    baseUrl,
    apiKey,
    model,
    timeoutMs = 20_000,
    maxTokens = 300,
    temperature = 0.8,
    fetchImpl = fetch,
  } = options;

  async function complete(messages, overrides = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    let response;
    try {
      response = await fetchImpl(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages,
          max_tokens: overrides.maxTokens ?? maxTokens,
          temperature: overrides.temperature ?? temperature,
          stream: false,
        }),
        signal: controller.signal,
      });
    } catch (error) {
      if (error?.name === 'AbortError') {
        throw new ModelError(`模型调用超时（${timeoutMs}ms）`, { code: 'TIMEOUT' });
      }
      throw new ModelError('模型调用网络失败', { code: 'NETWORK' });
    } finally {
      clearTimeout(timer);
    }

    const raw = await response.text();
    if (!response.ok) {
      const detail = raw.replace(/\s+/g, ' ').slice(0, 160);
      throw new ModelError(
        `模型调用失败（HTTP ${response.status}）${detail ? `：${detail}` : ''}`,
        {
          status: response.status,
        },
      );
    }

    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      throw new ModelError('模型返回了非 JSON 内容');
    }

    const content = data.choices?.[0]?.message?.content ?? '';
    if (!String(content).trim()) {
      throw new ModelError('模型返回空内容', { code: 'EMPTY' });
    }

    return { content: String(content).trim(), usage: data.usage ?? null };
  }

  return { complete };
}
