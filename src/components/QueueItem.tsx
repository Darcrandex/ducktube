import { Check, FolderOpen, RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ipc } from "@/lib/ipc";
import { basename, cn, dirname, formatDuration, formatSpeed } from "@/lib/utils";
import type { DownloadTask, TaskStatus } from "@/lib/types";
import { useQueueStore } from "@/stores/queueStore";

const statusMeta: Record<TaskStatus, { label: string; className: string }> = {
  queued: { label: "排队中", className: "text-muted-foreground" },
  downloading: { label: "下载中", className: "text-blue-500" },
  completed: { label: "已完成", className: "text-emerald-500" },
  failed: { label: "失败", className: "text-destructive" },
  canceled: { label: "已取消", className: "text-muted-foreground" },
};

export function QueueItem({ task }: { task: DownloadTask }) {
  const meta = statusMeta[task.status];
  const removeTask = useQueueStore((s) => s.removeTask);
  const applyProgress = useQueueStore((s) => s.applyProgress);
  const isActive = task.status === "queued" || task.status === "downloading";
  const handleCancelOrRemove = async () => {
    if (!isActive) {
      removeTask(task.id);
      return;
    }
    try {
      // MVP 不支持进程级暂停：这里的按钮语义就是终止当前下载。
      await ipc.cancelDownload(task.id);
      applyProgress({
        taskId: task.id,
        status: "canceled",
        progress: 0,
        speed: null,
        eta: null,
        error: null,
        outputPath: null,
      });
    } catch (e) {
      applyProgress({
        taskId: task.id,
        status: "failed",
        progress: 0,
        speed: null,
        eta: null,
        error: `取消失败：${String(e)}`,
        outputPath: null,
      });
    }
  };
  const handleRetry = async () => {
    // 立即回到「排队中」并清空上次的错误，后端会用同一 task_id 重新上报进度。
    applyProgress({
      taskId: task.id,
      status: "queued",
      progress: 0,
      speed: null,
      eta: null,
      error: null,
      outputPath: null,
    });
    try {
      await ipc.retryDownload(task.id, task.url, task.title, task.formatSelector, task.thumbnail);
    } catch (e) {
      applyProgress({
        taskId: task.id,
        status: "failed",
        progress: 0,
        speed: null,
        eta: null,
        error: `重新下载失败：${String(e)}`,
        outputPath: null,
      });
    }
  };

  return (
    <div className="rounded-lg border bg-card p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium" title={task.title}>
            {task.title}
          </p>
          <p className={cn("mt-0.5 text-xs", meta.className)}>
            {meta.label}
            {task.speed ? ` · ${formatSpeed(task.speed)}` : ""}
            {task.eta ? ` · 剩余 ${formatDuration(task.eta)}` : ""}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {task.status === "completed" && task.outputPath && (
            <Button variant="ghost" size="icon" title="打开所在目录" onClick={() => ipc.openPath(dirname(task.outputPath!))}>
              <FolderOpen className="h-4 w-4" />
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            title={isActive ? "取消下载" : "移除任务"}
            onClick={handleCancelOrRemove}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {task.status === "downloading" && (
        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted">
          <div
            className="h-full rounded-full bg-primary transition-all"
            style={{ width: `${Math.max(0, Math.min(100, task.progress))}%` }}
          />
        </div>
      )}

      {task.status === "completed" && (
        <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
          <Check className="h-3 w-3 shrink-0" />
          {task.outputPath ? (
            <span className="min-w-0 truncate" title={task.outputPath}>
              {basename(task.outputPath)}
              <span className="ml-1 opacity-70">· {dirname(task.outputPath)}</span>
            </span>
          ) : (
            <span>下载完成</span>
          )}
        </p>
      )}
      {(task.status === "failed" || task.status === "canceled") && (
        <div className="mt-2">
          {task.error && <p className="text-xs text-destructive">{task.error}</p>}
          <Button variant="outline" size="sm" className="mt-2" onClick={handleRetry}>
            <RotateCcw className="h-3.5 w-3.5" />
            重新下载
          </Button>
        </div>
      )}
    </div>
  );
}
