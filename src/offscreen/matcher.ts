// Pure pattern matcher shared by the worker (and its tests). Runs only inside the dedicated Web Worker,
// which the offscreen document terminates if a check exceeds its time limit.
import { CUSTOM_SCAN_CHARS, unsafePattern } from '../detect/custom.ts';

export interface PatternRequest { id: number; patterns: readonly string[]; text: string }
export interface PatternReply { id: number; match: boolean }

/** Compiles the tenant patterns as the content script would ('iu'); bad or unsafe-shaped ones are dropped. */
export function compilePatterns(sources: readonly string[]): RegExp[] {
  const out: RegExp[] = [];
  for (const src of sources) {
    if (typeof src !== 'string' || unsafePattern(src)) continue; // the heuristic stays the first filter
    try { out.push(new RegExp(src, 'iu')); } catch { /* not compilable here: ignored */ }
  }
  return out;
}

/** True when any pattern matches the first CUSTOM_SCAN_CHARS characters. */
export function matchPatterns(res: readonly RegExp[], text: string): boolean {
  const s = text.slice(0, CUSTOM_SCAN_CHARS);
  for (const re of res) {
    re.lastIndex = 0;
    if (re.test(s)) return true;
  }
  return false;
}
