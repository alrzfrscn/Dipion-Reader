import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Combine,
  CopyPlus,
  FileDown,
  FilePlus,
  FolderOpen,
  Pencil,
  PenLine,
  Play,
  Plus,
  Printer,
  Redo2,
  RefreshCw,
  Save,
  Settings,
  Undo2,
  X,
} from "lucide-react";
import { exportMarkdownAsPdf, printActiveDocument, printCurrentPage, saveActiveDocument, saveAuthoringWorkspace, saveMarkdownDocument, saveTabDocument } from "../lib/save";
import { dirtyOthersCount, needsDirtyConfirm } from "../lib/tabClose";
import { pickAndOpenDocuments } from "../lib/openFiles";
import { isMarkdownTab, type DocumentTab, type MarkdownDocument, type MarkdownMode } from "../lib/types";
import { authoringKindOf, type AuthoringKind } from "../authoring-core/tabs/types";
import { useContextMenuStore, keepsNativeMenu, type MenuEntry } from "../stores/useContextMenuStore";
import { usePrefsStore } from "../lib/prefs";
import { useDocStore } from "../stores/useDocStore";
import { useUIStore } from "../stores/useUIStore";
import { CombineModal } from "./CombineModal";
import { ZoomPill } from "./ZoomPill";

function FileAction({
  label,
  shortcut,
  icon,
  onClick,
  disabled = false,
  testId,
}: {
  label: string;
  shortcut?: string;
  icon: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  testId?: string;
}) {
  return (
    <button
      type="button"
      className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-[11.5px] hover:bg-[var(--hover)] disabled:pointer-events-none disabled:opacity-40"
      data-testid={testId}
      disabled={disabled}
      onClick={onClick}
    >
      <span className="text-muted">{icon}</span>
      <span className="flex-1">{label}</span>
      {shortcut && <span className="text-[10px] text-muted">{shortcut}</span>}
    </button>
  );
}

function PagePill() {
  // Primitive selectors only: a 690-page book must not rebuild this toolbar.
  const page = useDocStore((state) => state.page);
  const count = useDocStore((state) => {
    const tab = state.tabs.find((item) => item.id === state.activeId) ?? state.tabs[0];
    return tab?.pages.length ?? 0;
  });
  const setPage = useDocStore((state) => state.setPage);
  const current = Math.min(Math.max(1, page), Math.max(1, count));
  const [text, setText] = useState(String(current));

  useEffect(() => setText(String(current)), [current]);

  if (count === 0) return null;

  const commit = () => {
    const parsed = Number.parseInt(text, 10);
    const next = Number.isFinite(parsed) ? Math.min(Math.max(1, parsed), count) : current;
    setPage(next);
    setText(String(next));
  };

  return (
    <div className="pill">
      <button type="button" className="icon-btn h-7 w-7" aria-label="Previous page" disabled={current <= 1} onClick={() => setPage(current - 1)}>
        <ChevronLeft size={14} strokeWidth={1.75} />
      </button>
      <input
        className="h-7 w-[38px] min-w-0 rounded-md bg-transparent px-0.5 text-center text-[11.5px] font-medium tabular-nums outline-none"
        aria-label="Jump to page"
        inputMode="numeric"
        value={text}
        onChange={(event) => setText(event.target.value.replace(/[^0-9]/g, ""))}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            commit();
            event.currentTarget.blur();
          }
          if (event.key === "Escape") {
            setText(String(current));
            event.currentTarget.blur();
          }
        }}
      />
      <span className="whitespace-nowrap text-[11px] text-muted tabular-nums">/ {count}</span>
      <button type="button" className="icon-btn h-7 w-7" aria-label="Next page" disabled={current >= count} onClick={() => setPage(current + 1)}>
        <ChevronRight size={14} strokeWidth={1.75} />
      </button>
    </div>
  );
}

const MARKDOWN_MODES: { id: MarkdownMode; label: string }[] = [
  { id: "reader", label: "Reader" },
  { id: "split", label: "Split" },
  { id: "edit", label: "Edit" },
];

