/**
 * Kiriman driven through the real phone screens in a browser, over the in-memory demo
 * (`packages/modules/src/inventory/transfers/demo.ts`): an owner receives parts sent here, sends
 * parts to another store, and settles one that came short and one that came over. A screenshot per
 * step, at phone, tablet and PC widths and at both font sizes, each checked against the design guide.
 *
 * HONEST CEILING: a browser approximation. The hardware back and a real device font are device QA.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { toServisan } from './shell.js';

const SIZES = {
  phone: { width: 360, height: 640 },
  tablet: { width: 800, height: 1280 },
  landscape: { width: 960, height: 600 },
  pc: { width: 1280, height: 800 },
} as const;

const shoot = (page: Page, name: string) => check(page, 'transfers', name);

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();

async function openTransfers(page: Page): Promise<void> {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await tap(page, 'shell-tabs.items');
  await tap(page, 'items.sections.transfers');
  await expect(page.getByTestId('inventory.transfers')).toBeVisible();
}

/** The demo's Kiriman on its way here, and the short one to Jayapura: both late, so found by number. */
const INCOMING = 'TR-M2X-0018';
const SHORT = 'TR-K7Q-0002';

/** The transfer row whose text holds `text`. */
const rowWith = (page: Page, text: string) =>
  page.locator('[data-testid^="inventory.transfers.row."]').filter({ hasText: text }).first();

