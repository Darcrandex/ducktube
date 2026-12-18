import { useMemo, useState } from "react";
import { Download, Image as ImageIcon, Music2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useQueueStore } from "@/stores/queueStore";
import { ipc } from "@/lib/ipc";
import { cn, formatBytes, formatDuration } from "@/lib/utils";
import type { DownloadTask, VideoInfo } from "@/lib/types";

interface QualityOption {
  height: number;
  vbr: number | null;
  size: number | null;
  approximate: boolean;
}

// kbps × 秒 → 字节（kbps = 1000 bit/s，1 byte = 8 bit）
function estimateBytes(kbps: number, seconds: number): number {
  return Math.round((kbps * 1000 * seconds) / 8);
}

// 从原始流按分辨率去重成档位；每档保留码率最高的视频流用于展示。
// YouTube 的 DASH 流通常不带 filesize，这里用「码率 × 时长」估算；
// 由于最终输出是 视频+音频 合并的 MP4，估算时把最高码率音频也算进去。
function buildQualities(parsed: VideoInfo | null): QualityOption[] {
  if (!parsed) return [];
  const duration = parsed.duration ?? 0;

  // 对应下载选择器里的 ba[ext=m4a]：取最高码率音频流
  let audioVbr = 0;
  let audioSize: number | null = null;
  for (const f of parsed.formats) {
    if (f.vcodec === "none" && f.acodec !== "none") {
      const abr = f.abr ?? f.tbr ?? 0;
      if (abr > audioVbr) {
        audioVbr = abr;
        audioSize = f.filesize ?? f.filesizeApprox;
      }
    }
  }

  const byHeight = new Map<number, QualityOption>();
  for (const f of parsed.formats) {
    if (f.vcodec === "none" || !f.height) continue;
    const vbr = f.vbr ?? f.tbr;
    const prev = byHeight.get(f.height);
    if (!prev || (vbr ?? 0) > (prev.vbr ?? 0)) {
      const realSize = f.filesize ?? f.filesizeApprox;
      const videoSize =
        realSize ?? (vbr && duration > 0 ? estimateBytes(vbr, duration) : null);
      const audioPart =
        audioSize ?? (audioVbr > 0 && duration > 0 ? estimateBytes(audioVbr, duration) : 0);
      byHeight.set(f.height, {
        height: f.height,
        vbr,
        size: videoSize !== null ? videoSize + audioPart : null,
        approximate: !realSize || !audioSize,
      });
    }
  }
  return [...byHeight.values()].sort((a, b) => b.height - a.height);
}

// 视频：在所选分辨率内取最高码率；音频：取最高码率；统一合并为 mp4。
// 优先 h264(mp4)+aac(m4a) 组合保证 mp4 通用性，逐级降级兜底。
function buildFormatSelector(height: number | null): string {
  if (!height) return "bv*+ba/b";
  const cap = `height<=${height}`;
  return [
    `bv*[${cap}][ext=mp4]+ba[ext=m4a]`,
    `bv*[${cap}]+ba[ext=m4a]`,
    `bv*[${cap}]+ba`,
    `b[${cap}]`,
    "bv*+ba/b",
  ].join("/");
}

function bitrateLabel(vbr: number | null): string {
  if (!vbr || vbr <= 0) return "";
  return `${Math.round(vbr)} kbps`;
}