const AUTHORING_BADGES: Record<AuthoringKind, string> = {
  board: "wb",
  doc: "doc",
  sheet: "xls",
  deck: "ppt",
};

const AUTHORING_LABELS: Record<AuthoringKind, string> = {
  board: "Whiteboard",
  doc: "Document",
  sheet: "Workbook",
  deck: "Presentation",
};

function MarkdownPill({ tab }: { tab: DocumentTab & { markdown: MarkdownDocument } }) {
  return (
    <div className="flex items-center gap-1.5">
      <div className="pill" role="group" aria-label="Markdown mode">
        {MARKDOWN_MODES.map((mode) => (
          <button
            key={mode.id}
            type="button"
            className="h-7 rounded-lg px-2 text-[11px] font-medium"
            style={
              tab.markdown.mode === mode.id
                ? { background: "var(--accent)", color: "var(--accent-ink)" }
                : { color: "var(--muted)" }
            }
            aria-pressed={tab.markdown.mode === mode.id}
            onClick={() => useDocStore.getState().setMarkdownMode(tab.id, mode.id)}
          >
            {mode.label}
          </button>
        ))}
      </div>
      <button
        type="button"
        className="chip h-8 gap-1.5 px-2.5"
        title="Convert this Markdown note into an annotatable PDF tab"
        onClick={() => void exportMarkdownAsPdf(true)}
      >
        <PenLine size={13} strokeWidth={1.75} /> Annotate as PDF
      </button>
    </div>
  );
}

