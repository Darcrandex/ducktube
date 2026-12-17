import { useEffect, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Cookie,
  FileText,
  FolderOpen,
  Gauge,
  Globe,
  Loader2,
  MinusCircle,
  Settings as SettingsIcon,
  SlidersHorizontal,
  X,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ipc } from "@/lib/ipc";
import { cn } from "@/lib/utils";
import type {
  BrowserInfo,
  CheckStatus,
  CookieFetchResult,
  DiagnosticsReport,
} from "@/lib/types";
import { useSettingsStore } from "@/stores/settingsStore";

type SaveState = { status: "idle" | "saving" | "saved" | "error"; message?: string };

const statusMeta: Record<CheckStatus, { label: string; icon: typeof CheckCircle2; className: string }> = {
  ok: { label: "正常", icon: CheckCircle2, className: "text-green-600 dark:text-green-400" },
  warn: { label: "警告", icon: AlertTriangle, className: "text-amber-600 dark:text-amber-400" },
  error: { label: "异常", icon: XCircle, className: "text-destructive" },
  skip: { label: "跳过", icon: MinusCircle, className: "text-muted-foreground" },
};

const overallLabel: Record<CheckStatus, string> = {
  ok: "全部通过，当前环境可以正常下载视频",
  warn: "核心下载可用，部分增强项缺失",
  error: "存在阻断项，当前环境暂时无法正常下载",
  skip: "无可检测项",
};

