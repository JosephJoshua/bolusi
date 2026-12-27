// Kas on the PC over the demo ledger: the drawer and Tutup kas, cash out, an owner settling a
// difference, a customer paying a debt, Riwayat with an owner's cancel, and the payment methods in
// Settings. The rules are the module's; these check the PC asks for and shows the right things.
import { initI18n } from '@bolusi/i18n';
import { storeDayBounds } from '@bolusi/schemas';
import idRepairCatalog from '@bolusi/modules/repair/i18n/id.json';
import enRepairCatalog from '@bolusi/modules/repair/i18n/en.json';
import idMoneyCatalog from '@bolusi/modules/money/i18n/id.json';
import enMoneyCatalog from '@bolusi/modules/money/i18n/en.json';
import idApprovalsCatalog from '@bolusi/modules/approvals/i18n/id.json';
import enApprovalsCatalog from '@bolusi/modules/approvals/i18n/en.json';
import { registerApprovalsCatalog } from '@bolusi/modules/approvals/desktop';
import { forgetShownQrs, registerMoneyCatalog } from '@bolusi/modules/money/desktop';
import { registerRepairCatalog } from '@bolusi/modules/repair/desktop';
import { TooltipProvider } from '@bolusi/ui-web';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '../src/renderer/App.js';
import type * as CaptureDialogs from '../src/renderer/capture-dialogs.js';
import type * as Capture from '../src/renderer/capture.js';
import { onBoard } from './desk.js';
import { drawerPrinter } from './fake-printers.js';

// jsdom has no webcam: a receipt photo asked for is taken at once. The dialogs have their own tests.
vi.mock('../src/renderer/capture-dialogs.js', async (importOriginal) => {
  const real = await importOriginal<typeof CaptureDialogs>();
  return {
    ...real,
    createCaptureDialogs: (): ReturnType<typeof real.createCaptureDialogs> => {
      const dialogs = real.createCaptureDialogs();
      return {
        ...dialogs,
        capture: {
          ...dialogs.capture,
          photo: (_request, store) =>
            store({ bytes: new Uint8Array([0xff, 0xd8]), mime: 'image/jpeg' }),
        },
      };
    },
  };
});

// Nor can it decode a picture: the stand-in photo is kept as it is.
vi.mock('../src/renderer/capture.js', async (importOriginal) => ({
  ...(await importOriginal<typeof Capture>()),
  compressPhoto: (photo: { bytes: Uint8Array<ArrayBuffer> }) =>
    Promise.resolve({ bytes: photo.bytes, mime: 'image/jpeg' }),
}));

beforeEach(() => {
  // The demo's payments are a few hours old, so the store's day must not have just begun: run at
  // noon on the store's clock (WIT).
  vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
  vi.setSystemTime(storeDayBounds(Date.now()).start + 12 * 3_600_000);
  window.localStorage.clear();
  // The demo keeps a photo taken as a blob URL, which jsdom cannot make.
  URL.createObjectURL = () => 'blob:photo';
  initI18n({ locale: 'id' });
  registerRepairCatalog({ id: idRepairCatalog, en: enRepairCatalog });
  registerMoneyCatalog({ id: idMoneyCatalog, en: enMoneyCatalog });
  registerApprovalsCatalog({ id: idApprovalsCatalog, en: enApprovalsCatalog });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  // Each test opens fresh demo data: QRs shown in one are not the next one's.
  forgetShownQrs();
  delete (window as { bolusi?: unknown }).bolusi;
});

const byTestId = (id: string): HTMLElement => screen.getByTestId(id);
/** Where the store takes more than cash, the counter picks each payment's method itself. */
function pick(line: string, method = 'Tunai'): void {
  fireEvent.click(within(byTestId(`${line}.methods`)).getByRole('radio', { name: method }));
}
/** An element's text without spaces: amounts print "Rp" and the figure apart. */
const text = (id: string): string => byTestId(id).textContent!.replace(/\s/g, '');

async function openKas(as?: string): Promise<void> {
  render(
    <TooltipProvider>
      <App />
    </TooltipProvider>,
  );
  await onBoard();
  if (as !== undefined) await switchTo(as);
  fireEvent.click(await screen.findByRole('button', { name: 'Kas' }));
  await screen.findByTestId('money.desk.kas.drawer');
}

async function switchTo(name: string): Promise<void> {
  fireEvent.pointerDown(byTestId('desktop.person'), { button: 0, pointerType: 'mouse' });
  fireEvent.click(await screen.findByRole('menuitem', { name }));
  await onBoard();
}

async function countDrawer(amount: string): Promise<void> {
  fireEvent.click(byTestId('money.desk.kas.count'));
  await screen.findByTestId('money.desk.count');
  fireEvent.change(byTestId('money.desk.count.counted'), { target: { value: amount } });
  // A count that is off says why; one that is right may say it too.
  fireEvent.change(byTestId('money.desk.count.note'), { target: { value: 'Dihitung dua kali' } });
  fireEvent.click(byTestId('money.desk.count.submit'));
  await waitFor(() => expect(screen.queryByTestId('money.desk.count')).toBeNull());
}

/** The cancel button shows on the chosen row only: choose rows, newest first, until one offers it. */
async function voidButtonFor(table: HTMLElement, name: RegExp): Promise<HTMLElement> {
  await within(table).findAllByRole('row');
  for (const row of within(table).getAllByRole('row')) {
    fireEvent.click(row);
    const [button] = within(table).queryAllByRole('button', { name });
    if (button !== undefined) return button;
  }
  throw new Error(`No row offers ${String(name)}`);
}

