// In-browser lessons: warning-info lesson, completion event, standalone lesson tabs.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { installChrome, sendMessage as send, type ChromeStub } from './chrome-stub.ts';

const API = 'https://app.ransomleak.com';
const WARNING = 'chrome-extension://extid/src/warning/warning.html';
const AUTH = {
  token: 'tok', refreshToken: 'rt', expiresAt: '2099-01-01T00:00:00Z', tenant: 'acme', tenantName: 'Acme',
  tenantOrigin: 'https://acme.ransomleak.com', apiBaseUrl: API, locale: 'en', userId: 'u-a',
};
const POLICY = {
  version: '1:abc',
  detectors: { lookalike: 'warn', nrd: 'warn', oauth: 'warn' } as Record<string, string>,
  protected: { domains: ['acme.com'], brands: ['microsoft'] },
  brandOwners: { microsoft: ['microsoft.com'] }, singleTenantOwners: [], allowDomains: [],
  approvedOAuthAppIds: [], riskyScopes: {}, sharedHosting: [], knownBad: ['evil-known.com'],
};
const bound = { auth: AUTH, policy: POLICY, etag: '"p1"', deviceId: 'dev-1' };

type Call = { url: string; init: RequestInit };
let calls: Call[];
let routes: Record<string, (init: RequestInit) => Response>;
const json = (b: unknown, status = 200): Response => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
let chrome: ChromeStub;
const settle = async (): Promise<void> => { for (let i = 0; i < 15; i++) { for (let j = 0; j < 20; j++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); } };
const queue = (): any[] => (chrome.storage.local.dump['queue'] as any[]) ?? [];

async function boot(local: Record<string, unknown> = bound, setup?: (c: ChromeStub) => void) {
  vi.resetModules();
  chrome = installChrome();
  chrome.storage.local.reset(local);
  setup?.(chrome);
  const mod = await import('../src/background/index.ts');
  await mod.ready;
  return mod;
}

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  calls = [];
  routes = {
    '/api/browser-ext/events': () => new Response('down', { status: 503 }), // keep events queued for assertions
    '/api/browser-ext/heartbeat': () => new Response(null, { status: 204 }),
    '/api/browser-ext/policy': () => new Response(null, { status: 304 }),
    '/api/browser-ext/site-reports': () => json({ id: 'r1' }, 201),
  };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    calls.push({ url: String(url), init });
    const key = Object.keys(routes).find((k) => String(url).split('?')[0]!.endsWith(k));
    return key ? routes[key]!(init) : new Response('nf', { status: 404 });
  }));
});
afterEach(async () => {
  await settle();
  vi.unstubAllGlobals();
});


const fromWarning = { id: 'extid', url: `${WARNING}?d=x`, tab: { id: 7 } };
const fromPage = { id: 'extid', url: `${WARNING}?lesson=consent&d=accounts.google.com`, tab: { id: 9 } };
const nav = (url: string) => Promise.all(chrome.webNavigation.onCommitted.dispatch({ tabId: 7, frameId: 0, url, transitionType: 'link' }));
const lessons = () => queue().filter((e) => e.signal === 'browser.lesson_completed');

