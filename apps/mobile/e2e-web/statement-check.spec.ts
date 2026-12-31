/**
 * Cek catatan bank with a downloaded statement on the phone: the owner picks the file, reads how many
 * payments it proves and which it does not, and ticks the proved ones off in one tap.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { toServisan } from './shell';

const shoot = (page: Page, name: string) => check(page, 'statement-check', name);

test('a bank account another store uses too is matched up to the day that store last sent', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=owner&sharedbank=1');
  await toServisan(page);
  await page.getByTestId('shell-tabs.kas').click();
  await page.getByTestId('money.kas.checks.open').click();
  await page.getByTestId('money.checks.file').click();
  await expect(page.getByTestId('money.checks.statement.shared')).toBeVisible();
  await shoot(page, 'shared-pick');
  await page.getByRole('button', { name: 'Pilih file' }).click();
  const step = page.getByTestId('money.checks.statement');
  await expect(step).toContainText('karena Bolusi Jayapura terakhir tersambung');
  await expect(step).toContainText('Ini hasil untuk toko ini saja');
  await shoot(page, 'shared-result');
});

test('an owner ticks payments off with a statement file', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await page.getByTestId('shell-tabs.kas').click();
  await page.getByTestId('money.kas.checks.open').click();
  await shoot(page, 'list');

  await page.getByTestId('money.checks.file').click();
  await expect(page.getByTestId('money.checks.statement')).toBeVisible();
  await shoot(page, 'pick');

  await page.getByRole('button', { name: 'Pilih file' }).click();
  await expect(page.getByTestId('money.checks.statement.heading')).toHaveText(
    '2 dari 7 transaksi cocok',
  );
  // The one flagged missing before is not in the file either; a lone QRIS payment proves nothing.
  await expect(page.getByTestId('money.checks.statement.absent')).toContainText('220.000');
  await expect(page.getByTestId('money.checks.statement.rest')).toContainText('150.000');
  await shoot(page, 'result');
  await page.getByTestId('money.checks.statement.found.show').click();
  await expect(page.getByTestId('money.checks.statement.found')).toContainText('480.000');
  await shoot(page, 'result-listed');

  await page.getByRole('button', { name: 'Tandai 2 cocok' }).click();
  await expect(page.getByText('2 transaksi ditandai cocok.').last()).toBeVisible();
  await expect(page.getByTestId('money.checks.matched')).toContainText('480.000');
  await shoot(page, 'done');

  // The same file again proves nothing new.
  await page.getByTestId('money.checks.file').click();
  await page.getByRole('button', { name: 'Pilih file' }).click();
  await expect(page.getByTestId('money.checks.statement.heading')).toHaveText(
    'Belum ada yang cocok',
  );
  await shoot(page, 'none-left');
});

test('the balance beside the bank’s, and a line of the bank recorded from it', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await page.getByTestId('shell-tabs.kas').click();
  await page.getByTestId('money.kas.checks.open').click();
  await page.getByTestId('money.checks.file').click();
  await page.getByRole('button', { name: 'Pilih file' }).click();
  const id = 'money.checks.statement';
  const verdict = page.getByTestId(`${id}.balance.verdict`);
  await expect(verdict).toContainText('Uang di bank kurang');
  await verdict.scrollIntoViewIfNeeded();
  await shoot(page, 'balance');
  const unknown = page.getByTestId(`${id}.unknown`);
  const before = await verdict.innerText();
  await unknown.scrollIntoViewIfNeeded();
  await shoot(page, 'unknown');

  await unknown.getByRole('button', { name: /BIAYA ADM/ }).click();
  await expect(page.getByTestId(`${id}.line.amount`)).toContainText('15.000');
  await shoot(page, 'line');
  await page.getByTestId(`${id}.line.kind.expense`).click();
  await page.getByTestId(`${id}.line.category.bank`).click();
  await page.getByTestId(`${id}.line.reason.field`).fill('Biaya admin bulanan');
  // Rent paid through the bank for a year counts month by month.
  await page.getByTestId(`${id}.line.months.12`).click();
  await expect(page.getByTestId(`${id}.line.monthsNote`)).toContainText('1.250');
  await shoot(page, 'line-filled');
  await page.getByTestId(`${id}.line.months.1`).click();
  await page.getByTestId(`${id}.line.primary`).click();
  await expect(page.getByText(/Biaya toko Rp\s?15\.000 dicatat\./).last()).toBeVisible();
  // Back at the lines left, not at the top of the result.
  await expect(verdict).toBeInViewport();
  await expect(unknown).not.toContainText('BIAYA ADM');
  await expect(verdict).not.toHaveText(before);
  await shoot(page, 'line-recorded');
});

test('several bank accounts: one is checked at a time, and a machine of none is put right', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=owner&manybanks=1');
  await toServisan(page);
  await page.getByTestId('shell-tabs.kas').click();
  await page.getByTestId('money.kas.checks.open').click();
  await shoot(page, 'banks-list');
  await page.getByTestId('money.checks.bank').getByText('Transfer BRI').click();
  await expect(page.getByTestId('money.checks')).not.toContainText('EDC BNI');
  await shoot(page, 'banks-one');
  await page.getByTestId('money.checks.file').click();
  const step = page.getByTestId('money.checks.statement');
  // The account being checked is picked already, with the QRIS paid into it.
  await expect(page.getByTestId('money.checks.statement.includes')).toHaveText('Termasuk QRIS BRI');
  await expect(page.getByTestId('money.checks.statement.unsaid')).toContainText('EDC BNI');
  await shoot(page, 'banks-pick');
  await page.getByTestId('money.checks.statement.unsaid.pick').click();
  await page.getByTestId('money.methodForm.paidInto').getByText('Bank BNI').click();
  await shoot(page, 'banks-link');
  await page.getByTestId('money.methodForm.primary').click();
  await expect(step).toBeVisible();
  await expect(page.getByTestId('money.checks.statement.unsaid')).not.toContainText('EDC BNI');
});
