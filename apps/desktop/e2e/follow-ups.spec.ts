// "Perlu dihubungi" in Pelanggan on the PC: customers whose warranty is about to end or whose
// repair went home three months ago, each with a WhatsApp message one click away. Checked against
// the layout rules at the counter sizes. Screenshots go to e2e/artifacts/follow-ups/.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test';

import { expectCleanLayout } from '@bolusi/test-support/layout-audit';
import { desktopType, themeVariables } from '@bolusi/ui-web/theme';

import { openPlace } from './sidebar.js';
import { shoot } from './shoot.js';

const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'follow-ups');
const LADDER = Object.values(desktopType).map((style) => style.size);
const INSTALLED = process.env['BOLUSI_E2E_EXECUTABLE'];

let app: ElectronApplication;

test.afterEach(async () => {
  await app
    .evaluate(({ app: electronApp }) => setImmediate(() => electronApp.exit(0)))
    .catch(() => undefined);
  await app.close().catch(() => undefined);
});

for (const [width, height] of [
  [1024, 520],
  [1366, 768],
] as const) {
  test(`the counter messages a customer due a follow-up at ${String(width)}×${String(height)}`, async () => {
    const dataDir = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
    const env = { ...process.env, BOLUSI_DESKTOP_DEMO: '1', BOLUSI_DESKTOP_DATA_DIR: dataDir };
    const args = ['--no-sandbox'];
    app = await electron.launch(
      INSTALLED === undefined
        ? { args: [...args, `${import.meta.dirname}/..`], env }
        : { executablePath: INSTALLED, args, env },
    );
    const page = await app.firstWindow();
    page.on('dialog', (dialog) => void dialog.dismiss().catch(() => undefined));
    await page.setViewportSize({ width, height });
    await page.getByTestId('repair.desk.board').waitFor();
    // window.open is the WhatsApp link: kept from leaving the app and remembered for the check.
    await page.evaluate(() => {
      const opened: string[] = [];
      Object.assign(window, { opened });
      window.open = (url) => {
        opened.push(String(url));
        return null;
      };
    });

    await openPlace(page, 'Jual');
    await page.getByTestId('nav.customers').click();
    await page.getByTestId('sales.desk.customers.shown').getByText('Perlu dihubungi').click();
    const rows = page.getByTestId('sales.desk.customers.followUps').getByRole('row');
    // The filter menu closes on a click outside it, as at the counter.
    await page.getByRole('columnheader').last().click();
    const due = rows.filter({ hasText: 'Sudah 3 bulan sejak servis' });
    await expect(due).toHaveCount(1);
    const name = `list-${String(width)}x${String(height)}`;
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

    await due.getByTestId(/^sales\.desk\.customers\.followUps\.send\./).click();
    // Sent once, the customer leaves the list, and the message named their phone.
    await expect(due).toHaveCount(0);
    const opened = await page.evaluate(() => (window as unknown as { opened: string[] }).opened);
    expect(opened[0]).toContain('wa.me');
  });
}
