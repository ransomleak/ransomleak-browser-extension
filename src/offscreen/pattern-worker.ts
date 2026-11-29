// Dedicated Web Worker that runs the tenant custom regex patterns for one check, in order. A RegExp.test
// cannot be interrupted, so it runs here, where the offscreen document can terminate the worker on overrun.
// Privacy: the pasted text arrives in memory only, is tested and dropped; it is never stored, logged or
// sent anywhere. Only per-pattern progress and a boolean (match / no match) are posted back.
import { CUSTOM_SCAN_CHARS, unsafePattern } from '../detect/custom.ts';

/** One request per check: the text is sent once; the worker runs `patterns` from index `from`, in order. */
export interface PatternRequest { id: number; patterns: readonly string[]; text: string; from: number }
/** `start`: pattern `i` compiled, matching begins now (its deadline starts here); `done`: its answer. */
export type PatternReply = { id: number; i: number; phase: 'start' } | { id: number; i: number; phase: 'done'; match: boolean };

/** Compiles as the content script would ('iu'); bad or unsafe-shaped patterns give null (skipped). */
export function compilePattern(src: string): RegExp | null {
  if (typeof src !== 'string' || unsafePattern(src)) return null; // the heuristic stays the first filter
  try { return new RegExp(src, 'iu'); } catch { return null; }
}

/** True when the pattern matches the first CUSTOM_SCAN_CHARS characters. */
export function matchPattern(re: RegExp | null, text: string): boolean {
  if (!re) return false;
  re.lastIndex = 0;
  return re.test(text.slice(0, CUSTOM_SCAN_CHARS));
}

const cache = new Map<string, RegExp | null>();

/** Runs the request, posting progress; stops at the first match. */
export function runRequest(req: PatternRequest, post: (r: PatternReply) => void): void {
  const { id, patterns, from } = req;
  const text = typeof req.text === 'string' ? req.text.slice(0, CUSTOM_SCAN_CHARS) : ''; // backstop: the content script already sliced
  for (let i = from; i < patterns.length; i++) {
    const src = patterns[i]!;
    if (!cache.has(src)) cache.set(src, compilePattern(src));
    post({ id, i, phase: 'start' }); // compile done: the host's 150 ms deadline for pattern i starts now
    const match = matchPattern(cache.get(src)!, text);
    post({ id, i, phase: 'done', match });
    if (match) return;
  }
}

// Only a real worker registers the handler (tests import the helpers above).
if (typeof (globalThis as { WorkerGlobalScope?: unknown }).WorkerGlobalScope !== 'undefined') {
  self.onmessage = (e: MessageEvent<PatternRequest>) => runRequest(e.data, (r) => (self as unknown as Worker).postMessage(r));
}
