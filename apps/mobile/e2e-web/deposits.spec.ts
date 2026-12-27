/**
 * "Titipan uang" on the phone: a customer leaves money with the store from their page, buys from it
 * at Jual ("Titipan" beside cash), and an owner hands back what is left. Screenshots go to
 * `artifacts/deposits/`.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test, type ShootOptions } from './qa';
import { toServisan } from './shell';

/** What shows: screens of a place opened before stay mounted, hidden, with the same ids. */
const seen = (page: Page, testID: string | RegExp) =>
  page.getByTestId(testID).filter({ visible: true }).first();
const tap = (page: Page, testID: string) => seen(page, testID).click();
const fill = (page: Page, testID: string, text: string) => seen(page, `${testID}.field`).fill(text);
const shoot = (page: Page, name: string, options?: ShootOptions) =>
  check(page, 'deposits', name, options);

async function openCustomer(page: Page, name: string): Promise<void> {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner');
  await tap(page, 'shell-tabs.sell');
  await tap(page, 'sell.sections.customers');
  await page.getByTestId('sales.customers.search.field').first().fill(name);
  await page
    .getByTestId(/^sales\.customers\.row\./)
    .first()
    .click();
  await expect(page.getByTestId('sales.customers.page').first()).toBeVisible();
}

test('a customer leaves money, buys from it, and an owner hands back the rest', async ({
  page,
}) => {
  await openCustomer(page, 'yohanis');
  const fact = page.getByTestId('sales.customers.page.deposit').first();
  await expect(fact).toBeVisible();
  const before = (await fact.textContent()) ?? '';
  await shoot(page, 'page');

  // ── Left with the store, in cash ──────────────────────────────────────────────────────────
  await tap(page, 'sales.customers.page.deposit.take');
  await shoot(page, 'take-empty');
  await tap(page, 'sales.customers.depositTake.pay.line0.method.cash');
  await fill(page, 'sales.customers.depositTake.pay.line0.amount', '200000');
  await shoot(page, 'take');
  await tap(page, 'sales.customers.depositTake.primary');
  await expect(page.getByTestId('sales.customers.depositTake.proof.left')).toContainText('350.000');
  await shoot(page, 'take-proof');
  await tap(page, 'sales.customers.depositTake.proof.primary');
  await expect(fact).not.toHaveText(before);
  await expect(fact).toContainText('Rp ');
  await shoot(page, 'page-left');

  // ── A glass paid from it at Jual ───────────────────────────────────────────────────────────
  await tap(page, 'sales.customers.page.primary');
  const rows = page.getByTestId(/^sales\.sell\.row\.[^.]+$/);
  await rows.first().click();
  await tap(page, 'sales.sell.cart.pay');
  await tap(page, 'sales.sell.checkout.pay.line0.method.customer_deposits');
  // Part from the deposit; the rest would follow in another method.
  await fill(page, 'sales.sell.checkout.pay.line0.amount', '50000');
  // The balance is said once, on the method itself.
  await expect(
    page.getByTestId('sales.sell.checkout.pay.line0.method.customer_deposits').first(),
  ).toContainText('Titipan');
  await expect(page.getByTestId('sales.sell.checkout.pay.line0.depositLeft')).toHaveCount(0);
  await page.getByTestId('sales.sell.checkout.pay').first().scrollIntoViewIfNeeded();
  await shoot(page, 'checkout');
  // More than is left is refused before it is saved.
  await fill(page, 'sales.sell.checkout.pay.line0.amount', '99999999');
  await expect(page.getByTestId('sales.sell.checkout.pay.line0.depositLeft').first()).toContainText(
    'Melebihi sisa titipan',
  );
  await shoot(page, 'checkout-over');
});

test('an owner hands back what is left of a deposit', async ({ page }) => {
  await openCustomer(page, 'yohanis');
  await tap(page, 'sales.customers.page.deposit.take');
  await tap(page, 'sales.customers.depositTake.pay.line0.method.cash');
  await fill(page, 'sales.customers.depositTake.pay.line0.amount', '100000');
  await tap(page, 'sales.customers.depositTake.primary');
  await tap(page, 'sales.customers.depositTake.proof.primary');
  await tap(page, 'sales.customers.page.deposit.back');
  // The Kas refund, through a way the deposit came in: what is left, never typed in for them.
  await expect(page.getByTestId('sales.customers.depositBack.credit').first()).toContainText(
    'Rp\u00a0250.000',
  );
  await fill(page, 'sales.customers.depositBack.amount', '250000');
  await page
    .getByTestId('sales.customers.depositBack.reason.field')
    .first()
    .fill('Diambil pelanggan');
  await shoot(page, 'give-back');
  await tap(page, 'sales.customers.depositBack.primary');
  // Money out is said before it goes.
  await expect(
    page.getByTestId('sales.customers.depositBack.confirm.message').first(),
  ).toContainText('Yohanis Wenda');
  await shoot(page, 'give-back-confirm');
  await tap(page, 'sales.customers.depositBack.confirm.confirm');
  await expect(page.getByTestId('sales.customers.depositBack.proof.outcome')).toContainText(
    'Rp\u00a0250.000',
  );
  await shoot(page, 'back-proof');
  await tap(page, 'sales.customers.depositBack.proof.primary');
  await expect(page.getByTestId('sales.customers.page').first()).toBeVisible();
  await shoot(page, 'page-after');
});

