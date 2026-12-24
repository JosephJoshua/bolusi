/**
 * "Jam buka toko" on the phone over the demo: the week and the closed dates an owner sets, and what
 * they mean for the bookings already made and the ones made after. Screenshots go to
 * `artifacts/<project>/store-hours/`, each checked against the design guide.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { toServisan } from './shell.js';

// Tuesday 21 July 2026, noon at the store.
const DEMO_NOW = Date.UTC(2026, 6, 21, 3, 0, 0);

const shoot = (page: Page, name: string, fullPage = false) =>
  check(page, 'store-hours', name, { fullPage });
const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const fill = (page: Page, testID: string, text: string) =>
  page.getByTestId(`${testID}.field`).first().fill(text);
const toast = (page: Page) => page.getByTestId('toast').filter({ visible: true });

async function openHours(page: Page): Promise<void> {
  await page.clock.install({ time: DEMO_NOW });
  await page.goto('/?screen=repair&state=owner');
  await tap(page, 'ui.avatarButton');
  await tap(page, 'shell-open-settings');
  await tap(page, 'settings-store-hours');
  await expect(page.getByTestId('repair.storeHours.none')).toBeVisible();
}

test('the week is set: a day off, the same hours or each day its own', async ({ page }) => {
  await openHours(page);
  await shoot(page, 'week', true);

  await tap(page, 'repair.storeHours.closed.sun');
  await fill(page, 'repair.storeHours.all.close', '8.00');
  // Said once they try to save it, under the field to change.
  await expect(page.getByTestId('repair.storeHours.all.close.error')).toHaveCount(0);
  await tap(page, 'repair.storeHours.primary');
  await expect(page.getByTestId('repair.storeHours.all.close.error')).toContainText(
    /setelah\sbuka/,
  );
  await shoot(page, 'bad-order', true);
  await fill(page, 'repair.storeHours.all.close', '20.30');
  await page.getByTestId('repair.storeHours.mode').getByText('Berbeda per hari').click();
  await expect(page.getByTestId('repair.storeHours.sun.open.field')).toHaveCount(0);
  await fill(page, 'repair.storeHours.fri.open', '13.00');
  await shoot(page, 'per-day', true);
  await tap(page, 'repair.storeHours.primary');
  await expect(toast(page)).toBeVisible();
  await expect(page.getByTestId('repair.storeHours.fri.open.field')).toHaveValue('13.00');
  await shoot(page, 'saved');
});

test('closed dates are added, the bookings on them are called, and taken away again', async ({
  page,
}) => {
  await openHours(page);
  await tap(page, 'repair.storeHours.add');
  await shoot(page, 'closure-empty');
  await tap(page, 'repair.storeHours.closure.from.field');
  await tap(page, 'repair.storeHours.closure.from.month.day.22');
  await fill(page, 'repair.storeHours.closure.note', 'Acara keluarga');
  // Two customers come at 10.00 tomorrow.
  await expect(page.getByTestId('repair.storeHours.closure.affected')).toBeVisible();
  await shoot(page, 'closure', true);
  await tap(page, 'repair.storeHours.closure.primary');
  await expect(page.getByTestId('repair.storeHours.closure.2026-07-22')).toContainText(
    'Acara keluarga',
  );
  await expect(page.getByTestId('repair.storeHours.booked')).toBeVisible();
  await page.getByTestId('repair.storeHours.closure.2026-07-22').scrollIntoViewIfNeeded();
  await shoot(page, 'closures');

  await tap(page, 'repair.storeHours.back');
  await tap(page, 'settings-screen.back');
  await toServisan(page);
  await tap(page, 'repair.sections.bookings');
  await tap(page, 'repair.bookings.filter.upcoming');
  await expect(page.getByTestId('repair.bookings.row.b-3')).toContainText('Toko tutup');
  await page.getByTestId('repair.bookings.row.b-4').scrollIntoViewIfNeeded();
  // Nobody can be written to without a number: the time is what is left to change.
  await expect(page.getByTestId('repair.bookings.row.b-4.act')).toContainText('Ubah');
  await shoot(page, 'bookings-closed');
  await tap(page, 'repair.bookings.row.b-3');
  await shoot(page, 'booking-closed');
  await tap(page, 'repair.bookings.booking.back');
  // A new one is not offered tomorrow, and another day that is closed says so.
  await tap(page, 'repair.bookings.new');
  await expect(page.getByTestId('repair.bookings.form.day.tomorrow')).toHaveCount(0);
  await shoot(page, 'booking-form');
  await tap(page, 'repair.bookings.form.day.other');
  await shoot(page, 'booking-form-other-day');
  await tap(page, 'repair.bookings.form.date.month.day.22');
  await expect(page.getByTestId('repair.bookings.form.closedDay')).toContainText(
    'Besok: toko tutup',
  );
  // The day picked stays under "Hari lain", where another is picked.
  await expect(page.getByTestId('repair.bookings.form.date')).toBeVisible();
  await shoot(page, 'booking-form-closed-day');
});

test('a closed date is taken away after it is confirmed', async ({ page }) => {
  await openHours(page);
  await tap(page, 'repair.storeHours.add');
  await tap(page, 'repair.storeHours.closure.from.field');
  await tap(page, 'repair.storeHours.closure.from.month.day.24');
  await tap(page, 'repair.storeHours.closure.to.field');
  await tap(page, 'repair.storeHours.closure.to.month.day.26');
  await tap(page, 'repair.storeHours.closure.primary');
  await tap(page, 'repair.storeHours.remove.2026-07-24');
  await shoot(page, 'remove');
  await tap(page, 'repair.storeHours.remove.confirm');
  await expect(page.getByTestId('repair.storeHours.none')).toBeVisible();
});
