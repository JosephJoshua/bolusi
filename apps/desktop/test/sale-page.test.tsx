// Jual and Riwayat penjualan on the PC over the demo store: what one sale leaves behind for the
// next, what a payment follows, and a scanner's code reaching the cart wherever the cursor stands.
import { initI18n } from '@bolusi/i18n';
import enApprovalsCatalog from '@bolusi/modules/approvals/i18n/en.json';
import idApprovalsCatalog from '@bolusi/modules/approvals/i18n/id.json';
import { registerApprovalsCatalog } from '@bolusi/modules/approvals/desktop';
import { registerInventoryCatalog } from '@bolusi/modules/inventory/desktop';
import enInventoryCatalog from '@bolusi/modules/inventory/i18n/en.json';
import idInventoryCatalog from '@bolusi/modules/inventory/i18n/id.json';
import { registerMoneyCatalog } from '@bolusi/modules/money/desktop';
import enMoneyCatalog from '@bolusi/modules/money/i18n/en.json';
import idMoneyCatalog from '@bolusi/modules/money/i18n/id.json';
import { registerRepairCatalog } from '@bolusi/modules/repair/desktop';
import enRepairCatalog from '@bolusi/modules/repair/i18n/en.json';
import idRepairCatalog from '@bolusi/modules/repair/i18n/id.json';
import { registerSalesCatalog } from '@bolusi/modules/sales/desktop';
import enSalesCatalog from '@bolusi/modules/sales/i18n/en.json';
import idSalesCatalog from '@bolusi/modules/sales/i18n/id.json';
import { TooltipProvider } from '@bolusi/ui-web';
import {
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '../src/renderer/App.js';
import { navButton, onBoard, openPlace } from './desk.js';
import { fakePrinters, setBridge } from './fake-printers.js';

const SELL = 'sales.desk.sell';
const CART = `${SELL}.cart`;
const SALE = 'sales.desk.history.sale';
/** The Redmi battery's barcode, and another item of the demo's. */
const BATTERY = '6941059648208';

beforeEach(() => {
  window.localStorage.clear();
  initI18n({ locale: 'id' });
  registerRepairCatalog({ id: idRepairCatalog, en: enRepairCatalog });
  registerMoneyCatalog({ id: idMoneyCatalog, en: enMoneyCatalog });
  registerInventoryCatalog({ id: idInventoryCatalog, en: enInventoryCatalog });
  registerSalesCatalog({ id: idSalesCatalog, en: enSalesCatalog });
  registerApprovalsCatalog({ id: idApprovalsCatalog, en: enApprovalsCatalog });
});
afterEach(() => {
  cleanup();
  delete (window as { bolusi?: unknown }).bolusi;
});

const at = (id: string): HTMLElement => screen.getByTestId(id);
const press = (id: string): void => void fireEvent.click(at(id));
const type = (id: string, value: string): void =>
  void fireEvent.change(at(id), { target: { value } });
const text = (id: string): string => at(id).textContent!.replace(/\s/g, '');
const pressSoon = async (id: string): Promise<void> =>
  void fireEvent.click(await screen.findByTestId(id));
const lines = (): HTMLElement[] =>
  screen.queryAllByTestId(/^sales\.desk\.sell\.cart\.line\.[^.]+$/);

/** Jual as Siti, a Kasir, or as the person named. */
async function openJual(as?: string): Promise<void> {
  render(
    <TooltipProvider>
      <App />
    </TooltipProvider>,
  );
  await onBoard();
  if (as !== undefined) await switchTo(as);
  fireEvent.click(navButton('Jual'));
  await screen.findByTestId(`${SELL}.table`);
}

async function switchTo(name: string): Promise<void> {
  fireEvent.pointerDown(at('desktop.person'), { button: 0, pointerType: 'mouse' });
  fireEvent.click(await screen.findByRole('menuitem', { name }));
  await onBoard();
}

/** Puts the item named in the cart from the list, with the mouse. */
async function add(name: RegExp): Promise<void> {
  const button = await screen.findByRole('button', {
    name: (label) => /^Tambah/.test(label) && name.test(label),
  });
  fireEvent.click(button, { detail: 1 });
}
const OPPO = /Baterai Oppo A57 Original/i;
const CHARGER = /Charger Robot 10W/i;

async function pickCustomer(name: string): Promise<void> {
  press(`${CART}.customer`);
  fireEvent.click(await screen.findByText(name));
  await waitFor(() => expect(at(`${CART}.customer`).textContent).toContain(name));
}

let clock = 1_000;
/** A key going down `after` ms from the last one, by the event's own clock; false when it is taken. */
function keyDown(target: Element, key: string, after: number): boolean {
  const event = createEvent.keyDown(target, { key });
  Object.defineProperty(event, 'timeStamp', { value: (clock += after) });
  return fireEvent(target, event);
}

/** The keys as a scanner presses them: into whatever has the cursor, then Enter. It may stall. */
function scan(code: string, stallAt = -1): void {
  const target = document.activeElement ?? document.body;
  clock += 1_000;
  for (const [at, key] of [...code].entries()) {
    if (!keyDown(target, key, at === stallAt ? 200 : 8)) continue;
    if (target instanceof HTMLInputElement) {
      fireEvent.change(target, { target: { value: target.value + key } });
    }
  }
  const pressed = keyDown(target, 'Enter', 8);
  if (pressed && target instanceof HTMLButtonElement) fireEvent.click(target);
}

async function payCash(): Promise<void> {
  fireEvent.click(
    within(await screen.findByTestId(`${CART}.pay.line0.methods`)).getByRole('radio', {
      name: 'Tunai',
    }),
  );
}

async function sellForCash(): Promise<void> {
  await payCash();
  await waitFor(() => expect(at(`${CART}.save`)).toHaveProperty('disabled', false));
  press(`${CART}.save`);
  await screen.findByTestId(`${CART}.done`);
}

describe('a payment of a sale waiting to be cancelled', () => {
  it('is said on the sale, where whoever asked takes it back', async () => {
    await openJual();
    await add(CHARGER);
    await sellForCash();
    fireEvent.click(navButton('Kas'));
    const history = await screen.findByTestId('money.desk.kas.tabs.history');
    fireEvent.mouseDown(history, { button: 0 });
    fireEvent.click(history);
    const records = await screen.findByTestId('money.desk.history.table');
    // The newest record is the payment just taken.
    await waitFor(() => expect(within(records).getAllByRole('row').length).toBeGreaterThan(1));
    fireEvent.click(within(records).getAllByRole('row')[1]!);
    fireEvent.click(await within(records).findByLabelText(/^Batalkan pembayaran/));
    fireEvent.change(await screen.findByTestId('money.desk.void.reason'), {
      target: { value: 'Salah metode' },
    });
    press('money.desk.void.submit');
    await waitFor(() => expect(screen.queryByTestId('money.desk.void')).toBeNull());

    await openPlace('Jual');
    fireEvent.click(navButton('Riwayat penjualan'));
    const table = await screen.findByTestId('sales.desk.history.table');
    fireEvent.click(await within(table).findByText(/Charger Robot/));
    const asked = `${SALE}.paymentCancel.0`;
    expect((await screen.findByTestId(asked)).textContent).toMatch(
      /Pembatalan pembayaran Tunai Rp\s[\d.]+ menunggu persetujuan\./,
    );
    press(`${asked}.withdraw`);
    const confirm = await screen.findByTestId(`${SALE}.paymentCancel.withdrawConfirm`);
    fireEvent.click(within(confirm).getByRole('button', { name: 'Batalkan permintaan' }));
    await waitFor(() => expect(screen.queryByTestId(asked)).toBeNull());
  });
});

describe('Jual: one cart leaves nothing for the next', () => {
  it('taking the last item off drops its discount, its open box and the payment, not the buyer', async () => {
    await openJual('Andi Pratama');
    await pickCustomer('Benny Kambu');
    await add(CHARGER);
    await pressSoon(`${CART}.discount.open`);
    type(`${CART}.discount.amount`, '20000');
    type(`${CART}.discount.reason`, 'Teman');
    await waitFor(() => expect(text(`${CART}.total`)).toContain('310.000'));
    fireEvent.click(screen.getByRole('button', { name: /^Hapus Charger/ }));
    await waitFor(() => expect(lines()).toHaveLength(0));
    await add(OPPO);
    await waitFor(() => expect(lines()).toHaveLength(1));
    // The next goods are offered a discount, and hold none.
    await screen.findByTestId(`${CART}.discount.open`);
    expect(screen.queryByTestId(`${CART}.discount.amount`)).toBeNull();
    expect(at(`${CART}.customer`).textContent).toContain('Benny Kambu');
  });

  it('the first item after a sale starts the next cart; a second press on save does not', async () => {
    await openJual();
    await add(OPPO);
    // A discount box opened and left empty is not open for the next customer.
    await pressSoon(`${CART}.discount.open`);
    await sellForCash();
    // Where the save was: held a moment, so the change stays to be read.
    expect(at(`${CART}.new`)).toHaveProperty('disabled', true);
    await add(CHARGER);
    await waitFor(() => expect(lines()).toHaveLength(1));
    expect(screen.queryByTestId(`${CART}.done`)).toBeNull();
    expect(screen.queryByTestId(`${CART}.discount.amount`)).toBeNull();
    await sellForCash();
    await waitFor(() => expect(at(`${CART}.new`)).toHaveProperty('disabled', false), {
      timeout: 3_000,
    });
    press(`${CART}.new`);
    await waitFor(() => expect(document.activeElement).toBe(at(`${SELL}.search`)));
  });
});

describe('Jual: a discount waiting for its answer', () => {
  it('locks the cart, says why it takes nothing more, and waits through a hold', async () => {
    await openJual();
    await add(CHARGER);
    await pressSoon(`${CART}.discount.open`);
    type(`${CART}.discount.amount`, '20000');
    type(`${CART}.discount.reason`, 'Teman');
    await waitFor(() => expect(at(`${CART}.save`).textContent).toContain('Minta persetujuan'));
    press(`${CART}.save`);
    await screen.findByTestId(`${CART}.locked`);

    await add(OPPO);
    const why = 'Keranjang tidak bisa diubah saat menunggu persetujuan diskon.';
    expect(at(`${CART}.locked`).textContent).toBe(why);
    expect(await screen.findByText('Tunggu persetujuan diskon.')).toBeTruthy();
    scan(BATTERY);
    await waitFor(() => expect(at(`${SELL}.search`)).toHaveProperty('value', ''));
    expect(screen.queryByText(/masuk keranjang/)).toBeNull();
    expect(lines()).toHaveLength(1);

    press(`${CART}.hold`);
    await waitFor(() => expect(lines()).toHaveLength(0));
    await add(OPPO);
    await sellForCash();
    press(`${SELL}.heldOpen`);
    fireEvent.click(await screen.findByTestId(/^sales\.desk\.sell\.held\.held-/));
    // The same cart, its request still waiting.
    await screen.findByTestId(`${CART}.locked`);
    expect(text(`${CART}.discountPending`)).toContain('20.000');
  });
});

describe('Jual: paying', () => {
  it('takes the note of an added item away with a dialog, and with the sale saved', async () => {
    await openJual();
    scan(BATTERY);
    await screen.findByText(/masuk keranjang/);
    press(`${CART}.customer`);
    await waitFor(() => expect(screen.queryByText(/masuk keranjang/)).toBeNull());
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId(`${SELL}.customers`)).toBeNull());
    scan(BATTERY);
    await screen.findByText(/masuk keranjang/);
    await sellForCash();
    await waitFor(() => expect(screen.queryByText(/masuk keranjang/)).toBeNull());
  });

  it('saves a sale left wholly on bon, with no payment beside it', async () => {
    await openJual();
    await add(OPPO);
    await pickCustomer('Benny Kambu');
    fireEvent.click(await screen.findByTestId(`${CART}.bon.toggle`));
    await waitFor(() => expect(at(`${CART}.bon.amount`)).toHaveProperty('value', '320.000'));
    // Nothing is paid now, so only what goes on bon is said, once.
    expect(at(CART).textContent!.match(/Jadi bon Rp/g)).toHaveLength(1);
    expect(at(CART).textContent).not.toContain('Dibayar sekarang');
    expect(at(`${CART}.save`)).toHaveProperty('disabled', false);
    press(`${CART}.save`);
    const done = await screen.findByTestId(`${CART}.done`);
    expect(within(done).getByTestId(`${CART}.bon`).textContent).toContain('Benny Kambu');
  });

  it('cash typed before the rest goes on bon is kept, and only the rest is owed', async () => {
    await openJual();
    await add(OPPO);
    await pickCustomer('Benny Kambu');
    await payCash();
    type(`${CART}.pay.line0.amount`, '50000');
    await pressSoon(`${CART}.bon.toggle`);
    await waitFor(() => expect(at(`${CART}.bon.amount`)).toHaveProperty('value', '270.000'));
    expect(at(`${CART}.pay.line0.amount`)).toHaveProperty('value', '50.000');
    press(`${CART}.save`);
    const done = await screen.findByTestId(`${CART}.done`);
    expect(within(done).getByTestId(`${CART}.bon`).textContent!.replace(/\s/g, '')).toContain(
      '270.000',
    );
  });

  it('goods scanned while the sale is being saved are refused aloud, never dropped', async () => {
    await openJual();
    await add(OPPO);
    await payCash();
    await waitFor(() => expect(at(`${CART}.save`)).toHaveProperty('disabled', false));
    press(`${CART}.save`);
    scan(BATTERY);
    await waitFor(() =>
      expect(screen.getAllByText(/Penjualan sedang disimpan/).length).toBeGreaterThan(0),
    );
    await screen.findByTestId(`${CART}.done`);
    expect(screen.queryByText(/masuk keranjang/)).toBeNull();
  });

  it('a payment follows the cart until its amount is typed', async () => {
    await openJual();
    await add(CHARGER);
    await payCash();
    const amount = `${CART}.pay.line0.amount`;
    const one = (at(amount) as HTMLInputElement).value;
    type(`${CART}.pay.line0.tendered`, '1000000');
    await add(CHARGER);
    await waitFor(() => expect(at(amount)).toHaveProperty('value', text(`${CART}.total`).slice(7)));
    expect((at(amount) as HTMLInputElement).value).not.toBe(one);
    // The change is on the new total, and the sale can be saved.
    expect(text(`${CART}.pay.line0.change`)).toContain('300.000');
    expect(at(`${CART}.save`)).toHaveProperty('disabled', false);
    type(amount, '50000');
    await add(CHARGER);
    await waitFor(() => expect(text(`${CART}.total`)).toContain('1.050.000'));
    expect(at(amount)).toHaveProperty('value', '50.000');
  });

  it('a held cart warns once its goods were sold to someone else', async () => {
    await openJual();
    scan(BATTERY);
    await waitFor(() => expect(lines()).toHaveLength(1));
    const [line] = lines();
    const id = line!.dataset['testid']!;
    press(`${CART}.hold`);
    await waitFor(() => expect(lines()).toHaveLength(0));
    scan(BATTERY);
    await waitFor(() => expect(lines()).toHaveLength(1));
    type(`${id}.qty`, '99');
    await sellForCash();
    press(`${SELL}.heldOpen`);
    fireEvent.click(await screen.findByTestId(/^sales\.desk\.sell\.held\.held-/));
    expect((await screen.findByTestId(`${id}.hint`)).textContent).toMatch(/stok/i);
  });
});

