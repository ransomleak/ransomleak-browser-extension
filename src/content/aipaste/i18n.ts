// Sensitive-paste overlay strings. Locale: the tenant's language first, then the browser language
// (same rule as the consent overlay), then English. `{what}` is replaced by the category phrase,
// `{kind}` by the short category name and `{tool}` by the AI tool's name.
import type { PasteCategory } from '../../detect/sensitive-paste.ts';

const en = {
  titleWarn: 'Check this before you paste it',
  titleBlock: 'This paste is blocked',
  bodyWarn: 'This paste may contain {what}. Your security team asks you not to share it with AI tools.',
  bodyBlock: 'This paste may contain {what}. Your security team doesn\'t allow sharing it with AI tools.',
  secret: 'a password, API key or access token',
  card: 'a payment card number',
  emails: 'a list of email addresses',
  large: 'a large amount of text, such as a document or code',
  pii: 'personal data, such as an IBAN, a national ID or phone numbers',
  confidential_doc: 'a document marked confidential',
  custom: 'information your organization marked as sensitive',
  cancel: 'Don\'t paste',
  paste: 'Paste anyway',
  ok: 'OK',
  learn: 'Learn why (60 s)',
  trustWarn: 'Your organization sees only that {kind} was flagged on {tool} and what you chose — never what you pasted.',
  trustBlock: 'Your organization sees only that {kind} was stopped on {tool} — never what you pasted.',
  kind_secret: 'a password or key',
  kind_card: 'a card number',
  kind_pii: 'personal data',
  kind_confidential_doc: 'a document marked confidential',
  kind_custom: 'information your organization marked as sensitive',
  kind_emails: 'a list of email addresses',
  kind_large: 'a large block of text',
  approved: 'Use an approved tool',
};
export type MsgKey = keyof typeof en;
type Table = Record<MsgKey, string>;

/**
 * Keys that fr, it and nl do not translate yet: they show the English text there. Listed explicitly so
 * the fallback is a decision, not an accident: a locale typed `FallbackLocale` must have every OTHER key,
 * so any new key missing from fr/it/nl fails the build until it is translated or added here.
 */
export const EN_FALLBACK_KEYS = [
  'pii', 'confidential_doc', 'custom', 'trustWarn', 'trustBlock',
  'kind_secret', 'kind_card', 'kind_pii', 'kind_confidential_doc', 'kind_custom', 'kind_emails', 'kind_large', 'approved',
] as const satisfies readonly MsgKey[];
export type EnFallbackKey = (typeof EN_FALLBACK_KEYS)[number];
type FallbackLocale = Omit<Table, EnFallbackKey> & Partial<Pick<Table, EnFallbackKey>>;

