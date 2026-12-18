use std::collections::{HashMap, HashSet, VecDeque};
use std::path::PathBuf;
use std::sync::Mutex;

use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_shell::process::CommandChild;
use tauri_plugin_shell::ShellExt;

use crate::browsers;
use crate::cookies::{self, CookieSource};
use crate::error::AppResult;
use crate::models::{
    AppSettings, DownloadRequest, ProgressPayload, TaskStatus, VideoFormat, VideoInfo,
};
use crate::youtube;

const PROGRESS_PREFIX: &str = "DUCKTUBE|";
// 下载完成、文件移动到最终位置后由 yt-dlp 打印的真实路径，用独立前缀与进度输出区分。
const FILE_PREFIX: &str = "DUCKTUBEFile|";

fn concurrency_limit(settings: &AppSettings) -> usize {
    settings.concurrent_downloads.max(1) as usize
}

// 等待并发槽位的任务，连同当时的设置快照一起排队，避免轮到它时设置已变化。
pub struct PendingDownload {
    pub req: DownloadRequest,
    pub settings: AppSettings,
}

pub struct DownloadState {
    pub children: Mutex<HashMap<String, CommandChild>>,
    pub requests: Mutex<HashMap<String, DownloadRequest>>,
    // 记录被主动取消的任务，使 Terminated 事件能区分「取消」与「失败」。
    pub canceled: Mutex<HashSet<String>>,
    // 超过并发上限时等待启动的任务。
    pub pending: Mutex<VecDeque<PendingDownload>>,
    // 串行化「检查槽位 + 入队/启动」，避免并发请求同时抢占同一个空位。
    pub admission: Mutex<()>,
}

impl Default for DownloadState {
    fn default() -> Self {
        Self {
            children: Mutex::new(HashMap::new()),
            requests: Mutex::new(HashMap::new()),
            canceled: Mutex::new(HashSet::new()),
            pending: Mutex::new(VecDeque::new()),
            admission: Mutex::new(()),
        }
    }
}

fn json_str(v: &Value, key: &str) -> Option<String> {
    v.get(key).and_then(|x| x.as_str()).map(str::to_string)
}

fn json_f64(v: &Value, key: &str) -> Option<f64> {
    v.get(key).and_then(|x| x.as_num_or_str())
}

trait NumOrStr {
    fn as_num_or_str(&self) -> Option<f64>;
}

impl NumOrStr for Value {
    fn as_num_or_str(&self) -> Option<f64> {
        if let Some(n) = self.as_f64() {
            return Some(n);
        }
        self.as_str().and_then(|s| s.parse::<f64>().ok())
    }
}

/// 追加浏览器 Cookies、player_client 与内置 JS 运行时参数；解析与下载共用同一套请求配置。
pub(crate) fn push_request_args(app: &AppHandle, args: &mut Vec<String>, settings: &AppSettings) {
    // 明确指定随应用分发的 deno，避免 yt-dlp 在 PATH 中找不到 JS 运行时，
    // 导致 YouTube 签名挑战失败而误报视频不可用 / 403。
    if let Some(dir) = sidecar_dir(app) {
        args.push("--js-runtimes".into());
        args.push(format!("deno:{}", dir));
    }
    // 显式导入的 cookies.txt 优先：Windows 上 Chrome / Edge 新版 Cookie 无法被 yt-dlp 自动解密。
    // 与「环境检测」共用同一解析口径，避免两处对当前来源的判断不一致。
    match cookies::configured_source(settings) {
        CookieSource::File(file) => {
            args.push("--cookies".into());
            args.push(file.to_string());
        }
        CookieSource::Browser(browser) => {
            args.push("--cookies-from-browser".into());
            args.push(browser.to_string());
        }
        CookieSource::None => {}
    }
    if let Some(client) = &settings.player_client {
        if !client.trim().is_empty() {
            args.push("--extractor-args".into());
            args.push(format!("youtube:player_client={}", client));
        }
    }
}