describe('Jual: a receipt with no printer picked yet', () => {
  it('picks one over the finished sale and prints from it', async () => {
    const printers = fakePrinters({ installed: ['EPSON LX-310', 'Xprinter XP-Q80A'] });
    printers.printReceipt.mockResolvedValueOnce({ ok: false, problem: 'noPrinter' });
    setBridge(printers);
    await openJual();
    await add(OPPO);
    await sellForCash();
    await waitFor(() => expect(at(`${CART}.print`)).toHaveProperty('disabled', false));
    press(`${CART}.print`);
    await pressSoon(`${CART}.openSettings`);
    const dialog = await screen.findByTestId('desktop.printers');
    // Only the printer a receipt needs, never the one for the slips beside it.
    expect(within(dialog).queryByTestId('repair.desk.printing')).toBeNull();
    fireEvent.click(await within(dialog).findByText('Xprinter XP-Q80A'));
    press('desktop.printers.close');
    await waitFor(() => expect(screen.queryByTestId('desktop.printers')).toBeNull());
    press(`${CART}.print`);
    await waitFor(() => expect(printers.printReceipt).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByTestId(`${CART}.receiptProblem`)).toBeNull());
  });
});

describe('Jual: a struk that waits for paper', () => {
  it('is still printing when its sale is opened again, so no second one goes out', async () => {
    const printers = fakePrinters({ installed: ['Xprinter XP-Q80A'] });
    let out: (result: { ok: true }) => void = () => undefined;
    printers.printReceipt.mockReturnValueOnce(
      new Promise((resolve) => {
        out = resolve;
      }),
    );
    setBridge(printers);
    await openJual();
    await add(OPPO);
    await sellForCash();
    await waitFor(() => expect(at(`${CART}.print`)).toHaveProperty('disabled', false));
    press(`${CART}.print`);
    await waitFor(() => expect(printers.printReceipt).toHaveBeenCalledTimes(1));

    fireEvent.click(navButton('Riwayat penjualan'));
    fireEvent.click(
      await screen.findByRole(
        'row',
        { name: (label) => /Oppo A57/.test(label) },
        { timeout: 3_000 },
      ),
    );
    const again = await screen.findByTestId('sales.desk.history.sale.print');
    expect(again).toHaveProperty('disabled', true);
    out({ ok: true });
    await waitFor(() => expect(again).toHaveProperty('disabled', false));
    expect(again.textContent).toContain('Cetak ulang');
  });
});

