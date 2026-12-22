use super::{entry, Mark, Record, Store, Visit, PENDING};
use plist::{Date, Value};
use serde::Deserialize;
use std::ffi::{c_char, CString};
use std::fs;
use std::io::ErrorKind;
use std::path::Path;
use std::time::{Duration, UNIX_EPOCH};
use url::Url;
use uuid::Uuid;

unsafe extern "C" {
    fn mpic_legacy_identity(
        path: *const c_char,
        volume: *mut u8,
        number: *mut u64,
        created: *mut f64,
    ) -> i32;
}

#[derive(Deserialize)]
struct Identity {
    volume: String,
    number: u64,
    created: Date,
}

impl Identity {
    fn pending_key(&self) -> Result<String, String> {
        let volume = Uuid::parse_str(&self.volume).map_err(|_| "0.4 卷 UUID 无效。")?;
        Ok(format!(
            "{PENDING}{volume}:{}:{}",
            self.number,
            self.created.to_xml_format()
        ))
    }

    fn read(path: &str) -> Option<Self> {
        let name = CString::new(path).ok()?;
        let mut volume = [0; 16];
        let mut number = 0;
        let mut created = 0.0;
        let success = unsafe {
            mpic_legacy_identity(
                name.as_ptr(),
                volume.as_mut_ptr(),
                &mut number,
                &mut created,
            )
        };
        if success == 0 {
            return None;
        }
        let epoch = UNIX_EPOCH + Duration::from_secs(978_307_200);
        let offset = Duration::try_from_secs_f64(created.abs()).ok()?;
        let time = if created < 0.0 {
            epoch.checked_sub(offset)?
        } else {
            epoch.checked_add(offset)?
        };
        Some(Self {
            volume: Uuid::from_bytes(volume).to_string(),
            number,
            created: Date::from(time),
        })
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct FileUrl {
    relative: String,
}

impl FileUrl {
    fn path(self) -> Result<String, String> {
        Url::parse(&self.relative)
            .ok()
            .filter(|url| {
                url.scheme() == "file" && url.query().is_none() && url.fragment().is_none()
            })
            .and_then(|url| url.to_file_path().ok())
            .and_then(|path| path.into_os_string().into_string().ok())
            .filter(|path| !path.contains('\0'))
            .ok_or_else(|| "0.4 照片地址无效。".into())
    }
}

#[derive(Deserialize)]
struct Rating {
    mark: Mark,
    stars: u8,
}

#[derive(Deserialize)]
struct Entry {
    url: FileUrl,
    record: Rating,
}

#[derive(Deserialize)]
struct Location {
    identity: Identity,
    url: FileUrl,
    #[serde(rename = "rawURL")]
    raw_url: Option<FileUrl>,
    #[serde(rename = "rawIdentity")]
    raw_identity: Option<Identity>,
}

fn read(path: &Path) -> Result<Option<Value>, String> {
    match fs::read(path) {
        Ok(bytes) => Value::from_reader(std::io::Cursor::new(bytes))
            .map(Some)
            .map_err(|error| format!("0.4 文件 {} 损坏：{error}", path.display())),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(None),
        Err(error) => Err(format!("无法读取 0.4 文件 {}：{error}", path.display())),
    }
}

fn invalid(error: plist::Error) -> String {
    format!("无法解析 0.4 图库：{error}")
}

pub(super) fn import(dir: &Path) -> Result<Store, String> {
    let Some(support) = dir
        .parent()
        .filter(|path| path.ends_with("Application Support"))
    else {
        return Ok(Store::default());
    };
    let Some(library) = support.parent() else {
        return Ok(Store::default());
    };
    let Some(defaults) = read(&library.join("Preferences/com.ywandy.mpic.plist"))? else {
        return Ok(Store::default());
    };
    let prefs = defaults.as_dictionary().ok_or("0.4 偏好设置格式无效。")?;
    let mut store = Store {
        settings: plist::from_value(&defaults).map_err(invalid)?,
        ..Store::default()
    };
    if let Some(data) = prefs.get("photoRecent") {
        let data = data.as_data().ok_or("0.4 浏览记录格式无效。")?;
        for visit in plist::from_bytes::<Vec<Location>>(data).map_err(invalid)? {
            let raw = visit.raw_url.zip(visit.raw_identity);
            let (raw_path, raw_key) = match raw {
                Some((url, identity)) => (Some(url.path()?), Some(identity.pending_key()?)),
                None => (None, None),
            };
            store.recent.push(Visit {
                path: visit.url.path()?,
                key: visit.identity.pending_key()?,
                raw_path,
                raw_key,
            });
        }
    }
    if let Some(identifier) = prefs.get("photoRecordsID") {
        let id = identifier
            .as_string()
            .and_then(|value| Uuid::parse_str(value).ok())
            .ok_or("0.4 照片记录 ID 无效。")?;
        let path = support.join("mpic").join(format!("{id:X}.plist"));
        if let Some(data) = read(&path)? {
            let items = data.as_array().ok_or("0.4 照片记录格式无效。")?;
            for pair in items.chunks(2) {
                let [identity, value] = pair else {
                    return Err("0.4 照片记录不完整。".into());
                };
                let identity: Identity = plist::from_value(identity).map_err(invalid)?;
                let value: Entry = plist::from_value(value).map_err(invalid)?;
                let record = Record {
                    path: value.url.path()?,
                    mark: value.record.mark,
                    stars: value.record.stars,
                };
                if store
                    .records
                    .insert(identity.pending_key()?, record)
                    .is_some()
                {
                    return Err("0.4 照片记录存在重复身份。".into());
                }
            }
        }
    }
    Ok(store)
}

fn verified_key(path: &str, expected: &str) -> Option<String> {
    if !expected.starts_with(PENDING) {
        return None;
    }
    let file = entry(Path::new(path)).ok()?;
    if Identity::read(path)?.pending_key().ok()? != expected {
        return None;
    }
    super::verify(&file).ok()?;
    Some(file.key)
}

pub(super) fn resolve(store: &mut Store) -> bool {
    let resolved: Vec<_> = store
        .records
        .iter()
        .filter_map(|(old, record)| Some((old.clone(), verified_key(&record.path, old)?)))
        .collect();
    let mut changed = !resolved.is_empty();
    for (old, key) in resolved {
        if let Some(record) = store.records.remove(&old) {
            store.records.entry(key).or_insert(record);
        }
    }
    for visit in &mut store.recent {
        if let Some(key) = verified_key(&visit.path, &visit.key) {
            visit.key = key;
            changed = true;
        }
        if let (Some(path), Some(old)) = (&visit.raw_path, &visit.raw_key) {
            if let Some(key) = verified_key(path, old) {
                visit.raw_key = Some(key);
                changed = true;
            }
        }
    }
    changed
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::library::{Library, STORE};
    use serde_json::json;
    use tempfile::tempdir;

    fn identity(path: &Path) -> Value {
        let current = Identity::read(path.to_str().unwrap()).unwrap();
        let mut value = plist::to_value(&json!({
            "volume": current.volume.to_uppercase(), "number": current.number
        }))
        .unwrap();
        value
            .as_dictionary_mut()
            .unwrap()
            .insert("created".into(), Value::Date(current.created));
        value
    }

    #[test]
    fn imports_swift_records_and_retries_offline_raw_without_rereading_defaults() {
        let root = tempdir().unwrap();
        let support = root.path().join("Library/Application Support");
        let dir = support.join("com.ywandy.mpic");
        let prefs = root
            .path()
            .join("Library/Preferences/com.ywandy.mpic.plist");
        let id = "1AA7735B-17A7-4CCC-AC49-A1224A467EE2";
        let records = support.join("mpic").join(format!("{id}.plist"));
        fs::create_dir_all(prefs.parent().unwrap()).unwrap();
        fs::create_dir_all(records.parent().unwrap()).unwrap();
        let photo = root.path().join("风景 #%.jpg");
        let raw = root.path().join("风景 #%.dng");
        let offline = root.path().join("offline.dng");
        fs::write(&photo, [42]).unwrap();
        fs::write(&raw, [21]).unwrap();
        let url = json!({"relative": Url::from_file_path(&photo).unwrap().as_str()});
        let raw_url = json!({"relative": Url::from_file_path(&raw).unwrap().as_str()});
        let mut location = plist::to_value(&json!({"url": url, "rawURL": raw_url})).unwrap();
        let fields = location.as_dictionary_mut().unwrap();
        fields.insert("identity".into(), identity(&photo));
        fields.insert("rawIdentity".into(), identity(&raw));
        let mut history = Vec::new();
        Value::Array(vec![location])
            .to_writer_binary(&mut history)
            .unwrap();
        let mut defaults = plist::to_value(&json!({
            "folders": ["/Pictures"], "lastFolder": "/Pictures", "recursiveFolders": ["/Pictures"],
            "positions": {"/Pictures": photo}, "gridWidth": 211.5, "waterfall": true,
            "autoAdvance": true, "wheelNavigates": true, "historyEnabled": false,
            "photoRecordsID": id
        }))
        .unwrap();
        defaults
            .as_dictionary_mut()
            .unwrap()
            .insert("photoRecent".into(), Value::Data(history));
        defaults.to_file_binary(&prefs).unwrap();
        let record = json!({"mark":"favorite", "stars":4});
        Value::Array(vec![
            identity(&photo),
            plist::to_value(&json!({"url":url,"record":record})).unwrap(),
            identity(&raw),
            plist::to_value(&json!({"url":raw_url,"record":record})).unwrap(),
        ])
        .to_file_binary(&records)
        .unwrap();
        let original = (fs::read(&prefs).unwrap(), fs::read(&records).unwrap());
        fs::rename(&raw, &offline).unwrap();
        fs::write(&raw, [1]).unwrap();
        let snapshot = Library::load(&dir).unwrap().snapshot();
        assert_eq!(
            snapshot["settings"],
            json!({
                "folders": ["/Pictures"], "lastFolder": "/Pictures", "recursiveFolders": ["/Pictures"],
                "positions": {"/Pictures": photo}, "gridWidth": 211.5, "waterfall": true,
                "autoAdvance": true, "wheelNavigates": true, "historyEnabled": false, "theme": "dark",
                "filmstripPosition": "bottom"
            })
        );
        let key = entry(&photo).unwrap().key;
        assert_eq!(
            snapshot["records"],
            json!({&key:{"path":photo,"mark":"favorite","stars":4}})
        );
        assert_eq!(snapshot["recent"], json!([{"path":photo,"key":key}]));
        assert!(snapshot.get("warning").is_some());
        assert_eq!(
            original,
            (fs::read(&prefs).unwrap(), fs::read(&records).unwrap())
        );
        fs::write(&prefs, b"changed after migration").unwrap();
        fs::rename(&offline, &raw).unwrap();
        let restored = Library::load(&dir).unwrap().snapshot();
        let raw_key = entry(&raw).unwrap().key;
        assert_eq!(restored["recent"][0]["rawKey"], raw_key);
        assert_eq!(restored["records"][raw_key]["stars"], 4);
        assert!(restored.get("warning").is_none());
        assert_eq!(restored, Library::load(&dir).unwrap().snapshot());
    }

    #[test]
    fn volume_number_and_creation_date_must_all_match() {
        let root = tempdir().unwrap();
        let path = root.path().join("same.jpg");
        fs::write(&path, [1]).unwrap();
        let name = path.to_str().unwrap();
        let mut old = Identity::read(name).unwrap();
        assert_eq!(
            verified_key(name, &old.pending_key().unwrap()),
            Some(entry(&path).unwrap().key)
        );
        old.number += 1;
        assert!(verified_key(name, &old.pending_key().unwrap()).is_none());
        old.number -= 1;
        let volume = std::mem::replace(&mut old.volume, Uuid::new_v4().to_string());
        assert!(verified_key(name, &old.pending_key().unwrap()).is_none());
        old.volume = volume;
        old.created = Date::from(UNIX_EPOCH);
        assert!(verified_key(name, &old.pending_key().unwrap()).is_none());
    }

    #[test]
    fn malformed_legacy_input_is_retryable_and_never_clobbered() {
        let root = tempdir().unwrap();
        let support = root.path().join("Library/Application Support");
        let dir = support.join("com.ywandy.mpic");
        let prefs = root
            .path()
            .join("Library/Preferences/com.ywandy.mpic.plist");
        let id = Uuid::new_v4();
        let records = support.join("mpic").join(format!("{id:X}.plist"));
        fs::create_dir_all(prefs.parent().unwrap()).unwrap();
        fs::create_dir_all(records.parent().unwrap()).unwrap();
        fs::write(&prefs, b"invalid preferences").unwrap();
        assert!(Library::load(&dir).is_err());
        assert!(!dir.join(STORE).exists());
        assert_eq!(fs::read(&prefs).unwrap(), b"invalid preferences");
        plist::to_file_binary(&prefs, &json!({"photoRecordsID": "../../other"})).unwrap();
        assert!(Library::load(&dir).is_err());
        assert!(!dir.join(STORE).exists());
        plist::to_file_binary(&prefs, &json!({"photoRecordsID": id.to_string()})).unwrap();
        for broken in [
            b"broken".as_slice(),
            b"<plist><array><dict/></array></plist>",
        ] {
            fs::write(&records, broken).unwrap();
            assert!(Library::load(&dir).is_err());
            assert!(!dir.join(STORE).exists());
            assert_eq!(fs::read(&records).unwrap(), broken);
        }
        Value::Array(Vec::new()).to_file_binary(&records).unwrap();
        let snapshot = Library::load(&dir).unwrap().snapshot();
        assert_eq!(snapshot["settings"]["historyEnabled"], true);
        assert_eq!(snapshot["settings"]["gridWidth"], 184.0);
    }
}
