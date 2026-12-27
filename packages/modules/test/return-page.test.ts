// A return's page is described once (purchasing/returns/return-page.ts) and drawn by the phone and
// the PC, so what it shows and offers in each state is checked here for both.
import { initI18n } from '@bolusi/i18n';
import { beforeAll, expect, test } from 'vitest';

import { INVENTORY_PERMISSION } from '../src/inventory/constants.js';
import type { ReturnShippingRow } from '../src/purchasing/claims/queries.js';
import enCatalog from '../src/purchasing/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/purchasing/i18n/id.json' with { type: 'json' };
import { registerPurchasingCatalog } from '../src/purchasing/i18n.js';
import type { ReturnCreditRow, ReturnDetailRow } from '../src/purchasing/returns/queries.js';
import { cancelReturnText } from '../src/purchasing/returns/return-form.js';
import { returnPage, type ReturnMove } from '../src/purchasing/returns/return-page.js';
import type { RecordPage } from '../src/screen-kit/record-page.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerPurchasingCatalog({ id: idCatalog, en: enCatalog });
});

const DAY = 86_400_000;
const TODAY = Date.UTC(2026, 6, 20) - 9 * 3_600_000;

const line = (over: Partial<ReturnDetailRow['lines'][number]> = {}) => ({
  itemId: 'lcd',
  name: 'LCD Redmi 9',
  place: 'rusak' as const,
  sent: 3,
  replaced: 0,
  refused: 0,
  credited: 0,
  unbilled: 0,
  cancelled: 0,
  open: 3,
  ...over,
});
const row = (over: Partial<ReturnDetailRow> = {}): ReturnDetailRow => ({
  id: 'ret-1',
  returnNumber: 'RT-W4M-0001',
  supplierId: 's-1',
  supplierName: 'Sinar Sparepart',
  orderId: null,
  orderNumber: null,
  reason: 'Layar bergaris',
  sentAt: TODAY - 3 * DAY,
  sent: 3,
  open: 3,
  cancelled: false,
  sentBy: 'u-1',
  sentByName: 'Andi',
  lines: [line()],
  settlements: [],
  undone: [],
  ...over,
});
const credited = row({
  open: 0,
  lines: [line({ credited: 3, open: 0 })],
  settlements: [
    {
      id: 'set-1',
      outcome: 'credited',
      at: TODAY,
      userName: 'Andi',
      note: 'Sudah dikonfirmasi',
      lines: [{ itemId: 'lcd', name: 'LCD Redmi 9', qty: 3 }],
      reversible: false,
    },
  ],
});
const credit = (over: Partial<ReturnCreditRow> = {}): ReturnCreditRow => ({
  id: 'set-1',
  amount: 250_000,
  billId: 'b-1',
  billNumber: 'TG-W4M-0002',
  reference: null,
  voidedAt: null,
  voidReason: null,
  voidedByName: null,
  createdByName: 'Andi',
  createdAt: TODAY,
  ...over,
});
const shipping = (over: Partial<ReturnShippingRow> = {}): ReturnShippingRow => ({
  courier: null,
  resi: null,
  photo: null,
  supplierPhone: '081234567890',
  paid: null,
  ...over,
});

const owner = { hasPermission: () => true };
const nobody = { hasPermission: () => false };
const pageOf = (
  of: ReturnDetailRow,
  over: Partial<Parameters<typeof returnPage>[1]> = {},
): RecordPage<ReturnMove> =>
  returnPage(of, { who: owner, shipping: shipping(), credits: [], copies: false, ...over });
const rowsOf = (page: RecordPage<ReturnMove>, id: string) => {
  const found = page.blocks.find((each) => each.id === id);
  if (found?.kind !== 'rows') throw new Error(`no rows ${id}`);
  return found;
};
const blocks = (page: RecordPage<ReturnMove>) => page.blocks.map((block) => block.id);

