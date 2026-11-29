import { bytesToBase64 } from "./base64";

export interface NativeFile {
  path: string;
  name: string;
  base64: string;
}

interface TauriInternals {
  invoke?: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
  transformCallback?: (callback: (event: { payload: NativeFile }) => void) => number;
}

function bridge(): TauriInternals | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as unknown as { __TAURI_INTERNALS__?: TauriInternals }).__TAURI_INTERNALS__;
}

/** True only inside the desktop shell, where native file dialogs replace downloads. */
export function isNativeShell(): boolean {
  return typeof bridge()?.invoke === "function";
}

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const invoke = bridge()?.invoke;
  if (!invoke) throw new Error("The desktop file bridge is unavailable");
  return (await invoke(command, args)) as T;
}

/** The `.pdf`/`.md` handed to the app by Windows Explorer, with its real path. */
export async function nativeStartupFile(): Promise<NativeFile | null> {
  try {
    return await call<NativeFile | null>("get_startup_pdf");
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

export async function nativePickOpenFiles(): Promise<NativeFile[]> {
  const paths = await call<string[]>("pick_open_files");
  const files = await Promise.all(paths.map((path) => call<NativeFile>("read_file_bytes", { path })));
  return files.filter((file) => Boolean(file?.base64));
}

export async function nativePickSaveFile(defaultName: string, kind: "pdf" | "markdown"): Promise<string | null> {
  return call<string | null>("pick_save_file", { defaultName, kind });
}

/** Overwrites `path` through a temp sibling, never exposing a half-written PDF. */
export async function nativeWriteFile(path: string, bytes: Uint8Array): Promise<number> {
  return call<number>("write_file_atomic", { path, base64: bytesToBase64(bytes) });
}

/**
 * A file handed over by a second desktop launch. Returns an unlisten function,
 * or a no-op outside the shell.
 */
export async function nativeOpenFileListener(handler: (file: NativeFile) => void): Promise<() => void> {
  const internals = bridge();
  const invoke = internals?.invoke;
  const transformCallback = internals?.transformCallback;
  if (!invoke || !transformCallback) return () => {};
  const id = transformCallback((event) => {
    if (event?.payload?.base64) handler(event.payload);
  });
  let eventId: number;
  try {
    eventId = (await invoke("plugin:event|listen", {
      event: "pm:open-native-file",
      target: { kind: "WebviewWindow", label: "main" },
      handler: id,
    })) as number;
  } catch {
    return () => {};
  }
  return () => {
    void invoke("plugin:event|unlisten", { event: "pm:open-native-file", eventId }).catch(() => {});
  };
}

/**
 * The shell asks before closing a window with unsaved edits. Returns an unlisten
 * function, or a no-op outside the shell.
 */
export async function nativeCloseRequestedListener(handler: () => void): Promise<() => void> {
  const internals = bridge();
  const invoke = internals?.invoke;
  const transformCallback = internals?.transformCallback;
  if (!invoke || !transformCallback) return () => {};
  const id = transformCallback(() => handler());
  let eventId: number;
  try {
    eventId = (await invoke("plugin:event|listen", {
      event: "pm:close-requested",
      target: { kind: "WebviewWindow", label: "main" },
      handler: id,
    })) as number;
  } catch {
    return () => {};
  }
  return () => {
    void invoke("plugin:event|unlisten", { event: "pm:close-requested", eventId }).catch(() => {});
  };
}

/** Destroys the window after the user confirmed discarding unsaved edits. */
export async function nativeForceClose(): Promise<void> {
  await call<void>("force_close_window");
}
