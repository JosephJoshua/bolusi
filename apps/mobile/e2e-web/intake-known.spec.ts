/**
 * What the counter already knows, said while a phone is taken in, over the demo: the customer whose
 * name is typed, their booking, and a phone still in the store; then what the board says of phones
 * that went home unrepaired, how it reads on the smallest phones, and a work photo taken again.
 * Screenshots go to `artifacts/<project>/intake-known/`, each checked against the design guide.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { toServisan } from './shell.js';

const DEMO_NOW = Date.UTC(2026, 6, 21, 3, 0, 0);

const shoot = (page: Page, name: string) => check(page, 'intake-known', name);
const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const fill = (page: Page, testID: string, text: string) =>
  page.getByTestId(`${testID}.field`).first().fill(text);

async function open(page: Page, state: string): Promise<void> {
  await page.clock.install({ time: DEMO_NOW });
  await page.goto(`/?screen=repair&state=${state}`);
  await toServisan(page);
}

/** Lince Wakerkwa's Galaxy A05 (K7Q-0007), gone home. */
const IMEI_HOME = '356789100700077';

test('a name already on file is asked about before a second customer is made', async ({ page }) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.newIntake');
  await fill(page, 'repair.intake.customer.name', 'Yohanis Wenda');
  await expect(page.getByTestId('repair.intake.customer.matches')).toBeVisible();
  await shoot(page, 'customer-matches');
  await tap(page, 'repair.intake.primary');
  await expect(page.getByTestId('repair.intake.customer.same')).toBeVisible();
  await shoot(page, 'customer-same');
  await tap(page, 'repair.intake.customer.notSame');
  await expect(page.getByTestId('repair.intake.device.model.field')).toBeVisible();
});

test('a customer with an open booking keeps what was typed and takes the rest from it', async ({
  page,
}) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.newIntake');
  await fill(page, 'repair.intake.customer.name', 'Yohana');
  await fill(page, 'repair.intake.customer.phone', '081344556601');
  const booking = page.getByTestId('repair.intake.customer.booking.b-1');
  await expect(booking).toBeVisible();
  await shoot(page, 'booking-offered');
  await booking.getByText('Gunakan data janji').click();
  await expect(page.getByTestId('repair.intake.customer.name.field')).toHaveValue('Yohana');
  await shoot(page, 'booking-used');
  await tap(page, 'repair.intake.primary');
  await expect(page.getByTestId('repair.intake.device.model.field')).toHaveValue('Galaxy A14');
});

test('an IMEI whose phone is still in the store says which servisan has it', async ({ page }) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.newIntake');
  await fill(page, 'repair.intake.customer.name', 'Ester Mandacan');
  await tap(page, 'repair.intake.primary');
  await fill(page, 'repair.intake.device.imei', '356789100700127');
  const still = page.getByTestId('repair.intake.device.stillHere');
  await still.scrollIntoViewIfNeeded();
  await expect(still).toContainText('HP ini masih di toko');
  await shoot(page, 'still-here');
  await still.getByText('Buka servisan').click();
  await expect(page.getByTestId('repair.ticket.customer')).toBeVisible();
});

test('a phone that was here before says so at the intake and on its page', async ({ page }) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.newIntake');
  await fill(page, 'repair.intake.customer.name', 'Ester Mandacan');
  await tap(page, 'repair.intake.primary');
  await fill(page, 'repair.intake.device.imei', IMEI_HOME);
  const known = page.getByTestId('repair.intake.device.stillHere');
  await known.scrollIntoViewIfNeeded();
  await expect(known).toContainText('HP ini pernah masuk toko');
  await shoot(page, 'been-here');

  await open(page, 'counter');
  await tap(page, 'repair.board.row.t-2');
  const before = page.getByTestId('repair.ticket.phoneRepairs');
  await before.scrollIntoViewIfNeeded();
  await expect(before).toContainText('Yohanis Wenda');
  await shoot(page, 'phone-repairs');
  await tap(page, 'repair.ticket.phoneRepairs.row.t-10');
  await expect(page.getByTestId('repair.ticket.customer')).toContainText('Yohanis Wenda');
});

test('a phone that went home unrepaired says so on its row and its page', async ({ page }) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.views.returned');
  await expect(page.getByTestId('repair.board.row.t-6.ended')).toContainText('Dibatalkan');
  await expect(page.getByTestId('repair.board.row.t-14.ended')).toBeVisible();
  await shoot(page, 'returned');
  await tap(page, 'repair.board.row.t-6');
  await expect(page.getByTestId('repair.ticket.ended')).toContainText('Dibatalkan');
  await shoot(page, 'returned-page');
});

for (const width of [320, 360]) {
  test(`the board leaves room for its list at ${String(width)}×568`, async ({ page }) => {
    await page.setViewportSize({ width, height: 568 });
    await open(page, 'owner');
    await expect(page.getByTestId('repair.board.today')).toBeVisible();
    await shoot(page, `board-${String(width)}`);
    // Every strip scrolls away with the list; the search stays.
    const room = await page.getByTestId('repair.board.today').evaluate((strip) => {
      let one: Element | null = strip;
      while (one !== null && !/auto|scroll/.test(getComputedStyle(one).overflowY))
        one = one.parentElement;
      return one?.clientHeight ?? 0;
    });
    // Two rows' worth, under the banner this browser build puts on top.
    expect(room).toBeGreaterThan(95);
    await page.getByTestId('repair.board.row.t-2').first().scrollIntoViewIfNeeded();
    await expect(page.getByTestId('repair.board.search.field')).toBeInViewport();
    await shoot(page, `board-${String(width)}-scrolled`);
  });
}

test('a work photo is taken again, and finishing says so in few lines', async ({ page }) => {
  await open(page, 'technician');
  await tap(page, 'repair.board.row.t-2');
  await tap(page, 'repair.ticket.action.markRepaired');
  await tap(page, 'repair.work.after.take');
  const photo = page.getByTestId('repair.work.after.photo.0');
  await expect(photo).toBeVisible();
  await photo.scrollIntoViewIfNeeded();
  await shoot(page, 'photo-taken');
  await page.getByRole('button', { name: 'Foto ulang. Foto sesudah 1' }).click();
  await expect(page.getByTestId('repair.work.after.photo.1')).toHaveCount(0);
  await page.setViewportSize({ width: 320, height: 568 });
  await tap(page, 'repair.work.after.primary');
  await expect(page.getByTestId('toast').filter({ visible: true })).toContainText(
    'Selesai, harga belum disetujui.',
  );
  await shoot(page, 'finished');
});