test('a return still out is settled, and its message sent', () => {
  const page = pageOf(row());
  expect(page.primary?.move.kind).toBe('settle');
  expect(page.send?.label).toBe('Kirim ke WhatsApp');
  expect(page.facts.map((fact) => fact.text)).toEqual(['Alasan: Layar bergaris']);
  expect(blocks(page)).toEqual(['shipping', 'lines']);
  expect(rowsOf(page, 'lines').rows[0]).toMatchObject({
    detail: expect.not.stringContaining('\n'),
    standing: '3 masih di supplier',
  });
});

test('without the supplier’s number the PC says it copies, the phone still sends', () => {
  const none = shipping({ supplierPhone: null });
  expect(pageOf(row(), { shipping: none, copies: true }).send?.label).toBe('Salin pesan');
  expect(pageOf(row(), { shipping: none }).send?.label).toBe('Kirim ke WhatsApp');
});

test('whoever may neither buy nor return only reads it, without how it travels', () => {
  const page = pageOf(row(), { who: nobody, shipping: null });
  expect([page.primary, page.send]).toEqual([null, null]);
  expect(blocks(page)).toEqual(['lines']);
  // Settling is the right to return parts, whatever else is read.
  const returnsOnly = {
    hasPermission: (id: string) => id === INVENTORY_PERMISSION.returnParts,
  };
  expect(pageOf(row(), { who: returnsOnly, shipping: null }).primary?.id).toBe('settle');
  // Someone who reads the shipping but sends no returns is not offered to note it.
  const read = pageOf(row(), { who: nobody });
  expect(rowsOf(read, 'shipping').action).toBeUndefined();
});

test('shipping leads with the courier, else the resi, else its photo', () => {
  const first = (over: Partial<ReturnShippingRow>) =>
    rowsOf(pageOf(row(), { shipping: shipping(over) }), 'shipping');
  expect(first({}).rows).toEqual([]);
  expect(first({}).action?.label).toBe('Catat pengiriman');
  expect(first({ courier: 'JNE', resi: 'JP44' }).rows).toMatchObject([
    { title: 'JNE', detail: 'JP44' },
  ]);
  expect(first({ resi: 'JP44' }).rows).toMatchObject([{ title: 'JP44', detail: null }]);
  expect(first({ resi: 'JP44' }).action?.label).toBe('Ubah');
  const paid = first({ courier: 'JNE', paid: { entryId: 'e-1', amount: 25_000 } });
  expect(paid.rows).toMatchObject([{ title: 'JNE' }, { title: 'Ongkir retur', amount: 25_000 }]);
});

test('once all is decided, nothing is left to settle or send, and paid shipping is final', () => {
  const page = pageOf(credited, {
    credits: [credit()],
    shipping: shipping({ courier: 'JNE', paid: { entryId: 'e-1', amount: 25_000 } }),
  });
  expect([page.primary, page.send]).toEqual([null, null]);
  expect(rowsOf(page, 'shipping').action).toBeUndefined();
  expect(rowsOf(page, 'lines').rows[0]).toMatchObject({
    detail: expect.stringMatching(/\nJadi saldo 3$/),
    standing: undefined,
  });
});

test('a credit shows its amount and bill, and can be voided', () => {
  const [result] = rowsOf(pageOf(credited, { credits: [credit()] }), 'history').rows;
  expect(result).toMatchObject({
    amount: 250_000,
    action: { id: 'voidCredit.set-1', move: { kind: 'voidCredit', credit: { id: 'set-1' } } },
  });
  expect(result?.detail?.split('\n').slice(0, 3)).toEqual([
    'LCD Redmi 9 (3)',
    'Mengurangi TG-W4M-0002',
    'Catatan: Sudah dikonfirmasi',
  ]);
  // Whoever reads no bills sees the result without its money.
  expect(rowsOf(pageOf(credited), 'history').rows[0]).toMatchObject({ amount: null });
  expect(rowsOf(pageOf(credited), 'history').rows[0]?.action).toBeUndefined();
});

