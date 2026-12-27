/**
 * Mulai on the phone over the demo: a Kasir's four jobs and a Teknisi's work, each opening its place on
 * that job and coming back here. Screenshots go to `artifacts/<project>/start/`.
 *
 * HONEST CEILING: a browser approximation of the phone; which jobs a person has is unit tested
 * (packages/modules/test/place-map.test.ts), and what comes first (repair-start.test.ts).
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';

const shoot = (page: Page, name: string) => check(page, 'start', name);
const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const fill = (page: Page, testID: string, text: string) =>
  page.getByTestId(`${testID}.field`).first().fill(text);
/** The board's servisan, told from the parts of a row by the customer each names once. */
const rows = (page: Page) => page.getByTestId(/^repair\.board\.row\.[^.]+\.customer$/);
const back = (page: Page) =>
  page.getByRole('button', { name: 'Kembali' }).filter({ visible: true }).first().click();

test('a Kasir opens on Mulai; each job opens on itself and comes back', async ({ page }) => {
  await page.goto('/?screen=repair&state=counter');
  const start = page.getByTestId('repair.start');
  await expect(start).toContainText('Halo, Siti');
  await expect(page.getByTestId('repair.start.handover.ready')).toContainText('HP siap');
  await shoot(page, 'kasir');

  // Terima HP is the intake; backed out of, it is Mulai again.
  await tap(page, 'repair.start.receive');
  await expect(page.getByTestId('repair.intake.customer.name').first()).toBeVisible();
  await back(page);
  await expect(start).toBeVisible();

  // Serahkan HP is the board on the phones ready for their owners, as many as Mulai said.
  await expect(page.getByTestId('repair.start.handover.ready')).toContainText('5 HP siap');
  await tap(page, 'repair.start.handover');
  await expect(rows(page)).toHaveCount(5);
  await tap(page, 'shell-tabs.start');

  await tap(page, 'repair.start.sell');
  await expect(page.getByTestId('sales.sell').first()).toBeVisible();
  await tap(page, 'shell-tabs.start');
});

test('Mulai says who has not clocked in yet, and opens Absen', async ({ page }) => {
  await page.goto('/?screen=repair&state=counter');
  const line = page.getByTestId('pay.clockReminder');
  await expect(line).toContainText('Belum absen hari ini');
  await line.getByRole('button', { name: 'Absen', exact: true }).click();
  await expect(page.getByTestId('pay.clock').first()).toBeVisible();
});

test('Barang datang lists what is on the way, and counting one in takes it off', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=counter');
  await expect(page.getByTestId('repair.start.arrived')).toContainText('ditunggu');
  await tap(page, 'repair.start.arrived');
  await expect(page.getByTestId('purchasing.arrivals').first()).toBeVisible();
  const lines = page.getByTestId(/^purchasing\.arrivals\.row\.[^.]+$/);
  const before = await lines.count();
  await shoot(page, 'arrivals');

  // Opened and left, the list is there again; from the list, Mulai.
  const orders = page.getByTestId('purchasing.arrivals.orders');
  await orders
    .getByTestId(/^purchasing\.arrivals\.row\.[^.]+$/)
    .first()
    .click();
  await expect(page.getByTestId('purchasing.receive').first()).toBeVisible();
  await shoot(page, 'arrivals-receive');
  await back(page);
  await expect(lines).toHaveCount(before);

  await orders
    .getByTestId(/^purchasing\.arrivals\.row\.[^.]+$/)
    .first()
    .click();
  await page.getByTestId('purchasing.receive.primary').last().click();
  await expect(lines).toHaveCount(before - 1);
  await shoot(page, 'arrivals-received');
  await back(page);
  await expect(page.getByTestId('repair.start')).toBeVisible();
});

test('Tutup kas from Mulai counts the drawer, and Mulai then says it is done', async ({ page }) => {
  await page.goto('/?screen=repair&state=counter');
  await tap(page, 'repair.start.closeKas');
  await expect(page.getByTestId('money.count.counted').first()).toBeVisible();
  // Left without counting, it is Mulai again and still to do.
  await back(page);
  await expect(page.getByTestId('repair.start')).toBeVisible();
  await expect(page.getByTestId('repair.start.closeKas.counted')).toHaveCount(0);

  await tap(page, 'repair.start.closeKas');
  await fill(page, 'money.count.counted', '1000');
  await tap(page, 'money.count.primary');
  await tap(page, 'money.count.recount');
  await fill(page, 'money.count.counted', '2000');
  await tap(page, 'money.count.primary');
  await fill(page, 'money.count.note', 'Uang kecil di laci belakang');
  await tap(page, 'money.count.primary');
  await expect(page.getByTestId('repair.start.closeKas.counted')).toContainText('Sudah, pukul');
  await shoot(page, 'kasir-kas-done');
});

test('a Teknisi sees the servisan to repair now, and takes the next one', async ({ page }) => {
  await page.goto('/?screen=repair&state=technician');
  await expect(page.getByTestId('repair.start.now')).toContainText('Kerjakan sekarang');
  await shoot(page, 'teknisi');
  await tap(page, 'repair.start.now.open');
  await expect(page.getByTestId('repair.ticket').filter({ visible: true }).first()).toBeVisible();
  await back(page);
  await expect(page.getByTestId('repair.start')).toBeVisible();

  await tap(page, 'repair.start.take');
  await expect(page.getByTestId('repair.ticket').filter({ visible: true }).first()).toBeVisible();
  // Taken from Mulai, its page says so and takes it back.
  await expect(page.getByTestId('toast.action').filter({ visible: true })).toBeVisible();
  await shoot(page, 'teknisi-taken');
  await back(page);
  // More than one servisan is theirs now, so the whole list is one press away.
  await expect(page.getByTestId('repair.start.mine')).toContainText('2 HP');
  await shoot(page, 'teknisi-took-one');
  await tap(page, 'repair.start.mine');
  await expect(rows(page)).toHaveCount(2);
});

test('on a short phone the last job is scrolled to', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 520 });
  await page.goto('/?screen=repair&state=counter');
  const last = page.getByTestId('repair.start.closeKas');
  await last.scrollIntoViewIfNeeded();
  const tabs = await page.getByTestId('shell-tabs').boundingBox();
  const tile = await last.boundingBox();
  // Above the tabs, which stay at the bottom of the phone.
  expect(tabs!.y + tabs!.height).toBeCloseTo(520, 0);
  expect(tile!.y + tile!.height).toBeLessThanOrEqual(tabs!.y);
});
