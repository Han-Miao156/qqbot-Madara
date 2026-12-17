import { loadConfig, ConfigError } from '../src/config.js';
import { createTokenProvider } from '../src/qq/token.js';

/**
 * 诊断群场景：机器人在不在群、群消息接收是否开启。
 * 用法：node scripts/check-group.js <group_openid>
 */
async function main() {
  const groupOpenid = process.argv[2] ?? '';
  if (!groupOpenid) {
    console.error('用法：node scripts/check-group.js <group_openid>');
    console.error('（group_openid 从日志里「群不在 ALLOWED_GROUPS」那条的 openid 取）');
    process.exitCode = 1;
    return;
  }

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

  const base = config.qq.sandbox ? 'https://sandbox.api.sgroup.qq.com' : 'https://api.bot.qq.com';
  const token = await createTokenProvider({
    appId: config.qq.appId,
    appSecret: config.qq.appSecret,
  }).getAccessToken();

  const call = async (path) => {
    const response = await fetch(`${base}${path}`, {
      headers: { Authorization: `QQBot ${token}` },
    });
    const text = await response.text();
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      body = text.slice(0, 200);
    }
    return { status: response.status, ok: response.ok, body };
  };

  const state = await call(`/v2/groups/${groupOpenid}/bot_state`);
  console.log(`[bot_state] HTTP ${state.status}`);
  console.log(JSON.stringify(state.body, null, 2));

  const info = await call(`/v2/groups/${groupOpenid}/info`);
  console.log(`[group info] HTTP ${info.status}`);
  console.log(JSON.stringify(info.body, null, 2));

  if (!state.ok) {
    console.error('提示：404 说明机器人不在这个群，或 group_openid 不对');
  }
}

main();