export function SettingsPanel() {
  const [open, setOpen] = useState(false);
  const [browsers, setBrowsers] = useState<BrowserInfo[]>([]);
  const [saveState, setSaveState] = useState<SaveState>({ status: "idle" });
  const [report, setReport] = useState<DiagnosticsReport | null>(null);
  const [checking, setChecking] = useState(false);
  const [diagError, setDiagError] = useState<string | null>(null);
  const [fetchingCookies, setFetchingCookies] = useState(false);
  const [cookieResult, setCookieResult] = useState<CookieFetchResult | null>(null);
  const [cookieError, setCookieError] = useState<string | null>(null);
  const [pickingCookies, setPickingCookies] = useState(false);
  const [cookieFileError, setCookieFileError] = useState<string | null>(null);
  const [pickingDir, setPickingDir] = useState(false);
  const [dirError, setDirError] = useState<string | null>(null);
  const settings = useSettingsStore((s) => s.settings);
  const loaded = useSettingsStore((s) => s.loaded);
  const setSettings = useSettingsStore((s) => s.setSettings);
  const patch = useSettingsStore((s) => s.patch);

  // 任何字段变更都清除上次的保存反馈，避免显示过期结果。
  const edit = (partial: Parameters<typeof patch>[0]) => {
    patch(partial);
    setSaveState((prev) => (prev.status === "idle" ? prev : { status: "idle" }));
  };

  const openDrawer = () => {
    setSaveState({ status: "idle" });
    setDirError(null);
    setReport(null);
    setDiagError(null);
    setCookieResult(null);
    setCookieError(null);
    setCookieFileError(null);
    setOpen(true);
  };

  useEffect(() => {
    if (loaded) return;
    ipc.getSettings().then(setSettings).catch(() => useSettingsStore.getState().markLoaded());
  }, [loaded, setSettings]);

  useEffect(() => {
    if (!open) return;
    ipc.listBrowsers().then(setBrowsers).catch(() => setBrowsers([]));
  }, [open]);

  const save = async () => {
    setSaveState({ status: "saving" });
    try {
      await ipc.saveSettings(settings);
      setSaveState({ status: "saved" });
    } catch (e) {
      setSaveState({ status: "error", message: String(e) });
    }
  };

  const pickDownloadDir = async () => {
    setPickingDir(true);
    setDirError(null);
    try {
      const selected = await openDialog({
        directory: true,
        multiple: false,
        title: "选择下载文件夹",
        defaultPath: settings.downloadDir || undefined,
      });
      if (typeof selected === "string" && selected.trim()) {
        edit({ downloadDir: selected });
      }
    } catch (e) {
      setDirError(`选择失败：${String(e)}`);
    } finally {
      setPickingDir(false);
    }
  };

  // 用当前（含未保存）设置执行完整环境测试，包括真实试下载与合并。
  const runCheck = async () => {
    setChecking(true);
    setDiagError(null);
    setReport(null);
    try {
      setReport(await ipc.runDiagnostics(settings));
    } catch (e) {
      setDiagError(String(e));
    } finally {
      setChecking(false);
    }
  };

  // 自动扫描本机浏览器中的 YouTube Cookies，并立即选为当前来源（后端已持久化）。
  const autoFetchCookies = async () => {
    setFetchingCookies(true);
    setCookieResult(null);
    setCookieError(null);
    try {
      const result = await ipc.fetchCookies();
      patch({ cookiesBrowser: result.browser, cookiesFile: null });
      setCookieResult(result);
    } catch (e) {
      setCookieError(String(e));
    } finally {
      setFetchingCookies(false);
    }
  };

  // 选择手动导出的 Netscape 格式 cookies.txt；文件优先于浏览器读取。
  const pickCookiesFile = async () => {
    setPickingCookies(true);
    setCookieFileError(null);
    try {
      const selected = await openDialog({
        multiple: false,
        title: "选择 cookies.txt",
        filters: [{ name: "Cookies 文件", extensions: ["txt"] }],
      });
      if (typeof selected === "string" && selected.trim()) {
        setCookieResult(null);
        setCookieError(null);
        edit({ cookiesFile: selected, cookiesBrowser: null });
      }
    } catch (e) {
      setCookieFileError(`选择失败：${String(e)}`);
    } finally {
      setPickingCookies(false);
    }
  };

  const installedCount = browsers.filter((b) => b.installed).length;
  const overallMeta = report ? statusMeta[report.overall] : null;
  const OverallIcon = overallMeta?.icon;

  return (
    <>
      <Button variant="ghost" size="icon" title="设置" onClick={openDrawer}>
        <SettingsIcon className="h-4 w-4" />
      </Button>

      {/* 遮罩：始终渲染，用透明度 + 指针事件控制，保证开合动画连贯 */}
      <div
        className={cn(
          "fixed inset-0 z-40 bg-black/50 transition-opacity duration-300",
          open ? "opacity-100" : "pointer-events-none opacity-0",
        )}
        onClick={() => setOpen(false)}
      />

      {/* 右侧抽屉 */}
      <aside
        className={cn(
          "fixed right-0 top-0 z-50 flex h-full w-full max-w-lg flex-col border-l bg-card shadow-2xl",
          "transition-transform duration-300 ease-out",
          open ? "translate-x-0" : "translate-x-full",
        )}
      >
        <div className="flex items-center justify-between border-b px-5 py-4">
          <div>
            <h2 className="flex items-center gap-2 text-base font-medium">
              <SettingsIcon className="h-4 w-4" />
              设置
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              测试下载环境、获取浏览器 Cookies 与调整下载偏好
            </p>
          </div>
          <Button variant="ghost" size="icon" title="关闭" onClick={() => setOpen(false)}>
            <X className="h-4 w-4" />
          </Button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5">
          {/* 下载环境测试 */}
          <section className="overflow-hidden rounded-xl border bg-card">
            <div className="flex items-start justify-between gap-3 border-b bg-muted/30 px-4 py-3">
              <div className="min-w-0">
                <p className="flex items-center gap-2 text-sm font-medium">
                  <Activity className="h-4 w-4 text-primary" />
                  下载环境测试
                </p>
                <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                  按当前设置真实下载并合并一段测试短片，验证引擎、网络、代理、Cookies、ffmpeg 与目录权限。
                </p>
              </div>
              <Button size="sm" onClick={runCheck} disabled={checking} className="shrink-0">
                {checking ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Activity className="h-3.5 w-3.5" />
                )}
                {checking ? "测试中…" : "开始测试"}
              </Button>
            </div>

            {diagError && (
              <div className="px-4 py-3 text-xs text-destructive">测试执行失败：{diagError}</div>
            )}

            {!report && !diagError && (
              <p className="px-4 py-3 text-[11px] text-muted-foreground">
                {checking
                  ? "正在逐项检测并试下载，请稍候…"
                  : "尚未测试。点击「开始测试」检查当前环境能否正确下载视频。"}
              </p>
            )}

            {report && overallMeta && OverallIcon && (
              <>
                <div className="flex items-start gap-2 border-b bg-muted/20 px-4 py-2.5">
                  <OverallIcon className={cn("mt-0.5 h-4 w-4 shrink-0", overallMeta.className)} />
                  <span className={cn("text-xs font-medium leading-relaxed", overallMeta.className)}>
                    {overallLabel[report.overall]}
                  </span>
                </div>
                <ul className="divide-y">
                  {report.checks.map((c) => {
                    const meta = statusMeta[c.status];
                    const Icon = meta.icon;
                    return (
                      <li key={c.id} className="flex gap-2.5 px-4 py-2.5">
                        <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", meta.className)} />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs font-medium">{c.label}</p>
                            <span className={cn("shrink-0 text-[11px]", meta.className)}>
                              {meta.label}
                            </span>
                          </div>
                          <p className="mt-0.5 break-words text-[11px] leading-relaxed text-muted-foreground">
                            {c.detail}
                          </p>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </section>

          {/* 浏览器 Cookies */}
          <section className="overflow-hidden rounded-xl border bg-card">
            <div className="flex items-start justify-between gap-3 border-b bg-muted/30 px-4 py-3">
              <div className="min-w-0">
                <p className="flex items-center gap-2 text-sm font-medium">
                  <Cookie className="h-4 w-4 text-primary" />
                  浏览器 Cookies
                </p>
                <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                  用于会员、年龄限制或人机验证场景。先在浏览器登录 YouTube，再点「一键获取」；Windows 上可直接导入导出的 cookies.txt。
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={autoFetchCookies}
                disabled={fetchingCookies}
                className="shrink-0"
              >
                {fetchingCookies ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Cookie className="h-3.5 w-3.5" />
                )}
                {fetchingCookies ? "扫描中…" : "一键获取"}
              </Button>
            </div>

            <div className="space-y-3 px-4 py-3">
              {cookieError && (
                <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-[11px] leading-relaxed text-destructive">
                  {cookieError}
                </div>
              )}
              {cookieResult && (
                <div className="rounded-md border border-green-600/40 bg-green-600/10 px-3 py-2 text-[11px] leading-relaxed text-green-700 dark:text-green-400">
                  已获取 {cookieResult.label} Cookies：共 {cookieResult.cookieCount} 条，其中 YouTube{" "}
                  {cookieResult.youtubeCookieCount} 条
                  {cookieResult.loggedIn
                    ? "，已检测到登录态并自动选用。"
                    : "（未检测到登录态，仅适合公开内容），已自动选用。"}
                </div>
              )}

              <label className="block">
                <span className="mb-1 block text-xs text-muted-foreground">当前读取来源</span>
                <select
                  className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  value={settings.cookiesBrowser ?? ""}
                  onChange={(e) => {
                    setCookieResult(null);
                    setCookieError(null);
                    edit({ cookiesBrowser: e.target.value || null, cookiesFile: null });
                  }}
                >
                  <option value="">
                    {settings.cookiesFile
                      ? "不使用浏览器 Cookies（当前使用 Cookies 文件）"
                      : "不使用 Cookies"}
                  </option>
                  {browsers.map((b) => (
                    <option key={b.value} value={b.value}>
                      {b.label}
                      {b.installed ? " · 已安装" : " · 未检测到"}
                    </option>
                  ))}
                </select>
                <span className="mt-1 block text-[11px] leading-relaxed text-muted-foreground">
                  「一键获取」会自动扫描已安装的浏览器并优先选用已登录 YouTube 的那个。
                  {browsers.length > 0 && ` 当前检测到 ${installedCount} 个已安装浏览器。`}
                </span>
              </label>

              <div className="block rounded-md border border-dashed px-3 py-2.5">
                <span className="mb-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                  <FileText className="h-3.5 w-3.5" />
                  Cookies 文件（cookies.txt）
                </span>
                <div className="flex gap-2">
                  <Input
                    readOnly
                    value={settings.cookiesFile || "未选择（可选，选择后优先于浏览器读取）"}
                    title={settings.cookiesFile ?? undefined}
                    className="min-w-0 flex-1"
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={pickCookiesFile}
                    disabled={pickingCookies}
                    className="shrink-0"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    {pickingCookies ? "选择中" : "选择文件"}
                  </Button>
                  {settings.cookiesFile && (
                    <Button
                      variant="ghost"
                      size="sm"
                      title="清除 Cookies 文件"
                      onClick={() => edit({ cookiesFile: null })}
                      className="shrink-0 px-2"
                    >
                      <X className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>
                {cookieFileError ? (
                  <span className="mt-1 block text-[11px] text-destructive">{cookieFileError}</span>
                ) : (
                  <span className="mt-1 block text-[11px] leading-relaxed text-muted-foreground">
                    Windows 上 Chrome / Edge 新版 Cookie 受系统加密保护，无法自动读取：可用浏览器扩展（如 Get cookies.txt
                    LOCALLY）导出 Netscape 格式的 cookies.txt 后在此选择，或改用 Firefox 登录 YouTube 后点「一键获取」。选择文件后优先使用该文件。
                  </span>
                )}
              </div>
            </div>
          </section>

          {/* 下载与网络 */}
          <section className="space-y-4 rounded-xl border bg-card px-4 py-4">
            <p className="flex items-center gap-2 text-sm font-medium">
              <SlidersHorizontal className="h-4 w-4 text-primary" />
              下载与网络
            </p>

            <div className="block">
              <span className="mb-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                <FolderOpen className="h-3.5 w-3.5" />
                下载文件夹
              </span>
              <div className="flex gap-2">
                <Input
                  readOnly
                  value={settings.downloadDir || "未选择（使用系统默认下载目录）"}
                  className="min-w-0 flex-1"
                />
                <Button
                  variant="outline"
                  size="sm"
                  onClick={pickDownloadDir}
                  disabled={pickingDir}
                  className="shrink-0"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  {pickingDir ? "选择中" : "选择"}
                </Button>
                {settings.downloadDir && (
                  <Button
                    variant="ghost"
                    size="sm"
                    title="恢复默认下载目录"
                    onClick={() => edit({ downloadDir: "" })}
                    className="shrink-0 px-2"
                  >
                    <X className="h-3.5 w-3.5" />
                  </Button>
                )}
              </div>
              {dirError ? (
                <span className="mt-1 block text-[11px] text-destructive">{dirError}</span>
              ) : (
                <span className="mt-1 block text-[11px] text-muted-foreground">
                  留空则使用系统默认下载目录。
                </span>
              )}
            </div>

            <label className="block">
              <span className="mb-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                <Globe className="h-3.5 w-3.5" />
                代理
              </span>
              <Input
                value={settings.proxy ?? ""}
                onChange={(e) => edit({ proxy: e.target.value || null })}
                placeholder="http://127.0.0.1:7890"
              />
              <span className="mt-1 block text-[11px] text-muted-foreground">
                支持 HTTP 代理，例如 http://127.0.0.1:7890；不填则直连。
              </span>
            </label>

            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="mb-1 block text-xs text-muted-foreground">Player client</span>
                <Input
                  value={settings.playerClient ?? ""}
                  onChange={(e) => edit({ playerClient: e.target.value || null })}
                  placeholder="tv,mweb"
                />
              </label>
              <label className="block">
                <span className="mb-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Gauge className="h-3.5 w-3.5" />
                  并发下载数
                </span>
                <Input
                  type="number"
                  min={1}
                  max={8}
                  value={settings.concurrentDownloads}
                  onChange={(e) => edit({ concurrentDownloads: Number(e.target.value) })}
                />
              </label>
            </div>
            <p className="-mt-2 text-[11px] leading-relaxed text-muted-foreground">
              Player client 用于反爬 / 403 排障（如 tv,mweb），一般留空即可。
            </p>
          </section>

          {saveState.status === "saved" && (
            <div className="rounded-md border border-green-600/40 bg-green-600/10 px-3 py-2 text-xs text-green-600 dark:text-green-400">
              设置已保存
            </div>
          )}
          {saveState.status === "error" && (
            <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              保存失败：{saveState.message}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 border-t px-5 py-4">
          <span className="text-[11px] text-muted-foreground">修改后点击保存生效</span>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={() => setOpen(false)}>
              取消
            </Button>
            <Button onClick={save} disabled={saveState.status === "saving"}>
              {saveState.status === "saving" ? "保存中..." : "保存"}
            </Button>
          </div>
        </div>
      </aside>
    </>
  );
}
