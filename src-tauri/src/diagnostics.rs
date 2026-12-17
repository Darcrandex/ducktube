use std::path::PathBuf;
use std::time::Instant;

use tauri::{AppHandle, Manager};
use tauri_plugin_shell::ShellExt;

use crate::browsers;
use crate::cookies;
use crate::downloader;
use crate::error::AppResult;
use crate::models::{AppSettings, CheckResult, CheckStatus, DiagnosticsReport};

// 真实试下载使用的公开测试短片：按顺序尝试，主视频不可用时自动切换备用。
// 选用长期稳定、时长短的公开视频，避免因单个视频下架 / 地区受限导致误判。
const TEST_VIDEO_URLS: &[&str] = &[
    // 「Me at the zoo」：19 秒，YouTube 首个公开视频，长期可用。
    "https://www.youtube.com/watch?v=jNQXAC9IVRw",
    // 备用：YouTube Developers Live 短片。
    "https://www.youtube.com/watch?v=M7lc1UVf-VE",
];

fn first_line(s: &str) -> String {
    s.lines()
        .find(|l| !l.trim().is_empty())
        .unwrap_or("")
        .trim()
        .to_string()
}

/// 运行某个 sidecar 的版本命令，返回 (是否成功, 展示文本)。
async fn probe_version(app: &AppHandle, name: &str, version_arg: &str) -> (bool, String) {
    let cmd = match app.shell().sidecar(name) {
        Ok(c) => c,
        Err(e) => return (false, format!("sidecar 缺失或无法定位：{}", e)),
    };
    match cmd.arg(version_arg).output().await {
        Ok(out) => {
            if out.status.success() {
                let stdout = String::from_utf8_lossy(&out.stdout);
                let v = first_line(&stdout);
                (
                    true,
                    if v.is_empty() {
                        "可执行（未输出版本信息）".into()
                    } else {
                        v
                    },
                )
            } else {
                let stderr = String::from_utf8_lossy(&out.stderr);
                (false, format!("执行失败：{}", first_line(&stderr)))
            }
        }
        Err(e) => (false, format!("启动失败：{}", e)),
    }
}

/// 验证手动导入的 cookies.txt 能否被 yt-dlp 正常解析。
async fn probe_cookie_file(app: &AppHandle, path: &str) -> (CheckStatus, String) {
    if !PathBuf::from(path).is_file() {
        return (
            CheckStatus::Error,
            format!("Cookies 文件不存在或不可读：{}", path),
        );
    }
    let cmd = match app.shell().sidecar("yt-dlp") {
        Ok(c) => c,
        Err(e) => return (CheckStatus::Error, format!("无法启动 yt-dlp：{}", e)),
    };
    match cmd
        .args(["--cookies", path, "--no-warnings", "foutube-invalid-url"])
        .output()
        .await
    {
        Ok(out) => {
            let stderr = String::from_utf8_lossy(&out.stderr);
            if cookies::is_cookie_error_text(&stderr.to_lowercase()) {
                (
                    CheckStatus::Error,
                    format!(
                        "Cookies 文件读取失败：{}。请用浏览器扩展重新导出 Netscape 格式的 cookies.txt。",
                        cookies::short_reason(&stderr)
                    ),
                )
            } else {
                (
                    CheckStatus::Ok,
                    format!("已配置 Cookies 文件（{}）；读取正常", path),
                )
            }
        }
        Err(e) => (CheckStatus::Error, format!("启动 yt-dlp 失败：{}", e)),
    }
}

