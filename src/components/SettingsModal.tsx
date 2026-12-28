import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Coffee,
  Command,
  Copy,
  Download,
  ExternalLink,
  FileText,
  HardDrive,
  Info,
  Keyboard,
  Moon,
  PenTool,
  RotateCcw,
  SlidersHorizontal,
  Sun,
  Upload,
  X,
} from "lucide-react";
import { MEASURE_UNITS, type MeasureUnit } from "../lib/measure";
import { openExternalUrl } from "../lib/nativeFiles";
import { usePrefsStore } from "../lib/prefs";
import {
  DEFAULT_SHORTCUTS,
  SHORTCUT_ACTIONS,
  SHORTCUT_LABELS,
  bindingFromEvent,
  detectConflicts,
  type ShortcutAction,
  useShortcutStore,
} from "../lib/shortcuts";
import { applyWorkspaceStores, downloadWorkspaceBackup, parseWorkspaceBackup, storageEstimate } from "../lib/storage";
import type { ThemeName } from "../lib/types";
import { useDocStore } from "../stores/useDocStore";
import { useToolStore } from "../stores/useToolStore";
import { useUIStore, type ViewMode } from "../stores/useUIStore";
import { useUpdaterStore } from "../lib/updater";
import { SectionTitle, Segmented, ToggleRow } from "./ui/controls";

const UNITS = MEASURE_UNITS.map((unit) => ({ value: unit.value as MeasureUnit, label: unit.label }));
const REPO_URL = "https://github.com/alrzfrscn/Dipion-Reader";

type SettingsTab = "general" | "pen" | "shortcuts" | "storage" | "about";

const TABS: { id: SettingsTab; label: string; icon: typeof SlidersHorizontal }[] = [
  { id: "general", label: "General", icon: SlidersHorizontal },
  { id: "pen", label: "Pen & Tools", icon: PenTool },
  { id: "shortcuts", label: "Keyboard Shortcuts", icon: Keyboard },
  { id: "storage", label: "Storage & Backup", icon: HardDrive },
  { id: "about", label: "About & Updates", icon: Info },
];

const THEMES: { id: ThemeName; label: string; icon: typeof Sun; bg: string; paper: string; accent: string }[] = [
  { id: "light", label: "Light", icon: Sun, bg: "#dfe5ef", paper: "#fffdf8", accent: "#0a84ff" },
  { id: "dark", label: "Dark", icon: Moon, bg: "#090b10", paper: "#f7f7f5", accent: "#0a84ff" },
  { id: "sepia", label: "Sepia", icon: Coffee, bg: "#efe4cf", paper: "#fffaf0", accent: "#b0552a" },
];

const VIEW_MODES: { value: ViewMode; label: string }[] = [
  { value: "one-page", label: "One page" },
  { value: "one-continuous", label: "One continuous" },
  { value: "two-continuous", label: "Two continuous" },
  { value: "two-page", label: "Two page" },
];

