/**
 * The phone screens on a tablet, in a browser over the demo runtime: upright or sideways the place
 * tabs stand down the left edge and a list stays beside the record open from it, each a phone wide;
 * a record alone (Kas) puts its halves side by side and capture tiles stay thumbnail-sized. A phone
 * keeps the tabs along the bottom and one column. Screenshots go to `artifacts/tablet/`.
 *
 * HONEST CEILING: a browser approximation. Rotation, the status bar and the real font scale still
 * need the Android tablet run.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';

import { toServisan } from './shell.js';

import * as tokens from '@bolusi/ui/tokens';

const UPRIGHT = { width: 800, height: 1280 };
const SIDEWAYS = { width: 1280, height: 800 };

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const shoot = (page: Page, name: string) => check(page, 'tablet', name);

async function open(page: Page, role: 'owner' | 'counter'): Promise<void> {
  await page.goto(`/?screen=repair&state=${role}`);
  await toServisan(page);
}

async function openItems(page: Page, section: 'stock' | 'orders'): Promise<void> {
  await open(page, 'owner');
  await tap(page, 'shell-tabs.items');
  await tap(page, `items.sections.${section}`);
}

/** `#rrggbb` as the browser reports a computed colour. */
function rgb(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  return `rgb(${r}, ${g}, ${b})`;
}

async function width(page: Page, testID: string): Promise<number> {
  return (await page.getByTestId(testID).first().boundingBox())!.width;
}

test('upright, an open servisan sits beside the board, the tabs down the left edge', async ({
  page,
  fontScale,
}) => {
  await page.setViewportSize(UPRIGHT);
  await open(page, 'owner');
  await tap(page, 'repair.board.row.t-1');
  if (fontScale > 1) {
    // Two panes a phone wide at this text size do not fit: one screen at a time, as on a phone.
    await expect(page.getByTestId('repair.split')).toHaveCount(0);
    await expect(page.getByTestId('repair.ticket.back')).toBeVisible();
    await shoot(page, 'ticket-upright');
    return;
  }
  await expect(page.getByTestId('repair.split')).toBeVisible();
  const rail = (await page.getByTestId('shell-tabs').boundingBox())!;
  const board = (await page.getByTestId('repair.board').boundingBox())!;
  const summary = (await page.getByTestId('repair.ticket.summary').boundingBox())!;
  expect(rail.x + rail.width).toBeLessThanOrEqual(board.x + 1);
  expect(summary.x).toBeGreaterThanOrEqual(board.x + board.width - 1);
  // Both panes are at least a phone wide, so each reads exactly as on a phone.
  expect(board.width).toBeGreaterThanOrEqual(360 - 1);
  expect(UPRIGHT.width - (board.x + board.width)).toBeGreaterThanOrEqual(360 - 1);
  await shoot(page, 'ticket-upright');
});

test('upright, the handover keeps the photo and signature thumbnail-sized', async ({ page }) => {
  await page.setViewportSize(UPRIGHT);
  await open(page, 'counter');
  await tap(page, 'repair.board.views.pickup');
  await tap(page, 'repair.board.row.t-4');
  await tap(page, 'repair.ticket.action.handover');
  await expect(page.getByTestId('repair.handover.columns')).toBeVisible();
  expect(await width(page, 'repair.handover.photo')).toBeLessThanOrEqual(
    tokens.size.tileTarget * 1.3,
  );
  expect(await width(page, 'repair.handover.signature')).toBeLessThanOrEqual(
    tokens.size.tileTarget * 1.3,
  );
  await shoot(page, 'handover-upright');
});

test('upright, Kas puts what is owed beside the drawer', async ({ page, fontScale }) => {
  await page.setViewportSize(UPRIGHT);
  await open(page, 'owner');
  await tap(page, 'shell-tabs.kas');
  // At a large font two phone-wide columns do not fit, so they stack as on a phone.
  await expect(page.getByTestId('money.kas.columns.two')).toHaveCount(fontScale > 1 ? 0 : 1);
  await shoot(page, 'kas-upright');
});

test('sideways, a part opens beside the parts list and the list stays', async ({ page }) => {
  await page.setViewportSize(SIDEWAYS);
  await openItems(page, 'stock');
  await expect(page.getByTestId('inventory.split')).toBeVisible();
  await expect(page.getByTestId('inventory.noPartOpen')).toBeVisible();
  const row = page.locator('[data-testid^="inventory.list.row."]').first();
  await row.click();
  await expect(page.getByTestId('inventory.part.summary')).toBeVisible();
  await expect(page.getByTestId('inventory.list.items')).toBeVisible();
  // The open part's row is marked.
  await expect(row).toHaveCSS('background-color', rgb(tokens.color.infoBg));
  // The list is in view, so the part has no back arrow.
  await expect(page.getByTestId('inventory.part.back')).toHaveCount(0);
  await shoot(page, 'parts-sideways');
});

