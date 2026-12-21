// A sale's stage decides its steps from one table, for the rules and the screens alike.
import { describe, expect, test } from 'vitest';

import {
  quoteStepRefusal,
  type QuoteStatus,
  saleAllows,
  saleStage,
  saleStepRefusal,
  type SaleStage,
  type SaleStep,
} from '../src/sales/machine.js';

const STAGES: readonly SaleStage[] = ['unpaid', 'settled', 'cancelled'];
const STEPS: readonly SaleStep[] = ['settle', 'cancel', 'return', 'claimWarranty'];

describe('the sale machine', () => {
  test('reads its stage from the record', () => {
    expect(saleStage({ settled: false, cancelled: false })).toBe('unpaid');
    expect(saleStage({ settled: true, cancelled: false })).toBe('settled');
    expect(saleStage({ settled: true, cancelled: true })).toBe('cancelled');
  });

  test('settles an unpaid sale once; takes back, cancels or claims only a settled one', () => {
    const allowed = STAGES.flatMap((stage) =>
      STEPS.filter((step) => saleAllows(stage, step)).map((step) => `${stage}:${step}`),
    );
    expect(allowed).toEqual([
      'unpaid:settle',
      'settled:cancel',
      'settled:return',
      'settled:claimWarranty',
    ]);
  });

  test('a refusal names where the sale stands', () => {
    expect(saleStepRefusal('settled', 'settle')).toBe('alreadySettled');
    expect(saleStepRefusal('unpaid', 'cancel')).toBe('notSettled');
    expect(saleStepRefusal('cancelled', 'return')).toBe('alreadyCancelled');
    expect(saleStepRefusal('cancelled', 'settle')).toBe('alreadyCancelled');
  });
});

describe('penawaran', () => {
  const STATUSES: readonly QuoteStatus[] = ['open', 'agreed', 'sold', 'expired', 'cancelled'];

  test('withdrawn only while waiting for the buyer or agreed to', () => {
    const allowed = STATUSES.filter(
      (status) => quoteStepRefusal('cancel', { status, origin: 'store' }) === null,
    );
    expect(allowed).toEqual(['open', 'agreed']);
    expect(quoteStepRefusal('cancel', { status: 'cancelled', origin: 'store' })).toBe(
      'quoteCancelled',
    );
    expect(quoteStepRefusal('cancel', { status: 'sold', origin: 'store' })).toBe('quoteClosed');
    expect(quoteStepRefusal('cancel', { status: 'expired', origin: 'link' })).toBe('quoteClosed');
  });

  test('agreed to only once, from a store quote still open', () => {
    expect(quoteStepRefusal('agree', { status: 'open', origin: 'store' })).toBeNull();
    expect(quoteStepRefusal('agree', { status: 'open', origin: 'link' })).toBe('quoteNotAgreeable');
    for (const status of STATUSES.filter((one) => one !== 'open')) {
      expect(quoteStepRefusal('agree', { status, origin: 'store' })).toBe('quoteNotAgreeable');
    }
  });
});