fn build_parse_args(app: &AppHandle, url: &str, settings: &AppSettings) -> Vec<String> {
    let mut args: Vec<String> = vec![
        "--dump-single-json".into(),
        "--no-playlist".into(),
        "--no-warnings".into(),
    ];
    push_request_args(app, &mut args, settings);
    args.push(url.to_string());
    args
}

pub async fn parse_url_with_app(
    app: AppHandle,
    url: &str,
    settings: &AppSettings,
) -> AppResult<VideoInfo> {
    // DuckTube 只支持 YouTube：其他平台的链接直接按失效处理，不必拉起 yt-dlp。
    youtube::ensure_youtube_url(url)?;

    let args = build_parse_args(&app, url, settings);
    let cmd = app
        .shell()
        .sidecar("yt-dlp")
        .map_err(|e| format!("找不到 yt-dlp sidecar: {}", e))?;

    let output = cmd
        .args(args)
        .output()
        .await
        .map_err(|e| format!("启动 yt-dlp 失败: {}", e))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(classify_ytdlp_error(&stderr));
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    let value: Value =
        serde_json::from_str(stdout.trim()).map_err(|e| format!("解析 yt-dlp 输出失败: {}", e))?;

    // 解析结果二次校验：提取器与最终页面地址都必须是 YouTube，
    // 防止输入是 YouTube 域名但实际被重定向到其他站点。字段缺失时放行，避免误伤。
    let extractor = json_str(&value, "extractor_key")
        .or_else(|| json_str(&value, "extractor"))
        .unwrap_or_default();
    youtube::ensure_youtube_extractor(&extractor)?;
    if let Some(web_url) = json_str(&value, "webpage_url") {
        if !web_url.trim().is_empty() {
            youtube::ensure_youtube_url(&web_url)?;
        }
    }

    let empty: Vec<Value> = Vec::new();
    let formats = value
        .get("formats")
        .and_then(|f| f.as_array())
        .unwrap_or(&empty)
        .iter()
        .map(|f| VideoFormat {
            format_id: json_str(f, "format_id").unwrap_or_default(),
            ext: json_str(f, "ext").unwrap_or_default(),
            resolution: json_str(f, "resolution"),
            fps: json_f64(f, "fps"),
            vcodec: json_str(f, "vcodec").unwrap_or_default(),
            acodec: json_str(f, "acodec").unwrap_or_default(),
            filesize: json_f64(f, "filesize").map(|x| x as u64),
            filesize_approx: json_f64(f, "filesize_approx").map(|x| x as u64),
            tbr: json_f64(f, "tbr"),
            height: json_f64(f, "height").map(|x| x as u64),
            vbr: json_f64(f, "vbr"),
            abr: json_f64(f, "abr"),
            protocol: json_str(f, "protocol").unwrap_or_default(),
            note: json_str(f, "format_note"),
        })
        .collect();

    Ok(VideoInfo {
        id: json_str(&value, "id").unwrap_or_default(),
        title: json_str(&value, "title").unwrap_or_default(),
        duration: json_f64(&value, "duration"),
        thumbnail: json_str(&value, "thumbnail"),
        uploader: json_str(&value, "uploader"),
        web_url: json_str(&value, "webpage_url").unwrap_or_else(|| url.to_string()),
        formats,
    })
}

