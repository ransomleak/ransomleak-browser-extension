// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { editableTarget, install } from '../src/content/aipaste/index.ts';
import { ALL_MESSAGES, pasteText, pickLocale } from '../src/content/aipaste/i18n.ts';

// jsdom does not implement isContentEditable.
Object.defineProperty(HTMLElement.prototype, 'isContentEditable', {
  configurable: true,
  get(this: HTMLElement) { return this.closest('[contenteditable=true]') !== null; },
});
const flush = async (): Promise<void> => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)); };
const SECRET = 'here is my key AKIAIOSFODNN7EXAMPLE please debug';

function captureShadow(): () => ShadowRoot | undefined {
  let root: ShadowRoot | undefined;
  const orig = HTMLElement.prototype.attachShadow;
  vi.spyOn(HTMLElement.prototype, 'attachShadow').mockImplementation(function (this: HTMLElement, init) { root = orig.call(this, init); return root; });
  return () => root;
}
function paste(target: EventTarget, text: string): Event {
  const e = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(e, 'clipboardData', { value: { getData: (t: string) => (t === 'text/plain' ? text : '') } });
  target.dispatchEvent(e);
  return e;
}
let disposers: (() => void)[] = [];
async function setup(mode: 'warn' | 'block' | 'off', trusted = true, guard?: unknown, extra: Record<string, unknown> = {}, patternMatch?: (text: string) => boolean | Promise<boolean>) {
  document.body.innerHTML = '<textarea id="t">ab</textarea><div id="ce" contenteditable="true"></div><input id="pw" type="password">';
  const send = vi.fn(async (m: unknown) => {
    const msg = m as { type: string; text?: string };
    if (msg.type === 'aipaste-config') return { mode, locale: 'en', ...(guard ? { guard } : {}), ...extra };
    if (msg.type === 'custom-pattern-check') return { match: patternMatch ? await patternMatch(msg.text!) : false };
    return { ok: true };
  });
  disposers.push(await install(document, send, 'en-US', () => trusted));
  const ta = document.getElementById('t') as HTMLTextAreaElement;
  ta.setSelectionRange(1, 1);
  return { send, ta, ce: document.getElementById('ce') as HTMLElement, pw: document.getElementById('pw') as HTMLInputElement };
}
afterEach(() => { for (const d of disposers) d(); disposers = []; vi.restoreAllMocks(); document.body.innerHTML = ''; });

