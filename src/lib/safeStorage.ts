/**
 * localStorage throws when the browser blocks storage (private windows, a
 * disabled cookie policy) or the quota is full. Settings are conveniences, so
 * a failed read is empty and a failed write is ignored.
 */
export function readStorage(key: string): string | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeStorage(key: string, value: string): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(key, value);
  } catch {
    // Best effort: the in-memory store stays authoritative for this session.
  }
}
