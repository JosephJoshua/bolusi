/**
 * Perlu dicek, an owner's first place: the requests waiting on them, each opening on its answer,
 * and back from that servisan returning here. Screenshots go to `artifacts/attention/`.
 *
 * HONEST CEILING: a browser approximation. The real font scale and the system bars need the device.
 */
import type { Page } from '@playwright/test';

import { expect, sheetUp, shoot as check, test } from './qa';
import { readKind, toServisan } from './shell.js';

const shoot = (page: Page, name: string) => check(page, 'attention', name);

async function open(page: Page, role: string, query = ''): Promise<void> {
  await page.goto(`/?screen=repair&state=${role}${query}`);
  await expect(page.getByTestId('attention')).toBeVisible();
}

test('an owner opens on Perlu dicek, answers a request on its servisan, and comes back', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await open(page, 'owner');
  await expect(page.getByTestId('shell-tabs.attention')).toBeVisible();
  const request = page.locator('[data-testid^="attention.request."]').first();
  await expect(request).toBeVisible();
  await shoot(page, 'phone-attention');

  await request.click();
  await expect(page.getByTestId('repair.ticket.approval.primary')).toBeVisible();
  await expect(page.getByTestId('shell-tabs')).toHaveCount(0);
  await shoot(page, 'phone-answer');

  await page.getByTestId('repair.ticket.approval.primary').click();
  await expect(page.getByTestId('repair.ticket')).toBeVisible();
  await shoot(page, 'phone-answered');
  await page.getByTestId('repair.ticket.back').first().click();
  await expect(page.getByTestId('attention')).toBeVisible();
  await shoot(page, 'phone-back');
});

test('a counter has no Perlu dicek and opens on Servisan', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=counter');
  await toServisan(page);
  await expect(page.getByTestId('repair.board')).toBeVisible();
  await expect(page.getByTestId('shell-tabs.attention')).toHaveCount(0);
});

test('on a wide tablet Perlu dicek sits beside the rail', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page, 'owner');
  await shoot(page, 'tablet-attention');
});

test('an owner sees goods that came without a price or bill, and opens their order', async ({
  page,
}) => {
  await open(page, 'owner');
  const row = page.getByTestId(/^attention\.incomplete\.[^.]+$/).first();
  await row.scrollIntoViewIfNeeded();
  await expect(row).toContainText('Belum ada');
  await shoot(page, 'phone-incomplete');
  await row.click();
  await expect(page.getByTestId('purchasing.order').first()).toBeVisible();
  await shoot(page, 'phone-incomplete-order');
});

test('an owner sees a bill that was paid on a servisan already cancelled', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await open(page, 'owner');
  await readKind(page, 'paidAfterCancel', 'Dibayar setelah batal');
  const row = page.getByTestId('attention.paidAfterCancel.m-paid-cancelled');
  await expect(row).toContainText(/K7Q-\u2060?0007/);
  await expect(row).toContainText('kembalikan uangnya di servisan.');
  await shoot(page, 'phone-paid-after-cancel');
});

test('an owner sees a DP given back before the counter heard of a new fee', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await open(page, 'owner');
  await readKind(page, 'refundedUnheard', 'Belum dipotong biaya');
  const row = page.getByTestId('attention.refundedUnheard.m-refunded-unheard');
  await expect(row).toContainText(/K7Q-\u2060?0002/);
  await expect(row).toContainText('Cek servisan ini.');
  await shoot(page, 'phone-refunded-unheard');
});

test('an owner sees a DP given back for a cancel the server refused', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await open(page, 'owner');
  await readKind(page, 'refundedForRefused', 'Uang kembali, belum selesai');
  const row = page.getByTestId('attention.refundedForRefused.m-refunded-for-refused');
  await expect(row).toContainText(/K7Q-\u2060?0004/);
  await expect(row).toContainText('Servisan belum batal atau diserahkan.');
  await shoot(page, 'phone-refunded-for-refused');
});

test('an owner marks a cash record that changed a count as checked', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await open(page, 'owner');
  await readKind(page, 'cash', 'Catatan kas terlambat masuk');
  const row = page.getByTestId('attention.countChange.m-1');
  await expect(row).toBeVisible();
  await shoot(page, 'phone-count-change');
  // The row opens the record; marking it checked is the step there.
  await row.click();
  await expect(page.getByTestId('attention.countChanges.open')).toBeVisible();
  await shoot(page, 'phone-count-change-open');
  await page.getByTestId('attention.countChanges.check').click();
  await expect(page.getByTestId('attention.countChanges')).toHaveCount(0);
  await expect(page.getByTestId('attention.toast')).toContainText('Ditandai sudah dicek.');
});

