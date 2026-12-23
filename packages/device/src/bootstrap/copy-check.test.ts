import type { ClientDb } from '@bolusi/db-client';
import { noblePort } from '@bolusi/test-support';
import { describe, expect, test, vi } from 'vitest';

import { createCopyCheck, nextBatchSize } from './copy-check.js';

const batches = vi.hoisted(() => ({ sizes: [] as number[], tookMs: 0, now: 0 }));
vi.mock('@bolusi/db-client', () => ({
  copyCheckPending: () => Promise.resolve(true),
  checkCopiedOps: (_db: unknown, { batchSize }: { batchSize: number }) => {
    batches.sizes.push(batchSize);
    batches.now += batches.tookMs;
    return Promise.resolve({ checked: batchSize, quarantined: 0, left: batches.sizes.length < 3 });
  },
  reclaimFreePages: () => Promise.resolve(false),
}));

describe('the background check sizes its batches by how long they take', () => {
  test('a fast device checks more per batch, at most twice as many each time', () => {
    expect(nextBatchSize(100, 10)).toBe(200);
    expect(nextBatchSize(100, 0)).toBe(200);
    expect(nextBatchSize(1_500, 1)).toBe(2_000);
  });

  test('a slow device checks fewer, so one batch never holds it for long', () => {
    expect(nextBatchSize(100, 400)).toBe(10);
    expect(nextBatchSize(100, 80)).toBe(50);
    expect(nextBatchSize(100, 40)).toBe(100);
  });

  test('a batch that waited behind a pull is sized by its own time, not by the wait', async () => {
    batches.tookMs = 20;
    const check = createCopyCheck({
      db: {
        transaction: (fn: () => Promise<unknown>) => {
          batches.now += 5_000;
          return fn();
        },
      } as unknown as ClientDb,
      crypto: noblePort,
      clock: { now: () => batches.now },
      timer: {
        schedule: (_delay, fn) => {
          fn();
          return () => undefined;
        },
      },
      refoldEntityOf: () => Promise.resolve(),
      onQuarantined: () => undefined,
    });
    check.start();
    await check.settle();
    expect(batches.sizes).toEqual([100, 200, 400]);
  });
});
