import { Download } from "lucide-react";
import { DownloadQueue } from "@/components/DownloadQueue";
import { FormatSelector } from "@/components/FormatSelector";
import { SettingsPanel } from "@/components/SettingsPanel";
import { ThemeToggle } from "@/components/ThemeToggle";
import { UpdateChecker } from "@/components/UpdateChecker";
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
          <UpdateChecker />
          <ThemeToggle />
          <SettingsPanel />
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl flex-1 space-y-6 overflow-y-auto px-6 py-8">
        <UrlInput />
        <FormatSelector />
        <DownloadQueue />
      </main>
    </div>
  );
}
