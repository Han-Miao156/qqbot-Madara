import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { SettingsError } from './settings.js';

const PAGE_PATH = fileURLToPath(new URL('./page.html', import.meta.url));
const KNOWLEDGE_NAME = /^[^\\/:*?"<>|\r\n]{1,60}\.(md|txt)$/i;
const PERSONA_MAX_CHARS = 4_000;

function listKnowledge(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(md|txt)$/i.test(entry.name))
    .map((entry) => {
      const stat = fs.statSync(path.join(dir, entry.name));
      return { name: entry.name, size: stat.size, updatedAt: stat.mtimeMs };
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'zh'));
}

/**
 * 本机工作台：只监听 127.0.0.1，所有 /api 都要带 token。
 * 页面本身是纯静态单文件，没有构建步骤。
 */
export function createWorkbench(options) {
  const {
    token,
    settings,
    personaPath,
    knowledgeDir,
    knowledgeBase,
    gateway,
    history,
    startedAt = Date.now(),
  } = options;

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '256kb' }));

  const requireToken = (req, res, next) => {
    const provided = req.get('x-workbench-token') ?? req.query.token;
    if (!token) {
      res.status(503).json({ error: '没有配置 WORKBENCH_TOKEN，工作台写入已禁用' });
      return;
    }
    if (provided !== token) {
      res.status(401).json({ error: 'token 不正确' });
      return;
    }
    next();
  };

  app.get('/', (_req, res) => {
    res.type('html').send(fs.readFileSync(PAGE_PATH, 'utf8'));
  });

  app.get('/api/state', requireToken, (_req, res) => {
    const current = settings.get();
    res.json({
      settings: current,
      defaults: settings.defaults,
      overrides: settings.overrides,
      persona: {
        chars: fs.existsSync(personaPath) ? fs.readFileSync(personaPath, 'utf8').length : 0,
      },
      knowledge: {
        dir: knowledgeDir,
        files: listKnowledge(knowledgeDir),
        stats: knowledgeBase.stats,
      },
      status: {
        connected: gateway.state.connected,
        seq: gateway.state.seq,
        messages: history.size,
        uptimeSec: Math.round((Date.now() - startedAt) / 1_000),
      },
      limits: { personaMaxChars: PERSONA_MAX_CHARS },
    });
  });

  app.put('/api/settings', requireToken, (req, res) => {
    try {
      const merged = settings.save(req.body ?? {});
      res.json({ ok: true, settings: merged });
    } catch (error) {
      const status = error instanceof SettingsError ? 400 : 500;
      res.status(status).json({ error: error.message });
    }
  });

  app.post('/api/settings/reset', requireToken, (_req, res) => {
    res.json({ ok: true, settings: settings.reset() });
  });

  app.get('/api/persona', requireToken, (_req, res) => {
    const text = fs.existsSync(personaPath) ? fs.readFileSync(personaPath, 'utf8') : '';
    res.json({ text, maxChars: PERSONA_MAX_CHARS });
  });

  app.put('/api/persona', requireToken, (req, res) => {
    const text = String(req.body?.text ?? '');
    if (text.length > PERSONA_MAX_CHARS) {
      res.status(400).json({ error: `人设最多 ${PERSONA_MAX_CHARS} 字，当前 ${text.length}` });
      return;
    }
    fs.mkdirSync(path.dirname(personaPath), { recursive: true });
    fs.writeFileSync(personaPath, text, 'utf8');
    res.json({ ok: true, chars: text.length });
  });

  app.get('/api/knowledge', requireToken, (_req, res) => {
    res.json({ dir: knowledgeDir, files: listKnowledge(knowledgeDir) });
  });

  app.get('/api/knowledge/:name', requireToken, (req, res) => {
    const name = req.params.name;
    if (!KNOWLEDGE_NAME.test(name)) {
      res.status(400).json({ error: '文件名不合法（只允许 .md / .txt）' });
      return;
    }
    const target = path.join(knowledgeDir, name);
    if (!fs.existsSync(target)) {
      res.status(404).json({ error: '文件不存在' });
      return;
    }
    res.json({ name, text: fs.readFileSync(target, 'utf8') });
  });

  app.put('/api/knowledge/:name', requireToken, (req, res) => {
    const name = req.params.name;
    if (!KNOWLEDGE_NAME.test(name)) {
      res.status(400).json({ error: '文件名不合法（只允许 .md / .txt）' });
      return;
    }
    const text = String(req.body?.text ?? '');
    if (text.length > 200_000) {
      res.status(400).json({ error: '文件太大（上限 200KB）' });
      return;
    }
    fs.mkdirSync(knowledgeDir, { recursive: true });
    fs.writeFileSync(path.join(knowledgeDir, name), text, 'utf8');
    res.json({ ok: true, name, size: Buffer.byteLength(text) });
  });

  app.delete('/api/knowledge/:name', requireToken, (req, res) => {
    const name = req.params.name;
    if (!KNOWLEDGE_NAME.test(name)) {
      res.status(400).json({ error: '文件名不合法' });
      return;
    }
    const target = path.join(knowledgeDir, name);
    if (!fs.existsSync(target)) {
      res.status(404).json({ error: '文件不存在' });
      return;
    }
    fs.rmSync(target, { force: true });
    res.json({ ok: true });
  });

  app.post('/api/allow', requireToken, (req, res) => {
    const openid = String(req.body?.openid ?? '').trim();
    const scope = req.body?.scope === 'group' ? 'groups' : 'users';
    if (!openid) {
      res.status(400).json({ error: 'openid 不能为空' });
      return;
    }
    const current = settings.get().allow[scope];
    if (current.includes(openid)) {
      res.json({ ok: true, scope, allow: current, unchanged: true });
      return;
    }
    const merged = settings.save({ allow: { [scope]: [...current, openid] } });
    res.json({ ok: true, scope, allow: merged.allow[scope] });
  });

  app.delete('/api/allow', requireToken, (req, res) => {
    const openid = String(req.query.openid ?? '').trim();
    const scope = req.query.scope === 'group' ? 'groups' : 'users';
    if (!openid) {
      res.status(400).json({ error: 'openid 不能为空' });
      return;
    }
    const current = settings.get().allow[scope];
    const merged = settings.save({ allow: { [scope]: current.filter((item) => item !== openid) } });
    res.json({ ok: true, scope, allow: merged.allow[scope] });
  });

  return app;
}