test('an owner marks every flagged cash record checked at once, after a yes', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await open(page, 'owner', '&flagged=m-1,m-5');
  await readKind(page, 'cash', 'Catatan kas terlambat masuk');
  const all = page.getByTestId('attention.countChanges.checkAll');
  await expect(all).toBeVisible();
  await shoot(page, 'phone-count-changes-all');
  await all.click();
  const ask = page.getByTestId('attention.countChanges.checkAllAsk');
  await expect(ask).toContainText('Tandai 2 catatan sudah dicek?');
  await shoot(page, 'phone-count-changes-all-confirm');
  await page.getByTestId('attention.countChanges.checkAllAsk.confirm').click();
  await expect(page.getByTestId('attention.countChanges')).toHaveCount(0);
  await expect(page.getByTestId('attention.toast')).toContainText(
    '2 catatan ditandai sudah dicek.',
  );
});

test('an owner sees a count that lowered stock, with who counted and why, and marks it checked', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await open(page, 'owner');
  await readKind(page, 'stock', 'Stok berkurang saat dihitung');
  const section = page.getByTestId('attention.loweredCounts');
  await expect(section).toBeVisible();
  await expect(page.getByTestId('attention.kinds.stock.count')).toHaveText('1');
  const row = section.locator('[data-testid^="attention.loweredCount."]').first();
  await expect(row).toContainText('Dihitung 2 dari 3');
  await expect(row).toContainText('Pecah 1 saat dipasang');
  await expect(row).toContainText('Kurang 1');
  await shoot(page, 'phone-lowered-count');
  await row.click();
  await expect(page.getByTestId('attention.loweredCounts.open')).toBeVisible();
  await page.getByTestId('attention.loweredCounts.check').click();
  await expect(page.getByTestId('attention.loweredCounts')).toHaveCount(0);
  // Back on everything that waits; the flagged cash is its own: still waiting.
  await expect(page.getByTestId('attention.band.loss')).toBeVisible();
  await expect(page.getByTestId('attention.kinds.cash')).toBeVisible();
});

test('an owner checks a priced servisan finished with no repair type, then marks it checked', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await open(page, 'owner');
  await readKind(page, 'noRepairType', 'Harga tanpa jenis perbaikan');
  await expect(page.getByTestId('attention.noRepairTypes')).toBeVisible();
  const row = page.getByTestId('attention.noRepairType.t-9');
  await expect(row).toContainText('Port cas longgar');
  await expect(row).toContainText('Budi Santoso');
  await shoot(page, 'phone-no-repair-type');
  await row.click();
  await expect(page.getByTestId('attention.noRepairTypes.open')).toBeVisible();
  await sheetUp(page, 'attention.noRepairTypes.open');
  await shoot(page, 'phone-no-repair-type-open');
  await page.getByTestId('attention.noRepairTypes.check').click();
  await expect(page.getByTestId('attention.noRepairTypes')).toHaveCount(0);
});

test('an owner compares a flagged handover photo with the intake photo, then marks it checked', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await open(page, 'owner');
  await readKind(page, 'handoverPhoto', 'Foto serah terima berbeda');
  await expect(page.getByTestId('attention.handoverPhotos')).toBeVisible();
  const row = page.getByTestId('attention.handoverPhoto.t-8');
  await expect(row).toContainText('Ada kerusakan baru di foto serah terima');
  await shoot(page, 'phone-handover-photo');
  await row.click();
  await expect(page.getByTestId('attention.handoverPhotos.open')).toBeVisible();
  await sheetUp(page, 'attention.handoverPhotos.open');
  // The two photos side by side: the phone as it was left, and as it was handed back.
  await expect(page.getByTestId('attention.handoverPhotos.open.compare')).toContainText(
    'Saat diterima',
  );
  await expect(page.getByTestId('attention.handoverPhotos.open.compare.after')).toBeVisible();
  await shoot(page, 'phone-handover-photo-open');
  await page.getByTestId('attention.handoverPhotos.check').click();
  await expect(page.getByTestId('attention.handoverPhotos')).toHaveCount(0);
});

test('an owner sees which accessory was taken off a servisan, by whom and why, and marks it checked', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await open(page, 'owner');
  await readKind(page, 'accessory', 'Kelengkapan dihapus');
  await expect(page.getByTestId('attention.accessoryRemoveds')).toBeVisible();
  const row = page.getByTestId('attention.accessoryRemoved.t-2');
  await expect(row).toContainText('Casing');
  await expect(row).toContainText('Casing dibawa pulang pelanggan');
  await expect(row).toContainText('Siti Rahayu');
  await shoot(page, 'phone-accessory-removed');
  await row.click();
  await sheetUp(page, 'attention.accessoryRemoveds.open');
  await shoot(page, 'phone-accessory-removed-open');
  await page.getByTestId('attention.accessoryRemoveds.check').click();
  await expect(page.getByTestId('attention.accessoryRemoveds')).toHaveCount(0);
});

