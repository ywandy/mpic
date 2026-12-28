# Mpic 开发与发布

[返回首页](../README.md) · [源码运行](#从源码运行测试与打包) · [静态官网](#预览和打包中文官网) · [发布与签名](#发布正式版与签名)

## 从源码运行、测试与打包

正式版构建时使用发布标签中的版本号。安装 Node.js 22.12 以上（建议 24）、Rust 1.90 以上稳定版和对应平台工具。macOS 需要 Xcode 命令行工具和 macOS SDK。Windows 需要 Visual Studio C++ Build Tools、Rust MSVC 工具链和 WebView2。

```sh
npm ci
npm run tauri dev
```

`npm run dev` 只启动 Vite，文件和媒体功能需要 Tauri 桌面进程。`npm run build` 检查 TypeScript 类型并构建前端到 `.build/web/`。用 `npm test` 和 `npm run test:rust` 运行前端与 Rust 测试。macOS 上的 `npm run test:desktop` 使用临时图库和真实窗口，需要支持 H.264 和 WebP 的 FFmpeg 生成样例。测试脚本通过 `MPIC_DISABLE_UPDATE_CHECK=1` 禁用联网更新检查。

在 macOS 上构建通用应用、ZIP 和 DMG，产物位于 `dist/`。[打包脚本](../Scripts/package.sh) 在未指定开发者签名时使用临时签名。

```sh
rustup target add aarch64-apple-darwin x86_64-apple-darwin
npm run package:mac
```

在 Windows x64 上执行 `npm run tauri -- build --bundles nsis --ci -- --locked`，安装包位于 `src-tauri/target/release/bundle/nsis/`。

[React 与 TypeScript 界面](../src/) · [Rust 与 Tauri 2 后端](../src-tauri/src/) · [macOS 原生桥接](../src-tauri/native/) · [测试](../Tests/)

历史验收记录见 [0.6.0](acceptance-0.6.0.md)、[0.5.0](acceptance-0.5.0.md)、[0.4.0](acceptance-0.4.0.md) 和 [首版](acceptance.md)。

## 预览和打包中文官网

[官网目录](../website/) 是独立静态站点，样片、截图和图标都随站点提供。可双击 `website/index.html` 预览，或在仓库根目录运行 `python3 -m http.server 8080 --bind 127.0.0.1 --directory website`，访问 `http://127.0.0.1:8080/`。

点击「体验选片」，按方向键切换样片，按 `P` 收藏、`X` 淘汰、`1` 至 `5` 打星。演示只使用随站点提供的样片，刷新页面即可重置。

[macOS 安装图解](../website/install-macos.html) 同时用作官网教程和 DMG 内的「安装说明.html」，需保留单文件离线访问能力。改动图解后，请同步更新 README 中的[图解截图](macos-install.png)。

提交官网修改后，以下命令从当前提交生成独立部署包。

```sh
mkdir -p dist
git archive --format=zip --output=dist/mpic-website.zip HEAD:website
```

把 ZIP 解到静态站点的根目录或子目录，保留 `assets/` 结构即可。包内不含应用安装包。直连和代理下载均指向 GitHub 最新正式版。截图由当前桌面前端加载样例数据生成，[样片来源](../website/credits.txt)随站点提供。

## 发布正式版与签名

[发布工作流](../.github/workflows/release.yml) 只在向 `ywandy/mpic` 推送新建的 `vX.Y.Z` 正式标签时触发，版本必须高于最新正式版。普通分支推送、PR 和预发布标签不会发版。[发布脚本](../Scripts/release.mjs) 在构建机上将标签版本写入 Tauri 配置、Cargo 包和锁文件，不回写主分支。

两平台都构建成功后，工作流对 `mpic.app.tar.gz` 和 Windows x64 安装包签名，验证文件和版本，生成 `latest.json`，将完整资产上传到草稿后发布。中断后先检查标签、草稿和资产。

签名私钥保存在 Actions Secret `TAURI_SIGNING_PRIVATE_KEY`，加密私钥的口令使用 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`。请安全备份私钥，客户端只放公钥。更新包签名与 Apple 开发者签名、公证及 Windows 代码签名相互独立。

## 在后台验证照片缩放

安装 FFmpeg 后运行 `npm run test:viewer`。脚本在临时目录生成 2400 万像素的 JPG 和 TIFF，使用独立图库并关闭联网更新。测试窗口隐藏且不可聚焦，macOS 同时禁用应用激活。测试验证缩放、高清纹理接管、Z 键恢复和解码中换图，需要可用的 Metal 或 DX12 设备。隐藏窗口不适合测量显示帧率。

`cargo test --locked --manifest-path src-tauri/Cargo.toml viewer::renderer::tests::offscreen_pixels -- --ignored --exact` 在 GPU 上验证分块边界和裁切，不创建窗口。
