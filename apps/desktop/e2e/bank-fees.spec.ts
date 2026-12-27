// "Biaya bank" on the PC: an owner sets what the bank keeps of a QRIS and of a card machine in Metode
// pembayaran, once. Checked against the layout rules at the counter sizes. Screenshots go to
// e2e/artifacts/bank-fees/.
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
import { shoot } from './shoot.js';
import { navButton, toBoard } from './sidebar.js';

const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'bank-fees');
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
  test(`the fee of a QRIS and a card machine at ${String(width)}×${String(height)}`, async () => {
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
    // An owner lands on Beranda.
    await expect(page.getByTestId('desktop.person')).toContainText('Andi');

    await navButton(page, 'Pengaturan').first().click();
    await page.getByRole('button', { name: 'Metode pembayaran' }).click();
    const list = page.getByTestId('money.desk.methods.list');
    await expect(list).toContainText('Biaya bank 0,7%');
    await check(`methods-${size}`);
    await list.getByText('QRIS BCA').click();
    const fee = page.getByTestId('money.desk.methodForm.fee');
    await fee.scrollIntoViewIfNeeded();
    await check(`qris-as-saved-${size}`);
    await fee.getByText('Isi sendiri').click();
    await page.getByTestId('money.desk.methodForm.fee.percent').fill('0,65');
    await fee.getByText('Berlaku sejak').scrollIntoViewIfNeeded();
    await check(`qris-own-${size}`);
    // Xendit is only offered: its key is asked for once someone wants it.
    await page.getByTestId('money.desk.methodForm.qris.offer').scrollIntoViewIfNeeded();
    await check(`qris-own-end-${size}`);
    await page.getByTestId('money.desk.methodForm.qris.offer').click();
    await page.getByTestId('money.desk.methodForm.qris.key').scrollIntoViewIfNeeded();
    await check(`qris-xendit-key-${size}`);
    await fee.getByText('Usaha mikro').click();
    await page.getByTestId('money.desk.methodForm.submit').click();
    await expect(list).toContainText('Biaya bank 0,3%');
    await list.getByText('EDC Mandiri').click();
    await page.getByTestId('money.desk.methodForm.fee.percent').fill('1,5');
    await fee.scrollIntoViewIfNeeded();
    await check(`edc-typed-${size}`);
    await page.getByTestId('money.desk.methodForm.submit').click();
    // A transfer keeps the bank account customers pay into, all three parts or none.
    await list.getByText('Transfer BRI').click();
    const bank = 'money.desk.methodForm.bank';
    await page.getByTestId(`${bank}.holder`).fill('');
    await page.getByTestId('money.desk.methodForm.submit').click();
    await expect(page.getByText('Isi nama pemilik rekening.')).toBeVisible();
    await page.getByTestId(bank).scrollIntoViewIfNeeded();
    await check(`transfer-bank-${size}`);
    await page.getByTestId(`${bank}.holder`).fill('Bolusi Cell Sorong');
    await page.getByTestId('money.desk.methodForm.submit').click();
    await expect(list).toContainText('a.n. Bolusi Cell Sorong');
    await check(`transfer-saved-${size}`);
    await expect(list).toContainText('Biaya bank 1,5%');
    await check(`methods-saved-${size}`);
  });
}
