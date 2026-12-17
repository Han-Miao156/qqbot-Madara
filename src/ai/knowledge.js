import fs from 'node:fs';
import path from 'node:path';

/** 单个片段的长度上限：太长会挤掉对话历史 */
const MAX_CHUNK = 500;
/** 太短的片段没有检索价值（比如只有一个标题） */
const MIN_CHUNK = 12;
/** 只认这两种文本格式 */
const FILE_PATTERN = /\.(md|txt)$/i;

const SEPARATOR = /[\s\p{P}\p{S}]+/gu;

function splitText(text) {
  const chunks = [];
  for (const block of text.split(/\r?\n\s*\r?\n/)) {
    const trimmed = block.trim();
    if (!trimmed) continue;

    if (trimmed.length <= MAX_CHUNK) {
      if (trimmed.length >= MIN_CHUNK) chunks.push(trimmed);
      continue;
    }

    // 超长段落按句末标点切，避免把一句话劈成两半
    let buffer = '';
    for (const sentence of trimmed.split(/(?<=[。！？!?\n])/)) {
      if (buffer && (buffer + sentence).length > MAX_CHUNK) {
        if (buffer.trim().length >= MIN_CHUNK) chunks.push(buffer.trim());
        buffer = '';
      }
      buffer += sentence;
    }
    if (buffer.trim().length >= MIN_CHUNK) chunks.push(buffer.trim());
  }
  return chunks;
}

/** 中文按二元组切，英文数字按词切 */
function tokenize(text) {
  const counts = new Map();
  const add = (token) => counts.set(token, (counts.get(token) ?? 0) + 1);

  for (const word of text.toLowerCase().split(SEPARATOR)) {
    if (!word) continue;
    if (/^[a-z0-9]+$/.test(word)) {
      if (word.length >= 2) add(word);
      continue;
    }
    for (let i = 0; i + 2 <= word.length; i += 1) add(word.slice(i, i + 2));
  }
  return counts;
}

function listFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && FILE_PATTERN.test(entry.name))
    .map((entry) => path.join(dir, entry.name))
    .sort();
}

/**
 * 本地知识库：把 data/knowledge/ 下的 md/txt 切片、建索引、按关键词检索。
 * 文件改动后自动重建，不用重启。
 */
export function createKnowledgeBase({ dir, log } = {}) {
  let cache = { stamp: '', docs: [], df: new Map(), files: 0 };

  function signature() {
    return listFiles(dir)
      .map((file) => {
        const stat = fs.statSync(file);
        return `${file}:${stat.mtimeMs}:${stat.size}`;
      })
      .join('|');
  }

  function load() {
    const stamp = signature();
    if (stamp === cache.stamp) return cache;

    const files = listFiles(dir);
    const docs = [];
    const df = new Map();

    for (const file of files) {
      const source = path.basename(file);
      for (const text of splitText(fs.readFileSync(file, 'utf8'))) {
        const tf = tokenize(text);
        for (const token of tf.keys()) df.set(token, (df.get(token) ?? 0) + 1);
        docs.push({ source, text, tf, length: text.length });
      }
    }

    cache = { stamp, docs, df, files: files.length };
    log?.info('知识库已加载', { files: files.length, chunks: docs.length });
    return cache;
  }

  return {
    /** 返回与 query 最相关的若干片段；没有相关资料时返回空数组 */
    search(query, topK = 3) {
      const { docs, df } = load();
      if (docs.length === 0 || topK <= 0) return [];

      const queryTokens = tokenize(String(query ?? ''));
      if (queryTokens.size === 0) return [];

      const total = docs.length;
      const scored = docs.map((doc) => {
        let score = 0;
        for (const [token, count] of queryTokens) {
          const freq = doc.tf.get(token);
          if (!freq) continue;
          const idf = Math.log((total + 1) / ((df.get(token) ?? 0) + 0.5));
          score += idf * Math.min(freq, 2) * Math.min(count, 2);
        }
        // 轻微长度惩罚，避免长片段总是压过短片段
        return { doc, score: score / (1 + Math.log(1 + doc.length / 300)) };
      });

      scored.sort((a, b) => b.score - a.score);
      const best = scored[0]?.score ?? 0;
      if (best <= 0) return [];

      return scored
        .filter((item) => item.score >= best * 0.3 && item.score > 0)
        .slice(0, topK)
        .map((item) => ({ source: item.doc.source, text: item.doc.text }));
    },

    get stats() {
      const current = load();
      return { files: current.files, chunks: current.docs.length };
    },
  };
}
