import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, ConfigError } from '../src/config.js';
import { createPersona, buildMessages } from '../src/ai/prompt.js';
import { createModelClient } from '../src/ai/client.js';
import { createKnowledgeBase } from '../src/ai/knowledge.js';

/**
 * 不用打开 QQ，直接在终端试人设：
 *   node scripts/preview-persona.js "你是谁"
 */
async function main() {
  const args = process.argv.slice(2);
  const modelFlagIndex = args.indexOf('--model');
  let modelName = '';
  if (modelFlagIndex >= 0) {
    modelName = args[modelFlagIndex + 1] ?? '';
    args.splice(modelFlagIndex, 2);
  }
  const question = args.join(' ').trim() || '你是谁';

  let config;
  try {
    config = loadConfig();
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error(`配置检查未通过：\n${error.report()}`);
      process.exitCode = 1;
      return;
    }
    throw error;
  }

  const persona = createPersona({
    corePath: fileURLToPath(new URL('../src/persona/core.md', import.meta.url)),
    extraPath: path.resolve(process.cwd(), 'data/persona-extra.md'),
  });
  const stats = persona.stats;
  const knowledgeBase = createKnowledgeBase({ dir: config.knowledge.dir });
  const snippets = knowledgeBase.search(question, config.knowledge.topK);

  const model = createModelClient({
    baseUrl: config.model.baseUrl,
    apiKey: config.model.apiKey,
    model: modelName || config.model.name,
    timeoutMs: config.model.timeoutMs,
    maxTokens: config.model.maxTokens,
    temperature: config.model.temperature,
  });

  console.log(
    `[人设] 核心 ${stats.coreChars} 字 + 补充 ${stats.extraChars} 字，模型 ${
      modelName || config.model.name
    }`,
  );
  console.log(`[知识库] ${knowledgeBase.stats.chunks} 个片段，本次命中 ${snippets.length} 段`);
  console.log(`[你] ${question}`);

  const messages = buildMessages({
    systemPrompt: persona.getPrompt(),
    knowledge: snippets,
    userText: question,
  });
  try {
    const startedAt = Date.now();
    const result = await model.complete(messages);
    console.log(`[角色 ${Date.now() - startedAt}ms] ${result.content}`);
  } catch (error) {
    console.error(`[失败] ${error.message}`);
    process.exitCode = 1;
  }
}

main();
