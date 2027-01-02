/**
 * Belanja driven through the real phone screens in a browser, over the in-memory demo
 * (`packages/modules/src/purchasing/demo.tsx`): an owner orders parts from a supplier and receives
 * them in the Barang tab, and a technician is offered only the stock. A screenshot per flow into `artifacts/purchasing/`.
 *
 * HONEST CEILING: a browser approximation. WhatsApp, the share sheet and the camera scan are device QA.
 */
import type { Page } from '@playwright/test';

import { expect, sheetUp, shoot as check, test } from './qa';
import { toServisan } from './shell.js';

const shoot = (page: Page, name: string) => check(page, 'purchasing', name);

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();

async function openItems(page: Page, role: 'owner' | 'counter' | 'technician'): Promise<void> {
  await page.goto(`/?screen=repair&state=${role}`);
  await toServisan(page);
  await tap(page, 'shell-tabs.items');
}

/** Belanja: the second section of the Barang tab. */
async function openBuying(page: Page): Promise<void> {
  await openItems(page, 'owner');
  await tap(page, 'items.sections.orders');
}

/** The order row whose text holds `text`. */
const rowWith = (page: Page, text: string) =>
  page.locator('[data-testid^="purchasing.orders.row."]').filter({ hasText: text }).first();

test('the search row opens at its own height, so nothing under it moves as a finger lands', async ({
  page,
}) => {
  // Every height the row is ever laid out at, the first frame's included.
  await page.addInitScript(() => {
    const heights: number[] = [];
    Object.assign(window, { searchRowHeights: heights });
    const sizes = new ResizeObserver((entries) => {
      for (const entry of entries)
        if (entry.contentRect.height > 0) heights.push(Math.round(entry.contentRect.height));
    });
    const seen = new Set<Element>();
    new MutationObserver(() => {
      document.querySelectorAll('[data-testid="purchasing.orders.tools"]').forEach((row) => {
        if (seen.has(row)) return;
        seen.add(row);
        sizes.observe(row);
      });
    }).observe(document, { childList: true, subtree: true });
  });
  await openBuying(page);
  await expect(rowWith(page, 'Diterima sebagian')).toBeVisible();
  const heights = () =>
    page.evaluate(
      () => (window as unknown as { searchRowHeights: readonly number[] }).searchRowHeights,
    );
  await expect.poll(async () => (await heights()).length).toBeGreaterThan(0);
  expect(new Set(await heights()).size, `heights ${(await heights()).join(', ')}`).toBe(1);
});

test('an owner orders a part from a supplier and places it', async ({ page }) => {
  await openBuying(page);
  await expect(rowWith(page, 'Diterima sebagian')).toBeVisible();

  await tap(page, 'purchasing.orders.new');
  // Nothing to save until there is a supplier and a part.
  await expect(page.getByText('Pilih supplier dan barang dulu.')).toBeVisible();
  // The line leads to the part it is about: the supplier first, then the parts.
  await tap(page, 'purchasing.form.showMissing');
  await shoot(page, '01a-supplier-asked');
  await tap(page, 'purchasing.form.supplier.open');
  await tap(page, 'purchasing.supplierPick.sup-2');
  await tap(page, 'purchasing.form.primaryMissing');
  await shoot(page, '01b-parts-asked');
  await tap(page, 'purchasing.form.addPart');
  await page.locator('[data-testid^="purchasing.pick.choice."]').first().click();
  await expect(page.locator('[data-testid^="purchasing.form.line."]').first()).toBeVisible();
  await expect(page.getByTestId('purchasing.form.showMissing')).toHaveCount(0);
  await shoot(page, '01-form');
  await page.getByText('Pesan', { exact: true }).last().click();

  await expect(page.getByTestId('toast').filter({ visible: true })).toContainText(
    'Pesanan dibuat.',
  );
  await expect(page.getByTestId('purchasing.order.stage')).toContainText('Dipesan');
  // Sending to the supplier leads right after placing; receiving comes after.
  await expect(page.getByTestId('purchasing.order.sendPrimary')).toBeVisible();
  await shoot(page, '02-placed');
});

test('an order says which part and supplier keep coming back faulty, and is placed all the same', async ({
  page,
}) => {
  await openBuying(page);
  await tap(page, 'purchasing.orders.new');
  await tap(page, 'purchasing.form.supplier.open');
  await tap(page, 'purchasing.supplierPick.sup-3');
  await expect(page.getByTestId('purchasing.form.supplier.faulty')).toContainText(
    'Sparepartnya sering rusak: 7 dari 31 dalam 90 hari',
  );
  for (const words of ['Galaxy A14 KW', 'Redmi Note 10']) {
    await tap(page, 'purchasing.form.addPart');
    await page.getByTestId('purchasing.pick.search').locator('input').fill(words);
    await page
      .locator('[data-testid^="purchasing.pick.choice."]')
      .filter({ hasText: words.split(' KW')[0]! })
      .filter({ hasText: words.endsWith('KW') ? 'KW' : '' })
      .first()
      .click();
  }
  // Only the part it is about says so.
  const notes = page.locator('[data-testid^="purchasing.form.line."][data-testid$=".faulty"]');
  await expect(notes).toHaveCount(1);
  await expect(notes).toContainText('Sering rusak: 5 dari 18 dalam 90 hari');
  await shoot(page, '01c-often-faulty');
  await page.getByText('Pesan', { exact: true }).last().click();
  await expect(page.getByTestId('toast').filter({ visible: true })).toContainText(
    'Pesanan dibuat.',
  );
});

