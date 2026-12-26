/**
 * How a voice note is heard on the phone: its speed, a skip along its line, at the ear, and a
 * recording heard before it is sent. Screenshots go to `artifacts/chat-voice/`.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';

const shoot = (page: Page, name: string) => check(page, 'chat-voice', name);
const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto('/?screen=chat&state=group');
});

test('a note is skipped along its line, sped up and moved to the ear', async ({ page }) => {
  const line = page.locator('[data-testid$="-track"]').first();
  await line.scrollIntoViewIfNeeded();
  // A tap on the line of a still note chooses where it will start, and is no press on the message.
  const box = (await line.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height / 2);
  await expect(line).toHaveAttribute('aria-valuenow', /^(49|50|51)$/);
  await expect(page.getByTestId('chat-actions')).toHaveCount(0);
  await shoot(page, 'skipped');
  // Dragged, it follows the finger; the message does not swipe to an answer under it.
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height / 2, { steps: 5 });
  await page.mouse.move(box.x + box.width * 0.9, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect(line).toHaveAttribute('aria-valuenow', /^(89|90|91)$/);
  await expect(page.getByTestId('chat-target')).toHaveCount(0);
  await page.mouse.click(box.x + 4, box.y + box.height / 2);

  await page.getByRole('button', { name: 'Putar pesan suara' }).first().click();
  const speed = page.locator('[data-testid$="-speed"]').first();
  await expect(speed).toHaveText('1x');
  await speed.click();
  await expect(speed).toHaveText('1,5x');
  await speed.click();
  await expect(speed).toHaveText('2x');
  const ear = page.getByRole('switch', { name: 'Dengar di telinga' }).first();
  await ear.click();
  await expect(ear).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('[data-testid$="-at-ear"]').first()).toHaveText(/Diputar di telinga/);
  await shoot(page, 'ear-playing');
  await page.getByRole('button', { name: 'Jeda' }).first().click();
  await expect(page.locator('[data-testid$="-at-ear"]')).toHaveCount(0);
  await shoot(page, 'speed-and-ear');
});

test('a recording is heard before it is sent, then sent or thrown away', async ({ page }) => {
  await tap(page, 'chat-composer.speak');
  await expect(page.getByTestId('chat-voice-recording').first()).toBeVisible();
  await page.waitForTimeout(1200);
  await shoot(page, 'recording');
  await tap(page, 'chat-voice-aside');
  await expect(page.getByTestId('chat-voice-held').first()).toBeVisible();
  await shoot(page, 'held');
  await tap(page, 'chat-voice-held-note-play');
  await expect(page.getByTestId('chat-voice-held-note-pause').first()).toBeVisible();
  await shoot(page, 'held-playing');
  // Played to its end, it says so.
  await expect(page.getByTestId('chat-voice-held').first()).toContainText(
    /detik\s·\sSudah\sdidengar/,
    {
      timeout: 15_000,
    },
  );
  await shoot(page, 'held-heard');
  await tap(page, 'chat-voice-held-discard');
  await expect(page.getByTestId('chat-voice-held')).toHaveCount(0);
  await expect(page.getByTestId('chat-tick-waiting')).toHaveCount(0);

  await tap(page, 'chat-composer.speak');
  await page.waitForTimeout(1000);
  await tap(page, 'chat-voice-aside');
  // Leaving would lose it, so it is asked.
  await page.getByRole('button', { name: 'Kembali' }).first().click();
  await expect(page.getByText('Hapus rekaman ini?').first()).toBeVisible();
  await tap(page, 'chat-voice-leave.discard.cancel');
  await tap(page, 'chat-voice-held-send');
  await expect(page.getByTestId('chat-voice-held')).toHaveCount(0);
  await expect(page.getByTestId('chat-tick-waiting').last()).toBeVisible();
});
