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
  // A count that is no number: the line over the button leads back to the box.
  const box = page.getByTestId('inventory.countStep.counted.input');
  await box.fill('8991234567890');
  await box.blur();
  await page.getByTestId('inventory.countStep.showMissing').click();
  await expect(page.getByTestId('ui.askRing')).toBeVisible();
  await shoot('count-asked');
  await box.fill(String(recorded));
  await box.blur();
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

test("a part used fast is to order: what to order, how long it lasts, and the owner's number", async ({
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
  // iPhone 11 screens used fast in the last weeks and none left: to order, and it says how many.
  const lcd = page
    .locator('[data-testid^="inventory.list.row."]')
    .filter({ hasText: /^LCD .*iPhone 11/ })
    .first();
  await expect(lcd).toBeVisible();
  await expect(lcd.locator('[data-testid$=".fact"]')).toHaveText(/^Pesan\s\d+\W+Stok\W+habis$/u);
  // Ordering is the step to take here.
  await expect(page.getByTestId('inventory.list.orderLow').first()).toHaveText('Pesan semua');
  // A part this store already asked another store for says so, so nobody asks twice.
  await expect(page.getByText(/\d+ sudah\sdiminta/).first()).toBeVisible();
  await page
    .getByText(/\d+ sudah\sdiminta/)
    .first()
    .scrollIntoViewIfNeeded();
  await shoot('low-list');
  await lcd.click();
  const reorder = page.getByTestId('inventory.part.reorder');
  await expect(reorder).toContainText(/^Pesan \d+/);
  await expect(reorder).toContainText(/Terpakai\W+\d+\W+dalam\W+60\W+hari/u);
  await expect(page.getByTestId('inventory.part.low')).toContainText('Stok habis');
  await shoot('part-low');

  // "Jangan dipesan lagi": the part leaves Perlu dipesan.
  await page.getByTestId('inventory.part.reorder.edit').click();
  await page.waitForTimeout(400);
  await shoot('reorder-sheet');
  await page.getByTestId('inventory.part.reorderSheet.never').click();
  await page.getByTestId('inventory.part.reorderSheet.save').click();
  await expect(reorder).toContainText('Tidak dipesan lagi');
  await expect(page.getByTestId('inventory.part.low')).toHaveCount(0);
  await shoot('part-never');

  // Back on Bolusi's number.
  await page.getByTestId('inventory.part.reorder.edit').click();
  await expect(page.getByTestId('inventory.part.reorderSheet.worked')).toBeVisible();
  await page.waitForTimeout(400);
  await shoot('reorder-sheet-set');
  await page.getByTestId('inventory.part.reorderSheet.worked').click();
  await expect(reorder).toContainText(/^Pesan \d+/);

  // Ordered from Toko Jayapura from now on, which takes 21 days; the store orders every 30 days.
  await expect(page.getByText('Pemesanan disimpan.')).toHaveCount(0, { timeout: 10_000 });
  await page.getByTestId('inventory.part.reorder.edit').click();
  const sheet = 'inventory.part.reorderSheet';
  // Stores and suppliers are more than a handful: the pick is searched by name.
  await page.getByTestId(`${sheet}.source.open`).click();
  await page.getByTestId(`${sheet}.sourcePick.search`).locator('input').fill('Jayapura');
  await shoot('reorder-source-pick');
  await page.getByTestId(`${sheet}.sourcePick.store:store-jayapura`).click();
  await page.getByTestId(`${sheet}.arrival.field`).fill('21');
  await page.getByTestId(`${sheet}.every.field`).fill('30');
  await page.waitForTimeout(400);
  await shoot('reorder-sheet-source');
  await page.getByTestId(`${sheet}.save`).click();
  await expect(reorder).toContainText(/Dari\W+Toko\W+Jayapura,\W+datang\W+dalam\W+21\W+hari/u);
});

test('parts sitting still are no longer ordered in one step, and come back from Tidak dipesan lagi', async ({
  page,
}) => {
  const shoot = (name: string) => check(page, 'parts', name);
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner');
  await page.getByTestId('shell-tabs.items').first().click();
  await page.getByTestId('items.sections.stock').first().click();
  await page.getByTestId('inventory.list.filter').first().click();
  await page.getByTestId('inventory.filterStep.stock.slow').click();
  await page.getByTestId('inventory.filterStep.primary').click();
  const rows = page.getByTestId(/^inventory\.list\.row\.[^.]+$/).filter({ visible: true });
  // Never moved first, then the ones that last moved long ago, each saying how long.
  await expect(rows.first().locator('[data-testid$=".fact"]')).toHaveText('Belum pernah keluar');
  const since = rows.filter({ hasText: /Tidak\Wkeluar\Wsejak/u });
  await expect(since.first()).toBeVisible();
  await since.first().scrollIntoViewIfNeeded();
  await shoot('slow-list');

  // Tick two, then "Jangan dipesan lagi" for both.
  const first = (await since.nth(0).boundingBox())!;
  await page.mouse.move(first.x + first.width / 2, first.y + first.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(700);
  await page.mouse.up();
  await since.nth(1).click();
  const bar = page.getByTestId('inventory.list.many');
  await expect(bar).toContainText('2 dipilih');
  await shoot('slow-ticked');
  const ids = await Promise.all([0, 1].map((n) => since.nth(n).getAttribute('data-testid')));
  await page.getByTestId('inventory.list.many.never').click();
  const toast = page.getByTestId('toast').filter({ visible: true });
  await expect(toast).toContainText('2 barang tidak dipesan lagi.');
  await expect(rows.filter({ hasText: 'Tidak dipesan lagi' })).toHaveCount(2);
  await shoot('slow-never');

  // On Tidak dipesan lagi, "Pesan lagi" puts one back.
  await page.getByTestId('inventory.list.filter').first().click();
  await page.getByTestId('inventory.filterStep.stock.notOrdered').click();
  await page.getByTestId('inventory.filterStep.primary').click();
  await expect(rows).toHaveCount(2);
  expect(await rows.evaluateAll((all) => all.map((row) => row.dataset['testid']))).toEqual(
    expect.arrayContaining(ids),
  );
  await shoot('not-ordered-list');
  const one = (await rows.nth(0).boundingBox())!;
  await page.mouse.move(one.x + one.width / 2, one.y + one.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(700);
  await page.mouse.up();
  await page.getByTestId('inventory.list.many.again').click();
  await expect(toast.last()).toContainText('1 barang masuk lagi ke Perlu dipesan.');
  await expect(rows).toHaveCount(1);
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
  // Typed wrong, it can be put right.
  await expect(page.getByTestId('inventory.part.cost.setOpening')).toHaveText('Ubah modal awal');
  await average.scrollIntoViewIfNeeded();
  await shoot('opening-set');
});
