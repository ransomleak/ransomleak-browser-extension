// Custom patterns off the page: worker host time limit, service-worker relay and blocklist.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installChrome, type ChromeStub } from './chrome-stub.ts';
import { createPatternHost, PATTERN_TIMEOUT_MS, type WorkerLike } from '../src/offscreen/host.ts';
import { compilePattern, matchPattern } from '../src/offscreen/matcher.ts';
import { customPatternCheck, fnv, PATTERN_TIMEOUTS_BY_PATTERN_KEY, PATTERN_TIMEOUTS_KEY } from '../src/background/patterns.ts';

const SLOW = 'SLOW\\d';
/** A stand-in worker: reports ready, then answers with the real matcher, or never for SLOW (a hang). */
function fakeWorker(log: string[] = []) {
  const w: WorkerLike & { terminated: boolean } = {
    terminated: false,
    onmessage: null,
    postMessage(m) {
      log.push(m.pattern);
      queueMicrotask(() => {
        w.onmessage?.({ data: { id: m.id, ready: true } } as MessageEvent);
        if (m.pattern !== SLOW) w.onmessage?.({ data: { id: m.id, match: matchPattern(compilePattern(m.pattern), m.text) } } as MessageEvent);
      });
    },
    terminate() { w.terminated = true; },
  };
  return w;
}

describe('pattern worker host', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('relays a match and a miss as booleans', async () => {
    const host = createPatternHost(() => fakeWorker());
    expect(await host.check(['ACME-\\d{4}'], 'ticket acme-1234')).toEqual({ match: true, timedOut: [] });
    expect(await host.check(['ACME-\\d{4}'], 'nothing here')).toEqual({ match: false, timedOut: [] });
  });

  it('a slow pattern is terminated, fails closed, and a fast pattern after it is still evaluated', async () => {
    vi.useFakeTimers();
    const made: ReturnType<typeof fakeWorker>[] = [];
    const sent: string[] = [];
    const host = createPatternHost(() => { const w = fakeWorker(sent); made.push(w); return w; });
    const p = host.check([SLOW, 'fast\\d'], 'fast1');
    await vi.advanceTimersByTimeAsync(PATTERN_TIMEOUT_MS + 1);
    expect(await p).toEqual({ match: true, timedOut: [0] });
    expect(made[0]!.terminated).toBe(true);
    expect(sent).toEqual([SLOW, 'fast\\d']); // the fast one ran, on a fresh worker
    expect(made).toHaveLength(2);
  });

  it('keeps unsafePattern as the first filter', () => {
    expect(['(a+)+$', 'ok\\d', '('].map((p) => compilePattern(p) !== null)).toEqual([false, true, false]);
  });
});

describe('custom-pattern-check relay (service worker)', () => {
  let chrome: ChromeStub & { offscreen?: unknown };
  const patterns = [{ label: 'ticket', pattern: 'ACME-\\d{4}' }];
  beforeEach(() => {
    chrome = installChrome();
    chrome.storage.local.reset({ policy: { aiDataGuard: { categories: {}, customKeywords: [], customPatterns: patterns } } });
    (chrome as any).offscreen = { createDocument: vi.fn(async () => {}) };
    (chrome.runtime as any).getContexts = vi.fn(async () => []);
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('creates the offscreen document and returns the match', async () => {
    chrome.runtime.sendMessage.mockImplementation((async () => ({ match: true, timedOut: [] })) as any);
    expect(await customPatternCheck({ text: 'acme-1234' })).toEqual({ match: true });
    expect((chrome as any).offscreen.createDocument).toHaveBeenCalledWith(expect.objectContaining({ reasons: ['WORKERS'] }));
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: 'offscreen-pattern-check', patterns: ['ACME-\\d{4}'], text: 'acme-1234' });
  });

  it('repeated timeouts on many inputs: match every time, the pattern is never dropped, counted per pattern', async () => {
    chrome.storage.local.reset({ policy: { aiDataGuard: { categories: {}, customKeywords: [], customPatterns: [{ label: 's', pattern: SLOW }, ...patterns] } } });
    const host = createPatternHost(() => fakeWorker());
    vi.useFakeTimers();
    chrome.runtime.sendMessage.mockImplementation(((m: any) => host.check(m.patterns, m.text)) as any);
    for (let i = 0; i < 6; i++) {
      const r = customPatternCheck({ text: `input ${i}` });
      await vi.advanceTimersByTimeAsync(PATTERN_TIMEOUT_MS + 1);
      expect(await r).toEqual({ match: true });
      expect(chrome.runtime.sendMessage).toHaveBeenLastCalledWith(expect.objectContaining({ patterns: [SLOW, 'ACME-\\d{4}'] }));
    }
    vi.useRealTimers();
    expect(chrome.storage.local.dump[PATTERN_TIMEOUTS_KEY]).toBe(6);
    expect(chrome.storage.local.dump[PATTERN_TIMEOUTS_BY_PATTERN_KEY]).toEqual({ [fnv(SLOW)]: 6 });
    const stored = JSON.stringify(chrome.storage.local.dump) + JSON.stringify(chrome.storage.session.dump);
    expect(stored).not.toContain('input');
  });

  it('without the offscreen API (older browser) patterns are skipped', async () => {
    delete (chrome as any).offscreen;
    expect(await customPatternCheck({ text: 'acme-1234' })).toEqual({ match: false });
    expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
  });
});
