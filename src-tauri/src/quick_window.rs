//! Quick add: the main window made small, kept on top and put at the edge of the screen, so links
//! and pictures can be added with the browser next to it. The same window, not a second one, so
//! everything the app knows is there at once.

use crate::error::AppResult;
use std::sync::Mutex;
use tauri::{
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, PhysicalSize, WebviewWindow,
};

/// `minWidth` and `minHeight` of tauri.conf.json.
const NORMAL_MIN: LogicalSize<f64> = LogicalSize::new(960.0, 600.0);
const QUICK_MIN: LogicalSize<f64> = LogicalSize::new(300.0, 360.0);
const QUICK_SIZE: LogicalSize<f64> = LogicalSize::new(340.0, 640.0);
/// Tells the frontend which of the two it is now.
const CHANGED: &str = "quick-window";

/// How the window was before it became small.
#[derive(Clone, Copy)]
struct Before {
    position: PhysicalPosition<i32>,
    size: PhysicalSize<u32>,
    maximized: bool,
    fullscreen: bool,
}

#[derive(Default)]
pub struct QuickWindow {
    before: Mutex<Option<Before>>,
    /// Where the owner last left the small window.
    last: Mutex<Option<(PhysicalPosition<i32>, PhysicalSize<u32>)>>,
}

impl QuickWindow {
    pub fn is_on(&self) -> bool {
        self.before.lock().expect("quick window poisoned").is_some()
    }
}

fn make_small(window: &WebviewWindow, state: &QuickWindow) -> AppResult<()> {
    let fullscreen = window.is_fullscreen()?;
    if fullscreen {
        window.set_fullscreen(false)?;
    }
    let maximized = window.is_maximized()?;
    if maximized {
        window.unmaximize()?;
    }
    let before = Before {
        position: window.outer_position()?,
        size: window.inner_size()?,
        maximized,
        fullscreen,
    };
    *state.before.lock().expect("quick window poisoned") = Some(before);

    window.set_min_size(Some(QUICK_MIN))?;
    let last = *state.last.lock().expect("quick window poisoned");
    if let Some((position, size)) = last {
        window.set_size(size)?;
        window.set_position(position)?;
    } else {
        window.set_size(QUICK_SIZE)?;
        if let Some(monitor) = window.current_monitor()? {
            let area = monitor.work_area();
            let size = window.outer_size()?;
            let right = area.position.x + area.size.width as i32 - size.width as i32;
            let middle = (area.size.height as i32 - size.height as i32).max(0) / 2;
            window.set_position(PhysicalPosition::new(
                right.max(area.position.x),
                area.position.y + middle,
            ))?;
        }
    }
    window.set_always_on_top(true)?;
    Ok(())
}

fn make_normal(window: &WebviewWindow, state: &QuickWindow) -> AppResult<()> {
    let Some(before) = state.before.lock().expect("quick window poisoned").take() else {
        return Ok(());
    };
    *state.last.lock().expect("quick window poisoned") =
        Some((window.outer_position()?, window.inner_size()?));
    window.set_always_on_top(false)?;
    window.set_size(before.size)?;
    window.set_position(before.position)?;
    window.set_min_size(Some(NORMAL_MIN))?;
    if before.maximized {
        window.maximize()?;
    }
    if before.fullscreen {
        window.set_fullscreen(true)?;
    }
    Ok(())
}

pub fn set(app: &AppHandle, on: bool) -> AppResult<()> {
    let Some(window) = app.get_webview_window("main") else {
        return Ok(());
    };
    let state = app.state::<QuickWindow>();
    if on != state.is_on() {
        if on {
            make_small(&window, &state)?;
        } else {
            make_normal(&window, &state)?;
        }
    }
    let _ = app.emit(CHANGED, on);
    Ok(())
}

// Not on the main thread: each step waits for the window to have done the one before.
#[tauri::command]
pub async fn set_quick_window(app: AppHandle, on: bool) -> AppResult<()> {
    set(&app, on)
}

#[cfg(desktop)]
pub mod shortcut {
    use super::*;
    use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

    /// Turns the shortcut that opens Quick add from any program on or off. `false`: another program
    /// already uses these keys.
    #[tauri::command]
    pub fn set_quick_shortcut(app: AppHandle, keys: Option<String>) -> AppResult<bool> {
        let shortcuts = app.global_shortcut();
        let _ = shortcuts.unregister_all();
        let Some(keys) = keys else { return Ok(true) };
        let registered = shortcuts.on_shortcut(keys.as_str(), |app, _, event| {
            if event.state != ShortcutState::Pressed {
                return;
            }
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                crate::background::show_window(&app);
                let _ = set(&app, true);
            });
        });
        Ok(registered.is_ok())
    }
}

/// Goes up each time something is copied, in any program. Cheap to ask, unlike reading the
/// clipboard. 0 where the system doesn't count.
#[tauri::command]
pub fn clipboard_count() -> u32 {
    #[cfg(windows)]
    // SAFETY: takes no arguments and only reads a number that Windows keeps.
    unsafe {
        windows_sys::Win32::System::DataExchange::GetClipboardSequenceNumber()
    }
    #[cfg(not(windows))]
    0
}
