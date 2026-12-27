/**
 * Kas's forms on the phone where a wrong or missing answer costs money: a counter who counts blind
 * is not shown the drawer in Uang saat ini, a deposit names its bank, amounts are read as they are
 * written, and names, drawers and starting balances are refused with the reason.
 */
import type { Page } from '@playwright/test';

import { expect, sheetUp, shoot as check, test } from './qa';
import { toServisan } from './shell';

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const field = (page: Page, testID: string) => page.getByTestId(`${testID}.field`);
const fill = (page: Page, testID: string, text: string) => field(page, testID).fill(text);
const shoot = (page: Page, name: string) => check(page, 'kas-forms', name);

async function kas(page: Page, state: 'counter' | 'owner'): Promise<void> {
  await page.goto(`/?screen=repair&state=${state}`);
  await toServisan(page);
  await tap(page, 'shell-tabs.kas');
}

async function methods(page: Page): Promise<void> {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await tap(page, 'ui.avatarButton');
  await tap(page, 'shell-open-settings');
  await tap(page, 'settings-section-money');
  await tap(page, 'settings-payment-methods');
}

async function toKas(page: Page): Promise<void> {
  const tab = page.getByTestId('shell-tabs.kas');
  for (let step = 0; step < 3 && !(await tab.isVisible()); step += 1) {
    await page.getByRole('button', { name: 'Kembali' }).first().click();
  }
  await tab.click();
}

test('a counter who counts blind reads the accounts in Uang saat ini, never the drawer', async ({
  page,
}) => {
  await kas(page, 'counter');
  await expect(page.getByTestId('money.kas.positions')).toContainText('QRIS, EDC, dan transfer');
  await expect(page.getByTestId('money.kas.positions')).not.toContainText('Laci');
  await tap(page, 'money.kas.positions');
  await expect(page.getByTestId('money.positions.flows')).toBeVisible();
  await expect(page.getByTestId('money.positions.flows')).not.toContainText('Tunai');
  await expect(page.getByTestId('money.positions.drawers')).toHaveCount(0);
  await shoot(page, 'positions-blind');
});

test('the owner puts money into the bank account, and takes some out', async ({ page }) => {
  await kas(page, 'owner');
  await tap(page, 'money.kas.move');
  await page.getByTestId('money.move').getByText('Modal dari pemilik').click();
  await page.getByTestId('money.move').getByText('Transfer BRI').first().click();
  await fill(page, 'money.move.amount', '5000000');
  await fill(page, 'money.move.reason', 'Tambah modal');
  // Recorded late: on the day the bank lists it.
  await tap(page, 'money.move.day.field');
  await shoot(page, 'late-day-pick');
  await tap(page, 'money.move.day.month.previous');
  await tap(page, 'money.move.day.month.day.28');
  await shoot(page, 'owner-in-bank');
  await tap(page, 'money.move.primary');
  await expect(page.getByTestId('money.move')).toHaveCount(0);
  await expect(page.getByText('dicatat untuk 28 Jun').filter({ visible: true })).toBeVisible();
  await shoot(page, 'owner-in-bank-saved');
  // Its day in Riwayat, straight from the month.
  await tap(page, 'money.kas.history');
  await tap(page, 'money.history.pick');
  await shoot(page, 'history-pick-day');
  await tap(page, 'money.history.month.previous');
  await tap(page, 'money.history.month.day.28');
  await expect(page.getByTestId('money.history')).toContainText('Tambah modal');
  await shoot(page, 'history-late-day');
  await tap(page, 'money.history.back');
  await tap(page, 'money.kas.positions');
  await expect(page.getByTestId('money.positions.banks')).toContainText('Transfer BRI');
  await shoot(page, 'positions-banks');
  await tap(page, 'money.positions.back');
  await tap(page, 'money.kas.move');
  await page.getByTestId('money.move').getByText('Setor ke pemilik').first().click();
  await shoot(page, 'owner-out');
});

test('an amount is read as it is written, and one that reads two ways is refused', async ({
  page,
}) => {
  await kas(page, 'owner');
  await tap(page, 'money.kas.move');
  const amount = field(page, 'money.move.amount');
  await amount.click();
  await expect(amount).toBeFocused();
  // The field selects its text a tick after it takes focus.
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve)));
  await amount.pressSequentially('1.500.000,00');
  await expect(amount).toHaveValue('1.500.000,00');
  await amount.fill('');
  await amount.pressSequentially('50rb');
  await expect(amount).toHaveValue('50.000');
  await amount.fill('');
  await amount.pressSequentially('1.5jt');
  await expect(amount).toHaveValue('1.500.000');
  await amount.fill('');
  await amount.pressSequentially('1.5');
  // Something is typed, so the field says it is not clear; nothing asks for an amount as if empty.
  await expect(page.getByText('Jumlah belum jelas.', { exact: false })).toBeVisible();
  await expect(page.getByTestId('money.move.primaryHint')).toHaveCount(0);
  await expect(page.getByTestId('money.move.primary')).toBeDisabled();
  await shoot(page, 'amount-unclear');
});

