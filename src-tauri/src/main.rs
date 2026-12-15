#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod access;
mod catalog;
mod commands;
mod export;
mod library;
mod media;
mod protocol;
mod update;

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
    let about = AboutMetadata {
        name: Some(package.name.clone()),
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
    let application = SubmenuBuilder::new(app, &package.name)
        .about_with_text(format!("关于 {}", package.name), Some(about))
        .text("update", "检查更新…")
        .separator()
        .text("settings", "设置与默认打开方式…")
        .separator()
        .hide_with_text("隐藏 mpic")
        .quit_with_text("退出 mpic")
        .build()?;
    let file = SubmenuBuilder::new(app, "文件")
        .text("open", "打开文件…")
        .text("add", "添加文件夹…")
        .text("refresh", "刷新目录")
        .text("export", "导出副本…")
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
    MenuBuilder::new(app)
        .items(&[&application, &file, &edit, &view])
        .build()
}

fn main() {
    let session = Session::default();
    let arguments = std::env::args_os()
        .skip(1)
        .map(std::path::PathBuf::from)
        .filter(|path| path.exists())
        .filter_map(|path| path.canonicalize().ok())
        .collect();
    *session.pending.lock().unwrap() = arguments;
    let mut context = tauri::generate_context!();
    if cfg!(feature = "smoke") {
        context.config_mut().app.windows[0].background_throttling =
            Some(tauri::utils::config::BackgroundThrottlingPolicy::Disabled);
    }
    let builder = tauri::Builder::default();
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
                std::thread::sleep(std::time::Duration::from_secs(70));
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
        if let Err(error) = window.with_webview(|view| unsafe { mpic_apply_material(view.inner()) })
        {
            eprintln!("无法同步窗口材质：{error}");
        }
        #[cfg(feature = "smoke")]
        window
            .eval(include_str!("../../Tests/desktop-smoke.js"))
            .unwrap();
    });
    builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(update::Pending::default())
        .manage(session)
        .menu(menu)
        .on_menu_event(|app, event| {
            let _ = app.emit("menu-action", event.id().as_ref());
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) = event {
                send_paths(window.app_handle(), paths.clone());
            }
        })
        .register_asynchronous_uri_scheme_protocol("media", |context, request, responder| {
            let app = context.app_handle().clone();
            tauri::async_runtime::spawn_blocking(move || {
                let scope = &app.state::<Session>().access;
                let response = protocol::respond(scope, request).unwrap_or_else(|_| {
                    tauri::http::Response::builder()
                        .status(404)
                        .body(Vec::new())
                        .unwrap()
                });
                responder.respond(response);
            });
        })
        .invoke_handler(tauri::generate_handler![
            update::check_update,
            update::install_update,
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
            commands::set_default,
            commands::drag_files,
            commands::copy_files,
            commands::paste,
            commands::release_clipboard,
            commands::reveal,
            commands::export_one,
            commands::cancel_export
        ])
        .build(context)
        .expect("无法启动 mpic")
        .run(|app, event| match event {
            #[cfg(target_os = "macos")]
            RunEvent::Ready => {
                if let Some(window) = app.get_webview_window("main") {
                    if let Err(error) = window.with_webview(|view| unsafe {
                        mpic_watch_material(view.inner());
                        mpic_trackpad(view.inner());
                    }) {
                        eprintln!("无法监听辅助功能和三指手势：{error}");
                    }
                }
            }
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
