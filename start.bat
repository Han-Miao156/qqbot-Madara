@echo off
chcp 65001 >nul
cd /d "%~dp0"
title QQ Bot

echo ==================================
echo   QQ Bot 启动中...
echo ==================================
echo.

if not exist ".env" goto noenv

node --version
node src/index.js

echo.
echo [机器人已退出] 上面是最后的日志，按提示排查。
pause
goto end

:noenv
echo [错误] 找不到 .env
echo 请先复制 .env.example 为 .env，并填好 QQ_APP_ID / QQ_APP_SECRET / MODEL_API_KEY
pause

:end