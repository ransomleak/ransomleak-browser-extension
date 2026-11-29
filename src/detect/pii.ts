// Personal-data detection for the AI paste guard. Checksums keep false positives low: an identifier
// counts only when its check digits are right. Runs in the content script; nothing is stored or sent.

/** IBAN length per country (the most common SEPA and nearby IBAN countries). */
export const IBAN_LENGTHS: Readonly<Record<string, number>> = {
  AD: 24, AE: 23, AT: 20, BE: 16, BG: 22, CH: 21, CY: 28, CZ: 24, DE: 22, DK: 18, EE: 20, ES: 24, FI: 18,
  FR: 27, GB: 22, GR: 27, HR: 21, HU: 28, IE: 22, IS: 26, IT: 27, LI: 21, LT: 20, LU: 20, LV: 21, MC: 27,
  MT: 31, NL: 18, NO: 15, PL: 28, PT: 25, RO: 24, SA: 24, SE: 24, SI: 19, SK: 24, TR: 26, UA: 29,
};

/** Full IBAN check (no spaces): known country, its exact length, alphanumeric BBAN, mod-97 == 1. */
export function ibanValid(iban: string): boolean {
  const len = IBAN_LENGTHS[iban.slice(0, 2)];
  if (!len || iban.length !== len || !/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(iban)) return false;
  const r = iban.slice(4) + iban.slice(0, 4);
  let rem = 0;
  for (const ch of r) {
    const c = ch.charCodeAt(0);
    const v = c >= 65 ? String(c - 55) : ch; // A=10 ... Z=35
    for (const d of v) rem = (rem * 10 + (d.charCodeAt(0) - 48)) % 97;
  }
  return rem === 1;
}

function hasIban(text: string): boolean {
  for (const m of text.matchAll(/(?<![A-Z0-9])([A-Z]{2}\d{2}(?: ?[A-Z0-9]){11,30})/g)) {
    const compact = m[1]!.replace(/ /g, '');
    const len = IBAN_LENGTHS[compact.slice(0, 2)];
    // The match may run into a following word; the country length says where the IBAN ends.
    if (len && compact.length >= len && ibanValid(compact.slice(0, len))) return true;
  }
  return false;
}

/** US SSN: area not 000, 666 or 900-999; group not 00; serial not 0000. */
function hasSsn(text: string): boolean {
  for (const m of text.matchAll(/(?<![\d-])(\d{3})-(\d{2})-(\d{4})(?![\d-])/g)) {
    const area = Number(m[1]);
    if (area === 0 || area === 666 || area >= 900 || m[2] === '00' || m[3] === '0000') continue;
    return true;
  }
  return false;
}

/** UK National Insurance number: HMRC format, prefixes BG GB KN NK NT TN ZZ never issued. */
function hasNino(text: string): boolean {
  const re = /(?<![A-Za-z0-9])([A-CEGHJ-PR-TW-Z][A-CEGHJ-NPR-TW-Z]) ?(\d{2}) ?(\d{2}) ?(\d{2}) ?([A-D])(?![A-Za-z0-9])/g;
  for (const m of text.matchAll(re)) {
    if (!['BG', 'GB', 'KN', 'NK', 'NT', 'TN', 'ZZ'].includes(m[1]!)) return true;
  }
  return false;
}

/** Dutch BSN 11-proof: 9..2 weights on the first eight digits, -1 on the last; sum divisible by 11. */
export function bsnValid(d: string): boolean {
  if (!/^\d{9}$/.test(d) || d === '000000000') return false;
  let sum = 0;
  for (let i = 0; i < 8; i++) sum += (9 - i) * (d.charCodeAt(i) - 48);
  sum -= d.charCodeAt(8) - 48;
  return sum % 11 === 0;
}

/**
 * German Steuer-ID: 11 digits, no leading zero; in the first ten exactly one digit occurs twice or three
 * times (three never all adjacent) and all others at most once; check digit by ISO 7064 MOD 11,10.
 */
export function steuerIdValid(d: string): boolean {
  if (!/^[1-9]\d{10}$/.test(d)) return false;
  const counts = new Array<number>(10).fill(0);
  for (let i = 0; i < 10; i++) counts[d.charCodeAt(i) - 48]!++;
  const multi = counts.filter((c) => c > 1);
  if (multi.length !== 1 || multi[0]! > 3) return false;
  if (multi[0] === 3 && /(\d)\1\1/.test(d.slice(0, 10))) return false;
  let product = 10;
  for (let i = 0; i < 10; i++) {
    let sum = (d.charCodeAt(i) - 48 + product) % 10;
    if (sum === 0) sum = 10;
    product = (sum * 2) % 11;
  }
  let check = 11 - product;
  if (check === 10) check = 0;
  return check === d.charCodeAt(10) - 48;
}