test('an owner sees a cancel that charged less than the store fee, by whom and why, and marks it checked', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await open(page, 'owner');
  await readKind(page, 'cancelFee', 'Biaya di bawah normal');
  await expect(page.getByTestId('attention.cancelFeeLows')).toBeVisible();
  const row = page.getByTestId('attention.cancelFeeLow.t-6');
  await expect(row).toContainText('Rp\u00A00');
  await expect(row).toContainText('Tombol power macet');
  await expect(row).toContainText('Biaya normal Rp\u00A050.000');
  await expect(row).toContainText('Sparepart tidak tersedia');
  await expect(row).toContainText('Yosua Wonda');
  await shoot(page, 'phone-cancel-fee-low');
  await row.click();
  await sheetUp(page, 'attention.cancelFeeLows.open');
  await shoot(page, 'phone-cancel-fee-low-open');
  await page.getByTestId('attention.cancelFeeLows.check').click();
  await expect(page.getByTestId('attention.cancelFeeLows')).toHaveCount(0);
});

test('a part in another Kualitas shows on its servisan and in Perlu dicek until it is checked', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await open(page, 'owner');
  await page.getByTestId('shell-tabs.repair').first().click();
  // Maria's charging port was agreed at Original; a KW screen is taken for it.
  await page.getByTestId('repair.board.row.t-2').first().click();
  await page.getByTestId('repair.ticket.parts.take').first().click();
  await page.getByTestId('inventory.take.search').locator('input').fill('LCD KW');
  await page.locator('[data-testid^="inventory.take.choice."]', { hasText: 'KW' }).first().click();
  await page.getByText('Ambil sparepart', { exact: true }).last().click();
  const notice = page.getByTestId('repair.ticket.wrongGrade');
  await expect(notice).toContainText('Kualitas sparepart berbeda');
  await expect(notice).toContainText('Disepakati: Ganti konektor cas (Original)');
  await notice.scrollIntoViewIfNeeded();
  await shoot(page, 'phone-wrong-grade-ticket');

  await page.getByTestId('repair.ticket.back').first().click();
  await page.getByTestId('shell-tabs.attention').first().click();
  await readKind(page, 'wrongGrades', 'Kualitas sparepart berbeda');
  const row = page.getByTestId('attention.wrongGrade.t-2');
  await expect(row).toContainText('K7Q-0011');
  await expect(row).toContainText('LCD');
  await expect(row).toContainText('Disepakati: Ganti konektor cas (Original)');
  await shoot(page, 'phone-wrong-grade-attention');

  await row.click();
  await page.getByTestId('repair.ticket.wrongGrade.check').click();
  await expect(page.getByTestId('repair.ticket.wrongGrade')).toHaveCount(0);
  await expect(page.getByText('Ditandai sudah dicek.')).toBeVisible();
  await page.getByTestId('repair.ticket.back').first().click();
  await expect(page.getByTestId('attention.wrongGrade.t-2')).toHaveCount(0);
});

test('an owner names the right part for a price under the margin, then takes the new price', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await open(page, 'owner');
  await readKind(page, 'margins', 'Persen untung di bawah batas');
  const section = page.getByTestId('attention.margins');
  const a14 = page.getByTestId('attention.margin.p-3');
  await expect(a14).toContainText('Untung\u00a017%, batas\u00a030%');
  await expect(a14).toContainText('LCD Samsung A14 Original · beli Rp 430.000');
  await shoot(page, 'phone-margins');
  await a14.click();
  const sheet = page.getByTestId('attention.margin.open');
  await expect(sheet).toContainText('Dari 4 servisan');
  await expect(sheet).toContainText('Gunakan Rp 615.000');
  await shoot(page, 'phone-margin-sheet');

  // The servisan learned the wrong LCD: the owner names the OLED one, which fits the A14.
  await page.getByTestId('attention.margin.change').click();
  await expect(page.getByTestId('attention.part.current')).toContainText(
    'LCD Samsung A14 Original',
  );
  await expect(page.getByTestId('attention.part.choice.d-2')).toContainText(
    'Harga beli Rp 520.000',
  );
  await shoot(page, 'phone-margin-part');
  await page.getByTestId('attention.part.choice.d-2').click();
  await expect(page.getByTestId('attention.toast')).toContainText(
    'Sparepart diganti ke LCD Samsung A14 OLED.',
  );
  await expect(a14).toContainText('LCD Samsung A14 OLED · beli Rp 520.000');

  await a14.click();
  await expect(sheet).toContainText('Sparepart dipilih');
  await page.getByTestId('attention.margin.use').click();
  await expect(a14).toHaveCount(0);
  await page.getByTestId('attention.margin.p-14').click();
  await page.getByTestId('attention.margin.keep').click();
  await expect(section).toHaveCount(0);
});

