import { invoke } from "@tauri-apps/api/core";
import type {
  AppSettings,
  BrowserInfo,
  CookieFetchResult,
  DiagnosticsReport,
  ProgressPayload,
  VideoInfo,
} from "./types";

export const ipc = {
  parseUrl: (url: string) => invoke<VideoInfo>("parse_url", { url }),

  startDownload: (taskId: string, url: string, title: string, formatSelector: string, thumbnail: string | null) =>
    invoke<string>("start_download", { taskId, url, title, formatSelector, thumbnail }),

  cancelDownload: (taskId: string) => invoke<void>("cancel_download", { taskId }),

  retryDownload: (taskId: string, url: string, title: string, formatSelector: string, thumbnail: string | null) =>
    invoke<string>("retry_download", { taskId, url, title, formatSelector, thumbnail }),

  getSettings: () => invoke<AppSettings>("get_settings"),

  saveSettings: (settings: AppSettings) => invoke<void>("save_settings", { settings }),

  listBrowsers: () => invoke<BrowserInfo[]>("list_browsers"),

  runDiagnostics: (settings: AppSettings) => invoke<DiagnosticsReport>("run_diagnostics", { settings }),

  fetchCookies: () => invoke<CookieFetchResult>("fetch_cookies"),

  openPath: (path: string) => invoke<void>("open_path", { path }),
} as const;

export const EVENTS = {
  progress: "download://progress",
  finished: "download://finished",
} as const;

export type { ProgressPayload };
