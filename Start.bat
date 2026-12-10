@echo off
chcp 65001 >nul
setlocal EnableExtensions
title LEXICON OPS · 词锋行动
cd /d "%~dp0"

rem 固定端口：浏览器存档按「地址+端口」保存，端口变了存档就看不到了
set "PORT=5280"
set "URL=http://localhost:%PORT%/"
set "OPEN=--open"
if /i "%~1"=="nobrowser" set "OPEN="

echo.
echo   ==============================================
echo      LEXICON OPS · 词锋行动    一键启动
echo   ==============================================
echo.

rem ---------------------------------------------------------------- 1. Node.js
where node >nul 2>nul
if errorlevel 1 (
  echo [错误] 没有找到 Node.js。
  echo        请先安装 Node.js 22 LTS：https://nodejs.org/  安装后重新运行本脚本。
  goto :fail
)
for /f "tokens=1,2 delims=v." %%a in ('node -v') do (set "NMAJ=%%a" & set "NMIN=%%b")
set "NODE_OK=1"
if %NMAJ% LSS 20 set "NODE_OK="
if %NMAJ% EQU 20 if %NMIN% LSS 19 set "NODE_OK="
if %NMAJ% EQU 21 set "NODE_OK="
if %NMAJ% EQU 22 if %NMIN% LSS 12 set "NODE_OK="
if not defined NODE_OK (
  echo [错误] Node.js v%NMAJ%.%NMIN% 版本过旧，需要 20.19 以上或 22.12 以上。
  echo        请到 https://nodejs.org/ 安装最新 LTS 版本。
  goto :fail
)
echo [1/4] Node.js v%NMAJ%.%NMIN%  OK

rem ---------------------------------------------------------------- already running?
netstat -ano | findstr /r /c:":%PORT% .*LISTENING" >nul
if not errorlevel 1 (
  curl.exe -s "%URL%" | findstr /c:"LEXICON OPS" >nul
  if errorlevel 1 (
    echo [错误] 端口 %PORT% 已被其他程序占用，请关闭该程序后再试。
    goto :fail
  )
  echo       游戏服务器已经在运行，直接打开：%URL%
  if defined OPEN start "" "%URL%"
  ping -n 4 127.0.0.1 >nul
  exit /b 0
)

rem ---------------------------------------------------------------- 2. dependencies and data
if not exist "node_modules\vite\package.json" (
  echo [2/4] 首次运行：正在安装依赖，需要联网，约 1-2 分钟……
  call npm install --no-fund --no-audit
  if errorlevel 1 (
    echo [错误] 依赖安装失败，请检查网络后重试。
    goto :fail
  )
) else (
  echo [2/4] 依赖已安装  OK
)
if not exist "public\data\lexicon.json" (
  echo [错误] 缺少词库文件 public\data\lexicon.json，请按 README「数据与资源再生成」一节生成。
  goto :fail
)
if not exist "public\assets\hdri\sky.hdr" (
  echo       缺少美术资源，正在从 Poly Haven 下载，约 560 MB……
  call npm run assets
  if errorlevel 1 (
    echo [错误] 美术资源下载失败，请检查网络后重试。
    goto :fail
  )
)

rem ---------------------------------------------------------------- 3. build only when something changed
set "NEED_BUILD="
if not exist "dist\index.html" set "NEED_BUILD=1"
if not defined NEED_BUILD (
  powershell -NoProfile -ExecutionPolicy Bypass -Command "$t = (Get-Item 'dist\index.html').LastWriteTime; $n = Get-ChildItem 'src','public','index.html','package.json','vite.config.ts' -Recurse -File | Where-Object { $_.LastWriteTime -gt $t } | Select-Object -First 1; if ($n) { exit 1 } else { exit 0 }"
  if errorlevel 1 set "NEED_BUILD=1"
)
if defined NEED_BUILD (
  echo [3/4] 检测到更新，正在构建游戏，约 10-40 秒……
  call npm run build
  if errorlevel 1 (
    echo [错误] 构建失败，请把上面的错误信息发给开发者。
    goto :fail
  )
) else (
  echo [3/4] 游戏文件已是最新  OK
)

rem ---------------------------------------------------------------- 4. serve and open the browser
echo [4/4] 启动游戏服务器：%URL%
echo.
echo       浏览器会自动打开游戏；如果没有，请手动访问 %URL%
echo       推荐使用 Chrome 或 Edge 浏览器。
echo       游戏期间请保持本窗口开启，关闭本窗口即退出游戏服务器。
echo       存档保存在浏览器里并与该地址绑定，请始终用本脚本启动。
echo.
call npm run preview -- --port %PORT% --strictPort %OPEN%
echo.
echo 游戏服务器已停止。
pause
exit /b 0

:fail
echo.
pause
exit /b 1
