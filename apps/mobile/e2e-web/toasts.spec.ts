/**
 * Toasts stay with the place that raised them: a note from Perlu dicek is gone once the owner opens
 * another tab, and does not come back with them. Screenshots go to `artifacts/toasts/`.
 *
 * HONEST CEILING: a browser approximation. The real font scale and the system bars need the device.
 */
import { expect, shoot as check, test } from './qa';
import { readKind } from './shell';

test('a toast goes when the person moves to another place', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner&flagged=m-1,m-5');
  await expect(page.getByTestId('attention')).toBeVisible();
  await readKind(page, 'cash', 'Catatan kas terlambat masuk');
  await page.getByTestId('attention.countChanges.checkAll').click();
  await page.getByTestId('attention.countChanges.checkAllAsk.confirm').click();
  const toast = page.getByTestId('toast.message').filter({ visible: true });
  await expect(toast).toHaveCount(1);

  // Gone at once, well inside the note's own window, not by timing out.
  await page.getByTestId('shell-tabs.kas').first().click();
  await expect(toast).toHaveCount(0, { timeout: 500 });
  await check(page, 'toasts', 'phone-kas');

  await page.getByTestId('shell-tabs.attention').first().click();
  await expect(page.getByTestId('attention')).toBeVisible();
  await expect(toast).toHaveCount(0);
});
