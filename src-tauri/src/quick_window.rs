//! Quick add: the main window made small, kept on top and put in a corner of the screen, so links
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
/// Between the small window and the edges of the screen, so it floats.
const MARGIN: f64 = 16.0;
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

/// In the order in which "Move to the next corner" goes through them.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
enum Corner {
    #[default]
    BottomRight,
    BottomLeft,
    TopLeft,
    TopRight,
}

/// Left, top, width and height, in pixels of the screen.
type Area = (i32, i32, i32, i32);

impl Corner {
    fn next(self) -> Self {
        match self {
            Corner::BottomRight => Corner::BottomLeft,
            Corner::BottomLeft => Corner::TopLeft,
            Corner::TopLeft => Corner::TopRight,
            Corner::TopRight => Corner::BottomRight,
        }
    }

    /// The corner that a window is in, or closest to.
    fn of((x, y, w, h): Area, screen: Area) -> Self {
        let right = x + w / 2 >= screen.0 + screen.2 / 2;
        let bottom = y + h / 2 >= screen.1 + screen.3 / 2;
        match (right, bottom) {
            (true, true) => Corner::BottomRight,
            (false, true) => Corner::BottomLeft,
            (false, false) => Corner::TopLeft,
            (true, false) => Corner::TopRight,
        }
    }

    /// Where a window of this size goes. One that is too large starts at the top left.
    fn place(self, (w, h): (i32, i32), screen: Area, margin: i32) -> (i32, i32) {
        let right = matches!(self, Corner::BottomRight | Corner::TopRight);
        let bottom = matches!(self, Corner::BottomRight | Corner::BottomLeft);
        let along = |far: bool, start: i32, length: i32, size: i32| {
            let near = start + margin;
            if far {
                (start + length - size - margin).max(start)
            } else {
                near
            }
        };
        (
            along(right, screen.0, screen.2, w),
            along(bottom, screen.1, screen.3, h),
        )
    }
}

#[derive(Default)]
pub struct QuickWindow {
    before: Mutex<Option<Before>>,
    /// Where the owner last left the small window.
    corner: Mutex<Corner>,
}

impl QuickWindow {
    pub fn is_on(&self) -> bool {
        self.before.lock().expect("quick window poisoned").is_some()
    }
}

/// The window and the part of its screen that the taskbar leaves free.
fn areas(window: &WebviewWindow) -> AppResult<Option<(Area, Area, f64)>> {
    let Some(monitor) = window.current_monitor()? else {
        return Ok(None);
    };
    let (at, size) = (window.outer_position()?, window.outer_size()?);
    let free = monitor.work_area();
    Ok(Some((
        (at.x, at.y, size.width as i32, size.height as i32),
        (
            free.position.x,
            free.position.y,
            free.size.width as i32,
            free.size.height as i32,
        ),
        monitor.scale_factor(),
    )))
}

fn put_in(window: &WebviewWindow, corner: Corner) -> AppResult<()> {
    if let Some(((_, _, w, h), screen, scale)) = areas(window)? {
        let (x, y) = corner.place((w, h), screen, (MARGIN * scale) as i32);
        window.set_position(PhysicalPosition::new(x, y))?;
    }
    Ok(())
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
    // Always the same small size, in the corner where it was last.
    window.set_size(QUICK_SIZE)?;
    put_in(window, *state.corner.lock().expect("quick window poisoned"))?;
    window.set_always_on_top(true)?;
    Ok(())
}

fn make_normal(window: &WebviewWindow, state: &QuickWindow) -> AppResult<()> {
    let Some(before) = state.before.lock().expect("quick window poisoned").take() else {
        return Ok(());
    };
    if let Some((at, screen, _)) = areas(window)? {
        *state.corner.lock().expect("quick window poisoned") = Corner::of(at, screen);
    }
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

/// Out of the way of what is under it.
#[tauri::command]
pub async fn quick_window_next_corner(app: AppHandle) -> AppResult<()> {
    let Some(window) = app.get_webview_window("main") else {
        return Ok(());
    };
    if let Some((at, screen, _)) = areas(&window)? {
        put_in(&window, Corner::of(at, screen).next())?;
    }
    Ok(())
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

#[cfg(test)]
mod tests {
    use super::*;

    const SCREEN: Area = (0, 0, 1920, 1040);

    #[test]
    fn floats_in_each_corner() {
        let size = (340, 640);
        assert_eq!(Corner::BottomRight.place(size, SCREEN, 16), (1564, 384));
        assert_eq!(Corner::BottomLeft.place(size, SCREEN, 16), (16, 384));
        assert_eq!(Corner::TopLeft.place(size, SCREEN, 16), (16, 16));
        assert_eq!(Corner::TopRight.place(size, SCREEN, 16), (1564, 16));
    }

    #[test]
    fn goes_round_and_finds_itself_again() {
        let mut corner = Corner::default();
        for _ in 0..4 {
            let (x, y) = corner.place((340, 640), SCREEN, 16);
            assert_eq!(Corner::of((x, y, 340, 640), SCREEN), corner);
            corner = corner.next();
        }
        assert_eq!(corner, Corner::default());
    }

    #[test]
    fn stays_on_a_small_or_second_screen() {
        let second: Area = (-1280, 0, 1280, 600);
        assert_eq!(Corner::BottomRight.place((340, 640), second, 16), (-356, 0));
    }
}
