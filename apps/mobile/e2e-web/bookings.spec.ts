/**
 * "Janji" on the phone over the demo: today's bookings on the board and in the list, a new booking,
 * one changed, one who did not come, one cancelled, and the customer taken in from their booking.
 * Screenshots go to `artifacts/<project>/bookings/`, each checked against the design guide.
 *
 * HONEST CEILING: a browser approximation of the phone. WhatsApp opening is device QA; the rules
 * are unit tested (packages/modules/test/repair-bookings.test.ts).
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { toServisan } from './shell.js';

// The demo's own clock: the hours still open today are counted from it.
const DEMO_NOW = Date.UTC(2026, 6, 21, 3, 0, 0);

test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: DEMO_NOW });
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
});

const shoot = (page: Page, name: string, fullPage = false) =>
  check(page, 'bookings', name, { fullPage });
const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const fill = (page: Page, testID: string, text: string) =>
  page.getByTestId(`${testID}.field`).first().fill(text);

test('the board says who comes today, and the list has every day', async ({ page }) => {
  await expect(page.getByTestId('repair.board.today')).toContainText(
    /1\spermintaan\sjanji, 2\sjanji\shari\sini/,
  );
  // Counted on Servisan too, for staff who are in another place.
  await expect(page.getByTestId('shell-tabs.repair.count').first()).toHaveText('3');
  await shoot(page, 'board-today');

  // Only over the open work: a list picked for something else is not pushed down by it.
  await tap(page, 'repair.board.views.pickup');
  await expect(page.getByTestId('repair.board.today')).toHaveCount(0);
  await tap(page, 'repair.board.views.active');
  await tap(page, 'repair.board.today');
  const list = page.getByTestId('repair.bookings');
  // Customers who asked on the store's page wait for an answer, so theirs come first.
  await expect(page.getByTestId('repair.bookings.row.b-8')).toContainText('Ruth Wanimbo');
  await shoot(page, 'requests');
  await tap(page, 'repair.bookings.filter.upcoming');
  await expect(list).toContainText('Hari ini');
  await expect(list).toContainText('Besok');
  await shoot(page, 'list');

  await fill(page, 'repair.bookings.search', 'markus');
  await expect(page.getByTestId('repair.bookings.row.b-2')).toBeVisible();
  await expect(page.getByTestId('repair.bookings.row.b-1')).toHaveCount(0);
  await fill(page, 'repair.bookings.search', '');

  await tap(page, 'repair.bookings.filter.missed');
  await expect(page.getByTestId('repair.bookings.row.b-6')).toContainText('Hubungi');
  await shoot(page, 'missed');
  await tap(page, 'repair.bookings.filter.done');
  await expect(page.getByTestId('repair.bookings.row.b-7')).toContainText('Dibatalkan');
  await shoot(page, 'history');
});

test('a booking is made: the hour, who comes, and which phone', async ({ page }) => {
  await tap(page, 'repair.sections.bookings');
  await tap(page, 'repair.bookings.new');
  await shoot(page, 'form-empty');
  await tap(page, 'repair.bookings.form.primary');
  await expect(page.getByTestId('repair.bookings.form.hour.error')).toBeVisible();
  await shoot(page, 'form-problems');

  await tap(page, 'repair.bookings.form.day.tomorrow');
  // Two customers already come at 10.00 tomorrow.
  await expect(page.getByTestId('repair.bookings.form.hour.10.00')).toContainText('2 orang');
  await tap(page, 'repair.bookings.form.hour.11.00');
  await shoot(page, 'form-hours');
  await tap(page, 'repair.bookings.form.primary');
  await expect(page.getByTestId('repair.bookings.form.step.who')).toBeVisible();
  await fill(page, 'repair.bookings.form.customer.name', 'Naomi Tabuni');
  await fill(page, 'repair.bookings.form.customer.phone', '081344229900');
  await shoot(page, 'form-customer');
  await tap(page, 'repair.bookings.form.primary');
  // Refused until the phone and the problem are known.
  await tap(page, 'repair.bookings.form.primary');
  await shoot(page, 'form-phone-problems');
  await fill(page, 'repair.bookings.form.device.model', 'Redmi 9');
  await fill(page, 'repair.bookings.form.device.brand', 'Xiaomi');
  await fill(page, 'repair.bookings.form.condition.complaint', 'Layar gelap');
  await tap(page, 'repair.bookings.form.condition.repairType.screen');
  await shoot(page, 'form-filled');
  await tap(page, 'repair.bookings.form.primary');
  await expect(page.getByTestId('toast').filter({ visible: true })).toContainText('Naomi Tabuni');
  // It opens as saved, and is among the days ahead.
  await expect(page.getByTestId('repair.bookings.booking.when')).toContainText('Besok jam 11.00');
  await shoot(page, 'saved');
  await tap(page, 'repair.bookings.booking.back');
  await expect(page.getByTestId('repair.bookings')).toContainText('Naomi Tabuni');
});

test('a half-filled booking asks before it is left', async ({ page }) => {
  await tap(page, 'repair.sections.bookings');
  await tap(page, 'repair.bookings.new');
  await tap(page, 'repair.bookings.form.day.other');
  // No day is taken for them: the month is open and no hour is offered yet.
  await expect(page.getByTestId('repair.bookings.form.hour')).toHaveCount(0);
  await tap(page, 'repair.bookings.form.primary');
  await shoot(page, 'form-other-day');
  await tap(page, 'repair.bookings.form.date.month.day.24');
  await tap(page, 'repair.bookings.form.hour.10.00');
  await shoot(page, 'form-other-day-picked');
  // Back goes to the step before, and only leaves from the first.
  await tap(page, 'repair.bookings.form.primary');
  await tap(page, 'repair.bookings.form.back');
  await expect(page.getByTestId('repair.bookings.form.step.when')).toBeVisible();
  await tap(page, 'repair.bookings.form.back');
  await expect(page.getByTestId('repair.bookings.form.discard')).toBeVisible();
  await shoot(page, 'form-discard');
  await tap(page, 'repair.bookings.form.discard.confirm');
  await expect(page.getByTestId('repair.bookings.new')).toBeVisible();
});

test('the days take a press only once they are in place', async ({ page }) => {
  await tap(page, 'repair.sections.bookings');
  // The row as it is first drawn, before its labels are measured and its cells move.
  await page.evaluate(() => {
    const seen = new MutationObserver(() => {
      const cell = document.querySelector('[data-testid="repair.bookings.form.day.other"]');
      if (cell === null) return;
      seen.disconnect();
      const { left, top, width, height } = cell.getBoundingClientRect();
      const under = document.elementFromPoint(left + width / 2, top + height / 2);
      document.body.dataset['firstLeft'] = String(left);
      document.body.dataset['firstPressable'] = String(cell.contains(under));
    });
    seen.observe(document.body, { childList: true, subtree: true });
  });
  await tap(page, 'repair.bookings.new');
  await tap(page, 'repair.bookings.form.day.other');
  await expect(page.getByTestId('repair.bookings.form.date')).toBeVisible();
  const box = (await page.getByTestId('repair.bookings.form.day.other').boundingBox())!;
  const body = page.locator('body');
  expect(Number(await body.getAttribute('data-first-left'))).toBeLessThan(box.x - 10);
  await expect(body).toHaveAttribute('data-first-pressable', 'false');
});

test('one opened is changed, one who did not come is booked again, one is cancelled', async ({
  page,
}) => {
  await tap(page, 'repair.sections.bookings');
  await tap(page, 'repair.bookings.filter.upcoming');
  await tap(page, 'repair.bookings.row.b-1');
  await shoot(page, 'booking');
  await tap(page, 'repair.bookings.booking.more.open');
  await shoot(page, 'booking-more');
  await tap(page, 'repair.bookings.booking.more.change');
  await shoot(page, 'change');
  await tap(page, 'repair.bookings.form.hour.15.00');
  await tap(page, 'repair.bookings.form.primary');
  await expect(page.getByTestId('repair.bookings.booking.when')).toContainText('15.00');
  // Moved, so the reminder already sent no longer holds.
  await expect(page.getByTestId('repair.bookings.booking')).not.toContainText('Sudah diingatkan');
  // The customer is told the new hour.
  await expect(page.getByTestId('repair.bookings.booking.tellMoved')).toBeVisible();
  await shoot(page, 'moved');

  await tap(page, 'repair.bookings.booking.cancel');
  await shoot(page, 'cancel');
  await tap(page, 'repair.bookings.booking.cancelConfirm.confirm');
  await expect(page.getByTestId('repair.bookings.row.b-2')).toBeVisible();
  await expect(page.getByTestId('repair.bookings.row.b-1')).toHaveCount(0);

  await tap(page, 'repair.bookings.filter.missed');
  await tap(page, 'repair.bookings.row.b-6');
  // The note about the booking cancelled before does not follow onto this one.
  await expect(page.getByTestId('toast').filter({ visible: true })).toHaveCount(0);
  await expect(page.getByTestId('repair.bookings.booking.remind')).toContainText('Hubungi');
  await shoot(page, 'booking-missed');
  await tap(page, 'repair.bookings.booking.more.open');
  await tap(page, 'repair.bookings.booking.more.rebook');
  await tap(page, 'repair.bookings.form.day.tomorrow');
  await tap(page, 'repair.bookings.form.hour.09.00');
  await tap(page, 'repair.bookings.form.primary');
  await expect(page.getByTestId('repair.bookings.booking.when')).toContainText('Besok jam 09.00');
});

test('a customer who comes is taken in from their booking', async ({ page }) => {
  await tap(page, 'repair.sections.bookings');
  await tap(page, 'repair.bookings.filter.upcoming');
  await tap(page, 'repair.bookings.row.b-1.act');
  await expect(page.getByTestId('repair.intake.booking')).toBeVisible();
  await expect(page.getByTestId('repair.intake.customer.name.field')).toHaveValue('Yohana Wenda');
  await shoot(page, 'intake-from-booking');
  await tap(page, 'repair.intake.primary');
  await expect(page.getByTestId('repair.intake.device.model.field')).toHaveValue('Galaxy A14');
  await tap(page, 'repair.intake.primary');
  await expect(page.getByTestId('repair.intake.condition.complaint.field')).toHaveValue(
    'Layar retak, sentuhan tidak jalan',
  );
});

test('a customer who asked on the store page is answered', async ({ page, context }) => {
  // WhatsApp opens in a tab of its own; its pages never load here.
  await context.route(/wa\.me|whatsapp/, (route) => route.fulfill({ body: 'WhatsApp' }));
  await tap(page, 'repair.sections.bookings');
  await tap(page, 'repair.bookings.row.b-8');
  await shoot(page, 'request');
  await tap(page, 'repair.bookings.booking.propose');
  await expect(page.getByTestId('repair.bookings.propose')).toContainText('13.00');
  await tap(page, 'repair.bookings.propose.primary');
  await shoot(page, 'propose-problems');
  await tap(page, 'repair.bookings.propose.day.tomorrow');
  await tap(page, 'repair.bookings.propose.hour.15.00');
  await shoot(page, 'propose');
  await tap(page, 'repair.bookings.propose.primary');
  await expect(page.getByTestId('repair.bookings.booking.when')).toContainText('15.00');
  await shoot(page, 'proposed');
  // The customer says yes, and it is a booking like any other.
  await tap(page, 'repair.bookings.booking.confirm');
  await expect(page.getByTestId('repair.bookings.booking.remind')).toBeVisible();
  await shoot(page, 'agreed');
  await tap(page, 'repair.bookings.booking.back');

  await tap(page, 'repair.bookings.row.b-9');
  await shoot(page, 'request-proposed');
  await tap(page, 'repair.bookings.booking.cancel');
  await shoot(page, 'decline');
  await tap(page, 'repair.bookings.booking.cancelConfirm.confirm');
  // Told already, and once more if WhatsApp was closed before it was sent.
  await expect(page.getByTestId('repair.bookings.booking.resend')).toBeVisible();
  await shoot(page, 'declined');
  await tap(page, 'repair.bookings.booking.back');
  await expect(page.getByTestId('repair.bookings.row.b-9')).toHaveCount(0);
});

test('the store page is shared, replaced and turned off', async ({ page }) => {
  await tap(page, 'repair.sections.bookings');
  await tap(page, 'repair.bookings.openLink');
  await expect(page.getByTestId('repair.bookings.link.url')).toContainText('/j/');
  const first = await page.getByTestId('repair.bookings.link.url').textContent();
  await shoot(page, 'link');
  await tap(page, 'repair.bookings.link.replace');
  await shoot(page, 'link-replace');
  await tap(page, 'repair.bookings.link.confirm.confirm');
  await expect(page.getByTestId('repair.bookings.link.url')).not.toHaveText(first ?? '');
  await tap(page, 'repair.bookings.link.turnOff');
  await tap(page, 'repair.bookings.link.confirm.confirm');
  await expect(page.getByTestId('repair.bookings.link.url')).toHaveCount(0);
  await shoot(page, 'link-off');
  await tap(page, 'repair.bookings.link.primary');
  await expect(page.getByTestId('repair.bookings.link.url')).toBeVisible();
});

test('the sparepart a booking needs is picked, and asked for from the store it comes from', async ({
  page,
}) => {
  await tap(page, 'repair.sections.bookings');
  await tap(page, 'repair.bookings.filter.upcoming');
  await expect(page.getByTestId('repair.bookings.row.b-2')).toContainText('Sparepart belum ada');
  await tap(page, 'repair.bookings.row.b-2');
  await expect(page.getByTestId('repair.bookings.booking.part.standing')).toContainText(
    'Belum ada',
  );
  await shoot(page, 'part-missing', true);
  await tap(page, 'repair.bookings.booking.part.ask');
  await expect(page.getByTestId('repair.bookings.booking.part.standing')).toContainText(
    'Sedang ditunggu',
  );
  await expect(page.getByTestId('repair.bookings.booking.part.ask')).toHaveCount(0);
  await shoot(page, 'part-asked', true);

  await tap(page, 'repair.bookings.booking.part.pick');
  await expect(page.getByTestId('repair.bookings.booking.pick')).toBeVisible();
  await shoot(page, 'part-pick');
  await page
    .getByTestId('repair.bookings.booking.pick')
    .getByText(/Konektor cas Type-\u2060?C universal/)
    .first()
    .click();
  await expect(page.getByTestId('repair.bookings.booking.part.standing')).toContainText(
    'Sudah ada',
  );
  await shoot(page, 'part-here', true);

  await tap(page, 'repair.bookings.booking.more.open');
  await shoot(page, 'part-more');
  await page.getByText('Hapus sparepart').click();
  await expect(page.getByTestId('repair.bookings.booking.part.standing')).toHaveCount(0);
  await expect(page.getByTestId('repair.bookings.booking.part')).toContainText('Belum dipilih');
});
