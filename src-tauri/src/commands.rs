use crate::{
    access::Access,
    catalog::{self, FileEntry, Scan},
    export,
    library::Library,
    media,
};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::{
    atomic::{AtomicBool, AtomicU64, Ordering},
    Mutex,
};
use tauri::{AppHandle, Emitter, Manager, State};

#[derive(Default)]
pub struct Session {
    pub access: Access,
    pub pending: Mutex<Vec<PathBuf>>,
    pub library: Mutex<Option<Library>>,
    library_lock: Mutex<Option<std::fs::File>>,
    pub clipboard: Mutex<Option<tempfile::TempDir>>,
    generation: AtomicU64,
    cancelled: AtomicBool,
}

fn error(problem: impl std::fmt::Display) -> String {
    problem.to_string()
}

pub fn send_paths(app: &AppHandle, paths: Vec<PathBuf>) {
    if paths.is_empty() {
        return;
    }
    *app.state::<Session>().pending.lock().unwrap() = paths;
    let _ = app.emit("open-files", ());
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.set_focus();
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
    Ok(json!({"files":result.files,"folder":folder,"skipped":result.skipped}))
}

#[tauri::command]
pub fn pending_files(state: State<'_, Session>) -> Result<Value, String> {
    let paths = std::mem::take(&mut *state.pending.lock().unwrap());
    opened(&state, paths)
}

#[tauri::command]
pub async fn choose(state: State<'_, Session>, kind: String) -> Result<Value, String> {
    let picker = rfd::AsyncFileDialog::new();
    if kind == "destination" {
        let Some(folder) = picker.set_title("选择导出位置").pick_folder().await else {
            return Ok(Value::Null);
        };
        let path = folder.path().canonicalize().map_err(error)?;
        state.access.grant_destination(path.clone())?;
        return Ok(json!(path));
    }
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
pub async fn load_library(app: AppHandle, state: State<'_, Session>) -> Result<Value, String> {
    let dir = if cfg!(feature = "smoke") {
        std::env::var_os("MPIC_TEST_DIRECTORY")
            .map(PathBuf::from)
            .ok_or("未设置测试目录")?
    } else {
        app.path().app_data_dir().map_err(error)?
    };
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
    let snapshot = stored.as_ref().unwrap().snapshot();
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
pub async fn save_settings(state: State<'_, Session>, settings: Value) -> Result<(), String> {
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
    library.update(settings)
}

#[tauri::command]
pub async fn records(
    state: State<'_, Session>,
    action: String,
    files: Vec<FileEntry>,
    pairs: Vec<(String, String)>,
    mark: Option<String>,
    stars: Option<u8>,
    path: Option<String>,
) -> Result<Value, String> {
    for file in &files {
        state.access.verify(file)?;
    }
    let mut stored = state.library.lock().unwrap();
    let library = stored.as_mut().ok_or("图库尚未就绪")?;
    let mut focus = None;
    match action.as_str() {
        "change" => library.change_groups(&files, &pairs, mark, stars)?,
        "undo" => focus = library.undo()?,
        "visit" => library.visit(files.first().ok_or("未选择照片")?, files.get(1))?,
        "forget" => library.forget(path)?,
        _ => return Err("无效的图库操作".into()),
    }
    Ok(json!({"library":library.snapshot(),"focus":focus}))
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
pub async fn collection(state: State<'_, Session>, name: String) -> Result<Scan, String> {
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
    state.access.allow_files(&result.files);
    Ok(result)
}

#[tauri::command]
pub async fn scan(
    app: AppHandle,
    folder: PathBuf,
    recursive: bool,
    ticket: u64,
) -> Result<Scan, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Session>();
        let root = state.access.directory(&folder)?;
        if state.generation.fetch_max(ticket, Ordering::Relaxed) > ticket {
            return Err("扫描已停止".into());
        }
        let result = catalog::scan(&root, recursive, &state.generation, ticket, |batch| {
            if state.generation.load(Ordering::Relaxed) == ticket {
                state.access.allow_files(batch);
                let _ = app.emit("scan-first", json!({"ticket":ticket,"files":batch}));
            }
        })?;
        if state.generation.load(Ordering::Relaxed) != ticket {
            return Err("扫描已停止".into());
        }
        state.access.allow_children(&root, &result.directories);
        state.access.allow_files(&result.files);
        Ok(result)
    })
    .await
    .map_err(error)?
}

#[tauri::command]
pub fn cancel_scan(state: State<'_, Session>, ticket: u64) {
    state.generation.fetch_max(ticket, Ordering::Relaxed);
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
pub async fn export_one(
    app: AppHandle,
    file: FileEntry,
    folder: PathBuf,
    skip: bool,
    name: Option<String>,
) -> Result<Option<String>, String> {
    let state = app.state::<Session>();
    state.cancelled.store(false, Ordering::Relaxed);
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Session>();
        state.access.destination(&folder)?;
        state.access.verify(&file)?;
        export::copy(&file, &folder, skip, name.as_deref(), &state.cancelled)
    })
    .await
    .map_err(error)?
}

#[tauri::command]
pub fn cancel_export(state: State<'_, Session>) {
    state.cancelled.store(true, Ordering::Relaxed);
}

#[tauri::command]
pub async fn copy_files(
    state: State<'_, Session>,
    files: Vec<FileEntry>,
    mode: String,
) -> Result<(), String> {
    let first = files.first().ok_or("请先选中照片")?;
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
        "image" if first.kind == "image" => {
            let (bytes, _) = media::render(Path::new(&first.path), 0)?;
            let image = image::load_from_memory(&bytes).map_err(error)?.into_rgba8();
            clipboard
                .set_image(arboard::ImageData {
                    width: image.width() as usize,
                    height: image.height() as usize,
                    bytes: image.into_raw().into(),
                })
                .map_err(error)
        }
        _ => clipboard
            .set()
            .file_list(
                &files
                    .iter()
                    .map(|file| Path::new(&file.path))
                    .collect::<Vec<_>>(),
            )
            .map_err(error),
    }
}

#[tauri::command]
pub async fn paste(state: State<'_, Session>) -> Result<Value, String> {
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
    *state.clipboard.lock().unwrap() = Some(temporary);
    Ok(json!({"clipboard":true,"files":[file]}))
}

#[tauri::command]
pub fn release_clipboard(state: State<'_, Session>) {
    state.clipboard.lock().unwrap().take();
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
    if !catalog::supported(Path::new(&format!("media.{suffix}"))) {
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
            _ => Err("系统未完成更改，请将 mpic 安装到应用程序后重试。".into()),
        }
    }
    #[cfg(not(target_os = "macos"))]
    Err("请在系统的默认应用设置中选择 mpic。".into())
}
