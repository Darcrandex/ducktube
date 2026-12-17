import { useCallback, useEffect, useRef, useState } from "react";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";

export type UpdateState =
  | { phase: "idle" }
  | { phase: "checking" }
  | { phase: "available"; version: string; notes?: string; currentVersion: string }
  | { phase: "upToDate" }
  | { phase: "downloading"; downloaded: number; total: number; percent: number }
  | { phase: "installing" }
  | { phase: "error"; message: string };

// Update 资源在模块内共享，避免多个 hook 实例重复 check 或提前 close。
let activeUpdate: Update | null = null;

function friendlyError(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  // 常见的网络/端点错误给出可读提示，其余保留原始信息便于排查。
  if (/404|not found|failed to fetch|dns|network/i.test(text)) {
    return "无法连接到更新服务器，请检查网络后重试。";
  }
  return text;
}

export function useUpdater() {
  const [state, setState] = useState<UpdateState>({ phase: "idle" });
  const busyRef = useRef(false);

  const releaseUpdate = useCallback(async () => {
    if (activeUpdate) {
      await activeUpdate.close().catch(() => {});
      activeUpdate = null;
    }
  }, []);

  const detect = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (busyRef.current) return;
      busyRef.current = true;
      if (!opts?.silent) setState({ phase: "checking" });
      try {
        await releaseUpdate();
        const update = await check({ timeout: 15000 });
        if (update) {
          activeUpdate = update;
          setState({
            phase: "available",
            version: update.version,
            notes: update.body,
            currentVersion: update.currentVersion,
          });
          return true;
        }
        setState({ phase: "upToDate" });
        return false;
      } catch (error) {
        // 静默检测失败不打断用户，只在手动检测时显示错误。
        if (!opts?.silent) setState({ phase: "error", message: friendlyError(error) });
        return false;
      } finally {
        busyRef.current = false;
      }
    },
    [releaseUpdate],
  );

  // 启动后延迟做一次静默检测；只把结果记为「有更新」提示，不弹窗打扰。
  // 不设「已检测」守卫：StrictMode 会把首次 timer 清掉，第二次 effect 需能重新排定。
  // App 是根组件不会卸载，生产构建下 effect 只执行一次，因此静默检测实际只跑一次。
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void detect({ silent: true });
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [detect]);

  const install = useCallback(async () => {
    const update = activeUpdate;
    if (!update || busyRef.current) return;
    busyRef.current = true;
    let downloaded = 0;
    let total = 0;
    setState({ phase: "downloading", downloaded: 0, total: 0, percent: 0 });
    try {
      await update.downloadAndInstall((event) => {
        if (event.event === "Started") {
          total = event.data.contentLength ?? 0;
          setState({ phase: "downloading", downloaded: 0, total, percent: 0 });
        } else if (event.event === "Progress") {
          downloaded += event.data.chunkLength;
          const percent = total > 0 ? Math.min(100, (downloaded / total) * 100) : 0;
          setState({ phase: "downloading", downloaded, total, percent });
        } else {
          setState({ phase: "downloading", downloaded: total, total, percent: 100 });
        }
      });
      activeUpdate = null; // Update 资源随安装释放，无需再 close
      setState({ phase: "installing" });
      await relaunch();
    } catch (error) {
      setState({ phase: "error", message: friendlyError(error) });
    } finally {
      busyRef.current = false;
    }
  }, []);

  const dismiss = useCallback(async () => {
    await releaseUpdate();
    setState({ phase: "idle" });
  }, [releaseUpdate]);

  return { state, detect, install, dismiss };
}
