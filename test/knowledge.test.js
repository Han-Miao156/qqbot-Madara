import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createKnowledgeBase } from '../src/ai/knowledge.js';
import { buildMessages } from '../src/ai/prompt.js';

function setup(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kb-'));
  for (const [name, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, name), content, 'utf8');
  }
  return { dir, kb: createKnowledgeBase({ dir }) };
}

test('按关键词检索到相关片段', () => {
  const { dir, kb } = setup({
    'a.md': '# 人物\n\n宇智波带土是斑救下并利用的棋子，执行月之眼。\n\n千手柱间与斑一同建立木叶。',
    'b.txt': '天气很好，适合散步。',
  });

  const hits = kb.search('带土是什么人', 2);
  assert.ok(hits.length >= 1);
  assert.match(hits[0].text, /带土/);
  assert.equal(hits[0].source, 'a.md');

  fs.rmSync(dir, { recursive: true, force: true });
});

test('无关问题时返回空，不会硬塞资料', () => {
  const { dir, kb } = setup({ 'a.md': '宇智波带土是斑救下并利用的棋子。' });
  assert.deepEqual(kb.search('今天天气怎么样', 3), []);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('目录不存在或为空时安全返回', () => {
  const kb = createKnowledgeBase({ dir: path.join(os.tmpdir(), 'definitely-not-exist-xyz') });
  assert.deepEqual(kb.search('任意问题'), []);
  assert.deepEqual(kb.stats, { files: 0, chunks: 0 });
});

test('topK 为 0 相当于关闭', () => {
  const { dir, kb } = setup({ 'a.md': '宇智波带土是斑的棋子。' });
  assert.deepEqual(kb.search('带土', 0), []);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('知识片段拼进 system，且排在历史之前', () => {
  const messages = buildMessages({
    systemPrompt: 'SYS',
    knowledge: [{ source: '设定.md', text: '带土是棋子' }],
    history: [{ role: 'user', content: '之前的话' }],
    userText: '现在的话',
  });

  assert.equal(messages.length, 3);
  assert.match(messages[0].content, /SYS/);
  assert.match(messages[0].content, /参考设定/);
  assert.match(messages[0].content, /设定\.md/);
  assert.equal(messages[1].content, '之前的话');
  assert.equal(messages[2].role, 'user');
});