describe('lesson background', () => {
  it('warning-info carries the lesson for a brand look-alike', async () => {
    await boot();
    await nav('https://rnicrosoft.com/login');
    const info = (await send(chrome.runtime.onMessage, { type: 'warning-info' }, fromWarning)) as any;
    expect(info.kind).toBe('brand');
    expect(info.lesson).toMatchObject({ kind: 'lookalike', genuine: 'microsoft.com', deny: ['microsoft.com'] });
    expect(typeof info.lesson.course).toBe('boolean');
  });

  it('lesson-done twice, and after a worker restart, queues one event', async () => {
    await boot();
    await nav('https://rnicrosoft.com/login');
    await send(chrome.runtime.onMessage, { type: 'warning-action', action: 'lesson-done' }, fromWarning);
    await send(chrome.runtime.onMessage, { type: 'warning-action', action: 'lesson-done' }, fromWarning);
    expect(lessons()).toHaveLength(1);
    expect(lessons()[0]).toMatchObject({ domain: 'rnicrosoft.com', action: 'logged', value: 'lookalike' });
    const local = structuredClone(chrome.storage.local.dump) as Record<string, unknown>;
    await boot(local);
    await nav('https://rnicrosoft.com/login');
    await send(chrome.runtime.onMessage, { type: 'warning-action', action: 'lesson-done' }, fromWarning);
    expect(lessons()).toHaveLength(1);
  });

  it('standalone lesson-done accepts only consent and aipaste', async () => {
    await boot();
    expect(await send(chrome.runtime.onMessage, { type: 'lesson-done', kind: 'lookalike', domain: 'rnicrosoft.com' }, fromPage)).toEqual({ ok: false });
    expect(await send(chrome.runtime.onMessage, { type: 'lesson-done', kind: 'download', domain: 'rnicrosoft.com' }, fromPage)).toEqual({ ok: false });
    expect(lessons()).toHaveLength(0);
    expect(await send(chrome.runtime.onMessage, { type: 'lesson-done', kind: 'aipaste', domain: 'chatgpt.com' }, fromPage)).toEqual({ ok: true });
    expect(lessons()).toHaveLength(1);
  });

  it('open-lesson opens at most one tab per sender tab and kind per 5 seconds', async () => {
    await boot();
    const s = { id: 'extid', url: 'https://accounts.google.com/o/oauth2/auth', tab: { id: 3 }, frameId: 0 };
    expect(await send(chrome.runtime.onMessage, { type: 'open-lesson', kind: 'consent' }, s)).toEqual({ ok: true });
    expect(await send(chrome.runtime.onMessage, { type: 'open-lesson', kind: 'consent' }, s)).toEqual({ ok: false });
    expect(chrome.tabs.create).toHaveBeenCalledTimes(1);
    await send(chrome.runtime.onMessage, { type: 'open-lesson', kind: 'aipaste' }, s);
    await send(chrome.runtime.onMessage, { type: 'open-lesson', kind: 'consent' }, { ...s, tab: { id: 4 } });
    expect(chrome.tabs.create).toHaveBeenCalledTimes(3);
  });

  it('recordLesson rejects empty or invalid domains', async () => {
    await boot();
    const { recordLesson } = await import('../src/background/lesson.ts');
    expect(await recordLesson('consent', '')).toBe(false);
    expect(await recordLesson('consent', 'javascript:x')).toBe(false);
    expect(await recordLesson('consent', 'a b.com')).toBe(false);
    expect(await recordLesson('consent', 'a'.repeat(300) + '.com')).toBe(false);
    await send(chrome.runtime.onMessage, { type: 'lesson-done', kind: 'consent', domain: 'javascript:x' }, fromPage);
    expect(lessons()).toHaveLength(0);
    expect(await recordLesson('consent', 'accounts.google.com')).toBe(true);
    expect(lessons()).toHaveLength(1);
  });

  it('open-lesson from a top-frame content script opens the standalone lesson', async () => {
    await boot();
    const r = await send(chrome.runtime.onMessage, { type: 'open-lesson', kind: 'consent' },
      { id: 'extid', url: 'https://accounts.google.com/o/oauth2/auth?x=1', tab: { id: 3 }, frameId: 0 });
    expect(r).toEqual({ ok: true });
    expect(chrome.tabs.create).toHaveBeenCalledWith({ url: `${WARNING}?lesson=consent&d=accounts.google.com&l=en` });
  });

  it('open-lesson carries the account locale when valid', async () => {
    await boot();
    await chrome.storage.local.set({ auth: { ...AUTH, locale: 'uk' } });
    await send(chrome.runtime.onMessage, { type: 'open-lesson', kind: 'consent' },
      { id: 'extid', url: 'https://accounts.google.com/o/oauth2/auth', tab: { id: 3 }, frameId: 0 });
    expect(chrome.tabs.create).toHaveBeenCalledWith({ url: `${WARNING}?lesson=consent&d=accounts.google.com&l=uk` });
  });

  it('open-lesson is ignored from an extension page, a subframe, or with another kind', async () => {
    await boot();
    await send(chrome.runtime.onMessage, { type: 'open-lesson', kind: 'consent' }, fromPage);
    await send(chrome.runtime.onMessage, { type: 'open-lesson', kind: 'consent' },
      { id: 'extid', url: 'https://accounts.google.com/', tab: { id: 3 }, frameId: 2 });
    await send(chrome.runtime.onMessage, { type: 'open-lesson', kind: 'lookalike' },
      { id: 'extid', url: 'https://accounts.google.com/', tab: { id: 3 }, frameId: 0 });
    expect(chrome.tabs.create).not.toHaveBeenCalled();
  });

  it('download lesson-done records the stored source domain once, value download', async () => {
    await boot();
    await chrome.storage.session.set({ 'download:42': { id: 42, filename: 'setup.exe', domain: 'acrne.com', category: 'executable' } });
    const sender = { id: 'extid', url: `${WARNING}?k=download&dl=42`, tab: { id: 100 } };
    const info = (await send(chrome.runtime.onMessage, { type: 'warning-info' }, sender)) as any;
    expect(info.lesson).toEqual({ kind: 'download', genuine: null, deny: [], course: false });
    await send(chrome.runtime.onMessage, { type: 'warning-action', action: 'lesson-done', domain: 'forged.com' }, sender);
    await send(chrome.runtime.onMessage, { type: 'warning-action', action: 'lesson-done' }, sender);
    expect(lessons()).toHaveLength(1);
    expect(lessons()[0]).toMatchObject({ domain: 'acrne.com', value: 'download' });
  });

  describe('AI paste category drills and approved tool', () => {
    const cs = { id: 'extid', url: 'https://chatgpt.com/c/1', tab: { id: 3 }, frameId: 0 };
    const withPolicy = (extra: Record<string, unknown>) => ({ ...bound, policy: { ...POLICY, detectors: { ...POLICY.detectors, aiPaste: 'block' }, ...extra } });
    const created = () => (chrome.tabs.create as any).mock.calls.map((c: any[]) => c[0].url as string);

    it('open-lesson aipaste+category opens the mapped drill for pii, via the safe training URL', async () => {
      await boot(withPolicy({ jit: { 'browser.ai_sensitive_paste:pii': { exerciseId: 'ex-pii', title: 'T', path: '/app/learn/ex-pii' } } }));
      expect(await send(chrome.runtime.onMessage, { type: 'open-lesson', kind: 'aipaste', category: 'pii' }, cs)).toEqual({ ok: true });
      expect(created()).toEqual(['https://acme.ransomleak.com/app/learn/ex-pii']);
    });
    it('falls back to the generic aipaste key, then to the standalone lesson', async () => {
      await boot(withPolicy({ jit: { 'browser.ai_sensitive_paste': { exerciseId: 'gen', path: '/app/learn/gen' } } }));
      await send(chrome.runtime.onMessage, { type: 'open-lesson', kind: 'aipaste', category: 'card' }, cs);
      expect(created()).toEqual(['https://acme.ransomleak.com/app/learn/gen']);
      await boot(withPolicy({ jit: { 'browser.ai_sensitive_paste:pii': { exerciseId: 'ex-pii', path: '/app/learn/ex-pii' } } }));
      await send(chrome.runtime.onMessage, { type: 'open-lesson', kind: 'aipaste', category: 'card' }, cs);
      expect(created()).toEqual([`${WARNING}?lesson=aipaste&d=chatgpt.com&l=en`]);
    });
    it('an unsafe jit path is not opened; unknown category uses the standalone lesson', async () => {
      await boot(withPolicy({ jit: { 'browser.ai_sensitive_paste:pii': { path: 'https://evil.example/x' } } }));
      await send(chrome.runtime.onMessage, { type: 'open-lesson', kind: 'aipaste', category: 'pii' }, cs);
      expect(created().some((u: string) => u.includes('evil'))).toBe(false);
      expect(created()).toEqual([`${WARNING}?lesson=aipaste&d=chatgpt.com&l=en`]);
      await send(chrome.runtime.onMessage, { type: 'open-lesson', kind: 'aipaste', category: '../x' }, { ...cs, tab: { id: 4 } });
      expect(created()[1]).toBe(`${WARNING}?lesson=aipaste&d=chatgpt.com&l=en`);
    });

    const TOOLS = [{ id: 'chatgpt', name: 'ChatGPT', domains: ['chatgpt.com'] }, { id: 'acme-ai', name: 'Acme AI', domains: ['ai.acme.test', 'acme.test'] }];
    it('config reports an approved tool only when one resolves; open-approved-tool opens https on its first domain', async () => {
      await boot(withPolicy({ aiTools: TOOLS }));
      expect(await send(chrome.runtime.onMessage, { type: 'aipaste-config' }, cs)).not.toHaveProperty('approvedTool');
      expect(await send(chrome.runtime.onMessage, { type: 'open-approved-tool' }, cs)).toEqual({ ok: false });
      await boot(withPolicy({ aiTools: TOOLS, approvedAiTools: ['acme-ai'] }));
      expect(await send(chrome.runtime.onMessage, { type: 'aipaste-config' }, cs)).toMatchObject({ mode: 'block', approvedTool: true, toolName: 'ChatGPT' });
      expect(await send(chrome.runtime.onMessage, { type: 'open-approved-tool' }, cs)).toEqual({ ok: true });
      expect(created()).toEqual(['https://ai.acme.test/']);
    });
    it('a double click opens the approved tool once per tab', async () => {
      await boot(withPolicy({ aiTools: TOOLS, approvedAiTools: ['acme-ai'] }));
      const [a, b] = await Promise.all([
        send(chrome.runtime.onMessage, { type: 'open-approved-tool' }, cs),
        send(chrome.runtime.onMessage, { type: 'open-approved-tool' }, cs),
      ]);
      expect([a, b]).toContainEqual({ ok: true });
      expect([a, b]).toContainEqual({ ok: false });
      expect(created()).toEqual(['https://ai.acme.test/']);
      expect(await send(chrome.runtime.onMessage, { type: 'open-approved-tool' }, { ...cs, tab: { id: 9 } })).toEqual({ ok: true });
    });
    it('an approved id missing from the directory, or a bad domain, opens nothing; extension pages cannot trigger it', async () => {
      await boot(withPolicy({ aiTools: TOOLS, approvedAiTools: ['ghost'] }));
      expect(await send(chrome.runtime.onMessage, { type: 'open-approved-tool' }, cs)).toEqual({ ok: false });
      await boot(withPolicy({ aiTools: [{ id: 'bad', name: 'Bad', domains: ['evil.test/path?x', 'ok.test'] }], approvedAiTools: ['bad'] }));
      expect(await send(chrome.runtime.onMessage, { type: 'open-approved-tool' }, cs)).toEqual({ ok: true });
      expect(created()).toEqual(['https://ok.test/']);
      expect(await send(chrome.runtime.onMessage, { type: 'open-approved-tool' }, fromPage)).toBeUndefined();
    });
    it('popup-info flags aiGuardLog only when a category is log, the detector is on and the AI host permission is granted', async () => {
      const popup = { id: 'extid', url: 'chrome-extension://extid/src/popup/popup.html' };
      const { AI_ORIGINS } = await import('../src/background/protect.ts');
      const grant = (c: ChromeStub) => { c.permissions._granted.origins = [...AI_ORIGINS]; };
      const extra = async () => (await send(chrome.runtime.onMessage, { type: 'popup-info' }, popup) as any).extra;
      await boot(withPolicy({ aiDataGuard: { categories: { pii: 'log' } } }), grant);
      expect(await extra()).toMatchObject({ aiPaste: 'block', aiGuardLog: true });
      await boot(withPolicy({ aiDataGuard: { categories: { pii: 'log' } } }));
      expect(await extra()).not.toHaveProperty('aiGuardLog'); // permission not granted
      await boot({ ...bound, policy: { ...POLICY, detectors: { ...POLICY.detectors, aiPaste: 'off' }, aiDataGuard: { categories: { pii: 'log' } } } }, grant);
      expect(await extra()).not.toHaveProperty('aiGuardLog'); // detector off
      await boot(withPolicy({ aiDataGuard: { categories: { pii: 'on' } } }), grant);
      expect(await extra()).not.toHaveProperty('aiGuardLog');
      await boot(withPolicy({}), grant);
      expect(await extra()).not.toHaveProperty('aiGuardLog');
    });
  });
});
