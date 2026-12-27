/**
 * A drawer's day on the phone: the first cash asks to open it, Buka kas counts it and the payment
 * goes through, Ganti kasir hands it over, Tutup kas closes it, and the owner settling a shortage
 * sees that the shift opened right.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { addDrawer, toServisan } from './shell';

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const fill = (page: Page, testID: string, text: string) =>
  page.getByTestId(`${testID}.field`).fill(text);
const shoot = (page: Page, name: string) => check(page, 'drawer-day', name);

test('opened by the first cash, handed over, closed and settled', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await addDrawer(page, 'Laci aksesoris');
  await page.getByTestId('money.kas.drawers').getByText('Laci aksesoris').click();
  await expect(page.getByTestId('money.kas.count')).toHaveText('Buka kas');
  await shoot(page, 'kas-unopened');

  // A customer pays a debt in cash: the drawer is counted first, then the payment is saved.
  await page
    .getByTestId(/^money\.kas\.owed\.[^.]+$/)
    .first()
    .click();
  await tap(page, 'money.receive.pay.line0.method.cash');
  await tap(page, 'money.receive.primary');
  await expect(page.getByTestId('money.openFirst')).toBeVisible();
  await page.waitForTimeout(400);
  await shoot(page, 'ask');
  await tap(page, 'money.openFirst.confirm');
  await shoot(page, 'open-empty');
  await fill(page, 'money.openFirst.count.counted', '100000');
  await tap(page, 'money.openFirst.count.primary');
  await expect(page.getByTestId('money.openFirst.count')).toHaveCount(0);
  await expect(page.getByTestId('money.receive.primary')).toHaveCount(0);
  await shoot(page, 'paid');
});

test('the counter hands the drawer over and closes it', async ({ page }) => {
  await page.goto('/?screen=repair&state=counter');
  await toServisan(page);
  await tap(page, 'shell-tabs.kas');
  // Cash went through today with nobody opening it: closing leads, opening is still there.
  await expect(page.getByTestId('money.kas.count')).toHaveText('Tutup kas');
  await shoot(page, 'kas-skipped-blind');
  await tap(page, 'money.kas.count.open');
  await fill(page, 'money.count.counted', '1000');
  await tap(page, 'money.count.primary');
  await fill(page, 'money.count.note', 'Uang kecil di laci belakang');
  await tap(page, 'money.count.primary');
  await expect(page.getByTestId('money.kas.lastCount')).toContainText('Dibuka');
  await shoot(page, 'kas-open-blind');
  await tap(page, 'money.kas.count.handover');
  await shoot(page, 'handover');
  await page.getByTestId('money.count.back').click();
  await tap(page, 'money.kas.count');
  await shoot(page, 'close-empty');
});

test('an owner settling a shortage sees how the shift opened', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await addDrawer(page, 'Laci aksesoris');
  await page.getByTestId('money.kas.drawers').getByText('Laci aksesoris').click();
  await tap(page, 'money.kas.count');
  await fill(page, 'money.count.counted', '100000');
  await tap(page, 'money.count.primary');
  await expect(page.getByTestId('money.kas.count')).toHaveText('Tutup kas');
  await shoot(page, 'kas-open');
  await tap(page, 'money.kas.count');
  await fill(page, 'money.count.counted', '80000');
  await fill(page, 'money.count.note', 'Salah kembalian');
  await tap(page, 'money.count.primary');
  await expect(page.getByTestId('money.kas.count')).toHaveText('Hitung ulang');
  await shoot(page, 'kas-closed');
  await page.getByTestId('money.kas.differences').getByText('20.000').first().click();
  await expect(page.getByTestId('money.settle.shift')).toContainText('Pas');
  await shoot(page, 'settle');
});
