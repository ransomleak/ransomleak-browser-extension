// Worker host used by the offscreen document: one worker, the text sent once per check, a hard time limit per pattern.
import { PER_PATTERN_MS } from '../lib/pattern-deadline.ts';
import type { PatternReply, PatternRequest } from './pattern-worker.ts';

/** Hard limit per pattern (matching only, compile excluded); on overrun the worker is terminated and recreated. */
export const PATTERN_TIMEOUT_MS = PER_PATTERN_MS;
/** Guard for a worker that never reports it compiled (should not happen; keeps a check from hanging). */
const COMPILE_GUARD_MS = 1_000;

export interface WorkerLike {
  postMessage(m: PatternRequest): void;
  terminate(): void;
  onmessage: ((e: MessageEvent<PatternReply>) => void) | null;
}
/** `timedOut`: indexes (into the request) of patterns that overran; each counts as a hit (fail closed). */
export interface CheckResult { match: boolean; timedOut: number[] }

type Outcome = { kind: 'match' } | { kind: 'done' } | { kind: 'timeout'; index: number };

export function createPatternHost(makeWorker: () => WorkerLike, timeoutMs = PATTERN_TIMEOUT_MS) {
  let worker: WorkerLike | null = null;
  let nextId = 1;
  let queue: Promise<unknown> = Promise.resolve();

  /** Runs `patterns` from `from` in one worker round trip; resolves on a match, completion or the first overrun. */
  const runFrom = (patterns: readonly string[], text: string, from: number): Promise<Outcome> => new Promise((resolve) => {
    const w = worker ?? (worker = makeWorker());
    const id = nextId++;
    let expected = from; // the pattern being compiled or matched: blamed if the deadline passes
    let timer: ReturnType<typeof setTimeout>;
    const end = (o: Outcome): void => { clearTimeout(timer); w.onmessage = null; resolve(o); };
    const kill = (): void => {
      // Overran: stop the worker mid-match; the next pattern gets a fresh one.
      w.terminate();
      if (worker === w) worker = null;
      end({ kind: 'timeout', index: expected });
    };
    timer = setTimeout(kill, COMPILE_GUARD_MS);
    w.onmessage = (e) => {
      const d = e.data;
      if (d?.id !== id) return;
      clearTimeout(timer);
      if (d.phase === 'start') { expected = d.i; timer = setTimeout(kill, timeoutMs); return; }
      if (d.phase === 'done' && d.match) return end({ kind: 'match' });
      if (d.i >= patterns.length - 1) return end({ kind: 'done' });
      expected = d.i + 1; // compiling the next one
      timer = setTimeout(kill, COMPILE_GUARD_MS);
    };
    // Privacy: the text is passed in memory to the worker only; it is not stored or logged here.
    w.postMessage({ id, patterns, text, from });
  });

  const run = async (patterns: readonly string[], text: string): Promise<CheckResult> => {
    const timedOut: number[] = [];
    let from = 0;
    while (from < patterns.length) {
      const o = await runFrom(patterns, text, from);
      if (o.kind === 'match') return { match: true, timedOut };
      if (o.kind === 'done') break;
      timedOut.push(o.index); // keep going: later patterns are still evaluated
      from = o.index + 1;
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
