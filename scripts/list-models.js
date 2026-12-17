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

  const { baseUrl, apiKey } = config.model;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);

  try {
    const response = await fetch(`${baseUrl}/models`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: controller.signal,
    });
    const text = await response.text();
    if (!response.ok) {
      console.error(`FAIL HTTP ${response.status}：${text.slice(0, 200)}`);
      console.error('     说明：该服务可能不支持 GET /models，请到控制台复制模型 ID');
      process.exitCode = 1;
      return;
    }

    const data = JSON.parse(text);
    const ids = (data.data ?? []).map((item) => item.id).filter(Boolean);
    if (ids.length === 0) {
      console.error('FAIL 接口返回为空，请到控制台复制模型 ID');
      process.exitCode = 1;
      return;
    }

    console.log(`可用模型 ${ids.length} 个，把其中一个填进 MODEL_NAME：`);
    for (const id of ids.slice(0, 50)) {
      console.log(`  ${id}`);
    }
  } catch (error) {
    console.error(`FAIL 请求失败：${error.message}`);
    process.exitCode = 1;
  } finally {
    clearTimeout(timer);
  }
}

main();
