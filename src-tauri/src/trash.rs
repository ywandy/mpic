use crate::{
    access::Access,
    catalog::{self, FileEntry},
    commands::Session,
    library::Library,
    viewer_window::Windows,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{collections::HashSet, path::Path};
use tauri::{Manager, State, WebviewWindow};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Target {
    primary: FileEntry,
    raw: Option<FileEntry>,
    show_raw: bool,
    confirmed: bool,
}

#[derive(Serialize)]
struct Row {
    file: FileEntry,
    other: Option<FileEntry>,
    optional: bool,
    #[serde(skip)]
    revision: u64,
}

#[derive(Serialize)]
pub struct Confirmation {
    id: String,
    rows: Vec<Row>,
}

fn prepare(
    windows: &Windows,
    library: &Library,
    label: &str,
    targets: Vec<Target>,
) -> Result<Confirmation, String> {
    let entry = windows.entries.get(label).ok_or("窗口已关闭")?;
    if targets.is_empty() || entry.clipboard.is_some() || (label != "main" && targets.len() != 1) {
        return Err("请选择可移走的原件".into());
    }
    let source = &entry.source;
    let mut seen = HashSet::new();
    let mut rows = Vec::new();
    for target in targets {
        let primary = target.primary;
        if !source.contains(&primary)
            || source.outside.contains(&primary.key)
            || (target.show_raw && (label == "main" || target.raw.is_none()))
        {
            return Err("请选择当前窗口中的文件".into());
        }
        if !seen.insert(primary.key.clone()) {
            continue;
        }
        let mut optional = false;
        if let Some(raw) = &target.raw {
            if !source.paired(&primary, raw)
                || !seen.insert(raw.key.clone())
                || windows.split.contains(&raw.key)
                || windows.split.contains(&primary.key)
                || !library.compatible(&primary.key, &raw.key)
            {
                return Err("配对已变化，请刷新后重试。".into());
            }
            optional = target.confirmed && source.complete;
        }
        let (file, other) = if target.show_raw {
            (target.raw.unwrap(), Some(primary))
        } else {
            (primary, target.raw)
        };
        rows.push(Row {
            file,
            other,
            optional,
            revision: windows.revision,
        });
    }
    Ok(Confirmation {
        id: uuid::Uuid::new_v4().to_string(),
        rows,
    })
}

#[tauri::command]
pub fn prepare_trash(
    window: WebviewWindow,
    state: State<'_, Session>,
    targets: Vec<Target>,
) -> Result<Value, String> {
    let mut windows = state.windows.lock().unwrap();
    let library = state.library.lock().unwrap();
    let confirmation = prepare(
        &windows,
        library.as_ref().ok_or("图库未打开")?,
        window.label(),
        targets,
    )?;
    let result = json!(confirmation);
    windows.get(window.label())?.confirmation = Some(confirmation);
    Ok(result)
}

fn take(windows: &mut Windows, label: &str, id: &str) -> Result<Confirmation, String> {
    let confirmation = &mut windows.get(label)?.confirmation;
    if confirmation.as_ref().is_some_and(|plan| plan.id == id) {
        return Ok(confirmation.take().unwrap());
    }
    Err("确认已失效，请重新核对。".into())
}

#[tauri::command]
pub fn cancel_trash(window: WebviewWindow, state: State<'_, Session>, id: String) {
    let _ = take(&mut state.windows.lock().unwrap(), window.label(), &id);
}

fn verify(access: &Access, file: &FileEntry) -> Result<(), String> {
    let path = Path::new(&file.path);
    if path
        .symlink_metadata()
        .is_err_and(|error| error.kind() == std::io::ErrorKind::NotFound)
    {
        return Err("已不在原位置".into());
    }
    if path
        .ancestors()
        .any(|p| p.symlink_metadata().map_or(true, |m| catalog::link(&m)))
    {
        return Err("文件已变化或没有访问权限".into());
    }
    access.verify(file).map_err(|_| "文件已变化".into())
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(tag = "status", content = "reason", rename_all = "camelCase")]
enum Disposition {
    Moved,
    Rejected(String),
    Unmoved(String),
    Skipped(String),
    Unknown(String),
}

#[derive(Serialize, Debug)]
struct Outcome {
    path: String,
    #[serde(flatten)]
    disposition: Disposition,
}

// A missing path alone cannot establish where the system put the file.
fn platform_result(file: &FileEntry, code: i32, reason: String) -> Disposition {
    use Disposition::*;
    match code {
        1 => Rejected(reason),
        0 if Path::new(&file.path)
            .symlink_metadata()
            .is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound) =>
        {
            Moved
        }
        2 if catalog::entry(Path::new(&file.path)).as_ref().ok() == Some(file) => Unmoved(reason),
        _ => Unknown("系统未能确认原件的去向".into()),
    }
}

