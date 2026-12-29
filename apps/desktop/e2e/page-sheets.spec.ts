// Plain-paper pages on their sheet: an ordinary slip fits one A5 with its signatures, and a page
// lying down comes out of a real Windows driver whole, on its own paper. CI's Windows job installs
// a printer that writes PDF and names it in BOLUSI_TEST_PDF_PRINTER and BOLUSI_TEST_PDF_FILE.
import { mkdtempSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { PAPER_PRESETS, renderHtml, type PaperSettings, type PrintDocument } from '@bolusi/core';
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';

import type { PrintersBridge } from '../src/main/bridge.js';
import { toBoard } from './sidebar.js';

const INSTALLED = process.env['BOLUSI_E2E_EXECUTABLE'];
const PDF_PRINTER = process.env['BOLUSI_TEST_PDF_PRINTER'];
const PDF_FILE = process.env['BOLUSI_TEST_PDF_FILE'];

/** A repair slip as counters print it every day, with everything one usually has. */
const slip: PrintDocument = {
  jobName: 'Tanda terima K7Q-0042',
  header: {
    name: 'Bolusi Cell Sorong Kota',
    lines: ['Jl. Basuki Rahmat No. 12, Kel. Remu Utara, Sorong', '0812-3456-7890'],
    logo: null,
  },
  title: 'TANDA TERIMA SERVISAN',
  reference: 'K7Q-0042',
  meta: ['Diterima 26/10/2026 14.30', 'Estimasi selesai 28/10/2026'],
  blocks: [
    {
      kind: 'fields',
      fields: [
        { label: 'Pelanggan', value: 'Yohanes Wanimbo' },
        { label: 'No. HP', value: '0812-3456-7890' },
        { label: 'HP', value: 'Samsung Galaxy A15 (Hitam)' },
        { label: 'IMEI', value: '356789012345678' },
        { label: 'Jenis servisan', value: 'Ganti layar' },
        { label: 'Kelengkapan', value: 'Charger' },
      ],
    },
    { kind: 'heading', text: 'Keluhan' },
    { kind: 'paragraph', text: 'Layar retak, touchscreen tidak respon di bagian bawah.' },
    { kind: 'paragraph', text: 'Ada goresan di bodi belakang.', muted: true },
    { kind: 'heading', text: 'Kondisi saat diterima' },
    {
      kind: 'fields',
      fields: [
        { label: 'Rusak', value: 'Layar (retak)' },
        { label: 'Normal', value: 'Kamera' },
        { label: 'Tidak dicek', value: 'Speaker bawah' },
      ],
    },
  ],
  aside: [
    { kind: 'heading', text: 'Estimasi biaya' },
    {
      kind: 'amounts',
      rows: [
        { label: 'Ganti LCD', amount: 'Rp 850.000' },
        { label: 'Jasa pasang', amount: 'Rp 100.000' },
      ],
      totals: [
        { label: 'Estimasi total', amount: 'Rp 950.000' },
        { label: 'DP', amount: '-Rp 200.000' },
        { label: 'Sisa bayar', amount: 'Rp 750.000', strong: true },
      ],
    },
    { kind: 'heading', text: 'Ketentuan' },
    {
      kind: 'terms',
      items: [
        'Tanda terima ini wajib dibawa saat mengambil HP.',
        'Biaya merupakan estimasi. Penambahan biaya akan dikonfirmasi lebih dulu.',
        'Toko tidak bertanggung jawab atas kehilangan data.',
        'HP yang tidak diambil dalam 30 hari setelah pemberitahuan bukan tanggung jawab toko.',
      ],
    },
  ],
  closing: [
    {
      kind: 'signatures',
      slots: [
        { role: 'Pelanggan', name: 'Yohanes Wanimbo', image: null },
        { role: 'Petugas toko', name: 'Maria Kasir', image: null },
      ],
    },
  ],
  copies: ['Untuk toko', 'Untuk pelanggan'],
  link: {
    modules: Array.from({ length: 25 }, (_, y) =>
      Array.from({ length: 25 }, (_, x) => (x * y) % 3 === 0),
    ),
    title: 'Cek status servisan',
    address: 'bolusi.id/c/K7M2Q9XA4BRS',
  },
};

let app: ElectronApplication;
let page: Page;

test.beforeEach(async () => {
  const env = {
    ...process.env,
    BOLUSI_DESKTOP_DEMO: '1',
    BOLUSI_DESKTOP_DATA_DIR: mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-')),
  };
  app = await electron.launch(
    INSTALLED === undefined
      ? { args: ['--no-sandbox', `${import.meta.dirname}/..`], env }
      : { executablePath: INSTALLED, args: ['--no-sandbox'], env },
  );
  page = await app.firstWindow();
  await toBoard(page);
});

test.afterEach(async () => {
  await app
    .evaluate(({ app: electronApp }) => setImmediate(() => electronApp.exit(0)))
    .catch(() => undefined);
  await app.close().catch(() => undefined);
});

/** Each page's width and height in millimetres. */
function sheets(pdf: string): [number, number][] {
  return [...pdf.matchAll(/\/MediaBox\s*\[\s*0(?:\.0)?\s+0(?:\.0)?\s+([\d.]+)\s+([\d.]+)/g)].map(
    (box) => [mm(box[1]!), mm(box[2]!)],
  );
}
const mm = (points: string): number => Math.round((Number(points) / 72) * 25.4);

const A5: readonly PaperSettings[] = [PAPER_PRESETS.a5, PAPER_PRESETS.a5_landscape];

test('an ordinary slip fits one A5 a copy, signatures and all', async () => {
  for (const paper of A5) {
    const pdf = await page.evaluate(
      async ([html, size]) => {
        const { printers } = (window as unknown as { bolusi: { printers: PrintersBridge } }).bolusi;
        const bytes = await printers.pagePdf(html, size);
        return Array.from(bytes, (byte) => String.fromCharCode(byte)).join('');
      },
      [renderHtml(slip, paper), paper] as const,
    );
    expect(sheets(pdf), paper.preset).toEqual(
      slip.copies.map(() => [paper.widthMm, paper.heightMm]),
    );
  }
});

test('a page comes out of the driver on its own paper, upright or lying down', async () => {
  test.skip(PDF_PRINTER === undefined || PDF_FILE === undefined, 'needs the Windows PDF printer');
  test.setTimeout(240_000);
  for (const preset of ['a4', 'a4_landscape', 'a5', 'a5_landscape'] as const) {
    const paper = PAPER_PRESETS[preset];
    await rm(PDF_FILE!, { force: true });
    const printed = await page.evaluate(
      async ([printer, html, size]) => {
        const { printers } = (window as unknown as { bolusi: { printers: PrintersBridge } }).bolusi;
        await printers.choose(printer);
        return printers.printPage(html, size);
      },
      [PDF_PRINTER!, renderHtml({ ...slip, copies: [] }, paper), paper] as const,
    );
    expect(printed, preset).toEqual({ ok: true });
    await expect
      .poll(async () => sheets(await readFile(PDF_FILE!, 'latin1').catch(() => '')), {
        message: preset,
        timeout: 30_000,
      })
      .toEqual([[paper.widthMm, paper.heightMm]]);
  }
});
