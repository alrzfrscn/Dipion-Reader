export interface NativeFileMeta {
  /** Opaque handle for `read_file_raw` and the `pmpdf` protocol. */
  id: string;
  path: string;
  name: string;
  size: number;
  hasSidecar: boolean;
  /**
   * An incremental file: the sidecar from the tail, while `pmpdf` serves only
   * the clean base. Opening can then skip reading the file into the webview.
   */
  inlineSidecar?: string;
}

interface InvokeOptions {
  headers?: Record<string, string>;
}

interface TauriInternals {
  invoke?: (command: string, args?: unknown, options?: InvokeOptions) => Promise<unknown>;
  transformCallback?: (callback: (event: { payload: unknown }) => void) => number;
}

function bridge(): TauriInternals | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as unknown as { __TAURI_INTERNALS__?: TauriInternals }).__TAURI_INTERNALS__;
}

/** True only inside the desktop shell, where native file dialogs replace downloads. */
export function isNativeShell(): boolean {
  return typeof bridge()?.invoke === "function";
}

async function call<T>(command: string, args?: unknown, options?: InvokeOptions): Promise<T> {
  const invoke = bridge()?.invoke;
  if (!invoke) throw new Error("The desktop file bridge is unavailable");
  return (await invoke(command, args, options)) as T;
}

/** The `.pdf`/`.md` handed to the app by Windows Explorer, with its real path. */
export async function nativeStartupFile(): Promise<NativeFileMeta | null> {
  try {
    return await call<NativeFileMeta | null>("get_startup_pdf");
  } catch {
    return null;
  }
}

/** `--new` / `--print` / `--fullscreen`, or null outside the desktop shell. */
export async function nativeBootQuery(): Promise<string | null> {
  try {
    return await call<string>("get_boot_query");
  } catch {
    return null;
  }
}

export async function nativePickOpenFiles(): Promise<NativeFileMeta[]> {
  return call<NativeFileMeta[]>("pick_open_files");
}

export async function nativePickSaveFile(defaultName: string, kind: "pdf" | "markdown"): Promise<string | null> {
  return call<string | null>("pick_save_file", { defaultName, kind });
}

/** Raw bytes for export, print, duplicate and combine; never Base64. */
export async function nativeReadFile(id: string): Promise<Uint8Array> {
  const value = await call<ArrayBuffer | ArrayBufferView>("read_file_raw", { id });
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  throw new Error("The desktop shell returned an unexpected file payload");
}

/** Overwrites `path` through a temp sibling, never exposing a half-written PDF. */
export async function nativeWriteFile(path: string, bytes: Uint8Array): Promise<number> {
  return call<number>("write_file_atomic", bytes, {
    headers: { "x-file-path": encodeURIComponent(path) },
  });
}

/**
 * Appends an incremental update to the file behind `id`: the manifest JSON and
 * a tiny overlay PDF, framed as `[u32 LE manifest length][manifest][overlay]`.
 */
export async function nativeSaveIncremental(id: string, body: Uint8Array): Promise<number> {
  return call<number>("save_pdf_incremental", body, {
    headers: { "x-file-id": id },
  });
}

/** Registers a previously opened file again after a workspace restore. */
export async function restoreNativeFile(path: string): Promise<NativeFileMeta | null> {
  return call<NativeFileMeta | null>("restore_native_file", { path });
}

/** Frees the shell's file handle and any pre-save snapshot. */
export async function nativeReleaseFile(id: string): Promise<void> {
  await call<void>("release_native_file", { id });
}

function isWindows(): boolean {
  return typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent);
}

/** WebView2 maps custom protocols to `http://<scheme>.localhost`; WebKit uses the scheme. */
export function pmpdfUrl(id: string, windows = isWindows()): string {
  return windows
    ? `http://pmpdf.localhost/${encodeURIComponent(id)}`
    : `pmpdf://localhost/${encodeURIComponent(id)}`;
}

/** The disk-backed URL PDF.js streams through the `pmpdf` protocol. */
export function nativePdfUrl(id: string): string {
  return pmpdfUrl(id);
}

/** Subscribes to one shell event; returns an unlisten function, or a no-op outside the shell. */
async function nativeEventListener(event: string, handler: (payload: unknown) => void): Promise<() => void> {
  const internals = bridge();
  const invoke = internals?.invoke;
  const transformCallback = internals?.transformCallback;
  if (!invoke || !transformCallback) return () => {};
  const id = transformCallback((message) => handler(message?.payload));
  let eventId: number;
  try {
    eventId = (await invoke("plugin:event|listen", {
      event,
      target: { kind: "WebviewWindow", label: "main" },
      handler: id,
    })) as number;
  } catch {
    return () => {};
  }
  return () => {
    void invoke("plugin:event|unlisten", { event, eventId }).catch(() => {});
  };
}

/**
 * A file handed over by a second desktop launch. Returns an unlisten function,
 * or a no-op outside the shell.
 */
export async function nativeOpenFileListener(handler: (file: NativeFileMeta) => void): Promise<() => void> {
  return nativeEventListener("pm:open-native-file", (payload) => {
    const file = payload as NativeFileMeta | undefined;
    if (file?.id) handler(file);
  });
}

/**
 * The shell asks before closing a window with unsaved edits. Returns an unlisten
 * function, or a no-op outside the shell.
 */
export async function nativeCloseRequestedListener(handler: () => void): Promise<() => void> {
  return nativeEventListener("pm:close-requested", () => handler());
}

/** Opens an https URL in the system browser; the shell validates the scheme. */
export async function openExternalUrl(url: string): Promise<void> {
  if (isNativeShell()) {
    await call<void>("open_external_url", { url });
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

/** Destroys the window after the user confirmed discarding unsaved edits. */
export async function nativeForceClose(): Promise<void> {
  await call<void>("force_close_window");
}
