# 跨平台 Rust 看图引擎实现计划

> **执行约定**　使用 superpowers:executing-plans 在当前会话逐项执行，或使用 superpowers:subagent-driven-development 分派独立任务。按下列复选框记录进度。

**目标**　首次放大先响应输入，再原位替换原图，后台解码期间支持继续滚动和拖动。

**架构**　Rust 管理每窗视口和跨窗口共享的解码资源，wgpu 分块绘制高清图。React 只转发输入、显示预览和控件。图库、视频和导出保持原路径。

**技术栈**　Rust 1.90+、Tauri 2、wgpu 27、Metal、DirectComposition、DX12、React 19、TypeScript。

**设计依据**　[跨平台照片渲染设计](../specs/2026-12-28-native-viewer-design.md)

## 全局约束

- macOS 14+、Windows x64。保留 420 和 2048 预览协议、文件授权、当前界面与快捷键。原图像素只在原生层流动。
- 预览先行，第一次放大开始一次加载。结果按当前视口绘制，不等待停手。不新增用户文案。
- 只执行后台测试，无前台窗口。分项检查后统一评审，合并前整理为一个计划提交。

## 评审重点

1. 100% 物理像素、分数 DPI、指针缩放和小图居中在视口测试中比对。
2. 文件退出窗口授权、同名替换和切图后迟到的结果不得展示。
3. 透明、旋转、超大图与缓存淘汰按内存预算验证。
4. 原生纹理在画布边缘及跨块时不漏缝，失去设备能回退。
5. 双窗视口独立，临时 Z 释放、连续滚轮和关闭窗口无旧图回闪。

---

### Task 1 视口和输入

**文件与接口**　新增 `src-tauri/src/viewer/viewport.rs`，以 `Viewport::apply` 处理缩放、平移、适屏、100% 和临时查看，`frame` 返回显示坐标。沿用 `Tests/Viewer.test.ts` 的数值。
- [x] 先验证 4000×3000 在 900×600、2× 视口中的原始像素起点为 (-776.5, -600)，增加边缘、小图和取消临时查看用例。
- [x] 完成 Rust 几何计算，运行 `cargo test --manifest-path src-tauri/Cargo.toml viewer::viewport`。

### Task 2 解码与生命周期

**文件与接口**　新增 `src-tauri/src/viewer/decode.rs` 和 `viewer/mod.rs`，接入 `native/media.m`、`src/main.rs`。按窗口和 token 接受打开、输入、关闭命令。解码输出方向校正的 RGBA，按版本管理驻留资源。
- [x] 验证尺寸超限、透明像素、方向、窗口授权、晚到结果和缓存淘汰。
- [x] 后台实现解码与调度，运行 `cargo test --manifest-path src-tauri/Cargo.toml viewer::`。

### Task 3 双平台原生画布

**文件与接口**　修改 `src-tauri/Cargo.toml` 和锁文件，新增 `src-tauri/src/viewer/renderer.rs`、`platform.rs`、着色器及必要的平台桥接。渲染输入为窗口、视口和像素，返回本帧是否就绪。
- [x] 验证可见分块、窗口裁切与高清替换的像素位置。验证无 GPU 时回退。
- [x] 实现 Metal 与 DX12 的宿主和资源释放，运行无窗口 GPU 测试和 Windows 交叉检查。

### Task 4 接入与验收

**文件与接口**　修改 `src/usePhoto.ts`、`src/Viewer.tsx`、`src/viewerGeometry.ts`、`src/viewer.css` 和相关测试。通过 Tauri 传递输入及帧状态，原图绘制完成再露出画布。
- [x] 核对滚轮导航、临时放大、换图、透明背景、设置、切换视频和回退路径。移除重复的前端几何逻辑。
- [x] 运行 `npm test`、`npm run build`、`npm run test:rust`、格式检查与跨平台编译。记录评审、消融实验和剩余真机验收项。

## 执行与消融

- 复用原来的小图预取和原生窗口。删除 TypeScript 视口算法，保留输入分类。不增加 4096 中间层、Worker 解码、停手定时器。原生画布平移不回传隐藏预览的坐标。
- 按文件版本共享已解码像素和可见纹理。缓存上限分别为 320 MiB 与 336 MiB，交换链、解码器临时空间和上传缓冲另计。超限保留预览，GPU 不可用时保留既有图片路径。Windows 使用项目已有 image 解码器和 moxcms，当前按整图解码、分块上传。
- macOS 隐藏窗口测试通过 11 个检查点，确认测试期间页面无焦点。Metal 离屏检查验证跨块像素和裁切。前台显示帧率、真实高刷手势和 Windows 窗口叠层尚未实测。
- Intel Mac 交叉检查通过。Windows Rust 代码在临时副本中通过 x86_64-pc-windows-msvc 检查。本机没有 Windows SDK，临时副本跳过了原有 recycle.cpp 静态库构建。

## 独立评审与复测

- 修复两张大图可能在分批上传期间互相驱逐的问题。等所有窗口的当前上传完成，才给下一次整图解码预留空间。
- 重新放大时，缓存命中也要异步复核磁盘文件。剪贴板窗口复用时使旧任务失效，纹理提交前按窗口、代次和文件重新核对权限。
- 独立读取原图尺寸，首次按住 Z 或双击时立即响应。尺寸晚到时按原锚点计算实际倍率，松开后的结果不能再次触发临时放大。
- 缩小显示时按采样范围增加采样点。六倍缩小的黑白周期条纹在 Metal 离屏测试中由全白恢复为预期灰色。
- 23 项前端测试、53 项常规 Rust 测试通过。另行执行的 Metal 离屏测试通过。6000×4000、9504×6336 JPG 的隐藏集成测试各通过 11 项检查。大图组还包括 TIFF 换图，调试进程 peak memory footprint 约 949 MiB，该数字包含缓存以外的资源。