test('a busy store: requests lead, then losses by rupiah, then the rest', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await open(page, 'owner', '&busy=1');
  const bands = page.locator('[data-testid^="attention.band."]:not([data-testid$=".count"])');
  const ids = () => bands.evaluateAll((nodes) => nodes.map((node) => node.dataset['testid']));
  expect((await ids()).filter((id) => id?.split('.').length === 3)).toEqual([
    'attention.band.waiting',
    'attention.band.loss',
    'attention.band.other',
  ]);
  // The count is a badge beside the title, never "(14)" in it.
  await expect(page.getByTestId('attention.kinds.requests.count')).toHaveText('15');
  const rows = page
    .getByTestId('attention.band.waiting')
    .locator('[data-testid^="attention.request."]');
  await shoot(page, 'phone-busy');
  // A band shows its first rows; the rest open under them.
  await expect(rows.and(page.getByRole('button'))).toHaveCount(3);
  await page.getByTestId('attention.band.waiting.seeAll').click();
  await expect(rows.and(page.getByRole('button'))).toHaveCount(15);
  await page.getByTestId('attention.band.loss').scrollIntoViewIfNeeded();
  await shoot(page, 'phone-busy-loss');
});

test('an owner opens a store cost its nota does not back, sees the nota, and marks it checked', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await open(page, 'owner');
  await readKind(page, 'nota', 'Biaya tidak sesuai nota');
  const row = page.getByTestId('attention.notaMismatch.m-cost');
  await expect(row).toBeVisible();
  await expect(row).toContainText('Total nota');
  await row.scrollIntoViewIfNeeded();
  await shoot(page, 'phone-nota-mismatch');
  await row.click();
  await expect(page.getByTestId('attention.notaMismatchs.open')).toBeVisible();
  await expect(page.getByTestId('attention.notaMismatchs.open.photo')).toBeVisible();
  // Past the sheet's entrance.
  await page.waitForTimeout(400);
  await shoot(page, 'phone-nota-mismatch-open');
  await page.getByTestId('attention.notaMismatchs.open.photo').scrollIntoViewIfNeeded();
  await shoot(page, 'phone-nota-mismatch-open-photo');
  // The nota full screen, to read its figures; closing it lands back on the record.
  await page.getByTestId('attention.notaMismatchs.open.photo').click();
  await expect(page.getByTestId('attention.notaMismatchs.open.viewer')).toBeVisible();
  await shoot(page, 'phone-nota-mismatch-zoomed');
  await page.getByTestId('attention.notaMismatchs.open.viewer.close').click();
  await expect(page.getByTestId('attention.notaMismatchs.open')).toBeVisible();
  await page.getByTestId('attention.notaMismatchs.check').click();
  await expect(page.getByTestId('attention.notaMismatchs')).toHaveCount(0);
});

test('an owner opens a delivery that came in over its order, sends the extra back from the order', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await open(page, 'owner');
  await readKind(page, 'order', 'Belanja diterima lebih');
  await expect(page.getByTestId('attention.orderOvers')).toBeVisible();
  const row = page.getByTestId('attention.orderOver.rcpt-over');
  await expect(row).toContainText('Lebih 1');
  await expect(row).toContainText('Datang satu lagi, katanya susulan');
  await shoot(page, 'phone-order-over');
  await row.click();
  await expect(page.getByTestId('attention.orderOvers.open')).toBeVisible();
  await page.waitForTimeout(400);
  await expect(page.getByTestId('attention.orderOvers.open.fact.1')).toContainText('3');
  await shoot(page, 'phone-order-over-open');

  // The order opens under Barang, where the extra goes back to the supplier.
  await page.getByTestId('attention.orderOvers.open.openOrder').click();
  await expect(page.getByTestId('purchasing.order.overHint')).toBeVisible();
  await shoot(page, 'phone-order-over-order');
  await page.getByTestId('purchasing.order.overHint.action').click();
  const form = page.getByTestId('purchasing.returnForm');
  await expect(form).toBeVisible();
  await expect(form).toContainText('Sumber Jaya Sparepart');
  await shoot(page, 'phone-order-over-return');
});

test('a delivery repriced to its bill shows both prices and opens its order', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await open(page, 'owner');
  await readKind(page, 'billPrice', 'Harga disesuaikan tagihan');
  await expect(page.getByTestId('attention.billRepriceds')).toBeVisible();
  const row = page.getByTestId('attention.billRepriced.mv-repriced');
  await expect(row).toContainText('+Rp\u00A019.479/pcs');
  await expect(row).toContainText('Harga terima Rp\u00A0177.500, tagihan Rp\u00A0196.979');
  await shoot(page, 'phone-bill-repriced');
  await row.click();
  await expect(page.getByTestId('attention.billRepriceds.open')).toBeVisible();
  await page.waitForTimeout(400);
  // The pieces that came in at the bill's price.
  await expect(page.getByTestId('attention.billRepriceds.open.fact.0')).toHaveText('2');
  await shoot(page, 'phone-bill-repriced-open');
  await page.getByTestId('attention.billRepriceds.open.openOrder').click();
  await expect(page.getByTestId('attention')).toHaveCount(0);
});

