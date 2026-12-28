#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod access;
mod catalog;
mod commands;
mod export;
mod library;
mod media;
mod protocol;
mod thumbnail_cache;
mod trash;
mod update;
mod viewer;
mod viewer_window;

use commands::{send_paths, Session};
use tauri::menu::{AboutMetadata, Menu, MenuBuilder, SubmenuBuilder};
use tauri::{Emitter, Manager, RunEvent};

#[cfg(target_os = "macos")]
unsafe extern "C" {
    fn mpic_apply_material(view: *mut std::ffi::c_void);
    fn mpic_watch_material(view: *mut std::ffi::c_void);
    fn mpic_trackpad(view: *mut std::ffi::c_void);
}

fn menu(app: &tauri::AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let package = app.package_info();
    let name = package.name.as_str();
    let about = AboutMetadata {
        name: Some(name.into()),
        version: Some(package.version.to_string()),
        #[cfg(target_os = "macos")]
        short_version: Some(String::new()),
        authors: Some(vec![package.authors.into()]),
        comments: Some(package.description.into()),
        credits: Some(format!(
            "{}\n作者　{}",
            package.description, package.authors
        )),
        ..Default::default()
    };
    let application = SubmenuBuilder::new(app, name)
        .about_with_text(format!("关于 {name}"), Some(about))
        .text("update", "检查更新…")
        .separator()
        .text("settings", "设置与默认打开方式…")
        .separator()
        .hide_with_text(format!("隐藏 {name}"))
        .quit_with_text(format!("退出 {name}"))
        .build()?;
    let file = SubmenuBuilder::new(app, "文件")
        .text("open", "打开文件…")
        .text("add", "添加文件夹…")
        .text("refresh", "刷新目录")
        .text("export", "导出副本…")
        .text(
            "trash",
            if cfg!(windows) {
                "移到回收站…"
            } else {
                "移到废纸篓…"
            },
        )
        .separator()
        .close_window_with_text("关闭窗口")
        .build()?;
    let edit = SubmenuBuilder::new(app, "编辑")
        .text("undo", "撤销标记")
        .text("copy", "复制")
        .text("paths", "复制路径")
        .text("paste", "粘贴")
        .text("select-all", "全选")
        .text("search", "查找文件名")
        .build()?;
    let view = SubmenuBuilder::new(app, "显示")
        .text("gallery", "返回图库")
        .text("info", "文件信息")
        .text("fit", "适合窗口")
        .text("actual", "原始像素")
        .text("immersive", "切换沉浸模式")
        .separator()
        .fullscreen_with_text("切换全屏")
        .minimize_with_text("最小化")
        .build()?;
    let windows = SubmenuBuilder::new(app, "窗口")
        .text("gallery-window", "显示图库")
        .build()?;
    #[cfg(target_os = "macos")]
    windows.set_as_windows_menu_for_nsapp()?;
    MenuBuilder::new(app)
        .items(&[&application, &file, &edit, &view, &windows])
        .build()
}

#[cfg(feature = "smoke")]
#[tauri::command]
fn smoke_fixture(window: tauri::WebviewWindow, kind: String) -> Result<(), String> {
    let base = std::path::PathBuf::from(
        std::env::var_os("MPIC_TEST_DIRECTORY").ok_or("missing temporary library")?,
    );
    let folder = base.parent().ok_or("missing fixture")?.join("jpg");
    match kind.as_str() {
        "folder" => send_paths(window.app_handle(), vec![folder]),
        "batch" => send_paths(
            window.app_handle(),
            (1..=50)
                .map(|n| folder.join(format!("{n:03}.jpg")))
                .collect(),
        ),
        #[cfg(target_os = "macos")]
        "gallery.png" | "manifest.png" | "viewer.png" => {
            let name = std::ffi::CString::new(kind).unwrap();
            window
                .with_webview(move |view| unsafe {
                    unsafe extern "C" {
                        fn mpic_test_snapshot(
                            view: *mut std::ffi::c_void,
                            name: *const std::ffi::c_char,
                        );
                    }
                    mpic_test_snapshot(view.inner(), name.as_ptr());
                })
                .map_err(|e| e.to_string())?;
        }
        _ => return Err("unknown smoke fixture".into()),
    }
    Ok(())
}

