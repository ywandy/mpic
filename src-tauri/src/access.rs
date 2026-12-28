use crate::catalog::{self, FileEntry};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::RwLock;

#[derive(Default)]
pub struct Access {
    directories: RwLock<HashSet<PathBuf>>,
    files: RwLock<HashMap<String, FileEntry>>,
    destination: RwLock<Option<(PathBuf, String)>>,
}

impl Access {
    pub fn directory(&self, path: &Path) -> Result<PathBuf, String> {
        let path = path
            .canonicalize()
            .map_err(|_| "目录不可用，请检查磁盘或访问权限。")?;
        if !self.directories.read().unwrap().contains(&path) {
            return Err("请通过文件夹选择器添加此位置。".into());
        }
        Ok(path)
    }

    pub fn allow_dir(&self, path: &Path) {
        if path.is_absolute() {
            let folder = path.canonicalize().unwrap_or_else(|_| path.to_owned());
            self.directories.write().unwrap().insert(folder);
        }
    }

    pub fn allow_children(&self, root: &Path, directories: &[String]) {
        let children = directories
            .iter()
            .map(PathBuf::from)
            .filter(|path| path.parent() == Some(root));
        self.directories.write().unwrap().extend(children);
    }

    pub fn allow_files(&self, files: &[FileEntry]) {
        let mut allowed = self.files.write().unwrap();
        for file in files {
            allowed.insert(file.path.clone(), file.clone());
        }
    }

    pub fn forget(&self, keys: &HashSet<String>) {
        self.files
            .write()
            .unwrap()
            .retain(|_, file| !keys.contains(&file.key));
    }

    pub fn permits(&self, file: &FileEntry) -> bool {
        self.files.read().unwrap().get(&file.path) == Some(file)
    }

    pub fn contains(&self, path: &str) -> bool {
        self.files.read().unwrap().contains_key(path)
    }

    pub fn file(&self, path: &str, version: &str) -> Result<FileEntry, String> {
        let files = self.files.read().unwrap();
        let original = files.get(path).ok_or("请先选择文件。")?;
        if original.version != version {
            return Err("文件已变化，请刷新后重试。".into());
        }
        let original = original.clone();
        drop(files);
        let current = catalog::entry(Path::new(path))?;
        if current != original {
            return Err("文件已变化，请刷新后重试。".into());
        }
        Ok(current)
    }

    pub fn verify(&self, file: &FileEntry) -> Result<(), String> {
        if self.file(&file.path, &file.version)? != *file {
            return Err("原件不匹配，请刷新后重试。".into());
        }
        Ok(())
    }

    fn directory_id(path: &Path) -> Result<String, String> {
        let meta = path.symlink_metadata().map_err(|error| error.to_string())?;
        if !meta.is_dir() {
            return Err("目标目录不可用。".into());
        }
        catalog::identity(path, &meta)
    }

    pub fn grant_destination(&self, path: PathBuf) -> Result<(), String> {
        let id = Self::directory_id(&path)?;
        *self.destination.write().unwrap() = Some((path, id));
        Ok(())
    }
    pub fn destination(&self, path: &Path) -> Result<(), String> {
        let saved = self.destination.read().unwrap();
        if let Some((original, id)) = &*saved {
            if original == path && Self::directory_id(path).as_ref() == Ok(id) {
                return Ok(());
            }
        }
        Err("导出位置已变化，请重新选择目录。".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folder_tiles_allow_only_direct_children() {
        let source = tempfile::tempdir().unwrap();
        let root = source.path().canonicalize().unwrap();
        let child = root.join("旅行");
        let nested = child.join("海边");
        std::fs::create_dir_all(&nested).unwrap();
        let scope = Access::default();
        scope.allow_children(&root, &catalog::children(&root).unwrap());
        assert_eq!(scope.directory(&child).unwrap(), child);
        assert!(scope.directory(&nested).is_err());
        assert!(scope.directory(root.parent().unwrap()).is_err());
    }

    #[test]
    fn known_folder_can_reconnect_after_startup() {
        let root = tempfile::tempdir().unwrap();
        let folder = root.path().canonicalize().unwrap().join("offline");
        let scope = Access::default();
        scope.allow_dir(&folder);
        assert!(scope.directory(&folder).is_err());
        std::fs::create_dir(&folder).unwrap();
        assert_eq!(scope.directory(&folder).unwrap(), folder);
        assert!(scope.directory(root.path()).is_err());
    }

    #[test]
    fn replaced_destination_requires_a_new_choice() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("album");
        std::fs::create_dir(&path).unwrap();
        let scope = Access::default();
        scope.grant_destination(path.clone()).unwrap();
        std::fs::write(path.join("one.jpg"), [0]).unwrap();
        scope.destination(&path).unwrap();
        std::fs::rename(&path, root.path().join("old")).unwrap();
        std::fs::create_dir(&path).unwrap();
        assert!(scope.destination(&path).is_err());
    }
}
