use crate::{
    access::Access,
    catalog::{FileEntry, Scan},
    commands::Session,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    path::PathBuf,
    sync::atomic::{AtomicBool, AtomicU64, Ordering},
    sync::Arc,
};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow, WebviewWindowBuilder};

#[derive(Default, Clone)]
pub struct Source {
    pub files: HashMap<String, FileEntry>,
    pub pairs: HashMap<String, String>,
    pub outside: HashSet<String>,
    pub complete: bool,
    pub clipboard: bool,
}

impl Source {
    pub fn new(files: &[FileEntry]) -> Self {
        Self {
            files: files.iter().map(|f| (f.key.clone(), f.clone())).collect(),
            ..Self::default()
        }
    }

    pub fn scanned(scan: &Scan) -> Self {
        let mut source = Self::new(&scan.files);
        source.complete = true;
        for candidate in &scan.raw_candidates {
            source
                .pairs
                .insert(candidate.primary.clone(), candidate.key.clone());
            if let Some(raw) = &candidate.file {
                source.files.insert(raw.key.clone(), raw.clone());
                source.outside.insert(raw.key.clone());
            }
        }
        source
    }

    pub fn contains(&self, file: &FileEntry) -> bool {
        self.files.get(&file.key) == Some(file)
    }

    pub fn paired(&self, jpg: &FileEntry, raw: &FileEntry) -> bool {
        if !self.contains(jpg) || !self.contains(raw) || !raw.is_raw {
            return false;
        }
        if self.complete {
            return self.pairs.get(&jpg.key) == Some(&raw.key);
        }
        let path = std::path::Path::new(&jpg.path);
        let stem = path.with_extension("");
        path.extension().is_some_and(|ext| {
            matches!(
                ext.to_ascii_lowercase().to_str(),
                Some("jpg" | "jpeg" | "jpe")
            )
        }) && std::path::Path::new(&raw.path).with_extension("") == stem
            && self
                .files
                .values()
                .filter(|f| {
                    let p = std::path::Path::new(&f.path);
                    (f.is_raw
                        || p.extension().is_some_and(|ext| {
                            matches!(
                                ext.to_ascii_lowercase().to_str(),
                                Some("jpg" | "jpeg" | "jpe")
                            )
                        }))
                        && p.with_extension("") == stem
                })
                .count()
                == 2
    }
}

#[derive(Default)]
pub struct WindowState {
    pub source: Source,
    pub generation: Arc<AtomicU64>,
    pub cancelled: Arc<AtomicBool>,
    pub destination: Arc<Access>,
    pub folder: Option<PathBuf>,
    pub scan_allowed: bool,
    pub clipboard: Option<String>,
    seed: Option<ViewerSeed>,
    pub confirmation: Option<crate::trash::Confirmation>,
    pub invalid: HashSet<String>,
}

#[derive(Default)]
pub struct Windows {
    pub entries: HashMap<String, WindowState>,
    pub external: HashMap<String, Source>,
    pub recent: Vec<String>,
    pub revision: u64,
    pub split: HashSet<String>,
    pub relations: HashMap<String, u64>,
    pub removed: HashSet<String>,
}

impl Windows {
    pub fn snapshot(&self, library: &crate::library::Library, label: &str) -> serde_json::Value {
        let mut snapshot = library.snapshot();
        snapshot["revision"] = self.revision.into();
        snapshot["split"] = serde_json::json!(self.split);
        snapshot["removed"] = serde_json::json!(self.removed);
        if let Some(entry) = self.entries.get(label) {
            snapshot["invalid"] = serde_json::json!(entry.invalid);
        }
        snapshot
    }

    pub fn publish(
        &mut self,
        window: &WebviewWindow,
        mut event: serde_json::Value,
    ) -> serde_json::Value {
        self.revision += 1;
        event["revision"] = self.revision.into();
        event["origin"] = window.label().into();
        let _ = window.emit("library-changed", &event);
        event
    }

    pub fn touch(&mut self, key: &str) {
        self.relations.insert(key.to_owned(), self.revision + 1);
    }