describe('Jual: a USB scanner', () => {
  it('opens the sale of a struk scanned, and the cart is there on the way back', async () => {
    await openJual();
    scan(BATTERY);
    await waitFor(() => expect(lines()).toHaveLength(1));
    scan('J-DEMO-B1');
    // The pane opens before its sale is read.
    await waitFor(() =>
      expect(screen.getByTestId('sales.desk.history.sale').textContent).toContain('J-DEMO-B1'),
    );
    fireEvent.click(await screen.findByRole('button', { name: /^Kembali/ }));
    await waitFor(() => expect(lines()).toHaveLength(1));
    // A number no sale here has stays in the search.
    scan('J-DEMO-999');
    await waitFor(() => expect(at(`${SELL}.search`)).toHaveProperty('value', 'J-DEMO-999'));
  });

  it('adds its item with the cursor on a button, in a field, or nowhere', async () => {
    await openJual();
    const button = await screen.findByRole('button', { name: /^Tambah.*Charger Robot 10W/ });
    button.focus();
    scan(BATTERY);
    await waitFor(() => expect(lines()).toHaveLength(1));
    // The button it stood on was not pressed.
    expect(lines()[0]!.textContent).toContain('Redmi');
    const id = lines()[0]!.dataset['testid']!;

    // In the quantity: it is not filled with the code, and the item counts one more.
    at(`${id}.qty`).focus();
    scan(BATTERY);
    await waitFor(() => expect(at(`${id}.qty`)).toHaveProperty('value', '2'));

    (document.activeElement as HTMLElement).blur();
    scan(BATTERY);
    await waitFor(() => expect(at(`${id}.qty`)).toHaveProperty('value', '3'));
    await waitFor(() => expect(document.activeElement).toBe(at(`${SELL}.search`)));

    // Right after a sale, the next customer's first item.
    await sellForCash();
    scan(BATTERY);
    await waitFor(() => expect(lines()).toHaveLength(1));
    expect(at(`${id}.qty`)).toHaveProperty('value', '1');
  });

  it('a payment amount a code was typed into still follows the cart', async () => {
    await openJual();
    await add(CHARGER);
    await payCash();
    at(`${CART}.pay.line0.amount`).focus();
    scan(BATTERY);
    await waitFor(() => expect(lines()).toHaveLength(2));
    await waitFor(() =>
      expect(at(`${CART}.pay.line0.amount`)).toHaveProperty(
        'value',
        text(`${CART}.total`).slice(7),
      ),
    );
  });

  it('a code that names nothing waits chosen in the search, and the next scan takes its place', async () => {
    await openJual();
    const search = at(`${SELL}.search`) as HTMLInputElement;
    search.focus();
    // One long wait on the way, as on a busy PC, does not cut the code in two.
    scan('99999999', 4);
    await waitFor(() => expect(search.value).toBe('99999999'));
    await waitFor(() => expect(search.selectionEnd! - search.selectionStart!).toBe(8));
    scan(BATTERY);
    await waitFor(() => expect(lines()).toHaveLength(1));
    expect(search.value).toBe('');
  });

  it('a code entered by hand is not glued to the scan right after it', async () => {
    await openJual();
    const search = at(`${SELL}.search`) as HTMLInputElement;
    search.focus();
    for (const key of '77') {
      keyDown(search, key, 200);
      fireEvent.change(search, { target: { value: search.value + key } });
    }
    keyDown(search, 'Enter', 200);
    await waitFor(() => expect(search.selectionStart).toBe(search.value.length));
    clock -= 900;
    fireEvent.change(search, { target: { value: '' } });
    scan(BATTERY);
    await waitFor(() => expect(lines()).toHaveLength(1));
  });

  it('a stall in the search does not cut the code short', async () => {
    await openJual();
    at(`${SELL}.search`).focus();
    scan(BATTERY, 2);
    await waitFor(() => expect(lines()).toHaveLength(1));
    expect(lines()[0]!.textContent).toContain('Redmi');
  });

  it('a busy PC that reads one key late neither drops the code nor leaves part of it', async () => {
    await openJual();
    await add(CHARGER);
    await payCash();
    const tendered = (): HTMLElement => at(`${CART}.pay.line0.tendered`);
    for (const stallAt of [1, 2, 3, 4]) {
      tendered().focus();
      scan(BATTERY, stallAt);
      await waitFor(() => expect(lines()).toHaveLength(2));
      const qty = `${lines().find((line) => line.textContent.includes('Redmi'))!.dataset['testid']!}.qty`;
      await waitFor(() => expect(at(qty)).toHaveProperty('value', String(stallAt)));
      await waitFor(() => expect(tendered()).toHaveProperty('value', ''));
    }
  });

  it('a count typed just before a click is no part of the code scanned after it', async () => {
    await openJual();
    await add(CHARGER);
    await payCash();
    const qty = at(`${lines()[0]!.dataset['testid']!}.qty`);
    qty.focus();
    keyDown(qty, '1', 400);
    const tendered = at(`${CART}.pay.line0.tendered`);
    fireEvent.pointerDown(tendered);
    tendered.focus();
    // The scan begins 40 ms after the count, as a quick PC reads them.
    clock -= 968;
    scan(BATTERY);
    await waitFor(() => expect(lines()).toHaveLength(2));
  });

  it('an amount typed with two keys almost together stays typed', async () => {
    await openJual();
    await add(CHARGER);
    await payCash();
    const tendered = at(`${CART}.pay.line0.tendered`);
    tendered.focus();
    for (const [key, after] of [
      ['1', 400],
      ['2', 120],
      ['0', 40],
      ['0', 110],
      ['0', 40],
      ['0', 110],
      ['0', 120],
    ] as const) {
      keyDown(tendered, key, after);
    }
    expect(keyDown(tendered, 'Enter', 120)).toBe(true);
  });

  it('leaves typing at a person’s pace, and an open dialog, alone', async () => {
    await openJual();
    await add(CHARGER);
    await payCash();
    const tendered = at(`${CART}.pay.line0.tendered`);
    tendered.focus();
    for (const key of BATTERY) keyDown(tendered, key, 90);
    expect(keyDown(tendered, 'Enter', 90)).toBe(true);
    press(`${CART}.customer`);
    await screen.findByTestId(`${SELL}.customers.search`);
    at(`${SELL}.customers.search`).focus();
    scan(BATTERY);
    await waitFor(() => expect(at(`${SELL}.customers.search`)).toHaveProperty('value', BATTERY));
    expect(lines()).toHaveLength(1);
  });
});

