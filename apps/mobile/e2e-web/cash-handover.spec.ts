/**
 * "Setor ke pemilik" on the phone: in Perlu dicek the owner says cash reached them, takes that back,
 * says "Belum" (it stays there with the person's name), and makes one that never came a kasbon.
 */
import { expect, sheetUp, shoot as check, test } from './qa';
import { readKind } from './shell.js';

test('an owner answers cash handed to them, and settles what never came', async ({ page }) => {
  const shoot = (name: string) => check(page, 'cash-handover', name);
  await page.goto('/?screen=repair&state=owner');
  await expect(page.getByTestId('attention')).toBeVisible();
  await readKind(page, 'handover', 'Setoran ke pemilik');
  const waiting = page
    .locator('button[data-testid^="attention.handover."]')
    .filter({ hasText: '750.000' });
  const missing = page.locator('button[data-testid^="attention.handoverMissing."]');
  await expect(waiting).toContainText('Sudah Anda terima?');
  await shoot('waiting');

  await waiting.click();
  const sheet = page.getByTestId('attention.handover.open');
  await sheetUp(page, 'attention.handover.open');
  await expect(sheet).toContainText('Uang ini sudah Anda terima?');
  await shoot('sheet');
  await page.getByTestId('attention.handover.open.matched').click();
  await expect(page.getByTestId('attention.toast')).toContainText('sudah diterima');
  await page.getByTestId('attention.toast').getByTestId('toast.action').click();
  await readKind(page, 'handover', 'Setoran ke pemilik');

  await expect(waiting).toBeVisible();
  await waiting.click();
  await page.getByTestId('attention.handover.open.missing').click();
  await expect(page.getByTestId('attention.toast')).toContainText('belum diterima');
  await readKind(page, 'handoverMissing', 'Setoran belum diterima');
  await expect(missing).toHaveCount(2);
  await shoot('missing');

  await missing.filter({ hasText: '750.000' }).click();
  await sheetUp(page, 'attention.handover.open');
  await shoot('sheet-missing');
  await page.getByTestId('attention.handover.open.settle').click();
  await expect(page.getByTestId('attention.handover.settling')).toBeVisible();
  await expect(page.getByTestId('shell-tabs')).toHaveCount(0);
  await shoot('settle');
  await page.getByTestId('attention.handover.settling.reason.field').fill('Uang tidak sampai');
  await page.getByTestId('attention.handover.settling.primary').click();
  await shoot('settle-confirm');
  await page.getByTestId('attention.handover.settling.confirm.confirm').click();
  await expect(page.getByTestId('attention.handover.settling')).toHaveCount(0);
  await expect(missing).toHaveCount(1);
  await shoot('settled');
});
