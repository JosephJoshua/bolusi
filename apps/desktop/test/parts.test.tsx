// Parts on the PC over the demo shelf: the Barang page (views, search, a scanned code, Koreksi
// stok, adding an item) and taking and putting back parts in a servisan's pane. The rules are the
// module's; these check the PC asks for and shows the right things.
import { initI18n } from '@bolusi/i18n';
import idApprovalsCatalog from '@bolusi/modules/approvals/i18n/id.json';
import enApprovalsCatalog from '@bolusi/modules/approvals/i18n/en.json';
import { registerApprovalsCatalog } from '@bolusi/modules/approvals/desktop';
import idInventoryCatalog from '@bolusi/modules/inventory/i18n/id.json';
import enInventoryCatalog from '@bolusi/modules/inventory/i18n/en.json';
import { registerInventoryCatalog } from '@bolusi/modules/inventory/desktop';
import idMoneyCatalog from '@bolusi/modules/money/i18n/id.json';
import enMoneyCatalog from '@bolusi/modules/money/i18n/en.json';
import { forgetShownQrs, registerMoneyCatalog } from '@bolusi/modules/money/desktop';
import idRepairCatalog from '@bolusi/modules/repair/i18n/id.json';
import enRepairCatalog from '@bolusi/modules/repair/i18n/en.json';
import { registerRepairCatalog } from '@bolusi/modules/repair/desktop';
import { TooltipProvider } from '@bolusi/ui-web';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '../src/renderer/App.js';
import { onBoard } from './desk.js';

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
  forgetShownQrs();
});

const byTestId = (id: string): HTMLElement => screen.getByTestId(id);
const OWNER = 'Andi Pratama';

/** The demo opens as the counter; owners' tests switch to Andi, the main owner. */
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
  // Barang's stock: a sidebar item of its own, or "Stok" under Barang for whoever also buys.
  fireEvent.click(await screen.findByTestId('nav.parts'));
  await screen.findByTestId('inventory.desk.table');
}

async function showView(view: string): Promise<void> {
  const tab = await screen.findByTestId(`inventory.desk.views.${view}`);
  fireEvent.mouseDown(tab, { button: 0 });
  fireEvent.click(tab);
}

async function search(text: string): Promise<void> {
  fireEvent.change(byTestId('inventory.desk.search'), { target: { value: text } });
}

/** Searches, then waits out the search's short pause until only rows matching `shown` are listed. */
async function searchFor(text: string, shown: RegExp): Promise<void> {
  await search(text);
  await waitFor(() => {
    const labels = within(byTestId('inventory.desk.table'))
      .queryAllByTestId(/^inventory\.desk\.table\.check\./)
      .map((box) => box.getAttribute('aria-label') ?? '');
    expect(labels.length).toBeGreaterThan(0);
    expect(labels.every((label) => shown.test(label))).toBe(true);
  });
}