describe('Jual: the buyer from the keyboard', () => {
  it('Enter picks the one customer found, and saves a new one', async () => {
    await openJual();
    press(`${CART}.customer`);
    const search = await screen.findByTestId(`${SELL}.customers.search`);
    fireEvent.change(search, { target: { value: '081240375153' } });
    // Before the list caught up, Enter picks nobody.
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(at(`${CART}.customer`).textContent).not.toContain('Benny');
    await waitFor(() => {
      fireEvent.keyDown(search, { key: 'Enter' });
      expect(at(`${CART}.customer`).textContent).toContain('Benny Kambu');
    });
    await waitFor(() => expect(document.activeElement).toBe(at(`${SELL}.search`)));

    press(`${CART}.customer`);
    const again = await screen.findByTestId(`${SELL}.customers.search`);
    fireEvent.keyDown(again, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(at(`${SELL}.customers.anyone`));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement).not.toBe(at(`${SELL}.customers.anyone`));

    press(`${SELL}.customers.add`);
    type(`${SELL}.customers.new.name`, 'Yakobus Wenda');
    // Enter in a form's field presses its submit button.
    const save = at(`${SELL}.customers.new.save`) as HTMLButtonElement;
    expect(save.type).toBe('submit');
    expect(save.form).toBe(at(`${SELL}.customers.new`));
    fireEvent.submit(save.form!);
    await waitFor(() => expect(at(`${CART}.customer`).textContent).toContain('Yakobus Wenda'));
  });

  it('a quote waits for its own customer while another is picked by mistake', async () => {
    await openJual();
    await add(OPPO);
    await pickCustomer('Benny Kambu');
    await pressSoon(`${CART}.quoteOpen`);
    await pressSoon(`${CART}.quoteSave.primary`);
    await screen.findByTestId(`${CART}.quoteSaved`);
    await openPlace('Jual');
    fireEvent.click(navButton('Pesanan'));
    const table = await screen.findByTestId('sales.desk.quotes.table');
    fireEvent.click(await within(table).findByText('Benny Kambu'));
    fireEvent.click(await screen.findByRole('button', { name: 'Jadikan penjualan' }));
    await screen.findByTestId(`${CART}.quote`);
    await pickCustomer('Maria Kogoya');
    expect(screen.queryByTestId(`${CART}.quote`)).toBeNull();
    await pickCustomer('Benny Kambu');
    expect((await screen.findByTestId(`${CART}.quote`)).textContent).toMatch(/berlaku/i);
  });
});

