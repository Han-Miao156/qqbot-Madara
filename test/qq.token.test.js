import test from 'node:test';
import assert from 'node:assert/strict';
import { createTokenProvider, TokenError } from '../src/qq/token.js';

function jsonResponse(body, status = 200) {
  return { status, text: async () => JSON.stringify(body) };
}

test('成功获取并缓存 access_token', async () => {
  let calls = 0;
  const provider = createTokenProvider({
    appId: 'app',
    appSecret: 'secret',
    fetchImpl: async () => {
      calls += 1;
      return jsonResponse({ access_token: 'token-1', expires_in: '7200' });
    },
  });

  assert.equal(await provider.getAccessToken(), 'token-1');
  assert.equal(await provider.getAccessToken(), 'token-1');
  assert.equal(calls, 1);

  provider.invalidate();
  assert.equal(await provider.getAccessToken(), 'token-1');
  assert.equal(calls, 2);
});

test('并发请求只发一次', async () => {
  let calls = 0;
  const provider = createTokenProvider({
    appId: 'app',
    appSecret: 'secret',
    fetchImpl: async () => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 5));
      return jsonResponse({ access_token: 'token-1', expires_in: '7200' });
    },
  });

  const results = await Promise.all([provider.getAccessToken(), provider.getAccessToken()]);
  assert.deepEqual(results, ['token-1', 'token-1']);
  assert.equal(calls, 1);
});

test('业务错误码转成 TokenError，且不泄露 secret', async () => {
  const provider = createTokenProvider({
    appId: 'app',
    appSecret: 'super-secret',
    fetchImpl: async () => jsonResponse({ code: 100016, message: 'invalid appid or secret' }),
  });

  await assert.rejects(provider.getAccessToken(), (error) => {
    assert.ok(error instanceof TokenError);
    assert.equal(error.code, 100016);
    assert.doesNotMatch(error.message, /super-secret/);
    return true;
  });
});

test('网络错误与字段缺失都报清晰错误', async () => {
  const network = createTokenProvider({
    appId: 'app',
    appSecret: 'secret',
    fetchImpl: async () => {
      throw new Error('ECONNRESET');
    },
  });
  await assert.rejects(network.getAccessToken(), /网络请求失败/);

  const missing = createTokenProvider({
    appId: 'app',
    appSecret: 'secret',
    fetchImpl: async () => jsonResponse({ expires_in: '7200' }),
  });
  await assert.rejects(missing.getAccessToken(), /缺少 access_token/);
});
