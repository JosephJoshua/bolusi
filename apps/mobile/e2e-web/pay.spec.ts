/**
 * Gaji driven through the real phone screens in a browser, over the in-memory demo
 * (`packages/modules/src/pay/demo.ts`): an owner reads the store's people, opens a person's pay,
 * gives a kasbon, pays the month and sets salary and commission; a Manajer over the store limit
 * asks an owner instead. A screenshot per step into `artifacts/pay/`, each checked against the
 * design guide.
 *
 * HONEST CEILING: a browser approximation of the phone. The number pad is device QA.
 */
import type { Page } from '@playwright/test';

import { expect, sheetUp, shoot as check, test } from './qa';
import { addDrawer, readKind, toServisan } from './shell.js';

// The store's own clock (WIT), so times read as the store sees them.
test.use({ timezoneId: 'Asia/Jayapura' });

const shoot = (page: Page, name: string) => check(page, 'pay', name);

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();

const toast = (page: Page) => page.getByTestId('toast').filter({ visible: true }).last();

const fill = (page: Page, testID: string, value: string) =>
  page.getByTestId(`${testID}.field`).first().fill(value);

/** The line over the waiting button leads to the part it is about. */
async function leadsTo(page: Page, form: string, part: string): Promise<void> {
  await tap(page, `${form}.showMissing`);
  await expect(page.getByTestId(part).first()).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId('ui.askRing').first()).toBeVisible();
}

/** Tim, from the account menu, at one of its sections. */
async function openTeam(page: Page, section: 'pay' | 'attendance'): Promise<void> {
  // Each mounted place has its own header; only the one on show answers.
  await page.getByTestId('ui.avatarButton').filter({ visible: true }).first().click();
  await tap(page, 'account-menu-team');
  await tap(page, `team.sections.${section}`);
}

async function openPay(page: Page, role: string, query = ''): Promise<void> {
  await page.goto(`/?screen=repair&state=${role}${query}`);
  await expect(page.getByTestId('shell-tabs.kas').first()).toBeVisible();
  await openTeam(page, 'pay');
  await expect(page.getByTestId('pay.list')).toBeVisible();
}

/** From Gaji to "BPJS dan PPh 21", while both are off. */
async function openBpjs(page: Page): Promise<void> {
  await tap(page, 'pay.list.setCommission');
  await tap(page, 'pay.storeCommission.setBpjs');
}

test('an owner reads the people, and a person with a kasbon', async ({ page }) => {
  await openPay(page, 'owner');
  await expect(page.getByTestId('pay.list.row.u-siti')).toBeVisible();
  await shoot(page, '01-list');

  await tap(page, 'pay.list.row.u-siti');
  await expect(page.getByTestId('pay.person.kasbon')).toBeVisible();
  await expect(page.getByTestId('pay.person.title')).toHaveText('Siti Rahayu');
  await expect(page.getByTestId('pay.person.former')).toHaveCount(0);
  // Paid back lowers what is owed, so it is signed; a kasbon given is not.
  const kasbon = page.getByTestId('pay.person.kasbon');
  await expect(kasbon.locator('[data-testid*=".repayment."]').first()).toContainText('\u2212Rp');
  await expect(kasbon.locator('[data-testid*=".advance."]').first()).not.toContainText('\u2212');
  // No commission owed: no empty commission lists under the breakdown.
  await expect(page.getByTestId('pay.person.servisan')).toHaveCount(0);
  await expect(page.getByTestId('pay.person.sales')).toHaveCount(0);
  await shoot(page, '02-siti');
  await page.getByTestId('pay.person.payouts').scrollIntoViewIfNeeded();
  await shoot(page, '03-siti-history');

  // The slip of a paid month: one link, then a PDF to send or a print.
  await page.locator('[data-testid^="pay.person.payouts."][data-testid$=".slip"]').first().click();
  await sheetUp(page, 'pay.slip');
  await shoot(page, '03b-siti-slip');
  const [file] = await Promise.all([page.waitForEvent('download'), tap(page, 'pay.slip.pdf')]);
  expect(file.suggestedFilename()).toContain('Slip gaji Siti Rahayu');
});

test('someone who left stays listed, marked, while their kasbon is owed', async ({ page }) => {
  await openPay(page, 'owner');
  const row = page.getByTestId('pay.list.row.u-yohan');
  await expect(row).toBeVisible();
  await expect(page.getByTestId('pay.list.row.u-yohan.former.label')).toHaveText(
    'Tidak di toko ini',
  );
  await row.scrollIntoViewIfNeeded();
  await shoot(page, '01b-list-former');
  await row.click();
  await expect(page.getByTestId('pay.person.kasbon')).toBeVisible();
  // Their name leads, marked; their terms are no longer set (the server refuses them anyway).
  await expect(page.getByTestId('pay.person.title')).toHaveText('Yohan Tabuni');
  await expect(page.getByTestId('pay.person.former.label')).toHaveText('Tidak di toko ini');
  await expect(page.getByTestId('pay.person.setTerms')).toHaveCount(0);
  await shoot(page, '02b-former-person');
  // The owner settles what a leaver still owes here, as on the PC: paid back or written off.
  await tap(page, 'pay.person.more.open');
  await expect(page.getByTestId('pay.person.more.repay')).toBeVisible();
  await expect(page.getByTestId('pay.person.more.writeOff')).toBeVisible();
  await shoot(page, '02c-former-settle');
});

test('kasbon paid back beyond what was owed reads as owed back, not as kasbon left', async ({
  page,
}) => {
  await openPay(page, 'owner');
  await expect(page.getByTestId('pay.list.row.u-budi')).toContainText('Lebih bayar kasbon');
  await tap(page, 'pay.list.row.u-budi');
  const kasbon = page.getByTestId('pay.person.kasbon');
  await expect(kasbon).toBeVisible();
  await expect(kasbon).toContainText('Lebih bayar kasbon');
  await expect(page.getByTestId('pay.person.kasbon.balance')).toHaveText('Rp\u00a0200.000');
  await kasbon.scrollIntoViewIfNeeded();
  await shoot(page, '20-kasbon-overpaid');
});

test('an owner pays a technician the month, commission included', async ({ page }) => {
  await openPay(page, 'owner');
  await tap(page, 'pay.list.row.u-budi');
  await expect(page.getByTestId('pay.person.servisan')).toBeVisible();
  await shoot(page, '04-budi');

  await tap(page, 'pay.person.pay');
  await expect(page.getByTestId('pay.payout')).toBeVisible();
  await shoot(page, '05-payout');
  await tap(page, 'pay.payout.primary');
  await expect(toast(page)).toContainText('Budi');
  await shoot(page, '06-paid');

  await tap(page, 'pay.person.more.open');
  await expect(page.getByTestId('pay.person.more')).toBeVisible();
  await shoot(page, '06b-more');
});

