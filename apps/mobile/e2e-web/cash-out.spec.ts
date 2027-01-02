/**
 * A store cost above the store's limit on the phone: the counter records the one the owner approved,
 * then asks for a larger one instead of saving it. Cash for the owner is saved whatever its size.
 * The owner sets the limit in Batas wewenang.
 */
import type { Page } from '@playwright/test';

import { expect, sheetUp, shoot as check, test } from './qa';
import { toServisan } from './shell';

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const fill = (page: Page, testID: string, text: string) =>
  page.getByTestId(`${testID}.field`).fill(text);
const shoot = (page: Page, name: string) => check(page, 'cash-out', name);

const APPROVED = '01920000-0000-7000-8000-00000000ca01';

test('the counter records an approved cash-out, then asks for one above the limit', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=counter');
  await toServisan(page);
  await tap(page, 'shell-tabs.kas');
  const approved = page.getByTestId('money.kas.cashOuts');
  await expect(approved).toContainText('Servis AC toko');
  // The amount ends on the row's edge; under it Catat is the next step at the end, and taking it back
  // stands clear of it at the start (each asks before it does anything).
  const row = page.getByTestId(`money.kas.cashOut.${APPROVED}`).first();
  const record = (await page
    .getByTestId(`money.kas.cashOut.${APPROVED}.record`)
    .first()
    .boundingBox())!;
  const withdraw = (await page
    .getByTestId(`money.kas.cashOut.${APPROVED}.withdraw`)
    .first()
    .boundingBox())!;
  // At a large font size the two no longer fit on one line, and Catat takes the next.
  const beside = record.x >= withdraw.x + withdraw.width + 8;
  const under = record.y >= withdraw.y + withdraw.height;
  expect(beside || under).toBe(true);
  await expect(row).toContainText('Disetujui\u00a0Andi\u00a0Pratama');
  await approved.scrollIntoViewIfNeeded();
  await shoot(page, 'kas-approved');

  // A small store cost is saved with its receipt photo.
  await tap(page, 'money.kas.moveOut');
  await tap(page, 'money.move.kind.expense');
  await fill(page, 'money.move.amount', '35000');
  await fill(page, 'money.move.reason', 'Lakban dan plastik');
  await tap(page, 'money.move.category.supplies');
  // The photo tile may be scrolled away, so the button says what is still missing.
  await expect(page.getByTestId('money.move.primaryHint')).toHaveText(/^Ambil foto nota\sdulu\.$/);
  await page.getByTestId('money.move.receipt').scrollIntoViewIfNeeded();
  await shoot(page, 'move-receipt-empty');
  await tap(page, 'money.move.receipt.press');
  await expect(page.getByTestId('money.move.receiptThumb.image')).toBeVisible();
  await shoot(page, 'move-receipt-taken');
  await tap(page, 'money.move.primary');
  await expect(page.getByTestId('money.kas.moves')).toContainText('Lakban dan plastik');

  // Riwayat shows the receipt.
  await tap(page, 'money.kas.history');
  await page.getByTestId('money.history').getByText('Lakban dan plastik').first().click();
  await expect(page.getByTestId('money.history.receiptSheet')).toBeVisible();
  await shoot(page, 'history-receipt');
  // The photo opens full screen, to zoom into the receipt's figures.
  await tap(page, 'money.history.receiptOpen');
  await expect(page.getByTestId('money.history.receiptViewer')).toBeVisible();
  await shoot(page, 'history-receipt-zoom');
  await tap(page, 'money.history.receiptViewer.close');
  await expect(page.getByTestId('money.history.receiptViewer')).toBeHidden();
  await page
    .getByTestId('money.history.receiptSheet')
    .getByRole('button', { name: 'Tutup', exact: true })
    .last()
    .click();
  await expect(page.getByTestId('money.history.receiptSheet')).toBeHidden();
  await page.getByRole('button', { name: 'Kembali' }).first().click();

  await tap(page, `money.kas.cashOut.${APPROVED}.record`);
  await expect(page.getByTestId('money.kas.cashOut.confirm.sheet')).toBeVisible();
  await expect(page.getByTestId('money.kas.cashOut.confirm.sheet')).toContainText('Rp\u00a0');
  await shoot(page, 'record-confirm');
  await tap(page, 'money.kas.cashOut.confirm.confirm');
  await expect(approved).toBeHidden();
  await expect(page.getByTestId('money.kas.moves')).toContainText('Servis AC toko');

  // The day's limit is used up by now, and this one is above it alone.
  await tap(page, 'money.kas.moveOut');
  await tap(page, 'money.move.kind.expense');
  await fill(page, 'money.move.amount', '800000');
  await fill(page, 'money.move.reason', 'Ganti kaca etalase');
  await tap(page, 'money.move.category.upkeep');
  await expect(page.getByTestId('money.move.askHint')).toContainText('Rp\u00a0500.000');
  await expect(page.getByTestId('money.move.primary')).toContainText('Minta persetujuan');
  await shoot(page, 'move-ask');
  await tap(page, 'money.move.primary');
  await expect(page.getByTestId('money.kas.toast')).toContainText('Permintaan dikirim ke pemilik.');
  await expect(page.getByTestId('money.kas.notice')).toHaveCount(0);

  const waiting = page.getByTestId('money.kas.cashOutsWaiting');
  await expect(waiting).toContainText('Ganti kaca etalase');
  await waiting.scrollIntoViewIfNeeded();
  await shoot(page, 'kas-waiting');

  // Not needed after all: the asker takes it back, after a confirm.
  await waiting.locator('[data-testid$=".withdraw"]').first().click();
  const confirm = page.getByTestId('money.kas.cashOut.withdrawConfirm.sheet');
  // It names the request and says what taking it back means.
  await expect(confirm).toContainText(/Batalkan permintaan\sRp.800\.000\?/);
  await expect(confirm).toContainText('Permintaan ini akan dibatalkan.');
  await sheetUp(page, 'money.kas.cashOut.withdrawConfirm');
  await shoot(page, 'withdraw-waiting-confirm');
  await tap(page, 'money.kas.cashOut.withdrawConfirm.confirm');
  await expect(waiting).toBeHidden();
});

