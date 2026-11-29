// Sensitive paste into AI tools (registered dynamically, only on AI tool hosts, only while the optional
// host permission is granted and the admin turned the detector on). Isolated world, top frame only.
// The pasted text is checked here, in the page, and is never stored, logged or sent off the device. Only the
// category enum and the person's choice (or `logged`) go to the background as events. Tenant custom regex
// patterns are the one exception to "checked here": a pattern can backtrack catastrophically and a RegExp
// cannot be interrupted, so the text is handed in memory to the extension's own service worker, which runs
// the patterns in a terminable Web Worker (offscreen document) and answers with a boolean only.
import { classify, PASTE_CATEGORIES, type PasteCategory } from '../../detect/sensitive-paste.ts';
import { compileCustom, CUSTOM_SCAN_CHARS, type CompiledCustom } from '../../detect/custom.ts';
import { CONTENT_MARGIN_MS, patternDeadlineMs } from '../../lib/pattern-deadline.ts';
import { brandMark } from '../../lib/brand.ts';
import { OVERLAY_CSS } from '../overlay-style.ts';
import { pasteText, pickLocale, type PasteText } from './i18n.ts';

export type PasteMode = 'warn' | 'block' | 'off';
export interface PasteConfig { mode: PasteMode; locale?: string; toolName?: string; approvedTool?: boolean }
interface Guard { on: Set<PasteCategory>; log: Set<PasteCategory>; custom: CompiledCustom }

/** The guard from the background config. Without one (older background), every category is on. */
export function readGuard(g: unknown): Guard {
  const o = g && typeof g === 'object' ? (g as Record<string, unknown>) : null;
  const cats = o?.['categories'] && typeof o['categories'] === 'object' ? (o['categories'] as Record<string, unknown>) : null;
  const on = new Set<PasteCategory>();
  const log = new Set<PasteCategory>();
  for (const c of PASTE_CATEGORIES) {
    const m = cats ? cats[c] : 'on';
    if (m === 'on') on.add(c);
    if (m === 'log') log.add(c);
  }
  const keywords = Array.isArray(o?.['customKeywords']) ? (o['customKeywords'] as unknown[]).filter((k): k is string => typeof k === 'string' && k.length > 0) : [];
  const patterns: RegExp[] = [];
  if (Array.isArray(o?.['customPatterns'])) {
    for (const p of o['customPatterns'] as unknown[]) {
      const src = p && typeof p === 'object' ? (p as Record<string, unknown>)['pattern'] : undefined;
      if (typeof src !== 'string') continue;
      try { patterns.push(new RegExp(src, 'iu')); } catch { /* not compilable on this device: ignored */ }
    }
  }
  return { on, log, custom: compileCustom(keywords, patterns) };
}
type Send = (m: unknown) => Promise<unknown>;
type Choice = 'cancel' | 'paste';

const TEXT_INPUT = new Set(['text', 'search', 'url', 'email', 'tel', '']);

/** The editable element a paste lands in: a text input, a textarea or a contenteditable host. */
export function editableTarget(t: EventTarget | null): HTMLElement | null {
  if (t instanceof HTMLTextAreaElement) return t;
  if (t instanceof HTMLInputElement) return TEXT_INPUT.has(t.type.toLowerCase()) ? t : null;
  const el = t instanceof HTMLElement ? t : t instanceof Node ? t.parentElement : null;
  return el?.isContentEditable ? el : null;
}