pub fn classify_ytdlp_error(stderr: &str) -> String {
    let lower = stderr.to_lowercase();
    if lower.contains("sign in to confirm") || lower.contains("bot") {
        "YouTube 要求进行人机验证：请稍后重试，或在设置中导入浏览器 cookies。".into()
    } else if lower.contains("po token") || lower.contains("http error 403") {
        "请求被拒绝(403)：可能需要 PO Token 或更新下载引擎，可尝试更换 Player client。".into()
    } else if lower.contains("private video") || lower.contains("members-only") {
        "该视频需要登录或会员权限：请在设置中导入浏览器 cookies。".into()
    } else if lower.contains("unsupported url") || lower.contains("no video") {
        "无法解析该链接：请确认链接正确且站点受支持。".into()
    } else if lower.contains("video is unavailable")
        || lower.contains("video unavailable")
        || lower.contains("video has been removed")
        || lower.contains("this video is not available")
    {
        "该视频不可用：可能已被删除、设为私享、受地区或登录限制，或当前网络 / Cookies 无法访问。请换一个视频链接重试。".into()
    } else if let Some(msg) = classify_cookie_error(stderr) {
        msg
    } else {
        let first = stderr
            .lines()
            .filter(|l| l.trim().starts_with("ERROR:"))
            .last()
            .unwrap_or("下载引擎报错，请查看详细日志。");
        format!("下载失败：{}", first.trim())
    }
}

/// 判断是否为读取浏览器 / 文件 Cookies 失败，并生成可操作的中文提示。
/// 典型原文：
/// - `ERROR: could not find chromium cookies database in "C:\...\Chromium\User Data"`
/// - `ERROR: Could not copy Chrome cookie database. See .../issues/7271`（Windows 浏览器占用数据库）
/// - `ERROR: Failed to decrypt with DPAPI. See .../issues/10927`（Windows Chrome/Edge 新版 App-Bound 加密）
fn classify_cookie_error(stderr: &str) -> Option<String> {
    let lower = stderr.to_lowercase();
    if !cookies::is_cookie_error_text(&lower) {
        return None;
    }

    if lower.contains("netscape") {
        return Some(
            "读取 Cookies 文件失败：文件格式不正确，请使用浏览器扩展导出 Netscape 格式的 cookies.txt 后重新选择。"
                .into(),
        );
    }

    let error_line = stderr
        .lines()
        .map(str::trim)
        .filter(|l| l.starts_with("ERROR:"))
        .last()
        .unwrap_or("");

    // 从 "could not find <browser> cookies database" 中提取浏览器名并映射为展示名。
    let browser_key = lower
        .split("could not find ")
        .nth(1)
        .and_then(|rest| rest.split_whitespace().next())
        .unwrap_or("");
    let browser = browsers::display_name(browser_key);

    if lower.contains("could not copy")
        || (lower.contains("permission") && lower.contains("cookie"))
    {
        return Some(format!(
            "读取浏览器 Cookies 失败：{browser} 正在运行，无法复制 Cookies 数据库。首选改用 Firefox 登录 YouTube 后重试（一次配置长期可用）；或完全退出该浏览器（包括托盘图标与“关闭后继续运行后台应用”的进程）后重试。"
        ));
    }

    if lower.contains("cookies database") {
        let dir = error_line
            .split(" in \"")
            .nth(1)
            .and_then(|rest| rest.split('"').next())
            .map(|d| format!("（{}）", d))
            .unwrap_or_default();
        return Some(format!(
            "读取浏览器 Cookies 失败：未找到 {} 的 Cookies 数据库{}。请确认已安装该浏览器并至少启动登录过一次，或在设置中改选 Firefox / “不使用 Cookies”。",
            browser, dir
        ));
    }

    if cfg!(target_os = "windows") {
        Some(format!(
            "读取浏览器 Cookies 失败：无法解密 {browser} 的 Cookies。{}",
            cookies::cookie_guidance()
        ))
    } else {
        Some(format!(
            "读取浏览器 Cookies 失败：无法解密或访问 {browser} 的 Cookies。请确认浏览器已登录、未被其他程序占用，必要时关闭浏览器后重试，或在设置中改选其他浏览器 / 不使用 Cookies。"
        ))
    }
}

fn emit_progress(app: &AppHandle, payload: &ProgressPayload) {
    let _ = app.emit("download://progress", payload);
}

