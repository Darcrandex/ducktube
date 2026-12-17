import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Cookie,
  FileText,
  FolderOpen,
  Gauge,
  Loader2,
  MinusCircle,
  Settings as SettingsIcon,
  SlidersHorizontal,
  Upload,
  X,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EVENTS, ipc } from "@/lib/ipc";
import { cn } from "@/lib/utils";
import type {
  BrowserInfo,
  CheckResult,
  CheckStatus,
  CookieFetchResult,
  CookieFileResult,
} from "@/lib/types";
import { useSettingsStore } from "@/stores/settingsStore";

// 检测项在界面上除后端状态外，还有「等待检测 / 检测中」两种前端状态。
type DiagUiStatus = CheckStatus | "pending" | "checking";
type DiagRow = { status: DiagUiStatus; detail: string };

// Cookie 来源的两个 tab：从浏览器读取 / 导入 cookies.txt 文件。
type CookieTab = "browser" | "file";
const COOKIE_TABS: { id: CookieTab; label: string }[] = [
  { id: "browser", label: "从浏览器获取" },
  { id: "file", label: "导入 Cookie 文件" },
];

// Get cookies.txt LOCALLY 官方商店链接（作者 kairi003，开源、不外传数据）。
// Edge 商店无作者官方版本，故只列 Chrome / Firefox。
const COOKIE_EXT_URLS = {
  chrome:
    "https://chromewebstore.google.com/detail/get-cookiestxt-locally/cclelndahbckbenkjhflpdbgdldlbecc",
  firefox: "https://addons.mozilla.org/firefox/addon/get-cookies-txt-locally/",
} as const;

const statusMeta: Record<DiagUiStatus, { label: string; icon: typeof CheckCircle2; className: string }> = {
  ok: { label: "正常", icon: CheckCircle2, className: "text-green-600 dark:text-green-400" },
  warn: { label: "警告", icon: AlertTriangle, className: "text-amber-600 dark:text-amber-400" },
  error: { label: "异常", icon: XCircle, className: "text-destructive" },
  skip: { label: "跳过", icon: MinusCircle, className: "text-muted-foreground" },
  pending: { label: "待检测", icon: MinusCircle, className: "text-muted-foreground/70" },
  checking: { label: "检测中", icon: Loader2, className: "text-primary" },
};

// 与后端 CHECK_ITEMS 对应的一键检测清单，默认即全部列出，检测过程中逐项更新。
const DIAG_ITEMS = [
  { id: "network", label: "网络连通性", hint: "能否连通 YouTube 服务地址（浏览器能打开 YouTube 即可）" },
  { id: "cookies", label: "浏览器 Cookies（可选）", hint: "当前来源能否读取" },
  { id: "downloadDir", label: "下载目录", hint: "目录是否可写" },
];

