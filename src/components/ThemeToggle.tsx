import { useEffect, useRef, useState } from "react";
import { Check, Monitor, Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ipc } from "@/lib/ipc";
import type { AppSettings } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useSettingsStore } from "@/stores/settingsStore";

const options = [
  { value: "light", label: "浅色", icon: Sun },
  { value: "dark", label: "深色", icon: Moon },
  { value: "system", label: "跟随系统", icon: Monitor },
] as const;

type ThemeValue = (typeof options)[number]["value"];

export function ThemeToggle() {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const settings = useSettingsStore((s) => s.settings);
  const loaded = useSettingsStore((s) => s.loaded);
  const patch = useSettingsStore((s) => s.patch);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const current = options.find((option) => option.value === settings.theme) ?? options[2];
  const CurrentIcon = current.icon;

  const choose = async (value: ThemeValue) => {
    setOpen(false);
    if (value === settings.theme || saving || !loaded) return;

    const previous = settings.theme;
    patch({ theme: value });
    setSaving(true);
    try {
      // 只把主题变更写回后端，不顺带保存设置抽屉里尚未保存的改动。
      const persisted = await ipc.getSettings();
      await ipc.saveSettings({ ...(persisted as AppSettings), theme: value });
    } catch (error) {
      patch({ theme: previous });
      console.error("保存主题失败", error);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <Button
        variant="ghost"
        size="icon"
        title={`主题：${current.label}`}
        aria-label={`主题：${current.label}`}
        disabled={!loaded || saving}
        onClick={() => setOpen((value) => !value)}
      >
        <CurrentIcon className="h-4 w-4 text-primary" />
      </Button>

      {open && (
        <div className="absolute right-0 top-full z-50 mt-2 w-32 rounded-md border bg-card p-1 shadow-lg">
          {options.map((option) => {
            const Icon = option.icon;
            const active = settings.theme === option.value;
            return (
              <button
                key={option.value}
                type="button"
                className={cn(
                  "flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs",
                  active
                    ? "bg-muted text-foreground"
                    : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                )}
                onClick={() => choose(option.value)}
              >
                <Icon className="h-3.5 w-3.5" />
                <span className="flex-1">{option.label}</span>
                {active && <Check className="h-3.5 w-3.5 text-primary" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
