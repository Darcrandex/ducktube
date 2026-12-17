use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use tauri::AppHandle;
use tauri_plugin_shell::ShellExt;

use crate::browsers;
use crate::error::AppResult;
use crate::models::{BrowserInfo, CookieFetchResult};

// 用无效 URL 让 yt-dlp 只完成初始化（含读取浏览器 Cookies）后退出，不产生网络请求。
const PROBE_URL: &str = "foutube-invalid-url";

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

// 扫描顺序：优先常见且 Cookies 可读性好的浏览器，Safari 放最后（通常需要额外权限）。
// Windows 上 Chromium 系浏览器（Chrome / Edge 等）新版 Cookie 受 App-Bound 加密保护，
// yt-dlp 无法自动解密，因此把 Firefox 提到最前（其 Cookie 存储在本地可读）。
#[cfg(target_os = "windows")]
const BROWSER_PRIORITY: &[&str] = &[
    "firefox", "chrome", "edge", "brave", "chromium", "vivaldi", "opera", "safari",
];
#[cfg(not(target_os = "windows"))]
const BROWSER_PRIORITY: &[&str] = &[
    "chrome", "edge", "firefox", "brave", "chromium", "vivaldi", "opera", "safari",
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

/// 把 yt-dlp 的原始报错压缩成简短原因，用于「一键获取」失败时的逐项说明与环境检测。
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
pub fn cookie_guidance() -> &'static str {
    if cfg!(target_os = "windows") {
        "Windows 上 Chrome / Edge 新版 Cookie 受系统加密保护，yt-dlp 无法自动解密：推荐改用 Firefox 登录 YouTube 后重试，或在设置中选择「Cookies 文件」导入浏览器导出的 cookies.txt。"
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

/// 已安装的浏览器排前面，再按 BROWSER_PRIORITY 排序。
fn ordered_browsers() -> Vec<BrowserInfo> {
    let mut all = browsers::detect_browsers();
    let rank = |value: &str| {
        BROWSER_PRIORITY
            .iter()
            .position(|v| *v == value)
            .unwrap_or(usize::MAX)
    };
    all.sort_by_key(|b| (!b.installed, rank(&b.value)));
    all
}

/// 让 yt-dlp 读取指定浏览器的 Cookies 并回写到临时文件，再统计其中 YouTube / 登录态数量。
async fn probe_browser(app: &AppHandle, browser: &str, tmp: &Path) -> Result<CookieStats, String> {
    // --cookies 既作为输出文件也会被读取，需先写入合法的 Netscape 文件头。
    std::fs::write(tmp, "# Netscape HTTP Cookie File\n")
        .map_err(|e| format!("无法创建临时文件：{}", e))?;

    let cmd = app
        .shell()
        .sidecar("yt-dlp")
        .map_err(|e| format!("无法启动 yt-dlp：{}", e))?;
    let tmp_str = tmp.to_string_lossy().to_string();
    let out = cmd
        .args([
            "--cookies-from-browser",
            browser,
            "--cookies",
            tmp_str.as_str(),
            "--simulate",
            "--skip-download",
            "--no-warnings",
            "--socket-timeout",
            "10",
            PROBE_URL,
        ])
        .output()
        .await
        .map_err(|e| format!("运行 yt-dlp 失败：{}", e))?;

    let stderr = String::from_utf8_lossy(&out.stderr);
    if is_cookie_error_text(&stderr.to_lowercase()) {
        return Err(short_reason(&stderr));
    }

    let content = std::fs::read_to_string(tmp).unwrap_or_default();
    Ok(parse_netscape_stats(&content))
}

/// 扫描本机浏览器，选中第一个带 YouTube 登录态的浏览器；若都没有登录态，
/// 则退而选用第一个能读到 YouTube Cookies 的浏览器。
pub async fn auto_fetch_cookies(app: &AppHandle) -> AppResult<CookieFetchResult> {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let tmp = std::env::temp_dir().join(format!(
        "foutube-cookie-probe-{}-{}.txt",
        std::process::id(),
        nanos
    ));
    let result = scan_browsers(app, &tmp).await;
    let _ = std::fs::remove_file(&tmp);
    result
}

async fn scan_browsers(app: &AppHandle, tmp: &Path) -> AppResult<CookieFetchResult> {
    let mut notes: Vec<String> = Vec::new();
    let mut fallback: Option<(BrowserInfo, CookieStats)> = None;

    for b in ordered_browsers() {
        match probe_browser(app, &b.value, tmp).await {
            Ok(stats) => {
                if stats.youtube == 0 {
                    if b.installed {
                        notes.push(if stats.total == 0 {
                            format!(
                                "{}：未读取到任何 Cookies（浏览器可能从未启动，或 Cookies 受系统加密保护无法读取）",
                                b.label
                            )
                        } else {
                            format!(
                                "{}：未发现 YouTube Cookies（未登录 YouTube）",
                                b.label
                            )
                        });
                    }
                    continue;
                }
                let result = CookieFetchResult {
                    browser: b.value.clone(),
                    label: b.label.clone(),
                    cookie_count: stats.total,
                    youtube_cookie_count: stats.youtube,
                    logged_in: stats.auth > 0,
                };
                if result.logged_in {
                    return Ok(result);
                }
                if fallback.is_none() {
                    fallback = Some((b, stats));
                }
            }
            Err(reason) => {
                // 已安装的浏览器一定记录原因；未检测到的浏览器只记录数据库占用 / 解密等
                // 实质错误，避免对未安装项刷“未找到数据库”的噪音。
                if b.installed || !reason.contains("未找到 Cookies 数据库") {
                    notes.push(format!("{}：{}", b.label, reason));
                }
            }
        }
    }

    if let Some((b, stats)) = fallback {
        return Ok(CookieFetchResult {
            browser: b.value,
            label: b.label,
            cookie_count: stats.total,
            youtube_cookie_count: stats.youtube,
            logged_in: false,
        });
    }

    Err(format!(
        "未能自动获取 Cookies：请先在 Chrome / Edge / Firefox 等浏览器中登录 YouTube 并访问一次，然后重试。{} 已尝试：{}。",
        cookie_guidance(),
        notes.join("；")
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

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
            "error: [generic] 'foutube-invalid-url' is not a valid url"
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
