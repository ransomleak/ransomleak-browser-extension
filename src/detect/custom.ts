// Tenant custom keywords and patterns. Admin patterns are compile-checked by the policy sanitizer but not
// ReDoS-safe, and a single RegExp.test cannot be interrupted, so they run defensively: only on the first
// CUSTOM_SCAN_CHARS characters, patterns with nested quantifiers (catastrophic backtracking) are skipped,
// and the time budget is checked between keywords and patterns.

export const CUSTOM_SCAN_CHARS = 20_000;

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * True when a quantified group itself contains a quantifier, e.g. (a+)+, (a*)*, (\w+\s?){2,}: the shape
 * behind exponential backtracking. Conservative: may skip some harmless patterns.
 */
export function nestedQuantifier(source: string): boolean {
  const stack: boolean[] = []; // per open group: does it contain a quantifier?
  let inClass = false;
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (c === '\\') { i++; if (!inClass && stack.length) markIfQuant(source, i + 1, stack); continue; }
    if (inClass) { if (c === ']') { inClass = false; if (stack.length) markIfQuant(source, i + 1, stack); } continue; }
    if (c === '[') { inClass = true; continue; }
    if (c === '(') { stack.push(false); continue; }
    if (c === ')') {
      const inner = stack.pop() ?? false;
      const quantified = isQuant(source, i + 1);
      if (inner && quantified) return true;
      if ((inner || quantified) && stack.length) stack[stack.length - 1] = true;
      continue;
    }
    if (stack.length && isQuant(source, i)) stack[stack.length - 1] = true;
  }
  return false;
}
function isQuant(s: string, i: number): boolean {
  const c = s[i];
  return c === '+' || c === '*' || (c === '{' && /^\{\d+(?:,\d*)?\}/.test(s.slice(i)));
}
function markIfQuant(s: string, i: number, stack: boolean[]): void {
  if (isQuant(s, i)) stack[stack.length - 1] = true;
}

export function hasCustom(text: string, keywords: readonly string[], patterns: readonly RegExp[], budgetMs = 50): boolean {
  const deadline = performance.now() + budgetMs;
  const s = text.length > CUSTOM_SCAN_CHARS ? text.slice(0, CUSTOM_SCAN_CHARS) : text;
  for (const k of keywords) {
    if (performance.now() >= deadline) return false;
    if (new RegExp(`(?<![\\p{L}\\p{N}_])${escape(k)}(?![\\p{L}\\p{N}_])`, 'iu').test(s)) return true;
  }
  for (const re of patterns) {
    if (performance.now() >= deadline) return false;
    if (nestedQuantifier(re.source)) continue;
    re.lastIndex = 0;
    if (re.test(s)) return true;
  }
  return false;
}
