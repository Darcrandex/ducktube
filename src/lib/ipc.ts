import { invoke } from "@tauri-apps/api/core";
import type {
  AppSettings,
  BrowserInfo,
  CookieFetchResult,
  CookieFileResult,
  DiagnosticsReport,
  ProgressPayload,
  VideoInfo,
} from "./types";

export const ipc = {
  parseUrl: (url: string) => invoke<VideoInfo>("parse_url", { url }),

  startDownload: (
    taskId: string,
    url: string,
    title: string,
    formatSelector: string,
    thumbnail: string | null,
    videoId: string,
  ) =>
    invoke<string>("start_download", { taskId, url, title, formatSelector, thumbnail, videoId }),

  cancelDownload: (taskId: string) => invoke<void>("cancel_download", { taskId }),

  retryDownload: (
    taskId: string,
    url: string,
    title: string,
    formatSelector: string,
    thumbnail: string | null,
    videoId: string,
  ) =>
    invoke<string>("retry_download", { taskId, url, title, formatSelector, thumbnail, videoId }),

  getSettings: () => invoke<AppSettings>("get_settings"),

  saveSettings: (settings: AppSettings) => invoke<void>("save_settings", { settings }),

  listBrowsers: () => invoke<BrowserInfo[]>("list_browsers"),

  runDiagnostics: (settings: AppSettings) => invoke<DiagnosticsReport>("run_diagnostics", { settings }),

  fetchBrowserCookies: (browser: string) =>
    invoke<CookieFetchResult>("fetch_browser_cookies", { browser }),

  importCookiesFile: (path: string) =>
    invoke<CookieFileResult>("import_cookies_file", { path }),

  openPath: (path: string) => invoke<void>("open_path", { path }),

  openUrl: (url: string) => invoke<void>("open_url", { url }),
} as const;

export const EVENTS = {
  progress: "download://progress",
  finished: "download://finished",
  diagCheckStart: "diagnostics://check-start",
  diagCheckDone: "diagnostics://check-done",
} as const;

export type { ProgressPayload };
