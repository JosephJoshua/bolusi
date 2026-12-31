// Bayar nanti with part of the bill paid now: what is recorded, what stays owed and what the
// footer asks for, and a kept handover whose amounts were typed coming back whole.
import { expect, test } from 'vitest';

import { newPaymentLine, type PaymentLine } from '../src/money/payment-entry.js';
import { parseRepairDraft, type HandoverDraft } from '../src/repair/flows.js';
import { partPayment, payLaterHintKey } from '../src/repair/handover-payment.js';

const DUE = 250_000;
const cash = (amount: string): PaymentLine => ({
  ...newPaymentLine('line1', 0),
  account: 'cash',
  amount,
  amountTyped: true,
});
const part = (lines: readonly PaymentLine[]) => partPayment(DUE, lines, [], 'cash');

test('nothing paid now leaves all of it, and is ready', () => {
  expect(part([])).toMatchObject({ rest: DUE, ready: true, entry: { payments: [] } });
});

test('part of it is recorded, and only the rest is left to pay later', () => {
  expect(part([cash('100000')])).toMatchObject({
    rest: 150_000,
    ready: true,
    entry: { payments: [{ account: 'cash', amount: 100_000 }], remaining: 0 },
  });
});

test('a line still empty, or more than is due, is not ready and records nothing', () => {
  for (const typed of ['', '250001']) {
    expect(part([cash(typed)])).toMatchObject({ ready: false, entry: { payments: [] } });
  }
});

test('the footer asks for the payment first, then for an owner’s yes to the rest', () => {
  const hint = (lines: readonly PaymentLine[], kind: string) =>
    payLaterHintKey({
      access: { kind },
      unpaid: true,
      entry: part(lines).entry,
    } as unknown as Parameters<typeof payLaterHintKey>[0]);
  expect(hint([cash('')], 'ask')).toBe('repair.hint.handoverPayment');
  expect(hint([cash('250001')], 'own')).toBe('repair.hint.handoverPayment');
  expect(hint([cash('100000')], 'ask')).toBe('repair.hint.payLaterAsk');
  // Past the bon limit with nobody to ask: more has to be paid now.
  expect(hint([], 'none')).toBe('repair.hint.handoverPayment');
});

test('a kept handover comes back with its typed amount', () => {
  const draft: HandoverDraft = {
    kind: 'handover',
    ticketId: 't-1',
    photo: null,
    signature: null,
    note: '',
    ticked: [],
    payment: {
      lines: [cash('100000'), { ...cash('50000'), key: 'line2' }],
      payLater: true,
      unpaidReason: '',
    },
  } as HandoverDraft;
  expect(parseRepairDraft(draft)).toEqual(draft);
  // One kept while Bolusi showed QRs still held them on its lines.
  const lines = draft.payment.lines!.map((line) => ({ ...line, manual: false, qr: { id: 'q-1' } }));
  expect(parseRepairDraft({ ...draft, payment: { ...draft.payment, lines } })).toEqual(draft);
});
