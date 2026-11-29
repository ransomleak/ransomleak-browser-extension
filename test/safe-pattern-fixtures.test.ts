import { describe, expect, it } from 'vitest';
import fixtures from '../src/detect/safe-pattern.fixtures.json';
import { compileCustom, unsafePattern } from '../src/detect/custom.ts';

const kept = (src: string): boolean => compileCustom([], [src]).patterns.length === 1;

// Shared with the backend rule (the reference): `accept` stays, `reject` is skipped on the device.
describe('shared safe-pattern fixtures', () => {
  it.each(fixtures.accept)('keeps %s', (src) => {
    expect(unsafePattern(src)).toBe(false);
    expect(kept(src)).toBe(true);
  });
  it.each(fixtures.reject)('skips %s', (src) => {
    // Skipped = flagged unsafe, or it does not compile with 'iu'.
    expect(kept(src)).toBe(false);
  });
  it('checks the raw admin string, not re.source: a 196-char pattern with 5 `/` is kept', () => {
    const src = `${'a/'.repeat(5)}${'b'.repeat(186)}`;
    expect(src.length).toBe(196);
    expect(new RegExp(src, 'iu').source.length).toBeGreaterThan(200); // re.source escapes each `/`
    expect(kept(src)).toBe(true);
  });
});