/// 验证当前配置的 Cookies 来源（cookies.txt 文件优先，其次浏览器）能否被 yt-dlp 真正读取。
/// 传一个无效 URL，使 yt-dlp 只做初始化（含加载 cookies）后立即返回，
/// 不产生网络请求：若 cookies 加载失败会给出明确错误，否则只报 Unsupported URL。
async fn probe_cookies(app: &AppHandle, settings: &AppSettings) -> (CheckStatus, String) {
    if let Some(file) = settings
        .cookies_file
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        return probe_cookie_file(app, file).await;
    }
    let browser = settings
        .cookies_browser
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("");

    let install_detail = match browsers::is_installed_by_value(browser) {
        Some(true) => "浏览器已安装".to_string(),
        Some(false) => {
            "未在标准安装路径检测到该浏览器（可能未安装、装在自定义位置或从未启动）".to_string()
        }
        None => "未知浏览器名".to_string(),
    };

    let cmd = match app.shell().sidecar("yt-dlp") {
        Ok(c) => c,
        Err(e) => return (CheckStatus::Error, format!("无法启动 yt-dlp：{}", e)),
    };
    match cmd
        .args([
            "--cookies-from-browser",
            browser,
            "--no-warnings",
            "foutube-invalid-url",
        ])
        .output()
        .await
    {
        Ok(out) => {
            let stderr = String::from_utf8_lossy(&out.stderr);
            if cookies::is_cookie_error_text(&stderr.to_lowercase()) {
                (
                    CheckStatus::Error,
                    format!(
                        "{}；读取失败：{}。{}",
                        install_detail,
                        cookies::short_reason(&stderr),
                        cookies::cookie_guidance()
                    ),
                )
            } else {
                (
                    CheckStatus::Ok,
                    format!("{}；Cookie 读取正常", install_detail),
                )
            }
        }
        Err(e) => (CheckStatus::Error, format!("启动 yt-dlp 失败：{}", e)),
    }
}

fn probe_download_dir(app: &AppHandle, settings: &AppSettings) -> (CheckStatus, String) {
    let dir = if settings.download_dir.trim().is_empty() {
        match app.path().download_dir() {
            Ok(d) => d,
            Err(e) => return (CheckStatus::Error, format!("无法获取系统下载目录：{}", e)),
        }
    } else {
        std::path::PathBuf::from(&settings.download_dir)
    };
    if let Err(e) = std::fs::create_dir_all(&dir) {
        return (CheckStatus::Error, format!("无法创建目录：{}", e));
    }
    let probe = dir.join(".foutube_write_test");
    match std::fs::write(&probe, b"") {
        Ok(_) => {
            let _ = std::fs::remove_file(&probe);
            (CheckStatus::Ok, dir.to_string_lossy().to_string())
        }
        Err(e) => (CheckStatus::Error, format!("目录不可写：{}", e)),
    }
}

fn human_size(bytes: u64) -> String {
    const UNITS: [&str; 4] = ["B", "KB", "MB", "GB"];
    let mut size = bytes as f64;
    let mut unit = 0;
    while size >= 1024.0 && unit < UNITS.len() - 1 {
        size /= 1024.0;
        unit += 1;
    }
    if unit == 0 {
        format!("{} {}", bytes, UNITS[unit])
    } else {
        format!("{:.1} {}", size, UNITS[unit])
    }
}

/// 单个测试视频不可用时（下架 / 地区限制等）可切换备用视频；其他错误不重试。
fn is_video_specific_failure(stderr: &str) -> bool {
    let lower = stderr.to_lowercase();
    lower.contains("video is unavailable")
        || lower.contains("video unavailable")
        || lower.contains("video has been removed")
        || lower.contains("this video is not available")
        || lower.contains("private video")
        || lower.contains("members-only")
}

enum TestAttempt {
    Ok { name: String, size: u64 },
    VideoUnavailable(String),
    Failed(String),
}

fn classify_test_failure(stderr: &str) -> String {
    let msg = downloader::classify_ytdlp_error(stderr);
    let msg = msg.strip_prefix("下载失败：").unwrap_or(&msg);
    format!("试下载失败：{}", msg)
}

