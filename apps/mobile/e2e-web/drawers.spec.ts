/**
 * Several cash drawers on the phone: an owner adds one in Metode pembayaran and limits it to a role,
 * Kas then switches between the drawers, and Pindah kas moves cash from one to the other.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { toServisan } from './shell';

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const fill = (page: Page, testID: string, text: string) =>
  page.getByTestId(`${testID}.field`).fill(text);
const shoot = (page: Page, name: string) => check(page, 'drawers', name);

test('an owner adds a drawer for the Manajer, then moves cash into it from Kas', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await tap(page, 'ui.avatarButton');
  await tap(page, 'shell-open-settings');
  await tap(page, 'settings-section-money');
  await tap(page, 'settings-payment-methods');
  await expect(page.getByTestId('money.methods.drawer.cash')).toContainText('Semua jabatan');
  await shoot(page, 'methods-one-drawer');

  await tap(page, 'money.methods.addDrawer');
  await fill(page, 'money.drawerForm.name', 'Laci aksesoris');
  await tap(page, 'money.drawerForm.scope.some');
  await tap(page, 'money.drawerForm.role.role-manajer');
  await shoot(page, 'drawer-form');
  await tap(page, 'money.drawerForm.primary');
  await expect(page.getByText('Laci aksesoris disimpan.')).toBeVisible();
  await shoot(page, 'methods-two-drawers');

  // Back out of Metode pembayaran and Settings to the tabs.
  const kasTab = page.getByTestId('shell-tabs.kas');
  for (let step = 0; step < 3 && !(await kasTab.isVisible()); step += 1) {
    await page.getByRole('button', { name: 'Kembali' }).first().click();
  }
  await kasTab.click();
  await expect(page.getByTestId('money.kas.drawers')).toBeVisible();
  await shoot(page, 'kas-main-drawer');
  // The board's last row scrolls clear of the bottom dock.
  await page.mouse.move(180, 400);
  await page.mouse.wheel(0, 4000);
  await shoot(page, 'kas-main-drawer-end');
  await page.mouse.wheel(0, -4000);
  // The drawer pills on both tablets, then back to the phone.
  const phone = page.viewportSize();
  await page.setViewportSize({ width: 800, height: 1280 });
  await shoot(page, 'kas-drawers-tablet-upright');
  await page.setViewportSize({ width: 1280, height: 800 });
  await shoot(page, 'kas-drawers-tablet-sideways');
  if (phone !== null) await page.setViewportSize(phone);

  await tap(page, 'money.kas.moveOut');
  await tap(page, 'money.move.kind.transfer');
  await expect(page.getByTestId('money.move.target')).toContainText('Laci aksesoris');
  await fill(page, 'money.move.amount', '50000');
  await fill(page, 'money.move.reason', 'Uang kembalian');
  await shoot(page, 'move-transfer');
  await tap(page, 'money.move.primary');

  await page.getByTestId('money.kas.drawers').getByText('Laci aksesoris').click();
  await expect(page.getByTestId('money.kas.expected')).toContainText('50.000');
  // The figure rolls in as the drawer's balance arrives; shoot it settled.
  await page.waitForTimeout(400);
  await shoot(page, 'kas-accessories-drawer');

  // The accessories drawer counted short, then Kas back on the main drawer: the owner sees and
  // settles that drawer's difference there, and the phone keeps the main drawer.
  await tap(page, 'money.kas.count');
  await fill(page, 'money.count.counted', '40000');
  await fill(page, 'money.count.note', 'Kurang uang kecil');
  await tap(page, 'money.count.primary');
  await page.getByTestId('money.kas.drawers').getByText('Laci utama').click();
  const differences = page.getByTestId('money.kas.differences');
  await expect(differences).toContainText('Laci aksesoris');
  await differences.scrollIntoViewIfNeeded();
  await shoot(page, 'kas-other-drawer-difference');
  await differences.getByText('Laci aksesoris').click();
  await expect(page.getByTestId('money.settle.drawer')).toHaveText('Laci aksesoris');
  await expect(page.getByTestId('money.settle.difference')).toContainText('10.000');
  await fill(page, 'money.settle.reason', 'Dicatat sebagai kurang');
  await shoot(page, 'settle-other-drawer');
  await tap(page, 'money.settle.primary');
  await expect(page.getByTestId('money.kas.differences')).not.toContainText('Laci aksesoris');
  // Back on the main drawer: not the accessories drawer's Rp 50.000 (the main one may end in it).
  await expect(page.getByTestId('money.kas.expected')).not.toContainText(/(?<![\d.])50\.000/);

  // Uang saat ini: both drawers with their cash now, and each account's money in for the period.
  await tap(page, 'money.kas.positions');
  await expect(page.getByTestId('money.positions.drawers')).toContainText('Laci aksesoris');
  await expect(page.getByTestId('money.positions.flows')).toBeVisible();
  await shoot(page, 'positions-today');
  await page.getByTestId('money.positions.period').getByText('30 hari').click();
  await shoot(page, 'positions-month');
});
