/**
 * Stock opname driven through the real phone screens in a browser, over the in-memory demo
 * (`packages/modules/src/inventory/opname/demo.ts`): an owner opens the store's open opname,
 * counts parts one after another, types a printed sheet in, sends a count back, ends the counting,
 * approves, and starts the next one. A screenshot per screen, checked against the design guide.
 *
 * HONEST CEILING: a browser approximation. The camera scan, the print dialog and the hardware
 * back are device QA.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { toServisan } from './shell.js';

const SIZES = {
  phone: { width: 360, height: 640 },
  tablet: { width: 800, height: 1280 },
  landscape: { width: 960, height: 600 },
} as const;

const shoot = (page: Page, name: string) => check(page, 'opname', name);

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();

async function openOpnames(page: Page): Promise<void> {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await tap(page, 'shell-tabs.items');
  await tap(page, 'items.sections.opname');
  await expect(page.getByTestId('inventory.opname')).toBeVisible();
}

/** The open opname: it is listed first. */
async function openCurrent(page: Page): Promise<void> {
  await page.locator('[data-testid^="inventory.opname.row."]').first().click();
  await expect(page.getByTestId('inventory.opname.detail.stage')).toContainText('Sedang dihitung');
}

const countRows = (page: Page) => page.locator('[data-testid^="inventory.opname.count.line."]');

/**
 * The part typed in from the paper sheet sold between its printing and its typing in: it is counted
 * again on the phone before the counting can end. Leaves the opname's detail open.
 */
async function recountChanged(page: Page, shot?: string): Promise<void> {
  await tap(page, 'inventory.opname.detail.count');
  await tap(page, 'inventory.opname.count.filter.recount');
  const changed = countRows(page).first();
  await expect(changed).toBeVisible();
  if (shot !== undefined) await shoot(page, shot);
  const changedId = (await changed.getAttribute('data-testid'))!;
  await changed.click();
  await page.getByTestId('inventory.opname.countPart.qty.input').fill('1');
  const goOn = page.getByTestId('inventory.opname.countPart.goOn');
  if (await goOn.isVisible()) await goOn.click();
  await tap(page, 'inventory.opname.countPart.primary');
  await expect(page.getByTestId('inventory.opname.count')).toBeVisible();
  await expect(page.getByTestId(changedId)).toHaveCount(0);
  await page.getByRole('button', { name: 'Kembali' }).first().click();
  await expect(page.getByTestId('inventory.opname.detail.stage')).toBeVisible();
}

