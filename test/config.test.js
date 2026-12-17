import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig, ConfigError, describeConfig } from '../src/config.js';

const BASE = {
  QQ_APP_ID: '102000000',
  QQ_APP_SECRET: 'secret-value',
  MODEL_API_KEY: 'sk-test',
  MODEL_BASE_URL: 'https://api.deepseek.com/',
  MODEL_NAME: 'deepseek-chat',
};

const load = (env) => loadConfig({ env, loadEnvFile: false });

test('缺少必填项时抛出 ConfigError，只列变量名', () => {
  assert.throws(
    () => load({}),
    (error) => {
      assert.ok(error instanceof ConfigError);
      assert.deepEqual(error.missing.sort(), [
        'MODEL_API_KEY',
        'MODEL_BASE_URL',
        'MODEL_NAME',
        'QQ_APP_ID',
        'QQ_APP_SECRET',
      ]);
      const report = error.report();
      assert.match(report, /QQ_APP_ID/);
      assert.doesNotMatch(report, /secret-value/s);
      return true;
    },
  );
});

test('默认值与格式规整', () => {
  const config = load({
    ...BASE,
    ALLOWED_USERS: ' openid-a ,, openid-b ',
    ALLOWED_GROUPS: 'group-1 group-2',
    BOT_ENABLED: 'false',
  });

  assert.equal(config.model.baseUrl, 'https://api.deepseek.com');
  assert.equal(config.model.timeoutMs, 20_000);
  assert.equal(config.model.temperature, 0.8);
  assert.equal(config.server.port, 3000);
  assert.equal(config.server.botEnabled, false);
  assert.equal(config.limits.rateLimitMax, 3);
  assert.equal(config.limits.rateLimitWindowMs, 10_000);
  assert.deepEqual(config.allow.users, ['openid-a', 'openid-b']);
  assert.deepEqual(config.allow.groups, ['group-1', 'group-2']);
  assert.deepEqual(config.allow.channels, []);
});

test('非法数值报格式无效而不是静默使用默认值', () => {
  assert.throws(
    () => load({ ...BASE, RATE_LIMIT_MAX: 'abc', MODEL_TEMPERATURE: '5' }),
    (error) => {
      assert.ok(error instanceof ConfigError);
      const keys = error.invalid.map(([key]) => key).sort();
      assert.deepEqual(keys, ['MODEL_TEMPERATURE', 'RATE_LIMIT_MAX']);
      return true;
    },
  );
});

test('日志摘要不含密钥', () => {
  const summary = describeConfig(load(BASE));
  const text = JSON.stringify(summary);
  assert.doesNotMatch(text, /secret-value/);
  assert.doesNotMatch(text, /sk-test/);
  assert.equal(summary.model, 'deepseek-chat@api.deepseek.com');
});
