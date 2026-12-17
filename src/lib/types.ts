export interface VideoFormat {
  formatId: string;
  ext: string;
  resolution: string | null;
  fps: number | null;
  vcodec: string;
  acodec: string;
  filesize: number | null;
  filesizeApprox: number | null;
  tbr: number | null;
  height: number | null;
  vbr: number | null;
  abr: number | null;
  protocol: string;
  note: string | null;
}

export interface VideoInfo {
  id: string;
  title: string;
  duration: number | null;
  thumbnail: string | null;
  uploader: string | null;
  webUrl: string;
  formats: VideoFormat[];
}

export type TaskStatus =
  | "queued"
  | "downloading"
  | "completed"
  | "failed"
  | "canceled";

export interface DownloadTask {
  id: string;
  url: string;
  title: string;
  thumbnail: string | null;
  // 视频 ID，取消下载时供后端精确清理该任务的 .part 临时文件
  videoId: string;
  formatSelector: string;
  status: TaskStatus;
  progress: number;
  speed: number | null;
  eta: number | null;
  outputPath: string | null;
  error: string | null;
  createdAt: number;
  finishedAt: number | null;
}

export interface ProgressPayload {
  taskId: string;
  status: TaskStatus;
  progress: number;
  speed: number | null;
  eta: number | null;
  error: string | null;
  outputPath: string | null;
}

export interface BrowserInfo {
  value: string;
  label: string;
  installed: boolean;
  // 当前平台能否用 yt-dlp 直读该浏览器的 Cookie
  supported: boolean;
  // 官方下载页；Safari 为系统内置，值为 null
  downloadUrl: string | null;
}

export type CheckStatus = "ok" | "warn" | "error" | "skip";

export interface CheckResult {
  id: string;
  label: string;
  status: CheckStatus;
  detail: string;
}

export interface DiagnosticsReport {
  checks: CheckResult[];
  overall: CheckStatus;
}

export interface CookieFetchResult {
  browser: string;
  label: string;
  cookieCount: number;
  youtubeCookieCount: number;
  loggedIn: boolean;
}

export interface CookieFileResult {
  total: number;
  youtube: number;
  loggedIn: boolean;
}

export interface AppSettings {
  downloadDir: string;
  cookiesBrowser: string | null;
  cookiesFile: string | null;
  playerClient: string | null;
  concurrentDownloads: number;
  theme: "light" | "dark" | "system";
}
