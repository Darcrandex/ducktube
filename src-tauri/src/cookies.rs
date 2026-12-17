use std::path::Path;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use tauri::AppHandle;
use tauri_plugin_shell::process::CommandEvent;
use tauri_plugin_shell::ShellExt;

use crate::browsers;
use crate::error::AppResult;
use crate::models::{AppSettings, CookieFetchResult, CookieFileResult};

/// 当前生效的 Cookies 来源。环境检测与实际下载共用此解析，确保两处口径一致：
/// 设置面板中 cookies.txt 与浏览器来源互斥，且显式导入的文件优先。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum CookieSource<'a> {
    File(&'a str),
    Browser(&'a str),
    None,
}

pub(crate) fn configured_source(settings: &AppSettings) -> CookieSource<'_> {
    if let Some(file) = settings
        .cookies_file
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        return CookieSource::File(file);
    }
    if let Some(browser) = settings
        .cookies_browser
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        return CookieSource::Browser(browser);
    }
    CookieSource::None
}

/// Cookies 异常时的统一定位说明：Cookies 只服务于会员 / 年龄限制 / 人机验证等内容，
/// 公开视频不依赖它，因此这类问题不应被描述成「无法下载」的阻断项。
pub(crate) fn optional_note() -> &'static str {
    "Cookies 仅用于会员 / 年龄限制 / 人机验证等内容，公开视频不受影响；可在下方「浏览器 Cookies」中重新配置。"
}

// 用无效 URL 让 yt-dlp 只完成初始化（含读取浏览器 Cookies）后退出，不产生网络请求。
const PROBE_URL: &str = "ducktube-invalid-url";

// 单个浏览器 Cookies 探测的硬超时。Chrome / Edge 运行时会锁住 Cookies 数据库，
// yt-dlp 复制失败可能长时间挂起；这里保证读取操作不会被任何一个浏览器卡死。
const PROBE_TIMEOUT: Duration = Duration::from_secs(8);

// YouTube 登录态相关的 Cookie 名称（命中任意一个即认为已登录）。
const AUTH_COOKIE_NAMES: &[&str] = &[
    "SID",
    "HSID",
    "SSID",
    "APISID",
    "SAPISID",
    "LOGIN_INFO",
    "__Secure-1PSID",
    "__Secure-3PSID",
    "__Secure-1PAPISID",
    "__Secure-3PAPISID",
    "__Secure-1PSIDTS",
    "__Secure-3PSIDTS",
];

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct CookieStats {
    // 写入 Cookie 文件的有效 Cookie 总数（所有域名）。
    pub total: usize,
    // 其中 youtube.com 域名下的数量。
    pub youtube: usize,
    // 其中属于 YouTube 登录态的 Cookie 数量。
    pub auth: usize,
}

/// 判断 yt-dlp 的 stderr 是否为读取浏览器 Cookies 失败
/// （数据库缺失 / 被浏览器占用无法复制 / 无法解密 / Cookies 文件格式不对等）。
pub fn is_cookie_error_text(lower: &str) -> bool {
    lower.contains("cookies database")
        || (lower.contains("could not find") && lower.contains("cookie"))
        || (lower.contains("failed to") && lower.contains("cookie"))
        || (lower.contains("could not copy") && lower.contains("cookie"))
        || (lower.contains("permission") && lower.contains("cookie"))
        || lower.contains("decrypt")
        || lower.contains("dpapi")
        || lower.contains("keyring")
        || lower.contains("keychain")
        || lower.contains("encryption key")
        || lower.contains("netscape")
}

fn first_error_line(stderr: &str) -> String {
    stderr
        .lines()
        .map(str::trim)
        .filter(|l| l.starts_with("ERROR:"))
        .last()
        .map(|l| l.trim_start_matches("ERROR:").trim().to_string())
        .unwrap_or_default()
}

