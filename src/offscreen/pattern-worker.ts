// Dedicated Web Worker that runs one tenant custom regex pattern per message. A RegExp.test cannot be
// interrupted, so it runs here, where the offscreen document can terminate the worker on overrun.
// Privacy: the pasted text arrives in memory only, is tested and dropped; it is never stored, logged or
// sent anywhere. Only a boolean (match / no match) is posted back.
import { compilePattern, matchPattern, type PatternReply, type PatternRequest } from './matcher.ts';

const cache = new Map<string, RegExp | null>();

self.onmessage = (e: MessageEvent<PatternRequest>) => {
  const { id, pattern, text } = e.data;
  const post = (r: PatternReply): void => (self as unknown as Worker).postMessage(r);
  if (!cache.has(pattern)) cache.set(pattern, compilePattern(pattern));
  post({ id, ready: true }); // compile done: the host's 150 ms deadline starts now
  post({ id, match: matchPattern(cache.get(pattern)!, typeof text === 'string' ? text : '') });
};