describe('Riwayat penjualan', () => {
  it('what was open and typed on one sale is never there on the next', async () => {
    await openJual('Andi Pratama');
    for (const name of [OPPO, CHARGER]) {
      await add(name);
      await sellForCash();
    }
    await openPlace('Jual');
    fireEvent.click(navButton('Riwayat penjualan'));
    const table = await screen.findByTestId('sales.desk.history.table');
    fireEvent.click(await within(table).findByText(/Charger Robot/));
    fireEvent.pointerDown(await screen.findByTestId(`${SALE}.more`), {
      button: 0,
      pointerType: 'mouse',
    });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Batalkan penjualan' }));
    fireEvent.change(await screen.findByTestId(`${SALE}.cancel.reason`), {
      target: { value: 'Salah pencet' },
    });
    press(`${SALE}.cancel.primary`);
    await screen.findByTestId(`${SALE}.cancelled`);
    await waitFor(() => expect(screen.queryByTestId(`${SALE}.cancel`)).toBeNull());
    fireEvent.click(within(table).getByText(/Oppo A57/));
    await waitFor(() => expect(at(`${SALE}.items`).textContent).toContain('Oppo A57'));
    await waitFor(() => expect(screen.queryByTestId(`${SALE}.cancelled`)).toBeNull());
    expect(await screen.findByTestId(`${SALE}.more`)).toBeTruthy();
    expect(screen.queryByTestId(`${SALE}.cancel`)).toBeNull();
  });
});

