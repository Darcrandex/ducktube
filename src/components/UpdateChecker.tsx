import { useEffect, useState } from "react";
import { ArrowRight, Bell, Download, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ipc } from "@/lib/ipc";
import { checkForUpdate, currentVersion, type UpdateInfo } from "@/lib/updater";
import { cn } from "@/lib/utils";

// 用户选择「忽略此版本」后，把该版本号记在本地，之后不再提示这个版本。
const IGNORED_VERSION_KEY = "ducktube.ignoredUpdateVersion";

export function UpdateChecker() {
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [current, setCurrent] = useState<string>("");
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    let active = true;
    // 启动时后台检查；网络失败 / 已是最新会静默返回 null。
    checkForUpdate().then((info) => {
      if (!active || !info) return;
      // 尊重此前「忽略此版本」的选择。
      let ignored: string | null = null;
      try {
        ignored = localStorage.getItem(IGNORED_VERSION_KEY);
      } catch {
        // localStorage 不可用时忽略该偏好
      }
      if (ignored === info.tag) return;
      setUpdate(info);
      // 下一帧再置 visible，触发进入动画。
      requestAnimationFrame(() => active && setVisible(true));
    });
    currentVersion().then((v) => active && setCurrent(v));
    return () => {
      active = false;
    };
  }, []);

  const close = () => {
    setVisible(false);
    // 等退出动画结束再卸载内容。
    window.setTimeout(() => setUpdate(null), 300);
  };

  const ignoreThisVersion = () => {
    if (update) {
      try {
        localStorage.setItem(IGNORED_VERSION_KEY, update.tag);
      } catch {
        // 存储失败不影响本次关闭
      }
    }
    close();
  };

  const openRelease = () => {
    // 用系统默认浏览器打开 Release 页下载安装包。
    ipc.openUrl(update?.url ?? "").catch(() => window.open(update?.url ?? "", "_blank"));
    close();
  };

  if (!update) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "fixed bottom-5 right-5 z-[60] w-[calc(100%-2.5rem)] max-w-sm transition-all duration-300 ease-out",
        visible ? "translate-y-0 opacity-100" : "translate-y-3 opacity-0",
      )}
    >
      <div className="overflow-hidden rounded-xl border bg-card shadow-2xl">
        {/* 头部 */}
        <div className="flex items-center justify-between gap-3 border-b bg-primary/5 px-4 py-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <Bell className="h-3.5 w-3.5" />
            </div>
            <p className="text-sm font-medium">发现新版本</p>
          </div>
          <Button
            variant="ghost"
            size="icon"
            title="关闭"
            onClick={close}
            className="h-7 w-7 shrink-0"
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>

        {/* 版本信息 */}
        <div className="space-y-2 px-4 py-3">
          <div className="flex items-center gap-2 text-xs">
            <span className="font-mono text-muted-foreground">{current || "当前版本"}</span>
            <ArrowRight className="h-3.5 w-3.5 text-primary" />
            <span className="font-mono font-medium text-primary">{update.version}</span>
          </div>
          <p className="line-clamp-2 text-[11px] leading-relaxed text-muted-foreground">
            {update.notes || "查看更新内容与下载安装包。"}
          </p>
        </div>

        {/* 操作区 */}
        <div className="flex items-center gap-2 border-t px-4 py-2.5">
          <Button size="sm" onClick={openRelease} className="flex-1">
            <Download className="h-3.5 w-3.5" />
            前往下载
          </Button>
          <button
            type="button"
            onClick={ignoreThisVersion}
            className="shrink-0 px-1 text-[11px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
          >
            忽略此版本
          </button>
        </div>
      </div>
    </div>
  );
}
