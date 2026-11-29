// Worker host used by the offscreen document: one worker, one pattern at a time, a hard time limit each.
import type { PatternReply, PatternRequest } from './matcher.ts';

/** Hard limit per pattern (matching only, compile excluded); on overrun the worker is terminated and recreated. */
export const PATTERN_TIMEOUT_MS = 150;
/** Guard for a worker that never reports it compiled (should not happen; keeps a check from hanging). */
const COMPILE_GUARD_MS = 1_000;

export interface WorkerLike {
  postMessage(m: PatternRequest): void;
  terminate(): void;
  onmessage: ((e: MessageEvent<PatternReply>) => void) | null;
}
/** `timedOut`: indexes (into the request) of patterns that overran; each counts as a hit (fail closed). */
export interface CheckResult { match: boolean; timedOut: number[] }

export function createPatternHost(makeWorker: () => WorkerLike, timeoutMs = PATTERN_TIMEOUT_MS) {
  let worker: WorkerLike | null = null;
  let nextId = 1;
  let queue: Promise<unknown> = Promise.resolve();

  /** 'match' | 'miss' | 'timeout' for one pattern. */
  const runOne = (pattern: string, text: string): Promise<'match' | 'miss' | 'timeout'> => new Promise((resolve) => {
    const w = worker ?? (worker = makeWorker());
    const id = nextId++;
    const kill = (): void => {
      // Overran: stop the worker mid-match; the next pattern gets a fresh one.
      w.onmessage = null;
      w.terminate();
      if (worker === w) worker = null;
      resolve('timeout');
    };
    let timer = setTimeout(kill, COMPILE_GUARD_MS);
    w.onmessage = (e) => {
      if (e.data?.id !== id) return;
      if (e.data.ready) { clearTimeout(timer); timer = setTimeout(kill, timeoutMs); return; }
      clearTimeout(timer);
      w.onmessage = null;
      resolve(e.data.match === true ? 'match' : 'miss');
    };
    // Privacy: the text is passed in memory to the worker only; it is not stored or logged here.
    w.postMessage({ id, pattern, text });
  });

  const run = async (patterns: readonly string[], text: string): Promise<CheckResult> => {
    const timedOut: number[] = [];
    for (let i = 0; i < patterns.length; i++) {
      const r = await runOne(patterns[i]!, text);
      if (r === 'match') return { match: true, timedOut };
      if (r === 'timeout') timedOut.push(i); // keep going: later patterns are still evaluated
    }
    return { match: timedOut.length > 0, timedOut };
  };

  return {
    /** Serialized so a slow check never shares the worker (or its timer) with the next one. */
    check(patterns: readonly string[], text: string): Promise<CheckResult> {
      const p = queue.then(() => run(patterns, text));
      queue = p.catch(() => {});
      return p;
    },
  };
}
