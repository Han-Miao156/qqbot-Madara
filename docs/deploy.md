# 部署与长期运行

## 前提

- Node.js >= 24（`node -v` 确认）
- 已经能跑通：`npm.cmd run check:qq` 和 `npm.cmd run check:model` 都返回 OK
- `.env` 填好，且不要提交到 Git

## 本机 Windows：日常使用

双击 `start.bat` 即可。窗口开着机器人在线，关掉即下线。窗口里的日志建议留着，出问题直接看最后几行。

### 开机自启（任务计划程序）

1. Win + R → `taskschd.msc`
2. 右侧「创建基本任务」→ 名称 `QQ Bot`
3. 触发器选「计算机启动时」
4. 操作选「启动程序」：
   - 程序：`C:\path\to\qq-bot\start.bat`
   - 起始于：`C:\path\to\qq-bot`
5. 完成后右键任务 →「属性」→ 勾选「不管用户是否登录都要运行」

注意：任务计划启动的窗口在后台，看不到日志。要排查就先手动双击 `start.bat`。

### 后台常驻（推荐 pm2）

```
npm.cmd i -g pm2
cd C:\path\to\qq-bot
pm2 start src/index.js --name qq-bot --cwd C:\path\to\qq-bot
pm2 logs qq-bot
pm2 restart qq-bot
pm2 save
pm2-startup install
```

**不要同时用 pm2 和 start.bat**：一个机器人账号同时只能有一条连接，两个实例会互相踢掉，表现是反复断线、消息时回时不回。

检查是不是开了两个：

```powershell
Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -like '*src/index.js*' } |
  Select-Object ProcessId, CreationDate, CommandLine
```

多于一个就全关掉，只留一个。

## Linux 服务器（systemd）

```ini
# /etc/systemd/system/qq-bot.service
[Unit]
Description=QQ Bot
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=qqbot
WorkingDirectory=/opt/qq-bot
ExecStart=/usr/bin/node src/index.js
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now qq-bot
sudo journalctl -u qq-bot -f
```

服务器上不需要公网 IP、不需要域名、不需要 HTTPS——用的是 WebSocket 出站长连接。

## 数据与备份

- `data/bot.db`：全部对话历史（WAL 模式，同目录还有 `-wal`、`-shm`）
- `data/persona-extra.md`：人设设定
- `data/knowledge/`：知识库资料

备份就是复制整个 `data/` 目录。恢复时停掉机器人、覆盖回去、再启动。

清空历史（测试数据太多时）：

```powershell
# 先停掉机器人
Remove-Item data\bot.db* -Force
```

## 更新代码

1. 停掉机器人（关窗口 / `pm2 stop qq-bot`）
2. 覆盖 `src/` 下的文件
3. `npm.cmd install`（依赖有变化时）
4. `npm.cmd test`（应当全绿）
5. 重新启动

`.env` 和 `data/` 不会被覆盖。

## 日志

默认输出到窗口。想落文件，先建 `logs` 目录，然后：

```powershell
node src/index.js *>> logs\bot.log
```

日志里不会出现 AppSecret、API Key、消息正文，只有长度、耗时、错误码。要更详细就临时把 `LOG_LEVEL=debug`。
