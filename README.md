# qq-bot

QQ 官方机器人 + 大模型角色聊天，第一版只做「私聊 / 群聊 @ → 模型回复」的最小闭环。

只使用 QQ 开放平台官方能力（WebSocket 事件 + HTTP v2 接口），不做协议端、Hook、Cookie 或扫码登录。

## 进度

| 步骤 | 内容                                                        | 状态 |
| ---- | ----------------------------------------------------------- | ---- |
| 0    | 脚手架、依赖、ESLint/Prettier、`.gitignore`、`.env.example` | 完成 |
| 1    | 配置校验层 `src/config.js` + 结构化脱敏日志 `src/logger.js` | 完成 |
| 2    | QQ WebSocket 连接与事件接收                                 | 完成 |
| 3    | 白名单（默认拒绝，私聊/群分别判定）                         | 完成 |
| 4    | 「你好」固定回复闭环                                        | 完成 |
| 5    | 接入大模型（OpenAI 兼容接口 + 角色设定）                    | 完成 |
| 6    | SQLite 保存最近对话（会话隔离 + msg_id 去重）               | 完成 |
| 7    | 限流、总开关、内容检查、异常兜底                            | 完成 |
| 8    | 部署说明与排错手册（`docs/`）                               | 完成 |
| 9    | 本机网页工作台（改设置/人设/知识库/白名单，即时生效）       | 完成 |

## 环境要求

- Node.js >= 24（用到了内置 `fetch`、`WebSocket`、`node:sqlite`）
- 无需安装任何原生编译工具

## 快速开始

```powershell
cd qq-bot
npm.cmd install
Copy-Item .env.example .env      # 然后填写 QQ_APP_ID / QQ_APP_SECRET / MODEL_API_KEY
npm.cmd run dev
```

日常使用直接双击 `start.bat` 即可（关掉窗口就停）。

Windows PowerShell 若提示「禁止运行脚本」，是因为 `npm.ps1` 被执行策略拦截，改用 `npm.cmd` 即可。

## 文档

- [部署与长期运行](docs/deploy.md)：Windows 开机自启、pm2、Linux systemd、备份与更新
- [排错手册](docs/troubleshooting.md)：错误码、收不到消息、发送失败、模型报错
- [本机工作台](docs/workbench.md)：网页改设置、人设、知识库、白名单

## 常用命令

| 命令                      | 作用                                     |
| ------------------------- | ---------------------------------------- |
| `npm.cmd start`           | 启动服务                                 |
| `npm.cmd run dev`         | 启动并在改动后自动重启（`node --watch`） |
| `npm.cmd run lint`        | ESLint 检查                              |
| `npm.cmd run format`      | Prettier 格式化                          |
| `npm.cmd test`            | 内置测试（`node --test`）                |
| `npm.cmd run check:qq`    | 只验证 QQ 凭证能否换到 access_token      |
| `npm.cmd run check:model` | 只验证模型地址 / 名字 / 密钥是否可用     |

## 目录

```
src/
  index.js        入口
  config.js       环境变量读取与校验
  logger.js       结构化日志 + 脱敏
  qq/             QQ 连接、事件、发消息（步骤 2、4）
  ai/             模型调用、提示词、安全检查（步骤 5）
  memory/         SQLite 会话与历史（步骤 6）
  middleware/     白名单、限流、开关（步骤 3、7）
  handlers/       消息编排
  persona/        角色核心设定
```

## 安全约定

- `AppSecret`、`MODEL_API_KEY`、`access_token` 只存在于后端环境变量与内存中，不写日志、不入库、不进 Git。
- 用户消息中出现的 `model` / `baseUrl` / `apiKey` 一律忽略，模型配置只由后端决定。
- 白名单默认全拒绝。

## 改人设

只需改 `data/persona-extra.md`（已有模板，HTML 注释不会发给模型）。保存后**不用重启**，下一条消息就用新设定，日志会出现 `角色设定已加载`。

拼装顺序固定为：

```
src/persona/core.md（核心身份 + 安全边界，随代码走）
  → data/persona-extra.md（你的补充设定，最多 4000 字）
    → 输出要求尾注（不可覆盖）
```

补充设定只能往后面加，盖不掉核心设定与安全规则；想连核心身份一起换，直接改 `src/persona/core.md`，但「边界」那一节建议保留。

改完想立即验证，可看日志里的 `coreChars` / `extraChars` 是否变化。

## 知识库

把设定资料（`.md` / `.txt`）丢进 `data/knowledge/`，机器人会按关键词检索最相关的几段，注入到提示词里。文件改动后自动重建索引，不用重启。

```markdown
# 人物关系

宇智波带土：斑救过他，也把他当成执行月之眼的棋子。
```

- 一段一个主题，用空行分段；单段超过 500 字会按句号切开
- 检索用「中文字二元组 + 英文单词」打分，问「今天天气」这类无关问题时不会硬塞资料
- 每次最多注入 `KNOWLEDGE_TOP_K` 段（默认 3，设 0 即关闭）
- 日志里的 `knowledgeChunks` 就是本次命中了几段

终端里可以直接试，不用开 QQ：

```powershell
npm.cmd run preview -- "月之眼是什么"
```
