// A sale's receipt and its WhatsApp message (product-scope.md, "POS: selling goods", receipts):
// built from the sale as recorded, so a reprint says what the customer was given.
import { beforeAll, describe, expect, test } from 'vitest';

import { initI18n } from '@bolusi/i18n';

import enCatalog from '../src/sales/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/sales/i18n/id.json' with { type: 'json' };
import { registerSalesCatalog } from '../src/sales/i18n.js';
import {
  receiptChange,
  receiptDocument,
  receiptMessage,
  saleOwing,
  splitSalePayments,
  type ReceiptSale,
} from '../src/sales/receipt.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerSalesCatalog({ id: idCatalog, en: enCatalog });
});

const sale: ReceiptSale = {
  saleNumber: 'J-K7Q-0042',
  soldAt: Date.UTC(2026, 11, 9, 10, 53),
  sellerName: 'Siti Rahayu',
  customerName: null,
  lines: [
    {
      name: 'Tempered glass 9D Samsung Galaxy A14',
      qty: 2,
      unitPrice: 380_000,
      service: false,
      warrantyDays: 0,
    },
    {
      name: 'Softcase Apple iPhone 13 Biru',
      qty: 1,
      unitPrice: 150_000,
      service: false,
      warrantyDays: 0,
    },
  ],
  total: 910_000,
  discount: 0,
  discountReason: null,
  rounding: 0,
  pakets: [],
  bon: 0,
  unpaid: 0,
  dueAt: null,
  depositLeft: null,
  payments: [
    { method: 'QRIS BCA', amount: 410_000, tendered: null },
    { method: 'Tunai', amount: 500_000, tendered: 600_000 },
  ],
};
const header = { name: 'Toko Sorong Kota', lines: ['Jl. Ahmad Yani 12'], logo: null };

describe('receiptDocument', () => {
  test('prints each line, the total, each payment as handed over, and the change', () => {
    const doc = receiptDocument(sale, header, null);
    expect(doc.meta.map((field) => field.label)).toEqual(['No. struk', 'Tanggal', 'Kasir']);
    expect(doc.meta[0]?.value).toBe('J-K7Q-0042');
    expect(doc.footer).toEqual([
      'Barang bisa dikembalikan dalam 7 hari dengan struk ini.',
      'Terima kasih.',
    ]);
    expect(doc.items[0]).toEqual({
      name: 'Tempered glass 9D Samsung Galaxy A14',
      detail: '2 x Rp 380.000',
      amount: 'Rp 760.000',
    });
    expect(doc.totals.map((row) => [row.label, row.amount])).toEqual([
      ['Jumlah barang', '3'],
      ['Total', 'Rp 910.000'],
      ['QRIS BCA', 'Rp 410.000'],
      ['Tunai', 'Rp 600.000'],
      ['Kembalian', 'Rp 100.000'],
    ]);
  });

  test('says how long each line’s warranty lasts, and carries its number as a barcode', () => {
    const covered: ReceiptSale = {
      ...sale,
      lines: [{ ...sale.lines[0]!, warrantyDays: 30 }, sale.lines[1]!],
    };
    const doc = receiptDocument(covered, header, null);
    // Sold on 9 December, 19.53 in Papua: the last of the thirty days is 8 January.
    expect(doc.items.map((item) => item.note)).toEqual(['Garansi sampai 08/01/2027', undefined]);
    expect(doc.barcode).toBe('J-K7Q-0042');
    const message = receiptMessage(covered, 'Toko Sorong Kota', null);
    expect(message.match(/Garansi sampai/g)).toHaveLength(1);
    expect(message).toContain('Rp\u00a0760.000\nGaransi sampai 08/01/2027');
  });

  test('a QR paid twice shows both payments and the extra given back', () => {
    const twice: ReceiptSale = {
      ...sale,
      total: 150_000,
      lines: [
        {
          name: 'Softcase Apple iPhone 13 Biru',
          qty: 1,
          unitPrice: 150_000,
          service: false,
          warrantyDays: 0,
        },
      ],
      payments: [
        { method: 'QRIS', amount: 150_000, tendered: null },
        { method: 'QRIS', amount: 150_000, tendered: null },
      ],
    };
    expect(
      receiptDocument(twice, header, null).totals.map((row) => [row.label, row.amount]),
    ).toEqual([
      ['Jumlah barang', '1'],
      ['Total', 'Rp\u00A0150.000'],
      ['QRIS', 'Rp\u00A0150.000'],
      ['QRIS', 'Rp\u00A0150.000'],
      ['Dikembalikan', 'Rp\u00A0150.000'],
    ]);
    expect(receiptMessage(twice, 'Toko Sorong Kota', null)).toContain(
      'Dikembalikan: Rp\u00A0150.000',
    );
  });

  test('paid from Titipan, the receipt and its message end with what is left there', () => {
    const paid: ReceiptSale = {
      ...sale,
      customerName: 'Yohanis',
      payments: [{ method: 'Titipan', amount: 910_000, tendered: null }],
      depositLeft: 90_000,
    };
    expect(
      receiptDocument(paid, header, null).totals.map((row) => [row.label, row.amount]),
    ).toEqual([
      ['Jumlah barang', '3'],
      ['Total', 'Rp\u00A0910.000'],
      ['Titipan', 'Rp\u00A0910.000'],
      ['Sisa titipan', 'Rp\u00A090.000'],
    ]);
    expect(receiptMessage(paid, 'Toko Sorong Kota', null)).toContain(
      'Sisa titipan: Rp\u00A090.000',
    );
  });

  test('names the customer when the sale has one, and leaves the change out when there is none', () => {
    const doc = receiptDocument(
      {
        ...sale,
        customerName: 'Yohanis',
        payments: [{ method: 'Tunai', amount: 910_000, tendered: 910_000 }],
      },
      header,
      null,
    );
    expect(doc.meta.map((field) => field.value)).toContain('Yohanis');
    expect(doc.totals.map((row) => row.label)).toEqual(['Jumlah barang', 'Total', 'Tunai']);
  });
});

