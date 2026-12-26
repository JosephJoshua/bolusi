/**
 * What a chat is on the phone: who it is with one to one, a group's several admins, and the photos,
 * videos, files and links it holds. Screenshots go to `artifacts/chat-info/`.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';

const shoot = (page: Page, name: string) => check(page, 'chat-info', name);
const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const open = async (page: Page, state: string): Promise<void> => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto(`/?screen=chat&state=${state}`);
};

test('an admin names another and takes it back', async ({ page }) => {
  await open(page, 'group');
  await tap(page, 'chat-info');
  const screen = page.getByTestId('chat-info-screen').first();
  await shoot(page, 'group');
  await screen.getByText('Eko Prasetyo').first().click();
  await expect(page.getByTestId('chat-member-step-remove').first()).toBeVisible();
  await shoot(page, 'member-steps');
  await tap(page, 'chat-member-step-makeAdmin');
  await expect(screen.getByText('Admin', { exact: true })).toHaveCount(3);
  await screen.getByText('Eko Prasetyo').first().click();
  await expect(page.getByTestId('chat-member-step-takeAdmin').first()).toBeVisible();
  await shoot(page, 'admin-steps');
  await tap(page, 'chat-member-step-takeAdmin');
  await expect(screen.getByText('Admin', { exact: true })).toHaveCount(2);
  await shoot(page, 'admin-taken');
  // The last admin may leave too: the longest-standing member then runs the group.
  await screen.getByText('Citra Rumbiak').first().click();
  await tap(page, 'chat-member-step-takeAdmin');
  await expect(screen.getByText('Admin', { exact: true })).toHaveCount(1);
  await page.getByTestId('chat-leave').first().scrollIntoViewIfNeeded();
  await tap(page, 'chat-leave');
  await expect(page.getByTestId('chat-leave-confirm.confirm').first()).toBeVisible();
  await shoot(page, 'leave');
});

test('the photos and files of a chat are a grid and lists that open at the message', async ({
  page,
}) => {
  await open(page, 'group');
  await tap(page, 'chat-info');
  await tap(page, 'chat-media-open');
  await expect(page.getByTestId('chat-media-list').first()).toBeVisible();
  await shoot(page, 'media');
  await page
    .getByRole('button', { name: /^Video, / })
    .first()
    .click();
  await expect(page.getByText('Speakernya berbunyi seperti ini.').first()).toBeInViewport();
  // Back is the page it was opened from, then the info, then the chat.
  const back = page.getByRole('button', { name: 'Kembali' }).first();
  await back.click();
  await expect(page.getByTestId('chat-media-list').first()).toBeVisible();
  await page.getByRole('radio', { name: 'File' }).click();
  await expect(page.getByText('Daftar harga LCD Desember.pdf').first()).toBeVisible();
  await shoot(page, 'files');
  await page.getByRole('radio', { name: 'Link' }).click();
  await shoot(page, 'links');
  await back.click();
  await expect(page.getByTestId('chat-info-screen').first()).toBeVisible();
});

test('a one-to-one chat says who it is with', async ({ page }) => {
  await open(page, 'direct');
  await tap(page, 'chat-info');
  await expect(page.getByTestId('chat-info-role').first()).toBeVisible();
  await expect(page.getByTestId('chat-info-stores').first()).toContainText('Bolusi');
  await shoot(page, 'direct');

  await open(page, 'store');
  await tap(page, 'chat-info');
  await tap(page, 'chat-media-open');
  await page.getByRole('radio', { name: 'Link' }).click();
  await expect(page.getByText(/sumberjaya/).first()).toBeVisible();
  await shoot(page, 'links-held');
});
