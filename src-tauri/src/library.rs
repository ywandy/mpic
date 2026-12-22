use crate::catalog::{entry, FileEntry};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use tempfile::NamedTempFile;

#[cfg(target_os = "macos")]
#[path = "legacy.rs"]
pub mod legacy;

const STORE: &str = "library.json";
const PENDING: &str = "mpic-0.4:";
const HISTORY_LIMIT: usize = 100;

#[derive(Clone, Copy, Default, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Theme {
    #[default]
    Dark,
    Light,
    System,
}

#[derive(Clone, Copy, Default, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "lowercase")]
enum FilmstripPosition {
    Left,
    Right,
    #[default]
    Bottom,
}

#[derive(Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
struct Settings {
    folders: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    last_folder: Option<String>,
    positions: HashMap<String, String>,
    recursive_folders: Vec<String>,
    grid_width: f64,
    waterfall: bool,
    auto_advance: bool,
    wheel_navigates: bool,
    theme: Theme,
    filmstrip_position: FilmstripPosition,
    history_enabled: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            folders: Vec::new(),
            last_folder: None,
            positions: HashMap::new(),
            recursive_folders: Vec::new(),
            grid_width: 184.0,
            waterfall: false,
            auto_advance: false,
            wheel_navigates: false,
            theme: Theme::default(),
            filmstrip_position: FilmstripPosition::default(),
            history_enabled: true,
        }
    }
}

#[derive(Clone, Copy, Default, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Mark {
    #[default]
    None,
    Favorite,
    Rejected,
}

#[derive(Clone, Default, Deserialize, Serialize, PartialEq)]
struct Record {
    path: String,
    mark: Mark,
    stars: u8,
}

#[derive(Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Visit {
    path: String,
    key: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    raw_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    raw_key: Option<String>,
}

#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Store {
    settings: Settings,
    records: HashMap<String, Record>,
    recent: Vec<Visit>,
}

struct Change {
    focus_key: String,
    focus_path: String,
    before: HashMap<String, Option<Record>>,
}

pub struct Library {
    path: PathBuf,
    store: Store,
    changes: Vec<Change>,
}

fn verify(file: &FileEntry) -> Result<(), String> {
    let current = entry(Path::new(&file.path))?;
    if current.key != file.key || current.version != file.version {
        return Err("原文件已更改，请刷新后重新选择。".into());
    }
    Ok(())
}

fn save(path: &Path, store: &Store, first: bool) -> io::Result<()> {
    let mut temporary = NamedTempFile::new_in(path.parent().unwrap())?;
    temporary.write_all(&serde_json::to_vec(store)?)?;
    temporary.as_file().sync_all()?;
    if first {
        temporary.persist_noclobber(path)?;
    } else {
        temporary.persist(path)?;
    }
    Ok(())
}