test('Setor ke bank asks which bank where there are several', async ({ page }) => {
  await methods(page);
  await tap(page, 'money.methods.add');
  await page
    .getByTestId('money.methodForm')
    .getByText('Transfer', { exact: false })
    .first()
    .click();
  await fill(page, 'money.methodForm.name', 'transfer bri');
  await tap(page, 'money.methodForm.primary');
  await expect(page.getByText('Nama ini sudah digunakan metode lain.')).toBeVisible();
  await shoot(page, 'method-name-taken');
  await fill(page, 'money.methodForm.name', 'Transfer BCA');
  await tap(page, 'money.methodForm.primary');
  await expect(page.getByText('Transfer BCA disimpan.')).toBeVisible();
  await toKas(page);
  await tap(page, 'money.kas.move');
  await tap(page, 'money.move.kind.deposit');
  await fill(page, 'money.move.amount', '50000');
  await fill(page, 'money.move.reason', 'Setoran toko');
  await expect(page.getByTestId('money.move.primaryHint')).toHaveText('Pilih rekening tujuan.');
  await shoot(page, 'deposit-asks-bank');
});

test('a drawer keeps its own name, and is not switched off while money is in it', async ({
  page,
}) => {
  await methods(page);
  await tap(page, 'money.methods.addDrawer');
  await fill(page, 'money.drawerForm.name', 'laci utama');
  await tap(page, 'money.drawerForm.primary');
  await expect(page.getByText('Sudah ada laci dengan nama ini.')).toBeVisible();
  await shoot(page, 'drawer-name-taken');
  await fill(page, 'money.drawerForm.name', 'Laci aksesoris');
  await tap(page, 'money.drawerForm.primary');
  await expect(page.getByText('Laci aksesoris disimpan.')).toBeVisible();
  await toKas(page);

  // With two drawers, the count says which one it is of.
  await tap(page, 'money.kas.count');
  await expect(page.getByTestId('money.count')).toContainText('Laci utama');
  await expect(page.getByTestId('money.count')).not.toContainText('Laci: ');
  await shoot(page, 'count-names-drawer');
  await page.getByRole('button', { name: 'Kembali' }).first().click();

  await tap(page, 'money.kas.move');
  await tap(page, 'money.move.kind.transfer');
  await fill(page, 'money.move.amount', '50000');
  await fill(page, 'money.move.reason', 'Uang kembalian');
  await tap(page, 'money.move.primary');

  // Cancelling it says what it was and both drawers.
  await tap(page, 'money.kas.history');
  await page.getByTestId('money.history').getByText('Pindah', { exact: false }).first().click();
  const cancel = page.getByTestId('money.void');
  await expect(cancel).toContainText('Laci utama ke Laci aksesoris');
  await expect(cancel).toContainText('Uang kembalian');
  await expect(cancel).not.toContainText('Akun lain');
  await shoot(page, 'cancel-transfer');
  await toKas(page);
  await tap(page, 'shell-tabs.attention');
  await tap(page, 'ui.avatarButton');
  await tap(page, 'shell-open-settings');
  await tap(page, 'settings-section-money');
  await tap(page, 'settings-payment-methods');
  await page.getByTestId('money.methods').getByText('Laci aksesoris').first().click();
  await tap(page, 'money.drawerForm.active');
  await expect(page.getByTestId('money.drawerForm.primaryHint')).toContainText('50.000');
  await shoot(page, 'drawer-holds-cash');
  await expect(page.getByTestId('money.drawerForm.primary')).toBeDisabled();
  // Switched on again it saves as usual.
  await tap(page, 'money.drawerForm.active');
  await expect(page.getByTestId('money.drawerForm.primary')).toBeEnabled();
});

test('a starting balance is asked for once a bank', async ({ page }) => {
  await kas(page, 'owner');
  await page.getByTestId('money.kas.books').filter({ visible: true }).first().click();
  // The one bank has its balance: there is nothing to add.
  await expect(page.getByTestId('money.books.loans.add')).toBeVisible();
  await expect(page.getByTestId('money.books.banks.add')).toHaveCount(0);
  await shoot(page, 'all-banks-done');
});

test('a monthly cost asks its category, and stops even with a mistake in the form', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=owner');
  await expect(page.getByTestId('attention')).toBeVisible();
  await tap(page, 'ui.avatarButton');
  await tap(page, 'shell-open-settings');
  await tap(page, 'settings-section-money');
  await tap(page, 'settings-money-recurring');
  await tap(page, 'money.recurring.primary');
  await fill(page, 'money.recurringForm.name', 'Kontrak ruko');
  await fill(page, 'money.recurringForm.amount', '450000');
  await tap(page, 'money.recurringForm.primary');
  await expect(page.getByTestId('money.recurringForm.categoryMissing')).toHaveText(
    'Pilih kategori.',
  );
  await shoot(page, 'cost-category-missing');
  await tap(page, 'money.recurringForm.category.rent');
  await tap(page, 'money.recurringForm.primary');
  await expect(page.getByText('Kontrak ruko ditambahkan.')).toBeVisible();

  await tap(page, 'money.recurring.row.rc-2');
  await fill(page, 'money.recurringForm.amount', '');
  await tap(page, 'money.recurringForm.stop');
  await sheetUp(page, 'money.recurringForm.stopConfirm');
  await tap(page, 'money.recurringForm.stopConfirm.confirm');
  await expect(page.getByText('Wifi tidak diingatkan lagi.')).toBeVisible();
});
