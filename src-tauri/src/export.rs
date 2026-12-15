use crate::catalog::{entry, FileEntry};
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};

#[cfg(unix)]
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
#[cfg(windows)]
use std::os::windows::fs::{MetadataExt, OpenOptionsExt};

#[cfg(windows)]
const OPEN_REPARSE_POINT: u32 = 0x00200000;

const CHANGED: &str = "源文件已变更，请刷新后重新确认。";
const INVALID: &str = "请输入有效的文件名，并保留原扩展名。";

fn check_cancel(cancelled: &AtomicBool) -> Result<(), String> {
    if cancelled.load(Ordering::Relaxed) {
        return Err("已取消导出".into());
    }
    Ok(())
}

fn verify(file: &FileEntry, source: &File) -> Result<fs::Metadata, String> {
    let path = Path::new(&file.path);
    let current = entry(path)?;
    let opened = source.metadata().map_err(|_| CHANGED)?;
    let located = fs::symlink_metadata(path).map_err(|_| CHANGED)?;
    if !opened.is_file()
        || !located.is_file()
        || current.key != file.key
        || current.version != file.version
        || current.bytes != file.bytes
        || opened.len() != file.bytes
        || opened.modified().map_err(|_| CHANGED)? != located.modified().map_err(|_| CHANGED)?
    {
        return Err(CHANGED.into());
    }
    #[cfg(unix)]
    if opened.dev() != located.dev() || opened.ino() != located.ino() {
        return Err(CHANGED.into());
    }
    Ok(opened)
}

fn io_error(error: io::Error) -> String {
    format!("无法导出文件：{error}")
}

pub fn copy(
    file: &FileEntry,
    folder: &Path,
    skip: bool,
    name: Option<&str>,
    cancelled: &AtomicBool,
) -> Result<Option<String>, String> {
    check_cancel(cancelled)?;
    let path = Path::new(&file.path);
    let filename = name.unwrap_or(&file.name);
    let (stem, extension) = filename.rsplit_once('.').ok_or(INVALID)?;
    if path.file_name().and_then(|part| part.to_str()) != Some(&file.name)
        || path.extension().and_then(|part| part.to_str()) != Some(extension)
        || extension.is_empty()
        || stem.trim().is_empty()
        || stem.trim_start().starts_with('.')
        || filename.contains(['/', '\\', ':', '<', '>', '"', '|', '?', '*'])
        || filename.chars().any(|character| {
            character.is_control()
                || matches!(character, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
        })
    {
        return Err(INVALID.into());
    }
    if !folder.is_absolute() || !fs::symlink_metadata(folder).map_err(io_error)?.is_dir() {
        return Err("请重新选择目标文件夹。".into());
    }
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    #[cfg(windows)]
    options.share_mode(1).custom_flags(OPEN_REPARSE_POINT);
    let mut source = options.open(path).map_err(io_error)?;
    let before = verify(file, &source)?;
    if skip && fs::symlink_metadata(folder.join(filename)).is_ok() {
        return Ok(None);
    }

    let mut partial = Partial::new(folder).map_err(io_error)?;
    let mut buffer = vec![0; 1024 * 1024];
    let mut remaining = file.bytes;
    while remaining > 0 {
        check_cancel(cancelled)?;
        let size = remaining.min(buffer.len() as u64) as usize;
        source.read_exact(&mut buffer[..size]).map_err(io_error)?;
        partial
            .output
            .write_all(&buffer[..size])
            .map_err(io_error)?;
        remaining -= size as u64;
    }
    check_cancel(cancelled)?;
    partial.output.sync_all().map_err(io_error)?;
    let mut candidate = folder.join(filename);
    let mut number = 2u64;
    loop {
        check_cancel(cancelled)?;
        let after = verify(file, &source)?;
        if before.modified().ok() != after.modified().ok() {
            return Err(CHANGED.into());
        }
        #[cfg(unix)]
        if before.ctime() != after.ctime() || before.ctime_nsec() != after.ctime_nsec() {
            return Err(CHANGED.into());
        }
        check_cancel(cancelled)?;
        match partial.publish(&candidate) {
            Ok(()) => return Ok(Some(candidate.to_string_lossy().into_owned())),
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {
                if skip {
                    return Ok(None);
                }
                candidate = folder.join(format!("{stem} {number}.{extension}"));
                number += 1;
            }
            Err(error) => return Err(io_error(error)),
        }
    }
}

#[cfg(unix)]
use unix::Partial;

#[cfg(unix)]
mod unix {
    use super::*;
    use std::ffi::CString;
    use std::hash::{BuildHasher, Hasher, RandomState};
    use std::os::fd::{AsRawFd, FromRawFd};

    pub(super) struct Partial {
        pub(super) output: File,
        directory: File,
        temporary: CString,
        moved: bool,
    }

    impl Partial {
        pub(super) fn new(folder: &Path) -> io::Result<Self> {
            let directory = File::options()
                .read(true)
                .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW)
                .open(folder)?;
            let nonce = RandomState::new().build_hasher().finish();
            let temporary = CString::new(format!(".mpic-{nonce:016x}.partial"))?;
            let flags = libc::O_CREAT | libc::O_EXCL | libc::O_WRONLY | libc::O_CLOEXEC;
            let descriptor = unsafe {
                libc::openat(
                    directory.as_raw_fd(),
                    temporary.as_ptr(),
                    flags,
                    0o600 as libc::c_int,
                )
            };
            if descriptor < 0 {
                return Err(io::Error::last_os_error());
            }
            Ok(Self {
                output: unsafe { File::from_raw_fd(descriptor) },
                directory,
                temporary,
                moved: false,
            })
        }

        pub(super) fn publish(&mut self, candidate: &Path) -> io::Result<()> {
            let directory = self.directory.as_raw_fd();
            let current = fs::symlink_metadata(candidate.parent().unwrap())?;
            let pinned = self.directory.metadata()?;
            if current.dev() != pinned.dev() || current.ino() != pinned.ino() {
                return Err(io::Error::other("目标文件夹已变更"));
            }
            let from = self.temporary.as_ptr();
            let name = CString::new(candidate.file_name().unwrap().as_encoded_bytes())?;
            #[cfg(target_os = "macos")]
            let result = unsafe {
                libc::renameatx_np(directory, from, directory, name.as_ptr(), libc::RENAME_EXCL)
            };
            #[cfg(target_os = "linux")]
            let result = unsafe {
                libc::renameat2(
                    directory,
                    from,
                    directory,
                    name.as_ptr(),
                    libc::RENAME_NOREPLACE,
                )
            };
            #[cfg(not(any(target_os = "macos", target_os = "linux")))]
            let result = unsafe { libc::linkat(directory, from, directory, name.as_ptr(), 0) };
            if result < 0 {
                return Err(io::Error::last_os_error());
            }
            self.moved = cfg!(any(target_os = "macos", target_os = "linux"));
            Ok(())
        }
    }

    impl Drop for Partial {
        fn drop(&mut self) {
            if !self.moved {
                unsafe { libc::unlinkat(self.directory.as_raw_fd(), self.temporary.as_ptr(), 0) };
            }
        }
    }
}