export function TopBar() {
  const tabs = useDocStore((state) => state.tabs);
  const activeId = useDocStore((state) => state.activeId);
  const setActive = useDocStore((state) => state.setActive);
  const closeTab = useDocStore((state) => state.closeTab);
  const setNewDocOpen = useUIStore((state) => state.setNewDocOpen);
  const setPresentation = useUIStore((state) => state.setPresentation);
  const setSettingsOpen = useUIStore((state) => state.setSettingsOpen);
  const saving = useUIStore((state) => state.saving);
  const autoSave = usePrefsStore((state) => state.autoSave);
  const setToast = useUIStore((state) => state.setToast);
  const hasTab = tabs.length > 0;
  const activeTab = tabs.find((tab) => tab.id === activeId) ?? tabs[0];
  const markdownTab = isMarkdownTab(activeTab);
  const authoringKind = authoringKindOf(activeTab);
  const authoringTab = authoringKind !== null;

  // An open canvas text/formula editor commits to its own tab on blur, so blur
  // it before the switch instead of letting the edit land on the new tab.
  const activateTab = (id: string) => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    setActive(id);
  };

  const [filesOpen, setFilesOpen] = useState(false);
  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const [combineOpen, setCombineOpen] = useState(false);
  const [confirmCloseTabId, setConfirmCloseTabId] = useState<string | null>(null);
  const [confirmCloseOthersKeepId, setConfirmCloseOthersKeepId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const renameCancelledRef = useRef(false);
  const filesRef = useRef<HTMLDivElement>(null);
  const newMenuRef = useRef<HTMLDivElement>(null);
  const tabStripRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!filesOpen && !newMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (filesRef.current?.contains(target)) return;
      if (newMenuRef.current?.contains(target)) return;
      setFilesOpen(false);
      setNewMenuOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [filesOpen, newMenuOpen]);

  const createAuthoring = (kind: AuthoringKind) => {
    setFilesOpen(false);
    setNewMenuOpen(false);
    useDocStore.getState().newAuthoringTab(kind);
  };

  const createMarkdown = () => {
    setFilesOpen(false);
    setNewMenuOpen(false);
    useDocStore.getState().newMarkdownTab();
  };

  const createFromTemplate = () => {
    setFilesOpen(false);
    setNewMenuOpen(false);
    setNewDocOpen(true);
  };

  const saveWorkspace = () => {
    setFilesOpen(false);
    setNewMenuOpen(false);
    void saveAuthoringWorkspace();
  };

  // A mouse wheel over the tab strip walks through tabs instead of the page.
  useEffect(() => {
    const strip = tabStripRef.current;
    if (!strip) return;
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
      event.preventDefault();
      strip.scrollLeft -= event.deltaY;
    };
    strip.addEventListener("wheel", onWheel, { passive: false });
    return () => strip.removeEventListener("wheel", onWheel);
  }, []);

  const closeWithUndo = (id: string) => {
    const tab = tabs.find((item) => item.id === id);
    if (!tab) return;
    closeTab(id);
    if (useDocStore.getState().lastClosedTab?.tab.id === id) {
      setToast(`Closed "${tab.title}"`, () => useDocStore.getState().undoCloseTab());
    }
  };

  // Dirty tabs confirm before closing; clean tabs close at once.
  const requestCloseTab = (tab: DocumentTab) => {
    if (needsDirtyConfirm(tab)) setConfirmCloseTabId(tab.id);
    else closeWithUndo(tab.id);
  };

  const requestCloseOthers = (keepId: string) => {
    if (dirtyOthersCount(tabs, keepId) > 0) setConfirmCloseOthersKeepId(keepId);
    else useDocStore.getState().closeOtherTabs(keepId);
  };

  const confirmTab = tabs.find((tab) => tab.id === confirmCloseTabId);
  const dirtyOthers = confirmCloseOthersKeepId ? dirtyOthersCount(tabs, confirmCloseOthersKeepId) : 0;

  useEffect(() => {
    if (!confirmCloseTabId && !confirmCloseOthersKeepId) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setConfirmCloseTabId(null);
        setConfirmCloseOthersKeepId(null);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [confirmCloseTabId, confirmCloseOthersKeepId]);

  const saveAndClose = async () => {
    if (!confirmTab) return;
    // Authoring tabs are saved with the workspace, not as a standalone file.
    const saved = authoringKindOf(confirmTab)
      ? await saveAuthoringWorkspace()
      : await saveTabDocument(confirmTab.id, "editable");
    if (saved) {
      setConfirmCloseTabId(null);
      closeWithUndo(confirmTab.id);
    }
  };

  const commitRename = (id: string) => {
    if (renameCancelledRef.current) {
      renameCancelledRef.current = false;
      setRenamingId(null);
      return;
    }
    useDocStore.getState().renameTab(id, renameDraft);
    setRenamingId(null);
  };

  const openTabMenu = (event: React.MouseEvent, tab: DocumentTab) => {
    if (keepsNativeMenu(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
    const doc = useDocStore.getState();
    const tabAuthoring = authoringKindOf(tab) !== null;
    useContextMenuStore.getState().openAt(event.clientX, event.clientY, tab.title, [
      {
        label: "Rename Tab...",
        icon: Pencil,
        onSelect: () => {
          renameCancelledRef.current = false;
          setRenamingId(tab.id);
          setRenameDraft(tab.title);
        },
      },
      ...(tabAuthoring
        ? [
            {
              label: "Save Workspace",
              icon: Save,
              shortcut: "Ctrl+S",
              onSelect: () => {
                activateTab(tab.id);
                void saveAuthoringWorkspace();
              },
            } satisfies MenuEntry,
          ]
        : [
            {
              label: "Save",
              icon: Save,
              shortcut: "Ctrl+S",
              onSelect: () => {
                activateTab(tab.id);
                void (isMarkdownTab(tab) ? saveMarkdownDocument() : saveActiveDocument("editable"));
              },
            } satisfies MenuEntry,
            {
              label: "Save As...",
              icon: Save,
              onSelect: () => {
                activateTab(tab.id);
                void (isMarkdownTab(tab) ? saveMarkdownDocument(true) : saveActiveDocument("editable", true));
              },
            } satisfies MenuEntry,
          ]),
      { label: "Duplicate Tab", icon: CopyPlus, onSelect: () => doc.duplicateTab(tab.id) },
      "divider",
      { label: "Close Tab", icon: X, onSelect: () => requestCloseTab(tab) },
      {
        label: "Close Other Tabs",
        icon: X,
        disabled: tabs.length <= 1,
        onSelect: () => requestCloseOthers(tab.id),
      },
    ]);
  };

  return (
    <>
      <header className="top-bar glass relative z-[120] flex h-14 shrink-0 items-center gap-2 border-x-0 border-t-0 px-2.5">
        <div ref={filesRef} className="relative">
          <button
            type="button"
            className="chip h-8 gap-1.5 px-2.5"
            aria-label="Files menu"
            aria-expanded={filesOpen}
            onClick={() => setFilesOpen((open) => !open)}
          >
            <FolderOpen size={14} strokeWidth={1.75} /> Files
          </button>
          {filesOpen && (
            <div className="menu-surface anim-in absolute left-0 top-[calc(100%+6px)] z-[100] w-[228px] rounded-xl p-1.5">
              <FileAction
                label="Open Document..."
                shortcut="Ctrl+O"
                icon={<FolderOpen size={13} />}
                onClick={() => {
                  setFilesOpen(false);
                  void pickAndOpenDocuments();
                }}
              />
              {authoringTab ? (
                <>
                  <FileAction
                    label="Save Workspace"
                    shortcut="Ctrl+S"
                    icon={<Save size={13} />}
                    onClick={saveWorkspace}
                  />
                  <div className="divider my-1" />
                  <FileAction
                    label="New Markdown Note..."
                    icon={<FilePlus size={13} />}
                    onClick={createMarkdown}
                  />
                  <FileAction
                    label="New Document from Template..."
                    icon={<FilePlus size={13} />}
                    onClick={createFromTemplate}
                  />
                </>
              ) : markdownTab ? (
                <>
                  <FileAction
                    label="Create Paper Document..."
                    icon={<FilePlus size={13} />}
                    onClick={() => {
                      setFilesOpen(false);
                      setNewDocOpen(true);
                    }}
                  />
                  <FileAction
                    label="New Markdown Note..."
                    icon={<FilePlus size={13} />}
                    onClick={() => {
                      setFilesOpen(false);
                      useDocStore.getState().newMarkdownTab();
                    }}
                  />
                  <FileAction
                    label="Combine PDF Documents..."
                    icon={<Combine size={13} />}
                    onClick={() => {
                      setFilesOpen(false);
                      setCombineOpen(true);
                    }}
                  />
                  <div className="divider my-1" />
                  <FileAction
                    label="Save Markdown"
                    shortcut="Ctrl+S"
                    icon={<Save size={13} />}
                    onClick={() => {
                      setFilesOpen(false);
                      void saveMarkdownDocument();
                    }}
                  />
                  <FileAction
                    label="Save As .md..."
                    icon={<Save size={13} />}
                    onClick={() => {
                      setFilesOpen(false);
                      void saveMarkdownDocument(true);
                    }}
                  />
                  <FileAction
                    label="Export as PDF..."
                    icon={<FileDown size={13} />}
                    onClick={() => {
                      setFilesOpen(false);
                      void exportMarkdownAsPdf(false);
                    }}
                  />
                  <div className="divider my-1" />
                  <FileAction
                    label="Print..."
                    shortcut="Ctrl+P"
                    icon={<Printer size={13} />}
                    onClick={() => {
                      setFilesOpen(false);
                      void printActiveDocument();
                    }}
                  />
                </>
              ) : (
                <>
                  <FileAction
                    label="Create Document..."
                    icon={<FilePlus size={13} />}
                    onClick={() => {
                      setFilesOpen(false);
                      setNewDocOpen(true);
                    }}
                  />
                  <FileAction
                    label="New Markdown Note..."
                    icon={<FilePlus size={13} />}
                    onClick={() => {
                      setFilesOpen(false);
                      useDocStore.getState().newMarkdownTab();
                    }}
                  />
                  <FileAction
                    label="Combine Documents..."
                    icon={<Combine size={13} />}
                    onClick={() => {
                      setFilesOpen(false);
                      setCombineOpen(true);
                    }}
                  />
                  <div className="divider my-1" />
                  <FileAction
                    label="Save"
                    shortcut="Ctrl+S"
                    icon={<Save size={13} />}
                    disabled={!hasTab}
                    onClick={() => {
                      setFilesOpen(false);
                      void saveActiveDocument("editable");
                    }}
                  />
                  <FileAction
                    label="Save As..."
                    icon={<Save size={13} />}
                    disabled={!hasTab}
                    onClick={() => {
                      setFilesOpen(false);
                      void saveActiveDocument("editable", true);
                    }}
                  />
                  <FileAction
                    label="Save Flattened PDF..."
                    icon={<FileDown size={13} />}
                    disabled={!hasTab}
                    onClick={() => {
                      setFilesOpen(false);
                      void saveActiveDocument("flattened");
                    }}
                  />
                  <div className="divider my-1" />
                  <FileAction
                    label="Print..."
                    shortcut="Ctrl+P"
                    icon={<Printer size={13} />}
                    disabled={!hasTab}
                    onClick={() => {
                      setFilesOpen(false);
                      void printActiveDocument();
                    }}
                  />
                  <FileAction
                    label="Print Current Page"
                    icon={<Printer size={13} />}
                    disabled={!hasTab}
                    onClick={() => {
                      setFilesOpen(false);
                      void printCurrentPage();
                    }}
                  />
                </>
              )}
            </div>
          )}
        </div>

        <div ref={newMenuRef} className="relative">
          <button
            type="button"
            className="chip h-8 gap-1.5 px-2.5"
            aria-label="New"
            aria-haspopup="menu"
            aria-expanded={newMenuOpen}
            data-testid="new-menu-button"
            onClick={() => setNewMenuOpen((open) => !open)}
          >
            <FilePlus size={14} strokeWidth={1.75} /> New
          </button>
          {newMenuOpen && (
            <div
              className="menu-surface anim-in absolute left-0 top-[calc(100%+6px)] z-[100] w-[232px] rounded-xl p-1.5"
              role="menu"
              aria-label="New"
            >
              {(["board", "doc", "sheet", "deck"] as const).map((kind) => (
                <FileAction
                  key={kind}
                  label={`New ${AUTHORING_LABELS[kind]}`}
                  icon={<Plus size={13} />}
                  testId={`new-${kind}`}
                  onClick={() => createAuthoring(kind)}
                />
              ))}
              <div className="divider my-1" />
              <FileAction
                label="New Markdown Note..."
                icon={<FilePlus size={13} />}
                testId="new-markdown"
                onClick={createMarkdown}
              />
              <FileAction
                label="New Document from Template..."
                icon={<FilePlus size={13} />}
                testId="new-template"
                onClick={createFromTemplate}
              />
            </div>
          )}
        </div>

        <div className="mx-0.5 h-7 w-px shrink-0 bg-[var(--border)]" />

        <div ref={tabStripRef} className="scroll-thin flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto pb-0.5">
          {tabs.map((tab) => {
            const selected = tab.id === activeId;
            return (
              <div
                key={tab.id}
                className={`group flex h-8 shrink-0 items-center gap-1 rounded-[10px] border pr-1 transition-colors ${
                  selected ? "border-[var(--border)] bg-[var(--glass-strong)] shadow-sm" : "border-transparent hover:bg-[var(--hover)]"
                }`}
                onContextMenu={(event) => openTabMenu(event, tab)}
              >
                {renamingId === tab.id ? (
                  <input
                    className="h-7 w-[150px] rounded-md border border-[var(--border)] bg-[var(--panel)] px-1.5 text-[11.5px] outline-none"
                    aria-label="Tab name"
                    value={renameDraft}
                    autoFocus
                    onFocus={(event) => event.currentTarget.select()}
                    onChange={(event) => setRenameDraft(event.target.value)}
                    onBlur={() => commitRename(tab.id)}
                    onKeyDown={(event) => {
                      event.stopPropagation();
                      if (event.key === "Enter") {
                        event.preventDefault();
                        commitRename(tab.id);
                      } else if (event.key === "Escape") {
                        event.preventDefault();
                        renameCancelledRef.current = true;
                        setRenamingId(null);
                      }
                    }}
                  />
                ) : (
                  <button
                    type="button"
                    className="max-w-[190px] truncate pl-2.5 pr-1 text-[11.5px] font-medium"
                    style={{ color: selected ? "var(--fg)" : "var(--muted)" }}
                    onClick={() => activateTab(tab.id)}
                    title={tab.dirty ? `${tab.title} (unsaved changes)` : tab.title}
                  >
                    {tab.dirty && (
                      <span
                        className="mr-1 inline-block h-1.5 w-1.5 rounded-full align-middle"
                        style={{ background: "var(--accent)" }}
                        aria-hidden="true"
                      />
                    )}
                    {isMarkdownTab(tab) && (
                      <span className="mr-1 rounded bg-[var(--active)] px-1 py-px text-[9px] uppercase text-muted">md</span>
                    )}
                    {(() => {
                      const kind = authoringKindOf(tab);
                      return kind ? (
                        <span
                          className="mr-1 rounded bg-[var(--active)] px-1 py-px text-[9px] uppercase text-muted"
                          data-testid={`tab-kind-${kind}`}
                        >
                          {AUTHORING_BADGES[kind]}
                        </span>
                      ) : null;
                    })()}
                    {tab.title}
                  </button>
                )}
                <button
                  type="button"
                  className="grid h-5 w-5 place-items-center rounded-md text-muted opacity-0 transition-opacity hover:bg-[var(--active)] hover:text-fg group-hover:opacity-100"
                  aria-label={`Close ${tab.title}`}
                  onClick={() => requestCloseTab(tab)}
                >
                  <X size={12} strokeWidth={2} />
                </button>
              </div>
            );
          })}
          <button
            type="button"
            className="icon-btn h-8 w-8 shrink-0"
            aria-label="Open document"
            title="Open PDF or Markdown file..."
            onClick={() => void pickAndOpenDocuments()}
          >
            <Plus size={16} strokeWidth={1.75} />
          </button>
        </div>

        {hasTab && !authoringTab &&
          (markdownTab ? (
            <div className="hidden sm:block">
              <MarkdownPill tab={activeTab} />
            </div>
          ) : (
            <div className="hidden sm:block">
              <PagePill />
            </div>
          ))}
        {hasTab && !authoringTab && (
          <div className="hidden md:block">
            <ZoomPill />
          </div>
        )}

        <div className="mx-0.5 hidden h-7 w-px bg-[var(--border)] sm:block" />

        <button
          type="button"
          className="icon-btn hidden sm:grid"
          aria-label="Undo"
          title="Undo (Ctrl+Z)"
          disabled={!hasTab}
          onClick={() => useDocStore.getState().undo()}
        >
          <Undo2 size={16} strokeWidth={1.75} />
        </button>
        <button
          type="button"
          className="icon-btn hidden sm:grid"
          aria-label="Redo"
          title="Redo (Ctrl+Y)"
          disabled={!hasTab}
          onClick={() => useDocStore.getState().redo()}
        >
          <Redo2 size={16} strokeWidth={1.75} />
        </button>
        <button
          type="button"
          className="icon-btn relative hidden sm:grid"
          aria-label={`${authoringTab ? "Save Workspace" : markdownTab ? "Save Markdown" : "Save editable PDF"}${autoSave && !authoringTab ? " · Auto Save is on" : ""}`}
          title={
            authoringTab
              ? "Save workspace (Ctrl+S)"
              : `${markdownTab ? "Save Markdown (Ctrl+S)" : "Save as PDF with editable annotations (Ctrl+S)"}${autoSave ? " · Auto Save is on" : ""}`
          }
          disabled={!hasTab || saving}
          onClick={() =>
            void (authoringTab
              ? saveAuthoringWorkspace()
              : markdownTab
                ? saveMarkdownDocument()
                : saveActiveDocument("editable"))
          }
        >
          <Save size={16} strokeWidth={1.75} />
          {autoSave && !authoringTab && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute bottom-[1px] right-[1px] grid h-[14px] w-[14px] place-items-center rounded-full"
              style={{
                background: "var(--surface-menu)",
                border: "1px solid var(--border)",
              }}
            >
              <RefreshCw
                size={10}
                strokeWidth={2.1}
                style={{ color: "var(--accent)" }}
                className={saving ? "pm-autosave-spin" : undefined}
              />
            </span>
          )}
        </button>
        {!authoringTab && (
          <button
            type="button"
            className="icon-btn hidden sm:grid"
            aria-label="Presentation mode"
            title="Presentation mode"
            disabled={!hasTab}
            onClick={() => setPresentation(true)}
          >
            <Play size={15} strokeWidth={1.75} />
          </button>
        )}
        <button
          type="button"
          className="icon-btn hidden sm:grid"
          aria-label="Settings"
          title="Settings (Ctrl+,)"
          onClick={() => setSettingsOpen(true)}
        >
          <Settings size={16} strokeWidth={1.75} />
        </button>
      </header>

      {confirmTab && (
        <div
          className="fixed inset-0 z-[200] flex items-center justify-center bg-black/25 p-4 backdrop-blur-[3px]"
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) setConfirmCloseTabId(null);
          }}
        >
          <div
            className="glass-strong anim-in w-full max-w-[380px] rounded-2xl p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Unsaved changes"
          >
            <h2 className="text-[14px] font-semibold tracking-[-0.01em]">Unsaved changes</h2>
            <p className="mt-1.5 text-[12px] leading-relaxed text-muted">
              &ldquo;{confirmTab.title}&rdquo; has unsaved changes. Save before closing?
            </p>
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <button type="button" className="chip h-8 px-3" onClick={() => setConfirmCloseTabId(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="chip h-8 px-3"
                style={{ color: "var(--danger)" }}
                onClick={() => {
                  setConfirmCloseTabId(null);
                  closeWithUndo(confirmTab.id);
                }}
              >
                Discard
              </button>
              <button
                type="button"
                className="h-8 rounded-[10px] px-3.5 text-[12px] font-semibold"
                style={{ background: "var(--accent)", color: "var(--accent-ink)" }}
                disabled={saving}
                onClick={() => void saveAndClose()}
              >
                Save &amp; Close
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmCloseOthersKeepId && dirtyOthers > 0 && (
        <div
          className="fixed inset-0 z-[200] flex items-center justify-center bg-black/25 p-4 backdrop-blur-[3px]"
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) setConfirmCloseOthersKeepId(null);
          }}
        >
          <div
            className="glass-strong anim-in w-full max-w-[380px] rounded-2xl p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Unsaved changes"
          >
            <h2 className="text-[14px] font-semibold tracking-[-0.01em]">Unsaved changes</h2>
            <p className="mt-1.5 text-[12px] leading-relaxed text-muted">
              {dirtyOthers} {dirtyOthers === 1 ? "tab has" : "tabs have"} unsaved changes. Discard{" "}
              {dirtyOthers === 1 ? "it" : "them"} and close the other tabs?
            </p>
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <button type="button" className="chip h-8 px-3" onClick={() => setConfirmCloseOthersKeepId(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="chip h-8 px-3"
                style={{ color: "var(--danger)" }}
                onClick={() => {
                  const keepId = confirmCloseOthersKeepId;
                  setConfirmCloseOthersKeepId(null);
                  useDocStore.getState().closeOtherTabs(keepId);
                }}
              >
                Discard &amp; Close Others
              </button>
            </div>
          </div>
        </div>
      )}

      <CombineModal open={combineOpen} onClose={() => setCombineOpen(false)} />
    </>
  );
}
