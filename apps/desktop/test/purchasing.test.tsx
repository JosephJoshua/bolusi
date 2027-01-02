// Belanja on the PC over the demo orders: who sees it, placing an order with a scanned part, a
// delivery that lands on the shelf, sending an order to a supplier without WhatsApp, and adding a
// supplier. The rules are the module's; these check the PC asks for and shows the right things.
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
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
  // Only this file's own spies: the setup's layout stubs stay.
  windowOpen?.mockRestore();
  windowOpen = undefined;
});

let windowOpen: ReturnType<typeof spyOnOpen> | undefined;
function spyOnOpen() {
  return vi.spyOn(window, 'open').mockImplementation(() => null);
}

const byTestId = (id: string): HTMLElement => screen.getByTestId(id);
const OWNER = 'Andi Pratama';

async function renderApp(as?: string): Promise<void> {
  render(
    <TooltipProvider>
      <App />
    </TooltipProvider>,
  );
  await onBoard();
  if (as !== undefined) await switchTo(as);
}

async function switchTo(name: string): Promise<void> {
  fireEvent.pointerDown(byTestId('desktop.person'), { button: 0, pointerType: 'mouse' });
  fireEvent.click(await screen.findByRole('menuitem', { name }));
  await onBoard();
}

async function openBuying(): Promise<void> {
  await openPlace('Barang');
  fireEvent.click(await screen.findByRole('button', { name: 'Belanja' }));
  await screen.findByTestId('purchasing.desk.table');
}

/** The table row that names `text` (a supplier, a stage). */
async function rowWith(text: string): Promise<HTMLElement> {
  const table = byTestId('purchasing.desk.table');
  // The demo seeds its orders as it starts, through the same commands a person runs.
  const [cell] = await within(table).findAllByText(text, {}, { timeout: 5000 });
  return cell!.closest('[role="row"]') as HTMLElement;
}

/** A new order to `supplier` for one Redmi 9 battery, picked by its scanned barcode, placed. */
async function placeOrder(supplier: string, qty: string): Promise<void> {
  fireEvent.keyDown(window, { key: 'F2' });
  await screen.findByTestId('purchasing.desk.form');
  expect(byTestId('purchasing.desk.form.submit')).toHaveProperty('disabled', true);
  expect(byTestId('purchasing.desk.form.hint').textContent).toBe(
    'Pilih supplier dan barang\u00A0dulu.',
  );
  fireEvent.click(await screen.findByTestId('purchasing.desk.form.supplier.open'));
  fireEvent.click(
    within(await screen.findByRole('listbox')).getByRole('button', { name: new RegExp(supplier) }),
  );
  // A USB scanner types the barcode and presses Enter: that adds the part it names.
  const search = byTestId('purchasing.desk.form.part.search');
  fireEvent.change(search, { target: { value: '6941059648208' } });
  fireEvent.keyDown(search, { key: 'Enter' });
  const qtyField = await screen.findByLabelText('Baterai Xiaomi Redmi 9/Note 9 Original');
  fireEvent.change(qtyField, { target: { value: qty } });
  fireEvent.click(byTestId('purchasing.desk.form.submit'));
  await waitFor(() => expect(screen.queryByTestId('purchasing.desk.form')).toBeNull());
}