fn skipped(windows: &Windows, file: &FileEntry, reason: &str) -> Disposition {
    if windows.removed.contains(&file.key) {
        return Disposition::Unknown("另一窗口已处理此文件".into());
    }
    match Path::new(&file.path).symlink_metadata() {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            Disposition::Unknown("已不在原位置".into())
        }
        Err(_) => Disposition::Unknown("无法核对原位置".into()),
        Ok(_) => Disposition::Skipped(reason.into()),
    }
}

fn execute(
    plan: Confirmation,
    selected: HashSet<usize>,
    windows: &Windows,
    access: &Access,
    mut recycle: impl FnMut(&FileEntry) -> Disposition,
) -> Result<(Vec<Outcome>, HashSet<String>), String> {
    if selected
        .iter()
        .any(|index| !plan.rows.get(*index).is_some_and(|row| row.optional))
    {
        return Err("确认清单不匹配".into());
    }
    let mut results = Vec::new();
    let mut removed = HashSet::new();
    let mut record = |file: &FileEntry, disposition: Disposition| {
        if disposition == Disposition::Moved {
            removed.insert(file.key.clone());
        }
        results.push(Outcome {
            path: file.path.clone(),
            disposition,
        });
    };
    let mut attempt = |file: &FileEntry| match verify(access, file) {
        Ok(()) => recycle(file),
        Err(reason) => skipped(windows, file, &reason),
    };
    for (index, row) in plan.rows.into_iter().enumerate() {
        let first = &row.file;
        let Some(second) = row.other.filter(|_| selected.contains(&index)) else {
            record(first, attempt(first));
            continue;
        };
        let changed = [first, &second].iter().any(|file| {
            windows
                .relations
                .get(&file.key)
                .is_some_and(|rev| *rev > row.revision)
        });
        let preflight = if changed {
            Err("配对已变化".into())
        } else {
            verify(access, first).and_then(|_| verify(access, &second))
        };
        if let Err(reason) = preflight {
            record(first, skipped(windows, first, &reason));
            record(&second, skipped(windows, &second, &reason));
            continue;
        }
        let status = attempt(first);
        let success = status == Disposition::Moved;
        record(first, status);
        if success {
            record(&second, attempt(&second));
        } else {
            record(
                &second,
                skipped(windows, &second, "第一份未确认移入，已停止处理本对文件"),
            );
        }
    }
    Ok((results, removed))
}

#[tauri::command]
pub async fn move_to_trash(
    window: WebviewWindow,
    id: String,
    selected: HashSet<usize>,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state=window.state::<Session>();
        let mut windows=state.windows.lock().unwrap();
        let plan=take(&mut windows,window.label(),&id)?;
        let mut library=state.library.lock().unwrap();
        let db=library.as_mut().ok_or("图库未打开")?;
        let (results,removed)=execute(plan,selected,&windows,&state.access,system_trash)?;
        let mut warning=None;
        if !removed.is_empty() {
            state.access.forget(&removed);
            warning=db.remove_files(&removed).err();
            for entry in windows.entries.values_mut() {
                entry.source.files.retain(|key,_| !removed.contains(key));
                entry.source.pairs.retain(|jpg,raw| !removed.contains(jpg) && !removed.contains(raw));
            }
            for key in &removed {
                windows.touch(key);
                windows.split.remove(key);
            }
            windows.removed.extend(removed.iter().cloned());
            let snapshot=db.snapshot();
            let records:serde_json::Map<String,Value>=removed.iter().map(|k|(k.clone(),Value::Null)).collect();
            let event=json!({"removed":removed,"records":records,"split":windows.split,"recent":snapshot["recent"],"canUndo":snapshot["canUndo"]});
            windows.publish(&window,event);
        }
        Ok(json!({"results":results,"warning":warning}))
    }).await.map_err(|e|e.to_string())?
}

