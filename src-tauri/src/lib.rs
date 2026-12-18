mod browsers;
mod commands;
mod cookies;
mod diagnostics;
mod downloader;
mod error;
mod models;
mod store;
mod youtube;

use std::sync::Mutex;

use tauri::Manager;

use crate::downloader::DownloadState;

pub fn run() {
    tauri::Builder::default()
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
            commands::fetch_browser_cookies,
            commands::import_cookies_file,
            commands::open_path,
            commands::open_url,
        ])
        .run(tauri::generate_context!())
        .expect("error while running DuckTube");
}
