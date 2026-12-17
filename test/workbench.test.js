import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSettingsStore, SettingsError } from '../src/workbench/settings.js';
import { createWorkbench } from '../src/workbench/server.js';

const DEFAULTS = {
  botEnabled: true,
  safetyEnabled: true,
  replyMaxChars: 180,
  historyLimit: 12,
  rateLimitMax: 3,
  rateLimitWindowMs: 10_000,
  knowledgeTopK: 3,
  temperature: 0.8,
  maxTokens: 300,
  allow: { users: ['U1'], groups: ['G1'] },
};

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'wb-'));
}

function makeSettings() {
  const dir = tempDir();
  const file = path.join(dir, 'settings.json');
  return { dir, file, settings: createSettingsStore({ path: file, defaults: DEFAULTS }) };
}

test('设置默认值来自 .env，写入后覆盖并落盘', () => {
  const { dir, file, settings } = makeSettings();
  assert.equal(settings.get().replyMaxChars, 180);
  assert.deepEqual(settings.overrides, {});

  settings.save({ replyMaxChars: 120, temperature: 1 });

  assert.equal(settings.get().replyMaxChars, 120);
  assert.equal(settings.get().historyLimit, 12, '没改的字段仍用默认值');
  const onDisk = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(onDisk.replyMaxChars, 120);
  assert.equal(onDisk.historyLimit, undefined, '只落盘覆盖值');

  fs.rmSync(dir, { recursive: true, force: true });
});

