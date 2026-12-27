import { initI18n, setLocale } from '@bolusi/i18n';
import {
  MAX_PAPER_HEIGHT_MM,
  MAX_PAPER_WIDTH_MM,
  MIN_PAPER_MM,
  PAPER_PRESETS,
  layoutGrid,
  renderEscp,
  renderHtml,
  type GridRow,
  type PaperSettings,
  type PrintDocument,
} from '@bolusi/core';
import { beforeAll, describe, expect, it } from 'vitest';

import idCatalog from '../src/repair/i18n/id.json' with { type: 'json' };
import enCatalog from '../src/repair/i18n/en.json' with { type: 'json' };
import { registerRepairCatalog } from '../src/repair/i18n.js';
import {
  handoverSlip,
  intakeSlip,
  slipLink,
  slipTerms,
  travelSlip,
  type SlipContext,
} from '../src/repair/print.js';

import { REPAIR_OP } from '../src/repair/constants.js';
import { printableSlips } from '../src/repair/flows.js';
import { AT, line, sampleTicket } from './support/repair-rows.js';

const ctx: SlipContext = {
  header: { name: 'Bolusi Cell Sorong', lines: ['Jl. Basuki Rahmat 12, Sorong'], logo: null },
  terms: null,
  link: null,
};

/** A row's printed text: a band beside a picture prints its lead. */
function rowText(row: GridRow): string {
  return row.kind === 'text' ? row.text : row.lead.map((span) => span.text).join('');
}

function allText(doc: PrintDocument): string {
  return layoutGrid(doc, { ...PAPER_PRESETS.continuous_full, carbonless: false })
    .pages.flat()
    .map(rowText)
    .join('\n');
}

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerRepairCatalog({ id: idCatalog, en: enCatalog });
});

describe('the paper that travels with a phone sent out', () => {
  const out = sampleTicket({
    location: 'in_store',
    outAt: AT,
    outTo: 'Pak Budi IC',
    outPhone: '081234567890',
    outByName: 'Rina',
    events: [
      {
        id: 'e-out',
        kind: REPAIR_OP.deviceSentOut,
        actorId: 'u-1',
        actorName: 'Rina',
        technicianName: null,
        at: AT,
        detail: { to: 'Pak Budi IC', note: 'Cek jalur charger dulu' },
      },
    ],
  });

  const PRIVATE = [out.customerName, '975319', 'Rp', 'Cek jalur charger dulu'];

  it('is offered while the phone is out, in place of the bill', () => {
    expect(printableSlips(out)).toEqual(['intake', 'travel']);
    expect(printableSlips(sampleTicket({ outAt: null }))).not.toContain('travel');
  });

  it('says which phone and what to do, never whose it is, its code, a price or the staff note', () => {
    const text = allText(travelSlip(out, ctx.header));
    for (const said of [
      'SURAT JALAN HP',
      'K7Q-0042',
      'Pak Budi IC',
      'Samsung Galaxy A15',
      out.complaint,
      'Pengirim',
      'Penerima',
    ]) {
      expect(text).toContain(said);
    }
    for (const kept of PRIVATE) expect(text).not.toContain(kept);
    const page = renderHtml(travelSlip(out, ctx.header), PAPER_PRESETS.a4);
    for (const kept of PRIVATE) expect(page).not.toContain(kept);
  });
});

