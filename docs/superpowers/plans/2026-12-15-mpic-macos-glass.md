# mpic macOS 原生玻璃与窗口交互实现计划

**目标**　在图库侧栏使用系统材质，保留原有选片和拖动操作，双击标题栏可放大与还原窗口。

**架构**　Tauri 创建原生材质，AppKit 对齐侧栏区域，WKWebView 绘制导航文字和不透明的照片画布。无需新增依赖或用户设置。

**设计依据**　[mpic 的 macOS 液态玻璃设计](../specs/2026-12-15-mpic-macos-glass-design.md)

## 任务一　原生侧栏

- [x] 在 `src-tauri/tauri.macos.conf.json` 配置透明窗口和 `liquidGlassRegular`、`sidebar` 两级材质。Windows 不加载这份配置。
- [x] 在 `src-tauri/native/desktop.m` 识别 Tauri 创建的原生视图，固定左侧位置与宽度，高度随窗口改变。在 `src-tauri/src/main.rs` 的页面加载和辅助功能通知中同步外观。
- [x] 在 `src/gallery.css` 中仅允许已确认原生材质的侧栏透出。移除缩略图取色和动画图层。侧栏收起或系统要求实色时完整覆盖材质。

## 任务二　窗口交互与底部布局

- [x] 在 `src-tauri/tauri.conf.json` 给主窗口授权 Tauri 拖动区实际调用的 `internal_toggle_maximize`，沿用原有按钮和搜索框的独立交互。
- [x] 左右底部操作区等高 49 px、底距 8 px。右侧底栏沿用主画布颜色，分隔线向内缩进 18 px，数量旁移除多余竖线。
- [x] 在 `src/style.css`、`src/viewer.css` 统一弹出菜单与看图浮栏的局部模糊、实色回退和减少动效处理。

## 任务三　回归与消融实验

- [x] 在 `Tests/desktop-smoke.js` 验证原生材质类型、可见区域、侧栏收放、双击缩放及恢复尺寸、左右底栏对齐和视频避让区。
- [x] 移除侧栏模拟材质、逐张取色和整栏位移，保留原生合成。在浅色窗口分别查看已选与未选状态，检查玻璃圆角旁的底色和两条分隔线。

- [x] 去掉浮栏与菜单共用的四层内高光。浅色照片浮栏保留模糊与外阴影，检查无边框且高度仍为 50 px。

已在 macOS 26.5.2 识别到 `liquidGlassRegular`，桌面测试通过 64 个检查点。实色回退由隔离窗口切换页面属性验证。未修改本机系统辅助功能设置，macOS 14、15 回退效果和 Windows 真机表现待验证。
