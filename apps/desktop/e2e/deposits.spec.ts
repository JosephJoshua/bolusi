// "Titipan uang" on the PC: a customer leaves money from their pane in Pelanggan, buys from it in
// Jual ("Titipan" beside cash), and an owner hands back what is left. Each step is checked against
// the layout rules at the counter sizes. Screenshots go to e2e/artifacts/deposits/.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';

import { expectCleanLayout, settleAnimations } from '@bolusi/test-support/layout-audit';
import { desktopType, themeVariables } from '@bolusi/ui-web/theme';

import { navButton, openPlace, toBoard } from './sidebar.js';
import { shoot } from './shoot.js';
import { openReport } from './report-tab.js';

const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'deposits');
const LADDER = Object.values(desktopType).map((style) => style.size);
const INSTALLED = process.env['BOLUSI_E2E_EXECUTABLE'];

let app: ElectronApplication;
let page: Page;

test.afterEach(async () => {
  await app
    .evaluate(({ app: electronApp }) => setImmediate(() => electronApp.exit(0)))
    .catch(() => undefined);
  await app.close().catch(() => undefined);
});

async function check(name: string): Promise<void> {
  await page.evaluate(settleAnimations, 2000);
  await shoot(page, { path: path.join(ARTIFACTS, `${name}.png`) });
  await expectCleanLayout(
    page,
    {
      ladder: LADDER,
      fontScale: 1,
      minTarget: 24,
      primaryFill: themeVariables()['--b-primary'] ?? '',
      skip: [],
    },
    name,
  );
}

