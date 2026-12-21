// CHAOS-02 with the fault on a pull batch. The model is in chaos-02-support.ts.
import { describe, expect, test } from 'vitest';

import { FaultFetch, type FaultPoint } from '../src/fault-fetch.js';
import { activeVolumes, nightlyX4Seeds, resolveSeeds, withSeed } from '../src/index.js';
import {
  ManualTimer,
  deviceOpCount,
  buildFixture,
  buildLoop,
  resumeViaBackoff,
  driveToConvergence,
  assertConverged,
  crashOnceTransaction,
  chaos02Seeds,
  PUSH_BATCH,
  PULL_LIMIT,
} from './chaos-02-support.js';

describe('CHAOS-02 interrupted sync at a pull batch boundary', () => {
  const volumes = activeVolumes();
  const perSide = volumes.interruptedOpsPerSide;

  for (const seed of chaos02Seeds(nightlyX4Seeds('CHAOS-02', resolveSeeds()))) {
    // Each fault is a REPRESENTATIVE batch boundary at the FULL spec volume (§3.6). Push requests are
    // indices [0, pushBatches); pull requests follow. `perSide` ⇒ 4 push batches at CI scale.
    const pushBatches = Math.ceil(perSide / PUSH_BATCH);
    const pullBoundary = pushBatches + 1; // the 2nd pull batch

    for (const point of ['F1', 'F2'] as const) {
      test(`CHAOS-02 ${point} at a PULL batch boundary → resume re-pulls, converges [seed ${seed}]`, async () => {
        await withSeed(
          seed,
          async () => {
            const fx = await buildFixture(seed, perSide);
            try {
              const faultFetch = new FaultFetch(fx.server.fetch, [
                { atIndex: pullBoundary, point },
              ]);
              const timer = new ManualTimer();
              const loop = buildLoop(fx, faultFetch, timer, (fn) => fx.device.transaction(fn));
              await loop.hydrate();
              await driveToConvergence(loop, timer);
              // DENOMINATOR (§2.11): the pull was genuinely interrupted at its boundary.
              expect(faultFetch.requestCount).toBeGreaterThan(pullBoundary);
              expect(timer.scheduledCount()).toBeGreaterThan(0);
              expect(timer.pending()).toBe(0);
              await assertConverged(fx);
            } finally {
              await fx.close();
            }
          },
          'CHAOS-02',
        );
      });
    }

    test(`CHAOS-02 F5 crash mid apply-transaction at a PULL boundary → rollback, re-pull re-applies, converges [seed ${seed}]`, async () => {
      await withSeed(
        seed,
        async () => {
          const fx = await buildFixture(seed, perSide);
          try {
            const faultFetch = new FaultFetch(fx.server.fetch, [
              { atIndex: pullBoundary, point: 'F5' as FaultPoint },
            ]);
            const timer = new ManualTimer();
            const crash = crashOnceTransaction(fx, faultFetch);
            const loop = buildLoop(fx, faultFetch, timer, crash.transaction);
            await loop.hydrate();

            // Run the FIRST cycle only, so the post-crash state is observable BEFORE the resume.
            loop.requestSync('manual');
            await loop.settle();
            expect(crash.fired()).toBe(1); // the crash DID fire (denominator, T-14)
            expect(timer.scheduledCount()).toBeGreaterThan(0); // and forced a real backoff

            // THE ROLLBACK, PROVEN. `fn()` had already inserted the batch's ops AND written the
            // cursor (pull.ts steps 3–4) when the crash threw; if the transaction had NOT rolled
            // back, those ops would be here. The device holds its own pushed ops plus EXACTLY the
            // one pull batch that committed before the crashed one — the crashed batch is gone.
            expect(await deviceOpCount(fx.device)).toBe(fx.localCount + PULL_LIMIT);

            // Now let the backoff elapse: the re-pull from the UNMOVED cursor re-applies the batch.
            await resumeViaBackoff(loop, timer);
            expect(timer.pending()).toBe(0);
            await assertConverged(fx);
          } finally {
            await fx.close();
          }
        },
        'CHAOS-02',
      );
    });
  }
});