#[cfg(target_os = "macos")]
fn mac_trash(file: &FileEntry, restore: bool) -> (i32, String) {
    use std::ffi::{c_char, CStr, CString};
    unsafe extern "C" {
        fn mpic_trash(path: *const c_char, restore: bool, error: *mut c_char, size: usize) -> i32;
    }
    let Ok(path) = CString::new(file.path.as_str()) else {
        return (1, "无效路径".into());
    };
    let mut message = [0; 1024];
    let code = unsafe { mpic_trash(path.as_ptr(), restore, message.as_mut_ptr(), message.len()) };
    let reason = unsafe { CStr::from_ptr(message.as_ptr()) }
        .to_string_lossy()
        .into_owned();
    (code, reason)
}

#[cfg(target_os = "macos")]
fn system_trash(file: &FileEntry) -> Disposition {
    let (code, reason) = mac_trash(file, false);
    platform_result(file, code, reason)
}

#[cfg(windows)]
fn system_trash(file: &FileEntry) -> Disposition {
    use std::os::windows::ffi::OsStrExt;
    unsafe extern "C" {
        fn mpic_recycle(path: *const u16, bytes: u64) -> i32;
    }
    let path: Vec<u16> = Path::new(&file.path)
        .as_os_str()
        .encode_wide()
        .chain(Some(0))
        .collect();
    let bytes = file.bytes;
    let status = std::thread::spawn(move || unsafe { mpic_recycle(path.as_ptr(), bytes) })
        .join()
        .unwrap_or(3);
    let reason = if status == 1 {
        "无法确认此位置可回收"
    } else {
        "系统已取消或跳过"
    };
    platform_result(file, status, reason.into())
}