test('an owner adds a part that is not on the list yet, from the order itself', async ({
  page,
}) => {
  await openBuying(page);
  await tap(page, 'purchasing.orders.new');
  await tap(page, 'purchasing.form.supplier.open');
  await tap(page, 'purchasing.supplierPick.sup-2');
  await tap(page, 'purchasing.form.addPart');
  await page
    .getByTestId('purchasing.pick.search')
    .locator('input')
    .fill('Flexible volume Oppo A78');
  await expect(page.getByTestId('purchasing.pick.addNew')).toContainText(
    'Tambah barang baru “Flexible volume Oppo A78”',
  );
  // Once the search settles, the closest parts list above the offer.
  await expect(page.locator('[data-testid^="purchasing.pick.choice."]').first()).toContainText(
    /Oppo|volume/i,
  );
  await page.getByTestId('purchasing.pick.addNew').scrollIntoViewIfNeeded();
  await shoot(page, '01b-pick-add-new');
  await tap(page, 'purchasing.pick.addNew');
  // The name searched for is typed in already; saved, the new item is on the order.
  await expect(page.getByTestId('purchasing.newPart.name').locator('input')).toHaveValue(
    'Flexible volume Oppo A78',
  );
  await expect(page.getByTestId('purchasing.newPart.another')).toHaveCount(0);
  await shoot(page, '01c-new-part');
  await tap(page, 'purchasing.newPart.primary');
  await expect(
    page
      .locator('[data-testid^="purchasing.form.line."]')
      .filter({ hasText: 'Flexible volume Oppo A78' }),
  ).not.toHaveCount(0);
  await shoot(page, '01d-form-with-new-part');
});

test('receiving what came moves the order on and says the stock grew', async ({ page }) => {
  await openBuying(page);
  await rowWith(page, 'Diterima sebagian').click();
  await tap(page, 'purchasing.order.receive');
  // It starts at what is still to come, so a full delivery is one tap.
  await expect(page.getByText('Dipesan 4, sudah datang 1')).toBeVisible();
  await shoot(page, '03-receive');
  await page.getByTestId('purchasing.receive.primary').last().click();

  await expect(page.getByTestId('toast').filter({ visible: true })).toContainText(
    'Barang masuk ke stok.',
  );
  await expect(page.getByTestId('purchasing.order.stage')).toContainText('Diterima');
  await expect(page.getByTestId('purchasing.order.receive')).toHaveCount(0);
  await shoot(page, '04-received');
  await page.getByTestId('purchasing.order.costTotal').first().scrollIntoViewIfNeeded();
  await shoot(page, '04b-received-costs');
});

