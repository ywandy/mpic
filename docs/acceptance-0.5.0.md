# mpic 0.5.0 技术栈迁移验收

2026-12-15 在 Apple 芯片 Mac 上完成。系统为 macOS 26.5.2。构建使用 Rust 1.95.0、Tauri 2.13.1、React 19.3.1、TypeScript 5.9.3、Vite 7.3.8 和 Node.js 26.13.1。

## 复现与结果

| 检查 | 结果 |
| --- | --- |
| `npm run build` | TypeScript 严格类型检查和 Vite 生产构建通过 |
| `npm test` | 7 项通过，覆盖浏览范围、配对、过滤、多选、物理像素、平移和轻扫 |
| `npm run test:rust` | 22 项通过，覆盖目录、文件版本、访问范围、迁移、撤销、导出、媒体和视频 Range 请求 |
| `cargo test --manifest-path src-tauri/Cargo.toml --release --locked --features custom-protocol` | 生产配置下 22 项通过 |
| `cargo clippy --manifest-path src-tauri/Cargo.toml --release --locked --features custom-protocol --all-targets -- -D warnings` | 通过，Rust 格式检查通过 |
| `npm run test:desktop` | 14 个窗口检查点通过，包括 JPEG、目录扫描、EXIF、原像素、沉浸、PNG、视频元信息、播放和定位、图库、四种缩略图、收藏、撤销及导出确认页 |
| `npm run package:mac` | 构建通用 `.app`、ZIP 和 DMG。只读挂载 DMG，检查 Applications 快捷方式，模拟复制安装。解压及拖出的副本均通过签名、双架构和二进制比对 |
| Windows x64 | 从 Mac 对 `x86_64-pc-windows-msvc` 目标执行 `cargo check --release --locked --features custom-protocol` 通过。尚未在 Windows 上链接、运行或验收安装包 |

macOS 正式包使用隔离 HOME 测试。通过 Launch Services 冷启动后，再次传入图片及视频，保持单个进程。`NSWorkspace` 对 19 种声明类型均返回 mpic。旧版默认应用设置未被更改。

## 数据安全与消融实验

在临时目录用 Swift 生成旧版 plist 样本验证格式，另有独立 Rust 回归测试覆盖只读迁移、损坏输入、离线身份重验与同名替换。写入使用独立 JSON、进程锁和原子替换。配对两份原件共享修改前的星级与标记，撤销恢复各自历史状态。核验导出目标身份，重名副本保留或跳过。所有测试使用生成的媒体和临时目录。

完成迁移后，移除旧 SwiftUI 入口、Swift Package 与旧脚本依赖，重新运行窗口及安装包验收。现在只有一个前端和一个 Tauri 主进程。Mac 的系统解码、默认应用、旧文件身份和原生拖动保留轻量平台适配。文件读取按已打开或已扫描的媒体授权，视频以分段协议读取。保留原图像素时避免再次有损编码。

## 交付边界

本次提供本地临时签名，未经 Developer ID 签名和 Apple 公证。Intel 目标已构建，尚未在 Intel 真机运行。相机实拍 RAW、实体 SD 卡与 NAS、系统默认打开方式的最终确认、跨应用拖出及触控板手感尚未逐项实测。Windows 的媒体解码、文件拖出及默认应用集成仍需独立验收。旧版的性能基准仅对应 Swift 版本。
