import { loadConfig, ConfigError } from '../src/config.js';
import { createTokenProvider } from '../src/qq/token.js';

/** 把官方错误码翻译成能直接照做的建议 */
const ADVICE = new Map([
  [10004, 'AppID 对应的机器人不存在：检查 AppID 是否抄错，或机器人是否已被删除'],
  [10007, 'AppID 无效或机器人状态异常（被封禁 / 已删除）'],
  [100016, 'AppID 或 AppSecret 不匹配：去开放平台「开发设置」重新复制同一机器人的两个值'],
  [100001, '请求过于频繁，等一会儿再试'],
]);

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

  const provider = createTokenProvider({
    appId: config.qq.appId,
    appSecret: config.qq.appSecret,
  });

  try {
    await provider.getAccessToken();
    const seconds = Math.round((provider.expiresAt - Date.now()) / 1000);
    console.log(`OK  AppID ${config.qq.appId} 可以换取 access_token，有效期约 ${seconds} 秒`);
    console.log('    下一步：npm.cmd run dev 观察 READY 日志');
  } catch (error) {
    console.error(`FAIL 换取 access_token 失败：${error.message}`);
    const advice = ADVICE.get(Number(error.code));
    if (advice) console.error(`     处理建议：${advice}`);
    process.exitCode = 1;
  }
}

main();