describe('Kategori harga', () => {
  it('Enter in a category’s form saves it', async () => {
    await openJual('Andi Pratama');
    fireEvent.click(screen.getByRole('button', { name: 'Pengaturan' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Kategori harga' }));
    await pressSoon('sales.desk.categories.add');
    type('sales.desk.categories.edit.name', 'Teknisi luar');
    // The form's submit button is what Enter in a field presses.
    const save = at('sales.desk.categories.edit.save') as HTMLButtonElement;
    expect(save.type).toBe('submit');
    fireEvent.submit(save.form!);
    await waitFor(() =>
      expect(at('sales.desk.categories.rows').textContent).toContain('Teknisi luar'),
    );
  });
});

describe('Jual: a line counted in boxes', () => {
  const GLASS = /A14/i;
  const count = (): string =>
    at(lines()[0]!.dataset['testid']! + '.qty').getAttribute('value') ?? '';
  const boxes = (name: string): void =>
    void fireEvent.click(within(lines()[0]!).getByRole('radio', { name }));
  const typeCount = (digits: string): void => {
    for (let at = 1; at <= digits.length; at += 1) {
      type(lines()[0]!.dataset['testid']! + '.qty', digits.slice(0, at));
    }
  };

  it('counts in pieces once a loose one is added, whatever is typed after it', async () => {
    await openJual();
    type(`${SELL}.search`, '8992222053242');
    await add(GLASS);
    await waitFor(() => expect(lines()).toHaveLength(1));
    boxes('Pak isi 10');
    typeCount('2');
    expect(lines()[0]!.textContent).toContain('2 Pak = 20 pcs');
    // One more from the list: 21 pieces, and 205 typed passes 20 on its way.
    await add(GLASS);
    expect(count()).toBe('21');
    typeCount('205');
    expect(count()).toBe('205');
    expect(lines()[0]!.textContent).not.toContain('Pak = ');
    // Boxes chosen again are made up to whole ones, and let go of untouched.
    boxes('Pak isi 10');
    expect(lines()[0]!.textContent).toContain('21 Pak = 210 pcs, tadinya 205 pcs');
    boxes('Pcs');
    expect(count()).toBe('205');
  });
});

describe('Jual: a cart from a penawaran with a DP', () => {
  const QUOTE = 'sales.desk.quotes';
  const DEPOSIT = 'sales.desk.deposit';
  // Only the clock: the layout the setup gives jsdom is a mock too.
  const later: { mockRestore: () => void }[] = [];
  afterEach(() => later.splice(0).forEach((clock) => clock.mockRestore()));

  const openQuote = async (): Promise<void> => {
    fireEvent.click(navButton('Pesanan'));
    const table = await screen.findByTestId(`${QUOTE}.table`);
    fireEvent.click(await within(table).findByText('Benny Kambu'));
    await screen.findByTestId(`${QUOTE}.quote.facts`);
  };
  /** Benny's quote for an Oppo battery, with a DP of 50.000 handed over as a 100.000 note. */
  const quoteWithDownPayment = async (): Promise<void> => {
    await openJual();
    await pickCustomer('Benny Kambu');
    await add(OPPO);
    await pressSoon(`${CART}.quoteOpen`);
    await pressSoon(`${CART}.quoteSave.primary`);
    await screen.findByTestId(`${CART}.quoteSaved`);
    await openPlace('Jual');
    await openQuote();
    fireEvent.pointerDown(at(`${QUOTE}.quote.more`), { button: 0 });
    fireEvent.click(await screen.findByTestId(`${QUOTE}.quote.downPaymentOpen`));
    fireEvent.click(
      within(await screen.findByTestId(`${DEPOSIT}.pay.line0.methods`)).getByRole('radio', {
        name: 'Tunai',
      }),
    );
    type(`${DEPOSIT}.pay.line0.amount`, '50000');
    type(`${DEPOSIT}.pay.line0.tendered`, '100000');
    const save = await within(at(DEPOSIT)).findByRole('button', { name: /^Terima DP/ });
    await waitFor(() => expect(save).toHaveProperty('disabled', false));
    fireEvent.click(save);
    expect((await screen.findByTestId('sales.desk.proof.change')).textContent).toMatch(/50\.000$/);
    const done = at('sales.desk.proof.done');
    await waitFor(() => expect(done).toHaveProperty('disabled', false), { timeout: 3_000 });
    fireEvent.click(done);
  };
  const toCart = async (): Promise<void> => {
    fireEvent.click(await screen.findByTestId(`${QUOTE}.quote.sell`));
    await waitFor(() => expect(text(`${CART}.fromDeposit`)).toBe('Titipan−Rp50.000'));
  };

  it('asks for the total less the DP, which stays on it when its prices are let go of', async () => {
    await quoteWithDownPayment();
    await toCart();
    const total = Number(text(`${CART}.total`).replace(/\D/g, ''));
    expect(Number(text(`${CART}.due`).replace(/\D/g, ''))).toBe(total - 50_000);
    press(`${CART}.quoteDetach`);
    await waitFor(() =>
      expect(at(`${CART}.quote`).textContent).toMatch(/harga biasa.*selesai setelah penjualan/),
    );
    expect(screen.queryByTestId(`${CART}.quoteDetach`)).toBeNull();
    expect(text(`${CART}.fromDeposit`)).toBe('Titipan−Rp50.000');
    // Sold at the usual prices, the penawaran is done with too.
    await sellWithQuote();
  });

  it('is sold with its quote also after its last day', async () => {
    await quoteWithDownPayment();
    const now = Date.now;
    later.push(vi.spyOn(Date, 'now').mockImplementation(() => now() + 40 * 86_400_000));
    await toCart();
    expect(at(`${CART}.quote`).textContent).toContain('kedaluwarsa');
    // The first cash of that later day asks to open the drawer first.
    await sellWithQuote(() => pressSoon('money.desk.openFirst.cancel'));
  });

  /** Pays the rest in cash, and finds the quote under Terjual. */
  async function sellWithQuote(asked = () => Promise.resolve()): Promise<void> {
    fireEvent.click(within(at(`${CART}.pay.line1.methods`)).getByRole('radio', { name: 'Tunai' }));
    await waitFor(() => expect(at(`${CART}.save`)).toHaveProperty('disabled', false));
    press(`${CART}.save`);
    await asked();
    await screen.findByTestId(`${CART}.done`);
    fireEvent.click(navButton('Pesanan'));
    fireEvent.click(
      within(await screen.findByTestId(`${QUOTE}.filter`)).getByRole('tab', { name: /^Terjual/ }),
    );
    await waitFor(() => expect(at(`${QUOTE}.table`).textContent).toContain('Benny Kambu'));
  }
});

describe('Jual: pieces of a Paket swapped for the same product', () => {
  const PAKET = 'paket-hp-baru';
  /** The paket's two items. */
  const GLASS = 'item-36';
  const BLACK = 'item-44';
  const total = (): string => text(`${CART}.total`);

  const addPaket = async (): Promise<void> => {
    press(`${SELL}.paketsOpen`);
    await pressSoon(`${SELL}.pakets.${PAKET}`);
    await waitFor(() => expect(lines().length).toBeGreaterThanOrEqual(2));
  };
  const addBlue = async (): Promise<void> => {
    type(`${SELL}.search`, 'softcase iphone 13 biru');
    await add(/Softcase.*Biru$/);
    await waitFor(() => expect(at(CART).textContent).toContain('Softcase Apple iPhone 13 Biru'));
  };
  /** Opens "Tukar barang" on the sale of the paket and takes back the piece named. */
  const swap = async (piece: string): Promise<void> => {
    await openPlace('Jual');
    fireEvent.click(navButton('Riwayat penjualan'));
    const table = await screen.findByTestId('sales.desk.history.table');
    fireEvent.click(await within(table).findByText(/Softcase.*Hitam/));
    fireEvent.pointerDown(await screen.findByTestId(`${SALE}.more`), {
      button: 0,
      pointerType: 'mouse',
    });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Tukar barang' }));
    await pressSoon(`${SALE}.exchange.line.${piece}.qty.increase`);
    type(`${SALE}.exchange.reason`, 'Ganti warna');
    await waitFor(() => expect(at(`${SALE}.exchange.primary`)).toHaveProperty('disabled', false));
    press(`${SALE}.exchange.primary`);
    await screen.findByTestId(`${CART}.exchange`);
  };
  const saveSwap = async (): Promise<void> => {
    await waitFor(() => expect(at(`${CART}.save`)).toHaveProperty('disabled', false));
    press(`${CART}.save`);
    await screen.findByTestId(`${CART}.done`);
  };

  it('the last piece of a paket as dear as one of them is swapped for Rp 0', async () => {
    await openJual('Andi Pratama');
    fireEvent.click(screen.getByRole('button', { name: 'Pengaturan' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Paket' }));
    await pressSoon(`sales.desk.pakets.row.${PAKET}`);
    await screen.findByTestId('sales.desk.pakets.edit.price');
    type('sales.desk.pakets.edit.price', '380000');
    press('sales.desk.pakets.edit.save');
    await waitFor(() => expect(screen.queryByTestId('sales.desk.pakets.edit')).toBeNull());
    fireEvent.click(navButton('Jual'));
    await screen.findByTestId(`${SELL}.table`);
    await addPaket();
    await waitFor(() => expect(total()).toBe('TotalRp380.000'));
    await sellForCash();

    await swap(GLASS);
    type(`${SELL}.search`, 'tempered glass a14');
    await add(/Tempered glass 9D/);
    await saveSwap();
    await swap(BLACK);
    await addBlue();
    await waitFor(() => expect(total()).toBe('BarangbaruRp0'));
    // No way of paying is asked for: it was all paid with the paket.
    expect(screen.queryByTestId(`${CART}.pay.line0.methods`)).toBeNull();
    await saveSwap();
    expect(text(`${CART}.done`)).toContain('Rp0');
  });

  it('comes to the same beside another paket, whichever was added first', async () => {
    for (const goods of [
      [addPaket, addBlue],
      [addBlue, addPaket],
    ]) {
      await openJual();
      await addPaket();
      await sellForCash();
      await swap(BLACK);
      for (const put of goods) await put();
      await waitFor(() => expect(lines()).toHaveLength(3));
      await waitFor(() => expect(total()).toBe('BarangbaruRp1.130.000'));
      await waitFor(() => expect(text(`${CART}.due`)).toContain('750.000'));
      cleanup();
      window.localStorage.clear();
    }
  });
});