describe('parts on the PC', () => {
  it('lists the shelf for owners and staff; only owners see Stok di bawah 0 and can add', async () => {
    await renderApp(OWNER);
    await openParts();
    expect(byTestId('inventory.desk.add')).toBeTruthy();
    expect(screen.getByTestId('inventory.desk.views.belowZero').textContent).toMatch(
      /Stok di bawah 0/,
    );
    // An owner also buys: the stock is "Stok" under Barang, named in the trail and the sidebar.
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Stok');
    expect(byTestId('page.crumb.items').textContent).toBe('Barang');
    expect(within(byTestId('nav.sidebar')).getByRole('group', { name: 'Barang' })).toBeTruthy();

    await switchTo('Budi Santoso');
    await openParts();
    // A technician does not buy: Barang is one page, with no trail.
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Barang');
    expect(screen.queryByTestId('page.crumb.items')).toBeNull();
    expect(screen.queryByTestId('inventory.desk.add')).toBeNull();
    expect(screen.queryByTestId('inventory.desk.views.belowZero')).toBeNull();
    expect(screen.getByTestId('inventory.desk.views.outOfStock')).toBeTruthy();
  });

  it('shows the items below zero in Stok di bawah 0, with their stock in red', async () => {
    await renderApp(OWNER);
    await openParts();
    await showView('belowZero');
    const row = await screen.findByText('Lem B7000 15 ml');
    expect(row).toBeTruthy();
    const stocks = within(byTestId('inventory.desk.table'))
      .getAllByTestId(/^inventory\.desk\.table\.stock\./)
      .map((cell) => cell.textContent);
    expect(stocks.length).toBeGreaterThan(0);
    expect(stocks.every((value) => value!.startsWith('−'))).toBe(true);
  });

  it('archives several ticked items after a yes, and Batalkan brings them back', async () => {
    await renderApp(OWNER);
    await openParts();
    await searchFor('Konektor cas', /Konektor cas/i);
    const table = byTestId('inventory.desk.table');
    const boxes = (): HTMLElement[] =>
      within(table).queryAllByTestId(/^inventory\.desk\.table\.check\./);
    expect(boxes().length).toBeGreaterThan(2);
    const picked = boxes()
      .slice(0, 2)
      .map((box) => box.dataset.testid!);
    expect(picked).toHaveLength(2);
    // The table draws only the rows in view, so the count below the table says what the list holds.
    const range = (): string => byTestId('inventory.desk.table.pagination.range').textContent ?? '';
    const before = range();
    for (const id of picked) fireEvent.click(byTestId(id));
    expect(byTestId('inventory.desk.many').textContent).toContain('2 dipilih');

    fireEvent.click(byTestId('inventory.desk.many.archiveOpen'));
    const confirm = await screen.findByTestId('inventory.desk.many.archive');
    expect(confirm.textContent).toContain('Arsipkan 2 barang?');
    fireEvent.click(within(confirm).getByRole('button', { name: 'Arsipkan' }));
    const toast = await screen.findByTestId('toast');
    expect(toast.textContent).toContain('2 barang diarsipkan.');
    // Archived items leave the active list.
    await waitFor(() => expect(range()).not.toBe(before));
    for (const id of picked) expect(screen.queryByTestId(id)).toBeNull();

    fireEvent.click(within(toast).getByTestId('toast.action'));
    await waitFor(() => expect(range()).toBe(before));
  });

  it('moves ticked items to another category, asking first when details would be dropped', async () => {
    await renderApp(OWNER);
    await openParts();
    await searchFor('Konektor cas', /Konektor cas/i);
    const table = byTestId('inventory.desk.table');
    fireEvent.click(byTestId('inventory.desk.table.checkAll'));
    fireEvent.click(byTestId('inventory.desk.many.moveOpen'));
    const dialog = await screen.findByTestId('inventory.desk.many.move');
    // Baterai has no Jenis field, so the Type-C and Micro USB details would go.
    fireEvent.click(within(dialog).getByText('Baterai'));
    const losing = await screen.findByTestId('inventory.desk.many.losing');
    expect(losing.textContent).toMatch(
      /Kolom seperti warna pada \d+ barang akan dihapus, karena tidak ada di kategori Baterai/,
    );
    fireEvent.click(within(losing).getByRole('button', { name: 'Pindahkan' }));
    const toast = await screen.findByTestId('toast');
    expect(toast.textContent).toMatch(/\d+ barang dipindahkan ke Baterai\./);
    await waitFor(() => expect(within(table).queryAllByText('Konektor cas')).toHaveLength(0));
    expect(within(table).getAllByText('Baterai').length).toBeGreaterThan(0);
  });

  it('opens the item a scanner types and corrects its stock', async () => {
    await renderApp(OWNER);
    await openParts();
    // A USB scanner types the barcode and presses Enter.
    fireEvent.change(byTestId('inventory.desk.search'), { target: { value: '6941059648208' } });
    fireEvent.submit(byTestId('inventory.desk.search').closest('form')!);
    await screen.findByTestId('inventory.desk.part');
    expect((await screen.findByTestId('inventory.desk.part.code')).textContent).toContain('BN54');

    fireEvent.click(byTestId('inventory.desk.part.count'));
    await screen.findByTestId('inventory.desk.count');
    // The count has the keyboard, so a matching count is one Enter.
    await waitFor(() =>
      expect(document.activeElement).toBe(byTestId('inventory.desk.count.counted')),
    );
    fireEvent.change(byTestId('inventory.desk.count.counted'), { target: { value: '7' } });
    fireEvent.click(byTestId('inventory.desk.count.submit'));
    await waitFor(() => expect(screen.queryByTestId('inventory.desk.count')).toBeNull());
    await waitFor(() => expect(byTestId('inventory.desk.part.stock').textContent).toBe('7'));
    expect(screen.getByText('Stok dikoreksi.')).toBeTruthy();
    expect(byTestId('inventory.desk.part.history').textContent).toContain('Dikoreksi menjadi 7');
  });

  it('asks why when a correction lowers the stock', async () => {
    await renderApp(OWNER);
    await openParts();
    fireEvent.change(byTestId('inventory.desk.search'), { target: { value: '6941059648208' } });
    fireEvent.submit(byTestId('inventory.desk.search').closest('form')!);
    await screen.findByTestId('inventory.desk.part');
    fireEvent.click(await screen.findByTestId('inventory.desk.part.count'));
    await screen.findByTestId('inventory.desk.count');
    fireEvent.change(byTestId('inventory.desk.count.counted'), { target: { value: '0' } });
    fireEvent.click(byTestId('inventory.desk.count.submit'));
    expect(await screen.findByText('Tulis alasan stok berkurang.')).toBeTruthy();
    expect(screen.queryByTestId('inventory.desk.count')).not.toBeNull();
    fireEvent.change(byTestId('inventory.desk.count.note'), { target: { value: 'Pecah semua' } });
    fireEvent.click(byTestId('inventory.desk.count.submit'));
    await waitFor(() => expect(screen.queryByTestId('inventory.desk.count')).toBeNull());
    await waitFor(() => expect(byTestId('inventory.desk.part.stock').textContent).toBe('0'));
  });

  it('adds an item with its stock and opens it beside the list', async () => {
    await renderApp(OWNER);
    await openParts();
    fireEvent.click(byTestId('inventory.desk.add'));
    await screen.findByTestId('inventory.desk.form');
    // Without a category the name is typed.
    fireEvent.click(byTestId('inventory.desk.form.submit'));
    expect(await screen.findByText('Tulis nama barang dulu.')).toBeTruthy();
    fireEvent.change(byTestId('inventory.desk.form.name'), {
      target: { value: 'Lem T7000 50 ml' },
    });
    fireEvent.change(byTestId('inventory.desk.form.stock'), { target: { value: '3' } });
    fireEvent.click(byTestId('inventory.desk.form.submit'));
    await waitFor(() => expect(screen.queryByTestId('inventory.desk.form')).toBeNull());
    await waitFor(() =>
      expect(byTestId('inventory.desk.part.name').textContent).toBe('Lem T7000 50 ml'),
    );
    expect(byTestId('inventory.desk.part.stock').textContent).toBe('3');
    expect(screen.getByText('Barang ditambahkan.')).toBeTruthy();
    await search('lem t7000');
    expect(
      await within(byTestId('inventory.desk.table')).findByText('Lem T7000 50 ml'),
    ).toBeTruthy();
  });

  it('asks the owner what a new item sells for, and Jual has it at once', async () => {
    await renderApp(OWNER);
    await openParts();
    fireEvent.click(byTestId('inventory.desk.add'));
    await screen.findByTestId('inventory.desk.form');
    const price = await screen.findByTestId('inventory.desk.form.price');
    fireEvent.change(byTestId('inventory.desk.form.name'), { target: { value: 'Lem uji A' } });
    // A typo that is no price stops the save.
    fireEvent.change(price, { target: { value: '0' } });
    fireEvent.click(byTestId('inventory.desk.form.another'));
    expect(price.getAttribute('aria-invalid')).toBe('true');
    fireEvent.change(price, { target: { value: '15000' } });
    fireEvent.click(byTestId('inventory.desk.form.another'));
    await screen.findByText('“Lem uji A” disimpan.');
    // The next item of the run starts without one.
    expect((byTestId('inventory.desk.form.price') as HTMLInputElement).value).toBe('');
    fireEvent.change(byTestId('inventory.desk.form.name'), { target: { value: 'Lem uji B' } });
    fireEvent.click(byTestId('inventory.desk.form.submit'));
    await waitFor(() => expect(screen.queryByTestId('inventory.desk.form')).toBeNull());
    await search('lem uji a');
    fireEvent.click(await within(byTestId('inventory.desk.table')).findByText('Lem uji A'));
    expect((await screen.findAllByText(/^Rp\s15\.000$/)).length).toBeGreaterThan(0);
  });

  it('a name the list already has is said under it, and asked about once', async () => {
    await renderApp(OWNER);
    await openParts();
    const add = async (): Promise<void> => {
      fireEvent.click(byTestId('inventory.desk.add'));
      await screen.findByTestId('inventory.desk.form');
      fireEvent.change(byTestId('inventory.desk.form.name'), { target: { value: 'Obeng uji' } });
      fireEvent.click(byTestId('inventory.desk.form.submit'));
    };
    await add();
    await waitFor(() => expect(screen.queryByTestId('inventory.desk.form')).toBeNull());
    await add();
    expect((await screen.findByTestId('inventory.desk.form.hint')).textContent).toMatch(
      /^Nama ini sudah ada di daftar\. Tetap\ssimpan\?$/,
    );
    const note = byTestId('inventory.desk.form.nameUsed');
    const follows = (id: string): number =>
      byTestId(id).compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING;
    expect(follows('inventory.desk.form.name')).toBeTruthy();
    expect(follows('inventory.desk.form.code')).toBeFalsy();
    expect(byTestId('inventory.desk.form.submit').textContent).toMatch(/^Tetap\ssimpan$/);
    fireEvent.click(byTestId('inventory.desk.form.submit'));
    await waitFor(() => expect(screen.queryByTestId('inventory.desk.form')).toBeNull());
  });

  it('notes a barcode another item already has, and keeps saving', async () => {
    await renderApp(OWNER);
    await openParts();
    fireEvent.click(byTestId('inventory.desk.add'));
    await screen.findByTestId('inventory.desk.form');
    fireEvent.change(byTestId('inventory.desk.form.name'), {
      target: { value: 'Baterai Redmi 9 KW' },
    });
    fireEvent.change(byTestId('inventory.desk.form.barcode'), {
      target: { value: '6941059648208' },
    });
    expect(
      await screen.findByText(/^Barcode ini juga di Baterai .*Redmi 9.*\. Pilih salah satu/),
    ).toBeTruthy();
    // A barcode nobody has: no note.
    fireEvent.change(byTestId('inventory.desk.form.barcode'), { target: { value: '1234567890' } });
    await waitFor(() => expect(screen.queryByText(/juga di Baterai/)).toBeNull());
    fireEvent.change(byTestId('inventory.desk.form.barcode'), {
      target: { value: '6941059648208' },
    });
    await screen.findByText(/juga di Baterai/);
    fireEvent.click(byTestId('inventory.desk.form.submit'));
    await waitFor(() => expect(screen.queryByTestId('inventory.desk.form')).toBeNull());
    await waitFor(() =>
      expect(byTestId('inventory.desk.part.name').textContent?.replaceAll('\u00a0', ' ')).toBe(
        'Baterai Redmi 9 KW',
      ),
    );
  });

  it('builds a name from a category and keeps it for "Tambah lagi"', async () => {
    await renderApp(OWNER);
    await openParts();
    fireEvent.click(byTestId('inventory.desk.add'));
    await screen.findByTestId('inventory.desk.form');
    fireEvent.click(byTestId('inventory.desk.form.category.cat-bat'));
    const quality = await screen.findByTestId('inventory.desk.form.field.q');
    fireEvent.click(within(quality).getByText('Original'));
    const fits = byTestId('inventory.desk.form.field.hp.search');
    fireEvent.change(fits, { target: { value: 'Nokia 3310' } });
    // Not in the demo catalog: it is added as typed.
    fireEvent.click(await screen.findByTestId('inventory.desk.form.field.hp.typed'));
    await waitFor(() =>
      expect(byTestId('inventory.desk.form.autoName.text').textContent).toContain('Nokia 3310'),
    );
    const built = byTestId('inventory.desk.form.autoName.text').textContent!;
    fireEvent.click(byTestId('inventory.desk.form.another'));
    await waitFor(() => expect(screen.getByText(`“${built}” disimpan.`)).toBeTruthy());
    // The category and its fields stay for the next one of the run.
    expect(byTestId('inventory.desk.form.category.cat-bat').getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(byTestId('inventory.desk.form.autoName.text').textContent).toBe(built);
  });

  it('keeps a name typed before the category is picked', async () => {
    await renderApp(OWNER);
    await openParts();
    fireEvent.click(byTestId('inventory.desk.add'));
    await screen.findByTestId('inventory.desk.form');
    fireEvent.change(byTestId('inventory.desk.form.name'), {
      target: { value: 'Baterai Samsung A15 original' },
    });
    fireEvent.click(byTestId('inventory.desk.form.category.cat-bat'));
    await screen.findByTestId('inventory.desk.form.field.q');
    expect(screen.queryByTestId('inventory.desk.form.autoName.text')).toBeNull();
    expect((byTestId('inventory.desk.form.name') as HTMLInputElement).value).toBe(
      'Baterai Samsung A15 original',
    );
  });

  it('takes a part that fits the phone for a servisan in work, then puts it back', async () => {
    await renderApp(OWNER);
    fireEvent.click(await screen.findByText('Maria Kogoya'));
    const section = await screen.findByTestId('repair.desk.ticket.parts');
    fireEvent.click(within(section).getByTestId('repair.desk.ticket.parts.take'));
    await screen.findByTestId('inventory.desk.take');
    // Parts that fit the Oppo A57 come first, before anything is typed.
    const fitting = await screen.findByTestId('inventory.desk.take.fitting');
    expect(fitting.textContent).toContain('Oppo A57');
    expect(byTestId('inventory.desk.take.submit')).toHaveProperty('disabled', true);
    const choice = screen
      .getAllByRole('radio')
      .find((option) => option.textContent!.includes('Oppo A57'))!;
    fireEvent.click(choice);
    fireEvent.click(byTestId('inventory.desk.take.submit'));
    await waitFor(() => expect(screen.queryByTestId('inventory.desk.take')).toBeNull());
    expect(await screen.findByText('Sparepart diambil.')).toBeTruthy();
    await waitFor(() => expect(section.textContent).toContain('1 diambil'));

    const putBack = within(section).getAllByRole('button', { name: /^Kembalikan / })[0]!;
    fireEvent.click(putBack);
    await screen.findByTestId('inventory.desk.putBack');
    fireEvent.click(byTestId('inventory.desk.putBack.submit'));
    await waitFor(() => expect(screen.queryByTestId('inventory.desk.putBack')).toBeNull());
    expect(await screen.findByText('Sparepart dikembalikan ke stok.')).toBeTruthy();
    await waitFor(() => expect(section.textContent).toContain('Belum ada sparepart.'));
  });

  it('picks the part a scanner types into Ambil sparepart, with the search focused', async () => {
    await renderApp(OWNER);
    fireEvent.click(await screen.findByText('Maria Kogoya'));
    const section = await screen.findByTestId('repair.desk.ticket.parts');
    fireEvent.click(within(section).getByTestId('repair.desk.ticket.parts.take'));
    await screen.findByTestId('inventory.desk.take');
    const search = byTestId('inventory.desk.take.search');
    await waitFor(() => expect(document.activeElement).toBe(search));
    fireEvent.change(search, { target: { value: '6941059648208' } });
    fireEvent.keyDown(search, { key: 'Enter' });
    const picked = await screen.findByTestId('inventory.desk.take.picked');
    expect(picked.textContent).toContain('Baterai Xiaomi Redmi 9/Note 9 Original');
    // The scanner's Enter picks; it never takes on its own.
    expect(screen.getByTestId('inventory.desk.take')).toBeTruthy();
  });

  it('shows the parts on a servisan the technician may not change, without Ambil', async () => {
    await renderApp();
    await switchTo('Budi Santoso');
    // Petrus Yikwa's servisan is Yosua's: Budi sees its parts but cannot take for it.
    fireEvent.change(byTestId('repair.desk.board.search'), { target: { value: 'Petrus' } });
    fireEvent.click(await screen.findByText('Petrus Yikwa'));
    await screen.findByTestId('repair.desk.ticket.customer');
    expect(screen.queryByTestId('repair.desk.ticket.parts.take')).toBeNull();
  });

  it('keeps Ambil sparepart under Lainnya once the phone went home: a correction, not work', async () => {
    await renderApp(OWNER);
    const tab = await screen.findByTestId('repair.desk.board.views.returned');
    fireEvent.mouseDown(tab, { button: 0 });
    fireEvent.click(tab);
    fireEvent.click(await screen.findByText('Yakob Tabuni'));
    await screen.findByTestId('repair.desk.ticket.customer');
    expect(screen.queryByTestId('repair.desk.ticket.parts.take')).toBeNull();
    fireEvent.pointerDown(await screen.findByTestId('repair.desk.ticket.more'), {
      button: 0,
      pointerType: 'mouse',
    });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Ambil sparepart' }));
    await screen.findByTestId('inventory.desk.take');
  });

  it('offers no Ambil sparepart on a cancelled servisan, even to an owner', async () => {
    await renderApp(OWNER);
    fireEvent.change(byTestId('repair.desk.board.search'), { target: { value: 'Lince' } });
    fireEvent.click(await screen.findByText('Lince Wakerkwa'));
    await screen.findByTestId('repair.desk.ticket.customer');
    // Its parts list is gone too: nothing out on it, and nothing more to take.
    await waitFor(() => expect(screen.queryByTestId('repair.desk.ticket.parts')).toBeNull());
    expect(screen.queryByTestId('repair.desk.ticket.parts.take')).toBeNull();
  });

  it('lets only owners download Barang as Excel, holding just what the search shows', async () => {
    await renderApp();
    await openParts();
    expect(screen.queryByTestId('inventory.desk.table.download')).toBeNull();

    await switchTo(OWNER);
    await openParts();
    const saved: { name: string; type: string }[] = [];
    URL.createObjectURL = vi.fn((blob: Blob) => {
      saved.push({ name: '', type: blob.type });
      return 'blob:excel';
    });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      const last = saved.at(-1);
      if (last !== undefined) last.name = this.download;
    });
    try {
      await searchFor('Redmi 9', /Redmi 9/);
      const rows = within(byTestId('inventory.desk.table')).queryAllByTestId(
        /^inventory\.desk\.table\.check\./,
      ).length;
      fireEvent.click(byTestId('inventory.desk.table.download'));
      await waitFor(() => expect(saved).toHaveLength(1));
      expect(saved[0]?.type).toBe(
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      expect(saved[0]?.name).toMatch(/^Barang .*\.xlsx$/);
      expect(
        await screen.findByText(new RegExp(`Excel \\(${String(rows)} baris\\) disimpan`)),
      ).toBeTruthy();
    } finally {
      click.mockRestore();
    }
  });
});
