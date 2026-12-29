// @vitest-environment node
// The real Windows spooler: a RAW job to a printer whose port is a file must come out byte for
// byte. CI's Windows job installs that printer and names it in BOLUSI_TEST_PRINTER and
// BOLUSI_TEST_PRINT_FILE; anywhere else this is skipped.
import { execFile } from 'node:child_process';
import { readFile, rm, stat } from 'node:fs/promises';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';

import { sendRaw, watchPage } from '../src/main/raw-print.js';

const printer = process.env['BOLUSI_TEST_PRINTER'];
const output = process.env['BOLUSI_TEST_PRINT_FILE'];
const pdfPrinter = process.env['BOLUSI_TEST_PDF_PRINTER'];
const pdfOutput = process.env['BOLUSI_TEST_PDF_FILE'];

async function waitForFile(path: string, bytes: number): Promise<Buffer> {
  for (let i = 0; i < 100; i += 1) {
    const size = await stat(path).then(
      (s) => s.size,
      () => -1,
    );
    if (size >= bytes) return readFile(path);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`${path} never got ${String(bytes)} bytes`);
}

/** Runs a PowerShell command and answers what it printed. */
async function powershell(command: string): Promise<string> {
  const args = ['-NoProfile', '-NonInteractive', '-Command', command];
  return (await promisify(execFile)('powershell.exe', args)).stdout.trim();
}

/** Pauses or resumes the test printer, as one that is off or out of paper keeps its jobs waiting. */
const setPrinter = (method: 'Pause' | 'Resume'): Promise<string> =>
  powershell(
    `Get-CimInstance Win32_Printer -Filter "Name='${printer!}'" | Invoke-CimMethod -MethodName ${method}`,
  );

const queued = async (): Promise<number> =>
  Number(await powershell(`@(Get-PrintJob -PrinterName '${printer!}').Count`));

describe.runIf(process.platform === 'win32' && printer !== undefined && output !== undefined)(
  'Windows spooler',
  () => {
    it('prints ESC/P bytes untouched as a RAW job', async () => {
      const bytes = new Uint8Array([
        0x1b,
        0x40,
        0x1b,
        0x78,
        0x00,
        ...new TextEncoder().encode('BOLUSI TEST\r\n'),
        0x0c,
      ]);
      expect(await sendRaw(printer!, bytes, 'Bolusi test')).toEqual({ ok: true });
      expect(new Uint8Array(await waitForFile(output!, bytes.length))).toEqual(bytes);
    }, 60_000);

    // Windows' own PDF driver is a v4 one, as Windows picks by itself for a new printer.
    it.runIf(pdfPrinter !== undefined && pdfOutput !== undefined)(
      'reaches a printer on a v4 driver, which drops a RAW job without a word',
      async () => {
        const bytes = new TextEncoder().encode('\u001b@BOLUSI V4\r\n\f');
        await rm(pdfOutput!, { force: true });
        expect(await sendRaw(pdfPrinter!, bytes, 'Bolusi v4')).toEqual({ ok: true });
        expect(new Uint8Array(await waitForFile(pdfOutput!, bytes.length))).toEqual(bytes);
      },
      60_000,
    );

    it('says a job the printer does not take waits, and prints it once it can', async () => {
      const bytes = new TextEncoder().encode('BOLUSI WAITED\r\n');
      await setPrinter('Pause');
      try {
        expect(await sendRaw(printer!, bytes, 'Bolusi waits', { watchMs: 1000 })).toEqual({
          ok: false,
          problem: 'waiting',
        });
        expect(await queued()).toBe(1);
      } finally {
        await setPrinter('Resume');
      }
      await expect
        .poll(async () => (await readFile(output!)).includes('BOLUSI WAITED'), { timeout: 20_000 })
        .toBe(true);
    }, 90_000);

    it('finds a page in the queue by its mark, and knows once the printer took it', async () => {
      const bytes = new TextEncoder().encode('BOLUSI MARKED\r\n');
      await setPrinter('Pause');
      try {
        await sendRaw(printer!, bytes, 'Bolusi other', { watchMs: 200 });
        await sendRaw(printer!, bytes, 'Laporan kas #0a1b2c3d', { watchMs: 200 });
        const watch = (mark: string) => watchPage(printer!, mark, { watchMs: 1000 });
        expect(await watch('#0a1b2c3d')).toEqual({ ok: false, problem: 'waiting' });
        // Not in the queue: the printer has it.
        expect(await watch('#ffffffff')).toEqual({ ok: true });
      } finally {
        await setPrinter('Resume');
      }
      expect(await watchPage(printer!, '#0a1b2c3d')).toEqual({ ok: true });
      await expect.poll(queued, { timeout: 20_000 }).toBe(0);
    }, 120_000);

    it('takes a job that must not wait off the queue', async () => {
      const bytes = new Uint8Array([0x1b, 0x70, 0, 25, 250]);
      await setPrinter('Pause');
      try {
        expect(
          await sendRaw(printer!, bytes, 'Bolusi drawer', { watchMs: 1000, keepWaiting: false }),
        ).toEqual({ ok: false, problem: 'failed' });
        await expect.poll(queued, { timeout: 20_000 }).toBe(0);
      } finally {
        await setPrinter('Resume');
      }
    }, 90_000);

    it('names a printer that is not installed', async () => {
      expect(await sendRaw('Bolusi no such printer', new Uint8Array([1]), 'x')).toEqual({
        ok: false,
        problem: 'printerMissing',
      });
    }, 60_000);
  },
);
