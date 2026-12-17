# Windows 单 EXE 发布

使用 Electron portable x64 打包完整 Vite dist 和 public 游戏资源，无需另装 Node.js。单 EXE 分发，运行时解压到临时目录。桌面 IndexedDB 存档与浏览器存档独立。

main push 和手动运行发布预览版，v* 标签发布正式版，PR 仅构建。

本地构建：
```powershell
npm ci
npm test
npm run build
node desktop/verify-build.mjs
npm install --prefix desktop --no-audit --no-fund
npm run dist:win --prefix desktop
```

产物位于 release-build/。未签名，可能触发 SmartScreen。首次发布后仍需真实 Windows 启动、地图、音频及存档验证。
