// Kiriman on the PC over the demo transfers: who sees it, receiving what another store sent, sending
// parts with a scanned code, and settling a short transfer with a write-off that asks for its reason.
// The rules are the module's; these check the PC asks for and shows the right things.
import { initI18n } from '@bolusi/i18n';
import idApprovalsCatalog from '@bolusi/modules/approvals/i18n/id.json';
import enApprovalsCatalog from '@bolusi/modules/approvals/i18n/en.json';
import { registerApprovalsCatalog } from '@bolusi/modules/approvals/desktop';
import idInventoryCatalog from '@bolusi/modules/inventory/i18n/id.json';
import enInventoryCatalog from '@bolusi/modules/inventory/i18n/en.json';
import { registerInventoryCatalog } from '@bolusi/modules/inventory/desktop';
import idMoneyCatalog from '@bolusi/modules/money/i18n/id.json';
import enMoneyCatalog from '@bolusi/modules/money/i18n/en.json';
import { registerMoneyCatalog } from '@bolusi/modules/money/desktop';
import idPurchasingCatalog from '@bolusi/modules/purchasing/i18n/id.json';
import enPurchasingCatalog from '@bolusi/modules/purchasing/i18n/en.json';
import { registerPurchasingCatalog } from '@bolusi/modules/purchasing/desktop';
import idRepairCatalog from '@bolusi/modules/repair/i18n/id.json';
import enRepairCatalog from '@bolusi/modules/repair/i18n/en.json';
import { registerRepairCatalog } from '@bolusi/modules/repair/desktop';
import { TooltipProvider } from '@bolusi/ui-web';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { App } from '../src/renderer/App.js';
import { onBoard, openPlace } from './desk.js';

beforeEach(() => {
  window.localStorage.clear();
  initI18n({ locale: 'id' });
  registerRepairCatalog({ id: idRepairCatalog, en: enRepairCatalog });
  registerMoneyCatalog({ id: idMoneyCatalog, en: enMoneyCatalog });
  registerApprovalsCatalog({ id: idApprovalsCatalog, en: enApprovalsCatalog });
  registerInventoryCatalog({ id: idInventoryCatalog, en: enInventoryCatalog });
  registerPurchasingCatalog({ id: idPurchasingCatalog, en: enPurchasingCatalog });
});
afterEach(() => {
  cleanup();
});

const byTestId = (id: string): HTMLElement => screen.getByTestId(id);
const OWNER = 'Andi Pratama';

async function renderApp(as: string): Promise<void> {
  render(
    <TooltipProvider>
      <App />
    </TooltipProvider>,
  );
  await onBoard();
  await switchTo(as);
}

async function switchTo(name: string): Promise<void> {
  fireEvent.pointerDown(byTestId('desktop.person'), { button: 0, pointerType: 'mouse' });
  fireEvent.click(await screen.findByRole('menuitem', { name }));
  await onBoard();
}

async function openTransfers(): Promise<void> {
  await openPlace('Barang');
  fireEvent.click(await screen.findByRole('button', { name: /^Kiriman/ }));
  await screen.findByTestId('inventory.desk.transfers.table');
}

/** The table row that names `text` (a store, a stage), opened beside the list. */
async function openRow(text: string): Promise<HTMLElement> {
  const table = byTestId('inventory.desk.transfers.table');
  const [cell] = await within(table).findAllByText(text, {}, { timeout: 5000 });
  fireEvent.click(cell!.closest('[role="row"]') as HTMLElement);
  return screen.findByTestId('inventory.desk.transfer');
}

