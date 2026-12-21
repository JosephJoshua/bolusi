// CHAOS-02 with the fault on a push batch, and the controls. The model is in chaos-02-support.ts.
import { describe, expect, test } from 'vitest';

import { FaultFetch } from '../src/fault-fetch.js';
import { canonicalFold } from '../src/oracle.js';
import { activeVolumes, nightlyX4Seeds, resolveSeeds, withSeed } from '../src/index.js';
import {
  ManualTimer,
  buildFixture,
  buildLoop,
  driveToConvergence,
  assertConverged,
  chaos02Seeds,
  PUSH_BATCH,
} from './chaos-02-support.js';

describe('CHAOS-02 interrupted sync at a push batch boundary, and its controls', () => {
  const volumes = activeVolumes();
  const perSide = volumes.interruptedOpsPerSide;

  for (const seed of chaos02Seeds(nightlyX4Seeds('CHAOS-02', resolveSeeds()))) {
    // Each fault is a REPRESENTATIVE batch boundary at the FULL spec volume (§3.6). Push requests are
    // indices [0, pushBatches); pull requests follow. `perSide` ⇒ 4 push batches at CI scale.
    const pushBatches = Math.ceil(perSide / PUSH_BATCH);
    const pushBoundary = Math.min(2, pushBatches - 1); // a mid push batch

    for (const point of ['F1', 'F2'] as const) {
      test(`CHAOS-02 ${point} at a PUSH batch boundary → resume converges, no dupes, cursor at head [seed ${seed}]`, async () => {
        await withSeed(
          seed,
          async () => {
            const fx = await buildFixture(seed, perSide);
            try {
              const faultFetch = new FaultFetch(fx.server.fetch, [
                { atIndex: pushBoundary, point },
              ]);
              const timer = new ManualTimer();
              const loop = buildLoop(fx, faultFetch, timer, (fn) => fx.device.transaction(fn));
              await loop.hydrate();
              await driveToConvergence(loop, timer);
              // DENOMINATOR (§2.11): the fault genuinely interrupted the sync — the loop threw and
              // backed off at least once. Without this, "converged" is equally true of a run whose
              // fault never fired, and the case would be green having tested nothing.
              expect(faultFetch.requestCount).toBeGreaterThan(pushBoundary);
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

    test(`CHAOS-02 positive control: a NO-FAULT sync converges (== the resume target) [seed ${seed}]`, async () => {
      await withSeed(
        seed,
        async () => {
          const fx = await buildFixture(seed, perSide);
          try {
            const faultFetch = new FaultFetch(fx.server.fetch, []); // no scheduled fault
            const timer = new ManualTimer();
            const loop = buildLoop(fx, faultFetch, timer, (fn) => fx.device.transaction(fn));
            await loop.hydrate();
            await driveToConvergence(loop, timer);
            // A fault-FREE run never backs off at all. This is what makes every fault case's
            // `scheduledCount() > 0` attributable to the injected fault rather than to ambient
            // flakiness — the two halves together are the watched-red pair (§2.11).
            expect(timer.scheduledCount()).toBe(0);
            expect(timer.pending()).toBe(0);
            expect(faultFetch.firedClientCrashes).toHaveLength(0); // truly fault-free
            await assertConverged(fx);
          } finally {
            await fx.close();
          }
        },
        'CHAOS-02',
      );
    });
  }

  test('CHAOS-02 negative control: dropping one foreign op leaves the device DIVERGED from the canonical fold (the oracle is not blind)', async () => {
    const seed = 1;
    const fx = await buildFixture(seed, activeVolumes().interruptedOpsPerSide);
    try {
      const faultFetch = new FaultFetch(fx.server.fetch, []);
      const timer = new ManualTimer();
      const loop = buildLoop(fx, faultFetch, timer, (fn) => fx.device.transaction(fn));
      await loop.hydrate();
      await driveToConvergence(loop, timer);
      // The device converged to the fold of ALL ops. Now compare it against a reference that is
      // MISSING one foreign op — the digests MUST differ, proving the oracle detects a lost op.
      const missingOne = fx.allOps.filter((op) => op.type.startsWith('notes.')).slice(0, -1);
      const shortReference = await canonicalFold([
        ...fx.allOps.filter((op) => !op.type.startsWith('notes.')),
        ...missingOne,
      ]);
      expect(await fx.device.digest()).not.toBe(shortReference.digest);
    } finally {
      await fx.close();
    }
  });
});
