#[cfg(target_os = "macos")]
use std::path::Path;
#[cfg(target_os = "windows")]
use std::path::PathBuf;

use crate::models::BrowserInfo;

// (yt-dlp 使用的名称, 展示名, macOS 应用包名, Windows 专属安装相对路径, Linux PATH 命令候选)
// Windows 路径相对 LOCALAPPDATA / ProgramFiles / ProgramFiles(x86) 根目录解析。
// 必须按浏览器各自的安装目录检查，不能只按 exe 文件名全盘搜索：
// Chrome 与 Chromium 的进程同名 chrome.exe，混搜会把 Chrome 误判为已安装 Chromium，
// 用户选中后 yt-dlp 读取不存在的 Chromium 数据目录即会报错。
type BrowserDef = (
    &'static str,
    &'static str,
    &'static str,
    &'static [&'static str],
    &'static [&'static str],
);

const BROWSERS: &[BrowserDef] = &[
    (
        "chrome",
        "Google Chrome",
        "Google Chrome",
        &["Google\\Chrome\\Application\\chrome.exe"],
        &["google-chrome", "google-chrome-stable"],
    ),
    (
        "firefox",
        "Firefox",
        "Firefox",
        &["Mozilla Firefox\\firefox.exe"],
        &["firefox"],
    ),
    ("safari", "Safari", "Safari", &[], &[]),
    (
        "edge",
        "Microsoft Edge",
        "Microsoft Edge",
        &["Microsoft\\Edge\\Application\\msedge.exe"],
        &["microsoft-edge", "microsoft-edge-stable"],
    ),
    (
        "brave",
        "Brave",
        "Brave Browser",
        &["BraveSoftware\\Brave-Browser\\Application\\brave.exe"],
        &["brave-browser", "brave"],
    ),
    (
        "chromium",
        "Chromium",
        "Chromium",
        &[
            "Chromium\\Application\\chrome.exe",
            "Chromium\\Application\\chromium.exe",
        ],
        &["chromium", "chromium-browser"],
    ),
    (
        "opera",
        "Opera",
        "Opera",
        &["Programs\\Opera\\opera.exe", "Opera\\opera.exe"],
        &["opera"],
    ),
    (
        "vivaldi",
        "Vivaldi",
        "Vivaldi",
        &["Vivaldi\\Application\\vivaldi.exe"],
        &["vivaldi"],
    ),
];

/// 检测本机已安装的浏览器，供前端下拉选择使用。
/// `installed` 为尽力检测的提示，用户仍可手动选择未检测到的项。
pub fn detect_browsers() -> Vec<BrowserInfo> {
    BROWSERS
        .iter()
        .map(
            |(value, label, macos_app, win_paths, linux_bins)| BrowserInfo {
                value: (*value).to_string(),
                label: (*label).to_string(),
                installed: is_installed(value, macos_app, win_paths, linux_bins),
            },
        )
        .collect()
}

/// 按 yt-dlp 的浏览器名查询是否已安装；未知名称返回 None。
pub fn is_installed_by_value(value: &str) -> Option<bool> {
    BROWSERS
        .iter()
        .find(|(v, ..)| *v == value)
        .map(|(v, _, macos_app, win_paths, linux_bins)| {
            is_installed(v, macos_app, win_paths, linux_bins)
        })
}

/// 返回浏览器展示名；未知名称回退为“所选浏览器”，供错误提示拼接。
pub fn display_name(value: &str) -> String {
    BROWSERS
        .iter()
        .find(|(v, ..)| *v == value)
        .map(|(_, label, ..)| (*label).to_string())
        .unwrap_or_else(|| "所选浏览器".to_string())
}

#[allow(unused_variables)]
fn is_installed(value: &str, macos_app: &str, win_paths: &[&str], linux_bins: &[&str]) -> bool {
    #[cfg(target_os = "macos")]
    {
        if macos_app.is_empty() {
            return false;
        }
        let paths = [
            format!("/Applications/{}.app", macos_app),
            format!("/Applications/Utilities/{}.app", macos_app),
        ];
        if let Ok(home) = std::env::var("HOME") {
            let user_app = format!("{}/Applications/{}.app", home, macos_app);
            return paths.iter().any(|p| Path::new(p).exists()) || Path::new(&user_app).exists();
        }
        return paths.iter().any(|p| Path::new(p).exists());
    }

    #[cfg(target_os = "windows")]
    {
        if win_paths.is_empty() {
            return false;
        }
        // 只拼接各浏览器专属安装路径，逐根检查 exe 是否存在。
        let roots = ["LOCALAPPDATA", "ProgramFiles", "ProgramFiles(x86)"].map(|var| {
            std::env::var(var)
                .ok()
                .filter(|v| !v.trim().is_empty())
                .map(PathBuf::from)
        });
        roots
            .iter()
            .flatten()
            .any(|root| win_paths.iter().any(|rel| root.join(rel).is_file()))
    }

    #[cfg(target_os = "linux")]
    {
        linux_bins.iter().any(|bin| {
            std::process::Command::new("sh")
                .arg("-c")
                .arg(format!("command -v {}", bin))
                .output()
                .map(|o| o.status.success())
                .unwrap_or(false)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chrome_and_chromium_have_separate_windows_paths() {
        let chrome = BROWSERS.iter().find(|(v, ..)| *v == "chrome").unwrap();
        let chromium = BROWSERS.iter().find(|(v, ..)| *v == "chromium").unwrap();
        // Chromium 的候选路径不得包含 Chrome 安装目录，避免把 Chrome 误判为 Chromium。
        assert!(chromium.3.iter().all(|p| p.starts_with("Chromium\\")));
        assert!(chrome.3.iter().all(|p| p.starts_with("Google\\Chrome\\")));
    }

    #[test]
    fn display_name_maps_known_and_unknown_values() {
        assert_eq!(display_name("chromium"), "Chromium");
        assert_eq!(display_name("chrome"), "Google Chrome");
        assert_eq!(display_name("unknown"), "所选浏览器");
    }
}
