# Mpic

Mpic 是一款离线看图和选片工具。拖入文件夹，浏览照片和视频，检查对焦、打星，再把选中的 JPG 和 RAW 复制到指定目录。**标记淘汰不会删除原件。**

[下载正式版](https://github.com/ywandy/mpic/releases/latest) · [官网与选片演示](website/index.html) · [常用快捷键](#键盘与手势)

用浏览器打开本地的 `website/index.html`，点「体验选片」。按方向键切换样片，按 `P` 收藏、`X` 淘汰、`1` 至 `5` 打星。刷新页面即可重置，演示不会读取你的照片。

## 下载与安装

从 [GitHub Releases](https://github.com/ywandy/mpic/releases/latest) 下载最新正式版，也可以使用代理下载。

| 平台 | 安装包 | 安装方法 |
| --- | --- | --- |
| macOS 14 及以上（Apple 芯片或 Intel） | [DMG 直连](https://github.com/ywandy/mpic/releases/latest/download/mpic-macOS-universal.dmg) · [代理下载](https://gh-pxy.ywandy.top/https://github.com/ywandy/mpic/releases/latest/download/mpic-macOS-universal.dmg) | 打开 DMG，把 `Mpic.app` 拖入「应用程序」，推出磁盘映像后从「应用程序」启动。 |
| Windows x64 | [EXE 直连](https://github.com/ywandy/mpic/releases/latest/download/mpic-windows-x64-setup.exe) · [代理下载](https://gh-pxy.ywandy.top/https://github.com/ywandy/mpic/releases/latest/download/mpic-windows-x64-setup.exe) | 运行安装程序，按提示完成安装。 |

手动升级前先退出旧版。macOS 可能提示无法验证开发者，请只安装来源可信的构建。

## 第一次选片

1. **打开照片**　将文件夹拖入窗口，或点「添加文件夹」。照片分散在下级目录时，勾选「包含子文件夹」。
2. **检查对焦**　单击第一张打开预览，按 `←` / `→` 换图。把指针移到要检查的细节上，按住 `Z` 放大，松开恢复。
3. **标记和评分**　按 `P` 收藏、`X` 淘汰、`U` 清除标记。收藏和淘汰互斥。星级单独记录，按 `1` 至 `5` 评分，`0` 清除星级。
4. **筛出收藏**　按 `⌘1`（Windows 用 `Ctrl+1`）前置图库，点「筛选」，将「标记」设为「收藏」，点「完成」。
5. **批量导出**　按 `⌘A`（Windows 用 `Ctrl+A`）全选结果，点底栏「导出副本」。选择目标文件夹，核对清单后点「导出」。

> **RAW + JPG 默认只导出 JPG。** 若要一起导出 RAW，请选「全部原件（含 RAW）」。选中 3 对照片时，清单会显示 3 项、6 个文件。重名会逐文件处理，建议把配对原件导出到空目录，避免编号不一致。

![Mpic 选片预览](website/assets/mpic-preview.jpg)

## 浏览与筛选

- **临时看图**　直接打开一张照片可按文件名自然顺序浏览同目录。一次打开多个文件，只浏览这批文件。临时浏览不会自动把目录加入图库，也不计入最近浏览。
- **管理文件夹**　拖入多个文件夹会全部加入侧栏并打开第一个。重复拖入会刷新目录。「全部」视图先列出直属子文件夹，双击进入，点顶部向上箭头返回。右键选择「从图库移除（保留文件）」可移除入口。
- **查找照片**　搜索当前范围内的文件名或文件夹名。按类型、标记、最低星级、相机、镜头或日期筛选，按文件名、大小、修改时间或拍摄时间排序。拍摄信息缺失时显示「未知」。右上角切换网格或瀑布流，底栏调整缩略图大小。
- **独立看图**　每次打开新建一个窗口。图库保留勾选、筛选和位置。各窗口单独缩放和换图，共享标记、星级和配对。一次打开多份文件只开一窗。关闭图库会退出应用。
- **框选**　网格和瀑布流都可以从空白处拖动，靠近上下边缘可继续滚动。按住 `⌘`、`Ctrl` 或 `Shift` 追加，按 `Esc` 恢复框选前的勾选。空白单击保留当前勾选，多选时可用底栏「取消选择」清空。文件夹不参与框选。
- **勾选照片**　单击图片打开预览，点缩略图右上角增减勾选，按住 `Shift` 点勾选框可连选。图库多选后按回车，只浏览已选项。看图底栏也能勾选，底片带显示已选标记。各窗口的勾选相互独立，均可批量标记、评分、复制和导出。
- **连续选片**　点齿轮打开「浏览设置」，开启「收藏或淘汰后自动切到下一张」。也可在此切换深色、浅色或跟随系统。

### 键盘与手势

| 操作 | macOS | Windows |
| --- | --- | --- |
| 打开文件 / 添加文件夹 | `⌘O` / `⇧⌘O` | `Ctrl+O` / `Ctrl+Shift+O` |
| 查找 / 全选筛选结果 / 刷新 | `⌘F` / `⌘A` / `⌘R` | `Ctrl+F` / `Ctrl+A` / `Ctrl+R` |
| 撤销标记或评分 / 导出副本 | `⌘Z` / `⌘E` | `Ctrl+Z` / `Ctrl+E` |
| 复制 / 复制路径 / 粘贴 | `⌘C` / `⇧⌘C` / `⌘V` | `Ctrl+C` / `Ctrl+Shift+C` / `Ctrl+V` |
| 移到废纸篓或回收站 | `⌘⌫` | `Delete` |
| 前置图库 / 打开设置 | `⌘1` / `⌘,` | `Ctrl+1` / `Ctrl+,` |
| 适合窗口 / 原始像素 / 文件信息与 EXIF | `⌘0` / `⌘2` / `⌘I` | 使用「显示」菜单或看图底部悬浮栏 |
| 切换全屏 | `⌃⌘F` | 「显示 → 切换全屏」 |

- 方向键在图库中移动选择，看图时切换前后项。空格在图库打开选中项，在视频中播放或暂停。`F` 切换沉浸模式，`Esc` 依次关闭菜单、退出沉浸、关闭看图窗口。`⌘W` 关闭当前窗口。撤销只影响最近一次标记或评分。
- 双击照片切换适屏与 100%，长按鼠标检查细节。`+` / `-` 或滚轮缩放。滚轮可改为换图，按住 `Option`（Windows 用 `Alt`）滚动可临时切换功能。
- 触控板双指捏合缩放，适屏时横扫换图，放大后滑动平移。macOS 还可三指左右换图、上下缩放，系统手势优先。

<details>
<summary>macOS 操作和外观提示</summary>

在 Finder 里右键照片，选「打开方式 → Mpic」。若要更改某个格式的默认应用，选中文件后按 `⌘I`，在「打开方式」选「Mpic」，再点「全部更改…」。支持通过 Finder 挂载的移动硬盘、读卡器和网络位置。重新连接后按 `⌘R` 刷新。

双击标题栏空白处放大或恢复窗口。看图时移动指针会显示操作栏，空闲约 3 秒后收起，沉浸模式下约 2 秒。视频使用单独的播放控件。系统接管三指手势时，可用双指、滚轮或方向键。

图库侧栏在 macOS 26 及以上使用原生液态玻璃，在 macOS 14 和 15 使用系统侧栏材质。可在「系统设置 → 辅助功能 → 显示」中减少动态效果、减少透明度或增强对比度。

</details>

## 原件、导出与隐私

- JPG 按同目录、直属子目录、同级目录查找同名 RAW。后两类目录名须为 RAW 或下表中的相机格式名，忽略目录名大小写，文件主干区分大小写。最近一层有多个候选或多个 JPG 争用同一 RAW 时分开显示。默认打开 JPG，右键可选「打开 RAW」。无法唯一配对、已有标记或星级冲突时，文件分开显示。直接打开 RAW 会先显示 RAW。可在信息栏切换查看，或在「文件操作」里分开显示、重新配对。
- **移走前核对清单**　图库右键或看图「文件操作」里选择移走。图库配对项仅预选 JPG，看图仅预选正在显示的文件。另一份每次手动勾选。首批扫描、收藏、已评分、最近浏览和外部多文件列表只能移走当前文件。确认框默认聚焦「取消」。
- 文件变化、配对变化或系统无法确认可回收时会跳过，相互独立的两次系统移动可能只成功一份，请查看逐份结果。可从废纸篓或回收站还原文件，应用内对应的标记、星级和浏览记录已清除。Windows 仅尝试可核实回收策略和容量的本地固定卷，macOS 仅尝试可写的本地卷。
- 标记和评分保存在本机图库，不改写文件或 EXIF。图库默认记录最近浏览的 100 项，可右键「最近浏览」清空，也可在设置中关闭记录。
- 导出直接复制原文件，保留原有 EXIF。重名时自动编号或跳过，不覆盖已有文件。可在结果页继续未完成项，或仅重试失败项。如果其他软件替换过同名文件，刷新目录后请重新核对勾选项，再批量标记或导出。
- 在图库或看图窗口复制后，可直接到 Finder 或资源管理器粘贴文件。macOS 同时提供带引号的路径文本，方便粘贴到终端。「复制路径」只复制纯文本，每行一个路径。
- 粘贴到「Mpic」时优先打开文件引用。纯剪贴板图片仅临时预览，关闭后清理，需要保留时先选「另存副本」。

## 格式与平台限制

| 类型 | 可识别的格式 | 预览条件 |
| --- | --- | --- |
| 常见图片 | JPEG、PNG、GIF、TIFF、BMP、WebP | macOS 使用 ImageIO，Windows 使用 Rust `image`。动图和多页图片以静态预览为主。 |
| 其他图片 | HEIC、HEIF、AVIF | 依赖 macOS 系统解码能力。Windows 构建未启用这些解码器。 |
| RAW | DNG、ARW、CR2、CR3、NEF、RAF、RW2、RAW、ORF、PEF、NRW、SRW | macOS 取决于系统和相机型号。Windows 构建没有专用 RAW 解码器，可查看配对的 JPG。 |
| 视频 | MP4、MOV、M4V（含 `.mpg4`、`.qt`） | 取决于系统 WebView 和视频编码，Windows 使用 WebView2。 |

缩略图和适屏预览的长边上限分别为 420 和 2048 像素。原图解码有 320 MiB 的估算预算。若 100% 查看失败，会尽量保留已有预览。预览分辨率不影响导出。

macOS 可从图库拖出文件，也可在「Mpic → 设置与默认打开方式…」中按格式设为默认应用。Windows 请用复制或导出，在系统「默认应用」中设置文件关联。

## 更新与旧图库迁移

首次手动安装后，正式版会在启动时检查更新，也可选「Mpic → 检查更新…」。点「下载并安装」后，应用下载更新包、校验签名和版本，安装后重启。更新只请求发布信息和更新资源，不上传图库、照片或文件路径。检查失败仍可离线浏览。

应用内更新直接从 GitHub 获取签名更新包。开发构建可以检查更新，但只能由正式安装包执行安装。桌面测试脚本通过 `MPIC_DISABLE_UPDATE_CHECK=1` 禁用联网检查。

macOS 从 0.5 升级会沿用已有图库、标记和偏好。新图库保存在 `~/Library/Application Support/com.ywandy.mpic/library.json`，同一时间只允许一个实例写入。

从 0.4 升级时，若新图库不存在，Mpic 会只读导入旧文件夹、浏览位置、偏好、历史和标记。请保留 `~/Library/Preferences/com.ywandy.mpic.plist` 和 `~/Library/Application Support/mpic/`。照片离线时会在后续启动重新核验。导入出错请检查磁盘连接和权限。回退到 0.4 后只能看到旧数据。

## 开发与发布

<details>
<summary>预览和打包中文官网</summary>

[官网目录](website/) 是独立静态站点，样片、截图和图标都随站点提供。可双击 `index.html` 预览，或在仓库根目录运行 `python3 -m http.server 8080 --bind 127.0.0.1 --directory website`，访问 `http://127.0.0.1:8080/`。

提交官网修改后，以下命令从当前提交生成独立部署包。

```sh
mkdir -p dist
git archive --format=zip --output=dist/mpic-website.zip HEAD:website
```

把 ZIP 解到静态站点的根目录或子目录，保留 `assets/` 结构即可。包内不含应用安装包。直连和代理下载均指向 GitHub 最新正式版。截图由当前桌面前端加载样例数据生成，[样片来源](website/credits.txt)随站点提供。

</details>

<details>
<summary>从源码运行、测试与打包</summary>

当前源码配置为 `0.6.2`，正式版构建时使用发布标签中的版本号。安装 Node.js 22.12 以上（建议 24）、Rust 1.90 以上稳定版和对应平台工具。macOS 需要 Xcode 命令行工具和 macOS SDK。Windows 需要 Visual Studio C++ Build Tools、Rust MSVC 工具链和 WebView2。

```sh
npm ci
npm run tauri dev
```

`npm run dev` 只启动 Vite，文件和媒体功能需要 Tauri 桌面进程。`npm run build` 检查 TypeScript 类型并构建前端到 `.build/web/`。用 `npm test` 和 `npm run test:rust` 运行前端与 Rust 测试。macOS 上的 `npm run test:desktop` 使用临时图库和真实窗口，需要支持 H.264 和 WebP 的 FFmpeg 生成样例。

在 macOS 上构建通用应用、ZIP 和 DMG，产物位于 `dist/`。[打包脚本](Scripts/package.sh) 在未指定开发者签名时使用临时签名。

```sh
rustup target add aarch64-apple-darwin x86_64-apple-darwin
npm run package:mac
```

在 Windows x64 上执行 `npm run tauri -- build --bundles nsis --ci -- --locked`，安装包位于 `src-tauri/target/release/bundle/nsis/`。

[React 与 TypeScript 界面](src/) · [Rust 与 Tauri 2 后端](src-tauri/src/) · [macOS 原生桥接](src-tauri/native/) · [测试](Tests/)

作者为 yewei。已安装版本可在「Mpic → 关于 Mpic」查看。0.6.2 曾通过 9 项前端测试、24 项 Rust 测试和 49 个桌面窗口检查点。0.6.1 在隔离图库验证了冷启动、打开空目录和重复打开中文目录。历史验收记录见 [0.6.0](docs/acceptance-0.6.0.md)、[0.5.0](docs/acceptance-0.5.0.md)、[0.4.0](docs/acceptance-0.4.0.md) 和 [首版](docs/acceptance.md)。

</details>

<details>
<summary>发布正式版与签名</summary>

[发布工作流](.github/workflows/release.yml) 只在向 `ywandy/mpic` 推送新建的 `vX.Y.Z` 正式标签时触发，版本必须高于最新正式版。普通分支推送、PR 和预发布标签不会发版。[发布脚本](Scripts/release.mjs) 在构建机上将标签版本写入 Tauri 配置、Cargo 包和锁文件，不回写主分支。

两平台都构建成功后，工作流对 `mpic.app.tar.gz` 和 Windows x64 安装包签名，验证文件和版本，生成 `latest.json`，将完整资产上传到草稿后发布。中断后先检查标签、草稿和资产。

签名私钥保存在 Actions Secret `TAURI_SIGNING_PRIVATE_KEY`，加密私钥的口令使用 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`。请安全备份私钥，客户端只放公钥。更新包签名与 Apple 开发者签名、公证及 Windows 代码签名相互独立。

</details>
