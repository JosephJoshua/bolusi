// The counter app with the main process's printing behind it (a fake bridge): the printer picked
// once in Settings, a test page, and slips that go straight to the printer without asking.
import { DRAWER_PULSE, PAPER_PRESETS } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';
import idRepairCatalog from '@bolusi/modules/repair/i18n/id.json';
import enRepairCatalog from '@bolusi/modules/repair/i18n/en.json';
import {
  openCashDrawer,
  PrinterProblem,
  registerRepairCatalog,
  type RepairPrinting,
} from '@bolusi/modules/repair/desktop';
import { registerSalesCatalog } from '@bolusi/modules/sales/desktop';
import enSalesCatalog from '@bolusi/modules/sales/i18n/en.json';
import idSalesCatalog from '@bolusi/modules/sales/i18n/id.json';
import { TooltipProvider } from '@bolusi/ui-web';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PrintersBridge, PrintResult } from '../src/main/bridge.js';
import { App } from '../src/renderer/App.js';
import { desktopPrinting, labelPrinting } from '../src/renderer/print.js';
import { onBoard } from './desk.js';
import { fakePrinters, fakeUpdates, setBridge } from './fake-printers.js';

const ESC = 0x1b;

beforeEach(() => {
  window.localStorage.clear();
  initI18n({ locale: 'id' });
  registerRepairCatalog({ id: idRepairCatalog, en: enRepairCatalog });
  registerSalesCatalog({ id: idSalesCatalog, en: enSalesCatalog });
});
afterEach(() => {
  cleanup();
  delete (window as { bolusi?: unknown }).bolusi;
});

function renderApp(): void {
  render(
    <TooltipProvider>
      <App />
    </TooltipProvider>,
  );
}

const byTestId = (id: string): HTMLElement => screen.getByTestId(id);

async function openSettings(): Promise<void> {
  await onBoard();
  fireEvent.click(byTestId('nav.settings'));
  fireEvent.click(await screen.findByTestId('desktop.settings.nav.computer'));
  await screen.findByTestId('repair.desk.printing');
}

async function openPrintFor(name: string): Promise<void> {
  fireEvent.click(byTestId('nav.repair'));
  const tab = await screen.findByTestId('repair.desk.board.views.pickup');
  fireEvent.mouseDown(tab, { button: 0 });
  fireEvent.click(tab);
  fireEvent.click(await screen.findByText(name));
  await screen.findByTestId('repair.desk.ticket.customer');
  fireEvent.click(byTestId('repair.desk.ticket.action.print'));
  await screen.findByTestId('repair.desk.print');
}

function printerRow(name: string): HTMLElement {
  return screen
    .getAllByTestId('repair.desk.printing.printers.option')
    .find((row) => row.textContent === name)!;
}