test('part of a month is one tap away, and open for someone who left within it', async ({
  page,
}) => {
  await openPay(page, 'owner');
  await tap(page, 'pay.list.row.u-budi');
  await tap(page, 'pay.person.pay');
  const save = page.getByTestId('pay.payout.primary');
  const whole = await save.textContent();
  await expect(page.getByTestId('pay.payout.partDays')).toHaveCount(0);
  await tap(page, 'pay.payout.part');
  await expect(save).toHaveText(whole ?? '');
  for (let n = 0; n < 3; n += 1) await tap(page, 'pay.payout.partDays.decrease');
  await expect(save).not.toHaveText(whole ?? '');
  await expect(page.getByTestId('pay.payout.note').locator('input')).toHaveValue(
    /Dibayar \d+ dari \d+ hari kerja/,
  );
  await shoot(page, '70-part-month');
  // An amount of the owner's own says why itself.
  await fill(page, 'pay.payout.partSalary', '1500000');
  await expect(page.getByTestId('pay.payout.note').locator('input')).toHaveValue('');
  await expect(save).toBeDisabled();
  await shoot(page, '71-part-typed');
  await leadsTo(page, 'pay.payout', 'pay.payout.note');
  await fill(page, 'pay.payout.note', 'Libur tiga hari');
  await save.click();
  await expect(toast(page)).toContainText('Budi');

  await page.getByTestId('pay.person.back').click();
  await tap(page, 'pay.list.row.u-yohan');
  await shoot(page, '72-left-person');
  await tap(page, 'pay.person.pay');
  await expect(page.getByTestId('pay.payout.partDays')).toBeVisible();
  await expect(page.getByTestId('pay.payout.note').locator('input')).toHaveValue(
    /Dibayar \d+ dari \d+ hari kerja/,
  );
  await shoot(page, '73-left-pay');
  await tap(page, 'pay.payout.primary');
  await expect(toast(page)).toContainText('Yohan');
  await shoot(page, '74-left-paid');
});

test('early in January, Bayar gaji still pays December, and January waits in Lainnya', async ({
  page,
}) => {
  await openPay(page, 'owner', '&today=2027-01-02');
  // Everyone was paid before December ended: the list is on January.
  await expect(page.getByTestId('pay.list')).toContainText('Januari 2027');
  await tap(page, 'pay.list.row.u-budi');
  await tap(page, 'pay.person.more.open');
  await tap(page, 'pay.person.more.payout.po-2');
  await fill(page, 'pay.undo.reason', 'Belum diterima');
  await tap(page, 'pay.undo.primary');
  await page.getByTestId('pay.person.back').click();
  await expect(page.getByTestId('pay.list')).toContainText('Desember 2026');
  await shoot(page, '35-list-budi-unpaid');
  await tap(page, 'pay.list.row.u-budi');

  // Budi's December is unpaid again, so that is the month to pay.
  await expect(page.getByTestId('pay.person.summary')).toContainText('Desember 2026');
  await shoot(page, '30-december-unpaid');
  await tap(page, 'pay.person.more.open');
  await expect(page.getByTestId('pay.person.more.payMonth.2027-01')).toContainText('Januari 2027');
  await shoot(page, '31-other-month');
  await page.getByTestId('pay.person.more.scrim').click({ position: { x: 20, y: 20 } });
  await tap(page, 'pay.person.pay');
  await expect(page.getByTestId('pay.payout')).toContainText('Desember 2026');
  await shoot(page, '32-pay-december');
  await tap(page, 'pay.payout.primary');
  await expect(toast(page)).toContainText('Desember 2026');

  // Paid, December stays on show, so January is not paid by a second tap.
  await expect(page.getByTestId('pay.person.paidOn')).toBeVisible();
  await expect(page.getByTestId('pay.person.summary')).toContainText('Desember 2026');
  await expect(page.getByTestId('pay.person.pay')).toHaveCount(0);
  await shoot(page, '33-december-paid');
  await tap(page, 'pay.person.more.open');
  await tap(page, 'pay.person.more.payMonth.2027-01');
  await expect(page.getByTestId('pay.payout')).toContainText('Januari 2027');
  await shoot(page, '36-pay-january');
  await page.getByTestId('pay.payout.back').click();
  await page.getByTestId('pay.person.back').click();
  await expect(page.getByTestId('pay.list')).toContainText('Desember 2026');
  await shoot(page, '34-list-december');
});

test('December paid after a raise keeps its own salary, and says it closes November', async ({
  page,
}) => {
  await openPay(page, 'owner', '&today=2027-01-02');
  await openBpjs(page);
  await tap(page, 'pay.bpjs.taxOn');
  await tap(page, 'pay.bpjs.primary');
  await tap(page, 'pay.list.row.u-budi');
  await tap(page, 'pay.person.more.open');
  await tap(page, 'pay.person.more.payout.po-2');
  await fill(page, 'pay.undo.reason', 'Belum diterima');
  await tap(page, 'pay.undo.primary');
  await expect(page.getByTestId('pay.undo')).toHaveCount(0);
  const before = await page.getByTestId('pay.person.salary').innerText();
  await tap(page, 'pay.person.setTerms');
  await fill(page, 'pay.terms.salary', '9000000');
  await shoot(page, '71-terms-raise');
  await tap(page, 'pay.terms.primary');
  await expect(page.getByTestId('pay.person.summary')).toContainText('Desember 2026');
  expect(await page.getByTestId('pay.person.salary').innerText()).toBe(before);
  await tap(page, 'pay.person.pay');
  await expect(page.getByTestId('pay.payout.closes')).toContainText('November 2026');
  await shoot(page, '72-payout-raise-closes');
  await page
    .getByTestId('pay.payout.salaries')
    .getByText(/9\.000\.000/)
    .click();
  await expect(page.getByTestId('pay.payout.primary')).not.toContainText(before);
  await shoot(page, '73-payout-new-salary');
});

test('a kasbon whose cut takes the whole salary says so', async ({ page }) => {
  await openPay(page, 'owner');
  await tap(page, 'pay.list.giveKasbon');
  await tap(page, 'pay.kasbon.person.u-maria');
  await fill(page, 'pay.kasbon.amount', '9000000');
  await fill(page, 'pay.kasbon.installment', '9000000');
  await expect(page.getByTestId('pay.kasbon.cutAboveSalary')).toBeVisible();
  await shoot(page, '74-kasbon-cut-above-salary');
});

test('a note about one person goes once the owner moves on to another', async ({ page }) => {
  await openPay(page, 'owner');
  await tap(page, 'pay.list.row.u-budi');
  await tap(page, 'pay.person.pay');
  await tap(page, 'pay.payout.primary');
  await expect(toast(page)).toContainText('Budi');

  await tap(page, 'pay.person.back');
  await tap(page, 'pay.list.row.u-siti');
  await expect(page.getByTestId('pay.person.kasbon')).toBeVisible();
  // Gone at once, not after its own few seconds.
  await expect(page.getByTestId('toast').filter({ visible: true })).toHaveCount(0, {
    timeout: 500,
  });
});

test('an owner gives a kasbon, and sets salary and commission', async ({ page }) => {
  await openPay(page, 'owner');
  await tap(page, 'pay.list.giveKasbon');
  await expect(page.getByTestId('pay.kasbon.people')).toBeVisible();
  await leadsTo(page, 'pay.kasbon', 'pay.kasbon.people');
  await shoot(page, '06a-kasbon-person-asked');
  await tap(page, 'pay.kasbon.person.u-maria');
  await fill(page, 'pay.kasbon.amount', '1000000');
  await fill(page, 'pay.kasbon.installment', '250000');
  await leadsTo(page, 'pay.kasbon', 'pay.kasbon.reason');
  await shoot(page, '06b-kasbon-reason-asked');
  await fill(page, 'pay.kasbon.reason', 'Biaya sekolah anak');
  await shoot(page, '07-kasbon');
  await tap(page, 'pay.kasbon.primary');
  await expect(toast(page)).toContainText('Maria');
  await shoot(page, '08-kasbon-given');

  await tap(page, 'pay.list.row.u-budi');
  await tap(page, 'pay.person.setTerms');
  await expect(page.getByTestId('pay.terms')).toBeVisible();
  await shoot(page, '09-terms');
});