#[cfg(windows)]
struct Partial {
    output: File,
    temporary: Option<tempfile::TempPath>,
    _directory: File,
}

#[cfg(windows)]
impl Partial {
    fn new(folder: &Path) -> io::Result<Self> {
        const BACKUP_SEMANTICS: u32 = 0x02000000;
        const REPARSE_POINT: u32 = 0x400;
        let directory = File::options()
            .read(true)
            .share_mode(3)
            .custom_flags(BACKUP_SEMANTICS | OPEN_REPARSE_POINT)
            .open(folder)?;
        if directory.metadata()?.file_attributes() & REPARSE_POINT != 0 {
            return Err(io::Error::other("请直接选择目标文件夹"));
        }
        let (output, temporary) = tempfile::Builder::new()
            .prefix(".mpic-")
            .suffix(".partial")
            .tempfile_in(folder)?
            .into_parts();
        Ok(Self {
            output,
            temporary: Some(temporary),
            _directory: directory,
        })
    }

    fn publish(&mut self, candidate: &Path) -> io::Result<()> {
        self.temporary
            .take()
            .unwrap()
            .persist_noclobber(candidate)
            .map_err(|failure| {
                self.temporary = Some(failure.path);
                failure.error
            })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::thread;
    use tempfile::tempdir;

    fn photo(root: &Path) -> FileEntry {
        let source = root.join("海岸.jpg");
        fs::write(&source, b"original").unwrap();
        entry(&source).unwrap()
    }

    #[test]
    fn concurrent_copies_never_overwrite() {
        let root = tempdir().unwrap();
        let destination = tempdir().unwrap();
        let folder = destination.path();
        let file = photo(root.path());
        let existing = folder.join(&file.name);
        fs::write(&existing, b"existing").unwrap();
        let cancelled = AtomicBool::new(false);
        assert_eq!(copy(&file, folder, true, None, &cancelled), Ok(None));
        let run = || {
            copy(&file, folder, false, None, &cancelled)
                .unwrap()
                .unwrap()
        };
        let mut paths = thread::scope(|scope| {
            let other = scope.spawn(run);
            [run(), other.join().unwrap()]
        });
        paths.sort();
        for (path, name) in paths.iter().zip(["海岸 2.jpg", "海岸 3.jpg"]) {
            assert_eq!(Path::new(path), folder.join(name));
            assert_eq!(fs::read(path).unwrap(), b"original");
        }
        assert_eq!(fs::read(&file.path).unwrap(), b"original");
        assert_eq!(fs::read(existing).unwrap(), b"existing");
        assert_eq!(fs::read_dir(folder).unwrap().count(), 3);
    }

    #[test]
    fn retries_missing_destination_and_cancellation() {
        let root = tempdir().unwrap();
        let folder = root.path().join("副本");
        let file = photo(root.path());
        let cancelled = AtomicBool::new(false);
        let run = || copy(&file, &folder, false, Some("另存.jpg"), &cancelled);
        assert!(run().is_err());
        fs::create_dir(&folder).unwrap();
        cancelled.store(true, Ordering::Relaxed);
        assert!(run().is_err());
        assert_eq!(fs::read_dir(&folder).unwrap().count(), 0);
        cancelled.store(false, Ordering::Relaxed);
        let target = run().unwrap().unwrap();
        assert_eq!(Path::new(&target), folder.join("另存.jpg"));
        assert_eq!(fs::read(target).unwrap(), b"original");
    }

    #[test]
    fn rejects_replaced_missing_and_mismatched_sources() {
        let root = tempdir().unwrap();
        let destination = tempdir().unwrap();
        let mut file = photo(root.path());
        let cancelled = AtomicBool::new(false);
        let run = |source: &FileEntry| copy(source, destination.path(), false, None, &cancelled);
        file.key.push('!');
        assert!(run(&file).is_err());
        file.key.pop();
        file.version.push('!');
        assert!(run(&file).is_err());
        file.version.pop();
        fs::rename(&file.path, root.path().join("旧.jpg")).unwrap();
        assert!(run(&file).is_err());
        fs::write(&file.path, b"replaced").unwrap();
        assert!(run(&file).is_err());
        assert_eq!(fs::read_dir(destination.path()).unwrap().count(), 0);
    }

    #[test]
    fn confines_names_and_cleans_failed_publication() {
        let root = tempdir().unwrap();
        let folder = root.path().join("副本");
        fs::create_dir(&folder).unwrap();
        let file = photo(root.path());
        let cancelled = AtomicBool::new(false);
        let long = format!("{}.jpg", "a".repeat(512));
        for name in [
            "../逃逸.jpg",
            "..\\逃逸.jpg",
            "目录/文件.jpg",
            ".隐藏.jpg",
            " .jpg",
            "替换.exe",
            "注入.exe:数据.jpg",
            "\u{202e}伪装.jpg",
            "内嵌\0.jpg",
            &long,
        ] {
            assert!(copy(&file, &folder, false, Some(name), &cancelled).is_err());
        }
        assert_eq!(fs::read_dir(&folder).unwrap().count(), 0);
        assert_eq!(fs::read_dir(root.path()).unwrap().count(), 2);
    }

    #[cfg(unix)]
    #[test]
    fn detects_changes_between_open_and_publication() {
        let root = tempdir().unwrap();
        let file = photo(root.path());
        let source = File::open(&file.path).unwrap();
        verify(&file, &source).unwrap();
        fs::write(&file.path, b"modified during copy").unwrap();
        assert!(verify(&file, &source).is_err());

        let folder = root.path().join("导出");
        let moved = root.path().join("已移动");
        fs::create_dir(&folder).unwrap();
        let mut partial = Partial::new(&folder).unwrap();
        fs::rename(&folder, &moved).unwrap();
        fs::create_dir(&folder).unwrap();
        assert!(partial.publish(&folder.join(&file.name)).is_err());
        drop(partial);
        assert_eq!(fs::read_dir(folder).unwrap().count(), 0);
        assert_eq!(fs::read_dir(moved).unwrap().count(), 0);
    }

    #[cfg(unix)]
    #[test]
    fn refuses_symlinks_and_preserves_dangling_conflicts() {
        use std::os::unix::fs::symlink;
        let root = tempdir().unwrap();
        let destination = tempdir().unwrap();
        let file = photo(root.path());
        let cancelled = AtomicBool::new(false);
        let alias = root.path().join("目标");
        symlink(destination.path(), &alias).unwrap();
        assert!(copy(&file, &alias, false, None, &cancelled).is_err());
        let folder = destination.path();
        let dangling = folder.join(&file.name);
        symlink(root.path().join("离线.jpg"), &dangling).unwrap();
        assert_eq!(copy(&file, folder, true, None, &cancelled), Ok(None));
        let moved = root.path().join("原件.jpg");
        fs::rename(&file.path, &moved).unwrap();
        symlink(moved, &file.path).unwrap();
        assert!(copy(&file, folder, false, None, &cancelled).is_err());
        assert!(dangling.is_symlink());
        assert_eq!(fs::read_dir(folder).unwrap().count(), 1);
    }
}
