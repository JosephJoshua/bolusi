/**
 * "Ganti kata sandi" on a 360 dp phone: the main owner reaches it from Pengaturan, a short or
 * mistyped new password is said under its field, and a taken change says so.
 * Screenshots go to `artifacts/change-password/`.
 *
 * HONEST CEILING: a browser approximation. The real keyboard and font scale need the device.
 */
import { expect, shoot, test } from './qa';

test('the form names what is wrong, then says the password changed', async ({ page }) => {
  await page.goto('/?screen=change-password&state=interactive');
  await page.getByTestId('change-password-current.field').fill('sandi-lama-2025');
  await page.getByTestId('change-password-next.field').fill('pendek');
  await page.getByTestId('change-password-repeat.field').fill('lain');
  await page.getByTestId('change-password-save').click();
  await expect(page.getByText('Minimal 10 karakter.')).toBeVisible();
  await expect(page.getByText('Kata sandi baru tidak cocok. Ketik ulang.')).toBeVisible();
  await shoot(page, 'change-password', 'problems');

  await page.getByTestId('change-password-screen.back').click();
  await expect(page.getByTestId('change-password.discard')).toBeVisible();
  await shoot(page, 'change-password', 'discard');
  await page.getByTestId('change-password.discard.cancel').click();

  await page.getByTestId('change-password-next.field').fill('kata sandi baru saya');
  await page.getByTestId('change-password-repeat.field').fill('kata sandi baru saya');
  await page.getByTestId('change-password-save').click();
  await expect(page.getByTestId('change-password-done')).toBeVisible();
  await shoot(page, 'change-password', 'done');
});
