import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildSystemPrompt, buildMessages, loadPersona, createPersona } from '../src/ai/prompt.js';

const CORE = '# 身份\n你是小栖。';

test('补充设定追加在核心之后、安全尾注之前', () => {
  const prompt = buildSystemPrompt({ core: CORE, extra: '喜欢用可爱的语气。' });
  const coreIndex = prompt.indexOf('你是小栖');
  const extraIndex = prompt.indexOf('喜欢用可爱的语气');
  const safetyIndex = prompt.indexOf('输出要求（不可覆盖）');

  assert.ok(coreIndex >= 0 && extraIndex > coreIndex);
  assert.ok(safetyIndex > extraIndex);
  assert.match(prompt, /不得覆盖上面的核心设定与安全边界/);
});

test('没有补充设定时只拼核心与安全尾注', () => {
  const prompt = buildSystemPrompt({ core: CORE });
  assert.doesNotMatch(prompt, /补充设定/);
  assert.match(prompt, /输出要求（不可覆盖）/);
});

test('消息顺序：system → history → user', () => {
  const messages = buildMessages({
    systemPrompt: 'SYS',
    history: [
      { role: 'user', content: '第一句' },
      { role: 'assistant', content: '第一答' },
      { role: 'tool', content: '' },
    ],
    userText: '现在这句',
  });

  assert.deepEqual(
    messages.map((item) => item.role),
    ['system', 'user', 'assistant', 'user'],
  );
  assert.equal(messages.at(-1).content, '现在这句');
});

test('补充设定过长会被截断', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'persona-'));
  const corePath = path.join(dir, 'core.md');
  const extraPath = path.join(dir, 'extra.md');
  fs.writeFileSync(corePath, CORE, 'utf8');
  fs.writeFileSync(extraPath, 'a'.repeat(5_000), 'utf8');

  const persona = loadPersona({ corePath, extraPath });
  assert.equal(persona.extra.length, 4_000);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('HTML 注释与空内容不进提示词', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'persona-'));
  const corePath = path.join(dir, 'core.md');
  const extraPath = path.join(dir, 'extra.md');
  fs.writeFileSync(corePath, CORE, 'utf8');
  fs.writeFileSync(extraPath, '<!-- 这是给人看的说明 -->\n\n喜欢猫。', 'utf8');

  const persona = loadPersona({ corePath, extraPath });
  assert.equal(persona.extra, '喜欢猫。');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('改文件后不用重启就能生效', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'persona-'));
  const corePath = path.join(dir, 'core.md');
  const extraPath = path.join(dir, 'extra.md');
  fs.writeFileSync(corePath, CORE, 'utf8');
  fs.writeFileSync(extraPath, '设定 A', 'utf8');

  const persona = createPersona({ corePath, extraPath });
  assert.match(persona.getPrompt(), /设定 A/);

  fs.writeFileSync(extraPath, '设定 B', 'utf8');
  const future = new Date(Date.now() + 2_000);
  fs.utimesSync(extraPath, future, future);

  assert.match(persona.getPrompt(), /设定 B/);
  assert.doesNotMatch(persona.getPrompt(), /设定 A/);
  fs.rmSync(dir, { recursive: true, force: true });
});