describe('AI paste content script', () => {
  it('lets normal pastes through untouched and sends nothing', async () => {
    const { send, ta } = await setup('warn');
    const e = paste(ta, 'Summarise this short paragraph');
    expect(e.defaultPrevented).toBe(false);
    expect(send).toHaveBeenCalledTimes(1); // config only
  });

  it('warn: cancels the paste; Paste anyway inserts the same text and records proceeded, never the text', async () => {
    const shadow = captureShadow();
    const { send, ta } = await setup('warn');
    const inputs: InputEvent[] = [];
    ta.addEventListener('input', (e) => inputs.push(e as InputEvent));
    const e = paste(ta, SECRET);
    expect(e.defaultPrevented).toBe(true);
    expect(ta.value).toBe('ab');
    const root = shadow()!;
    expect(root.querySelector('p')!.textContent).toContain('a password, API key or access token');
    (root.querySelector('[data-action=paste]') as HTMLButtonElement).click();
    await flush();
    expect(ta.value).toBe(`a${SECRET}b`);
    expect(inputs[0]?.inputType).toBe('insertFromPaste');
    expect(send).toHaveBeenLastCalledWith({ type: 'aipaste-event', category: 'secret', action: 'proceeded' });
    expect(JSON.stringify(send.mock.calls)).not.toContain('AKIA');
    expect(document.querySelector('[data-rl-paste-warning]')).toBeNull();
  });

  it("warn: Don't paste keeps the field unchanged and records went_back", async () => {
    const shadow = captureShadow();
    const { send, ta } = await setup('warn');
    paste(ta, '4111 1111 1111 1111');
    (shadow()!.querySelector('[data-action=cancel]') as HTMLButtonElement).click();
    await flush();
    expect(ta.value).toBe('ab');
    expect(send).toHaveBeenLastCalledWith({ type: 'aipaste-event', category: 'card', action: 'went_back' });
  });

  it('warn: contenteditable re-insert goes through insertText', async () => {
    const shadow = captureShadow();
    const { ce } = await setup('warn');
    const exec = vi.fn(() => true);
    (document as unknown as { execCommand: unknown }).execCommand = exec;
    paste(ce, 'x'.repeat(2500));
    (shadow()!.querySelector('[data-action=paste]') as HTMLButtonElement).click();
    expect(exec).toHaveBeenCalledWith('insertText', false, 'x'.repeat(2500));
  });

  it('block: cancels, offers no Paste anyway, records blocked', async () => {
    const shadow = captureShadow();
    const { send, ta } = await setup('block');
    const e = paste(ta, 'a@x.com b@x.com c@x.com d@x.com e@x.com');
    expect(e.defaultPrevented).toBe(true);
    await flush();
    expect(send).toHaveBeenLastCalledWith({ type: 'aipaste-event', category: 'emails', action: 'blocked' });
    const root = shadow()!;
    expect(root.querySelector('[data-action=paste]')).toBeNull();
    (root.querySelector('[data-action=cancel]') as HTMLButtonElement).click();
    expect(ta.value).toBe('ab');
  });

  it('Learn why opens the lesson and leaves the overlay and its choices alone', async () => {
    const shadow = captureShadow();
    const { send, ta } = await setup('warn');
    paste(ta, SECRET);
    const root = shadow()!;
    const learn = root.querySelector('[data-action=learn]') as HTMLButtonElement;
    expect(learn.textContent).toBe('Learn why (60 s)');
    learn.click();
    await flush();
    expect(send).toHaveBeenLastCalledWith({ type: 'open-lesson', kind: 'aipaste', category: 'secret' });
    expect(root.querySelector('[data-action=paste]')).toBeTruthy();
    expect(root.querySelector('[data-action=cancel]')).toBeTruthy();
    expect(ta.value).toBe('ab');
    expect(send.mock.calls.some((c) => (c[0] as { type: string }).type === 'aipaste-event')).toBe(false);
  });

  it('block mode shows Learn why and it sends open-lesson', async () => {
    const shadow = captureShadow();
    const { send, ta } = await setup('block');
    paste(ta, SECRET);
    const root = shadow()!;
    expect(root.querySelector('[data-action=paste]')).toBeNull();
    const learn = root.querySelector('[data-action=learn]') as HTMLButtonElement;
    expect(learn).toBeTruthy();
    learn.click();
    await flush();
    expect(send).toHaveBeenLastCalledWith({ type: 'open-lesson', kind: 'aipaste', category: 'secret' });
  });

  it('warns without page data when open-lesson fails', async () => {
    const shadow = captureShadow();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { send, ta } = await setup('warn');
    send.mockImplementation(async (m: unknown) => { if ((m as { type: string }).type === 'open-lesson') throw new Error('x'); return { ok: true }; });
    paste(ta, SECRET);
    (shadow()!.querySelector('[data-action=learn]') as HTMLButtonElement).click();
    await flush();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0])).not.toContain('AKIA');
  });

  it('puts the overlay back when a page script removes it', async () => {
    await setup('warn');
    paste(document.getElementById('t')!, SECRET);
    document.querySelector('[data-rl-paste-warning]')!.remove();
    await flush();
    expect(document.querySelector('[data-rl-paste-warning]')).not.toBeNull();
  });

  it('ignores untrusted pastes, non-text fields and mode off', async () => {
    let s = await setup('warn', false);
    expect(paste(s.ta, SECRET).defaultPrevented).toBe(false);
    disposers.pop()!();
    s = await setup('warn');
    expect(paste(s.pw, SECRET).defaultPrevented).toBe(false);
    disposers.pop()!();
    s = await setup('off');
    expect(paste(s.ta, SECRET).defaultPrevented).toBe(false);
  });

  it('editableTarget and locale selection', () => {
    document.body.innerHTML = '<div contenteditable="true"><span id="s">x</span></div><input id="n" type="number">';
    expect(editableTarget(document.getElementById('n'))).toBeNull();
    expect(editableTarget(document.getElementById('s'))?.tagName).toBe('SPAN');
    expect(pickLocale('de', 'fr-FR')).toBe('de');
    expect(pickLocale(undefined, 'uk-UA')).toBe('uk');
    expect(pickLocale('xx', 'zz')).toBe('en');
    expect(pasteText('card', true, 'fr').body).toContain('un numéro de carte de paiement');
  });

  describe('per-category modes', () => {
    const IBAN = 'pay DE89 3704 0044 0532 0130 00';
    // Without custom patterns, so the paste is decided synchronously (patterns are covered below).
    const noPat = (over: Record<string, string>) => ({ ...cats(over), customPatterns: [] });
    const cats = (over: Record<string, string>) => ({ categories: { secret: 'on', card: 'on', emails: 'on', large: 'off', pii: 'on', confidential_doc: 'on', custom: 'on', ...over }, customKeywords: ['Falcon'], customPatterns: [{ label: 'ticket', pattern: 'ACME-\\d{4}' }] });

    it('log: no overlay, the paste goes through, records logged', async () => {
      const shadow = captureShadow();
      const { send, ta } = await setup('warn', true, noPat({ pii: 'log' }));
      const e = paste(ta, IBAN);
      await flush();
      expect(e.defaultPrevented).toBe(false);
      expect(shadow()).toBeUndefined();
      expect(send).toHaveBeenLastCalledWith({ type: 'aipaste-event', category: 'pii', action: 'logged' });
      expect(JSON.stringify(send.mock.calls)).not.toContain('3704');
    });

    it('a log-only hit never hides a warn hit in the same paste', async () => {
      const { send, ta } = await setup('warn', true, cats({ secret: 'log' }));
      expect(paste(ta, `AKIAIOSFODNN7EXAMPLE ${IBAN}`).defaultPrevented).toBe(true);
      expect(send).toHaveBeenCalledTimes(1);
      document.querySelector('[data-rl-paste-warning]')?.remove();
    });

    it('off: the category is not detected', async () => {
      const { send, ta } = await setup('block', true, noPat({ pii: 'off' }));
      const e = paste(ta, IBAN);
      expect(e.defaultPrevented).toBe(false);
      expect(send).toHaveBeenCalledTimes(1);
    });

    it('on: follows the detector mode; custom keywords and patterns from config', async () => {
      const { send, ta } = await setup('block', true, cats({}));
      expect(paste(ta, 'Project Falcon notes').defaultPrevented).toBe(true);
      await flush();
      expect(send).toHaveBeenLastCalledWith({ type: 'aipaste-event', category: 'custom', action: 'blocked' });
      document.querySelector('[data-rl-paste-warning]')?.remove();
    });

    it('custom patterns: the paste is held, checked by the service worker, then warned', async () => {
      const shadow = captureShadow();
      const g = cats({});
      g.customKeywords = [];
      g.customPatterns = [{ label: 'p', pattern: 'falcon' }];
      const { send, ta } = await setup('warn', true, g, {}, (t) => /falcon/i.test(t));
      expect(paste(ta, 'Project FALCON').defaultPrevented).toBe(true);
      expect(shadow()).toBeUndefined(); // still waiting
      await flush();
      expect(send).toHaveBeenCalledWith({ type: 'custom-pattern-check', text: 'Project FALCON' });
      expect(shadow()!.querySelector('[data-action=paste]')).not.toBeNull();
      document.querySelector('[data-rl-paste-warning]')?.remove();
    });

    it('custom patterns: no match (or timeout) re-inserts the held paste', async () => {
      const g = cats({});
      g.customKeywords = [];
      const { send, ta } = await setup('warn', true, g, {}, () => false);
      expect(paste(ta, 'plain words').defaultPrevented).toBe(true);
      await flush();
      expect(ta.value).toBe('aplain wordsb');
      expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'aipaste-event' }));
    });

    it('custom patterns: a higher-priority hit decides synchronously, no check', async () => {
      const { send, ta } = await setup('warn', true, cats({}));
      expect(paste(ta, SECRET).defaultPrevented).toBe(true);
      expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'custom-pattern-check' }));
      document.querySelector('[data-rl-paste-warning]')?.remove();
    });

    it('no patterns configured: ordinary pastes stay synchronous and untouched', async () => {
      const g = cats({});
      g.customPatterns = [];
      const { send, ta } = await setup('warn', true, g);
      expect(paste(ta, 'plain words').defaultPrevented).toBe(false);
      expect(send).toHaveBeenCalledTimes(1); // config only
    });

    it('a pattern the device cannot compile is ignored', async () => {
      const g = cats({});
      g.customPatterns = [{ label: 'bad', pattern: '(' }];
      const { ta } = await setup('warn', true, g);
      expect(paste(ta, 'hello world').defaultPrevented).toBe(false);
    });
  });

  describe('trust line and approved tool', () => {
    const BANNED = /violation|monitor|DLP|incident|impersonat/i;
    it('states the organization never sees what was pasted, per category and action', async () => {
      const shadow = captureShadow();
      const { ta } = await setup('block', true, undefined, { toolName: 'ChatGPT' });
      paste(ta, SECRET);
      const t = shadow()!.querySelector('.trust')!.textContent!;
      expect(t).toBe('Your organization sees only that a password or key was stopped on ChatGPT — never what you pasted.');
      expect(t).not.toContain('what you chose');
      expect(t).toContain('never what you pasted');
    });
    it('warn mode says flagged', async () => {
      const shadow = captureShadow();
      const { ta } = await setup('warn', true, undefined, { toolName: 'Claude' });
      paste(ta, SECRET);
      expect(shadow()!.querySelector('.trust')!.textContent).toBe('Your organization sees only that a password or key was flagged on Claude and what you chose — never what you pasted.');
    });
    it('names all seven kinds in en and has no banned wording in en, uk or de', () => {
      const kinds = ['secret', 'card', 'pii', 'confidential_doc', 'custom', 'emails', 'large'] as const;
      const en = kinds.map((c) => pasteText(c, true, 'en').trust.replace('{tool}', 'X'));
      expect(en.join('|')).toContain('a card number');
      expect(en.join('|')).toContain('information your organization marked as sensitive');
      for (const loc of ['en', 'uk', 'de']) {
        for (const c of kinds) for (const b of [true, false]) {
          const t = pasteText(c, b, loc, 'Tool');
          expect(Object.values(t).join(' ')).not.toMatch(BANNED);
        }
      }
      expect(pasteText('card', true, 'uk', 'T').trust).not.toBe(pasteText('card', true, 'en', 'T').trust);
      expect(pasteText('card', true, 'de', 'T').trust).not.toBe(pasteText('card', true, 'en', 'T').trust);
    });
    it('a tool name with replacement patterns is inserted literally', () => {
      const tool = "Acme $' AI $& $1 $$";
      for (const loc of ['en', 'uk', 'de']) for (const b of [true, false]) {
        const t = pasteText('secret', b, loc, tool);
        expect(t.trust).toContain(tool);
        expect(t.trust).not.toMatch(/\{(tool|kind|what|action)\}/);
        expect(t.body).not.toContain('{what}');
      }
    });
    it('fr, it and nl fall back to English only for the listed keys; de and uk are complete', async () => {
      const { EN_FALLBACK_KEYS } = await import('../src/content/aipaste/i18n.ts');
      const en = ALL_MESSAGES['en']!;
      for (const loc of ['de', 'uk']) for (const k of Object.keys(en).filter((k) => k !== 'ok')) expect(ALL_MESSAGES[loc]![k as keyof typeof en], `${loc}.${k}`).not.toBe(en[k as keyof typeof en]);
      for (const loc of ['fr', 'it', 'nl']) {
        for (const k of EN_FALLBACK_KEYS) expect(ALL_MESSAGES[loc]![k]).toBe(en[k]);
      }
    });
    it('no en, uk or de string in the overlay table carries banned wording', () => {
      for (const loc of ['en', 'uk', 'de']) {
        for (const [key, value] of Object.entries(ALL_MESSAGES[loc]!)) {
          expect(value, `${loc}.${key}`).not.toMatch(BANNED);
        }
      }
    });
    it('block mode has no approved-tool button without an approval', async () => {
      const shadow = captureShadow();
      const { ta } = await setup('block');
      paste(ta, SECRET);
      expect(shadow()!.querySelector('[data-action=approved]')).toBeNull();
    });
    it('block mode offers the approved tool when the background reports one; it asks the background to open it', async () => {
      const shadow = captureShadow();
      const { send, ta } = await setup('block', true, undefined, { approvedTool: true });
      paste(ta, SECRET);
      const btn = shadow()!.querySelector('[data-action=approved]') as HTMLButtonElement;
      expect(btn.textContent).toBe('Use an approved tool');
      btn.click();
      await flush();
      expect(send).toHaveBeenLastCalledWith({ type: 'open-approved-tool' });
      // The overlay closes as "go back": nothing besides the one 'blocked' event is recorded.
      expect(document.querySelector('[data-rl-paste-warning]')).toBeNull();
      const events = send.mock.calls.map((c: any[]) => c[0]).filter((m: any) => m.type === 'aipaste-event');
      expect(events).toEqual([{ type: 'aipaste-event', category: 'secret', action: 'blocked' }]);
    });
    it('warn mode never shows the approved-tool button', async () => {
      const shadow = captureShadow();
      const { ta } = await setup('warn', true, undefined, { approvedTool: true });
      paste(ta, SECRET);
      expect(shadow()!.querySelector('[data-action=approved]')).toBeNull();
    });
  });
});