#[cfg(not(any(target_os = "macos", windows)))]
fn system_trash(_: &FileEntry) -> Disposition {
    Disposition::Rejected("系统回收不可用".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::viewer_window::Source;
    use std::{fs, sync::atomic::AtomicU64};
    use Disposition::*;

    fn sample() -> (
        tempfile::TempDir,
        Windows,
        Access,
        Library,
        FileEntry,
        FileEntry,
    ) {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        fs::create_dir(root.join("jpg")).unwrap();
        fs::create_dir(root.join("raw")).unwrap();
        fs::write(root.join("jpg/111.jpg"), b"jpg").unwrap();
        fs::write(root.join("raw/111.raw"), b"raw").unwrap();
        let scan = catalog::scan(&root.join("jpg"), false, &AtomicU64::new(1), 1, |_| ()).unwrap();
        let jpg = scan.files[0].clone();
        let raw = scan.raw_candidates[0].file.clone().unwrap();
        let access = Access::default();
        access.allow_files(&[jpg.clone(), raw.clone()]);
        let mut windows = Windows::default();
        let source = Source::scanned(&scan);
        for label in ["main", "viewer-A", "viewer-B"] {
            windows.entries.entry(label.into()).or_default().source = source.clone();
        }
        let db = Library::load(&root).unwrap();
        (temp, windows, access, db, jpg, raw)
    }

    fn target(jpg: &FileEntry, raw: &FileEntry, show_raw: bool) -> Vec<Target> {
        vec![Target {
            primary: jpg.clone(),
            raw: Some(raw.clone()),
            show_raw,
            confirmed: true,
        }]
    }

    #[test]
    fn current_file_and_one_shot_window_scope() {
        let (_temp, mut windows, access, db, jpg, raw) = sample();
        let plan = prepare(&windows, &db, "viewer-A", target(&jpg, &raw, true)).unwrap();
        let id = plan.id.clone();
        windows.get("viewer-A").unwrap().confirmation = Some(plan);
        assert!(take(&mut windows, "viewer-B", &id).is_err());
        let plan = take(&mut windows, "viewer-A", &id).unwrap();
        assert!(take(&mut windows, "viewer-A", &id).is_err());
        let (_, moved) = execute(plan, HashSet::new(), &windows, &access, |_| Moved).unwrap();
        assert_eq!(moved, HashSet::from([raw.key.clone()]));
        assert!(prepare(&windows, &db, "main", target(&jpg, &raw, true)).is_err());
        let mut forged = raw.clone();
        forged.path = jpg.path.clone();
        assert!(prepare(&windows, &db, "main", target(&jpg, &forged, false)).is_err());
        windows.get("viewer-B").unwrap().clipboard = Some(jpg.key.clone());
        assert!(prepare(&windows, &db, "viewer-B", target(&jpg, &raw, false)).is_err());
    }

    #[test]
    fn stale_pair_even_after_rejoin() {
        let (_temp, mut windows, access, db, jpg, raw) = sample();
        let plan = prepare(&windows, &db, "main", target(&jpg, &raw, false)).unwrap();
        windows.split.insert(jpg.key.clone());
        windows.touch(&jpg.key);
        windows.revision += 1;
        windows.split.clear();
        windows.touch(&jpg.key);
        let (results, moved) =
            execute(plan, HashSet::from([0]), &windows, &access, |_| Moved).unwrap();
        assert!(moved.is_empty());
        assert!(results
            .iter()
            .all(|r| r.disposition == Skipped("配对已变化".into())));
    }

    #[test]
    fn replacement_and_second_window_skip_both() {
        let (root, windows, access, db, jpg, raw) = sample();
        let first = prepare(&windows, &db, "main", target(&jpg, &raw, false)).unwrap();
        let second = prepare(&windows, &db, "viewer-B", target(&jpg, &raw, false)).unwrap();
        fs::rename(&raw.path, root.path().join("saved.raw")).unwrap();
        let (result, removed) =
            execute(second, HashSet::from([0]), &windows, &access, |_| panic!()).unwrap();
        assert!(removed.is_empty());
        assert_eq!(result[1].disposition, Unknown("已不在原位置".into()));
        fs::write(&raw.path, b"new").unwrap();
        let (result, removed) =
            execute(first, HashSet::from([0]), &windows, &access, |_| panic!()).unwrap();
        assert!(removed.is_empty());
        assert_eq!(result[0].disposition, Skipped("文件已变化".into()));
        assert_eq!(fs::read(&raw.path).unwrap(), b"new");
        assert_eq!(fs::read(&jpg.path).unwrap(), b"jpg");
    }

    #[test]
    fn first_failure_stops_and_second_failure_reports_partial() {
        let (root, windows, access, db, jpg, raw) = sample();
        let plan = || prepare(&windows, &db, "main", target(&jpg, &raw, false)).unwrap();
        let mut attempts = 0;
        let (_, removed) = execute(plan(), HashSet::from([0]), &windows, &access, |_| {
            attempts += 1;
            Rejected("无法回收".into())
        })
        .unwrap();
        assert!(removed.is_empty());
        assert_eq!(attempts, 1);
        let (result, removed) = execute(plan(), HashSet::from([0]), &windows, &access, |file| {
            if file.is_raw {
                return Unmoved("没有权限".into());
            }
            fs::rename(&file.path, root.path().join("mock.jpg")).unwrap();
            platform_result(file, 0, String::new())
        })
        .unwrap();
        assert_eq!(removed, HashSet::from([jpg.key]));
        assert_eq!(result[0].disposition, Moved);
        assert_eq!(result[1].disposition, Unmoved("没有权限".into()));
        assert!(Path::new(&raw.path).exists());
    }

    #[test]
    fn uncertain_first_stops_and_uncertain_second_preserves_records() {
        let (root, windows, access, mut db, jpg, raw) = sample();
        db.change(&[jpg.clone(), raw.clone()], Some("favorite".into()), None)
            .unwrap();
        let plan = || prepare(&windows, &db, "main", target(&jpg, &raw, false)).unwrap();
        for code in [1, 3] {
            let (rows, removed) = execute(plan(), HashSet::from([0]), &windows, &access, |file| {
                assert_eq!(file.key, jpg.key);
                platform_result(file, code, "只读卷".into())
            })
            .unwrap();
            assert!(removed.is_empty());
            assert_eq!(
                json!(rows)[0]["status"],
                if code == 1 { "rejected" } else { "unknown" }
            );
            assert!(matches!(rows[1].disposition, Skipped(_)));
        }
        let (rows, removed) = execute(plan(), HashSet::from([0]), &windows, &access, |file| {
            fs::rename(&file.path, root.path().join(&file.name)).unwrap();
            platform_result(file, if file.is_raw { 3 } else { 0 }, String::new())
        })
        .unwrap();
        assert_eq!(json!(rows)[0]["status"], "moved");
        assert_eq!(json!(rows)[1]["status"], "unknown");
        assert_eq!(removed, HashSet::from([jpg.key.clone()]));
        db.remove_files(&removed).unwrap();
        assert_eq!(db.snapshot()["records"][&raw.key]["mark"], "favorite");
    }

    #[test]
    fn cancellation_requires_the_same_original_and_missing_is_unknown() {
        let (root, mut windows, access, db, jpg, raw) = sample();
        let plan = prepare(&windows, &db, "main", target(&jpg, &raw, false)).unwrap();
        assert_eq!(
            platform_result(&jpg, 2, "取消".into()),
            Unmoved("取消".into())
        );
        assert!(matches!(
            platform_result(&jpg, 0, String::new()),
            Unknown(_)
        ));
        fs::rename(&jpg.path, root.path().join("previous.jpg")).unwrap();
        assert!(matches!(
            platform_result(&jpg, 2, "取消".into()),
            Unknown(_)
        ));
        windows.removed.insert(jpg.key.clone());
        windows.touch(&jpg.key);
        let (rows, removed) =
            execute(plan, HashSet::from([0]), &windows, &access, |_| panic!()).unwrap();
        assert!(matches!(rows[0].disposition, Unknown(_)));
        assert!(matches!(rows[1].disposition, Skipped(_)));
        assert!(removed.is_empty());
    }

    #[test]
    fn unconfirmed_pair_cannot_add_second_file() {
        let (_temp, mut windows, access, db, jpg, mut raw) = sample();
        raw.path = jpg.path.replace(".jpg", ".raw");
        let source = Source::new(&[jpg.clone(), raw.clone()]);
        windows.get("main").unwrap().source = source;
        let plan = prepare(&windows, &db, "main", target(&jpg, &raw, false)).unwrap();
        assert!(plan.rows[0].other.is_some() && !plan.rows[0].optional);
        assert!(execute(plan, HashSet::from([0]), &windows, &access, |_| panic!()).is_err());
    }

    #[cfg(target_os = "macos")]
    #[test]
    #[ignore = "opt-in system trash round trip with newly generated samples"]
    fn isolated_macos_round_trip() {
        let (root, windows, access, db, jpg, raw) = sample();
        let plan = prepare(&windows, &db, "viewer-A", target(&jpg, &raw, true)).unwrap();
        let (result, removed) = execute(plan, HashSet::new(), &windows, &access, |file| {
            assert_eq!(mac_trash(file, true).0, 0);
            Moved
        })
        .unwrap();
        assert_eq!(removed.len(), 1, "{result:?}");
        assert_eq!(fs::read(&jpg.path).unwrap(), b"jpg");
        assert_eq!(fs::read(&raw.path).unwrap(), b"raw");
        let dir = root.path().canonicalize().unwrap();
        for suffix in ["a.jpg", "a.arw", "b.jpg", "b.nef", "c.jpg"] {
            let path = dir.join(format!("mpic-{}-{suffix}", uuid::Uuid::new_v4()));
            fs::write(&path, b"sample").unwrap();
            let file = catalog::entry(&path).unwrap();
            assert_eq!(mac_trash(&file, true).0, 0);
            assert_eq!(fs::read(&path).unwrap(), b"sample");
        }
    }
}
