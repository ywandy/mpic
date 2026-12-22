# 全局文件栏位置与预览折叠实现计划

> **执行约定**　按任务逐项勾选。当前会话执行使用 `superpowers:executing-plans`，按任务分派执行使用 `superpowers:subagent-driven-development`。

**目标**　在全局设置页选择左侧、右侧或底部，在预览窗口用边缘把手独立收放缩略图底片带。

**架构**　位置经现有 `Session.updateSettings`、`Library::patch` 和 `library-changed` 保存并同步。收放状态留在每个窗口的 `Session`。同一份 `Filmstrip` 切换滚动轴，CSS Grid 安排画布、信息栏和底片带。

**技术栈**　React 19、TypeScript、Lucide、CSS、Tauri 2、Rust Serde，沿用现有测试脚本。

**设计依据**　[预览窗口的底片带位置与折叠](../specs/2026-12-21-viewer-filmstrip-design.md)

## 执行结果

- 应用构建通过。前端 23 项通过，Rust 40 项通过，跳过默认关闭的 macOS 系统废纸篓往返测试。
- 独立评审复现了两个窗口同时改位置时，较早的回执遮盖新广播的问题。`src/session.ts` 现在把进行中的本地编辑叠加在读取结果上，保留最新广播。`Tests/Session.test.ts` 覆盖回执晚到的顺序。
- 锁屏时原始桌面脚本在后台窗口计时和图库框选滚动处超时。以下桌面验收使用临时副本，改由原生时钟驱动等待和帧回调，保留原有断言。双窗口同步、独立折叠及视频连续播放通过。实际前端构建另用本地样片验证三种位置、100 项列表、焦点和 800 × 520 布局。拖出验证到应用调用原生拖出接口为止。

## 全局约束

- “设置 → 浏览 → 文件栏位置”只出现一次，位于“外观”和“鼠标滚轮”之间。保持“左侧、右侧、底部”的顺序，默认底部。
- 预览只保留方案 B 的边缘把手。交互稿外层的页面切换、小窗按钮和 A/B 切换均不进入应用。沿用现有主题、减少动态效果和错误反馈。
- 保留当前文件、勾选、标记、拖出、420 px 小图缓存及方向键切图逻辑。只持久化位置，收放和沉浸状态不广播。
- 以工作区现有独立设置页为基础。提交前逐块核对差异，排除其他任务改动。最终评审后，合并前只将本功能的提交整理成一个计划提交。

## 评审重点

1. 旧设置缺字段、非法位置、预览窗口夹带图库专属字段时，已有图库设置安全保留（任务一）。
2. 从不同入口进入同一设置页，返回或重启后选项一致，未打开照片时也可配置（任务二）。
3. 长列表首尾、横竖切换与窗口缩放后，当前缩略图仍可见，滚轮只滚动所在区域（任务二）。
4. 双窗口中的位置同步与独立折叠、设置往返和沉浸恢复互不干扰（任务三）。
5. 800 × 520 下信息栏、视频控件与把手互不挡住，键盘操作不会误触播放（任务三）。

---

### Task 1　保存并同步全局位置

**文件与接口**　修改 `src-tauri/src/library.rs` 的设置、默认值、字段校验和测试，更新 `src-tauri/src/legacy.rs` 的旧版导入断言。在 `src/types.ts` 的 `Settings` 增加 `filmstripPosition: 'left' | 'right' | 'bottom'`。沿用 `Library::patch(&mut self, label: &str, patch: Value) -> Result<(), String>`。

- [x] 在 `library.rs` 的 `tests` 增加以下测试，并在 `legacy.rs` 的完整设置快照期望中增加 `"filmstripPosition": "bottom"`，旧版输入保持原样。

```rust
#[test]
fn filmstrip_position_is_a_shared_preference() {
    let dir = tempdir().unwrap();
    let mut db = Library::load(dir.path()).unwrap();
    db.update(json!({"gridWidth":210})).unwrap();
    assert_eq!(db.snapshot()["settings"]["filmstripPosition"], "bottom");
    db.patch("main", json!({"filmstripPosition":"left"})).unwrap();
    assert_eq!(db.snapshot()["settings"]["filmstripPosition"], "left");
    db.patch("viewer-1", json!({"filmstripPosition":"right"})).unwrap();
    assert!(db.patch("viewer-1", json!({"filmstripPosition":"top"})).is_err());
    assert!(db.patch("viewer-1", json!({"filmstripPosition":"bottom","gridWidth":112})).is_err());
    let saved = Library::load(dir.path()).unwrap().snapshot();
    assert_eq!(saved["settings"]["filmstripPosition"], "right");
    assert_eq!(saved["settings"]["gridWidth"], 210.0);
}
```

- [x] 运行 `npm run test:rust -- filmstrip_position_is_a_shared_preference`，确认新增断言因缺少默认值而失败。
- [x] 仿照 `Theme` 定义小写序列化枚举 `FilmstripPosition { Left, Right, Bottom }`，默认 `Bottom`。将 `filmstrip_position` 加入 Rust 设置和默认构造，将 `filmstripPosition` 加入两类窗口都可写的字段，并同步前端类型。复用已有的增量保存和失败回退。
- [x] 运行 `npm run test:rust -- library::`，确认新用例、原有预览写入限制及 macOS 旧设置导入用例通过。运行 `npm run build`，确认类型检查及构建通过。
- [x] 提交本任务改动，建议提交信息为 `feat: 保存并同步预览文件栏位置`。

### Task 2　全局设置与三向布局

