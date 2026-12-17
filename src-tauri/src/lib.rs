mod browsers;
mod commands;
mod diagnostics;
mod downloader;
mod error;
mod models;
mod store;

use std::sync::Mutex;

use tauri::Manager;

use crate::downloader::DownloadState;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let settings = store::load_settings(app.handle())?;
            app.manage(Mutex::new(settings));
            Ok(())
        })
        .manage(DownloadState::default())
        .invoke_handler(tauri::generate_handler![
            commands::parse_url,
            commands::start_download,
            commands::cancel_download,
            commands::retry_download,
            commands::get_settings,
            commands::save_settings,
            commands::list_browsers,
            commands::run_diagnostics,
            commands::open_path,
        ])
        .run(tauri::generate_context!())
        .expect("error while running FouTube");
}