/// 使用一个测试视频地址执行一次真实的下载 + 合并，并检查产物。
async fn attempt_test_download(
    app: &AppHandle,
    settings: &AppSettings,
    tmp: &std::path::Path,
    url: &str,
) -> TestAttempt {
    let mut args: Vec<String> = vec![
        "--no-playlist".into(),
        "--no-warnings".into(),
        "--socket-timeout".into(),
        "20".into(),
        "--retries".into(),
        "1".into(),
        "--extractor-retries".into(),
        "1".into(),
        "--merge-output-format".into(),
        "mp4".into(),
        // 限制到 240p 并优先音视频分离再合并，既控制体积又顺带验证 ffmpeg。
        "-f".into(),
        "bv*[height<=240]+ba/b[height<=240]/worst".into(),
        "-o".into(),
        tmp.join("selftest.%(ext)s").to_string_lossy().to_string(),
    ];
    if let Some(dir) = downloader::sidecar_dir(app) {
        args.push("--ffmpeg-location".into());
        args.push(dir);
    }
    downloader::push_request_args(app, &mut args, settings);
    args.push(url.to_string());

    let cmd = match app.shell().sidecar("yt-dlp") {
        Ok(cmd) => cmd,
        Err(e) => return TestAttempt::Failed(format!("试下载失败：无法启动 yt-dlp：{}", e)),
    };
    let out = match cmd.args(args).output().await {
        Ok(out) => out,
        Err(e) => return TestAttempt::Failed(format!("试下载失败：运行进程失败：{}", e)),
    };

    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr);
        let msg = classify_test_failure(&stderr);
        return if is_video_specific_failure(&stderr) {
            TestAttempt::VideoUnavailable(msg)
        } else {
            TestAttempt::Failed(msg)
        };
    }

    let best = std::fs::read_dir(tmp).ok().and_then(|entries| {
        entries
            .flatten()
            .filter_map(|entry| {
                let path = entry.path();
                let name = path.file_name()?.to_string_lossy().to_string();
                if name.ends_with(".part") || name.ends_with(".ytdl") {
                    return None;
                }
                let len = entry.metadata().ok()?.len();
                if len == 0 {
                    None
                } else {
                    Some((name, len))
                }
            })
            .max_by_key(|(_, len)| *len)
    });
    match best {
        Some((name, size)) => TestAttempt::Ok { name, size },
        None => TestAttempt::Failed(
            "试下载失败：yt-dlp 返回成功但未生成测试文件，请检查下载目录权限或引擎版本".into(),
        ),
    }
}

