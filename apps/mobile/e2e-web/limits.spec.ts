// "Batas wewenang" on the phone: a refused save shows the amount to fix, never behind Simpan.
import { expect, shoot, test } from './qa';

test('a refused save brings the amount to fix into view', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 400 });
  await page.goto('/?screen=limits&state=ready');
  await page.getByTestId('limits-role-manager').click();
  await page.getByTestId('limits-perDay.field').fill('1000');
  // Back at the top, as after a look at the first amount.
  await page.getByTestId('limits-perRecord.field').focus();
  await page.getByTestId('limits-save').click();
  await expect(page.getByTestId('limits-perDay.error')).toBeInViewport({ ratio: 1 });
  await shoot(page, 'limits', 'refused');
});
