@echo off
chcp 65001 >nul
cd /d "%~dp0"
title 高中数理化私教桌面 App 服务台

where node >nul 2>nul
if %errorlevel% neq 0 (
    echo [错误] 未检测到 Node.js，请先安装 Node.js v22+ 后重试。
    pause
    exit /b 1
)

if not exist "node_modules\katex" (
    echo [首次运行] 正在安装本地公式引擎与二维码组件...
    call npm install
    if %errorlevel% neq 0 (
        echo [错误] 依赖安装失败，请检查网络。
        pause
        exit /b 1
    )
)

echo.
echo 正在启动【高中数理化私教桌面系统】...
echo 关闭本窗口即可停止服务。
echo.
node --no-warnings server/index.mjs --open
pause
