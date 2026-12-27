/**
 * Biaya rutin on the phone: a month of rent waits in Perlu dicek; "Catat" opens Kas's store-cost
 * form filled in, and once saved with its receipt the month leaves. An owner skips the late internet
 * bill, and lists a new monthly cost in Pengaturan. Screenshots go to `artifacts/recurring/`.
 */
import type { Page } from '@playwright/test';

import { expect, sheetUp, shoot as check, test } from './qa';
import { readKind } from './shell';

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const fill = (page: Page, testID: string, text: string) =>
  page.getByTestId(`${testID}.field`).fill(text);
const shoot = (page: Page, name: string) => check(page, 'recurring', name);

const rent = '[data-testid^="attention.recurringCost.rc-1."]';
const wifi = '[data-testid^="attention.recurringCost.rc-2."]';

test('a month of rent waits in Perlu dicek, is recorded on Kas, and a late bill is skipped', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner');
  await expect(page.getByTestId('attention')).toBeVisible();
  await readKind(page, 'recurring', 'Biaya rutin belum dicatat');
  await expect(page.getByTestId('attention.recurringCosts')).toBeVisible();
  const rentRow = page.locator(rent).first();
  await expect(rentRow).toContainText('Sewa ruko');
  await expect(rentRow).toContainText('Rp 3.000.000');
  await expect(rentRow).toContainText(/(Lewat jatuh|Jatuh) tempo/);
  await shoot(page, 'attention');

  await rentRow.click();
  await sheetUp(page, 'attention.recurringCost.open');
  await shoot(page, 'open');
  await tap(page, 'attention.recurringCost.open.record');

  // Kas's cost form, filled in: the receipt photo is all that is left to do.
  await expect(page.getByTestId('money.move.amount.field')).toHaveValue('3.000.000');
  await expect(page.getByTestId('money.move.reason.field')).toHaveValue(/^Sewa ruko /);
  await shoot(page, 'cost-form');
  await tap(page, 'money.move.receipt.press');
  // Nothing else is asked: a cost with no category is filed under "Lainnya".
  await expect(page.getByTestId('money.move.primaryHint')).toHaveCount(0);
  await tap(page, 'money.move.primary');

  await tap(page, 'shell-tabs.attention');
  await expect(page.getByTestId('attention')).toBeVisible();
  await expect(page.locator(rent)).toHaveCount(0);

  // The internet bill from last month was paid elsewhere: an owner skips it, after a yes.
  const wifiRow = page.locator(wifi).first();
  await wifiRow.scrollIntoViewIfNeeded();
  await expect(wifiRow).toContainText('Wifi');
  const wifiId = (await wifiRow.getAttribute('data-testid')) ?? '';
  await wifiRow.click();
  await sheetUp(page, 'attention.recurringCost.open');
  await tap(page, 'attention.recurringCost.open.skip');
  await sheetUp(page, 'attention.recurringCost.skipAsk');
  await shoot(page, 'skip-ask');
  await tap(page, 'attention.recurringCost.skipAsk.confirm');
  await expect(page.getByTestId(wifiId)).toHaveCount(0);
});

test('an owner lists a monthly cost and stops one in Pengaturan', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner');
  await expect(page.getByTestId('attention')).toBeVisible();
  await tap(page, 'ui.avatarButton');
  await tap(page, 'shell-open-settings');
  await tap(page, 'settings-section-money');
  await tap(page, 'settings-money-recurring');
  await expect(page.getByTestId('money.recurring.row.rc-1')).toContainText('tiap tanggal 1');
  await expect(page.getByTestId('money.recurring.row.rc-3')).toContainText('Berhenti');
  await shoot(page, 'list');

  await tap(page, 'money.recurring.primary');
  await tap(page, 'money.recurringForm.primary');
  await expect(page.getByText('Isi nama biaya.')).toBeVisible();
  await fill(page, 'money.recurringForm.name', 'Listrik PLN');
  await fill(page, 'money.recurringForm.amount', '450000');
  await tap(page, 'money.recurringForm.dueDay.increase');
  await tap(page, 'money.recurringForm.dueDay.increase');
  await tap(page, 'money.recurringForm.category.utilities');
  await shoot(page, 'form');
  await tap(page, 'money.recurringForm.primary');
  await expect(page.getByText('Listrik PLN ditambahkan.')).toBeVisible();
  await expect(page.getByTestId('money.recurring.list')).toContainText('tiap tanggal 3');

  await tap(page, 'money.recurring.row.rc-2');
  await tap(page, 'money.recurringForm.stop');
  await sheetUp(page, 'money.recurringForm.stopConfirm');
  await shoot(page, 'stop-ask');
  await tap(page, 'money.recurringForm.stopConfirm.confirm');
  await expect(page.getByText('Wifi tidak diingatkan lagi.')).toBeVisible();
  await expect(page.getByTestId('money.recurring.row.rc-2')).toContainText('Berhenti');
  await shoot(page, 'stopped');

  // Rent paid once a year says which month it is next paid in.
  await tap(page, 'money.recurring.primary');
  await fill(page, 'money.recurringForm.name', 'Kontrak ruko');
  await fill(page, 'money.recurringForm.amount', '36000000');
  await tap(page, 'money.recurringForm.every.12');
  await tap(page, 'money.recurringForm.primary');
  await expect(page.getByTestId('money.recurringForm.monthMissing')).toHaveText(
    'Pilih bulan bayar berikutnya.',
  );
  const next = page.locator('[data-testid^="money.recurringForm.nextMonth.20"]').nth(2);
  await next.scrollIntoViewIfNeeded();
  await next.click();
  const month = (await next.innerText()).trim();
  await tap(page, 'money.recurringForm.category.rent');
  await shoot(page, 'yearly-form');
  await tap(page, 'money.recurringForm.primary');
  await expect(page.getByText('Kontrak ruko ditambahkan.')).toBeVisible();
  await expect(page.getByTestId('money.recurring.list')).toContainText(
    `tiap 1 tahun, berikutnya 1 ${month}`,
  );
  await shoot(page, 'yearly-listed');
});
