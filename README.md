# mpic 0.5.0

mpic 是基于 Tauri 2、Rust、React 和 TypeScript 的离线图片与视频查看器。macOS 14 及以上版本可用，通用应用包同时包含 Apple 芯片和 Intel 架构。

## 安装与打开

1. 双击 `dist/mpic-macOS-universal.dmg`，将窗口中的 `mpic.app` 拖到 `Applications`（应用程序）快捷方式。复制完成后推出 `mpic` 磁盘，从“应用程序”启动 mpic。升级前请先退出旧版。
2. 在 Finder 中右键点击一张图片或一个视频，选择“打开方式”中的 mpic。也可以直接将文件拖入 mpic 窗口。
3. 要改变某类文件的默认应用，打开菜单“mpic → 设置与默认打开方式…”，选择文件格式，点击“设为默认应用”，按系统提示确认。也可以在 Finder 中选择文件，按 `⌘I`，在“打开方式”中选 mpic 并点“全部更改…”。不同格式需分别设置。

本地包使用临时签名，未经 Apple 公证。从其他设备下载时 Gatekeeper 可能提示无法验证开发者。请只使用来自可信来源的构建，也可以在本机从源码构建。

## 从 0.4 升级

先退出旧版，再从 DMG 安装新版本。首次启动时，如果新图库还不存在，mpic 会只读导入旧版的文件夹、浏览位置、偏好、最近浏览、收藏和星级。新图库保存在 `~/Library/Application Support/com.ywandy.mpic/library.json`。同一时间只允许一个实例写入。

原来的 `~/Library/Preferences/com.ywandy.mpic.plist` 和 `~/Library/Application Support/mpic/` 中的标记文件继续保留。暂时离线的照片会在后续启动时重新核验。若导入报错，保留原文件并检查访问权限和磁盘连接。回退到 0.4 时沿用旧数据，0.5 中新增的变更不会同步回旧版。旧版源代码对应 Git 提交 `e1a3eb1`。

## 浏览

- 打开一张图片即可按自然文件名顺序浏览同目录。Finder 多选、拖入或用打开面板选中多份文件时，浏览范围限定为这批文件。这样的临时浏览不会自动加入图库或历史。
- 选择“添加文件夹”可添加多个根目录。侧栏箭头展开一级，点击目录名切换。勾选“包含子文件夹”才会递归浏览。支持通过 Finder 挂载的磁盘、读卡器和网络位置。文件变化或磁盘重连后按 `⌘R` 刷新。右键移除图库入口会保留原文件。
- `⌘F` 搜索当前范围中的文件名，可配合类型、星级、标记、相机、镜头和日期筛选。按名称、大小、修改时间或拍摄时间排序。读取拍摄信息需要时间，缺失值列入“未知”。右上角切换网格与瀑布流，底栏调节缩略图大小。
- 单击选中，`⌘` 点选增减，`⇧` 连选。双击打开一项。选中多张后按回车可以只看选中项，按 `Esc` 返回原来的结果集。选片前可在设置中开启“收藏或淘汰后自动切到下一张”。
- 看图时双击在适屏和 100% 原始像素之间切换。按住 `Z` 或长按鼠标检查细节。滚轮默认围绕指针缩放，可在设置里改成切图。触控板可捏合缩放、放大后平移、适屏时水平轻扫。视频使用系统播放控件，打开时暂停。

## 选片和原件

- 同一目录唯一同名的 RAW 和 JPG 默认合并，图库计作一项。直接打开 RAW 时优先显示指定文件。在信息栏或右上角菜单切换 JPG、RAW，也可分开显示。配对有歧义或两份标记冲突时保留独立项目。
- 收藏和淘汰互斥，星级单独记录。标记保存在本机图库，原件和 EXIF 保持原样。图库可记录最近 100 项，右键“最近浏览”可清空历史，设置里可关闭记录。
- 通过底栏或 `⌘E` 导出副本。可选择只导出主文件，或同时导出配对 RAW。确认清单、目标目录和重名处理后开始。重名可自动编号或跳过。发生中断时可继续未完成项、仅重试失败项。
- 在图库复制或拖出所选文件。单张看图时可复制完整图片。粘贴会优先打开文件引用，纯剪贴板图片在临时目录预览，离开时清理。可用“另存副本”保留。

