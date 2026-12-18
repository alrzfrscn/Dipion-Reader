import { describe, expect, it } from 'vitest';
import { JsSandboxRuntime } from '../../src/authoring-core/sandbox/runtime';
import type { SandboxRuntime } from '../../src/authoring-core/sandbox/runtime';

describe('JsSandboxRuntime', () => {
  it('runs a simple expression', async () => {
    const rt: SandboxRuntime = new JsSandboxRuntime();
    const res = await rt.runCode({ language: 'js', code: '1 + 2 + 3' });
    expect(res.ok).toBe(true);
    expect(res.result).toBe(6);
    expect(res.error).toBeNull();
    expect(res.durationMs).toBeGreaterThanOrEqual(0);
  });

  it('captures console output and returns result', async () => {
    const rt = new JsSandboxRuntime();
    const res = await rt.runCode({
      language: 'javascript',
      code: 'console.log("hello"); return 42;',
    });
    expect(res.ok).toBe(true);
    expect(res.result).toBe(42);
    expect(res.stdout).toContain('hello');
  });

  it('passes input to the sandboxed code', async () => {
    const rt = new JsSandboxRuntime();
    const res = await rt.runCode({
      language: 'js',
      code: 'return input.x * 2;',
      input: { x: 21 },
    });
    expect(res.ok).toBe(true);
    expect(res.result).toBe(42);
  });

  it('blocks access to process (best effort)', async () => {
    const rt = new JsSandboxRuntime();
    const res = await rt.runCode({
      language: 'js',
      code: 'return process.pid;',
    });
    expect(res.ok).toBe(false);
    expect(res.error).toBeTruthy();
    expect(String(res.error)).toMatch(/process|Cannot read|undefined/i);
  });

  it('blocks access to globalThis.fetch (best effort)', async () => {
    const rt = new JsSandboxRuntime();
    const res = await rt.runCode({
      language: 'js',
      code: 'return globalThis.fetch("https://example.com");',
    });
    expect(res.ok).toBe(false);
    expect(res.error).toBeTruthy();
  });

  it('handles timeout (best effort)', async () => {
    const rt = new JsSandboxRuntime();
    const res = await rt.runCode({
      language: 'js',
      // Never resolves; timeout race should reject.
      code: 'return new Promise(() => {});',
      limits: { timeoutMs: 30 },
    });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/Timeout/);
    expect(res.durationMs).toBeGreaterThanOrEqual(20);
  });

  it('handles runtime errors', async () => {
    const rt = new JsSandboxRuntime();
    const res = await rt.runCode({
      language: 'js',
      code: 'throw new Error("boom");',
    });
    expect(res.ok).toBe(false);
    expect(res.error).toContain('boom');
    expect(res.result).toBeUndefined();
  });

  it('rejects unsupported language', async () => {
    const rt = new JsSandboxRuntime();
    const res = await rt.runCode({
      language: 'python',
      code: 'print(1)',
    });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/Unsupported language/);
  });
});
