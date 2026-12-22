use crate::{
    access::Access,
    catalog::{self, FileEntry, Scan},
    export,
    library::Library,
    media, thumbnail_cache,
    viewer_window::{Source, Windows},
};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::{atomic::Ordering, Mutex};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};

#[derive(Default)]
pub struct Session {
    pub access: Access,
    pub pending: Mutex<std::collections::VecDeque<Vec<PathBuf>>>,
    pub library: Mutex<Option<Library>>,
    library_lock: Mutex<Option<std::fs::File>>,
    pub clipboard: Mutex<Option<(String, tempfile::TempDir)>>,
    pub windows: Mutex<Windows>,
}

fn error(problem: impl std::fmt::Display) -> String {
    problem.to_string()
}

pub fn send_paths(app: &AppHandle, paths: Vec<PathBuf>) {
    if paths.is_empty() {
        return;
    }
    app.state::<Session>()
        .pending
        .lock()
        .unwrap()
        .push_back(paths);
    let _ = app.emit_to("main", "open-files", ());
}

fn external(session: &Session, files: &[FileEntry], clipboard: bool) -> String {
    let id = uuid::Uuid::new_v4().to_string();
    let mut source = Source::new(files);
    source.clipboard = clipboard;
    session
        .windows
        .lock()
        .unwrap()
        .external
        .insert(id.clone(), source);
    id
}

fn gallery(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("请从图库打开".into())
    }
}

fn opened(session: &Session, paths: Vec<PathBuf>) -> Result<Value, String> {
    #[cfg(windows)]
    let paths: Vec<_> = paths
        .into_iter()
        .map(|path| path.canonicalize().unwrap_or(path))
        .collect();
    if paths.is_empty() {
        return Ok(Value::Null);
    }
    if paths.iter().all(|path| path.is_dir()) {
        let mut folders = Vec::new();
        for path in paths {
            let path = path.canonicalize().map_err(error)?;
            session.access.allow_dir(&path);
            folders.push(path);
        }
        return Ok(json!({"folders":folders}));
    }
    let single = paths.len() == 1;
    let result = catalog::explicit(paths);
    let file = result.files.first().ok_or("没有可打开的本地图片或视频。")?;
    let folder = if single {
        Path::new(&file.path).parent()
    } else {
        None
    };
    if let Some(directory) = folder {
        session.access.allow_dir(directory);
    }
    session.access.allow_files(&result.files);
    Ok(
        json!({"external":external(session,&result.files,false),"files":result.files,"folder":folder,"skipped":result.skipped}),
    )
}

#[tauri::command]
pub fn pending_files(window: WebviewWindow, state: State<'_, Session>) -> Result<Value, String> {
    gallery(&window)?;
    let paths = state
        .pending
        .lock()
        .unwrap()
        .pop_front()
        .unwrap_or_default();
    opened(&state, paths)
}

#[tauri::command]
pub async fn choose(
    window: WebviewWindow,
    state: State<'_, Session>,
    kind: String,
) -> Result<Value, String> {
    let picker = rfd::AsyncFileDialog::new();
    if kind == "destination" {
        let Some(folder) = picker.set_title("选择导出位置").pick_folder().await else {
            return Ok(Value::Null);
        };
        let path = folder.path().canonicalize().map_err(error)?;
        state
            .windows
            .lock()
            .unwrap()
            .get(window.label())?
            .destination
            .grant_destination(path.clone())?;
        return Ok(json!(path));
    }
    gallery(&window)?;
    let paths = if kind == "folder" {
        picker.set_title("添加文件夹").pick_folders().await
    } else {
        let formats = [catalog::IMAGE, catalog::RAW, catalog::VIDEO].concat();
        picker
            .set_title("打开图片或视频")
            .add_filter("图片与视频", &formats)
            .pick_files()
            .await
    };
    opened(
        &state,
        paths
            .unwrap_or_default()
            .iter()
            .map(|file| file.path().to_owned())
            .collect(),
    )
}