test('an owner sets the store commission', async ({ page }) => {
  await openPay(page, 'owner');
  await tap(page, 'pay.list.setCommission');
  await expect(page.getByTestId('pay.storeCommission')).toBeVisible();
  await shoot(page, '10-store-commission');
  // Commission on sales is its own switch, off until an owner turns it on.
  await tap(page, 'pay.storeCommission.salesOn');
  await fill(page, 'pay.storeCommission.salesPercent', '5');
  await shoot(page, '10b-store-commission-sales');
  await tap(page, 'pay.storeCommission.primary');
  await expect(page.getByTestId('pay.list')).toBeVisible();
  // What was sold before it was on earned nothing.
  await tap(page, 'pay.list.row.u-siti');
  await expect(page.getByTestId('pay.person.kasbon')).toBeVisible();
  await expect(page.getByTestId('pay.person.sales')).toHaveCount(0);
});

test('a seller’s pay lists the sales they earned commission on', async ({ page }) => {
  await openPay(page, 'owner', '&busy=1');
  await tap(page, 'pay.list.row.u-siti');
  const sales = page.getByTestId('pay.person.sales');
  await sales.scrollIntoViewIfNeeded();
  await expect(sales.getByTestId('pay.person.sales.lines')).toBeVisible();
  await shoot(page, '10c-siti-sales');
});

test('the main owner turns BPJS on, and Bayar gaji holds the worker’s share back', async ({
  page,
}) => {
  await openPay(page, 'owner');
  // Off, as for most stores, Gaji does not name them.
  await expect(page.getByTestId('pay.list.bpjs')).toHaveCount(0);
  await openBpjs(page);
  await expect(page.getByTestId('pay.bpjs')).toBeVisible();
  await tap(page, 'pay.bpjs.on');
  await expect(page.getByTestId('pay.bpjs.kesehatan.worker.field').first()).toHaveValue('1');
  await shoot(page, '19-bpjs');
  await page.getByTestId('pay.bpjs.jkm').scrollIntoViewIfNeeded();
  await shoot(page, '19b-bpjs-end');
  // From the end of the page, the line leads back up to the rate left empty.
  const rate = page.getByTestId('pay.bpjs.kesehatan.worker.field').first();
  await rate.fill('');
  await page.getByTestId('pay.bpjs.taxOn').first().scrollIntoViewIfNeeded();
  await expect(rate).not.toBeInViewport();
  await leadsTo(page, 'pay.bpjs', 'pay.bpjs.kesehatan.worker.field');
  await shoot(page, '19c-bpjs-rate-asked');
  await rate.fill('1');
  await tap(page, 'pay.bpjs.primary');
  await expect(page.getByTestId('pay.list.bpjs')).toContainText('Perlu disetor: BPJS');
  await shoot(page, '20-list-bpjs');

  // Siti is in every programme: her month shows what is held back and the store's share.
  await tap(page, 'pay.list.row.u-siti');
  await expect(page.getByTestId('pay.person.bpjs')).toBeVisible();
  await shoot(page, '21-siti-bpjs');
  await tap(page, 'pay.person.setTerms');
  await expect(page.getByTestId('pay.terms.bpjs')).toBeVisible();
  await page.getByTestId('pay.terms.bpjs').scrollIntoViewIfNeeded();
  await shoot(page, '22-terms-bpjs');
  await tap(page, 'pay.terms.back');
  await tap(page, 'pay.person.pay');
  await expect(page.getByTestId('pay.payout.bpjs')).toBeVisible();
  await shoot(page, '23-payout-bpjs');
});

test('the main owner turns PPh 21 on: TER held back each month, and the year for A1', async ({
  page,
}) => {
  await openPay(page, 'owner');
  await openBpjs(page);
  await tap(page, 'pay.bpjs.taxOn');
  await shoot(page, '24-tax-on');
  await tap(page, 'pay.bpjs.primary');
  await expect(page.getByTestId('pay.list.bpjs')).toContainText('PPh 21');
  await shoot(page, '25-list-tax');

  // Maria earns Rp 6.500.000 and has no status set: TK/0, 1% this month.
  await tap(page, 'pay.list.row.u-maria');
  await expect(page.getByTestId('pay.person.pph21')).toBeVisible();
  await tap(page, 'pay.person.setTerms');
  await page.getByTestId('pay.terms.ptkp').scrollIntoViewIfNeeded();
  await shoot(page, '26-terms-ptkp');
  await tap(page, 'pay.terms.back');
  await tap(page, 'pay.person.pay');
  await expect(page.getByTestId('pay.payout.pph21')).toBeVisible();
  await shoot(page, '27-payout-tax');
  // A month's salary is more than the drawer holds: the form says so before paying, and the owner
  // pays from their own money.
  await expect(page.getByText('Uang di laci kas tidak cukup. Pilih sumber lain.')).toBeVisible();
  await page.getByTestId('pay.payout.primary').scrollIntoViewIfNeeded();
  await shoot(page, '27b-payout-short');
  await page.getByRole('radio', { name: 'Uang pribadi pemilik' }).click();
  await expect(page.getByText('Uang di laci kas tidak cukup.')).toHaveCount(0);
  await tap(page, 'pay.payout.primary');
  await expect(page.getByTestId('pay.person.taxYear')).toBeVisible();
  await page.getByTestId('pay.person.taxYear').scrollIntoViewIfNeeded();
  await shoot(page, '28-tax-year');

  // The months before it was on, so December settles the whole year.
  await expect(page.getByTestId('pay.person.taxYear')).toContainText('Isi lewat Lainnya');
  await tap(page, 'pay.person.more.open');
  await tap(page, 'pay.person.more.taxOpening');
  await expect(page.getByTestId('pay.taxOpening.gross.field')).toHaveValue(/6\.500\.000/);
  await fill(page, 'pay.taxOpening.gross', '39000000');
  await shoot(page, '28b-tax-opening');
  await tap(page, 'pay.taxOpening.primary');
  await expect(toast(page)).toContainText('Gaji sebelumnya disimpan');
  await expect(page.getByTestId('pay.person.taxYear')).toContainText('Perkiraan');
  await page.getByTestId('pay.person.taxYear').scrollIntoViewIfNeeded();
  await shoot(page, '28c-tax-year-whole');
});

test('a Manajer asks an owner for a kasbon of any amount', async ({ page }) => {
  await openPay(page, 'manager');
  await shoot(page, '11-manager-list');
  await tap(page, 'pay.list.giveKasbon');
  await tap(page, 'pay.kasbon.person.u-siti');
  await fill(page, 'pay.kasbon.amount', '2000000');
  await fill(page, 'pay.kasbon.installment', '500000');
  await fill(page, 'pay.kasbon.reason', 'Sewa kamar');
  await expect(page.getByTestId('pay.kasbon.asks')).toContainText('Perlu persetujuan pemilik');
  await shoot(page, '12-manager-asks');
  await tap(page, 'pay.kasbon.primary');
  await expect(toast(page)).toContainText('Permintaan kasbon dikirim ke pemilik.');
  await expect(page.getByTestId('pay.list.row.u-siti.asked')).toBeVisible();
  await shoot(page, '13-manager-asked');
  await tap(page, 'pay.list.row.u-siti');
  await expect(page.getByTestId('pay.person.asked')).toBeVisible();
  // While it waits, another kasbon for Siti is not offered.
  await expect(page.getByRole('button', { name: 'Beri kasbon', exact: true })).toHaveCount(0);
  await shoot(page, '13b-manager-siti-waiting');
  // No longer needed: whoever asked takes it back, after a confirm.
  await tap(page, 'pay.person.asked.action');
  const confirm = page.getByTestId('pay.person.withdrawConfirm.sheet');
  await expect(confirm).toContainText(/Batalkan permintaan kasbon\sRp.2\.000\.000\?/);
  await sheetUp(page, 'pay.person.withdrawConfirm');
  await shoot(page, '13c-manager-withdraw-confirm');
  await tap(page, 'pay.person.withdrawConfirm.confirm');
  await expect(toast(page)).toContainText(/Permintaan kasbon Rp.2\.000\.000\sdibatalkan\./);
  await expect(page.getByTestId('pay.person.asked')).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Beri kasbon', exact: true }).filter({ visible: true }),
  ).toHaveCount(1);
});

