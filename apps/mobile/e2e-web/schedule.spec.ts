/**
 * Jadwal on the phone screens: the week as seven days, the chosen day's people, one day swapped, the
 * store put on shifts, leave recorded and taken away, and someone's whole week. A screenshot per step
 * into `artifacts/schedule/`, each checked against the design guide.
 */
import type { Page } from '@playwright/test';

import { expect, sheetUp, shoot as check, test } from './qa';

// The store's own clock (WIT), so times read as the store sees them.
test.use({ timezoneId: 'Asia/Jayapura' });

const shoot = (page: Page, name: string) => check(page, 'schedule', name);
const tap = (page: Page, testID: string) =>
  page.getByTestId(testID).filter({ visible: true }).first().click();
const fill = (page: Page, testID: string, value: string) =>
  page.getByTestId(`${testID}.field`).first().fill(value);

async function openSchedule(page: Page, role: string): Promise<void> {
  await page.goto(`/?screen=repair&state=${role}`);
  await expect(page.getByTestId('shell-tabs.kas').first()).toBeVisible();
  await page.getByTestId('ui.avatarButton').filter({ visible: true }).first().click();
  await tap(page, 'account-menu-team');
  await tap(page, 'team.sections.schedule');
  await expect(page.getByTestId('pay.week.person.u-budi')).toBeVisible();
}

test('the week, a day swapped, shifts and leave', async ({ page }) => {
  await openSchedule(page, 'owner');
  await shoot(page, '01-week');
  // Sunday (the demo's 26 July) Budi is off.
  await tap(page, 'pay.week.days.6');
  await expect(page.getByTestId('pay.week.person.u-budi')).toContainText('Libur');
  // Thursday he swaps, and so does Maria: nobody is left for the repairs.
  await tap(page, 'pay.week.days.3');
  for (const who of ['u-budi', 'u-maria']) {
    await tap(page, `pay.week.person.${who}`);
    await tap(page, 'pay.week.form.status.off');
    if (who === 'u-budi') await shoot(page, '02-day');
    await tap(page, 'pay.week.form.primary');
    await expect(page.getByTestId(`pay.week.person.${who}`)).toContainText('Hanya');
  }
  await expect(page.getByTestId('pay.week.side.repair')).toContainText('tidak ada');
  await shoot(page, '03-uncovered');

  // Back to work that day, until 15.00: the evening has nobody for the repairs.
  await tap(page, 'pay.week.person.u-budi');
  await expect(page.getByTestId('pay.week.form.usually')).toContainText('Biasanya masuk 08.00');
  await tap(page, 'pay.week.form.status.works');
  await tap(page, 'pay.week.form.end.add');
  await fill(page, 'pay.week.form.end', '07.00');
  await shoot(page, '04-bad-end');
  await fill(page, 'pay.week.form.end', '15.00');
  await tap(page, 'pay.week.form.primary');
  await expect(page.getByTestId('pay.week.side.repair')).toContainText('22.00');
  await shoot(page, '05-shift');

  // The whole week, where the store on shifts is asked when they go home.
  await tap(page, 'pay.week.person.u-siti');
  await tap(page, 'pay.week.form.week');
  await shoot(page, '06-person-week');
  await tap(page, 'pay.schedule.form.mode.perDay');
  await page.getByTestId('pay.schedule.form.end.mon').scrollIntoViewIfNeeded();
  await shoot(page, '07-per-day');
  await fill(page, 'pay.schedule.form.time.sat', '99');
  await page.getByTestId('pay.schedule.form.off').scrollIntoViewIfNeeded();
  await tap(page, 'pay.schedule.form.showMissing');
  await expect(page.getByTestId('pay.schedule.form.time.sat').first()).toBeInViewport({ ratio: 1 });
  await fill(page, 'pay.schedule.form.time.sat', '10.00');
  await tap(page, 'pay.schedule.form.primary');
  await expect(page.getByTestId('toast').filter({ visible: true }).last()).toContainText(
    'Jadwal Siti',
  );

  // Leave from the day, then seen and taken away from it.
  await tap(page, 'pay.week.person.u-siti');
  await tap(page, 'pay.week.form.leave');
  await page.getByTestId('pay.leave').getByText('Sakit', { exact: true }).click();
  await tap(page, 'pay.leave.primary');
  await expect(page.getByTestId('pay.week.person.u-siti')).toContainText('Sakit');
  await tap(page, 'pay.week.person.u-siti');
  await sheetUp(page, 'pay.week.seen');
  await shoot(page, '08-leave');
  await tap(page, 'pay.week.seen.remove');
  await tap(page, 'pay.week.seen.removeConfirm.confirm');
  await expect(page.getByTestId('pay.week.person.u-siti')).toContainText('08.00');

  // The week before is read, not changed.
  await tap(page, 'pay.week.period.previous');
  await expect(page.getByTestId('pay.week.thisWeek')).toBeVisible();
  await shoot(page, '09-last-week');
});

test('a Manajer never changes their own day', async ({ page }) => {
  await openSchedule(page, 'manager');
  await tap(page, 'pay.week.person.u-maria');
  await expect(page.getByTestId('pay.week.form')).toHaveCount(0);
  await tap(page, 'pay.week.person.u-budi');
  await expect(page.getByTestId('pay.week.form').first()).toBeVisible();
});