describe('intake slip', () => {
  it('shows the phone as received and the price quoted, never the unlock code', () => {
    const text = allText(intakeSlip(sampleTicket(), ctx));
    expect(text).toContain('TANDA TERIMA SERVISAN');
    expect(text).toContain('K7Q-0042');
    expect(text).toContain('Yohanes Wanimbo');
    expect(text).toContain('Samsung Galaxy A15');
    expect(text).toMatch(/Tidak dicek\s*: .*Speaker bawah/);
    expect(text).toContain('(retak)');
    expect(text).toContain('Ganti LCD');
    expect(text).toContain('Rp 950.000');
    // A technician's open proposal is not part of what the customer left with.
    expect(text).not.toContain('Ganti baterai');
    expect(text).not.toContain('975319');
    expect(renderHtml(intakeSlip(sampleTicket(), ctx), PAPER_PRESETS.a4)).not.toContain('975319');
  });

  it('marks a reprint and shows the down payment and what is left', () => {
    const text = allText(
      intakeSlip(
        sampleTicket({ downPayment: 200_000, slipPrints: { intake: 1, handover: 0 } }),
        ctx,
      ),
    );
    // One earlier print: this is the first reprint, not the second.
    expect(text).toContain('Cetak ulang');
    expect(text).not.toContain('Cetak ulang ke-');
    expect(text).toMatch(/DP\s+-Rp 200\.000/);
    expect(text).toMatch(/Sisa bayar\s+Rp 750\.000/);
  });

  it('a reprint after the price changed shows what was paid but no balance against the estimate', () => {
    const raised = sampleTicket({
      quoteTotal: 1_250_000,
      downPayment: 1_000_000,
      quoteLines: [
        line({ id: 'l1' }),
        line({ id: 'l2', kind: 'labour', description: 'Jasa pasang', amount: 100_000 }),
        line({ id: 'l3', description: 'Ganti baterai', amount: 300_000, status: 'applied' }),
      ],
    });
    const text = allText(intakeSlip(raised, ctx));
    expect(text).toMatch(/Estimasi total\s+Rp 950\.000/);
    expect(text).toMatch(/DP\s+Rp 1\.000\.000/);
    expect(text).not.toContain('Dikembalikan');
    expect(text).not.toContain('Sisa bayar');

    const cancelled = sampleTicket({
      outcome: 'cancelled',
      cancelFee: 50_000,
      downPayment: 50_000,
      location: 'returned',
      givenBack: [{ account: 'cash', name: null, amount: 150_000 }],
    });
    const cancelledText = allText(intakeSlip(cancelled, ctx));
    // What was paid at intake, not what is left of it after the refund, and never as a minus.
    expect(cancelledText).toMatch(/Sudah dibayar\s+Rp 200\.000/);
    expect(cancelledText).toMatch(/Rp 150\.000/);
    expect(cancelledText).not.toContain('Sisa bayar');
  });

  it('a DP before there is a price is only shown as paid, and a lost phone owes nothing', () => {
    const open = sampleTicket({
      quoteTotal: 0,
      downPayment: 500_000,
      quoteLines: [line({ id: 'l1', kind: 'labour', description: 'Cek dulu', amount: 0 })],
    });
    const text = allText(intakeSlip(open, ctx));
    expect(text).toMatch(/DP\s+Rp 500\.000/);
    expect(text).not.toContain('Dikembalikan');
    expect(text).not.toContain('Sisa bayar');
    const lost = allText(intakeSlip(sampleTicket({ location: 'lost', downPayment: 50_000 }), ctx));
    expect(lost).toContain('Rp 50.000');
    expect(lost).not.toContain('Sisa bayar');
  });

  it('numbers the reprints after the first by how many came before', () => {
    const slip = (intake: number) =>
      allText(intakeSlip(sampleTicket({ slipPrints: { intake, handover: 0 } }), ctx));
    expect(slip(0)).not.toContain('Cetak ulang');
    expect(slip(2)).toContain('Cetak ulang ke-2');
    expect(slip(3)).toContain('Cetak ulang ke-3');
  });

  it('prints the store terms one per line instead of the default ones', () => {
    const text = allText(intakeSlip(sampleTicket(), { ...ctx, terms: 'Satu.\n\n  Dua.  ' }));
    expect(text).toContain('1. Satu.');
    expect(text).toContain('2. Dua.');
    expect(text).not.toContain('Bawa nota ini');
    expect(slipTerms(' \n ')).toEqual([]);
  });
});

