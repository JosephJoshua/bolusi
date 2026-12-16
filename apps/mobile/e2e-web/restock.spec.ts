/**
 * "Buat pesanan dari Perlu dipesan" through the real phone screens, over the in-memory demo: the parts
 * running low, grouped by the supplier each was last ordered from, become one order draft each.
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
  await shoot(page, 'restock', 'phone-01-plan');
  await page
    .getByText(/^Buat 1 draf pesanan$/)
    .last()
    .click();
  await expect(page.getByTestId('toast').filter({ visible: true })).toContainText(
    '1 draf pesanan dibuat.',
  );
  const drafts = page
    .locator('[data-testid^="purchasing.orders.row."]')
    .filter({ hasText: 'Mitra Ponsel Jayapura' })
    .filter({ hasText: 'Draf' });
  await expect(drafts.first()).toBeVisible();
});