#[tauri::command]
pub async fn load_library(
    window: WebviewWindow,
    app: AppHandle,
    state: State<'_, Session>,
) -> Result<Value, String> {
    let dir = if cfg!(feature = "smoke") {
        std::env::var_os("MPIC_TEST_DIRECTORY")
            .map(PathBuf::from)
            .ok_or("未设置测试目录")?
    } else {
        app.path().app_data_dir().map_err(error)?
    };
    let windows = state.windows.lock().unwrap();
    let mut stored = state.library.lock().unwrap();
    if stored.is_none() {
        std::fs::create_dir_all(&dir).map_err(error)?;
        let lock = std::fs::File::options()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(dir.join("library.lock"))
            .map_err(error)?;
        lock.try_lock()
            .map_err(|_| "图库正在另一个窗口中使用，请关闭后重试。")?;
        *stored = Some(Library::load(&dir)?);
        *state.library_lock.lock().unwrap() = Some(lock);
    }
    let snapshot = windows.snapshot(stored.as_ref().unwrap(), window.label());
    let settings = &snapshot["settings"];
    if let Some(folders) = settings["folders"].as_array() {
        for folder in folders.iter().filter_map(Value::as_str) {
            state.access.allow_dir(Path::new(folder));
        }
        if let Some(last) = settings["lastFolder"].as_str() {
            if folders
                .iter()
                .filter_map(Value::as_str)
                .any(|root| Path::new(last).starts_with(root))
            {
                state.access.allow_dir(Path::new(last));
            }
        }
    }
    Ok(snapshot)
}

#[tauri::command]
pub async fn save_settings(
    window: WebviewWindow,
    state: State<'_, Session>,
    settings: Value,
) -> Result<Value, String> {
    let mut windows = state.windows.lock().unwrap();
    windows.get(window.label())?;
    let mut stored = state.library.lock().unwrap();
    let library = stored.as_mut().ok_or("图库尚未就绪")?;
    let old = library.snapshot();
    if let Some(folders) = settings["folders"].as_array() {
        for path in folders {
            if !old["settings"]["folders"]
                .as_array()
                .is_some_and(|roots| roots.contains(path))
            {
                state
                    .access
                    .directory(Path::new(path.as_str().ok_or("目录无效")?))?;
            }
        }
    }
    if let Some(path) = settings["lastFolder"].as_str() {
        state.access.directory(Path::new(path))?;
    }
    library.patch(window.label(), settings)?;
    Ok(windows.publish(&window, json!({"settings":library.snapshot()["settings"]})))
}

#[tauri::command]
pub async fn records(
    window: WebviewWindow,
    state: State<'_, Session>,
    action: String,
    files: Vec<FileEntry>,
    pairs: Vec<(String, String)>,
    mark: Option<String>,
    stars: Option<u8>,
    path: Option<String>,
) -> Result<Value, String> {
    let mut windows = state.windows.lock().unwrap();
    windows.get(window.label())?;
    let scope = &windows.entries[window.label()].source;
    for file in &files {
        if !scope.contains(file) {
            return Err("文件已离开当前列表".into());
        }
        state.access.verify(file)?;
    }
    for (jpg, raw) in &pairs {
        let Some((a, b)) = scope.files.get(jpg).zip(scope.files.get(raw)) else {
            return Err("配对已变化".into());
        };
        if !scope.paired(a, b) || windows.split.contains(jpg) || windows.split.contains(raw) {
            return Err("配对已变化".into());
        }
    }
    let mut stored = state.library.lock().unwrap();
    let library = stored.as_mut().ok_or("图库尚未就绪")?;
    let before = library.snapshot();
    let target = library.undo_target();
    let mut focus = None;
    match action.as_str() {
        "change" => library.change_groups(&files, &pairs, mark, stars)?,
        "undo" => focus = library.undo()?,
        "visit" => library.visit(files.first().ok_or("未选择照片")?, files.get(1))?,
        "forget" => library.forget(path)?,
        _ => return Err("无效的图库操作".into()),
    }
    let after = library.snapshot();
    let mut change = json!({"canUndo":after["canUndo"]});
    if before["recent"] != after["recent"] {
        change["recent"] = after["recent"].clone();
    }
    if before["records"] != after["records"] {
        let mut edits = serde_json::Map::new();
        for key in before["records"]
            .as_object()
            .unwrap()
            .keys()
            .chain(after["records"].as_object().unwrap().keys())
        {
            if before["records"][key] != after["records"][key] {
                edits.insert(key.clone(), after["records"][key].clone());
            }
        }
        let mut touched = Vec::new();
        for entry in windows.entries.values() {
            for (jpg, raw) in &entry.source.pairs {
                if !edits.contains_key(jpg) && !edits.contains_key(raw) {
                    continue;
                }
                let a = &before["records"][jpg];
                let b = &before["records"][raw];
                let compatible = a.is_null()
                    || b.is_null()
                    || (a["mark"] == b["mark"] && a["stars"] == b["stars"]);
                if compatible != library.compatible(jpg, raw) {
                    touched.extend([jpg.clone(), raw.clone()]);
                }
            }
        }
        for key in touched {
            windows.touch(&key);
        }
        change["records"] = Value::Object(edits);
    }
    let event = windows.publish(&window, change);
    Ok(json!({"change":event,"focus":focus,"target":if action=="undo" {target} else {None}}))
}

