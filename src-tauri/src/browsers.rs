use std::path::Path;

use crate::models::BrowserInfo;

// (yt-dlp 使用的名称, 展示名, macOS 应用包名, Windows 可执行文件名候选, Linux PATH 命令候选)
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
        &["chrome.exe"],
        &["google-chrome", "google-chrome-stable"],
    ),
    (
        "firefox",
        "Firefox",
        "Firefox",
        &["firefox.exe"],
        &["firefox"],
    ),
    ("safari", "Safari", "Safari", &[], &[]),
    (
        "edge",
        "Microsoft Edge",
        "Microsoft Edge",
        &["msedge.exe"],
        &["microsoft-edge", "microsoft-edge-stable"],
    ),
    (
        "brave",
        "Brave",
        "Brave Browser",
        &["brave.exe"],
        &["brave-browser", "brave"],
    ),
    (
        "chromium",
        "Chromium",
        "Chromium",
        &["chromium.exe", "chrome.exe"],
        &["chromium", "chromium-browser"],
    ),
    ("opera", "Opera", "Opera", &["opera.exe"], &["opera"]),
    (
        "vivaldi",
        "Vivaldi",
        "Vivaldi",
        &["vivaldi.exe"],
        &["vivaldi"],
    ),
];

/// 检测本机已安装的浏览器，供前端下拉选择使用。
/// `installed` 为尽力检测的提示，用户仍可手动选择未检测到的项。
pub fn detect_browsers() -> Vec<BrowserInfo> {
    BROWSERS
        .iter()
        .map(
            |(value, label, macos_app, win_bins, linux_bins)| BrowserInfo {
                value: (*value).to_string(),
                label: (*label).to_string(),
                installed: is_installed(macos_app, win_bins, linux_bins),
            },
        )
        .collect()
}

/// 按 yt-dlp 的浏览器名查询是否已安装；未知名称返回 None。
pub fn is_installed_by_value(value: &str) -> Option<bool> {
    BROWSERS.iter().find(|(v, _, _, _, _)| *v == value).map(
        |(_, _, macos_app, win_bins, linux_bins)| is_installed(macos_app, win_bins, linux_bins),
    )
}

#[allow(unused_variables)]
fn is_installed(macos_app: &str, win_bins: &[&str], linux_bins: &[&str]) -> bool {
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
        let roots = [
            std::env::var("ProgramFiles").unwrap_or_default(),
            std::env::var("ProgramFiles(x86)").unwrap_or_default(),
            std::env::var("LOCALAPPDATA").unwrap_or_default(),
        ];
        for root in roots.iter().filter(|r| !r.is_empty()) {
            for bin in win_bins {
                // 常见结构：<root>\<厂商>\<应用>\Application\<exe> 及 <root>\<应用>\<exe>
                if find_exe(Path::new(root), bin, 0) {
                    return true;
                }
            }
        }
        false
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

#[cfg(target_os = "windows")]
fn find_exe(root: &Path, bin: &str, depth: usize) -> bool {
    if depth > 3 {
        return false;
    }
    let direct = root.join(bin);
    if direct.exists() {
        return true;
    }
    if let Ok(entries) = std::fs::read_dir(root) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() && entry.file_name().to_string_lossy() != "WindowsApps" {
                if find_exe(&path, bin, depth + 1) {
                    return true;
                }
            }
        }
    }
    false
}