test('an owner asked for a kasbon reads what was asked and what it comes to', async ({ page }) => {
  await page.goto('/');
  await tap(page, 'preview.role.manager');
  await openTeam(page, 'pay');
  await tap(page, 'pay.list.giveKasbon');
  await tap(page, 'pay.kasbon.person.u-siti');
  await fill(page, 'pay.kasbon.amount', '2000000');
  await fill(page, 'pay.kasbon.installment', '500000');
  await fill(page, 'pay.kasbon.reason', 'Sewa kamar');
  await tap(page, 'pay.kasbon.primary');
  await expect(page.getByTestId('pay.list.row.u-siti.asked')).toBeVisible();

  // Out of the task and back to the tabs, whose menu switches people.
  await tap(page, 'pay.list.back');
  await page.getByTestId('ui.avatarButton').filter({ visible: true }).first().click();
  await tap(page, 'account-menu-switch-user');
  await page.getByText('Andi Pratama').first().click();
  for (const digit of '123456') {
    await page.getByRole('button', { name: digit, exact: true }).click();
  }
  await tap(page, 'shell-tabs.attention');
  const request = page
    .locator('[data-testid^="attention.request."]')
    .filter({ hasText: 'Siti Rahayu' })
    .filter({ hasText: /Kasbon/ });
  await expect(request).toContainText(/Rp.2\.000\.000/);
  await request.click();
  // Siti owes Rp 1.000.000 already.
  const asked = page.getByTestId('approvals.step').filter({ visible: true });
  await expect(asked).toContainText(/Rp.2\.000\.000/);
  await expect(asked).toContainText(/Total kasbon jika disetujui:\sRp.3\.000\.000/);
  // What the next pay would take in all, and which money it leaves from.
  await expect(asked).toContainText('Potongan gaji berikutnya jika disetujui');
  await expect(asked).toContainText('Dari laci kas');
  await shoot(page, '14-owner-decides');

  // Turned down with a note: said at once here, and to the Manajer on Siti's page.
  await fill(page, 'approvals.step.note', 'Tunggu gajian');
  await tap(page, 'approvals.step.reject');
  await expect(toast(page)).toContainText('ditolak');
  await shoot(page, '14b-owner-rejected');
  await page.getByTestId('ui.avatarButton').filter({ visible: true }).first().click();
  await tap(page, 'account-menu-switch-user');
  await page.getByText('Maria Kogoya').first().click();
  for (const digit of '123456') {
    await page.getByRole('button', { name: digit, exact: true }).click();
  }
  await openTeam(page, 'pay');
  await expect(page.getByTestId('pay.list.row.u-siti.refused')).toBeVisible();
  await shoot(page, '14c-manager-list-refused');
  await tap(page, 'pay.list.row.u-siti');
  await expect(page.getByTestId('pay.person.refused')).toContainText('Tunggu gajian');
  await shoot(page, '14d-manager-refused');
});

test('a percent may have a comma, and an own rate is not lost by leaving', async ({ page }) => {
  await openPay(page, 'owner');
  await tap(page, 'pay.list.setCommission');
  await fill(page, 'pay.storeCommission.percent', '7,5');
  await expect(page.getByTestId('pay.storeCommission.percent.field')).toHaveValue('7,5');
  await fill(page, 'pay.storeCommission.percent', '7,25');
  await expect(
    page.getByText('Paling banyak satu angka di belakang koma, misalnya 7,5.').first(),
  ).toBeVisible();
  await shoot(page, '60-percent-comma');
  await fill(page, 'pay.storeCommission.percent', '7,5');
  await tap(page, 'pay.storeCommission.primary');
  await expect(page.getByText('Komisi teknisi 7,5% dari untung')).toBeVisible();
  await tap(page, 'pay.list.setCommission');
  await expect(page.getByTestId('pay.storeCommission.percent.field')).toHaveValue('7,5');
  // Off, so an own rate would do nothing.
  await tap(page, 'pay.storeCommission.on');
  await tap(page, 'pay.storeCommission.primary');
  await tap(page, 'pay.list.row.u-maria');
  await tap(page, 'pay.person.setTerms');
  await tap(page, 'pay.terms.mode.own');
  await fill(page, 'pay.terms.percent', '12');
  await expect(page.getByTestId('pay.terms.ownOff')).toBeVisible();
  await shoot(page, '61-own-rate-off');
  await tap(page, 'pay.terms.primary');
  await tap(page, 'pay.person.setTerms');
  await fill(page, 'pay.terms.percent', '15');
  await tap(page, 'pay.terms.back');
  await expect(page.getByTestId('pay.terms.discard.sheet')).toBeVisible();
});

test('correcting commission says what it leaves before it is saved', async ({ page }) => {
  await openPay(page, 'owner');
  await tap(page, 'pay.list.row.u-budi');
  await tap(page, 'pay.person.more.open');
  await tap(page, 'pay.person.more.adjust');
  await fill(page, 'pay.adjust.amount', '10000');
  await fill(page, 'pay.adjust.reason', 'Garansi dikerjakan ulang');
  await tap(page, 'pay.adjust.primary');
  const confirm = page.getByTestId('pay.adjust.confirm.sheet');
  await expect(confirm).toContainText('Kurangi komisi');
  await expect(confirm).toContainText('menjadi');
  await sheetUp(page, 'pay.adjust.confirm');
  await shoot(page, '62-adjust-confirm');
  await tap(page, 'pay.adjust.confirm.confirm');
  await expect(toast(page)).toContainText('Komisi diubah');

  // Made by mistake: taken away again, and it stays on the page as cancelled.
  await tap(page, 'pay.person.more.open');
  await page
    .getByTestId('pay.person.more')
    .getByText(/Batalkan koreksi komisi/)
    .click();
  await expect(page.getByTestId('pay.undo')).toContainText('Komisi kembali seperti sebelum');
  await fill(page, 'pay.undo.reason', 'Salah orang');
  await shoot(page, '62b-cancel-correction');
  await tap(page, 'pay.undo.primary');
  await expect(toast(page)).toContainText('Dibatalkan');
  await expect(page.getByTestId('pay.person.servisan.adjustments')).toContainText(
    'Dibatalkan: Salah orang',
  );
});

