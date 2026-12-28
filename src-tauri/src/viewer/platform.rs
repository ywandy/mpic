//! The WebView stays on top and owns all input. The surface is full-window;
//! only the CSS photo stage becomes transparent after a successful present.
use std::{sync::mpsc, time::Duration};
use tauri::WebviewWindow;

#[cfg(target_os = "macos")]
pub struct Host;

#[cfg(target_os = "macos")]
impl Host {
    pub fn attach(
        window: &WebviewWindow,
        instance: &wgpu::Instance,
    ) -> Option<(Self, wgpu::Surface<'static>)> {
        use std::ffi::c_void;
        unsafe extern "C" {
            fn mpic_photo_layer(web: *mut c_void) -> *mut c_void;
        }
        let (tx, rx) = mpsc::sync_channel(1);
        let instance = instance.clone();
        window
            .with_webview(move |web| {
                // SAFETY: with_webview runs on the AppKit thread. The parent retains the
                // backing view and wgpu takes its own reference to this CAMetalLayer.
                let layer = unsafe { mpic_photo_layer(web.inner()) };
                if !layer.is_null() {
                    let result = unsafe {
                        instance.create_surface_unsafe(
                            wgpu::SurfaceTargetUnsafe::CoreAnimationLayer(layer),
                        )
                    };
                    let _ = tx.send(result);
                }
            })
            .ok()?;
        Some((Self, rx.recv_timeout(Duration::from_secs(2)).ok()?.ok()?))
    }

    pub fn commit(&self) -> bool {
        true
    }
}

#[cfg(windows)]
use windows::Win32::Graphics::DirectComposition::{IDCompositionDevice, IDCompositionTarget};

#[cfg(windows)]
pub struct Host {
    device: IDCompositionDevice,
    _target: IDCompositionTarget,
}

#[cfg(windows)]
impl Host {
    pub fn attach(
        window: &WebviewWindow,
        instance: &wgpu::Instance,
    ) -> Option<(Self, wgpu::Surface<'static>)> {
        use windows::{
            core::Interface,
            Win32::{
                Foundation::HWND,
                Graphics::{DirectComposition::DCompositionCreateDevice, Dxgi::IDXGIDevice},
            },
        };
        let (tx, rx) = mpsc::sync_channel(1);
        window
            .with_webview(move |web| {
                let mut hwnd = HWND::default();
                // SAFETY: only read the WebView2 parent on its owning STA.
                if unsafe { web.controller().ParentWindow(&mut hwnd) }.is_ok() && !hwnd.0.is_null()
                {
                    let _ = tx.send(hwnd.0 as usize);
                }
            })
            .ok()?;
        let hwnd = HWND(rx.recv_timeout(Duration::from_secs(2)).ok()? as *mut _);
        // SAFETY: DirectComposition retains its target, and wgpu AddRefs the visual.
        // The non-topmost tree is below the WebView2 child, including its controls.
        unsafe {
            let device: IDCompositionDevice =
                DCompositionCreateDevice(None::<&IDXGIDevice>).ok()?;
            let target = device.CreateTargetForHwnd(hwnd, false).ok()?;
            let visual = device.CreateVisual().ok()?;
            target.SetRoot(&visual).ok()?;
            let surface = instance
                .create_surface_unsafe(wgpu::SurfaceTargetUnsafe::CompositionVisual(
                    visual.as_raw(),
                ))
                .ok()?;
            Some((
                Self {
                    device,
                    _target: target,
                },
                surface,
            ))
        }
    }

    pub fn commit(&self) -> bool {
        unsafe { self.device.Commit() }.is_ok()
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
pub struct Host;
#[cfg(not(any(windows, target_os = "macos")))]
impl Host {
    pub fn attach(_: &WebviewWindow, _: &wgpu::Instance) -> Option<(Self, wgpu::Surface<'static>)> {
        None
    }
    pub fn commit(&self) -> bool {
        false
    }
}
