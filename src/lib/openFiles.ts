import { useDocStore } from "../stores/useDocStore";
import { useUIStore } from "../stores/useUIStore";
import {
  isNativeShell,
  nativePickOpenFiles,
  nativeReadFile,
  nativeReleaseFile,
  type NativeFileMeta,
} from "./nativeFiles";
import type { SaveFileHandle } from "./save";

interface OpenFileHandle extends SaveFileHandle {
  getFile: () => Promise<File>;
}

interface OpenPickerWindow {
  showOpenFilePicker?: (options: {
    multiple?: boolean;
    types?: { description: string; accept: Record<string, string[]> }[];
  }) => Promise<OpenFileHandle[]>;
}

const MARKDOWN_NAME = /\.(md|markdown)$/i;
const PDF_NAME = /\.pdf$/i;

function isMarkdown(file: File): boolean {
  return MARKDOWN_NAME.test(file.name) || file.type === "text/markdown";
}

function isPdf(file: File): boolean {
  return PDF_NAME.test(file.name) || file.type === "application/pdf";
}

/** Opens one picked or dropped file; a browser handle makes Ctrl+S save in place. */
export async function openDocumentFile(file: File, handle?: SaveFileHandle): Promise<void> {
  if (isMarkdown(file)) await useDocStore.getState().openMarkdownFile(file, undefined, handle);
  else if (isPdf(file)) await useDocStore.getState().openPdfFile(file, undefined, handle);
  else useUIStore.getState().setToast("Only PDF and Markdown files can be opened");
}

/** Opens one file the desktop shell already registered, without a Base64 copy. */
export async function openNativeFile(file: NativeFileMeta): Promise<void> {
  const opening = useUIStore.getState().beginOpening(file.name, "Opening file…");
  try {
    if (MARKDOWN_NAME.test(file.name)) {
      const bytes = await nativeReadFile(file.id);
      useDocStore.getState().openMarkdownText(new TextDecoder().decode(bytes), file.name, file.path);
      // A Markdown tab keeps its text, not the shell handle.
      void nativeReleaseFile(file.id).catch(() => {});
      return;
    }
    await useDocStore.getState().openNativePdf(file);
  } finally {
    useUIStore.getState().endOpening(opening);
  }
}

/**
 * Open Document entry point for every surface. The desktop shell and Chromium
 * hand back a writable path/handle; older browsers fall back to the file input.
 */
export async function pickAndOpenDocuments(): Promise<void> {
  if (isNativeShell()) {
    try {
      for (const file of await nativePickOpenFiles()) await openNativeFile(file);
    } catch (error) {
      useUIStore.getState().setToast(`Could not open: ${error instanceof Error ? error.message : String(error)}`);
    }
    return;
  }
  const picker = typeof window === "undefined" ? undefined : (window as unknown as OpenPickerWindow).showOpenFilePicker;
  if (typeof picker === "function") {
    try {
      const handles = await picker({
        multiple: true,
        types: [
          { description: "PDF document", accept: { "application/pdf": [".pdf"] } },
          { description: "Markdown document", accept: { "text/markdown": [".md", ".markdown"] } },
        ],
      });
      for (const handle of handles) await openDocumentFile(await handle.getFile(), handle);
      return;
    } catch (error) {
      if ((error as DOMException | undefined)?.name === "AbortError") return;
    }
  }
  document.getElementById("pm-pdf-input")?.click();
}
