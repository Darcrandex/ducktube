use tauri::{AppHandle, State};

use crate::browsers;
use crate::diagnostics;
use crate::downloader::{self, DownloadState};
use crate::error::AppResult;
use crate::models::{AppSettings, BrowserInfo, DiagnosticsReport, DownloadRequest, VideoInfo};
use crate::store;

#[tauri::command]
pub async fn parse_url(
    app: AppHandle,
    url: String,
    state: State<'_, DownloadState>,
    settings: State<'_, std::sync::Mutex<AppSettings>>,
) -> AppResult<VideoInfo> {
    let _ = state;
    let current = settings.lock().unwrap().clone();
    downloader::parse_url_with_app(app, &url, &current).await
}

#[tauri::command]
pub fn start_download(
    app: AppHandle,
    task_id: String,
    url: String,
    title: String,
    format_selector: String,
    thumbnail: Option<String>,
    state: State<'_, DownloadState>,
    settings: State<'_, std::sync::Mutex<AppSettings>>,
) -> AppResult<String> {
    let current = settings.lock().unwrap().clone();
    // task_id 由前端生成并下发，保证进度事件的 ID 与队列项一一对应。
    let req = DownloadRequest {
        task_id,
        url,
        title,
        format_selector,
        thumbnail,
    };
    downloader::start_download(app, &state, req, &current)
}

#[tauri::command]
pub fn cancel_download(
    app: AppHandle,
    task_id: String,
    state: State<'_, DownloadState>,
) -> AppResult<()> {
    downloader::cancel_download(&app, &state, &task_id)
}

#[tauri::command]
pub fn retry_download(
    app: AppHandle,
    task_id: String,
    url: String,
    title: String,
    format_selector: String,
    thumbnail: Option<String>,
    state: State<'_, DownloadState>,
    settings: State<'_, std::sync::Mutex<AppSettings>>,
) -> AppResult<String> {
    // 清理上一次尝试残留的状态，避免旧进程/排队记录/取消标记影响本次重试。
    downloader::remove_pending(&state, &task_id);
    state.requests.lock().unwrap().remove(&task_id);
    state.canceled.lock().unwrap().remove(&task_id);
    if let Some(child) = state.children.lock().unwrap().remove(&task_id) {
        let _ = child.kill();
    }

    let current = settings.lock().unwrap().clone();
    let req = DownloadRequest {
        task_id,
        url,
        title,
        format_selector,
        thumbnail,
    };
    downloader::start_download(app, &state, req, &current)
}

#[tauri::command]
pub fn get_settings(settings: State<'_, std::sync::Mutex<AppSettings>>) -> AppResult<AppSettings> {
    Ok(settings.lock().unwrap().clone())
}

#[tauri::command]
pub fn save_settings(
    app: AppHandle,
    settings: AppSettings,
    state: State<'_, std::sync::Mutex<AppSettings>>,
) -> AppResult<()> {
    store::save_settings(&app, &settings)?;
    *state.lock().unwrap() = settings;
    // 调高并发数后立即补位，不必等待当前任务结束。
    downloader::drain_pending(&app);
    Ok(())
}

#[tauri::command]
pub fn list_browsers() -> AppResult<Vec<BrowserInfo>> {
    Ok(browsers::detect_browsers())
}

#[tauri::command]
pub async fn run_diagnostics(
    app: tauri::AppHandle,
    settings: State<'_, std::sync::Mutex<AppSettings>>,
) -> AppResult<DiagnosticsReport> {
    let current = settings.lock().unwrap().clone();
    diagnostics::run_diagnostics(app, current).await
}

#[tauri::command]
pub fn open_path(path: String) -> AppResult<()> {
    #[cfg(target_os = "macos")]
    std::process::Command::new("open")
        .arg(&path)
        .spawn()
        .map_err(|e| e.to_string())?;
    #[cfg(target_os = "windows")]
    std::process::Command::new("explorer")
        .arg(&path)
        .spawn()
        .map_err(|e| e.to_string())?;
    #[cfg(target_os = "linux")]
    std::process::Command::new("xdg-open")
        .arg(&path)
        .spawn()
        .map_err(|e| e.to_string())?;
    Ok(())
}