/// 按当前设置真实下载一段短视频（音视频分离并合并为 MP4），验证整条下载链路。
async fn probe_download(app: &AppHandle, settings: &AppSettings) -> (CheckStatus, String) {
    let base = if settings.download_dir.trim().is_empty() {
        match app.path().download_dir() {
            Ok(d) => d,
            Err(e) => return (CheckStatus::Error, format!("无法获取系统下载目录：{}", e)),
        }
    } else {
        PathBuf::from(&settings.download_dir)
    };
    // 在目标下载目录内建立临时子目录，确保检验的正是实际写入位置。
    let tmp = base.join(format!(".foutube-selftest-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&tmp);

    let started = Instant::now();
    let mut outcome: Option<(CheckStatus, String)> = None;
    for (idx, url) in TEST_VIDEO_URLS.iter().enumerate() {
        let _ = std::fs::remove_dir_all(&tmp);
        if let Err(e) = std::fs::create_dir_all(&tmp) {
            outcome = Some((
                CheckStatus::Error,
                format!("试下载失败：无法创建测试目录：{}", e),
            ));
            break;
        }
        match attempt_test_download(app, settings, &tmp, url).await {
            TestAttempt::Ok { name, size } => {
                let note = if idx > 0 {
                    "（主测试视频不可用，已自动切换备用）"
                } else {
                    ""
                };
                outcome = Some((
                    CheckStatus::Ok,
                    format!(
                        "成功下载并合并测试视频（{}，{}，耗时 {:.1}s），当前环境可以正常下载{}",
                        name,
                        human_size(size),
                        started.elapsed().as_secs_f64(),
                        note
                    ),
                ));
                break;
            }
            TestAttempt::VideoUnavailable(msg) => {
                if idx + 1 < TEST_VIDEO_URLS.len() {
                    continue;
                }
                outcome = Some((CheckStatus::Error, msg));
                break;
            }
            TestAttempt::Failed(msg) => {
                outcome = Some((CheckStatus::Error, msg));
                break;
            }
        }
    }
    let _ = std::fs::remove_dir_all(&tmp);
    outcome.unwrap_or_else(|| {
        (
            CheckStatus::Error,
            "试下载失败：没有可用的测试视频源".to_string(),
        )
    })
}

/// 一键环境检测：汇总引擎、依赖工具、下载目录、Cookies 状态，并真实试下载一段视频。
pub async fn run_diagnostics(
    app: AppHandle,
    settings: AppSettings,
) -> AppResult<DiagnosticsReport> {
    let mut checks: Vec<CheckResult> = Vec::new();

    let (ok, detail) = probe_version(&app, "yt-dlp", "--version").await;
    checks.push(CheckResult {
        id: "engine".into(),
        label: "下载引擎 (yt-dlp)".into(),
        status: if ok {
            CheckStatus::Ok
        } else {
            CheckStatus::Error
        },
        detail,
    });

    let (ok, detail) = probe_version(&app, "ffmpeg", "-version").await;
    checks.push(CheckResult {
        id: "ffmpeg".into(),
        label: "音视频合并 (ffmpeg)".into(),
        status: if ok {
            CheckStatus::Ok
        } else {
            CheckStatus::Warn
        },
        detail: if ok {
            detail
        } else {
            format!("{}；无法合并音视频，仅能下载单一格式", detail)
        },
    });

    let (ok, detail) = probe_version(&app, "ffprobe", "-version").await;
    checks.push(CheckResult {
        id: "ffprobe".into(),
        label: "媒体探测 (ffprobe)".into(),
        status: if ok {
            CheckStatus::Ok
        } else {
            CheckStatus::Warn
        },
        detail,
    });

    let (ok, detail) = probe_version(&app, "deno", "--version").await;
    checks.push(CheckResult {
        id: "deno".into(),
        label: "JS 运行时 (deno)".into(),
        status: if ok {
            CheckStatus::Ok
        } else {
            CheckStatus::Warn
        },
        detail: if ok {
            detail
        } else {
            format!("{}；可能只能获取低清晰度或遭遇 403", detail)
        },
    });

    let (status, detail) = probe_download_dir(&app, &settings);
    checks.push(CheckResult {
        id: "downloadDir".into(),
        label: "下载目录".into(),
        status,
        detail,
    });

    let has_cookie_source = [
        settings.cookies_file.as_deref(),
        settings.cookies_browser.as_deref(),
    ]
    .iter()
    .flatten()
    .any(|v| !v.trim().is_empty());
    let (status, detail) = if has_cookie_source {
        probe_cookies(&app, &settings).await
    } else {
        (
            CheckStatus::Skip,
            "未配置浏览器 Cookies（公开视频无需配置）".into(),
        )
    };
    checks.push(CheckResult {
        id: "cookies".into(),
        label: "浏览器 Cookies".into(),
        status,
        detail,
    });

    let (status, detail) = probe_download(&app, &settings).await;
    checks.push(CheckResult {
        id: "downloadTest".into(),
        label: "试下载（真实下载并合并）".into(),
        status,
        detail,
    });

    let overall = if checks.iter().any(|c| c.status == CheckStatus::Error) {
        CheckStatus::Error
    } else if checks.iter().any(|c| c.status == CheckStatus::Warn) {
        CheckStatus::Warn
    } else {
        CheckStatus::Ok
    };

    Ok(DiagnosticsReport { checks, overall })
}
