// Mulai on the PC over the demo: a Kasir's four jobs and a Teknisi's work, each opening its place on
// that job. Each screen is checked against the layout rules. Screenshots go to e2e/artifacts/start/.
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
import { toBoard } from './sidebar.js';

const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'start');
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
  test(`Mulai at ${String(width)}×${String(height)}`, async () => {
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
    const start = page.getByTestId('repair.desk.start');
    await start.waitFor();
    await page.evaluate(() => window.localStorage.clear());
    await page.reload();
    const size = `${String(width)}x${String(height)}`;

    await expect(start).toContainText('Halo, Siti');
    // Windows may be asked to say what comes in while the window is behind (window-alerts.ts).
    expect(await page.evaluate(() => Notification.permission)).toBe('granted');
    await expect(page.getByTestId('repair.desk.start.handover')).toContainText('HP siap');
    await check(`${size}-kasir`);

    // Terima HP, by its shortcut too; left, it is Mulai again.
    await page.keyboard.press('F2');
    await expect(page.getByTestId('repair.desk.intake.name')).toBeFocused();
    await page.getByTestId('page.back').click();
    await start.waitFor();
    // Left half done for another place, Mulai says so on Terima HP, which carries on with it.
    await page.getByTestId('repair.desk.start.receive').click();
    await page.getByTestId('repair.desk.intake.name').fill('Ester Mandowen');
    await page.getByTestId('nav.start').click();
    await expect(page.getByTestId('repair.desk.start.receive')).toContainText(
      'Ada yang belum selesai',
    );
    await check(`${size}-kasir-unfinished`);
    await page.getByTestId('repair.desk.start.receive').click();
    await expect(page.getByTestId('repair.desk.intake.name')).toHaveValue('Ester Mandowen');
    await page.getByTestId('nav.start').click();

    await page.getByTestId('repair.desk.start.handover').click();
    await expect(page.getByTestId('repair.desk.board.views.pickup')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await page.getByTestId('nav.start').click();

    // Barang datang lists what is on the way; one counted in leaves the list.
    await expect(page.getByTestId('repair.desk.start.arrived')).toContainText('ditunggu');
    await page.getByTestId('repair.desk.start.arrived').click();
    await expect(page.getByTestId('purchasing.desk.arrivals')).toBeVisible();
    const orders = page
      .getByTestId('purchasing.desk.arrivals.orders')
      .getByTestId(/^purchasing\.desk\.arrivals\.row\.[^.]+$/);
    await expect(orders.first()).toBeVisible();
    const waiting = await orders.count();
    await check(`${size}-arrivals`);
    await orders.first().click();
    await expect(page.getByTestId('purchasing.desk.receive.submit')).toBeVisible();
    await check(`${size}-arrivals-receive`);
    await page.getByTestId('purchasing.desk.receive.submit').click();
    await expect(orders).toHaveCount(waiting - 1);
    await check(`${size}-arrivals-received`);
    await page.getByTestId('page.back').click();
    await start.waitFor();

    await page.getByTestId('repair.desk.start.closeKas').click();
    await expect(page.getByTestId('money.desk.count.counted')).toBeVisible();
    await page.keyboard.press('Escape');
    await page.getByTestId('nav.start').click();
    // Counted, Mulai says so in place of what the job is for.
    await page.getByTestId('repair.desk.start.closeKas').click();
    await page.getByTestId('money.desk.count.counted').fill('25000');
    await page.getByTestId('money.desk.count.submit').click();
    await page.getByTestId('money.desk.count.note').fill('Uang receh terselip');
    await page.getByTestId('money.desk.count.submit').click();
    await expect(page.getByTestId('money.desk.count')).toHaveCount(0);
    await page.getByTestId('nav.start').click();
    await expect(page.getByTestId('repair.desk.start.closeKas')).toContainText('Sudah, pukul');
    await check(`${size}-kasir-kas-done`);
    await page.getByTestId('repair.desk.start.sell').click();
    await expect(page.getByTestId('sales.desk.sell.search')).toBeVisible();

    // A Teknisi: the servisan to repair now, then the next one to take.
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Budi Santoso' }).click();
    await start.waitFor();
    await expect(start).toContainText('Kerjakan sekarang');
    await check(`${size}-teknisi`);
    await page.getByTestId('repair.desk.start.take').click();
    await expect(page.getByTestId('repair.desk.ticket')).toBeVisible();
    // Its page says it was taken, with Batalkan.
    await expect(page.getByRole('button', { name: 'Batalkan', exact: true })).toBeVisible();
    await check(`${size}-teknisi-taken`);
    await page.getByTestId('nav.start').click();
    await expect(page.getByTestId('repair.desk.start.mine')).toBeVisible();
    await check(`${size}-teknisi-took-one`);

    // They may not read payments: a servisan that went home unpaid says nothing about money owed.
    await toBoard(page);
    await page.getByTestId('repair.desk.board.views.returned').click();
    await page.getByText('Yulianus Wenda').first().click();
    await expect(page.getByTestId('repair.desk.ticket')).toBeVisible();
    await expect(page.getByTestId('repair.desk.ticket.unpaid')).toHaveCount(0);
    await expect(page.getByTestId('repair.desk.ticket.debt')).toHaveCount(0);
    await expect(page.getByText('Belum lunas')).toHaveCount(0);
    await check(`${size}-teknisi-returned`);
  });
}
