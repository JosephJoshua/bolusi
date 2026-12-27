/**
 * Supplier returns driven through the real phone screens in a browser, over the in-memory demo
 * (`packages/modules/src/purchasing/returns/demo.ts`): an owner reads the Retur list, opens a return
 * still with the supplier, records a credit note for what is left, and sends a new return from
 * Rusak with a reason. A screenshot per step into `artifacts/returns/`, each checked against the
 * design guide.
 *
 * HONEST CEILING: a browser approximation of the phone. The number pad is device QA.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { toServisan } from './shell.js';

const shoot = (page: Page, name: string) => check(page, 'returns', name);

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();

const returnWith = (page: Page, text: string | RegExp) =>
  page.locator('[data-testid^="purchasing.orders.return."]').filter({ hasText: text }).first();

/** Opens a return: "Siap diklaim" sits above the list, so a row is first brought clear of the dock. */
async function openReturn(page: Page, text: string | RegExp): Promise<void> {
  const row = returnWith(page, text);
  await row.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await row.click();
}

async function openReturns(page: Page): Promise<void> {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await tap(page, 'shell-tabs.items');
  await tap(page, 'items.sections.orders');
  await tap(page, 'purchasing.orders.filter.returns');
  await expect(returnWith(page, 'Di supplier')).toBeVisible();
}

test('the Retur list, and recording a credit for what is still out', async ({ page }) => {
  await openReturns(page);
  await expect(returnWith(page, 'Selesai')).toBeVisible();
  await shoot(page, '01-list');

  await openReturn(page, 'Di supplier');
  await expect(page.getByTestId('purchasing.return.history')).toContainText('Diganti');
  await expect(page.getByTestId('purchasing.return.lines')).toContainText('masih di supplier');
  await shoot(page, '02-return');

  await tap(page, 'purchasing.return.settle');
  await expect(page.getByText('Pilih keputusan supplier dulu.')).toBeVisible();
  await shoot(page, '03-settle');
  await page.getByTestId('purchasing.returnSettle.note').first().scrollIntoViewIfNeeded();
  await shoot(page, '03-settle-lines');
  await tap(page, 'purchasing.returnSettle.outcome.credited');
  await expect(page.getByText('Isi nilai saldo dulu.')).toBeVisible();
  await page.getByTestId('purchasing.returnSettle.amount.field').first().fill('250000');
  await page.getByTestId('purchasing.returnSettle.reference.field').first().fill('CN-0412');
  await shoot(page, '04-settle-credit');
  await page.getByText('Simpan', { exact: true }).last().click();

  await expect(page.getByTestId('toast').filter({ visible: true })).toContainText(
    'Hasil retur dicatat.',
  );
  await expect(page.getByTestId('purchasing.return.stage')).toContainText('Selesai');
  await expect(page.getByTestId('purchasing.return.history')).toContainText('250.000');
  await expect(page.getByTestId('purchasing.return.settle')).toHaveCount(0);
  await page.getByTestId('purchasing.return.history').scrollIntoViewIfNeeded();
  await shoot(page, '05-settled');

  // The credit note was entered wrong: voided with why, the parts are out at the supplier again.
  await page.locator('[data-testid^="purchasing.return.voidCredit."]').first().click();
  await expect(page.getByText('Tulis alasan dulu.')).toBeVisible();
  await page.getByTestId('purchasing.voidCredit.reason.field').first().fill('Nominal salah ketik');
  await shoot(page, '05b-void-credit');
  await page.getByText('Batalkan saldo', { exact: true }).last().click();
  await expect(page.getByTestId('toast').filter({ visible: true })).toContainText(
    'Saldo supplier dibatalkan.',
  );
  await expect(page.getByTestId('purchasing.return.stage')).toContainText('Di supplier');
  await expect(page.getByTestId('purchasing.return.history')).toContainText(
    'Alasan: Nominal salah ketik',
  );
  await expect(page.getByTestId('purchasing.return.settle')).toBeVisible();
  await page
    .locator('[data-testid^="purchasing.return.voidedCredit."]')
    .first()
    .scrollIntoViewIfNeeded();
  await shoot(page, '05c-credit-voided');
});

test('a refused return says what came back', async ({ page }) => {
  await openReturns(page);
  await openReturn(page, 'Selesai');
  await expect(page.getByTestId('purchasing.return.history')).toContainText('Ditolak');
  await expect(page.getByTestId('purchasing.return.settle')).toHaveCount(0);
  await shoot(page, '06-refused');
});

test('an owner sends parts back with a reason', async ({ page }) => {
  await openReturns(page);
  await tap(page, 'purchasing.orders.newReturn');
  await expect(page.getByText('Pilih supplier dulu.')).toBeVisible();
  await shoot(page, '07-form-empty');
  await tap(page, 'purchasing.returnForm.supplier.open');
  await page.locator('[data-testid^="purchasing.supplierPick.sup-"]').first().click();
  await expect(page.getByText('Tambahkan barang dulu.')).toBeVisible();
  await tap(page, 'purchasing.returnForm.addPart');
  await expect(page.getByTestId('purchasing.returnPick').first()).toBeVisible();
  await shoot(page, '08-pick-part');
  // A part kept both in stock and in Rusak starts from Rusak, and either can be chosen.
  await page
    .locator('[data-testid^="purchasing.returnPick.choice."]')
    .filter({ hasText: 'Rusak' })
    .first()
    .click();
  await expect(page.getByText('Isi alasan retur dulu.')).toBeVisible();
  await expect(page.locator('[data-testid$=".place.rusak"]').first()).toBeVisible();
  await shoot(page, '09-form-part');
  await page.locator('[data-testid$=".place.stock"]').first().click();
  await page.getByTestId('purchasing.returnForm.reason.field').first().fill('Layar mati total');
  await shoot(page, '10-form-ready');
  await page.getByText('Kirim retur', { exact: true }).last().click();

  await expect(page.getByTestId('toast').filter({ visible: true })).toContainText('Retur dikirim.');
  await expect(page.getByTestId('purchasing.return.stage')).toContainText('Di supplier');
  await shoot(page, '11-sent');

  // Recorded by mistake: cancelled with why, and the part is back where it was kept.
  await tap(page, 'purchasing.return.cancel');
  await expect(page.getByText('Tulis alasan dulu.')).toBeVisible();
  await shoot(page, '12-cancel');
  await page.getByTestId('purchasing.cancel.reason.field').first().fill('Salah pilih supplier');
  await shoot(page, '12b-cancel-ready');
  await page.getByText('Batalkan retur', { exact: true }).last().click();
  await expect(page.getByTestId('toast').filter({ visible: true })).toContainText(
    'Retur dibatalkan.',
  );
  await expect(page.getByTestId('purchasing.return.stage')).toContainText('Dibatalkan');
  await expect(page.getByTestId('purchasing.return.settle')).toHaveCount(0);
  await shoot(page, '13-cancelled');
});
