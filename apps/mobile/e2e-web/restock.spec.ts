/**
 * "Buat pesanan dari Perlu dipesan" through the real phone screens, over the in-memory demo: the parts
 * to order, grouped by where each comes from, become one order draft per supplier and one request
 * per store.
 *
 * HONEST CEILING: a browser approximation. A real device font is device QA.
 */
import { expect, shoot, test } from './qa';
import { toServisan } from './shell.js';

test('the parts running low become an order draft per supplier', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await page.getByTestId('shell-tabs.items').first().click();
  await page.getByTestId('items.sections.orders').first().click();
  await page.getByTestId('purchasing.orders.restock').first().click();
  const group = page.locator('[data-testid^="purchasing.restock.group."]').first();
  await expect(group).toContainText('Mitra Ponsel Jayapura');
  await expect(group).toContainText('sudah dipesan');
  // A part Toko Jayapura sends is asked of that store in the same step.
  await expect(page.getByTestId('purchasing.restock.ask.store-jayapura')).toContainText(
    'Konektor cas micro USB universal',
  );
  // What another store has lying still is asked of it, with one tap to the supplier and back.
  const idle = page.locator('[data-testid^="purchasing.restock.ask."][data-testid$=".swap"]');
  const back = idle.filter({ hasText: 'Mitra Ponsel Jayapura' });
  await expect(back).toHaveCount(1);
  await back.click();
  await expect(back).toHaveCount(0);
  await group.getByText(/^Minta\s4\sdari/).click();
  await expect(back).toHaveCount(1);
  await shoot(page, 'restock', 'phone-01-plan');
  // A count changed, and a part left out and taken back in.
  const line = group.locator('[data-testid*=".line."][data-testid$=".leave"]').first();
  const id = (await line.getAttribute('data-testid'))!.replace(/\.leave$/, '');
  await page.getByTestId(`${id}.qty.increase`).first().click();
  await line.click();
  await expect(page.getByTestId(id)).toContainText('Tidak ikut dibuat');
  await shoot(page, 'restock', 'phone-03-left-out');
  await page.getByTestId(`${id}.back`).first().click();
  await page
    .getByText(/^Buat pesanan dan\spermintaan$/)
    .last()
    .click();
  await expect(page.getByTestId('toast').filter({ visible: true })).toContainText(
    '1 draf pesanan dibuat. 1 permintaan barang dikirim.',
  );
  const drafts = page
    .locator('[data-testid^="purchasing.orders.row."]')
    .filter({ hasText: 'Mitra Ponsel Jayapura' })
    .filter({ hasText: 'Draf' });
  await expect(drafts.first()).toBeVisible();
});

test('"Pesan semua" on Perlu dipesan opens the same step in Belanja', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await page.getByTestId('shell-tabs.items').first().click();
  await page.getByTestId('items.sections.stock').first().click();
  await page.getByTestId('inventory.list.filter').first().click();
  await page.getByTestId('inventory.filterStep.stock.low').click();
  await page.getByTestId('inventory.filterStep.primary').click();
  await page.getByTestId('inventory.list.orderLow').first().click();
  await expect(page.locator('[data-testid^="purchasing.restock.group."]').first()).toContainText(
    'Mitra Ponsel Jayapura',
  );
  await shoot(page, 'restock', 'phone-02-from-list');
});

test('a part with no source is given a supplier, and back keeps what was filled in', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await page.getByTestId('shell-tabs.items').first().click();
  await page.getByTestId('items.sections.orders').first().click();
  await page.getByTestId('purchasing.orders.restock').first().click();
  // Only Toko Jayapura has it, and no supplier ever brought it: not asked there, it has no source.
  await page.getByText('Jangan minta dari Toko Jayapura').first().click();
  const pick = page.locator(
    '[data-testid^="purchasing.restock.unknown.line."][data-testid$=".supplier"]',
  );
  await pick.first().click();
  await shoot(page, 'restock', 'phone-04-supplier');
  await page.getByRole('button', { name: 'Kembali' }).filter({ visible: true }).first().click();
  await expect(pick.first()).toBeVisible();
  await pick.first().click();
  await page.locator('[data-testid^="purchasing.restock.pick.sup-"]').first().click();
  await expect(page.getByText('Ganti supplier').first()).toBeVisible();
  await shoot(page, 'restock', 'phone-05-supplier-given');
});
