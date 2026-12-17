import { checkAllowlist } from '../middleware/allowlist.js';
import { createRateLimiter } from '../middleware/ratelimit.js';
import { unmask } from '../logger.js';
import { buildMessages } from '../ai/prompt.js';
import { checkInput, checkOutput, SAFE_REPLY } from '../ai/safety.js';

/** 被动回复窗口是 60 分钟，超过 55 分钟就不再尝试，免得撞 40034128 */
const STALE_MS = 55 * 60 * 1000;

const FALLBACK_REPLY = '我这边卡了一下，等会儿再试？';
const NON_TEXT_REPLY = '现在只看得懂文字消息哦。';
const RESTING_REPLY = '暂时休息中，回头再聊。';

/**
 * 消息编排：总开关 → 白名单 → 时效 → 去重 → 限流 → 内容检查 → 模型 → 发送。
 * 运行时可调项优先取 settings（工作台可改），没有 settings 时回退到 .env。
 */
export function createMessageHandler({
  config,
  log,
  sender,
  model,
  systemPrompt,
  history,
  limiter,
  knowledgeBase,
  settings,
}) {
  const resolvePrompt = () => (typeof systemPrompt === 'function' ? systemPrompt() : systemPrompt);

  const fallback = {
    botEnabled: config.server?.botEnabled !== false,
    safetyEnabled: config.safety?.enabled !== false,
    replyMaxChars: config.limits?.replyMaxChars ?? 500,
    historyLimit: config.limits?.historyLimit ?? 12,
    rateLimitMax: config.limits?.rateLimitMax ?? 3,
    rateLimitWindowMs: config.limits?.rateLimitWindowMs ?? 10_000,
    knowledgeTopK: config.knowledge?.topK ?? 3,
    temperature: config.model?.temperature,
    maxTokens: config.model?.maxTokens,
    allow: config.allow ?? { users: [], groups: [] },
  };

  const current = () => settings?.get() ?? fallback;

  let rateLimiter = limiter ?? null;
  let limiterKey = '';
  const getLimiter = (state) => {
    if (limiter) return limiter;
    const key = `${state.rateLimitWindowMs}:${state.rateLimitMax}`;
    if (!rateLimiter || key !== limiterKey) {
      rateLimiter = createRateLimiter({
        windowMs: state.rateLimitWindowMs,
        max: state.rateLimitMax,
      });
      limiterKey = key;
    }
    return rateLimiter;
  };

  return async function handleMessage(message) {
    const state = current();

    // 总开关：关掉后不调模型，私聊给个提示，群里静默
    if (state.botEnabled === false) {
      log.warn('总开关已关闭，跳过回复', {
        scene: message.scene,
        sessionKey: message.sessionKey,
      });
      if (message.scene === 'c2c') {
        await sender
          .sendText(message, RESTING_REPLY, { maxChars: state.replyMaxChars })
          .catch((error) => log.errorOf(error, { phase: 'reply-resting' }));
      }
      return { replied: false, disabled: true };
    }

    const verdict = checkAllowlist({ allow: state.allow }, message);

    if (!verdict.allowed) {
      log.warn('未授权，已拒绝', {
        scene: message.scene,
        sessionKey: message.sessionKey,
        reason: verdict.reason,
        // openid 需要你复制进配置，所以这里显式原文输出
        openid: unmask(verdict.openid ?? ''),
      });
      if (message.scene === 'c2c' && verdict.openid) {
        // 只在私聊里把 ID 回给本人，方便自助加白名单；群里一律静默
        await sender
          .sendText(
            message,
            `你还没有使用权限。\n把下面这串加到白名单里，然后告诉我一声：\n${verdict.openid}`,
            { maxChars: 300 },
          )
          .catch((error) => log.errorOf(error, { phase: 'reply-deny' }));
      }
      return { replied: false, denied: true };
    }

    const sentAt = Date.parse(message.timestamp);
    if (Number.isFinite(sentAt) && Date.now() - sentAt > STALE_MS) {
      log.warn('消息太旧，超过被动回复窗口，跳过', {
        scene: message.scene,
        sessionKey: message.sessionKey,
      });
      return { replied: false, stale: true };
    }

    if (!message.text) {
      await sender
        .sendText(message, NON_TEXT_REPLY, { maxChars: state.replyMaxChars })
        .catch((error) => log.errorOf(error, { phase: 'reply-non-text' }));
      return { replied: true, nonText: true };
    }

    if (history?.has(message.messageId)) {
      log.warn('同一条消息重复推送，已跳过', { sessionKey: message.sessionKey });
      return { replied: false, duplicate: true };
    }

    const limit = getLimiter(state).check(`${message.scene}:${message.userId}`);
    if (!limit.allowed) {
      const seconds = Math.max(1, Math.ceil(limit.retryAfterMs / 1000));
      log.warn('触发限流，已拒绝', {
        scene: message.scene,
        sessionKey: message.sessionKey,
        retryAfterMs: limit.retryAfterMs,
      });
      // 只在私聊里提示，群里静默，避免限流提示本身刷屏
      if (message.scene === 'c2c') {
        await sender
          .sendText(message, `慢点，${seconds} 秒后再跟我说。`, { maxChars: state.replyMaxChars })
          .catch((error) => log.errorOf(error, { phase: 'reply-ratelimit' }));
      }
      return { replied: false, rateLimited: true };
    }

    if (state.safetyEnabled !== false) {
      const verdictSafe = checkInput(message.text);
      if (verdictSafe.blocked) {
        log.warn('输入命中安全规则，已拒绝', {
          scene: message.scene,
          sessionKey: message.sessionKey,
          rule: verdictSafe.rule,
        });
        await sender
          .sendText(message, verdictSafe.reply, { maxChars: state.replyMaxChars })
          .catch((error) => log.errorOf(error, { phase: 'reply-safety' }));
        return { replied: false, blocked: true };
      }
    }

    const past = history?.recent(message.sessionKey, state.historyLimit) ?? [];

    // 检索时把上一两句用户的话也带上，"他呢""那件事"这类指代才接得上
    const recentUserText = past
      .filter((item) => item.role === 'user')
      .slice(-2)
      .map((item) => item.content)
      .join(' ');
    const snippets =
      knowledgeBase?.search(`${recentUserText} ${message.text}`.trim(), state.knowledgeTopK) ?? [];

    const messages = buildMessages({
      systemPrompt: resolvePrompt(),
      knowledge: snippets,
      history: past,
      userText: message.text,
    });
    history?.appendUser({
      msgId: message.messageId,
      sessionKey: message.sessionKey,
      content: message.text,
    });

    let reply;
    try {
      const startedAt = Date.now();
      const result = await model.complete(messages, {
        temperature: state.temperature,
        maxTokens: state.maxTokens,
      });
      reply = result.content;

      const verdictOutput = checkOutput(reply);
      if (!verdictOutput.ok) {
        log.warn('输出命中安全规则，已替换', {
          scene: message.scene,
          rule: verdictOutput.rule,
        });
        reply = SAFE_REPLY;
      }

      log.info('模型回复完成', {
        scene: message.scene,
        sessionKey: message.sessionKey,
        ms: Date.now() - startedAt,
        chars: reply.length,
        knowledgeChunks: snippets.length,
        promptTokens: result.usage?.prompt_tokens,
        completionTokens: result.usage?.completion_tokens,
      });
    } catch (error) {
      log.errorOf(error, { phase: 'model', scene: message.scene });
      reply = FALLBACK_REPLY;
    }

    try {
      await sender.sendText(message, reply, { maxChars: state.replyMaxChars });
      history?.appendAssistant({ sessionKey: message.sessionKey, content: reply });
      return { replied: true };
    } catch (error) {
      log.errorOf(error, { phase: 'reply', scene: message.scene, sessionKey: message.sessionKey });
      return { replied: false, error: error.message };
    }
  };
}
