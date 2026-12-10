/**
 * Koreksi stok on the phone: a matching count is recorded as a check, a lower count asks for its
 * reason in warning colour, and three counts in a row leave one toast, not a stack.
 * Screenshots go to `artifacts/parts/`.
 *
 * HONEST CEILING: a browser approximation. The real font scale and the system bars need the device.
 */
import { expect, shoot as check, test } from './qa';

test('counting a part three times records each, says a match as a match, and keeps one toast', async ({
  page,
}) => {
  const shoot = (name: string) => check(page, 'parts', name);
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner');
  await page.getByTestId('shell-tabs.items').first().click();
  await page.getByTestId('items.sections.stock').first().click();
  // Pindai beside the search leaves its placeholder one line, at a large font too (icon alone).
  await expect(page.getByTestId('inventory.list.scan').first()).toBeVisible();
  const lines = await page
    .getByTestId('inventory.list.search.placeholder')
    .first()
    .evaluate((el) => {
      const style = getComputedStyle(el);
      const text = el.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
      return Math.round(text / parseFloat(style.lineHeight));
    });
  expect(lines).toBe(1);
  await shoot('stock-list');
  await page.locator('[data-testid^="inventory.list.row."]').first().click();
  await expect(page.getByTestId('inventory.part.summary')).toBeVisible();
  const recorded = Number(await page.getByTestId('inventory.part.stock').innerText());

  // As recorded: one tap, and the toast says it matched.
  await page.getByTestId('inventory.part.count').click();
  await page.getByTestId('inventory.countStep.primary').click();
  await expect(page.locator('[data-testid="toast"]:visible')).toHaveText(/Stok cocok/);
  await shoot('count-match');

  // One more on the shelf.
  await page.getByTestId('inventory.part.count').click();
  await page.getByTestId('inventory.countStep.counted.increase').click();
  await page.getByTestId('inventory.countStep.primary').click();

  // One fewer: the difference reads as something to act on, and needs a reason.
  await page.getByTestId('inventory.part.count').click();
  await page.getByTestId('inventory.countStep.counted.decrease').click();
  await expect(page.getByTestId('inventory.countStep.counted.caption')).toHaveCSS(
    'font-weight',
    '600',
  );
  await page.getByTestId('inventory.countStep.note.field').fill('Satu pecah');
  await shoot('count-lower');
  await page.getByTestId('inventory.countStep.primary').click();

  await expect(page.getByTestId('inventory.part.stock')).toHaveText(String(recorded));
  await expect(page.locator('[data-testid="toast"]:visible')).toHaveCount(1);
  await expect(page.getByTestId('inventory.part.timeline')).toContainText(
    `Dicek, cocok: ${String(recorded)}`,
  );
  await page.getByTestId('inventory.part.history').scrollIntoViewIfNeeded();
  await shoot('part-history');
});

test('a part used fast runs low below its suggested minimum, and the owner changes it', async ({
  page,
}) => {
  const shoot = (name: string) => check(page, 'parts', name);
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner');
  await page.getByTestId('shell-tabs.items').first().click();
  await page.getByTestId('items.sections.stock').first().click();
  await page.getByTestId('inventory.list.filter').first().click();
  await page.getByTestId('inventory.filterStep.stock.low').click();
  await shoot('filter-low');
  await page.getByTestId('inventory.filterStep.primary').click();
  // Fourteen iPhone 11 screens this month suggest four, and none is left.
  await expect(page.getByText(/^LCD .*iPhone 11/).first()).toBeVisible();
  // A part this store already asked another store for says so, so nobody asks twice.
  await expect(page.getByText(/\d+ sudah diminta/).first()).toBeVisible();
  await page
    .getByText(/\d+ sudah diminta/)
    .first()
    .scrollIntoViewIfNeeded();
  await shoot('low-list');
  await page
    .getByText(/^LCD .*iPhone 11/)
    .first()
    .click();
  await expect(page.getByTestId('inventory.part.minimum')).toContainText('Minimum 4');
  await expect(page.getByTestId('inventory.part.minimum')).toContainText(/\d+ terpakai/);
  await expect(page.getByTestId('inventory.part.low')).toBeVisible();
  await shoot('part-low');

  await page.getByTestId('inventory.part.minimum.edit').click();
  // This store keeps none of these on the shelf: no minimum, so it is not running low.
  const field = page.getByTestId('inventory.part.minimumSheet.value.field');
  await expect(field).toHaveValue('4');
  await page.waitForTimeout(400);
  await shoot('minimum-sheet');
  await field.fill('0');
  await page.getByTestId('inventory.part.minimumSheet.save').click();
  await expect(page.getByTestId('inventory.part.minimum')).toContainText('Tidak dipantau');
  await expect(page.getByTestId('inventory.part.minimum')).toContainText('Diubah dari saran (4)');
  await expect(page.getByTestId('inventory.part.low')).toHaveCount(0);
  await shoot('part-minimum-set');

  // Back on the suggestion.
  await page.getByTestId('inventory.part.minimum.edit').click();
  await expect(page.getByTestId('inventory.part.minimumSheet.suggested')).toBeVisible();
  await page.waitForTimeout(400);
  await shoot('minimum-sheet-set');
  await page.getByTestId('inventory.part.minimumSheet.suggested').click();
  await expect(page.getByTestId('inventory.part.minimum')).toContainText('Minimum 4');
});

test('an owner gives counted stock with no buy price its opening cost', async ({ page }) => {
  const shoot = (name: string) => check(page, 'parts', name);
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner');
  await page.getByTestId('shell-tabs.items').first().click();
  await page.getByTestId('items.sections.stock').first().click();
  // Counted on the shelf, never bought through an order: no buy price yet.
  await page.getByTestId('inventory.list.search.field').first().fill('Kaca kamera belakang');
  await page.getByText('Kaca kamera belakang iPhone XR').first().click();
  const average = page.getByTestId('inventory.part.cost.average');
  await average.scrollIntoViewIfNeeded();
  await expect(average).toHaveText('Belum ada modal');
  await shoot('opening-offered');
  // "Isi modal awal" is the Modal section's own action; the form is a step of its own.
  await page.getByTestId('inventory.part.cost.setOpening').click();
  await expect(page.getByTestId('inventory.openingStep').first()).toBeVisible();
  await shoot('opening-step');
  await page.getByTestId('inventory.openingStep.amount.field').first().fill('150000');
  await page.getByTestId('inventory.openingStep.primary').last().click();
  await expect(average).toHaveText('Rp 150.000/pcs');
  await expect(page.getByTestId('inventory.part.cost.setOpening')).toHaveCount(0);
  await average.scrollIntoViewIfNeeded();
  await shoot('opening-set');
});
