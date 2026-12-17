import test from 'node:test';
import assert from 'node:assert/strict';
import { createLogger, maskSecrets, shortId, unmask } from '../src/logger.js';

function capture(fn) {
  const lines = [];
  const originalOut = process.stdout.write;
  const originalErr = process.stderr.write;
  process.stdout.write = (chunk) => lines.push(String(chunk)) > 0;
  process.stderr.write = (chunk) => lines.push(String(chunk)) > 0;
  try {
    fn();
  } finally {
    process.stdout.write = originalOut;
    process.stderr.write = originalErr;
  }
  return lines
    .join('')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

test('敏感键与长 token 不会原样出现在日志里', () => {
  const records = capture(() => {
    const log = createLogger({ level: 'debug' });
    log.info('发送成功', {
      token: 'real-secret-token',
      authorization: 'QQBot abcdefghijklmnopqrstuvwxyz',
      content: '用户的原话',
      note: 'header=QQBot abcdefghijklmnopqrstuvwxyz',
      msgId: 'ROBOT1.0_abcdefghijklmnopqrstuvwxyz0123456789',
    });
  });

  assert.equal(records.length, 1);
  const record = records[0];
  assert.equal(record.token, '***');
  assert.equal(record.authorization, '***');
  assert.equal(record.content, '[5 字]');
  assert.doesNotMatch(JSON.stringify(record), /real-secret-token/);
  assert.doesNotMatch(JSON.stringify(record), /QQBot abcdefghijklmnopqrstuvwxyz/);
  assert.doesNotMatch(JSON.stringify(record), /ROBOT1\.0_abcdefghijklmnopqrstuvwxyz0123456789/);
});

test('级别过滤生效', () => {
  const records = capture(() => {
    const log = createLogger({ level: 'warn' });
    log.debug('不该出现');
    log.info('也不该出现');
    log.warn('应该出现');
  });
  assert.equal(records.length, 1);
  assert.equal(records[0].level, 'warn');
});

test('错误对象只保留可读字段', () => {
  const records = capture(() => {
    const log = createLogger({ level: 'info' });
    const error = new TypeError('响应失败: QQBot abcdefghijklmnopqrstuvwxyz');
    error.code = 'ERR_TEST';
    log.errorOf(error, { scene: 'group' });
  });
  const [record] = records;
  assert.equal(record.scene, 'group');
  assert.equal(record.err.code, 'ERR_TEST');
  assert.equal(record.err.name, 'TypeError');
  assert.doesNotMatch(JSON.stringify(record), /abcdefghijklmnopqrstuvwxyz/);
  assert.equal(record.err.stack, undefined);
});

test('工具函数', () => {
  assert.equal(maskSecrets('QQBot abcdefghijklmnop'), 'QQBot …(22)');
  assert.equal(shortId('short'), 'short');
  assert.equal(shortId('a'.repeat(32)), 'aaaaaa…(32)');
});

test('unmask 显式放行的标识原样输出', () => {
  const records = capture(() => {
    const log = createLogger({ level: 'info' });
    log.warn('未授权', {
      openid: unmask('0123456789abcdef0123456789abcdef'),
      token: unmask('nope'),
    });
  });
  const [record] = records;
  assert.equal(record.openid, '0123456789abcdef0123456789abcdef');
  // 敏感键名优先于 unmask，不会被放行
  assert.equal(record.token, '***');
});