describe('Kiriman on the PC', () => {
  it('is under Barang for owners, not for a technician', async () => {
    await renderApp(OWNER);
    await openTransfers();
    await openRow('Dari Toko Manokwari');

    await switchTo('Budi Santoso');
    await openPlace('Barang');
    expect(screen.queryByRole('button', { name: /^Kiriman/ })).toBeNull();
  });

  it('searches, filters by direction and resets in the shared table', async () => {
    await renderApp(OWNER);
    await openTransfers();
    const table = byTestId('inventory.desk.transfers.table');
    await within(table).findAllByText('Dari Toko Manokwari', {}, { timeout: 5000 });

    fireEvent.change(byTestId('inventory.desk.transfers.search'), {
      target: { value: 'manokwari' },
    });
    await waitFor(() =>
      expect(
        within(table)
          .getAllByRole('row')
          .slice(1)
          .every((row) => row.textContent?.includes('Manokwari')),
      ).toBe(true),
    );

    fireEvent.change(byTestId('inventory.desk.transfers.search'), { target: { value: '' } });
    fireEvent.click(byTestId('inventory.desk.transfers.filter.direction'));
    fireEvent.click(
      await screen.findByTestId('inventory.desk.transfers.filter.direction.option.out'),
    );
    fireEvent.keyDown(byTestId('inventory.desk.transfers.filter.direction.popover'), {
      key: 'Escape',
    });
    await waitFor(() => expect(within(table).queryByText('Dari Toko Manokwari')).toBeNull());

    fireEvent.click(byTestId('inventory.desk.transfers.table.filters.reset'));
    await within(table).findAllByText('Dari Toko Manokwari');
  });

  it('receives what another store sent, starting at what is still to come', async () => {
    await renderApp(OWNER);
    await openTransfers();
    await openRow('Dari Toko Manokwari');
    // Due yesterday and still on its way: the banner says it is late, once, and who to call; the
    // chip names the stage.
    await waitFor(() =>
      expect(byTestId('inventory.desk.transfer.lateHint').textContent).toContain(
        'Terlambat 1 hari',
      ),
    );
    expect(
      byTestId('inventory.desk.transfer.lateHint').textContent?.replaceAll('\u00a0', ' '),
    ).toContain('toko pengirim');
    expect(byTestId('inventory.desk.transfer.stage').textContent).toBe('Dalam perjalanan');
    fireEvent.click(byTestId('inventory.desk.transfer.receive'));
    await screen.findByTestId('inventory.desk.receiveTransfer');
    expect(byTestId('inventory.desk.receiveTransfer.submit')).toHaveProperty('disabled', false);
    fireEvent.click(byTestId('inventory.desk.receiveTransfer.submit'));

    await waitFor(() => expect(screen.queryByTestId('inventory.desk.receiveTransfer')).toBeNull());
    await waitFor(() =>
      expect(byTestId('inventory.desk.transfer.stage').textContent).toBe('Selesai'),
    );
    expect(screen.getByText('Barang masuk ke stok.')).toBeTruthy();
    expect(screen.queryByTestId('inventory.desk.transfer.receive')).toBeNull();
  });

  it('sends a scanned part to another store and opens it beside the list', async () => {
    await renderApp(OWNER);
    await openTransfers();
    fireEvent.keyDown(window, { key: 'F2' });
    await screen.findByTestId('inventory.desk.send');
    expect(byTestId('inventory.desk.send.submit')).toHaveProperty('disabled', true);
    expect(byTestId('inventory.desk.send.hint').textContent).toBe('Pilih toko tujuan\u00A0dulu.');
    fireEvent.click(await screen.findByRole('radio', { name: 'Toko Jayapura' }));
    const search = byTestId('inventory.desk.send.part.search');
    fireEvent.change(search, { target: { value: '6941059648208' } });
    fireEvent.keyDown(search, { key: 'Enter' });
    await screen.findByLabelText('Baterai Xiaomi Redmi 9/Note 9 Original');
    expect(byTestId('inventory.desk.send.hint').textContent).toBe(
      'Dikirim ke Toko Jayapura. Stok toko ini langsung berkurang.',
    );
    fireEvent.click(byTestId('inventory.desk.send.submit'));

    await waitFor(() => expect(screen.queryByTestId('inventory.desk.send')).toBeNull());
    await waitFor(() =>
      expect(byTestId('inventory.desk.transfer.title').textContent).toBe('Ke Toko Jayapura'),
    );
    expect(byTestId('inventory.desk.transfer.stage').textContent).toBe('Dalam perjalanan');
    expect(screen.getByText('Barang dikirim.')).toBeTruthy();
    // Nothing has arrived yet, so the sender may still take it back.
    fireEvent.pointerDown(byTestId('inventory.desk.transfer.more'), { button: 0 });
    expect(await screen.findByTestId('inventory.desk.transfer.cancel')).toBeTruthy();
  });

  it('asks once before sending more of a part than the stock here holds', async () => {
    await renderApp(OWNER);
    await openTransfers();
    fireEvent.keyDown(window, { key: 'F2' });
    await screen.findByTestId('inventory.desk.send');
    fireEvent.click(await screen.findByRole('radio', { name: 'Toko Jayapura' }));
    const search = byTestId('inventory.desk.send.part.search');
    fireEvent.change(search, { target: { value: '6941059648208' } });
    fireEvent.keyDown(search, { key: 'Enter' });
    const qty = await screen.findByLabelText('Baterai Xiaomi Redmi 9/Note 9 Original');
    fireEvent.change(qty, { target: { value: '500' } });
    fireEvent.click(byTestId('inventory.desk.send.submit'));
    expect(byTestId('inventory.desk.send.hint').textContent).toMatch(
      /^Stok Baterai .* di sini \d+\. Benar kirim 500\? Tekan lagi/,
    );
    // Another count is another question.
    fireEvent.change(qty, { target: { value: '400' } });
    expect(byTestId('inventory.desk.send.hint').textContent).not.toContain('Tekan lagi');
    fireEvent.click(byTestId('inventory.desk.send.submit'));
    expect(byTestId('inventory.desk.send.hint').textContent).toContain('Benar kirim 400?');
    fireEvent.click(byTestId('inventory.desk.send.submit'));
    // The second click of a double click does not answer.
    expect(byTestId('inventory.desk.send.hint').textContent).toContain('Benar kirim 400?');
    await new Promise((resolve) => setTimeout(resolve, 650));
    fireEvent.click(byTestId('inventory.desk.send.submit'));
    await waitFor(() => expect(screen.queryByTestId('inventory.desk.send')).toBeNull());
  });

  it('settles a short transfer, asking why once a part is written off', async () => {
    await renderApp(OWNER);
    await openTransfers();
    // The short one to Jayapura, which is late as well.
    await openRow('TR-K7Q-0002');
    fireEvent.click(byTestId('inventory.desk.transfer.settle'));
    const dialog = await screen.findByTestId('inventory.desk.settle');
    expect(within(dialog).getByText('1 belum sampai')).toBeTruthy();

    const back = within(dialog).getByLabelText('Kembali ke stok');
    const lost = within(dialog).getByLabelText('Hilang');
    fireEvent.change(back, { target: { value: '0' } });
    fireEvent.change(lost, { target: { value: '1' } });
    expect(byTestId('inventory.desk.settle.hint').textContent).toBe('Tulis alasan dulu.');
    expect(byTestId('inventory.desk.settle.submit')).toHaveProperty('disabled', true);
    fireEvent.change(byTestId('inventory.desk.settle.reason'), {
      target: { value: 'Jatuh di jalan.' },
    });
    fireEvent.click(byTestId('inventory.desk.settle.submit'));

    await waitFor(() => expect(screen.queryByTestId('inventory.desk.settle')).toBeNull());
    await waitFor(() =>
      expect(byTestId('inventory.desk.transfer.stage').textContent).toBe('Selesai'),
    );
    expect(screen.getByText('Kiriman diselesaikan.')).toBeTruthy();
  });
});