describe('handover slip', () => {
  const repaired = sampleTicket({
    outcome: 'repaired',
    location: 'returned',
    returnedAt: AT + 3 * 86_400_000,
    technicianName: 'Budi Teknisi',
    quoteTotal: 1_150_000,
    quoteLines: [
      line({ id: 'l1' }),
      line({ id: 'l2', kind: 'labour', description: 'Jasa pasang', amount: 100_000 }),
      line({
        id: 'l3',
        description: 'Ganti baterai',
        amount: 300_000,
        status: 'applied',
        customerAgreed: true,
      }),
      line({
        id: 'l4',
        kind: 'discount',
        description: 'Diskon',
        amount: -100_000,
        status: 'applied',
      }),
      line({ id: 'l5', description: 'Ganti kamera', amount: 500_000, status: 'declined' }),
    ],
  });

  it('lists the work that counts toward the total and how the repair ended', () => {
    const text = allText(
      handoverSlip(repaired, { ...ctx, handedOverByName: 'Maria Kasir', signature: null }),
    );
    expect(text).toContain('NOTA SERVISAN');
    expect(text).toContain('Ganti baterai');
    expect(text).toContain('-Rp 100.000');
    expect(text).not.toContain('Ganti kamera');
    expect(text).toMatch(/Total\s+Rp 1\.150\.000/);
    expect(text).toMatch(/Status\s+: Selesai/);
    expect(text).toContain('Diterima pelanggan');
    expect(text).toContain('KETENTUAN');
  });

  it('charges only the cancellation fee on a cancelled servisan', () => {
    const cancelled = sampleTicket({
      outcome: 'cancelled',
      outcomeNote: 'Pelanggan tidak jadi',
      cancelFee: 50_000,
    });
    const text = allText(
      handoverSlip(
        { ...cancelled, downPayment: 20_000 },
        { ...ctx, handedOverByName: null, signature: null },
      ),
    );
    expect(text).toContain('Biaya pembatalan');
    expect(text).toContain('Pelanggan tidak jadi');
    expect(text).not.toContain('Ganti LCD');
    expect(text).toMatch(/Sudah dibayar\s+-Rp 20\.000/);
    expect(text).toMatch(/Sisa bayar\s+Rp 30\.000/);
    // No repair, so no warranty terms.
    expect(text).not.toContain('KETENTUAN');
  });

  it('says which method each part of a refund goes back through', () => {
    const cancelled = sampleTicket({
      outcome: 'cancelled',
      cancelFee: 50_000,
      downPayment: 200_000,
      refunds: [
        { account: 'cash', name: null, amount: 50_000 },
        { account: 'account:q', name: 'QRIS toko', amount: 100_000 },
      ],
    });
    const text = allText(
      handoverSlip(cancelled, { ...ctx, handedOverByName: null, signature: null }),
    );
    expect(text).toMatch(/Dikembalikan tunai\s+Rp 50\.000/);
    expect(text).toMatch(/Dikembalikan lewat QRIS toko\s+Rp 100\.000/);
  });

  it('a nota printed after a cancelled phone went home still shows the DP and what went back', () => {
    // The DP was handed back in full, so what is paid nets to nothing.
    const home = sampleTicket({
      outcome: 'cancelled',
      location: 'returned',
      cancelFee: 0,
      downPayment: null,
      givenBack: [{ account: 'cash', name: null, amount: 50_000 }],
    });
    const text = allText(handoverSlip(home, { ...ctx, handedOverByName: null, signature: null }));
    expect(text).toMatch(/Sudah dibayar\s+-Rp 50\.000/);
    expect(text).toMatch(/Dikembalikan tunai\s+Rp 50\.000/);
    expect(text).not.toContain('Sisa bayar');
  });

  it('takes what an owner lowered off the bill, so a reprint after a refund owes nothing', () => {
    const text = allText(
      handoverSlip(
        { ...repaired, location: 'returned', reduced: 150_000, downPayment: 1_000_000 },
        { ...ctx, handedOverByName: null, signature: null },
      ),
    );
    expect(text).toMatch(/Total\s+Rp 1\.150\.000/);
    expect(text).toMatch(/Tagihan dikurangi\s+-Rp 150\.000/);
    expect(text).toMatch(/Sudah dibayar\s+-Rp 1\.000\.000/);
    expect(text).toMatch(/Sisa bayar\s+Rp 0/);
  });

  it('prints each repair type’s warranty from the day the phone went home', () => {
    const typed = sampleTicket({
      outcome: 'repaired',
      location: 'returned',
      returnedAt: Date.UTC(2026, 9, 1, 3),
      repairTypes: [
        { item: 'screen', label: null, warrantyDays: 30, needsVideo: false },
        { item: 'waterDamage', label: null, warrantyDays: 0, needsVideo: false },
      ],
    });
    const text = allText(handoverSlip(typed, { ...ctx, handedOverByName: null, signature: null }));
    expect(text).toMatch(/Jenis servisan\s+: Ganti layar, Kena air/);
    expect(text).toContain('GARANSI');
    expect(text).toMatch(/Ganti layar\s+: sampai 31\/10\/2026/);
    expect(text).toMatch(/Kena air\s+: tanpa garansi/);

    const cancelled = allText(
      handoverSlip(
        { ...typed, outcome: 'cancelled', cancelFee: 0 },
        { ...ctx, handedOverByName: null, signature: null },
      ),
    );
    expect(cancelled).not.toContain('GARANSI');
    expect(allText(intakeSlip(typed, ctx))).not.toContain('GARANSI');
  });

  it('a claim names its servisan and prints that one’s warranty, which it never extends', () => {
    const screen = { item: 'screen', label: null, warrantyDays: 30, needsVideo: false };
    const claim = sampleTicket({
      outcome: 'repaired',
      location: 'returned',
      returnedAt: Date.UTC(2026, 9, 20, 3),
      claimOfTicketId: 't0',
      claimOf: {
        id: 't0',
        ticketNumber: 'K7Q-0005',
        repairTypes: [screen],
        returnedAt: Date.UTC(2026, 9, 1, 3),
      },
    });
    const text = allText(handoverSlip(claim, { ...ctx, handedOverByName: null, signature: null }));
    expect(text).toMatch(/Klaim dari\s+: K7Q-0005/);
    expect(text).toMatch(/Ganti layar\s+: sampai 31\/10\/2026/);
    expect(allText(intakeSlip(claim, ctx))).toMatch(/Klaim dari\s+: K7Q-0005/);
  });

  it('an intake receipt reprinted after pickup does not call the whole bill a DP', () => {
    const text = allText(
      intakeSlip(sampleTicket({ downPayment: 950_000, location: 'returned' }), ctx),
    );
    expect(text).toMatch(/Sudah dibayar\s+-Rp 950\.000/);
    expect(text).not.toMatch(/\bDP\b/);
  });

  it('a slip printed once the phone is paid for reads as paid in full', () => {
    const paid = sampleTicket({ downPayment: 950_000, location: 'returned' });
    const text = allText(
      handoverSlip(paid, { ...ctx, handedOverByName: 'Maria Kasir', signature: null }),
    );
    expect(text).toMatch(/Sudah dibayar\s+-Rp 950\.000/);
    expect(text).toMatch(/Sisa bayar\s+Rp 0/);
    expect(text).not.toMatch(/\bDP\b/);
  });

  it('shows the on-screen signature on plain paper', () => {
    const signature = { dataUri: 'data:image/png;base64,iVBORw0KGgo=', mono: null };
    const html = renderHtml(
      handoverSlip(repaired, { ...ctx, handedOverByName: null, signature }),
      PAPER_PRESETS.a5,
    );
    expect(html).toContain('class="sig-img"');
  });

  const home = sampleTicket({ outcome: 'repaired', location: 'returned', returnedAt: AT });
  const nota = (ticket: ReturnType<typeof sampleTicket>): string =>
    allText(handoverSlip(ticket, { ...ctx, handedOverByName: null, signature: null }));

  it('says what is still owed on a phone that went home with nothing paid', () => {
    const text = nota(home);
    expect(text).toMatch(/Total\s+Rp 950\.000\s+Sisa bayar\s+Rp 950\.000/);
    expect(text).not.toContain('Sudah dibayar');
    // An owner's one-off "Bayar nanti" has no due date.
    expect(text).not.toContain('Jatuh tempo');
    // A cancelled one owes its fee the same way.
    expect(nota({ ...home, outcome: 'cancelled', cancelFee: 50_000 })).toMatch(
      /Biaya pembatalan\s+Rp 50\.000[\s-]+Total\s+Rp 50\.000\s+Sisa bayar\s+Rp 50\.000/,
    );
  });

  it('says when a phone on bon is to be paid, under what is left, whatever was paid before', () => {
    const bon = { ...home, bill: { dueAt: Date.UTC(2026, 10, 25, 3) } };
    expect(nota(bon)).toMatch(/Sisa bayar\s+Rp 950\.000\s+Jatuh tempo\s+25\/11\/2026/);
    expect(nota({ ...bon, downPayment: 200_000 })).toMatch(
      /Sudah dibayar\s+-Rp 200\.000\s+Sisa bayar\s+Rp 750\.000\s+Jatuh tempo\s+25\/11\/2026/,
    );
    expect(nota({ ...bon, downPayment: 200_000, reduced: 100_000 })).toMatch(
      /Tagihan dikurangi\s+-Rp 100\.000[^]*Sisa bayar\s+Rp 650\.000\s+Jatuh tempo/,
    );
  });

  it('a repair that costs nothing owes nothing', () => {
    const free = nota({ ...home, quoteTotal: 0, quoteLines: [line({ id: 'l1', amount: 0 })] });
    expect(free).toMatch(/Total\s+Rp 0/);
    expect(free).not.toContain('Sisa bayar');
  });

  it('claims no balance for someone who may not read what was paid', () => {
    const text = nota({ ...home, bill: null });
    expect(text).toMatch(/Total\s+Rp 950\.000/);
    expect(text).not.toContain('Sisa bayar');
  });

  it('follows the language the app is in', () => {
    setLocale('en');
    try {
      expect(allText(intakeSlip(sampleTicket(), ctx))).toContain('REPAIR RECEIPT');
    } finally {
      setLocale('id');
    }
  });
});

