// Tenant custom keywords and patterns, matched in the content script. Admin patterns are compile-checked by
// the policy sanitizer, and both the backend and this device apply the same strict safe-pattern rule (unsafePattern). A single RegExp.test
// cannot be interrupted, so they also run defensively: only on the first
// CUSTOM_SCAN_CHARS characters, patterns of catastrophic-backtracking shape are skipped (unsafePattern),
// and the time budget is checked between keywords and patterns.

import { escapeRegExp } from '../lib/regex.ts';

/** Admin regex patterns see only this much text; keyword matching (escaped literals, linear) sees KEYWORD_SCAN_CHARS. */
export const CUSTOM_SCAN_CHARS = 5_000;
export const KEYWORD_SCAN_CHARS = 20_000;

/** Tenant keywords and patterns, compiled once: one keyword alternation plus the patterns that are safe to run. */
export interface CompiledCustom { keywords: RegExp | null; patterns: readonly CompiledPattern[] }
/** A kept pattern: the admin's raw string (what the safety rule checked) and its compiled form. */
export interface CompiledPattern { source: string; re: RegExp }

/** Longest pattern kept (the policy sanitizer's cap). */
export const MAX_PATTERN_LEN = 200;
/** Most variable quantifiers (? * + {n,} {n,m} with m>n) a pattern may have, and most unbounded ones (* + {n,}). */
export const MAX_VARIABLE_QUANTIFIERS = 3;
export const MAX_UNBOUNDED_QUANTIFIERS = 1;

/** {n,m} counts as unbounded when m - n > WIDE_RANGE or m > WIDE_MAX. */
const WIDE_RANGE = 10;
const WIDE_MAX = 20;

type Quant = { len: number; variable: boolean; unbounded: boolean };
/** The quantifier at s[i], if any (with its lazy `?`): * + ? {n} {n,} {n,m}. */
function quantAt(s: string, i: number): Quant | null {
  const c = s[i];
  let q: Quant | null = null;
  if (c === '*' || c === '+') q = { len: 1, variable: true, unbounded: true };
  else if (c === '?') q = { len: 1, variable: true, unbounded: false };
  else if (c === '{') {
    const m = /^\{(\d+)(,(\d*))?\}/.exec(s.slice(i));
    if (!m) return null;
    const lo = Number(m[1]);
    const hi = m[3] !== undefined && m[3] !== '' ? Number(m[3]) : null;
    // A wide bounded range ({1,1000}) backtracks like an unbounded one: it counts toward the unbounded cap.
    const unbounded = (m[2] !== undefined && hi === null) || (hi !== null && (hi - lo > WIDE_RANGE || hi > WIDE_MAX));
    const variable = unbounded || (hi !== null && hi > lo);
    q = { len: m[0].length, variable, unbounded };
  }
  if (q && s[i + q.len] === '?') q.len++; // lazy
  return q;
}
/** Length of the escape token at s[i] (s[i] === '\\'): \u{hex}, \uXXXX, \xHH, \cX, \p{..}, \P{..}, \k<name>, else one char. */
function escapeLen(s: string, i: number): number {
  const rest = s.slice(i);
  const m = /^\\(?:u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|c[A-Za-z]|[pP]\{[^}]*\}|k<[^>]*>)/.exec(rest);
  return m ? m[0].length : Math.min(2, rest.length);
}

/**
 * True for patterns that may backtrack catastrophically. Same rule as the backend's safe-pattern scanner:
 * - a quantified group (the next char exists and is * + ? or {) may contain only plain atoms and
 *   fixed-count quantifiers {n}: any variable quantifier, any `|` or any nested group inside it, at any
 *   depth, skips the pattern; `(-\d{2})?` is kept, `(a?){5}`, `(a|b)?`, `((ab))+` are skipped;
 * - longer than MAX_PATTERN_LEN, backreferences (\1, \k<n>) and lookbehind are skipped;
 * - at most MAX_VARIABLE_QUANTIFIERS variable and MAX_UNBOUNDED_QUANTIFIERS unbounded quantifiers in total.
 * Escapes and character classes are single atoms; `{` counts as a quantifier only right after an atom.
 * Conservative, so some harmless patterns are skipped too.
 */
