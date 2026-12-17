import { loadConfig, ConfigError } from '../src/config.js';

async function main() {
  let config;
  try {
    config = loadConfig();
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error(`配置检查未通过：\n${error.report()}`);
      process.exitCode = 1;
      return;
    }
    throw error;
  }

  const { baseUrl, apiKey, name, timeoutMs, maxTokens } = config.model;
  const url = `${baseUrl}/chat/completions`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: name,
        messages: [{ role: 'user', content: '只回复两个字：收到' }],
        max_tokens: Math.min(maxTokens, 32),
        stream: false,
      }),
      signal: controller.signal,
    });

    const text = await response.text();
    if (!response.ok) {
      console.error(`FAIL HTTP ${response.status}：${text.slice(0, 300)}`);
      if (response.status === 404) {
        console.error('     处理建议：检查 MODEL_BASE_URL 与 MODEL_NAME 是否与控制台一致');
      } else if (response.status === 401) {
        console.error('     处理建议：MODEL_API_KEY 无效或已过期');
      }
      process.exitCode = 1;
      return;
    }

    const data = JSON.parse(text);
    const reply = data.choices?.[0]?.message?.content ?? '';
    const choice = data.choices?.[0] ?? {};
    if (reply) {
      console.log(`OK  模型 ${name} 可用，返回：${reply.slice(0, 50)}`);
      return;
    }
    // 能连通但正文为空：多半是被 max_tokens 截断，或消息放在了别的字段里
    console.log(`WARN 模型 ${name} 连通，但正文为空（finish_reason=${choice.finish_reason}）`);
    console.log(`     message 字段：${Object.keys(choice.message ?? {}).join(', ') || '(无)'}`);
    console.log('     处理建议：把 MODEL_MAX_TOKENS 调大（如 300）后再试');
  } catch (error) {
    if (error.name === 'AbortError') {
      console.error(`FAIL 请求超时（${timeoutMs}ms），检查网络或调大 MODEL_TIMEOUT_MS`);
    } else {
      console.error(`FAIL 请求失败：${error.message}`);
    }
    process.exitCode = 1;
  } finally {
    clearTimeout(timer);
  }
}

main();