for (const [size, viewport] of Object.entries(SIZES)) {
  test(`the opnames and the open one read at a glance (${size})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await openOpnames(page);
    await shoot(page, `${size}-01-list`);
    await openCurrent(page);
    // Blind while it is counted: how far it is off is read in Periksa.
    await expect(page.getByTestId('inventory.opname.detail.totals')).toHaveCount(0);
    await shoot(page, `${size}-02-detail`);
    await tap(page, 'inventory.opname.detail.count');
    await expect(countRows(page).first()).toBeVisible();
    await shoot(page, `${size}-03-sheet`);
  });
}

test('parts are counted one after another, blind', async ({ page }) => {
  await openOpnames(page);
  await openCurrent(page);
  await tap(page, 'inventory.opname.detail.count');
  await tap(page, 'inventory.opname.count.filter.uncounted');
  const first = countRows(page).first();
  const firstId = (await first.getAttribute('data-testid'))!;
  await first.click();
  await expect(page.getByTestId('inventory.opname.countPart')).toBeVisible();
  // Blind: nothing on the step says what the store should have.
  await expect(page.getByTestId('inventory.opname.countPart.body')).not.toContainText('Stok');
  // Nothing is counted until someone says so: an untouched part has nothing to save.
  const amount = page.getByTestId('inventory.opname.countPart.qty.input');
  const save = page.getByTestId('inventory.opname.countPart.primary');
  await expect(amount).toHaveValue('');
  await expect(save).toBeDisabled();
  await shoot(page, 'phone-04b-count-empty');
  // A scanned barcode is refused as it stands, never cut to the largest count.
  await amount.fill('8991234567890');
  await amount.blur();
  await expect(save).toBeDisabled();
  await expect(page.getByTestId('inventory.opname.countPart.qty.caption')).toContainText('barcode');
  await shoot(page, 'phone-04c-count-refused');
  await tap(page, 'inventory.opname.countPart.showMissing');
  await expect(page.getByTestId('ui.askRing')).toBeVisible();
  await expect(page.getByTestId('inventory.opname.countPart.qty')).toBeInViewport({ ratio: 1 });
  await shoot(page, 'phone-04d-count-asked');
  // One digit too many shows whole: cut, it reads as a count someone could mean.
  await amount.fill('123456');
  await amount.blur();
  await shoot(page, 'phone-04e-count-too-many');
  await amount.fill('');
  await amount.blur();
  await tap(page, 'inventory.opname.countPart.none');
  await expect(amount).toHaveValue('0');
  await tap(page, 'inventory.opname.countPart.qty.increase');
  await tap(page, 'inventory.opname.countPart.qty.increase');
  await shoot(page, 'phone-04-count');
  const nextName = (await page.getByTestId('inventory.opname.countPart.goOn').innerText())
    .split('Berikutnya: ')[1]!
    .trim();
  await tap(page, 'inventory.opname.countPart.primary');
  // On to the next part straight away, the one the list showed after it.
  await expect(page.getByTestId('inventory.opname.countPart.name')).toHaveText(nextName);
  await page.getByTestId('inventory.opname.countPart.qty.input').fill('7');
  // With "next" off, saving goes back to the sheet.
  await tap(page, 'inventory.opname.countPart.goOn');
  await tap(page, 'inventory.opname.countPart.primary');
  await expect(page.getByTestId('inventory.opname.count')).toBeVisible();
  await tap(page, 'inventory.opname.count.filter.all');
  await expect(page.getByTestId(`${firstId}.count`)).toHaveText('2');
  await shoot(page, 'phone-05-counted');
});

test('Rusak pieces of a part get a box of their own', async ({ page }) => {
  await openOpnames(page);
  await openCurrent(page);
  await tap(page, 'inventory.opname.detail.count');
  const first = countRows(page).first();
  const firstId = (await first.getAttribute('data-testid'))!;
  await first.click();
  // Kept apart: no Rusak box until someone opens it.
  await expect(page.getByTestId('inventory.opname.countPart.rusak')).toHaveCount(0);
  await page.getByTestId('inventory.opname.countPart.qty.input').fill('3');
  await tap(page, 'inventory.opname.countPart.rusakAdd');
  await tap(page, 'inventory.opname.countPart.rusak.increase');
  await expect(page.getByTestId('inventory.opname.countPart.rusak.input')).toHaveValue('1');
  await shoot(page, 'phone-04a-count-rusak');
  await tap(page, 'inventory.opname.countPart.goOn');
  await tap(page, 'inventory.opname.countPart.primary');
  await expect(page.getByTestId(firstId)).toContainText('Rusak 1');
});

test('search finds a part by name', async ({ page }) => {
  await openOpnames(page);
  await openCurrent(page);
  await tap(page, 'inventory.opname.detail.count');
  const name = (await countRows(page).nth(2).innerText()).split('\n')[0]!;
  await page.getByTestId('inventory.opname.count.search.field').fill(name);
  await expect(countRows(page).first()).toContainText(name);
  await shoot(page, 'phone-06-search');
});

test('a printed sheet is typed in', async ({ page }) => {
  await openOpnames(page);
  await openCurrent(page);
  await tap(page, 'inventory.opname.detail.typePaper');
  await expect(page.getByTestId('inventory.opname.paper')).toBeVisible();
  await shoot(page, 'phone-07-papers');
  await page.locator('[data-testid^="inventory.opname.paper.sheet."]').first().click();
  await expect(page.getByTestId('inventory.opname.count.typing')).toBeVisible();
  await shoot(page, 'phone-08-typing');
  await page.getByText('Hitung langsung', { exact: true }).first().click();
  await expect(page.getByTestId('inventory.opname.count.typing')).toHaveCount(0);
});

for (const [size, viewport] of Object.entries(SIZES)) {
  test(`a printed sheet is filled from a photo of it (${size})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await openOpnames(page);
    await openCurrent(page);
    await tap(page, 'inventory.opname.detail.typePaper');
    await page.locator('[data-testid^="inventory.opname.paper.sheet."]').first().click();
    await shoot(page, `${size}-08b-typing`);
    await tap(page, 'inventory.opname.count.fromPhoto');
    await expect(page.getByTestId('inventory.opname.scan.row.10')).toBeVisible();
    // The row read unclearly shows its strip of the photo, why, and boxes to type what it says.
    await expect(page.getByTestId('inventory.opname.scan.row.5.strip')).toBeVisible();
    await shoot(page, `${size}-09-scan`);
    await tap(page, 'inventory.opname.scan.filter.check');
    await shoot(page, `${size}-09b-scan-check`);
    // Typed key by key: the row stays open and listed past the first digit, until "Selesai".
    const typed = page.getByTestId('inventory.opname.scan.row.5.count.field');
    await typed.click();
    // The field selects what it holds just after the focus, later than a scripted key can come.
    await expect
      .poll(() => typed.evaluate((el: HTMLInputElement) => el.selectionEnd! - el.selectionStart!))
      .toBeGreaterThan(0);
    await page.keyboard.type('12');
    await expect(typed).toHaveValue('12');
    await shoot(page, `${size}-09c-scan-typed`);
    await tap(page, 'inventory.opname.scan.row.5.done');
    await expect(page.getByTestId('inventory.opname.scan.row.5')).toHaveCount(0);
    await tap(page, 'inventory.opname.scan.filter.all');
    await page.getByTestId('inventory.opname.scan.row.5').scrollIntoViewIfNeeded();
    await shoot(page, `${size}-10-scan-unclear`);
    // The part sold since the sheet was printed is counted again on the shelf, not off the sheet.
    await expect(page.getByTestId('inventory.opname.scan')).toContainText(
      'Hitung ulang di toko, bukan dari lembar ini',
    );
    await expect(page.getByTestId('inventory.opname.scan.primary')).toContainText(
      'Simpan 11 baris',
    );
    await tap(page, 'inventory.opname.scan.primary');
    await expect(
      page.getByRole('alert').filter({ hasText: 'Hitungan dari foto disimpan' }),
    ).toBeVisible();
    await shoot(page, `${size}-11-scan-saved`);
    // The filled sheet stays with the opname, for whoever checks it.
    await page.getByRole('button', { name: 'Kembali' }).last().click();
    const kept = page.getByTestId('inventory.opname.detail.sheetPhotos');
    await expect(kept).toContainText('1 foto');
    await kept.scrollIntoViewIfNeeded();
    await shoot(page, `${size}-12-sheet-photos`);
    await kept.click();
    await expect(page.getByText(/^Difoto /).first()).toBeVisible();
    await shoot(page, `${size}-13-sheet-photo`);
  });
}

