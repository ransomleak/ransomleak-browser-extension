import { describe, expect, it } from 'vitest';
import fixtures from '../src/detect/safe-pattern.fixtures.json';
import { unsafePattern } from '../src/detect/custom.ts';
import { compilePattern } from '../src/offscreen/pattern-worker.ts';

// Shared with the backend rule (the reference): `accept` stays, `reject` is skipped on the device.
describe('shared safe-pattern fixtures', () => {
  it.each(fixtures.accept)('keeps %s', (src) => {
    expect(unsafePattern(src)).toBe(false);
    expect(compilePattern(src)).toBeInstanceOf(RegExp);
  });
  it.each(fixtures.reject)('skips %s', (src) => {
    // Skipped = flagged unsafe, or it does not compile with 'iu'.
    expect(compilePattern(src)).toBeNull();
  });
});
