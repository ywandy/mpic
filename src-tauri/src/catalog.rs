use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};
use walkdir::WalkDir;

pub const RAW: &[&str] = &["dng", "arw", "cr2", "cr3", "nef", "raf", "rw2"];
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
    if !meta.is_file() {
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

fn visible(item: &walkdir::DirEntry) -> bool {
    if item.depth() == 0 {
        return true;
    }
    let name = item.file_name().to_string_lossy();
    if name.starts_with('.') || item.file_type().is_symlink() {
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

#[derive(Default, Serialize)]
pub struct Scan {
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
    result
        .directories
        .sort_by(|left, right| natord::compare_ignore_case(left, right));
    Ok(result)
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
