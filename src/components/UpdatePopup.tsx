import { Download, Loader2, RefreshCw, X } from "lucide-react";
import { useUpdaterStore } from "../lib/updater";

export function UpdatePopup() {
  const status = useUpdaterStore((s) => s.status);
  const version = useUpdaterStore((s) => s.version);
  const progress = useUpdaterStore((s) => s.progress);
  const error = useUpdaterStore((s) => s.error);
  const dismissed = useUpdaterStore((s) => s.dismissed);
  const installUpdate = useUpdaterStore((s) => s.installUpdate);
  const dismissPopup = useUpdaterStore((s) => s.dismissPopup);

  if (dismissed) return null;
  if (status !== "available" && status !== "downloading" && status !== "ready" && status !== "error") {
    return null;
  }

  return (
    <div
      className="fixed bottom-5 left-5 z-[155] w-[280px] max-w-[calc(100vw-2.5rem)]"
      role="status"
      aria-live="polite"
    >
      <div className="glass-strong flex flex-col gap-2.5 rounded-xl border border-[var(--border)] p-3 shadow-lg">
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="text-[12.5px] font-semibold">
              {status === "available" && `Update available: v${version}`}
              {status === "downloading" && `Downloading v${version}…`}
              {status === "ready" && "Restarting to apply update…"}
              {status === "error" && "Update failed"}
            </span>
            <span className="text-[11px] text-muted">
              {status === "available" && "A new version of Dipion Reader is ready to install."}
              {status === "downloading" &&
                (progress !== null ? `${progress}% complete` : "Downloading update package…")}
              {status === "ready" && "The app will reopen automatically."}
              {status === "error" && (error ?? "Could not install the update.")}
            </span>
          </div>
          {status !== "downloading" && status !== "ready" && (
            <button
              type="button"
              className="icon-btn -mr-1 -mt-1 h-6 w-6 shrink-0"
              aria-label="Dismiss update notification"
              onClick={dismissPopup}
            >
              <X size={13} />
            </button>
          )}
        </div>

        {status === "downloading" && (
          <div className="h-1.5 overflow-hidden rounded-full" style={{ background: "var(--track)" }}>
            <div
              className="h-full rounded-full transition-all duration-150"
              style={{
                width: `${progress ?? 35}%`,
                background: "var(--accent)",
              }}
            />
          </div>
        )}

        {status === "available" && (
          <div className="flex items-center justify-end gap-1.5">
            <button type="button" className="chip h-7 px-2.5 text-[11px]" onClick={dismissPopup}>
              Later
            </button>
            <button
              type="button"
              className="chip h-7 px-2.5 text-[11px] font-medium"
              style={{ background: "var(--accent)", color: "#fff", borderColor: "transparent" }}
              onClick={() => void installUpdate()}
            >
              <Download size={12} /> Update now
            </button>
          </div>
        )}

        {status === "downloading" && (
          <div className="flex items-center gap-1.5 text-[11px] text-muted">
            <Loader2 size={12} className="animate-spin" />
            <span>Please keep Dipion Reader open</span>
          </div>
        )}

        {status === "ready" && (
          <div className="flex items-center gap-1.5 text-[11px] text-muted">
            <RefreshCw size={12} className="animate-spin" />
            <span>Installing…</span>
          </div>
        )}
      </div>
    </div>
  );
}
