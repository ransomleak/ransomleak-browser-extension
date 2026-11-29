// Tenant custom keywords and patterns. Admin patterns are compile-checked by the policy sanitizer but not
// ReDoS-safe, and a single RegExp.test cannot be interrupted, so they run defensively: only on the first
// CUSTOM_SCAN_CHARS characters, patterns of catastrophic-backtracking shape are skipped (nestedQuantifier),
// and the time budget is checked between keywords and patterns.

export const CUSTOM_SCAN_CHARS = 20_000;

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * True for the shapes behind catastrophic backtracking: a quantified group (followed by * + ? or {)
 * that contains a quantifier, another group or `|` at any depth, e.g. (a+)+, (a|aa)+, ((ab))*.
 * Escapes and character classes are skipped. Same rule as the backend's safe-pattern scanner;
 * conservative, so some harmless patterns are skipped too.
 */
export function nestedQuantifier(source: string): boolean {
  const stack: boolean[] = []; // per open group: contains a quantifier, a group or |?
  let inClass = false;
  const mark = (): void => { if (stack.length) stack[stack.length - 1] = true; };
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (c === '\\') { i++; if (!inClass && isQuant(source, i + 1)) mark(); continue; }
    if (inClass) { if (c === ']') { inClass = false; if (isQuant(source, i + 1)) mark(); } continue; }
    if (c === '[') { inClass = true; continue; }
    if (c === '(') { mark(); stack.push(false); continue; }
    if (c === ')') {
      const inner = stack.pop() ?? false;
      const quantified = isQuant(source, i + 1) || source[i + 1] === '?';
      if (inner && quantified) return true;
      if (quantified) mark();
      continue;
    }
    if (c === '|') { mark(); continue; }
    if (isQuant(source, i)) mark();
  }
  return false;
}
function isQuant(s: string, i: number): boolean {
  const c = s[i];
  return c === '+' || c === '*' || (c === '{' && /^\{\d+(?:,\d*)?\}/.test(s.slice(i)));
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
