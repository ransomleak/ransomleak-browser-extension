// Tenant custom regex patterns, run off the page: the service worker relays the check to a dedicated Web
// Worker inside an offscreen document, which terminates the worker if a check overruns (catastrophic
// backtracking can never freeze the AI tool's tab). Every timeout fails CLOSED for that paste (it counts as a
// custom-pattern hit), and no pattern is ever disabled automatically, so a crafted paste cannot switch the check off.
// Privacy: the pasted text is passed only in memory (content script -> here -> offscreen -> worker); it is
// never stored, logged or sent off the device, and only a boolean comes back.
import { aiDataGuardFor, getPolicy } from './store.ts';

export const OFFSCREEN_PATH = 'src/offscreen/offscreen.html';
/** Local per-pattern timeout counts: pattern hash -> count (device-only diagnostic; no text, never sent). */
export const PATTERN_TIMEOUTS_BY_PATTERN_KEY = 'customPatternTimeoutsByPattern';
/** Local count of pattern checks that hit the time limit (device-only diagnostic, never sent). */
export const PATTERN_TIMEOUTS_KEY = 'customPatternTimeouts';
/** Upper bound on the relay beyond the per-pattern 150 ms limits (offscreen startup, compiles). */
const RELAY_SLACK_MS = 1_000;
const PER_PATTERN_MS = 150;

/** FNV-1a: identifies a pattern without storing it again. */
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

/** Bumps the local counters for the patterns that timed out. */
async function recordTimeouts(timedOut: readonly string[]): Promise<void> {
  const got = await chrome.storage.local.get([PATTERN_TIMEOUTS_KEY, PATTERN_TIMEOUTS_BY_PATTERN_KEY]);
  const by = (got[PATTERN_TIMEOUTS_BY_PATTERN_KEY] as Record<string, number> | undefined) ?? {};
  for (const p of timedOut) by[fnv(p)] = (by[fnv(p)] ?? 0) + 1;
  const n = (got[PATTERN_TIMEOUTS_KEY] as number | undefined) ?? 0;
  await chrome.storage.local.set({ [PATTERN_TIMEOUTS_KEY]: n + 1, [PATTERN_TIMEOUTS_BY_PATTERN_KEY]: by });
}

/**
 * 'custom-pattern-check' {text} from the AI paste content script: true when one of the tenant's custom
 * patterns matches. Patterns come from the stored policy, never from the page. Any timeout (a pattern, or
 * the whole relay) fails closed (true); nothing is disabled by input.
 * No offscreen API (old browser) or a relay error means "no match" (no freeze, no hold).
 */
export async function customPatternCheck(msg: { text?: unknown }): Promise<{ match: boolean }> {
  const text = typeof msg.text === 'string' ? msg.text : '';
  if (!text || !chrome.offscreen?.createDocument) return { match: false };
  const patterns = aiDataGuardFor((await getPolicy()).aiDataGuard).customPatterns.map((p) => p.pattern);
  if (!patterns.length) return { match: false };
  try {
    await ensureOffscreen();
    // Privacy: in-memory relay to the offscreen document only; the text is not stored or logged here.
    const relay = chrome.runtime.sendMessage({ type: 'offscreen-pattern-check', patterns, text }) as Promise<{ match?: unknown; timedOut?: unknown } | undefined>;
    const late = Symbol('late');
    const r = await Promise.race([relay, new Promise<typeof late>((res) => setTimeout(() => res(late), RELAY_SLACK_MS + PER_PATTERN_MS * patterns.length))]);
    if (r === late) { await recordTimeouts([]); return { match: true }; } // no answer in time: fail closed
    if (r === undefined) return { match: false }; // no offscreen listener answered (older build): skip
    const slow = Array.isArray(r?.timedOut) ? r.timedOut.filter((i): i is number => typeof i === 'number').map((i) => patterns[i]).filter((p): p is string => !!p) : [];
    if (slow.length) {
      await recordTimeouts(slow);
      return { match: true }; // fail closed: the normal warn/block/log flow applies
    }
    return { match: r?.match === true };
  } catch {
    return { match: false };
  }
}
