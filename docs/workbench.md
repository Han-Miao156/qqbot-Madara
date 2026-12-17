# 本机工作台

一个网页，改完即时生效，不用重启黑窗口。

## 打开

机器人启动后，终端会打印：

```
{"msg":"工作台已启动","url":"http://127.0.0.1:3000/?t=<WORKBENCH_TOKEN>"}
```

把 `<WORKBENCH_TOKEN>` 换成 `.env` 里的值，浏览器打开即可：

```
http://127.0.0.1:3000/?t=你的WORKBENCH_TOKEN
```

第一次打开后 token 会存进浏览器，之后直接访问 `http://127.0.0.1:3000/` 也行。

## 四个区

| 区 | 能改什么 | 生效时机 |
| --- | --- | --- |
| 运行状态 | 总开关、内容检查开关、回复字数、记忆条数、限流次数/窗口、知识库注入段数、温度、最大输出 | **保存即生效** |
| 人设 | `data/persona-extra.md` 全文 | 保存后下一条消息 |
| 知识库 | `data/knowledge/` 下所有 `.md`、`.txt` 的增删改 | 保存后下一条消息（自动重建索引） |
| 白名单 | 私聊用户 openid、群 group_openid | **保存即生效** |

页面右上角显示连接状态、历史条数、知识库片段数。每 15 秒自动刷新一次。

## 改的东西存在哪

- 运行时设置：`data/settings.json`，**只存和 `.env` 不同的项**；点「恢复 .env 默认」就清空
- 人设：`data/persona-extra.md`
- 知识库：`data/knowledge/*.md`
- 白名单：也进 `data/settings.json`（`allow`），`.env` 里的 `ALLOWED_USERS` / `ALLOWED_GROUPS` 作为默认值

`.env` 永远不会被页面改写，所以 AppSecret 之类的密钥不会因为误操作丢。

## 不能在这里改的

- `QQ_APP_ID` / `QQ_APP_SECRET`
- `MODEL_BASE_URL` / `MODEL_NAME` / `MODEL_API_KEY`
- `PORT`、`DB_PATH`

这些属于启动配置，仍然改 `.env` 再重启。工作台的「运行状态」区会把当前值和默认值并排显示。

## 安全

- 只监听 `127.0.0.1`，外网连不上
- 所有接口都要 `x-workbench-token`，没 token 一律 401
- **不要把 3000 端口做端口转发 / 内网穿透**。要远程管理，用 SSH 隧道：

```bash
ssh -L 3000:127.0.0.1:3000 user@server
```

然后本机浏览器开 `http://127.0.0.1:3000/`。

## 常见问题

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 打开是 `Cannot GET /` | 工作台没启动 | 看日志有没有「工作台已启动」；检查 `WORKBENCH_ENABLED` |
| 页面一直提示要 token | token 填错 | 看 `.env` 里 `WORKBENCH_TOKEN`，重新访问 `?t=...` |
| 接口返回 503 | `.env` 没配 `WORKBENCH_TOKEN` | 补一个随机串再重启 |
| 启动日志 `EADDRINUSE` | 3000 被占用 | 改 `PORT=3001`，或关掉占用程序 |
| 改了设置没反应 | 页面没保存成功 | 看右下角提示；刷新页面看数值是否变了 |