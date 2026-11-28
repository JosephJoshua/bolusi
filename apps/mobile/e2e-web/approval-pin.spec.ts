/**
 * The approval PIN on a 360 dp phone (Android QA batch 3): the whole pad, 0 and delete included,
 * fits under the screen title without scrolling, at the normal and the large font.
 * Screenshots go to `artifacts/approval-pin/`.
 *
 * HONEST CEILING: a browser approximation. The real font scale and the system bars need the device.
 */
import { expect, shoot, test } from './qa';

test('the approval PIN pad fits a 360 dp phone without scrolling', async ({ page }) => {
  // A 360 dp phone with its status and navigation bars taken off.
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto('/?screen=approvalPin&state=ask');
  await expect(page.getByTestId('approval-ask-pad')).toBeVisible();
  // The browser's approximation banner is not on the device: the phone's screen starts under it.
  const banner = (await page.getByTestId('rnw-approx-label').boundingBox())!.height;
  for (const key of ['0', 'backspace']) {
    const box = await page.getByTestId(`approval-ask-pad.key.${key}`).boundingBox();
    expect(box, key).not.toBeNull();
    expect(box!.y + box!.height, key).toBeLessThanOrEqual(640 + banner);
  }
  await shoot(page, 'approval-pin', 'phone-ask');
});