describe('printing on the counter PC', () => {
  it('picks the printer once and prints a test page on the dot-matrix as ESC/P', async () => {
    const printers = fakePrinters();
    setBridge(printers);
    renderApp();
    await openSettings();
    await screen.findAllByTestId('repair.desk.printing.printers.option');
    // Nothing is picked for the counter: Windows' default is often a PDF printer.
    expect(byTestId('repair.desk.printing.test').hasAttribute('disabled')).toBe(true);
    fireEvent.click(printerRow('EPSON LX-310'));
    await waitFor(() => expect(printerRow('EPSON LX-310').getAttribute('data-state')).toBe('on'));

    fireEvent.click(byTestId('repair.desk.printing.test'));
    await screen.findByTestId('repair.desk.printing.sent');
    expect(printers.printRaw).toHaveBeenCalledTimes(1);
    const [bytes, jobName] = printers.printRaw.mock.calls[0]!;
    expect(jobName).toBe('Halaman uji');
    // ESC @ resets the printer first; the store's name is in the text.
    expect([...bytes.slice(0, 2)]).toEqual([ESC, 0x40]);
    expect(new TextDecoder().decode(bytes)).toContain('HALAMAN UJI');
    expect(printers.printPage).not.toHaveBeenCalled();
  });

  it('sends a slip straight to the chosen printer and counts it without asking', async () => {
    const printers = fakePrinters({ chosen: 'EPSON LX-310' });
    setBridge(printers);
    renderApp();
    await onBoard();
    await openPrintFor('Ester Mandowen');
    expect((await screen.findByText(/Dicetak di EPSON LX-310/)).textContent).toBe(
      'Dicetak di EPSON LX-310, kertas berlubang, setengah halaman',
    );
    fireEvent.click(byTestId('repair.desk.print.submit'));
    await waitFor(() => expect(screen.queryByTestId('repair.desk.print')).toBeNull());
    expect(screen.queryByTestId('repair.desk.print.ask')).toBeNull();
    expect(new TextDecoder().decode(printers.printRaw.mock.calls[0]![0])).toContain(
      'Ester Mandowen',
    );

    fireEvent.click(byTestId('repair.desk.ticket.action.print'));
    expect((await screen.findByTestId('repair.desk.print.reprint')).textContent).toContain(
      'Sudah dicetak 1 kali.',
    );
  });

  it('prints plain paper as the page, without a dialog', async () => {
    const printers = fakePrinters({ chosen: 'EPSON L3110', installed: ['EPSON L3110'] });
    setBridge(printers);
    renderApp();
    await openSettings();
    const a4 = await screen.findByTestId('repair.desk.printing.paper.a4');
    fireEvent.click(a4);
    await waitFor(() => expect(a4.getAttribute('data-state')).toBe('on'));
    await openPrintFor('Ester Mandowen');
    fireEvent.click(byTestId('repair.desk.print.submit'));
    await waitFor(() => expect(printers.printPage).toHaveBeenCalledTimes(1));
    const [html, paper] = printers.printPage.mock.calls[0]!;
    expect(html).toContain('size: 210mm 297mm');
    expect(paper).toMatchObject({ widthMm: 210, heightMm: 297 });
    expect(printers.printRaw).not.toHaveBeenCalled();
  });

  it('prints on a size the store types, as ESC/P on tractor-feed paper', async () => {
    const printers = fakePrinters({ chosen: 'EPSON LX-310' });
    setBridge(printers);
    renderApp();
    await openSettings();
    fireEvent.click(await screen.findByTestId('repair.desk.printing.paper.custom'));
    const width = await screen.findByTestId('repair.desk.printing.size.width');
    // Out of range: nothing changes, and the range says why.
    fireEvent.change(width, { target: { value: '30' } });
    fireEvent.blur(width);
    await waitFor(() =>
      expect(byTestId('repair.desk.printing.size.range').className).toContain('text-danger'),
    );
    // A good size saves as it is typed, without leaving the field.
    fireEvent.change(width, { target: { value: '216' } });
    // It starts from the paper it had: the store's half forms, tractor-feed.
    expect(byTestId('repair.desk.printing.size.continuous').getAttribute('aria-checked')).toBe(
      'true',
    );
    await waitFor(async () =>
      expect((await printers.settings()).paper).toMatchObject({
        preset: 'custom',
        widthMm: 216,
        continuous: true,
      }),
    );
    await openPrintFor('Ester Mandowen');
    // The paper shows once the PC's printer settings are read.
    const paper = await screen.findByTestId('repair.desk.print.paper');
    expect(paper.textContent).toContain('216 × 140 mm');
    fireEvent.click(byTestId('repair.desk.print.submit'));
    await waitFor(() => expect(printers.printRaw).toHaveBeenCalledTimes(1));
  });

  it('says an emptied size is not one a printer takes, instead of keeping quiet', async () => {
    setBridge(fakePrinters({ chosen: 'EPSON LX-310' }));
    renderApp();
    await openSettings();
    fireEvent.click(await screen.findByTestId('repair.desk.printing.paper.custom'));
    const width = await screen.findByTestId('repair.desk.printing.size.width');
    await waitFor(() => expect((width as HTMLInputElement).value).toBe('241'));
    fireEvent.change(width, { target: { value: '' } });
    // Not while it is still being typed.
    expect(byTestId('repair.desk.printing.size.range').className).not.toContain('text-danger');
    fireEvent.blur(width);
    await waitFor(() =>
      expect(byTestId('repair.desk.printing.size.range').className).toContain('text-danger'),
    );
  });

  it('finds a printer plugged in since for the receipts as well as the slips', async () => {
    const installed = ['EPSON LX-310'];
    setBridge(fakePrinters({ installed }));
    renderApp();
    await openSettings();
    const receipts = await screen.findByTestId('sales.desk.receiptPrinter');
    await within(receipts).findByText('EPSON LX-310');
    installed.push('Xprinter XP-Q80A');
    fireEvent.click(byTestId('repair.desk.printing.refresh'));
    await within(receipts).findByText('Xprinter XP-Q80A');
    await within(byTestId('repair.desk.printing')).findByText('Xprinter XP-Q80A');
  });

  it('finds a receipt printer plugged in since from its own card', async () => {
    const installed: string[] = [];
    setBridge(fakePrinters({ installed }));
    renderApp();
    await openSettings();
    const receipts = await screen.findByTestId('sales.desk.receiptPrinter');
    await within(receipts).findByTestId('sales.desk.receiptPrinter.none');
    installed.push('Xprinter XP-Q80A');
    fireEvent.click(byTestId('sales.desk.receiptPrinter.none.search'));
    await within(receipts).findByText('Xprinter XP-Q80A');
  });

  it('says to pick a printer first instead of printing nowhere', async () => {
    setBridge(fakePrinters());
    renderApp();
    await onBoard();
    await openPrintFor('Ester Mandowen');
    expect((await screen.findByRole('alert')).textContent?.replaceAll('\u00a0', ' ')).toBe(
      'Pilih printer dulu.',
    );
    expect(byTestId('repair.desk.print.submit').hasAttribute('disabled')).toBe(true);
    // Picked right in the dialog, and kept for this computer, as in Settings.
    fireEvent.click(
      within(byTestId('repair.desk.print.printers')).getByRole('radio', { name: /EPSON LX-310/ }),
    );
    await waitFor(() =>
      expect(byTestId('repair.desk.print.submit').hasAttribute('disabled')).toBe(false),
    );
    expect(screen.queryByTestId('repair.desk.print.printers')).toBeNull();
  });

  it('says to install a printer when this PC has none, instead of asking to pick one', async () => {
    setBridge(fakePrinters({ installed: [] }));
    renderApp();
    await onBoard();
    await openPrintFor('Ester Mandowen');
    expect((await screen.findByRole('alert')).textContent?.replaceAll('\u00a0', ' ')).toBe(
      'Belum ada printer. Sambungkan printer, lalu pasang di Windows.',
    );
    expect(screen.queryByTestId('repair.desk.print.printers')).toBeNull();
    expect(byTestId('repair.desk.print.submit').hasAttribute('disabled')).toBe(true);
  });

  it('keeps the slip uncounted when the printer is gone, and says what to check', async () => {
    const printers = fakePrinters({
      chosen: 'EPSON LX-310',
      result: { ok: false, problem: 'printerMissing' },
    });
    setBridge(printers);
    renderApp();
    await onBoard();
    await openPrintFor('Ester Mandowen');
    fireEvent.click(byTestId('repair.desk.print.submit'));
    expect((await screen.findByRole('alert')).textContent).toContain('Printer tidak ditemukan');
    // Still open, and the next try is not a reprint.
    expect(screen.queryByTestId('repair.desk.print.reprint')).toBeNull();
  });

  it('counts a slip that waits in the queue, and says not to print it again', async () => {
    const printers = fakePrinters({
      chosen: 'EPSON LX-310',
      result: { ok: false, problem: 'waiting' },
    });
    setBridge(printers);
    renderApp();
    await onBoard();
    await openPrintFor('Ester Mandowen');
    fireEvent.click(byTestId('repair.desk.print.submit'));
    await screen.findByTestId('repair.desk.print.close');
    expect(byTestId('repair.desk.print').textContent).toMatch(
      /Cetakan\smenunggu\sprinter\..*jangan\scetak\slagi/,
    );
    // Closing leads; another print is the quiet way.
    expect(screen.queryByTestId('repair.desk.print.submit')).toBeNull();
    expect(byTestId('repair.desk.print.again').hasAttribute('data-text-button')).toBe(true);
    // It prints once the printer is ready, so the next one is marked as a reprint.
    await waitFor(() =>
      expect(byTestId('repair.desk.print.reprint').textContent).toContain('Sudah dicetak 1 kali.'),
    );
  });

  it('says how a print went when the dialog was closed before the printer answered', async () => {
    const printers = fakePrinters({ chosen: 'EPSON LX-310' });
    let answer!: (result: PrintResult) => void;
    printers.printRaw.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    setBridge(printers);
    renderApp();
    await onBoard();
    await openPrintFor('Ester Mandowen');
    fireEvent.click(byTestId('repair.desk.print.submit'));
    await waitFor(() => expect(printers.printRaw).toHaveBeenCalledTimes(1));
    fireEvent.keyDown(byTestId('repair.desk.print'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('repair.desk.print')).toBeNull());
    // Another step opened meanwhile is not closed by the answer.
    fireEvent.click(byTestId('repair.desk.ticket.action.print'));
    await screen.findByTestId('repair.desk.print');
    answer({ ok: false, problem: 'failed' });
    expect((await screen.findByTestId('toast')).textContent).toContain('Gagal mencetak');
    expect(screen.queryByTestId('repair.desk.print')).not.toBeNull();
  });

  it('says in one short note that a slip waits, when the dialog was closed first', async () => {
    const printers = fakePrinters({ chosen: 'EPSON LX-310' });
    let answer!: (result: PrintResult) => void;
    printers.printRaw.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    setBridge(printers);
    renderApp();
    await onBoard();
    await openPrintFor('Ester Mandowen');
    fireEvent.click(byTestId('repair.desk.print.submit'));
    await waitFor(() => expect(printers.printRaw).toHaveBeenCalledTimes(1));
    fireEvent.keyDown(byTestId('repair.desk.print'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('repair.desk.print')).toBeNull());
    answer({ ok: false, problem: 'waiting' });
    expect((await screen.findByTestId('toast')).textContent?.replaceAll('\u00a0', ' ')).toContain(
      'Nota menunggu printer, jangan cetak lagi.',
    );
  });

  it('warns when the chosen printer was removed from Windows', async () => {
    setBridge(fakePrinters({ chosen: 'EPSON LX-300', installed: ['EPSON LX-310'] }));
    renderApp();
    await openSettings();
    expect(
      (await screen.findByText(/sudah tidak terpasang/)).textContent?.replaceAll('\u00a0', ' '),
    ).toBe('EPSON LX-300 sudah tidak terpasang. Pilih printer lain.');
    expect(byTestId('repair.desk.printing.test').hasAttribute('disabled')).toBe(true);
  });

  it('says when Windows has no printer at all', async () => {
    setBridge(fakePrinters({ installed: [] }));
    renderApp();
    await openSettings();
    expect((await screen.findByTestId('repair.desk.printing.none')).textContent).toContain(
      'Belum ada printer',
    );
  });
});