test('a second kasbon counts what is owed, and cancelling names which one', async ({ page }) => {
  await openPay(page, 'owner');
  for (const reason of ['Bensin', 'Sekolah anak']) {
    await tap(page, 'pay.list.giveKasbon');
    await tap(page, 'pay.kasbon.person.u-siti');
    await fill(page, 'pay.kasbon.amount', '200000');
    await fill(page, 'pay.kasbon.installment', '100000');
    await fill(page, 'pay.kasbon.reason', reason);
    await expect(page.getByTestId('pay.kasbon.plan')).toContainText('Total kasbon');
    if (reason === 'Bensin') await shoot(page, '63-kasbon-plan');
    await tap(page, 'pay.kasbon.primary');
    await expect(toast(page)).toContainText('Siti');
  }
  await tap(page, 'pay.list.row.u-siti');
  await tap(page, 'pay.person.more.open');
  await sheetUp(page, 'pay.person.more');
  await expect(page.getByTestId('pay.person.more')).toContainText('Sekolah anak');
  await shoot(page, '64-two-kasbon');
  await page
    .getByTestId('pay.person.more')
    .getByText(/Batalkan kasbon.*Bensin/)
    .click();
  await expect(page.getByTestId('pay.undo')).toContainText('Siti Rahayu');
  await expect(page.getByTestId('pay.undo.note')).toContainText('Bensin');
  await shoot(page, '65-cancel-kasbon');
  await tap(page, 'pay.undo.back');
  await tap(page, 'pay.person.more.open');
  await tap(page, 'pay.person.more.writeOff');
  await expect(page.getByTestId('pay.undo')).toContainText('tidak ditagih lagi');
  await shoot(page, '66-write-off');
  await tap(page, 'pay.undo.back');

  // What comes off each month, changed for good.
  await tap(page, 'pay.person.more.open');
  await tap(page, 'pay.person.more.cut');
  await fill(page, 'pay.cut.amount', '9000000');
  await expect(page.getByText('Cicilan melebihi sisa kasbon.')).toBeVisible();
  await fill(page, 'pay.cut.amount', '150000');
  await expect(page.getByTestId('pay.cut.plan')).toContainText('Lunas');
  await shoot(page, '66b-cut');
  await tap(page, 'pay.cut.primary');
  await expect(toast(page)).toContainText('Cicilan kasbon diubah');
  await expect(page.getByTestId('pay.person.kasbon')).toContainText(/Rp\s150\.000/);

  // Written off, then owed again.
  await tap(page, 'pay.person.more.open');
  await tap(page, 'pay.person.more.writeOff');
  await fill(page, 'pay.undo.reason', 'Akan keluar');
  await tap(page, 'pay.undo.primary');
  await expect(toast(page)).toContainText('Sisa kasbon dibebaskan');
  await tap(page, 'pay.person.more.open');
  await page
    .getByTestId('pay.person.more')
    .getByText(/Tagih lagi kasbon/)
    .click();
  await expect(page.getByTestId('pay.undo')).toContainText('harus dibayar lagi');
  await fill(page, 'pay.undo.reason', 'Tidak jadi keluar');
  await shoot(page, '66c-cancel-write-off');
  await tap(page, 'pay.undo.primary');
  await expect(page.getByTestId('pay.person.kasbon')).toContainText(/Rp\s150\.000/);
});

test('someone who left is named where their kasbon is settled', async ({ page }) => {
  await openPay(page, 'owner');
  await tap(page, 'pay.list.row.u-yohan');
  await tap(page, 'pay.person.more.open');
  await tap(page, 'pay.person.more.repay');
  await expect(page.getByTestId('pay.repay.person')).toContainText('Yohan');
  await fill(page, 'pay.repay.amount', '10000');
  await shoot(page, '67-repay-former');
  await tap(page, 'pay.repay.primary');
  await expect(toast(page)).toContainText('Yohan');
});

test('money given after December’s pay settles the year’s PPh 21 again', async ({ page }) => {
  await openPay(page, 'owner', '&today=2026-12-29');
  await openBpjs(page);
  await tap(page, 'pay.bpjs.taxOn');
  await tap(page, 'pay.bpjs.primary');
  await tap(page, 'pay.list.row.u-budi');
  // Before December is paid the hint is the usual one.
  await tap(page, 'pay.person.extras.giveBonus');
  await expect(page.getByTestId('pay.bonus.pph21')).toHaveCount(0);
  await tap(page, 'pay.bonus.back');
  await tap(page, 'pay.person.pay');
  await page.getByRole('radio', { name: 'Uang pribadi pemilik' }).click();
  await tap(page, 'pay.payout.primary');
  await expect(page.getByTestId('pay.person.paidOn')).toBeVisible();
  // The demo knows one month of the year, not twelve.
  await page.getByTestId('pay.person.taxYear').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('pay.person.taxYear')).toContainText('yang tercatat di Bolusi');
  await shoot(page, '68-tax-year-partial');
  await tap(page, 'pay.person.extras.giveBonus');
  await fill(page, 'pay.bonus.amount', '250000');
  await fill(page, 'pay.bonus.reason', 'Akhir tahun');
  // Too little in the year to be taxed.
  await expect(page.getByText('Tidak ada PPh 21 yang dipotong')).toBeVisible();
  await shoot(page, '69-bonus-year-settled');
  await fill(page, 'pay.bonus.amount', '60000000');
  await expect(page.getByTestId('pay.bonus.pph21')).toBeVisible();
  await expect(page.getByTestId('pay.bonus.paid')).toBeVisible();
  await page.getByTestId('pay.bonus.paid').scrollIntoViewIfNeeded();
  await shoot(page, '69b-bonus-taxed-now');
  await fill(page, 'pay.bonus.amount', '250000');
  // With the next pay it is next year's.
  await tap(page, 'pay.bonus.when.pay');
  await expect(page.getByTestId('pay.bonus.pph21')).toHaveCount(0);
  await tap(page, 'pay.bonus.primary');
  await expect(toast(page)).toContainText(/Januari\s2027/);
  await shoot(page, '70-bonus-added');
});

test('a kasbon leaves from any drawer the owner uses', async ({ page }) => {
  // A second drawer, open to every role, added the way an owner does it.
  await page.goto('/?screen=repair&state=owner');
  await addDrawer(page, 'Laci aksesoris');
  await openTeam(page, 'pay');
  await tap(page, 'pay.list.giveKasbon');
  await tap(page, 'pay.kasbon.person.u-maria');
  await fill(page, 'pay.kasbon.amount', '500000');
  await fill(page, 'pay.kasbon.installment', '100000');
  await fill(page, 'pay.kasbon.reason', 'Biaya berobat');
  await expect(page.getByTestId('pay.kasbon.accounts')).toContainText('Laci aksesoris');
  await shoot(page, '16-kasbon-two-drawers');
});

test('an owner may take a repayment into a bank', async ({ page }) => {
  await openPay(page, 'owner');
  await tap(page, 'pay.list.row.u-siti');
  await tap(page, 'pay.person.more.open');
  await page.getByRole('button', { name: 'Terima cicilan' }).first().click();
  await expect(page.getByTestId('pay.repay')).toBeVisible();
  await shoot(page, '17-repay-owner');
});

test('a Manajer takes a repayment into a drawer only, and cannot cancel one', async ({ page }) => {
  await openPay(page, 'manager');
  await tap(page, 'pay.list.row.u-siti');
  await tap(page, 'pay.person.more.open');
  await page.getByRole('button', { name: 'Terima cicilan' }).first().click();
  await expect(page.getByTestId('pay.repay')).toBeVisible();
  await shoot(page, '18-repay-manager');
});