#[tauri::command]
pub async fn refresh_files(
    state: State<'_, Session>,
    files: Vec<FileEntry>,
) -> Result<Scan, String> {
    if files.iter().any(|file| !state.access.contains(&file.path)) {
        return Err("请选择原文件。".into());
    }
    let result = catalog::explicit(
        files
            .into_iter()
            .map(|file| PathBuf::from(file.path))
            .collect(),
    );
    state.access.allow_files(&result.files);
    Ok(result)
}

#[tauri::command]
pub async fn collection(
    window: WebviewWindow,
    state: State<'_, Session>,
    name: String,
    ticket: u64,
) -> Result<Scan, String> {
    gallery(&window)?;
    let generation = state
        .windows
        .lock()
        .unwrap()
        .get(window.label())?
        .generation
        .clone();
    if generation.fetch_max(ticket, Ordering::Relaxed) > ticket {
        return Err("扫描已停止".into());
    }
    let snapshot = state
        .library
        .lock()
        .unwrap()
        .as_ref()
        .ok_or("图库尚未就绪")?
        .snapshot();
    let mut result = Scan::default();
    let mut seen = std::collections::HashSet::new();
    let mut add = |path: &str, key: &str| {
        if !seen.insert(key.to_owned()) {
            return;
        }
        match catalog::entry(Path::new(path)) {
            Ok(file) if file.key == key => result.files.push(file),
            _ => result.skipped += 1,
        }
    };
    if name == "recent" {
        for visit in snapshot["recent"].as_array().into_iter().flatten() {
            if let (Some(path), Some(key)) = (visit["path"].as_str(), visit["key"].as_str()) {
                add(path, key);
            }
            if let (Some(path), Some(key)) = (visit["rawPath"].as_str(), visit["rawKey"].as_str()) {
                add(path, key);
            }
        }
    } else {
        for (key, record) in snapshot["records"].as_object().into_iter().flatten() {
            let included = match name.as_str() {
                "favorites" => record["mark"] == "favorite",
                "rated" => record["stars"].as_u64().unwrap_or_default() > 0,
                _ => false,
            };
            if included {
                if let Some(path) = record["path"].as_str() {
                    add(path, key);
                }
            }
        }
        result
            .files
            .sort_by(|left, right| natord::compare_ignore_case(&left.name, &right.name));
    }
    let mut windows = state.windows.lock().unwrap();
    if generation.load(Ordering::Relaxed) != ticket {
        return Err("扫描已停止".into());
    }
    result
        .files
        .retain(|file| !windows.removed.contains(&file.key));
    state.access.allow_files(&result.files);
    let entry = windows.get(window.label())?;
    entry.folder = None;
    entry.source = Source::new(&result.files);
    Ok(result)
}

