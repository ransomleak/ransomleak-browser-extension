// One deadline formula for the custom-pattern check, shared by the content script and the service worker.
/** Hard limit per pattern inside the worker (matching only, compile excluded). */
export const PER_PATTERN_MS = 150;
/** Slack for offscreen startup and compiles beyond the per-pattern limits. */
const RELAY_SLACK_MS = 1_000;
/** The content script waits this much longer than the service worker, so the background's answer (or its own
 *  fail-closed "late" answer) normally arrives first. */
export const CONTENT_MARGIN_MS = 500;

/** How long the service worker waits for the offscreen relay with `n` patterns; the content script adds CONTENT_MARGIN_MS. */
export function patternDeadlineMs(n: number): number {
  return RELAY_SLACK_MS + PER_PATTERN_MS * n;
}