export function FormatSelector() {
  const parsed = useQueueStore((s) => s.parsed);
  const parseError = useQueueStore((s) => s.parseError);
  const addTask = useQueueStore((s) => s.addTask);
  const applyProgress = useQueueStore((s) => s.applyProgress);
  const [selectedHeight, setSelectedHeight] = useState<number | null>(null);

  const qualities = useMemo(() => buildQualities(parsed), [parsed]);
  const chosenHeight = selectedHeight ?? qualities[0]?.height ?? null;

  const handleDownload = async (kind: "video" | "audio") => {
    if (!parsed) return;
    const selector = kind === "audio" ? "ba[ext=m4a]/ba/b" : buildFormatSelector(chosenHeight);
    const suffix = kind === "audio" ? "（音频）" : "";
    const task: DownloadTask = {
      id: crypto.randomUUID(),
      url: parsed.webUrl,
      title: `${parsed.title}${suffix}`,
      thumbnail: parsed.thumbnail,
      videoId: parsed.id,
      formatSelector: selector,
      status: "queued",
      progress: 0,
      speed: null,
      eta: null,
      outputPath: null,
      error: null,
      createdAt: Date.now(),
      finishedAt: null,
    };
    addTask(task);
    try {
      await ipc.startDownload(
        task.id,
        task.url,
        task.title,
        task.formatSelector,
        task.thumbnail,
        task.videoId,
      );
    } catch (e) {
      applyProgress({
        taskId: task.id,
        status: "failed",
        progress: 0,
        speed: null,
        eta: null,
        error: `启动下载失败：${String(e)}`,
        outputPath: null,
      });
    }
  };

  if (parseError) {
    const cookieFailure =
      parseError.includes("读取浏览器 Cookies 失败") || parseError.includes("读取 Cookies 文件失败");
    // 非 YouTube / 格式错误的链接按失效处理，给出与解析失败不同的说明。
    const invalidLink =
      parseError.includes("仅支持 YouTube") || parseError.includes("链接格式不正确");
    return (
      <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-4 text-sm text-destructive">
        <p className="font-medium">{invalidLink ? "链接无效" : "解析失败"}</p>
        <p className="mt-1 break-words text-xs opacity-90">{parseError}</p>
        <p className="mt-2 text-xs opacity-70">
          {invalidLink
            ? "DuckTube 目前只支持 YouTube 视频，请粘贴 youtube.com 或 youtu.be 的视频链接。"
            : cookieFailure
              ? "请在设置中改用已登录 YouTube 的浏览器（Windows 上建议 Firefox）后重试，或运行环境检测查看详情。"
              : "请检查链接与网络，或在设置中运行环境检测。"}
        </p>
      </div>
    );
  }

  if (!parsed) return null;

  return (
    <div className="rounded-lg border bg-card p-4">
      <div className="mb-4 flex gap-4">
        <div className="flex h-24 w-40 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted">
          {parsed.thumbnail ? (
            <img src={parsed.thumbnail} alt="" className="h-full w-full object-cover" />
          ) : (
            <ImageIcon className="h-6 w-6 text-muted-foreground" />
          )}
        </div>
        <div className="min-w-0">
          <h2 className="break-words text-base font-medium leading-snug">{parsed.title}</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            {parsed.uploader ?? "未知作者"} · {formatDuration(parsed.duration)}
          </p>
        </div>
      </div>

      <div className="mb-2 flex items-center justify-between">
        <p className="text-sm font-medium">选择清晰度</p>
        <p className="text-[11px] text-muted-foreground">音频自动选最高码率 · 统一输出 MP4</p>
      </div>
      <div className="mb-4 max-h-48 overflow-y-auto rounded-md border">
        {qualities.length === 0 && (
          <p className="px-3 py-4 text-center text-xs text-muted-foreground">无可用的视频格式</p>
        )}
        {qualities.map((q) => {
          const selected = chosenHeight === q.height;
          return (
            <button
              key={q.height}
              onClick={() => setSelectedHeight(q.height)}
              aria-pressed={selected}
              className={cn(
                "flex w-full items-center justify-between border-l-2 px-3 py-2 text-left text-sm transition-colors",
                selected
                  ? "border-primary bg-primary/10 font-medium text-primary"
                  : "border-transparent hover:bg-muted",
              )}
            >
              <span>{q.height}p</span>
              <span className={cn("text-xs", selected ? "text-primary/80" : "text-muted-foreground")}>
                {bitrateLabel(q.vbr)}
                {q.size ? ` · ${q.approximate ? "约 " : ""}${formatBytes(q.size)}` : ""}
              </span>
            </button>
          );
        })}
      </div>

      <div className="flex gap-2">
        <Button onClick={() => handleDownload("video")} className="flex-1" disabled={!chosenHeight}>
          <Download className="h-4 w-4" />
          下载视频{chosenHeight ? ` ${chosenHeight}p` : ""}
        </Button>
        <Button variant="outline" onClick={() => handleDownload("audio")} title="仅下载音频">
          <Music2 className="h-4 w-4" />
          仅音频
        </Button>
      </div>
    </div>
  );
}