describe('Belanja on the PC', () => {
  it('is in the sidebar for owners, not for a technician', async () => {
    await renderApp(OWNER);
    await openBuying();
    expect(await rowWith('Diterima sebagian')).toBeTruthy();

    await switchTo('Budi Santoso');
    await openPlace('Barang');
    expect(screen.queryByRole('button', { name: 'Belanja' })).toBeNull();
  });

  it('places an order with a scanned part and opens it beside the list', async () => {
    await renderApp(OWNER);
    await openBuying();
    await placeOrder('Mitra Ponsel', '5');

    const pane = await screen.findByTestId('purchasing.desk.order');
    await waitFor(() =>
      expect(byTestId('purchasing.desk.order.title').textContent).toBe('Mitra Ponsel Jayapura'),
    );
    expect(byTestId('purchasing.desk.order.stage').textContent).toBe('Dipesan');
    expect(byTestId('toast').textContent).toContain(
      'Pesanan dibuat. Kirim ke supplier lewat WhatsApp.',
    );
    expect(within(pane).getByText('5 pcs')).toBeTruthy();
  });

  it('receives what came: the order moves on to Selesai', async () => {
    await renderApp(OWNER);
    await openBuying();
    fireEvent.click(await rowWith('Diterima sebagian'));
    await screen.findByTestId('purchasing.desk.order.receive');
    fireEvent.click(byTestId('purchasing.desk.order.receive'));
    await screen.findByTestId('purchasing.desk.receive');
    // It starts at what is still to come on each line, so a full delivery is one click.
    fireEvent.click(byTestId('purchasing.desk.receive.submit'));
    await waitFor(() => expect(screen.queryByTestId('purchasing.desk.receive')).toBeNull());
    await waitFor(() =>
      expect(byTestId('purchasing.desk.order.stage').textContent).toBe('Diterima'),
    );
    expect(screen.getByText('Barang masuk ke stok.')).toBeTruthy();
    expect(byTestId('purchasing.desk.order.receipts').textContent).toContain('Andi Pratama');

    // Done orders move to Selesai.
    const done = byTestId('purchasing.desk.orderFilter.done');
    fireEvent.mouseDown(done, { button: 0 });
    fireEvent.click(done);
    expect(await rowWith('Diterima')).toBeTruthy();
  });

  it('copies the order for a supplier with no WhatsApp number', async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const open = (windowOpen = spyOnOpen());
    await renderApp(OWNER);
    await openBuying();
    await placeOrder('Toko Abadi', '2');
    await screen.findByTestId('purchasing.desk.order.send');
    fireEvent.click(byTestId('purchasing.desk.order.send'));
    expect(await screen.findByText('Pesan disalin. Tempel di chat supplier.')).toBeTruthy();
    expect(open).not.toHaveBeenCalled();
    const message = writeText.mock.calls[0]?.[0] ?? '';
    expect(message).toContain('Halo Toko Abadi');
    expect(message).toContain('Baterai Xiaomi Redmi 9/Note 9 Original: 2 pcs');
  });

  it('opens WhatsApp on the supplier’s number', async () => {
    const open = (windowOpen = spyOnOpen());
    await renderApp(OWNER);
    await openBuying();
    await placeOrder('Mitra Ponsel', '1');
    fireEvent.click(await screen.findByTestId('purchasing.desk.order.send'));
    expect(open).toHaveBeenCalledTimes(1);
    expect(String(open.mock.calls[0]?.[0])).toMatch(/^https:\/\/wa\.me\/62821/);
  });

  it('adds a supplier from the order form and picks it', async () => {
    await renderApp(OWNER);
    await openBuying();
    fireEvent.keyDown(window, { key: 'F2' });
    await screen.findByTestId('purchasing.desk.form');
    // Numbers read as the counter writes them, whatever was typed.
    fireEvent.click(await screen.findByTestId('purchasing.desk.form.supplier.open'));
    expect(await screen.findByRole('option', { name: /0821-9988-1122/ })).toBeTruthy();
    fireEvent.keyDown(byTestId('purchasing.desk.form.supplier.search'), { key: 'Escape' });
    fireEvent.click(byTestId('purchasing.desk.form.addSupplier'));
    await screen.findByTestId('purchasing.desk.supplierForm');
    expect(byTestId('purchasing.desk.supplierForm.submit')).toHaveProperty('disabled', true);
    fireEvent.change(byTestId('purchasing.desk.supplierForm.name'), {
      target: { value: 'CV Sinar Sorong' },
    });
    fireEvent.click(byTestId('purchasing.desk.supplierForm.submit'));
    await waitFor(() => expect(screen.queryByTestId('purchasing.desk.supplierForm')).toBeNull());
    // The field names the new supplier, and opens the list again to pick another.
    await waitFor(() =>
      expect(byTestId('purchasing.desk.form.supplier.picked').textContent).toContain(
        'CV Sinar Sorong',
      ),
    );
    fireEvent.click(byTestId('purchasing.desk.form.supplier.picked'));
    const picked = await screen.findByRole('option', { name: /CV Sinar Sorong/ });
    expect(picked.getAttribute('aria-selected')).toBe('true');
  });

  it('adds a part that is not on the list yet, from the order itself', async () => {
    await renderApp(OWNER);
    await openBuying();
    fireEvent.keyDown(window, { key: 'F2' });
    await screen.findByTestId('purchasing.desk.form');
    fireEvent.change(byTestId('purchasing.desk.form.part.search'), {
      target: { value: 'Flexible volume Oppo A78' },
    });
    fireEvent.click(await screen.findByTestId('purchasing.desk.form.part.addNew'));
    await screen.findByTestId('inventory.desk.form');
    // The typed words become the name, and the form saves one item and goes back.
    expect((byTestId('inventory.desk.form.name') as HTMLInputElement).value).toBe(
      'Flexible volume Oppo A78',
    );
    expect(screen.queryByTestId('inventory.desk.form.another')).toBeNull();
    fireEvent.click(byTestId('inventory.desk.form.submit'));
    await waitFor(() => expect(screen.queryByTestId('inventory.desk.form')).toBeNull());
    expect(await screen.findByLabelText('Flexible volume Oppo A78')).toBeTruthy();
  });

  it('shows a part’s supplier warranty on its Stok page', async () => {
    await renderApp(OWNER);
    fireEvent.click(await screen.findByTestId('nav.parts'));
    await screen.findByTestId('inventory.desk.table');
    fireEvent.change(byTestId('inventory.desk.search'), { target: { value: '6941059648208' } });
    fireEvent.submit(byTestId('inventory.desk.search').closest('form')!);
    expect(
      (await screen.findByTestId('inventory.desk.part.supplierWarranty')).textContent,
    ).toContain('Garansi supplier');
  });

  async function openSupplier(id: string): Promise<HTMLElement> {
    const suppliers = await screen.findByTestId('purchasing.desk.views.suppliers');
    fireEvent.mouseDown(suppliers, { button: 0 });
    fireEvent.click(suppliers);
    fireEvent.click(await screen.findByTestId(`purchasing.desk.suppliers.row.${id}`));
    return screen.findByTestId('purchasing.desk.supplier');
  }

  it('asks before paying Titip jual more than is owed, lists the payment and cancels it', async () => {
    await renderApp(OWNER);
    await openBuying();
    await openSupplier('sup-4');
    const owed = await screen.findByTestId('purchasing.desk.supplier.consignment.owed');
    expect(owed.textContent).toMatch(/Rp\s156\.000/);
    fireEvent.click(byTestId('purchasing.desk.supplier.consignment.pay'));
    fireEvent.change(await screen.findByTestId('purchasing.desk.consignmentPay.amount'), {
      target: { value: '1560000' },
    });
    fireEvent.click(
      await within(byTestId('purchasing.desk.consignmentPay.source')).findByText(
        'Uang pribadi pemilik',
      ),
    );
    fireEvent.click(byTestId('purchasing.desk.consignmentPay.submit'));
    const ask = await screen.findByTestId('purchasing.desk.consignmentPay.askAbove');
    expect(ask.textContent).toMatch(/Rp\s156\.000.*Rp\s1\.404\.000/);
    // Going back keeps what was typed and pays nothing.
    fireEvent.click(within(ask).getByRole('button', { name: 'Ubah jumlah' }));
    expect(
      ((await screen.findByTestId('purchasing.desk.consignmentPay.amount')) as HTMLInputElement)
        .value,
    ).toBe('1.560.000');
    fireEvent.click(byTestId('purchasing.desk.consignmentPay.submit'));
    fireEvent.click(
      within(await screen.findByTestId('purchasing.desk.consignmentPay.askAbove')).getByRole(
        'button',
        { name: /^Bayar Rp\s1\.560\.000$/ },
      ),
    );
    const payments = await screen.findByTestId('purchasing.desk.supplier.consignment.payments');
    fireEvent.click(
      within(payments).getByRole('button', { name: /Batalkan pembayaran Rp\s1\.560\.000/ }),
    );
    expect((await screen.findByTestId('purchasing.desk.voidPayment')).textContent).toContain(
      'Titip jual kembali belum dibayar',
    );
    fireEvent.change(byTestId('purchasing.desk.voidPayment.reason'), {
      target: { value: 'Salah ketik' },
    });
    fireEvent.click(byTestId('purchasing.desk.voidPayment.submit'));
    expect(await screen.findByText('Dibatalkan: Salah ketik')).toBeTruthy();
    expect(byTestId('purchasing.desk.supplier.consignment.owed').textContent).toMatch(
      /Rp\s156\.000/,
    );
  });

  it('lists Titip jual still to pay above the bills, and archiving that supplier says so', async () => {
    await renderApp(OWNER);
    await openBuying();
    const tab = byTestId('purchasing.desk.views.bills');
    fireEvent.mouseDown(tab, { button: 0 });
    fireEvent.click(tab);
    const line = await screen.findByTestId('purchasing.desk.titip.sup-4');
    expect(line.textContent).toMatch(/Titip jual Cahaya Cell Sorong.*Rp\s156\.000/);
    fireEvent.click(line);
    fireEvent.click(await screen.findByTestId('purchasing.desk.supplier.edit'));
    fireEvent.click(await screen.findByTestId('purchasing.desk.supplierForm.archive'));
    const confirm = await screen.findByTestId('purchasing.desk.supplierForm.archiveConfirm');
    await waitFor(() =>
      expect(confirm.textContent).toMatch(/Titip jual Rp\s156\.000 belum dibayar\./),
    );
    expect(confirm.textContent).toMatch(/\d+ barang titip jual masih di toko ini\./);
  });

  it('lists money received back from a supplier on their page', async () => {
    await renderApp(OWNER);
    await openBuying();
    await openSupplier('sup-6');
    expect(screen.queryByTestId('purchasing.desk.supplier.refunds')).toBeNull();
    fireEvent.click(await screen.findByTestId('purchasing.desk.supplier.refund'));
    fireEvent.click(await screen.findByTestId('purchasing.desk.refund.submit'));
    const refunds = await screen.findByTestId('purchasing.desk.supplier.refunds');
    expect(refunds.textContent).toMatch(/Rp\s250\.000/);
    expect(within(refunds).queryByRole('button')).toBeNull();
  });

  it('asks before archiving a supplier', async () => {
    await renderApp(OWNER);
    await openBuying();
    const suppliers = await screen.findByTestId('purchasing.desk.views.suppliers');
    fireEvent.mouseDown(suppliers, { button: 0 });
    fireEvent.click(suppliers);
    fireEvent.click(await screen.findByTestId('purchasing.desk.suppliers.row.sup-2'));
    // The supplier's page opens first; its details are one press further.
    fireEvent.click(await screen.findByTestId('purchasing.desk.supplier.edit'));
    fireEvent.click(await screen.findByTestId('purchasing.desk.supplierForm.archive'));
    const confirm = await screen.findByTestId('purchasing.desk.supplierForm.archiveConfirm');
    // It names the supplier and what archiving keeps.
    expect(within(confirm).getByText('Arsipkan Mitra Ponsel Jayapura?')).toBeTruthy();
    expect(within(confirm).getByText(/Riwayat pesanan tetap\sada\./)).toBeTruthy();

    // Kept: nothing is archived and the supplier is still open to change.
    fireEvent.click(within(confirm).getByRole('button', { name: 'Kembali' }));
    await waitFor(() =>
      expect(screen.queryByTestId('purchasing.desk.supplierForm.archiveConfirm')).toBeNull(),
    );
    expect(byTestId('purchasing.desk.supplierForm')).toBeTruthy();

    fireEvent.click(byTestId('purchasing.desk.supplierForm.archive'));
    const again = await screen.findByTestId('purchasing.desk.supplierForm.archiveConfirm');
    fireEvent.click(within(again).getByRole('button', { name: 'Arsipkan' }));
    await waitFor(() => expect(screen.queryByTestId('purchasing.desk.supplierForm')).toBeNull());
    await waitFor(() =>
      expect(screen.queryByTestId('purchasing.desk.suppliers.row.sup-2')).toBeNull(),
    );
    // Said as an archive, not as a save.
    expect(await screen.findByText('Supplier diarsipkan.')).toBeTruthy();
  });
});

describe('Perlu dipesan on the PC', () => {
  it('a line is changed or left out before the drafts are made', async () => {
    await renderApp(OWNER);
    await openBuying();
    fireEvent.click(await screen.findByTestId('purchasing.desk.restock'));
    const dialog = await screen.findByRole('dialog');
    const lines = await within(dialog).findAllByTestId(/\.group\.[^.]+\.line\.[^.]+$/);
    const line = lines[0]!;
    const count = within(line).getByRole<HTMLInputElement>('textbox');
    fireEvent.change(count, { target: { value: '7' } });
    expect(count.value).toBe('7');
    fireEvent.click(within(line).getByRole('button', { name: /^Keluarkan/ }));
    expect(line.textContent).toContain('Tidak ikut dibuat');
    fireEvent.click(within(line).getByRole('button', { name: /^Masukkan lagi/ }));
    expect(within(line).getByRole<HTMLInputElement>('textbox').value).toBe('7');
  });
});
