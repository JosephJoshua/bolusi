// A repaired phone handed over on the PC to a customer with a bon limit: the counter lets it go
// within the limit, and asks an owner above it. Screenshots go to e2e/artifacts/repair-bon/.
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
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'repair-bon');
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

/** Opens the made-up store on the board, set up by `demo` (`stores=1`: its other stores send phones). */
async function start(width: number, height: number, demo = ''): Promise<void> {
  const env = { ...process.env, BOLUSI_DESKTOP_DEMO: '1', BOLUSI_DESKTOP_DATA_DIR: DATA_DIR };
  const args = ['--no-sandbox', '--use-fake-device-for-media-stream'];
  app = await electron.launch(
    INSTALLED === undefined
      ? { args: [...args, `${import.meta.dirname}/..`], env }
      : { executablePath: INSTALLED, args, env },
  );
  page = await app.firstWindow();
  page.on('dialog', (dialog) => void dialog.dismiss().catch(() => undefined));
  await page.setViewportSize({ width, height });
  await toBoard(page);
  await page.evaluate((query) => {
    window.localStorage.clear();
    if (query !== '') window.localStorage.setItem('bolusi.demo.attention', query);
  }, demo);
  await page.reload();
  await toBoard(page);
}

for (const [width, height] of [
  [1024, 520],
  [1366, 768],
] as const) {
  for (const [bon, name] of [
    ['500000', 'fits'],
    ['10000', 'over'],
  ] as const) {
    test(`a konter's phone, its bon ${name}, at ${String(width)}×${String(height)}`, async () => {
      test.setTimeout(120_000);
      await start(width, height, `bon=${bon}`);
      await page.getByTestId('repair.desk.board.search').fill('K7Q-0009');
      await page.getByText('Ester Mandowen').first().click();
      await page.getByTestId('repair.desk.ticket.action.handover').click();
      await page.getByTestId('repair.desk.handover.payLater').click();
      const notice = page.getByTestId('repair.desk.handover.bon');
      await expect(notice).toContainText('batas bon');
      // Within the limit nobody is asked, and nothing has to be typed.
      const asked = name === 'fits' ? 0 : 1;
      await expect(page.getByTestId('repair.desk.handover.unpaidReason')).toHaveCount(asked);
      await expect(page.getByTestId('repair.desk.handover.askPayLater')).toHaveCount(asked);
      await notice.scrollIntoViewIfNeeded();
      await check(`${name}-${String(width)}x${String(height)}`);
      if (name === 'over') {
        // Part of it paid now brings the rest within the limit, and nobody is asked.
        await page.getByTestId('repair.desk.handover.payPart').click();
        const line = 'repair.desk.handover.pay.line0';
        await page.getByTestId(`${line}.methods.cash`).click();
        await page.getByTestId(`${line}.amount`).fill('5000');
        await expect(notice).toHaveText('Rp 10.000 masuk bon. Sisa batas bon Rp 0.');
        await expect(page.getByTestId('repair.desk.handover.askPayLater')).toHaveCount(0);
        await notice.scrollIntoViewIfNeeded();
        await check(`part-${String(width)}x${String(height)}`);
        return;
      }
      // Gone home on bon: the servisan says what is owed and by when, and takes the payment itself.
      const checks = page.getByTestId('repair.desk.handover.checks').getByRole('button');
      for (const line of await checks.all()) await line.click();
      await page.getByTestId('repair.desk.handover.photo').click();
      const camera = page.getByTestId('desktop.camera');
      await camera.getByTestId('desktop.camera.shoot').click();
      await camera.getByTestId('desktop.camera.use').click();
      await page.getByTestId('repair.desk.handover.signature').click();
      // Measured once the dialog stopped moving, or the stroke lands beside the pad.
      await page.getByTestId('desktop.signature.pad').hover();
      const pad = (await page.getByTestId('desktop.signature.pad').boundingBox())!;
      await page.mouse.move(pad.x + pad.width * 0.2, pad.y + pad.height * 0.6);
      await page.mouse.down();
      await page.mouse.move(pad.x + pad.width * 0.8, pad.y + pad.height * 0.3, { steps: 8 });
      await page.mouse.up();
      await page.getByTestId('desktop.signature.use').click();
      await page.getByTestId('repair.desk.handover.submit').click();
      await page.getByRole('dialog').getByRole('button', { name: 'Kembali' }).click();
      const pane = page.getByTestId('repair.desk.ticket');
      await expect(page.getByTestId('repair.desk.ticket.unpaid')).toContainText('Belum lunas');
      await expect(page.getByTestId('repair.desk.ticket.debt')).toContainText('Jatuh tempo');
      await page.getByTestId('repair.desk.ticket.debt').scrollIntoViewIfNeeded();
      await check(`owed-${String(width)}x${String(height)}`);
      await page.getByTestId('repair.desk.ticket.receive').click();
      await expect(page.getByTestId('money.desk.receive.pay')).toBeVisible();
      await check(`receive-${String(width)}x${String(height)}`);
      await page.keyboard.press('Escape');
      // The list says it too, once the servisan beside it is closed.
      await page.getByTestId('repair.desk.ticket.close').click();
      await expect(pane).toHaveCount(0);
      await expect(page.getByTestId('repair.desk.board.owed')).toContainText('Rp');
      await check(`owed-board-${String(width)}x${String(height)}`);
    });
  }
}
