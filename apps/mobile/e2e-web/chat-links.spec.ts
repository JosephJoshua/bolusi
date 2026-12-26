/**
 * Web addresses and phone numbers in chat on the phone: marked in own and others' bubbles, an
 * address opens in the browser, a number asks what to do, and a long press still ticks the message.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, type ShootOptions, test } from './qa';

const shoot = (page: Page, name: string, options?: ShootOptions) =>
  check(page, 'chat-links', name, options);
const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();

/** Catches what the app hands to the browser, so no test leaves the page. */
async function catchOpened(page: Page): Promise<() => Promise<readonly string[]>> {
  await page.addInitScript(() => {
    const held = window as unknown as { opened: string[] };
    held.opened = [];
    window.open = (url) => {
      held.opened.push(String(url));
      return null;
    };
  });
  return () => page.evaluate(() => (window as unknown as { opened: string[] }).opened);
}

test.use({ viewport: { width: 360, height: 640 } });

test('an address opens, and a number offers WhatsApp, a call and copying', async ({ page }) => {
  const opened = await catchOpened(page);
  await page.goto('/?screen=chat&state=store');
  const number = page.getByText(/^0812.3456.7890$/).first();
  const address = page.getByText('https://www.sumberjaya.example', { exact: false }).last();
  await address.scrollIntoViewIfNeeded();
  // A long one breaks inside its bubble.
  for (const line of await page.locator('[data-testid^="chat-message-"]').all()) {
    expect((await line.boundingBox())!.x).toBeGreaterThan(0);
  }
  await shoot(page, 'in-bubbles');

  await address.click();
  await expect
    .poll(opened)
    .toEqual(['https://www.sumberjaya.example/katalog/baterai/a12-original']);
  await expect(page.getByTestId('chat-actions')).toHaveCount(0);

  await number.click();
  const sheet = page.getByTestId('chat-link-sheet').first();
  await expect(sheet).toContainText('Chat di WhatsApp');
  await expect(sheet).toContainText('Telepon');
  await shoot(page, 'number');
  await tap(page, 'chat-link-whatsapp');
  await expect(page.getByTestId('chat-link-sheet')).toHaveCount(0);
  expect((await opened()).at(-1)).toBe('https://wa.me/6281234567890?text=');

  // Held down, the message is ticked as anywhere else on it.
  const box = (await number.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(700);
  await page.mouse.up();
  await expect(page.getByTestId('chat-select-bar').first()).toBeVisible();
  await expect(page.getByTestId('chat-link-sheet')).toHaveCount(0);
});

test('an owner reading every conversation can press a number too', async ({ page }) => {
  await page.goto('/?screen=chat&state=ready');
  await tap(page, 'chat-all-open');
  await page.getByText('Ani Wijayanti dan Citra Rumbiak').first().click();
  await expect(page.getByTestId('chat-all-room').first()).toContainText('WA saya');
  // A number among words is as tall as its line, as links in text are everywhere.
  await shoot(page, 'all-room');
  await page
    .getByText(/^0813.4455.6677$/)
    .first()
    .click();
  await expect(page.getByTestId('chat-link-sheet').first()).toContainText('0813');
  await shoot(page, 'all-room-number');
});

test('photos chosen together stop at ten', async ({ page }) => {
  await page.goto('/?screen=chat&state=group');
  // Three at a time from the gallery, as many as there is room for.
  for (const count of [3, 6, 9, 10]) {
    await tap(page, 'chat-composer.attach');
    const gallery = page.getByTestId('chat-photo-source-file').first();
    await gallery.click();
    await expect(page.getByTestId('chat-staged').first().getByRole('button')).toHaveCount(count);
  }
  await shoot(page, 'ten-staged');
});
