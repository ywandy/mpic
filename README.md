<p align="center">
  <img src="src-tauri/icons/shiguang.png" width="96" height="96" alt="">
</p>

<h1 align="center">Mpic · 看图与选片</h1>

<p align="center">
  <strong>看清细节，选出好片。</strong>
</p>

<p align="center">
  离线浏览照片和视频，用星级筛选，按需成对导出 JPG 和 RAW。
</p>

<p align="center">
  <a href="https://github.com/ywandy/mpic/releases/latest"><img height="18" alt="最新正式版" src="https://img.shields.io/github/v/release/ywandy/mpic?label=Release&amp;color=7953a4"></a>
  <a href="#下载与安装"><img height="18" alt="macOS 14 及以上" src="https://img.shields.io/badge/macOS-14%2B-323043?logo=apple&amp;logoColor=white"></a>
  <a href="#下载与安装"><img height="18" alt="Windows x64" src="https://img.shields.io/badge/Windows-x64-236db4"></a>
</p>

<p align="center">
  <a href="#下载与安装"><strong>下载</strong></a> ·
  <a href="#macos-首次打开">安装图解</a> ·
  <a href="docs/usage.md">使用指南</a> ·
  <a href="docs/development.md">开发</a> ·
  <a href="https://github.com/ywandy/mpic/issues">反馈</a>
</p>

![Mpic 图库中的六张样片，显示 RAW 与 JPG 配对、收藏和星级](website/assets/mpic-gallery.jpg)

## 下载与安装

| 平台 | [直连](https://github.com/ywandy/mpic/releases/latest) | 代理 |
| --- | :---: | :---: |
| macOS 14+ | [DMG](https://github.com/ywandy/mpic/releases/latest/download/mpic-macOS-universal.dmg) · [ZIP](https://github.com/ywandy/mpic/releases/latest/download/mpic-macOS-universal.zip) | [DMG](https://gh-pxy.ywandy.top/https://github.com/ywandy/mpic/releases/latest/download/mpic-macOS-universal.dmg) · [ZIP](https://gh-pxy.ywandy.top/https://github.com/ywandy/mpic/releases/latest/download/mpic-macOS-universal.zip) |
| Windows x64 | [EXE](https://github.com/ywandy/mpic/releases/latest/download/mpic-windows-x64-setup.exe) | [EXE](https://gh-pxy.ywandy.top/https://github.com/ywandy/mpic/releases/latest/download/mpic-windows-x64-setup.exe) |

- **macOS** 适用于 Apple 芯片和 Intel 机型。
- **Windows** 运行下载的 `.exe`，按向导安装。需 WebView2。
- **已有旧版？** 从「Mpic → 检查更新…」升级，或退出应用后手动安装。

### macOS 首次打开

打开 DMG 或解压 ZIP，将 **Mpic.app** 拖到「应用程序」（Applications），复制完成后从「应用程序」启动。

当前版本尚未通过 Apple 公证。看到 **「Apple 无法验证」** 时，请先到[官方发布页](https://github.com/ywandy/mpic/releases/latest)核对来源，确认信任后再操作。

1. 点提示框左侧的 **「完成」**，保留应用。
2. 打开苹果菜单 → **系统设置 → 隐私与安全性**。
3. 滚动到「安全性」，找到 **Mpic**，点 **「仍要打开」**，按提示验证并确认。

<details>
<summary><strong>展开安装图解 · 找不到「仍要打开」？</strong></summary>

![macOS 安装示意图，依次选择完成、隐私与安全性、仍要打开](docs/macos-install.png)

该按钮通常只保留约一小时。再次尝试启动 Mpic，再返回「隐私与安全性」。如果系统提示含有恶意软件、会损坏电脑或文件已损坏，请停止安装。[Apple 安全说明](https://support.apple.com/zh-cn/guide/mac-help/mh40616/mac)

</details>

## 第一次选片

1. **浏览照片**　拖入文件夹，切换网格或瀑布流。同名 JPG 和 RAW 可以配对显示。
2. **检查对焦**　单击照片打开独立预览，按 <kbd>←</kbd> <kbd>→</kbd> 换图。把指针放在对焦点上，按住 <kbd>Z</kbd> 放大，松开恢复。
3. **标记照片**　用 <kbd>P</kbd> 收藏、<kbd>X</kbd> 淘汰、<kbd>U</kbd> 清除标记。<kbd>1</kbd> 至 <kbd>5</kbd> 打星，<kbd>0</kbd> 清除星级。
4. **导出副本**　回到图库，筛选「收藏」并全选。配对照片默认只复制 JPG。需要同时导出 RAW 时，选「全部原件（含 RAW）」并核对文件清单。

> **淘汰只会添加标记，原件仍在原处。** 标记和星级保存在本机，不改写照片或 EXIF。正式版启动时会联网检查更新，照片和文件路径不会上传。

| 查看对焦与拍摄参数 | 核对导出文件 |
| :---: | :---: |
| [![预览窗口与底片带](website/assets/mpic-preview.jpg)](website/assets/mpic-preview.jpg) | [![导出副本清单](website/assets/mpic-export.jpg)](website/assets/mpic-export.jpg) |

[键盘与手势](docs/usage.md#键盘与手势) · [支持格式](docs/usage.md#格式与平台限制) · [RAW 配对与导出](docs/usage.md#原件导出与隐私) · [旧图库迁移](docs/usage.md#更新与旧图库迁移)

## 本地开发

Mpic 用 [Rust 和 Tauri 2](src-tauri/src/) 处理文件与媒体，用 [React 和 TypeScript](src/) 构建桌面界面。

安装 Node.js 22.12+、Rust 1.90+ 和[平台依赖](docs/development.md#从源码运行测试与打包)后，即可从仓库根目录启动桌面应用。

```sh
npm ci
npm run tauri dev
```

[测试与打包](docs/development.md) · [静态官网与选片演示](docs/development.md#预览和打包中文官网) · [发布记录](https://github.com/ywandy/mpic/releases) · [样片来源](website/credits.txt)