test('a voided credit stays in the history, with why and by whom, and no move', () => {
  const voided = credit({ voidedAt: TODAY, voidReason: 'Salah jumlah', voidedByName: 'Siti' });
  const { rows } = rowsOf(pageOf(row(), { credits: [voided] }), 'history');
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    id: 'voidedCredit.set-1',
    title: 'Saldo dibatalkan',
    amount: 250_000,
    struck: true,
  });
  expect(rows[0]?.detail).toMatch(/^Alasan: Salah jumlah\nDicatat Andi.*\nDibatalkan Siti/);
  expect(rows[0]?.action).toBeUndefined();
});

test('an owner may undo Diganti or Ditolak, and an undone one stays in the history', () => {
  const answer = {
    id: 'set-2',
    outcome: 'replaced' as const,
    at: TODAY,
    userName: 'Andi',
    note: null,
    lines: [{ itemId: 'lcd', name: 'LCD Redmi 9', qty: 2 }],
  };
  const answered = row({ settlements: [{ ...answer, reversible: true }] });
  expect(rowsOf(pageOf(answered), 'history').rows[0]?.action).toMatchObject({
    label: 'Batalkan hasil retur',
    move: { kind: 'undoAnswer', answer: { id: 'set-2' } },
  });
  const buyer = { hasPermission: (id: string) => id !== INVENTORY_PERMISSION.voidReceipt };
  expect(rowsOf(pageOf(answered, { who: buyer }), 'history').rows[0]?.action).toBeUndefined();

  const undone = row({
    undone: [{ ...answer, undoneAt: TODAY, undoneByName: 'Siti', reason: 'Salah pilih' }],
  });
  const { rows } = rowsOf(pageOf(undone), 'history');
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ title: 'Diganti, dibatalkan', amount: null, struck: true });
  expect(rows[0]?.detail).toMatch(
    /^LCD Redmi 9 \(2\)\nAlasan: Salah pilih\nDicatat Andi.*\nDibatalkan Siti/,
  );
});

test('a return is cancelled only while the supplier answered none of it, by whoever settles it', () => {
  const lastOf = (page: RecordPage<ReturnMove>) => page.last.map((action) => action.label);
  expect(lastOf(pageOf(row()))).toEqual(['Batalkan retur']);
  expect(lastOf(pageOf(row(), { who: nobody }))).toEqual([]);
  expect(lastOf(pageOf(credited))).toEqual([]);
  expect(lastOf(pageOf(row({ open: 2, lines: [line({ refused: 1, open: 2 })] })))).toEqual([]);
  // Said before it is cancelled: the courier is not paid back.
  const paid = shipping({ paid: { entryId: 'e-1', amount: 20_000 } });
  expect(pageOf(row(), { shipping: paid }).last[0]?.move).toEqual({
    kind: 'cancel',
    shippingPaid: true,
  });
  expect(cancelReturnText(row(), true)).toBe(
    'Hanya untuk retur yang salah catat dan barangnya masih di toko. Barang kembali ke Rusak. Ongkir yang sudah dibayar tetap tercatat di Kas.',
  );
});

test('a cancelled return says so and why, with nothing left to do', () => {
  const page = pageOf(
    row({
      open: 0,
      cancelled: true,
      lines: [line({ cancelled: 3, open: 0 })],
      settlements: [
        {
          id: 'set-2',
          outcome: 'cancelled',
          at: TODAY,
          userName: 'Andi',
          note: 'Salah barang',
          lines: [{ itemId: 'lcd', name: 'LCD Redmi 9', qty: 3 }],
          reversible: false,
        },
      ],
    }),
  );
  expect(page.chip.label).toBe('Dibatalkan');
  expect([page.primary, page.send, page.last]).toEqual([null, null, []]);
  expect(blocks(page)).toEqual(['lines', 'history']);
  const [entry] = rowsOf(page, 'history').rows;
  expect(entry).toMatchObject({
    title: 'Dibatalkan: 3 pcs',
    detail: expect.stringContaining('Alasan batal: Salah barang'),
  });
  expect(entry).not.toHaveProperty('action');
});
