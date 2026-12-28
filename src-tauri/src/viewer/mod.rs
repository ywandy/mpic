//! The render loop owns the viewports and GPU. Only the decode job touches files.
pub(crate) mod decode;
mod platform;
mod renderer;
mod viewport;

use crate::{catalog::FileEntry, commands::Session, media};
use std::{
    collections::HashMap,
    path::Path,
    sync::{mpsc, Arc, Mutex},
};
use tauri::{ipc::Channel, Manager, State, WebviewWindow};
use viewport::{Area, Frame, Input, Viewport};

#[derive(serde::Serialize, Clone, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    #[serde(skip_serializing_if = "Option::is_none")]
    frame: Option<Frame>,
    zoom: f64,
    fitted: bool,
    actual: bool,
    loading: bool,
    failed: bool,
    native: bool,
    fallback: bool,
}

#[derive(PartialEq, Eq, Debug)]
enum Detail {
    Preview,
    Waiting,
    Ready,
    Failed,
    Fallback,
}

impl Detail {
    fn input(&mut self, view: &mut Viewport, input: Input) {
        if *self == Detail::Failed && matches!(input, Input::Actual { .. } | Input::Peek { .. }) {
            return;
        }
        let was_active = view.wants_detail();
        view.apply(input);
        if !was_active && view.wants_detail() && *self != Detail::Failed {
            // Revalidate even a cached version on each new detail session.
            *self = Detail::Waiting
        } else if !view.wants_detail() && *self == Detail::Fallback {
            *self = Detail::Preview;
        }
    }

    fn can_start(&self, working: bool, uploading: bool) -> bool {
        *self == Self::Waiting && !working && !uploading
    }
}

struct Photo {
    window: WebviewWindow,
    token: u32,
    file: FileEntry,
    viewport: Viewport,
    detail: Detail,
    changes: Channel<Snapshot>,
    last: Option<Snapshot>,
    dirty: bool,
}

impl Photo {
    fn publish(&mut self, native: bool) {
        let v = &self.viewport;
        let snapshot = Snapshot {
            // On the GPU, a pan only changes the draw call, not the controls.
            frame: (!native).then(|| v.frame()),
            zoom: v.zoom(),
            fitted: v.fitted(),
            actual: v.actual(),
            loading: self.detail == Detail::Waiting && v.wants_detail(),
            failed: self.detail == Detail::Failed,
            native,
            fallback: self.detail == Detail::Fallback,
        };
        if self.last.as_ref() != Some(&snapshot) {
            let _ = self.changes.send(snapshot.clone());
            self.last = Some(snapshot);
        }
    }
}

type Owners = Arc<Mutex<HashMap<String, u32>>>;
fn current(owners: &HashMap<String, u32>, label: &str, token: u32) -> bool {
    owners.get(label) == Some(&token)
}

enum Loaded {
    Cached,
    Pixels(decode::Image),
}

enum Message {
    Open(Box<Photo>),
    Input(String, u32, Vec<Input>),
    Close(String, Option<u32>),
    Size(String, u32, Option<[u32; 2]>),
    Decoded(String, u32, Option<Loaded>),
}

pub struct Engine {
    tx: mpsc::Sender<Message>,
    owners: Owners,
}

impl Default for Engine {
    fn default() -> Self {
        let (tx, rx) = mpsc::channel();
        let owners = Owners::default();
        let active = owners.clone();
        std::thread::Builder::new()
            .name("mpic-photo".into())
            .spawn(move || run(rx, active))
            .expect("无法启动看图线程");
        Self { tx, owners }
    }
}

impl Engine {
    pub fn close(&self, label: &str, token: Option<u32>) {
        let mut owners = self.owners.lock().unwrap();
        if token.is_none_or(|id| current(&owners, label, id)) {
            owners.remove(label);
            let _ = self.tx.send(Message::Close(label.to_owned(), token));
        }
    }
}

fn authorized(session: &Session, label: &str, file: &FileEntry) -> bool {
    label.starts_with("viewer-")
        && file.kind == "image"
        && session.access.permits(file)
        && session
            .windows
            .lock()
            .unwrap()
            .entries
            .get(label)
            .is_some_and(|entry| entry.source.contains(file))
}

#[tauri::command]
pub fn photo_open(
    window: WebviewWindow,
    engine: State<'_, Engine>,
    token: u32,
    file: FileEntry,
    area: Area,
    preview: [u32; 2],
    changes: Channel<Snapshot>,
) -> Result<(), String> {
    if !area.valid()
        || preview.iter().any(|d| !(1..=2048).contains(d))
        || !authorized(&window.state::<Session>(), window.label(), &file)
    {
        return Err("无法打开预览".into());
    }
    let mut owners = engine.owners.lock().unwrap();
    owners.insert(window.label().to_owned(), token);
    engine
        .tx
        .send(Message::Open(Box::new(Photo {
            window,
            token,
            file,
            viewport: Viewport::new(area, preview),
            detail: Detail::Preview,
            changes,
            last: None,
            dirty: true,
        })))
        .map_err(|_| "看图引擎已关闭".into())
}

