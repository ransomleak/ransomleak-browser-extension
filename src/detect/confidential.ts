// Confidentiality markings (headers, footers, legal privilege). The phrases are detection data, not UI copy.
// Markings sit at the top or bottom of a document, so long texts are only checked at both ends.

const PHRASES: readonly string[] = [
  // en
  'confidential', 'internal only', 'internal use only', 'attorney-client', 'privileged', 'do not distribute',
  'not for distribution', 'strictly private',
  // de
  'vertraulich', 'streng vertraulich', 'nur für den internen gebrauch', 'nur zur internen verwendung',
  // uk
  'конфіденційно', 'для службового користування', 'не для поширення',
  // fr
  'confidentiel', 'usage interne uniquement', 'ne pas diffuser',
  // es
  'confidencial', 'solo para uso interno', 'no distribuir',
  // it
  'riservato', 'strettamente riservato', 'solo per uso interno',
  // nl
  'vertrouwelijk', 'alleen voor intern gebruik',
  // pl
  'poufne', 'ściśle tajne', 'tylko do użytku wewnętrznego',
];

const WHOLE = 4096;
const END = 2048;

export function hasConfidentialMarking(text: string): boolean {
  const s = (text.length <= WHOLE ? text : `${text.slice(0, END)}\n${text.slice(-END)}`).toLowerCase();
  return PHRASES.some((p) => s.includes(p));
}