#[tauri::command]
pub async fn scan(
    window: WebviewWindow,
    app: AppHandle,
    folder: PathBuf,
    recursive: bool,
    ticket: u64,
    preview: bool,
) -> Result<Scan, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Session>();
        let root = state.access.directory(&folder)?;
        let generation = {
            let mut windows = state.windows.lock().unwrap();
            let entry = windows.get(window.label())?;
            if window.label() != "main"
                && (!entry.scan_allowed || recursive || entry.folder.as_ref() != Some(&folder))
            {
                return Err("请在当前看图目录浏览".into());
            }
            entry.generation.clone()
        };
        if generation.fetch_max(ticket, Ordering::Relaxed) > ticket {
            return Err("扫描已停止".into());
        }
        let result = catalog::scan(&root, recursive, &generation, ticket, |batch| {
            let mut windows = state.windows.lock().unwrap();
            if generation.load(Ordering::Relaxed) != ticket {
                return;
            }
            let Ok(entry) = windows.get(window.label()) else {
                return;
            };
            if preview && window.label() == "main" {
                entry.source = Source::new(batch);
                state.access.allow_files(batch);
                let _ = window.emit_to(
                    window.label(),
                    "scan-first",
                    json!({"ticket":ticket,"files":batch}),
                );
            }
        })?;
        let mut windows = state.windows.lock().unwrap();
        if generation.load(Ordering::Relaxed) != ticket {
            return Err("扫描已停止".into());
        }
        if result
            .files
            .iter()
            .chain(result.raw_candidates.iter().filter_map(|r| r.file.as_ref()))
            .any(|file| {
                windows.removed.contains(&file.key)
                    && catalog::entry(Path::new(&file.path)).as_ref().ok() != Some(file)
            })
        {
            return Err("扫描期间原件已移走，请刷新。".into());
        }
        windows.install_scan(&window, Source::scanned(&result), root.clone())?;
        state.access.allow_children(&root, &result.directories);
        for file in result
            .raw_candidates
            .iter()
            .filter_map(|candidate| candidate.file.as_ref())
        {
            state.access.allow_files(std::slice::from_ref(file));
        }
        state.access.allow_files(&result.files);
        Ok(result)
    })
    .await
    .map_err(error)?
}

#[tauri::command]
pub fn cancel_scan(window: WebviewWindow, state: State<'_, Session>, ticket: u64) {
    if let Ok(entry) = state.windows.lock().unwrap().get(window.label()) {
        entry.generation.fetch_max(ticket, Ordering::Relaxed);
    }
}

#[tauri::command]
pub async fn children(state: State<'_, Session>, path: PathBuf) -> Result<Vec<String>, String> {
    let root = state.access.directory(&path)?;
    let folders = catalog::children(&root)?;
    state.access.allow_children(&root, &folders);
    Ok(folders)
}

#[tauri::command]
pub async fn info(app: AppHandle, file: FileEntry) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<Session>().access.verify(&file)?;
        media::info(Path::new(&file.path))
    })
    .await
    .map_err(error)?
}

#[tauri::command]
pub fn clear_thumbnail_cache(app: AppHandle) -> Result<(), String> {
    let root = app.path().app_cache_dir().map_err(error)?;
    thumbnail_cache::clear(&root)
}

#[tauri::command]
pub async fn export_one(
    window: WebviewWindow,
    app: AppHandle,
    file: FileEntry,
    folder: PathBuf,
    skip: bool,
    name: Option<String>,
) -> Result<Option<String>, String> {
    let state = app.state::<Session>();
    let (cancelled, destination) = {
        let mut windows = state.windows.lock().unwrap();
        let entry = windows.get(window.label())?;
        (entry.cancelled.clone(), entry.destination.clone())
    };
    cancelled.store(false, Ordering::Relaxed);
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Session>();
        destination.destination(&folder)?;
        state.access.verify(&file)?;
        export::copy(&file, &folder, skip, name.as_deref(), &cancelled)
    })
    .await
    .map_err(error)?
}

#[tauri::command]
pub fn cancel_export(window: WebviewWindow, state: State<'_, Session>) {
    if let Ok(entry) = state.windows.lock().unwrap().get(window.label()) {
        entry.cancelled.store(true, Ordering::Relaxed);
    }
}

#[tauri::command]
pub async fn copy_files(
    state: State<'_, Session>,
    files: Vec<FileEntry>,
    mode: String,
) -> Result<(), String> {
    if files.is_empty() {
        return Err("请先选中照片".into());
    }
    for file in &files {
        state.access.verify(file)?;
    }
    let mut clipboard = arboard::Clipboard::new().map_err(error)?;
    match mode.as_str() {
        "paths" => clipboard
            .set_text(
                files
                    .iter()
                    .map(|file| file.path.as_str())
                    .collect::<Vec<_>>()
                    .join("\n"),
            )
            .map_err(error),
        _ => {
            #[cfg(target_os = "macos")]
            {
                let paths = serde_json::to_string(
                    &files
                        .iter()
                        .map(|file| file.path.as_str())
                        .collect::<Vec<_>>(),
                )
                .map_err(error)?;
                let paths = std::ffi::CString::new(paths).map_err(error)?;
                unsafe extern "C" {
                    fn mpic_copy_files_with_text(paths: *const std::ffi::c_char) -> bool;
                }
                if unsafe { mpic_copy_files_with_text(paths.as_ptr()) } {
                    Ok(())
                } else {
                    Err("无法写入文件剪贴板。".into())
                }
            }
            #[cfg(not(target_os = "macos"))]
            {
                clipboard
                    .set()
                    .file_list(
                        &files
                            .iter()
                            .map(|file| Path::new(&file.path))
                            .collect::<Vec<_>>(),
                    )
                    .map_err(error)
            }
        }
    }
}

