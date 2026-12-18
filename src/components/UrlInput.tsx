import { useRef, useState, type FormEvent } from "react";
import { Loader2, Link2, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ipc } from "@/lib/ipc";
import { checkYouTubeUrl, looksLikeUrl } from "@/lib/youtube";
import { useQueueStore } from "@/stores/queueStore";

export function UrlInput() {
  const [url, setUrl] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const parsing = useQueueStore((s) => s.parsing);
  const setParsing = useQueueStore((s) => s.setParsing);
  const setParsed = useQueueStore((s) => s.setParsed);
  const setParseError = useQueueStore((s) => s.setParseError);

  // 输入内容已经像一条链接但不是 YouTube 时，直接在输入框下方给出提示。
  const invalidHint = looksLikeUrl(url) ? checkYouTubeUrl(url) : null;
  const hintMessage = invalidHint && !invalidHint.ok ? invalidHint.message : null;

  const handleClear = () => {
    setUrl("");
    // 上一条链接的报错与当前输入无关，清掉避免残留。
    setParseError(null);
    inputRef.current?.focus();
  };

  const handleParse = async (event?: FormEvent) => {
    event?.preventDefault();
    const check = checkYouTubeUrl(url);
    if (!check.ok) {
      // 非 YouTube 链接按失效处理：不请求后端，直接给出原因。
      setParsing(false);
      setParsed(null);
      setParseError(check.message);
      return;
    }
    setParsing(true);
    setParseError(null);
    setParsed(null);
    try {
      const info = await ipc.parseUrl(check.url);
      setParsed(info);
    } catch (error) {
      setParseError(error instanceof Error ? error.message : String(error));
    } finally {
      setParsing(false);
    }
  };

  return (
    <form onSubmit={handleParse} className="w-full">
      <div className="flex w-full gap-2">
        <div className="relative flex-1">
          <Link2 className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            ref={inputRef}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="粘贴 YouTube 视频链接…"
            className="pl-9 pr-9"
            disabled={parsing}
            aria-invalid={hintMessage !== null}
          />
          {url.length > 0 && !parsing && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={handleClear}
              className="absolute right-1 top-1/2 h-7 w-7 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              aria-label="清空链接"
              title="清空"
            >
              <X className="h-4 w-4" />
            </Button>
          )}
        </div>
        <Button type="submit" disabled={parsing || !url.trim()}>
          {parsing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
          解析
        </Button>
      </div>
      {hintMessage && <p className="mt-2 text-xs text-destructive">{hintMessage}</p>}
    </form>
  );
}