test('a discounted sale shows the subtotal and the discount before the total', () => {
  const discounted = {
    ...sale,
    total: 860_000,
    discount: 50_000,
    payments: [{ method: 'Tunai', amount: 860_000, tendered: 860_000 }],
  };
  expect(
    receiptDocument(discounted, header, null).totals.map((row) => [row.label, row.amount]),
  ).toEqual([
    ['Jumlah barang', '3'],
    ['Subtotal', 'Rp\u00a0910.000'],
    ['Diskon', '-Rp\u00a050.000'],
    ['Total', 'Rp\u00a0860.000'],
    ['Tunai', 'Rp\u00a0860.000'],
  ]);
  expect(receiptMessage(discounted, 'Toko Sorong Kota', null)).toContain(
    'Jumlah barang: 3\nSubtotal: Rp\u00a0910.000\nDiskon: -Rp\u00a050.000\nTotal: Rp\u00a0860.000',
  );
});

test('receiptChange adds up what each cash line gave back', () => {
  expect(receiptChange(sale)).toBe(100_000);
  expect(receiptChange({ payments: [] })).toBe(0);
});

test('receiptMessage carries the same sale as text', () => {
  const text = receiptMessage(sale, 'Toko Sorong Kota', null);
  expect(text.split('\n')[0]).toBe('Struk J-K7Q-0042 dari Toko Sorong Kota');
  // A named customer is greeted first.
  const named = receiptMessage({ ...sale, customerName: 'Yohanis' }, 'Toko Sorong Kota', null);
  expect(named.split('\n').slice(0, 2)).toEqual([
    'Halo Yohanis,',
    'Struk J-K7Q-0042 dari Toko Sorong Kota',
  ]);
  expect(text).toContain('Tempered glass 9D Samsung Galaxy A14\n2 x Rp 380.000 = Rp 760.000');
  expect(text).toContain('Kembalian: Rp 100.000');
});

