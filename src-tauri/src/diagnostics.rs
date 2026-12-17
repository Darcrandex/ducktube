use std::future::Future;
use std::path::PathBuf;
use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_shell::ShellExt;
use tokio::net::TcpStream;

use crate::browsers;
use crate::cookies::{self, CookieSource};
use crate::error::AppResult;
use crate::models::{AppSettings, CheckResult, CheckStatus, DiagnosticsReport};

// 单项检测开始时推送给前端，用于实时更新该项为「检测中」。
const EVENT_CHECK_START: &str = "diagnostics://check-start";
// 单项检测完成（含异常 / 超时）后推送，前端据此实时更新该项结果。
const EVENT_CHECK_DONE: &str = "diagnostics://check-done";

/// 一键环境检测的「检测项清单」。点击检测时对 listed 的每一项独立执行、独立判定。
/// - blocking：该项出现 Error 时，是否判定整体「无法下载」。只有真正决定能否下载的项为 blocking。
/// - timeout_secs：单项最长执行时间，超时即按异常处理（显示错误信息），不拖累其他项。
struct CheckItem {
    id: &'static str,
    label: &'static str,
    blocking: bool,
    timeout_secs: u64,
}

const CHECK_ITEMS: &[CheckItem] = &[
    CheckItem {
        id: "network",
        label: "网络连通性",
        blocking: true,
        timeout_secs: 40,
    },
    CheckItem {
        id: "downloadDir",
        label: "下载目录",
        blocking: true,
        timeout_secs: 10,
    },
    CheckItem {
        id: "cookies",
        label: "浏览器 Cookies（可选）",
        blocking: false,
        timeout_secs: 40,
    },
];

fn check_item(id: &str) -> &'static CheckItem {
    CHECK_ITEMS
        .iter()
        .find(|item| item.id == id)
        .expect("检测项 id 必须在 CHECK_ITEMS 中登记")
}