/// 取消下载后清理该任务残留的 .part 临时文件。
/// yt-dlp 输出模板为 `<title> [<id>].<ext>`，下载中的临时文件（含 DASH 分离的视频/音频流
/// 与合并前的 .part）文件名均包含 `[<id>]` 且以 `.part` 结尾，据此精确匹配，避免误删
/// 其他任务的文件或已完成的成品。video_id 为空时不做任何清理，防止误删整个目录。
fn cleanup_part_files(dir: &PathBuf, video_id: &str) {
    if video_id.trim().is_empty() {
        return;
    }
    let needle = format!("[{}]", video_id);
    let entries = match std::fs::read_dir(dir) {
        Ok(e) => e,
        Err(_) => return,
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let is_part = path
            .file_name()
            .and_then(|n| n.to_str())
            .map(|n| n.ends_with(".part") && n.contains(&needle))
            .unwrap_or(false);
        if is_part {
            // 删除失败（如文件仍被 ffmpeg 句柄占用）不影响主流程，留待下次清理。
            let _ = std::fs::remove_file(&path);
        }
    }
}

/// 返回可执行文件所在目录，Tauri 会把 sidecar（ffmpeg/ffprobe）放在该目录下且用基础名命名。
/// 传给 yt-dlp 的 --ffmpeg-location，确保打包后不依赖系统 PATH 里的 ffmpeg。
pub(crate) fn sidecar_dir(app: &AppHandle) -> Option<String> {
    let _ = app;
    std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.to_path_buf()))
        .map(|d| d.to_string_lossy().to_string())
}

