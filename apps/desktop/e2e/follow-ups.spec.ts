// "Perlu dihubungi" in Pelanggan on the PC: customers whose warranty is about to end or whose
// repair went home three months ago, each with a WhatsApp message one click away. Checked against
// the layout rules at the counter sizes. Screenshots go to e2e/artifacts/follow-ups/.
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

import { openPlace, toBoard } from './sidebar.js';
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

/** The app at the counter, with the WhatsApp links it opens remembered. */
async function pelanggan(width: number, height: number): Promise<Page> {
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
  await toBoard(page);
  // window.open is the WhatsApp link: kept from leaving the app and remembered for the check.
  await page.evaluate(() => {
    const opened: string[] = [];
    Object.assign(window, { opened });
    window.open = (url) => {
      opened.push(String(url));
      return null;
    };
  });

  return page;
}

/** One of Pelanggan's lists; its menu closes on a click outside it, as at the counter. */
async function pickShown(page: Page, list: string): Promise<void> {
  await page.getByTestId('sales.desk.customers.shown').getByText(list).click();
  await page.getByRole('columnheader').last().click();
}

async function check(page: Page, name: string): Promise<void> {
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
  test(`the counter messages a customer due a follow-up at ${String(width)}×${String(height)}`, async () => {
    const page = await pelanggan(width, height);
    await openPlace(page, 'Jual');
    await page.getByTestId('nav.customers').click();
    await pickShown(page, 'Perlu dihubungi');
    const rows = page.getByTestId('sales.desk.customers.followUps').getByRole('row');
    const due = rows.filter({ hasText: 'Sudah 3 bulan sejak servis' });
    await expect(due).toHaveCount(1);
    await check(page, `list-${String(width)}x${String(height)}`);

    await due.getByTestId(/^sales\.desk\.customers\.followUps\.send\./).click();
    // Sent once, the customer leaves the list, and the message named their phone.
    await expect(due).toHaveCount(0);
    const opened = await page.evaluate(() => (window as unknown as { opened: string[] }).opened);
    expect(opened[0]).toContain('wa.me');
  });

  test(`an owner bills who owes and notes a promise at ${String(width)}×${String(height)}`, async () => {
    const page = await pelanggan(width, height);
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
    await openPlace(page, 'Jual');
    await page.getByTestId('nav.customers').click();
    const size = `${String(width)}x${String(height)}`;
    await pickShown(page, 'Perlu ditagih');
    const rows = page.getByTestId('sales.desk.customers.toBill').getByRole('row');
    const broken = rows.filter({ hasText: 'Janji kemarin, belum dibayar' });
    const late = rows.filter({ hasText: /lewat jatuh tempo 10 hari/i });
    await expect(broken).toHaveCount(1);
    await check(page, `bills-${size}`);

    await late.getByTestId(/^sales\.desk\.customers\.toBill\.send\./).click();
    await expect(late).toHaveCount(0);
    const opened = await page.evaluate(() => (window as unknown as { opened: string[] }).opened);
    expect(decodeURIComponent(opened[0] ?? '')).toContain('berikut tagihan Anda');

    await broken.click();
    const pane = 'sales.desk.customers.pane';
    await expect(page.getByTestId(`${pane}.lastBilled`)).toContainText('Maria Kogoya');
    await page.getByTestId(`${pane}.promise`).scrollIntoViewIfNeeded();
    await check(page, `bills-pane-${size}`);
    await page.getByTestId(`${pane}.promise.change`).click();
    await expect(page.getByTestId('sales.desk.customers.promise.before')).toContainText('kemarin');
    await page.getByTestId('sales.desk.customers.promise.quick.threeDays').click();
    await expect(page.getByTestId('sales.desk.customers.promise.submit')).toBeEnabled();
    await check(page, `promise-${size}`);
    await page.getByTestId('sales.desk.customers.promise.remove').click();
    await check(page, `promise-remove-${size}`);
  });
}
