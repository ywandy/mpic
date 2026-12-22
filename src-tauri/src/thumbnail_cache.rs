use crate::catalog::FileEntry;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

const LIMIT: u32 = 420;

fn mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\xff\xd8") && bytes.ends_with(b"\xff\xd9") {
        Some("image/jpeg")
    } else if bytes.starts_with(b"\x89PNG\r\n\x1a\n") && bytes.ends_with(b"IEND\xaeB`\x82") {
        Some("image/png")
    } else {
        None
    }
}

pub struct ThumbnailCache {
    root: PathBuf,
}

impl ThumbnailCache {
    pub fn new(root: PathBuf) -> Self {
        Self { root }
    }

    fn path(&self, file: &FileEntry, limit: u32) -> PathBuf {
        let mut hash = 0xcbf29ce484222325u64;
        for byte in format!("{limit}\0{}\0{}", file.path, file.version).bytes() {
            hash ^= u64::from(byte);
            hash = hash.wrapping_mul(0x100000001b3);
        }
        let name = format!("{hash:016x}.bin");
        let shard = &name[..2];
        self.root
            .join("thumbnails")
            .join("v1")
            .join(limit.to_string())
            .join(shard)
            .join(name)
    }

    pub fn load(&self, file: &FileEntry, limit: u32) -> Option<(Vec<u8>, String)> {
        if limit != LIMIT {
            return None;
        }
        let path = self.path(file, limit);
        let bytes = fs::read(&path).ok()?;
        let Some(mime) = mime(&bytes) else {
            let _ = fs::remove_file(path);
            return None;
        };
        Some((bytes, mime.into()))
    }

    pub fn store(&self, file: &FileEntry, limit: u32, bytes: &[u8]) {
        if limit != LIMIT || mime(bytes).is_none() {
            return;
        }
        let path = self.path(file, limit);
        let Some(parent) = path.parent() else {
            return;
        };
        if fs::create_dir_all(parent).is_err() {
            return;
        }
        let Ok(mut temporary) = tempfile::NamedTempFile::new_in(parent) else {
            return;
        };
        if temporary.write_all(bytes).is_err() {
            return;
        }
        let _ = temporary.as_file().sync_all();
        let _ = temporary.persist(path);
    }
}

pub fn clear(root: &Path) -> Result<(), String> {
    let path = root.join("thumbnails");
    match fs::remove_dir_all(path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::catalog::FileEntry;
    use std::path::Path;

    fn file(version: &str) -> FileEntry {
        FileEntry {
            path: "/photos/one.jpg".into(),
            name: "one.jpg".into(),
            key: "file-key".into(),
            version: version.into(),
            kind: "image".into(),
            is_raw: false,
            bytes: 12,
            modified: 34,
        }
    }

    #[test]
    fn stable_cache_key_and_sharded_path() {
        let root = tempfile::tempdir().unwrap();
        let cache = ThumbnailCache::new(root.path().to_owned());
        let path = cache.path(&file("v1"), 420);
        assert_eq!(
            path.parent()
                .unwrap()
                .parent()
                .unwrap()
                .file_name()
                .unwrap(),
            "420"
        );
        assert_eq!(path.parent().unwrap().file_name().unwrap().len(), 2);
        assert_eq!(path.file_name().unwrap().to_string_lossy().len(), 20);
        assert!(path.ends_with(
            Path::new("420")
                .join(path.parent().unwrap().file_name().unwrap())
                .join(path.file_name().unwrap())
        ));
        assert_eq!(path, cache.path(&file("v1"), 420));
        assert_ne!(path, cache.path(&file("v2"), 420));
        assert!(cache
            .path(&file("v1"), 2048)
            .components()
            .any(|part| part.as_os_str() == "2048"));
    }

    #[test]
    fn jpeg_round_trip_only_uses_420_cache() {
        let root = tempfile::tempdir().unwrap();
        let cache = ThumbnailCache::new(root.path().to_owned());
        let bytes = b"\xff\xd8cached-jpeg\xff\xd9";
        assert!(cache.load(&file("v1"), 420).is_none());
        cache.store(&file("v1"), 420, bytes);
        assert_eq!(
            cache.load(&file("v1"), 420),
            Some((bytes.to_vec(), "image/jpeg".into()))
        );
        assert!(cache.load(&file("v1"), 2048).is_none());
        assert!(cache.path(&file("v1"), 420).exists());
    }

    #[test]
    fn corrupt_cache_falls_back_to_render() {
        let root = tempfile::tempdir().unwrap();
        let cache = ThumbnailCache::new(root.path().to_owned());
        let path = cache.path(&file("v1"), 420);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, b"\xff\xd8truncated").unwrap();
        assert!(cache.load(&file("v1"), 420).is_none());
        assert!(!path.exists());
    }

    #[test]
    fn clear_thumbnail_directory_is_idempotent() {
        let root = tempfile::tempdir().unwrap();
        clear(root.path()).unwrap();
        let cache = ThumbnailCache::new(root.path().to_owned());
        cache.store(&file("v1"), 420, b"\x89PNG\r\n\x1a\nimageIEND\xaeB`\x82");
        assert!(cache.path(&file("v1"), 420).exists());
        clear(root.path()).unwrap();
        assert!(!root.path().join("thumbnails").exists());
        clear(root.path()).unwrap();
    }
}