test('an owner voids a delivery recorded by mistake, with a reason', async ({ page }) => {
  await openBuying(page);
  await rowWith(page, 'Dipesan').click();
  // It came today; that delivery is the one recorded by mistake.
  await tap(page, 'purchasing.order.receive');
  await page.getByTestId('purchasing.receive.primary').last().click();
  await expect(page.getByTestId('purchasing.order.stage')).toContainText('Diterima');
  const toast = page.getByTestId('toast').filter({ visible: true });
  await expect(toast).toContainText('Barang masuk ke stok.');
  // The correction waits under "Lainnya", beside the next step; no red link on the page.
  await expect(page.getByTestId('purchasing.order.voidReceipt')).toHaveCount(0);
  await page.getByTestId('purchasing.order.costs').first().scrollIntoViewIfNeeded();
  await shoot(page, 'void-receipt-offered');
  await tap(page, 'purchasing.order.more.open');
  // One "Batalkan penerimaan"; with a single delivery it opens that delivery's step.
  const voidRow = page.getByTestId('purchasing.order.more.voidReceipt').first();
  await expect(voidRow).toContainText('Batalkan penerimaan');
  await shoot(page, 'void-receipt-more');
  await voidRow.click();
  await expect(page.getByTestId('purchasing.order.voidChoice')).toHaveCount(0);
  await expect(page.getByText('Batalkan penerimaan', { exact: true }).first()).toBeVisible();
  // Opening the step leaves the receive's toast behind.
  await expect(toast).toHaveCount(0);
  // When it came leads on its own line, whole; a step's header carries no account menu.
  await expect(page.getByTestId('purchasing.voidReceipt.reference').first()).toHaveText(
    /^[^ ]+\u00a0\d\d\.\d\d$/,
  );
  await expect(page.getByTestId('ui.avatarButton').filter({ visible: true })).toHaveCount(0);
  // Nothing is voided without a reason.
  await expect(page.getByText('Tulis alasan dulu.')).toBeVisible();
  await page.getByTestId('purchasing.voidReceipt.reason.field').first().fill('Salah pesanan');
  await expect(page.getByTestId('purchasing.voidReceipt.reference').first()).toBeInViewport();
  await shoot(page, 'void-receipt-step');
  await page.getByTestId('purchasing.voidReceipt.primary').last().click();

  await expect(toast).toContainText('Penerimaan dibatalkan.');
  await expect(page.getByTestId('purchasing.order.stage')).toContainText('Dipesan');
  // Its lines still count what came, now none of it.
  await expect(
    page.locator('[data-testid^="purchasing.order.line."][data-testid$=".qty"]').first(),
  ).toHaveText(/^0 dari \d+$/);
  await shoot(page, 'void-receipt-done-top');
  await page.getByTestId('purchasing.order.receipts').first().scrollIntoViewIfNeeded();
  const timeline = page.getByTestId('purchasing.order.timeline').first();
  await expect(timeline).toContainText('Penerimaan dibatalkan');
  await expect(timeline).toContainText('Alasan: Salah pesanan');
  await expect(timeline).toContainText(/Diterima: \d+\u00a0barang/);
  await expect(timeline).toContainText('Dibatalkan');
  await shoot(page, 'void-receipt-done');
});

test('a delivery whose parts already left says why it cannot be voided', async ({ page }) => {
  // Every battery it brought leaves the shelf.
  await openItems(page, 'owner');
  await tap(page, 'items.sections.stock');
  await page.getByTestId('inventory.list.search.field').first().fill('Baterai Redmi 9');
  await page.getByText('Baterai Xiaomi Redmi 9/Note 9 Original').first().click();
  await tap(page, 'inventory.part.toRusak');
  const more = page.getByTestId('inventory.rusakStep.qty.increase').first();
  while (await more.isEnabled()) await more.click();
  await tap(page, 'inventory.rusakStep.cause.store');
  await page.getByTestId('inventory.rusakStep.note.field').first().fill('Terendam air');
  await page.getByTestId('inventory.rusakStep.primary').last().click();
  await expect(page.getByTestId('inventory.rusakStep.cause')).toHaveCount(0);
  await page.getByRole('button', { name: 'Kembali', exact: true }).last().click();
  await tap(page, 'items.sections.orders');
  await page.getByTestId('purchasing.orders.filter').getByText('Selesai', { exact: true }).click();
  await rowWith(page, 'Mitra Ponsel Jayapura').click();
  // Its bill sets what its parts cost, so a price is changed there.
  const onBill = page.getByRole('button', { name: /^Ubah lewat tagihan/ }).first();
  await onBill.scrollIntoViewIfNeeded();
  await shoot(page, 'cost-from-bill');
  // Nothing else is left to do on it, so the action stands at the end of the page.
  await tap(page, 'purchasing.order.voidReceipt');
  // The reason, and nothing to press: what cannot be done has no button.
  await expect(page.getByTestId('purchasing.voidReceipt.blocked')).toBeVisible();
  await expect(page.getByTestId('purchasing.voidReceipt.reason.field')).toHaveCount(0);
  await expect(page.getByTestId('purchasing.voidReceipt.primary')).toHaveCount(0);
  await shoot(page, 'void-receipt-blocked');
});