for (const [width, height] of [
  [1024, 520],
  [1366, 768],
] as const) {
  test(`a deposit is taken, spent at Jual and handed back at ${String(width)}×${String(height)}`, async () => {
    const env = { ...process.env, BOLUSI_DESKTOP_DEMO: '1', BOLUSI_DESKTOP_DATA_DIR: DATA_DIR };
    const args = ['--no-sandbox'];
    app = await electron.launch(
      INSTALLED === undefined
        ? { args: [...args, `${import.meta.dirname}/..`], env }
        : { executablePath: INSTALLED, args, env },
    );
    page = await app.firstWindow();
    page.on('dialog', (dialog) => void dialog.dismiss().catch(() => undefined));
    await page.setViewportSize({ width, height });
    await toBoard(page);
    await page.evaluate(() => window.localStorage.clear());
    await page.reload();
    await toBoard(page);
    const size = `${String(width)}x${String(height)}`;
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
    // An owner opens on Perlu dicek, Beranda's first section; the cards are under Ringkasan.
    await page.getByTestId('nav.beranda').click();
    await expect(page.getByTestId('desktop.beranda.card.payments')).toBeVisible();

    // ── Left with the store, from the customer's pane ──────────────────────────────────────────
    await openPlace(page, 'Jual');
    await page.getByTestId('nav.customers').click();
    await page.getByTestId('sales.desk.customers.search').fill('yohanis');
    await page.getByTestId('sales.desk.customers.table').getByRole('row').nth(1).click();
    const fact = page.getByTestId('sales.desk.customers.pane.deposit');
    await expect(fact).toBeVisible();
    // The list carries each deposit in its own column, and narrows to those who left one.
    await page.getByTestId('sales.desk.customers.search').fill('');
    await page.getByTestId('sales.desk.customers.shown').getByText('Ada titipan').click();
    const listed = page.getByTestId('sales.desk.customers.table').getByRole('row');
    await expect(listed).toHaveCount(2);
    await expect(listed.nth(1)).toContainText('Rp\u00a0150.000');
    await check(`list-deposits-${size}`);
    await page.getByTestId('sales.desk.customers.shown').getByText('Semua').click();
    await page.getByTestId('sales.desk.customers.search').fill('yohanis');
    await listed.nth(1).click();
    await check(`pane-${size}`);
    await page.getByTestId('sales.desk.customers.pane.deposit.take').click();
    await page.getByTestId('sales.desk.deposit.pay.line0.methods.cash').click();
    // Nothing is due, so after Tunai the cursor waits in the amount, not in the money handed over.
    await expect(page.getByTestId('sales.desk.deposit.pay.line0.amount')).toBeFocused();
    await page.keyboard.type('200000');
    await check(`take-${size}`);
    await page.getByRole('button', { name: 'Simpan titipan Rp 200.000' }).click();
    await expect(page.getByTestId('sales.desk.proof.left')).toContainText('350.000');
    await check(`take-proof-${size}`);
    await page.getByTestId('sales.desk.proof.done').click();
    await expect(page.getByTestId('sales.desk.deposit')).toHaveCount(0);
    await expect(fact).toContainText('350.000');
    await check(`pane-left-${size}`);

    // ── Uang saat ini names the customers' money inside the drawers ───────────────────────────────
    await navButton(page, 'Kas').first().click();
    await page.getByTestId('money.desk.kas.tabs.positions').click();
    await expect(page.getByTestId('money.desk.positions.deposits.total')).toHaveText(
      'Rp\u00a0350.000',
    );
    await check(`positions-${size}`);
    await openPlace(page, 'Jual');
    await page.getByTestId('nav.customers').click();
    await page.getByTestId('sales.desk.customers.search').fill('yohanis');
    await page.getByTestId('sales.desk.customers.table').getByRole('row').nth(1).click();

    // ── Spent at Jual ──────────────────────────────────────────────────────────────────────────
    await page.getByTestId('sales.desk.customers.pane.sell').click();
    // A Rp 350.000 charger: the deposit pays it whole.
    await page
      .locator('[data-testid^="sales.desk.sell.row."]:not([data-testid$=".add"])')
      .filter({ hasText: 'Charger Robot 10W' })
      .first()
      .locator('[data-testid$=".add"]')
      .click();
    await page.getByTestId('sales.desk.sell.cart.pay.line0.methods.customer_deposits').click();
    await expect(
      page.getByTestId('sales.desk.sell.cart.pay.line0.methods.customer_deposits'),
    ).toContainText('Titipan');
    await check(`checkout-${size}`);
    await page.getByTestId('sales.desk.sell.cart.save').click();
    await page.getByTestId('sales.desk.sell.cart.new').click();

    // ── Returned: the piece comes back and its money goes back onto the deposit ────────────────
    await navButton(page, 'Riwayat penjualan').first().click();
    await page.getByTestId('sales.desk.history.table').getByRole('row').nth(1).click();
    await page.getByTestId('sales.desk.history.sale.more').click();
    await page.getByRole('menuitem', { name: 'Retur barang' }).click();
    await page
      .locator(
        '[data-testid^="sales.desk.history.sale.return.line."][data-testid$=".qty.increase"]',
      )
      .first()
      .click();
    await page.getByTestId('sales.desk.history.sale.return.reason').fill('Salah pilih');
    await expect(page.getByTestId('sales.desk.history.sale.return.backBy')).toContainText(
      'Titipan pelanggan',
    );
    await check(`return-${size}`);
    await page.getByTestId('sales.desk.history.sale.return.primary').click();
    await expect(page.getByTestId('sales.desk.history.sale.return.confirm')).toContainText(
      'kembali ke titipan',
    );
    await check(`return-confirm-${size}`);
    await page.getByTestId('sales.desk.history.sale.return.confirm.confirm').click();
    await expect(page.getByTestId('sales.desk.history.sale.returns')).toContainText('Salah pilih');
    await check(`returned-${size}`);

    // ── Handed back ────────────────────────────────────────────────────────────────────────────
    await openPlace(page, 'Jual');
    await page.getByTestId('nav.customers').click();
    await page.getByTestId('sales.desk.customers.search').fill('yohanis');
    await page.getByTestId('sales.desk.customers.table').getByRole('row').nth(1).click();
    await page.getByTestId('sales.desk.customers.pane.deposit.back').click();
    const back = page.getByTestId('money.desk.refund');
    await expect(back).toBeVisible();
    await page.getByTestId('money.desk.refund.amount').fill('350000');
    await page.getByTestId('money.desk.refund.reason').fill('Diambil pelanggan');
    await check(`give-back-${size}`);
    await page.getByRole('button', { name: 'Kembalikan Rp 350.000' }).click();
    await expect(page.getByTestId('money.desk.refund.confirm')).toContainText('Yohanis Wenda');
    await check(`give-back-confirm-${size}`);
    await page.getByTestId('money.desk.refund.confirm.confirm').click();
    await expect(back).toHaveCount(0);
    await expect(page.getByTestId('sales.desk.proof')).toContainText('Titipan dikembalikan');
    await check(`back-proof-${size}`);
    await page.getByTestId('sales.desk.proof.done').click();
    await expect(page.getByTestId('sales.desk.customers.pane.deposit')).toContainText('Tidak ada');

    // ── Laporan › Neraca owes customers' deposits on a line of their own ──────────────────────
    await openPlace(page, 'Beranda');
    await page.getByTestId('nav.reports').click();
    await openReport(page, 'Harta & utang');
    await expect(page.getByTestId('desktop.reports.table.debts')).toContainText(
      'Titipan pelanggan',
    );
    await page.getByTestId('desktop.reports.table.debts').scrollIntoViewIfNeeded();
    await check(`neraca-${size}`);

    // ── A servisan paid from it: a debt from Kas, then the owner reads the use ─────────────────
    await openPlace(page, 'Jual');
    await page.getByTestId('nav.customers').click();
    await page.getByTestId('sales.desk.customers.search').fill('yulianus');
    await page.getByTestId('sales.desk.customers.table').getByRole('row').nth(1).click();
    await page.getByTestId('sales.desk.customers.pane.deposit.take').click();
    await page.getByTestId('sales.desk.deposit.pay.line0.methods.cash').click();
    await page.getByTestId('sales.desk.deposit.pay.line0.amount').fill('500000');
    await page.getByRole('button', { name: 'Simpan titipan Rp 500.000' }).click();
    await page.getByTestId('sales.desk.proof.done').click();
    await expect(page.getByTestId('sales.desk.deposit')).toHaveCount(0);
    await navButton(page, 'Kas').first().click();
    await page.getByTestId('money.desk.kas.tabs.today').click();
    await page.getByTestId('money.desk.kas.owed.t-9.receive').click();
    await page.getByTestId('money.desk.receive.pay.line0.methods.customer_deposits').click();
    // Nothing is handed over: no "Uang diterima" to type.
    await expect(page.getByTestId('money.desk.receive.pay.line0.tendered')).toHaveCount(0);
    await check(`servisan-debt-${size}`);
    await page.getByTestId('money.desk.receive.submit').click();
    await expect(page.getByTestId('money.desk.receive.submit')).toHaveCount(0);
    await page.getByTestId('money.desk.kas.tabs.positions').click();
    const uses = page.getByTestId('money.desk.positions.uses');
    await expect(uses).toContainText('Yulianus Wenda');
    await expect(uses).toContainText('450.000');
    await uses.scrollIntoViewIfNeeded();
    await check(`positions-uses-${size}`);
  });
}
