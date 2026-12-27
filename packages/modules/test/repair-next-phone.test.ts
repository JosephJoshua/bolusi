// The next phone of a customer who brings several: only who they are carries over.
import { expect, test } from 'vitest';

import { emptyIntakeDraft, INTAKE_STEPS, nextPhoneIntakeDraft } from '../src/repair/flows.js';

const TAKEN = {
  customerId: 'c-1',
  customerName: 'Konter Maju',
  customerPhone: '+6281234567890',
  messagesAgreed: false,
  forStore: null,
  events: [],
};

test('carries the customer and their answer on messages, and nothing of the phone before', () => {
  const next = nextPhoneIntakeDraft(TAKEN)!;
  expect(INTAKE_STEPS[next.step]).toBe('device');
  expect(next).toEqual({
    ...emptyIntakeDraft(),
    step: next.step,
    customer: {
      kind: 'existing',
      customerId: 'c-1',
      name: 'Konter Maju',
      phone: '+6281234567890',
    },
    messagesAgreed: false,
  });
});

test('is not offered for a phone another store sent: that store is its customer', () => {
  const forStore = { fromStoreId: 's-2' } as never;
  expect(nextPhoneIntakeDraft({ ...TAKEN, forStore })).toBeNull();
});
