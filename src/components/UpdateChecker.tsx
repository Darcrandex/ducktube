import { useEffect, useRef, useState } from "react";
import { ArrowUpCircle, Check, Download, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useUpdater, type UpdateState } from "@/hooks/useUpdater";

function formatBytes(bytes: number): string {
  if (bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export function UpdateChecker() {
  const { state, detect, install, dismiss } = useUpdater();
  const [dialogOpen, setDialogOpen] = useState(false);
  const { phase } = state;
  const hasUpdate = phase === "available";

  // 启动静默检测发现新版本时，自动弹出提示一次。
  const autoShown = useRef(false);
  useEffect(() => {
    if (hasUpdate && !autoShown.current) {
      autoShown.current = true;
      setDialogOpen(true);
    }
  }, [hasUpdate]);

  const openDialog = async () => {
    setDialogOpen(true);
    // 手动点开时重新检测；若已有更新结果则直接展示，避免重复请求。
    if (phase === "idle" || phase === "error" || phase === "upToDate") {
      await detect();
    }
  };

  const busy = phase === "checking" || phase === "downloading" || phase === "installing";

  const closeDialog = async () => {
    // 下载/安装进行中不允许关闭，否则会释放 Update 资源导致安装中断。
    if (phase === "downloading" || phase === "installing") return;
    setDialogOpen(false);
    if (phase === "available") await dismiss();
    autoShown.current = false;
  };

  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        title={hasUpdate ? "发现新版本" : "检查更新"}
        aria-label={hasUpdate ? "发现新版本" : "检查更新"}
        disabled={busy && dialogOpen}
        onClick={openDialog}
        className="relative"
      >
        <ArrowUpCircle className={cn("h-4 w-4", hasUpdate ? "text-primary" : "text-muted-foreground")} />
        {hasUpdate && (
          <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-primary" />
        )}
      </Button>

      {dialogOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="应用更新"
        >
          <div className="w-full max-w-md rounded-lg border bg-card p-5 shadow-xl">
            <div className="flex items-start justify-between">
              <h2 className="text-base font-medium">应用更新</h2>
              <Button variant="ghost" size="icon" className="-mr-1 -mt-1" onClick={closeDialog} aria-label="关闭">
                <X className="h-4 w-4" />
              </Button>
            </div>

            <DialogBody state={state} onRetry={() => void detect()} />

            <div className="mt-5 flex justify-end gap-2">
              {phase === "available" || phase === "downloading" || phase === "installing" ? (
                <>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={closeDialog}
                    disabled={phase === "downloading" || phase === "installing"}
                  >
                    稍后
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => void install()}
                    disabled={phase === "downloading" || phase === "installing"}
                  >
                    {phase === "downloading" || phase === "installing" ? (
                      <><Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />更新中</>
                    ) : (
                      <><Download className="mr-1.5 h-3.5 w-3.5" />立即更新</>
                    )}
                  </Button>
                </>
              ) : (
                <Button variant="outline" size="sm" onClick={closeDialog}>
                  关闭
                </Button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function DialogBody({ state, onRetry }: { state: UpdateState; onRetry: () => void }) {
  switch (state.phase) {
    case "checking":
      return (
        <div className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          正在检查更新…
        </div>
      );
    case "available":
      return (
        <div className="mt-4 space-y-2 text-sm">
          <p>
            发现新版本 <span className="font-medium text-primary">v{state.version}</span>
            （当前 v{state.currentVersion}）
          </p>
          {state.notes && (
            <div className="max-h-40 overflow-y-auto rounded-md bg-muted p-3 text-xs leading-relaxed whitespace-pre-wrap">
              {state.notes}
            </div>
          )}
        </div>
      );
    case "upToDate":
      return (
        <div className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
          <Check className="h-4 w-4 text-primary" />
          已是最新版本
        </div>
      );
    case "downloading":
      return (
        <div className="mt-4 space-y-2 text-sm">
          <div className="flex items-center justify-between text-muted-foreground">
            <span>正在下载更新…</span>
            <span>{state.total > 0 ? `${formatBytes(state.downloaded)} / ${formatBytes(state.total)}` : formatBytes(state.downloaded)}</span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
            <div className="h-full bg-primary transition-all" style={{ width: `${state.percent}%` }} />
          </div>
        </div>
      );
    case "installing":
      return (
        <div className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          正在安装，应用即将重启…
        </div>
      );
    case "error":
      return (
        <div className="mt-4 space-y-3 text-sm">
          <p className="text-destructive">检查更新失败：{state.message}</p>
          <Button variant="outline" size="sm" onClick={onRetry}>重试</Button>
        </div>
      );
    default:
      return <p className="mt-4 text-sm text-muted-foreground">检查是否有新版本。</p>;
  }
}