fn spawn_download(
    app: AppHandle,
    state: &DownloadState,
    req: DownloadRequest,
    settings: &AppSettings,
) -> AppResult<String> {
    let mut args: Vec<String> = vec![
        "--newline".into(),
        "--no-warnings".into(),
        "--merge-output-format".into(),
        "mp4".into(),
        "--progress-template".into(),
        format!("{}%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.speed)s|%(progress.eta)s", PROGRESS_PREFIX),
        // after_move 在文件落盘/合并完成后触发，拿到的 filepath 才是最终输出路径。
        "--print".into(),
        format!("after_move:{}%(filepath)s", FILE_PREFIX),
        "-f".into(),
        req.format_selector.clone(),
    ];

    // 用内置 sidecar 的 ffmpeg/ffprobe 合并，避免依赖系统 PATH。
    // 注意：必须放在 -o 之前，否则会被误当作 -o 的参数值（输出模板）。
    if let Some(dir) = sidecar_dir(&app) {
        args.push("--ffmpeg-location".into());
        args.push(dir);
    }

    let dir = if settings.download_dir.trim().is_empty() {
        app.path()
            .download_dir()
            .map_err(|e| format!("无法获取下载目录: {}", e))?
    } else {
        std::path::PathBuf::from(&settings.download_dir)
    };
    std::fs::create_dir_all(&dir).map_err(|e| format!("无法创建下载目录: {}", e))?;

    let template = dir
        .join("%(title)s [%(id)s].%(ext)s")
        .to_string_lossy()
        .to_string();
    // -o 必须与输出模板紧挨着，保证模板被当作 -o 的参数而不是独立 URL。
    args.push("-o".into());
    args.push(template);

    push_request_args(&app, &mut args, settings);
    args.push(req.url.clone());

    let cmd = app
        .shell()
        .sidecar("yt-dlp")
        .map_err(|e| format!("找不到 yt-dlp sidecar: {}", e))?;

    let (mut rx, child) = cmd
        .args(args)
        .spawn()
        .map_err(|e| format!("启动下载失败: {}", e))?;

    let task_id = req.task_id.clone();
    state
        .requests
        .lock()
        .unwrap()
        .insert(task_id.clone(), req.clone());
    state
        .children
        .lock()
        .unwrap()
        .insert(task_id.clone(), child);

    emit_progress(
        &app,
        &ProgressPayload {
            task_id: task_id.clone(),
            status: TaskStatus::Downloading,
            progress: 0.0,
            speed: None,
            eta: None,
            error: None,
            output_path: None,
        },
    );

    let app_handle = app.clone();
    let tid = task_id.clone();
    // 捕获本任务的输出目录与视频 ID，供取消时精确清理 .part 临时文件。
    let part_dir = dir.clone();
    let part_video_id = req.video_id.clone();
    tauri::async_runtime::spawn(async move {
        let mut last_error: Option<String> = None;
        // after_move 打印的最终文件路径（合并后），下载成功时回填给前端。
        let mut final_path: Option<String> = None;
        while let Some(event) = rx.recv().await {
            match event {
                tauri_plugin_shell::process::CommandEvent::Stdout(bytes) => {
                    let line = String::from_utf8_lossy(&bytes);
                    if let Some(path) = line.strip_prefix(FILE_PREFIX) {
                        let path = path.trim();
                        if !path.is_empty() {
                            final_path = Some(path.to_string());
                        }
                    } else if let Some(data) = line.strip_prefix(PROGRESS_PREFIX) {
                        let parts: Vec<&str> = data.trim().split('|').collect();
                        if parts.len() >= 4 {
                            let downloaded = parts[0].parse::<f64>().unwrap_or(0.0);
                            let total = parts[1].parse::<f64>().unwrap_or(0.0);
                            let speed = parts[2].parse::<f64>().ok().filter(|v| *v > 0.0);
                            let eta = parts[3].parse::<f64>().ok();
                            let progress = if total > 0.0 {
                                (downloaded / total) * 100.0
                            } else {
                                0.0
                            };
                            emit_progress(
                                &app_handle,
                                &ProgressPayload {
                                    task_id: tid.clone(),
                                    status: TaskStatus::Downloading,
                                    progress,
                                    speed,
                                    eta,
                                    error: None,
                                    output_path: None,
                                },
                            );
                        }
                    }
                }
                tauri_plugin_shell::process::CommandEvent::Stderr(bytes) => {
                    let line = String::from_utf8_lossy(&bytes);
                    if line.contains("ERROR:") {
                        last_error = Some(classify_ytdlp_error(&line));
                    }
                }
                tauri_plugin_shell::process::CommandEvent::Terminated(payload) => {
                    let ok = payload.code.unwrap_or(-1) == 0;
                    let was_canceled = app_handle
                        .state::<DownloadState>()
                        .canceled
                        .lock()
                        .unwrap()
                        .remove(&tid);
                    // 进程已终止、文件句柄已释放，此时删除该任务残留的 .part 临时文件最安全。
                    if was_canceled {
                        cleanup_part_files(&part_dir, &part_video_id);
                    }
                    let status = if was_canceled {
                        TaskStatus::Canceled
                    } else if ok {
                        TaskStatus::Completed
                    } else {
                        TaskStatus::Failed
                    };
                    {
                        let st = app_handle.state::<DownloadState>();
                        st.children.lock().unwrap().remove(&tid);
                        st.requests.lock().unwrap().remove(&tid);
                    }
                    emit_progress(
                        &app_handle,
                        &ProgressPayload {
                            task_id: tid.clone(),
                            status: status.clone(),
                            progress: if ok { 100.0 } else { 0.0 },
                            speed: None,
                            eta: None,
                            error: if ok || was_canceled {
                                None
                            } else {
                                last_error.clone()
                            },
                            output_path: if ok { final_path.clone() } else { None },
                        },
                    );
                    // 释放槽位后立刻补位，让并发数设置持续生效。
                    drain_pending(&app_handle);
                    break;
                }
                _ => {}
            }
        }
    });

    Ok(task_id)
}

