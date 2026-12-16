use tauri::{AppHandle, Manager};
use tauri_plugin_shell::ShellExt;

use crate::browsers;
use crate::error::AppResult;
use crate::models::{AppSettings, CheckResult, CheckStatus, DiagnosticsReport};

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

/// 验证当前配置的浏览器 Cookies 能否被 yt-dlp 真正读取。
/// 传一个无效 URL，使 yt-dlp 只做初始化（含加载 cookies）后立即返回，
/// 不产生网络请求：若 cookies 加载失败会给出明确错误，否则只报 Unsupported URL。
async fn probe_cookies(app: &AppHandle, browser: &str) -> (CheckStatus, String) {
    let install_detail = match browsers::is_installed_by_value(browser) {
        Some(true) => "浏览器已安装".to_string(),
        Some(false) => "未在标准路径检测到浏览器（如已安装可忽略）".to_string(),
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
            let lower = stderr.to_lowercase();
            let cookie_err = lower.contains("cookies database")
                || (lower.contains("could not find") && lower.contains("cookie"))
                || (lower.contains("failed to") && lower.contains("cookie"))
                || lower.contains("decrypt")
                || lower.contains("keyring")
                || lower.contains("keychain")
                || lower.contains("encryption key");
            if cookie_err {
                (
                    CheckStatus::Error,
                    format!("{}；读取失败：{}", install_detail, first_line(&stderr)),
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

/// 一键环境检测：汇总引擎、依赖工具、下载目录与 Cookies 的状态。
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

    let (status, detail) = match &settings.cookies_browser {
        Some(b) if !b.trim().is_empty() => probe_cookies(&app, b.trim()).await,
        _ => (
            CheckStatus::Skip,
            "未配置浏览器 Cookies（公开视频无需配置）".into(),
        ),
    };
    checks.push(CheckResult {
        id: "cookies".into(),
        label: "浏览器 Cookies".into(),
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
