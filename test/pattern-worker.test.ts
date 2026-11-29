// Custom patterns off the page: worker host time limit, service-worker relay and blocklist.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installChrome, type ChromeStub } from './chrome-stub.ts';
import { createPatternHost, PATTERN_TIMEOUT_MS, type WorkerLike } from '../src/offscreen/host.ts';
import { compilePatterns, matchPatterns } from '../src/offscreen/matcher.ts';
import { customPatternCheck, fnv, PATTERN_BLOCK_KEY, PATTERN_TIMEOUTS_KEY } from '../src/background/patterns.ts';

/** A stand-in worker: answers with the real matcher, or never (hang = catastrophic pattern). */
function fakeWorker(hang: boolean) {
  const w: WorkerLike & { terminated: boolean } = {
    terminated: false,
    onmessage: null,
    postMessage(m) {
      if (hang) { queueMicrotask(() => w.onmessage?.({ data: { id: m.id, running: 0 } } as MessageEvent)); return; }
      queueMicrotask(() => w.onmessage?.({ data: { id: m.id, match: matchPatterns(compilePatterns(m.patterns), m.text) } } as MessageEvent));
    },
    terminate() { w.terminated = true; },
  };
  return w;
}

describe('pattern worker host', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('relays a match and a miss as booleans', async () => {
    const host = createPatternHost(() => fakeWorker(false));
    expect(await host.check(['ACME-\\d{4}'], 'ticket acme-1234')).toEqual({ match: true, timedOut: false });
    expect(await host.check(['ACME-\\d{4}'], 'nothing here')).toEqual({ match: false, timedOut: false });
  });

  it('terminates a worker that overruns the limit, answers no match and recreates it', async () => {
    vi.useFakeTimers();
    const made: ReturnType<typeof fakeWorker>[] = [];
    let hang = true;
    const host = createPatternHost(() => { const w = fakeWorker(hang); made.push(w); return w; });
    const p = host.check(['x'], 'x');
    await vi.advanceTimersByTimeAsync(PATTERN_TIMEOUT_MS);
    expect(await p).toEqual({ match: false, timedOut: true, index: 0 });
    expect(made[0]!.terminated).toBe(true);
    hang = false;
    const q = host.check(['x'], 'x');
    await vi.advanceTimersByTimeAsync(1);
    expect(await q).toEqual({ match: true, timedOut: false });
    expect(made).toHaveLength(2);
  });

  it('keeps unsafePattern as the first filter', () => {
    expect(compilePatterns(['(a+)+$', 'ok\\d', '(']).map((r) => r !== null)).toEqual([false, true, false]);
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
    chrome.runtime.sendMessage.mockImplementation((async () => ({ match: true, timedOut: false })) as any);
    expect(await customPatternCheck({ text: 'acme-1234' })).toEqual({ match: true });
    expect((chrome as any).offscreen.createDocument).toHaveBeenCalledWith(expect.objectContaining({ reasons: ['WORKERS'] }));
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: 'offscreen-pattern-check', patterns: ['ACME-\\d{4}'], text: 'acme-1234' });
  });

  const SLOW = 'SLOW\\d';
  const withSlow = () => chrome.storage.local.reset({ policy: { aiDataGuard: { categories: {}, customKeywords: [], customPatterns: [{ label: 's', pattern: SLOW }, ...patterns] } } });
  /** The offscreen side: pattern SLOW (when sent) always times out at its index; otherwise real matching. */
  const offscreen = () => chrome.runtime.sendMessage.mockImplementation((async (m: any) => {
    const i = m.patterns.indexOf(SLOW);
    if (i >= 0) return { match: false, timedOut: true, index: i };
    return { match: matchPatterns(compilePatterns(m.patterns), m.text), timedOut: false };
  }) as any);

  it('single timeout: fails closed (match) and the pattern is not dropped', async () => {
    withSlow(); offscreen();
    expect(await customPatternCheck({ text: 'input one' })).toEqual({ match: true });
    expect(chrome.storage.local.dump[PATTERN_TIMEOUTS_KEY]).toBe(1);
    expect(await customPatternCheck({ text: 'input two' })).toEqual({ match: true });
    expect(chrome.runtime.sendMessage).toHaveBeenLastCalledWith(expect.objectContaining({ patterns: [SLOW, 'ACME-\\d{4}'] }));
    const stored = JSON.stringify(chrome.storage.local.dump) + JSON.stringify(chrome.storage.session.dump);
    expect(stored).not.toContain('input');
  });

  it('3 timeouts on different inputs: only that pattern is dropped, others still evaluated', async () => {
    withSlow(); offscreen();
    for (const t of ['a1', 'b2', 'c3']) expect(await customPatternCheck({ text: t })).toEqual({ match: true });
    expect((chrome.storage.session.dump[PATTERN_BLOCK_KEY] as any)[fnv(SLOW)]).toHaveLength(3);
    expect(await customPatternCheck({ text: 'nothing' })).toEqual({ match: false });
    expect(await customPatternCheck({ text: 'acme-1234' })).toEqual({ match: true });
    expect(chrome.runtime.sendMessage).toHaveBeenLastCalledWith(expect.objectContaining({ patterns: ['ACME-\\d{4}'] }));
    expect(chrome.storage.local.dump[PATTERN_TIMEOUTS_KEY]).toBe(3);
  });

  it('the same input timing out 3 times does not drop the pattern', async () => {
    withSlow(); offscreen();
    for (let i = 0; i < 3; i++) expect(await customPatternCheck({ text: 'same' })).toEqual({ match: true });
    expect(await customPatternCheck({ text: 'other' })).toEqual({ match: true }); // still sent, still fails closed
    expect(chrome.runtime.sendMessage).toHaveBeenLastCalledWith(expect.objectContaining({ patterns: [SLOW, 'ACME-\\d{4}'] }));
  });

  it('without the offscreen API (older browser) patterns are skipped', async () => {
    delete (chrome as any).offscreen;
    expect(await customPatternCheck({ text: 'acme-1234' })).toEqual({ match: false });
    expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
  });
});
