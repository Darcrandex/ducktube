import { create } from "zustand";
import type { AppSettings } from "@/lib/types";

const defaultSettings: AppSettings = {
  downloadDir: "",
  cookiesBrowser: null,
  cookiesFile: null,
  proxy: null,
  playerClient: null,
  concurrentDownloads: 2,
  theme: "system",
};

interface SettingsState {
  settings: AppSettings;
  loaded: boolean;
  setSettings: (settings: AppSettings) => void;
  patch: (partial: Partial<AppSettings>) => void;
  markLoaded: () => void;
}

export const useSettingsStore = create<SettingsState>((set) => ({
  settings: defaultSettings,
  loaded: false,
  setSettings: (settings) => set({ settings, loaded: true }),
  patch: (partial) => set((state) => ({ settings: { ...state.settings, ...partial } })),
  markLoaded: () => set({ loaded: true }),
}));
