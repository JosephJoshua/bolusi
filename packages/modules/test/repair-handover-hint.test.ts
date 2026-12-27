/**
 * The handover's footer says what is still missing: after the photo is taken it asks only for the
 * signature, and the other way round.
 */
import { expect, test } from 'vitest';

import type { MediaRef } from '@bolusi/schemas';

import { handoverHint } from '../src/repair/handover-form.js';

const taken = { mediaId: 'm-1' } as unknown as MediaRef;
const paid = {
  settled: true,
  access: 'full',
  unpaid: 0,
  qris: { pending: 0, blocking: 0 },
  entry: null,
} as unknown as Parameters<typeof handoverHint>[0]['payment'];

const notAsked = { access: { kind: 'none' }, reason: '' } as const;

function hint(photo: MediaRef | null, signature: MediaRef | null) {
  return handoverHint({
    ownerNeeded: false,
    free: notAsked,
    payment: paid,
    collectedBy: null,
    checksBlock: false,
    photo,
    signature,
  });
}

test('names whichever of the photo and the signature is still missing', () => {
  expect(hint(null, null)).toBe('repair.hint.handover');
  expect(hint(taken, null)).toBe('repair.hint.handoverSignature');
  expect(hint(null, taken)).toBe('repair.hint.handoverPhoto');
});

test('the checks come before the photo and signature', () => {
  expect(
    handoverHint({
      ownerNeeded: false,
      free: notAsked,
      payment: paid,
      collectedBy: null,
      checksBlock: true,
      photo: taken,
      signature: null,
    }),
  ).toBe('repair.hint.handoverChecks');
});

test('the checks come before a payment still to enter, but not before an answer being waited for', () => {
  const unpaid = (access: { kind: string }, isUnpaid: boolean) =>
    handoverHint({
      ownerNeeded: false,
      free: notAsked,
      payment: {
        ...paid,
        settled: false,
        access,
        unpaid: isUnpaid,
        entry: { problems: {} },
      } as unknown as Parameters<typeof handoverHint>[0]['payment'],
      collectedBy: null,
      checksBlock: true,
      photo: null,
      signature: null,
    });
  expect(unpaid({ kind: 'ask' }, false)).toBe('repair.hint.handoverChecks');
  expect(unpaid({ kind: 'waiting' }, true)).toBe('repair.hint.payLaterWaiting');
});

test('a free repair says whether to write why, to ask, to wait, or to call an owner', () => {
  const free = (access: Parameters<typeof handoverHint>[0]['free']['access'], reason = '') =>
    handoverHint({
      ownerNeeded: true,
      free: { access, reason },
      payment: paid,
      collectedBy: null,
      checksBlock: false,
      photo: taken,
      signature: taken,
    });
  const ask = {
    kind: 'ask',
    because: 'repair.approval.needsApproval',
    rejected: null,
    asked: null,
    payNow: 0,
  } as const;
  expect(free(ask)).toBe('repair.hint.freeAsk');
  expect(free(ask, 'Pelanggan tetap')).toBe('repair.hint.freeAskNow');
  expect(free({ kind: 'waiting', payNow: 0, short: false })).toBe('repair.hint.freeWaiting');
  expect(free({ kind: 'none' })).toBe('repair.hint.handoverFree');
});
