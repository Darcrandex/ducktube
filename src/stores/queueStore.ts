import { create } from "zustand";
import type { DownloadTask, ProgressPayload, VideoInfo } from "@/lib/types";

interface QueueState {
  tasks: DownloadTask[];
  parsed: VideoInfo | null;
  parsing: boolean;
  parseError: string | null;
  setParsed: (info: VideoInfo | null) => void;
  setParsing: (value: boolean) => void;
  setParseError: (message: string | null) => void;
  addTask: (task: DownloadTask) => void;
  applyProgress: (payload: ProgressPayload) => void;
  removeTask: (id: string) => void;
  clearCompleted: () => void;
}

export const useQueueStore = create<QueueState>((set) => ({
  tasks: [],
  parsed: null,
  parsing: false,
  parseError: null,
  setParsed: (parsed) => set({ parsed }),
  setParsing: (parsing) => set({ parsing }),
  setParseError: (parseError) => set({ parseError }),
  addTask: (task) => set((state) => ({ tasks: [task, ...state.tasks] })),
  applyProgress: (payload) =>
    set((state) => ({
      tasks: state.tasks.map((task) =>
        task.id === payload.taskId
          ? {
              ...task,
              status: payload.status,
              progress: payload.progress,
              speed: payload.speed,
              eta: payload.eta,
              error: payload.error,
              outputPath: payload.outputPath ?? task.outputPath,
              finishedAt:
                payload.status === "completed" ||
                payload.status === "failed" ||
                payload.status === "canceled"
                  ? Date.now()
                  : task.finishedAt,
            }
          : task,
      ),
    })),
  removeTask: (id) => set((state) => ({ tasks: state.tasks.filter((t) => t.id !== id) })),
  clearCompleted: () =>
    set((state) => ({
      tasks: state.tasks.filter(
        (t) => t.status !== "completed" && t.status !== "failed" && t.status !== "canceled",
      ),
    })),
}));
