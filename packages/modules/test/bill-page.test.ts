// A supplier bill's page is described once (bills/bill-page.ts) and drawn by the phone and the PC,
// so what it shows and offers in each state is checked here for both.
import { formatMoney, initI18n } from '@bolusi/i18n';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';

import enCatalog from '../src/purchasing/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/purchasing/i18n/id.json' with { type: 'json' };
import { registerPurchasingCatalog } from '../src/purchasing/i18n.js';
import { supplierBillText } from '../src/purchasing/bills/bill-form.js';
import { billPage, voidBillLines } from '../src/purchasing/bills/bill-page.js';
import type { BillDetailRow } from '../src/purchasing/bills/queries.js';
import type { PaymentRow } from '../src/purchasing/payments/queries.js';
import type { RecordBlock, RecordPage } from '../src/screen-kit/record-page.js';

beforeAll(() => {
  vi.useFakeTimers({ now: TODAY, toFake: ['Date'] });
  initI18n({ locale: 'id' });
  registerPurchasingCatalog({ id: idCatalog, en: enCatalog });
});

afterAll(() => void vi.useRealTimers());

const DAY = 86_400_000;
const TODAY = Date.UTC(2026, 6, 20) - 9 * 3_600_000;

const payment: PaymentRow = {
  id: 'pay-1',
  supplierId: 's-1',
  billId: 'b-1',
  consignment: false,
  amount: 200_000,
  source: 'cash',
  sourceKind: 'cash',
  accountName: null,
  severalDrawers: false,
  reference: null,
  note: null,
  createdBy: 'u-1',
  createdByName: 'Andi',
  createdAt: TODAY - DAY,
  voidedAt: null,
  voidedByName: null,
  voidReason: null,
  drawerSettled: false,
};
const line = (itemId: string, amount: number) => ({
  itemId,
  name: `LCD ${itemId}`,
  qty: 1,
  unitPrice: amount,
  amount,
  pack: null,
  itemPack: null,
  pieces: 1,
  ordered: null,
  received: null,
  billedElsewhere: 0,
});
const bill: BillDetailRow = {
  id: 'b-1',
  billNumber: 'TG-W4M-0002',
  supplierId: 's-1',
  supplierName: 'Sinar Sparepart',
  supplierRef: 'SJ-0912',
  orderId: null,
  orderNumber: null,
  billedOn: TODAY - 5 * DAY,
  dueOn: TODAY + 5 * DAY,
  status: 'open',
  total: 520_000,
  paid: 200_000,
  balance: 320_000,
  opening: false,
  updatedAt: TODAY - DAY,
  charges: 30_000,
  discount: 10_000,
  note: null,
  createdBy: 'u-1',
  createdByName: 'Andi',
  createdAt: TODAY - 5 * DAY,
  voidedAt: null,
  voidedByName: null,
  voidReason: null,
  lines: [line('a', 300_000), line('b', 200_000)],
  payments: [payment],
  fromCredit: 0,
  supplierCredit: 0,
};
const paid: BillDetailRow = { ...bill, paid: 520_000, balance: 0 };
const voided: BillDetailRow = {
  ...bill,
  status: 'void',
  paid: 0,
  balance: 0,
  voidedAt: TODAY,
  voidedByName: 'Andi',
  voidReason: 'Salah supplier',
};

const page = (row: BillDetailRow, pays = true) => billPage(row, { pays, today: TODAY });

/** Every move the page offers, by its id. */
function moves(shown: RecordPage<unknown>): string[] {
  return [
    ...(shown.primary === null ? [] : [shown.primary.id]),
    ...(shown.secondary === null ? [] : [`${shown.secondary.id} beside`]),
    ...shown.blocks.flatMap((block) =>
      block.kind === 'rows'
        ? block.rows.flatMap((row) => (row.action == null ? [] : [row.action.id]))
        : [],
    ),
    ...shown.last.map((action) => action.id),
  ];
}

