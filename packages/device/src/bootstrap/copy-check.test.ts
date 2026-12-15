import { describe, expect, test } from 'vitest';

import { nextBatchSize } from './copy-check.js';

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
});
