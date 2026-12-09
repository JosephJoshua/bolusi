/**
 * Owner decisions of 2026-12-09 on the phone: a month's pay in Kas reads "Gaji" without its amount
 * to whoever does not read pay; the owner sees it.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { toServisan } from './shell';

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const shoot = (page: Page, name: string) => check(page, 'money-choices', name);

test('the counter sees Gaji leave the drawer without its amount', async ({ page }) => {
  await page.goto('/?screen=repair&state=counter');
  await toServisan(page);
  await tap(page, 'shell-tabs.kas');
  const moves = page.getByTestId('money.kas.moves');
  const salary = moves.getByText('Gaji', { exact: true });
  await salary.scrollIntoViewIfNeeded();
  await expect(salary).toBeVisible();
  await expect(moves).not.toContainText('2.400.000');
  await shoot(page, 'salary-hidden');
});

test('the owner sees what the month’s pay was', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await tap(page, 'shell-tabs.kas');
  const moves = page.getByTestId('money.kas.moves');
  await moves.getByText('Gaji', { exact: true }).scrollIntoViewIfNeeded();
  await expect(moves).toContainText('2.400.000');
  await shoot(page, 'salary-shown');
});
