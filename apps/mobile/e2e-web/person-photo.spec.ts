/**
 * Profile photos on the phone: a person sets and removes their own from the account menu, an owner
 * takes away a colleague's, and avatars show them. Screenshots go to `artifacts/person-photo/`.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';

const shoot = (page: Page, name: string) => check(page, 'person-photo', name);
const tap = (page: Page, testID: string) =>
  page.getByTestId(testID).filter({ visible: true }).first().click();

const asOwner = async (page: Page): Promise<void> => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto('/?screen=repair&state=owner&held=1');
  await expect(page.getByTestId('shell-tabs.kas').first()).toBeVisible();
  await tap(page, 'ui.avatarButton');
};

test('a person sets a photo of their own and takes it away', async ({ page }) => {
  await asOwner(page);
  await shoot(page, 'account-menu');
  await tap(page, 'account-menu-photo');
  const sheet = page.getByTestId('person-photo').first();
  await expect(sheet).toBeVisible();
  await expect(page.getByTestId('person-photo-remove')).toHaveCount(0);
  await shoot(page, 'none');
  await tap(page, 'person-photo-camera');
  await expect(page.getByTestId('person-photo-problem').first()).toBeVisible();
  await expect(page.getByTestId('person-photo-settings').first()).toBeVisible();
  await shoot(page, 'camera-blocked');
  await tap(page, 'person-photo-gallery');
  await expect(page.getByTestId('person-photo-avatar.photo').first()).toBeVisible();
  await expect(page.getByTestId('person-photo-problem')).toHaveCount(0);
  await shoot(page, 'set');
  await sheet.getByRole('button', { name: 'Tutup' }).last().click();
  // The header shows it too.
  await expect(page.getByTestId('ui.avatarButton.avatar.photo').first()).toBeVisible();
  await tap(page, 'ui.avatarButton');
  await tap(page, 'account-menu-photo');
  await tap(page, 'person-photo-remove');
  await expect(page.getByTestId('person-photo-avatar.photo')).toHaveCount(0);
});

test('a new photo without a connection says that it did not go', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto('/?screen=repair&state=owner&held=1&photo=offline');
  await tap(page, 'ui.avatarButton');
  await tap(page, 'account-menu-photo');
  await tap(page, 'person-photo-gallery');
  await expect(page.getByTestId('person-photo-problem').first()).toBeVisible();
  await expect(page.getByTestId('person-photo-avatar.photo')).toHaveCount(0);
  await shoot(page, 'offline');
});

test('an owner takes away a colleague’s photo in Tim', async ({ page }) => {
  await asOwner(page);
  await tap(page, 'account-menu-team');
  await tap(page, 'team.sections.staff');
  await page.getByText('Tambah, ubah jabatan', { exact: false }).first().click();
  await expect(page.getByTestId('staff-member-u-maria')).toBeVisible();
  await shoot(page, 'staff');
  await page.getByTestId('staff-member-u-maria').click();
  await page.getByTestId('staff-photo-remove').first().scrollIntoViewIfNeeded();
  await shoot(page, 'staff-page');
  await tap(page, 'staff-photo-remove');
  await shoot(page, 'staff-confirm');
  await page.getByRole('button', { name: 'Hapus foto', exact: true }).first().click();
  await expect(page.getByTestId('staff-photo-remove')).toHaveCount(0);
});

test('chats show the faces of who set one', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto('/?screen=chat&state=ready');
  await expect(page.locator('[data-testid$=".photo"]').first()).toBeVisible();
  await page.locator('[data-testid$=".photo"]').first().scrollIntoViewIfNeeded();
  await shoot(page, 'chat-list');
  await page.goto('/?screen=chat&state=direct');
  await tap(page, 'chat-info');
  await expect(page.getByTestId('chat-info-role').first()).toBeVisible();
  await expect(page.locator('[data-testid$=".photo"]').first()).toBeVisible();
  await page.locator('[data-testid$=".photo"]').first().scrollIntoViewIfNeeded();
  await shoot(page, 'chat-person');
});
