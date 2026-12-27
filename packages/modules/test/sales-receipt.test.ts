// A sale's receipt and its WhatsApp message (product-scope.md, "POS: selling goods", receipts):
// built from the sale as recorded, so a reprint says what the customer was given.
import { beforeAll, describe, expect, test } from 'vitest';

import { initI18n } from '@bolusi/i18n';

import enCatalog from '../src/sales/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/sales/i18n/id.json' with { type: 'json' };
import { registerSalesCatalog } from '../src/sales/i18n.js';
import { proofMessage, proofReceipt, type MoneyProof } from '../src/sales/proof.js';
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
      returned: 0,
    },
    {
      name: 'Softcase Apple iPhone 13 Biru',
      qty: 1,
      unitPrice: 150_000,
      service: false,
      warrantyDays: 0,
      returned: 0,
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
  since: null,
  toGiveBack: 0,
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

  test('a QR paid twice shows both payments and the extra still to be given back', () => {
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
          returned: 0,
        },
      ],
      payments: [
        { method: 'QRIS', amount: 150_000, tendered: null },
        { method: 'QRIS', amount: 150_000, tendered: null },
      ],
      toGiveBack: 150_000,
    };
    expect(
      receiptDocument(twice, header, null).totals.map((row) => [row.label, row.amount]),
    ).toEqual([
      ['Jumlah barang', '1'],
      ['Total', 'Rp\u00A0150.000'],
      ['QRIS', 'Rp\u00A0150.000'],
      ['QRIS', 'Rp\u00A0150.000'],
      ['Belum dikembalikan', 'Rp\u00A0150.000'],
    ]);
    expect(receiptMessage(twice, 'Toko Sorong Kota', null)).toContain(
      'Belum dikembalikan: Rp\u00A0150.000',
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
    returned: 0,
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

describe('what happened after the counter', () => {
  const at = Date.UTC(2026, 11, 12, 3, 0);
  const none = {
    cancelledAt: null,
    returnedAmount: 0,
    reducedAmount: 0,
    bonPaid: [],
    refunds: [],
    left: 0,
  };
  const totals = (of: ReceiptSale) =>
    receiptDocument(of, header, null).totals.map((row) => [row.label, row.amount]);

  test('a return names the pieces, what it took off and the money given back', () => {
    const returned: ReceiptSale = {
      ...sale,
      lines: [
        { ...sale.lines[0]!, returned: 1, warrantyDays: 30 },
        { ...sale.lines[1]!, returned: 1, warrantyDays: 30 },
      ],
      since: {
        ...none,
        returnedAmount: 530_000,
        refunds: [{ at, method: 'Tunai', amount: 530_000, moved: false }],
      },
    };
    const doc = receiptDocument(returned, header, null);
    expect(doc.items.map((item) => item.note)).toEqual([
      'Diretur 1. Garansi sampai 08/01/2027',
      'Diretur 1',
    ]);
    expect(totals(returned).slice(-2)).toEqual([
      ['Retur', '-Rp\u00a0530.000'],
      ['Dikembalikan 12/12/2026 Tunai', 'Rp\u00a0530.000'],
    ]);
    expect(receiptMessage(returned, 'Toko', null)).toContain(
      'Dikembalikan 12/12/2026 Tunai: Rp\u00a0530.000',
    );
  });

  test('a bon paid later says when, how and what is still owed', () => {
    const bon: ReceiptSale = {
      ...sale,
      payments: [],
      bon: 910_000,
      since: { ...none, bonPaid: [{ at, method: 'QRIS BCA', amount: 400_000 }], left: 510_000 },
    };
    expect(totals(bon).slice(-3)).toEqual([
      ['Bon', 'Rp\u00a0910.000'],
      ['Bon dibayar 12/12/2026 QRIS BCA', 'Rp\u00a0400.000'],
      ['Sisa bon', 'Rp\u00a0510.000'],
    ]);
  });

  test('a return whose money is not handed back yet says so, on paper and in the message', () => {
    const waits: ReceiptSale = {
      ...sale,
      since: { ...none, returnedAmount: 45_500 },
      toGiveBack: saleOwing(sale, sale.payments, -45_500, null).toGiveBack,
    };
    expect(totals(waits).slice(-2)).toEqual([
      ['Retur', '-Rp\u00a045.500'],
      ['Belum dikembalikan', 'Rp\u00a045.500'],
    ]);
    expect(receiptMessage(waits, 'Toko Sorong Kota', null)).toContain(
      'Belum dikembalikan: Rp\u00a045.500',
    );
  });

  test('a cancelled sale says so and promises no return days', () => {
    const doc = receiptDocument({ ...sale, since: { ...none, cancelledAt: at } }, header, null);
    expect(doc.meta.at(-1)).toEqual({ label: 'Dibatalkan', value: '12/12/2026 12.00' });
    expect(doc.footer).toEqual(['Terima kasih.']);
  });

  test('money paid twice and given back is on it once', () => {
    const twice: ReceiptSale = {
      ...sale,
      payments: [...sale.payments, { method: 'QRIS BCA', amount: 410_000, tendered: null }],
      since: { ...none, refunds: [{ at, method: 'Tunai', amount: 410_000, moved: false }] },
    };
    expect(totals(twice).filter(([label]) => label?.startsWith('Dikembalikan'))).toHaveLength(1);
  });
});

describe('the proof of money with no sale of its own', () => {
  const proof: MoneyProof = {
    kind: 'debtPaid',
    at: Date.UTC(2026, 11, 12, 3, 0),
    byName: 'Siti Rahayu',
    customerName: 'Yohanis Wenda',
    debts: [
      { label: 'Penjualan J-1', amount: 300_000 },
      { label: 'Servisan S-1', amount: 50_000 },
    ],
    payments: [
      { method: 'Tunai', amount: 200_000 },
      { method: 'QRIS BCA', amount: 150_000 },
    ],
    amount: 350_000,
    left: 100_000,
  };

  test('a payment names each debt it paid, how it came in and what is still owed', () => {
    const doc = proofReceipt(proof, header);
    expect(doc.items.map((item) => [item.name, item.amount])).toEqual([
      ['Penjualan J-1', 'Rp\u00a0300.000'],
      ['Servisan S-1', 'Rp\u00a050.000'],
    ]);
    expect(doc.totals.map((row) => [row.label, row.amount])).toEqual([
      ['Pembayaran diterima', 'Rp\u00a0350.000'],
      ['Dibayar Tunai', 'Rp\u00a0200.000'],
      ['Dibayar QRIS BCA', 'Rp\u00a0150.000'],
      ['Sisa tagihan', 'Rp\u00a0100.000'],
    ]);
    expect(doc.barcode).toBeUndefined();
  });

  test('Titipan given back says so and what stays', () => {
    const back: MoneyProof = {
      ...proof,
      kind: 'depositBack',
      debts: [],
      payments: [{ method: 'Tunai', amount: 350_000 }],
    };
    expect(proofReceipt(back, header).items[0]?.name).toBe('Titipan dikembalikan');
    const text = proofMessage(back, 'Toko Sorong Kota');
    expect(text).toContain(
      'Titipan Anda di Toko Sorong Kota sudah kami kembalikan: Rp\u00a0350.000',
    );
    expect(text).toContain('Sisa titipan: Rp\u00a0100.000');
  });
});
