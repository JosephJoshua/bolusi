// Lets one model be judged on its answers (docs/ai.md, "Measuring the answers"). The app gives up on
// a busy provider and asks the next model; here a refused or silent call is made again until it goes
// through. What was refused is counted on its own, and the time it took is left out of the answer's.
import { AsyncLocalStorage } from 'node:async_hooks';
import { setTimeout as sleep } from 'node:timers/promises';

import { AiProviderError, type AiProvider, type AiReply } from '../src/ai/providers.js';

const TRIES = 12;
/** A call that has written nothing for this long is made again. */
const SILENT_MS = 45_000;

/** One call as it went over the wire, refused ones included. */
export interface Try {
  readonly ms: number;
  readonly firstMs: number | null;
  readonly error: string | null;
}

/** Milliseconds a question lost to refused calls and the waits after them. */
const lost = new AsyncLocalStorage<{ ms: number }>();

export function withLostTime<T>(run: (lostMs: () => number) => Promise<T>): Promise<T> {
  const store = { ms: 0 };
  return lost.run(store, () => run(() => store.ms));
}

/** `Date.now` without the lost time, so an answer's own time limits do not count it either. */
export function clockWithoutLostTime(): () => number {
  const now = Date.now.bind(Date);
  return () => now() - (lost.getStore()?.ms ?? 0);
}

export function patient(provider: AiProvider, tries: Try[]): AiProvider {
  async function again(
    signal: AbortSignal,
    call: (signal: AbortSignal, wrote: () => void) => Promise<AiReply>,
  ): Promise<AiReply> {
    for (let n = 1; ; n += 1) {
      const started = performance.now();
      const since = () => performance.now() - started;
      let firstMs: number | null = null;
      const silent = new AbortController();
      const silence = setTimeout(() => {
        silent.abort(new Error('silent'));
      }, SILENT_MS);
      try {
        const reply = await call(AbortSignal.any([signal, silent.signal]), () => {
          clearTimeout(silence);
          firstMs ??= since();
        });
        tries.push({ ms: since(), firstMs, error: null });
        return reply;
      } catch (error) {
        tries.push({ ms: since(), firstMs, error: (error as Error).message });
        const passes = error instanceof AiProviderError && error.retryable;
        if (!passes || signal.aborted || n === TRIES) throw error;
        await sleep(Math.min(30_000, 1_000 * 2 ** n) * (0.5 + Math.random() / 2));
        const store = lost.getStore();
        if (store !== undefined) store.ms += since();
      } finally {
        clearTimeout(silence);
      }
    }
  }
  const { stream } = provider;
  return {
    complete: (model, call, signal) => again(signal, (s) => provider.complete(model, call, s)),
    ...(stream === undefined
      ? {}
      : {
          stream: (model, call, signal, onText) =>
            again(signal, (s, wrote) =>
              stream(model, call, s, (soFar) => {
                wrote();
                onText(soFar);
              }),
            ),
        }),
  };
}
