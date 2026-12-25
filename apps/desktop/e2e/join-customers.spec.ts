// "Gabungkan pelanggan yang sama" on the PC: an owner joins the other record of the same person from the
// customer's pane, finds them by either name, and separates the two again. Each step is checked
// against the layout rules at the counter sizes. Screenshots go to e2e/artifacts/join-customers/.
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

const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'join-customers');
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
  test(`an owner joins a customer recorded twice and separates them again at ${String(width)}×${String(height)}`, async () => {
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
    await openPlace(page, 'Jual');
    await page.getByTestId('nav.customers').click();
    const search = page.getByTestId('sales.desk.customers.search');
    const listed = page.getByTestId('sales.desk.customers.table').getByRole('row');
    await search.fill('yohanis');
    await listed.nth(1).click();
    const pane = 'sales.desk.customers.pane';
    const join = page.getByTestId(`${pane}.join`);
    await join.scrollIntoViewIfNeeded();
    await check(`pane-bottom-${size}`);
    await join.click();

    // A shared family name suggests nobody, so the other name is searched.
    await check(`pick-none-${size}`);
    const dialog = page.getByRole('dialog');
    await page.getByTestId('sales.desk.customers.join.search').fill('yulianus wenda');
    await dialog.getByRole('radio').first().click();
    // What joining does stands in view, whether the one kept may buy on bon among it.
    const summary = page.getByTestId('sales.desk.customers.join.summary');
    await expect(summary).toContainText('Yohanis Wenda tidak boleh bon.');
    await expect(summary).toBeInViewport({ ratio: 1 });
    await check(`pick-${size}`);
    await dialog.getByRole('button', { name: 'Gabungkan', exact: true }).click();
    const joined = page.getByTestId(new RegExp(`^${pane}\\.joined\\.[^.]+$`));
    await expect(joined).toContainText('Yulianus Wenda');
    await joined.scrollIntoViewIfNeeded();
    await check(`joined-${size}`);

    // The other name now leads to the one customer.
    await search.fill('yulianus wenda');
    await expect(listed).toHaveCount(2);
    await expect(listed.nth(1)).toContainText('juga Yulianus Wenda');
    await listed.nth(1).click();
    await joined.getByRole('button').click();
    await check(`separate-${size}`);
    await page.getByRole('dialog').getByRole('button', { name: 'Pisahkan', exact: true }).click();
    await expect(joined).toHaveCount(0);

    // Somebody with the same number is offered without searching.
    await search.fill('markus wenda');
    await listed.nth(1).click();
    await join.click();
    await expect(page.getByRole('dialog').getByRole('radio')).toHaveCount(1);
    await expect(page.getByRole('dialog')).toContainText('Mungkin orang yang sama');
    await check(`pick-likely-${size}`);
    await page.keyboard.press('Escape');

    // Somebody who owes can still buy. Their number given to another customer is said, not refused.
    await search.fill('yulianus wenda');
    await listed.nth(1).click();
    await expect(page.getByTestId(`${pane}.sell`)).toBeVisible();
    await check(`pane-owes-${size}`);
    const phone = await page.getByTestId(`${pane}.phone`).innerText();
    await search.fill('yohanis');
    await listed.nth(1).click();
    await page.getByTestId(`${pane}.edit`).click();
    await page.getByTestId(`sales.desk.customers.edit.name`).fill('Yulianus Wenda');
    await page.getByTestId(`sales.desk.customers.edit.phone`).fill(phone);
    await expect(page.getByTestId(`sales.desk.customers.edit.sameNumber`)).toContainText(
      'Yulianus Wenda',
    );
    await check(`edit-same-number-${size}`);
    // The same person after all: the join opens on the one who has the number.
    await page.getByTestId(`sales.desk.customers.edit.sameNumber.act`).click();
    await expect(page.getByTestId('sales.desk.customers.join')).toContainText('Yulianus Wenda');
    await check(`edit-to-join-${size}`);
    await page.keyboard.press('Escape');
    await page.getByTestId(`${pane}.edit`).click();
    await page.getByTestId(`sales.desk.customers.edit.name`).fill('Yulianus Wenda');
    await page.getByTestId(`sales.desk.customers.edit.phone`).fill(phone);
    await page.getByRole('dialog').getByRole('button', { name: 'Simpan', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    // At intake the two are told apart by what they owe and when they last came.
    await openPlace(page, 'Servisan');
    await page.getByTestId('nav.repair').click();
    await page.getByTestId('repair.desk.board.newIntake').click();
    await page.getByTestId('repair.desk.intake.name').fill('yulianus');
    await expect(page.getByTestId(/^repair\.desk\.intake\.match\..*\.facts$/)).toHaveCount(2);
    await check(`intake-alike-${size}`);
  });
}