test('an owner answers a cash-out in Perlu dicek itself, with its drawer, kind and amount', async ({
  page,
}) => {
  const tap = (testID: string) =>
    page.getByTestId(testID).filter({ visible: true }).first().click();
  // The counter asks for a store cost above the drawer's limit.
  await page.goto('/');
  await tap('preview.role.counter');
  await toServisan(page);
  await tap('shell-tabs.kas');
  await tap('money.kas.moveOut');
  await tap('money.move.kind.expense');
  await page.getByTestId('money.move.amount.field').fill('800000');
  await page.getByTestId('money.move.reason.field').fill('Ganti kaca etalase');
  await tap('money.move.category.upkeep');
  await tap('money.move.primary');
  await expect(page.getByTestId('money.kas.cashOutsWaiting')).toContainText('Ganti kaca etalase');

  // The owner answers it where it is listed: no servisan to open.
  await tap('ui.avatarButton');
  await tap('account-menu-switch-user');
  await page.getByText('Andi Pratama').first().click();
  for (const digit of '123456') {
    await page.getByRole('button', { name: digit, exact: true }).click();
  }
  // The owner lands on Perlu dicek, Beranda's first section.
  await expect(page.getByTestId('attention')).toBeVisible();
  const request = page.locator('[data-testid^="attention.request."]', {
    hasText: 'Ganti kaca etalase',
  });
  // The store's one drawer keeps its built-in name, so it reads in the sentence.
  await expect(request).toContainText('Biaya toko · Perbaikan toko · Dari laci kas');
  await request.scrollIntoViewIfNeeded();
  await shoot(page, 'phone-cash-out-row');
  await request.click();
  await expect(page.getByTestId('approvals.step')).toBeVisible();
  await expect(page.getByTestId('approvals.step.amount')).toContainText('800.000');
  await expect(page.getByTestId('approvals.step')).toContainText('Dari');
  // What it is for, and what already left the drawer that day, so the owner sees the whole day.
  await expect(page.getByTestId('approvals.step')).toContainText('Kategori: Perbaikan toko');
  await expect(page.getByTestId('approvals.step')).toContainText('mencatat biaya');
  await expect(page.getByTestId('approvals.step.reason')).toContainText('Ganti kaca etalase');
  // When it was asked reads as on the row; the step owns the bottom, so no place tabs under it.
  await expect(page.getByTestId('approvals.step.asked')).toContainText('Hari ini');
  await expect(page.getByTestId('shell-tabs').filter({ visible: true })).toHaveCount(0);
  await shoot(page, 'phone-cash-out-answer');
  await tap('approvals.step.primary');
  await expect(page.getByTestId('attention')).toBeVisible();
  await expect(request).toHaveCount(0);
});

test('an owner sees a clock its phone stamped long before it reached the server, and both times', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await open(page, 'owner');
  await readKind(page, 'clock', 'Absen perlu dicek');
  await expect(page.getByTestId('attention.clockFars')).toBeVisible();
  // Yosua clocked out far from the store; Siti's phone, set back an hour, stamped 07.58.
  await expect(page.getByTestId('attention.clockFar.att-far')).toContainText('km');
  const row = page.getByTestId('attention.clockFar.att-time-off');
  await expect(row).toContainText('68 menit');
  await expect(row).toContainText('Jam di HP berbeda dengan waktu diterima');
  await expect(row).toContainText('Absen masuk');
  await row.scrollIntoViewIfNeeded();
  await shoot(page, 'phone-clock-time-off');
  await row.click();
  await sheetUp(page, 'attention.clockFars.open');
  await expect(page.getByTestId('attention.clockFars.open').first()).toContainText('Diterima');
  await shoot(page, 'phone-clock-time-off-open');
});

test('an owner sees kasbon paid back after it was written off, and what the store owes now', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await open(page, 'owner');
  await readKind(page, 'kasbonOverpaid', 'Lebih bayar kasbon');
  await expect(page.getByTestId('attention.kasbonOverpaids')).toBeVisible();
  // Budi paid 200.000 at the counter, offline, after his kasbon was written off.
  const row = page.getByTestId('attention.kasbonOverpaid.kr-over');
  await expect(row).toContainText('Lebih\u00a0Rp\u00a0200.000');
  await expect(row).toContainText('Bayar kasbon Rp\u00a0200.000');
  await expect(row).toContainText('di Gaji');
  await row.scrollIntoViewIfNeeded();
  await shoot(page, 'phone-kasbon-overpaid');
  await row.click();
  await sheetUp(page, 'attention.kasbonOverpaids.open');
  await expect(page.getByTestId('attention.kasbonOverpaids.open').first()).toContainText('Oleh');
  await shoot(page, 'phone-kasbon-overpaid-open');
  // It is put right in Gaji: his pay opens, and back returns here.
  await page.getByTestId('attention.kasbonOverpaids.open.openPay').click();
  await expect(page.getByTestId('pay.person').first()).toContainText('Budi');
  // The pay page opens on what is over, with what puts it right.
  await expect(page.getByTestId('pay.person.kasbonOver')).toContainText(
    'Lebih bayar kasbon Rp\u00a0200.000',
  );
  // It names the payment: a salary just paid stands right under it.
  await expect(page.getByTestId('pay.person.kasbonOver.action')).toHaveText(
    /Batalkan pembayaran\skasbon/,
  );
  await shoot(page, 'phone-kasbon-overpaid-pay');
  await page.getByRole('button', { name: 'Kembali' }).filter({ visible: true }).first().click();
  await expect(page.getByTestId('attention')).toBeVisible();
});

