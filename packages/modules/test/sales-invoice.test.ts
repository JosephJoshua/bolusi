// A sale's invoice for a business buyer (Faktur penjualan): the buyer, every line with its amount,
// what was paid and what is still owed on bon with its due date, on the store's document paper.
import { registerMoneyCatalog } from '../src/money/i18n.js';
import moneyEn from '../src/money/i18n/en.json' with { type: 'json' };
import moneyId from '../src/money/i18n/id.json' with { type: 'json' };
import { writeFileSync } from 'node:fs';

import { PAPER_PRESETS, layoutGrid, renderHtml, type PaperSettings } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';
import { beforeAll, describe, expect, it } from 'vitest';

import enCatalog from '../src/sales/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/sales/i18n/id.json' with { type: 'json' };
import { registerSalesCatalog } from '../src/sales/i18n.js';
import { deliveryNoteDocument } from '../src/sales/delivery-note.js';
import { invoiceDocument, type InvoiceSale } from '../src/sales/invoice.js';
import { saleOwing } from '../src/sales/receipt.js';

const HEADER = { name: 'Bolusi Cell Sorong', lines: ['Jl. Basuki Rahmat 12'], logo: null };

const SALE: InvoiceSale = {
  saleNumber: 'J-K7Q-0042',
  soldAt: Date.UTC(2026, 11, 9, 1, 30),
  sellerName: 'Siti Rahayu',
  customerName: 'Toko Maju Jaya',
  customerPhone: '0812-3456-7890',
  lines: [
    {
      name: 'Tempered glass 9D Samsung Galaxy A14',
      qty: 20,
      unitPrice: 15_000,
      warrantyDays: 0,
      service: false,
      returned: 0,
    },
    {
      name: 'Softcase Apple iPhone 13 Biru',
      qty: 10,
      unitPrice: 25_000,
      warrantyDays: 0,
      service: false,
      returned: 0,
    },
  ],
  total: 530_000,
  discount: 20_000,
  rounding: 0,
  pakets: [],
  returnedAmount: 0,
  reducedAmount: 0,
  owed: 330_000,
  toGiveBack: 0,
  dueAt: Date.UTC(2026, 11, 23, 1, 30),
  payTo: [{ bank: 'BCA', number: '1234567890', holder: 'Bolusi Cell' }],
};

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerMoneyCatalog({ id: moneyId, en: moneyEn });
  registerSalesCatalog({ id: idCatalog, en: enCatalog });
});

function text(sale: InvoiceSale, paper: PaperSettings): string {
  return layoutGrid(invoiceDocument(sale, HEADER), paper)
    .pages.flat()
    .flatMap((row) => (row.kind === 'text' ? [row.text] : []))
    .join('\n');
}

describe('the sale’s delivery note', () => {
  it('lists the goods and how many, never a price, with room for three to sign', () => {
    const doc = deliveryNoteDocument(SALE, HEADER);
    const page = layoutGrid(doc, PAPER_PRESETS['a4'])
      .pages.flat()
      .flatMap((row) => (row.kind === 'text' ? [row.text] : []))
      .join('\n');
    expect(page).toContain('SURAT JALAN');
    expect(page).toContain('Tempered glass 9D Samsung Galaxy A14');
    expect(page).toMatch(/Jumlah barang\s+30/);
    expect(page).not.toMatch(/Rp|15\.000|530\.000/);
    for (const role of ['Penerima', 'Pengantar', 'Pengirim']) expect(page).toContain(role);
  });
});