describe('slip layout', () => {
  // Every preset, and custom sizes at the edges of what Settings accepts, either kind of paper.
  const custom = (widthMm: number, heightMm: number, continuous: boolean): PaperSettings => ({
    preset: 'custom',
    widthMm,
    heightMm,
    continuous,
    carbonless: continuous,
  });
  const papers = [
    ...Object.values(PAPER_PRESETS),
    custom(MIN_PAPER_MM, MIN_PAPER_MM, true),
    custom(80, 200, true),
    custom(MIN_PAPER_MM, MAX_PAPER_HEIGHT_MM, false),
    custom(MAX_PAPER_WIDTH_MM, MIN_PAPER_MM, true),
    custom(MAX_PAPER_WIDTH_MM, MAX_PAPER_HEIGHT_MM, false),
  ];

  it('fits an ordinary intake slip on one short landscape form, the money beside the phone', () => {
    const { geometry, pages } = layoutGrid(
      intakeSlip(sampleTicket(), ctx),
      PAPER_PRESETS.continuous_half,
    );
    expect(pages).toHaveLength(1);
    // At the printer's easy-to-read 1/6", not squeezed to 1/8".
    expect(geometry.linesPerInch).toBe(6);
    const rows = (pages[0] ?? []).flatMap((row) => (row.kind === 'text' ? [row.text] : []));
    expect(rows.some((r) => r.includes('Pelanggan') && r.includes('Ganti LCD'))).toBe(false);
    expect(rows.some((r) => /^(?=.*\S {3,}\S)(?=.*ESTIMASI BIAYA)/.test(r))).toBe(true);
  });

  it('prints the status link beside the signatures and still fits one short form', () => {
    const ticket = sampleTicket();
    const linked = { ...ctx, link: slipLink(ticket, 'https://bolusi.id') };
    for (const doc of [
      intakeSlip(ticket, linked),
      handoverSlip(ticket, { ...linked, handedOverByName: 'Maria Kasir', signature: null }),
    ]) {
      const { geometry, pages } = layoutGrid(doc, PAPER_PRESETS.continuous_half);
      expect(pages).toHaveLength(1);
      expect(geometry.linesPerInch).toBe(6);
      const leads = (pages[0] ?? []).filter((row) => row.kind === 'image').map(rowText);
      expect(leads.join('\n')).toContain('bolusi.id/c/K7M2Q9XA4BRS');
      expect(leads.join('\n')).toContain('Cek status servisan');
    }
  });

  /** Inches of paper each form of an ESC/P job takes on a head whose finest feed is 1/`unit`. */
  function formInches(bytes: Uint8Array, unit: 216 | 180): number[] {
    const forms: number[] = [];
    let feed = 1 / 6;
    let used = 0;
    for (let i = 0; i < bytes.length; i += 1) {
      if (bytes[i] === 0x0a) used += feed;
      else if (bytes[i] === 0x0c) {
        forms.push(used);
        used = 0;
      } else if (bytes[i] === 0x1b) {
        const command = String.fromCharCode(bytes[i + 1]!);
        const n = bytes[i + 2]!;
        if (command === '2') feed = 1 / 6;
        if (command === '0') feed = 1 / 8;
        if (command === '3') feed = n / unit;
        // Past the command's own bytes, which are not line feeds: a picture's columns follow it.
        if (command === '*') i += 4 + bytes[i + 3]! + 256 * bytes[i + 4]!;
        else i += '3CxlJ'.includes(command) ? 2 : 1;
      }
    }
    return forms;
  }

  it('keeps an ordinary slip with the link on one half form on 9-pin and 24-pin printers', () => {
    const ticket = sampleTicket({
      repairTypes: [{ item: 'screen', label: null, warrantyDays: 30, needsVideo: false }],
      technicianName: 'Budi Teknisi',
      quoteLines: [
        line({ id: 'l1' }),
        line({ id: 'l2', kind: 'labour', description: 'Jasa pasang', amount: 100_000 }),
      ],
    });
    const home = { ...ticket, outcome: 'repaired', location: 'returned', returnedAt: AT } as const;
    const linked = { ...ctx, link: slipLink(ticket, 'https://bolusi.id') };
    const by = { ...linked, handedOverByName: 'Maria Kasir', signature: null };
    const slips = {
      intake: intakeSlip(ticket, linked),
      'intake with DP': intakeSlip({ ...ticket, downPayment: 200_000 }, linked),
      paid: handoverSlip({ ...home, downPayment: 950_000 }, by),
      'charge reduced': handoverSlip({ ...home, downPayment: 900_000, reduced: 50_000 }, by),
      cancelled: handoverSlip({ ...home, outcome: 'cancelled', cancelFee: 50_000 }, by),
    };
    const paper = PAPER_PRESETS.continuous_half;
    // The last line above the perforation stays blank.
    const room = 5.5 - 1 / 6 + 0.001;
    for (const [name, doc] of Object.entries(slips)) {
      expect(layoutGrid(doc, paper).geometry.linesPerInch, name).toBe(6);
      const bytes = renderEscp(doc, paper);
      for (const unit of [216, 180] as const) {
        const forms = formInches(bytes, unit);
        expect(forms, name).toHaveLength(1);
        expect(forms[0], `${name} at 1/${String(unit)}`).toBeLessThanOrEqual(room);
      }
    }
  });

  it('gives up the blank lines under titles before the ones between sections', () => {
    const ticket = sampleTicket();
    const linked = { ...ctx, link: slipLink(ticket, 'https://bolusi.id') };
    const rows = (
      layoutGrid(intakeSlip(ticket, linked), PAPER_PRESETS.continuous_half).pages[0] ?? []
    ).map(rowText);
    const at = rows.findIndex((r) => r.startsWith('KELUHAN'));
    expect(rows[at - 1]?.trim()).toBe('');
    expect(rows[at + 1]).toMatch(/^Layar retak/);
    // A shorter handover slip has room for both.
    const handover = handoverSlip(ticket, {
      ...linked,
      handedOverByName: 'Maria Kasir',
      signature: null,
    });
    const hrows = (layoutGrid(handover, PAPER_PRESETS.continuous_half).pages[0] ?? []).map(rowText);
    const terms = hrows.findIndex((r) => r.startsWith('KETENTUAN'));
    expect(hrows[terms + 1]?.trim()).toBe('');
  });

  it('prints no note of who printed it or which ply goes where', () => {
    const rows = layoutGrid(intakeSlip(sampleTicket(), ctx), PAPER_PRESETS.continuous_half)
      .pages.flat()
      .map(rowText)
      .join('\n');
    expect(rows).not.toContain('Dicetak');
    expect(rows).not.toMatch(/merah muda/i);
  });

  /** Distinct short words up to `max` characters, so a cut or a dropped word shows up. */
  function filler(prefix: string, max: number): string {
    let out = '';
    for (let i = 1; ; i += 1) {
      const word = `${prefix}${i}`;
      const next = out === '' ? word : `${out} ${word}`;
      if (next.length > max) return out;
      out = next;
    }
  }

  // Every user-entered field at the longest its operation accepts.
  const longest = sampleTicket({
    ticketNumber: filler('n', 40).replace(/ /g, '-'),
    customerName: filler('cn', 200),
    customerPhone: filler('cp', 40),
    deviceBrand: filler('db', 100),
    deviceModel: filler('dm', 100),
    deviceColor: filler('dc', 200),
    deviceImei: filler('im', 40),
    complaint: filler('co', 2000),
    intakeNotes: filler('in', 2000),
    outcome: 'cancelled',
    outcomeNote: filler('cr', 2000),
    cancelFee: 1_000_000_000_000,
    downPayment: 1_000_000_000_000,
    slipPrints: { intake: 98, handover: 98 },
    createdByName: filler('cb', 200),
    checklist: Array.from({ length: 100 }, (_, i) => ({
      item: `custom${i}`,
      label: filler(`k${i}x`, 60),
      state: 'issue' as const,
      note: filler(`kn${i}x`, 200),
    })),
    peripherals: Array.from({ length: 50 }, (_, i) => ({
      item: `acc${i}`,
      label: filler(`a${i}x`, 60),
    })),
    quoteLines: Array.from({ length: 100 }, (_, i) =>
      line({ id: `l${i}`, description: filler(`q${i}x`, 200), amount: 1_000_000_000_000 }),
    ),
  });
  const longCtx: SlipContext = {
    header: {
      name: filler('sn', 100),
      lines: [filler('sa', 300), filler('sp', 100)],
      logo: null,
    },
    terms: filler('t', 2000),
    link: null,
  };
  // The same servisan repaired and picked up instead: its handover slip prints warranty terms and
  // a warranty line per repair type.
  const repaired = {
    ...longest,
    outcome: 'repaired' as const,
    location: 'returned' as const,
    returnedAt: Date.UTC(2026, 9, 1, 3),
    repairTypes: Array.from({ length: 20 }, (_, i) => ({
      item: `custom${i}`,
      label: filler(`rt${i}x`, 60),
      warrantyDays: 365,
      needsVideo: false,
    })),
  };
  const slips = (): PrintDocument[] => {
    // A long site too: the link's address beside the signatures must fit as well.
    const linked = {
      ...longCtx,
      link: slipLink(longest, 'https://servisan.bolusi-cell-cabang-manokwari.example'),
    };
    return [
      intakeSlip(longest, linked),
      handoverSlip(longest, { ...linked, handedOverByName: filler('hb', 200), signature: null }),
      handoverSlip(repaired, { ...linked, handedOverByName: filler('hb', 200), signature: null }),
    ];
  };
  const words = (value: string): string[] => value.split(/[\s():,.-]+/).filter((w) => w !== '');
  const expected = (slip: number): string[] =>
    [
      longCtx.header.name,
      ...longCtx.header.lines,
      longest.customerName,
      longest.customerPhone ?? '',
      longest.deviceColor,
      longest.deviceImei ?? '',
      ...(slip === 0
        ? [
            // The longest servisan is a cancelled one, whose handover slip has no warranty terms.
            longCtx.terms ?? '',
            longest.complaint,
            longest.intakeNotes,
            longest.createdByName ?? '',
            ...longest.checklist.flatMap((c) => [c.label ?? '', c.note]),
            ...longest.peripherals.map((p) => p.label ?? ''),
            ...longest.quoteLines.map((l) => l.description),
          ]
        : slip === 1
          ? [longest.outcomeNote ?? '']
          : [longCtx.terms ?? '', ...repaired.repairTypes.map((t) => t.label)]),
    ].flatMap(words);

  it.each(papers)('prints every word of the longest values inside the paper ($preset)', (paper) => {
    for (const [i, doc] of slips().entries()) {
      const { geometry, pages } = layoutGrid(doc, paper);
      const line = 216 / geometry.linesPerInch;
      const printed = new Set<string>();
      for (const page of pages) {
        // In 1/216 inch: a text line, or an 8-dot band of a picture.
        const height = page.reduce(
          (sum, row) => sum + (row.kind === 'text' ? line : Math.ceil(row.bitmap.height / 8) * 24),
          0,
        );
        expect(height).toBeLessThanOrEqual((geometry.pageLines - 1) * line);
        for (const row of page) {
          if (row.kind === 'image') {
            expect(rowText(row).length).toBeLessThanOrEqual(row.offset);
          } else {
            expect(row.text.length).toBeLessThanOrEqual(geometry.columns);
            expect(row.spans.map((s) => s.text).join('')).toBe(row.text);
          }
          for (const word of words(rowText(row))) printed.add(word);
        }
      }
      const missing = expected(i).filter((word) => !printed.has(word));
      expect(missing).toEqual([]);
    }
  });

  it.each(papers)('keeps every word of the longest values on plain paper ($preset)', (paper) => {
    for (const [i, doc] of slips().entries()) {
      const html = renderHtml(doc, paper);
      const printed = new Set(words(html.replace(/<[^>]+>/g, ' ')));
      expect(expected(i).filter((word) => !printed.has(word))).toEqual([]);
    }
  });
});

describe('status link', () => {
  it('points at the servisan’s page on the device’s site, in capitals for a smaller code', () => {
    const link = slipLink(sampleTicket(), 'https://bolusi.id/');
    expect(link?.address).toBe('bolusi.id/c/K7M2Q9XA4BRS');
    expect(link?.title).toBe('Cek status servisan');
    // Version 2 (25 modules): the capitals pack into the code's alphanumeric mode.
    expect(link?.modules).toHaveLength(25);
  });

  it('is left off without a link code or a site', () => {
    expect(slipLink(sampleTicket({ statusCode: null }), 'https://bolusi.id')).toBeNull();
    expect(slipLink(sampleTicket(), null)).toBeNull();
  });
});