test('the counter takes back an approved cash-out it no longer needs', async ({ page }) => {
  await page.goto('/?screen=repair&state=counter');
  await toServisan(page);
  await tap(page, 'shell-tabs.kas');
  await expect(page.getByTestId('money.kas.cashOuts')).toContainText('Servis AC toko');
  await tap(page, `money.kas.cashOut.${APPROVED}.withdraw`);
  const confirm = page.getByTestId('money.kas.cashOut.withdrawConfirm.sheet');
  await expect(confirm).toContainText(/Batalkan permintaan\sRp.750\.000\?/);
  await expect(confirm).toContainText('Uang batal diambil dan persetujuan pemilik hangus.');
  await sheetUp(page, 'money.kas.cashOut.withdrawConfirm');
  await shoot(page, 'withdraw-approved-confirm');
  await tap(page, 'money.kas.cashOut.withdrawConfirm.confirm');
  await expect(page.getByTestId('money.kas.cashOuts')).toBeHidden();
  await expect(page.getByTestId('money.kas.toast')).toContainText(
    /Permintaan Rp.750\.000\sdibatalkan\./,
  );
});

test('the counter deposits into the bank above the limit without asking', async ({ page }) => {
  await page.goto('/?screen=repair&state=counter');
  await toServisan(page);
  await tap(page, 'shell-tabs.kas');
  await tap(page, 'money.kas.moveOut');
  await tap(page, 'money.move.kind.deposit');
  await fill(page, 'money.move.amount', '1500000');
  await fill(page, 'money.move.reason', 'Setor hasil minggu ini');
  // The bank statement checks a deposit (Cek catatan bank), so no store owner is asked first.
  await expect(page.getByTestId('money.move.primary')).not.toContainText('Minta persetujuan');
  await shoot(page, 'deposit-no-ask');
});