for (const [size, viewport] of Object.entries(SIZES)) {
  test(`the open transfers read at a glance (${size})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await openTransfers(page);
    await expect(rowWith(page, 'Dalam perjalanan')).toBeVisible();
    // The short one to Jayapura is late as well, so its row says how late.
    await expect(rowWith(page, 'Terlambat')).toBeVisible();
    await expect(rowWith(page, 'Perlu diperiksa')).toBeVisible();
    await shoot(page, `${size}-01-list`);
    await rowWith(page, SHORT).click();
    // "Terlambat" is said once, by the banner; the chip names the stage.
    await expect(page.getByTestId('inventory.transfer.lateHint')).toContainText('Terlambat');
    await expect(page.getByTestId('inventory.transfer.stage')).toContainText('Sebagian sampai');
    await shoot(page, `${size}-02-detail`);
  });
}

test('the list is still searched after a Kiriman opened from it closes', async ({ page }) => {
  await page.setViewportSize(SIZES.phone);
  await openTransfers(page);
  const search = page.getByTestId('inventory.transfers.search.field').first();
  await search.fill(SHORT);
  await expect(rowWith(page, INCOMING)).toHaveCount(0);
  await rowWith(page, SHORT).click();
  await page.getByRole('button', { name: 'Kembali' }).first().click();
  await expect(search).toHaveValue(SHORT);
  await expect(rowWith(page, SHORT)).toBeVisible();
  await expect(rowWith(page, INCOMING)).toHaveCount(0);
});

test('the list narrows to a stage and to the days a Kiriman was sent', async ({ page }) => {
  await openTransfers(page);
  await tap(page, 'inventory.transfers.filterOpen');
  const step = page.getByTestId('inventory.transfers.filterStep');
  await expect(step.getByText('Selesai', { exact: true })).toHaveCount(0);
  await step.getByText('Sebagian sampai', { exact: true }).first().click();
  await step.getByText('30 hari terakhir', { exact: true }).first().scrollIntoViewIfNeeded();
  await shoot(page, 'phone-13-filter');
  await page.getByText('Terapkan', { exact: true }).last().click();
  await expect(rowWith(page, SHORT)).toBeVisible();
  await expect(rowWith(page, INCOMING)).toHaveCount(0);
  await expect(page.getByTestId('inventory.transfers.filterOpen.badge')).toHaveText('1');
  await shoot(page, 'phone-14-filtered');
  // The other list starts without a stage picked for this one.
  await page.getByTestId('inventory.transfers.filter').getByText('Semua', { exact: true }).click();
  await expect(page.getByTestId('inventory.transfers.filterOpen.badge')).toHaveCount(0);
  await expect(rowWith(page, INCOMING)).toBeVisible();
});

test('parts sent here are received into stock', async ({ page }) => {
  await openTransfers(page);
  await rowWith(page, INCOMING).click();
  await tap(page, 'inventory.transfer.receive');
  await expect(page.getByTestId('inventory.receiveTransfer')).toBeVisible();
  await shoot(page, 'phone-03-receive');
  await page.getByText('Masukkan ke stok', { exact: true }).last().click();
  await expect(page.getByTestId('toast').filter({ visible: true })).toContainText(
    'Barang masuk ke stok.',
  );
  await expect(page.getByTestId('inventory.transfer.stage')).toContainText('Selesai');
  await shoot(page, 'phone-04-received');
});

test('an owner voids an arrival recorded by mistake, and the transfer waits again', async ({
  page,
}) => {
  await openTransfers(page);
  await rowWith(page, INCOMING).click();
  await tap(page, 'inventory.transfer.receive');
  await page.getByText('Masukkan ke stok', { exact: true }).last().click();
  await expect(page.getByTestId('inventory.transfer.stage')).toContainText('Selesai');
  const toast = page.getByTestId('toast').filter({ visible: true });
  await expect(toast).toContainText('Barang masuk ke stok.');
  // No next step is left, so the correction ends the page: never a lone "Lainnya".
  await expect(page.getByTestId('inventory.transfer.more.open')).toHaveCount(0);
  await page.getByTestId('inventory.transfer.history').first().scrollIntoViewIfNeeded();
  await shoot(page, 'phone-10-void-offered');
  await tap(page, 'inventory.transfer.voidArrival');
  // Opening the step leaves the receive's toast behind.
  await expect(toast).toHaveCount(0);
  await page.getByTestId('inventory.voidArrival.reason.field').first().fill('Salah toko');
  await expect(page.getByTestId('inventory.voidArrival.reference').first()).toBeInViewport();
  await shoot(page, 'phone-11-void-arrival');
  await page.getByTestId('inventory.voidArrival.primary').last().click();
  await expect(toast).toContainText('Penerimaan dibatalkan.');
  await expect(page.getByTestId('inventory.transfer.lateHint')).toContainText('Terlambat');
  await page.getByTestId('inventory.transfer.history').first().scrollIntoViewIfNeeded();
  const timeline = page.getByTestId('inventory.transfer.timeline').first();
  await expect(timeline).toContainText('Penerimaan dibatalkan');
  await expect(timeline).toContainText('Alasan: Salah toko');
  await expect(timeline).toContainText('Dibatalkan');
  await shoot(page, 'phone-12-void-done');
});

test('an owner sends parts to another store', async ({ page }) => {
  await openTransfers(page);
  await tap(page, 'inventory.transfers.new');
  await expect(page.getByText('Pilih toko tujuan dan barang dulu.')).toBeVisible();
  await tap(page, 'inventory.send.showMissing');
  await shoot(page, 'phone-05a-store-asked');
  await tap(page, 'inventory.send.store.store-jayapura');
  await tap(page, 'inventory.send.showMissing');
  await shoot(page, 'phone-05b-parts-asked');
  await tap(page, 'inventory.send.addPart');
  await page.locator('[data-testid^="inventory.send.pick.choice."]').first().click();
  await expect(page.locator('[data-testid^="inventory.send.line."]').first()).toBeVisible();
  await expect(page.getByTestId('inventory.send.showMissing')).toHaveCount(0);
  await shoot(page, 'phone-05-send');
  await page.getByText('Kirim', { exact: true }).last().click();
  await expect(page.getByTestId('toast').filter({ visible: true })).toContainText(
    'Barang dikirim.',
  );
  await expect(page.getByTestId('inventory.transfer.stage')).toContainText('Dalam perjalanan');
  await expect(page.getByTestId('inventory.transfer.cancel')).toBeVisible();
  await shoot(page, 'phone-06-sent');
});

test('the sender records how the parts travel, and the Kiriman shows it', async ({ page }) => {
  await openTransfers(page);
  await tap(page, 'inventory.transfers.new');
  await tap(page, 'inventory.send.store.store-jayapura');
  await tap(page, 'inventory.send.addPart');
  await page.locator('[data-testid^="inventory.send.pick.choice."]').first().click();
  await page.getByText('Kirim', { exact: true }).last().click();
  await expect(page.getByTestId('inventory.transfer.tracking')).toContainText(
    'Belum ada info pengiriman.',
  );
  await tap(page, 'inventory.transfer.track');
  await expect(page.getByTestId('inventory.tracking')).toBeVisible();
  await tap(page, 'inventory.tracking.pick.other');
  await page.getByTestId('inventory.tracking.days.field').fill('4');
  await page.getByTestId('inventory.tracking.carrier.field').fill('Lion Parcel');
  await page.getByTestId('inventory.tracking.resi.field').fill('LP2026120912345');
  await page.getByTestId('inventory.tracking.boxes.field').fill('2');
  await expect(page.getByTestId('inventory.tracking.by')).toBeVisible();
  await shoot(page, 'phone-09-tracking');
  await page.getByText('Simpan', { exact: true }).last().click();
  await expect(page.getByTestId('toast').filter({ visible: true })).toContainText(
    'Info pengiriman disimpan.',
  );
  await expect(page.getByTestId('inventory.transfer.tracking')).toContainText('LP2026120912345');
  await shoot(page, 'phone-10-tracked');
});

test('what never arrived is settled, and a write-off asks for its reason', async ({ page }) => {
  await openTransfers(page);
  await rowWith(page, SHORT).click();
  await tap(page, 'inventory.transfer.settle');
  await expect(page.getByTestId('inventory.settle')).toBeVisible();
  await expect(page.getByText('1 belum sampai')).toBeVisible();
  // Nobody has said yet whether it is back or lost, so nothing is filled in.
  await shoot(page, 'phone-06b-settle-start');
  const line = page.locator('[data-testid^="inventory.settle.line."]').first();
  // Writing it off asks why.
  await line.locator('[data-testid$=".lost"] [aria-label="Tambah"]').first().click();
  await expect(page.getByTestId('inventory.settle.reason')).toBeVisible();
  await expect(page.getByText('Tulis alasan dulu.')).toBeVisible();
  await shoot(page, 'phone-07-settle-lost');
  await page
    .getByTestId('inventory.settle.reason')
    .locator('textarea, input')
    .first()
    .fill('Jatuh di jalan.');
  await page.getByText('Simpan', { exact: true }).last().click();
  await expect(page.getByTestId('toast').filter({ visible: true })).toContainText(
    'Kiriman diselesaikan.',
  );
  await expect(page.getByTestId('inventory.transfer.stage')).toContainText('Selesai');
  await shoot(page, 'phone-08-settled');
});

test('an excess counted in at the other store is settled as arrived', async ({ page }) => {
  await openTransfers(page);
  await rowWith(page, 'Perlu diperiksa').click();
  await expect(page.getByTestId('inventory.transfer.overHint')).toBeVisible();
  await tap(page, 'inventory.transfer.settle');
  await expect(page.getByText('Lebih 1')).toBeVisible();
  await shoot(page, 'phone-09-settle-over');
  await page.getByText('Simpan', { exact: true }).last().click();
  await expect(page.getByTestId('inventory.transfer.stage')).toContainText('Selesai');
});

test('at the Gudang, the owner sets the harga kirim markup per category', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner&store=warehouse');
  await tap(page, 'shell-tabs.items');
  await tap(page, 'items.sections.transfers');
  await expect(page.getByTestId('inventory.transfers')).toBeVisible();
  await tap(page, 'inventory.transfers.markups');
  const first = page.locator('[data-testid^="inventory.markups."][data-testid$=".field"]').first();
  await first.fill('15');
  await shoot(page, 'gudang-01-markups');
  await page.getByText('Simpan', { exact: true }).last().click();
  await expect(page.getByTestId('toast').filter({ visible: true })).toBeVisible();
});

test('at the Gudang, the owner sees what a store pays for a Kiriman and sets one price', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=owner&store=warehouse');
  await tap(page, 'shell-tabs.items');
  await tap(page, 'items.sections.transfers');
  await rowWith(page, 'Dalam perjalanan').click();
  await expect(page.getByTestId('inventory.transfer.lines')).toContainText('/ pcs');
  await page.getByTestId('inventory.transfer.lines').scrollIntoViewIfNeeded();
  await shoot(page, 'gudang-02-detail');
  await page.locator('[data-testid^="inventory.transfer.shippingPrice."]').first().click();
  await page.getByTestId('inventory.transfer.linePrice.amount.field').first().fill('75000');
  await shoot(page, 'gudang-03-price');
  await tap(page, 'inventory.transfer.linePrice.save');
  await expect(page.getByTestId('toast').filter({ visible: true })).toContainText(
    'Harga kirim disimpan.',
  );
  await expect(page.getByTestId('inventory.transfer.lines')).toContainText('75.000 / pcs');
  await shoot(page, 'gudang-04-priced');
});

/** The demo's Kiriman to Manokwari with one of two chargers reported broken. */
const brokenRow = (page: Page) => rowWith(page, 'Ada yang rusak');

test('pieces that arrive broken are reported with a photo, and not counted in', async ({
  page,
}) => {
  await openTransfers(page);
  await rowWith(page, INCOMING).click();
  await tap(page, 'inventory.transfer.receive');
  await tap(page, 'inventory.receiveTransfer.broken');
  const line = page.locator('[data-testid^="inventory.receiveTransfer.line."]').first();
  await line.locator('[data-testid$=".broken"] [aria-label="Tambah"]').first().click();
  // Until there is a photo, the step's one button takes it.
  const primary = page.getByTestId('inventory.receiveTransfer.primary').last();
  await expect(primary).toContainText('Ambil foto barang rusak');
  await shoot(page, 'phone-15-broken-counted');
  await primary.click();
  await page
    .getByTestId('inventory.receiveTransfer.broken.thumb.image')
    .first()
    .scrollIntoViewIfNeeded();
  await shoot(page, 'phone-16-broken-photo');
  await expect(page.getByTestId('inventory.receiveTransfer.question')).toContainText(
    '1 dilaporkan rusak',
  );
  await primary.click();
  await expect(page.getByTestId('inventory.transfer.brokenHint')).toBeVisible();
  await shoot(page, 'phone-17-broken-reported');
  await page.getByTestId('inventory.transfer.history').first().scrollIntoViewIfNeeded();
  await shoot(page, 'phone-18-broken-history');
});

test('the sending owner sees the photo and says who pays', async ({ page }) => {
  await openTransfers(page);
  await expect(brokenRow(page)).toBeVisible();
  await brokenRow(page).click();
  await shoot(page, 'phone-19-decide-asked');
  await tap(page, 'inventory.transfer.decide');
  await shoot(page, 'phone-20-decide');
  const payers = page.locator(
    '[data-testid^="inventory.decideBroken.line."][data-testid$=".payer"]',
  );
  await payers.getByRole('radio').first().click();
  await shoot(page, 'phone-21-decide-picked');
  await page
    .locator('[data-testid^="inventory.decideBroken.report."][data-testid$=".photo"]')
    .click();
  await expect(page.getByTestId('inventory.decideBroken.viewer')).toBeVisible();
  await shoot(page, 'phone-22-decide-photo');
  await page.getByTestId('inventory.decideBroken.viewer').getByLabel('Tutup').first().click();
  await page.getByTestId('inventory.decideBroken.primary').last().click();
  const confirm = page.getByTestId('inventory.decideBroken.confirm').first();
  await expect(confirm).toContainText('Toko ini menanggung');
  await shoot(page, 'phone-22b-decide-confirm');
  await page.getByText('Ya, simpan', { exact: true }).last().click();
  await expect(page.getByTestId('toast').filter({ visible: true })).toContainText(
    'Toko ini yang menanggung.',
  );
  await expect(page.getByTestId('inventory.transfer.stage')).toContainText('Selesai');
  await page.getByTestId('inventory.transfer.history').first().scrollIntoViewIfNeeded();
  await shoot(page, 'phone-23-decided');
});

test('an item’s Rusak goes back to the Gudang', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await tap(page, 'shell-tabs.items');
  await tap(page, 'items.sections.stock');
  await page.locator('[data-testid^="inventory.list.row."]').first().click();
  await tap(page, 'inventory.part.toRusak');
  await tap(page, 'inventory.rusakStep.cause.supplier');
  await page.getByTestId('inventory.rusakStep.note.field').first().fill('Layar bergaris');
  await page.getByTestId('inventory.rusakStep.primary').last().click();
  await page.getByTestId('inventory.part.sendRusak').first().scrollIntoViewIfNeeded();
  await shoot(page, 'phone-24-rusak-in-part');
  await tap(page, 'inventory.part.sendRusak');
  await expect(page.getByTestId('inventory.send.store.store-gudang')).toBeVisible();
  await expect(page.getByTestId('inventory.send.store.store-jayapura')).toHaveCount(0);
  await shoot(page, 'phone-25-rusak-send');
  await page.getByText('Kirim', { exact: true }).last().click();
  await expect(page.getByTestId('inventory.transfer.stage')).toContainText('Dalam perjalanan');
  await shoot(page, 'phone-26-rusak-sent');
});
