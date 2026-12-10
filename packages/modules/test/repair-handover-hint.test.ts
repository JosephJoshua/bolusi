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

function hint(photo: MediaRef | null, signature: MediaRef | null) {
  return handoverHint({ ownerNeeded: false, payment: paid, checksBlock: false, photo, signature });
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
      payment: paid,
      checksBlock: true,
      photo: taken,
      signature: null,
    }),
  ).toBe('repair.hint.handoverChecks');
});
