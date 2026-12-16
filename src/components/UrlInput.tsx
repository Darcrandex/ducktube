import { useState, type FormEvent } from "react";
import { Loader2, Link2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ipc } from "@/lib/ipc";
import { useQueueStore } from "@/stores/queueStore";

export function UrlInput() {
  const [url, setUrl] = useState("");
  const parsing = useQueueStore((s) => s.parsing);
  const setParsing = useQueueStore((s) => s.setParsing);
  const setParsed = useQueueStore((s) => s.setParsed);
  const setParseError = useQueueStore((s) => s.setParseError);

  const handleParse = async (event?: FormEvent) => {
    event?.preventDefault();
    const trimmed = url.trim();
    if (!trimmed) return;
    setParsing(true);
    setParseError(null);
    setParsed(null);
    try {
      const info = await ipc.parseUrl(trimmed);
      setParsed(info);
    } catch (error) {
      setParseError(error instanceof Error ? error.message : String(error));
    } finally {
      setParsing(false);
    }
  };

  return (
    <form onSubmit={handleParse} className="flex w-full gap-2">
      <div className="relative flex-1">
        <Link2 className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="粘贴视频链接…"
          className="pl-9"
          disabled={parsing}
        />
      </div>
      <Button type="submit" disabled={parsing || !url.trim()}>
        {parsing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
        解析
      </Button>
    </form>
  );
}