test('with two deliveries standing, the owner picks which one to void', async ({ page }) => {
  await openBuying(page);
  await page.getByTestId('purchasing.orders.filter').getByText('Selesai', { exact: true }).click();
  await rowWith(page, 'Diterima lebih').click();
  // Everything came: the likeliest next step leads, "Lainnya" beside it, never alone.
  await expect(page.getByTestId('purchasing.order.fillPrice')).toBeVisible();
  await expect(page.getByTestId('purchasing.order.more.open')).toBeVisible();
  // The over-receipt banner's action sits beside its words at a third of the width at most, or
  // under them, so the words keep the banner's width.
  const over = page.getByTestId('purchasing.order.overHint');
  const [box, words, act] = await Promise.all([
    over.boundingBox(),
    over.getByTestId('purchasing.order.overHint.message').boundingBox(),
    over.getByTestId('purchasing.order.overHint.action').boundingBox(),
  ]);
  expect(box !== null && words !== null && act !== null).toBe(true);
  expect(act!.width <= box!.width / 3 || act!.y >= words!.y + words!.height - 1).toBe(true);
  await shoot(page, 'void-receipt-two-offered');
  await tap(page, 'purchasing.order.more.open');
  await expect(page.getByTestId('purchasing.order.more.voidReceipt')).toHaveCount(1);
  await tap(page, 'purchasing.order.more.voidReceipt');
  // Each delivery named by when it came, how many and who received it, newest first, what it brought under it.
  const sheet = page.getByTestId('purchasing.order.voidChoice.sheet');
  const choices = sheet.locator('[data-testid$=".primary"]');
  await expect(choices).toHaveCount(2);
  await expect(choices.first()).toHaveText(
    /^[^ ]+\u00a0\d\d\.\d\d\u00a0· 1\u00a0barang\u00a0· .+$/,
  );
  await expect(choices.nth(1)).toHaveText(/\s· 2\u00a0barang\u00a0· .+$/);
  await expect(sheet.locator('[data-testid$=".secondary"]').nth(1)).toHaveText(/×\u00a02$/);
  await shoot(page, 'void-receipt-choice');
  await choices.nth(1).click();
  await expect(page.getByTestId('purchasing.voidReceipt.reference').first()).toBeVisible();
  await expect(page.getByText(/×\u00a02$/).first()).toBeVisible();
  await shoot(page, 'void-receipt-two-step');
});

test('a Kasir counts a delivery in without seeing what it cost', async ({ page }) => {
  await openItems(page, 'counter');
  await tap(page, 'items.sections.orders');
  // Ordering stays with whoever buys.
  await expect(page.getByTestId('purchasing.orders.new')).toHaveCount(0);
  await rowWith(page, 'Diterima sebagian').click();
  await expect(page.getByTestId('purchasing.order.cancel')).toHaveCount(0);
  await shoot(page, '07-counter-order');
  await tap(page, 'purchasing.order.receive');
  await expect(page.getByText('Dipesan 4, sudah datang 1')).toBeVisible();
  await expect(page.locator('[data-testid$=".price"]')).toHaveCount(0);
  await expect(page.getByTestId('purchasing.receive.nota.take')).toHaveCount(0);
  await shoot(page, '08-counter-receive');
  await page.getByTestId('purchasing.receive.primary').last().click();

  await expect(page.getByTestId('toast').filter({ visible: true })).toContainText(
    'Barang masuk ke stok.',
  );
  await expect(page.getByTestId('purchasing.order.stage')).toContainText('Diterima');
});

test('a technician sees the stock in Barang but is not offered Belanja', async ({ page }) => {
  await openItems(page, 'technician');
  await expect(page.getByTestId('inventory.list')).toBeVisible();
  await expect(page.getByTestId('items.sections')).toHaveCount(0);
});

test('orders narrow to a stage, and bills keep the days but not the stage', async ({ page }) => {
  await openBuying(page);
  await tap(page, 'purchasing.orders.filterOpen');
  const step = page.getByTestId('purchasing.orders.filterStep');
  await step.getByText('Draf', { exact: true }).first().click();
  await step.getByText('30 hari terakhir', { exact: true }).first().scrollIntoViewIfNeeded();
  await shoot(page, '12-filter');
  await page.getByText('Terapkan', { exact: true }).last().click();
  await expect(rowWith(page, 'Draf')).toBeVisible();
  await expect(rowWith(page, 'Dipesan')).toHaveCount(0);
  await expect(page.getByTestId('purchasing.orders.filterOpen.badge')).toHaveText('1');
  await page.getByTestId('purchasing.orders.filter').getByText('Selesai', { exact: true }).click();
  await expect(page.getByTestId('purchasing.orders.filterOpen.badge')).toHaveCount(0);
});

test('after Pesan the order is sent to the supplier first, and a double tap sends nothing', async ({
  page,
}) => {
  await openBuying(page);
  await rowWith(page, 'Draf').click();
  await tap(page, 'purchasing.order.place');
  // Placed just now: sending it leads, where Pesan was.
  const send = page.getByTestId('purchasing.order.sendPrimary').first();
  await expect(send).toBeVisible();
  // The double tap's second press lands on it: nothing is sent. Forced, as a finger does not wait
  // for the button to listen the way a plain click does.
  await send.click({ force: true });
  await expect(page.getByTestId('purchasing.order.receive')).toHaveCount(0);
  // A deliberate press a moment later writes the order to the supplier (this browser has no
  // WhatsApp, and says so).
  await page.waitForTimeout(700);
  await send.click();
  await expect(
    page.getByText('WhatsApp belum terpasang di perangkat ini.').filter({ visible: true }).first(),
  ).toBeVisible();
  // Receiving the goods is next.
  const receive = page.getByTestId('purchasing.order.receive').first();
  await expect(receive).toBeVisible();
  await page.waitForTimeout(700);
  await receive.click();
  await expect(page.getByTestId('purchasing.receive').first()).toBeVisible();
});