const de: Table = {
  titleWarn: 'Prüfen Sie das, bevor Sie es einfügen',
  titleBlock: 'Dieses Einfügen ist blockiert',
  bodyWarn: 'Der eingefügte Inhalt enthält möglicherweise {what}. Ihr Sicherheitsteam bittet Sie, so etwas nicht mit KI-Tools zu teilen.',
  bodyBlock: 'Der eingefügte Inhalt enthält möglicherweise {what}. Ihr Sicherheitsteam erlaubt nicht, so etwas mit KI-Tools zu teilen.',
  secret: 'ein Passwort, einen API-Schlüssel oder ein Zugriffstoken',
  card: 'eine Zahlungskartennummer',
  emails: 'eine Liste von E-Mail-Adressen',
  large: 'eine große Textmenge, etwa ein Dokument oder Code',
  pii: 'personenbezogene Daten, etwa eine IBAN, eine Ausweisnummer oder Telefonnummern',
  confidential_doc: 'ein als vertraulich markiertes Dokument',
  custom: 'Informationen, die Ihre Organisation als sensibel markiert hat',
  cancel: 'Nicht einfügen',
  paste: 'Trotzdem einfügen',
  ok: 'OK',
  learn: 'Mehr erfahren (60 s)',
  trustWarn: 'Ihre Organisation erfährt nur, dass das Einfügen von {kind} in {tool} markiert wurde und wie Sie sich entschieden haben – nie, was Sie eingefügt haben.',
  trustBlock: 'Ihre Organisation erfährt nur, dass das Einfügen von {kind} in {tool} gestoppt wurde – nie, was Sie eingefügt haben.',
  kind_secret: 'einem Passwort oder Schlüssel',
  kind_card: 'einer Kartennummer',
  kind_pii: 'personenbezogenen Daten',
  kind_confidential_doc: 'einem als vertraulich markierten Dokument',
  kind_custom: 'Informationen, die Ihre Organisation als sensibel markiert hat',
  kind_emails: 'einer Liste von E-Mail-Adressen',
  kind_large: 'einem großen Textblock',
  approved: 'Ein freigegebenes Tool nutzen',
};
const fr: FallbackLocale = {
  titleWarn: 'Vérifiez avant de coller',
  titleBlock: 'Ce collage est bloqué',
  bodyWarn: 'Ce contenu peut contenir {what}. Votre équipe de sécurité vous demande de ne pas le partager avec des outils d\'IA.',
  bodyBlock: 'Ce contenu peut contenir {what}. Votre équipe de sécurité n\'autorise pas son partage avec des outils d\'IA.',
  secret: 'un mot de passe, une clé d\'API ou un jeton d\'accès',
  card: 'un numéro de carte de paiement',
  emails: 'une liste d\'adresses e-mail',
  large: 'une grande quantité de texte, comme un document ou du code',
  cancel: 'Ne pas coller',
  paste: 'Coller quand même',
  ok: 'OK',
  learn: 'Pourquoi ? (60 s)',
};
const it: FallbackLocale = {
  titleWarn: 'Controlla prima di incollare',
  titleBlock: 'Questo incolla è bloccato',
  bodyWarn: 'Questo contenuto potrebbe includere {what}. Il tuo team di sicurezza ti chiede di non condividerlo con strumenti di IA.',
  bodyBlock: 'Questo contenuto potrebbe includere {what}. Il tuo team di sicurezza non consente di condividerlo con strumenti di IA.',
  secret: 'una password, una chiave API o un token di accesso',
  card: 'un numero di carta di pagamento',
  emails: 'un elenco di indirizzi email',
  large: 'una grande quantità di testo, come un documento o del codice',
  cancel: 'Non incollare',
  paste: 'Incolla comunque',
  ok: 'OK',
  learn: 'Scopri perché (60 s)',
};
const nl: FallbackLocale = {
  titleWarn: 'Controleer dit voordat je het plakt',
  titleBlock: 'Plakken is geblokkeerd',
  bodyWarn: 'Wat je plakt bevat mogelijk {what}. Je beveiligingsteam vraagt je dit niet met AI-tools te delen.',
  bodyBlock: 'Wat je plakt bevat mogelijk {what}. Je beveiligingsteam staat niet toe dat je dit met AI-tools deelt.',
  secret: 'een wachtwoord, API-sleutel of toegangstoken',
  card: 'een betaalkaartnummer',
  emails: 'een lijst met e-mailadressen',
  large: 'een grote hoeveelheid tekst, zoals een document of code',
  cancel: 'Niet plakken',
  paste: 'Toch plakken',
  ok: 'OK',
  learn: 'Waarom? (60 s)',
};
const uk: Table = {
  titleWarn: 'Перевірте це, перш ніж вставити',
  titleBlock: 'Вставлення заблоковано',
  bodyWarn: 'Те, що ви вставляєте, може містити {what}. Ваша команда безпеки просить не ділитися цим з інструментами ШІ.',
  bodyBlock: 'Те, що ви вставляєте, може містити {what}. Ваша команда безпеки не дозволяє ділитися цим з інструментами ШІ.',
  secret: 'пароль, API-ключ або токен доступу',
  card: 'номер платіжної картки',
  emails: 'список адрес електронної пошти',
  large: 'великий обсяг тексту, наприклад документ або код',
  pii: 'персональні дані, наприклад IBAN, національний ідентифікатор або номери телефонів',
  confidential_doc: 'документ із позначкою «конфіденційно»',
  custom: 'інформацію, яку ваша організація позначила як чутливу',
  cancel: 'Не вставляти',
  paste: 'Усе одно вставити',
  ok: 'OK',
  learn: 'Чому це небезпечно (60 с)',
  trustWarn: 'Ваша організація бачить лише, що вставлення {kind} у {tool} було позначено, і що ви обрали, а не те, що ви вставили.',
  trustBlock: 'Ваша організація бачить лише, що вставлення {kind} у {tool} було зупинено, а не те, що ви вставили.',
  kind_secret: 'пароля чи ключа',
  kind_card: 'номера картки',
  kind_pii: 'персональних даних',
  kind_confidential_doc: 'документа з позначкою «конфіденційно»',
  kind_custom: 'інформації, яку ваша організація позначила як чутливу',
  kind_emails: 'списку адрес електронної пошти',
  kind_large: 'великого блоку тексту',
  approved: 'Скористатися схваленим інструментом',
};

const merged = (l: FallbackLocale): Table => ({ ...en, ...l });
const ALL: Record<string, Table> = { en, de, fr: merged(fr), it: merged(it), nl: merged(nl), uk };
/** Every locale table, exposed for tests that scan all copy. */
export const ALL_MESSAGES: Readonly<Record<string, Table>> = ALL;

/** Picks a supported locale: the tenant locale first, then the browser language, then 'en'. */
export function pickLocale(tenant?: string | null, browser?: string | null): string {
  for (const c of [tenant, browser]) {
    const base = (c ?? '').toLowerCase().split(/[-_]/)[0]!;
    if (base in ALL) return base;
  }
  return 'en';
}

export interface PasteText { title: string; body: string; cancel: string; paste: string; ok: string; learn: string; trust: string; approved: string }

export function pasteText(category: PasteCategory, block: boolean, locale = 'en', tool?: string): PasteText {
  const tb = ALL[locale] ?? en;
  return {
    title: block ? tb.titleBlock : tb.titleWarn,
    // Function replacements: a tool name like "Acme $' AI" must not be read as a replacement pattern.
    body: (block ? tb.bodyBlock : tb.bodyWarn).replace('{what}', () => tb[category]),
    cancel: tb.cancel,
    paste: tb.paste,
    ok: tb.ok,
    learn: tb.learn,
    trust: (block ? tb.trustBlock : tb.trustWarn)
      .replace('{kind}', () => tb[`kind_${category}`])
      .replace('{tool}', () => tool ?? '{tool}'),
    approved: tb.approved,
  };
}
