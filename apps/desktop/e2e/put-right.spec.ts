// Mistakes put right on the PC: a return to a supplier cancelled, a new item priced as it is added, and
// a part recounted by the only person who counts. Each step is checked against the layout rules at
// the counter sizes. Screenshots go to e2e/artifacts/put-right/.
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
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'put-right');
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
  test(`mistakes put right at ${String(width)}×${String(height)}`, async () => {
    test.setTimeout(120_000);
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

    // A return recorded by mistake is cancelled, and its parts are back.
    await openPlace(page, 'Barang');
    await navButton(page, 'Belanja').first().click();
    await page.getByRole('tab', { name: 'Retur' }).click();
    await page.getByTestId('purchasing.desk.newReturn').click();
    await page.getByTestId('purchasing.desk.returnForm.supplier.open').click();
    await page.getByRole('listbox').getByRole('button').first().click();
    await page.getByTestId('purchasing.desk.returnForm.part.search').fill('Backdoor');
    await page.locator('[data-testid^="purchasing.desk.returnForm.part.choice."]').first().click();
    await page.getByTestId('purchasing.desk.returnForm.reason').fill('Layar bergaris');
    await page.getByTestId('purchasing.desk.returnForm.submit').click();
    await check(`return-sent-${size}`);
    await page.getByTestId('purchasing.desk.return.more').click();
    await page.getByTestId('purchasing.desk.return.cancel').click();
    await expect(page.getByTestId('purchasing.desk.cancel')).toBeVisible();
    await check(`return-cancel-${size}`);
    await page.getByTestId('purchasing.desk.cancel.reason').fill('Salah pilih supplier');
    await page.getByTestId('purchasing.desk.cancel.submit').click();
    await expect(page.getByTestId('purchasing.desk.return')).toContainText('Dibatalkan');
    await check(`return-cancelled-${size}`);

    // A new item is asked its sell price.
    await page.getByTestId('nav.parts').first().click();
    await page.getByTestId('inventory.desk.add').click();
    await page.getByTestId('inventory.desk.form.name').fill('Lem T7000 50 ml');
    await page.getByTestId('inventory.desk.form.price').fill('15000');
    await check(`item-price-${size}`);
    await page.getByTestId('inventory.desk.form.submit').click();
    await expect(page.getByTestId('inventory.desk.form')).toHaveCount(0);

    // The only one who counts recounts their own part: the review and the approval say so.
    await navButton(page, 'Stok opname').first().click();
    const work = 'inventory.desk.opname.work';
    const box = page.locator('[data-count-item]').first();
    const itemId = (await box.getAttribute('data-count-item'))!;
    await box.fill('2');
    await box.press('Enter');
    await page.getByTestId(`${work}.tabs.review`).click();
    await page.getByTestId(`${work}.review.filter.all`).click();
    await page.getByTestId(`${work}.review.pick.${itemId}`).click();
    await page.getByTestId(`${work}.review.recount`).click();
    await check(`recount-ask-${size}`);
    await page.getByTestId('inventory.desk.opname.recount.submit').click();
    await page.getByTestId(`${work}.tabs.count`).click();
    const again = page.locator(`[data-count-item="${itemId}"]`).first();
    await again.scrollIntoViewIfNeeded();
    await expect(page.getByTestId(`${work}.sheet.line.${itemId}`)).toContainText(
      'minta karyawan lain',
    );
    await check(`recount-own-${size}`);
    await again.fill('1');
    await again.press('Enter');
    await page.getByTestId(`${work}.tabs.review`).click();
    await page.getByTestId(`${work}.review.filter.changed`).click();
    await expect(page.getByTestId(`${work}.review.sameCounter.${itemId}`)).toBeVisible();
    await check(`recount-review-${size}`);
  });
}
