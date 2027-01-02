// Names on the PC open their record: a servisan its customer, a kasbon in Kas the person's pay.
// Checked against the layout rules at the counter sizes. Screenshots go to
// e2e/artifacts/record-names/.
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
import { navButton, openPlace, toBoard } from './sidebar.js';

const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'record-names');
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
  test(`a name opens its record at ${String(width)}×${String(height)}`, async () => {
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
    const nav = async (name: string): Promise<void> => {
      await navButton(page, name).first().click();
    };
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
    // An owner lands on Beranda.
    await expect(page.getByTestId('desktop.person')).toContainText('Andi');

    // A servisan's customer opens their page.
    await page.getByTestId('nav.repair').click();
    await page.getByTestId('repair.desk.board.search').fill('K7Q-0011');
    await page.getByText('Maria Kogoya').click();
    const customer = page.getByTestId('repair.desk.ticket.customerOpen');
    const name = (await customer.textContent()) ?? '';
    await check(`servisan-customer-${size}`);
    await customer.click();
    await expect(page.getByTestId('sales.desk.customers')).toBeVisible();
    await expect(page.getByTestId('sales.desk.customers.pane')).toContainText(name);
    await check(`customer-${size}`);
    // "Kembali" returns to the servisan it was opened from; so does Alt+Left.
    await page.getByTestId('desktop.backTo').click();
    await expect(customer).toBeVisible();
    await expect(page.getByTestId('desktop.backTo')).toHaveCount(0);
    await customer.click();
    await expect(page.getByTestId('sales.desk.customers.pane')).toContainText(name);
    await page.keyboard.press('Alt+ArrowLeft');
    await expect(customer).toBeVisible();

    // A kasbon in Kas names the person and opens their pay.
    await openPlace(page, 'Tim');
    await nav('Gaji');
    await page.getByTestId('pay.desk.giveKasbon').click();
    await page.getByTestId('pay.desk.kasbon.person.u-budi').click();
    await page.getByTestId('pay.desk.kasbon.amount').fill('200000');
    await page.getByTestId('pay.desk.kasbon.installment').fill('100000');
    await page.getByTestId('pay.desk.kasbon.reason').fill('Sekolah anak');
    await page.getByTestId('pay.desk.kasbon.submit').click();
    await expect(page.getByTestId('pay.desk.kasbon')).toHaveCount(0);
    await nav('Kas');
    await page.getByTestId('money.desk.kas.tabs.history').click();
    const person = page.getByRole('button', { name: 'Buka Budi Santoso' });
    await expect(person).toBeVisible();
    await check(`kas-kasbon-${size}`);
    await person.click();
    await expect(page.getByTestId('pay.desk.person')).toContainText('Budi Santoso');
    await check(`kasbon-person-${size}`);
    // A place picked in the sidebar is not somewhere to come back from.
    await nav('Kas');
    await expect(page.getByTestId('desktop.backTo')).toHaveCount(0);

    // Perlu dicek opens the record a line is about, and "Tagih bon pelanggan" those who owe.
    for (const [kind, list, shot] of [
      [/Masuk lewat batas waktu/, 'arrivedLates', 'attention-sale'],
      [/Penawaran terjual dua kali/, 'quoteSoldTwices', 'attention-quote-twice'],
      [/Kiriman batal diterima/, 'arrivalVoideds', 'attention-kiriman'],
    ] as const) {
      await openPlace(page, 'Beranda');
      await page.getByTestId('nav.attention').click();
      await openAttentionKind(page, kind);
      await page.locator(`[data-testid^="repair.desk.attention.${list}.row."]`).first().click();
      await expect(page.getByTestId('repair.desk.attention.flagged.openRecord')).toBeVisible();
      await check(`${shot}-${size}`);
      await page.getByTestId('repair.desk.attention.flagged.openRecord').click();
      await expect(page.getByTestId('repair.desk.attention.flagged')).toHaveCount(0);
      await check(`${shot}-opened-${size}`);
      await page.getByTestId('desktop.backTo').click();
      await expect(page.getByTestId('repair.desk.attention')).toBeVisible();
    }
    await openPlace(page, 'Beranda');
    await page.getByTestId('nav.ahead').click();
    await page.getByTestId('desktop.ahead.step.owing.open').click();
    await expect(
      page.getByTestId('sales.desk.customers.shown').getByRole('tab', { name: 'Belum lunas' }),
    ).toHaveAttribute('aria-selected', 'true');
    await check(`customers-owing-${size}`);

    // Part of its number finds an order from a link; its buyer's page lists it, and takes in a
    // phone of theirs.
    await page.getByTestId('desktop.everywhere').click();
    await page.getByTestId('everywhere.field').fill('demo-0001');
    await check(`search-number-${size}`);
    await page
      .getByTestId('everywhere.group.sales.quotes')
      .locator('[data-testid^="everywhere.hit."]')
      .first()
      .click();
    await page.getByTestId('sales.desk.quotes.quote.customer').click();
    const waiting = page.locator('[data-testid^="sales.desk.customers.pane.quotes.row."] button');
    await waiting.scrollIntoViewIfNeeded();
    await check(`customer-order-${size}`);
    await waiting.click();
    await expect(page.getByTestId('sales.desk.quotes.quote')).toBeVisible();
    // Goods this store is short of open their page, which says what other stores hold.
    await expect(page.getByTestId('sales.desk.quotes.quote.line.1.short')).toBeVisible();
    await check(`quote-short-${size}`);
    await page.getByRole('button', { name: /^Charger Xiaomi/ }).click();
    await expect(page.getByTestId('inventory.desk.part.elsewhere')).toBeVisible();
    await page.getByTestId('desktop.backTo').click();
    await expect(page.getByTestId('sales.desk.quotes.quote')).toBeVisible();
    await page.getByTestId('desktop.backTo').click();
    await check(`customer-next-${size}`);
    await page.getByTestId('sales.desk.customers.pane.more').click();
    await page.getByTestId('sales.desk.customers.pane.newServisan').click();
    await expect(page.getByTestId('repair.desk.intake')).toContainText('Yulianus Wenda');
    await check(`customer-servisan-${size}`);

    // What a customer still comes for is on their page, and opens on Janji.
    await page.getByTestId('desktop.everywhere').click();
    await page.getByTestId('everywhere.field').fill('ester mandowen');
    await page
      .getByTestId('everywhere.group.repair.customers')
      .locator('[data-testid^="everywhere.hit."]')
      .first()
      .click();
    const coming = page.locator('[data-testid^="sales.desk.customers.pane.bookings.row."]');
    await coming.scrollIntoViewIfNeeded();
    await check(`customer-booking-${size}`);
    await coming.click();
    // Beside the list that holds it.
    await expect(
      page.getByTestId('repair.desk.bookings').getByRole('row').filter({ hasText: 'Ester' }),
    ).toBeVisible();
    await check(`booking-from-customer-${size}`);
    await page.getByTestId('desktop.backTo').click();
    await expect(coming).toBeVisible();

    // An item says which servisan waits for it, and opens it.
    await openPlace(page, 'Barang');
    await page.getByTestId('desktop.everywhere').click();
    await page.getByTestId('everywhere.field').fill('ic power redmi note 12');
    await page
      .getByTestId('everywhere.group.inventory.items')
      .getByText('IC power Redmi Note 12')
      .click();
    const waited = page.getByTestId('inventory.desk.part.waited');
    await waited.scrollIntoViewIfNeeded();
    await check(`item-waited-${size}`);
    // Archiving it says so too.
    await page.getByTestId('inventory.desk.part.more').click();
    await page.getByTestId('inventory.desk.part.archive').click();
    await expect(page.getByRole('dialog')).toContainText(
      'Ada 1 servisan atau janji yang menunggu barang ini.',
    );
    await check(`item-waited-archive-${size}`);
    await page.getByRole('dialog').getByRole('button', { name: 'Kembali' }).click();
    await waited.getByRole('button').first().click();
    await expect(page.getByTestId('repair.desk.ticket.customer')).toBeVisible();

    // Stock another store asked for is counted on Kiriman and on its Permintaan.
    await openPlace(page, 'Barang');
    await expect(page.getByTestId('nav.transfers')).toContainText('1');
    await page.getByTestId('nav.transfers').click();
    await expect(page.getByRole('tab', { name: /^Permintaan/ })).toContainText('1');
    await check(`kiriman-asked-${size}`);

    // A month's money on Beranda opens Riwayat, where past days are; today's opens Kas.
    await openPlace(page, 'Beranda');
    await nav('Ringkasan');
    await page.getByTestId('desktop.beranda.store').getByText('Toko Sorong Kota').click();
    const money = page.getByTestId('desktop.beranda.card.payments.open');
    await page.getByTestId('desktop.beranda.period').getByText('Bulan ini').click();
    await expect(money).toHaveText('Lihat kas per hari');
    await money.scrollIntoViewIfNeeded();
    await check(`beranda-month-money-${size}`);
    await money.click();
    await expect(page.getByRole('tab', { name: 'Riwayat' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await check(`beranda-history-${size}`);
  });
}
