/**
 * Tanya AI: several pieces of work from one question, a reminder switched off by asking, and an
 * answer that goes on while the person is elsewhere. Screenshots go to `artifacts/<project>/tanya-ai/`.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { pressHardwareBack as back, withHardwareBack } from './shell.js';

const shoot = (page: Page, name: string) => check(page, 'tanya-ai', name);
const seen = (page: Page, testID: string) =>
  page.getByTestId(testID).filter({ visible: true }).first();
const turn = (page: Page) => page.getByTestId('assistant-turn').last();

async function ask(page: Page, question: string): Promise<void> {
  await seen(page, 'assistant-composer.field').fill(question);
  await seen(page, 'assistant-composer.send').click();
}

test.beforeEach(async ({ page }) => {
  await withHardwareBack(page);
  await page.goto('/?screen=repair&state=owner-ai');
  await seen(page, 'beranda-sections.summary').click();
  await seen(page, 'beranda-ask').click();
});

test('one question fills in two cards, one under the other', async ({ page }) => {
  await ask(page, 'Catat listrik 350 ribu, terus ingatkan setiap Senin soal pembayaran');
  await expect(turn(page)).toContainText('Periksa satu per satu.');
  const cards = turn(page).getByTestId('assistant-draft');
  await expect(cards).toHaveCount(2);
  // Read from the top: the first card is not missed.
  await expect(turn(page).getByText('1 dari 2')).toBeInViewport();
  await shoot(page, 'several');
  await cards.last().scrollIntoViewIfNeeded();
  await shoot(page, 'several-end');
});

test('a reminder is switched off by asking, and back on under the answer', async ({ page }) => {
  await ask(page, 'Matikan pengingat listrik');
  const toggle = turn(page).getByTestId('assistant-reminder-switch.switch').getByRole('switch');
  await expect(toggle).not.toBeChecked();
  await shoot(page, 'switched');
  await turn(page).getByTestId('assistant-reminder-switch').click();
  await expect(toggle).toBeChecked();
});

test('an answer goes on while the person is on another screen', async ({ page }) => {
  await ask(page, 'Berapa servisan masuk minggu ini?');
  await expect(page.getByTestId('assistant-turn')).toHaveCount(1);
  await back(page);
  await expect(page.getByTestId('assistant-screen')).toHaveCount(0);
  await seen(page, 'beranda-ask').click();
  await expect(page.getByTestId('assistant-turn')).toHaveCount(1);
  await expect(page.getByTestId('assistant-answer')).toContainText('servisan');
  await shoot(page, 'back');
});
