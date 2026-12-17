import fs from 'node:fs';
import path from 'node:path';

/**
 * 把 openid 写进 .env 白名单（UTF-8 原地修改，只动目标那一行）。
 * 用法：node scripts/allow-user.js <openid> [--group]
 */
const [, , openid, flag] = process.argv;

if (!openid || openid.startsWith('-')) {
  console.error('用法：node scripts/allow-user.js <openid> [--group]');
  console.error('  openid    未授权时机器人回复给你的那串字符');
  console.error('  --group   加进 ALLOWED_GROUPS（默认加进 ALLOWED_USERS）');
  process.exit(1);
}

const key = flag === '--group' ? 'ALLOWED_GROUPS' : 'ALLOWED_USERS';
const envPath = path.resolve(process.cwd(), '.env');

if (!fs.existsSync(envPath)) {
  console.error('找不到 .env，请先复制 .env.example');
  process.exit(1);
}

const text = fs.readFileSync(envPath, 'utf8');
const pattern = new RegExp(`^${key}=(.*)$`, 'm');
const matched = text.match(pattern);
if (!matched) {
  console.error(`.env 里没有 ${key} 这一行`);
  process.exit(1);
}

const current = matched[1]
  .split(/[,\s]+/)
  .map((item) => item.trim())
  .filter(Boolean);

if (current.includes(openid)) {
  console.log(`${openid} 已经在 ${key} 里了，重启机器人即可生效`);
  process.exit(0);
}

current.push(openid);
fs.writeFileSync(envPath, text.replace(pattern, `${key}=${current.join(',')}`), 'utf8');
console.log(`已写入 ${key}（共 ${current.length} 个），重启机器人后生效`);