/// 把 yt-dlp 的原始报错压缩成简短原因，用于获取失败时的说明与环境检测。
pub(crate) fn short_reason(stderr: &str) -> String {
    let lower = stderr.to_lowercase();
    if lower.contains("could not copy")
        || (lower.contains("permission") && lower.contains("cookie"))
    {
        // Windows 上 Chrome / Edge 运行时锁定 Cookies 数据库，yt-dlp 无法复制（yt-dlp#7271）。
        "浏览器正在运行，无法复制 Cookies 数据库（请完全退出浏览器，包括托盘图标与后台进程后重试）"
            .into()
    } else if lower.contains("cookies database")
        || (lower.contains("could not find") && lower.contains("cookie"))
    {
        "未找到 Cookies 数据库（浏览器未安装或从未启动）".into()
    } else if lower.contains("netscape") {
        "Cookies 文件格式不正确（需要浏览器导出的 Netscape 格式 cookies.txt）".into()
    } else if lower.contains("decrypt")
        || lower.contains("dpapi")
        || lower.contains("keyring")
        || lower.contains("keychain")
        || lower.contains("encryption key")
    {
        if cfg!(target_os = "windows") {
            "无法解密 Cookies（Windows 上 Chrome / Edge 新版启用了 App-Bound 加密，yt-dlp 无法自动读取）".into()
        } else {
            "无法解密 Cookies（密钥环或系统权限受限）".into()
        }
    } else {
        let line = first_error_line(stderr);
        if line.is_empty() {
            "无法读取 Cookies".into()
        } else {
            line.chars().take(80).collect()
        }
    }
}

/// 读取浏览器 Cookies 失败时给出的下一步建议（按平台区分）。
/// Windows 上统一主推 Firefox：操作最简单、成功率最高，且一次配置长期可用。
pub fn cookie_guidance() -> &'static str {
    if cfg!(target_os = "windows") {
        "请在设置中改选 Firefox（安装后登录 YouTube 一次即可，成功率最高、长期可用），或选“不使用 Cookies”。Windows 上 Chrome / Edge 新版 Cookie 受系统加密保护，yt-dlp 无法自动读取。"
    } else {
        "请在设置中改选实际登录 YouTube 的浏览器，或选择“不使用 Cookies”。"
    }
}

/// 解析 yt-dlp 导出的 Netscape 格式 Cookie 文件，统计 YouTube Cookie 与登录态。
pub fn parse_netscape_stats(content: &str) -> CookieStats {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let mut stats = CookieStats::default();
    for raw in content.lines() {
        let line = raw.trim_end_matches('\r');
        if line.is_empty() {
            continue;
        }
        // Netscape 格式中 HttpOnly Cookie 以 "#HttpOnly_" 前缀存储，其余 # 行是注释。
        let line = if let Some(rest) = line.strip_prefix("#HttpOnly_") {
            rest
        } else if line.starts_with('#') {
            continue;
        } else {
            line
        };
        // domain, includeSubdomains, path, secure, expiry, name, value
        let parts: Vec<&str> = line.splitn(7, '\t').collect();
        if parts.len() < 7 {
            continue;
        }
        let expiry = parts[4].trim().parse::<u64>().unwrap_or(0);
        if expiry > 0 && expiry < now {
            continue;
        }
        stats.total += 1;
        if parts[0].to_ascii_lowercase().contains("youtube.com") {
            stats.youtube += 1;
            if AUTH_COOKIE_NAMES.contains(&parts[5]) {
                stats.auth += 1;
            }
        }
    }
    stats
}