test('an owner sees a month of pay that paid more commission than was owed', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await open(page, 'owner');
  await readKind(page, 'commissionOverpaid', 'Lebih bayar komisi');
  await expect(page.getByTestId('attention.commissionOverpaids')).toBeVisible();
  // Budi's last month went out before the office heard of a return on his sale.
  const row = page.getByTestId('attention.commissionOverpaid.po-2');
  await expect(row).toContainText('Lebih\u00a0Rp\u00a025.000');
  await expect(row).toContainText('Komisi dibayar Rp\u00a0180.000');
  await row.scrollIntoViewIfNeeded();
  await shoot(page, 'phone-commission-overpaid');
  await row.click();
  await sheetUp(page, 'attention.commissionOverpaids.open');
  await expect(page.getByTestId('attention.commissionOverpaids.open').first()).toContainText(
    'Oleh',
  );
  await shoot(page, 'phone-commission-overpaid-open');
});

test('an owner sees pay recorded offline over what another device changed', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await open(page, 'owner');
  await readKind(page, 'payOffline', 'Gaji dan kasbon perlu dicek');
  // Siti was paid before her new salary reached the office PC.
  const pay = page.getByTestId('attention.payOffline.po-1');
  await expect(pay).toContainText('dibayar Rp\u00a02.000.000');
  await expect(pay).toContainText('Lebih\u00a0Rp\u00a0200.000');
  await shoot(page, 'phone-pay-offline');
  await pay.click();
  await sheetUp(page, 'attention.payOfflines.open');
  await expect(page.getByTestId('attention.payOfflines.open').first()).toContainText('Oleh');
  await shoot(page, 'phone-pay-offline-open');
});

test('an owner sees money recorded through an account turned off meanwhile', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await open(page, 'owner');
  await readKind(page, 'accountClosed', 'Metode atau laci kas nonaktif');
  const row = page.getByTestId('attention.accountClosed.m-closed-account');
  await row.scrollIntoViewIfNeeded();
  await expect(row).toContainText('Transfer BNI');
  await expect(row).toContainText('Rp\u00a0275.000');
  await expect(row).toContainText('benar masuk ke Transfer BNI');
  await shoot(page, 'phone-account-closed');
  await row.click();
  await sheetUp(page, 'attention.accountCloseds.open');
  await shoot(page, 'phone-account-closed-open');
});

test('an owner sees a Kiriman written off as lost and an arrival voided, and marks them checked', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await open(page, 'owner');
  await readKind(page, 'transferLost', 'Hilang dalam kiriman');
  await expect(page.getByTestId('attention.transferLosts')).toBeVisible();
  const lostRow = page.locator('[data-testid^="attention.transferLost."]').first();
  await expect(lostRow).toContainText('1 hilang');
  await expect(lostRow).toContainText('Pecah di kapal');
  await shoot(page, 'phone-transfer-lost');
  await lostRow.click();
  await sheetUp(page, 'attention.transferLosts.open');
  await shoot(page, 'phone-transfer-lost-open');
  await page.getByTestId('attention.transferLosts.check').click();
  await expect(page.getByTestId('attention.transferLosts')).toHaveCount(0);

  await readKind(page, 'arrivalVoided', 'Kiriman batal diterima');
  await expect(page.getByTestId('attention.arrivalVoideds')).toBeVisible();
  const voidedRow = page.locator('[data-testid^="attention.arrivalVoided."]').first();
  await expect(voidedRow).toContainText('TR-M2X-0018');
  await expect(voidedRow).toContainText('Dicatat di Kiriman yang salah');
  await shoot(page, 'phone-arrival-voided');
  await voidedRow.click();
  await sheetUp(page, 'attention.arrivalVoideds.open');
  // "Ditandai sudah dicek." of the Kiriman before would read as said of this one.
  await expect(page.getByTestId('toast').filter({ visible: true })).toHaveCount(0);
  await shoot(page, 'phone-arrival-voided-open');
  // Its Kiriman opens from here, and back returns to Perlu dicek.
  await page.getByTestId('attention.arrivalVoideds.open.openRecord').click();
  await expect(
    page.getByText('Dari Toko Manokwari').filter({ visible: true }).first(),
  ).toBeVisible();
  await expect(page.getByTestId('attention.arrivalVoideds').filter({ visible: true })).toHaveCount(
    0,
  );
  await page.getByRole('button', { name: 'Kembali' }).filter({ visible: true }).first().click();
  await readKind(page, 'arrivalVoided', 'Kiriman batal diterima');
  await voidedRow.click();
  await sheetUp(page, 'attention.arrivalVoideds.open');
  await page.getByTestId('attention.arrivalVoideds.check').click();
  await expect(page.getByTestId('attention.arrivalVoideds')).toHaveCount(0);
});