#[cfg(feature = "smoke")]
#[tauri::command]
fn smoke_external(window: tauri::WebviewWindow, state: tauri::State<'_, Session>) -> bool {
    state
        .windows
        .lock()
        .unwrap()
        .get(window.label())
        .is_ok_and(|entry| entry.scan_allowed)
}

fn main() {
    let session = Session::default();
    let arguments: Vec<_> = std::env::args_os()
        .skip(1)
        .map(std::path::PathBuf::from)
        .filter(|path| path.exists())
        .filter_map(|path| path.canonicalize().ok())
        .collect();
    if !arguments.is_empty() {
        session.pending.lock().unwrap().push_back(arguments);
    }
    let mut context = tauri::generate_context!();
    if cfg!(feature = "smoke") {
        let window = &mut context.config_mut().app.windows[0];
        window.background_throttling =
            Some(tauri::utils::config::BackgroundThrottlingPolicy::Disabled);
        if cfg!(feature = "viewer-smoke") {
            window.visible = false;
            window.focus = false;
            window.focusable = false;
            window.skip_taskbar = true;
        } else {
            // The general desktop suite uses requestAnimationFrame, which WebKit suspends when hidden.
            window.always_on_top = cfg!(target_os = "macos");
        }
    }
    let builder = tauri::Builder::default();
    #[cfg(all(target_os = "macos", feature = "viewer-smoke"))]
    let builder = builder.activate_ignoring_other_apps(false);
    #[cfg(not(feature = "smoke"))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
        let paths: Vec<_> = args
            .into_iter()
            .skip(1)
            .map(|path| std::path::Path::new(&cwd).join(path))
            .filter_map(|path| path.canonicalize().ok())
            .collect();
        if paths.is_empty() {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        } else {
            send_paths(app, paths);
        }
    }));
    #[cfg(feature = "smoke")]
    let builder = {
        use tauri::Listener;
        builder.setup(|app| {
            #[cfg(target_os = "macos")]
            if let Some(window) = app.get_webview_window("main") {
                app.listen("smoke-folder-drop", move |_| {
                    unsafe extern "C" {
                        fn mpic_test_folder_drop(view: *mut std::ffi::c_void);
                    }
                    window
                        .with_webview(|view| unsafe { mpic_test_folder_drop(view.inner()) })
                        .unwrap();
                });
            }
            let handle = app.handle().clone();
            app.listen("smoke-result", move |event| {
                println!("mpic smoke {}", event.payload());
                handle.exit(if event.payload().contains("PASSED") {
                    0
                } else {
                    1
                });
            });
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(120));
                handle.exit(2);
            });
            Ok(())
        })
    };
    #[cfg(any(target_os = "macos", feature = "smoke"))]
    let builder = builder.on_page_load(|window, payload| {
        if !matches!(payload.event(), tauri::webview::PageLoadEvent::Finished) {
            return;
        }
        #[cfg(target_os = "macos")]
        if let Err(error) = window.with_webview(|view| unsafe {
            mpic_apply_material(view.inner());
            mpic_watch_material(view.inner());
            mpic_trackpad(view.inner());
        }) {
            eprintln!("无法同步窗口材质：{error}");
        }
        #[cfg(all(feature = "smoke", not(feature = "viewer-smoke")))]
        window
            .eval(include_str!("../../Tests/desktop-smoke.js"))
            .unwrap();
        #[cfg(feature = "viewer-smoke")]
        window
            .eval(include_str!("../../Tests/viewer-smoke.js"))
            .unwrap();
    });
    let app = builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(update::Pending::default())
        .manage(session)
        .manage(viewer::Engine::default())
        .menu(menu)
        .on_menu_event(|app, event| {
            let command = event.id().as_ref();
            if command == "gallery-window" {
                let _ = viewer_window::show_gallery(app.clone());
                return;
            }
            if let Some(window) = app
                .webview_windows()
                .into_values()
                .find(|w| w.is_focused().unwrap_or(false))
            {
                let _ = app.emit_to(window.label(), "menu-action", command);
            }
        })
        .on_window_event(|window, event| {
            let label = window.label();
            let app = window.app_handle();
            if matches!(event, tauri::WindowEvent::Destroyed) {
                app.state::<viewer::Engine>().close(label, None);
                viewer_window::destroy(&app.state::<Session>(), label);
                if label == "main" {
                    app.exit(0);
                }
            }
            if matches!(event, tauri::WindowEvent::Focused(true)) {
                if label != "main" {
                    let state = app.state::<Session>();
                    let mut windows = state.windows.lock().unwrap();
                    windows.recent.retain(|name| name != label);
                    windows.recent.push(label.to_owned());
                }
                if let Some(menu) = window.menu().or_else(|| app.menu()) {
                    for group in menu.items().unwrap_or_default() {
                        if let Some(sub) = group.as_submenu() {
                            for id in [
                                "info",
                                "fit",
                                "actual",
                                "immersive",
                                "refresh",
                                "update",
                                "search",
                                "select-all",
                            ] {
                                if let Some(item) = sub.get(id) {
                                    if let Some(item) = item.as_menuitem() {
                                        let viewer =
                                            matches!(id, "info" | "fit" | "actual" | "immersive");
                                        let _ = item.set_enabled(viewer == (label != "main"));
                                    }
                                }
                            }
                        }
                    }
                }
            }
            if let tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) = event {
                send_paths(window.app_handle(), paths.clone());
            }
        })
        .register_asynchronous_uri_scheme_protocol("media", |context, request, responder| {
            let app = context.app_handle().clone();
            let cache_root = if cfg!(feature = "viewer-smoke") {
                None
            } else {
                app.path().app_cache_dir().ok()
            };
            tauri::async_runtime::spawn_blocking(move || {
                let scope = &app.state::<Session>().access;
                let response = protocol::respond(scope, request, cache_root.as_deref())
                    .unwrap_or_else(|_| {
                        tauri::http::Response::builder()
                            .status(404)
                            .body(Vec::new())
                            .unwrap()
                    });
                responder.respond(response);
            });
        })
        .invoke_handler(tauri::generate_handler![
            #[cfg(feature = "smoke")]
            smoke_external,
            #[cfg(feature = "smoke")]
            smoke_fixture,
            update::check_update,
            update::install_update,
            trash::prepare_trash,
            trash::cancel_trash,
            trash::move_to_trash,
            commands::load_library,
            commands::save_settings,
            commands::records,
            commands::collection,
            commands::choose,
            commands::pending_files,
            commands::scan,
            commands::cancel_scan,
            commands::refresh_files,
            commands::children,
            commands::info,
            commands::clear_thumbnail_cache,
            commands::set_default,
            commands::drag_files,
            commands::copy_files,
            commands::paste,
            viewer::photo_open,
            viewer::photo_input,
            viewer::photo_close,
            viewer_window::set_pair_state,
            viewer_window::open_viewer,
            viewer_window::take_viewer_seed,
            viewer_window::show_gallery,
            commands::reveal,
            commands::export_one,
            commands::cancel_export
        ])
        .build(context)
        .expect("无法启动 Mpic");
    #[cfg(all(target_os = "macos", feature = "viewer-smoke"))]
    let app = {
        let mut app = app;
        app.set_activation_policy(tauri::ActivationPolicy::Prohibited);
        app
    };
    app.run(|app, event| match event {
        #[cfg(target_os = "macos")]
        RunEvent::Opened { urls } => send_paths(
            app,
            urls.iter()
                .filter_map(|url| url.to_file_path().ok())
                .collect(),
        ),
        RunEvent::Exit => {
            app.state::<Session>().clipboard.lock().unwrap().take();
        }
        _ => (),
    });
}
