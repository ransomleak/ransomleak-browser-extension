// Custom patterns off the page: worker host time limit, service-worker relay and blocklist.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installChrome, type ChromeStub } from './chrome-stub.ts';
import { createPatternHost, PATTERN_TIMEOUT_MS, type WorkerLike } from '../src/offscreen/host.ts';
import { compilePatterns, matchPatterns } from '../src/offscreen/matcher.ts';
import { customPatternCheck, PATTERN_BLOCK_KEY, PATTERN_TIMEOUTS_KEY, patternSetKey } from '../src/background/patterns.ts';

/** A stand-in worker: answers with the real matcher, or never (hang = catastrophic pattern). */
function fakeWorker(hang: boolean) {
  const w: WorkerLike & { terminated: boolean } = {
    terminated: false,
    onmessage: null,
    postMessage(m) {
      if (hang) return;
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
    expect(await p).toEqual({ match: false, timedOut: true });
    expect(made[0]!.terminated).toBe(true);
    hang = false;
    const q = host.check(['x'], 'x');
    await vi.advanceTimersByTimeAsync(1);
    expect(await q).toEqual({ match: true, timedOut: false });
    expect(made).toHaveLength(2);
  });

  it('keeps unsafePattern as the first filter', () => {
    expect(compilePatterns(['(a+)+$', 'ok\\d', '('])).toHaveLength(1);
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

  it('timeout: no match, the set is blocklisted for the session and counted', async () => {
    chrome.runtime.sendMessage.mockImplementation((async () => ({ match: false, timedOut: true })) as any);
    expect(await customPatternCheck({ text: 'x' })).toEqual({ match: false });
    expect(chrome.storage.session.dump[PATTERN_BLOCK_KEY]).toEqual([patternSetKey(['ACME-\\d{4}'])]);
    expect(chrome.storage.local.dump[PATTERN_TIMEOUTS_KEY]).toBe(1);
    expect(await customPatternCheck({ text: 'acme-1234' })).toEqual({ match: false });
    expect(chrome.runtime.sendMessage).toHaveBeenCalledTimes(1); // not retried
    expect(JSON.stringify(chrome.storage.local.dump) + JSON.stringify(chrome.storage.session.dump)).not.toContain('acme-1234');
  });

  it('without the offscreen API (older browser) patterns are skipped', async () => {
    delete (chrome as any).offscreen;
    expect(await customPatternCheck({ text: 'acme-1234' })).toEqual({ match: false });
    expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
  });
});