#[tauri::command]
pub fn photo_input(
    window: WebviewWindow,
    engine: State<'_, Engine>,
    token: u32,
    inputs: Vec<Input>,
) {
    if !inputs.is_empty() && inputs.len() <= 256 {
        let _ = engine
            .tx
            .send(Message::Input(window.label().to_owned(), token, inputs));
    }
}

#[tauri::command]
pub fn photo_close(window: WebviewWindow, engine: State<'_, Engine>, token: u32) {
    engine.close(window.label(), Some(token));
}

// Metadata is independent of the full-resolution decode slot shared by all windows.
fn read_size(photo: &Photo, owners: Owners) {
    let file = photo.file.clone();
    let token = photo.token;
    let label = photo.window.label().to_owned();
    let app = photo.window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        if !current(&owners.lock().unwrap(), &label, token) {
            return;
        }
        let session = app.state::<Session>();
        let size = (|| {
            if !authorized(&session, &label, &file) {
                return None;
            }
            session.access.verify(&file).ok()?;
            let info = media::info(Path::new(&file.path)).ok()?;
            let size = [
                info["width"].as_u64()?.try_into().ok()?,
                info["height"].as_u64()?.try_into().ok()?,
            ];
            decode::byte_count(size).ok()?;
            Some(size)
        })();
        let _ = app
            .state::<Engine>()
            .tx
            .send(Message::Size(label, token, size));
    });
}

// Single in-flight decode bounds native working memory. Waiting jobs live in the
// per-window state, so changing files drops queued work without a backlog.
fn start_decode(photo: &Photo, owners: Owners, cached: bool, size: [u32; 2]) {
    let file = photo.file.clone();
    let token = photo.token;
    let label = photo.window.label().to_owned();
    let app = photo.window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let tx = &app.state::<Engine>().tx;
        let session = app.state::<Session>();
        let valid = || {
            current(&owners.lock().unwrap(), &label, token) && authorized(&session, &label, &file)
        };
        let load = || -> Option<Loaded> {
            if !valid() {
                return None;
            }
            session.access.verify(&file).ok()?;
            if cached {
                return Some(Loaded::Cached);
            }
            let image = decode::decode(Path::new(&file.path), size).ok()?;
            if !valid() {
                return None;
            }
            session.access.verify(&file).ok()?;
            Some(Loaded::Pixels(image))
        };
        let image =
            std::panic::catch_unwind(std::panic::AssertUnwindSafe(load)).unwrap_or_default();
        let _ = tx.send(Message::Decoded(label, token, image));
    });
}

