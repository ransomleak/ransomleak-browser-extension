// Worker host used by the offscreen document: one worker, one check at a time, a hard time limit.
import type { PatternReply, PatternRequest } from './matcher.ts';

/** Hard limit per check; on overrun the worker is terminated and recreated. */
export const PATTERN_TIMEOUT_MS = 150;

export interface WorkerLike {
  postMessage(m: PatternRequest): void;
  terminate(): void;
  onmessage: ((e: MessageEvent<PatternReply>) => void) | null;
}
/** `index`: on timeout, the pattern (index into the request) that was running at the deadline. */
export interface CheckResult { match: boolean; timedOut: boolean; index?: number }

export function createPatternHost(makeWorker: () => WorkerLike, timeoutMs = PATTERN_TIMEOUT_MS) {
  let worker: WorkerLike | null = null;
  let nextId = 1;
  let queue: Promise<unknown> = Promise.resolve();
  const run = (patterns: readonly string[], text: string): Promise<CheckResult> => new Promise((resolve) => {
    const w = worker ?? (worker = makeWorker());
    const id = nextId++;
    let running: number | undefined;
    const timer = setTimeout(() => {
      // Catastrophic pattern: stop the worker mid-match; the next check gets a fresh one.
      w.onmessage = null;
      w.terminate();
      if (worker === w) worker = null;
      resolve({ match: false, timedOut: true, ...(running !== undefined ? { index: running } : {}) });
    }, timeoutMs);
    w.onmessage = (e) => {
      if (e.data?.id !== id) return;
      if (typeof e.data.running === 'number') { running = e.data.running; return; }
      clearTimeout(timer);
      w.onmessage = null;
      resolve({ match: e.data.match === true, timedOut: false });
    };
    // Privacy: the text is passed in memory to the worker only; it is not stored or logged here.
    w.postMessage({ id, patterns, text });
  });
  return {
    /** Serialized so a slow check never shares the worker (or its timer) with the next one. */
    check(patterns: readonly string[], text: string): Promise<CheckResult> {
      const p = queue.then(() => run(patterns, text));
      queue = p.catch(() => {});
      return p;
    },
  };
}