describe('a page as a PDF', () => {
  it('is saved under its own name, and needs no printer', async () => {
    const printers = fakePrinters({ chosen: null });
    const names: string[] = [];
    URL.createObjectURL = () => 'blob:pdf';
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      names.push(this.download);
    });
    const slip = { html: '<p>faktur</p>', jobName: 'Faktur J/0042', paper: PAPER_PRESETS.a4 };
    const printing = desktopPrinting({} as unknown as RepairPrinting, 'Toko', printers);
    expect(await printing.output(slip as never, 'share')).toBe('done');
    click.mockRestore();
    expect(printers.pagePdf).toHaveBeenCalledWith('<p>faktur</p>', PAPER_PRESETS.a4);
    expect(names).toEqual(['Faktur J-0042.pdf']);
    expect(printers.printPage).not.toHaveBeenCalled();
  });
});

describe('barcode labels', () => {
  it('go to the label printer as TSPL, never to the slip printer', async () => {
    const printers = fakePrinters({ chosen: 'EPSON LX-310' });
    const labels = labelPrinting(printers);
    if (labels.kind !== 'roll') throw new Error('the desktop app prints labels on its roll');
    expect(await labels.chosen()).toBeNull();
    await labels.choose('Xprinter XP-365B');
    expect(await labels.chosen()).toBe('Xprinter XP-365B');
    expect(await labels.print('SIZE 40 mm,30 mm\r\n', 'Label barcode')).toEqual({ ok: true });
    const [bytes, jobName] = printers.printLabels.mock.calls[0]!;
    expect(new TextDecoder().decode(bytes)).toBe('SIZE 40 mm,30 mm\r\n');
    expect(jobName).toBe('Label barcode');
    expect(printers.printRaw).not.toHaveBeenCalled();
  });

  it('print on A4 sheets through the print dialog where there is no app bridge (a browser)', () => {
    expect(labelPrinting(undefined).kind).toBe('sheet');
  });
});

