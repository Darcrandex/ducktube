use tauri::{AppHandle, State};

use crate::browsers;
use crate::cookies;
use crate::diagnostics;
use crate::downloader::{self, DownloadState};
use crate::error::AppResult;
use crate::models::{
    AppSettings, BrowserInfo, CookieFetchResult, CookieFileResult, DiagnosticsReport,
    DownloadRequest, VideoInfo,
};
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
    video_id: String,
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
        video_id,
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
    video_id: String,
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
        video_id,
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
    mut settings: AppSettings,
    state: State<'_, std::sync::Mutex<AppSettings>>,
) -> AppResult<()> {
    // Cookies 文件优先于浏览器读取，二者同时存在时清掉浏览器来源，避免设置含义不一致。
    if settings
        .cookies_file
        .as_deref()
        .map(|s| !s.trim().is_empty())
        .unwrap_or(false)
    {
        settings.cookies_browser = None;
    }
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

// 使用前端传入的当前设置做环境检测，避免测试与界面上尚未保存的配置不一致。
#[tauri::command]
pub async fn run_diagnostics(
    app: tauri::AppHandle,
    settings: AppSettings,
) -> AppResult<DiagnosticsReport> {
    diagnostics::run_diagnostics(app, settings).await
}

// 读取指定浏览器中的 YouTube Cookies，仅返回统计结果。
// 来源的保存由前端统一负责（切换浏览器即实时保存），避免与前端保存队列竞态。
#[tauri::command]
pub async fn fetch_browser_cookies(app: AppHandle, browser: String) -> AppResult<CookieFetchResult> {
    cookies::fetch_from_browser(&app, &browser).await
}

// 校验并统计用户导入的 cookies.txt；来源保存由前端统一负责。
#[tauri::command]
pub fn import_cookies_file(path: String) -> AppResult<CookieFileResult> {
    cookies::import_file(&path)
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

// 用系统默认浏览器打开外部链接（如 Firefox 官网下载页）。
// 直接调用平台命令，不经 shell 插件，因此无需额外的 capability 权限。
#[tauri::command]
pub fn open_url(url: String) -> AppResult<()> {
    // 仅允许 http/https，避免把任意字符串交给系统 shell。
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("仅支持打开 http/https 链接".into());
    }
    #[cfg(target_os = "macos")]
    std::process::Command::new("open")
        .arg(&url)
        .spawn()
        .map_err(|e| e.to_string())?;
    #[cfg(target_os = "windows")]
    std::process::Command::new("cmd")
        .args(["/C", "start", "", &url])
        .spawn()
        .map_err(|e| e.to_string())?;
    #[cfg(target_os = "linux")]
    std::process::Command::new("xdg-open")
        .arg(&url)
        .spawn()
        .map_err(|e| e.to_string())?;
    Ok(())
}
