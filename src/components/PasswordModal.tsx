import { useEffect, useRef, useState } from "react";
import { Eye, EyeOff, Lock } from "lucide-react";
import { useUIStore } from "../stores/useUIStore";

/**
 * Transient password dialog for opening encrypted PDFs.
 * Keeps the entered password only in local component state and clears it on
 * submit, cancel, or unmount so it is never stored anywhere.
 */
export function PasswordModal() {
  const prompt = useUIStore((state) => state.passwordPrompt);
  const [value, setValue] = useState("");
  const [revealed, setRevealed] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setValue("");
    setRevealed(false);
    if (!prompt) return;
    const frame = window.requestAnimationFrame(() => inputRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [prompt]);

  useEffect(() => {
    if (!prompt) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setValue("");
      prompt.cancel();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [prompt]);

  if (!prompt) return null;

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const entered = value;
    setValue("");
    prompt.submit(entered);
  };

  const cancel = () => {
    setValue("");
    prompt.cancel();
  };

  return (
    <div className="fixed inset-0 z-[250] flex items-center justify-center bg-black/30 p-4 backdrop-blur-[3px]">
      <form
        className="glass-strong anim-in w-full max-w-[380px] rounded-2xl p-5"
        role="dialog"
        aria-modal="true"
        aria-label="Password required"
        onSubmit={submit}
      >
        <div className="flex items-start gap-3">
          <div
            className="grid h-9 w-9 shrink-0 place-items-center rounded-xl"
            style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
            aria-hidden="true"
          >
            <Lock size={17} strokeWidth={1.75} />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="text-[15px] font-semibold tracking-[-0.01em]">Password required</h2>
            <p className="mt-1 truncate text-[12px] text-muted" title={prompt.fileName}>
              {prompt.fileName} is encrypted. Enter its password to open it.
            </p>
          </div>
        </div>

        <div className="mt-4">
          <label htmlFor="pm-pdf-password" className="sr-only">
            PDF password
          </label>
          <div className="relative flex items-center">
            <input
              ref={inputRef}
              id="pm-pdf-password"
              type={revealed ? "text" : "password"}
              className="text-input h-9 pr-9 text-[13px]"
              placeholder="Enter password"
              autoComplete="off"
              spellCheck={false}
              value={value}
              onChange={(event) => setValue(event.target.value)}
            />
            <button
              type="button"
              className="absolute right-1.5 grid h-6 w-6 place-items-center rounded-md text-muted hover:bg-[var(--hover)] hover:text-[var(--fg)]"
              aria-label={revealed ? "Hide password" : "Show password"}
              onClick={() => setRevealed((current) => !current)}
            >
              {revealed ? <EyeOff size={14} strokeWidth={1.75} /> : <Eye size={14} strokeWidth={1.75} />}
            </button>
          </div>
          {prompt.incorrect && (
            <p className="mt-2 text-[11.5px] font-medium" role="alert" style={{ color: "var(--danger)" }}>
              Incorrect password. Please try again.
            </p>
          )}
        </div>

        <div className="mt-4 flex justify-end gap-2">
          <button type="button" className="chip" onClick={cancel}>
            Cancel
          </button>
          <button
            type="submit"
            className="chip"
            style={{ background: "var(--accent)", color: "var(--accent-ink)", borderColor: "transparent" }}
          >
            Unlock
          </button>
        </div>
      </form>
    </div>
  );
}