function megabytes(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function SettingsModal() {
  const open = useUIStore((state) => state.settingsOpen);
  const setOpen = useUIStore((state) => state.setSettingsOpen);
  const setToast = useUIStore((state) => state.setToast);
  const updateStatus = useUpdaterStore((state) => state.status);
  const updateVersion = useUpdaterStore((state) => state.version);
  const updateError = useUpdaterStore((state) => state.error);
  const checkForUpdates = useUpdaterStore((state) => state.checkForUpdates);
  const installUpdate = useUpdaterStore((state) => state.installUpdate);
  const theme = useUIStore((state) => state.theme);
  const setTheme = useUIStore((state) => state.setTheme);
  const viewMode = useUIStore((state) => state.viewMode);
  const setViewMode = useUIStore((state) => state.setViewMode);
  const auxLines = useUIStore((state) => state.auxLines);
  const toggleAuxLines = useUIStore((state) => state.toggleAuxLines);
  const setPaletteOpen = useUIStore((state) => state.setPaletteOpen);
  const map = useShortcutStore((state) => state.map);
  const bind = useShortcutStore((state) => state.bind);
  const reset = useShortcutStore((state) => state.reset);
  const autoSave = usePrefsStore((state) => state.autoSave);
  const scratchOut = usePrefsStore((state) => state.scratchOut);
  const touchDrawEnabled = usePrefsStore((state) => state.touchDrawEnabled);
  const measureUnit = usePrefsStore((state) => state.measureUnit);
  const snapshotDpi = usePrefsStore((state) => state.snapshotDpi);
  const setPrefs = usePrefsStore((state) => state.set);
  const sync = useToolStore((state) => state.sync);
  const setSync = useToolStore((state) => state.setSync);
  const [tab, setTab] = useState<SettingsTab>("general");
  const [recording, setRecording] = useState<ShortcutAction | null>(null);
  const [shortcutQuery, setShortcutQuery] = useState("");
  const [estimate, setEstimate] = useState<{ usage: number; quota: number } | null>(null);
  const importRef = useRef<HTMLInputElement>(null);

  const conflicts = useMemo(() => detectConflicts(map), [map]);
  const visibleShortcuts = useMemo(() => {
    const query = shortcutQuery.trim().toLowerCase();
    if (!query) return SHORTCUT_ACTIONS;
    return SHORTCUT_ACTIONS.filter((action) => SHORTCUT_LABELS[action].toLowerCase().includes(query));
  }, [shortcutQuery]);

  useEffect(() => {
    if (!open) {
      setRecording(null);
      return;
    }
    let alive = true;
    void storageEstimate().then((value) => {
      if (alive) setEstimate(value);
    });
    return () => {
      alive = false;
    };
  }, [open]);

  if (!open) return null;

  const exportBackup = async () => {
    const state = useDocStore.getState();
    try {
      await downloadWorkspaceBackup(state.tabs, state.activeId);
      setToast("Workspace backup downloaded");
    } catch (error) {
      setToast(`Could not export backup: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const importBackup = async (file: File) => {
    const parsed = parseWorkspaceBackup(await file.text());
    if (!parsed) {
      setToast("That file is not a Dipion Reader workspace backup");
      return;
    }
    await useDocStore.getState().restore(parsed.tabs, parsed.activeId);
    applyWorkspaceStores(parsed.stores);
    const extras = parsed.stores ? " with stamps, scales, shortcuts and preferences" : "";
    setToast(`Restored ${parsed.tabs.length} tab${parsed.tabs.length === 1 ? "" : "s"}${extras}`);
  };

  const quota = estimate && estimate.quota > 0 ? Math.min(100, (estimate.usage / estimate.quota) * 100) : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/25 px-4 pt-[8vh] backdrop-blur-[3px]"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) setOpen(false);
      }}
    >
      <div
        className="glass-strong anim-in flex max-h-[82vh] w-full max-w-[720px] flex-col overflow-hidden rounded-2xl"
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
      >
        <div className="flex items-center gap-2 border-b border-[var(--border)] px-4 py-3">
          <span className="text-[13.5px] font-semibold">Settings</span>
          <span className="text-[10.5px] text-muted">Preferences, shortcuts, storage and about</span>
          <button type="button" className="icon-btn ml-auto h-7 w-7" aria-label="Close settings" onClick={() => setOpen(false)}>
            <X size={14} />
          </button>
        </div>

        <div className="flex min-h-0 flex-1">
          <nav className="flex w-[170px] shrink-0 flex-col gap-1 border-r border-[var(--border)] p-2" aria-label="Settings sections">
            {TABS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[12px] font-medium"
                style={
                  tab === id
                    ? { background: "color-mix(in srgb, var(--accent) 16%, transparent)", color: "var(--accent)" }
                    : { color: "var(--muted)" }
                }
                aria-pressed={tab === id}
                onClick={() => setTab(id)}
              >
                <Icon size={14} strokeWidth={1.75} />
                {label}
              </button>
            ))}
          </nav>

          <div className="scroll-thin flex min-h-0 min-w-0 flex-1 flex-col gap-5 overflow-y-auto px-4 py-4">
            {tab === "general" && (
              <>
                <section className="flex flex-col gap-2.5">
                  <SectionTitle>Appearance</SectionTitle>
                  <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Theme">
                    {THEMES.map(({ id, label, icon: Icon, bg, paper, accent }) => {
                      const active = theme === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          onClick={() => setTheme(id)}
                          className="flex flex-col gap-1.5 rounded-xl border p-2 text-left"
                          style={{ borderColor: active ? "var(--accent)" : "var(--border)" }}
                        >
                          <span className="relative block h-12 overflow-hidden rounded-md" style={{ background: bg }}>
                            <span className="absolute inset-x-2.5 inset-y-1.5 rounded-[3px]" style={{ background: paper }} />
                            <span className="absolute left-3.5 top-2.5 h-1 w-6 rounded-full" style={{ background: accent, opacity: 0.75 }} />
                          </span>
                          <span className="flex items-center gap-1.5 text-[12px] font-medium">
                            <Icon size={13} strokeWidth={1.75} /> {label}
                            {active && (
                              <span
                                className="ml-auto rounded-full px-1.5 py-px text-[9.5px] font-semibold"
                                style={{ background: "var(--accent)", color: "var(--accent-foreground, #fff)" }}
                              >
                                Active
                              </span>
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <ToggleRow
                    label="Auto Save to file"
                    hint="Changes to opened or saved files are written back automatically with fast incremental updates; the sync arrows beside Save show when it runs."
                    checked={autoSave}
                    onChange={(checked) => setPrefs({ autoSave: checked })}
                  />
                </section>

                <section className="flex flex-col gap-2.5">
                  <SectionTitle>Workspace Defaults</SectionTitle>
                  <div className="field">
                    <span className="field-label">Default page view</span>
                    <Segmented value={viewMode} options={VIEW_MODES} onChange={(value) => setViewMode(value)} />
                  </div>
                  <ToggleRow
                    label="Show alignment guides"
                    hint="Draws the page's alignment grid while you position annotations."
                    checked={auxLines}
                    onChange={toggleAuxLines}
                  />
                </section>
              </>
            )}

            {tab === "pen" && (
              <section className="flex flex-col gap-2.5">
                <SectionTitle>Pen &amp; Tools</SectionTitle>
                <ToggleRow
                  label="Finger draws (disable palm rejection)"
                  hint="Off: touch pans the page and only pen or mouse draw."
                  checked={touchDrawEnabled}
                  onChange={(checked) => setPrefs({ touchDrawEnabled: checked })}
                />
                <ToggleRow
                  label="Scratch out to erase"
                  hint="A rapid scribble erases the annotations under it."
                  checked={scratchOut}
                  onChange={(checked) => setPrefs({ scratchOut: checked })}
                />
                <div className="field">
                  <span className="field-label">Tool properties</span>
                  <Segmented
                    value={sync ? "sync" : "separate"}
                    options={[
                      { value: "separate", label: "Separate" },
                      { value: "sync", label: "Synchronous" },
                    ]}
                    onChange={(value) => setSync(value === "sync")}
                  />
                  <p className="text-[10.5px] text-muted">Highlighter never syncs between tools.</p>
                </div>
                <div className="field">
                  <span className="field-label">Default measure unit</span>
                  <Segmented value={measureUnit} options={UNITS} onChange={(value) => setPrefs({ measureUnit: value })} />
                </div>
                <div className="field">
                  <span className="field-label">Snapshot resolution</span>
                  <Segmented
                    value={String(snapshotDpi)}
                    options={[
                      { value: "72", label: "72 DPI" },
                      { value: "150", label: "150 DPI" },
                      { value: "300", label: "300 DPI" },
                    ]}
                    onChange={(value) => setPrefs({ snapshotDpi: Number(value) as 72 | 150 | 300 })}
                  />
                </div>
              </section>
            )}

            {tab === "shortcuts" && (
              <section className="flex flex-col gap-2">
                <SectionTitle
                  aside={
                    <button type="button" className="chip h-6 px-2" onClick={() => reset()}>
                      <RotateCcw size={11} /> Reset all
                    </button>
                  }
                >
                  Keyboard shortcuts
                </SectionTitle>
                <input
                  value={shortcutQuery}
                  onChange={(event) => setShortcutQuery(event.target.value)}
                  placeholder="Search shortcuts"
                  aria-label="Search shortcuts"
                  className="oc-input h-8 w-full rounded-lg border border-[var(--border)] bg-transparent px-2.5 text-[11.5px] outline-none"
                />
                {conflicts.conflicting.size > 0 && (
                  <p className="flex items-start gap-1.5 rounded-lg px-2.5 py-2 text-[10.5px]" style={{ background: "var(--track)", color: "var(--warning, #b26a00)" }}>
                    <AlertTriangle size={13} className="mt-px shrink-0" /> A binding is claimed twice; the earlier action wins and the other is ignored.
                  </p>
                )}
                <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                  {visibleShortcuts.map((action) => {
                    const conflicting = conflicts.conflicting.has(action);
                    return (
                      <div
                        key={action}
                        className="flex items-center justify-between gap-2 rounded-lg border px-2 py-1.5"
                        style={{ borderColor: conflicting ? "var(--warning, #b26a00)" : "var(--border)" }}
                      >
                        <span className="min-w-0 truncate text-[11.5px]">{SHORTCUT_LABELS[action]}</span>
                        <span className="flex shrink-0 items-center gap-1">
                          <input
                            readOnly
                            value={recording === action ? "Press keys…" : map[action]}
                            aria-label={`${SHORTCUT_LABELS[action]} shortcut`}
                            onFocus={() => setRecording(action)}
                            onBlur={() => setRecording((current) => (current === action ? null : current))}
                            onKeyDown={(event) => {
                              event.stopPropagation();
                              if (event.key === "Escape") {
                                setRecording(null);
                                event.currentTarget.blur();
                                return;
                              }
                              event.preventDefault();
                              const binding = bindingFromEvent(event);
                              if (!binding) return;
                              bind(action, binding);
                              setRecording(null);
                              event.currentTarget.blur();
                            }}
                            className="w-[92px] cursor-pointer rounded-md border border-[var(--border)] bg-transparent px-1.5 py-0.5 text-center text-[10.5px] tabular-nums outline-none"
                          />
                          <button
                            type="button"
                            className="icon-btn h-5 w-5"
                            aria-label={`Reset ${SHORTCUT_LABELS[action]}`}
                            title={`Reset to ${DEFAULT_SHORTCUTS[action]}`}
                            onClick={() => reset(action)}
                          >
                            <RotateCcw size={10} />
                          </button>
                        </span>
                      </div>
                    );
                  })}
                </div>
                {visibleShortcuts.length === 0 && <p className="text-[10.5px] text-muted">No shortcuts match “{shortcutQuery}”.</p>}
                <p className="text-[10.5px] text-muted">
                  Click a binding and press the new keys. Clicking away keeps the current binding.
                </p>
                <button
                  type="button"
                  className="chip h-8 justify-center"
                  onClick={() => {
                    setOpen(false);
                    setPaletteOpen(true);
                  }}
                >
                  <Command size={13} /> Open Command Palette (Ctrl+K)
                </button>
              </section>
            )}

            {tab === "storage" && (
              <section className="flex flex-col gap-2">
                <SectionTitle
                  aside={
                    <span className="flex items-center gap-1">
                      <button type="button" className="chip h-6 px-2" onClick={exportBackup}>
                        <Download size={11} /> Export Backup
                      </button>
                      <button type="button" className="chip h-6 px-2" onClick={() => importRef.current?.click()}>
                        <Upload size={11} /> Import Backup
                      </button>
                    </span>
                  }
                >
                  Storage &amp; Backup
                </SectionTitle>
                <input
                  ref={importRef}
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  aria-label="Import workspace backup"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (file) void importBackup(file);
                  }}
                />
                {estimate ? (
                  <>
                    <div className="h-2 overflow-hidden rounded-full" style={{ background: "var(--track)" }}>
                      <div className="h-full rounded-full" style={{ width: `${Math.max(2, quota)}%`, background: "var(--accent)" }} />
                    </div>
                    <p className="text-[10.5px] text-muted">
                      Autosave uses {megabytes(estimate.usage)} of {megabytes(estimate.quota)} ({quota.toFixed(1)} %). Backups carry every
                      tab, its pages and annotations, plus custom stamps, calibrated scales, shortcuts, preferences and theme.
                    </p>
                  </>
                ) : (
                  <p className="text-[10.5px] text-muted">Storage quota is not reported by this browser.</p>
                )}
                <p className="text-[10.5px] text-muted">
                  Backup format v2: tabs, pages, annotations, custom stamps, calibrated scales, shortcuts, preferences and theme, with
                  recovery copies of every document.
                </p>
              </section>
            )}

            {tab === "about" && (
              <>
                <section className="flex items-start gap-3">
                  <span
                    className="grid h-11 w-11 shrink-0 place-items-center rounded-xl"
                    style={{ background: "color-mix(in srgb, var(--accent) 16%, transparent)", color: "var(--accent)" }}
                    aria-hidden="true"
                  >
                    <FileText size={20} strokeWidth={1.75} />
                  </span>
                  <span className="flex flex-col gap-0.5">
                    <span className="text-[15px] font-semibold">Dipion Reader</span>
                    <span className="text-[11px] text-muted">v1.0.0</span>
                    <span className="max-w-[420px] text-[11.5px] text-muted">
                      A calm, precise studio for reading, annotating and designing PDF pages.
                    </span>
                  </span>
                </section>

                <section className="flex flex-col gap-2">
                  <SectionTitle>GitHub Repository</SectionTitle>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="min-w-0 flex-1 truncate text-[11.5px] tabular-nums">{REPO_URL}</span>
                    <button
                      type="button"
                      className="chip h-7 px-2.5"
                      onClick={() => {
                        void openExternalUrl(REPO_URL).catch(() => setToast("Could not open the repository link"));
                      }}
                    >
                      <ExternalLink size={12} /> Open on GitHub
                    </button>
                    <button
                      type="button"
                      className="chip h-7 px-2.5"
                      onClick={() => {
                        void navigator.clipboard
                          ?.writeText(REPO_URL)
                          .then(() => setToast("Repository link copied"))
                          .catch(() => setToast("Could not copy the repository link"));
                      }}
                    >
                      <Copy size={12} /> Copy link
                    </button>
                  </div>
                </section>

                <section className="flex flex-col gap-2 rounded-xl border border-[var(--border)] p-3">
                  <span className="flex items-center gap-2">
                    <span className="text-[12.5px] font-semibold">Automatic Updates</span>
                    <span
                      className="rounded-full px-2 py-px text-[10px] font-medium"
                      style={{
                        background:
                          updateStatus === "available"
                            ? "color-mix(in srgb, var(--accent) 16%, transparent)"
                            : "var(--track)",
                        color: updateStatus === "available" ? "var(--accent)" : "var(--muted)",
                      }}
                    >
                      {updateStatus === "available" && `v${updateVersion} available`}
                      {updateStatus === "checking" && "Checking…"}
                      {updateStatus === "downloading" && "Downloading…"}
                      {updateStatus === "up-to-date" && "Up to date"}
                      {updateStatus === "ready" && "Restarting…"}
                      {updateStatus === "error" && "Error"}
                      {updateStatus === "idle" && "Active"}
                    </span>
                  </span>
                  <p className="text-[11.5px] text-muted">
                    Update source: <span className="tabular-nums">github.com/alrzfrscn/Dipion-Reader</span>. Dipion Reader checks
                    GitHub Releases automatically when launched.
                  </p>
                  {updateStatus === "error" && updateError && (
                    <p className="text-[11px]" style={{ color: "var(--danger)" }}>
                      {updateError}
                    </p>
                  )}
                  <span className="flex items-center gap-2">
                    <button
                      type="button"
                      className="chip h-7 px-2.5"
                      disabled={updateStatus === "checking" || updateStatus === "downloading"}
                      onClick={() => void checkForUpdates({ silent: false })}
                    >
                      {updateStatus === "checking" ? "Checking…" : "Check for Updates"}
                    </button>
                    {updateStatus === "available" && (
                      <button
                        type="button"
                        className="chip h-7 px-2.5"
                        style={{ background: "var(--accent)", color: "#fff", borderColor: "transparent" }}
                        onClick={() => void installUpdate()}
                      >
                        Install v{updateVersion}
                      </button>
                    )}
                  </span>
                </section>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