/// 让 yt-dlp 读取指定浏览器的 Cookies 并回写到临时文件，再统计其中 YouTube / 登录态数量。
/// 关键：对整个进程设置硬超时，超时即 kill 子进程。yt-dlp 读取被占用的浏览器数据库时
/// 可能挂起（--socket-timeout 只约束网络 socket，不覆盖数据库复制/解密），
/// 用 spawn + 超时保证获取操作不会被单个浏览器拖死。
async fn probe_browser(app: &AppHandle, browser: &str, tmp: &Path) -> Result<CookieStats, String> {
    // --cookies 既作为输出文件也会被读取，需先写入合法的 Netscape 文件头。
    std::fs::write(tmp, "# Netscape HTTP Cookie File\n")
        .map_err(|e| format!("无法创建临时文件：{}", e))?;

    let tmp_str = tmp.to_string_lossy().to_string();
    let (mut rx, child) = app
        .shell()
        .sidecar("yt-dlp")
        .map_err(|e| format!("无法启动 yt-dlp：{}", e))?
        .args([
            "--cookies-from-browser",
            browser,
            "--cookies",
            tmp_str.as_str(),
            "--simulate",
            "--skip-download",
            "--no-warnings",
            // 无效 URL 不产生网络请求，超时主要用于约束数据库读取挂起。
            "--socket-timeout",
            "5",
            PROBE_URL,
        ])
        .spawn()
        .map_err(|e| format!("运行 yt-dlp 失败：{}", e))?;

    // 收集 stderr 直到进程结束；只关心错误文本，stdout 忽略。
    let collect = async {
        let mut stderr = Vec::new();
        while let Some(event) = rx.recv().await {
            if let CommandEvent::Stderr(bytes) = event {
                stderr.extend_from_slice(&bytes);
            }
        }
        stderr
    };

    let stderr = match tokio::time::timeout(PROBE_TIMEOUT, collect).await {
        Ok(bytes) => bytes,
        Err(_) => {
            // 超时后务必杀掉进程，避免残留 yt-dlp 持续占用 Cookies 数据库。
            let _ = child.kill();
            return Err(format!(
                "探测超时（超过 {} 秒，浏览器可能正在运行并锁住 Cookies 数据库）",
                PROBE_TIMEOUT.as_secs()
            ));
        }
    };

    let stderr = String::from_utf8_lossy(&stderr);
    if is_cookie_error_text(&stderr.to_lowercase()) {
        return Err(short_reason(&stderr));
    }

    let content = std::fs::read_to_string(tmp).unwrap_or_default();
    Ok(parse_netscape_stats(&content))
}

/// 校验并统计用户导入的 Netscape 格式 cookies.txt，供设置面板即时反馈。
/// 只做本地读取与格式判断，不修改任何设置（来源保存由前端负责）。
pub fn import_file(path: &str) -> AppResult<CookieFileResult> {
    if !Path::new(path).is_file() {
        return Err("Cookies 文件不存在或不可读".into());
    }
    let content = std::fs::read_to_string(path)
        .map_err(|e| format!("无法读取 Cookies 文件：{}", e))?;
    if !content.lines().any(|line| {
        let line = line.trim_end_matches('\r').trim_start_matches("#HttpOnly_");
        // 至少有一行符合 Netscape 的 7 列制表符结构。
        line.splitn(7, '\t').count() >= 7 && !line.starts_with('#')
    }) {
        return Err("文件格式不正确：需要浏览器导出的 Netscape 格式 cookies.txt".into());
    }
    let stats = parse_netscape_stats(&content);
    Ok(CookieFileResult {
        total: stats.total,
        youtube: stats.youtube,
        logged_in: stats.auth > 0,
    })
}

