// Pure pattern helpers shared by the worker (and its tests). Patterns run only inside the dedicated Web
// Worker, which the offscreen document terminates if one pattern exceeds its time limit.
import { CUSTOM_SCAN_CHARS, unsafePattern } from '../detect/custom.ts';

/** One pattern per message, so each gets its own deadline and a hang is blamed on exactly that pattern. */
export interface PatternRequest { id: number; pattern: string; text: string }
/** `ready`: compiled, matching starts now (the deadline starts here); `match`: the answer. */
export type PatternReply = { id: number; ready: true; match?: undefined } | { id: number; match: boolean; ready?: undefined };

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
