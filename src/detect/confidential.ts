// Confidentiality markings (headers, footers, legal privilege). The phrases are detection data, not UI copy.
// Phrases match on Unicode word boundaries ("confidentiality", "non-confidential" do not count). A bare
// one-word marking counts only near the top or bottom (a header or footer); multi-word markings count
// anywhere in the scanned window: the whole text up to 4096 chars, otherwise its first and last 2048.

/** One-word markings: only within the first or last EDGE characters. */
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

const WHOLE = 4096;
const END = 2048;
const EDGE = 300;

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Not preceded or followed by a letter, digit or hyphen (so "non-confidential" is not a marking).
const compile = (list: readonly string[]): RegExp =>
  new RegExp(`(?<![\\p{L}\\p{N}-])(?:${list.map(escape).join('|')})(?![\\p{L}\\p{N}-])`, 'iu');
const EDGE_RE = compile(EDGE_WORDS);
const PHRASE_RE = compile(PHRASES);

export function hasConfidentialMarking(text: string): boolean {
  const window = text.length <= WHOLE ? text : `${text.slice(0, END)}\n${text.slice(-END)}`;
  if (PHRASE_RE.test(window)) return true;
  const edges = text.length <= 2 * EDGE ? text : `${text.slice(0, EDGE)}\n${text.slice(-EDGE)}`;
  return EDGE_RE.test(edges);
}
