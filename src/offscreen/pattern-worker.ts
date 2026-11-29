// Dedicated Web Worker that runs tenant custom regex patterns. A RegExp.test cannot be interrupted, so it
// runs here, where the offscreen document can terminate the whole worker when it overruns its time limit.
// Privacy: the pasted text arrives in memory only, is tested and dropped; it is never stored, logged or
// sent anywhere. Only a boolean (match / no match) is posted back.
import { compilePatterns, matchPatterns, type PatternReply, type PatternRequest } from './matcher.ts';

let cacheKey = '';
let cache: (RegExp | null)[] = [];

self.onmessage = (e: MessageEvent<PatternRequest>) => {
  const { id, patterns, text } = e.data;
  const key = patterns.join('\u0000');
  if (key !== cacheKey) { cache = compilePatterns(patterns); cacheKey = key; }
  const post = (r: PatternReply): void => (self as unknown as Worker).postMessage(r);
  // Progress (index only) before each pattern, so the host knows which one was running at the deadline.
  post({ id, match: matchPatterns(cache, typeof text === 'string' ? text : '', (i) => post({ id, running: i })) });
};