describe('sale receipts', () => {
  const base = {} as unknown as RepairPrinting;
  const job = {
    bytes: Uint8Array.from([0x1b, 0x40]),
    html: '<p>struk</p>',
    jobName: 'Struk J-K7Q-0042',
    widthMm: 80,
    heightMm: 120,
  } as const;

  it('go to the receipt printer as ESC/POS on the roll picked for it, never to the slip printer', async () => {
    const printers = fakePrinters({ chosen: 'EPSON LX-310' });
    const receipt = desktopPrinting(base, 'Toko Sorong Kota', printers).receipt!;
    expect(await receipt.width()).toBe(80);
    await receipt.printers!.choose('Xprinter XP-Q80A');
    await receipt.printers!.setWidth(58);
    expect(await receipt.printers!.chosen()).toBe('Xprinter XP-Q80A');
    expect(await receipt.width()).toBe(58);
    expect(await receipt.print(job)).toBe('done');
    expect(printers.printReceipt).toHaveBeenCalledWith(job.bytes, 'Struk J-K7Q-0042');
    expect(printers.printRaw).not.toHaveBeenCalled();
    expect(printers.printPage).not.toHaveBeenCalled();
  });

  it('open the cash drawer only once turned on with a printer picked, and never fail the sale', async () => {
    const printers = fakePrinters();
    const open = (from: PrintersBridge) =>
      openCashDrawer({ printing: desktopPrinting(base, 'Toko Sorong Kota', from) });
    const direct = desktopPrinting(base, 'Toko Sorong Kota', printers).receipt!.printers!;
    await direct.choose('Xprinter XP-Q80A');
    await open(printers);
    expect(printers.pulseDrawer).not.toHaveBeenCalled();
    await direct.setOpensDrawer(true);
    await open(printers);
    expect(printers.pulseDrawer.mock.calls).toEqual([[DRAWER_PULSE, 'Buka laci kas']]);
    await direct.choose(null);
    await open(printers);
    expect(printers.pulseDrawer).toHaveBeenCalledTimes(1);
    // Never as a receipt, which would wait in the queue and open the drawer later.
    expect(printers.printReceipt).not.toHaveBeenCalled();

    const away = fakePrinters({ result: { ok: false, problem: 'printerMissing' } });
    await away.chooseReceipt('Xprinter XP-Q80A');
    await away.setOpensDrawer(true);
    await expect(open(away)).resolves.toBeUndefined();
    expect(away.pulseDrawer).toHaveBeenCalledTimes(1);
  });

  it('say why a receipt did not print', async () => {
    const printers = fakePrinters({ result: { ok: false, problem: 'noPrinter' } });
    const receipt = desktopPrinting(base, 'Toko Sorong Kota', printers).receipt!;
    await expect(receipt.print(job)).rejects.toEqual(new PrinterProblem('noPrinter'));
  });
});

