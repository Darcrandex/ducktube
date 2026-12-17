use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoFormat {
    pub format_id: String,
    pub ext: String,
    pub resolution: Option<String>,
    pub fps: Option<f64>,
    pub vcodec: String,
    pub acodec: String,
    pub filesize: Option<u64>,
    pub filesize_approx: Option<u64>,
    pub tbr: Option<f64>,
    pub height: Option<u64>,
    pub vbr: Option<f64>,
    pub abr: Option<f64>,
    pub protocol: String,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoInfo {
    pub id: String,
    pub title: String,
    pub duration: Option<f64>,
    pub thumbnail: Option<String>,
    pub uploader: Option<String>,
    pub web_url: String,
    pub formats: Vec<VideoFormat>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum TaskStatus {
    Queued,
    Downloading,
    Completed,
    Failed,
    Canceled,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProgressPayload {
    pub task_id: String,
    pub status: TaskStatus,
    pub progress: f64,
    pub speed: Option<f64>,
    pub eta: Option<f64>,
    pub error: Option<String>,
    pub output_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub download_dir: String,
    pub cookies_browser: Option<String>,
    // 手动导入的 Netscape 格式 cookies.txt；非空时优先于 --cookies-from-browser。
    #[serde(default)]
    pub cookies_file: Option<String>,
    pub player_client: Option<String>,
    pub concurrent_downloads: u32,
    pub theme: String,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            download_dir: String::new(),
            cookies_browser: None,
            cookies_file: None,
            player_client: None,
            concurrent_downloads: 2,
            theme: "system".into(),
        }
    }
}

// 供前端"浏览器下拉选择"展示：value 传给 yt-dlp 的 --cookies-from-browser。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserInfo {
    pub value: String,
    pub label: String,
    pub installed: bool,
    // 当前平台能否用 yt-dlp 直读该浏览器的 Cookies（如 Windows 上 Chromium 系受 ABE 加密阻挡）。
    pub supported: bool,
    // 官方下载页；Safari 为系统内置，返回 None。
    pub download_url: Option<String>,
}

// 一键环境检测：单项结果的状态。
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum CheckStatus {
    Ok,
    Warn,
    Error,
    Skip,
}

// 一键环境检测：单个检查项。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckResult {
    pub id: String,
    pub label: String,
    pub status: CheckStatus,
    pub detail: String,
}

// 一键环境检测：完整报告。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticsReport {
    pub checks: Vec<CheckResult>,
    // 汇总状态：仅阻断项（网络连通性 / 下载目录）error 才为 error，
    // 否则有 warn 为 warn，全 ok（skip 不参与）为 ok。Cookies 可选增强项异常只报 warn。
    pub overall: CheckStatus,
}

// 读取浏览器 Cookies：选中的浏览器及统计结果。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CookieFetchResult {
    pub browser: String,
    pub label: String,
    pub cookie_count: usize,
    pub youtube_cookie_count: usize,
    pub logged_in: bool,
}

// 导入 cookies.txt：校验并统计文件内容。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CookieFileResult {
    pub total: usize,
    pub youtube: usize,
    pub logged_in: bool,
}

// 该结构是前端 invoke 传参的反序列化契约，部分字段供 UI 展示，Rust 侧暂不读取。
#[allow(dead_code)]
#[derive(Debug, Clone)]
pub struct DownloadRequest {
    pub task_id: String,
    pub url: String,
    pub title: String,
    pub format_selector: String,
    pub thumbnail: Option<String>,
    // 视频 ID：yt-dlp 输出模板含 [id]，取消时据此精确匹配该任务的 .part 临时文件。
    pub video_id: String,
}
