import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, describeConfig, ConfigError, envFileExists } from './config.js';
import { createLogger } from './logger.js';
import { createTokenProvider } from './qq/token.js';
import { createGateway } from './qq/gateway.js';
import { INTENTS, normalizeMessage, summarizeMessage } from './qq/events.js';
import { createSender } from './qq/send.js';
import { createMessageHandler } from './handlers/message.js';
import { createModelClient } from './ai/client.js';
import { createPersona } from './ai/prompt.js';
import { createKnowledgeBase } from './ai/knowledge.js';
import { createSettingsStore } from './workbench/settings.js';
import { createWorkbench } from './workbench/server.js';
import { openDatabase } from './memory/db.js';
import { createHistory } from './memory/history.js';

function loadConfigOrExit() {
  try {
    return loadConfig();
  } catch (error) {
    if (error instanceof ConfigError) {
      process.stderr.write(`配置检查未通过：\n${error.report()}\n`);
      process.stderr.write(
        `\n处理办法：复制 .env.example 为 .env 并填写（当前 ${
          envFileExists() ? '已有 .env，请检查上面列出的项' : '没有 .env 文件'
        }）。\n`,
      );
      process.exitCode = 1;
      return null;
    }
    throw error;
  }
}

async function main() {
  const config = loadConfigOrExit();
  if (!config) return;

  const log = createLogger({ level: config.server.logLevel });
  log.info('服务启动', {
    node: process.versions.node,
    platform: process.platform,
    ...describeConfig(config),
  });

  const tokenProvider = createTokenProvider({
    appId: config.qq.appId,
    appSecret: config.qq.appSecret,
    log: log.child({ mod: 'token' }),
  });

  const gateway = createGateway({
    tokenProvider,
    // 第一版只订阅群聊/私聊事件；频道事件留到后续版本
    intents: INTENTS.GROUP_AND_C2C_EVENT,
    sandbox: config.qq.sandbox,
    log: log.child({ mod: 'gateway' }),
  });

  const sender = createSender({
    tokenProvider,
    sandbox: config.qq.sandbox,
    maxChars: config.limits.replyMaxChars,
    log: log.child({ mod: 'send' }),
  });

  const persona = createPersona({
    corePath: fileURLToPath(new URL('./persona/core.md', import.meta.url)),
    extraPath: path.resolve(process.cwd(), 'data/persona-extra.md'),
    log: log.child({ mod: 'persona' }),
  });
  log.info('角色设定就绪（改 data/persona-extra.md 后下一条消息即生效）', persona.stats);

  const model = createModelClient({
    baseUrl: config.model.baseUrl,
    apiKey: config.model.apiKey,
    model: config.model.name,
    timeoutMs: config.model.timeoutMs,
    maxTokens: config.model.maxTokens,
    temperature: config.model.temperature,
    log: log.child({ mod: 'model' }),
  });

  const db = openDatabase(config.server.dbPath);
  const history = createHistory(db);
  log.info('历史记录已就绪', { dbPath: config.server.dbPath, messages: history.size });

  const knowledgeBase = createKnowledgeBase({
    dir: config.knowledge.dir,
    log: log.child({ mod: 'knowledge' }),
  });
  log.info('知识库已就绪', { dir: config.knowledge.dir, ...knowledgeBase.stats });

  const settings = createSettingsStore({
    path: path.resolve(process.cwd(), 'data/settings.json'),
    defaults: {
      botEnabled: config.server.botEnabled,
      safetyEnabled: config.safety.enabled,
      replyMaxChars: config.limits.replyMaxChars,
      historyLimit: config.limits.historyLimit,
      rateLimitMax: config.limits.rateLimitMax,
      rateLimitWindowMs: config.limits.rateLimitWindowMs,
      knowledgeTopK: config.knowledge.topK,
      temperature: config.model.temperature,
      maxTokens: config.model.maxTokens,
      allow: { users: config.allow.users, groups: config.allow.groups },
    },
    log: log.child({ mod: 'settings' }),
  });
  log.info('运行设置已就绪', {
    overrides: Object.keys(settings.overrides).length,
    users: settings.get().allow.users.length,
    groups: settings.get().allow.groups.length,
  });

  const handleMessage = createMessageHandler({
    config,
    log,
    sender,
    model,
    history,
    knowledgeBase,
    settings,
    systemPrompt: () => persona.getPrompt(),
  });

  gateway.on('event', ({ type, data }) => {
    const message = normalizeMessage(type, data);
    if (!message) {
      log.debug('忽略未处理的事件', { eventType: type });
      return;
    }
    log.info('收到消息', summarizeMessage(message));
    handleMessage(message).catch((error) => log.errorOf(error, { phase: 'handle' }));
  });

  gateway.on('fatal', ({ code, reason }) => {
    log.error('连接已终止，请按提示处理后重启', { code, reason });
    process.exitCode = 1;
  });

  let workbenchServer = null;
  if (config.workbench.enabled) {
    if (!config.workbench.token) {
      log.warn('未配置 WORKBENCH_TOKEN，工作台接口会拒绝所有读写');
    }
    const app = createWorkbench({
      token: config.workbench.token,
      settings,
      personaPath: path.resolve(process.cwd(), 'data/persona-extra.md'),
      knowledgeDir: config.knowledge.dir,
      knowledgeBase,
      gateway,
      history,
    });
    workbenchServer = app.listen(config.server.port, '127.0.0.1', () => {
      log.info('工作台已启动', {
        url: `http://127.0.0.1:${config.server.port}/?t=<WORKBENCH_TOKEN>`,
      });
    });
    workbenchServer.on('error', (error) => {
      log.errorOf(error, { phase: 'workbench', hint: '端口被占用？换 PORT 或关掉占用程序' });
      workbenchServer = null;
    });
  }

  await gateway.start();
  log.info('已连接网关，等待消息（白名单通过后调用模型回复）');

  const shutdown = (signal) => {
    log.info('收到退出信号，正在关闭', { signal });
    gateway.stop();
    workbenchServer?.close();
    try {
      db.close();
    } catch {
      // 已关闭或未初始化，忽略
    }
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((error) => {
  process.stderr.write(`${error?.stack ?? error}\n`);
  process.exitCode = 1;
});

// 长期运行时兜底：不让未处理的异常把进程静默挂掉
process.on('uncaughtException', (error) => {
  process.stderr.write(`[致命错误] ${error?.stack ?? error}\n`);
  process.exit(1);
});
process.on('unhandledRejection', (reason) => {
  process.stderr.write(`[未处理的 Promise 拒绝] ${reason?.stack ?? reason}\n`);
});
