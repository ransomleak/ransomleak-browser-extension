import { describe, expect, it } from 'vitest';
import { compileCustom } from '../src/detect/custom.ts';
import { countEmails, detectSensitive, hasCard, hasSecret, luhnValid } from '../src/detect/sensitive-paste.ts';

describe('sensitive paste detection', () => {
  it.each([
    'key = AKIAIOSFODNN7EXAMPLE',
    'token ghp_' + 'a'.repeat(36),
    'gho_' + 'B1'.repeat(18),
    'github_pat_11ABCDEFG0123456789_abcdefghijklmnopqrstuvwxyz',
    'SLACK=xoxb-1234567890-abcdefghij',
    'AIzaSyA-1234567890abcdefghijklmnopqrstu',
    'OPENAI_API_KEY=sk-proj-abcdefghijklmnopqrstuvwxyz012345',
    'sk-ant-api03-abcdefghijklmnopqrstuvwxyz',
    '-----BEGIN RSA PRIVATE KEY-----\nMIIE...',
    '-----BEGIN OPENSSH PRIVATE KEY-----',
    '-----BEGIN PRIVATE KEY-----',
    'Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U',
  ])('secret: %s', (s) => {
    expect(hasSecret(s)).toBe(true);
    expect(detectSensitive(s)).toBe('secret');
  });

  it.each([
    'Ask the model about AKIA and AWS keys in general',
    'my sk-short key',
    'skeleton-key-for-the-lock-is-here',
    '-----BEGIN PUBLIC KEY-----',
    'eyJ alone is not a token',
    'ghp_tooshort',
  ])('no secret: %s', (s) => expect(hasSecret(s)).toBe(false));

  it('card: Luhn-valid 13-19 digits, plain or grouped', () => {
    expect(luhnValid('4111111111111111')).toBe(true);
    expect(luhnValid('4111111111111112')).toBe(false);
    expect(hasCard('card 4111 1111 1111 1111 exp 12/29')).toBe(true);
    expect(hasCard('5500-0000-0000-0004')).toBe(true);
    expect(hasCard('378282246310005')).toBe(true); // Amex, 15 digits
    expect(detectSensitive('pay with 4111111111111111')).toBe('card');
  });

  it('no card: Luhn-invalid, too short or long, repeated digits, dates and phone numbers', () => {
    expect(hasCard('4111 1111 1111 1112')).toBe(false);
    expect(hasCard('order 123456789012')).toBe(false); // 12 digits
    expect(hasCard('41111111111111111111')).toBe(false); // 20 digits
    expect(hasCard('0000 0000 0000 0000')).toBe(false);
    expect(hasCard('Call +1 415 555 0100 on 2026-10-23')).toBe(false);
  });

  it('emails: 5 or more distinct addresses', () => {
    const five = 'a@x.com, b@x.com; c@y.org\nd@z.io e@acme.co.uk';
    expect(countEmails(five)).toBe(5);
    expect(detectSensitive(five)).toBe('emails');
    expect(detectSensitive('a@x.com A@X.COM a@x.com b@x.com c@x.com d@x.com')).toBe(null); // 4 distinct
    expect(detectSensitive('write to me at alice@example.com or bob@example.com')).toBe(null);
  });

  it('large: more than 2000 characters', () => {
    expect(detectSensitive('word '.repeat(401))).toBe('large');
    expect(detectSensitive('x'.repeat(2000))).toBe(null);
  });

  it('priority: secret > card > emails > large', () => {
    const emails = 'a@x.com b@x.com c@x.com d@x.com e@x.com';
    expect(detectSensitive(`${emails} 4111111111111111 AKIAIOSFODNN7EXAMPLE ${'z'.repeat(3000)}`)).toBe('secret');
    expect(detectSensitive(`${emails} 4111111111111111 ${'z '.repeat(1500)}`)).toBe('card');
    expect(detectSensitive(`${emails} ${'z '.repeat(1500)}`)).toBe('emails');
  });

  it('normal text and empty input are not flagged', () => {
    expect(detectSensitive('Summarise this paragraph about quarterly planning for the team.')).toBe(null);
    expect(detectSensitive('')).toBe(null);
    expect(detectSensitive(null)).toBe(null);
  });
});