**文件与接口**　`src/main.tsx` 的 `SettingsPage` 写入 `session.updateSettings({ filmstripPosition })`。`src/Viewer.tsx` 的 `Viewer(props: ViewerProps)` 和 `Filmstrip(props: ViewerProps)` 读取任务一的 `props.settings.filmstripPosition`。样式分别位于 `src/style.css`、`src/viewer.css`。验证使用 `Tests/desktop-smoke.js`。

- [x] 在已有 `settings page` 检查后核对默认值并点选右侧，将 `strip on right` 断言放在 `settings page dismissed` 后。用现有外部预览样本，保留主题与滚轮检查。

```js
const positions = '[aria-label="文件栏位置"] button'
await wait('default bottom', () => document.querySelectorAll(positions).length === 3 &&
  get(positions + ':last-child')?.ariaPressed === 'true')
get(positions + ':nth-child(2)').click()
// 返回预览后
await wait('strip on right', () => get('.vw-root')?.dataset.filmstrip === 'right' &&
  get('.vw-strip')?.offsetWidth === 94 && get('.vw-strip').getBoundingClientRect().right === innerWidth)
```

- [x] 在有 ffmpeg 的 macOS 上运行 `npm run test:desktop`，确认在 `default bottom` 处失败。若原有测试已失败，先区分基线问题。
- [x] 在 `SettingsPage` 新增 `role="group" aria-label="文件栏位置"`，配可见标签和三个带 `aria-pressed` 的原生按钮。用 `website/assets/thumbs/moraine.webp` 作共用的本地样片，44 × 30 px 示意图内用三个小块标出位置，选中项加主题色描边。复用现有设置页入口、返回和 Esc。
- [x] 在 `.vw-root` 设置 `data-filmstrip`。将底片带放到 `.vw-main` 内，与画布、信息栏同级。保留通栏工具栏，底部横排高 82 px 并跨过信息栏，侧边单列宽 94 px。右侧顺序为画布、信息栏、底片带。保持 `Current` 的文件键和组件位置稳定。
- [x] 在原 `Filmstrip` 内按轴处理虚拟滚动。横向用 `scrollLeft/clientWidth`、步长 80，纵向用 `scrollTop/clientHeight`、步长 62。缩略图 70 × 52 px，沿滚动轴偏移 `序号 × 步长 + 5`，两端各预渲染 3 项。仅横排转换纵向滚轮。切图、位置变化、重新展开和尺寸变化时按当前项重算居中及可见范围。
- [x] 运行 `npm run test:desktop`，预期 `PASSED`。手动核对欢迎页、图库、菜单及预览的设置入口。用 100 张图片在左侧、右侧、底部依次检查第一张、中间项、最后一张、缩放窗口、滚动及拖出。点返回或按 Esc 后仍在原页面。
- [x] 提交本任务改动，建议提交信息为 `feat: 在全局设置中选择缩略图文件栏位置`。

### Task 3　独立折叠与验收

**文件与接口**　`src/session.ts` 增加窗口字段 `filmstripCollapsed = false` 和 `toggleFilmstrip: () => void`。`src/types.ts` 的 `ViewerProps` 同名传入这两项，`src/main.tsx` 仅向 `Viewer` 传递。`src/Viewer.tsx`、`src/viewer.css` 负责把手和布局，`Tests/desktop-smoke.js` 验证。

- [x] 在 `video playback` 后、已有跳转播放前插入以下检查。运行 `npm run test:desktop`，确认缺少把手时停在 `strip handle`。

```js
const handle = () => get('.vw-strip-toggle')
await wait('strip handle', () => handle()?.getAttribute('aria-expanded') === 'true')
const before = video.currentTime
handle().click()
await wait('collapse keeps playing', () => !get('.vw-strip') && get('video') === video &&
  handle()?.getAttribute('aria-expanded') === 'false' && !video.paused && video.currentTime > before)
handle().click()
await wait('restore current video', () => get('.vw-thumb[aria-current="true"]')?.title.includes('03.mp4'))
```

- [x] 在 `Session` 用箭头函数切换字段并调用 `notify()`。在 `updateSettings` 合并补丁之前，仅当本窗口处于预览、补丁含位置且值改变时展开。收到其他窗口的设置广播、切图或只修改外观时，保持本地折叠状态。
- [x] 让 `.vw-strip-toggle` 与 `Filmstrip` 同处一个容器。折叠时只卸载缩略图，容器在对应轴占零空间，保留原按钮与焦点。把手在内侧分隔线居中，收起后贴窗口边缘。底部为 48 × 24 px，左右为 24 × 48 px。展开时箭头朝外，收起后朝内。使用“收起底片带”“展开底片带”和 `aria-expanded`。沉浸时隐藏整个容器，不改窗口字段。
- [x] 在 800 × 520 检查明暗主题与减少动态效果。侧栏与信息栏同开时画布宽 454 px，收起后宽 548 px。缩紧浮栏间距，底部模式为把手留出空间，视频同时为浮栏和播放控件留位。用 Tab、Enter、空格收放并检查焦点，确认进度不中断。
- [x] 打开两个预览，收起其中一个，只改外观后返回仍折叠。从图库改位置，两个窗口位置同步且只有原窗口折叠。再从折叠窗口改位置，返回时展开。重启后位置保留且默认展开。
- [x] **消融实验**　只保留一个全局位置字段和一个窗口折叠字段。移除多余的状态副本和监听后，复核折叠时方向键切图、重新展开定位、100% 缩放、F 与 Esc 恢复。
- [x] 运行 `npm test`、`npm run test:rust -- library::`、`npm run test:desktop` 和 `git diff --check`。预期前端与图库测试无失败、桌面结果为 `PASSED`、差异检查无告警。
- [x] 提交并评审本功能差异。合并前本功能最终提交建议为 `feat: 支持全局配置预览文件栏位置和按窗口折叠`。