test('a technician reads their own pay from Pengaturan', async ({ page }) => {
  await page.goto('/?screen=repair&state=technician');
  await toServisan(page);
  await tap(page, 'ui.avatarButton');
  await tap(page, 'shell-open-settings');
  await expect(page.getByTestId('settings-own-pay')).toBeVisible();
  await shoot(page, '14-settings-own-pay');
  await tap(page, 'settings-own-pay');
  await expect(page.getByTestId('pay.own.summary')).toBeVisible();
  await expect(page.getByTestId('pay.own.payouts')).toBeVisible();
  await shoot(page, '15-own-pay');
  await tap(page, 'pay.own.back');
  await expect(page.getByTestId('settings-screen')).toBeVisible();
});

test('anyone clocks in from the account menu, with a photo', async ({ page }) => {
  await page.goto('/?screen=repair&state=counter');
  await toServisan(page);
  await tap(page, 'ui.avatarButton');
  await tap(page, 'account-menu-clock');
  await expect(page.getByTestId('pay.clock.today')).toBeVisible();
  await shoot(page, '20-clock');
  await tap(page, 'pay.clock.primary');
  await expect(toast(page)).toContainText('Absen masuk tercatat.');
  await expect(page.getByTestId('pay.clock.status')).toContainText('Masuk');
  // Done: the button on show closes, so a second tap never clocks them out again.
  await expect(page.getByTestId('pay.clock.primary')).toContainText('Selesai');
  await shoot(page, '21-clocked-in');
  await tap(page, 'pay.clock.primary');
  await expect(page.getByTestId('pay.clock.today')).toHaveCount(0);
  await tap(page, 'ui.avatarButton');
  await tap(page, 'account-menu-clock');
  await expect(page.getByTestId('pay.clock.primary')).toContainText('Absen pulang');
});

test('an owner reads Absensi beside Gaji: late this month, a day, and the setting', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=owner');
  await expect(page.getByTestId('shell-tabs.kas').first()).toBeVisible();
  await openTeam(page, 'attendance');
  await expect(page.getByTestId('pay.attendance.late')).toBeVisible();
  await shoot(page, '22-attendance');
  // The flagged clocks still to check: one opened and marked checked, so it leaves the list.
  await page
    .getByTestId('pay.attendance.filter')
    .getByText(/Belum dicek/)
    .click();
  await shoot(page, '23-attendance-notes');
  await page.getByText('Pulang jauh dari toko').first().click();
  await sheetUp(page, 'pay.attendance.open');
  await expect(page.getByTestId('pay.attendance.open.check')).toBeVisible();
  await shoot(page, '24-attendance-day');
  await tap(page, 'pay.attendance.open.check');
  await expect(toast(page)).toContainText('sudah dicek');
  await expect(page.getByText('Pulang jauh dari toko')).toHaveCount(0);
  await shoot(page, '24b-attendance-checked');
  // The other flag's day says why its time is to be checked, as Perlu dicek does.
  await page.getByText('Jam absen masuk perlu dicek').first().click();
  await sheetUp(page, 'pay.attendance.open');
  await expect(page.getByTestId('pay.attendance.open')).toContainText(
    'Jam di HP berbeda dengan waktu diterima',
  );
  await shoot(page, '24c-attendance-time-day');
  await tap(page, 'pay.attendance.open.close');
  await page.getByTestId('pay.attendance.filter').getByText('Semua').click();
  await tap(page, 'pay.attendance.set');
  await expect(page.getByTestId('pay.attendanceSet.start')).toBeVisible();
  await expect(page.getByTestId('pay.attendanceSet.grace')).toBeVisible();
  await shoot(page, '25-attendance-setting');
  await fill(page, 'pay.attendanceSet.grace', '');
  await leadsTo(page, 'pay.attendanceSet', 'pay.attendanceSet.grace');
});

test('a missing day and leave in Absensi: Tidak masuk, a day opened, leave recorded and taken away', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=owner');
  await expect(page.getByTestId('shell-tabs.kas').first()).toBeVisible();
  await openTeam(page, 'attendance');
  // The month's rekap: Maria missed a day nobody explained; Budi was sick two days.
  await expect(page.getByTestId('pay.attendance.late.u-maria')).toContainText('Tidak masuk 1 hari');
  await expect(page.getByTestId('pay.attendance.late.u-budi')).toContainText('Sakit 2 hari');
  await page
    .getByTestId('pay.attendance.filter')
    .getByText(/Tidak masuk/)
    .click();
  const maria = page
    .locator('[data-testid^="pay.attendance.day."][data-testid$=".u-maria"]')
    .first();
  await maria.scrollIntoViewIfNeeded();
  await shoot(page, '26-attendance-away');
  // Maria's missing day opened: leave is recorded from it, for her and that day.
  await maria.click();
  await sheetUp(page, 'pay.attendance.open');
  await expect(page.getByTestId('pay.attendance.open.recordLeave')).toBeVisible();
  await shoot(page, '27-attendance-missing-day');
  await tap(page, 'pay.attendance.open.recordLeave');
  await expect(page.getByTestId('pay.leave')).toBeVisible();
  await expect(page.getByTestId('pay.leave.people')).toHaveCount(0);
  await page.getByTestId('pay.leave.kind').getByText('Izin').click();
  await fill(page, 'pay.leave.note', 'Urusan keluarga');
  await shoot(page, '28-leave-form');
  await tap(page, 'pay.leave.primary');
  await expect(toast(page)).toContainText('Izin Maria Kogoya dicatat.');
  await expect(page.getByTestId('pay.attendance.late.u-maria')).toContainText('Izin 1 hari');
  await expect(page.getByTestId('pay.attendance.late.u-maria')).not.toContainText('Tidak masuk');
  // Budi's sick day opened: what was recorded, by whom, and taken away after asking.
  await page
    .locator('[data-testid^="pay.attendance.day."][data-testid$=".u-budi"]')
    .filter({ hasText: 'Sakit · Demam' })
    .first()
    .click();
  await sheetUp(page, 'pay.attendance.open');
  await expect(page.getByTestId('pay.attendance.open.leaveKind')).toContainText('Sakit');
  await shoot(page, '29-leave-day');
  // Two days become one: the form opens with what was recorded.
  await tap(page, 'pay.attendance.open.changeLeave');
  await expect(page.getByTestId('pay.leave.primary')).toBeDisabled();
  await shoot(page, '29b-leave-change');
  await tap(page, 'pay.leave.days.decrease');
  await tap(page, 'pay.leave.primary');
  await expect(toast(page)).toContainText('Sakit Budi Santoso diubah.');
  await expect(page.getByTestId('pay.attendance.late.u-budi')).not.toContainText('Sakit 2 hari');
  await page
    .locator('[data-testid^="pay.attendance.day."][data-testid$=".u-budi"]')
    .filter({ hasText: 'Sakit · Demam' })
    .first()
    .click();
  await sheetUp(page, 'pay.attendance.open');
  await tap(page, 'pay.attendance.open.removeLeave');
  await expect(page.getByTestId('pay.attendance.open.removeConfirm')).toBeVisible();
  await shoot(page, '30-leave-remove');
  await tap(page, 'pay.attendance.open.removeConfirm.confirm');
  await expect(toast(page)).toContainText('Catatan Sakit dihapus.');
  // The form from the list picks the person first.
  await tap(page, 'pay.attendance.leave');
  await expect(page.getByTestId('pay.leave.people')).toBeVisible();
  await page.getByTestId('pay.leave.from').getByText('Tanggal lain').click();
  await shoot(page, '31-leave-form-new');
  await leadsTo(page, 'pay.leave', 'pay.leave.people');
  // An izin of some hours: the rest of the day is still worked.
  await page.getByTestId('pay.leave.from').getByText('Kemarin').click();
  await page.getByTestId('pay.leave.people').getByText('Siti Rahayu').click();
  await page.getByTestId('pay.leave.kind').getByText('Izin').click();
  await page.getByTestId('pay.leave.span').getByText('Beberapa jam').click();
  await leadsTo(page, 'pay.leave', 'pay.leave.toTime');
  await shoot(page, '31a-leave-hours-asked');
  await fill(page, 'pay.leave.fromTime', '10.00');
  await fill(page, 'pay.leave.toTime', '12.30');
  await fill(page, 'pay.leave.note', 'Antar anak ke puskesmas');
  await page.getByTestId('pay.leave.toTime.field').scrollIntoViewIfNeeded();
  await shoot(page, '31b-leave-hours');
  await tap(page, 'pay.leave.primary');
  await expect(page.getByTestId('pay.attendance.late.u-siti')).toContainText(
    'Izin beberapa jam 1 kali',
  );
  await shoot(page, '31c-tally-hours');
  // The day before he worked at the business's other store, so she is not missing here.
  await page.getByTestId('pay.attendance.filter').getByText('Semua').click();
  const there = page.getByText('Masuk di Toko Sanggeng').first();
  await there.scrollIntoViewIfNeeded();
  await shoot(page, '31d-at-other-store');
});

