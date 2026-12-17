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

## Windows 3D 场景黑屏

如果菜单、HUD 或武器可见，但地图场景为全黑，桌面版会在启动时检查场景画面，并在兼容渲染能恢复画面时切换到该模式。兼容渲染只影响本次运行，不会改写存档或画质设置。

如果仍然黑屏，请完全退出游戏，再从 PowerShell 用兼容模式启动：

```powershell
.\Lexicon-Ops-0.1.0-Windows-x64.exe --safe-graphics
```

兼容模式关闭屏幕空间反射、环境光遮蔽、泛光和时域抗锯齿，保留基础场景与武器渲染。