export function unsafePattern(source: string): boolean {
  if (source.length > MAX_PATTERN_LEN) return true;
  const stack: boolean[] = []; // per open group: contains a variable quantifier, a group or `|`?
  const taint = (): void => { if (stack.length) stack[stack.length - 1] = true; };
  let variable = 0;
  let unbounded = 0;
  let afterAtom = false;
  let i = 0;
  while (i < source.length) {
    const c = source[i]!;
    if (afterAtom) {
      const q = quantAt(source, i);
      if (q) {
        if (q.variable) { variable++; taint(); }
        if (q.unbounded) unbounded++;
        if (variable > MAX_VARIABLE_QUANTIFIERS || unbounded > MAX_UNBOUNDED_QUANTIFIERS) return true;
        i += q.len;
        afterAtom = false;
        continue;
      }
    }
    if (c === '\\' && /[1-9k]/.test(source[i + 1] ?? '')) return true; // backreference
    if (c === '\\') { i += escapeLen(source, i); afterAtom = true; continue; }
    if (c === '[') {
      // JS (no v flag): `[]` matches nothing and `[^]` matches anything; neither is a real class here.
      if (source.startsWith('[]', i) || source.startsWith('[^]', i)) return true;
      i++;
      if (source[i] === '^') i++;
      while (i < source.length && source[i] !== ']') i += source[i] === '\\' ? escapeLen(source, i) : 1;
      i++;
      afterAtom = true;
      continue;
    }
    if (c === '(') {
      if (source.startsWith('(?<=', i) || source.startsWith('(?<!', i)) return true; // lookbehind
      taint(); // a group inside a group
      stack.push(false);
      const m = /^\((?:\?(?:[:=!]|<[=!]|<[^>]*>))?/.exec(source.slice(i))!;
      i += m[0].length;
      afterAtom = false;
      continue;
    }
    if (c === ')') {
      const inner = stack.pop() ?? false;
      i++;
      if (i < source.length && quantAt(source, i) && inner) return true;
      if (inner) taint();
      afterAtom = true;
      continue;
    }
    if (c === '|') { taint(); i++; afterAtom = false; continue; }
    afterAtom = c !== '^' && c !== '$';
    i++;
  }
  return false;
}

/**
 * Compiles the rules once (not per paste). The safety rule runs on the admin's raw pattern string (not
 * `re.source`, which re-escapes e.g. `/`); unsafe or non-compilable patterns are dropped here.
 */
export function compileCustom(keywords: readonly string[], patterns: readonly string[]): CompiledCustom {
  const kept: CompiledPattern[] = [];
  for (const source of patterns) {
    if (typeof source !== 'string' || !source || unsafePattern(source)) continue;
    try { kept.push({ source, re: new RegExp(source, 'iu') }); } catch { /* not compilable on this device: ignored */ }
  }
  const list = keywords.filter((k) => k.length > 0);
  return {
    // Whole words only (not inside a longer word), case-insensitive.
    keywords: list.length ? new RegExp(`(?<![\\p{L}\\p{N}_])(?:${list.map(escapeRegExp).join('|')})(?![\\p{L}\\p{N}_])`, 'iu') : null,
    patterns: kept,
  };
}

/**
 * True when a keyword or pattern matches. Fails CLOSED: if the time budget runs out before every
 * pattern has run, the paste counts as a hit, so slow early patterns can't be used to skip later ones.
 */
export function hasCustom(text: string, custom: CompiledCustom, budgetMs = 50): boolean {
  const deadline = performance.now() + budgetMs;
  if (custom.keywords) {
    if (custom.keywords.test(text.slice(0, KEYWORD_SCAN_CHARS))) return true;
  }
  const s = text.slice(0, CUSTOM_SCAN_CHARS);
  for (const { re } of custom.patterns) {
    if (performance.now() >= deadline) return true; // budget spent with patterns left unchecked
    re.lastIndex = 0;
    if (re.test(s)) return true;
  }
  return false;
}
