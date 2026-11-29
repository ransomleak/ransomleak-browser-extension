// Tenant custom regex patterns, run off the page: the service worker relays the check to a dedicated Web
// Worker inside an offscreen document, which terminates the worker if a check overruns (catastrophic
// backtracking can never freeze the AI tool's tab). A timeout fails CLOSED (reported as a custom-pattern hit),
// so a crafted paste cannot switch the check off; only a pattern that timed out on PATTERN_DROP_AFTER different
// inputs is dropped for the session, the others keep running.
// Privacy: the pasted text is passed only in memory (content script -> here -> offscreen -> worker); it is
// never stored, logged or sent off the device, and only a boolean comes back.
import { aiDataGuardFor, getPolicy } from './store.ts';

export const OFFSCREEN_PATH = 'src/offscreen/offscreen.html';
/**
 * Session key (chrome.storage.session, cleared with the browser): pattern hash -> hashes of the inputs it
 * timed out on. Input hashes only (length + first/last 64 chars, hashed); never the text.
 */
export const PATTERN_BLOCK_KEY = 'customPatternTimeoutsByPattern';
/** A pattern is dropped for the session after timing out on this many different inputs. */
export const PATTERN_DROP_AFTER = 3;
/** Local count of pattern checks that hit the time limit (device-only diagnostic, never sent). */
export const PATTERN_TIMEOUTS_KEY = 'customPatternTimeouts';
/** Upper bound on the whole relay, including creating the offscreen document; the worker limit is 150 ms. */
const RELAY_TIMEOUT_MS = 1_000;

/** FNV-1a: identifies a pattern (or an input) without storing it. */
export function fnv(str: string): string {
  let h = 0x811c9dc5;
  for (const ch of str) {
    h ^= ch.codePointAt(0)!;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16);
}

let creating: Promise<void> | null = null;
async function ensureOffscreen(): Promise<void> {
  const url = chrome.runtime.getURL(OFFSCREEN_PATH);
  if (chrome.runtime.getContexts) {
    const ctx = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT' as chrome.runtime.ContextType], documentUrls: [url] });
    if (ctx.length) return;
  }
  creating ??= chrome.offscreen.createDocument({
    url: OFFSCREEN_PATH,
    reasons: ['WORKERS' as chrome.offscreen.Reason],
    justification: 'Runs organization-defined text patterns in a worker that can be stopped if it hangs.',
  }).catch((e: unknown) => {
    // Already open (older Chrome without getContexts): fine.
    if (!String((e as Error)?.message ?? e).includes('single offscreen')) throw e;
  }).finally(() => { creating = null; });
  await creating;
}

/** Short hash of an input: its length and first/last 64 characters. The text itself is never stored. */
export function inputKey(text: string): string {
  return fnv(`${text.length}|${text.slice(0, 64)}|${text.slice(-64)}`);
}

type Timeouts = Record<string, string[]>;
async function timeouts(): Promise<Timeouts> {
  const got = await chrome.storage.session.get(PATTERN_BLOCK_KEY);
  return (got[PATTERN_BLOCK_KEY] as Timeouts | undefined) ?? {};
}

/** Remembers that `pattern` timed out on `text` (by hash) and bumps the local counter. */
async function recordTimeout(pattern: string | undefined, text: string): Promise<void> {
  if (pattern !== undefined) {
    const all = await timeouts();
    const k = fnv(pattern);
    const seen = all[k] ?? [];
    const ik = inputKey(text);
    if (!seen.includes(ik) && seen.length < PATTERN_DROP_AFTER) all[k] = [...seen, ik];
    await chrome.storage.session.set({ [PATTERN_BLOCK_KEY]: all });
  }
  const n = ((await chrome.storage.local.get(PATTERN_TIMEOUTS_KEY))[PATTERN_TIMEOUTS_KEY] as number | undefined) ?? 0;
  await chrome.storage.local.set({ [PATTERN_TIMEOUTS_KEY]: n + 1 });
}

/**
 * 'custom-pattern-check' {text} from the AI paste content script: true when one of the tenant's custom
 * patterns matches. Patterns come from the stored policy, never from the page. A timeout fails closed (true).
 * No offscreen API (old browser) or a relay error means "no match" (no freeze, no hold).
 */
export async function customPatternCheck(msg: { text?: unknown }): Promise<{ match: boolean }> {
  const text = typeof msg.text === 'string' ? msg.text : '';
  if (!text || !chrome.offscreen?.createDocument) return { match: false };
  const all = aiDataGuardFor((await getPolicy()).aiDataGuard).customPatterns.map((p) => p.pattern);
  const t = await timeouts();
  const patterns = all.filter((p) => (t[fnv(p)]?.length ?? 0) < PATTERN_DROP_AFTER); // dropped for the session
  if (!patterns.length) return { match: false };
  try {
    await ensureOffscreen();
    // Privacy: in-memory relay to the offscreen document only; the text is not stored or logged here.
    const relay = chrome.runtime.sendMessage({ type: 'offscreen-pattern-check', patterns, text }) as Promise<{ match?: unknown; timedOut?: unknown; index?: unknown } | undefined>;
    const r = await Promise.race([relay, new Promise<undefined>((res) => setTimeout(() => res(undefined), RELAY_TIMEOUT_MS))]);
    if (r?.timedOut === true) {
      await recordTimeout(typeof r.index === 'number' ? patterns[r.index] : undefined, text);
      return { match: true }; // fail closed: the normal warn/block/log flow applies
    }
    return { match: r?.match === true };
  } catch {
    return { match: false };
  }
}