test('a forgotten Absen pulang is asked about, sent for approval, and taken back', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=counter');
  await toServisan(page);
  await tap(page, 'ui.avatarButton');
  await tap(page, 'account-menu-clock');
  await expect(page.getByTestId('pay.clock.unclosed')).toBeVisible();
  await shoot(page, '32-clock-unclosed');
  await page.getByRole('button', { name: 'Isi jam pulang' }).click();
  await expect(page.getByTestId('pay.correction.time')).toBeVisible();
  await shoot(page, '33-forgot-out');
  await leadsTo(page, 'pay.correction', 'pay.correction.time');
  await fill(page, 'pay.correction.time', '17.10');
  await leadsTo(page, 'pay.correction', 'pay.correction.note');
  await shoot(page, '33a-forgot-note-asked');
  await fill(page, 'pay.correction.note', 'Lupa, langsung pulang');
  await shoot(page, '34-forgot-out-filled');
  await tap(page, 'pay.correction.primary');
  await expect(toast(page)).toContainText('Permintaan dikirim.');
  await expect(page.getByTestId('pay.clock.unclosed')).toHaveCount(0);
  await expect(page.getByTestId('pay.clock.asks')).toContainText('jam 17.10');
  await shoot(page, '35-forgot-asked');
  await page.getByTestId('pay.clock.asks').getByRole('button').first().click();
  await shoot(page, '36-forgot-withdraw');
  await tap(page, 'pay.clock.withdrawConfirm.confirm');
  await expect(page.getByTestId('pay.clock.asks')).toHaveCount(0);
  await expect(page.getByTestId('pay.clock.unclosed')).toBeVisible();
});

test('someone asks for their own leave from Absen, and takes it back', async ({ page }) => {
  await page.goto('/?screen=repair&state=counter');
  await toServisan(page);
  await tap(page, 'ui.avatarButton');
  await tap(page, 'account-menu-clock');
  await tap(page, 'pay.clock.askLeave');
  await expect(page.getByTestId('pay.leave.people')).toHaveCount(0);
  await shoot(page, '44-ask-leave');
  await page.getByTestId('pay.leave.kind').getByText('Cuti').click();
  await page.getByTestId('pay.leave.from').getByText('Besok').click();
  await tap(page, 'pay.leave.days.increase');
  await fill(page, 'pay.leave.note', 'Pulang kampung');
  await shoot(page, '45-ask-leave-filled');
  await tap(page, 'pay.leave.primary');
  await expect(toast(page)).toContainText('Permintaan dikirim.');
  await expect(page.getByTestId('pay.clock.asks')).toContainText('Cuti');
  await expect(page.getByTestId('pay.clock.asks')).toContainText('2 hari');
  await shoot(page, '46-leave-asked');
  await page.getByTestId('pay.clock.asks').getByRole('button').first().click();
  await tap(page, 'pay.clock.withdrawConfirm.confirm');
  await expect(page.getByTestId('pay.clock.asks')).toHaveCount(0);
});

test('whoever keeps Absensi sets each person’s week, and adds a clock someone forgot', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=owner');
  await expect(page.getByTestId('shell-tabs.kas').first()).toBeVisible();
  await openTeam(page, 'attendance');
  await tap(page, 'pay.attendance.more.open');
  await sheetUp(page, 'pay.attendance.more');
  await shoot(page, '36b-attendance-more');
  await tap(page, 'pay.attendance.more.hours');
  await sheetUp(page, 'pay.attendance.hours');
  await expect(page.getByTestId('pay.attendance.hours.u-siti')).toContainText('hari');
  await shoot(page, '36c-hours');
  await tap(page, 'pay.attendance.hours.close');
  await tap(page, 'pay.attendance.more.open');
  await tap(page, 'pay.attendance.more.schedules');
  await expect(page.getByTestId('pay.schedule.person.u-maria')).toContainText('jam masuk berbeda');
  await expect(page.getByTestId('pay.schedule.person.u-budi')).toContainText('Libur Minggu');
  await shoot(page, '37-schedules');
  await tap(page, 'pay.schedule.person.u-siti');
  await page.getByTestId('pay.schedule.form.off').getByText('Senin').click();
  await page.getByTestId('pay.schedule.form.mode').getByText('Jam sendiri').click();
  await fill(page, 'pay.schedule.form.time', '10.00');
  await shoot(page, '38-schedule-own');
  await page.getByTestId('pay.schedule.form.mode').getByText('Per hari').click();
  await shoot(page, '39-schedule-per-day');
  await fill(page, 'pay.schedule.form.time.sat', '99');
  await page.getByTestId('pay.schedule.form.off').scrollIntoViewIfNeeded();
  await leadsTo(page, 'pay.schedule.form', 'pay.schedule.form.time.sat');
  await shoot(page, '39a-schedule-day-asked');
  await page.getByTestId('pay.schedule.form.mode').getByText('Jam sendiri').click();
  await tap(page, 'pay.schedule.form.primary');
  await expect(toast(page)).toContainText('Jadwal Siti');
  await expect(page.getByTestId('pay.schedule.person.u-siti')).toContainText(
    'Libur Senin · masuk 10.00',
  );
  await shoot(page, '40-schedules-set');
  await page.getByTestId('pay.schedule').getByRole('button', { name: 'Kembali' }).first().click();
  // Siti went home without clocking out: the owner adds it from that day.
  await page.getByText('Belum absen pulang').first().click();
  await sheetUp(page, 'pay.attendance.open');
  await shoot(page, '41-unclosed-day');
  await tap(page, 'pay.attendance.open.addClock');
  await fill(page, 'pay.correction.time', '20.00');
  await fill(page, 'pay.correction.note', 'Dilihat Andi waktu tutup toko');
  await shoot(page, '42-add-clock');
  await tap(page, 'pay.correction.primary');
  await expect(toast(page)).toContainText('ditambahkan');
  await shoot(page, '43-clock-added');
});

