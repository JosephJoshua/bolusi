// Penawaran on the PC: Jual keeps a Reseller's cart as a quote instead of selling it; Pesanan lists
// it and opens it beside the table, turns it into a sale at the quoted prices, and withdraws
// another with a reason. Each step is checked against the layout rules at the counter sizes.
// Screenshots go to e2e/artifacts/quotes/.
import { mkdtempSync, readFileSync } from 'node:fs';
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
import { shoot } from './shoot.js';
import { navButton, toBoard } from './sidebar.js';

const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'quotes');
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
  test(`a Reseller's cart is kept as a quote and sold from Pesanan at ${String(width)}×${String(height)}`, async () => {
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
    const nav = (name: string) => navButton(page, name).first().click();

    const fillQuote = async (): Promise<void> => {
      await nav('Jual');
      await page.getByTestId('sales.desk.sell.table').waitFor();
      const rows = page.getByTestId('sales.desk.sell.table').getByRole('row');
      await rows.nth(1).click();
      await rows.nth(1).click();
      await rows.nth(2).click();
      await page.getByTestId('sales.desk.sell.cart.customer').click();
      await page
        .getByTestId('sales.desk.sell.customers')
        .getByText('Reseller', { exact: true })
        .first()
        .click();
      await page.getByTestId('sales.desk.sell.cart.quoteOpen').click();
      await page
        .getByTestId('sales.desk.sell.cart.quoteSave.note')
        .fill('Ongkir ke Aimas dihitung terpisah.');
    };

    await fillQuote();
    await check(`save-${size}`);
    await page.getByTestId('sales.desk.sell.cart.quoteSave.primary').click();
    await expect(page.getByTestId('sales.desk.sell.cart.quoteSaved')).toContainText(
      'Penawaran disimpan',
    );
    // Its PDF lands in Unduhan, to attach in WhatsApp.
    const downloads = mkdtempSync(path.join(tmpdir(), 'bolusi-downloads-'));
    await app.evaluate(({ app: electronApp, session }, folder) => {
      electronApp.setPath('downloads', folder);
      session.defaultSession.once('will-download', (_event, item) => {
        item.once('done', () => {
          (globalThis as { savedPdf?: string }).savedPdf = item.getSavePath();
        });
      });
    }, downloads);
    await page.getByTestId('sales.desk.sell.cart.pdf').click();
    await expect(page.getByText('PDF disimpan di folder Unduhan.')).toBeVisible();
    const saved = (): Promise<string> =>
      app.evaluate(() => (globalThis as { savedPdf?: string }).savedPdf ?? '');
    await expect.poll(saved).toMatch(/Penawaran .*\.pdf$/);
    expect(
      readFileSync(await saved())
        .subarray(0, 5)
        .toString(),
    ).toBe('%PDF-');
    await check(`saved-${size}`);
    await page.getByTestId('sales.desk.sell.cart.new').click();

    await page.getByTestId('nav.quotes').first().click();
    const table = page.getByTestId('sales.desk.quotes.table');
    // The quote just written, and the demo reseller's order from their link.
    await expect(table.getByRole('row')).toHaveCount(3);
    await check(`list-${size}`);
    await table.getByRole('row').nth(1).click();
    await expect(page.getByTestId('sales.desk.quotes.quote.facts')).toBeVisible();
    await check(`detail-${size}`);
    await page.getByTestId('sales.desk.quotes.quote.sell').click();
    await expect(page.getByTestId('sales.desk.sell.cart.quote')).toContainText('Harga penawaran');
    await check(`from-quote-${size}`);
    await page.getByTestId('sales.desk.sell.cart.pay').getByText('Tunai', { exact: true }).click();
    await page.getByTestId('sales.desk.sell.cart.save').click();
    await expect(page.getByTestId('sales.desk.sell.cart.done')).toBeVisible();
    await page.getByTestId('sales.desk.sell.cart.new').click();

    // Another quote, with a DP: its sale starts paid with it.
    await fillQuote();
    await page.getByTestId('sales.desk.sell.cart.quoteSave.primary').click();
    await page.getByTestId('sales.desk.sell.cart.new').click();
    await page.getByTestId('nav.quotes').first().click();
    await table.getByRole('row').nth(1).click();
    await page.getByTestId('sales.desk.quotes.quote.more').click();
    await page.getByTestId('sales.desk.quotes.quote.downPaymentOpen').click();
    await page.getByTestId('sales.desk.deposit.pay').getByText('Tunai', { exact: true }).click();
    await page.getByTestId('sales.desk.deposit.pay').getByRole('textbox').first().fill('50000');
    await check(`dp-${size}`);
    await page
      .getByTestId('sales.desk.deposit')
      .getByRole('button', { name: /^Terima/ })
      .click();
    await expect(page.getByTestId('sales.desk.proof')).toContainText('50.000');
    await check(`dp-proof-${size}`);
    await page.getByTestId('sales.desk.proof.done').click();
    await expect(page.getByTestId('sales.desk.quotes.quote.downPaid')).toContainText('50.000');
    await check(`dp-detail-${size}`);
    await page.getByTestId('sales.desk.quotes.quote.close').click();
    await expect(table.getByRole('row').nth(1)).toContainText('DP');
    await check(`dp-list-${size}`);
    await table.getByRole('row').nth(1).click();
    await page.getByTestId('sales.desk.quotes.quote.sell').click();
    await expect(page.getByTestId('sales.desk.sell.cart.pay')).toContainText('Titipan');
    await expect(page.getByTestId('sales.desk.sell.cart.hint')).toContainText('970.000');
    await check(`dp-sale-${size}`);
    await page.getByTestId('nav.quotes').first().click();
    await table.getByRole('row').nth(1).click();

    // Withdrawn from its pane with a reason: the DP stays the customer's Titipan.
    await page.getByTestId('sales.desk.quotes.quote.more').click();
    await page.getByRole('menuitem', { name: 'Batalkan penawaran' }).click();
    await page
      .getByTestId('sales.desk.quotes.quote.cancel.reason')
      .fill('Pelanggan tidak jadi pesan');
    await expect(page.getByTestId('sales.desk.quotes.quote.cancel')).toContainText('titipan');
    await check(`cancel-${size}`);
    await page.getByTestId('sales.desk.quotes.quote.cancel.primary').click();
    await page.getByTestId('sales.desk.quotes.filter').getByText('Semua', { exact: true }).click();
    await check(`list-all-${size}`);
  });
}
