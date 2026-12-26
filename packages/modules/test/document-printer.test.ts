import { PAPER_PRESETS, type PrintDocument, type PrintHeader } from '@bolusi/core';
import { expect, test, vi } from 'vitest';

import { deskDocumentPrinter, phoneDocumentPrinter } from '../src/repair/document-printer.js';
import type { RepairPrinting, RepairRuntime } from '../src/repair/runtime.js';

const page = (header: PrintHeader): PrintDocument => ({
  jobName: 'Faktur J-0042',
  header,
  title: 'Faktur',
  reference: 'J-0042',
  meta: [],
  blocks: [],
  aside: [],
  closing: [],
  copies: [''],
});

function device(paper: unknown) {
  const output = vi.fn<RepairPrinting['output']>(() => Promise.resolve('done'));
  const runtime = {
    query: () => Promise.resolve({ rows: [{ name: 'Toko', address: '', phone: '', logo: null }] }),
    printing: {
      storeName: () => Promise.resolve('Toko'),
      readPaper: () => Promise.resolve(paper),
      imageDataUri: () => Promise.resolve(null),
      printers: {},
      output,
    },
  } as unknown as RepairRuntime;
  return { runtime, output };
}

test('a PDF is A4 even where the printer holds a dot-matrix form', async () => {
  const { runtime, output } = device(PAPER_PRESETS.continuous_half);
  const printer = deskDocumentPrinter(runtime)!;
  expect(printer.pdf.goes).toBe('saved');
  await printer.pdf.make(page);
  await printer.print(page);
  expect(output.mock.calls.map(([slip, how]) => [slip.paper, how])).toEqual([
    [PAPER_PRESETS.a4, 'share'],
    [PAPER_PRESETS.continuous_half, 'print'],
  ]);
  expect(phoneDocumentPrinter(runtime)!.pdf.goes).toBe('shared');
});
