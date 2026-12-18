export type SandboxLanguage = 'js' | 'javascript';

export interface SandboxLimits {
  /** Max wall-clock time in milliseconds (best-effort). */
  timeoutMs?: number;
  /** Max captured stdout characters. */
  maxOutputChars?: number;
}

export interface RunCodeRequest {
  language: SandboxLanguage | (string & {});
  code: string;
  input?: unknown;
  limits?: SandboxLimits;
}

export interface RunCodeResult {
  ok: boolean;
  stdout: string;
  result: unknown;
  error: string | null;
  durationMs: number;
}

export interface SandboxRuntime {
  runCode(request: RunCodeRequest): Promise<RunCodeResult>;
}

const DEFAULT_TIMEOUT_MS = 1000;
const DEFAULT_MAX_OUTPUT_CHARS = 16_384;

function clampInt(value: number | undefined, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const n = Math.trunc(value);
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

function truncate(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return text.slice(0, maxChars) + `\n...[truncated ${text.length - maxChars} chars]`;
}

function formatConsoleArgs(args: unknown[]): string {
  return args
    .map((a) => {
      if (typeof a === 'string') return a;
      try {
        return JSON.stringify(a);
      } catch {
        return String(a);
      }
    })
    .join(' ');
}

function makeConsole(stdout: string[], maxChars: number) {
  const push = (args: unknown[]) => {
    const currentLen = stdout.reduce((n, s) => n + s.length, 0);
    if (currentLen >= maxChars) return;
    stdout.push(formatConsoleArgs(args) + '\n');
  };
  return {
    log: (...args: unknown[]) => push(args),
    info: (...args: unknown[]) => push(args),
    warn: (...args: unknown[]) => push(args),
    error: (...args: unknown[]) => push(args),
  };
}

function isAllowedLanguage(language: string): language is SandboxLanguage {
  return language === 'js' || language === 'javascript';
}

/**
 * JS sandbox using an isolated Function with shadowed globals.
 * Safety is best-effort (not a security boundary for untrusted hostile code).
 * Timeout is best-effort: async work is raced; synchronous infinite loops cannot be interrupted.
 */
export class JsSandboxRuntime implements SandboxRuntime {
  async runCode(request: RunCodeRequest): Promise<RunCodeResult> {
    const started = Date.now();
    const timeoutMs = clampInt(request.limits?.timeoutMs, DEFAULT_TIMEOUT_MS, 1, 60_000);
    const maxOutputChars = clampInt(request.limits?.maxOutputChars, DEFAULT_MAX_OUTPUT_CHARS, 64, 1_000_000);

    const finish = (ok: boolean, result: unknown, error: string | null, stdoutBuf: string[]): RunCodeResult => ({
      ok,
      stdout: truncate(stdoutBuf.join(''), maxOutputChars),
      result,
      error,
      durationMs: Date.now() - started,
    });

    if (!isAllowedLanguage(request.language)) {
      return finish(false, undefined, `Unsupported language: ${String(request.language)}`, []);
    }
    if (typeof request.code !== 'string') {
      return finish(false, undefined, 'Code must be a string', []);
    }

    const stdout: string[] = [];
    const safeConsole = makeConsole(stdout, maxOutputChars);

    // Build a function with dangerous globals shadowed as parameters.
    // The code runs as the body of an async function so `return` works and
    // simple expressions/statements are both supported.
    const blockedNames = [
      'process',
      'fetch',
      'globalThis',
      'global',
      'self',
      'window',
      'require',
      'module',
      '__dirname',
      '__filename',
      'Buffer',
      'setTimeout',
      'setInterval',
      'setImmediate',
      'clearTimeout',
      'clearInterval',
      'clearImmediate',
      'XMLHttpRequest',
      'WebSocket',
      'Worker',
      'Function',
      'eval',
    ] as const;

    const makeRunner = (code: string) => {
      // Try as an expression first (so "1+1" works), fall back to statements.
      const bodies = [
        `"use strict"; return (\n${code}\n);`,
        `"use strict";\n${code}\n`,
      ];
      let lastErr: unknown;
      for (const body of bodies) {
        try {
          // eslint-disable-next-line no-new-func
          const fn = new Function(
            'input',
            'console',
            ...blockedNames,
            `return (async () => {\n${body}\n})();`,
          ) as (...args: unknown[]) => Promise<unknown>;
          return { fn, bodyUsed: body };
        } catch (err) {
          lastErr = err;
        }
      }
      throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
    };

    let runner: ((...args: unknown[]) => Promise<unknown>) | null = null;
    try {
      runner = makeRunner(request.code).fn;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return finish(false, undefined, `Compile error: ${msg}`, stdout);
    }

    const blockedValues = blockedNames.map((name) => {
      // Provide a harmless placeholder for globalThis-like names so code that
      // probes them sees undefined properties rather than the real object.
      if (name === 'globalThis' || name === 'global' || name === 'self' || name === 'window') {
        return undefined;
      }
      return undefined;
    });

    const exec = async (): Promise<unknown> => {
      // Call with shadowed globals as undefined.
      return runner!(request.input, safeConsole, ...blockedValues);
    };

    let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutHandle = setTimeout(() => {
        reject(new Error(`Timeout after ${timeoutMs}ms`));
      }, timeoutMs);
      // Do not keep the Node process alive just for the timeout.
      if (typeof (timeoutHandle as unknown as { unref?: () => void }).unref === 'function') {
        (timeoutHandle as unknown as { unref: () => void }).unref();
      }
    });

    try {
      const result = await Promise.race([exec(), timeoutPromise]);
      return finish(true, result, null, stdout);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return finish(false, undefined, msg, stdout);
    } finally {
      if (timeoutHandle !== undefined) clearTimeout(timeoutHandle);
    }
  }
}