test('sideways, an order opens beside the orders list', async ({ page }) => {
  await page.setViewportSize(SIDEWAYS);
  await openItems(page, 'orders');
  await expect(page.getByTestId('purchasing.noOrderOpen')).toBeVisible();
  await page.locator('[data-testid^="purchasing.orders.row."]').first().click();
  await expect(page.getByTestId('purchasing.order.summary')).toBeVisible();
  await expect(page.getByTestId('purchasing.orders.new')).toBeVisible();
  await expect(page.getByTestId('purchasing.order.back')).toHaveCount(0);
  await shoot(page, 'purchasing-sideways');
});

test('a phone keeps one column', async ({ page }) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.row.t-1');
  await expect(page.getByTestId('repair.ticket.columns')).toBeVisible();
  await expect(page.getByTestId('repair.ticket.columns.two')).toHaveCount(0);
});

test('sideways, an empty board leaves the pane beside it blank: one empty state, not two', async ({
  page,
}) => {
  await page.setViewportSize(SIDEWAYS);
  await open(page, 'counter');
  await page.getByTestId('repair.board.search.field').fill('zzzz tidak ada');
  await expect(page.getByTestId('repair.board.items.empty')).toBeVisible();
  // The blank pane is there, with no second "Pilih servisan…" beside the board's own empty state.
  await expect(page.getByTestId('repair.board.noTicketOpen')).toBeAttached();
  await expect(page.getByTestId('repair.board.noTicketOpen')).toHaveText('');
  await shoot(page, 'board-empty-sideways');
});

test('sideways, a nota page sits beside the lines read off it', async ({ page }) => {
  await page.setViewportSize(SIDEWAYS);
  await openItems(page, 'orders');
  await page
    .locator('[data-testid^="purchasing.orders.row."]')
    .filter({ hasText: 'Mitra Ponsel' })
    .filter({ hasText: 'Dipesan' })
    .first()
    .click();
  await tap(page, 'purchasing.order.receive');
  await tap(page, 'purchasing.receive.nota.take');
  await tap(page, 'purchasing.receive.nota.add');
  await expect(page.getByTestId('purchasing.receive.nota.filter').first()).toContainText(
    'Semua (24)',
  );
  await expect(page.getByTestId('purchasing.receive.nota.two')).toBeVisible();
  // A line pressed is banded on its page.
  await tap(page, 'purchasing.receive.nota.row.2.head');
  await expect(page.getByTestId('purchasing.receive.nota.mark').first()).toBeVisible();
  await shoot(page, 'nota-sideways');
});

for (const [name, size] of [
  ['upright', UPRIGHT],
  ['sideways', SIDEWAYS],
] as const) {
  test(`${name}, a sale is made, then its customer and the bills to send are open`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await open(page, 'owner');
    await tap(page, 'shell-tabs.sell');
    const rows = page.getByTestId(/^sales\.sell\.row\.[^.]+$/);
    await rows.first().click();
    await tap(page, 'sales.sell.customer');
    await page.getByText('Agustina Rumbiak', { exact: true }).first().click();
    await shoot(page, `sell-${name}`);
    await tap(page, 'sales.sell.cart');
    await shoot(page, `cart-sheet-${name}`);
    await tap(page, 'sales.sell.cartSheet.pay');
    await shoot(page, `checkout-${name}`);
    await tap(page, 'sales.sell.checkout.bon.toggle');
    await tap(page, 'sales.sell.checkout.primary');
    await expect(page.getByTestId('sales.sell.done').first()).toBeVisible();
    await shoot(page, `sold-${name}`);
    await tap(page, 'sales.sell.done.primary');
    await tap(page, 'sell.sections.history');
    await page
      .getByTestId(/^sales\.history\.row\.[^.]+$/)
      .first()
      .click();
    await expect(page.getByTestId('sales.history.sale').first()).toBeVisible();
    await shoot(page, `sale-${name}`);
    await page.getByTestId('sales.history.sale.back').first().click();
    // The list left behind keeps its own sections, out of sight.
    await page.getByTestId('sell.sections.customers').filter({ visible: true }).click();
    await tap(page, 'sales.customers.shown.toBill');
    await shoot(page, `to-bill-${name}`);
    await page
      .getByTestId(/^sales\.customers\.toBill\.row\.[^.]+$/)
      .first()
      .click();
    await expect(page.getByTestId('sales.customers.page').first()).toBeVisible();
    await shoot(page, `customer-${name}`);
  });
}
