// Titip jual on the PC: the mark and the filter in Barang, an item's supplier and harga setor, the
// supplier's page with what is here and what is owed, goods counted in and handed back, the
// statement, and the mark at the counter. Each step is checked against the layout rules at the
// counter sizes. Screenshots go to e2e/artifacts/titip-jual/.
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

import { expectCleanLayout } from '@bolusi/test-support/layout-audit';
import { desktopType, themeVariables } from '@bolusi/ui-web/theme';

import { openPlace } from './sidebar.js';
import { shoot } from './shoot.js';

const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'titip-jual');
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
  await page.waitForTimeout(250);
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
  test(`Titip jual from Barang to the supplier's page at ${String(width)}×${String(height)}`, async () => {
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
    await page.getByTestId('repair.desk.board').waitFor();
    await page.evaluate(() => window.localStorage.clear());
    await page.reload();
    await page.getByTestId('repair.desk.board').waitFor();
    const size = `${String(width)}x${String(height)}`;
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
    await page.getByTestId('nav.beranda').click();
    await expect(page.getByTestId('desktop.beranda.card.payments')).toBeVisible();

    // Barang: the mark beside the name, and the filter that keeps only Titip jual.
    await page.getByTestId('nav.parts').first().click();
    await page.getByTestId('inventory.desk.filter.owner').click();
    await page.getByTestId('inventory.desk.filter.owner.list').getByText('Titip jual').click();
    await page.keyboard.press('Escape');
    const table = page.getByTestId('inventory.desk.parts');
    await expect(table.getByRole('row', { name: /Kabel data Vivan/ })).toBeVisible();
    await expect(table.getByRole('row', { name: /^LCD / })).toHaveCount(0);
    await expect(
      page.getByTestId('inventory.desk.table.consigned.item-demo-titip-kabel'),
    ).toBeVisible();
    await check(`list-filter-${size}`);

    // The item: whose it is and the harga setor; while pieces are here only the price changes.
    await table
      .getByRole('row', { name: /Kabel data Vivan/ })
      .first()
      .click();
    await expect(page.getByTestId('inventory.desk.part.consignment')).toContainText(
      'Cahaya Cell Sorong',
    );
    await check(`item-${size}`);
    await page.getByTestId('inventory.desk.part.consignment.edit').click();
    await expect(page.getByTestId('inventory.desk.consignment.held')).toBeVisible();
    await expect(page.getByTestId('inventory.desk.consignment.supplierFact')).toContainText(
      'Cahaya Cell Sorong',
    );
    await expect(page.getByTestId('inventory.desk.consignment.payout')).toBeInViewport();
    // A supplier's goods have no buying unit.
    await expect(page.getByTestId('inventory.desk.part.pack')).toHaveCount(0);
    await check(`item-form-held-${size}`);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('inventory.desk.consignment')).toHaveCount(0);

    // An item nobody holds can become a supplier's Titip jual.
    await page.getByTestId('inventory.desk.filter.owner').click();
    await page.getByTestId('inventory.desk.filter.owner.list').getByText('Semua').click();
    await page.keyboard.press('Escape');
    await page.getByTestId('inventory.desk.search').fill('IC power');
    await table
      .getByRole('row', { name: /IC power Redmi Note 12/ })
      .first()
      .click();
    await expect(page.getByTestId('inventory.desk.part.consignment')).toContainText(
      'Barang milik toko',
    );
    await page.getByTestId('inventory.desk.part.consignment.edit').click();
    await expect(page.getByTestId('inventory.desk.consignment')).toBeVisible();
    // The supplier is found by name, and the harga setor stays in sight under it.
    await page.getByTestId('inventory.desk.consignment.supplier.search').fill('abadi');
    await expect(page.getByTestId('inventory.desk.consignment.payout')).toBeInViewport();
    await check(`item-form-${size}`);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('inventory.desk.consignment')).toHaveCount(0);

    // The supplier's page: what is here, what sold, what is owed, and the three actions.
    await openPlace(page, 'Barang');
    await page
      .getByRole('navigation')
      .getByRole('button', { name: 'Belanja', exact: true })
      .first()
      .click();
    // A list's date filter: a span picked on one month, first day then last.
    const dates = page.locator('[data-testid$=".filter.on"]').first();
    await dates.click();
    const span = page.locator('[data-testid$=".filter.on.month"]').first();
    await span.locator('[data-testid$=".month.day.3"]').click();
    await span.locator('[data-testid$=".month.day.9"]').click();
    await expect(page.locator('[data-testid$=".filter.on.from"]').first()).not.toHaveText('–');
    await expect(page.locator('[data-testid$=".filter.on.to"]').first()).not.toHaveText('–');
    await check(`date-filter-${size}`);
    await page.keyboard.press('Escape');
    await page.locator('[data-testid$=".filter.on.clear"]').first().click();
    await page.getByTestId('purchasing.desk.views.suppliers').click();
    await page.getByTestId('purchasing.desk.suppliers.row.sup-4').click();
    const block = page.getByTestId('purchasing.desk.supplier.consignment');
    await expect(block).toBeVisible();
    await expect(page.getByTestId('purchasing.desk.supplier.consignment.owed')).toContainText('Rp');
    await check(`supplier-${size}`);

    await page.getByTestId('purchasing.desk.supplier.consignment.receive').click();
    const receive = page.getByTestId('purchasing.desk.consignment.in');
    await expect(receive).toBeVisible();
    await receive.locator('input').first().fill('6');
    await check(`receive-${size}`);
    await receive.getByRole('button', { name: 'Terima 6 barang' }).click();
    await expect(receive).toHaveCount(0);

    await page.getByTestId('purchasing.desk.supplier.consignment.takeBack').click();
    const back = page.getByTestId('purchasing.desk.consignment.out');
    await expect(back).toBeVisible();
    await back.locator('input').first().fill('2');
    await check(`take-back-${size}`);
    await back.getByRole('button', { name: /^Catat 2 barang/ }).click();
    await expect(back).toHaveCount(0);
    await check(`supplier-after-${size}`);

    await page.getByTestId('purchasing.desk.supplier.consignment.report').click();
    await expect(page.getByTestId('purchasing.desk.consignment.report.message')).toContainText(
      'laporan titip jual',
    );
    await expect(page.getByTestId('purchasing.desk.consignment.report.message')).not.toContainText(
      '1970',
    );
    // The toast of the step before is gone: it never covers the dialog.
    await expect(page.getByText('Barang yang diambil kembali sudah dicatat.')).toHaveCount(0);
    await expect(page.getByTestId('purchasing.desk.consignment.report.back')).toHaveText('Kembali');
    await check(`statement-${size}`);
    // Another start: picked on the month, never typed.
    await page.getByTestId('purchasing.desk.consignment.report.start.other').click();
    await expect(page.getByTestId('purchasing.desk.consignment.report.send')).toBeDisabled();
    await page.getByTestId('purchasing.desk.consignment.report.date').click();
    const month = page.getByTestId('purchasing.desk.consignment.report.date.month');
    await expect(month).toBeVisible();
    await check(`statement-date-${size}`);
    // The first of this month is never after today.
    await month.getByTestId('purchasing.desk.consignment.report.date.month.day.1').click();
    await expect(month).toHaveCount(0);
    await expect(page.getByTestId('purchasing.desk.consignment.report.message')).toContainText(
      /Periode 01\/\d{2}\/\d{4} sampai/,
    );
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('purchasing.desk.consignment.report')).toHaveCount(0);
    await page.keyboard.press('Escape');

    // The counter: the mark in the search results.
    await page
      .getByRole('navigation')
      .getByRole('button', { name: 'Jual', exact: true })
      .first()
      .click();
    await page.getByTestId('sales.desk.sell.table').waitFor();
    await page.getByTestId('sales.desk.sell.search').fill('kabel data');
    await expect(page.getByTestId('sales.desk.sell.table')).toContainText('Titip jual');
    await check(`pos-search-${size}`);
  });
}
