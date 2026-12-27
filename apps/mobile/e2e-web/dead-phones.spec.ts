/**
 * What the shop broke and what it keeps, driven through the real phone screens in a browser over
 * the in-memory demo: damage written down and read by the owner in Perlu dicek, a phone the
 * customer gives to the shop with a signature, and a part taken out of it into stock. A screenshot
 * per step into `artifacts/dead-phones/`, each checked against the design guide.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { readKind, toServisan } from './shell.js';

const shoot = (page: Page, name: string) => check(page, 'dead-phones', name);
const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const fill = (page: Page, testID: string, text: string) =>
  page.getByTestId(`${testID}.field`).fill(text);

test('something the shop broke is written down, and the owner reads it in Perlu dicek', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await fill(page, 'repair.board.search', 'K7Q-0011');
  await tap(page, 'repair.board.row.t-2');
  await tap(page, 'repair.ticket.more.open');
  await shoot(page, 'damage-more');
  await tap(page, 'repair.ticket.action.shopDamage');
  await expect(page.getByTestId('repair.shopDamage.primary')).toBeDisabled();
  await shoot(page, 'damage-empty');
  await fill(page, 'repair.shopDamage.what', 'Kabel layar putus saat dibuka');
  await fill(page, 'repair.shopDamage.cost', '150000');
  await shoot(page, 'damage-filled');
  await tap(page, 'repair.shopDamage.primary');
  const damage = page.getByTestId('repair.ticket.shopDamage');
  await expect(damage).toContainText('Kabel layar putus');
  await expect(page.getByText(/Biaya untuk toko Rp.150\.000/).first()).toBeVisible();
  await damage.scrollIntoViewIfNeeded();
  await shoot(page, 'damage-shown');
  await tap(page, 'repair.ticket.action.shopDamage');
  await shoot(page, 'damage-again');
  await tap(page, 'repair.shopDamage.back');
  await tap(page, 'repair.ticket.back');
  await tap(page, 'shell-tabs.attention');
  await readKind(page, 'shopDamage', 'Rusak oleh toko');
  await expect(page.getByTestId('attention.shopDamage.t-2')).toContainText('Kabel layar putus');
  await shoot(page, 'damage-attention');
});

test('a customer gives a dead phone to the shop, and a part of it goes into stock', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=storeOwner');
  await toServisan(page);
  await fill(page, 'repair.board.search', 'K7Q-0008');
  await tap(page, 'repair.board.row.t-5');
  await tap(page, 'repair.ticket.more.open');
  await shoot(page, 'give-more');
  await page.getByRole('button', { name: 'HP diberikan ke toko' }).click();
  await shoot(page, 'give-empty');
  await tap(page, 'repair.release.photo.press');
  await expect(page.getByRole('button', { name: 'Foto HP. Foto ulang' })).toBeVisible();
  await expect(page.getByTestId('repair.release.primary')).toBeDisabled();
  await tap(page, 'repair.release.signature.press');
  await shoot(page, 'give-filled');
  await tap(page, 'repair.release.primary');
  await expect(page.getByTestId('repair.ticket.status')).toContainText('Dilepas');
  const parts = page.getByTestId('repair.ticket.fromPhone');
  await parts.scrollIntoViewIfNeeded();
  await shoot(page, 'parts-none');
  await tap(page, 'repair.ticket.fromPhone.take');
  await expect(page.getByTestId('inventory.takeFromPhone.primary')).toBeDisabled();
  await shoot(page, 'parts-search');
  await fill(page, 'inventory.takeFromPhone.search', 'baterai');
  await page
    .getByTestId(/^inventory\.takeFromPhone\.choice\./)
    .filter({ hasText: 'Baterai' })
    .first()
    .click();
  await shoot(page, 'parts-picked');
  await tap(page, 'inventory.takeFromPhone.primary');
  await expect(page.getByTestId('repair.ticket.fromPhone')).toContainText('Baterai');
  await page.getByTestId('repair.ticket.fromPhone').scrollIntoViewIfNeeded();
  await shoot(page, 'parts-shown');
});