test('a two-page nota is checked line by line beside its page', async ({ page }) => {
  await openBuying(page);
  await page
    .locator('[data-testid^="purchasing.orders.row."]')
    .filter({ hasText: 'Mitra Ponsel' })
    .filter({ hasText: 'Dipesan' })
    .first()
    .click();
  await tap(page, 'purchasing.order.receive');
  await tap(page, 'purchasing.receive.nota.take');

  // The demo reads each page at once: the parts in a supplier's shorthand, one by the supplier's own
  // code and smudged, a line on no part, and the total on the last page.
  const filter = page.getByTestId('purchasing.receive.nota.filter').first();
  // The page's 12 lines, and the 11 ordered parts not on a page yet.
  await expect(filter).toContainText('Semua (23)');
  await tap(page, 'purchasing.receive.nota.add');
  // Two lines marked, and the part the smudged line is: on no line yet, so it may not have come.
  await expect(filter).toContainText('Semua (24)');
  await expect(filter).toContainText('Perlu dicek (3)');
  await expect(page.getByTestId('purchasing.receive.nota.totals').first()).toContainText(
    'Sesuai jumlah baris',
  );
  await shoot(page, '05-nota-review');

  // The lines to look at, alone.
  await page
    .getByTestId('purchasing.receive.nota.filter')
    .first()
    .getByText(/^Perlu dicek/)
    .click();
  // The smudged line says it was read unclearly, with its strip of the page.
  await expect(page.getByTestId('purchasing.receive.nota.row.2').first()).toContainText(
    'Kurang jelas di foto',
  );
  await expect(page.getByTestId('purchasing.receive.nota.row.2.strip').first()).toBeVisible();
  await shoot(page, '06-nota-check');

  // The supplier's own code matched no part: the person picks the part it is, then says it is right.
  await tap(page, 'purchasing.receive.nota.row.2.part');
  await page
    .getByTestId('purchasing.receive.nota.pick.search')
    .first()
    .locator('input')
    .fill('baterai apple');
  // The search settles on the one part.
  await page.waitForTimeout(500);
  await shoot(page, '07-nota-pick');
  await page
    .getByText('Baterai Apple iPhone 11 Double power', { exact: true })
    .filter({ visible: true })
    .first()
    .click();
  // Back on the lines still to check: the line keeps its mark until its reading is said right.
  await expect(filter).toContainText('Perlu dicek (2)');
  await expect(page.getByTestId('purchasing.receive.nota.row.2.confirm').first()).toHaveText(
    'Bacaan sudah benar',
  );
  await tap(page, 'purchasing.receive.nota.row.2.confirm');
  await expect(filter).toContainText('Perlu dicek (1)');
  await shoot(page, '08-nota-picked');

  await page.getByTestId('purchasing.receive.primary').last().click();
  // A nota price far from the item's last one is asked about once.
  await expect(page.getByTestId('purchasing.receive.asks').last()).toBeVisible();
  await shoot(page, 'odd-price-asked');
  await page.waitForTimeout(700);
  await page.getByTestId('purchasing.receive.primary').last().click();
  await expect(page.getByTestId('toast').filter({ visible: true })).toContainText(
    'Barang masuk ke stok.',
  );
  await expect(page.getByTestId('purchasing.order.stage')).toContainText('Diterima');
});