test('非法字段与越界值被拒绝', () => {
  const { dir, settings } = makeSettings();
  assert.throws(() => settings.save({ nope: 1 }), SettingsError);
  assert.throws(() => settings.save({ temperature: 5 }), SettingsError);
  assert.throws(() => settings.save({ replyMaxChars: 'abc' }), SettingsError);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('改回默认值后不再留覆盖记录', () => {
  const { dir, settings } = makeSettings();
  settings.save({ historyLimit: 20 });
  assert.equal(settings.overrides.historyLimit, 20);

  settings.save({ historyLimit: 12 });
  assert.deepEqual(settings.overrides, {});
  assert.equal(settings.get().historyLimit, 12);

  fs.rmSync(dir, { recursive: true, force: true });
});

test('白名单只覆盖指定的那一类', () => {
  const { dir, settings } = makeSettings();
  const merged = settings.save({ allow: { users: ['U2'] } });
  assert.deepEqual(merged.allow.users, ['U2']);
  assert.deepEqual(merged.allow.groups, ['G1'], '没动的群名单保持默认');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('外部改动文件后能自动重读', () => {
  const { dir, file, settings } = makeSettings();
  assert.equal(settings.get().replyMaxChars, 180);
  fs.writeFileSync(file, JSON.stringify({ replyMaxChars: 99 }), 'utf8');
  const future = new Date(Date.now() + 2_000);
  fs.utimesSync(file, future, future);
  assert.equal(settings.get().replyMaxChars, 99);
  fs.rmSync(dir, { recursive: true, force: true });
});

function makeApp() {
  const dir = tempDir();
  const personaPath = path.join(dir, 'persona-extra.md');
  fs.writeFileSync(personaPath, '初始人设', 'utf8');
  const knowledgeDir = path.join(dir, 'knowledge');
  fs.mkdirSync(knowledgeDir);
  fs.writeFileSync(path.join(knowledgeDir, '设定.md'), '带土是棋子', 'utf8');

  const settings = createSettingsStore({
    path: path.join(dir, 'settings.json'),
    defaults: DEFAULTS,
  });
  const app = createWorkbench({
    token: 'secret-token',
    settings,
    personaPath,
    knowledgeDir,
    knowledgeBase: { stats: { files: 1, chunks: 2 } },
    gateway: { state: { connected: true, seq: 7 } },
    history: { size: 4 },
  });
  return { app, dir, personaPath, knowledgeDir };
}

async function withServer(app, run) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const { port } = server.address();
  try {
    await run(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

const auth = (extra = {}) => ({
  headers: { 'x-workbench-token': 'secret-token', 'Content-Type': 'application/json' },
  ...extra,
});

test('没有 token 一律拒绝', async () => {
  const { app, dir } = makeApp();
  await withServer(app, async (base) => {
    const response = await fetch(`${base}/api/state`);
    assert.equal(response.status, 401);
  });
  fs.rmSync(dir, { recursive: true, force: true });
});

test('读取状态', async () => {
  const { app, dir } = makeApp();
  await withServer(app, async (base) => {
    const response = await fetch(`${base}/api/state`, auth());
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.settings.replyMaxChars, 180);
    assert.equal(data.status.connected, true);
    assert.equal(data.status.messages, 4);
    assert.equal(data.knowledge.files.length, 1);
  });
  fs.rmSync(dir, { recursive: true, force: true });
});

test('改设置后立即读得到', async () => {
  const { app, dir } = makeApp();
  await withServer(app, async (base) => {
    const put = await fetch(
      `${base}/api/settings`,
      auth({ method: 'PUT', body: JSON.stringify({ replyMaxChars: 90, botEnabled: false }) }),
    );
    assert.equal(put.status, 200);

    const state = await (await fetch(`${base}/api/state`, auth())).json();
    assert.equal(state.settings.replyMaxChars, 90);
    assert.equal(state.settings.botEnabled, false);

    const bad = await fetch(
      `${base}/api/settings`,
      auth({ method: 'PUT', body: JSON.stringify({ unknownKey: 1 }) }),
    );
    assert.equal(bad.status, 400);
  });
  fs.rmSync(dir, { recursive: true, force: true });
});

test('白名单增删即时生效', async () => {
  const { app, dir } = makeApp();
  await withServer(app, async (base) => {
    await fetch(
      `${base}/api/allow`,
      auth({ method: 'POST', body: JSON.stringify({ openid: 'NEW-USER', scope: 'user' }) }),
    );
    let state = await (await fetch(`${base}/api/state`, auth())).json();
    assert.deepEqual(state.settings.allow.users, ['U1', 'NEW-USER']);

    await fetch(`${base}/api/allow?openid=NEW-USER&scope=user`, auth({ method: 'DELETE' }));
    state = await (await fetch(`${base}/api/state`, auth())).json();
    assert.deepEqual(state.settings.allow.users, ['U1']);
  });
  fs.rmSync(dir, { recursive: true, force: true });
});

test('人设可读可写，超长被拒', async () => {
  const { app, dir, personaPath } = makeApp();
  await withServer(app, async (base) => {
    const read = await (await fetch(`${base}/api/persona`, auth())).json();
    assert.equal(read.text, '初始人设');

    await fetch(
      `${base}/api/persona`,
      auth({ method: 'PUT', body: JSON.stringify({ text: '新人设' }) }),
    );
    assert.equal(fs.readFileSync(personaPath, 'utf8'), '新人设');

    const tooLong = await fetch(
      `${base}/api/persona`,
      auth({ method: 'PUT', body: JSON.stringify({ text: 'a'.repeat(4_001) }) }),
    );
    assert.equal(tooLong.status, 400);
  });
  fs.rmSync(dir, { recursive: true, force: true });
});

test('知识库文件增删改', async () => {
  const { app, dir, knowledgeDir } = makeApp();
  await withServer(app, async (base) => {
    await fetch(
      `${base}/api/knowledge/大事年表.md`,
      auth({ method: 'PUT', body: JSON.stringify({ text: '终结之谷一战' }) }),
    );
    assert.ok(fs.existsSync(path.join(knowledgeDir, '大事年表.md')));

    const list = await (await fetch(`${base}/api/knowledge`, auth())).json();
    assert.deepEqual(list.files.map((item) => item.name).sort(), ['大事年表.md', '设定.md'].sort());

    const one = await (await fetch(`${base}/api/knowledge/大事年表.md`, auth())).json();
    assert.equal(one.text, '终结之谷一战');

    await fetch(`${base}/api/knowledge/大事年表.md`, auth({ method: 'DELETE' }));
    assert.equal(fs.existsSync(path.join(knowledgeDir, '大事年表.md')), false);

    const badName = await fetch(`${base}/api/knowledge/..%2Fevil.md`, auth());
    assert.equal(badName.status, 400);
  });
  fs.rmSync(dir, { recursive: true, force: true });
});
