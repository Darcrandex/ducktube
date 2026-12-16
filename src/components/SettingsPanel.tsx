import { useEffect, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  FolderOpen,
  MinusCircle,
  RefreshCw,
  Settings as SettingsIcon,
  X,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ipc } from "@/lib/ipc";
import { cn } from "@/lib/utils";
import type { BrowserInfo, CheckStatus, DiagnosticsReport } from "@/lib/types";
import { useSettingsStore } from "@/stores/settingsStore";

type SaveState = { status: "idle" | "saving" | "saved" | "error"; message?: string };

const statusMeta: Record<CheckStatus, { label: string; icon: typeof CheckCircle2; className: string }> = {
  ok: { label: "正常", icon: CheckCircle2, className: "text-green-600 dark:text-green-400" },
  warn: { label: "警告", icon: AlertTriangle, className: "text-amber-600 dark:text-amber-400" },
  error: { label: "异常", icon: XCircle, className: "text-destructive" },
  skip: { label: "跳过", icon: MinusCircle, className: "text-muted-foreground" },
};

export function SettingsPanel() {
  const [open, setOpen] = useState(false);
  const [browsers, setBrowsers] = useState<BrowserInfo[]>([]);
  const [saveState, setSaveState] = useState<SaveState>({ status: "idle" });
  const [report, setReport] = useState<DiagnosticsReport | null>(null);
  const [checking, setChecking] = useState(false);
  const [diagError, setDiagError] = useState<string | null>(null);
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

  const runCheck = async () => {
    setChecking(true);
    setDiagError(null);
    setReport(null);
    try {
      setReport(await ipc.runDiagnostics());
    } catch (e) {
      setDiagError(String(e));
    } finally {
      setChecking(false);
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
          "fixed right-0 top-0 z-50 flex h-full w-full max-w-md flex-col border-l bg-card shadow-2xl",
          "transition-transform duration-300 ease-out",
          open ? "translate-x-0" : "translate-x-full",
        )}
      >
        <div className="flex items-center justify-between border-b px-5 py-4">
          <h2 className="flex items-center gap-2 text-base font-medium">
            <SettingsIcon className="h-4 w-4" />
            设置
          </h2>
          <Button variant="ghost" size="icon" title="关闭" onClick={() => setOpen(false)}>
            <X className="h-4 w-4" />
          </Button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5">
          {/* 一键环境检测 */}
          <section className="rounded-lg border">
            <div className="flex items-center justify-between border-b px-3 py-2.5">
              <div className="flex items-center gap-2">
                <Activity className="h-4 w-4 text-muted-foreground" />
                <div>
                  <p className="text-sm font-medium">环境检测</p>
                  <p className="text-[11px] text-muted-foreground">引擎、依赖工具、目录与 Cookies</p>
                </div>
              </div>
              <Button variant="outline" size="sm" onClick={runCheck} disabled={checking}>
                <RefreshCw className={cn("h-3.5 w-3.5", checking && "animate-spin")} />
                {checking ? "检测中" : "一键检测"}
              </Button>
            </div>

            {report && overallMeta && OverallIcon && (
              <div className="flex items-center gap-2 border-b bg-muted/40 px-3 py-2">
                <OverallIcon className={cn("h-4 w-4", overallMeta.className)} />
                <span className={cn("text-xs font-medium", overallMeta.className)}>
                  {report.overall === "ok"
                    ? "全部正常，可以开始下载"
                    : report.overall === "warn"
                      ? "部分功能受限，核心下载可用"
                      : report.overall === "error"
                        ? "存在阻断项，请按下方提示处理"
                        : "无可检测项"}
                </span>
              </div>
            )}

            {diagError && (
              <div className="px-3 py-2 text-xs text-destructive">检测失败：{diagError}</div>
            )}

            {report && report.checks.length > 0 && (
              <ul className="divide-y">
                {report.checks.map((c) => {
                  const meta = statusMeta[c.status];
                  const Icon = meta.icon;
                  return (
                    <li key={c.id} className="flex gap-2.5 px-3 py-2.5">
                      <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", meta.className)} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs font-medium">{c.label}</p>
                          <span className={cn("shrink-0 text-[11px]", meta.className)}>{meta.label}</span>
                        </div>
                        <p className="mt-0.5 break-words text-[11px] leading-relaxed text-muted-foreground">
                          {c.detail}
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* 基础设置 */}
          <section className="space-y-4">
            <div className="block">
              <span className="mb-1 block text-xs text-muted-foreground">下载文件夹</span>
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
                  点击“选择”指定保存位置；留空则使用系统默认下载目录。
                </span>
              )}
            </div>
            <label className="block">
              <span className="mb-1 block text-xs text-muted-foreground">浏览器 Cookies（用于会员/年龄限制内容）</span>
              <select
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                value={settings.cookiesBrowser ?? ""}
                onChange={(e) => edit({ cookiesBrowser: e.target.value || null })}
              >
                <option value="">不使用 Cookies</option>
                {browsers.map((b) => (
                  <option key={b.value} value={b.value}>
                    {b.label}{b.installed ? " · 已安装" : " · 未检测到"}
                  </option>
                ))}
              </select>
              <span className="mt-1 block text-[11px] leading-relaxed text-muted-foreground">
                先在所选浏览器里登录 YouTube，再在这里选中它即可，无需手动导出 Cookie。
                {browsers.length > 0 && ` 检测到 ${installedCount} 个已安装浏览器。`}
              </span>
            </label>
            <label className="block">
              <span className="mb-1 block text-xs text-muted-foreground">代理</span>
              <Input
                value={settings.proxy ?? ""}
                onChange={(e) => edit({ proxy: e.target.value || null })}
                placeholder="http://127.0.0.1:7890"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs text-muted-foreground">Player client（反爬排障用）</span>
              <Input
                value={settings.playerClient ?? ""}
                onChange={(e) => edit({ playerClient: e.target.value || null })}
                placeholder="tv,mweb"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs text-muted-foreground">并发下载数</span>
              <Input
                type="number"
                min={1}
                max={8}
                value={settings.concurrentDownloads}
                onChange={(e) => edit({ concurrentDownloads: Number(e.target.value) })}
              />
            </label>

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

        <div className="flex justify-end gap-2 border-t px-5 py-4">
          <Button variant="ghost" onClick={() => setOpen(false)}>取消</Button>
          <Button onClick={save} disabled={saveState.status === "saving"}>
            {saveState.status === "saving" ? "保存中..." : "保存"}
          </Button>
        </div>
      </aside>
    </>
  );
}