test('the store’s own closing text follows the return terms, which always stay', () => {
  const note = 'Garansi tempered glass 1 hari.\n\n  IG @tokosorong  \n';
  const terms = 'Barang bisa dikembalikan dalam 7 hari dengan struk ini.';
  const own = ['Garansi tempered glass 1 hari.', 'IG @tokosorong'];
  expect(receiptDocument(sale, header, note).footer).toEqual([terms, '', ...own]);
  expect(receiptMessage(sale, 'Toko Sorong Kota', note)).toMatch(
    new RegExp(`${terms}\n\n${own.join('\n')}$`),
  );
  expect(receiptDocument(sale, header, '  \n').footer).toEqual([terms, 'Terima kasih.']);
  // Paper cannot print an emoji; the message can.
  expect(receiptDocument(sale, header, '🙏').footer).toEqual([terms, 'Terima kasih.']);
  expect(receiptMessage(sale, 'Toko Sorong Kota', '🙏')).toMatch(/🙏$/u);
});

test('the pieces to take home leave Jasa out', () => {
  const jasa = {
    name: 'Pasang tempered glass',
    qty: 1,
    unitPrice: 20_000,
    service: true,
    warrantyDays: 0,
  };
  const label = (lines: ReceiptSale['lines']) =>
    receiptDocument({ ...sale, lines }, header, null).totals[0];
  expect(label([...sale.lines, jasa])).toEqual({ label: 'Jumlah barang', amount: '3' });
  expect(label([jasa])?.label).toBe('Total');
});

describe('what a sale left owing', () => {
  const rows = (of: ReceiptSale) =>
    receiptDocument(of, header, null).totals.map((row) => [row.label, row.amount]);

  test('a bon says when it falls due, on paper and in the message', () => {
    const onBon = {
      ...sale,
      customerName: 'Yohanis',
      bon: 500_000,
      payments: [{ method: 'Tunai', amount: 410_000, tendered: null }],
    };
    const { unpaid, dueAt } = saleOwing(onBon, onBon.payments, 500_000, 14);
    expect(unpaid).toBe(0);
    expect(rows({ ...onBon, unpaid, dueAt }).slice(-2)).toEqual([
      ['Bon', 'Rp\u00a0500.000'],
      ['Jatuh tempo', '23/12/2026'],
    ]);
    expect(receiptMessage({ ...onBon, unpaid, dueAt }, 'Toko Sorong Kota', null)).toContain(
      'Bon: Rp\u00a0500.000\nJatuh tempo: 23/12/2026',
    );
    // Paid off since: the reprint is the receipt the customer got, and nothing is owed.
    expect(saleOwing(onBon, onBon.payments, 0, 14)).toMatchObject({ left: 0, unpaid: 0, dueAt });
  });

  test('a payment cancelled since is owed again, and the receipt says so', () => {
    // Nobody named: no bon days, so no due date.
    const { left, unpaid, dueAt } = saleOwing(sale, [], 910_000, null);
    expect([left, unpaid, dueAt]).toEqual([910_000, 910_000, null]);
    expect(rows({ ...sale, payments: [], unpaid, dueAt })).toEqual([
      ['Jumlah barang', '3'],
      ['Total', 'Rp\u00a0910.000'],
      ['Belum dibayar', 'Rp\u00a0910.000'],
    ]);
    // Paid again later: nothing is owed any more.
    expect(saleOwing(sale, [], 0, null)).toMatchObject({ left: 0, unpaid: 0 });
  });
});

describe('a bon paid off later', () => {
  const settledAt = Date.UTC(2026, 11, 10, 7, 25);
  const record = (id: string, createdAt: number, voidedAt: number | null = null) => ({
    id,
    kind: 'payment_received',
    createdAt,
    voidedAt,
  });

  test('stays off the sale and its receipt, oldest first', () => {
    const entries = [
      { ...record('charge', settledAt), kind: 'charge_recorded' },
      record('at the till', settledAt),
      record('second visit', settledAt + 3_600_000),
      record('first visit', settledAt + 60_000),
      record('cancelled', settledAt + 120_000, settledAt + 180_000),
    ];
    const { atSale, later } = splitSalePayments(entries, settledAt);
    expect(atSale.map((entry) => entry.id)).toEqual(['at the till']);
    expect(later.map((entry) => entry.id)).toEqual(['first visit', 'second visit']);
  });

  test('a sale never settled keeps every payment as its own', () => {
    const { atSale, later } = splitSalePayments([record('a', 5), record('b', 9)], null);
    expect(atSale).toHaveLength(2);
    expect(later).toEqual([]);
  });
});