test('an owner sees a return that reached the server after its days ran out, and marks it checked', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await open(page, 'owner');
  await readKind(page, 'arrivedLate', 'Masuk lewat batas waktu');
  await expect(page.getByTestId('attention.arrivedLates')).toBeVisible();
  const row = page.locator('[data-testid^="attention.arrivedLate."]').first();
  await expect(row).toContainText('Retur');
  await expect(row).toContainText('J-DEMO-B');
  await expect(row).toContainText(/2\s?hari\stanpa\sinternet/);
  await shoot(page, 'phone-arrived-late');
  await row.click();
  await sheetUp(page, 'attention.arrivedLates.open');
  const opened = page.getByTestId('attention.arrivedLates.open').first();
  await expect(opened).toContainText('Batas waktu');
  await expect(opened).toContainText('Sinkron terakhir');
  await shoot(page, 'phone-arrived-late-open');
  await page.getByTestId('attention.arrivedLates.open.openRecord').click();
  await expect(
    page
      .getByText(/^J-DEMO-B\d/)
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
  await shoot(page, 'phone-arrived-late-sale');
  await page.getByRole('button', { name: 'Kembali' }).filter({ visible: true }).first().click();
  await readKind(page, 'arrivedLate', 'Masuk lewat batas waktu');
  await row.click();
  await sheetUp(page, 'attention.arrivedLates.open');
  await page.getByTestId('attention.arrivedLates.check').click();
  await expect(page.getByTestId('attention.arrivedLates')).toHaveCount(0);
});

test('an owner sees a penawaran two devices sold offline, and marks it checked', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await open(page, 'owner');
  await readKind(page, 'quoteSoldTwice', 'Penawaran terjual dua kali');
  const row = page.locator('[data-testid^="attention.quoteSoldTwice."]').first();
  await expect(row).toContainText('Juga terjual di');
  await shoot(page, 'phone-quote-sold-twice');
  await row.click();
  await sheetUp(page, 'attention.quoteSoldTwices.open');
  await shoot(page, 'phone-quote-sold-twice-open');
  await page.getByTestId('attention.quoteSoldTwices.open.openRecord').click();
  await expect(
    page
      .getByText(/^J-DEMO-B\d/)
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Kembali' }).filter({ visible: true }).first().click();
  await readKind(page, 'quoteSoldTwice', 'Penawaran terjual dua kali');
  await row.click();
  await sheetUp(page, 'attention.quoteSoldTwices.open');
  await page.getByTestId('attention.quoteSoldTwices.check').click();
  await expect(page.getByTestId('attention.quoteSoldTwices')).toHaveCount(0);
});

test('an owner sees who passed their limit for the day while offline, and opens the servisan', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await open(page, 'owner');
  await readKind(page, 'dayLimit', 'Melebihi batas sehari');
  const row = page.getByTestId('attention.dayLimit.t-3');
  await expect(row).toContainText('Maria Kogoya');
  await expect(row).toContainText('Rp\u00a045.000');
  await shoot(page, 'phone-day-limit');
  await row.click();
  await sheetUp(page, 'attention.dayLimits.open');
  await shoot(page, 'phone-day-limit-open');
  await page.getByTestId('attention.dayLimits.open.openTicket').click();
  await expect(page.getByTestId('repair.ticket.status')).toBeVisible();
  await page.getByRole('button', { name: 'Kembali' }).filter({ visible: true }).first().click();
  await readKind(page, 'dayLimit', 'Melebihi batas sehari');
  await row.click();
  await sheetUp(page, 'attention.dayLimits.open');
  await page.getByTestId('attention.dayLimits.check').click();
  await expect(page.getByTestId('attention.dayLimits')).toHaveCount(0);
});

