// A supplier return's stage decides its steps from one table, for the rules and the screens alike.
import { describe, expect, test } from 'vitest';

import {
  returnAllows,
  returnStage,
  returnStepRefusal,
  type ReturnStage,
  type ReturnStep,
} from '../src/purchasing/returns/machine.js';

const STAGES: readonly ReturnStage[] = ['out', 'settled'];
const STEPS: readonly ReturnStep[] = ['settle', 'track', 'payShipping', 'message'];

describe('the supplier return machine', () => {
  test('reads its stage from the pieces still at the supplier', () => {
    expect(returnStage({ open: 2 })).toBe('out');
    expect(returnStage({ open: 0 })).toBe('settled');
  });

  test('settles, tracks and asks the supplier only while parts are out; pays shipping either way', () => {
    const allowed = STAGES.flatMap((stage) =>
      STEPS.filter((step) => returnAllows(stage, step)).map((step) => `${stage}:${step}`),
    );
    expect(allowed).toEqual([
      'out:settle',
      'out:track',
      'out:payShipping',
      'out:message',
      'settled:payShipping',
    ]);
  });

  test('a refusal says the return is settled', () => {
    expect(returnStepRefusal('settled', 'settle')).toBe('returnSettled');
    expect(returnStepRefusal('settled', 'track')).toBe('returnSettled');
    expect(returnStepRefusal('out', 'settle')).toBeNull();
  });
});