| 快捷键 | 操作 |
| --- | --- |
| `⌘O` / `⇧⌘O` | 打开文件 / 添加文件夹 |
| `⌘F` / `⌘A` | 搜索当前范围 / 全选筛选结果 |
| `P` / `X` / `U` | 收藏 / 淘汰 / 清除标记 |
| `1` 到 `5` / `0` | 评星 / 清除星级 |
| `⌘Z` / `⌘E` | 撤销标记或评分 / 导出副本 |
| `⌘C` / `⇧⌘C` / `⌘V` | 复制 / 复制路径 / 粘贴 |
| `F` / `Esc` | 进入或退出沉浸 / 优先退出沉浸，再返回图库 |
| `Z` / `⌘2` | 按住局部检查 / 原始像素 |
| `←` / `→` | 上一项 / 下一项 |
| `↑` / `↓` | 图库按行移动，看图时逐项移动 |
| `Return` / `Esc` | 打开选中项 / 返回图库 |
| `空格` | 图库打开选中项，视频播放或暂停 |
| `+` / `−` / `⌘0` | 放大 / 缩小 / 适合窗口 |
| `⌘I` | 显示或隐藏文件信息与 EXIF |
| `⌃⌘F` | 切换全屏 |
| `⌘,` | 设置默认打开方式 |

## 格式与限制

macOS 图片支持 JPEG、PNG、GIF、TIFF、BMP、WebP、HEIC、HEIF 和 AVIF，视频支持 MP4、MOV、M4V。可识别 DNG、ARW、CR2、CR3、NEF、RAF、RW2。图片解码依赖 ImageIO，视频使用系统 WebView 的媒体能力。RAW 支持情况取决于系统与相机型号，视频容器内的具体编码也会影响播放。动图和多页图片以静态预览为主。

缩略图长边最多 420 像素，适屏预览最多 2048 像素，空闲时预读相邻图片。100% 查看按显示器物理像素定位，原图解码有 320 MiB 估算预算，超限时保留适屏预览。导出直接复制原文件。

## 构建与验证

安装 Node.js 22.12 以上版本、Rust 稳定工具链和平台构建工具。开发时建议使用 Node.js 24 以上版本。macOS 需要 Xcode 命令行工具和 macOS SDK。使用 `npm ci` 安装锁定的依赖，然后启动桌面应用。

```sh
npm ci
npm run tauri dev
```

`npm run dev` 单独启动 Vite，文件和媒体操作需要 Tauri 桌面进程提供的接口。`npm run build` 做 TypeScript 类型检查并将前端输出到 `.build/web/`，与安装包目录隔离。

```sh
npm test
npm run test:rust
npm run test:desktop
```

`test:desktop` 在 macOS 中打开真实的 Tauri 测试窗口，使用临时图库和样例文件。它需要支持 H.264 和 WebP 的 `ffmpeg` 来生成样本。日常浏览和正式打包不需要 FFmpeg。

### macOS 打包

若使用 rustup，可安装两个 Mac 目标后打包。

```sh
rustup target add aarch64-apple-darwin x86_64-apple-darwin
npm run package:mac
open dist/mpic-macOS-universal.dmg
```

`npm run package:mac` 调用 `Scripts/package.sh`，从 Tauri 生成的通用应用构建 `dist/mpic.app`、`dist/mpic-macOS-universal.zip` 和 `dist/mpic-macOS-universal.dmg`。脚本通过 `hdiutil` 创建并校验压缩只读映像。缺少开发者签名时使用本地临时签名。

### Windows 构建

需要 Windows、Visual Studio C++ Build Tools、WebView2 和 Rust MSVC 工具链。在 Windows 上执行 `npm ci`、`npm run tauri dev` 或 `npm run tauri build`。当前 Windows x64 已通过 Rust 交叉类型检查，安装包和实际运行仍待验证。非 Mac 图片解码使用 Rust `image`，视频依赖 WebView2。系统默认应用由 Windows 设置管理，拖出原件、RAW 和 HEIC 解码能力与 Mac 有差异。

## 代码结构

- `src/` 包含 React 视图、选片状态、图库布局和 TypeScript 命令接口。
- `src-tauri/src/` 包含 Rust/Tauri 入口、目录与媒体协议、文件身份校验、迁移、持久化和导出。
- `src-tauri/native/` 包含 macOS 的 ImageIO、AVFoundation、AppKit 和旧版文件身份适配。旧版 SwiftUI 运行时已移除。
- `Tests/` 包含前端行为和桌面窗口测试。Rust 单测随模块维护。

详细结果见 [0.5.0 验收记录](docs/acceptance-0.5.0.md)。历史版本见 [0.4.0 验收记录](docs/acceptance-0.4.0.md) 和 [首版验收记录](docs/acceptance.md)。