test('an owner sees a servisan two devices changed at once, and opens it', async ({ page }) => {
  await open(page, 'owner');
  await readKind(page, 'twoDevices', 'Diubah bersamaan');
  const row = page.getByTestId('attention.twoDevice.t-6');
  await expect(row).toContainText('mulai dikerjakan');
  await shoot(page, 'phone-two-devices');
  await row.click();
  await sheetUp(page, 'attention.twoDevices.open');
  await shoot(page, 'phone-two-devices-open');
  await page.getByTestId('attention.twoDevices.open').getByText('Buka servisan').click();
  await expect(page.getByTestId('repair.ticket.device').filter({ visible: true })).toBeVisible();
});

test('an owner sees a customer whose bon is overdue and opens their page', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await open(page, 'owner');
  await readKind(page, 'bon', 'Bon perlu ditagih');
  await expect(page.getByTestId('attention.bonCustomers')).toBeVisible();
  const row = page.locator('[data-testid^="attention.bonCustomer."]').first();
  await expect(row).toContainText('Yulianus Wenda');
  await expect(row).toContainText(/Lewat\sjatuh\stempo\s\d+\shari/);
  await row.scrollIntoViewIfNeeded();
  await shoot(page, 'phone-bon');
  await row.click();
  await expect(page.getByTestId('sales.customers.page').first()).toBeVisible();
  await expect(
    page.getByText('Yulianus Wenda', { exact: true }).filter({ visible: true }).first(),
  ).toBeVisible();
  await shoot(page, 'phone-bon-customer');
  // Back goes to Perlu dicek, which opened them, not to Pelanggan.
  await page.getByTestId('sales.customers.page.back').filter({ visible: true }).first().click();
  await expect(page.getByTestId('attention')).toBeVisible();
  // Jual, opened by its tab, no longer leads back there.
  await page.getByTestId('shell-tabs.sell').first().click();
  await page
    .getByTestId(/^sales\.customers\.row\./)
    .filter({ visible: true })
    .first()
    .click();
  await page.getByTestId('sales.customers.page.back').filter({ visible: true }).first().click();
  await expect(
    page
      .getByTestId(/^sales\.customers\.row\./)
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
});

test('an owner sees a part that keeps coming back faulty and opens the report behind it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner-ai');
  await readKind(page, 'oftenFaulty', 'Sering rusak');
  const row = page.locator('[data-testid^="attention.oftenFaulty."]').first();
  await expect(row).toContainText('LCD Samsung Galaxy A14 KW');
  await expect(row).toContainText('5 dari 18 pcs rusak dalam 90 hari');
  await shoot(page, 'phone-often-faulty');
  await row.click();
  await sheetUp(page, 'attention.oftenFaultys.open');
  await shoot(page, 'phone-often-faulty-open');
  await page.setViewportSize({ width: 1280, height: 800 });
  await shoot(page, 'tablet-often-faulty-open');
  await page.setViewportSize({ width: 360, height: 760 });

  await page.getByTestId('attention.oftenFaultys.open.openReport').click();
  await expect(page.getByTestId('reports-table-returnTypes')).toContainText('Persen kembali');
  // The table that counts the part stands first.
  await expect(page.locator('[data-testid^="reports-table-return"]').first()).toHaveAttribute(
    'data-testid',
    'reports-table-returnParts',
  );
  await expect(page.getByTestId('attention')).toHaveCount(0);
  await shoot(page, 'phone-often-faulty-report');
});

test('an owner searches Perlu dicek, and ticks records to mark them checked together', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await open(page, 'owner');
  const search = page.getByTestId('attention.search.field');
  await search.scrollIntoViewIfNeeded();
  await shoot(page, 'phone-search');
  await search.fill('xiomi redmi');
  await expect(page.getByTestId('attention.band.waiting')).toHaveCount(0);
  await expect(page.locator('[data-testid^="attention.loweredCount."]').first()).toBeVisible();
  await shoot(page, 'phone-search-found');
  await search.fill('zzqqxx');
  await expect(page.getByTestId('attention.noMatches')).toBeVisible();
  await shoot(page, 'phone-search-none');
  await search.fill('');

  await readKind(page, 'clock', 'Absen perlu dicek');
  const rows = page.getByTestId(/^attention\.clockFar\.[^.]+$/);
  await expect(rows).toHaveCount(2);
  await rows.first().scrollIntoViewIfNeeded();
  const first = (await rows.first().boundingBox())!;
  await page.mouse.move(first.x + first.width / 2, first.y + first.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(700);
  await page.mouse.up();
  const bar = page.getByTestId('attention.bulk');
  await expect(bar).toContainText('1 dipilih');
  await shoot(page, 'phone-ticking');
  await rows.nth(1).click();
  await expect(bar).toContainText('2 dipilih');
  await page.getByTestId('attention.bulk.check').click();
  await expect(page.getByTestId('attention.clockFars.checkAllAsk')).toBeVisible();
  await shoot(page, 'phone-ticked-ask');
  await page.getByTestId('attention.clockFars.checkAllAsk.confirm').click();
  await expect(rows).toHaveCount(0);
  await expect(bar).toHaveCount(0);
});
