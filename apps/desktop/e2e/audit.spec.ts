// Riwayat perubahan on the counter PC over the demo log: the owner opens Tim's change history, reads
// a refused cash-out beside the list, a limit change with its before and after, and narrows the log
// to one person. The server's reach and filters have their own integration tests (audit.test.ts).
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import { shoot } from './shoot.js';

import { openPlace } from './sidebar.js';

const DATA_DIR = mkdtempSync(join(tmpdir(), 'bolusi-e2e-'));
const ARTIFACTS = join(import.meta.dirname, 'artifacts', 'audit');

let app: ElectronApplication;
let page: Page;

test.beforeEach(async () => {
  const env = { ...process.env, BOLUSI_DESKTOP_DEMO: '1', BOLUSI_DESKTOP_DATA_DIR: DATA_DIR };
  app = await electron.launch({ args: ['--no-sandbox', `${import.meta.dirname}/..`], env });
  page = await app.firstWindow();
  page.on('dialog', (dialog) => void dialog.dismiss().catch(() => undefined));
  await page.getByTestId('repair.desk.board').waitFor();
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();
  await page.getByTestId('repair.desk.board').waitFor();
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.getByTestId('desktop.person').click();
  await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
});

test.afterEach(async () => {
  await app
    .evaluate(({ app: electronApp }) => setImmediate(() => electronApp.exit(0)))
    .catch(() => undefined);
  await app.close().catch(() => undefined);
});

const row = (text: string) =>
  page.locator('[data-testid="audit.desk.table"] [role="row"]').filter({ hasText: text }).first();

async function openAudit(): Promise<void> {
  await openPlace(page, 'Tim');
  await page.getByTestId('nav.audit').click();
  await expect(page.getByTestId('audit.desk')).toBeVisible();
  await expect(row('Servisan diterima')).toBeVisible();
}

test('the owner reads who changed what, and a line’s whole story beside the list', async () => {
  await openAudit();
  await shoot(page, { path: join(ARTIFACTS, 'list.png') });

  await row('Uang keluar/masuk').click();
  const pane = page.getByTestId('audit.desk.pane');
  await expect(pane.getByTestId('audit.desk.pane.refusal')).toBeVisible();
  await shoot(page, { path: join(ARTIFACTS, 'refused.png') });

  await row('Batas wewenang diubah').click();
  const changes = pane.getByTestId('audit.desk.pane.changes');
  await expect(changes).toContainText('Rp 50.000');
  await expect(changes).toContainText('Rp 100.000');
  await shoot(page, { path: join(ARTIFACTS, 'limits.png') });

  await page.setViewportSize({ width: 1024, height: 520 });
  await page.waitForTimeout(300);
  await shoot(page, { path: join(ARTIFACTS, 'limits-1024x520.png') });
});

test('a price change reads each category before and after', async () => {
  await openAudit();
  await row('Charger Samsung 25W').click();
  const changes = page.getByTestId('audit.desk.pane.changes');
  await expect(changes).toContainText('Harga jual · Grosir');
  await expect(changes).toContainText('Rp\u00a0105.000');
  await shoot(page, { path: join(ARTIFACTS, 'prices.png') });
});

test('the log narrows to one person', async () => {
  await openAudit();
  await page.getByTestId('audit.desk.filter.person').click();
  // Maria Kogoya, in the demo log.
  await page
    .getByTestId('audit.desk.filter.person.option.00000000-0000-4000-8000-0000000000a4')
    .click();
  await page.keyboard.press('Escape');
  await expect(row('Sparepart diambil')).toBeVisible();
  await expect(row('Servisan diterima')).toHaveCount(0);
  await shoot(page, { path: join(ARTIFACTS, 'one-person.png') });
});

test('a servisan opens its own history, and back returns to it', async () => {
  await openPlace(page, 'Servisan');
  await page.getByTestId('nav.repair').click();
  await page.getByTestId('repair.desk.board').getByText('Maria Kogoya').first().click();
  const number = (await page.getByTestId('repair.desk.ticket.number').innerText()).trim();
  await page.getByTestId('repair.desk.ticket.more').click();
  await page.getByRole('menuitem', { name: 'Riwayat perubahan' }).click();
  await expect(page.getByTestId('audit.desk')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toContainText(`Riwayat ${number}`);
  await expect(row('Servisan diterima')).toBeVisible();
  await shoot(page, { path: join(ARTIFACTS, 'record.png') });
  await page.getByRole('button', { name: 'Kembali' }).first().click();
  await expect(page.getByTestId('repair.desk.ticket.customer')).toHaveText('Maria Kogoya');
});