test('goods nobody ordered are added from their nota line or by hand, and marked on the order', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await openBuying(page);
  await page
    .locator('[data-testid^="purchasing.orders.row."]')
    .filter({ hasText: 'Mitra Ponsel' })
    .filter({ hasText: 'Dipesan' })
    .first()
    .click();
  await tap(page, 'purchasing.order.receive');

  // By hand, under the ordered lines; taken out again.
  await page.getByTestId('purchasing.receive.addOther').first().scrollIntoViewIfNeeded();
  await shoot(page, 'extra-add-other');
  await tap(page, 'purchasing.receive.addOther');
  await page.getByTestId('purchasing.receive.add.search').first().locator('input').fill('softcase');
  const choice = page.locator('[data-testid^="purchasing.receive.add.choice."]').first();
  await expect(choice).toBeVisible();
  await page.waitForTimeout(500);
  await shoot(page, 'extra-pick');
  await choice.click();
  const byHand = page
    .locator('[data-testid^="purchasing.receive.line."][data-testid$=".remove"]')
    .first();
  await byHand.scrollIntoViewIfNeeded();
  await shoot(page, 'extra-by-hand');
  await byHand.click();
  await expect(byHand).toHaveCount(0);

  // The nota's last line is a part of Barang nobody ordered: one tap counts it in.
  await page.getByTestId('purchasing.receive.nota.take').first().scrollIntoViewIfNeeded();
  await tap(page, 'purchasing.receive.nota.take');
  await tap(page, 'purchasing.receive.nota.add');
  await page
    .getByTestId('purchasing.receive.nota.filter')
    .first()
    .getByText(/^Perlu dicek/)
    .click();
  const add = page.getByTestId('purchasing.receive.nota.row.23.add').first();
  await expect(add).toContainText('Tambah: Softcase Apple iPhone 13 Hitam');
  await add.scrollIntoViewIfNeeded();
  await shoot(page, 'extra-offered');
  await add.click();
  await page
    .getByTestId('purchasing.receive.nota.filter')
    .first()
    .getByText(/^Semua/)
    .click();
  const row = page.getByTestId('purchasing.receive.nota.row.23').first();
  await expect(row).toContainText('Tidak dipesan');
  await row.scrollIntoViewIfNeeded();
  await shoot(page, 'extra-added');

  await page.getByTestId('purchasing.receive.primary').last().click();
  await expect(page.getByTestId('purchasing.receive.asks').last()).toBeVisible();
  // A tap this soon after the question is a double tap, and is ignored.
  await page.waitForTimeout(700);
  await page.getByTestId('purchasing.receive.primary').last().click();
  await expect(page.getByTestId('toast').filter({ visible: true })).toContainText(
    'Barang masuk ke stok.',
  );
  await shoot(page, 'extra-order-top');
  const extra = page
    .locator('[data-testid^="purchasing.order.line."]')
    .filter({ hasText: 'Softcase Apple iPhone 13 Hitam' })
    .first();
  await expect(extra).toContainText('Tidak dipesan');
  await extra.scrollIntoViewIfNeeded();
  await shoot(page, 'extra-order-line');
  await page.getByTestId('purchasing.order.receipts').first().scrollIntoViewIfNeeded();
  await shoot(page, 'extra-order-history');

  // Sent back before any bill counted it, so nothing is owed and nothing is credited.
  await tap(page, 'purchasing.order.overHint.action');
  await expect(page.getByTestId('purchasing.returnForm.lines').first()).toContainText('Softcase');
  await page.getByTestId('purchasing.returnForm.primary').last().click();
  await expect(page.getByTestId('toast').filter({ visible: true })).toContainText('Retur dikirim.');
  await shoot(page, 'extra-returned');
  await tap(page, 'purchasing.return.settle');
  await tap(page, 'purchasing.returnSettle.outcome.unbilled');
  await expect(page.getByTestId('purchasing.returnSettle.credit')).toHaveCount(0);
  await shoot(page, 'extra-unbilled');
  await page.getByTestId('purchasing.returnSettle.primary').last().click();
  await expect(page.getByTestId('purchasing.return.settle')).toHaveCount(0);
  await shoot(page, 'extra-unbilled-done');
});

test('an item added while its goods arrive asks for no stock, which the delivery brings', async ({
  page,
}) => {
  await openBuying(page);
  await rowWith(page, 'Dipesan').click();
  await tap(page, 'purchasing.order.receive');
  await tap(page, 'purchasing.receive.addOther');
  await page
    .getByTestId('purchasing.receive.add.search')
    .first()
    .locator('input')
    .fill('Baut Pentalobe');
  await tap(page, 'purchasing.receive.add.addNew');
  await expect(page.getByText('Barang baru').last()).toBeVisible();
  await expect(page.getByText('Stok sekarang')).toHaveCount(0);
  await shoot(page, 'extra-new-item');
});

test('an owner archives a supplier after a confirm that names it', async ({ page }) => {
  await openBuying(page);
  await tap(page, 'purchasing.orders.filter.suppliers');
  const row = page.getByTestId('purchasing.orders.supplier.sup-4');
  await expect(row).toBeVisible();
  await shoot(page, 'supplier-archive-before');
  await row.click();
  await tap(page, 'purchasing.supplierPage.edit');
  await expect(page.getByTestId('purchasing.supplierForm.archive')).toBeVisible();
  await shoot(page, 'supplier-form-before');
  await tap(page, 'purchasing.supplierForm.archive');
  const sheet = page.getByTestId('purchasing.supplierForm.archiveSheet.sheet');
  await expect(sheet).toContainText('Arsipkan Cahaya Cell Sorong?');
  await expect(sheet).toContainText('Riwayat pesanan tetap ada.');
  await sheetUp(page, 'purchasing.supplierForm.archiveSheet');
  await shoot(page, 'supplier-form-after');
  await tap(page, 'purchasing.supplierForm.archiveSheet.confirm');
  // Said as an archive, and gone from the active suppliers.
  await expect(page.getByTestId('toast').filter({ visible: true })).toContainText(
    'Supplier diarsipkan.',
  );
  await expect(row).toHaveCount(0);
  await shoot(page, 'supplier-archive-after');
});