/// 读取指定浏览器的 Cookies 并返回统计结果（设置面板切换浏览器时调用）。
/// 与旧的「扫描全部浏览器选最优」不同，这里严格只读取用户选中的那一个浏览器。
pub async fn fetch_from_browser(app: &AppHandle, browser: &str) -> AppResult<CookieFetchResult> {
    let label = browsers::detect_browsers()
        .into_iter()
        .find(|b| b.value == browser)
        .map(|b| b.label)
        .unwrap_or_else(|| browser.to_string());

    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let tmp = std::env::temp_dir().join(format!(
        "ducktube-cookie-probe-{}-{}.txt",
        std::process::id(),
        nanos
    ));
    let result: AppResult<CookieFetchResult> = async {
        let stats = probe_browser(app, browser, &tmp).await?;
        Ok(CookieFetchResult {
            browser: browser.to_string(),
            label,
            cookie_count: stats.total,
            youtube_cookie_count: stats.youtube,
            logged_in: stats.auth > 0,
        })
    }
    .await;
    let _ = std::fs::remove_file(&tmp);
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cookie_source_prefers_file_and_ignores_blank_values() {
        let mut settings = AppSettings::default();
        assert_eq!(configured_source(&settings), CookieSource::None);

        settings.cookies_browser = Some("firefox".into());
        assert_eq!(
            configured_source(&settings),
            CookieSource::Browser("firefox")
        );

        // 文件与浏览器同时存在时文件优先，且两端空白被忽略。
        settings.cookies_file = Some("  C:/tmp/cookies.txt  ".into());
        assert_eq!(
            configured_source(&settings),
            CookieSource::File("C:/tmp/cookies.txt")
        );

        // 纯空白的文件值视作未配置，回落到浏览器来源。
        settings.cookies_file = Some("   ".into());
        assert_eq!(
            configured_source(&settings),
            CookieSource::Browser("firefox")
        );
    }

    #[test]
    fn parses_netscape_cookies_and_detects_youtube_login() {
        let content = "\
# Netscape HTTP Cookie File
# 这是注释
.youtube.com\tTRUE\t/\tTRUE\t0\tLOGIN_INFO\tabc
#HttpOnly_.youtube.com\tTRUE\t/\tTRUE\t4102444800\tSID\txyz
.example.com\tFALSE\t/\tFALSE\t4102444800\tfoo\tbar
";
        let stats = parse_netscape_stats(content);
        assert_eq!(stats.total, 3);
        assert_eq!(stats.youtube, 2);
        assert_eq!(stats.auth, 2);
    }

    #[test]
    fn ignores_expired_cookies_and_accounts_for_anonymous_youtube_cookies() {
        let content = "\
.youtube.com\tTRUE\t/\tTRUE\t100\tSID\texpired
.youtube.com\tTRUE\t/\tFALSE\t4102444800\tPREF\tf6=400
";
        let stats = parse_netscape_stats(content);
        assert_eq!(stats.total, 1);
        assert_eq!(stats.youtube, 1);
        assert_eq!(stats.auth, 0);
    }

    #[test]
    fn recognizes_cookie_error_text() {
        assert!(is_cookie_error_text(
            "error: could not find chromium cookies database in \"c:/x\""
        ));
        assert!(is_cookie_error_text(
            "error: failed to decrypt with dpapi. see help"
        ));
        assert!(is_cookie_error_text(
            "error: could not copy chrome cookie database. see https://github.com/yt-dlp/yt-dlp/issues/7271 for more info"
        ));
        assert!(is_cookie_error_text(
            "error: does not look like a netscape format cookies file"
        ));
        assert!(!is_cookie_error_text(
            "error: [generic] 'ducktube-invalid-url' is not a valid url"
        ));
    }

    #[test]
    fn explains_cookie_copy_and_decrypt_failures() {
        let copy = short_reason(
            "ERROR: Could not copy Chrome cookie database. See https://github.com/yt-dlp/yt-dlp/issues/7271 for more info",
        );
        assert!(copy.contains("浏览器正在运行"), "reason={copy}");
        assert!(copy.contains("退出浏览器"), "reason={copy}");

        let decrypt =
            short_reason("ERROR: Failed to decrypt with DPAPI. See https://github.com/yt-dlp/yt-dlp/issues/10927");
        assert!(decrypt.contains("无法解密"), "reason={decrypt}");

        let netscape = short_reason("ERROR: Does not look like a Netscape format cookies file");
        assert!(netscape.contains("Netscape"), "reason={netscape}");
    }
}