function totals(shown: RecordPage<unknown>): (readonly [string, number])[] {
  const parts = shown.blocks[0] as Extract<RecordBlock<unknown>, { kind: 'rows' }>;
  return parts.totals.map((total) => [total.id, total.amount]);
}

test('an unpaid bill leads with what is left, and its sums add up to it', () => {
  const shown = page(bill);
  expect(shown.lead).toContain(formatMoney(320_000));
  expect(totals(shown)).toEqual([
    ['parts', 500_000],
    ['charges', 30_000],
    ['discount', -10_000],
    ['total', 520_000],
    ['paid', 200_000],
    ['balance', 320_000],
  ]);
});

test('each state offers its own moves, and paying only to whoever pays suppliers', () => {
  expect(moves(page(bill))).toEqual(['pay', 'edit beside', 'payment.pay-1.void', 'void']);
  expect(moves(page(bill, false))).toEqual(['edit beside', 'void']);
  // A paid bill is finished: correcting it waits at the end.
  expect(moves(page(paid))).toEqual(['payment.pay-1.void', 'edit', 'void']);
  // A nota from before Bolusi is never edited.
  expect(moves(page({ ...bill, opening: true }))).toEqual(['pay', 'payment.pay-1.void', 'void']);
  // A payment behind a settled count of its drawer stays.
  const counted = { ...bill, payments: [{ ...payment, drawerSettled: true }] };
  expect(moves(page(counted))).toEqual(['pay', 'edit beside', 'void']);
  // A payment on a cancelled bill, now supplier credit, can still be cancelled by whoever pays.
  expect(moves(page(voided))).toEqual(['payment.pay-1.void']);
  expect(moves(page(voided, false))).toEqual([]);
});

test('cancelling a bill says what was paid on it becomes supplier credit', () => {
  const lines = voidBillLines(bill);
  expect(lines).toHaveLength(2);
  expect(lines[1]).toContain(formatMoney(payment.amount));
  expect(lines[1]).toContain('saldo supplier');
  const undone = { ...bill, payments: [{ ...payment, voidedAt: TODAY }] };
  expect(voidBillLines(undone).join(' ')).not.toContain('saldo supplier');
});

test('a paid bill shows what it came to; a void one why, struck through, with no figure due', () => {
  expect(page(paid).lead).toContain(formatMoney(520_000));
  expect(page(paid).when).toBeNull();
  const shown = page(voided);
  expect([shown.lead, shown.when, shown.warning]).toEqual([null, null, null]);
  expect(shown.facts.map((fact) => fact.id)).toEqual(['voided', 'voidedAt']);
  expect(shown.facts[0]?.text).toBe('Alasan: Salah supplier');
  // What had been paid for it became the supplier's credit.
  expect(shown.blocks.map((block) => block.id)).toEqual(['lines', 'payments', 'paidToCredit']);
});

test('payments the supplier gave back some of say so, so they add up to what is paid', () => {
  const shown = page({ ...bill, paid: 160_000, balance: 360_000, fromCredit: -40_000 });
  const payments = shown.blocks.find((block) => block.id === 'payments') as Extract<
    RecordBlock<unknown>,
    { kind: 'rows' }
  >;
  expect(payments.rows.map((row) => [row.title, row.amount]).at(-1)).toEqual([
    'Uang kembali dari supplier',
    -40_000,
  ]);
  expect(payments.rows.reduce((sum, row) => sum + (row.amount ?? 0), 0)).toBe(160_000);
});

test("on its supplier's page a bill is named by its nota, with the day under it", () => {
  const { title, meta } = supplierBillText({ ...bill, supplierRef: 'INV/MP/2611' });
  expect(title).toMatch(/^Nota INV.*2611$/);
  expect(meta.replaceAll('\u2060', '')).toMatch(/^TG.W4M.0002\s·\s\d+\sJul$/);
  const unnamed = supplierBillText({ ...bill, supplierRef: null });
  expect(unnamed.title).toMatch(/^Nota \d/);
  expect(unnamed.meta).toBe('TG-W4M-0002');
});