describe('the sale’s invoice', () => {
  it('says how long a line’s warranty lasts beside its name', () => {
    const [first, second] = SALE.lines;
    const page = text(
      { ...SALE, lines: [{ ...first!, warrantyDays: 7 }, second!] },
      PAPER_PRESETS['a4'],
    );
    expect(page.replace(/\s+/g, ' ')).toContain('(Garansi sampai 16/12/2026)');
    // Once on each of the two copies.
    expect(page.match(/Garansi/g)).toHaveLength(2);
  });

  it('never prints what was not paid as paid: a cancelled payment, or a bill an owner lowered', () => {
    const rows = (sale: InvoiceSale) => {
      const money = invoiceDocument(sale, HEADER).blocks.find((block) => block.kind === 'amounts');
      return money?.kind === 'amounts' ? money.totals.map((row) => [row.label, row.amount]) : [];
    };
    // Sold for cash, and that payment was cancelled since: all of it is owed.
    const owing = saleOwing({ total: 530_000, bon: 0, soldAt: SALE.soldAt }, [], 530_000, 14);
    expect(rows({ ...SALE, owed: owing.left, dueAt: owing.leftDueAt })).toEqual([
      ['Total', 'Rp\u00a0530.000'],
      ['Dibayar', 'Rp\u00a00'],
      ['Sisa tagihan', 'Rp\u00a0530.000'],
      ['Jatuh tempo', '23/12/2026'],
    ]);
    // Rp 30.000 taken off the bon since, Rp 200.000 paid.
    expect(rows({ ...SALE, reducedAmount: 30_000, owed: 300_000 }).slice(0, 4)).toEqual([
      ['Total', 'Rp\u00a0530.000'],
      ['Potongan', '-Rp\u00a030.000'],
      ['Dibayar', 'Rp\u00a0200.000'],
      ['Sisa tagihan', 'Rp\u00a0300.000'],
    ]);
  });

  it('says what was really paid when the money of a return is not handed back yet', () => {
    const returned = {
      ...SALE,
      returnedAmount: 25_000,
      owed: 0,
      dueAt: null,
      toGiveBack: 25_000,
    };
    const money = invoiceDocument(returned, HEADER).blocks.find(
      (block) => block.kind === 'amounts',
    );
    expect(
      money?.kind === 'amounts' ? money.totals.map((row) => [row.label, row.amount]) : [],
    ).toEqual([
      ['Total', 'Rp\u00a0530.000'],
      ['Retur', '-Rp\u00a025.000'],
      ['Dibayar', 'Rp\u00a0530.000'],
      ['Sisa tagihan', 'Lunas'],
      ['Belum dikembalikan', 'Rp\u00a025.000'],
    ]);
  });

  it('names the buyer, every line with its amount, and what is still owed by when', () => {
    const doc = invoiceDocument(SALE, HEADER);
    expect(doc.title).toBe('FAKTUR PENJUALAN');
    expect(doc.reference).toBe('J-K7Q-0042');
    const table = doc.blocks.find((block) => block.kind === 'table');
    expect(table?.kind === 'table' && table.sections[0]!.rows).toEqual([
      ['1', 'Tempered glass 9D Samsung Galaxy A14', '20', 'Rp 15.000', 'Rp 300.000'],
      ['2', 'Softcase Apple iPhone 13 Biru', '10', 'Rp 25.000', 'Rp 250.000'],
    ]);
    const printed = text(SALE, PAPER_PRESETS.continuous_full);
    for (const words of [
      'Toko Maju Jaya',
      '0812-3456-7890',
      'Subtotal',
      'Diskon',
      'Dibayar',
      'Rp 200.000',
      'Sisa tagihan',
      'Rp 330.000',
      'Jatuh tempo',
      '23/12/2026',
      'Transfer ke BCA 1234567890 a.n. Bolusi Cell',
      'Penerima',
    ]) {
      expect(printed.replace(/ /g, ' ')).toContain(words);
    }
  });

  it('reads Lunas with no due date once nothing is owed, and adds up after a return', () => {
    const paidOff = {
      ...SALE,
      discount: 0,
      total: 550_000,
      owed: 0,
      dueAt: null,
      returnedAmount: 50_000,
    };
    const printed = text(paidOff, PAPER_PRESETS.continuous_full).replace(/ /g, ' ');
    expect(printed).toContain('Lunas');
    expect(printed).toContain('Retur');
    // 550.000 less 50.000 returned: 500.000 paid.
    expect(printed).toContain('Rp 500.000');
    expect(printed).not.toContain('Jatuh tempo');
    expect(printed).not.toContain('Transfer ke');
    expect(printed).not.toContain('Diskon');
  });

  it('prints on A4 and on the half-sheet form', () => {
    for (const paper of [PAPER_PRESETS.a4, PAPER_PRESETS.continuous_half]) {
      const html = renderHtml(invoiceDocument(SALE, HEADER), paper);
      expect(html).toContain('Toko Maju Jaya');
      // Plain paper prints a copy for each; carbonless paper makes both in one pass, unlabelled.
      if (paper === PAPER_PRESETS.a4) expect(html).toContain('Untuk pembeli');
      if (process.env['INVOICE_SHOTS'] !== undefined) {
        writeFileSync(
          `${process.env['INVOICE_SHOTS']}/${paper === PAPER_PRESETS.a4 ? 'a4' : 'half'}.html`,
          html,
        );
      }
    }
  });
});
