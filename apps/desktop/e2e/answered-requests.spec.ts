// The answer to a request, on the counter PC over the seeded demo: the owner answers a cashier's
// request from their phone, and the cashier is told on whatever page, the servisan a press away.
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
import { toBoard } from './sidebar.js';

const DATA_DIR = mkdtempSync(join(tmpdir(), 'bolusi-e2e-'));
const ARTIFACTS = join(import.meta.dirname, 'artifacts', 'answered-requests');

let app: ElectronApplication;
let page: Page;

test.beforeEach(async () => {
  const env = { ...process.env, BOLUSI_DESKTOP_DEMO: '1', BOLUSI_DESKTOP_DATA_DIR: DATA_DIR };
  app = await electron.launch({ args: ['--no-sandbox', `${import.meta.dirname}/..`], env });
  page = await app.firstWindow();
  await toBoard(page);
  await page.setViewportSize({ width: 1366, height: 768 });
});

test.afterEach(async () => {
  await app
    .evaluate(({ app: electronApp }) => setImmediate(() => electronApp.exit(0)))
    .catch(() => undefined);
  await app.close().catch(() => undefined);
});

/** The owner answers the cashier's waiting request, as a pull would bring it in. */
async function ownerAnswers(approve: boolean, note?: string): Promise<void> {
  await page.evaluate(
    ([yes, words]) =>
      (
        window as unknown as Record<
          string,
          { answer: (approve: boolean, note?: string) => Promise<void> }
        >
      )['__repairDemoColleague']!.answer(yes, words),
    [approve, note] as const,
  );
}

test('whoever asked is told the answer, and Lihat opens the servisan', async () => {
  await page.getByTestId('nav.sell').click();
  await ownerAnswers(true);
  const toast = page.getByTestId('toast');
  await expect(toast).toContainText('Disetujui: Diskon');
  await page.waitForTimeout(400);
  await shoot(page, { path: join(ARTIFACTS, 'told.png') });
  await page.setViewportSize({ width: 1024, height: 520 });
  await shoot(page, { path: join(ARTIFACTS, 'told-small.png') });
  await page.setViewportSize({ width: 1366, height: 768 });

  await toast.getByRole('button', { name: 'Lihat' }).click();
  await expect(page.getByTestId('repair.desk.ticket')).toBeVisible();
  await expect(toast).toHaveCount(0);
  await page.waitForTimeout(400);
  await shoot(page, { path: join(ARTIFACTS, 'opened.png') });
});

test('a refusal says why, in the owner’s words', async () => {
  await ownerAnswers(false, 'Sudah dapat diskon minggu lalu, tawarkan bonus pelindung layar saja');
  const toast = page.getByTestId('toast');
  await expect(toast).toContainText('Ditolak: Diskon');
  await expect(toast).toContainText('pelindung layar');
  await page.waitForTimeout(400);
  await shoot(page, { path: join(ARTIFACTS, 'refused.png') });
});
