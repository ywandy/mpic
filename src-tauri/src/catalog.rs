use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};
use walkdir::WalkDir;

pub const RAW: &[&str] = &[
    "dng", "arw", "cr2", "cr3", "nef", "raf", "rw2", "raw", "orf", "pef", "nrw", "srw",
];
pub const VIDEO: &[&str] = &["mp4", "mpg4", "mov", "qt", "m4v"];
pub const IMAGE: &[&str] = &[
    "jpg", "jpeg", "jpe", "png", "gif", "tif", "tiff", "bmp", "dib", "webp", "heic", "heif", "hif",
    "avif",
];

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FileEntry {
    pub path: String,
    pub name: String,
    pub key: String,
    pub version: String,
    pub kind: String,
    pub is_raw: bool,
    pub bytes: u64,
    pub modified: u64,
}

fn nanos(time: std::io::Result<SystemTime>) -> u128 {
    time.ok()
        .and_then(|value| value.duration_since(UNIX_EPOCH).ok())
        .unwrap_or_default()
        .as_nanos()
}

#[cfg(target_os = "macos")]
fn volume(path: &Path) -> Option<[u8; 16]> {
    use std::os::unix::ffi::OsStrExt;
    let name = std::ffi::CString::new(path.as_os_str().as_bytes()).ok()?;
    unsafe extern "C" {
        fn mpic_volume(path: *const std::ffi::c_char, uuid: *mut u8) -> bool;
    }
    let mut uuid = [0; 16];
    unsafe { mpic_volume(name.as_ptr(), uuid.as_mut_ptr()) }.then_some(uuid)
}

#[cfg(unix)]
pub fn identity(path: &Path, meta: &fs::Metadata) -> Result<String, String> {
    use std::os::unix::fs::MetadataExt;
    let device = meta.dev();
    #[cfg(target_os = "macos")]
    let device = volume(path)
        .map(u128::from_ne_bytes)
        .unwrap_or(device as u128);
    Ok(format!(
        "{device:x}-{:x}-{:x}",
        meta.ino(),
        nanos(meta.created())
    ))
}

#[cfg(windows)]
pub fn identity(path: &Path, meta: &fs::Metadata) -> Result<String, String> {
    use std::os::windows::{fs::OpenOptionsExt, io::AsRawHandle};
    use windows_sys::Win32::Storage::FileSystem::{
        GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION, FILE_FLAG_BACKUP_SEMANTICS,
    };
    let file = fs::File::options()
        .access_mode(0)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS)
        .open(path)
        .map_err(|error| error.to_string())?;
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) } == 0 {
        return Err("无法核对磁盘和文件身份。".into());
    }
    Ok(format!(
        "{:x}-{:x}-{:x}-{:x}",
        info.dwVolumeSerialNumber,
        info.nFileIndexHigh,
        info.nFileIndexLow,
        nanos(meta.created())
    ))
}

pub fn entry(path: &Path) -> Result<FileEntry, String> {
    let suffix = path
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    let is_raw = RAW.contains(&suffix.as_str());
    let video = VIDEO.contains(&suffix.as_str());
    if !path.is_absolute() || !(is_raw || video || IMAGE.contains(&suffix.as_str())) {
        return Err("请选择支持的图片或视频。".into());
    }
    let meta = fs::symlink_metadata(path).map_err(|error| format!("无法读取文件：{error}"))?;
    if !meta.is_file() || link(&meta) {
        return Err("请打开普通媒体文件。".into());
    }
    let modified = nanos(meta.modified());
    let bytes = meta.len();
    let key = identity(path, &meta)?;
    Ok(FileEntry {
        path: path.to_str().ok_or("路径无法显示")?.to_owned(),
        name: path
            .file_name()
            .and_then(|name| name.to_str())
            .ok_or("文件名无法显示")?
            .to_owned(),
        version: format!("{key}-{modified:x}-{bytes:x}"),
        key,
        kind: if video { "video" } else { "image" }.into(),
        is_raw,
        bytes,
        modified: (modified / 1_000_000) as u64,
    })
}

