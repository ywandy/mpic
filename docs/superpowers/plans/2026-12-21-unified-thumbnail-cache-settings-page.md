# 统一小图缓存与独立设置页 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 为 mpic 的 420px 小图建立统一磁盘缓存，并把浏览设置从模态弹窗改成可返回的独立页面。

**Architecture:** Tauri `media` 协议在文件版本校验后查询 `app_cache_dir()/thumbnails/v1/420`，未命中时调用现有媒体渲染器并原子写入缓存。前端在 `App` 内以页面状态替换图库或看图内容，设置继续通过 `Session.updateSettings` 保存，并通过一个 Tauri 命令清理缓存目录。

**Tech Stack:** Rust 2021、Tauri 2、自定义 URI scheme、React 18、TypeScript、CSS、现有 Rust/桌面 smoke 测试。

**Spec:** `docs/superpowers/specs/2026-12-21-unified-thumbnail-cache-settings-page-design.md`

## Global Constraints

- 三种展示方式共用同一份长边 420px 小图缓存。
- 缓存目录使用 Tauri `app_cache_dir()`，不使用用户照片目录。
- 缓存键包含文件路径和 `FileEntry.version`，文件变化后必须自动失效。
- 缓存写入采用临时文件再原子改名，写入失败不影响图片响应。
- 缓存读取只接受 JPEG 或 PNG，损坏文件删除后回退解码。
- 不缓存 2048px 适屏预览或原始像素图片。
- 设置页面不使用 `<dialog>`，返回后保留进入前的浏览状态。

## Review Focus

- 已存在的缓存文件损坏时，必须删除并重新渲染。由 Task 1 的 `corrupt_cache_falls_back_to_render` 测试覆盖。
- 文件版本变化后，旧缓存不能被复用。由 Task 1 的 `version_change_uses_new_cache_key` 测试覆盖。
- 并发请求同一小图时，不能留下半文件或让请求失败。由 Task 1 的 `atomic_cache_write_produces_readable_file` 测试覆盖，协议仍以原子改名为边界。
- 缓存目录尚不存在或清理后再次请求时，应用必须恢复生成缓存。由 Task 2 的 `clear_thumbnail_cache` 测试覆盖。
- 在看图窗口进入设置并返回时，当前文件和缩放状态必须继续存在。由 Task 4 的桌面 smoke 检查覆盖。

## 文件结构

- Create `src-tauri/src/thumbnail_cache.rs`，负责缓存键、目录布局、JPEG/PNG 校验、原子写入和清理。
- Modify `src-tauri/src/protocol.rs`，在 420px 请求中接入缓存，保留现有权限和文件版本校验。
- Modify `src-tauri/src/main.rs`，注册缓存模块，并把应用缓存目录传给媒体协议。
- Modify `src-tauri/src/commands.rs`，提供清理小图缓存的 Tauri command。
- Modify `src/bridge.ts`，暴露清理缓存调用。
- Modify `src/main.tsx`，把 `Preferences` 改成 `SettingsPage`，并处理进入、返回、快捷键和窗口标题。
- Modify `src/style.css`，增加独立设置页布局，同时保留更新和废纸篓弹窗样式。
- Modify `Tests/desktop-smoke.js`，验证设置页面化后的进入、主题切换、返回和看图状态。

### Task 1: Implement the thumbnail cache module

**Files:**
- Create `src-tauri/src/thumbnail_cache.rs`
- Modify `src-tauri/src/main.rs:2-12` to declare `mod thumbnail_cache`
- Test `src-tauri/src/thumbnail_cache.rs` unit tests

**Interfaces:**
- Produces `pub struct ThumbnailCache { ... }` with `ThumbnailCache::new(root: PathBuf) -> Self`.
- Produces `ThumbnailCache::load(&self, file: &FileEntry, limit: u32) -> Option<(Vec<u8>, String)>`.
- Produces `ThumbnailCache::store(&self, file: &FileEntry, limit: u32, bytes: &[u8])` which ignores cache-write errors.
- Produces `pub fn clear(root: &Path) -> Result<(), String>` which removes `root/thumbnails` and treats an absent directory as success.

- [ ] **Step 1: Write the failing cache tests**

  Add tests for stable cache key and `thumbnails/v1/420/<prefix>/<hash>.bin` layout, a JPEG round trip, a corrupt cache returning `None` and being removed, a version change producing a different path, and clearing an absent or populated cache directory.

- [ ] **Step 2: Run the focused Rust test and verify failure**

  Run `cargo test --manifest-path src-tauri/Cargo.toml thumbnail_cache`.
  Expected result is a compile or test failure because the module and APIs do not exist yet.

- [ ] **Step 3: Implement `ThumbnailCache`**

  Use a deterministic FNV-1a style hash over `limit`, `file.path`, and `file.version`, render the first two hash characters as the shard directory, accept only JPEG and PNG magic bytes on read, and write through `tempfile::NamedTempFile::new_in` followed by `persist` or an equivalent atomic rename. Limit cache storage to `limit == 420` and return `None` for other limits.

- [ ] **Step 4: Run the focused Rust test and verify success**

  Run `cargo test --manifest-path src-tauri/Cargo.toml thumbnail_cache`.
  Expected result is PASS for all cache tests.

### Task 2: Connect the cache to the media protocol and clear command