test('the counter hands the owner more than the limit without asking', async ({ page }) => {
  await page.goto('/?screen=repair&state=counter');
  await toServisan(page);
  await tap(page, 'shell-tabs.kas');
  await tap(page, 'money.kas.moveOut');
  await page.getByTestId('money.move').getByText('Setor ke pemilik').first().click();
  await fill(page, 'money.move.amount', '1500000');
  await fill(page, 'money.move.reason', 'Hasil minggu ini');
  await expect(page.getByTestId('money.move.primary')).not.toContainText('Minta persetujuan');
  await shoot(page, 'handover-no-ask');
});

test('the owner sets what one person may spend on costs in a day', async ({ page }) => {
  await page.goto('/?screen=limits&state=ready');
  const row = page.getByTestId('limits-costs');
  await expect(row).toContainText(/Rp.500\.000 per orang/);
  await shoot(page, 'limits');
  await row.click();
  const limit = page.getByTestId('money.costLimit.amount.field');
  await expect(limit).toHaveValue(/500\.000/);
  await limit.fill('1000000');
  await expect(limit).toHaveValue(/1\.000\.000/);
  await shoot(page, 'cost-limit');
  await tap(page, 'money.costLimit.primary');
  await expect(row).toContainText(/Rp.1\.000\.000/);
  await shoot(page, 'limits-saved');
});

test('without internet the cost limit is still there to set', async ({ page }) => {
  await page.goto('/?screen=limits&state=unreachable');
  await expect(page.getByTestId('limits-costs')).toContainText(/Rp.500\.000/);
  await shoot(page, 'limits-offline');
});

test('an owner photographs a receipt first and the cost is filled from it', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await tap(page, 'shell-tabs.kas');
  await tap(page, 'money.kas.moveOut');
  await tap(page, 'money.move.kind.expense');
  await page.getByTestId('money.move.receipt').scrollIntoViewIfNeeded();
  await shoot(page, 'scan-empty');
  await tap(page, 'money.move.receipt.press');
  // The reading fills only what is empty, and says so beside the photo.
  await expect(page.getByTestId('money.move.receiptNote')).toContainText('Terisi dari nota');
  await expect(page.getByTestId('money.move.amount.field')).toHaveValue(/50/);
  await expect(page.getByTestId('money.move.reason.field')).toHaveValue('Bensin motor');
  await shoot(page, 'scan-filled');
  await page.getByTestId('money.move.amount').scrollIntoViewIfNeeded();
  await shoot(page, 'scan-filled-top');
  // A different amount typed is said, never changed back.
  await fill(page, 'money.move.amount', '45000');
  await expect(page.getByTestId('money.move.amountNote')).toContainText('Total di nota');
  await shoot(page, 'scan-other-total');
  await tap(page, 'money.move.primary');
  await expect(page.getByTestId('money.kas.moves')).toContainText('Bensin motor');
});

test('an owner is told when taking money would leave too little, and may still take it', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await tap(page, 'shell-tabs.kas');
  await tap(page, 'money.kas.moveOut');
  await page.getByTestId('money.move').getByText('Setor ke pemilik').first().click();
  await fill(page, 'money.move.amount', '3000000');
  await fill(page, 'money.move.reason', 'Setor');
  const note = page.getByTestId('money.move.spend');
  await expect(note).toContainText('Setelah ini, sisa uang diperkirakan');
  await expect(note).toContainText('agar tetap aman');
  await shoot(page, 'spend-warning');
  // An amount that leaves enough says nothing.
  await fill(page, 'money.move.amount', '500000');
  await expect(note).toBeHidden();
  await fill(page, 'money.move.amount', '3000000');
  await expect(note).toBeVisible();
  await tap(page, 'money.move.primary');
  await expect(page.getByTestId('money.kas.moves')).toContainText('Setor');
});
