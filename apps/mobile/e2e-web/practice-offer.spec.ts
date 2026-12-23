/**
 * Latihan offered to someone new on the phone, and what the owner sees of it in Karyawan.
 * Screenshots go to `artifacts/<project>/practice-offer/`.
 */
import { expect, shoot, test } from './qa';

test('someone new is offered Latihan once, and may put it off', async ({ page }) => {
  await page.goto('/?screen=repair&state=counter&newcomer=1');
  const offer = page.getByTestId('repair.practice.offer');
  await expect(offer).toContainText('Ingin belajar terlebih dahulu?');
  await shoot(page, 'practice-offer', 'offer');
  await page.getByTestId('repair.practice.offer.cancel').click();
  await expect(offer).toHaveCount(0);
  await expect(page.getByTestId('repair.start')).toBeVisible();

  await page.goto('/?screen=repair&state=counter&newcomer=1');
  await page.getByTestId('repair.practice.offer.confirm').click();
  await expect(page.getByTestId('repair.lessons')).toBeVisible();
  await page.getByTestId('repair.practice.leave').click();
  await expect(page.getByTestId('repair.start')).toBeVisible();
  await page.waitForTimeout(500);
  await expect(offer).toHaveCount(0);
});

test('the owner sees what a colleague has done of it', async ({ page }) => {
  await page.goto('/?screen=staff&state=ready');
  await page.getByText('Maria Kogoya').click();
  const progress = page.getByTestId('repair.practice.progress');
  await expect(progress).toContainText(/3 dari \d+ latihan\sselesai/u);
  await progress.scrollIntoViewIfNeeded();
  await shoot(page, 'practice-offer', 'karyawan');
});
