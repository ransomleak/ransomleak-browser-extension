// Pure pattern matcher shared by the worker (and its tests). Runs only inside the dedicated Web Worker,
// which the offscreen document terminates if a check exceeds its time limit.
import { CUSTOM_SCAN_CHARS, unsafePattern } from '../detect/custom.ts';

export interface PatternRequest { id: number; patterns: readonly string[]; text: string }
/** `running`: progress, sent before each pattern starts (so a hang is attributed); `match`: the final answer. */
export type PatternReply = { id: number; running: number; match?: undefined } | { id: number; match: boolean; running?: undefined };

/**
 * Compiles the tenant patterns as the content script would ('iu'), keeping each one's index in `sources`;
 * bad or unsafe-shaped ones become null (skipped).
 */
export function compilePatterns(sources: readonly string[]): (RegExp | null)[] {
  return sources.map((src) => {
    if (typeof src !== 'string' || unsafePattern(src)) return null; // the heuristic stays the first filter
    try { return new RegExp(src, 'iu'); } catch { return null; }
  });
}

/** True when any pattern matches the first CUSTOM_SCAN_CHARS characters; onStart(i) fires before pattern i runs. */
export function matchPatterns(res: readonly (RegExp | null)[], text: string, onStart?: (i: number) => void): boolean {
  const s = text.slice(0, CUSTOM_SCAN_CHARS);
  for (let i = 0; i < res.length; i++) {
    const re = res[i];
    if (!re) continue;
    onStart?.(i);
    re.lastIndex = 0;
    if (re.test(s)) return true;
  }
  return false;
}
