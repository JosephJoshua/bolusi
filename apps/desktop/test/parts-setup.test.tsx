// Keeping the parts list on the PC over the demo shelf: the business owner's categories page and
// the sheet that enters many items at once, typed or pasted from Excel. The rules are the
// module's; these check the PC lays them out, saves through them and asks before losing a sheet.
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
import idRepairCatalog from '@bolusi/modules/repair/i18n/id.json';
import enRepairCatalog from '@bolusi/modules/repair/i18n/en.json';
import { registerRepairCatalog } from '@bolusi/modules/repair/desktop';
import { TooltipProvider } from '@bolusi/ui-web';
import {
  createEvent,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { App } from '../src/renderer/App.js';
import { navButton, onBoard } from './desk.js';

beforeEach(() => {
  window.localStorage.clear();
  initI18n({ locale: 'id' });
  registerRepairCatalog({ id: idRepairCatalog, en: enRepairCatalog });
  registerMoneyCatalog({ id: idMoneyCatalog, en: enMoneyCatalog });
  registerApprovalsCatalog({ id: idApprovalsCatalog, en: enApprovalsCatalog });
  registerInventoryCatalog({ id: idInventoryCatalog, en: enInventoryCatalog });
});
afterEach(() => {
  cleanup();
});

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

async function openParts(): Promise<void> {
  fireEvent.click(await screen.findByTestId('nav.parts'));
  await screen.findByTestId('inventory.desk.table');
}

const sheet = (): HTMLElement => byTestId('inventory.desk.bulk.grid.body');
const paste = (text: string): void => {
  sheet().focus();
  fireEvent.paste(sheet(), { clipboardData: { getData: () => text } });
};

describe('categories on the PC', () => {
  it('are for the business owner only, as are many items at once for staff', async () => {
    await renderApp(OWNER);
    await openParts();
    expect(byTestId('inventory.desk.categories')).toBeTruthy();
    expect(byTestId('inventory.desk.bulk')).toBeTruthy();

    await switchTo('Budi Santoso');
    await openParts();
    expect(screen.queryByTestId('inventory.desk.categories')).toBeNull();
    expect(screen.queryByTestId('inventory.desk.bulk')).toBeNull();
  });

  it('renames a field, which carries its place in the name format and renames the items', async () => {
    await renderApp(OWNER);
    await openParts();
    fireEvent.click(byTestId('inventory.desk.categories'));
    const table = await screen.findByTestId('inventory.desk.categories.table');
    fireEvent.click(await within(table).findByText('Baterai'));
    await screen.findByTestId('inventory.desk.category');
    fireEvent.change(byTestId('inventory.desk.category.field.q.label'), {
      target: { value: 'Grade' },
    });
    expect((byTestId('inventory.desk.category.format') as HTMLInputElement).value).toBe(
      'Baterai {HP} {Grade}',
    );
    fireEvent.click(byTestId('inventory.desk.category.submit'));
    await waitFor(() => expect(screen.queryByTestId('inventory.desk.category')).toBeNull());
    expect(await screen.findByText(/^Kategori disimpan\./)).toBeTruthy();
    expect(within(table).getByText('HP · Grade')).toBeTruthy();
  });

  it('adds a category with its fields and choices, refusing a format with an unknown field', async () => {
    await renderApp(OWNER);
    await openParts();
    fireEvent.click(byTestId('inventory.desk.categories'));
    fireEvent.click(await screen.findByTestId('inventory.desk.categories.add'));
    await screen.findByTestId('inventory.desk.category');
    fireEvent.change(byTestId('inventory.desk.category.name'), { target: { value: 'Speaker' } });
    fireEvent.click(byTestId('inventory.desk.category.addField'));
    const label = await screen.findByPlaceholderText('Contoh: Kualitas');
    // The new field's name gets the keyboard.
    expect(document.activeElement).toBe(label);
    fireEvent.change(label, { target: { value: 'Posisi' } });
    const options = screen.getByLabelText('Pilihan baru');
    fireEvent.change(options, { target: { value: 'Atas' } });
    fireEvent.keyDown(options, { key: 'Enter' });
    fireEvent.change(options, { target: { value: 'Bawah' } });
    fireEvent.keyDown(options, { key: 'Enter' });
    expect(byTestId('inventory.desk.category.example').textContent).toBe('Contoh: Speaker Atas');

    fireEvent.change(byTestId('inventory.desk.category.format'), {
      target: { value: 'Speaker {Posisi} {Warna}' },
    });
    fireEvent.click(byTestId('inventory.desk.category.submit'));
    expect(await screen.findByText('Kolom Warna di format nama tidak ada.')).toBeTruthy();
    fireEvent.change(byTestId('inventory.desk.category.format'), {
      target: { value: 'Speaker {Posisi}' },
    });
    fireEvent.click(byTestId('inventory.desk.category.submit'));
    await waitFor(() => expect(screen.queryByTestId('inventory.desk.category')).toBeNull());
    expect(
      within(byTestId('inventory.desk.categories.table')).getByText('Speaker {Posisi}'),
    ).toBeTruthy();
  });

  it('marks a field added after a failed save only once it is typed in or saved again', async () => {
    await renderApp(OWNER);
    await openParts();
    fireEvent.click(byTestId('inventory.desk.categories'));
    fireEvent.click(await screen.findByTestId('inventory.desk.categories.add'));
    await screen.findByTestId('inventory.desk.category');
    fireEvent.click(byTestId('inventory.desk.category.submit'));
    fireEvent.click(byTestId('inventory.desk.category.addField'));
    const label = await screen.findByPlaceholderText('Contoh: Kualitas');
    expect(label.getAttribute('aria-invalid')).toBeNull();
    expect(screen.queryByText('Isi nama kolom.')).toBeNull();
    fireEvent.click(byTestId('inventory.desk.category.submit'));
    await waitFor(() => expect(label.getAttribute('aria-invalid')).toBe('true'));
  });
});

describe('many items at once on the PC', () => {
  it('keeps a barcode scanned onto the sheet, which no search opens for', async () => {
    await renderApp(OWNER);
    await openParts();
    fireEvent.click(byTestId('inventory.desk.bulk'));
    await screen.findByTestId('inventory.desk.bulk.grid');
    sheet().focus();
    [...'6941059648209', 'Enter'].forEach((key, at) => {
      const event = createEvent.keyDown(sheet(), { key });
      Object.defineProperty(event, 'timeStamp', { value: 9_000 + at * 8 });
      fireEvent(sheet(), event);
    });
    // The search would open only once the code has been looked up.
    await expect(screen.findByTestId('everywhere.field', {}, { timeout: 1_000 })).rejects.toThrow();
  });

  it('offers the phone catalog while a phone is typed in the sheet', async () => {
    await renderApp(OWNER);
    await openParts();
    fireEvent.click(byTestId('inventory.desk.bulk'));
    await screen.findByTestId('inventory.desk.bulk.grid');
    fireEvent.change(byTestId('inventory.desk.bulk.category'), { target: { value: 'cat-lcd' } });
    await waitFor(() => expect(screen.getByRole('columnheader', { name: 'HP' })).toBeTruthy());
    sheet().focus();
    fireEvent.keyDown(sheet(), { key: 'a' });
    const input = byTestId('inventory.desk.bulk.grid.input');
    fireEvent.change(input, { target: { value: 'a14' } });
    const menu = await screen.findByTestId('inventory.desk.bulk.grid.suggestions');
    expect(menu.textContent).toContain('Galaxy A14');
    fireEvent.keyDown(input, { key: 'Tab' });
    const phone = byTestId('inventory.desk.bulk.grid.cell.0.fits');
    expect(phone.textContent).toMatch(/^Samsung Galaxy A14/);
    // The catalog's own spelling: nothing to warn about.
    await waitFor(() => expect(phone.getAttribute('title')).toBeNull());
  });

  it('offers the phone catalog on the price sheet too, phone by phone', async () => {
    await renderApp(OWNER);
    fireEvent.click(await screen.findByTestId('nav.prices'));
    const grid = await screen.findByTestId('repair.desk.prices.grid.body');
    const phones = await screen.findByTestId('repair.desk.prices.grid.cell.0.models');
    fireEvent.mouseDown(phones, { button: 0 });
    fireEvent.keyDown(grid, { key: 'a' });
    const input = byTestId('repair.desk.prices.grid.input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'Samsung Galaxy A14, a55' } });
    const menu = await screen.findByTestId('repair.desk.prices.grid.suggestions');
    expect(menu.textContent).toContain('Galaxy A55');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(input.value).toBe('Samsung Galaxy A14, Samsung Galaxy A55, ');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(byTestId('repair.desk.prices.grid.cell.0.models').textContent).toBe(
      'Samsung Galaxy A14, Samsung Galaxy A55',
    );
  });

  it('pastes a sheet with headings, names each row by the format and saves them with stock', async () => {
    await renderApp(OWNER);
    await openParts();
    fireEvent.click(byTestId('inventory.desk.bulk'));
    await screen.findByTestId('inventory.desk.bulk.grid');
    fireEvent.change(byTestId('inventory.desk.bulk.category'), { target: { value: 'cat-bat' } });
    await waitFor(() =>
      expect(screen.getByRole('columnheader', { name: 'Kualitas' })).toBeTruthy(),
    );
    // A sheet from Excel, its columns in another order, the stock with a thousands dot.
    paste('Stok\tKualitas\tHP\r\n1.200\toriginal\tNokia 3310\r\n3\tDouble power\tNokia 105\r\n');
    await waitFor(() =>
      expect(byTestId('inventory.desk.bulk.grid.cell.0.name').textContent).toBe(
        'Baterai Nokia 3310 Original',
      ),
    );
    expect(byTestId('inventory.desk.bulk.save').textContent).toBe('Simpan 2 barang');
    fireEvent.click(byTestId('inventory.desk.bulk.save'));
    expect(await screen.findByText('2 barang disimpan.')).toBeTruthy();
    // The saved rows leave the sheet; one empty row waits.
    expect(screen.queryByTestId('inventory.desk.bulk.grid.row.1')).toBeNull();

    fireEvent.click(byTestId('inventory.desk.bulk.back'));
    await screen.findByTestId('inventory.desk.table');
    fireEvent.change(byTestId('inventory.desk.search'), { target: { value: 'nokia 3310' } });
    const row = await within(byTestId('inventory.desk.table')).findByText(
      'Baterai Nokia 3310 Original',
    );
    expect(row).toBeTruthy();
  });

  it('saves a phone still being looked up with the catalog spelling', async () => {
    await renderApp(OWNER);
    await openParts();
    fireEvent.click(byTestId('inventory.desk.bulk'));
    await screen.findByTestId('inventory.desk.bulk.grid');
    fireEvent.change(byTestId('inventory.desk.bulk.category'), { target: { value: 'cat-bat' } });
    await waitFor(() =>
      expect(screen.getByRole('columnheader', { name: 'Kualitas' })).toBeTruthy(),
    );
    // Saved at once, before the lookup the paste started has come back.
    paste('HP\tKualitas\r\ngalaxy a55\tOriginal\r\n');
    fireEvent.click(byTestId('inventory.desk.bulk.save'));
    expect(await screen.findByText('1 barang disimpan.')).toBeTruthy();
    fireEvent.click(byTestId('inventory.desk.bulk.back'));
    fireEvent.change(await screen.findByTestId('inventory.desk.search'), {
      target: { value: 'galaxy a55' },
    });
    expect(
      await within(byTestId('inventory.desk.table')).findByText(
        'Baterai Samsung Galaxy A55 Original',
      ),
    ).toBeTruthy();
  });

  it('keeps a row it cannot save, marked, and saves the rest', async () => {
    await renderApp(OWNER);
    await openParts();
    fireEvent.click(byTestId('inventory.desk.bulk'));
    await screen.findByTestId('inventory.desk.bulk.grid');
    paste('Lem B7000 50 ml\t\tLEM-50\t\t\t2\r\nKabel data\t\t\t\t\tdua\r\n');
    fireEvent.click(byTestId('inventory.desk.bulk.save'));
    expect(
      await screen.findByText('1 barang disimpan. 1 baris belum disimpan. Periksa baris 1 dulu.'),
    ).toBeTruthy();
    expect(byTestId('inventory.desk.bulk.blocked').textContent).toBe('1 perlu diperbaiki');
    const stock = byTestId('inventory.desk.bulk.grid.cell.0.stock');
    expect(stock.textContent).toBe('dua');
    expect(stock.getAttribute('aria-invalid')).toBe('true');
    // Fixed, the row is no longer counted anywhere, before the next save too.
    fireEvent.mouseDown(stock);
    paste('2');
    expect(await screen.findByText('1 barang disimpan.')).toBeTruthy();
    expect(screen.queryByTestId('inventory.desk.bulk.blocked')).toBeNull();
    expect(byTestId('inventory.desk.bulk.save').textContent).toBe('Simpan 1 barang');
  });

  it('says which pasted columns still have to be filled in elsewhere', async () => {
    await renderApp(OWNER);
    await openParts();
    fireEvent.click(byTestId('inventory.desk.bulk'));
    await screen.findByTestId('inventory.desk.bulk.grid');
    paste('Nama\tStok\tHarga jual\tMinimum\r\nLem B7000 50 ml\t2\t15000\t3\r\n');
    expect(
      await screen.findByText('Minimum belum ikut. Isi setelah barang disimpan.'),
    ).toBeTruthy();
    // The price has a column of its own, whatever the sheet calls it.
    expect(byTestId('inventory.desk.bulk.grid').textContent).toContain('15000');
  });

  it('asks before a filled sheet is left', async () => {
    await renderApp(OWNER);
    await openParts();
    fireEvent.click(byTestId('inventory.desk.bulk'));
    await screen.findByTestId('inventory.desk.bulk.grid');
    paste('Lem B7000 50 ml');
    expect(byTestId('inventory.desk.bulk').getAttribute('data-unsaved')).toBe('true');
    fireEvent.click(navButton('Servisan'));
    expect(await screen.findByTestId('inventory.desk.bulk.leave')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Tetap di sini' }));
    expect(byTestId('inventory.desk.bulk.grid.cell.0.name').textContent).toBe('Lem B7000 50 ml');
  });
});
