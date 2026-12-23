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