test('a supplier’s page shows what is still running with them, and each record opens from it', async ({
  page,
}) => {
  await openBuying(page);
  await tap(page, 'purchasing.orders.filter.suppliers');
  await tap(page, 'purchasing.orders.supplier.sup-2');
  const supplierPage = page.getByTestId('purchasing.supplierPage').first();
  await expect(page.getByTestId('purchasing.supplierPage.orders').first()).toBeVisible();
  await shoot(page, 'supplier-page');
  await page.locator('[data-testid^="purchasing.supplierPage.order."]').first().click();
  await expect(page.getByTestId('purchasing.order.stage').first()).toBeVisible();
  // Back from the order is back on the supplier's page, not the list.
  await page.getByRole('button', { name: 'Kembali' }).first().click();
  await expect(supplierPage).toBeVisible();
  await expect(page.getByTestId('purchasing.supplierPage.bills').first()).toContainText('TG-');
  // A bill past its due date comes first: the primary opens it to pay.
  await expect(page.getByTestId('purchasing.supplierPage.primary').first()).toHaveText(
    'Bayar tagihan',
  );
  await tap(page, 'purchasing.supplierPage.primary');
  await expect(page.getByTestId('purchasing.bill.pay').first()).toBeVisible();
  await page.getByRole('button', { name: 'Kembali' }).first().click();
  await expect(supplierPage).toBeVisible();
  // An order to them starts with the supplier already picked.
  await tap(page, 'purchasing.supplierPage.newOrder');
  await expect(page.getByTestId('purchasing.form').first()).toBeVisible();
  await shoot(page, 'supplier-new-order');
});

test('a part bought in packs is ordered in packs, and the order says so', async ({ page }) => {
  await openBuying(page);
  await tap(page, 'purchasing.orders.new');
  await tap(page, 'purchasing.form.supplier.open');
  await tap(page, 'purchasing.supplierPick.sup-2');
  await tap(page, 'purchasing.form.addPart');
  await page.getByTestId('purchasing.pick.search.field').first().fill('9D');
  await page
    .locator('[data-testid^="purchasing.pick.choice."]')
    .filter({ hasText: 'Tempered glass 9D' })
    .first()
    .click();
  const unit = page.locator('[data-testid^="purchasing.form.line."][data-testid$=".unit"]');
  await expect(unit.first()).toBeVisible();
  const at = ((await unit.first().getAttribute('data-testid')) ?? '').replace(/\.unit$/, '');
  await tap(page, `${at}.qty.increase`);
  await tap(page, `${at}.qty.increase`);
  await expect(page.getByTestId(`${at}.pieces`)).toHaveText('3 Pak = 30 pcs');
  await shoot(page, '20-order-packs');
  await page.getByText('Pesan', { exact: true }).last().click();

  await expect(page.getByTestId('toast').filter({ visible: true })).toContainText(
    'Pesanan dibuat.',
  );
  await expect(page.getByText('3 Pak (30 pcs)').first()).toBeVisible();
  await shoot(page, '21-order-placed-packs');
});

test('nine nota pages stay on one row, and one taken away asks first', async ({ page }) => {
  await openBuying(page);
  await page
    .locator('[data-testid^="purchasing.orders.row."]')
    .filter({ hasText: 'Mitra Ponsel' })
    .filter({ hasText: 'Dipesan' })
    .first()
    .click();
  await tap(page, 'purchasing.order.receive');
  await tap(page, 'purchasing.receive.nota.take');
  for (let number = 2; number <= 9; number += 1) {
    await tap(page, 'purchasing.receive.nota.add');
    await expect(page.getByTestId(`purchasing.receive.nota.page.${String(number)}`)).toHaveCount(1);
  }
  const bar = page.getByTestId('purchasing.receive.nota.pages').first();
  expect((await bar.boundingBox())!.height).toBeLessThan(60);
  await shoot(page, '14-nota-nine-pages');
  const first = page.getByTestId('purchasing.receive.nota.page.1.remove').first();
  await first.scrollIntoViewIfNeeded();
  await first.click();
  await expect(page.getByTestId('purchasing.receive.nota.removePage.title')).toHaveText(
    'Hapus halaman 1?',
  );
  await shoot(page, '15-nota-remove-page');
  await tap(page, 'purchasing.receive.nota.removePage.confirm');
  await expect(page.getByTestId('purchasing.receive.nota.page.9')).toHaveCount(0);
});

