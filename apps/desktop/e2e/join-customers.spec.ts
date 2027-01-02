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
    // What staff note about them stands first, once there is something.
    const note = page.getByTestId(`${pane}.note`);
    await note.scrollIntoViewIfNeeded();
    await check(`note-none-${size}`);
    await page.getByTestId(`${pane}.note.change`).click();
    await page
      .getByTestId('repair.desk.customerNote.note')
      .fill('Minta ditelepon setelah jam 5 sore.');
    await check(`note-${size}`);
    await page.getByTestId('repair.desk.customerNote.submit').click();
    await expect(note).toContainText('Minta ditelepon');
    await check(`noted-${size}`);
    const join = page.getByTestId(`${pane}.join`);
    await page.getByTestId(`${pane}.more`).click();
    await expect(join).toBeVisible();
    await check(`pane-more-${size}`);
    await join.click();

    // A shared family name suggests nobody, so the other name is searched.
    await check(`pick-none-${size}`);
    const dialog = page.getByRole('dialog');
    await page.getByTestId('sales.desk.customers.join.search').fill('yulianus wenda');
    await dialog.getByRole('radio').first().click();
    // What joining does stands in view, whether the one kept may buy on bon among it.
    const summary = page.getByTestId('sales.desk.customers.join.summary');
    await expect(summary).toContainText('Setelah digabung, Yohanis Wenda tidak boleh bon.');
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
    await page.getByTestId(`${pane}.more`).click();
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

    // Money the store owes back is on the customer's page too, and opens in Kas.
    await page.getByTestId('nav.kas').click();
    await page.getByTestId('money.desk.kas.owed.t-9.receive').click();
    await page.getByRole('dialog').getByRole('radio', { name: 'Tunai' }).click();
    // Tunai moves the keyboard on to the cash handed over; typing starts after it did.
    await expect(
      page
        .locator(':focus')
        .and(
          page.locator(
            '[data-testid="money.desk.receive.pay.line0.tendered"], [data-testid="money.desk.receive.pay.line0.tendered"] input',
          ),
        ),
    ).toBeVisible();
    await page.getByTestId('money.desk.receive.pay.line0.amount').fill('200000');
    await page
      .getByRole('dialog')
      .getByRole('button', { name: /^Terima Rp/ })
      .click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByTestId('money.desk.kas.owed.t-9.receive').click();
    await page.getByTestId('money.desk.receive.reduce').click();
    await page.getByTestId('money.desk.reduce.amount').fill('300000');
    await page.getByTestId('money.desk.reduce.reason').fill('Pelanggan lama');
    await page.getByTestId('money.desk.reduce.submit').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const credit = page.getByTestId('money.desk.kas.owedBack.t-9');
    const owner = (await credit.innerText()).split('\n')[0]!;
    await openPlace(page, 'Jual');
    await page.getByTestId('nav.customers').click();
    await search.fill(owner);
    await listed.nth(1).click();
    const owedBack = page.getByTestId(`${pane}.owedBack`);
    await expect(owedBack).toContainText('50.000');
    await owedBack.scrollIntoViewIfNeeded();
    await check(`owed-back-${size}`);
    await owedBack.getByRole('button').first().click();
    await expect(page.getByRole('dialog')).toContainText('50.000');
    await check(`owed-back-kas-${size}`);
    await page.keyboard.press('Escape');
    await openPlace(page, 'Jual');
    await page.getByTestId('nav.customers').click();

    await search.fill('yohanis');
    await listed.nth(1).click();
    await page.getByTestId(`${pane}.more`).click();
    await page.getByTestId(`${pane}.edit`).click();
    await page.getByTestId(`sales.desk.customers.edit.name`).fill('Yulianus Wenda');
    await page.getByTestId(`sales.desk.customers.edit.phone`).fill(phone);
    await expect(page.getByTestId(`sales.desk.customers.edit.sameNumber`)).toContainText(
      'Yulianus Wenda',
    );
    await check(`edit-same-number-${size}`);
    // The same person after all: the join opens on the one who has the number.
    await page.getByTestId(`sales.desk.customers.edit.sameNumber.act`).click();
    // Joining leaves the form, so what was typed there is asked about first.
    await expect(page.getByText('Gabungkan tanpa menyimpan perubahan?')).toBeVisible();
    await check(`edit-join-ask-${size}`);
    await page.getByRole('button', { name: 'Tetap di sini' }).click();
    await expect(page.getByTestId(`sales.desk.customers.edit.name`)).toHaveValue('Yulianus Wenda');
    await page.getByTestId(`sales.desk.customers.edit.sameNumber.act`).click();
    await page
      .getByTestId('sales.desk.customers.edit.join.confirm')
      .getByRole('button', { name: 'Lanjut gabungkan', exact: true })
      .click();
    // The one who has the number is picked already, and what joining means says so.
    await expect(page.getByTestId('sales.desk.customers.join.summary')).toContainText(
      'Yulianus Wenda',
    );
    await check(`edit-to-join-${size}`);
    await page.keyboard.press('Escape');
    await page.getByTestId(`${pane}.more`).click();
    await page.getByTestId(`${pane}.edit`).click();
    await page.getByTestId(`sales.desk.customers.edit.name`).fill('Yulianus Wenda');
    await page.getByTestId(`sales.desk.customers.edit.phone`).fill(phone);
    await page.getByRole('dialog').getByRole('button', { name: 'Simpan', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    // A search with no match in a narrowed list offers the customers outside it.
    const views = page.getByTestId('sales.desk.customers.shown');
    await search.fill('');
    await views.getByText('Belum lunas', { exact: true }).click();
    await search.fill('petrus yikwa');
    await expect(page.getByTestId('sales.desk.customers.outside')).toContainText(
      'Tidak ada di Belum lunas.',
    );
    await check(`search-outside-${size}`);
    await page.getByTestId('sales.desk.customers.searchAll').click();
    await expect(listed.nth(1)).toContainText('Petrus Yikwa');

    // At intake the two are told apart by what they owe and when they last came.
    await openPlace(page, 'Servisan');
    await page.getByTestId('nav.repair').click();
    await page.getByTestId('repair.desk.board.newIntake').click();
    await page.getByTestId('repair.desk.intake.name').fill('yulianus');
    await expect(page.getByTestId(/^repair\.desk\.intake\.match\..*\.facts$/)).toHaveCount(2);
    await check(`intake-alike-${size}`);
  });
}
