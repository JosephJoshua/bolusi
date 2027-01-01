// "Beli + pasang sparepart" on the PC over the demo, as Otto's owner sets it up and the counter uses
// it: the type is added to the list, the technician's percentage of the fee is set, and a servisan
// is priced with a sparepart picked from Barang. Each screen is checked against the layout rules.
// Screenshots go to e2e/artifacts/install-job/.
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

import { navButton, openPlace, toBoard } from './sidebar.js';
import { shoot } from './shoot.js';

const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'install-job');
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

/** The demo as its owner. */
async function launch(width: number, height: number): Promise<void> {
  const env = { ...process.env, BOLUSI_DESKTOP_DEMO: '1', BOLUSI_DESKTOP_DATA_DIR: DATA_DIR };
  app = await electron.launch(
    INSTALLED === undefined
      ? { args: ['--no-sandbox', `${import.meta.dirname}/..`], env }
      : { executablePath: INSTALLED, args: ['--no-sandbox'], env },
  );
  page = await app.firstWindow();
  page.on('dialog', (dialog) => void dialog.dismiss().catch(() => undefined));
  await page.setViewportSize({ width, height });
  await toBoard(page);
  await page.getByTestId('desktop.person').click();
  await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
  await expect(page.getByTestId('desktop.person')).toContainText('Andi');
}

for (const [width, height] of [
  [1024, 640],
  [1366, 768],
] as const) {
  test(`a sparepart is sold and fitted at ${String(width)}×${String(height)}`, async () => {
    await launch(width, height);
    const size = `${String(width)}x${String(height)}`;
    const byId = (id: string) => page.getByTestId(id);
    const field = (name: string) => byId(`repair.desk.intake.${name}`);

    await byId('nav.settings').click();
    await page.getByRole('button', { name: 'Jenis servisan', exact: true }).first().click();
    const list = 'repair.desk.options.repairTypes';
    await byId(`${list}.addInstall`).scrollIntoViewIfNeeded();
    await check(`${size}-options-add`);
    await byId(`${list}.addInstall`).click();
    await expect(byId(`${list}.addInstall`)).toHaveCount(0);
    await byId(`${list}.row.partInstall`).scrollIntoViewIfNeeded();
    await check(`${size}-options-added`);
    await byId(`${list}.save`).click();
    await expect(byId(`${list}.save`)).toBeDisabled();

    await byId('nav.repair').click();
    await page.keyboard.press('F2');
    await field('name').fill('Ester Mandacan');
    await field('brand').fill('Samsung');
    await field('model').fill('Galaxy A14');
    await field('complaint').fill('Minta pasang LCD');
    const types = field('repairTypes');
    await types.getByText('Ganti layar', { exact: true }).click();
    // It stands alone: picking it takes the other repair out.
    await types.getByText('Beli + pasang sparepart', { exact: true }).click();
    await types.scrollIntoViewIfNeeded();
    await check(`${size}-type`);
    await field('pickPart').scrollIntoViewIfNeeded();
    await check(`${size}-price-empty`);
    await field('pickPart').click();
    await expect(field('pickPart.dialog')).toBeVisible();
    await expect(field('pickPart.dialog').getByText('LCD Samsung Galaxy A14 KW')).toBeVisible();
    await check(`${size}-pick-part`);
    await field('pickPart.dialog').getByText('LCD Samsung Galaxy A14 KW').click();
    await expect(field('pickPart.dialog')).toHaveCount(0);
    await expect(field('line.0.name')).toContainText('LCD Samsung Galaxy A14 KW');
    await expect(field('line.0.amount')).not.toHaveValue('');
    await field('lines').scrollIntoViewIfNeeded();
    await check(`${size}-price-picked`);
    await field('save').click();
    await expect(byId('repair.desk.intake')).toContainText('Isi ongkos pasang.');
    await field('line.1.amount').fill('50000');
    await field('line.0.amount').fill('100000');
    await field('line.1.amount').focus();
    await expect(field('lines')).toContainText('Di bawah harga Jual');
    await field('lines').scrollIntoViewIfNeeded();
    await check(`${size}-price-below`);
  });
}

test('an owner sets the percentage of the installation fee', async () => {
  await launch(1024, 640);
  await openPlace(page, 'Tim');
  await navButton(page, 'Gaji').first().click();
  await page.getByTestId('pay.desk.more').click();
  await page.getByRole('menuitem', { name: 'Atur komisi toko' }).click();
  const form = page.getByTestId('pay.desk.storeCommission');
  await page.getByTestId('pay.desk.storeCommission.installOn').click();
  await page.getByTestId('pay.desk.storeCommission.installPercent').fill('50');
  await check('commission-on');
  await page.getByTestId('pay.desk.storeCommission.submit').click();
  await expect(form).toHaveCount(0);
  await check('commission-page');
});
