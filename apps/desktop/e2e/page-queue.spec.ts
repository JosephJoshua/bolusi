// A plain-paper page on the real Windows spooler: "printed" is said once the printer has taken it,
// never while it only stands in the queue. CI's Windows job installs the printer and names it in
// BOLUSI_TEST_PRINTER; anywhere else this is skipped.
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test';

import type { PrintersBridge } from '../src/main/bridge.js';
import { toBoard } from './sidebar.js';

const PRINTER = process.env['BOLUSI_TEST_PRINTER'];
const INSTALLED = process.env['BOLUSI_E2E_EXECUTABLE'];

test.skip(process.platform !== 'win32' || PRINTER === undefined, 'needs the Windows test printer');

let app: ElectronApplication;

test.afterEach(async () => {
  await app
    .evaluate(({ app: electronApp }) => setImmediate(() => electronApp.exit(0)))
    .catch(() => undefined);
  await app.close().catch(() => undefined);
});

/** A paused printer keeps its jobs waiting, as one that is off or out of paper does. */
function setPrinter(method: 'Pause' | 'Resume'): void {
  execFileSync('powershell.exe', [
    '-NoProfile',
    '-NonInteractive',
    '-Command',
    `Get-CimInstance Win32_Printer -Filter "Name='${PRINTER!}'" | Invoke-CimMethod -MethodName ${method}`,
  ]);
}

test('a page waits for its printer, and is printed once the printer took it', async () => {
  test.setTimeout(180_000);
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
  const page = await app.firstWindow();
  await toBoard(page);
  const print = () =>
    page.evaluate(async (printer) => {
      const { printers } = (window as unknown as { bolusi: { printers: PrintersBridge } }).bolusi;
      await printers.choose(printer);
      return printers.printPage(
        '<!doctype html><html><head><title>Ringkasan kas Toko Sorong Kota, Senin 28 Desember 2026</title></head><body>Kas</body></html>',
        { widthMm: 210, heightMm: 297 } as never,
      );
    }, PRINTER!);

  setPrinter('Pause');
  try {
    expect(await print()).toEqual({ ok: false, problem: 'waiting' });
  } finally {
    setPrinter('Resume');
  }
  await expect.poll(print, { timeout: 90_000 }).toEqual({ ok: true });
});
