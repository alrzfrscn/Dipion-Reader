import { Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useUIStore } from "../stores/useUIStore";

/** Delayed loading card for file opens; a fast open never flashes chrome. */
export function DocumentLoadingOverlay() {
  const openings = useUIStore((state) => state.openings);
  const busy = openings.length > 0;
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!busy) {
      setVisible(false);
      return;
    }
    const timer = window.setTimeout(() => setVisible(true), 120);
    return () => window.clearTimeout(timer);
  }, [busy]);

  const current = openings[openings.length - 1];
  if (!visible || !current) return null;

  return (
    <div
      className="document-loading-overlay glass-strong anim-in pointer-events-none fixed left-1/2 top-4 z-[240] flex w-[min(320px,calc(100vw-24px))] -translate-x-1/2 items-center gap-2.5 overflow-hidden rounded-xl px-3 py-2.5"
      role="status"
      aria-live="polite"
      aria-atomic="true"
    >
      <Loader2 size={16} strokeWidth={1.75} className="shrink-0 animate-spin motion-reduce:animate-none" style={{ color: "var(--accent)" }} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[12px] font-medium">{current.name}</div>
        <div className="truncate text-[10.5px] text-muted">{current.stage}</div>
      </div>
      <span className="absolute inset-x-0 bottom-0 h-px" style={{ background: "var(--accent)" }} aria-hidden="true" />
    </div>
  );
}