describe('the printer reminder', () => {
  it('says no printer is chosen until one is, and leads to where it is chosen', async () => {
    setBridge(fakePrinters());
    renderApp();
    const reminder = await screen.findByTestId('desktop.printerReminder');
    expect(reminder.getAttribute('aria-label')).toBe('Printer nota belum dipilih');
    fireEvent.click(reminder);
    await screen.findByTestId('desktop.settings.computer');
    // Gone as soon as the choice is saved, still in Settings.
    fireEvent.click(
      await within(await screen.findByTestId('repair.desk.printing')).findByText('EPSON LX-310'),
    );
    await waitFor(() => expect(screen.queryByTestId('desktop.printerReminder')).toBeNull());
  });

  it("opens this computer's settings again after the person moved to another section", async () => {
    setBridge(fakePrinters());
    renderApp();
    fireEvent.click(await screen.findByTestId('desktop.printerReminder'));
    await screen.findByTestId('desktop.settings.computer');
    fireEvent.click(byTestId('desktop.settings.nav.account'));
    await waitFor(() => expect(screen.queryByTestId('desktop.settings.computer')).toBeNull());
    fireEvent.click(byTestId('desktop.printerReminder'));
    await screen.findByTestId('desktop.settings.computer');
  });

  it('says when the chosen printer is gone', async () => {
    setBridge(fakePrinters({ chosen: 'EPSON LX-300', installed: ['EPSON LX-310'] }));
    renderApp();
    expect((await screen.findByTestId('desktop.printerReminder')).getAttribute('aria-label')).toBe(
      'Printer tidak ditemukan',
    );
  });

  it('stays out of the way once a printer is ready', async () => {
    setBridge(fakePrinters({ chosen: 'EPSON LX-310' }));
    renderApp();
    await onBoard();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByTestId('desktop.printerReminder')).toBeNull();
  });
});

describe('updates', () => {
  it('offers a downloaded version in the title bar and shows the installed one in Settings', async () => {
    const updates = fakeUpdates({ kind: 'ready', version: '0.2.0' });
    setBridge(fakePrinters(), updates);
    renderApp();
    const notice = await screen.findByTestId('desktop.update');
    expect(notice.getAttribute('aria-label')).toBe('Versi baru siap');
    // Installing restarts the app, so the notice opens a menu rather than installing on a click.
    fireEvent.pointerDown(notice, { button: 0, pointerType: 'mouse' });
    expect(updates.install).not.toHaveBeenCalled();
    expect(
      screen.getByText('Dipasang saat Bolusi ditutup. Jika sekarang, Bolusi dibuka ulang.'),
    ).toBeTruthy();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Pasang sekarang' }));
    expect(updates.install).toHaveBeenCalledTimes(1);
    await openSettings();
    expect((await screen.findByTestId('desktop.version')).textContent).toBe('0.1.0');
  });

  it('shows nothing while there is nothing to install', async () => {
    setBridge(fakePrinters(), fakeUpdates({ kind: 'downloading' }));
    renderApp();
    await onBoard();
    expect(screen.queryByTestId('desktop.update')).toBeNull();
  });
});
