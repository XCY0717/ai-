@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在启动 折中费雷达 · Zhonghuan AI MVP ...
start "" "http://127.0.0.1:3080"
node server.js
pause