fn run(rx: mpsc::Receiver<Message>, owners: Owners) {
    let mut photos = HashMap::<String, Box<Photo>>::new();
    let mut cache = decode::Cache::default();
    let mut working = false;
    let mut renderer = renderer::Renderer::default();
    let mut uploading = false;
    loop {
        // Sleep indefinitely while idle, but yield to new input between upload batches.
        let message = if uploading {
            match rx.recv_timeout(std::time::Duration::from_millis(2)) {
                Ok(m) => Some(m),
                Err(mpsc::RecvTimeoutError::Timeout) => None,
                Err(_) => break,
            }
        } else {
            let Ok(m) = rx.recv() else { break };
            Some(m)
        };
        uploading = false;
        for event in message.into_iter().chain(rx.try_iter().take(128)) {
            match event {
                Message::Open(photo) => {
                    read_size(&photo, owners.clone());
                    photos.insert(photo.window.label().to_owned(), photo);
                }
                Message::Close(label, token) => {
                    if token.is_none() {
                        renderer.destroy(&label);
                        if owners.lock().unwrap().is_empty() {
                            cache = decode::Cache::default();
                        }
                    }
                    if photos
                        .get(&label)
                        .is_some_and(|p| token.is_none_or(|t| t == p.token))
                    {
                        photos.remove(&label);
                    }
                }
                Message::Input(label, token, inputs) => {
                    if let Some(p) = photos.get_mut(&label).filter(|p| p.token == token) {
                        for input in inputs {
                            p.detail.input(&mut p.viewport, input);
                        }
                        p.dirty = true;
                    }
                }
                Message::Size(label, token, size) => {
                    if let Some(p) = photos.get_mut(&label).filter(|p| p.token == token) {
                        if let Some(size) = size {
                            p.viewport.dimensions(size);
                        } else {
                            p.viewport.cancel_detail();
                            p.detail = Detail::Failed;
                        }
                        p.dirty = true;
                    }
                }
                Message::Decoded(label, token, image) => {
                    working = false;
                    if let Some(p) = photos.get_mut(&label).filter(|p| p.token == token) {
                        if let Some(result) = image {
                            if let Loaded::Pixels(decoded) = result {
                                cache.insert(p.file.version.clone(), decoded)
                            }
                            if let Some(data) = cache.get(&p.file.version) {
                                p.viewport.dimensions(data.size);
                                p.detail = Detail::Ready;
                            }
                        } else {
                            p.viewport.cancel_detail();
                            p.detail = Detail::Failed;
                        }
                        p.dirty = true;
                    }
                }
            }
        }
        for (label, p) in &mut photos {
            if !current(&owners.lock().unwrap(), label, p.token) {
                continue;
            }
            if p.dirty
                && p.detail == Detail::Ready
                && p.viewport.wants_detail()
                && cache.get(&p.file.version).is_none()
            {
                p.detail = Detail::Waiting;
            }
            if !p.dirty {
                continue;
            }
            p.dirty = false;
            let mut native = false;
            if p.detail == Detail::Ready && p.viewport.wants_detail() {
                let image = cache.get(&p.file.version).expect("resident image");
                let painted = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                    renderer.paint(
                        &p.window,
                        &p.file.version,
                        image,
                        p.viewport.area,
                        p.viewport.frame(),
                        || {
                            current(&owners.lock().unwrap(), label, p.token)
                                && authorized(&p.window.state::<Session>(), label, &p.file)
                        },
                    )
                }))
                .unwrap_or_default();
                match painted {
                    Some(true) => native = true,
                    Some(false) => {
                        p.dirty = true;
                        uploading = true;
                    }
                    None => {
                        renderer.destroy(label);
                        p.detail = Detail::Fallback;
                    }
                }
            }
            if !current(&owners.lock().unwrap(), label, p.token) {
                continue;
            }
            if (native || p.detail == Detail::Fallback)
                && !authorized(&p.window.state::<Session>(), label, &p.file)
            {
                native = false;
                p.viewport.cancel_detail();
                p.detail = Detail::Failed;
            }
            p.publish(native);
        }
        // Run after *all* windows have painted. Reserving for B before A's
        // final batch could evict A and perpetually alternate the two decodes.
        for (label, p) in &photos {
            if !p.detail.can_start(working, uploading) || !p.viewport.wants_detail() {
                continue;
            }
            let Some(size) = p.viewport.dimensions_if_known() else {
                continue;
            };
            if !current(&owners.lock().unwrap(), label, p.token) {
                continue;
            }
            renderer.warm();
            let cached = cache.get(&p.file.version).is_some();
            if !cached {
                cache.reserve(decode::byte_count(size).unwrap())
            }
            working = true;
            start_decode(p, owners.clone(), cached, size);
            break;
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn wait_for_resident_tiles_before_decoding_another_window() {
        // Two 60 MP images cannot both be resident in the shared CPU cache.
        assert!(2 * decode::byte_count([9504, 6336]).unwrap() > 320 * 1024 * 1024);
        let b = Detail::Waiting;
        assert!(!b.can_start(true, false));
        assert!(!b.can_start(false, true));
        assert!(b.can_start(false, false));
    }

    #[test]
    fn returning_to_a_cached_photo_requires_fresh_verification() {
        let mut view = Viewport::new(
            Area {
                width: 900.,
                height: 600.,
                density: 2.,
                ..Area::default()
            },
            [2048, 1536],
        );
        view.dimensions([4000, 3000]);
        view.apply(Input::Actual { point: None });
        let mut detail = Detail::Ready;
        detail.input(&mut view, Input::Pan { x: 2., y: 2. });
        assert_eq!(detail, Detail::Ready);
        detail.input(&mut view, Input::Fit);
        detail.input(
            &mut view,
            Input::Peek {
                on: true,
                point: None,
            },
        );
        assert_eq!(detail, Detail::Waiting);
    }

    #[test]
    fn original_is_scoped_to_its_window_and_version() {
        use crate::viewer_window::{Source, WindowState};
        let session = Session::default();
        let mut file = crate::catalog::entry(
            &Path::new(env!("CARGO_MANIFEST_DIR")).join("../Tests/fixtures/exposure.jpg"),
        )
        .unwrap();
        let mut window = WindowState::default();
        window.source = Source::new(std::slice::from_ref(&file));
        session
            .windows
            .lock()
            .unwrap()
            .entries
            .insert("viewer-a".into(), window);
        session.access.allow_files(std::slice::from_ref(&file));
        assert!(authorized(&session, "viewer-a", &file));
        session
            .access
            .forget(&[file.key.clone()].into_iter().collect());
        assert!(!authorized(&session, "viewer-a", &file));
        session.access.allow_files(std::slice::from_ref(&file));
        assert!(!authorized(&session, "viewer-b", &file));
        assert!(!authorized(&session, "main", &file));
        file.version.push('1');
        assert!(!authorized(&session, "viewer-a", &file));
    }

    #[test]
    fn only_the_current_window_and_generation_can_publish() {
        let mut owners = HashMap::new();
        owners.insert("a".to_string(), 2);
        owners.insert("b".to_string(), 1);
        assert!(!current(&owners, "a", 1));
        assert!(current(&owners, "b", 1));
        owners.remove("b");
        assert!(!current(&owners, "b", 1));
    }
}
