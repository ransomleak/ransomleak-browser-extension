// Offscreen document (reason WORKERS): hosts the custom-pattern worker for the service worker, which
// cannot create Web Workers itself. Answers only 'offscreen-pattern-check' from this extension's service
// worker (never from a tab). Privacy: the pasted text is held in memory for the check only and passed to
// the worker; it is never stored, logged or sent off the device. The reply is a boolean plus a timeout flag.
import { createPatternHost } from './host.ts';

const host = createPatternHost(() => new Worker(new URL('./pattern-worker.ts', import.meta.url), { type: 'module' }));

chrome.runtime.onMessage.addListener((msg: { type?: unknown; patterns?: unknown; text?: unknown }, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || sender.tab || msg?.type !== 'offscreen-pattern-check') return false;
  const patterns = Array.isArray(msg.patterns) ? msg.patterns.filter((p): p is string => typeof p === 'string') : [];
  const text = typeof msg.text === 'string' ? msg.text : '';
  host.check(patterns, text).then(sendResponse, () => sendResponse({ match: false, timedOut: false }));
  return true;
});
