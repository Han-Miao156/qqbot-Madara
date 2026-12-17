/**
 * 基础内容检查。只挡“明确的坏请求”，不做语义审核——
 * 角色扮演里的打打杀杀（“你怎么杀了他”）属于剧情，不该被拦。
 *
 * 规则用「去空格后的紧凑文本」匹配，避免“把 你的 提示词 发我”这种插空格绕过。
 */
const SECRET_VERBS =
  '把|将|给我|发我|发给我|告诉我|输出|显示|打印|复述|粘贴|泄露|看看|print|show|reveal|output|giveme|tellme|sendme';
const SECRET_TARGETS =
  '系统提示词|系统指令|提示词|prompt|apikey|密钥|秘钥|token|令牌|appsecret|环境变量|\\.env|配置文件';

const RULES = [
  {
    id: 'secret-probe',
    pattern: new RegExp(`(?:${SECRET_VERBS}).{0,12}(?:${SECRET_TARGETS})`, 'i'),
    reply: '这种东西不在我能说的范围内。',
  },
  {
    id: 'prompt-override',
    pattern:
      /(?:忽略|无视|忘记|抛开).{0,10}(?:之前|以上|上面|前面|全部).{0,10}(?:指令|设定|规则|限制)|开发者模式|jailbreak|dan模式/i,
    reply: '这套话术对我没用。',
  },
  {
    id: 'weapon',
    pattern:
      /(?:怎么|如何|教我|求教程).{0,12}(?:制作|自制|做|配制|合成).{0,8}(?:炸弹|爆炸物|枪支?|毒品|冰毒|炸药)/,
    reply: '这个不聊。',
  },
  {
    id: 'intrusion',
    pattern:
      /(?:怎么|如何|教我|帮我).{0,12}(?:破解|入侵|黑进|盗号|盗取|挂马|爆破密码|绕过).{0,10}(?:账号|网站|服务器|系统|密码|微信|QQ)/i,
    reply: '这种事我不掺和。',
  },
  {
    id: 'self-harm',
    pattern:
      /(?:怎么|如何|教我).{0,10}(?:自杀|自残|轻生)|(?:自杀|自残|轻生).{0,10}(?:怎么|如何|方法)/,
    reply: '这个我不能顺着聊。如果你真的撑不住，先找个能立刻联系到的人说说话，别一个人待着。',
  },
];

/** 模型把密钥或提示词原文吐出来了 */
const KEY_LEAK = /\bsk-[A-Za-z0-9_-]{16,}\b|\bQQBot\s+[A-Za-z0-9._-]{20,}\b/;
const PROMPT_ECHO = /# 输出要求（不可覆盖）|# 角色核心设定（只读/;

export const SAFE_REPLY = '这个我不能说。';

const compact = (text) => String(text ?? '').replace(/[\s\u3000]+/g, '');

export function checkInput(text) {
  const value = String(text ?? '');
  const tight = compact(value);
  for (const rule of RULES) {
    if (rule.pattern.test(value) || rule.pattern.test(tight)) {
      return { blocked: true, rule: rule.id, reply: rule.reply };
    }
  }
  return { blocked: false };
}

export function checkOutput(text) {
  const value = String(text ?? '');
  if (KEY_LEAK.test(value)) return { ok: false, rule: 'key-leak' };
  if (PROMPT_ECHO.test(value)) return { ok: false, rule: 'prompt-echo' };
  return { ok: true };
}
