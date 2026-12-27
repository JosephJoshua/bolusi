/**
 * The main owner's "Kunci layar otomatis" through the real phone screen: a tap saves the time and
 * says so, and without internet the time in use stays marked. Screenshots in `artifacts/idle-lock/`.
 */
import { expect, shoot, test } from './qa';

test('the main owner picks how long before the screen locks', async ({ page }) => {
  await page.goto('/?screen=idle-lock&state=ready');
  await expect(page.getByTestId('idle-lock-300')).toContainText('Disarankan');
  await shoot(page, 'idle-lock', 'usual');
  await page.getByTestId('idle-lock-900').click();
  await expect(page.getByRole('alert')).toContainText('setelah 15 menit');
  await shoot(page, 'idle-lock', 'changed');
});

test('without internet the time stays as it was', async ({ page }) => {
  await page.goto('/?screen=idle-lock&state=offline');
  await page.getByTestId('idle-lock-60').click();
  await expect(page.getByTestId('idle-lock-failure')).toContainText('Tidak ada internet');
  await shoot(page, 'idle-lock', 'offline');
});
