// Confidentiality markings (headers, footers, legal privilege). The phrases are detection data, not UI copy.
// Phrases match on Unicode word boundaries ("confidentiality", "non-confidential" do not count). A bare
// one-word marking counts only as a marking, never inside a sentence: on a line of its own (decorated,
// e.g. "— CONFIDENTIAL —", "CONFIDENTIAL-DRAFT", or a "CONFIDENTIAL:" heading), or as the first or last
// token of the text. Multi-word markings count anywhere. The scanned window is the whole text up to
// 4096 chars, otherwise its first and last 2048.

/** One-word markings: only on their own line or as the first / last token of the text. */
const EDGE_WORDS: readonly string[] = [
  'confidential', 'vertraulich', 'confidentiel', 'confidencial', 'riservato', 'vertrouwelijk', 'poufne', 'конфіденційно',
];
/** Multi-word markings: anywhere in the scanned window. */
const PHRASES: readonly string[] = [
  // en
  'strictly confidential', 'internal only', 'internal use only', 'attorney-client', 'privileged and confidential',
  'privileged & confidential', 'do not distribute', 'not for distribution',
  // de
  'streng vertraulich', 'nur für den internen gebrauch', 'nur zur internen verwendung',
  // uk
  'для службового користування', 'не для поширення',
  // fr
  'strictement confidentiel', 'usage interne uniquement', 'ne pas diffuser',
  // es
  'estrictamente confidencial', 'solo para uso interno', 'no distribuir',
  // it
  'strettamente riservato', 'solo per uso interno',
  // nl
  'strikt vertrouwelijk', 'alleen voor intern gebruik',
  // pl
  'ściśle tajne', 'tylko do użytku wewnętrznego',
];

import { escapeRegExp } from '../lib/regex.ts';

const WHOLE = 4096;
const END = 2048;

const words = EDGE_WORDS.map(escapeRegExp).join('|');
// Not preceded or followed by a letter, digit or hyphen (so "non-confidential" is not a marking).
const compile = (list: readonly string[]): RegExp =>
  new RegExp(`(?<![\\p{L}\\p{N}-])(?:${list.map(escapeRegExp).join('|')})(?![\\p{L}\\p{N}-])`, 'iu');
const PHRASE_RE = compile(PHRASES);
// Decoration around a marking line: spaces, punctuation, dashes, symbols.
const DECOR = '[\\s\\p{P}\\p{S}]*';
/** A line that is only the marking: decorated, joined to a tag ("CONFIDENTIAL-DRAFT") or a heading ("CONFIDENTIAL: ..."). */
const LINE_RE = new RegExp(`^${DECOR}(?:${words})(?:[-–—]\\S*${DECOR}|${DECOR}|\\s*:.*)$`, 'iu');
/** The first token of the text. */
const FIRST_RE = new RegExp(`^${DECOR}(?:${words})(?![\\p{L}\\p{N}])`, 'iu');
/**
 * The last token of the text, as a footer: not closing a sentence (no . ? ! after it) and on a short
 * last line ("Dokument poufne"), so "Please keep this confidential." does not count.
 */
const LAST_RE = new RegExp(`(?<![\\p{L}\\p{N}-])(?:${words})(?![\\s\\p{P}\\p{S}]*[.?!…])${DECOR}$`, 'iu');
const LAST_LINE_MAX_TOKENS = 3;
const lastHit = (tail: string): boolean => {
  if (!LAST_RE.test(tail)) return false;
  const lastLine = tail.trimEnd().split(/\r?\n/).pop() ?? '';
  return lastLine.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length <= LAST_LINE_MAX_TOKENS;
};

const lineHit = (lines: readonly string[]): boolean => lines.some((l) => LINE_RE.test(l));

export function hasConfidentialMarking(text: string): boolean {
  const long = text.length > WHOLE;
  const window = long ? `${text.slice(0, END)}\n${text.slice(-END)}` : text;
  if (PHRASE_RE.test(window)) return true;
  if (FIRST_RE.test(text.slice(0, END)) || lastHit(text.slice(-END))) return true;
  if (!long) return lineHit(text.split(/\r?\n/));
  // Long text: the lines cut by the window edges are partial, so they are not marking lines.
  return lineHit(text.slice(0, END).split(/\r?\n/).slice(0, -1)) || lineHit(text.slice(-END).split(/\r?\n/).slice(1));
}
