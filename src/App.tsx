import { Download } from "lucide-react";
import { DownloadQueue } from "@/components/DownloadQueue";
import { FormatSelector } from "@/components/FormatSelector";
import { SettingsPanel } from "@/components/SettingsPanel";
import { ThemeToggle } from "@/components/ThemeToggle";
import { UrlInput } from "@/components/UrlInput";
import { useDownloadEvents } from "@/hooks/useDownloadEvents";
import { useTheme } from "@/hooks/useTheme";

export default function App() {
  useDownloadEvents();
  useTheme();

  return (
    <div className="flex h-screen flex-col bg-background">
      <header className="flex items-center justify-between border-b px-6 py-4">
        <div className="flex items-center gap-2">
          <Download className="h-5 w-5 text-primary" />
          <h1 className="text-base font-medium">FouTube</h1>
        </div>
        <div className="flex items-center gap-1">
          <ThemeToggle />
          <SettingsPanel />
        </div>
      </header>

      {/* 滚动容器全宽：滚动条贴窗口最右侧；内容在独立的限宽层里居中 */}
      <main className="w-full flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl space-y-6 px-6 py-8">
          <UrlInput />
          <FormatSelector />
          <DownloadQueue />
        </div>
      </main>
    </div>
  );
}