describe('pii, confidential and custom categories', () => {
  it('IBAN: mod-97 and country length', async () => {
    const { hasPii, ibanValid } = await import('../src/detect/pii.ts');
    expect(hasPii('pay to DE89 3704 0044 0532 0130 00 please')).toBe(true);
    expect(hasPii('pay to DE89 3704 0044 0532 0130 01 please')).toBe(false);
    expect(ibanValid('GB82WEST12345698765432')).toBe(true);
    expect(ibanValid('GB82WEST1234569876543')).toBe(false); // wrong length for GB
    expect(ibanValid('NL91ABNA0417164300')).toBe(true);
    expect(hasPii('IBAN: NL91ABNA0417164300')).toBe(true);
    expect(hasPii('ref XX89370400440532013000')).toBe(false); // unknown country
  });

  it('US SSN rules', async () => {
    const { hasPii } = await import('../src/detect/pii.ts');
    expect(hasPii('SSN 123-45-6789')).toBe(true);
    for (const s of ['000-12-3456', '666-12-3456', '912-34-5678', '123-00-4567', '123-45-0000']) expect(hasPii(s)).toBe(false);
  });

  it('UK NINO format and prefix exclusions', async () => {
    const { hasPii } = await import('../src/detect/pii.ts');
    expect(hasPii('NI number AB 12 34 56 C')).toBe(true);
    expect(hasPii('NI number AB123456C')).toBe(true);
    for (const s of ['QQ123456C', 'GB123456A', 'NK123456A', 'AD123456E', 'DA123456A']) expect(hasPii(s)).toBe(false);
  });

  it('NL BSN: 11-proof, only when labelled', async () => {
    const { hasPii } = await import('../src/detect/pii.ts');
    expect(hasPii('BSN: 111222333')).toBe(true);
    expect(hasPii('BSN: 111222334')).toBe(false);
    expect(hasPii('number 111222333')).toBe(false);
  });

  it('DE Steuer-ID: ISO 7064 MOD 11,10 + digit repetition, labelled', async () => {
    const { hasPii, steuerIdValid } = await import('../src/detect/pii.ts');
    expect(hasPii('Steuer-ID: 86095742719')).toBe(true);
    expect(hasPii('Steuer-ID: 86 095 742 719')).toBe(true);
    expect(hasPii('Steuer-ID: 86095742718')).toBe(false);
    expect(hasPii('86095742719')).toBe(false);
    expect(steuerIdValid('01234567890')).toBe(false); // leading zero
    expect(steuerIdValid('12345678903')).toBe(false); // no repeated digit
  });

  it('UA РНОКПП checksum, labelled', async () => {
    const { hasPii } = await import('../src/detect/pii.ts');
    expect(hasPii('РНОКПП 1234567899')).toBe(true);
    expect(hasPii('ІПН: 1234567899')).toBe(true);
    expect(hasPii('РНОКПП 1234567890')).toBe(false);
    expect(hasPii('1234567899')).toBe(false);
  });

  it('phones: one is fine, five distinct are pii; dates and order numbers are not', async () => {
    const { hasPii } = await import('../src/detect/pii.ts');
    const phones = ['+1 202 555 0101', '+44 20 7946 0958', '+49 30 1234567', '(212) 555-0199', '+380 44 123 4567'];
    expect(hasPii(`call ${phones[0]}`)).toBe(false);
    expect(hasPii(phones.join('\n'))).toBe(true);
    expect(hasPii([phones[0], phones[0], phones[0], phones[0], phones[0]].join('\n'))).toBe(false);
    expect(hasPii('Order 2026-11-29 #48213 invoice 774412')).toBe(false);
    expect(hasPii(['4829104733', '5839201744', '6940312855', '7051423966', '8162534077'].join('\n'))).toBe(false);
    expect(hasPii(['+44 20 7946 0958', '+44 20 7946 0959', '+44 20 7946 0960', '+44 20 7946 0961', '+44 20 7946 0962'].join('\n'))).toBe(true);
    expect(hasPii(['tel 4829104733', 'tel 5839201744', 'tel 6940312855', 'tel 7051423966', 'tel 8162534077'].join('\n'))).toBe(true);
  });

  it('phones: IPv4 addresses, ISO dates and times, and words containing "tel" are not phones', async () => {
    const { hasPii } = await import('../src/detect/pii.ts');
    const ips = ['192.168.1.101', '10.0.0.12', '172.16.254.3', '203.0.113.45', '198.51.100.7'];
    expect(hasPii(ips.map((ip) => `${ip} - - [29/Nov/2024:10:15:32 +0000] "GET /index.html HTTP/1.1" 200 5120`).join('\n'))).toBe(false);
    expect(hasPii([10, 11, 12, 13, 14].map((h) => `2024-11-29 ${h}:15:32 INFO worker started job 4821`).join('\n'))).toBe(false);
    expect(hasPii([10, 11, 12, 13, 14].map((h) => `2024-11-29T${h}:15:32Z request served`).join('\n'))).toBe(false);
    expect(hasPii(['2024-11-29 4829104733', '2024.11.30 5839201744'].join('\n'))).toBe(false);
    expect(hasPii(['hotel 4829104733', 'intel 5839201744', 'hotel 6940312855', 'intel 7051423966', 'hotel 8162534077'].join('\n'))).toBe(false);
    expect(hasPii(['06.12.34.56.78', '06.23.45.67.89', '07.34.56.78.90', '06.45.67.89.01', '07.56.78.90.12'].join('\n'))).toBe(true);
    expect(hasPii(['1234-567-890', '2345-678-901', '3456-789-012', '4567-890-123', '5678-901-234'].join('\n'))).toBe(true);
    expect(hasPii(['phone: 4829104733', 'mobile 5839201744', 'тел. 6940312855', 'Tel 7051423966', 'telephone 8162534077'].join('\n'))).toBe(true);
    expect(hasPii(['+44 20 7946 0958', '+44 20 7946 0959', '+44 20 7946 0960', '+44 20 7946 0961', '+44 20 7946 0962'].join('\n'))).toBe(true);
  });

  it('confidential markings, head and tail only for long texts', async () => {
    const { hasConfidentialMarking } = await import('../src/detect/confidential.ts');
    expect(hasConfidentialMarking('CONFIDENTIAL — Q3 board pack')).toBe(true);
    expect(hasConfidentialMarking('Streng vertraulich: Gehälter')).toBe(true);
    expect(hasConfidentialMarking('Для службового користування')).toBe(true);
    expect(hasConfidentialMarking('Dokument poufne')).toBe(true);
    expect(hasConfidentialMarking('Weekly team update')).toBe(false);
    for (const t of ['privileged access review', 'least-privileged roles', 'non-confidential summary', 'cláusula de confidencialidad']) expect(hasConfidentialMarking(t)).toBe(false);
    const mid = `${'We reviewed the vendor contract terms. '.repeat(20)} The confidentiality clause in paragraph 3 and the confidential annex matter. ${'More notes follow here. '.repeat(20)}`;
    expect(hasConfidentialMarking(mid)).toBe(false);
    expect(hasConfidentialMarking(`${'x '.repeat(300)} do not distribute ${'y '.repeat(300)}`)).toBe(true);
    expect(hasConfidentialMarking('Privileged and confidential: draft')).toBe(true);
    const pad = 'lorem ipsum '.repeat(450);
    expect(hasConfidentialMarking(`${pad} CONFIDENTIAL ${pad}`)).toBe(false);
    expect(hasConfidentialMarking(`${pad} ${pad} Internal only`)).toBe(true);
  });

  it('one-word confidential markings count on their own line or as the first / last token, never mid-sentence', async () => {
    const { hasConfidentialMarking: h } = await import('../src/detect/confidential.ts');
    expect(h('How do I mark a Word document as confidential?')).toBe(false);
    expect(h('Please keep this confidential.')).toBe(false);
    expect(h('Is this vertraulich or not, and who decides that?')).toBe(false);
    expect(h('CONFIDENTIAL\nQ3 board pack: revenue up 12%')).toBe(true);
    expect(h('Q3 board pack\nrevenue up 12%\nStrictly confidential')).toBe(true);
    expect(h('Notes from the meeting\nconfidential')).toBe(true);
    expect(h('CONFIDENTIAL-DRAFT\nQ3 board pack')).toBe(true);
    expect(h('Intro line\n— CONFIDENTIAL —\nbody text')).toBe(true);
    expect(h('Intro line\nCONFIDENTIAL: board only\nbody text')).toBe(true);
    expect(h('Intro line\nКонфіденційно\nbody text')).toBe(true);
    expect(h('Intro line\nthe confidential annex is attached\nbody text')).toBe(false);
    const pad = 'lorem ipsum '.repeat(450);
    expect(h(`${pad}\nCONFIDENTIAL\n${pad}`)).toBe(false); // outside the scanned window
    expect(h(`${pad}\n${pad}\n— Confidential —`)).toBe(true);
  });

  it('custom keywords are whole-word, case-insensitive; patterns are bounded', async () => {
    const { hasCustom: has, compileCustom } = await import('../src/detect/custom.ts');
    const hasCustom = (t: string, k: string[], p: RegExp[], b?: number): boolean => has(t, compileCustom(k, p.map((r) => r.source)), b);
    expect(hasCustom('Project Falcon launch', ['Falcon'], [])).toBe(true);
    expect(hasCustom('project falcon launch', ['Falcon'], [])).toBe(true);
    expect(hasCustom('I like falconry', ['Falcon'], [])).toBe(false);
    expect(hasCustom('ticket ACME-1234', [], [/ACME-\d{4}/])).toBe(true);
    expect(hasCustom('ticket Falcon-12', [], [/(?:ACME|Falcon)-\d+/])).toBe(true);
    expect(hasCustom('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaab', [], [/(a|aa)+$/])).toBe(false);
    expect(hasCustom('xab', [], [/((ab))+/])).toBe(false); // quantified group containing a group: skipped
    expect(hasCustom('x(|b', [], [/[(|]+b/])).toBe(true); // ( and | inside a class do not count
    const t0 = performance.now();
    expect(hasCustom('a'.repeat(30) + 'b', [], [/(a+)+$/])).toBe(false);
    expect(performance.now() - t0).toBeLessThan(100);
    expect(hasCustom('Project Falcon', ['Falcon'], [], 0)).toBe(true); // keywords always run (escaped literals)
    expect(hasCustom('nothing here', [], [/ACME-\d{4}/], 0)).toBe(true); // budget spent with patterns unchecked: fails closed
    expect(hasCustom('nothing here', [], [], 0)).toBe(false); // nothing to check
  });

  it('unsafe custom pattern shapes are skipped, bounded ones kept', async () => {
    const { unsafePattern, CUSTOM_SCAN_CHARS, hasCustom, compileCustom } = await import('../src/detect/custom.ts');
    for (const p of ['.*.*.*=', '\\w+\\s*\\w+\\s*\\w+!', '(a?){5}', '(\\d{1,9}){1,9}', '(a|b)?', '((ab))+', '(a+)+', '(a|aa)+$',
      '\\u{41}+\\u{42}+', '(\\u{61}?){9}', 'a?b?c?d?', 'a{1,1000}b{1,1000}c', '[]a+b+', '[^]']) expect(unsafePattern(p), p).toBe(true);
    for (const p of ['(foo|bar)', '\\bPROJ-\\d{4}(-\\d{2})?\\b', '(?:ACME|Falcon)-\\d+', 'ACME-\\d{4}', '[(|]+b', '\\p{L}+', '(\\p{L}){2}',
      '(?<id>\\d{3})-\\d{2}', '\\{\\d+\\}', '\\d{4,6}', '[a-z]+']) expect(unsafePattern(p), p).toBe(false);
    expect(CUSTOM_SCAN_CHARS).toBe(5000);
    expect(hasCustom(`${'x'.repeat(5000)} ACME-1234`, compileCustom([], ['ACME-\\d{4}']))).toBe(false);
    expect(hasCustom('PROJ-1234-05', compileCustom([], ['\\bPROJ-\\d{4}(-\\d{2})?\\b']))).toBe(true);
  });

  it('priority and enabled set', () => {
    const iban = 'DE89 3704 0044 0532 0130 00';
    expect(detectSensitive(`key AKIAIOSFODNN7EXAMPLE and ${iban}`)).toBe('secret');
    expect(detectSensitive(`send to ${iban}`)).toBe('pii');
    expect(detectSensitive(`send to ${iban}`, { enabled: new Set(['secret', 'card', 'emails', 'large']) })).toBe(null);
    expect(detectSensitive('Project Falcon CONFIDENTIAL', { custom: compileCustom(['Falcon'], []) })).toBe('custom');
    expect(detectSensitive('CONFIDENTIAL memo')).toBe('confidential_doc');
    expect(detectSensitive('Project Falcon', { custom: compileCustom(['Falcon'], []), enabled: new Set(['secret']) })).toBe(null);
  });
});