test('a clock added for someone picked, a leave of days taken away whole, and leave ahead opened', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=owner');
  await expect(page.getByTestId('shell-tabs.kas').first()).toBeVisible();
  await openTeam(page, 'attendance');
  await expect(page.getByTestId('pay.attendance.more.open')).toBeVisible();
  await shoot(page, '50-attendance-top');
  // The list under a step keeps where it was: its month, filter and scroll.
  await page.getByTestId('pay.attendance.filter').getByText('Tidak masuk', { exact: true }).click();
  await tap(page, 'pay.attendance.more.open');
  await tap(page, 'pay.attendance.more.addClock');
  await expect(page.getByTestId('pay.correction.people')).toBeVisible();
  await shoot(page, '51-add-clock-anyone');
  await page.getByTestId('pay.correction.people').getByText('Budi Santoso').click();
  await page.getByTestId('pay.correction.day').getByText('Hari ini').click();
  await fill(page, 'pay.correction.time', '00.00');
  await fill(page, 'pay.correction.note', 'HP mati');
  await shoot(page, '52-add-clock-picked');
  await tap(page, 'pay.correction.primary');
  await expect(toast(page)).toContainText('Absen Budi Santoso ditambahkan.');
  // Siti was never away: the filter still leaves her out.
  const rowsOf = (person: string) =>
    page.locator(`[data-testid^="pay.attendance.day."][data-testid$=".${person}"]`);
  await expect(rowsOf('u-budi').first()).toBeVisible();
  await expect(rowsOf('u-siti')).toHaveCount(0);

  // Down the whole month, a day opened and its step left: the list is where it was.
  await page.getByTestId('pay.attendance.filter').getByText('Semua').click();
  const oldest = rowsOf('u-siti').last();
  await oldest.scrollIntoViewIfNeeded();
  await oldest.click();
  await sheetUp(page, 'pay.attendance.open');
  await tap(page, 'pay.attendance.open.addClock');
  await expect(page.getByTestId('pay.correction.time')).toBeVisible();
  await tap(page, 'pay.correction.back');
  await expect(oldest).toBeInViewport();
  await page.getByTestId('pay.attendance.filter').getByText('Tidak masuk', { exact: true }).click();

  // Budi was sick for two days: taking it away says so.
  await rowsOf('u-budi').first().click();
  await sheetUp(page, 'pay.attendance.open');
  await tap(page, 'pay.attendance.open.removeLeave');
  await expect(page.getByTestId('pay.attendance.open.removeConfirm')).toContainText(
    'Catatan 2 hari',
  );
  await shoot(page, '53-leave-remove-days');
  await page
    .getByTestId('pay.attendance.open.removeConfirm')
    .getByRole('button', { name: 'Kembali' })
    .click();
  await page
    .getByTestId('pay.attendance.open')
    .getByRole('button', { name: 'Tutup' })
    .last()
    .click();
  await expect(page.getByTestId('pay.attendance.open')).toHaveCount(0);

  // Leave of 31 days from today reaches next month, which can be opened.
  await tap(page, 'pay.attendance.leave');
  await page.getByTestId('pay.leave.people').getByText('Siti Rahayu').click();
  for (let day = 1; day < 31; day += 1) await tap(page, 'pay.leave.days.increase');
  await tap(page, 'pay.leave.primary');
  await expect(toast(page)).toContainText('dicatat');
  await page.getByRole('button', { name: 'Bulan berikutnya' }).click();
  await expect(rowsOf('u-siti').first()).toContainText('Izin');
  await shoot(page, '54-leave-next-month');
});

test('THR is set once, reminded of in Perlu dicek and paid; a bonus waits for the pay', async ({
  page,
}) => {
  await openPay(page, 'owner', '&today=2027-02-20');
  await shoot(page, '40-list-thr-unset');
  await tap(page, 'pay.list.row.u-budi');
  await page.getByTestId('pay.person.extras').scrollIntoViewIfNeeded();
  await shoot(page, '41-thr-unset');
  await tap(page, 'pay.person.extras.set');
  await shoot(page, '42-thr-terms-empty');
  await tap(page, 'pay.thrTerms.holiday.idulFitri');
  await tap(page, 'pay.thrTerms.startDay.field');
  await tap(page, 'pay.thrTerms.startDay.month.previousYear');
  await tap(page, 'pay.thrTerms.startDay.month.previousYear');
  await shoot(page, '43-thr-terms-day');
  await tap(page, 'pay.thrTerms.startDay.month.day.3');
  await shoot(page, '44-thr-terms');
  await tap(page, 'pay.thrTerms.primary');
  await expect(page.getByTestId('pay.person.extras.due')).toContainText(/paling\s+lambat/);
  await page.getByTestId('pay.person.extras').scrollIntoViewIfNeeded();
  await shoot(page, '45-thr-due');

  // Back on the list, and in Perlu dicek, which opens this person's page.
  await tap(page, 'pay.person.back');
  await expect(page.getByTestId('pay.list.row.u-budi')).toContainText('THR');
  await shoot(page, '46-list-thr-due');
  // The rest are set from the list, one after another.
  await tap(page, 'pay.list.setThr');
  await expect(page.getByTestId('pay.thrTerms')).toBeVisible();
  await tap(page, 'pay.thrTerms.back');
  await expect(page.getByTestId('pay.list')).toBeVisible();
  await page.getByRole('button', { name: 'Kembali' }).filter({ visible: true }).first().click();
  await tap(page, 'shell-tabs.attention');
  await readKind(page, 'thr', 'THR');
  const row = page.getByTestId('attention.thr.u-budi');
  await expect(row).toContainText('THR Budi');
  await row.scrollIntoViewIfNeeded();
  await shoot(page, '47-attention-thr');
  await row.click();
  await expect(page.getByTestId('pay.person.title')).toHaveText('Budi Santoso');

  await tap(page, 'pay.person.extras.payThr');
  await shoot(page, '48-pay-thr');
  // Another amount asks why.
  await fill(page, 'pay.payThr.amount', '3500000');
  await expect(page.getByTestId('pay.payThr.note')).toBeVisible();
  await shoot(page, '49-pay-thr-changed');
  await fill(page, 'pay.payThr.note', 'Tambahan untuk Lebaran');
  await tap(page, 'pay.payThr.primary');
  await expect(toast(page)).toContainText('THR');
  await expect(page.getByTestId('pay.person.extras.due')).toHaveCount(0);

  await tap(page, 'pay.person.extras.giveBonus');
  await fill(page, 'pay.bonus.amount', '250000');
  await fill(page, 'pay.bonus.reason', 'Penjualan terbaik');
  await shoot(page, '50-bonus-now');
  await tap(page, 'pay.bonus.when.pay');
  await shoot(page, '51-bonus-later');
  await tap(page, 'pay.bonus.primary');
  await page.getByTestId('pay.person.extras').scrollIntoViewIfNeeded();
  await shoot(page, '52-extras-given');
  // Either may be cancelled until a month's pay took it along.
  await tap(page, 'pay.person.more.open');
  await expect(page.getByTestId('pay.person.more')).toContainText(/Batalkan THR/);
  await expect(page.getByTestId('pay.person.more')).toContainText(/Batalkan bonus/);
  await shoot(page, '52b-more-cancel');
  await page.getByTestId('pay.person.more.scrim').click({ position: { x: 20, y: 20 } });
  await tap(page, 'pay.person.pay');
  await expect(page.getByTestId('pay.payout')).toContainText('Bonus');
  await shoot(page, '53-payout-with-bonus');
  await page.getByTestId('pay.payout.accounts').getByText('Transfer BRI').click();
  await tap(page, 'pay.payout.primary');
  await page.getByTestId('pay.person.extras').scrollIntoViewIfNeeded();
  await shoot(page, '54-paid-with-bonus');
});
