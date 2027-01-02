// A part that keeps coming back faulty on the PC: its row in Perlu dicek, the report it opens, and
// what an order says of it and its supplier. Each step is checked against the layout rules at the
// counter sizes. Screenshots go to e2e/artifacts/often-faulty/.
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

import { openAttentionKind } from './attention-kind.js';
import { navButton, openPlace, toBoard } from './sidebar.js';
import { shoot } from './shoot.js';

const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'often-faulty');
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
  test(`what keeps coming back faulty is said at ${String(width)}×${String(height)}`, async () => {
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

    await page.getByTestId('nav.attention').click();
    await openAttentionKind(page, /Sering rusak/);
    await check(`attention-${size}`);
    await page.locator('[data-testid^="repair.desk.attention.oftenFaultys.row."]').click();
    await expect(page.getByTestId('repair.desk.attention.flagged')).toContainText(
      '5 dari 18 pcs rusak dalam 90 hari',
    );
    await check(`attention-open-${size}`);
    await page.getByTestId('repair.desk.attention.flagged.openReport').click();
    await expect(page.getByRole('tab', { name: 'Klaim garansi', selected: true })).toBeVisible();
    await expect(page.getByTestId('desktop.reports.table.returnReasons')).toBeVisible();
    // The table that counts the part stands first.
    await expect(
      page.locator('[data-testid^="desktop.reports.table.return"]').first(),
    ).toHaveAttribute('data-testid', 'desktop.reports.table.returnParts');
    await check(`report-${size}`);

    await openPlace(page, 'Barang');
    await navButton(page, 'Belanja').first().click();
    await page.keyboard.press('F2');
    const form = page.getByTestId('purchasing.desk.form');
    await form.getByTestId('purchasing.desk.form.supplier.open').click();
    await page.getByTestId('purchasing.desk.form.supplier.sup-3').click();
    await expect(form.getByTestId('purchasing.desk.form.supplier.faulty')).toContainText(
      'Sparepartnya sering rusak: 7 dari 31 dalam 90 hari',
    );
    await form.getByTestId('purchasing.desk.form.part.search').fill('A14 KW');
    await form
      .locator('[data-testid^="purchasing.desk.form.part.choice."]', { hasText: 'KW' })
      .first()
      .click();
    const note = form.locator(
      '[data-testid^="purchasing.desk.form.line."][data-testid$=".faulty"]',
    );
    await expect(note).toContainText('Sering rusak: 5 dari 18 dalam 90 hari');
    await note.scrollIntoViewIfNeeded();
    await check(`order-${size}`);
    await form.getByTestId('purchasing.desk.form.submit').click();
    await expect(form).toHaveCount(0);
  });
}