/** Builds the overlay in a closed shadow root. No innerHTML: AI tool pages may enforce Trusted Types. */
export function showOverlay(doc: Document, text: PasteText, block: boolean, lang: string, onChoice: (c: Choice) => void, onLearn?: () => void, onApproved?: () => void): HTMLElement {
  const host = doc.createElement('div');
  host.setAttribute('data-rl-paste-warning', '');
  const root = host.attachShadow({ mode: 'closed' });
  const style = doc.createElement('style');
  style.textContent = OVERLAY_CSS;
  const wrap = doc.createElement('div');
  wrap.className = 'wrap';
  wrap.setAttribute('role', 'alertdialog');
  wrap.setAttribute('aria-modal', 'true');
  wrap.setAttribute('aria-labelledby', 'rl-t');
  wrap.lang = lang;
  const card = doc.createElement('div');
  card.className = 'card';
  const h = doc.createElement('h2');
  h.id = 'rl-t';
  h.textContent = text.title;
  const p = doc.createElement('p');
  p.textContent = text.body;
  const actions = doc.createElement('div');
  actions.className = 'actions';
  const mk = (cls: string, label: string, c: Choice): HTMLButtonElement => {
    const b = doc.createElement('button');
    b.type = 'button';
    b.className = cls;
    b.textContent = label;
    b.dataset['action'] = c;
    // The closed shadow root keeps page scripts away from these buttons.
    b.addEventListener('click', () => {
      host.remove();
      onChoice(c);
    });
    actions.append(b);
    return b;
  };
  const primary = mk('back', block ? text.ok : text.cancel, 'cancel');
  if (!block) mk('cont', text.paste, 'paste');
  const trust = doc.createElement('p');
  trust.className = 'trust';
  trust.textContent = text.trust;
  card.append(brandMark(doc, 'compact'), h, p, trust, actions);
  if (block && onApproved) {
    // Block mode only: the way forward is the organization's approved tool, opened by the background (never a URL from the page).
    const ap = doc.createElement('button');
    ap.type = 'button';
    ap.className = 'cont';
    ap.textContent = text.approved;
    ap.dataset['action'] = 'approved';
    // Closes the overlay as "go back" (the paste stays blocked; nothing extra is recorded), then opens the tool.
    ap.addEventListener('click', () => {
      host.remove();
      onChoice('cancel');
      onApproved();
    });
    actions.append(ap);
  }
  if (onLearn) {
    // Quiet text link after the choices; opens the lesson and leaves the overlay and its choices as they are.
    const learn = doc.createElement('button');
    learn.type = 'button';
    learn.className = 'learn';
    learn.textContent = text.learn;
    learn.dataset['action'] = 'learn';
    learn.addEventListener('click', onLearn);
    card.append(learn);
  }
  wrap.append(card);
  root.append(style, wrap);
  (doc.body ?? doc.documentElement).append(host);
  primary.focus();
  return host;
}

/** Inserts text the way a real paste would: setRangeText + input event, or insertText for contenteditable. */
export function insertText(doc: Document, target: HTMLElement, text: string, range: Range | null): void {
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
    target.focus();
    const start = target.selectionStart ?? target.value.length;
    const end = target.selectionEnd ?? start;
    target.setRangeText(text, start, end, 'end');
    target.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste', data: text }));
    return;
  }
  target.focus();
  const sel = doc.getSelection();
  if (sel && range) {
    sel.removeAllRanges();
    sel.addRange(range);
  }
  // Goes through the editor's own beforeinput/input handling (ProseMirror, Lexical, Quill...).
  doc.execCommand('insertText', false, text);
}

