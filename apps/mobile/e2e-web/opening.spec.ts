/**
 * "Mulai menggunakan Bolusi" on the phone: an owner opens it from Kas, imports the demo's sheet of
 * debts from before Bolusi (to enter, to fix), reads the lists after, cancels a bon entered by
 * mistake, and finds the bon that stands on its customer's page. Screenshots go to `artifacts/opening/`.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { toServisan } from './shell';

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const shoot = (page: Page, name: string) => check(page, 'opening', name);

test('an owner imports what was owed before Bolusi and cancels a mistake', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await tap(page, 'shell-tabs.kas');
  await page.getByTestId('money.kas.beforeBolusi').filter({ visible: true }).first().click();
  await expect(page.getByTestId('repair.opening.none')).toBeVisible();
  await shoot(page, 'empty');

  // A store that owed nothing says so, and can take it back.
  await tap(page, 'repair.opening.answerNone');
  const answered = page.getByTestId('repair.opening.answered');
  await expect(answered).toContainText('Tidak ada utang atau bon lama.');
  await expect(page.getByTestId('repair.opening.answerNone')).toHaveCount(0);
  await shoot(page, 'answered-none');
  await tap(page, 'repair.opening.answerChange');
  await expect(answered).toHaveCount(0);

  await tap(page, 'repair.opening.primary');
  await shoot(page, 'pick');
  await tap(page, 'repair.openingImport.primary');
  await expect(page.getByTestId('repair.openingImport.add.supplier')).toContainText('3.325.000');
  await expect(page.getByTestId('repair.openingImport.fix.8')).toContainText(
    'Nama karyawan tidak ditemukan.',
  );
  // The sheet's Markus Yikwa has a number Bolusi knows as Markus Wenda's.
  await expect(page.getByTestId('repair.openingImport.renamed.4')).toContainText('Markus Wenda');
  await shoot(page, 'preview');
  await tap(page, 'repair.openingImport.primary');
  await expect(page.getByText('6 data dicatat.').first()).toBeVisible();

  await expect(page.getByTestId('repair.opening.supplier.standing')).toContainText('3.325.000');
  await shoot(page, 'lists');
  await page.getByTestId('repair.opening.bon').getByText('Ester Mandowen').click();
  await tap(page, 'repair.openingCancel.primary');
  await expect(page.getByText('Tulis alasan dulu.')).toBeVisible();
  await page.getByTestId('repair.openingCancel.reason.field').fill('Jumlahnya salah');
  await shoot(page, 'cancel');
  await tap(page, 'repair.openingCancel.primary');
  await expect(page.getByTestId('repair.opening.bon')).toContainText('Dibatalkan');
  await expect(page.getByTestId('repair.opening.bon.standing')).toContainText('400.000');
  await shoot(page, 'cancelled');

  // The bon that stands is on its customer's page with the day it falls due, ready to be paid.
  await page.getByRole('button', { name: 'Kembali' }).first().click();
  await tap(page, 'shell-tabs.sell');
  await tap(page, 'sell.sections.customers');
  await page.getByTestId('sales.customers.search.field').first().fill('markus wenda');
  await page
    .getByTestId(/^sales\.customers\.row\./)
    .filter({ hasText: 'Markus Wenda' })
    .first()
    .click();
  const owed = page.getByTestId('sales.customers.page.owed').first();
  await expect(owed).toContainText('Bon sebelum Bolusi');
  await expect(owed).toContainText('Rp\u00a0400.000');
  // The sheet's due day is fixed, so it reads as a date or, near today, as "kemarin" and the like.
  await expect(owed).toContainText(/Jatuh tempo (20\s?Des|kemarin|hari\sini|besok)/i);
  await shoot(page, 'customer-page');
});