describe('Kas on the PC', () => {
  it('is in the sidebar for the counter, not for a technician', async () => {
    render(
      <TooltipProvider>
        <App />
      </TooltipProvider>,
    );
    await onBoard();
    expect(screen.getByRole('button', { name: 'Kas' })).toBeTruthy();
    await switchTo('Budi Santoso');
    expect(screen.queryByRole('button', { name: 'Kas' })).toBeNull();
  });

  it('F2 opens cash in or out and F3 the count, never over an open dialog', async () => {
    await openKas();
    fireEvent.keyDown(window, { key: 'F3' });
    await screen.findByTestId('money.desk.count');
    fireEvent.keyDown(window, { key: 'F2' });
    expect(screen.queryByTestId('money.desk.move')).toBeNull();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('money.desk.count')).toBeNull());
    fireEvent.keyDown(window, { key: 'F2' });
    await screen.findByTestId('money.desk.move');
  });

  it('the counter counts blind, checks it, may count once more, then saves', async () => {
    await openKas();
    // What should be in the drawer is not shown to the counter, here or in the count.
    expect(screen.queryByTestId('money.desk.kas.expected')).toBeNull();
    // Nor today's takings, which add up to it.
    expect(screen.queryByTestId('money.desk.kas.in')).toBeNull();
    fireEvent.click(byTestId('money.desk.kas.count'));
    await screen.findByTestId('money.desk.count');
    expect(byTestId('money.desk.count.submit')).toHaveProperty('disabled', true);
    expect(screen.queryByTestId('money.desk.count.expected')).toBeNull();
    fireEvent.change(byTestId('money.desk.count.counted'), { target: { value: '1000000' } });
    expect(screen.queryByTestId('money.desk.count.difference')).toBeNull();
    expect(byTestId('money.desk.count.submit').textContent).toBe('Cek hitungan');
    fireEvent.click(byTestId('money.desk.count.submit'));
    // Checked, and saved as it is checked: it says only that the count is off, never the drawer's
    // figure or by how much, and it may be counted once more.
    expect((await screen.findByTestId('money.desk.count.outcome')).textContent).toContain(
      'Tidak pas',
    );
    expect(screen.queryByTestId('money.desk.count.expected')).toBeNull();
    expect(screen.queryByTestId('money.desk.count.difference')).toBeNull();
    expect(text('money.desk.count.countedValue')).toContain('Rp1.000.000');
    fireEvent.click(byTestId('money.desk.count.recount'));
    expect(screen.queryByTestId('money.desk.count.outcome')).toBeNull();
    fireEvent.change(byTestId('money.desk.count.counted'), { target: { value: '1000000' } });
    fireEvent.click(byTestId('money.desk.count.submit'));
    expect(screen.queryByTestId('money.desk.count.recount')).toBeNull();
    expect(byTestId('money.desk.count.submit').textContent).toBe('Simpan hitungan');
    // QA round F: a count that is off is saved with a reason, for the owner who settles it.
    expect(byTestId('money.desk.count.submit')).toHaveProperty('disabled', true);
    expect(screen.getByLabelText('Alasan')).toBeTruthy();
    expect(byTestId('money.desk.count').textContent).toContain('Tulis alasan dulu.');
    fireEvent.change(byTestId('money.desk.count.note'), { target: { value: 'Uang kembalian' } });
    fireEvent.click(byTestId('money.desk.count.submit'));
    await waitFor(() => expect(screen.queryByTestId('money.desk.count')).toBeNull());
    expect(byTestId('money.desk.kas.lastCount').textContent).toMatch(/^Sudah tutup kas pukul/);
    // The counter cannot settle it: an owner does.
    expect(byTestId('money.desk.kas.differences').textContent).toContain('Menunggu pemilik');
    // Nor do they learn its size, which would let them count it away.
    expect(byTestId('money.desk.kas.differences').textContent).toContain('Tidak pas');
    expect(byTestId('money.desk.kas.differences').textContent).not.toMatch(/Kurang|Lebih/);
    expect(screen.queryByTestId('money.desk.kas.settle')).toBeNull();
  });

  it('an owner sees what should be in the drawer up front, and the difference as they type', async () => {
    await openKas('Andi Pratama');
    const expected = byTestId('money.desk.kas.expected').textContent!;
    fireEvent.click(byTestId('money.desk.kas.count'));
    await screen.findByTestId('money.desk.count');
    expect(byTestId('money.desk.count.expected').textContent).toBe(expected);
    const drawer = Number(expected.replace(/\D/g, ''));
    fireEvent.change(byTestId('money.desk.count.counted'), {
      target: { value: String(drawer - 5_000) },
    });
    expect(text('money.desk.count.difference')).toBe('KurangRp5.000');
    expect(byTestId('money.desk.count.submit').textContent).toBe('Simpan hitungan');
    expect(byTestId('money.desk.count.submit')).toHaveProperty('disabled', true);
    // Right on the figure: no reason needed.
    fireEvent.change(byTestId('money.desk.count.counted'), { target: { value: String(drawer) } });
    expect(byTestId('money.desk.count.submit')).toHaveProperty('disabled', false);
    expect(screen.getByLabelText('Catatan (opsional)')).toBeTruthy();
  });

  it('lets an owner settle a counted difference with a reason', async () => {
    await openKas('Andi Pratama');
    const drawer = Number(byTestId('money.desk.kas.expected').textContent!.replace(/\D/g, ''));
    await countDrawer(String(drawer + 2_000));
    fireEvent.click(await screen.findByTestId('money.desk.kas.settle'));
    await screen.findByTestId('money.desk.settle');
    expect(text('money.desk.settle.difference')).toBe('LebihRp2.000');
    expect(byTestId('money.desk.settle.submit')).toHaveProperty('disabled', true);
    fireEvent.change(byTestId('money.desk.settle.reason'), { target: { value: 'Uang receh' } });
    fireEvent.click(byTestId('money.desk.settle.submit'));
    await waitFor(() => expect(screen.queryByTestId('money.desk.kas.differences')).toBeNull());
    expect(byTestId('money.desk.kas.moves').textContent?.replace(/\u00a0/g, ' ')).toContain(
      'Selisih kas diselesaikan',
    );
  });

  it("lets an owner settle another drawer's difference without switching the PC's drawer", async () => {
    render(
      <TooltipProvider>
        <App />
      </TooltipProvider>,
    );
    await onBoard();
    await switchTo('Andi Pratama');
    // A second drawer, for everyone, added in Settings.
    fireEvent.click(screen.getByRole('button', { name: 'Pengaturan' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Metode pembayaran' }));
    fireEvent.click(await screen.findByTestId('money.desk.methods.addDrawer'));
    await screen.findByTestId('money.desk.drawerForm');
    fireEvent.change(byTestId('money.desk.drawerForm.name'), {
      target: { value: 'Laci aksesoris' },
    });
    fireEvent.change(byTestId('money.desk.drawerForm.cashOutLimit'), {
      target: { value: '500000' },
    });
    fireEvent.click(byTestId('money.desk.drawerForm.submit'));
    await waitFor(() => expect(screen.queryByTestId('money.desk.drawerForm')).toBeNull());
    fireEvent.click(await screen.findByRole('button', { name: 'Kas' }));
    await screen.findByTestId('money.desk.kas.drawer');
    const drawers = await screen.findByTestId('money.desk.kas.drawers');
    fireEvent.click(within(drawers).getByRole('radio', { name: 'Laci aksesoris' }));
    await waitFor(() =>
      expect(
        within(drawers).getByRole('radio', { name: 'Laci aksesoris' }).getAttribute('aria-checked'),
      ).toBe('true'),
    );
    // Its first count finds what it started with: nobody's difference.
    await countDrawer('50000');
    await waitFor(() => expect(text('money.desk.kas.expected')).toBe('Rp50.000'));
    expect(screen.queryByTestId('money.desk.kas.differences')?.textContent ?? '').not.toContain(
      'Laci aksesoris',
    );
    expect(text('money.desk.kas.moves')).toContain('Uangawallaci');
    await countDrawer('53000');
    fireEvent.click(within(drawers).getByRole('radio', { name: 'Laci utama' }));
    const differences = await screen.findByTestId('money.desk.kas.differences');
    await waitFor(() => expect(differences.textContent).toContain('Laci aksesoris'));
    const settle = within(differences)
      .getAllByRole('button', { name: 'Selesaikan' })
      .find((button) => button.dataset.testid !== 'money.desk.kas.settle')!;
    fireEvent.click(settle);
    await screen.findByTestId('money.desk.settle');
    expect(text('money.desk.settle.difference')).toBe('LebihRp3.000');
    fireEvent.change(byTestId('money.desk.settle.reason'), { target: { value: 'Uang receh' } });
    fireEvent.click(byTestId('money.desk.settle.submit'));
    await waitFor(() =>
      expect(screen.queryByTestId('money.desk.kas.differences')?.textContent ?? '').not.toContain(
        'Laci aksesoris',
      ),
    );
    expect(
      within(drawers).getByRole('radio', { name: 'Laci utama' }).getAttribute('aria-checked'),
    ).toBe('true');
  });

  it('takes cash out of the drawer only with a reason, and a store cost with its receipt', async () => {
    await openKas();
    fireEvent.click(byTestId('money.desk.kas.move'));
    await screen.findByTestId('money.desk.move');
    fireEvent.click(byTestId('money.desk.move.kind.expense'));
    fireEvent.change(byTestId('money.desk.move.amount'), { target: { value: '25000' } });
    expect(byTestId('money.desk.move.hint').textContent).toBe('Isi keterangan.');
    expect(byTestId('money.desk.move.submit')).toHaveProperty('disabled', true);
    fireEvent.change(byTestId('money.desk.move.reason'), { target: { value: 'Beli lakban' } });
    // A cost is filed under a category, "Lainnya" when none fits.
    expect(byTestId('money.desk.move.hint').textContent).toBe('Pilih kategori.');
    fireEvent.click(byTestId('money.desk.move.category.supplies'));
    // A store cost waits on its receipt photo, said by the button: the tile may be scrolled away.
    expect(byTestId('money.desk.move.hint').textContent).toBe('Ambil foto nota\u00A0dulu.');
    expect(byTestId('money.desk.move.submit')).toHaveProperty('disabled', true);
    fireEvent.click(byTestId('money.desk.move.receipt'));
    await waitFor(() =>
      expect(byTestId('money.desk.move.submit')).toHaveProperty('disabled', false),
    );
    fireEvent.click(byTestId('money.desk.move.submit'));
    await waitFor(() => expect(screen.queryByTestId('money.desk.move')).toBeNull());
    const move = within(byTestId('money.desk.kas.moves'))
      .getByText(/Beli lakban/)
      .closest('[data-testid^="money.desk.kas.moves."]')!;
    expect(move.textContent!.replace(/\s/g, '')).toMatch(
      /^Biayatoko·ATK&kebersihan\d{2}\.\d{2}·Belilakban\u2212Rp25\.000$/,
    );

    // Riwayat opens the cost's receipt photo.
    fireEvent.mouseDown(byTestId('money.desk.kas.tabs.history'), { button: 0 });
    fireEvent.click(byTestId('money.desk.kas.tabs.history'));
    const table = await screen.findByTestId('money.desk.history.table');
    // The demo's own fuel cost has a nota too: open this one's.
    // The names of who each record is with fill in after the rows, drawing them again.
    await waitFor(() => {
      const row = within(table)
        .getByText(/Beli lakban/)
        .closest<HTMLElement>('[role="row"]')!;
      fireEvent.click(within(row).getByRole('button', { name: 'Lihat nota' }));
    });
    expect((await screen.findByTestId('photoViewer')).textContent).toContain('Nota');
  });

  it('waits while a bank fee cannot be read, and says so under the field', async () => {
    await openKas('Andi Pratama');
    fireEvent.click(byTestId('money.desk.kas.move'));
    await screen.findByTestId('money.desk.move');
    fireEvent.click(within(byTestId('money.desk.move.kind')).getByText('Pindah dari rekening'));
    const unclear = 'Jumlah belum jelas. Tulis lengkap, contoh 50.000.';
    // The amount itself: the form does not ask for what is already typed.
    expect(byTestId('money.desk.move.hint').textContent).toBe('Isi jumlah.');
    fireEvent.change(byTestId('money.desk.move.amount'), { target: { value: '1.5' } });
    expect(screen.queryByTestId('money.desk.move.hint')).toBeNull();
    expect(await screen.findByText(unclear, undefined, { timeout: 3000 })).toBeTruthy();
    fireEvent.change(byTestId('money.desk.move.amount'), { target: { value: '500k' } });
    expect(byTestId('money.desk.move.amount')).toHaveProperty('value', '500.000');
    expect(screen.queryByText(unclear)).toBeNull();
    fireEvent.click(within(byTestId('money.desk.move.bankFrom')).getByText('Transfer BRI'));
    await waitFor(() =>
      expect(byTestId('money.desk.move.submit')).toHaveProperty('disabled', false),
    );
    // The fee may be left empty, so the form alone would save the move without it.
    const fee = byTestId('money.desk.move.bankFee');
    fireEvent.change(fee, { target: { value: '6.5' } });
    expect(byTestId('money.desk.move.submit')).toHaveProperty('disabled', true);
    fireEvent.submit(fee.closest('form')!);
    expect(await screen.findByText(unclear, undefined, { timeout: 3000 })).toBeTruthy();
    expect(byTestId('money.desk.move')).toBeTruthy();
    fireEvent.change(fee, { target: { value: '6.500' } });
    expect(byTestId('money.desk.move.submit')).toHaveProperty('disabled', false);
    fireEvent.click(byTestId('money.desk.move.submit'));
    await waitFor(() => expect(screen.queryByTestId('money.desk.move')).toBeNull());
  });

  it('an owner pays a cost from the bank, leaving the drawer as it was', async () => {
    await openKas();
    fireEvent.click(byTestId('money.desk.kas.move'));
    await screen.findByTestId('money.desk.move');
    fireEvent.click(byTestId('money.desk.move.kind.expense'));
    // The counter pays costs from the drawer only.
    expect(screen.queryByTestId('money.desk.move.through')).toBeNull();
    cleanup();

    await openKas('Andi Pratama');
    const before = byTestId('money.desk.kas.expected').textContent;
    fireEvent.click(byTestId('money.desk.kas.move'));
    await screen.findByTestId('money.desk.move');
    fireEvent.click(byTestId('money.desk.move.kind.expense'));
    // Bank accounts only: nothing is paid out of QRIS or a card machine.
    expect(byTestId('money.desk.move.through').textContent).toBe('Laci kasTransfer BRI');
    fireEvent.click(within(byTestId('money.desk.move.through')).getByText('Transfer BRI'));
    expect(byTestId('money.desk.move.throughNote').textContent).toBe(
      'Uang di laci kas tidak berubah.',
    );
    // Another kind starts from the drawer again: the bank never carries over unseen.
    fireEvent.click(byTestId('money.desk.move.kind.income'));
    expect(screen.queryByTestId('money.desk.move.throughNote')).toBeNull();
    fireEvent.click(byTestId('money.desk.move.kind.expense'));
    expect(screen.queryByTestId('money.desk.move.throughNote')).toBeNull();
    fireEvent.click(within(byTestId('money.desk.move.through')).getByText('Transfer BRI'));
    // More than the drawer holds: the bank pays it.
    fireEvent.change(byTestId('money.desk.move.amount'), { target: { value: '9000000' } });
    fireEvent.change(byTestId('money.desk.move.reason'), { target: { value: 'Sewa ruko' } });
    fireEvent.click(byTestId('money.desk.move.category.utilities'));
    // A cost through the bank carries its receipt too.
    fireEvent.click(byTestId('money.desk.move.receipt'));
    await waitFor(() =>
      expect(byTestId('money.desk.move.submit')).toHaveProperty('disabled', false),
    );
    fireEvent.click(byTestId('money.desk.move.submit'));
    await waitFor(() => expect(screen.queryByTestId('money.desk.move')).toBeNull());
    expect(byTestId('money.desk.kas.expected').textContent).toBe(before);
    expect(screen.queryByText(/Sewa ruko/)).toBeNull();
  });

  it('takes a debt paid later, then an owner cancels it in Riwayat and the debt is back', async () => {
    const { pulseDrawer } = await drawerPrinter();
    await openKas('Andi Pratama');
    const owed = await screen.findByTestId('money.desk.kas.owed.t-9');
    const inBefore = Number(text('money.desk.kas.in.total.value').replace(/\D/g, ''));
    expect(owed.textContent).toContain('Yulianus Wenda');
    // The code and "Sejak …" each stay whole on screen.
    expect(owed.textContent).toContain('K7Q-\u20600004\u00A0· Sejak\u00A0');
    fireEvent.click(byTestId('money.desk.kas.owed.t-9.receive'));
    await screen.findByTestId('money.desk.receive');
    expect(text('money.desk.receive.owed')).toBe('Rp450.000');
    // No method is picked for the counter, so nothing is booked to the drawer for want of a tap
    // (round 2 QA, A11; Joseph 2026-12-25).
    expect(screen.queryByTestId('money.desk.receive.pay.line0.showQr')).toBeNull();
    expect(byTestId('money.desk.receive.submit')).toHaveProperty('disabled', true);
    pick('money.desk.receive.pay.line0');
    // Part of it is fine; more than is owed is not.
    fireEvent.change(byTestId('money.desk.receive.pay.line0.amount'), {
      target: { value: '500000' },
    });
    expect(byTestId('money.desk.receive.submit')).toHaveProperty('disabled', true);
    fireEvent.change(byTestId('money.desk.receive.pay.line0.amount'), {
      target: { value: '200000' },
    });
    expect(screen.queryByTestId('money.desk.receive.pay.line0.showQr')).toBeNull();
    // QA round F: 2.000.000 handed over for 200.000 is asked about; the counter says it is right.
    fireEvent.change(byTestId('money.desk.receive.pay.line0.tendered'), {
      target: { value: '2000000' },
    });
    fireEvent.click(byTestId('money.desk.receive.submit'));
    const check = await screen.findByTestId('money.desk.receive.changeCheck');
    expect(check.textContent).toMatch(/Kembalian Rp\s?1\.800\.000, sudah benar\?/);
    expect(screen.getByTestId('money.desk.receive')).toBeTruthy();
    expect(pulseDrawer).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Sudah benar' }));
    await waitFor(() => expect(screen.queryByTestId('money.desk.receive')).toBeNull());
    // Its cash goes into the drawer, which opens once.
    await waitFor(() => expect(pulseDrawer).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(text('money.desk.kas.owed.t-9.value')).toBe('Rp250.000'));
    expect(Number(text('money.desk.kas.in.total.value').replace(/\D/g, ''))).toBe(
      inBefore + 200_000,
    );

    fireEvent.mouseDown(byTestId('money.desk.kas.tabs.history'), { button: 0 });
    fireEvent.click(byTestId('money.desk.kas.tabs.history'));
    const table = await screen.findByTestId('money.desk.history.table');
    // Newest first: the payment just taken.
    fireEvent.click(await voidButtonFor(table, /^Batalkan pembayaran Rp\s?200\.000 pukul/));
    await screen.findByTestId('money.desk.void');
    expect(text('money.desk.void.amount')).toBe('Rp200.000');
    // An owner has no limit to show.
    expect(screen.queryByTestId('money.desk.void.limit')).toBeNull();
    fireEvent.change(byTestId('money.desk.void.reason'), { target: { value: 'Salah metode' } });
    fireEvent.click(byTestId('money.desk.void.submit'));
    await waitFor(() => expect(screen.queryByTestId('money.desk.void')).toBeNull());
    // The record stays, with whose and which method it was and why it was cancelled.
    await waitFor(() => expect(table.textContent).toContain('Pembayaran dibatalkan'));
    expect(table.textContent).toContain('Salah metode');
    // ...and who took it.
    expect(table.textContent).toContain('Andi Pratama');
    expect(table.textContent).toContain('Yulianus Wenda · Tunai');
    expect(
      within(table).queryByRole('button', { name: /^Batalkan pembayaran Rp\s?200\.000/ }),
    ).toBeNull();

    fireEvent.mouseDown(byTestId('money.desk.kas.tabs.today'), { button: 0 });
    fireEvent.click(byTestId('money.desk.kas.tabs.today'));
    await waitFor(() => expect(text('money.desk.kas.owed.t-9.value')).toBe('Rp450.000'));
  });

  it('offers lowering a debt to owners only', async () => {
    await openKas();
    fireEvent.click(await screen.findByTestId('money.desk.kas.owed.t-9.receive'));
    await screen.findByTestId('money.desk.receive');
    expect(screen.queryByTestId('money.desk.receive.reduce')).toBeNull();
  });

  it('lets an owner lower a debt past what is left, then give back what is owed back', async () => {
    await openKas('Andi Pratama');
    fireEvent.click(await screen.findByTestId('money.desk.kas.owed.t-9.receive'));
    await screen.findByTestId('money.desk.receive');
    pick('money.desk.receive.pay.line0');
    fireEvent.change(byTestId('money.desk.receive.pay.line0.amount'), {
      target: { value: '200000' },
    });
    fireEvent.click(byTestId('money.desk.receive.submit'));
    await waitFor(() => expect(text('money.desk.kas.owed.t-9.value')).toBe('Rp250.000'));

    // Lowered over the payment it was about to take, which waits underneath if left.
    fireEvent.click(byTestId('money.desk.kas.owed.t-9.receive'));
    await screen.findByTestId('money.desk.receive');
    fireEvent.click(byTestId('money.desk.receive.reduce'));
    await screen.findByTestId('money.desk.reduce');
    // The whole debt is filled in; the bill comes down at most by what was charged.
    expect(byTestId('money.desk.reduce.amount')).toHaveProperty('value', '250.000');
    expect(text('money.desk.reduce.after')).toBe('Rp0');
    fireEvent.change(byTestId('money.desk.reduce.amount'), { target: { value: '500000' } });
    expect(text('money.desk.reduce')).toContain('MaksimalRp450.000');
    expect(screen.queryByTestId('money.desk.reduce.hint')).toBeNull();
    expect(byTestId('money.desk.reduce.submit')).toHaveProperty('disabled', true);
    fireEvent.change(byTestId('money.desk.reduce.amount'), { target: { value: '300000' } });
    expect(byTestId('money.desk.reduce.becomesCredit').textContent).toContain('50.000');
    fireEvent.change(byTestId('money.desk.reduce.reason'), { target: { value: 'Pelanggan lama' } });
    fireEvent.click(byTestId('money.desk.reduce.submit'));
    await waitFor(() => expect(screen.queryByTestId('money.desk.reduce')).toBeNull());
    expect(screen.queryByTestId('money.desk.receive')).toBeNull();
    await waitFor(() => expect(screen.queryByTestId('money.desk.kas.owed.t-9')).toBeNull());
    expect(text('money.desk.kas.owedBack.t-9.value')).toBe('Rp50.000');

    // It goes back through how it came in, the overpayment filled in.
    const drawer = Number(text('money.desk.kas.expected').replace(/\D/g, ''));
    fireEvent.click(byTestId('money.desk.kas.owedBack.t-9.refund'));
    await screen.findByTestId('money.desk.refund');
    expect(text('money.desk.refund.credit')).toBe('Rp50.000');
    expect(text('money.desk.refund.paid')).toBe('Rp200.000');
    expect(byTestId('money.desk.refund.amount')).toHaveProperty('value', '50.000');
    fireEvent.change(byTestId('money.desk.refund.amount'), { target: { value: '250000' } });
    expect(byTestId('money.desk.refund.submit')).toHaveProperty('disabled', true);
    fireEvent.change(byTestId('money.desk.refund.amount'), { target: { value: '50000' } });
    fireEvent.change(byTestId('money.desk.refund.reason'), { target: { value: 'Kelebihan' } });
    fireEvent.click(byTestId('money.desk.refund.submit'));
    fireEvent.click(await screen.findByTestId('money.desk.refund.confirm.confirm'));
    await waitFor(() => expect(screen.queryByTestId('money.desk.refund')).toBeNull());
    await waitFor(() => expect(screen.queryByTestId('money.desk.kas.owedBack')).toBeNull());
    expect(Number(text('money.desk.kas.expected').replace(/\D/g, ''))).toBe(drawer - 50_000);
  });

  it('takes a whole debt by QRIS, recorded by the server, and the step just closes', async () => {
    await openKas('Andi Pratama');
    fireEvent.click(await screen.findByTestId('money.desk.kas.owed.t-9.receive'));
    await screen.findByTestId('money.desk.receive');
    const methods = within(byTestId('money.desk.receive.pay.line0.methods'));
    fireEvent.click(methods.getByRole('radio', { name: 'QRIS Xendit' }));
    fireEvent.click(await screen.findByTestId('money.desk.receive.pay.line0.showQr'));
    expect(text('money.desk.receive.qris.amount')).toBe('Rp450.000');
    fireEvent.click(await screen.findByTestId('money.desk.receive.qris.simulate'));
    fireEvent.click(await screen.findByTestId('money.desk.receive.qris.done'));
    await waitFor(() => expect(text('money.desk.receive.owed')).toBe('Rp0'));
    expect(byTestId('money.desk.receive.submit').textContent).toBe('Selesai');
    fireEvent.click(byTestId('money.desk.receive.submit'));
    await waitFor(() => expect(screen.queryByTestId('money.desk.receive')).toBeNull());
    await waitFor(() => expect(screen.queryByTestId('money.desk.kas.owed.t-9')).toBeNull());
  });

  // QA round B: a line with no method yet was named after Tunai to a screen reader.
  it('names a payment line to remove by its method, and an unpicked one by none', async () => {
    await openKas('Andi Pratama');
    fireEvent.click(await screen.findByTestId('money.desk.kas.owed.t-9.receive'));
    await screen.findByTestId('money.desk.receive');
    pick('money.desk.receive.pay.line0');
    fireEvent.change(byTestId('money.desk.receive.pay.line0.amount'), {
      target: { value: '100000' },
    });
    fireEvent.click(byTestId('money.desk.receive.pay.add'));
    expect(byTestId('money.desk.receive.pay.line0.remove').getAttribute('aria-label')).toBe(
      'Hapus pembayaran Tunai',
    );
    const second = screen
      .getAllByTestId(/^money\.desk\.receive\.pay\.line\d+\.remove$/)
      .find((button) => button !== byTestId('money.desk.receive.pay.line0.remove'))!;
    expect(second.getAttribute('aria-label')).toBe('Hapus pembayaran ini');
  });

  it('takes part of a debt by QRIS and the rest in cash, taking a sum below what QRIS takes by hand', async () => {
    await openKas('Andi Pratama');
    fireEvent.click(await screen.findByTestId('money.desk.kas.owed.t-9.receive'));
    await screen.findByTestId('money.desk.receive');
    const methods = within(byTestId('money.desk.receive.pay.line0.methods'));
    fireEvent.click(methods.getByRole('radio', { name: 'QRIS Xendit' }));
    fireEvent.change(byTestId('money.desk.receive.pay.line0.amount'), {
      target: { value: '1000' },
    });
    // Below what QRIS takes, the line is taken by hand with its reference.
    expect(screen.queryByTestId('money.desk.receive.pay.line0.showQr')).toBeNull();
    expect(byTestId('money.desk.receive.pay.line0.reference')).toBeTruthy();
    expect(byTestId('money.desk.receive.pay.line0.qrMinimum').textContent).toContain('1.500');
    // No QR for more than is owed: Xendit gives no change.
    fireEvent.change(byTestId('money.desk.receive.pay.line0.amount'), {
      target: { value: '500000' },
    });
    expect(byTestId('money.desk.receive.pay.line0.showQr')).toHaveProperty('disabled', true);
    fireEvent.change(byTestId('money.desk.receive.pay.line0.amount'), {
      target: { value: '100000' },
    });
    // A QR line is only paid once the customer pays its QR.
    expect(byTestId('money.desk.receive.submit')).toHaveProperty('disabled', true);
    fireEvent.click(byTestId('money.desk.receive.pay.line0.showQr'));
    fireEvent.click(await screen.findByTestId('money.desk.receive.qris.simulate'));
    fireEvent.click(await screen.findByTestId('money.desk.receive.qris.done'));
    await waitFor(() => expect(text('money.desk.receive.owed')).toBe('Rp350.000'));
    fireEvent.click(byTestId('money.desk.receive.pay.add'));
    // The new line asks for its method before anything else.
    expect(screen.queryByTestId('money.desk.receive.pay.line0.amount')).toBeNull();
    pick('money.desk.receive.pay.line0');
    expect(byTestId('money.desk.receive.pay.line0.amount')).toHaveProperty('value', '350.000');
    fireEvent.click(byTestId('money.desk.receive.submit'));
    await waitFor(() => expect(screen.queryByTestId('money.desk.receive')).toBeNull());
    await waitFor(() => expect(screen.queryByTestId('money.desk.kas.owed.t-9')).toBeNull());
  });

  it('narrows Riwayat to the records of one method', async () => {
    await openKas('Andi Pratama');
    fireEvent.mouseDown(byTestId('money.desk.kas.tabs.history'), { button: 0 });
    fireEvent.click(byTestId('money.desk.kas.tabs.history'));
    const table = await screen.findByTestId('money.desk.history.table');
    await waitFor(() => expect(within(table).getAllByRole('row').length).toBeGreaterThan(2));
    const all = within(table).getAllByRole('row').length;
    fireEvent.click(byTestId('money.desk.history.filter.method'));
    const qris = (await screen.findAllByRole('checkbox')).find((option) =>
      option.textContent?.includes('QRIS BCA'),
    );
    expect(qris).toBeDefined();
    fireEvent.click(qris!);
    await waitFor(() => expect(within(table).getAllByRole('row').length).toBeLessThan(all));
    // Every record left went through the QRIS account.
    for (const row of within(table).getAllByRole('row').slice(1)) {
      expect(row.textContent).toContain('QRIS BCA');
    }
  });

  async function openVoid(): Promise<void> {
    fireEvent.mouseDown(byTestId('money.desk.kas.tabs.history'), { button: 0 });
    fireEvent.click(byTestId('money.desk.kas.tabs.history'));
    const table = await screen.findByTestId('money.desk.history.table');
    fireEvent.click(await voidButtonFor(table, /^Batalkan pembayaran/));
    await screen.findByTestId('money.desk.void');
  }

  it('shows a manager their cancel limit, and asks an owner beyond it', async () => {
    await openKas('Maria Kogoya');
    await openVoid();
    expect(byTestId('money.desk.void.limit').textContent).toBe(
      'Batas pembatalan Anda Rp\u00A030.000 per servisan.',
    );
    // Every payment today is beyond it: said up front, and the cancel goes to an owner.
    expect((await screen.findByTestId('money.desk.void.asks')).textContent).toBe(
      'Melebihi batas Anda. Perlu persetujuan.',
    );
    expect(byTestId('money.desk.void.submit').textContent).toBe('Minta persetujuan');
    fireEvent.change(byTestId('money.desk.void.reason'), { target: { value: 'Salah metode' } });
    fireEvent.click(byTestId('money.desk.void.submit'));
    await screen.findByText('Permintaan dikirim ke pemilik.');
    expect(screen.queryByTestId('money.desk.void')).toBeNull();
    // The payment now says it waits, in place of its cancel button.
    const table = byTestId('money.desk.history.table');
    expect(await within(table).findByText('Menunggu persetujuan')).toBeTruthy();
  });

  it('lets the counter ask an owner to cancel a payment, and only that', async () => {
    await openKas();
    await openVoid();
    expect(screen.queryByTestId('money.desk.void.limit')).toBeNull();
    expect(byTestId('money.desk.void.asks').textContent).toBe('Perlu persetujuan pemilik.');
    expect(byTestId('money.desk.void.submit').textContent).toBe('Minta persetujuan');
  });

  it('lets an owner tick payments taken by hand off against the statement', async () => {
    await openKas('Andi Pratama');
    fireEvent.mouseDown(byTestId('money.desk.kas.tabs.checks'), { button: 0 });
    fireEvent.click(byTestId('money.desk.kas.tabs.checks'));
    const table = await screen.findByTestId('money.desk.checks.table');
    // Transfers and QRIS taken by hand, and a card machine's day as one line with how far its slip
    // is off; cash is counted in the drawer, not here.
    await within(table).findAllByText(/^Transfer BRI\s·/);
    expect(within(table).getByText(/^Kurang\sRp\s350\.000\sdari\sBolusi$/)).toBeTruthy();
    expect(within(table).queryByText(/Tunai/)).toBeNull();
    // One already flagged stays, with who flagged it, and can only be found now.
    expect(within(table).getAllByText(/^Ditandai\soleh/)).toHaveLength(1);
    expect(within(table).getByText(/Ditandai\soleh\sAndi\sPratama/)).toBeTruthy();
    // The day's cash tasks stay on their own tabs.
    expect(screen.queryByTestId('money.desk.kas.count')).toBeNull();

    fireEvent.click(within(table).getByRole('button', { name: /^Cocok: EDC Mandiri/ }));
    // Off from Bolusi: it asks first.
    fireEvent.click(await screen.findByRole('button', { name: 'Tetap tandai cocok' }));
    // Found: it moves down with today's finds, and can still be flagged if that was a slip.
    expect(await within(table).findByText(/^Dicocokkan\soleh\sAndi\sPratama/)).toBeTruthy();
    expect(within(table).queryByRole('button', { name: /^Cocok: EDC Mandiri/ })).toBeNull();
    expect(
      within(table).getByRole('button', { name: /^Tidak ada di catatan bank: EDC Mandiri/ }),
    ).toBeTruthy();
    // The note names the machine, as its row leads with it.
    expect(await screen.findByText(/^EDC\sMandiri ditandai\scocok\.$/)).toBeTruthy();
    // The answers wait a moment while the list closes up under the pointer.
    const flag = () =>
      within(table).getByRole('button', {
        name: /^Tidak ada di catatan bank: Transfer BRI Rp\s?480\.000/,
      });
    expect(flag().hasAttribute('disabled')).toBe(true);
    await waitFor(() => expect(flag().hasAttribute('disabled')).toBe(false));
    fireEvent.click(flag());
    await waitFor(() => expect(within(table).getAllByText(/^Ditandai\soleh/)).toHaveLength(2));
  });

  it('offers to add a bank account where the store has none for a statement', async () => {
    await openKas('Andi Pratama');
    fireEvent.click(screen.getByRole('button', { name: 'Pengaturan' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Metode pembayaran' }));
    fireEvent.click(
      await screen.findByTestId('money.desk.methods.row.01920000-0000-7000-8000-00000000a003.open'),
    );
    fireEvent.click(await screen.findByTestId('money.desk.methodForm.active'));
    fireEvent.click(byTestId('money.desk.methodForm.submit'));
    await waitFor(() => expect(screen.queryByTestId('money.desk.methodForm')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Kas' }));
    const tab = await screen.findByTestId('money.desk.kas.tabs.checks');
    fireEvent.mouseDown(tab, { button: 0 });
    fireEvent.click(tab);
    fireEvent.click(await screen.findByTestId('money.desk.checks.file'));
    await screen.findByTestId('money.desk.statement.noAccount');
    fireEvent.click(byTestId('money.desk.statement.submit'));
    fireEvent.change(await screen.findByTestId('money.desk.methodForm.name'), {
      target: { value: 'BRI toko' },
    });
    fireEvent.click(byTestId('money.desk.methodForm.submit'));
    // Back at the statement, with the new account ready to match.
    expect((await screen.findByTestId('money.desk.statement')).textContent).toContain('BRI toko');
    expect(screen.queryByTestId('money.desk.statement.noAccount')).toBeNull();
  });

  it('keeps the statement check from the counter', async () => {
    await openKas();
    expect(screen.queryByTestId('money.desk.kas.tabs.checks')).toBeNull();
  });

  it('moves between days in Riwayat', async () => {
    await openKas();
    fireEvent.mouseDown(byTestId('money.desk.kas.tabs.history'), { button: 0 });
    fireEvent.click(byTestId('money.desk.kas.tabs.history'));
    const table = await screen.findByTestId('money.desk.history.table');
    await within(table).findAllByText('Pembayaran diterima');
    fireEvent.click(byTestId('money.desk.history.previous'));
    await waitFor(() =>
      expect(byTestId('money.desk.history.day').textContent).not.toBe('Hari ini'),
    );

    fireEvent.click(byTestId('money.desk.history.today'));
    expect(byTestId('money.desk.history.day').textContent).toBe('Hari ini');
    expect(byTestId('money.desk.history.next')).toHaveProperty('disabled', true);
  });
});

describe('payment methods in PC Settings', () => {
  async function openMethods(as: string): Promise<void> {
    render(
      <TooltipProvider>
        <App />
      </TooltipProvider>,
    );
    await onBoard();
    await switchTo(as);
    fireEvent.click(screen.getByRole('button', { name: 'Pengaturan' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Metode pembayaran' }));
    await screen.findByTestId('money.desk.methods.list');
  }

  it('is not in Settings for the counter', async () => {
    render(
      <TooltipProvider>
        <App />
      </TooltipProvider>,
    );
    await onBoard();
    fireEvent.click(screen.getByRole('button', { name: 'Pengaturan' }));
    await screen.findByTestId('desktop.settings');
    expect(screen.queryByRole('button', { name: 'Metode pembayaran' })).toBeNull();
  });

  it('adds a head-office method for the stores the owner picks, naming them in the list', async () => {
    await openMethods('Andi Pratama');
    // The "add one so the counter can pick it" hint is for an empty list only.
    expect(screen.queryByText(/supaya kasir bisa memilihnya/)).toBeNull();
    fireEvent.click(byTestId('money.desk.methods.add'));
    await screen.findByTestId('money.desk.methodForm');
    fireEvent.change(byTestId('money.desk.methodForm.name'), { target: { value: 'QRIS Pusat' } });
    fireEvent.click(byTestId('money.desk.methodForm.central'));
    const some = await screen.findByTestId('money.desk.methodForm.scope.some');
    fireEvent.mouseDown(some, { button: 0 });
    fireEvent.click(some);
    fireEvent.click(byTestId('money.desk.methodForm.submit'));
    expect((await screen.findByTestId('money.desk.methodForm.storeError')).textContent).toBe(
      'Pilih minimal satu toko.',
    );
    fireEvent.click(byTestId('money.desk.methodForm.store.store-sorong'));
    fireEvent.click(byTestId('money.desk.methodForm.store.store-manokwari'));
    fireEvent.click(byTestId('money.desk.methodForm.submit'));
    await waitFor(() => expect(screen.queryByTestId('money.desk.methodForm')).toBeNull());
    expect(await screen.findByText('QRIS Pusat disimpan.')).toBeTruthy();
    const row = within(byTestId('money.desk.methods.list')).getByText('QRIS Pusat').closest('li')!;
    expect(row.textContent).toContain('Bolusi Manokwari, Bolusi Sorong');
  });

  it('shows since when a fee counts, and moves that day alone', async () => {
    await openMethods('Andi Pratama');
    const from = 'money.desk.methodForm.fee.from';
    const since = async () => {
      fireEvent.click(byTestId('money.desk.methods.row.01920000-0000-7000-8000-00000000a001.open'));
      return (await screen.findByTestId(`${from}.value`)).textContent;
    };
    const before = await since();
    fireEvent.click(byTestId(from));
    const days = within(byTestId(`${from}.month`)).getAllByRole<HTMLButtonElement>('button');
    const other = days.find(
      (day) => day.getAttribute('aria-pressed') === 'false' && !day.disabled,
    )!;
    fireEvent.click(other);
    fireEvent.click(byTestId('money.desk.methodForm.submit'));
    await waitFor(() => expect(screen.queryByTestId('money.desk.methodForm')).toBeNull());
    expect(await since()).not.toBe(before);
  });

  it('connects a QRIS method to Xendit with its secret key, and disconnects it after asking', async () => {
    await openMethods('Yosua Wonda');
    fireEvent.click(byTestId('money.desk.methods.row.01920000-0000-7000-8000-00000000a005.open'));
    await screen.findByTestId('money.desk.methodForm');
    expect(
      (await screen.findByTestId('money.desk.methodForm.qris.connected')).textContent,
    ).toContain('Terhubung, mode uji');
    fireEvent.click(byTestId('money.desk.methodForm.qris.disconnect'));
    fireEvent.click(await screen.findByTestId('money.desk.methodForm.qris.confirm.confirm'));
    // Only offered until someone asks for it.
    expect(screen.queryByTestId('money.desk.methodForm.qris.key')).toBeNull();
    fireEvent.click(await screen.findByTestId('money.desk.methodForm.qris.offer'));
    const key = byTestId('money.desk.methodForm.qris.key');
    fireEvent.change(key, { target: { value: 'xnd_production_0123456789abcdef' } });
    // One button does both, and says so once there is a key to connect.
    expect(byTestId('money.desk.methodForm.submit').textContent).toBe('Hubungkan dan simpan');
    fireEvent.click(byTestId('money.desk.methodForm.submit'));
    await waitFor(() => expect(screen.queryByTestId('money.desk.methodForm')).toBeNull());
    fireEvent.click(byTestId('money.desk.methods.row.01920000-0000-7000-8000-00000000a005.open'));
    expect(
      (await screen.findByTestId('money.desk.methodForm.qris.connected')).textContent,
    ).toContain('Terhubung');
    expect(byTestId('money.desk.methodForm.qris.connected').textContent).not.toContain('mode uji');
    // Other kinds have nothing to connect.
    fireEvent.click(
      within(byTestId('money.desk.methodForm')).getByRole('button', { name: 'Kembali' }),
    );
    await waitFor(() => expect(screen.queryByTestId('money.desk.methodForm')).toBeNull());
    fireEvent.click(byTestId('money.desk.methods.row.01920000-0000-7000-8000-00000000a002.open'));
    await screen.findByTestId('money.desk.methodForm');
    expect(screen.queryByTestId('money.desk.methodForm.qris')).toBeNull();
  });

  const XENDIT = '01920000-0000-7000-8000-00000000a005';
  const formName = 'money.desk.methodForm';

  it('says which QRIS is Xendit, and Simpan connects a key that was typed', async () => {
    await openMethods('Yosua Wonda');
    const row = () => byTestId(`money.desk.methods.row.${XENDIT}`).textContent;
    await waitFor(() => expect(row()).toContain('QR Xendit'));
    fireEvent.click(byTestId(`money.desk.methods.row.${XENDIT}.open`));
    fireEvent.click(await screen.findByTestId(`${formName}.qris.disconnect`));
    fireEvent.click(await screen.findByTestId(`${formName}.qris.confirm.confirm`));
    fireEvent.click(await screen.findByTestId(`${formName}.qris.offer`));
    // What connecting changes at the counter is said before the key is typed.
    expect(byTestId(`${formName}.qris`).textContent).toContain('hanya untuk QR Xendit');
    // Part of a key is not dropped by Simpan.
    fireEvent.change(byTestId(`${formName}.qris.key`), { target: { value: 'xnd_prod' } });
    fireEvent.click(byTestId(`${formName}.submit`));
    expect(await screen.findByText(/^Kunci rahasia belum lengkap/)).toBeTruthy();
    fireEvent.change(byTestId(`${formName}.qris.key`), {
      target: { value: 'xnd_production_0123456789abcdef' },
    });
    fireEvent.click(byTestId(`${formName}.submit`));
    await waitFor(() => expect(screen.queryByTestId(formName)).toBeNull());
    expect(await screen.findByText(/disimpan\.$/)).toBeTruthy();
    await waitFor(() => expect(row()).toContain('QR Xendit'));
  });

  it('refuses a name another method on offer already has', async () => {
    await openMethods('Yosua Wonda');
    const before = byTestId('money.desk.methods.list').querySelectorAll('li').length;
    fireEvent.click(byTestId('money.desk.methods.add'));
    const form = await screen.findByTestId(formName);
    // The title and the example are of the kind picked.
    expect(within(form).getByRole('heading', { name: 'Tambah metode' })).toBeTruthy();
    fireEvent.click(within(form).getByRole('radio', { name: 'Transfer bank' }));
    expect(within(form).getByRole('heading', { name: 'Tambah rekening' })).toBeTruthy();
    expect(byTestId(`${formName}.name`)).toHaveProperty('placeholder', 'Contoh: Transfer BCA');
    fireEvent.click(within(form).getByRole('radio', { name: 'EDC' }));
    fireEvent.change(byTestId(`${formName}.name`), { target: { value: ' edc  mandiri' } });
    expect(await screen.findByText('Nama ini sudah digunakan metode lain.')).toBeTruthy();
    fireEvent.click(byTestId(`${formName}.submit`));
    expect(byTestId('money.desk.methods.list').querySelectorAll('li')).toHaveLength(before);
    fireEvent.change(byTestId(`${formName}.name`), { target: { value: 'EDC BRI' } });
    fireEvent.click(byTestId(`${formName}.submit`));
    expect(await screen.findByText('EDC BRI disimpan.')).toBeTruthy();
  });

  it('switches a method off instead of deleting it, and a store owner leaves head-office ones be', async () => {
    await openMethods('Yosua Wonda');
    // The head office's transfer account is listed but not editable here.
    expect(
      screen.queryByTestId('money.desk.methods.row.01920000-0000-7000-8000-00000000a003.open'),
    ).toBeNull();
    fireEvent.click(byTestId('money.desk.methods.row.01920000-0000-7000-8000-00000000a001.open'));
    await screen.findByTestId('money.desk.methodForm');
    expect(byTestId('money.desk.methodForm.kind').textContent).toBe('QRIS');
    fireEvent.click(byTestId('money.desk.methodForm.active'));
    fireEvent.click(byTestId('money.desk.methodForm.submit'));
    await waitFor(() => expect(screen.queryByTestId('money.desk.methodForm')).toBeNull());
    await waitFor(() =>
      expect(
        byTestId('money.desk.methods.row.01920000-0000-7000-8000-00000000a001').textContent,
      ).toContain('Nonaktif'),
    );
  });
});

describe('Kas categories in PC Settings', () => {
  it('the business owner adds a cost category, and the counter can file a cost under it', async () => {
    render(
      <TooltipProvider>
        <App />
      </TooltipProvider>,
    );
    await onBoard();
    await switchTo('Andi Pratama');
    fireEvent.click(screen.getByRole('button', { name: 'Pengaturan' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Kategori kas' }));
    await screen.findByTestId('money.desk.categories');
    fireEvent.click(byTestId('money.desk.categories.expense.add'));
    await screen.findByTestId('money.desk.categoryForm');
    // A name already listed is refused before it is sent.
    fireEvent.change(byTestId('money.desk.categoryForm.name'), {
      target: { value: 'Makan & Minum' },
    });
    fireEvent.click(byTestId('money.desk.categoryForm.submit'));
    expect(await screen.findByText('Kategori dengan nama ini sudah ada.')).toBeTruthy();
    fireEvent.change(byTestId('money.desk.categoryForm.name'), {
      target: { value: 'Sewa tempat' },
    });
    fireEvent.click(byTestId('money.desk.categoryForm.submit'));
    await waitFor(() => expect(screen.queryByTestId('money.desk.categoryForm')).toBeNull());
    expect(await screen.findByText('Sewa tempat disimpan.')).toBeTruthy();

    fireEvent.click(await screen.findByRole('button', { name: 'Kas' }));
    fireEvent.click(await screen.findByTestId('money.desk.kas.move'));
    fireEvent.click(await screen.findByTestId('money.desk.move.kind.expense'));
    const offered = byTestId('money.desk.move.category').textContent;
    expect(offered).toContain('Sewa tempat');
    expect(offered).toContain('Lainnya');
  });

  it('is not in Settings for a store owner, whose costs still name a category', async () => {
    render(
      <TooltipProvider>
        <App />
      </TooltipProvider>,
    );
    await onBoard();
    await switchTo('Yosua Wonda');
    fireEvent.click(screen.getByRole('button', { name: 'Pengaturan' }));
    await screen.findByTestId('desktop.settings');
    expect(screen.queryByRole('button', { name: 'Kategori kas' })).toBeNull();
  });
});