/// 统一包装单个检测项的执行：
/// 1) 放到独立任务中运行，捕获 panic 等内部异常；
/// 2) 施加单项超时，超时按异常处理；
/// 3) 无论正常 / 异常 / 超时，都产出一条带 id、label、detail 的 CheckResult，
///    保证「出现异常时显示错误信息」，且任一检测项失败都不影响其他项继续执行。
async fn guard_item<F>(id: &'static str, fut: F) -> CheckResult
where
    F: Future<Output = (CheckStatus, String)> + Send + 'static,
{
    let item = check_item(id);
    guard_with_timeout(item, Duration::from_secs(item.timeout_secs), fut).await
}

/// 执行并上报单个检测项：开始时广播 start，结束后广播 done，
/// 让前端能在检测过程中逐项实时更新 UI（含异常 / 超时结果）。
async fn run_and_report<F>(app: &AppHandle, id: &'static str, fut: F) -> CheckResult
where
    F: Future<Output = (CheckStatus, String)> + Send + 'static,
{
    let _ = app.emit(EVENT_CHECK_START, serde_json::json!({ "id": id }));
    let result = guard_item(id, fut).await;
    let _ = app.emit(EVENT_CHECK_DONE, &result);
    result
}

/// guard_item 的可注入超时版本，便于单元测试超时分支。
async fn guard_with_timeout<F>(
    item: &CheckItem,
    timeout: Duration,
    fut: F,
) -> CheckResult
where
    F: Future<Output = (CheckStatus, String)> + Send + 'static,
{
    let handle = tokio::spawn(fut);
    let (status, detail) = match tokio::time::timeout(timeout, handle).await {
        Ok(Ok(result)) => result,
        Ok(Err(join_err)) => (
            CheckStatus::Error,
            format!(
                "检测项内部异常：{}。该项已跳过，其余检测项不受影响。",
                join_err
            ),
        ),
        Err(_) => (
            CheckStatus::Error,
            format!(
                "检测超时（超过 {} 秒未完成），已跳过该项；其余检测项继续进行。",
                timeout.as_secs()
            ),
        ),
    };
    CheckResult {
        id: item.id.into(),
        label: item.label.into(),
        status,
        detail,
    }
}

/// 验证手动导入的 cookies.txt 能否被 yt-dlp 正常解析。
/// Cookies 是可选增强项：读取失败只报 Warn，不应把「能否下载公开视频」判成阻断错误。
async fn probe_cookie_file(app: &AppHandle, path: &str) -> (CheckStatus, String) {
    let note = cookies::optional_note();
    if !PathBuf::from(path).is_file() {
        return (
            CheckStatus::Warn,
            format!("Cookies 文件不存在或不可读：{}。{}", path, note),
        );
    }
    let cmd = match app.shell().sidecar("yt-dlp") {
        Ok(c) => c,
        Err(e) => return (CheckStatus::Warn, format!("无法启动 yt-dlp：{}。{}", e, note)),
    };
    match cmd
        .args(["--cookies", path, "--no-warnings", "ducktube-invalid-url"])
        .output()
        .await
    {
        Ok(out) => {
            let stderr = String::from_utf8_lossy(&out.stderr);
            if cookies::is_cookie_error_text(&stderr.to_lowercase()) {
                (
                    CheckStatus::Warn,
                    format!(
                        "Cookies 文件读取失败：{}。请用浏览器扩展重新导出 Netscape 格式的 cookies.txt。{}",
                        cookies::short_reason(&stderr),
                        note
                    ),
                )
            } else {
                (
                    CheckStatus::Ok,
                    format!("已配置 Cookies 文件（{}）；读取正常", path),
                )
            }
        }
        Err(e) => (CheckStatus::Warn, format!("启动 yt-dlp 失败：{}。{}", e, note)),
    }
}

/// 验证当前配置的 Cookies 来源能否被 yt-dlp 真正读取。
/// 来源解析与实际下载共用 cookies::configured_source，口径一致（文件优先，其次浏览器）。
/// 传一个无效 URL，使 yt-dlp 只做初始化（含加载 cookies）后立即返回，
/// 不产生网络请求：若 cookies 加载失败会给出明确错误，否则只报 Unsupported URL。
/// 读取失败只报 Warn：Cookies 仅影响会员 / 年龄限制等内容，不阻断公开视频下载。
async fn probe_cookies(app: &AppHandle, settings: &AppSettings) -> (CheckStatus, String) {
    let browser = match cookies::configured_source(settings) {
        CookieSource::File(file) => return probe_cookie_file(app, file).await,
        CookieSource::Browser(browser) => browser,
        CookieSource::None => {
            return (
                CheckStatus::Skip,
                "未配置 Cookies（公开视频无需配置）".into(),
            )
        }
    };

    let note = cookies::optional_note();
    let install_detail = match browsers::is_installed_by_value(browser) {
        Some(true) => "浏览器已安装".to_string(),
        Some(false) => {
            "未在标准安装路径检测到该浏览器（可能未安装、装在自定义位置或从未启动）".to_string()
        }
        None => "未知浏览器名".to_string(),
    };

    let cmd = match app.shell().sidecar("yt-dlp") {
        Ok(c) => c,
        Err(e) => return (CheckStatus::Warn, format!("无法启动 yt-dlp：{}。{}", e, note)),
    };
    match cmd
        .args([
            "--cookies-from-browser",
            browser,
            "--no-warnings",
            "ducktube-invalid-url",
        ])
        .output()
        .await
    {
        Ok(out) => {
            let stderr = String::from_utf8_lossy(&out.stderr);
            if cookies::is_cookie_error_text(&stderr.to_lowercase()) {
                (
                    CheckStatus::Warn,
                    format!(
                        "{}；读取失败：{}。{} {}",
                        install_detail,
                        cookies::short_reason(&stderr),
                        cookies::cookie_guidance(),
                        note
                    ),
                )
            } else {
                (
                    CheckStatus::Ok,
                    format!("{}；Cookie 读取正常", install_detail),
                )
            }
        }
        Err(e) => (CheckStatus::Warn, format!("启动 yt-dlp 失败：{}。{}", e, note)),
    }
}

const YOUTUBE_HOST: &str = "www.youtube.com";
const YOUTUBE_PORT: u16 = 443;
const TCP_CONNECT_TIMEOUT_SECS: u64 = 10;

/// 把 TCP 连接错误归类为简短的中文说明。
fn classify_tcp_error(e: &std::io::Error) -> String {
    let lower = e.to_string().to_lowercase();
    match e.kind() {
        std::io::ErrorKind::TimedOut => "连接超时".into(),
        std::io::ErrorKind::ConnectionRefused => "连接被拒绝（主机可达但端口未监听 / 服务未启动）".into(),
        std::io::ErrorKind::HostUnreachable | std::io::ErrorKind::NetworkUnreachable => {
            "网络不可达".into()
        }
        _ if lower.contains("failed to lookup")
            || lower.contains("name or service not known")
            || lower.contains("dns")
            || lower.contains("temporary failure") =>
        {
            "DNS 解析失败（域名无法解析）".into()
        }
        _ => e.to_string(),
    }
}

/// 网络连通性检测：直连 www.youtube.com:443 做一次 TCP 三次握手。
/// 成功只回一句简短确认，失败只回错误信息。
async fn probe_network() -> (CheckStatus, String) {
    let target = format!("{}:{}", YOUTUBE_HOST, YOUTUBE_PORT);
    let outcome = tokio::time::timeout(
        Duration::from_secs(TCP_CONNECT_TIMEOUT_SECS),
        async {
            let addrs = tokio::net::lookup_host(target.as_str()).await?;
            let mut last_err = std::io::Error::new(
                std::io::ErrorKind::NotFound,
                "DNS 解析未返回任何地址",
            );
            for addr in addrs {
                match TcpStream::connect(addr).await {
                    Ok(_) => return Ok(()),
                    Err(e) => last_err = e,
                }
            }
            Err(last_err)
        },
    )
    .await;

    match outcome {
        Ok(Ok(())) => (CheckStatus::Ok, "网络连通正常".into()),
        Ok(Err(e)) => (CheckStatus::Error, classify_tcp_error(&e)),
        Err(_) => (CheckStatus::Error, format!("连接超时（{} 秒）", TCP_CONNECT_TIMEOUT_SECS)),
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
    let probe = dir.join(".ducktube_write_test");
    match std::fs::write(&probe, b"") {
        Ok(_) => {
            let _ = std::fs::remove_file(&probe);
            (CheckStatus::Ok, dir.to_string_lossy().to_string())
        }
        Err(e) => (CheckStatus::Error, format!("目录不可写：{}", e)),
    }
}

/// 汇总结论只看清单中标记为 blocking 的项目（当前为网络连通性、下载目录）。
/// Cookies 属于可选增强项，异常以 Warn 呈现在自身条目中，不判为阻断错误。
fn overall_status(checks: &[CheckResult]) -> CheckStatus {
    let has_blocking_error = checks.iter().any(|c| {
        c.status == CheckStatus::Error
            && CHECK_ITEMS
                .iter()
                .any(|item| item.id == c.id && item.blocking)
    });
    if has_blocking_error {
        CheckStatus::Error
    } else if checks.iter().any(|c| c.status == CheckStatus::Warn) {
        CheckStatus::Warn
    } else {
        CheckStatus::Ok
    }
}

/// 一键环境检测：按「检测项清单」逐项独立检测，每项都经过异常隔离与超时保护，
/// 任何一项异常都会以带错误信息的 CheckResult 呈现，且不影响其他项继续执行。
/// yt-dlp / ffmpeg / ffprobe / deno 为随应用打包的内置组件，正常运行必然存在，无需逐项探测。
pub async fn run_diagnostics(
    app: AppHandle,
    settings: AppSettings,
) -> AppResult<DiagnosticsReport> {
    let mut checks: Vec<CheckResult> = Vec::new();

    // 1) 网络连通性（直连 YouTube 443 做 TCP 握手）。
    checks.push(run_and_report(&app, "network", probe_network()).await);

    // 2) 下载目录可写性（纯本地操作，仍需统一包装以捕获异常）。
    {
        let a = app.clone();
        let s = settings.clone();
        checks.push(run_and_report(&app, "downloadDir", async move { probe_download_dir(&a, &s) }).await);
    }

    // 3) 浏览器 Cookies 读取状态（可选增强项）。
    {
        let a = app.clone();
        let s = settings.clone();
        checks.push(run_and_report(&app, "cookies", async move { probe_cookies(&a, &s).await }).await);
    }

    let overall = overall_status(&checks);

    Ok(DiagnosticsReport { checks, overall })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn check(id: &str, status: CheckStatus) -> CheckResult {
        CheckResult {
            id: id.into(),
            label: id.into(),
            status,
            detail: String::new(),
        }
    }

    #[test]
    fn cookie_warning_does_not_block_download_verdict() {
        let checks = vec![
            check("network", CheckStatus::Ok),
            check("downloadDir", CheckStatus::Ok),
            check("cookies", CheckStatus::Warn),
        ];
        // Cookies 异常时结论为「增强项需留意」，而不是「无法下载」。
        assert_eq!(overall_status(&checks), CheckStatus::Warn);
    }

    #[test]
    fn blocking_check_failure_still_reports_error() {
        // 网络不通是阻断项。
        let checks = vec![
            check("network", CheckStatus::Error),
            check("downloadDir", CheckStatus::Ok),
            check("cookies", CheckStatus::Warn),
        ];
        assert_eq!(overall_status(&checks), CheckStatus::Error);

        // 下载目录不可写也是阻断项。
        let checks = vec![
            check("network", CheckStatus::Ok),
            check("downloadDir", CheckStatus::Error),
        ];
        assert_eq!(overall_status(&checks), CheckStatus::Error);
    }

    #[test]
    fn skipped_cookies_do_not_downgrade_all_ok() {
        let checks = vec![
            check("network", CheckStatus::Ok),
            check("downloadDir", CheckStatus::Ok),
            check("cookies", CheckStatus::Skip),
        ];
        assert_eq!(overall_status(&checks), CheckStatus::Ok);
    }

    #[test]
    fn classifies_tcp_errors() {
        use std::io::{Error, ErrorKind};
        assert_eq!(classify_tcp_error(&Error::new(ErrorKind::TimedOut, "x")), "连接超时");
        assert!(classify_tcp_error(&Error::new(ErrorKind::ConnectionRefused, "x")).contains("连接被拒绝"));
        assert!(classify_tcp_error(&Error::new(
            ErrorKind::NotFound,
            "failed to lookup address information"
        )).contains("DNS"));
    }

    #[tokio::test]
    async fn guard_captures_panic_into_error_result() {
        // 单项内部 panic 被隔离为带错误信息的 Error 结果，不向外传播。
        let result = guard_item(
            "network",
            async {
                panic!("模拟检测项内部异常");
            },
        )
        .await;
        assert_eq!(result.id, "network");
        assert_eq!(result.status, CheckStatus::Error);
        assert!(result.detail.contains("检测项内部异常"));
    }

    #[tokio::test]
    async fn guard_passes_through_normal_result() {
        let result = guard_item("downloadDir", async {
            (CheckStatus::Ok, "目录可写".to_string())
        })
        .await;
        assert_eq!(result.id, "downloadDir");
        assert_eq!(result.label, "下载目录");
        assert_eq!(result.status, CheckStatus::Ok);
        assert_eq!(result.detail, "目录可写");
    }

    #[tokio::test]
    async fn guard_times_out_slow_item_into_error_result() {
        let item = check_item("network");
        let result = guard_with_timeout(
            item,
            Duration::from_millis(50),
            async {
                tokio::time::sleep(Duration::from_secs(60)).await;
                (CheckStatus::Ok, String::new())
            },
        )
        .await;
        assert_eq!(result.id, "network");
        assert_eq!(result.status, CheckStatus::Error);
        assert!(result.detail.contains("检测超时"));
    }
}