test('the print step offers what to print', async ({ page }) => {
  await openOpnames(page);
  await openCurrent(page);
  await tap(page, 'inventory.opname.detail.print');
  await expect(page.getByTestId('inventory.opname.print.which.all')).toBeVisible();
  await shoot(page, 'phone-09-print');
});

test('a count is sent back, and the counting does not end before it is counted again', async ({
  page,
}) => {
  await openOpnames(page);
  await openCurrent(page);
  await tap(page, 'inventory.opname.detail.review');
  await tap(page, 'inventory.opname.review.filter.all');
  // A part with Rusak pieces has a line for them, apart from its stock.
  await expect(
    page.locator('[data-testid$=":rusak"]').filter({ hasText: 'Rusak' }).first(),
  ).toBeVisible();
  await shoot(page, 'phone-10-review');
  const counted = page
    .locator('[data-testid^="inventory.opname.review.line."][role="checkbox"]')
    .first();
  await counted.click();
  await expect(page.getByTestId('inventory.opname.review.bulk')).toBeVisible();
  await shoot(page, 'phone-11-review-picked');
  await tap(page, 'inventory.opname.review.recount');
  await expect(page.getByTestId('inventory.opname.recount')).toBeVisible();
  await tap(page, 'inventory.opname.recount.primary');
  await expect(page.getByTestId('toast').filter({ visible: true })).toContainText(
    'Hitung ulang diminta.',
  );

  // Ended now, nobody could count it any more: the parts still to recount open instead.
  await tap(page, 'inventory.opname.detail.submit');
  await expect(page.getByText('Lihat barangnya', { exact: true }).last()).toBeInViewport({
    ratio: 1,
  });
  await shoot(page, 'phone-12-submit-waiting');
  await page.getByText('Lihat barangnya', { exact: true }).last().click();
  await expect(page.getByTestId('inventory.opname.count')).toBeVisible();
  await expect(countRows(page)).toHaveCount(2);
  await shoot(page, 'phone-13-recounts');
});