    pub fn install_scan(
        &mut self,
        window: &WebviewWindow,
        source: Source,
        folder: PathBuf,
    ) -> Result<(), String> {
        let mut changed = HashSet::new();
        if window.label() == "main" {
            for entry in self.entries.values_mut() {
                if !entry.source.complete {
                    continue;
                }
                let same = entry.folder.as_ref() == Some(&folder);
                entry.source.pairs.retain(|jpg, raw| {
                    let invalid = (same || source.files.contains_key(jpg))
                        && (source.pairs.get(jpg) != Some(raw)
                            || [jpg, &*raw]
                                .iter()
                                .any(|key| source.files.get(*key) != entry.source.files.get(*key)));
                    if invalid {
                        entry.invalid.extend([jpg.clone(), raw.clone()]);
                        changed.extend([jpg.clone(), raw.clone()]);
                    }
                    !invalid
                });
            }
        }
        for key in source.files.keys() {
            self.removed.remove(key);
        }
        let current = self.get(window.label())?;
        current.invalid.clear();
        current.source = source;
        current.folder = Some(folder);
        if !changed.is_empty() {
            for key in &changed {
                self.touch(key);
            }
            self.publish(window, serde_json::json!({"invalid":changed}));
        }
        Ok(())
    }

    pub fn get(&mut self, label: &str) -> Result<&mut WindowState, String> {
        if label == "main" {
            return Ok(self.entries.entry(label.to_owned()).or_default());
        }
        self.entries
            .get_mut(label)
            .ok_or_else(|| "看图窗口已关闭".into())
    }
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SeedItem {
    #[serde(flatten)]
    primary: FileEntry,
    raw: Option<FileEntry>,
    separated: Option<FileEntry>,
    #[serde(default)]
    confirmed: bool,
    #[serde(default)]
    raw_outside: bool,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewerSeed {
    items: Vec<SeedItem>,
    index: usize,
    show_raw: bool,
    subset: bool,
    temporary: bool,
    clipboard: bool,
    folder: Option<PathBuf>,
    external: Option<String>,
}

fn validate(seed: &ViewerSeed, source: &Source, access: &Access) -> Result<Source, String> {
    if seed.index >= seed.items.len() {
        return Err("请选择照片".into());
    }
    let mut scope = Source {
        complete: source.complete,
        clipboard: source.clipboard,
        ..Source::default()
    };
    for item in &seed.items {
        let primary = &item.primary;
        if !source.contains(primary) || source.outside.contains(&primary.key) {
            return Err("文件不在当前列表中".into());
        }
        access.verify(primary)?;
        scope.files.insert(primary.key.clone(), primary.clone());
        if let Some(other) = item.raw.as_ref().or(item.separated.as_ref()) {
            access.verify(other)?;
            if item.raw.is_some() && item.separated.is_some() {
                return Err("配对无效".into());
            }
            let (jpg, raw) = if primary.is_raw {
                (other, primary)
            } else {
                (primary, other)
            };
            if !source.paired(jpg, raw)
                || item.confirmed && !source.complete
                || item.raw.is_some()
                    && (primary.is_raw || item.raw_outside != source.outside.contains(&raw.key))
            {
                return Err("配对已变化，请刷新后重试。".into());
            }
            scope.files.insert(other.key.clone(), other.clone());
            if source.outside.contains(&raw.key) {
                scope.outside.insert(raw.key.clone());
            }
            if source.complete {
                scope.pairs.insert(jpg.key.clone(), raw.key.clone());
            }
        }
    }
    Ok(scope)
}

fn build(app: &AppHandle, label: &str, recent: Option<String>) -> tauri::Result<WebviewWindow> {
    let mut config = app.config().app.windows[0].clone();
    config.label = label.to_owned();
    // Keep the native photo surface visible through just the photo stage.
    config.background_color = Some(tauri::window::Color(0, 0, 0, 0));
    if let Some(previous) = recent.and_then(|name| app.get_webview_window(&name)) {
        if let Some(monitor) = previous.current_monitor()? {
            let scale = monitor.scale_factor();
            let area = monitor.work_area();
            let origin = area.position.to_logical::<f64>(scale);
            let bounds = area.size.to_logical::<f64>(scale);
            let position = previous.outer_position()?.to_logical::<f64>(scale);
            let size = previous.inner_size()?.to_logical::<f64>(scale);
            config.width = size.width.min(bounds.width);
            config.height = size.height.min(bounds.height);
            config.center = false;
            config.x = Some(
                (position.x + 24.)
                    .clamp(origin.x, origin.x + (bounds.width - config.width).max(0.)),
            );
            config.y = Some(
                (position.y + 24.)
                    .clamp(origin.y, origin.y + (bounds.height - config.height).max(0.)),
            );
        }
    }
    WebviewWindowBuilder::from_config(app, &config)?.build()
}

#[tauri::command]
pub async fn open_viewer(
    window: WebviewWindow,
    state: State<'_, Session>,
    seed: ViewerSeed,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("请从图库打开".into());
    }
    let app = window.app_handle();
    let (label, recent, reuse) = {
        let mut windows = state.windows.lock().unwrap();
        let source = if let Some(id) = &seed.external {
            windows.external.remove(id).ok_or("打开请求已过期")?
        } else {
            if seed.clipboard || seed.folder.is_some() {
                return Err("来源无效".into());
            }
            windows.get("main")?.source.clone()
        };
        if source.clipboard != seed.clipboard {
            return Err("剪贴板来源不匹配".into());
        }
        let scope = validate(&seed, &source, &state.access)?;
        if let Some(folder) = &seed.folder {
            if scope.files.len() != 1
                || std::path::Path::new(&seed.items[0].primary.path).parent()
                    != Some(folder.as_path())
            {
                return Err("目录无效".into());
            }
        }
        let source_folder = if seed.external.is_none() {
            windows.get("main")?.folder.clone()
        } else {
            seed.folder.clone()
        };
        let clip = seed.clipboard.then(|| seed.items[0].primary.key.clone());
        if clip.is_some()
            && state.clipboard.lock().unwrap().as_ref().map(|(key, _)| key) != clip.as_ref()
        {
            return Err("剪贴板图片已替换".into());
        }
        let old = windows
            .entries
            .iter()
            .find(|(_, v)| seed.clipboard && v.clipboard.is_some())
            .map(|(k, _)| k.clone());
        let reuse = old.is_some();
        let label = old.unwrap_or_else(|| format!("viewer-{}", uuid::Uuid::new_v4()));
        windows.entries.insert(
            label.clone(),
            WindowState {
                source: scope,
                scan_allowed: seed.folder.is_some(),
                folder: source_folder,
                clipboard: clip,
                seed: Some(seed),
                ..WindowState::default()
            },
        );
        (label, windows.recent.last().cloned(), reuse)
    };
    if reuse {
        app.state::<crate::viewer::Engine>().close(&label, None);
        if let Some(existing) = app.get_webview_window(&label) {
            let _ = existing.unminimize();
            let _ = existing.set_focus();
            return existing
                .emit_to(label.as_str(), "replace-clipboard", ())
                .map_err(|e| e.to_string());
        }
        return Ok(());
    }
    if let Err(error) = build(app, &label, recent) {
        destroy(&state, &label);
        return Err(error.to_string());
    }
    Ok(())
}

pub fn destroy(state: &Session, label: &str) {
    let mut windows = state.windows.lock().unwrap();
    windows.recent.retain(|name| name != label);
    if let Some(removed) = windows.entries.remove(label) {
        removed.generation.store(u64::MAX, Ordering::Relaxed);
        removed.cancelled.store(true, Ordering::Relaxed);
        if let Some(key) = removed.clipboard {
            let mut clip = state.clipboard.lock().unwrap();
            if clip.as_ref().is_some_and(|(current, _)| current == &key) {
                clip.take();
            }
        }
    }
}

#[tauri::command]
pub fn take_viewer_seed(
    window: WebviewWindow,
    state: State<'_, Session>,
) -> Result<Option<ViewerSeed>, String> {
    Ok(state
        .windows
        .lock()
        .unwrap()
        .get(window.label())?
        .seed
        .take())
}

#[tauri::command]
pub fn set_pair_state(
    window: WebviewWindow,
    state: State<'_, Session>,
    jpg: FileEntry,
    raw: FileEntry,
    separate: bool,
) -> Result<(), String> {
    let mut windows = state.windows.lock().unwrap();
    if !windows.get(window.label())?.source.paired(&jpg, &raw) {
        return Err("配对已变化".into());
    }
    state.access.verify(&jpg)?;
    state.access.verify(&raw)?;
    let library = state.library.lock().unwrap();
    if !library
        .as_ref()
        .is_some_and(|db| db.compatible(&jpg.key, &raw.key))
    {
        return Err("标记存在冲突".into());
    }
    for file in [jpg, raw] {
        windows.touch(&file.key);
        if separate {
            windows.split.insert(file.key);
        } else {
            windows.split.remove(&file.key);
        }
    }
    let event = serde_json::json!({"split":windows.split});
    windows.publish(&window, event);
    Ok(())
}

#[tauri::command]
pub fn show_gallery(app: AppHandle) -> Result<(), String> {
    let main = app.get_webview_window("main").ok_or("图库窗口不可用")?;
    main.unminimize()
        .and_then(|_| main.set_focus())
        .map_err(|e| e.to_string())
}
