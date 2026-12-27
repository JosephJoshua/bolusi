// A mistyped servisan price put right on the PC: by an owner on its own line, and asked of an owner by
// the counter, who also raises one the customer agreed to. Each step is checked against the layout
// rules at the counter sizes. Screenshots go to e2e/artifacts/price-correction/.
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

import { toBoard } from './sidebar.js';
import { shoot } from './shoot.js';

const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'price-correction');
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
  test(`a mistyped price put right at ${String(width)}×${String(height)}`, async () => {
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
    const lcd = 'line-LCD A14 original-650000';
    const labour = 'line-Pasang LCD-100000';
    const dialog = page.getByTestId('repair.desk.price.correct');
    const amount = page.getByTestId('repair.desk.price.correct.amount');
    const reason = page.getByTestId('repair.desk.price.correct.reason');
    const submit = page.getByTestId('repair.desk.price.correct.submit');
    const openTicket = async (): Promise<void> => {
      await page.getByTestId('nav.repair').click();
      await page.getByTestId('repair.desk.board.search').fill('K7Q-0012');
      await page.getByText('Yohanis Wenda').first().click();
    };
    const openCorrection = async (line: string): Promise<void> => {
      await page.getByTestId('repair.desk.ticket.action.changePrice').click();
      await page.getByTestId('repair.desk.price.change.correct').click();
      await page.getByTestId(`repair.desk.price.pick.${line}`).click();
    };

    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
    await openTicket();
    await page.getByTestId('repair.desk.ticket.action.changePrice').click();
    await check(`change-${size}`);
    await page.getByTestId('repair.desk.price.change.correct').click();
    await check(`pick-${size}`);
    await page.getByTestId(`repair.desk.price.pick.${lcd}`).click();
    await expect(submit).toBeDisabled();
    await check(`empty-${size}`);
    await amount.fill('65000');
    await reason.fill('Kelebihan satu nol');
    await expect(page.getByTestId('repair.desk.price.correct.newTotal')).toHaveText(
      'Total Rp\u00A0750.000 →\u00A0Rp\u00A0165.000',
    );
    await check(`lower-${size}`);
    await submit.click();
    await expect(dialog).toBeHidden();
    await expect(page.getByTestId(`repair.desk.ticket.line.${lcd}`)).toContainText(
      'Sebelumnya Rp\u00A0650.000',
    );
    await page.getByTestId(`repair.desk.ticket.line.${lcd}`).scrollIntoViewIfNeeded();
    await check(`corrected-${size}`);
    await page.getByText('Rp\u00A0650.000 → Rp\u00A065.000').first().scrollIntoViewIfNeeded();
    await check(`history-${size}`);

    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Siti Rahayu' }).click();
    await openTicket();
    await openCorrection(labour);
    await amount.fill('10000');
    await reason.fill('Salah ketik');
    await check(`ask-${size}`);
    await submit.click();
    await expect(dialog).toBeHidden();
    const asked = page
      .locator('li')
      .filter({ hasText: 'Pasang LCD · Rp\u00A0100.000 → Rp\u00A010.000' })
      .first();
    await asked.scrollIntoViewIfNeeded();
    await check(`asked-${size}`);
    await asked.getByRole('button').click();
    await expect(page.getByRole('dialog')).toContainText('Pasang LCD');
    await check(`request-${size}`);
    await page.keyboard.press('Escape');
    await openCorrection(labour);
    await amount.fill('20000');
    await expect(submit).toBeDisabled();
    await check(`waiting-${size}`);
    await amount.fill('150000');
    await reason.fill('Salah ketik');
    await expect(submit).toHaveText('Pelanggan setuju');
    await check(`raise-${size}`);
    await submit.click();
    await expect(page.getByTestId(`repair.desk.ticket.line.${labour}`)).toContainText(
      'Rp\u00A0150.000',
    );
  });
}