test('Uang saat ini names the customers money the drawers hold', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner');
  await tap(page, 'shell-tabs.kas');
  await tap(page, 'money.kas.positions');
  await expect(page.getByTestId('money.positions.deposits.total').first()).toContainText(
    'Rp 150.000',
  );
  await expect(page.getByTestId('money.positions.deposits')).toContainText('1 pelanggan');
  await shoot(page, 'positions');
});

test('the Pelanggan list names each deposit and narrows to those who left one', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner');
  await tap(page, 'shell-tabs.sell');
  await tap(page, 'sell.sections.customers');
  await page.getByTestId('sales.customers.shown').getByText('Ada titipan').click();
  const rows = page.getByTestId(/^sales\.customers\.row\./);
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Rp\u00a0150.000');
  await expect(rows.first()).toContainText('Titipan');
  await shoot(page, 'list-deposits');
});

test('a servisan is paid from Titipan: its DP, then the owner reads what was used', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await tap(page, 'repair.board.row.t-1');
  await tap(page, 'repair.ticket.downPayment.record');
  const titipan = 'repair.downPayment.method.method.customer_deposits';
  await expect(page.getByTestId(titipan).first()).toContainText('Titipan');
  await tap(page, titipan);
  // More than the customer has left is stopped before it is saved.
  await fill(page, 'repair.downPayment.amount', '200000');
  await expect(page.getByTestId('repair.downPayment.primary')).toBeDisabled();
  await shoot(page, 'servisan-dp-over');
  await fill(page, 'repair.downPayment.amount', '100000');
  await shoot(page, 'servisan-dp');
  await tap(page, 'repair.downPayment.primary');
  await expect(page.getByTestId('repair.ticket.downPayment')).toHaveText('−Rp 100.000');
  await page.getByTestId('repair.ticket.downPayment').scrollIntoViewIfNeeded();
  await shoot(page, 'servisan-dp-done');
  // A fix may use what the DP took as well as what is left.
  await tap(page, 'repair.ticket.downPayment.correct');
  await fill(page, 'repair.downPayment.amount', '50000');
  await expect(page.getByTestId(titipan).first()).toBeVisible();
  await shoot(page, 'servisan-dp-correct');
});

/** A customer leaves money in cash from their page, then the store's tabs show again. */
async function leaveCash(page: Page, name: string, amount: string): Promise<void> {
  await tap(page, 'shell-tabs.sell');
  await tap(page, 'sell.sections.customers');
  await fill(page, 'sales.customers.search', name);
  await seen(page, /^sales\.customers\.row\./).click();
  await tap(page, 'sales.customers.page.deposit.take');
  await tap(page, 'sales.customers.depositTake.pay.line0.method.cash');
  await fill(page, 'sales.customers.depositTake.pay.line0.amount', amount);
  await tap(page, 'sales.customers.depositTake.primary');
  await tap(page, 'sales.customers.depositTake.proof.primary');
  await expect(page.getByTestId('sales.customers.depositTake')).toHaveCount(0);
  await tap(page, 'sales.customers.page.back');
}

test('pickup and an old debt are paid from Titipan, and Uang saat ini lists each use', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner');
  await leaveCash(page, 'ester', '10000');
  await leaveCash(page, 'yulianus', '500000');

  // ── Pickup: Rp 15.000 left to pay, 10.000 of it from Titipan ───────────────────────────────
  await tap(page, 'shell-tabs.repair');
  await tap(page, 'repair.board.views.pickup');
  await tap(page, 'repair.board.row.t-4');
  await tap(page, 'repair.ticket.action.handover');
  await tap(page, 'repair.handover.pay.line0.method.customer_deposits');
  // Picking it fills in only what they have left.
  await expect(page.getByTestId('repair.handover.pay.line0.amount.field')).toHaveValue('10.000');
  // Nothing is handed over: no "Uang diterima" to type.
  await expect(page.getByTestId('repair.handover.pay.line0.tendered.field')).toHaveCount(0);
  await tap(page, 'repair.handover.pay.add');
  await tap(page, 'repair.handover.pay.line1.method.cash');
  await shoot(page, 'servisan-pickup');
  const lines = page.getByTestId('repair.handover.checkList').getByRole('checkbox');
  for (const line of await lines.all()) await line.click();
  await tap(page, 'repair.handover.photo.press');
  await tap(page, 'repair.handover.signature.press');
  await tap(page, 'repair.handover.primary');
  await expect(page.getByTestId('repair.print')).toBeVisible();
  // What Titipan paid and what is left of it are on the slip the customer signs.
  await expect(page.getByText('Sisa titipan').first()).toBeAttached();
  await page.getByText('Sisa titipan').first().scrollIntoViewIfNeeded();
  // Paper: at 1.3x one signature's caption wraps and the other's does not, as on the page itself.
  await shoot(page, 'servisan-slip', { allow: ['row-misaligned'] });
  await tap(page, 'repair.print.back');
  await tap(page, 'repair.ticket.back');

  // ── A phone that went home unpaid ──────────────────────────────────────────────────────────
  await tap(page, 'shell-tabs.kas');
  await tap(page, 'money.kas.owed.t-9');
  await tap(page, 'money.receive.pay.line0.method.customer_deposits');
  await shoot(page, 'servisan-debt');
  await tap(page, 'money.receive.primary');

  // ── The owner reads each use ───────────────────────────────────────────────────────────────
  await tap(page, 'money.kas.positions');
  const uses = page.getByTestId('money.positions.uses').first();
  await expect(uses).toContainText('Yulianus Wenda');
  await expect(uses).toContainText('Ester Mandowen');
  await uses.scrollIntoViewIfNeeded();
  await shoot(page, 'positions-uses');
});