export function SettingsPanel() {
  const [open, setOpen] = useState(false);
  const [browsers, setBrowsers] = useState<BrowserInfo[]>([]);
  const [saveError, setSaveError] = useState<string | null>(null);
  // 串行化自动保存，避免连续修改时先发的写入后完成、覆盖掉最新值。
  const saveChain = useRef<Promise<void>>(Promise.resolve());
  const [checking, setChecking] = useState(false);
  const [diagError, setDiagError] = useState<string | null>(null);
  // 默认列出所有检测项，状态随后端逐项事件实时更新。
  const [rows, setRows] = useState<Record<string, DiagRow>>(() =>
    Object.fromEntries(DIAG_ITEMS.map((i) => [i.id, { status: "pending" as DiagUiStatus, detail: "" }])),
  );
  const [fetchingCookies, setFetchingCookies] = useState(false);
  const [cookieResult, setCookieResult] = useState<CookieFetchResult | null>(null);
  const [cookieError, setCookieError] = useState<string | null>(null);
  // 打开时按当前配置落到对应 tab：配了文件就显示「导入文件」，否则「从浏览器获取」。
  const [cookieTab, setCookieTab] = useState<CookieTab>("browser");
  const [fileImportResult, setFileImportResult] = useState<CookieFileResult | null>(null);
  const [fileImportError, setFileImportError] = useState<string | null>(null);
  const [pickingDir, setPickingDir] = useState(false);
  const [dirError, setDirError] = useState<string | null>(null);
  // Cookies 检测项异常时，用它把用户带到下方配置区。
  const cookiesSectionRef = useRef<HTMLElement | null>(null);
  const settings = useSettingsStore((s) => s.settings);
  const loaded = useSettingsStore((s) => s.loaded);
  const setSettings = useSettingsStore((s) => s.setSettings);
  const patch = useSettingsStore((s) => s.patch);

  // 配置变更即实时保存：把最新快照排入串行队列，保证写入顺序与用户操作顺序一致。
  const edit = (partial: Parameters<typeof patch>[0]) => {
    patch(partial);
    setSaveError(null);
    const next = useSettingsStore.getState().settings;
    saveChain.current = saveChain.current
      .catch(() => undefined)
      .then(() => ipc.saveSettings(next));
    saveChain.current.catch((e) => setSaveError(`自动保存失败：${String(e)}`));
  };

  const resetRows = () =>
    setRows(
      Object.fromEntries(
        DIAG_ITEMS.map((i) => [i.id, { status: "pending" as DiagUiStatus, detail: "" }]),
      ),
    );

  const openDrawer = () => {
    setSaveError(null);
    setDirError(null);
    setDiagError(null);
    setCookieResult(null);
    setCookieError(null);
    setFileImportResult(null);
    setFileImportError(null);
    setCookieTab(settings.cookiesFile ? "file" : "browser");
    resetRows();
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

  // 监听后端的逐项检测事件：start 将对应项标为「检测中」，done 写入最终结果 / 错误信息。
  useEffect(() => {
    let unlistenStart: (() => void) | undefined;
    let unlistenDone: (() => void) | undefined;
    Promise.all([
      listen<{ id: string }>(EVENTS.diagCheckStart, (e) => {
        const id = e.payload.id;
        setRows((prev) => ({
          ...prev,
          [id]: { status: "checking", detail: "正在检测…" },
        }));
      }),
      listen<CheckResult>(EVENTS.diagCheckDone, (e) => {
        const c = e.payload;
        setRows((prev) => ({
          ...prev,
          [c.id]: { status: c.status, detail: c.detail },
        }));
      }),
    ])
      .then(([a, b]) => {
        unlistenStart = a;
        unlistenDone = b;
      })
      .catch(() => undefined);
    return () => {
      unlistenStart?.();
      unlistenDone?.();
    };
  }, []);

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

  // 用当前（含未保存）设置执行完整环境测试：逐项检测过程中由事件实时更新 UI，
  // 最终报告返回时再以它为准补齐，避免个别事件丢失导致状态残留。
  const runCheck = async () => {
    setChecking(true);
    setDiagError(null);
    resetRows();
    try {
      const result = await ipc.runDiagnostics(settings);
      setRows(
        Object.fromEntries(
          result.checks.map((c) => [c.id, { status: c.status as DiagUiStatus, detail: c.detail }]),
        ),
      );
    } catch (e) {
      setDiagError(String(e));
    } finally {
      setChecking(false);
    }
  };

  // 切换浏览器只保存来源，不再自动读取；同时清掉上一次的结果，避免显示旧浏览器的统计。
  const selectBrowser = (browser: string) => {
    setCookieResult(null);
    setCookieError(null);
    edit({ cookiesBrowser: browser || null, cookiesFile: null });
  };

  // 手动读取当前选中浏览器的 Cookie，结果展示在下方。
  const fetchCookies = async () => {
    const browser = settings.cookiesBrowser;
    if (!browser || fetchingCookies) return;
    setFetchingCookies(true);
    setCookieResult(null);
    setCookieError(null);
    try {
      const result = await ipc.fetchBrowserCookies(browser);
      setCookieResult(result);
    } catch (e) {
      setCookieError(String(e));
    } finally {
      setFetchingCookies(false);
    }
  };

  // 选择并导入 Netscape 格式的 cookies.txt：先校验统计，成功后再保存为当前来源。
  const importCookieFile = async () => {
    setFileImportError(null);
    setFileImportResult(null);
    try {
      const selected = await openDialog({
        directory: false,
        multiple: false,
        title: "选择 cookies.txt 文件",
        filters: [{ name: "Cookies 文件", extensions: ["txt"] }],
      });
      if (typeof selected !== "string" || !selected.trim()) return;
      const result = await ipc.importCookiesFile(selected);
      setFileImportResult(result);
      // 文件与浏览器来源互斥：导入文件即清空浏览器来源。
      edit({ cookiesFile: selected, cookiesBrowser: null });
    } catch (e) {
      setFileImportError(String(e));
    }
  };

  // 清除已导入的文件，恢复到未配置 Cookie 的状态。
  const clearCookieFile = () => {
    setFileImportResult(null);
    setFileImportError(null);
    edit({ cookiesFile: null });
  };

  // 只列当前平台支持直读的浏览器，不要求已安装：未安装时下方给出官方下载入口。
  const selectableBrowsers = browsers.filter((b) => b.supported);
  // 旧配置可能存了当前平台不支持的浏览器，此时选不到它，下拉框回退到「不使用 Cookies」。
  const selectedBrowser =
    selectableBrowsers.find((b) => b.value === settings.cookiesBrowser) ?? null;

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

            {/* 默认即列出所有检测项；点击检测后由逐项事件实时更新每一行的状态与错误信息 */}
            <ul className="divide-y">
              {DIAG_ITEMS.map((item) => {
                const row = rows[item.id] ?? { status: "pending" as DiagUiStatus, detail: "" };
                const status = row.status;
                const meta = statusMeta[status];
                const Icon = meta.icon;
                const isError = status === "error";
                const isWarn = status === "warn";
                return (
                  <li key={item.id} className="flex gap-2.5 px-4 py-2.5">
                    <Icon
                      className={cn(
                        "mt-0.5 h-4 w-4 shrink-0",
                        meta.className,
                        status === "checking" && "animate-spin",
                      )}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-medium">{item.label}</p>
                        <span className={cn("shrink-0 text-[11px]", meta.className)}>
                          {meta.label}
                        </span>
                      </div>
                      {isError || isWarn ? (
                        <div
                          className={cn(
                            "mt-1 break-words rounded-md border px-2 py-1.5 text-[11px] leading-relaxed",
                            isError
                              ? "border-destructive/40 bg-destructive/10 text-destructive"
                              : "border-amber-600/40 bg-amber-600/10 text-amber-700 dark:text-amber-400",
                          )}
                        >
                          <span className="font-semibold">错误信息：</span>
                          {row.detail}
                        </div>
                      ) : (
                        <p className="mt-0.5 break-words text-[11px] leading-relaxed text-muted-foreground">
                          {status === "pending" ? item.hint : row.detail}
                        </p>
                      )}
                      {item.id === "cookies" && (isWarn || isError) && (
                        <button
                          type="button"
                          onClick={() =>
                            cookiesSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })
                          }
                          className="mt-1.5 text-[11px] font-medium text-primary underline-offset-2 hover:underline"
                        >
                          去配置 Cookies →
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>

          {/* 浏览器 Cookies */}
          <section ref={cookiesSectionRef} className="scroll-mt-4 overflow-hidden rounded-xl border bg-card">
            <div className="border-b bg-muted/30 px-4 py-3">
              <p className="flex items-center gap-2 text-sm font-medium">
                <Cookie className="h-4 w-4 text-primary" />
                浏览器 Cookies
              </p>
            </div>

            {/* 两个来源 tab */}
            <div className="flex gap-1 border-b px-4 pt-3">
              {COOKIE_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setCookieTab(tab.id)}
                  className={cn(
                    "relative px-3 pb-2.5 pt-1 text-xs transition-colors",
                    cookieTab === tab.id
                      ? "font-medium text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {tab.label}
                  {cookieTab === tab.id && (
                    <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-primary" />
                  )}
                </button>
              ))}
            </div>

            {cookieTab === "browser" ? (
              <div className="space-y-3 px-4 py-4">
                <div className="block">
                  <span className="mb-1 block text-xs text-muted-foreground">浏览器</span>
                  <div className="flex items-stretch gap-2">
                    <div className="relative min-w-0 flex-1">
                      <select
                        className="h-9 w-full appearance-none rounded-md border border-input bg-transparent py-1 pl-3 pr-9 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
                        value={selectedBrowser ? (settings.cookiesBrowser ?? "") : ""}
                        disabled={fetchingCookies}
                        onChange={(e) => selectBrowser(e.target.value)}
                      >
                        <option value="">不使用 Cookies</option>
                        {selectableBrowsers.map((b) => (
                          <option key={b.value} value={b.value}>
                            {b.label}
                          </option>
                        ))}
                      </select>
                      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      className="w-32 shrink-0"
                      onClick={fetchCookies}
                      disabled={!selectedBrowser || fetchingCookies}
                      title="读取所选浏览器中的 YouTube Cookies"
                    >
                      {fetchingCookies ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Cookie className="h-3.5 w-3.5" />
                      )}
                      {fetchingCookies ? "获取中" : "获取 Cookie"}
                    </Button>
                  </div>
                  {settings.cookiesBrowser && !selectedBrowser && browsers.length > 0 && (
                    <span className="mt-1 block text-[11px] text-amber-600 dark:text-amber-400">
                      当前选择的浏览器在本系统不支持直读，请改选其他浏览器或切换到「导入 Cookie 文件」。
                    </span>
                  )}
                  {selectedBrowser && !selectedBrowser.installed && (
                    <span className="mt-1 block text-[11px] text-muted-foreground">
                      未检测到 {selectedBrowser.label} 已安装。
                      {selectedBrowser.downloadUrl && (
                        <>
                          {" "}
                          <button
                            type="button"
                            className="text-primary hover:underline"
                            title={selectedBrowser.downloadUrl}
                            onClick={() => ipc.openUrl(selectedBrowser.downloadUrl!)}
                          >
                            前往官网下载 →
                          </button>
                        </>
                      )}
                    </span>
                  )}
                </div>

                {fetchingCookies && (
                  <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    正在读取 Cookies…
                  </p>
                )}
                {cookieError && (
                  <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-[11px] leading-relaxed text-destructive">
                    {cookieError}
                  </div>
                )}
                {cookieResult && (
                  <div className="rounded-md border border-green-600/40 bg-green-600/10 px-3 py-2 text-[11px] leading-relaxed text-green-700 dark:text-green-400">
                    已获取 {cookieResult.label} Cookies：共 {cookieResult.cookieCount} 条，其中 YouTube{" "}
                    {cookieResult.youtubeCookieCount} 条
                    {cookieResult.loggedIn ? "，已检测到登录态。" : "（未检测到登录态，仅适合公开内容）。"}
                  </div>
                )}

                {/* 操作手册 */}
                <div className="rounded-md border bg-muted/20 px-3 py-2.5 text-[11px] leading-relaxed text-muted-foreground">
                  <p className="mb-1 font-medium text-foreground">如何从浏览器获取 Cookies</p>
                  <ol className="list-decimal space-y-1 pl-4">
                    <li>先在该浏览器中登录 YouTube（访问会员 / 年龄限制内容需保持登录态）。</li>
                    <li>完全退出该浏览器（含托盘图标与后台进程），避免 Cookies 数据库被占用导致读取失败。</li>
                    <li>在上方选择该浏览器并点击「获取 Cookie」，下方会显示条数与登录态。</li>
                  </ol>
                  <p className="mt-1.5">
                    下拉框只列出当前系统支持直读的浏览器；Windows 上 Chrome / Edge 等受系统加密保护无法直读，推荐 Firefox。若读取失败，可切到「导入 Cookie 文件」用扩展导出。
                  </p>
                </div>
              </div>
            ) : (
              <div className="space-y-3 px-4 py-4">
                <div className="flex items-stretch gap-2">
                  <div className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-md border border-input bg-transparent px-3 text-sm">
                    <FileText className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    <span className={cn("truncate", settings.cookiesFile ? "text-foreground" : "text-muted-foreground")}>
                      {settings.cookiesFile || "未导入 Cookie 文件"}
                    </span>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    className="w-24 shrink-0"
                    onClick={importCookieFile}
                  >
                    <Upload className="h-3.5 w-3.5" />
                    导入
                  </Button>
                  {settings.cookiesFile && (
                    <Button
                      variant="ghost"
                      size="sm"
                      title="清除已导入的文件"
                      onClick={clearCookieFile}
                      className="shrink-0 px-2"
                    >
                      <X className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>

                {fileImportError && (
                  <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-[11px] leading-relaxed text-destructive">
                    导入失败：{fileImportError}
                  </div>
                )}
                {fileImportResult && (
                  <div className="rounded-md border border-green-600/40 bg-green-600/10 px-3 py-2 text-[11px] leading-relaxed text-green-700 dark:text-green-400">
                    导入成功：共 {fileImportResult.total} 条，其中 YouTube {fileImportResult.youtube} 条
                    {fileImportResult.loggedIn ? "，已检测到登录态。" : "（未检测到登录态，仅适合公开内容）。"}
                  </div>
                )}

                {/* 操作手册 */}
                <div className="rounded-md border bg-muted/20 px-3 py-2.5 text-[11px] leading-relaxed text-muted-foreground">
                  <p className="mb-1 font-medium text-foreground">如何导出 cookies.txt</p>
                  <ol className="list-decimal space-y-1 pl-4">
                    <li>
                      安装 <span className="text-foreground">Get cookies.txt LOCALLY</span> 扩展：
                      <button
                        type="button"
                        className="text-primary hover:underline"
                        onClick={() => ipc.openUrl(COOKIE_EXT_URLS.chrome)}
                      >
                        Chrome 版
                      </button>
                      {" / "}
                      <button
                        type="button"
                        className="text-primary hover:underline"
                        onClick={() => ipc.openUrl(COOKIE_EXT_URLS.firefox)}
                      >
                        Firefox 版
                      </button>
                      （Edge 可在地址栏粘贴 Chrome 版链接安装）。
                    </li>
                    <li>登录 YouTube，用扩展导出当前站点的 Cookie，格式选 Netscape / cookies.txt。</li>
                    <li>点击上方「导入」选择导出的 .txt 文件即可。</li>
                  </ol>
                  <p className="mt-1.5">Cookie 文件等同于登录凭据，请勿外传；过期后需重新导出导入。</p>
                </div>
              </div>
            )}
          </section>

          {/* 下载 */}
          <section className="space-y-4 rounded-xl border bg-card px-4 py-4">
            <p className="flex items-center gap-2 text-sm font-medium">
              <SlidersHorizontal className="h-4 w-4 text-primary" />
              下载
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
                  className="w-20 shrink-0"
                  title="选择下载文件夹"
                >
                  {pickingDir ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <FolderOpen className="h-3.5 w-3.5" />
                  )}
                  选择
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
              {dirError && (
                <span className="mt-1 block text-[11px] text-destructive">{dirError}</span>
              )}
            </div>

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

          {saveError && (
            <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {saveError}
            </div>
          )}
          <p className="text-center text-[11px] text-muted-foreground">设置修改后自动保存</p>
        </div>
      </aside>
    </>
  );
}