/** Wires the paste listener; resolves (once the config is known) to a function that removes it. Exported for tests. */
export function install(
  doc: Document,
  send: Send,
  browserLang: string | null | undefined,
  // Synthetic (page-script) pastes are ignored. Tests inject a stand-in.
  isTrusted: (e: Event) => boolean = (e) => e.isTrusted,
): Promise<() => void> {
  let config: PasteConfig = { mode: 'off' };
  let guard: Guard = readGuard(undefined);
  let pending: { host: HTMLElement; reshow: () => void } | null = null;
  let checking = false; // a held paste is waiting for the custom-pattern answer

  /**
   * Asks the service worker whether a custom pattern matches. Privacy: the text goes only to this extension's
   * service worker, in memory, and is never stored, logged or sent off the device; the answer is a boolean.
   * A send error (older background) means no match; no answer in time fails closed (a hit).
   */
  const patternHit = (t: string): Promise<boolean> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Waits a little longer than the service worker's own deadline (see pattern-deadline.ts); then fails closed.
    const expired = new Promise<boolean>((r) => { timer = setTimeout(() => r(true), patternDeadlineMs(guard.custom.patterns.length) + CONTENT_MARGIN_MS); });
    // The text is sliced once here; the matcher keeps the same limit as a backstop.
    const answer = send({ type: 'custom-pattern-check', text: t.slice(0, CUSTOM_SCAN_CHARS) }).then((r) => (r as { match?: unknown } | undefined)?.match === true, () => false);
    return Promise.race([answer, expired]).finally(() => clearTimeout(timer));
  };

  const observer = new MutationObserver(() => {
    if (pending && !pending.host.isConnected) pending.reshow(); // a page script removed the overlay: put it back
  });
  observer.observe(doc.documentElement, { childList: true, subtree: true });

  const onPaste = (e: Event): void => {
    if (!isTrusted(e) || config.mode === 'off') return;
    const target = editableTarget(e.target);
    if (!target) return;
    if (pending || checking) { // one decision at a time
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    // Read synchronously: clipboardData is only readable during the event.
    let text: string | null = (e as ClipboardEvent).clipboardData?.getData('text/plain') ?? null;
    /** The only copy leaves `text` here, so nothing but the handler that owns it keeps the pasted text. */
    const take = (): string | null => { const t = text; text = null; return t; };
    // One pass: the first warn/block category wins, so a log-only hit never hides one of them.
    // Custom patterns never run here (see top): with patterns configured the verdict assumes no pattern hit,
    // and `hit` is the verdict if the service worker reports one.
    const hasPatterns = guard.custom.patterns.length > 0;
    const miss = classify(text, guard.on, guard.log, guard.custom, undefined, hasPatterns ? false : undefined);
    const hit = hasPatterns && text ? classify(text, guard.on, guard.log, guard.custom, undefined, true) : miss;
    // A pattern hit that would change what is enforced holds the paste; one that only changes the log-only
    // category lets the paste through and runs the check alongside. Otherwise the answer cannot matter: no check.
    const hold = hit.enforced !== miss.enforced;
    const checkAlongside = !hold && !miss.enforced && hit.logged !== miss.logged;
    const sel = hold || miss.enforced ? doc.getSelection() : null;
    const range = sel && sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
    const logEvent = (category: PasteCategory | null): void => {
      if (category) void send({ type: 'aipaste-event', category, action: 'logged' }).catch(() => {});
    };
    if (hold || checkAlongside) {
      if (hold) {
        e.preventDefault();
        e.stopImmediatePropagation();
        checking = true;
      }
      const held = take()!;
      void patternHit(held).then((m) => {
        checking = false;
        const v = m ? hit : miss;
        if (v.enforced) { decide(target, held, v.enforced, range); return; }
        if (hold) insertText(doc, target, held, range); // allowed: re-inserted the way a real paste would be
        logEvent(v.logged);
      });
      return;
    }
    if (!miss.enforced) {
      take();
      logEvent(miss.logged); // log-only category: the paste goes through untouched, no overlay
      return;
    }
    e.preventDefault();
    e.stopImmediatePropagation();
    decide(target, take(), miss.enforced, range);
  };

  /** Shows the overlay for an enforced category; `text` is the only copy, dropped once the person decides. */
  const decide = (target: HTMLElement, pasted: string | null, category: PasteCategory, range: Range | null): void => {
    let text = pasted;
    const block = config.mode === 'block';
    const lang = pickLocale(config.locale, browserLang);
    const record = (action: 'proceeded' | 'went_back' | 'blocked'): void => {
      void send({ type: 'aipaste-event', category, action }).catch(() => {});
    };
    if (block) record('blocked');
    const choose = (c: Choice): void => {
      pending = null;
      const t = text;
      text = null; // the only copy is dropped as soon as the person decides
      if (block) { target.focus(); return; }
      if (c === 'paste' && t !== null) {
        insertText(doc, target, t, range);
        record('proceeded');
      } else {
        target.focus();
        record('went_back');
      }
    };
    const tool = config.toolName ?? doc.location?.hostname ?? '';
    const show = (): HTMLElement => showOverlay(doc, pasteText(category, block, lang, tool), block, lang, choose,
      () => { void send({ type: 'open-lesson', kind: 'aipaste', category }).catch(() => console.warn('RansomLeak: could not open the lesson')); },
      config.approvedTool ? () => { void send({ type: 'open-approved-tool' }).catch(() => console.warn('RansomLeak: could not open the approved tool')); } : undefined);
    pending = { host: show(), reshow: () => { if (pending) pending.host = show(); } };
  };
  doc.addEventListener('paste', onPaste, true);
  const dispose = (): void => {
    doc.removeEventListener('paste', onPaste, true);
    observer.disconnect();
  };

  return (send({ type: 'aipaste-config' }) as Promise<PasteConfig | undefined>).then((c) => {
    if (c && (c.mode === 'warn' || c.mode === 'block')) {
      config = {
        mode: c.mode,
        locale: typeof c.locale === 'string' ? c.locale : undefined,
        toolName: typeof c.toolName === 'string' && c.toolName ? c.toolName.slice(0, 100) : undefined,
        approvedTool: c.approvedTool === true,
      };
      guard = readGuard((c as { guard?: unknown }).guard);
    }
    return dispose;
  }, () => dispose);
}

if (typeof chrome !== 'undefined' && chrome.runtime?.id && typeof document !== 'undefined' && window.top === window) {
  void install(document, (m) => chrome.runtime.sendMessage(m), navigator.language);
}