/// 按设置的并发上限启动任务；超出上限时进入等待队列。
pub fn start_download(
    app: AppHandle,
    state: &DownloadState,
    req: DownloadRequest,
    settings: &AppSettings,
) -> AppResult<String> {
    // 下载入口同样只放行 YouTube 链接（覆盖 start_download 与 retry_download）。
    youtube::ensure_youtube_url(&req.url)?;

    let task_id = req.task_id.clone();
    let limit = concurrency_limit(settings);
    let _guard = state.admission.lock().unwrap();
    let can_start = {
        let children = state.children.lock().unwrap();
        let pending = state.pending.lock().unwrap();
        children.len() < limit && pending.is_empty()
    };
    if can_start {
        spawn_download(app, state, req, settings)
    } else {
        state.pending.lock().unwrap().push_back(PendingDownload {
            req,
            settings: settings.clone(),
        });
        emit_progress(
            &app,
            &ProgressPayload {
                task_id: task_id.clone(),
                status: TaskStatus::Queued,
                progress: 0.0,
                speed: None,
                eta: None,
                error: None,
                output_path: None,
            },
        );
        Ok(task_id)
    }
}

/// 从等待队列中尽可能多地启动任务，直到达到并发上限。
pub(crate) fn drain_pending(app: &AppHandle) {
    let state = app.state::<DownloadState>();
    let _guard = state.admission.lock().unwrap();
    let current = app
        .state::<std::sync::Mutex<AppSettings>>()
        .lock()
        .unwrap()
        .clone();
    let limit = concurrency_limit(&current);

    loop {
        let running = state.children.lock().unwrap().len();
        if running >= limit {
            break;
        }
        let next = state.pending.lock().unwrap().pop_front();
        let Some(pending) = next else { break };
        let task_id = pending.req.task_id.clone();
        if let Err(e) = spawn_download(app.clone(), &state, pending.req, &pending.settings) {
            emit_progress(
                app,
                &ProgressPayload {
                    task_id,
                    status: TaskStatus::Failed,
                    progress: 0.0,
                    speed: None,
                    eta: None,
                    error: Some(format!("启动下载失败: {}", e)),
                    output_path: None,
                },
            );
        }
    }
}

/// 从等待队列移除指定任务；返回是否命中。
pub(crate) fn remove_pending(state: &DownloadState, task_id: &str) -> bool {
    let _guard = state.admission.lock().unwrap();
    let mut pending = state.pending.lock().unwrap();
    if let Some(index) = pending.iter().position(|p| p.req.task_id == task_id) {
        pending.remove(index);
        true
    } else {
        false
    }
}

/// 取消任务：等待中的任务直接上报 Canceled；运行中的任务交给 Terminated 上报。
pub fn cancel_download(app: &AppHandle, state: &DownloadState, task_id: &str) -> AppResult<()> {
    state.requests.lock().unwrap().remove(task_id);
    if remove_pending(state, task_id) {
        emit_progress(
            app,
            &ProgressPayload {
                task_id: task_id.to_string(),
                status: TaskStatus::Canceled,
                progress: 0.0,
                speed: None,
                eta: None,
                error: None,
                output_path: None,
            },
        );
    }
    stop_child(state, task_id)
}