test('the only one who counts recounts their own part, and the review says so', async ({
  page,
}) => {
  await openOpnames(page);
  await openCurrent(page);
  await tap(page, 'inventory.opname.detail.count');
  await tap(page, 'inventory.opname.count.filter.uncounted');
  const row = countRows(page).first();
  const itemId = (await row.getAttribute('data-testid'))!.split('.').at(-1)!;
  const count = async (qty: string, shot?: string) => {
    if (shot !== undefined) await shoot(page, `${shot}-row`);
    await page.getByTestId(`inventory.opname.count.line.${itemId}`).first().click();
    if (shot !== undefined) await shoot(page, shot);
    await page.getByTestId('inventory.opname.countPart.qty.input').fill(qty);
    // "Lanjut ke barang berikutnya" is on until turned off, and stays as left.
    if (shot === undefined) await tap(page, 'inventory.opname.countPart.goOn');
    await tap(page, 'inventory.opname.countPart.primary');
    await expect(page.getByTestId('inventory.opname.count')).toBeVisible();
    await page.getByRole('button', { name: 'Kembali' }).first().click();
  };
  await count('1');
  await tap(page, 'inventory.opname.detail.review');
  await tap(page, 'inventory.opname.review.filter.all');
  await page.getByTestId(`inventory.opname.review.line.${itemId}`).first().click();
  await tap(page, 'inventory.opname.review.recount');
  await shoot(page, 'phone-17-ask');
  await tap(page, 'inventory.opname.recount.primary');

  await tap(page, 'inventory.opname.detail.count');
  await tap(page, 'inventory.opname.count.filter.recount');
  await count('2', 'phone-18-own-recount');
  await tap(page, 'inventory.opname.detail.review');
  await tap(page, 'inventory.opname.review.filter.changed');
  await expect(
    page.getByTestId(`inventory.opname.review.line.${itemId}.sameCounter`),
  ).toContainText('Dihitung orang yang sama');
  await shoot(page, 'phone-19-same-counter');
  await page.getByRole('button', { name: 'Kembali' }).first().click();

  await recountChanged(page);
  await tap(page, 'inventory.opname.detail.submit');
  await page.getByText('Selesai hitung', { exact: true }).last().click();
  await tap(page, 'inventory.opname.detail.approve');
  await expect(page.getByTestId('inventory.opname.approve.caution')).toContainText(
    'dihitung ulang oleh orang yang sama.',
  );
  await shoot(page, 'phone-20-approve-same-counter');
});

