import { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import {
  Download,
  ExternalLink,
  Github,
  Heart,
  Info,
  Layers3,
  ListVideo,
  Palette,
  ShieldCheck,
  Sparkles,
  X,
  Youtube,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ipc } from "@/lib/ipc";
import { cn } from "@/lib/utils";
import pkg from "../../package.json";

// 功能亮点：与 README 的功能特性对应，集中展示给用户。
const FEATURES = [
  {
    icon: Youtube,
    title: "链接解析",
    desc: "粘贴视频链接，解析标题、封面、作者与全部可用清晰度。",
  },
  {
    icon: Download,
    title: "视频 / 音频下载",
    desc: "按分辨率选档，优先 h264 + m4a 合并为 MP4；也支持仅下载音频。",
  },
  {
    icon: ListVideo,
    title: "并发下载队列",
    desc: "多任务排队、实时进度与速度、ETA，支持取消与失败重试。",
  },
  {
    icon: ShieldCheck,
    title: "Cookies 与排障",
    desc: "支持浏览器 Cookies / 文件导入与一键环境检测，应对 403 与会员内容。",
  },
  {
    icon: Palette,
    title: "主题与设置持久化",
    desc: "浅色 / 深色 / 跟随系统即时切换，设置与主题自动保存。",
  },
  {
    icon: Layers3,
    title: "内置工具链",
    desc: "随应用分发 yt-dlp、ffmpeg、ffprobe、deno，无需命令行与环境配置。",
  },
] as const;

// 项目仓库地址，点击用系统默认浏览器打开。
const REPO_URL = "https://github.com/Darcrandex/DuckTube";

// 相关开源项目链接，点击用系统默认浏览器打开。
const LINKS = [
  { label: "yt-dlp", url: "https://github.com/yt-dlp/yt-dlp" },
  { label: "Tauri", url: "https://v2.tauri.app/" },
] as const;

export function AboutPanel() {
  const [open, setOpen] = useState(false);
  // 默认用 package.json 的版本（浏览器预览 / Tauri API 不可用时兜底），
  // 在 Tauri 运行时以 getVersion() 读取 tauri.conf.json 的真实版本为准。
  const [version, setVersion] = useState<string>(pkg.version);

  useEffect(() => {
    getVersion()
      .then((v) => {
        if (v) setVersion(v);
      })
      .catch(() => undefined);
  }, []);

  // 打开时按 Esc 关闭，与常见对话框交互保持一致。
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  return (
    <>
      <Button variant="ghost" size="icon" title="关于" onClick={() => setOpen(true)}>
        <Info className="h-4 w-4" />
      </Button>

      {/* 遮罩：始终渲染，用透明度 + 指针事件控制，保证开合动画连贯 */}
      <div
        className={cn(
          "fixed inset-0 z-40 bg-black/50 transition-opacity duration-300",
          open ? "opacity-100" : "pointer-events-none opacity-0",
        )}
        onClick={() => setOpen(false)}
      />

      {/* 居中对话框 */}
      <div
        role="dialog"
        aria-modal="true"
        aria-label="关于 DuckTube"
        className={cn(
          "fixed inset-0 z-50 flex items-center justify-center p-4 transition-opacity duration-300",
          open ? "opacity-100" : "pointer-events-none opacity-0",
        )}
      >
        <div
          className={cn(
            "flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border bg-card shadow-2xl transition-all duration-300",
            open ? "scale-100 translate-y-0" : "scale-95 translate-y-2",
          )}
        >
          {/* 顶部品牌区 */}
          <div className="relative flex flex-col items-center border-b bg-muted/30 px-6 py-7 text-center">
            <Button
              variant="ghost"
              size="icon"
              title="关闭"
              onClick={() => setOpen(false)}
              className="absolute right-3 top-3"
            >
              <X className="h-4 w-4" />
            </Button>
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-lg">
              <Download className="h-7 w-7" />
            </div>
            <h2 className="mt-3 flex items-center gap-1.5 text-xl font-semibold tracking-tight">
              DuckTube
              <Sparkles className="h-4 w-4 text-primary" />
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              轻量、跨平台的现代化桌面视频下载器
            </p>
            <span className="mt-3 inline-flex items-center rounded-full border border-primary/30 bg-primary/10 px-3 py-0.5 text-[11px] font-medium text-primary">
              版本 {version}
            </span>
          </div>

          {/* 内容区 */}
          <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
            <p className="text-xs leading-relaxed text-muted-foreground">
              DuckTube 将强大的 yt-dlp 引擎封装进原生桌面应用：粘贴链接即可解析视频信息，按清晰度选择格式，无需接触命令行即可完成下载。
            </p>

            {/* 项目仓库 */}
            <button
              type="button"
              onClick={() => ipc.openUrl(REPO_URL)}
              className="flex w-full items-center justify-between gap-3 rounded-lg border bg-background/60 px-3 py-2.5 text-left transition-colors hover:bg-muted/60"
            >
              <span className="flex items-center gap-1.5 text-xs font-medium">
                <Github className="h-3.5 w-3.5 text-primary" />
                项目仓库
              </span>
              <span className="flex min-w-0 items-center gap-1 text-[11px] text-muted-foreground">
                <span className="truncate">github.com/Darcrandex/DuckTube</span>
                <ExternalLink className="h-3 w-3 shrink-0" />
              </span>
            </button>

            {/* 功能亮点 */}
            <section>
              <h3 className="mb-2.5 flex items-center gap-1.5 text-sm font-medium">
                <Sparkles className="h-3.5 w-3.5 text-primary" />
                功能亮点
              </h3>
              <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {FEATURES.map((f) => {
                  const Icon = f.icon;
                  return (
                    <li
                      key={f.title}
                      className="rounded-lg border bg-background/60 px-3 py-2.5"
                    >
                      <p className="flex items-center gap-1.5 text-xs font-medium">
                        <Icon className="h-3.5 w-3.5 shrink-0 text-primary" />
                        {f.title}
                      </p>
                      <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                        {f.desc}
                      </p>
                    </li>
                  );
                })}
              </ul>
            </section>

            {/* 开源致谢 */}
            <section className="rounded-lg border bg-muted/20 px-3 py-2.5">
              <p className="flex items-center gap-1.5 text-xs font-medium">
                <Heart className="h-3.5 w-3.5 text-primary" />
                开源致谢
              </p>
              <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                本站构建于以下优秀开源项目之上：
              </p>
              <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
                {LINKS.map((link) => (
                  <button
                    key={link.label}
                    type="button"
                    onClick={() => ipc.openUrl(link.url)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-primary underline-offset-2 hover:underline"
                  >
                    {link.label}
                    <ExternalLink className="h-3 w-3" />
                  </button>
                ))}
              </div>
            </section>
          </div>

          {/* 底部 */}
          <div className="flex items-center justify-between gap-3 border-t px-6 py-3">
            <span className="text-[11px] text-muted-foreground">DuckTube · v{version}</span>
            <span className="text-[11px] text-muted-foreground">Tauri 2 · React · TypeScript</span>
          </div>
        </div>
      </div>
    </>
  );
}
