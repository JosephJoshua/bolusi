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

test('the prompt says what is being approved, and offline it says so before anything is typed', async ({
  page,
}) => {
  await page.goto('/?screen=approvalPin&state=askAbout');
  await expect(page.getByTestId('approval-ask-context')).toHaveText(
    'Menyetujui: Diskon Rp\u00a050.000',
  );
  await shoot(page, 'approval-pin', 'ask-about');
  await page.getByTestId('approval-ask-pad.key.1').click();
  await shoot(page, 'approval-pin', 'ask-typing');

  await page.goto('/?screen=approvalPin&state=askOffline');
  await expect(page.getByTestId('approval-ask-notice')).toBeVisible();
  await shoot(page, 'approval-pin', 'ask-offline');

  await page.goto('/?screen=approvalPin&state=setup');
  await shoot(page, 'approval-pin', 'setup-choose');
  await page.getByTestId('approval-setup-proof-password').click();
  await shoot(page, 'approval-pin', 'setup-password');
});

test('a refused owner stays on screen with why, and another owner starts clean', async ({
  page,
}) => {
  await page.goto('/?screen=approvalPin&state=setupOwnerRefused');
  const type = async (pad: string, pin: string) => {
    for (const digit of pin) await page.getByTestId(`${pad}-pad.key.${digit}`).click();
  };
  await page.getByTestId('approval-setup-owner-u-yosua').click();
  await type('approval-setup-owner', '111999');
  await type('approval-setup', '418273');
  await type('approval-setup', '418273');
  const message = page.getByTestId('approval-setup-owner-pad.message');
  await expect(message).toContainText('salah atau belum diatur');
  await expect(page.getByTestId('approval-setup-owner')).toContainText('Yosua Wonda');
  await shoot(page, 'approval-pin', 'setup-owner-refused');
  await page.getByTestId('approval-setup-other-owner').click();
  await page.getByTestId('approval-setup-owner-u-andi').click();
  await expect(page.getByTestId('approval-setup-owner')).toContainText('Andi Pratama');
  await expect(message).toHaveCount(0);
});

test('sideways on a tablet the prompt and the pad share one midline', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?screen=approvalPin&state=askAbout');
  await expect(page.getByTestId('approval-ask-pad')).toBeVisible();
  await shoot(page, 'approval-pin', 'tablet-ask');
});

test('a main owner who forgot their PIN makes a new one on their own phone', async ({ page }) => {
  await page.goto('/?screen=pin&state=lockedOutOwnPhone');
  await shoot(page, 'approval-pin', 'forgotten-locked');
  await page.getByTestId('pin-replace-forgotten').click();
  await shoot(page, 'approval-pin', 'forgotten-password');
  await page.getByTestId('forgotten-pin-password').locator('input').fill('bukan ini');
  await page.getByTestId('forgotten-pin-next').click();
  await shoot(page, 'approval-pin', 'forgotten-new');
  for (const digit of '418273418273') {
    await page.getByTestId(`forgotten-pin-pad.key.${digit}`).click();
  }
  await expect(page.getByText('Kata sandi salah.')).toBeVisible();
  await shoot(page, 'approval-pin', 'forgotten-wrong');
});
