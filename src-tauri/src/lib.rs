mod app_info;
mod background;
mod backups;
mod db;
mod dialogs;
mod downloads;
mod error;
mod export;
mod library;
mod machine_settings;
mod media;
mod media_protocol;
mod myjd;
mod net;
mod quick_window;
mod state;
mod sync;

use state::AppState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            background::show_window(app)
        }))
        .plugin(tauri_plugin_log::Builder::default().build())
        .plugin(
            tauri_plugin_window_state::Builder::default()
                // The "Open in full screen" setting, not the last session, decides full screen.
                .with_state_flags(
                    tauri_plugin_window_state::StateFlags::all()
                        & !tauri_plugin_window_state::StateFlags::FULLSCREEN,
                )
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(AppState::default())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(background::KeepRunning::default())
        .manage(quick_window::QuickWindow::default())
        .manage(myjd::JdSession::default())
        .on_window_event(background::on_window_event)
        .invoke_handler(tauri::generate_handler![
            library::library_create,
            library::library_open,
            library::library_info,
            library::library_close,
            library::recent_libraries,
            db::db_select,
            db::db_execute,
            db::db_batch,
            media::media_import_bytes,
            media::media_import_paths,
            media::media_import_begin,
            media::media_import_chunk,
            media::media_import_finish,
            media::media_reveal,
            media::media_purge,
            media::media_list_folder,
            media::cache_put,
            media::cache_has,
            media::cache_delete,
            media::cache_prune_orphans,
            media::media_read_image,
            media::media_read_pdf,
            backups::backup_now,
            backups::backup_list,
            backups::backup_restore,
            app_info::app_paths,
            app_info::open_logs,
            app_info::problem_report_info,
            dialogs::dialog_save_file,
            export::export_library_zip,
            machine_settings::machine_settings_read,
            machine_settings::machine_settings_write,
            net::net_link_meta,
            net::net_download_image,
            media::cache_read,
            sync::media_size,
            sync::media_read_range,
            sync::sync_status,
            sync::sync_connect,
            sync::sync_disconnect,
            sync::sync_request,
            sync::sync_pick_up,
            background::set_keep_running,
            downloads::net_download_file,
            downloads::jd_account,
            downloads::jd_sign_in,
            downloads::jd_refresh,
            downloads::jd_sign_out,
            downloads::jd_add,
            downloads::jd_statuses,
            downloads::jd_adopt,
            downloads::jd_start,
            downloads::jd_collect,
            downloads::jd_forget,
            quick_window::set_quick_window,
            quick_window::quick_window_next_corner,
            quick_window::shortcut::set_quick_shortcut,
            quick_window::clipboard_count,
        ]);

    let builder = media_protocol::register(builder);

    builder
        .run(tauri::generate_context!())
        .expect("error while running the Designspace application");
}
