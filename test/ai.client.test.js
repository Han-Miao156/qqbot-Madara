import test from 'node:test';
import assert from 'node:assert/strict';
import { createModelClient, ModelError } from '../src/ai/client.js';

const base = {
  baseUrl: 'https://model.test/v1',
  apiKey: 'sk-test',
  model: 'test-model',
  timeoutMs: 50,
};

const okBody = (content) => ({
  status: 200,
  ok: true,
  text: async () =>
    JSON.stringify({
      choices: [{ message: { content } }],
      usage: { prompt_tokens: 10, completion_tokens: 5 },
    }),
});

test('成功返回正文与用量', async () => {
  const client = createModelClient({
    ...base,
    fetchImpl: async (url, init) => {
      assert.equal(url, 'https://model.test/v1/chat/completions');
      const body = JSON.parse(init.body);
      assert.equal(body.model, 'test-model');
      assert.equal(body.stream, false);
      assert.equal(init.headers.Authorization, 'Bearer sk-test');
      return okBody('  你好呀  ');
    },
  });

  const result = await client.complete([{ role: 'user', content: 'hi' }]);
  assert.equal(result.content, '你好呀');
  assert.equal(result.usage.completion_tokens, 5);
});

test('HTTP 错误转成 ModelError', async () => {
  const client = createModelClient({
    ...base,
    fetchImpl: async () => ({ ok: false, status: 401, text: async () => '{"error":"bad key"}' }),
  });
  await assert.rejects(client.complete([]), (error) => {
    assert.ok(error instanceof ModelError);
    assert.equal(error.status, 401);
    return true;
  });
});

test('超时转成 TIMEOUT', async () => {
  const client = createModelClient({
    ...base,
    fetchImpl: async (url, init) =>
      new Promise((resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          const error = new Error('aborted');
          error.name = 'AbortError';
          reject(error);
        });
      }),
  });
  await assert.rejects(client.complete([]), (error) => {
    assert.equal(error.code, 'TIMEOUT');
    return true;
  });
});

test('空内容与非法 JSON 都报错', async () => {
  const empty = createModelClient({ ...base, fetchImpl: async () => okBody('   ') });
  await assert.rejects(empty.complete([]), /空内容/);

  const bad = createModelClient({
    ...base,
    fetchImpl: async () => ({ ok: true, status: 200, text: async () => 'not json' }),
  });
  await assert.rejects(bad.complete([]), /非 JSON/);
});
