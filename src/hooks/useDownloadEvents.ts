import { useEffect } from "react";
import { listen } from "@tauri-apps/api/event";
import { EVENTS, type ProgressPayload } from "@/lib/ipc";
import { useQueueStore } from "@/stores/queueStore";

export function useDownloadEvents() {
  const applyProgress = useQueueStore((s) => s.applyProgress);

  useEffect(() => {
    const unlisten = listen<ProgressPayload>(EVENTS.progress, (event) => {
      applyProgress(event.payload);
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, [applyProgress]);
}