test('a nota for goods bought on the spot fills a new order and goes straight on to Terima barang', async ({
  page,
}) => {
  await openBuying(page);
  await tap(page, 'purchasing.orders.new');
  await tap(page, 'purchasing.form.fromNota');
  // The camera opens at once; the demo's hands back a page.

  // The demo reads the page at once: three parts of Barang in the supplier's shorthand, one of
  // them smudged, and a line that is no part of Barang yet.
  const lines = page.locator('[data-testid^="purchasing.notaOrder.line."][data-testid$=".name"]');
  await expect(lines).toHaveCount(4);
  await expect(page.getByTestId('purchasing.notaOrder.supplier').first()).toContainText(
    'Sumber Jaya Sparepart',
  );
  // The line that is no part of Barang yet leads, to pick or leave out.
  await expect(lines.first()).toHaveText('kabel data type c 1m');
  const whys = page.locator('[data-testid^="purchasing.notaOrder.line."][data-testid$=".why"]');
  await expect(whys).toHaveText(['Barang belum dipilih', 'Kurang jelas di foto']);
  await expect(page.getByText('1 baris nota tidak ikut dipesan.')).toBeVisible();
  await shoot(page, '10-nota-order-lines');

  // Each marked line shows its own strip of the page; pressed, the page opens whole.
  const strips = page.locator('[data-testid^="purchasing.notaOrder.line."][data-testid$=".strip"]');
  await expect(strips).toHaveCount(2);
  await strips.first().click();
  await expect(page.getByTestId('purchasing.notaOrder.viewer').first()).toBeVisible();
  await shoot(page, '10-nota-order-page');
  await page.getByRole('button', { name: 'Tutup' }).last().click();

  // The line with no part: the parts list searched from the nota's own words.
  await page
    .locator('[data-testid^="purchasing.notaOrder.line."][data-testid$=".change"]')
    .first()
    .click();
  await page
    .getByTestId('purchasing.notaOrder.pick.search')
    .locator('input')
    .first()
    .fill('charger');
  await expect(
    page.locator('[data-testid^="purchasing.notaOrder.pick.item."]').first(),
  ).toBeVisible();
  await shoot(page, '11-nota-order-pick');
  await page.locator('[data-testid^="purchasing.notaOrder.pick.item."]').first().click();
  await expect(lines.first()).not.toHaveText('kabel data type c 1m');

  await page.getByText('Masukkan 4 barang ke pesanan', { exact: true }).last().click();
  // The order form, filled: the supplier the nota names, its parts, and the page kept with it.
  await expect(page.locator('[data-testid^="purchasing.form.line."]')).not.toHaveCount(0);
  await expect(page.getByTestId('purchasing.form.notaKept').first()).toContainText(
    'Foto nota: 1 halaman',
  );
  await expect(page.getByTestId('purchasing.form.saveDraft')).toHaveCount(0);
  await shoot(page, '12-nota-order-form');
  await page.getByText('Pesan dan terima barang', { exact: true }).last().click();

  // Terima barang opens on the same page, read once: counts and prices are checked there.
  const filter = page.getByTestId('purchasing.receive.nota.filter').first();
  await expect(filter).toContainText('Semua (4)');
  // Only the smudged line is left to look at: the one matched by hand is already its part.
  await expect(filter).toContainText('Perlu dicek (1)');
  await shoot(page, '13-nota-order-receive');
  await filter.getByText('Perlu dicek (1)').click();
  await page.getByText('Bacaan sudah benar', { exact: true }).first().click();
  await page.getByTestId('purchasing.receive.primary').last().click();

  // Its prices are far from the last ones: asked once.
  await expect(page.getByTestId('purchasing.receive.asks').last()).toBeVisible();
  // A tap this soon after the question is a double tap, and is ignored.
  await page.waitForTimeout(700);
  await page.getByTestId('purchasing.receive.primary').last().click();
  // Its bill comes with the number and date printed on the page, and says so.
  await page.getByText('Catat tagihan', { exact: true }).last().click();
  await expect(page.getByText('Dari foto nota. Cek lagi.').last()).toBeVisible();
  await shoot(page, '13b-nota-order-bill');
  // The nota itself is a tap away, over the bill being typed.
  await tap(page, 'purchasing.billForm.seeNota');
  await expect(page.getByTestId('purchasing.billForm.nota').first()).toBeVisible();
  await shoot(page, '13c-nota-order-bill-photo');
});

test('a nota photographed without a connection stays with the order typed by hand', async ({
  page,
  context,
}) => {
  await openBuying(page);
  await tap(page, 'purchasing.orders.new');
  await context.setOffline(true);
  await tap(page, 'purchasing.form.fromNota');
  await expect(page.getByText('Pilih barang sendiri', { exact: true }).last()).toBeVisible({
    // Asked a few times first: a photo is usually on its way.
    timeout: 20_000,
  });
  await shoot(page, '16-nota-order-offline');
  await page.getByText('Pilih barang sendiri', { exact: true }).last().click();
  await expect(page.getByTestId('purchasing.form.notaKept').first()).toContainText(
    'Foto nota: 1 halaman',
  );
  await context.setOffline(false);
  // Connected again, the same page is read from the order being written.
  await tap(page, 'purchasing.form.fromNota');
  await expect(
    page.locator('[data-testid^="purchasing.notaOrder.line."][data-testid$=".name"]'),
  ).toHaveCount(4);
  await expect(page.getByTestId('purchasing.notaOrder.page.2')).toHaveCount(0);
});
