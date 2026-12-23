// The buttons at the bottom of a dialog stay side by side whatever the sentence beside them says is
// missing, also in a wider font than this machine's: a counter PC draws with the font it has.
// Screenshots go to e2e/artifacts/dialog-buttons/.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Locator,
  type Page,
} from '@playwright/test';

import { expectCleanLayout } from '@bolusi/test-support/layout-audit';
import { desktopType, themeVariables } from '@bolusi/ui-web/theme';

import { toBoard } from './sidebar.js';
import { shoot } from './shoot.js';

const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'dialog-buttons');
const LADDER = Object.values(desktopType).map((style) => style.size);
/** About as much wider as the widest common system font draws the same words. */
const WIDE_FONT = '[role=dialog] * { letter-spacing: 0.06em }';

let app: ElectronApplication;
let page: Page;

test.afterEach(async () => {
  await app
    .evaluate(({ app: electronApp }) => setImmediate(() => electronApp.exit(0)))
    .catch(() => undefined);
  await app.close().catch(() => undefined);
});

async function check(dialog: Locator, name: string): Promise<void> {
  await expect(dialog).toBeVisible();
  for (const font of ['', '-wide-font']) {
    const style = font === '' ? null : await page.addStyleTag({ content: WIDE_FONT });
    await page.waitForTimeout(250);
    await shoot(page, { path: path.join(ARTIFACTS, `${name}${font}.png`) });
    await expectCleanLayout(
      page,
      {
        ladder: LADDER,
        fontScale: 1,
        minTarget: 24,
        primaryFill: themeVariables()['--b-primary'] ?? '',
      },
      `${name}${font}`,
    );
    await style?.evaluate((el) => (el as Element).remove());
  }
}

/** The store owner, for what a counter cannot do. */
async function asOwner(): Promise<void> {
  await page.getByTestId('desktop.person').click();
  await page.getByRole('menuitem', { name: 'Yosua Wonda' }).click();
  await page.getByTestId('nav.repair').click();
}

async function open(name: string, view: string): Promise<void> {
  await page.getByTestId(`repair.desk.board.views.${view}`).click();
  await page.getByText(name).first().click();
}

test.beforeEach(async () => {
  const env = { ...process.env, BOLUSI_DESKTOP_DEMO: '1', BOLUSI_DESKTOP_DATA_DIR: DATA_DIR };
  app = await electron.launch({ args: ['--no-sandbox', `${import.meta.dirname}/..`], env });
  page = await app.firstWindow();
  page.on('dialog', (dialog) => void dialog.dismiss().catch(() => undefined));
  await page.setViewportSize({ width: 1024, height: 520 });
  await toBoard(page);
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();
  await toBoard(page);
});

test('at handover, while the payment, the checks, then the photo and signature are missing', async () => {
  await open('Ester Mandowen', 'pickup');
  await page.getByTestId('repair.desk.ticket.action.handover').click();
  const dialog = page.getByTestId('repair.desk.handover');
  await check(dialog, 'handover-start');
  await dialog.getByText('Tunai', { exact: true }).click();
  await expect(dialog).toContainText(/Centang semua pemeriksaan atau tulis\salasannya\./);
  await check(dialog, 'handover-checks');
  const checks = page.getByTestId('repair.desk.handover.checks').getByRole('button');
  for (const line of await checks.all()) await line.click();
  await expect(dialog).toContainText(/Ambil foto dan tanda tangan terlebih\sdahulu\./);
  await check(dialog, 'handover-photo-signature');
});

test('when a cancelled servisan is reopened', async () => {
  await asOwner();
  await open('Daniel Tabuni', 'pickup');
  await page.getByTestId('repair.desk.ticket.more').click();
  await page.getByRole('menuitem', { name: 'Buka lagi' }).click();
  await check(page.getByTestId('repair.desk.reopenCancelled'), 'reopen');
});

test('when a price waits for the customer’s answer', async () => {
  await open('Maria Kogoya', 'active');
  await page.getByTestId('repair.desk.ticket.action.decidePrice').click();
  await check(page.getByTestId('repair.desk.proposal'), 'price-answer');
});
