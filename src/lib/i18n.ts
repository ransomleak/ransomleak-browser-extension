// Extension-page strings, shared by the popup and the warning page. Side-effect free on purpose:
// importing an entry module (warning.ts) would run its main() in the importer.
import de from './i18n/de.json';
import en from './i18n/en.json';
import fr from './i18n/fr.json';
import it from './i18n/it.json';
import nl from './i18n/nl.json';
import uk from './i18n/uk.json';

export type Strings = typeof en;
export { isSupportedLocale, LOCALES, type Locale } from './locales.ts';
/**
 * Keys that fr, it and nl do not translate yet: they show the English text there. Every OTHER key must be
 * present in those locales (checked at build time below), so a new untranslated key fails the build until
 * it is translated or added here. de and uk must be complete.
 */
export const EN_FALLBACK_KEYS = ['pop_ai_guard_log'] as const satisfies readonly (keyof Strings)[];
type FallbackStrings = Omit<Strings, (typeof EN_FALLBACK_KEYS)[number]> & Partial<Strings>;
const merged = (l: FallbackStrings): Strings => ({ ...en, ...l });
const ALL: Record<string, Strings> = { en, de: de satisfies Strings, fr: merged(fr), it: merged(it), nl: merged(nl), uk: uk satisfies Strings };
export const stringsFor = (locale: string): Strings => ALL[locale] ?? en;
