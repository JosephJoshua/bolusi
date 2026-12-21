/**
 * Riwayat perubahan on the phone, through the real screens over the demo log
 * (`packages/device/src/models/staff/audit-demo.ts`): an owner opens Tim's change history, reads a
 * refused cash-out and a limit change with its before and after, and narrows the log to one person.
 * A screenshot per step into `artifacts/audit/`.
 *
 * HONEST CEILING: a browser approximation of the phone, over an in-memory log; the server's reach
 * and filters are tested in apps/server/test/integration/sync/audit.test.ts.
 */
import type { Page } from '@playwright/test';

import { expect, sheetUp, shoot as check, test } from './qa';

test.use({ timezoneId: 'Asia/Jayapura' });

const shoot = (page: Page, name: string) => check(page, 'audit', name);

const entry = (page: Page, text: string) =>
  page.locator('[data-testid^="audit.log.entry."]').filter({ hasText: text }).first();

async function openAudit(page: Page): Promise<void> {
  // `held=1` gives the owner the demo's staff controls, the change log among them.
  await page.goto('/?screen=repair&state=owner&held=1');
  await expect(page.getByTestId('shell-tabs.kas').first()).toBeVisible();
  await page.getByTestId('ui.avatarButton').filter({ visible: true }).first().click();
  await page.getByTestId('account-menu-team').first().click();
  await page.getByTestId('team.sections.audit').first().click();
  await expect(page.getByTestId('audit.log')).toBeVisible();
  await expect(page.locator('[data-testid^="audit.log.entry."]').first()).toBeVisible();
}

test('an owner reads who changed what, newest first under each day', async ({ page }) => {
  await openAudit(page);
  await expect(page.getByTestId('audit.log.shown')).toHaveText('Perubahan terbaru di atas');
  // Newest first.
  const times = await page
    .locator('[data-testid^="audit.log.entry."][data-testid$=".secondary"]')
    .allInnerTexts();
  const clock = times.slice(0, 3).map((text) => text.slice(0, 5));
  expect([...clock].sort().reverse()).toEqual(clock);
  await shoot(page, '01-list');

  // A refused cash-out says why, in the rule's own words.
  await entry(page, '75.000').click();
  await sheetUp(page, 'audit.log.open');
  await expect(page.getByTestId('audit.log.open.refusal')).toBeVisible();
  await shoot(page, '02-refused');
  await page.getByTestId('audit.log.open.close').click();

  // A limit change shows each limit before and after.
  await entry(page, 'Manajer').click();
  await sheetUp(page, 'audit.log.open');
  const changes = page.getByTestId('audit.log.open.changes');
  await expect(changes).toContainText('Rp 50.000');
  await expect(changes).toContainText('Rp 100.000');
  await shoot(page, '03-limits');
});

test('a price change and a stock count read before and after', async ({ page }) => {
  await openAudit(page);
  await entry(page, 'Charger Samsung 25W').click();
  await sheetUp(page, 'audit.log.open');
  const prices = page.getByTestId('audit.log.open.changes');
  await expect(prices).toContainText('Harga jual · Grosir');
  await expect(prices).toContainText('Rp\u00a095.000');
  await expect(prices).toContainText('Rp\u00a0105.000');
  await shoot(page, '07-prices');
  await page.getByTestId('audit.log.open.close').click();

  await entry(page, 'Tempered glass iPhone 13').click();
  await sheetUp(page, 'audit.log.open');
  await expect(page.getByTestId('audit.log.open.changes')).toContainText('Selisih −3');
  await shoot(page, '08-count');
});

test('the log narrows to one person, and says a filter is on', async ({ page }) => {
  await openAudit(page);
  await page.getByTestId('audit.log.filterOpen').click();
  await expect(page.getByTestId('audit.log.filter')).toBeVisible();
  await shoot(page, '04-filter');
  await page.getByTestId('audit.log.filter.userIds').getByText('Maria Kogoya').click();
  await page.getByRole('button', { name: 'Terapkan' }).last().click();
  await expect(page.getByTestId('audit.log.shown')).toHaveText('Maria Kogoya');
  const rows = page.locator('[data-testid^="audit.log.entry."][data-testid$=".secondary"]');
  await expect(rows.first()).toBeVisible();
  for (const text of await rows.allInnerTexts()) {
    expect(text.replace(/\u00a0/g, ' ')).toContain('Maria Kogoya');
  }
  await shoot(page, '05-one-person');
});

test('a servisan opens its own history over the servisan, and back returns to it', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=owner&held=1');
  await page.getByTestId('shell-tabs.repair').first().click();
  await page.getByTestId('repair.board.row.t-2').first().click();
  await page.getByTestId('repair.ticket.more.open').filter({ visible: true }).first().click();
  await page.getByTestId('repair.ticket.action.history').first().click();
  const history = page.getByTestId('record-history');
  await expect(history).toBeVisible();
  await expect(history.locator('[data-testid^="record-history.entry."]').first()).toBeVisible();
  await shoot(page, '06-servisan');
  await page.getByTestId('record-history').getByRole('button', { name: 'Kembali' }).first().click();
  await expect(history).toHaveCount(0);
  await expect(page.getByTestId('repair.ticket').filter({ visible: true }).first()).toBeVisible();
});
