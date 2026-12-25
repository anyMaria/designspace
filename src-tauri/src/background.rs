//! "Keep syncing when the window is closed" (Settings → Phone & iPad): closing the window hides it,
//! and an icon next to the clock brings it back or really quits. Off unless the owner turns it on.

use crate::error::AppResult;
use crate::quick_window::{self, QuickWindow};
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, State, Window, WindowEvent};

const TRAY: &str = "main";

#[derive(Default)]
pub struct KeepRunning(AtomicBool);

/// Also what a second start of the app does: the one that is running shows itself.
pub fn show_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

pub fn on_window_event(window: &Window, event: &WindowEvent) {
    if let WindowEvent::CloseRequested { api, .. } = event {
        // The size to remember is the app's own, not that of Quick add: get it back first.
        if window.state::<QuickWindow>().is_on() {
            api.prevent_close();
            let window = window.clone();
            tauri::async_runtime::spawn(async move {
                if quick_window::set(window.app_handle(), false).is_ok() {
                    let _ = window.close();
                }
            });
            return;
        }
        if window.state::<KeepRunning>().0.load(Ordering::Relaxed) {
            api.prevent_close();
            let _ = window.hide();
        }
    }
}

/// The labels come from the frontend, where all the app's texts are.
#[tauri::command]
pub fn set_keep_running(
    app: AppHandle,
    state: State<'_, KeepRunning>,
    on: bool,
    open_label: String,
    quit_label: String,
) -> AppResult<()> {
    if on && app.tray_by_id(TRAY).is_none() {
        let open = MenuItem::with_id(&app, "open", open_label, true, None::<&str>)?;
        let quit = MenuItem::with_id(&app, "quit", quit_label, true, None::<&str>)?;
        let mut tray = TrayIconBuilder::with_id(TRAY)
            .tooltip("Designspace")
            .menu(&Menu::with_items(&app, &[&open, &quit])?)
            .show_menu_on_left_click(false)
            .on_menu_event(|app, event| match event.id.as_ref() {
                "open" => show_window(app),
                "quit" => app.exit(0),
                _ => {}
            })
            .on_tray_icon_event(|tray, event| {
                if let TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                } = event
                {
                    show_window(tray.app_handle());
                }
            });
        if let Some(icon) = app.default_window_icon() {
            tray = tray.icon(icon.clone());
        }
        tray.build(&app)?;
    }
    if !on {
        app.remove_tray_by_id(TRAY);
    }
    // Last: without the icon there would be no way back to a hidden window.
    state.0.store(on, Ordering::Relaxed);
    Ok(())
}