/** Ukrainian РНОКПП (ІПН): weights -1 5 7 9 4 6 10 5 7, sum mod 11 mod 10 is the 10th digit. */
export function rnokppValid(d: string): boolean {
  if (!/^\d{10}$/.test(d)) return false;
  const w = [-1, 5, 7, 9, 4, 6, 10, 5, 7];
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += w[i]! * (d.charCodeAt(i) - 48);
  return ((((sum % 11) + 11) % 11) % 10) === d.charCodeAt(9) - 48;
}

const SEP = '[\\s:#№.\\-]*';
const labelledRe = (label: string, num: string): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])(?:${label})${SEP}(${num})(?![\\p{N}])`, 'giu');
const BSN_RE = labelledRe('BSN', '\\d{9}');
const STEUER_RE = labelledRe('Steuer-?ID|Steuer-?Identifikationsnummer|Steueridentifikationsnummer|IdNr', '\\d{2} ?\\d{3} ?\\d{3} ?\\d{3}');
const RNOKPP_RE = labelledRe('РНОКПП|ІПН', '\\d{10}');
function labelled(text: string, re: RegExp, valid: (d: string) => boolean): boolean {
  re.lastIndex = 0;
  for (const m of text.matchAll(re)) if (valid(m[1]!.replace(/ /g, ''))) return true;
  return false;
}

/** This many distinct phone numbers or more count as personal data. */
export const MIN_PHONES = 5;
// Shapes that look like grouped digits but are not phone numbers: IPv4 addresses and ISO dates / times
// (log lines, timestamps). They are masked before phone matching so they never join a digit run.
// IPv4: four dotted octets 0-255, not part of a longer dotted run (06.12.34.56.78 is a phone, not an IP).
const IPV4_RE = /(?<![\d.])\d{1,3}(?:\.\d{1,3}){3}(?!\.?\d)/g;
const ipv4 = (m: string): boolean => m.split('.').every((o) => Number(o) <= 255);
const ISO_DATETIME_RE = /(?<!\d)\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:[.,]\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?(?!\d)|(?<![\d:])\d{1,2}:\d{2}(?::\d{2}(?:[.,]\d+)?)?(?![\d:])/g;
// A phone label as a word of its own: "tel", "phone", "mobile", "тел" (never inside "hotel" or "intel").
const PHONE_LABEL_RE = /(?<![\p{L}\p{N}])(?:tel(?:ephone)?|phone|mobile|тел(?:ефон)?)(?![\p{L}])/iu;
function countPhones(text: string, stopAt: number): number {
  const seen = new Set<string>();
  const masked = text.replace(IPV4_RE, (m) => (ipv4(m) ? '_'.repeat(m.length) : m)).replace(ISO_DATETIME_RE, (m) => '_'.repeat(m.length));
  for (const m of masked.matchAll(/\+?\d[\d ().-]{7,}\d/g)) {
    const raw = m[0];
    const digits = raw.replace(/\D/g, '');
    if (digits.length < 9 || digits.length > 15) continue;
    // Phone-shaped only: a leading +, or at least two digit groups, or a phone label just before.
    // A plain unbroken digit run (order ids, account numbers) never counts on its own; neither does a
    // run that starts with a year-month-day date the masking did not catch (2024.11.29 4829...).
    const grouped = /\d[ ().-]+\d/.test(raw) && !/^(?:19|20)\d{2}[-.](?:0[1-9]|1[0-2])[-.]/.test(raw);
    const before = masked.slice(Math.max(0, m.index! - 15), m.index);
    const labelled = PHONE_LABEL_RE.test(before);
    if (!raw.startsWith('+') && !grouped && !labelled) continue;
    seen.add(digits);
    if (seen.size >= stopAt) break;
  }
  return seen.size;
}

export function hasPii(text: string): boolean {
  return hasIban(text) || hasSsn(text) || hasNino(text)
    || labelled(text, BSN_RE, bsnValid)
    || labelled(text, STEUER_RE, steuerIdValid)
    || labelled(text, RNOKPP_RE, rnokppValid)
    || countPhones(text, MIN_PHONES) >= MIN_PHONES;
}
