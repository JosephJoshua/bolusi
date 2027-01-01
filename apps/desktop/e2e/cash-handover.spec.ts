// "Setor ke pemilik" on the PC: in Perlu dicek the owner says cash reached them, takes that back, says
// "Belum" (it stays there with the person's name), and makes one that never came a kasbon. Checked
// against the layout rules at the counter sizes. Screenshots go to e2e/artifacts/cash-handover/.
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
import { shoot } from './shoot.js';
import { toBoard } from './sidebar.js';

const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'cash-handover');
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
  test(`an owner answers cash handed to them at ${String(width)}×${String(height)}`, async () => {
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
    await openAttentionKind(page, /Setoran ke pemilik/);
    const row = page.getByRole('row').filter({ hasText: '320.000' });
    const pane = page.getByTestId('repair.desk.attention.handover.open');
    await row.click();
    await expect(pane).toContainText('Uang ini sudah Anda terima?');
    await check(`waiting-${size}`);
    await page.getByTestId('repair.desk.attention.handover.open.matched').click();
    await expect(page.getByText(/sudah diterima\./)).toBeVisible();
    await page.getByRole('button', { name: 'Batalkan' }).click();

    await openAttentionKind(page, /Setoran ke pemilik/);
    await row.click();
    await page.getByTestId('repair.desk.attention.handover.open.missing').click();
    await expect(page.getByText(/320\.000 belum diterima\./)).toBeVisible();
    await openAttentionKind(page, /Setoran belum diterima/);
    await row.click();
    await check(`missing-${size}`);
    await page.getByTestId('repair.desk.attention.handover.open.settle').click();
    const dialog = 'money.desk.checks.settleDialog';
    await expect(page.getByTestId(`${dialog}.effect`)).toContainText('berutang');
    await check(`settle-${size}`);
    await page.getByTestId(`${dialog}.reason`).fill('Uang tidak sampai');
    await page.getByTestId(`${dialog}.submit`).click();
    await check(`settle-confirm-${size}`);
    await page.getByTestId(`${dialog}.confirm.confirm`).click();
    await expect(page.getByTestId(`${dialog}.effect`)).toHaveCount(0);
    await expect(row).toHaveCount(0);
    await check(`settled-${size}`);
  });
}