#[tauri::command]
pub async fn paste(window: WebviewWindow, state: State<'_, Session>) -> Result<Value, String> {
    gallery(&window)?;
    let mut board = arboard::Clipboard::new().map_err(error)?;
    if let Ok(paths) = board.get().file_list() {
        if !paths.is_empty() {
            return opened(&state, paths);
        }
    }
    let image = board
        .get_image()
        .map_err(|_| "剪贴板中没有可用的图片或媒体文件。")?;
    let temporary = tempfile::tempdir().map_err(error)?;
    let path = temporary.path().join("剪贴板.png");
    image::save_buffer(
        &path,
        &image.bytes,
        image.width as u32,
        image.height as u32,
        image::ColorType::Rgba8,
    )
    .map_err(error)?;
    let file = catalog::entry(&path)?;
    state.access.allow_files(std::slice::from_ref(&file));
    *state.clipboard.lock().unwrap() = Some((file.key.clone(), temporary));
    Ok(
        json!({"external":external(&state,std::slice::from_ref(&file),true),"clipboard":true,"files":[file]}),
    )
}

#[tauri::command]
pub fn reveal(state: State<'_, Session>, file: FileEntry) -> Result<(), String> {
    state.access.verify(&file)?;
    #[cfg(target_os = "macos")]
    let mut command = {
        let mut cmd = std::process::Command::new("open");
        cmd.arg("-R").arg(file.path);
        cmd
    };
    #[cfg(target_os = "windows")]
    let mut command = {
        let mut cmd = std::process::Command::new("explorer");
        cmd.arg(format!("/select,{}", file.path));
        cmd
    };
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let mut command = {
        let mut cmd = std::process::Command::new("xdg-open");
        cmd.arg(Path::new(&file.path).parent().unwrap());
        cmd
    };
    command.spawn().map_err(error)?;
    Ok(())
}

#[tauri::command]
pub fn drag_files(state: State<'_, Session>, files: Vec<FileEntry>) -> Result<(), String> {
    for file in &files {
        state.access.verify(file)?;
    }
    #[cfg(target_os = "macos")]
    {
        unsafe extern "C" {
            fn mpic_drag(paths: *const std::ffi::c_char) -> bool;
        }
        let paths = serde_json::to_string(&files.iter().map(|file| &file.path).collect::<Vec<_>>())
            .map_err(error)?;
        let paths = std::ffi::CString::new(paths).map_err(error)?;
        if unsafe { mpic_drag(paths.as_ptr()) } {
            return Ok(());
        }
    }
    Err("无法开始拖动，请使用复制。".into())
}

#[tauri::command]
pub async fn set_default(suffix: String) -> Result<(), String> {
    if !catalog::supported(Path::new(&format!("media.{suffix}")))
        || matches!(
            suffix.to_ascii_lowercase().as_str(),
            "raw" | "orf" | "pef" | "nrw" | "srw"
        )
    {
        return Err("不支持此格式".into());
    }
    #[cfg(target_os = "macos")]
    {
        unsafe extern "C" {
            fn mpic_set_default(suffix: *const std::ffi::c_char) -> i32;
        }
        let suffix = std::ffi::CString::new(suffix).map_err(error)?;
        let status = tauri::async_runtime::spawn_blocking(move || unsafe {
            mpic_set_default(suffix.as_ptr())
        })
        .await
        .map_err(error)?;
        match status {
            0 => Ok(()),
            2 => Err("已取消更改。".into()),
            _ => Err("系统未完成更改，请将「拾光」安装到应用程序后重试。".into()),
        }
    }
    #[cfg(not(target_os = "macos"))]
    Err("请在系统的默认应用设置中选择拾光（mpic）。".into())
}
