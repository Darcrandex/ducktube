import { ListVideo, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { QueueItem } from "@/components/QueueItem";
import { useQueueStore } from "@/stores/queueStore";

export function DownloadQueue() {
  const tasks = useQueueStore((s) => s.tasks);
  const clearCompleted = useQueueStore((s) => s.clearCompleted);

  return (
    <section>
      <div className="mb-3 flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-sm font-medium">
          <ListVideo className="h-4 w-4" />
          下载队列
          {tasks.length > 0 && (
            <span className="text-muted-foreground">({tasks.length})</span>
          )}
        </h2>
        {tasks.length > 0 && (
          <Button variant="ghost" size="sm" onClick={clearCompleted}>
            <Trash2 className="h-3.5 w-3.5" />
            清理已完成
          </Button>
        )}
      </div>
      {tasks.length === 0 ? (
        <div className="rounded-lg border border-dashed py-12 text-center text-sm text-muted-foreground">
          暂无任务，粘贴链接开始下载
        </div>
      ) : (
        <div className="space-y-2">
          {tasks.map((task) => (
            <QueueItem key={task.id} task={task} />
          ))}
        </div>
      )}
    </section>
  );
}