pub fn supported(path: &Path) -> bool {
    let suffix = path
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    [IMAGE, VIDEO, RAW]
        .iter()
        .any(|formats| formats.contains(&suffix.as_str()))
}

pub fn link(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        return meta.file_attributes() & 0x400 != 0;
    }
    #[cfg(not(windows))]
    meta.is_symlink()
}

fn visible(item: &walkdir::DirEntry) -> bool {
    if item.depth() == 0 {
        return true;
    }
    let name = item.file_name().to_string_lossy();
    if name.starts_with('.') || item.file_type().is_symlink() {
        return false;
    }
    #[cfg(windows)]
    if item.metadata().map_or(true, |meta| link(&meta)) {
        return false;
    }
    !(item.file_type().is_dir()
        && [
            "app",
            "bundle",
            "photoslibrary",
            "framework",
            "pkg",
            "rtfd",
            "pages",
            "key",
            "numbers",
        ]
        .contains(
            &name
                .rsplit('.')
                .next()
                .unwrap_or_default()
                .to_ascii_lowercase()
                .as_str(),
        ))
}

pub fn children(root: &Path) -> Result<Vec<String>, String> {
    let mut result = Vec::new();
    for item in WalkDir::new(root).min_depth(1).max_depth(1) {
        let item = item.map_err(|err| err.to_string())?;
        if visible(&item) && item.file_type().is_dir() {
            if let Some(path) = item.path().to_str() {
                result.push(path.to_owned());
            }
        }
    }
    result.sort_by(|left, right| natord::compare_ignore_case(left, right));
    Ok(result)
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RawCandidate {
    pub primary: String,
    pub directory: PathBuf,
    pub level: u8,
    pub key: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file: Option<FileEntry>,
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Scan {
    pub raw_candidates: Vec<RawCandidate>,
    pub files: Vec<FileEntry>,
    pub directories: Vec<String>,
    pub skipped: usize,
}

fn order(files: &mut [FileEntry]) {
    files.sort_by(|left, right| {
        natord::compare_ignore_case(&left.name, &right.name).then(left.path.cmp(&right.path))
    });
}

pub fn scan(
    root: &Path,
    recursive: bool,
    epoch: &AtomicU64,
    ticket: u64,
    first: impl FnOnce(&[FileEntry]),
) -> Result<Scan, String> {
    if !root.is_dir() {
        return Err("目录不可用，请检查磁盘连接和访问权限。".into());
    }
    let mut result = Scan::default();
    let mut seen = HashSet::new();
    let mut batch = Some(first);
    let walk = WalkDir::new(root)
        .max_depth(if recursive { usize::MAX } else { 1 })
        .into_iter()
        .filter_entry(visible);
    for item in walk {
        if epoch.load(Ordering::Relaxed) != ticket {
            return Err("扫描已停止".into());
        }
        let item = match item {
            Ok(item) => item,
            Err(error) if error.depth() == 0 => return Err("无法读取目录，请检查权限。".into()),
            Err(_) => {
                result.skipped += 1;
                continue;
            }
        };
        if item.depth() == 1 && item.file_type().is_dir() {
            if let Some(path) = item.path().to_str() {
                result.directories.push(path.to_owned());
            }
            continue;
        }
        if !item.file_type().is_file() || !supported(item.path()) {
            continue;
        }
        match entry(item.path()) {
            Ok(file) if seen.insert(file.key.clone()) => result.files.push(file),
            Ok(_) => (),
            Err(_) => result.skipped += 1,
        }
        if result.files.len() == 96 {
            if let Some(send) = batch.take() {
                order(&mut result.files);
                send(&result.files);
            }
        }
    }
    order(&mut result.files);
    result.raw_candidates = candidates(&result.files, epoch, ticket)?;
    result
        .directories
        .sort_by(|left, right| natord::compare_ignore_case(left, right));
    Ok(result)
}

fn raw_name(name: &std::ffi::OsStr) -> bool {
    name.to_str()
        .is_some_and(|name| RAW.contains(&name.to_ascii_lowercase().as_str()))
}

#[derive(Default)]
struct DirectoryIndex {
    folders: Vec<PathBuf>,
    raw: HashMap<String, Vec<PathBuf>>,
}

// Cache names only. Do not open or grant unrelated files in sibling folders.
fn index(folder: &Path, epoch: &AtomicU64, ticket: u64) -> Option<DirectoryIndex> {
    let mut result = DirectoryIndex::default();
    for child in fs::read_dir(folder).ok()? {
        if epoch.load(Ordering::Relaxed) != ticket {
            return None;
        }
        let child = child.ok()?;
        let path = child.path();
        if child.file_name().to_string_lossy().starts_with('.') {
            continue;
        }
        if raw_name(&child.file_name()) {
            let meta = path.symlink_metadata().ok()?;
            if meta.is_dir() && !link(&meta) && path.canonicalize().ok()? == path {
                result.folders.push(path);
            }
        } else if path.extension().is_some_and(raw_name) {
            if let Some(stem) = path.file_stem().and_then(|s| s.to_str()) {
                result.raw.entry(stem.to_owned()).or_default().push(path);
            }
        }
    }
    Some(result)
}

fn candidates(
    files: &[FileEntry],
    epoch: &AtomicU64,
    ticket: u64,
) -> Result<Vec<RawCandidate>, String> {
    let visible: HashMap<_, _> = files.iter().map(|f| (&f.key, f)).collect();
    let mut cache = HashMap::new();
    let mut matches = Vec::new();
    let mut claims = HashMap::new();
    for jpg in files {
        if epoch.load(Ordering::Relaxed) != ticket {
            return Err("扫描已停止".into());
        }
        let path = Path::new(&jpg.path);
        if !matches!(
            path.extension()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_ascii_lowercase()
                .as_str(),
            "jpg" | "jpeg" | "jpe"
        ) {
            continue;
        }
        let Some(dir) = path.parent() else { continue };
        let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        for level in 1..=3 {
            let folders = if level == 1 {
                vec![dir.to_path_buf()]
            } else {
                let Some(base) = (if level == 2 { Some(dir) } else { dir.parent() }) else {
                    break;
                };
                let Some(list) = cache
                    .entry(base.to_owned())
                    .or_insert_with(|| index(base, epoch, ticket))
                else {
                    break;
                };
                list.folders.iter().filter(|p| *p != dir).cloned().collect()
            };
            let mut found = HashMap::new();
            let mut unknown = false;
            for folder in folders {
                let Some(list) = cache
                    .entry(folder.clone())
                    .or_insert_with(|| index(&folder, epoch, ticket))
                else {
                    unknown = true;
                    break;
                };
                for candidate in list.raw.get(stem).into_iter().flatten() {
                    let Ok(meta) = candidate.symlink_metadata() else {
                        unknown = true;
                        break;
                    };
                    if link(&meta) || !meta.is_file() {
                        continue;
                    }
                    let Ok(file) = entry(candidate) else {
                        unknown = true;
                        break;
                    };
                    if candidate.canonicalize().as_ref().ok() != Some(candidate) {
                        unknown = true;
                        break;
                    }
                    found.insert(file.key.clone(), file);
                }
            }
            if unknown || found.len() > 1 {
                break;
            }
            if let Some((key, raw)) = found.into_iter().next() {
                if visible.get(&key).is_some_and(|file| **file != raw) {
                    break;
                }
                *claims.entry(key.clone()).or_insert(0) += 1;
                matches.push(RawCandidate {
                    primary: jpg.key.clone(),
                    directory: dir.to_owned(),
                    level,
                    file: (!visible.contains_key(&key)).then_some(raw),
                    key,
                });
                break;
            }
        }
    }
    if epoch.load(Ordering::Relaxed) != ticket {
        return Err("扫描已停止".into());
    }
    matches.retain(|index| claims[&index.key] == 1);
    Ok(matches)
}

pub fn explicit(paths: Vec<PathBuf>) -> Scan {
    let mut seen = HashSet::new();
    let mut result = Scan::default();
    for path in paths {
        match entry(&path) {
            Ok(file) if seen.insert(file.key.clone()) => result.files.push(file),
            Ok(_) => (),
            Err(_) => result.skipped += 1,
        }
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn raw_priority_conflict_and_scope() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        for folder in ["jpg", "raw", "ARW", "备份", "jpg/NeF"] {
            fs::create_dir_all(root.join(folder)).unwrap();
        }
        for name in ["jpg/A.jpg", "raw/A.ARW", "raw/other.orf", "备份/A.raw"] {
            fs::write(root.join(name), [1]).unwrap();
        }
        let epoch = AtomicU64::new(1);
        let flat = || scan(&root.join("jpg"), false, &epoch, 1, |_| ()).unwrap();
        let result = flat();
        assert_eq!(result.files.len(), 1);
        let raw = &result.raw_candidates[0];
        assert_eq!(raw.level, 3);
        let access = crate::access::Access::default();
        access.allow_files(std::slice::from_ref(raw.file.as_ref().unwrap()));
        assert!(access.directory(&root.join("raw")).is_err());
        assert!(!access.contains(root.join("raw/other.orf").to_str().unwrap()));
        fs::write(root.join("A.jpg"), [1]).unwrap();
        assert!(scan(&root, true, &epoch, 1, |_| ())
            .unwrap()
            .raw_candidates
            .is_empty());
        fs::write(root.join("ARW/A.raw"), [1]).unwrap();
        assert!(flat().raw_candidates.is_empty());
        fs::write(root.join("jpg/NeF/A.NRW"), [1]).unwrap();
        assert_eq!(flat().raw_candidates[0].level, 2);
        fs::write(root.join("jpg/A.PEF"), [1]).unwrap();
        assert_eq!(flat().raw_candidates[0].level, 1);
        assert!(flat().raw_candidates[0].file.is_none());
        fs::write(root.join("jpg/A.srw"), [1]).unwrap();
        assert!(flat().raw_candidates.is_empty());
        assert!(scan(&root.join("raw"), false, &epoch, 1, |_| ())
            .unwrap()
            .raw_candidates
            .is_empty());
        epoch.store(2, Ordering::Relaxed);
        assert!(candidates(&result.files, &epoch, 1).is_err());
    }

    #[test]
    fn scope_order_recursion_identity_cancellation() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path();
        fs::create_dir_all(path.join("相册/第二层")).unwrap();
        fs::create_dir(path.join(".hidden")).unwrap();
        fs::create_dir(path.join("sample.app")).unwrap();
        for name in ["10.jpg", "2.MOV", "相册/3.NEF", ".hidden.jpg", "readme.txt"] {
            fs::write(path.join(name), b"test").unwrap();
        }
        #[cfg(unix)]
        std::os::unix::fs::symlink(path, path.join("相册/loop")).unwrap();
        let epoch = AtomicU64::new(1);
        let flat = scan(path, false, &epoch, 1, |_| ()).unwrap();
        assert_eq!(flat.directories, children(path).unwrap());
        assert_eq!(flat.files.len(), 2);
        assert_eq!(flat.files[0].name, "2.MOV");
        let deep = scan(path, true, &epoch, 1, |_| ()).unwrap();
        assert_eq!(deep.directories, flat.directories);
        assert_eq!(deep.files.len(), 3);
        assert!(deep.files[1].is_raw);
        assert_eq!(children(path).unwrap().len(), 1);
        assert!(scan(path, true, &epoch, 0, |_| ()).is_err());
        let selection = explicit(vec![
            path.join("10.jpg"),
            path.join("2.MOV"),
            path.join("10.jpg"),
        ]);
        assert_eq!(selection.files[0].name, "10.jpg");
        assert_eq!(selection.files.len(), 2);
    }
}