impl Library {
    pub fn load(dir: &Path) -> Result<Self, String> {
        let path = dir.join(STORE);
        let (mut store, first): (Store, bool) = match fs::read(&path) {
            Ok(bytes) => (
                serde_json::from_slice(&bytes).map_err(|error| format!("图库数据损坏：{error}"))?,
                false,
            ),
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                #[cfg(target_os = "macos")]
                let initial = legacy::import(dir)?;
                #[cfg(not(target_os = "macos"))]
                let initial = Store::default();
                (initial, true)
            }
            Err(error) => return Err(format!("无法读取图库：{error}")),
        };
        if store.records.values().any(|record| record.stars > 5) {
            return Err("图库数据中的评分超出范围。".into());
        }
        if !store.settings.grid_width.is_finite() {
            return Err("图库缩略图宽度无效。".into());
        }
        store.settings.grid_width = store.settings.grid_width.clamp(112.0, 280.0);
        store.recent.truncate(HISTORY_LIMIT);
        #[cfg(target_os = "macos")]
        let resolved = legacy::resolve(&mut store);
        #[cfg(not(target_os = "macos"))]
        let resolved = false;
        if first || resolved {
            fs::create_dir_all(dir).map_err(|error| format!("无法创建图库目录：{error}"))?;
            save(&path, &store, first).map_err(|error| format!("无法保存图库：{error}"))?;
        }
        Ok(Self {
            path,
            store,
            changes: Vec::new(),
        })
    }

    pub fn snapshot(&self) -> Value {
        let records: HashMap<_, _> = self
            .store
            .records
            .iter()
            .filter(|(key, _)| !key.starts_with(PENDING))
            .collect();
        let mut pending = records.len() != self.store.records.len();
        let mut recent = self.store.recent.clone();
        recent.retain_mut(|visit| {
            if visit.key.starts_with(PENDING) {
                pending = true;
                return false;
            }
            if visit
                .raw_key
                .as_ref()
                .is_some_and(|key| key.starts_with(PENDING))
            {
                pending = true;
                visit.raw_key = None;
                visit.raw_path = None;
            }
            true
        });
        let mut snapshot = json!({
            "settings": self.store.settings,
            "records": records,
            "recent": recent,
            "canUndo": !self.changes.is_empty(),
        });
        if pending {
            snapshot["warning"] =
                json!("部分 0.4 照片离线或身份不符，已保留记录。接入原卷后重启可重新核验。");
        }
        snapshot
    }

    fn commit(&mut self, next: Store) -> Result<(), String> {
        save(&self.path, &next, false).map_err(|error| format!("无法保存图库：{error}"))?;
        self.store = next;
        Ok(())
    }

    pub fn compatible(&self, jpg: &str, raw: &str) -> bool {
        match (self.store.records.get(jpg), self.store.records.get(raw)) {
            (Some(a), Some(b)) => a.mark == b.mark && a.stars == b.stars,
            _ => true,
        }
    }

    pub fn undo_target(&self) -> Option<(String, String)> {
        self.changes
            .last()
            .map(|change| (change.focus_key.clone(), change.focus_path.clone()))
    }

    pub fn patch(&mut self, label: &str, patch: Value) -> Result<(), String> {
        let fields = patch.as_object().ok_or("图库设置应为对象")?;
        let mut settings = serde_json::to_value(&self.store.settings).map_err(|e| e.to_string())?;
        for (key, value) in fields {
            match key.as_str() {
                "theme" | "historyEnabled" | "wheelNavigates" | "autoAdvance"
                | "filmstripPosition" => (),
                "gridWidth" | "positions" | "folders" | "lastFolder" | "recursiveFolders"
                | "waterfall"
                    if label == "main" =>
                {
                    ()
                }
                _ => return Err("当前窗口无法更改此设置".into()),
            }
            settings[key] = value.clone();
        }
        self.update(settings)
    }

    pub fn update(&mut self, settings: Value) -> Result<(), String> {
        if !settings.is_object() {
            return Err("图库设置应为对象。".into());
        }
        let mut settings: Settings =
            serde_json::from_value(settings).map_err(|error| format!("图库设置无效：{error}"))?;
        settings.grid_width = settings.grid_width.clamp(112.0, 280.0);
        if settings == self.store.settings {
            return Ok(());
        }
        let mut next = self.store.clone();
        next.settings = settings;
        self.commit(next)
    }

    #[cfg(test)]
    pub fn change(
        &mut self,
        files: &[FileEntry],
        mark: Option<String>,
        stars: Option<u8>,
    ) -> Result<(), String> {
        self.change_groups(files, &[], mark, stars)
    }

    pub fn change_groups(
        &mut self,
        files: &[FileEntry],
        pairs: &[(String, String)],
        mark: Option<String>,
        stars: Option<u8>,
    ) -> Result<(), String> {
        let Some(first) = files.first() else {
            return Ok(());
        };
        if mark.is_none() && stars.is_none() {
            return Ok(());
        }
        if stars.is_some_and(|value| value > 5) {
            return Err("评分应为 0 至 5 星。".into());
        }
        let mark: Option<Mark> = mark
            .map(|value| serde_json::from_value(Value::String(value)))
            .transpose()
            .map_err(|_| "照片标记无效。")?;
        let mut next = self.store.clone();
        let mut before = HashMap::new();
        let mut shared = HashMap::new();
        let keys: std::collections::HashSet<_> = files.iter().map(|file| &file.key).collect();
        for (primary, raw) in pairs {
            if !keys.contains(primary) || !keys.contains(raw) {
                return Err("配对原件已变化，请刷新。".into());
            }
            let left = self.store.records.get(primary);
            let right = self.store.records.get(raw);
            if let (Some(left), Some(right)) = (left, right) {
                if left.mark != right.mark || left.stars != right.stars {
                    return Err("标记存在冲突，请分开查看原件。".into());
                }
            }
            if let Some(record) = left.or(right) {
                shared.insert(primary, record);
                shared.insert(raw, record);
            }
        }
        for file in files {
            verify(file)?;
            let previous = self.store.records.get(&file.key);
            let mut record = shared
                .get(&file.key)
                .copied()
                .or(previous)
                .cloned()
                .unwrap_or_default();
            record.path.clone_from(&file.path);
            if let Some(mark) = mark {
                record.mark = mark;
            }
            if let Some(stars) = stars {
                record.stars = stars;
            }
            if record.mark == Mark::None && record.stars == 0 {
                next.records.remove(&file.key);
            } else {
                next.records.insert(file.key.clone(), record);
            }
            before.insert(file.key.clone(), previous.cloned());
        }
        if next.records != self.store.records {
            self.commit(next)?;
            self.changes.push(Change {
                focus_key: first.key.clone(),
                focus_path: first.path.clone(),
                before,
            });
        }
        Ok(())
    }

    pub fn undo(&mut self) -> Result<Option<String>, String> {
        let Some(change) = self.changes.last() else {
            return Ok(None);
        };
        let mut next = self.store.clone();
        for (key, previous) in &change.before {
            if let Some(record) = previous {
                next.records.insert(key.clone(), record.clone());
            } else {
                next.records.remove(key);
            }
        }
        let focus = entry(Path::new(&change.focus_path))
            .ok()
            .filter(|file| file.key == change.focus_key)
            .map(|_| change.focus_path.clone());
        self.commit(next)?;
        self.changes.pop();
        Ok(focus)
    }

    pub fn visit(&mut self, primary: &FileEntry, raw: Option<&FileEntry>) -> Result<(), String> {
        if !self.store.settings.history_enabled {
            return Ok(());
        }
        verify(primary)?;
        if let Some(raw) = raw {
            verify(raw)?;
        }
        let visit = Visit {
            path: primary.path.clone(),
            key: primary.key.clone(),
            raw_path: raw.map(|file| file.path.clone()),
            raw_key: raw.map(|file| file.key.clone()),
        };
        if self.store.recent.first() == Some(&visit) {
            return Ok(());
        }
        let mut next = self.store.clone();
        next.recent
            .retain(|old| old.key != visit.key && old.path != visit.path);
        next.recent.insert(0, visit);
        next.recent.truncate(HISTORY_LIMIT);
        self.commit(next)
    }

    pub fn remove_files(&mut self, keys: &std::collections::HashSet<String>) -> Result<(), String> {
        // Disk moves already happened. Keep the live library consistent even when saving fails.
        self.store.records.retain(|key, _| !keys.contains(key));
        self.store.recent.retain_mut(|visit| {
            if visit.raw_key.as_ref().is_some_and(|key| keys.contains(key)) {
                visit.raw_key = None;
                visit.raw_path = None;
            }
            if !keys.contains(&visit.key) {
                return true;
            }
            if let Some((key, path)) = visit.raw_key.take().zip(visit.raw_path.take()) {
                visit.key = key;
                visit.path = path;
                return true;
            }
            false
        });
        self.changes.retain_mut(|change| {
            change.before.retain(|key, _| !keys.contains(key));
            if keys.contains(&change.focus_key) {
                if let Some((key, old)) = change.before.iter().next() {
                    change.focus_key.clone_from(key);
                    if let Some(record) = self.store.records.get(key).or(old.as_ref()) {
                        change.focus_path.clone_from(&record.path);
                    }
                }
            }
            !change.before.is_empty()
        });
        save(&self.path, &self.store, false)
            .map_err(|e| format!("文件已移走，图库记录保存失败，请重新核对。{e}"))
    }

    pub fn forget(&mut self, path: Option<String>) -> Result<(), String> {
        let mut next = self.store.clone();
        next.recent
            .retain(|visit| path.as_ref().is_some_and(|path| path != &visit.path));
        if next.recent.len() == self.store.recent.len() {
            return Ok(());
        }
        self.commit(next)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    fn photo(dir: &Path, name: &str) -> FileEntry {
        let path = dir.join(name);
        fs::write(&path, [42]).unwrap();
        entry(&path).unwrap()
    }

    #[test]
    fn remove_only_successful_members_of_undo_and_history() {
        let root = tempfile::tempdir().unwrap();
        let mut db = Library::load(root.path()).unwrap();
        let jpg = photo(root.path(), "A.jpg");
        let raw = photo(root.path(), "A.ARW");
        db.visit(&jpg, Some(&raw)).unwrap();
        db.change(&[jpg.clone(), raw.clone()], Some("favorite".into()), None)
            .unwrap();
        db.remove_files(&[jpg.key.clone()].into_iter().collect())
            .unwrap();
        assert_eq!(db.snapshot()["recent"][0]["key"], raw.key);
        assert!(db.snapshot()["records"][&jpg.key].is_null());
        assert_eq!(db.undo().unwrap(), Some(raw.path));
        assert_eq!(db.snapshot()["records"], json!({}));
        assert_eq!(
            Library::load(root.path()).unwrap().snapshot()["records"],
            json!({})
        );
    }

    #[test]
    fn viewer_patch_preserves_gallery_and_explicit_null() {
        let temp = tempfile::tempdir().unwrap();
        let mut db = Library::load(temp.path()).unwrap();
        db.patch("main",json!({"folders":["A"],"lastFolder":"A/B","gridWidth":210,"positions":{"A/B":"A/B/1.jpg"}})).unwrap();
        db.patch("viewer-1", json!({"theme":"light","wheelNavigates":true}))
            .unwrap();
        assert!(db
            .patch("viewer-2", json!({"gridWidth":112,"theme":"dark"}))
            .is_err());
        let mut again = Library::load(temp.path()).unwrap();
        let state = &again.snapshot()["settings"];
        assert_eq!(state["positions"]["A/B"], "A/B/1.jpg");
        assert_eq!(state["lastFolder"], "A/B");
        assert_eq!(state["gridWidth"], 210.);
        assert_eq!(state["theme"], "light");
        assert_eq!(state["wheelNavigates"], true);
        again.patch("main", json!({"lastFolder":null})).unwrap();
        assert!(again.snapshot()["settings"]["lastFolder"].is_null());
    }

    #[test]
    fn filmstrip_position_is_a_shared_preference() {
        let dir = tempdir().unwrap();
        let mut db = Library::load(dir.path()).unwrap();
        db.update(json!({"gridWidth":210})).unwrap();
        assert_eq!(db.snapshot()["settings"]["filmstripPosition"], "bottom");
        db.patch("main", json!({"filmstripPosition":"left"}))
            .unwrap();
        assert_eq!(db.snapshot()["settings"]["filmstripPosition"], "left");
        db.patch("viewer-1", json!({"filmstripPosition":"right"}))
            .unwrap();
        assert!(db
            .patch("viewer-1", json!({"filmstripPosition":"top"}))
            .is_err());
        assert!(db
            .patch(
                "viewer-1",
                json!({"filmstripPosition":"bottom","gridWidth":112})
            )
            .is_err());
        let saved = Library::load(dir.path()).unwrap().snapshot();
        assert_eq!(saved["settings"]["filmstripPosition"], "right");
        assert_eq!(saved["settings"]["gridWidth"], 210.0);
    }

    #[test]
    fn viewer_preferences_upgrade_and_persist() {
        let dir = tempdir().unwrap();
        let mut library = Library::load(dir.path()).unwrap();
        library.update(json!({"wheelNavigates":true})).unwrap();
        let mut settings = library.snapshot()["settings"].clone();
        assert_eq!(settings["theme"], "dark");
        for theme in ["light", "system", "dark"] {
            settings["theme"] = json!(theme);
            library.update(settings.clone()).unwrap();
            let saved = Library::load(dir.path()).unwrap().snapshot();
            assert_eq!(saved["settings"]["theme"], theme);
            assert_eq!(saved["settings"]["wheelNavigates"], true);
        }
        assert!(library.update(json!({"theme":"unknown"})).is_err());
    }

    #[test]
    fn newly_paired_raw_inherits_rating_and_undo_restores_individuals() {
        let dir = tempdir().unwrap();
        let mut library = Library::load(dir.path()).unwrap();
        let pair = [
            photo(dir.path(), "photo.jpg"),
            photo(dir.path(), "photo.arw"),
        ];
        let keys = [(pair[0].key.clone(), pair[1].key.clone())];
        library.change(&pair[..1], None, Some(5)).unwrap();
        library
            .change_groups(&pair, &keys, Some("favorite".into()), None)
            .unwrap();
        for file in &pair {
            assert_eq!(library.snapshot()["records"][&file.key]["stars"], 5);
        }
        library.undo().unwrap();
        assert!(library.snapshot()["records"].get(&pair[1].key).is_none());
        library.change(&pair[1..], None, Some(2)).unwrap();
        assert!(library
            .change_groups(&pair, &keys, Some("favorite".into()), None)
            .is_err());
    }

    #[test]
    fn batch_preserves_independent_ratings_and_undo_focus() {
        let dir = tempdir().unwrap();
        let mut library = Library::load(dir.path()).unwrap();
        let files = [photo(dir.path(), "a.jpg"), photo(dir.path(), "b.dng")];
        library.change(&files[..1], None, Some(4)).unwrap();
        library
            .change(&files, Some("favorite".into()), None)
            .unwrap();
        library
            .change(&files, Some("favorite".into()), None)
            .unwrap();
        let snapshot = Library::load(dir.path()).unwrap().snapshot();
        assert_eq!(snapshot["records"][&files[0].key]["stars"], 4);
        assert_eq!(snapshot["records"][&files[1].key]["mark"], "favorite");
        assert_eq!(snapshot["canUndo"], false);
        assert_eq!(library.undo().unwrap().as_ref(), Some(&files[0].path));
        let snapshot = library.snapshot();
        assert_eq!(snapshot["records"][&files[0].key]["mark"], "none");
        assert!(snapshot["records"].get(&files[1].key).is_none());
        library.undo().unwrap();
        assert_eq!(library.snapshot()["records"], json!({}));
        assert_eq!(library.undo().unwrap(), None);
        assert_eq!(fs::read(&files[0].path).unwrap(), [42]);
    }

    #[test]
    fn stale_member_aborts_batch_and_replacement_cannot_inherit_undo() {
        let dir = tempdir().unwrap();
        let mut library = Library::load(dir.path()).unwrap();
        let files = [photo(dir.path(), "a.jpg"), photo(dir.path(), "b.jpg")];
        library.change(&files[..1], None, Some(2)).unwrap();
        library.change(&files[..1], None, Some(0)).unwrap();
        let before = library.snapshot();
        fs::write(&files[1].path, [1, 2, 3]).unwrap();
        assert!(library.change(&files, None, Some(4)).is_err());
        assert!(library.visit(&files[0], Some(&files[1])).is_err());
        assert!(library.change(&files[..1], None, Some(6)).is_err());
        assert!(library
            .change(&files[..1], Some("other".into()), None)
            .is_err());
        fs::rename(&files[0].path, dir.path().join("moved.jpg")).unwrap();
        let replacement = photo(dir.path(), "a.jpg");
        assert!(library.change(&files[..1], None, Some(5)).is_err());
        assert_eq!(library.snapshot(), before);
        assert_eq!(library.undo().unwrap(), None);
        let records = &Library::load(dir.path()).unwrap().snapshot()["records"];
        assert!(records.get(&replacement.key).is_none());
        assert_eq!(records[&files[0].key]["stars"], 2);
    }

    #[test]
    fn write_failures_preserve_memory_undo_and_disk() {
        let dir = tempdir().unwrap();
        let mut library = Library::load(dir.path()).unwrap();
        let files = [photo(dir.path(), "one.jpg")];
        library.change(&files, None, Some(1)).unwrap();
        let before = library.snapshot();
        assert!(library.update(json!([])).is_err());
        assert!(library.update(json!({"historyEnabled": "false"})).is_err());
        let backup = dir.path().join("backup");
        fs::rename(&library.path, &backup).unwrap();
        fs::create_dir(&library.path).unwrap();
        assert!(library.change(&files, None, Some(4)).is_err());
        assert!(library.update(json!({"waterfall": true})).is_err());
        assert!(library.visit(&files[0], None).is_err());
        assert!(library.undo().is_err());
        assert_eq!(library.snapshot(), before);
        fs::remove_dir(&library.path).unwrap();
        fs::rename(backup, &library.path).unwrap();
        library.undo().unwrap();
        assert_eq!(
            Library::load(dir.path()).unwrap().snapshot()["records"],
            json!({})
        );
        fs::write(&library.path, b"broken").unwrap();
        assert!(Library::load(dir.path()).is_err());
        assert_eq!(fs::read(&library.path).unwrap(), b"broken");
    }

    #[test]
    fn history_is_bounded_deduplicated_and_respects_preferences() {
        let dir = tempdir().unwrap();
        let mut library = Library::load(dir.path()).unwrap();
        let files: Vec<_> = (0..=HISTORY_LIMIT)
            .map(|index| photo(dir.path(), &format!("{index}.jpg")))
            .collect();
        for file in &files {
            library.visit(file, None).unwrap();
        }
        let raw = photo(dir.path(), "1.dng");
        library.visit(&files[1], Some(&raw)).unwrap();
        library
            .update(json!({"historyEnabled": false, "gridWidth": 500}))
            .unwrap();
        library.visit(&files[0], None).unwrap();
        let mut restored = Library::load(dir.path()).unwrap();
        let snapshot = restored.snapshot();
        assert_eq!(snapshot["settings"]["gridWidth"], 280.0);
        assert_eq!(snapshot["recent"].as_array().unwrap().len(), HISTORY_LIMIT);
        assert_eq!(snapshot["recent"][0]["rawKey"], raw.key);
        assert_eq!(snapshot["recent"][1]["key"], files[HISTORY_LIMIT].key);
        restored.forget(Some(files[1].path.clone())).unwrap();
        assert_eq!(restored.store.recent.len(), HISTORY_LIMIT - 1);
        restored.forget(None).unwrap();
        assert!(Library::load(dir.path()).unwrap().store.recent.is_empty());
    }
}