test('a paper line that changed is counted again before the counting ends', async ({ page }) => {
  await openOpnames(page);
  await openCurrent(page);
  await expect(page.getByTestId('inventory.opname.detail.count')).toContainText(
    '1 barang perlu dihitung ulang',
  );
  await recountChanged(page, 'phone-11b-recount-changed');
  await tap(page, 'inventory.opname.detail.submit');
  await page.getByText('Selesai hitung', { exact: true }).last().click();
  await expect(page.getByTestId('inventory.opname.detail.stage')).toContainText(
    'Menunggu persetujuan',
  );
});

test('the owner approves, and the next opname starts', async ({ page }) => {
  await openOpnames(page);
  await openCurrent(page);
  await recountChanged(page);
  await tap(page, 'inventory.opname.detail.submit');
  await page.getByText('Selesai hitung', { exact: true }).last().click();
  await expect(page.getByTestId('inventory.opname.detail.stage')).toContainText(
    'Menunggu persetujuan',
  );
  // Perlu dicek lists it for the owner, and opens it.
  await page.getByRole('button', { name: 'Kembali' }).first().click();
  await page.getByRole('tab', { name: 'Perlu dicek' }).click();
  const waiting = page.getByTestId('attention.list.opnameWaiting');
  await expect(waiting).toContainText('Stok opname menunggu persetujuan');
  await waiting.scrollIntoViewIfNeeded();
  await shoot(page, 'phone-14a-attention');
  await waiting.click();
  await expect(page.getByTestId('inventory.opname.detail.stage')).toContainText(
    'Menunggu persetujuan',
  );
  await tap(page, 'inventory.opname.detail.approve');
  await expect(page.getByTestId('inventory.opname.approve.adjust')).toContainText('disesuaikan');
  await shoot(page, 'phone-14-approve');
  await tap(page, 'inventory.opname.approve.primary');
  await expect(page.getByTestId('toast').filter({ visible: true })).toContainText(
    'Stok opname disetujui.',
  );
  await expect(page.getByTestId('inventory.opname.detail.stage')).toContainText('Disetujui');
  await shoot(page, 'phone-15-approved');

  // The stock it changed names it in the item's history, and opens it from there.
  await page.getByRole('button', { name: 'Kembali' }).first().click();
  await page.getByTestId('items.sections.stock').filter({ visible: true }).click();
  await page.getByTestId('inventory.list.search.field').first().fill('redmi note 10');
  await page
    .locator('[data-testid^="inventory.list.row."]')
    .filter({ hasText: 'LCD Xiaomi Redmi Note 10' })
    .first()
    .click();
  const counted = page
    .getByTestId(/^inventory\.part\.timeline\.entry\..+\.open$/)
    .filter({ hasText: 'opname' })
    .first();
  await counted.scrollIntoViewIfNeeded();
  await shoot(page, 'phone-15a-item-history');
  await counted.click();
  await expect(page.getByTestId('inventory.opname.detail.stage')).toContainText('Disetujui');
  // Back returns to the item, then to the search it was found by.
  await page.getByTestId('inventory.opname.detail.back').first().click();
  await expect(counted).toBeVisible();
  await page.getByTestId('inventory.part.back').first().click();
  await expect(page.getByTestId('inventory.list.search.field').first()).toHaveValue(
    'redmi note 10',
  );
  await page.getByTestId('items.sections.opname').filter({ visible: true }).click();

  await tap(page, 'inventory.opname.new');
  await expect(page.getByTestId('inventory.opname.start')).toBeVisible();
  await tap(page, 'inventory.opname.start.what.pick');
  await expect(page.getByTestId('inventory.opname.start.primaryHint')).toBeVisible();
  await tap(page, 'inventory.opname.start.showMissing');
  await expect(page.getByTestId('ui.askRing')).toBeVisible();
  await shoot(page, 'phone-15-start-asked');
  await page.locator('[data-testid^="inventory.opname.start.category."]').first().click();
  await shoot(page, 'phone-16-start');
  await tap(page, 'inventory.opname.start.primary');
  await expect(page.getByTestId('inventory.opname.detail.stage')).toContainText('Sedang dihitung');
});
