// Tenant custom regex patterns, run off the page: the service worker relays the check to a dedicated Web
// Worker inside an offscreen document, which terminates the worker if a check overruns (catastrophic
// backtracking can never freeze the AI tool's tab). A pattern set that timed out is not retried this session.
// Privacy: the pasted text is passed only in memory (content script -> here -> offscreen -> worker); it is
// never stored, logged or sent off the device, and only a boolean comes back.
import { aiDataGuardFor, getPolicy } from './store.ts';

export const OFFSCREEN_PATH = 'src/offscreen/offscreen.html';
/** Session key: hashes of pattern sets that timed out (chrome.storage.session, cleared with the browser). */
export const PATTERN_BLOCK_KEY = 'customPatternBlocked';
/** Local count of pattern checks that hit the time limit (device-only diagnostic, never sent). */
export const PATTERN_TIMEOUTS_KEY = 'customPatternTimeouts';
/** Upper bound on the whole relay, including creating the offscreen document; the worker limit is 150 ms. */
const RELAY_TIMEOUT_MS = 1_000;

/** FNV-1a over the pattern sources: identifies a pattern set without storing the patterns again. */
export function patternSetKey(patterns: readonly string[]): string {
  let h = 0x811c9dc5;
  for (const ch of patterns.join('\u0000')) {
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

async function blocked(): Promise<string[]> {
  const got = await chrome.storage.session.get(PATTERN_BLOCK_KEY);
  return (got[PATTERN_BLOCK_KEY] as string[] | undefined) ?? [];
}

/**
 * 'custom-pattern-check' {text} from the AI paste content script: true when one of the tenant's custom
 * patterns matches. Patterns come from the stored policy, never from the page. Fails safe to false: no
 * offscreen API (old browser), a blocklisted set, a timeout or any error means "no match".
 */
export async function customPatternCheck(msg: { text?: unknown }): Promise<{ match: boolean }> {
  const text = typeof msg.text === 'string' ? msg.text : '';
  if (!text || !chrome.offscreen?.createDocument) return { match: false };
  const patterns = aiDataGuardFor((await getPolicy()).aiDataGuard).customPatterns.map((p) => p.pattern);
  if (!patterns.length) return { match: false };
  const key = patternSetKey(patterns);
  if ((await blocked()).includes(key)) return { match: false };
  try {
    await ensureOffscreen();
    // Privacy: in-memory relay to the offscreen document only; the text is not stored or logged here.
    const relay = chrome.runtime.sendMessage({ type: 'offscreen-pattern-check', patterns, text }) as Promise<{ match?: unknown; timedOut?: unknown } | undefined>;
    const r = await Promise.race([relay, new Promise<undefined>((res) => setTimeout(() => res(undefined), RELAY_TIMEOUT_MS))]);
    if (r?.timedOut === true) {
      const list = await blocked();
      if (!list.includes(key)) await chrome.storage.session.set({ [PATTERN_BLOCK_KEY]: [...list, key] });
      const n = ((await chrome.storage.local.get(PATTERN_TIMEOUTS_KEY))[PATTERN_TIMEOUTS_KEY] as number | undefined) ?? 0;
      await chrome.storage.local.set({ [PATTERN_TIMEOUTS_KEY]: n + 1 });
      return { match: false };
    }
    return { match: r?.match === true };
  } catch {
    return { match: false };
  }
}