**Files:**
- Modify `src-tauri/src/protocol.rs:27-134`
- Modify `src-tauri/src/main.rs:287-298` and command registration
- Modify `src-tauri/src/commands.rs` near the other application commands
- Test `src-tauri/src/protocol.rs` and `src-tauri/src/commands.rs` existing tests

**Interfaces:**
- Changes `protocol::respond` to accept `cache_root: Option<&Path>` after the request argument.
- Produces `#[tauri::command] pub fn clear_thumbnail_cache(app: AppHandle) -> Result<(), String>`.
- Consumes `ThumbnailCache::load`, `store`, and `clear` from Task 1.

- [ ] **Step 1: Update protocol tests for the new parameter and add a cache-path test**

  Pass `None` in existing protocol tests. Add a test request for a 420px fixture with a temporary cache root, assert the first response is valid JPEG or PNG, assert the cache has one file, and assert the second response remains valid after the source file is unchanged.

- [ ] **Step 2: Run the focused Rust tests and verify failure**

  Run `cargo test --manifest-path src-tauri/Cargo.toml protocol`.
  Expected result is a compile failure until the new protocol signature and cache integration are implemented.

- [ ] **Step 3: Integrate cache lookup and write in `protocol::respond`**

  Keep `scope.file(path, version)` before every cache operation. For `limit == 420`, call `ThumbnailCache::load` before `media::render`, then store rendered bytes after a successful render. Preserve the existing `Content-Type`, set a one-year private immutable cache header for cached 420px responses, and keep the existing one-hour header for other preview responses.

- [ ] **Step 4: Pass the app cache directory into the protocol**

  In the asynchronous media protocol closure, resolve `app.path().app_cache_dir().ok()`, pass `cache_root.as_deref()` into `protocol::respond`, and continue returning HTTP 404 on protocol errors. Register `commands::clear_thumbnail_cache` in the invoke handler.

- [ ] **Step 5: Implement and test the clear command**

  Resolve the same `app_cache_dir`, call `thumbnail_cache::clear`, and map path errors through the existing `error` helper. Run `cargo test --manifest-path src-tauri/Cargo.toml` and expect all Rust tests to pass.

### Task 3: Add the frontend cache-management bridge and independent settings page

**Files:**
- Modify `src/bridge.ts:8-30`
- Modify `src/main.tsx:1-120,190-320`
- Modify `src/style.css:80-140`

**Interfaces:**
- Produces `api.clearThumbnailCache(): Promise<void>` in `src/bridge.ts`.
- Replaces `Preferences` with `SettingsPage({ session, close }: { session: Session; close: () => void })`.
- Settings page keeps `session.updateSettings` and `api.setDefault` behavior and adds a `清理小图缓存` button that reports success or existing error messages.

- [ ] **Step 1: Add the bridge export and update the settings component tests or type check**

  Add `clearThumbnailCache = () => invoke<void>('clear_thumbnail_cache')`. Keep the command name identical to the Rust registration.

- [ ] **Step 2: Replace the modal component with `SettingsPage`**

  Remove `useEffect`-driven `showModal` behavior and the `<dialog>` root. Render a full-height `.settings-page` with a header back button labeled `返回设置前页面`, the existing appearance, wheel, checkboxes, and default application controls, plus the cache section and clear action. Retain separate modal behavior for update, export, and trash dialogs.

- [ ] **Step 3: Gate the app content and keyboard actions by `showSettings`**

  When `showSettings` is true, render `SettingsPage` in place of Gallery, Viewer, or Welcome. Add Escape as a back action, prevent gallery/viewer commands while the page is open, and avoid automatic update checks while settings is visible. For viewer windows, set the window title to `设置` while open and restore the current file title on return.

- [ ] **Step 4: Add independent page styling**

  Add centered readable content width, page scrolling, a header with a back affordance, section labels, and controls matching existing color variables. Do not apply dialog backdrop or modal positioning to `.settings-page`.

- [ ] **Step 5: Run frontend checks**

  Run `npm run build` and `npm test`.
  Expected result is a successful TypeScript/Vite build and passing frontend tests.

### Task 4: Update desktop smoke coverage and perform the requested ablation review

**Files:**
- Modify `Tests/desktop-smoke.js:145-165`
- Optionally update `docs/acceptance-mpic-115.md` with the new settings-page checkpoint

**Interfaces:**
- Consumes the `.settings-page` and back-button labels from Task 3.
- Verifies the cache-backed thumbnails through the existing thumbnail wait in the smoke flow.

- [ ] **Step 1: Update the settings smoke path**

  Replace the `.preferences[open]` wait with `.settings-page`, assert that no settings dialog is open, keep theme and wheel assertions, click the page back button, and assert the original viewer item remains current and unzoomed.

- [ ] **Step 2: Run the desktop smoke test when the platform toolchain is available**

  Run `npm run test:desktop`.
  Expected result is all existing checkpoints plus the independent settings-page path passing. If the desktop runner is unavailable, record the reason and use `npm run build`, `npm test`, and Rust tests as the automated evidence.

- [ ] **Step 3: Perform the ablation experiment**

  Compare the cache-backed second 420px request with the existing direct-render path on the same fixture set, and remove any abstraction that does not affect cache reuse, invalidation, atomic writes, clear behavior, or independent-page navigation. Keep only the shared cache module and the page state needed by the approved design.

- [ ] **Step 4: Review the final diff**

  Run `git diff --check` and inspect `git diff --stat`. Confirm unrelated user changes remain untouched and no generated cache files are added to the repository.