pub fn stop_child(state: &DownloadState, task_id: &str) -> AppResult<()> {
    // 锁顺序与 retry_download 保持一致，避免并发取消/重试时互相等待。
    let mut canceled = state.canceled.lock().unwrap();
    let mut children = state.children.lock().unwrap();
    match children.remove(task_id) {
        Some(child) => {
            // 标记为主动取消；Terminated 事件据此上报 Canceled 而非 Failed。
            canceled.insert(task_id.to_string());
            child.kill().map_err(|e| format!("终止进程失败: {}", e))
        }
        None => {
            // 进程已不存在：清理残留标记，避免影响下一次重试。
            canceled.remove(task_id);
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cleanup_part_files_removes_only_matching_task() {
        use std::time::{SystemTime, UNIX_EPOCH};
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("ducktube_cleanup_test_{}", unique));
        std::fs::create_dir_all(&dir).unwrap();

        // 本任务的临时文件：DASH 分离流 + 合并前 .part，均含 [vidA]
        let mine = [
            dir.join("A [vidA].f137.video.mp4.part"),
            dir.join("A [vidA].f140.audio.m4a.part"),
            dir.join("A [vidA].mp4.part"),
        ];
        // 其他任务的临时文件、已完成的成品、非 part 文件：都不应被删
        let keep = [
            dir.join("B [vidB].mp4.part"),
            dir.join("A [vidA].mp4"),
            dir.join("notes.txt"),
        ];
        for p in mine.iter().chain(keep.iter()) {
            std::fs::write(p, b"x").unwrap();
        }

        cleanup_part_files(&dir, "vidA");

        for p in &mine {
            assert!(!p.exists(), "应删除本任务的临时文件: {:?}", p);
        }
        for p in &keep {
            assert!(p.exists(), "不应删除其他文件: {:?}", p);
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn cleanup_part_files_skips_when_video_id_empty() {
        use std::time::{SystemTime, UNIX_EPOCH};
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("ducktube_cleanup_test_{}", unique));
        std::fs::create_dir_all(&dir).unwrap();

        let part = dir.join("A [vidA].mp4.part");
        std::fs::write(&part, b"x").unwrap();

        // video_id 为空时不得清理，避免误删目录内其他任务的 .part
        cleanup_part_files(&dir, "");
        assert!(part.exists());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn missing_cookie_db_reports_browser_and_actionable_hint() {
        let stderr = "ERROR: could not find chromium cookies database in \"C:\\\\Users\\\\WB2\\\\AppData\\\\Local\\\\Chromium\\\\User Data\"\n";
        let msg = classify_ytdlp_error(stderr);
        assert!(msg.contains("读取浏览器 Cookies 失败"), "msg={msg}");
        assert!(msg.contains("Chromium"), "msg={msg}");
        assert!(msg.contains("Chromium\\\\User Data"), "msg={msg}");
        assert!(msg.contains("不使用 Cookies"), "msg={msg}");
        assert!(!msg.contains("检查链接、网络"), "msg={msg}");
    }

    #[test]
    fn cookie_decrypt_failure_is_classified() {
        let msg =
            classify_ytdlp_error("ERROR: Failed to decrypt with DPAPI. See help for more info");
        assert!(msg.contains("读取浏览器 Cookies 失败"), "msg={msg}");
        assert!(msg.contains("无法解密"), "msg={msg}");
    }

    #[test]
    fn cookie_copy_failure_on_windows_is_classified() {
        // Windows 上 Chrome / Edge 正在运行时的真实报错（yt-dlp#7271）。
        let msg = classify_ytdlp_error(
            "ERROR: Could not copy Chrome cookie database. See https://github.com/yt-dlp/yt-dlp/issues/7271 for more info",
        );
        assert!(msg.contains("读取浏览器 Cookies 失败"), "msg={msg}");
        assert!(msg.contains("无法复制 Cookies 数据库"), "msg={msg}");
        assert!(msg.contains("退出"), "msg={msg}");
    }

    #[test]
    fn invalid_cookies_file_format_is_classified() {
        let msg = classify_ytdlp_error("ERROR: does not look like a Netscape format cookies file");
        assert!(msg.contains("读取 Cookies 文件失败"), "msg={msg}");
        assert!(msg.contains("Netscape"), "msg={msg}");
    }

    #[test]
    fn existing_error_classification_is_preserved() {
        assert!(
            classify_ytdlp_error("ERROR: Sign in to confirm you're not a bot").contains("人机验证")
        );
        assert!(classify_ytdlp_error("ERROR: HTTP Error 403: Forbidden").contains("403"));
        assert!(classify_ytdlp_error("ERROR: Private video").contains("登录或会员权限"));
        assert!(classify_ytdlp_error("ERROR: Unsupported URL").contains("无法解析该链接"));
        assert!(
            classify_ytdlp_error("ERROR: [youtube] BaW_jenozKc: This video is unavailable")
                .contains("该视频不可用")
        );
        assert!(classify_ytdlp_error("ERROR: something else").starts_with("下载失败："));
    }
}
