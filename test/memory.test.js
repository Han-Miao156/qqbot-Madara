import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../src/memory/db.js';
import { createHistory } from '../src/memory/history.js';

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qqbot-db-'));
  const db = openDatabase(path.join(dir, 'test.db'));
  return { dir, db, history: createHistory(db) };
}

test('按时间正序取出最近 N 条', () => {
  const { dir, db, history } = setup();
  history.appendUser({ msgId: 'm1', sessionKey: 'c2c:U1', content: '第一句' });
  history.appendAssistant({ sessionKey: 'c2c:U1', content: '第一答' });
  history.appendUser({ msgId: 'm2', sessionKey: 'c2c:U1', content: '第二句' });

  assert.deepEqual(history.recent('c2c:U1', 10), [
    { role: 'user', content: '第一句' },
    { role: 'assistant', content: '第一答' },
    { role: 'user', content: '第二句' },
  ]);

  assert.deepEqual(history.recent('c2c:U1', 2), [
    { role: 'assistant', content: '第一答' },
    { role: 'user', content: '第二句' },
  ]);
  assert.deepEqual(history.recent('c2c:U1', 0), []);

  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('不同会话互不串上下文', () => {
  const { dir, db, history } = setup();
  history.appendUser({ msgId: 'a1', sessionKey: 'c2c:U1', content: '私聊内容' });
  history.appendUser({ msgId: 'a2', sessionKey: 'group:G1', content: '群聊内容' });

  assert.deepEqual(history.recent('c2c:U1', 10), [{ role: 'user', content: '私聊内容' }]);
  assert.deepEqual(history.recent('group:G1', 10), [{ role: 'user', content: '群聊内容' }]);

  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('重复 msg_id 只入库一次', () => {
  const { dir, db, history } = setup();
  history.appendUser({ msgId: 'dup', sessionKey: 'c2c:U1', content: '第一次' });
  history.appendUser({ msgId: 'dup', sessionKey: 'c2c:U1', content: '第一次' });

  assert.equal(history.size, 1);
  assert.equal(history.has('dup'), true);
  assert.equal(history.has('nope'), false);
  assert.equal(history.has(''), false);

  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('重启后历史仍在（数据落盘）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qqbot-db-'));
  const dbPath = path.join(dir, 'persist.db');

  const first = openDatabase(dbPath);
  createHistory(first).appendUser({ msgId: 'p1', sessionKey: 'c2c:U1', content: '还记得吗' });
  first.close();

  const second = openDatabase(dbPath);
  assert.deepEqual(createHistory(second).recent('c2c:U1', 5), [
    { role: 'user', content: '还记得吗' },
  ]);
  second.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
