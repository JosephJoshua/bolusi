/**
 * The repair flows driven through the real screens in a browser, over the in-memory demo runtime
 * (`packages/modules/src/repair/demo.tsx`): each test taps through a flow the way a counter person or technician
 * would and asserts what the screen shows, with a screenshot per flow into `artifacts/repair/`.
 *
 * HONEST CEILING: a browser approximation of the phone screens. Device QA (camera, signature pad,
 * hardware back, keyboard) still happens on a real Android and iOS device.
 */
import path from 'node:path';

import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { toServisan, openView } from './shell.js';

type Role = 'owner' | 'counter' | 'technician' | 'storeOwner' | 'manager';

async function open(page: Page, role: Role): Promise<void> {
  await page.goto(`/?screen=repair&state=${role}`);
  await toServisan(page);
}

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const fill = (page: Page, testID: string, text: string) =>
  page.getByTestId(`${testID}.field`).fill(text);

const shoot = (page: Page, name: string) => check(page, 'repair', name);
const ARTIFACTS = path.join(__dirname, 'artifacts', 'repair');

/** Press a drag handle and move it, in small steps like a finger, onto another row's handle. */
async function drag(
  page: Page,
  from: string,
  onto: string,
  options: { shoot?: string } = {},
): Promise<void> {
  const a = await page.getByTestId(from).boundingBox();
  const b = await page.getByTestId(onto).boundingBox();
  if (a === null || b === null) throw new Error('drag handles not on screen');
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2 - 4, { steps: 12 });
  if (options.shoot !== undefined) {
    // The other rows slide aside over 150 ms; picture them where they come to rest.
    await page.waitForTimeout(300);
    await shoot(page, options.shoot);
  }
  await page.mouse.up();
}

/** Draw a lock pattern through the given dots with the mouse, like a finger on the pad. */
async function drawPattern(page: Page, testID: string, dots: readonly number[]): Promise<void> {
  const centres = [];
  for (const dot of dots) {
    const box = (await page.getByTestId(`${testID}.dot.${dot}`).boundingBox())!;
    centres.push({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
  }
  await page.mouse.move(centres[0]!.x, centres[0]!.y);
  await page.mouse.down();
  for (const point of centres.slice(1)) await page.mouse.move(point.x, point.y, { steps: 8 });
  await page.mouse.up();
}

/** The keys of a ReorderableList's rows, top to bottom. */
async function order(page: Page, listTestID: string): Promise<string[]> {
  const prefix = `${listTestID}.item.`;
  const ids = await page
    .locator(`[data-testid^="${prefix}"]`)
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-testid') ?? ''));
  return ids.map((id) => id.slice(prefix.length));
}

/** Tick every line of the handover checklist, as the counter does with the customer. */
async function tickHandoverChecks(page: Page): Promise<void> {
  const lines = page.getByTestId('repair.handover.checkList').getByRole('checkbox');
  await expect(lines.first()).toBeVisible();
  for (const line of await lines.all()) await line.click();
}

/** A new or handed-over ticket opens on the customer's slip first; skip printing it. */
async function skipSlip(page: Page): Promise<void> {
  await expect(page.getByTestId('repair.print')).toBeVisible();
  await tap(page, 'repair.print.back');
}

/** Pay the handover's line in cash: no method is picked until the counter picks one. */
const payCash = (page: Page) => tap(page, 'repair.handover.pay.line0.method.cash');

test("a servisan lists the customer's other servisan, each a tap away", async ({ page }) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.row.t-1');
  const past = page.getByTestId('repair.ticket.pastRepairs');
  await past.scrollIntoViewIfNeeded();
  await expect(past).toContainText('Oppo A57');
  await expect(past).toContainText('Baterai cepat habis');
  await shoot(page, 'past-repairs');
  await tap(page, 'repair.ticket.pastRepairs.row.t-10');
  await expect(page.getByTestId('repair.ticket.device')).toContainText('A57');
  await expect(page.getByTestId('repair.ticket.pastRepairs')).toContainText('Galaxy A14');
});

test('a misspelled name finds the ticket', async ({ page }) => {
  await open(page, 'counter');
  await fill(page, 'repair.board.search', 'yohanes wenda');
  await expect(page.getByTestId('repair.board.row.t-1')).toBeVisible();
  await expect(page.getByTestId('repair.board.row.t-2')).toHaveCount(0);
  await shoot(page, 'search');
});

test('the counter takes a repair in and lands on the new ticket', async ({ page }) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.newIntake');
  await fill(page, 'repair.intake.customer.name', 'Ester Mandacan');
  await tap(page, 'repair.intake.primary');
  // The catalog knows the A58: its brand fills in and its colours are offered.
  await fill(page, 'repair.intake.device.model', 'A58');
  await expect(page.getByTestId('repair.intake.device.brand.field')).toHaveValue('Oppo');
  await tap(page, 'repair.intake.device.colour.Glowing Black');
  await expect(page.getByTestId('repair.intake.device.color.field')).toHaveValue('Glowing Black');
  await shoot(page, 'device-autofill');
  // The screen lock is drawn the way the customer draws it; 1 to 7 passes over 4 and takes it in.
  await tap(page, 'repair.intake.device.lock.kind.pattern');
  const pad = page.getByTestId('repair.intake.device.lock.pattern');
  await pad.scrollIntoViewIfNeeded();
  // "Pola" chosen with nothing drawn does not move on as if there were no lock.
  await tap(page, 'repair.intake.primary');
  await expect(page.getByTestId('repair.intake.device.lock.pattern.hint')).toHaveText(
    'Isi kunci layar, atau pilih Tidak ada.',
  );
  await drawPattern(page, 'repair.intake.device.lock.pattern', [1, 2]);
  await expect(page.getByTestId('repair.intake.device.lock')).toContainText('minimal 4 titik');
  await drawPattern(page, 'repair.intake.device.lock.pattern', [1, 7, 8, 9]);
  await expect(pad).toHaveAttribute('aria-label', 'Pola kunci layar: 1-4-7-8-9');
  await shoot(page, 'device-pattern');
  await tap(page, 'repair.intake.primary');
  await fill(page, 'repair.intake.condition.complaint', 'Mati total');
  // What the store's past servisan of this phone with a like complaint turned out to be: a press
  // picks that repair, another takes it back.
  await expect(page.getByTestId('repair.intake.condition.hint.noPower')).toContainText(
    '6 servisan · biasanya Rp 150.000',
  );
  await tap(page, 'repair.intake.condition.hint.noPower');
  const hintBox = page.getByTestId('repair.intake.condition.hint.noPower.box');
  await expect(hintBox).not.toBeEmpty();
  await shoot(page, 'intake-hints');
  await tap(page, 'repair.intake.condition.hint.noPower');
  await expect(hintBox).toBeEmpty();
  await tap(page, 'repair.intake.condition.restOk');
  await tap(page, 'repair.intake.primary');
  // The primary action walks round the phone, one missing shot per tap.
  for (let shot = 0; shot < 6; shot += 1) await tap(page, 'repair.intake.primary');
  await expect(page.getByTestId('repair.intake.primary')).toHaveText('Lanjut');
  await tap(page, 'repair.intake.primary');
  await fill(page, 'repair.intake.price.description.0', 'LCD A58');
  await fill(page, 'repair.intake.price.amount.0', '650000');
  await expect(page.getByTestId('repair.intake.price.amount.0.field')).toHaveValue('650.000');
  await tap(page, 'repair.intake.primary');
  await expect(page.getByTestId('repair.intake.review.total')).toHaveText('Rp 650.000');
  await expect(page.getByTestId('repair.intake.review.devicePhoto.image')).toBeVisible();
  await shoot(page, 'intake-review');
  await tap(page, 'repair.intake.primary');
  await skipSlip(page);
  await expect(page.getByTestId('repair.ticket.customer')).toContainText('Ester Mandacan');
  await expect(page.getByTestId('repair.ticket.devicePhoto.image')).toBeVisible();
  // Unassigned, picking a technician is the counter's next step.
  await expect(page.getByTestId('repair.ticket.action.assign')).toBeVisible();
  await shoot(page, 'intake-ticket');
  // The pattern stays hidden until asked for, then reads in order and is drawn out.
  await expect(page.getByTestId('repair.ticket.passcode')).toHaveText('••••');
  await tap(page, 'repair.ticket.passcode.toggle');
  await expect(page.getByTestId('repair.ticket.passcode')).toHaveText(/^1\D+4\D+7\D+8\D+9$/);
  await page.getByTestId('repair.ticket.passcode.pattern').scrollIntoViewIfNeeded();
  await shoot(page, 'ticket-pattern');
  // The picker lists the store's technicians with their loads, not an error.
  await tap(page, 'repair.ticket.action.assign');
  await expect(page.locator('[data-testid^="repair.assign.row."]').first()).toBeVisible();
  await expect(page.getByTestId('repair.assign.items.error')).toHaveCount(0);
});

/** About what a phone shows above its on-screen keyboard; the browser has no keyboard to open. */
const KEYBOARD_UP = { width: 390, height: 520 };

test('the IMEI is scanned from the box instead of typed', async ({ page }) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.newIntake');
  await fill(page, 'repair.intake.customer.name', 'Ester Mandacan');
  await tap(page, 'repair.intake.primary');
  // The demo camera reads a dual-SIM box's QR code: the field takes IMEI 1 from it.
  await tap(page, 'repair.intake.device.scanImei');
  await expect(page.getByTestId('repair.intake.device.imei.field')).toHaveValue('356789104455660');
  await shoot(page, 'imei-scanned');
  // Pasting the IMEI with its label keeps the IMEI alone.
  await fill(page, 'repair.intake.device.imei', 'IMEI: 351234567890124');
  await expect(page.getByTestId('repair.intake.device.imei.field')).toHaveValue('351234567890124');
});

test('typing a model suggests catalog phones with their picture', async ({ page }) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.newIntake');
  await fill(page, 'repair.intake.customer.name', 'Ester Mandacan');
  await tap(page, 'repair.intake.primary');
  // Tapping the model field opens the keyboard, and the field moves to the top so the suggestions
  // fit under it. The field (label included) settles just under the header. Wait for the scroll to
  // end first: a scripted focus, as `fill` does, cuts a browser's smooth scroll short (typing on a
  // phone does not).
  await expect(page.getByTestId('repair.intake.device.model.field')).not.toBeFocused();
  await page.setViewportSize(KEYBOARD_UP);
  await page.getByTestId('repair.intake.device.model.field').click();
  const header = (await page.getByTestId('repair.intake.header').first().boundingBox())!;
  await expect
    .poll(async () => (await page.getByTestId('repair.intake.device.model').boundingBox())!.y)
    .toBeLessThan(header.y + header.height + 24);
  // A typo still finds the model, newest phones first among equal matches.
  await fill(page, 'repair.intake.device.model', 'galaxy a5');
  await expect(page.getByTestId('repair.intake.device.model.c:12824')).toBeVisible();
  await expect(page.getByTestId('repair.intake.device.model.c:12824.photo.image')).toBeVisible();
  await expect(page.getByTestId('repair.intake.device.model.c:12824')).toBeInViewport();
  await shoot(page, 'device-suggestions-keyboard');

  await tap(page, 'repair.intake.device.model.c:12824');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId('repair.intake.device.model.field')).toHaveValue('Galaxy A55');
  await expect(page.getByTestId('repair.intake.device.brand.field')).toHaveValue('Samsung');
  await expect(page.getByTestId('repair.intake.device.modelMatch')).toContainText('Rilis 2024');
  await expect(page.getByTestId('repair.intake.device.modelMatch.memory')).toHaveText(
    '8/128GB · 8/256GB · 12/256GB',
  );
  await expect(page.getByTestId('repair.intake.device.models')).toHaveCount(0);
  await shoot(page, 'device-picked');

  // Typed with the brand in front, the model is written the catalog's way on leaving the field.
  await fill(page, 'repair.intake.device.brand', '');
  await fill(page, 'repair.intake.device.model', 'samsung a55');
  await page.getByTestId('repair.intake.device.color.field').focus();
  await expect(page.getByTestId('repair.intake.device.model.field')).toHaveValue('Galaxy A55');
  await expect(page.getByTestId('repair.intake.device.brand.field')).toHaveValue('Samsung');

  // A phone the catalog lacks, taken in before, is suggested from the store's own intakes.
  await fill(page, 'repair.intake.device.brand', '');
  await fill(page, 'repair.intake.device.model', 'evercos xtream');
  await expect(page.getByTestId('repair.intake.device.models')).toContainText(
    'Pernah diservis di sini',
  );
  await shoot(page, 'device-learned');
});

test('the technician sees the phone inside out; the counter sees its memory variants', async ({
  page,
}) => {
  await open(page, 'technician');
  await tap(page, 'repair.board.views.active');
  await tap(page, 'repair.board.row.t-1');
  const specs = page.getByTestId('repair.ticket.specs');
  await specs.scrollIntoViewIfNeeded();
  await expect(page.getByTestId('repair.ticket.specs.chipset')).toHaveText(
    'Mediatek Helio G80 (12 nm)',
  );
  await expect(page.getByTestId('repair.ticket.specs.screen')).toHaveText('6.6 inci, PLS LCD');
  await expect(page.getByTestId('repair.ticket.specs.memory')).toHaveText(
    '4/64GB · 4/128GB · 6/128GB',
  );
  await specs.screenshot({ path: path.join(ARTIFACTS, 'ticket-specs-technician.png') });

  await open(page, 'counter');
  await tap(page, 'repair.board.row.t-1');
  await expect(page.getByTestId('repair.ticket.specs.memory')).toBeVisible();
  await expect(page.getByTestId('repair.ticket.specs.chipset')).toHaveCount(0);
  await page.getByTestId('repair.ticket.specs').screenshot({
    path: path.join(ARTIFACTS, 'ticket-specs-counter.png'),
  });
});

test('a focused field on a long form is scrolled above the keyboard', async ({ page }) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.newIntake');
  await fill(page, 'repair.intake.customer.name', 'Ester Mandacan');
  await tap(page, 'repair.intake.primary');
  await page.setViewportSize(KEYBOARD_UP);
  // The PIN is the last field: below the fold, and focused as soon as PIN is chosen.
  await tap(page, 'repair.intake.device.lock.kind.pin');
  await expect(page.getByTestId('repair.intake.device.lock.pin.field')).toBeFocused();
  await expect(page.getByTestId('repair.intake.device.lock.pin.field')).toBeInViewport();
  await expect(page.getByTestId('repair.intake.primary')).toBeInViewport();
  await shoot(page, 'keyboard-last-field');
});

test('the price-kind choices stay one row high on the price-change step', async ({ page }) => {
  await open(page, 'technician');
  await tap(page, 'repair.board.row.t-2');
  await tap(page, 'repair.ticket.action.proposePrice');
  const kinds = await page.getByTestId('repair.price.propose.kind').boundingBox();
  expect(kinds?.height ?? Infinity).toBeLessThan(80);
  await shoot(page, 'propose-price');
});

test('the counter decides a proposal and the agreed total grows', async ({ page }) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.row.t-2');
  await expect(page.getByTestId('repair.ticket.pendingTotal')).toBeVisible();
  await tap(page, 'repair.ticket.action.decidePrice');
  await tap(page, 'repair.proposal.primary');
  await expect(page.getByTestId('repair.ticket.total')).toHaveText('Rp 315.000');
  await expect(page.getByTestId('repair.ticket.pendingTotal')).toHaveCount(0);
  await shoot(page, 'proposal-applied');
});

// Regression (QA round D): the board unmounts while a servisan is open on a phone, and coming back
// put an owner working through Persetujuan back on Aktif.
test('the picked queue is still picked after opening a servisan and coming back', async ({
  page,
}) => {
  await open(page, 'counter');
  // A new one in Aktif, never in Siap diambil.
  await expect(page.getByTestId('repair.board.row.t-1')).toBeVisible();
  await shoot(page, 'board-active');
  await tap(page, 'repair.board.views.pickup');
  await expect(page.getByTestId('repair.board.row.t-1')).toHaveCount(0);
  await shoot(page, 'board-pickup');
  await tap(page, 'repair.board.row.t-4');
  await expect(page.getByTestId('repair.ticket')).toBeVisible();
  await page.getByLabel('Kembali').first().click();
  await expect(page.getByTestId('repair.board.row.t-4')).toBeVisible();
  await expect(page.getByTestId('repair.board.row.t-1')).toHaveCount(0);
});

test('a handover photo that shows new damage warns the counter before the phone leaves', async ({
  page,
}) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.views.pickup');
  await tap(page, 'repair.board.row.t-11');
  await tap(page, 'repair.ticket.action.handover');
  await expect(page.getByTestId('repair.handover.photoWarning')).toHaveCount(0);
  await tap(page, 'repair.handover.photo.press');
  await expect(page.getByTestId('repair.handover.photoWarning')).toContainText(
    'Tampak ada kerusakan baru',
  );
  await page.getByTestId('repair.handover.photoWarning').scrollIntoViewIfNeeded();
  await shoot(page, 'handover-photo-warning');
});

test('handover takes the rest of the bill, then the photo and the signature', async ({ page }) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.views.pickup');
  await tap(page, 'repair.board.row.t-4');
  await tap(page, 'repair.ticket.action.handover');
  // Rp 115.000 less the Rp 100.000 DP: the rest is filled in once the counter picks the method.
  await expect(page.getByTestId('repair.handover.balance')).toHaveText('Rp 15.000');
  await payCash(page);
  await expect(page.getByTestId('repair.handover.pay.line0.amount')).toHaveCount(0);
  await fill(page, 'repair.handover.pay.line0.tendered', '20000');
  await expect(page.getByTestId('repair.handover.pay.line0.change')).toHaveText('Rp 5.000');
  await expect(page.getByTestId('repair.handover.primary')).toBeDisabled();
  await shoot(page, 'handover-payment');
  await tickHandoverChecks(page);
  await tap(page, 'repair.handover.photo.press');
  await tap(page, 'repair.handover.signature.press');
  // QA round F: a zero too many shows in the warning colour and asks before the handover saves.
  await fill(page, 'repair.handover.pay.line0.tendered', '150000');
  await expect(page.getByTestId('repair.handover.pay.line0.changeBig')).toHaveText(
    'Kembalian besar. Cek lagi uang yang diterima.',
  );
  await shoot(page, 'handover-change-big');
  await tap(page, 'repair.handover.primary');
  await expect(page.getByTestId('repair.handover.changeCheck.title')).toHaveText(
    'Kembalian Rp 135.000, sudah benar?',
  );
  // The sheet slides up; shoot it once it is in place.
  await page.waitForTimeout(600);
  await shoot(page, 'handover-change-check');
  await tap(page, 'repair.handover.changeCheck.cancel');
  await expect(page.getByTestId('repair.handover.changeCheck')).toHaveCount(0);
  await fill(page, 'repair.handover.pay.line0.tendered', '20000');
  await tap(page, 'repair.handover.primary');
  await skipSlip(page);
  await expect(page.getByTestId('repair.ticket.photos.strip.signature')).toBeVisible();
  await shoot(page, 'handover-done');
});

test('the counter asks an owner to let a free repair go home, with why', async ({ page }) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.views.pickup');
  await tap(page, 'repair.board.row.t-13');
  await tap(page, 'repair.ticket.action.handover');
  await expect(page.getByTestId('repair.handover.primaryHint')).toHaveText(
    'Servisan gratis. Tulis alasan, lalu minta persetujuan.',
  );
  await expect(page.getByTestId('repair.handover.askFree')).toBeDisabled();
  await fill(page, 'repair.handover.freeReason', 'Pelanggan tetap, update gratis');
  await page.waitForTimeout(300);
  await shoot(page, 'free-handover-ask');
  await tap(page, 'repair.handover.askFree');
  await expect(page.getByTestId('repair.handover.primaryHint')).toHaveText(
    'Menunggu persetujuan pemilik.',
  );
  await expect(page.getByTestId('repair.handover.askFree')).toHaveCount(0);
  await shoot(page, 'free-handover-waiting');
});

test('a Manajer taking back a handover past their cancel limit asks the owner', async ({
  page,
}) => {
  await open(page, 'manager');
  await tap(page, 'repair.board.views.pickup');
  await tap(page, 'repair.board.row.t-4');
  await tap(page, 'repair.ticket.action.handover');
  await payCash(page);
  await fill(page, 'repair.handover.pay.line0.tendered', '15000');
  await tickHandoverChecks(page);
  await tap(page, 'repair.handover.photo.press');
  await tap(page, 'repair.handover.signature.press');
  await tap(page, 'repair.handover.primary');
  await skipSlip(page);
  await tap(page, 'repair.ticket.action.undoHandover');
  // A Rp 115.000 bill is past Maria's Rp 50.000 cancel limit: the step asks instead.
  await expect(page.getByTestId('repair.undoHandover.asks')).toHaveText(
    'Melebihi batas Anda. Perlu persetujuan.',
  );
  await fill(page, 'repair.undoHandover.reason', 'Salah servisan');
  await expect(page.getByTestId('repair.undoHandover.primary')).toHaveText('Minta persetujuan');
  await page.waitForTimeout(300);
  await shoot(page, 'undo-handover-asks');
  await tap(page, 'repair.undoHandover.primary');
  await expect(page.getByTestId('repair.ticket.status')).toBeVisible();
  await shoot(page, 'undo-handover-asked');
});

test('the counter goes through the checks with the customer; anything not ticked needs a note', async ({
  page,
}) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.views.pickup');
  await tap(page, 'repair.board.row.t-4');
  await tap(page, 'repair.ticket.action.handover');
  await payCash(page);
  await fill(page, 'repair.handover.pay.line0.tendered', '15000');
  await tap(page, 'repair.handover.photo.press');
  await tap(page, 'repair.handover.signature.press');
  const lines = page.getByTestId('repair.handover.checkList').getByRole('checkbox');
  await expect(lines).toHaveText([
    'Sudah dicoba pelanggan',
    'Bagian yang diperbaiki berfungsi',
    'Charger dikembalikan',
    'Casing dikembalikan',
  ]);
  await expect(page.getByTestId('repair.handover.primary')).toBeDisabled();
  // The checks are up the page by now: the line over the grey button leads back to them.
  await page.getByTestId('repair.handover.signature.press').scrollIntoViewIfNeeded();
  await expect(lines.first()).not.toBeInViewport();
  await tap(page, 'repair.handover.showMissing');
  await expect(lines.first()).toBeInViewport({ ratio: 1 });
  await shoot(page, 'handover-shown-missing');
  await tap(page, 'repair.handover.check.check.customerTried');
  await tap(page, 'repair.handover.check.check.repairWorks');
  await tap(page, 'repair.handover.check.accessory.case');
  await expect(page.getByTestId('repair.handover.primary')).toBeDisabled();
  await shoot(page, 'handover-checks');
  await fill(page, 'repair.handover.note', 'Charger diambil besok');
  await expect(page.getByTestId('repair.handover.primary')).toBeEnabled();
  await tap(page, 'repair.handover.primary');
  await skipSlip(page);
  const history = page.getByTestId('repair.ticket.timeline');
  await expect(history).toContainText('Belum: Charger');
  await history.scrollIntoViewIfNeeded();
  await shoot(page, 'handover-checks-history');
});

test('a split payment needs every part, and an EDC payment its approval code', async ({ page }) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.views.pickup');
  await tap(page, 'repair.board.row.t-4');
  await tap(page, 'repair.ticket.action.handover');
  await tickHandoverChecks(page);
  await tap(page, 'repair.handover.photo.press');
  await tap(page, 'repair.handover.signature.press');
  await payCash(page);
  await tap(page, 'repair.handover.pay.line0.amountChange');
  await fill(page, 'repair.handover.pay.line0.amount', '5000');
  await expect(page.getByTestId('repair.handover.pay.remaining')).toHaveText('Kurang Rp 10.000');
  // What was handed over beyond the amount goes to the rest first, so no change shows beside it.
  await fill(page, 'repair.handover.pay.line0.tendered', '20000');
  await expect(page.getByTestId('repair.handover.pay.line0.change')).toHaveCount(0);
  await tap(page, 'repair.handover.pay.add');
  // The new line asks for its method first, once, in the bottom bar: no amount or other method yet.
  await expect(page.getByTestId('repair.handover.pay.line1.amount')).toHaveCount(0);
  await expect(page.getByTestId('repair.handover.pay.line1.pick')).toHaveCount(0);
  await expect(page.getByTestId('repair.handover.pay.add')).toHaveCount(0);
  await expect(page.getByTestId('repair.handover.primaryHint')).toHaveText(
    'Pilih metode pembayaran.',
  );
  await page.getByTestId('repair.handover.pay.line1').scrollIntoViewIfNeeded();
  await shoot(page, 'handover-split-unpicked');
  await tap(page, 'repair.handover.pay.line1.method.account:01920000-0000-7000-8000-00000000a002');
  await expect(page.getByTestId('repair.handover.pay.line1.amount.field')).toHaveValue('10.000');
  await expect(page.getByTestId('repair.handover.primary')).toBeDisabled();
  await shoot(page, 'handover-split-edc');
  await fill(page, 'repair.handover.pay.line1.reference', '004512');
  await expect(page.getByTestId('repair.handover.primary')).toBeEnabled();
  await shoot(page, 'handover-split-ready');
});

test('the counter asks an owner to let a phone go unpaid; an owner does it with a reason', async ({
  page,
}) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.views.pickup');
  await tap(page, 'repair.board.row.t-4');
  await tap(page, 'repair.ticket.action.handover');
  await tap(page, 'repair.handover.payLater');
  await expect(page.getByTestId('repair.handover.askPayLater')).toBeDisabled();
  await fill(page, 'repair.handover.unpaidReason', 'Langganan, bayar hari Jumat');
  await expect(page.getByTestId('repair.handover.askPayLater')).toBeEnabled();
  await expect(page.getByTestId('repair.handover.primary')).toBeDisabled();

  await open(page, 'owner');
  await tap(page, 'repair.board.views.pickup');
  await tap(page, 'repair.board.row.t-4');
  await tap(page, 'repair.ticket.action.handover');
  await tap(page, 'repair.handover.payLater');
  await tickHandoverChecks(page);
  await tap(page, 'repair.handover.photo.press');
  await tap(page, 'repair.handover.signature.press');
  await expect(page.getByTestId('repair.handover.primary')).toBeDisabled();
  await fill(page, 'repair.handover.unpaidReason', 'Langganan, bayar hari Jumat');
  await expect(page.getByTestId('repair.handover.debt')).toHaveText(
    'Sisa Rp 15.000 dicatat sebagai utang pelanggan.',
  );
  await expect(page.getByTestId('repair.handover.primary')).toBeEnabled();
  await shoot(page, 'handover-pay-later');
});

test('part of the bill is paid now and the rest goes on the customer’s bon', async ({ page }) => {
  await page.goto('/?screen=repair&state=counter&bon=10000');
  await toServisan(page);
  await tap(page, 'repair.board.views.pickup');
  await tap(page, 'repair.board.row.t-4');
  await tap(page, 'repair.ticket.action.handover');
  await tap(page, 'repair.handover.payLater');
  // All of it is past the limit; with part paid now the rest fits, and nobody is asked.
  await expect(page.getByTestId('repair.handover.bon')).toContainText('melebihi');
  await tap(page, 'repair.handover.payPart');
  await tap(page, 'repair.handover.pay.line0.method.cash');
  await fill(page, 'repair.handover.pay.line0.amount', '5000');
  await expect(page.getByTestId('repair.handover.bon')).toContainText(
    'Rp 10.000 masuk bon. Sisa batas bon Rp 0.',
  );
  await expect(page.getByTestId('repair.handover.askPayLater')).toHaveCount(0);
  await page.getByTestId('repair.handover.bon').scrollIntoViewIfNeeded();
  await shoot(page, 'handover-part');
  await tickHandoverChecks(page);
  await tap(page, 'repair.handover.photo.press');
  await tap(page, 'repair.handover.signature.press');
  await expect(page.getByTestId('repair.handover.primary')).toBeEnabled();
  await tap(page, 'repair.handover.primary');
  await expect(page.getByTestId('repair.handover.primary')).toHaveCount(0);
});

test('the counter hands a phone over on bon within the customer’s limit, and asks above it', async ({
  page,
}) => {
  for (const [bon, name] of [
    ['10000', 'handover-bon-over'],
    ['500000', 'handover-bon'],
  ] as const) {
    await page.goto(`/?screen=repair&state=counter&bon=${bon}`);
    await toServisan(page);
    await tap(page, 'repair.board.views.pickup');
    await tap(page, 'repair.board.row.t-4');
    await tap(page, 'repair.ticket.action.handover');
    await tap(page, 'repair.handover.payLater');
    await expect(page.getByTestId('repair.handover.bon')).toContainText('batas bon');
    const asks = page.getByTestId('repair.handover.askPayLater');
    await expect(asks).toHaveCount(name === 'handover-bon' ? 0 : 1);
    await shoot(page, name);
    if (name === 'handover-bon-over') {
      await fill(page, 'repair.handover.unpaidReason', 'Bayar hari Jumat');
      await asks.scrollIntoViewIfNeeded();
      await shoot(page, 'handover-bon-ask');
      await asks.click();
      await expect(asks).toHaveCount(0);
      await page.waitForTimeout(400);
      await shoot(page, 'handover-bon-waiting');
    }
  }
  await tickHandoverChecks(page);
  await tap(page, 'repair.handover.photo.press');
  await tap(page, 'repair.handover.signature.press');
  await shoot(page, 'handover-bon-ready');
  await tap(page, 'repair.handover.primary');
  await expect(page.getByTestId('repair.handover.primary')).toHaveCount(0);
  await skipSlip(page);

  // Gone home on bon: the servisan says what is owed and by when, and takes the payment itself.
  await expect(page.getByTestId('repair.ticket.unpaid')).toContainText('Belum lunas');
  await shoot(page, 'bon-owed-top');
  await expect(page.getByTestId('repair.ticket.balance')).toHaveText('Rp 15.000');
  await expect(page.getByTestId('repair.ticket.debt')).toContainText('Jatuh tempo');
  await page.getByTestId('repair.ticket.debt').scrollIntoViewIfNeeded();
  await shoot(page, 'bon-owed');
  await page.getByRole('button', { name: 'Kembali' }).filter({ visible: true }).first().click();
  await openView(page, 'returned');
  await expect(page.getByTestId('repair.board.row.t-4.owed')).toContainText('Rp 15.000');
  await shoot(page, 'bon-owed-board');
  await tap(page, 'repair.board.row.t-4');
  await tap(page, 'repair.ticket.receive');
  await expect(page.getByTestId('repair.ticket.receive.owed')).toContainText('15.000');
  await shoot(page, 'bon-receive');
  await tap(page, 'repair.ticket.receive.pay.line0.method.cash');
  await tap(page, 'repair.ticket.receive.primary');
  await expect(page.getByTestId('repair.ticket.unpaid')).toHaveCount(0);
  await page.getByTestId('repair.ticket.total').scrollIntoViewIfNeeded();
  await shoot(page, 'bon-paid');
});

test('a cancelled servisan gives back the DP less its fee, with nothing to pay', async ({
  page,
}) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.views.pickup');
  await tap(page, 'repair.board.row.t-5');
  await tap(page, 'repair.ticket.action.handover');
  // The DP came in partly by QRIS: what goes back is split by the method each part came in by.
  await expect(page.getByTestId('repair.handover.balance')).toHaveCount(0);
  await expect(page.getByTestId('repair.handover.refund.cash')).toContainText('Kembalikan tunai');
  await expect(page.getByTestId('repair.handover.refund.cash')).toContainText('Rp 20.000');
  const qris = page.getByTestId(
    'repair.handover.refund.account:01920000-0000-7000-8000-00000000a001',
  );
  await expect(qris).toContainText('Kembalikan lewat QRIS BCA');
  await expect(qris).toContainText('Rp 30.000');
  await expect(page.getByTestId('repair.handover.payment')).toHaveCount(0);
  await shoot(page, 'handover-cancelled-refund');
});

test('an owner changes a cancelled servisan’s fee beside it', async ({ page }) => {
  await open(page, 'owner');
  await tap(page, 'repair.board.views.pickup');
  await tap(page, 'repair.board.row.t-5');
  const change = page.getByTestId('repair.ticket.action.changeCancelFee');
  await expect(change).toHaveText('Ubah biaya');
  await change.scrollIntoViewIfNeeded();
  await shoot(page, 'cancel-fee-beside');
  await tap(page, 'repair.ticket.action.changeCancelFee');
  await expect(page.getByTestId('repair.cancelFee.primary')).toBeDisabled();
  await fill(page, 'repair.cancelFee.feeInput', '10000');
  await fill(page, 'repair.cancelFee.reason', 'Pelanggan lama');
  await shoot(page, 'cancel-fee-step');
  await tap(page, 'repair.cancelFee.primary');
  await expect(page.getByTestId('toast').filter({ visible: true })).toContainText('Biaya diubah.');
  // The DP less the new fee goes back at pickup.
  await expect(page.getByText('Rp 90.000').first()).toBeVisible();
  await shoot(page, 'cancel-fee-done');
});

test('the counter asks to cancel: the fee in Rupiah with its reason, then the wait on the record', async ({
  page,
}) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.row.t-1');
  await tap(page, 'repair.ticket.more.open');
  await tap(page, 'repair.ticket.more.cancel');
  await expect(page.getByTestId('repair.cancel.feeAmount')).toHaveText('Rp\u00A00');
  await expect(page.getByTestId('repair.cancel.feeBasis')).toHaveText(
    'Biaya batal sebelum HP dikerjakan.',
  );
  await expect(page.getByTestId('repair.cancel.asks')).toHaveCount(0);
  await fill(page, 'repair.cancel.reason', 'Pelanggan tidak jadi');
  await shoot(page, 'cancel-ask');
  await tap(page, 'repair.cancel.primary');
  await expect(page.getByTestId('repair.ticket.cancelWaiting')).toContainText(
    'Menunggu pembatalan',
  );
  // The work waits too: no "Pilih teknisi" pushed at the bottom while the owner decides.
  await expect(page.getByText('Pilih teknisi', { exact: true })).toHaveCount(0);
  await shoot(page, 'cancel-waiting');
});

test('a discount shows the amount it takes off the bill', async ({ page }) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.row.t-1');
  await tap(page, 'repair.ticket.action.changePrice');
  await tap(page, 'repair.price.change.kind.discount');
  await fill(page, 'repair.price.change.amount', '30000');
  // It is added to the price, never typed over it: the title says so and the new total shows.
  await expect(page.getByText('Tambah diskon', { exact: true })).toBeVisible();
  await expect(page.getByTestId('repair.price.change.newTotal')).toContainText('Total Rp');
  // An owner has one discount for it to answer already: said as Diskon is picked, not refused at
  // the end.
  await expect(page.getByTestId('repair.price.change.primaryHint')).toContainText(
    'masih menunggu jawaban.',
  );
  await expect(page.getByTestId('repair.price.change.primary')).toBeDisabled();
  await shoot(page, 'price-discount-waiting');
});

test('a price typed as 150 for 150 ribu is asked about once', async ({ page }) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.row.t-1');
  await tap(page, 'repair.ticket.action.changePrice');
  await expect(page.getByText('Tambah biaya', { exact: true })).toBeVisible();
  await fill(page, 'repair.price.change.description', 'Ganti baterai');
  await fill(page, 'repair.price.change.amount', '150');
  await fill(page, 'repair.price.change.reason', 'Baterai kembung');
  await tap(page, 'repair.price.change.primary');
  await expect(page.getByTestId('repair.price.change.question')).toHaveText(
    'Yakin Rp\u00A0150, bukan Rp\u00A0150.000?',
  );
  // Two answers about the amount, not the customer's.
  await expect(page.getByTestId('repair.price.change.primary')).toHaveText('Ya, Rp\u00A0150');
  await expect(page.getByTestId('repair.price.change.unconfirmed')).toHaveCount(0);
  await shoot(page, 'price-small-asked');
  await fill(page, 'repair.price.change.amount', '150000');
  await expect(page.getByTestId('repair.price.change.question')).toHaveText(
    'Pelanggan sudah setuju?',
  );
  await shoot(page, 'price-added');
  await tap(page, 'repair.price.change.primary');
  await expect(page.getByTestId('repair.price.change')).toHaveCount(0);

  // One that really is that small goes on with the customer's answer it was first saved with.
  await tap(page, 'repair.ticket.action.changePrice');
  await fill(page, 'repair.price.change.description', 'Baut');
  await fill(page, 'repair.price.change.amount', '500');
  await fill(page, 'repair.price.change.reason', 'Baut hilang');
  await tap(page, 'repair.price.change.unconfirmed');
  await tap(page, 'repair.price.change.small.back');
  await tap(page, 'repair.price.change.unconfirmed');
  await tap(page, 'repair.price.change.primary');
  await expect(page.getByTestId('toast').filter({ visible: true })).toContainText(
    'Harga baru berlaku setelah pelanggan setuju.',
  );
});

test('a cancelled servisan shows why, by whom and when, and keeps its edits under Lainnya', async ({
  page,
}) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.views.pickup');
  await tap(page, 'repair.board.row.t-5');
  await expect(page.getByTestId('repair.ticket.note')).toContainText('Alasan pembatalan');
  await expect(page.getByTestId('repair.ticket.note.meta')).not.toBeEmpty();
  // Not beside the name: the only "Ubah data" is the row in Lainnya.
  await expect(page.getByTestId('repair.ticket.action.correctDetails')).toHaveCount(0);
  await shoot(page, 'cancelled-record');
  await tap(page, 'repair.ticket.more.open');
  await expect(page.getByTestId('repair.ticket.action.correctDetails')).toBeVisible();
});

test('the counter gets no fee change on a cancelled servisan', async ({ page }) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.views.pickup');
  await tap(page, 'repair.board.row.t-5');
  await expect(page.getByTestId('repair.ticket.action.changeCancelFee')).toHaveCount(0);
});

test('a ticket photo opens full screen, zooms on double tap, and "see all" groups every photo', async ({
  page,
}) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.row.t-2');
  await tap(page, 'repair.ticket.photos.strip.back');
  await expect(page.getByTestId('repair.ticket.photos.viewer.label')).toHaveText('Belakang');
  await expect(page.getByTestId('repair.ticket.photos.viewer.position')).toHaveText('2 dari 8');
  const photo = page.getByTestId('repair.ticket.photos.viewer.zoom.back');
  await photo.dblclick();
  await expect(photo).toHaveCSS('transform', /matrix\(2\.5/);
  await shoot(page, 'photo-zoomed');
  await tap(page, 'repair.ticket.photos.viewer.close');
  await expect(page.getByTestId('repair.ticket.photos.viewer')).toHaveCount(0);

  await tap(page, 'repair.ticket.photos.seeAll');
  await expect(page.getByTestId('repair.ticket.photos.sheet.title')).toHaveText('Semua foto');
  await tap(page, 'repair.ticket.photos.sheet.front');
  await expect(page.getByTestId('repair.ticket.photos.viewer.label')).toHaveText('Depan');
  await tap(page, 'repair.ticket.photos.viewer.close');
  // Closing a photo opened from the sheet goes back to the sheet.
  await expect(page.getByTestId('repair.ticket.photos.sheet')).toBeVisible();
});

async function openIntakeOptions(page: Page, role: Role): Promise<void> {
  await open(page, role);
  await tap(page, 'ui.avatarButton');
  await expect(page.getByTestId('account-menu')).toBeVisible();
  await shoot(page, `account-menu-${role}`);
  await tap(page, 'shell-open-settings');
  await tap(page, 'settings-section-repair');
  await tap(page, 'settings-intake-options');
  await expect(page.getByTestId('repair.options.open.checks')).toBeVisible();
}

test('the owner renames, adds and hides condition checks, and the summary follows', async ({
  page,
}) => {
  await openIntakeOptions(page, 'owner');
  await shoot(page, 'options-overview');
  await tap(page, 'repair.options.open.checks');
  await shoot(page, 'options-checks');
  // The list's help is behind the header's info button, not a line over the rows.
  await tap(page, 'repair.options.list.checks.help');
  await expect(page.getByTestId('repair.options.list.checks.helpText')).toBeVisible();
  // The sheet rises in (at most 220 ms): shoot it once it has landed.
  await page.waitForTimeout(400);
  await shoot(page, 'options-help');
  await tap(page, 'repair.options.list.checks.helpSheet.close');

  const list = 'repair.options.list.checks';
  await tap(page, `${list}.row.camera`);
  await shoot(page, 'options-row-open');
  await fill(page, `${list}.row.camera.name`, 'Kamera depan & belakang');
  // Close the row, then drag "Mikrofon" above "Kamera" by its handle.
  await tap(page, `${list}.row.camera.done`);
  await drag(page, `${list}.order.handle.microphone`, `${list}.order.handle.camera`, {
    shoot: 'options-dragging',
  });
  expect(await order(page, `${list}.order`)).toEqual([
    'screen',
    'touch',
    'microphone',
    'camera',
    'speaker',
    'charging',
    'buttons',
    'signal',
    'biometrics',
  ]);
  await tap(page, `${list}.row.signal`);
  await tap(page, `${list}.row.signal.shown`);
  await tap(page, `${list}.add`);
  await fill(page, `${list}.row.new-1.name`, 'Face ID');
  await shoot(page, 'options-checks-edited');
  await tap(page, `${list}.primary`);

  await expect(page.getByTestId('repair.options.open.checks')).toContainText(
    '10 pilihan · 1 disembunyikan',
  );
  await tap(page, 'repair.options.open.checks');
  const rows = page.getByTestId(`${list}.rows`);
  await expect(rows).toContainText('Kamera depan & belakang');
  // The dragged order was saved.
  expect((await order(page, `${list}.order`)).slice(2, 4)).toEqual(['microphone', 'camera']);
  await expect(rows).toContainText('Face ID');
});

test('a list that cannot be saved says why, and leaving asks before dropping changes', async ({
  page,
}) => {
  await openIntakeOptions(page, 'owner');
  await tap(page, 'repair.options.open.brands');
  const list = 'repair.options.list.brands';
  await tap(page, `${list}.add`);
  await tap(page, `${list}.row.vivo`);
  await fill(page, `${list}.row.vivo.name`, 'oppo');
  await tap(page, `${list}.primary`);
  // The first row to fix opens; the empty new row says why where it stands.
  await expect(page.getByTestId(`${list}.row.vivo.name.error`)).toBeVisible();
  await expect(page.getByTestId(`${list}.row.new-1`)).toContainText(/.+/);
  await shoot(page, 'options-problems');

  await tap(page, `${list}.back`);
  await expect(page.getByTestId(`${list}.discard`)).toBeVisible();
  await shoot(page, 'options-discard');
});

test('a store owner only chooses what this store uses', async ({ page }) => {
  await openIntakeOptions(page, 'storeOwner');
  await tap(page, 'repair.options.open.accessories');
  const list = 'repair.options.list.accessories';
  await expect(page.getByTestId(`${list}.add`)).toHaveCount(0);
  await tap(page, `${list}.row.box.shown`);
  await shoot(page, 'options-store-owner');
  await tap(page, `${list}.primary`);
  await expect(page.getByTestId('repair.options.open.accessories')).toContainText(
    '1 disembunyikan',
  );
});

test('intake offers the owner’s lists and the ticket keeps their names', async ({ page }) => {
  await openIntakeOptions(page, 'owner');
  await tap(page, 'repair.options.open.checks');
  await tap(page, 'repair.options.list.checks.add');
  await fill(page, 'repair.options.list.checks.row.new-1.name', 'Face ID');
  await tap(page, 'repair.options.list.checks.primary');
  await tap(page, 'repair.options.open.photoAngles');
  await tap(page, 'repair.options.list.photoAngles.add');
  await fill(page, 'repair.options.list.photoAngles.row.new-1.name', 'Stiker IMEI');
  await tap(page, 'repair.options.list.photoAngles.primary');
  await expect(page.getByTestId('repair.options.open.photoAngles')).toContainText('7 pilihan');

  // Back home in the same page: the demo runtime lives in memory.
  await tap(page, 'repair.options.back');
  await tap(page, 'settings-screen.back');
  await tap(page, 'settings-screen.back');
  await expect(page.getByTestId('repair.board')).toBeVisible();
  await tap(page, 'repair.board.newIntake');
  await fill(page, 'repair.intake.customer.name', 'Ester Mandacan');
  await tap(page, 'repair.intake.primary');
  await tap(page, 'repair.intake.device.brandChoice.Oppo');
  await fill(page, 'repair.intake.device.model', 'A57');
  await tap(page, 'repair.intake.primary');
  await fill(page, 'repair.intake.condition.complaint', 'Face ID mati');
  await expect(page.getByText('Face ID', { exact: true })).toBeVisible();
  await shoot(page, 'options-intake-condition');
  await tap(page, 'repair.intake.condition.restOk');
  await tap(page, 'repair.intake.primary');
  for (let shot = 0; shot < 7; shot += 1) await tap(page, 'repair.intake.primary');
  await expect(page.getByTestId('repair.intake.primary')).toHaveText('Lanjut');
  await shoot(page, 'options-intake-photos');
  await tap(page, 'repair.intake.primary');
  await fill(page, 'repair.intake.price.description.0', 'Modul Face ID');
  await fill(page, 'repair.intake.price.amount.0', '450000');
  await tap(page, 'repair.intake.primary');
  await tap(page, 'repair.intake.primary');
  await skipSlip(page);
  await expect(page.getByTestId('repair.ticket.customer')).toContainText('Ester Mandacan');
  await expect(page.getByTestId('repair.ticket.photos.strip.front')).toBeVisible();
  await shoot(page, 'options-ticket');
});

test('the owner sets each repair type’s warranty and which ones need a video', async ({ page }) => {
  await openIntakeOptions(page, 'owner');
  await expect(page.getByTestId('repair.options.open.repairTypes')).toBeVisible();
  await tap(page, 'repair.options.open.repairTypes');
  const list = 'repair.options.list.repairTypes';
  // Each type says its terms without opening it.
  await expect(page.getByTestId(`${list}.row.screen`)).toContainText(
    'Original, OEM, KW · Garansi 7 hari',
  );
  await expect(page.getByTestId(`${list}.row.software`)).toContainText('Garansi 7 hari');
  await expect(page.getByTestId(`${list}.row.unlock`)).toContainText('Perlu video');
  await shoot(page, 'types-list');
  await tap(page, `${list}.row.noPower`);
  await fill(page, `${list}.row.noPower.warranty`, '90');
  await tap(page, `${list}.row.noPower.needsVideo`);
  await shoot(page, 'types-row-open');
  await tap(page, `${list}.row.noPower.done`);
  await expect(page.getByTestId(`${list}.row.noPower`)).toContainText(
    'Garansi 90 hari · Perlu video',
  );
  // A part repair: each grade it is done with gets its own warranty.
  await tap(page, `${list}.row.battery`);
  await tap(page, `${list}.row.battery.grade.oem`);
  await fill(page, `${list}.row.battery.gradeWarranty.kw`, '3');
  await expect(page.getByTestId(`${list}.row.battery.warranty`)).toHaveCount(0);
  await shoot(page, 'grades-type-open');
  await tap(page, `${list}.row.battery.done`);
  await expect(page.getByTestId(`${list}.row.battery`)).toContainText(
    'Original 7 hari · KW 3 hari',
  );
  await tap(page, `${list}.primary`);
  await tap(page, 'repair.options.open.repairTypes');
  await expect(page.getByTestId(`${list}.row.noPower`)).toContainText(
    'Garansi 90 hari · Perlu video',
  );
  await expect(page.getByTestId(`${list}.row.battery`)).toContainText(
    'Original 7 hari · KW 3 hari',
  );
  await tap(page, `${list}.back`);
  // The grades themselves are one list for every store, renamed and added like any other.
  await tap(page, 'repair.options.open.grades');
  await expect(page.getByTestId('repair.options.list.grades.rows')).toContainText('KW');
  await shoot(page, 'grades-list');
});

test('intake picks the repair types and the ticket shows each warranty', async ({ page }) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.newIntake');
  await fill(page, 'repair.intake.customer.name', 'Ester Mandacan');
  await tap(page, 'repair.intake.primary');
  await tap(page, 'repair.intake.device.brandChoice.Oppo');
  await fill(page, 'repair.intake.device.model', 'A57');
  await tap(page, 'repair.intake.primary');
  await fill(page, 'repair.intake.condition.complaint', 'Layar pecah, baterai cepat habis');
  await tap(page, 'repair.intake.condition.repairType.screen');
  await tap(page, 'repair.intake.condition.repairType.battery');
  await page.getByTestId('repair.intake.condition.repairTypes').scrollIntoViewIfNeeded();
  await shoot(page, 'types-intake');
  await tap(page, 'repair.intake.condition.restOk');
  // Each part repair asks which grade the customer agreed to before going on.
  await tap(page, 'repair.intake.primary');
  await expect(page.getByTestId('repair.intake.condition.grade.error')).toHaveText(
    'Pilih kualitas sparepart dulu.',
  );
  await page.getByTestId('repair.intake.condition.grade.screen').scrollIntoViewIfNeeded();
  await shoot(page, 'grades-intake-missing');
  await tap(page, 'repair.intake.condition.grade.screen.pick.original');
  await tap(page, 'repair.intake.condition.grade.battery.pick.kw');
  await expect(page.getByTestId('repair.intake.condition.grade.screen')).toContainText(
    'Garansi 7 hari',
  );
  await page.getByTestId('repair.intake.condition.grade.battery').scrollIntoViewIfNeeded();
  await shoot(page, 'grades-intake');
  await tap(page, 'repair.intake.primary');
  for (let shot = 0; shot < 6; shot += 1) await tap(page, 'repair.intake.primary');
  await tap(page, 'repair.intake.primary');
  await fill(page, 'repair.intake.price.description.0', 'LCD + baterai');
  await fill(page, 'repair.intake.price.amount.0', '800000');
  await tap(page, 'repair.intake.primary');
  await expect(page.getByTestId('repair.intake.review.repairTypes')).toContainText(
    'Ganti layar (Original), Ganti baterai (KW)',
  );
  await tap(page, 'repair.intake.primary');
  await skipSlip(page);
  await expect(page.getByTestId('repair.ticket.repairTypes')).toContainText(
    'Ganti layar (Original) · garansi 7 hari',
  );
  await expect(page.getByTestId('repair.ticket.repairTypes')).toContainText(
    'Ganti baterai (KW) · garansi 7 hari',
  );
  await shoot(page, 'types-ticket');

  // The diagnosis shows the battery is fine, and the customer takes an OEM screen instead.
  await tap(page, 'repair.ticket.action.repairTypes');
  await tap(page, 'repair.repairTypes.type.battery');
  await tap(page, 'repair.repairTypes.grade.screen.pick.oem');
  await shoot(page, 'types-change');
  await tap(page, 'repair.repairTypes.primary');
  await expect(page.getByTestId('repair.ticket.repairTypes')).not.toContainText('Ganti baterai');
  await expect(page.getByTestId('repair.ticket.repairTypes')).toContainText('Ganti layar (OEM)');
});

test('unlocking takes the ownership video after the intake photos', async ({ page }) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.newIntake');
  await fill(page, 'repair.intake.customer.name', 'Ester Mandacan');
  await tap(page, 'repair.intake.primary');
  await tap(page, 'repair.intake.device.brandChoice.Oppo');
  await fill(page, 'repair.intake.device.model', 'A57');
  await tap(page, 'repair.intake.primary');
  await fill(page, 'repair.intake.condition.complaint', 'Lupa pola');
  await tap(page, 'repair.intake.condition.repairType.unlock');
  await tap(page, 'repair.intake.condition.restOk');
  await tap(page, 'repair.intake.primary');
  for (let shot = 0; shot < 6; shot += 1) await tap(page, 'repair.intake.primary');
  // The walk round the phone ends with the video, not the next step.
  await expect(page.getByTestId('repair.intake.primary')).toContainText('Rekam video kepemilikan');
  await page.getByTestId('repair.intake.photos.video').scrollIntoViewIfNeeded();
  await shoot(page, 'video-intake-needed');
  await tap(page, 'repair.intake.primary');
  await expect(page.getByTestId('repair.intake.photos.video.tile.retake')).toBeVisible();
  await page.getByTestId('repair.intake.photos.video').scrollIntoViewIfNeeded();
  await shoot(page, 'video-intake-recorded');
  await tap(page, 'repair.intake.primary');
  await fill(page, 'repair.intake.price.description.0', 'Buka pola');
  await fill(page, 'repair.intake.price.amount.0', '100000');
  await tap(page, 'repair.intake.primary');
  await expect(page.getByTestId('repair.intake.review.video')).toContainText('Sudah direkam');
  await tap(page, 'repair.intake.primary');
  await skipSlip(page);
  await expect(page.getByTestId('repair.ticket.video.recordedAt')).toBeVisible();
  await page.getByTestId('repair.ticket.video').scrollIntoViewIfNeeded();
  await shoot(page, 'video-ticket');
});

test('once the phone goes home, the warranty shows its last day', async ({ page }) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.views.pickup');
  await tap(page, 'repair.board.row.t-4');
  await expect(page.getByTestId('repair.ticket.repairTypes')).toContainText(/·\sgaransi\s7\shari/);
  await tap(page, 'repair.ticket.action.handover');
  await payCash(page);
  await tickHandoverChecks(page);
  await tap(page, 'repair.handover.photo.press');
  await tap(page, 'repair.handover.signature.press');
  await tap(page, 'repair.handover.primary');
  await skipSlip(page);
  await expect(page.getByTestId('repair.ticket.repairTypes')).toContainText(
    /·\sgaransi\ssampai\s\d{2}\/\u2060?\d{2}\/\u2060?\d{4}/,
  );
  // A phone that went home keeps the types it was repaired for.
  await expect(page.getByTestId('repair.ticket.action.repairTypes')).toHaveCount(0);
  await shoot(page, 'types-returned');
});

test('a phone back under warranty opens a free claim linked to its servisan', async ({ page }) => {
  await open(page, 'counter');
  await fill(page, 'repair.board.search', 'K7Q-0005');
  await tap(page, 'repair.board.row.t-8');
  await expect(page.getByTestId('repair.ticket.repairTypes')).toContainText(/·\sgaransi\ssampai/);
  await tap(page, 'repair.ticket.action.warrantyClaim');
  // The same customer and phone, and the claim says where its warranty comes from.
  await expect(page.getByTestId('repair.intake.claim')).toContainText('K7Q-0005');
  await expect(page.getByTestId('repair.intake.claim.ended')).toHaveCount(0);
  await shoot(page, 'claim-intake');
  await tap(page, 'repair.intake.primary');
  // The claimed phone is shown fixed, its IMEI too: nothing to retype or change.
  await expect(page.getByTestId('repair.intake.device.model.field')).toHaveCount(0);
  await expect(
    page
      .getByTestId('repair.intake.device.modelMatch')
      .or(page.getByTestId('repair.intake.device.claimDevice')),
  ).toContainText('Redmi Note 12');
  // Why the phone is fixed is one tap away, behind the header's info button.
  await tap(page, 'repair.intake.help');
  await expect(page.getByTestId('repair.intake.helpText')).toHaveText(
    'Garansi hanya berlaku untuk HP ini.',
  );
  await tap(page, 'repair.intake.helpSheet.close');
  await expect(page.getByTestId('repair.intake.device.imei')).toHaveText(/^35678910070005\d$/);
  await expect(page.getByTestId('repair.intake.device.imei.field')).toHaveCount(0);
  await shoot(page, 'claim-device');
  await tap(page, 'repair.intake.primary');
  await fill(page, 'repair.intake.condition.complaint', 'Layar berkedip lagi');
  // A claim repairs what its servisan did: it picks no types of its own.
  await expect(page.getByTestId('repair.intake.condition.repairTypes')).toHaveCount(0);
  await tap(page, 'repair.intake.condition.restOk');
  await tap(page, 'repair.intake.primary');
  for (let shot = 0; shot < 6; shot += 1) await tap(page, 'repair.intake.primary');
  await tap(page, 'repair.intake.primary');
  await expect(page.getByTestId('repair.intake.price.description.0.field')).toHaveValue(
    'Klaim garansi',
  );
  // Free, so there is nothing to pay ahead for.
  await expect(page.getByTestId('repair.intake.price.downPaymentInput')).toHaveCount(0);
  await shoot(page, 'claim-price');
  await tap(page, 'repair.intake.primary');
  await expect(page.getByTestId('repair.intake.review.total')).toHaveText('Rp 0');
  await expect(page.getByTestId('repair.intake.claim')).toBeVisible();
  await tap(page, 'repair.intake.primary');
  await skipSlip(page);

  const link = page.getByTestId('repair.ticket.claimLink');
  await expect(link).toContainText('K7Q-0005');
  await expect(link).toContainText(
    /Ganti layar \(Original\)\s·\sgaransi\ssampai\s\d{2}\/\u2060?\d{2}\/\u2060?\d{4}/,
  );
  await expect(page.getByTestId('repair.ticket.repairTypes')).toHaveCount(0);
  await shoot(page, 'claim-ticket');
  // Each servisan links to the other.
  await tap(page, 'repair.ticket.claimLink.t-8');
  await expect(page.getByTestId('repair.ticket.customer')).toContainText('Yakob Tabuni');
  await expect(page.getByTestId('repair.ticket.claimLink')).toBeVisible();
  await shoot(page, 'claim-original');
});

test('a technician cannot start a warranty claim', async ({ page }) => {
  await open(page, 'technician');
  await fill(page, 'repair.board.search', 'K7Q-0005');
  await tap(page, 'repair.board.row.t-8');
  await expect(page.getByTestId('repair.ticket.customer')).toContainText('Yakob Tabuni');
  await expect(page.getByTestId('repair.ticket.action.warrantyClaim')).toHaveCount(0);
});

test('the preview start page signs in, and switching user keeps the same tickets', async ({
  page,
}) => {
  await page.goto('/');
  await tap(page, 'preview.role.counter');
  await toServisan(page);
  await tap(page, 'repair.board.row.t-1');
  await tap(page, 'repair.ticket.action.assign');
  await tap(page, 'repair.assign.row.u-budi');
  await tap(page, 'repair.ticket.back');

  await tap(page, 'ui.avatarButton');
  await tap(page, 'account-menu-switch-user');
  await page.getByText('Budi Santoso').first().click();
  // The preview opens on any PIN.
  for (const digit of '123456') {
    await page.getByRole('button', { name: digit, exact: true }).click();
  }
  await expect(page.getByTestId('ui.avatarButton.avatar').filter({ visible: true })).toHaveText(
    'BS',
  );
  await toServisan(page);
  // The ticket the counter just gave Budi is in his own list.
  await tap(page, 'repair.board.views.mine');
  await expect(page.getByTestId('repair.board.row.t-1')).toBeVisible();
  await shoot(page, 'preview-switched');
});

/** A colleague's change on another device, applied the way a pull would land it. */
async function colleague(page: Page, command: string, input: Record<string, unknown>) {
  await page.evaluate(
    ([name, args]) => {
      const hook = (window as unknown as Record<string, { run(n: string, i: unknown): unknown }>)[
        '__repairDemoColleague'
      ];
      hook!.run(name, args);
    },
    [command, input] as const,
  );
}

test("a colleague's change shows on the open ticket at once", async ({ page }) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.row.t-1');
  await expect(page.getByTestId('repair.ticket.technician')).toContainText('Belum ada teknisi');
  await colleague(page, 'assignTechnician', { ticketId: 't-1', technicianId: 'u-budi' });
  await expect(page.getByTestId('repair.ticket.technician')).toContainText('Budi Santoso');
  // It glows once, so the eye finds what changed.
  await expect(page.getByTestId('repair.ticket.summary.fresh')).toHaveCount(1);
  await shoot(page, 'live-assigned-elsewhere');
});

test("a colleague's change glows on the board row, and only that row", async ({ page }) => {
  await open(page, 'counter');
  await expect(page.getByTestId('repair.board.row.t-1')).toBeVisible();
  await colleague(page, 'assignTechnician', { ticketId: 't-1', technicianId: 'u-budi' });
  await expect(page.getByTestId('repair.board.row.t-1.fresh')).toHaveCount(1);
  await expect(page.locator('[data-testid$=".fresh"]')).toHaveCount(1);
});

test('a repair cancelled on another device stops the open step', async ({ page }) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.row.t-1');
  await tap(page, 'repair.ticket.action.changePrice');
  await fill(page, 'repair.price.change.description', 'LCD');
  await colleague(page, 'cancelTicket', { ticketId: 't-1', reason: 'Pelanggan batal' });
  await expect(page.getByTestId('repair.price.change.stale')).toBeVisible();
  await expect(page.getByTestId('repair.price.change.primary')).toHaveCount(0);
  await shoot(page, 'stale-cancelled');
  await tap(page, 'repair.price.change.staleBack');
  await expect(page.getByTestId('repair.ticket.status')).toContainText('Dibatalkan');
});

test('a step that raced a cancel on another device is refused with its reason', async ({
  page,
}) => {
  await open(page, 'owner');
  await tap(page, 'repair.board.row.t-1');
  await tap(page, 'repair.ticket.more.open');
  // The cancel lands just as the owner taps: the tap runs on the screen they saw.
  await page.evaluate(() => {
    const hook = (window as unknown as Record<string, { run(n: string, i: unknown): unknown }>)[
      '__repairDemoColleague'
    ];
    hook!.run('cancelTicket', { ticketId: 't-1', reason: 'Pelanggan batal', fee: 0 });
    document.querySelector<HTMLElement>('[data-testid="repair.ticket.action.claim"]')!.click();
  });
  await expect(page.getByTestId('repair.ticket.actionError').first()).toContainText(
    'Servisan ini sudah dibatalkan.',
  );
  await shoot(page, 'refused-cancelled');
});

test('a proposal answered on another device cannot be answered twice', async ({ page }) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.row.t-2');
  await tap(page, 'repair.ticket.action.decidePrice');
  await colleague(page, 'declineProposal', { ticketId: 't-2', lineId: 'line-Baterai-180000' });
  await expect(page.getByTestId('repair.proposal.stale')).toBeVisible();
  await shoot(page, 'stale-proposal');
});

test('a phone handed back on another device stops the handover', async ({ page }) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.views.pickup');
  await tap(page, 'repair.board.row.t-4');
  await tap(page, 'repair.ticket.action.handover');
  await tap(page, 'repair.handover.photo.press');
  const shot = (mediaId: string) => ({
    mediaId,
    sha256: 'a'.repeat(64),
    mime: 'image/jpeg',
    capturedAt: 0,
  });
  await colleague(page, 'returnDevice', {
    ticketId: 't-4',
    handoverPhoto: shot('m-handover'),
    signature: shot('m-signature'),
    payments: [{ account: 'cash', amount: 15_000 }],
    checklist: ['charger', 'case'].map((item) => ({
      kind: 'accessory',
      item,
      label: null,
      done: true,
    })),
  });
  await expect(page.getByTestId('repair.handover.stale')).toBeVisible();
  await shoot(page, 'stale-handover');
  await tap(page, 'repair.handover.staleBack');
  await expect(page.getByTestId('repair.handover.discard')).toHaveCount(0);
  await expect(page.getByTestId('repair.ticket.status')).toContainText('Sudah diambil');
});

test('a down payment at intake shows what is left to pay, and opens with the ticket', async ({
  page,
}) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.newIntake');
  await fill(page, 'repair.intake.customer.name', 'Ester Mandacan');
  await tap(page, 'repair.intake.primary');
  await tap(page, 'repair.intake.device.brandChoice.Oppo');
  await fill(page, 'repair.intake.device.model', 'A57');
  await tap(page, 'repair.intake.primary');
  await fill(page, 'repair.intake.condition.complaint', 'Mati total');
  await tap(page, 'repair.intake.condition.restOk');
  await tap(page, 'repair.intake.primary');
  for (let shot = 0; shot < 6; shot += 1) await tap(page, 'repair.intake.primary');
  await tap(page, 'repair.intake.primary');
  await fill(page, 'repair.intake.price.description.0', 'Cek dulu');
  // No price yet: the DP is held, with nothing due or going back.
  await fill(page, 'repair.intake.price.downPaymentInput', '500000');
  await expect(page.getByTestId('repair.intake.price.balance')).toHaveCount(0);
  await page.getByTestId('repair.intake.price.downPaymentInput.field').blur();
  await shoot(page, 'dp-intake-no-price');
  // Lanjut without its method brings the missing answer into sight.
  await page.getByTestId('repair.intake.content').evaluate((node) => node.scrollTo(0, 0));
  await tap(page, 'repair.intake.primary');
  await expect(page.getByTestId('repair.intake.price.downPaymentMethod.error')).toBeInViewport();
  await shoot(page, 'dp-intake-method-missing');
  await fill(page, 'repair.intake.price.description.0', 'LCD A57');
  await fill(page, 'repair.intake.price.amount.0', '650000');
  // More than the price is refused where it is typed.
  await fill(page, 'repair.intake.price.downPaymentInput', '700000');
  await expect(page.getByText('DP lebih besar dari total biaya.').first()).toBeVisible();
  await fill(page, 'repair.intake.price.downPaymentInput', '200000');
  await expect(page.getByTestId('repair.intake.price.balance')).toHaveText('Rp 450.000');
  await shoot(page, 'dp-intake-price');
  // Paid on the EDC: the step waits for its approval code.
  await tap(
    page,
    'repair.intake.price.downPaymentMethod.method.account:01920000-0000-7000-8000-00000000a002',
  );
  await page.getByTestId('repair.intake.price.downPaymentMethod').scrollIntoViewIfNeeded();
  await shoot(page, 'dp-intake-edc');
  await tap(page, 'repair.intake.primary');
  await expect(page.getByText('Isi kode approval dari struk EDC.').first()).toBeVisible();
  await fill(page, 'repair.intake.price.downPaymentMethod.reference', '004512');
  await tap(page, 'repair.intake.primary');
  await expect(page.getByTestId('repair.intake.review.balance')).toHaveText('Rp 450.000');
  await page.getByTestId('repair.intake.review.balance').scrollIntoViewIfNeeded();
  await shoot(page, 'dp-intake-review');
  await tap(page, 'repair.intake.primary');
  await skipSlip(page);
  await expect(page.getByTestId('repair.ticket.downPayment')).toHaveText('−Rp 200.000');
  await expect(page.getByTestId('repair.ticket.balance')).toHaveText('Rp 450.000');
  // Recorded once; changing it afterwards is an owner's call, so the counter asks for it.
  await expect(page.getByTestId('repair.ticket.downPayment.correct')).toHaveAttribute(
    'aria-label',
    'Minta ubah DP',
  );
  await page.getByTestId('repair.ticket.balance').scrollIntoViewIfNeeded();
  await shoot(page, 'dp-ticket');
});

test('the counter records a down payment later, and an owner corrects it with a reason', async ({
  page,
}) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.row.t-1');
  await tap(page, 'repair.ticket.downPayment.record');
  await fill(page, 'repair.downPayment.amount', '100000');
  await tap(page, 'repair.downPayment.method.method.account:01920000-0000-7000-8000-00000000a002');
  await expect(page.getByTestId('repair.downPayment.primary')).toBeDisabled();
  await fill(page, 'repair.downPayment.method.reference', '004512');
  await shoot(page, 'dp-record');
  await tap(page, 'repair.downPayment.primary');
  await expect(page.getByTestId('repair.ticket.downPayment')).toHaveText('−Rp 100.000');
  await expect(page.getByTestId('repair.ticket.downPayment.record')).toHaveCount(0);
  // More of it later is taken the same way, on top of what was paid.
  await tap(page, 'repair.ticket.downPayment.add');
  await fill(page, 'repair.downPayment.amount', '50000');
  await tap(page, 'repair.downPayment.method.method.cash');
  await expect(page.getByTestId('repair.downPayment.change')).toHaveText(
    'DP menjadi Rp\u00A0150.000.',
  );
  await shoot(page, 'dp-add');
  await tap(page, 'repair.downPayment.primary');
  await expect(page.getByTestId('repair.ticket.downPayment')).toHaveText('−Rp 150.000');
  await page.getByTestId('repair.ticket.balance').scrollIntoViewIfNeeded();
  await shoot(page, 'dp-ticket-two');
  // Paid by two methods, a lower DP says which payment was wrong.
  await tap(page, 'repair.ticket.downPayment.correct');
  await fill(page, 'repair.downPayment.amount', '120000');
  await expect(page.getByTestId('repair.downPayment.wrongPayment')).toBeVisible();
  await expect(page.getByTestId('repair.downPayment.primary')).toBeDisabled();
  await tap(page, 'repair.downPayment.wrongPayment.cash');
  await expect(page.getByTestId('repair.downPayment.change')).toHaveText(
    'Rp\u00A030.000 dikurangi dari Tunai.',
  );
  await fill(page, 'repair.downPayment.reason', 'Salah ketik');
  await shoot(page, 'dp-wrong-payment');

  await open(page, 'owner');
  await tap(page, 'repair.board.row.t-2');
  await tap(page, 'repair.ticket.downPayment.correct');
  // The recorded amount is shown above; the field waits for the correct one.
  await expect(page.getByTestId('repair.downPayment.amount.field')).toHaveValue('');
  await expect(page.getByText('Isi dulu DP yang benar.')).toBeVisible();
  await fill(page, 'repair.downPayment.amount', '50000');
  await expect(page.getByText('Jumlahnya masih sama.')).toBeVisible();
  await fill(page, 'repair.downPayment.amount', '30000');
  await expect(page.getByTestId('repair.downPayment.amount.field')).toHaveValue('30.000');
  await fill(page, 'repair.downPayment.reason', 'Salah ketik, pelanggan bayar 30 ribu.');
  await shoot(page, 'dp-correct');
  await tap(page, 'repair.downPayment.primary');
  await expect(page.getByTestId('repair.ticket.downPayment')).toHaveText('−Rp 30.000');
  await page.getByTestId('repair.ticket.balance').scrollIntoViewIfNeeded();
  await shoot(page, 'dp-ticket-owner');
});

test('a cancelled servisan waiting for pickup offers no down payment', async ({ page }) => {
  for (const role of ['counter', 'owner'] as const) {
    await open(page, role);
    await tap(page, 'repair.board.views.pickup');
    await tap(page, 'repair.board.row.t-5');
    await expect(page.getByTestId('repair.ticket.status')).toContainText('Dibatalkan');
    await expect(page.getByTestId('repair.ticket.total')).toBeVisible();
    await expect(page.getByTestId('repair.ticket.downPayment.record')).toHaveCount(0);
    await page.getByTestId('repair.ticket.total').scrollIntoViewIfNeeded();
    await shoot(page, `dp-cancelled-${role}`);
  }
});

/** Printing sits under "Lainnya" with the servisan's other rare moves. */
async function openPrint(page: Page): Promise<void> {
  await tap(page, 'repair.ticket.more.open');
  await tap(page, 'repair.ticket.action.print');
}

test('the counter prints the handover slip, and the next print is a reprint', async ({ page }) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.views.pickup');
  await tap(page, 'repair.board.row.t-4');
  await openPrint(page);
  await expect(page.getByTestId('repair.print')).toBeVisible();
  await shoot(page, 'print-step');
  const popup = page.waitForEvent('popup');
  await tap(page, 'repair.print.primary');
  const slip = await popup;
  await slip.waitForLoadState();
  await expect(slip.getByText('Nota servisan').first()).toBeVisible();
  await slip.screenshot({ path: path.join(ARTIFACTS, 'print-slip-a4.png'), fullPage: true });
  await slip.close();
  // Nothing is logged until the counter says the paper came out.
  await expect(page.getByTestId('repair.print.ask')).toBeVisible();
  await shoot(page, 'print-ask');
  await tap(page, 'repair.print.ask.cancel');
  // The share sheet cannot say either.
  await tap(page, 'repair.print.share');
  await expect(page.getByTestId('repair.print.ask')).toContainText('PDF nota sudah dikirim?');
  await shoot(page, 'print-ask-sent');
  await tap(page, 'repair.print.ask.cancel');
  await tap(page, 'repair.print.back');
  await openPrint(page);
  await expect(page.getByTestId('repair.print.reprint')).toHaveCount(0);
  const again = page.waitForEvent('popup');
  await tap(page, 'repair.print.primary');
  await (await again).close();
  await tap(page, 'repair.print.ask.confirm');
  await expect(page.getByTestId('toast').filter({ visible: true })).toBeVisible();
  await openPrint(page);
  await expect(page.getByTestId('repair.print.reprint')).toBeVisible();
  await shoot(page, 'print-step-reprint');
});

test('the counter sets the paper once in Settings, and printing uses it', async ({ page }) => {
  await open(page, 'counter');
  await tap(page, 'ui.avatarButton');
  await tap(page, 'shell-open-settings');
  await tap(page, 'settings-print-paper');
  await expect(page.getByTestId('repair.paper.choice')).toBeVisible();
  await tap(page, 'repair.paper.choice.a5');
  await shoot(page, 'print-paper');
  await tap(page, 'repair.paper.back');
  await tap(page, 'settings-screen.back');
  await tap(page, 'repair.board.views.pickup');
  await tap(page, 'repair.board.row.t-4');
  await openPrint(page);
  await expect(page.getByTestId('repair.print.paper')).toHaveText('Kertas A5');
  await shoot(page, 'print-step-paper');
  const popup = page.waitForEvent('popup');
  await tap(page, 'repair.print.primary');
  const slip = await popup;
  await slip.waitForLoadState();
  expect(await slip.content()).toContain('size: 148mm 210mm');
  await slip.close();
});

test('the owner sets what the slips print at the top', async ({ page }) => {
  await open(page, 'owner');
  await tap(page, 'ui.avatarButton');
  await tap(page, 'shell-open-settings');
  await tap(page, 'settings-section-repair');
  await tap(page, 'settings-print-settings');
  await expect(page.getByTestId('repair.printSettings')).toBeVisible();
  await shoot(page, 'print-settings');
  await tap(page, 'repair.printSettings.logo.pick');
  await expect(page.getByTestId('repair.printSettings.logoOnDotMatrix')).toBeVisible();
  await fill(page, 'repair.printSettings.name', 'Bolusi Cell Wamena');
  await shoot(page, 'print-settings-logo');
  await page.getByTestId('repair.printSettings.handoverTerms').scrollIntoViewIfNeeded();
  await shoot(page, 'print-settings-terms');
  await fill(page, 'repair.printSettings.receiptNote', 'Follow IG @bolusicell\nWA 0812-4800-1234');
  await page.getByTestId('repair.printSettings.receipt').scrollIntoViewIfNeeded();
  await shoot(page, 'print-settings-receipt');
  await tap(page, 'repair.printSettings.primary');
  await expect(
    page.getByText('Tampilan nota dan struk disimpan.').filter({ visible: true }).first(),
  ).toBeVisible();
});

/** Presses the message button and returns the WhatsApp link it opened; nothing reaches wa.me. */
async function openedWhatsApp(page: Page): Promise<URL> {
  await page.context().route('https://wa.me/**', (route) => route.fulfill({ body: '' }));
  const request = page
    .context()
    .waitForEvent('request', (r) => r.url().startsWith('https://wa.me/'));
  if (!(await page.getByTestId('repair.ticket.action.message').isVisible())) {
    await tap(page, 'repair.ticket.more.open');
  }
  await tap(page, 'repair.ticket.action.message');
  return new URL((await request).url());
}

test('the counter sees a phone nobody collected and messages the customer on WhatsApp', async ({
  page,
}) => {
  await open(page, 'counter');
  await openView(page, 'uncollected');
  await expect(page.getByTestId('repair.board.row.t-7.uncollected')).toContainText(
    '72 hari belum diambil',
  );
  // Only phones past the limit: one repaired yesterday is not listed.
  await expect(page.getByTestId('repair.board.row.t-4')).toHaveCount(0);
  await shoot(page, 'uncollected-board');
  await tap(page, 'repair.board.row.t-7');
  await expect(page.getByTestId('repair.ticket.uncollected')).toBeVisible();
  await shoot(page, 'uncollected-ticket');

  const url = await openedWhatsApp(page);
  expect(`${url.host}${url.pathname}`).toBe('wa.me/6281344556677');
  expect(url.searchParams.get('text')).toContain(
    'Halo Markus, HP Oppo A57 sudah selesai diperbaiki dan bisa diambil',
  );
  expect(url.searchParams.get('text')).toContain('No. servisan: K7Q-0006');
});

test('the counter reminds a customer whose phone waits, and it leaves the list', async ({
  page,
}) => {
  await open(page, 'counter');
  // The tab carries its count as a badge.
  await expect(page.getByTestId('repair.board.views.remind')).toHaveText(/^Perlu dikabari\s*1$/);
  await openView(page, 'remind');
  await expect(page.getByTestId('repair.board.row.t-11')).toBeVisible();
  // How long the phone waited and which reminder is due stand in the technician's place.
  await expect(page.getByTestId('repair.board.row.t-11.due')).toHaveText(
    /^Sudah\ssiap\s5\shari\s·\sPengingat\spertama$/,
  );
  // Done yesterday is not due yet, and past the not-collected flag is on the other list.
  await expect(page.getByTestId('repair.board.row.t-4')).toHaveCount(0);
  await expect(page.getByTestId('repair.board.row.t-7')).toHaveCount(0);
  await shoot(page, 'remind-board');
  await tap(page, 'repair.board.row.t-11');
  const text = (await openedWhatsApp(page)).searchParams.get('text') ?? '';
  expect(text).toContain('No. servisan: K7Q-0003');
  await expect(page.getByTestId('repair.ticket.reminded')).toContainText('Dikabari 1 kali');
  await page.getByTestId('repair.ticket.reminded').scrollIntoViewIfNeeded();
  await shoot(page, 'remind-ticket');
  await tap(page, 'repair.ticket.back');
  await expect(page.getByTestId('repair.board.row.t-11')).toHaveCount(0);
});

test('work in the store past the late limit is on the Terlambat list, saying for how long', async ({
  page,
}) => {
  await open(page, 'technician');
  // The tab carries its count, so late work shows from any list.
  await expect(page.getByTestId('repair.board.views.late')).toHaveText(/^Terlambat\s*1$/);
  await tap(page, 'repair.board.views.late');
  await expect(page.getByTestId('repair.board.row.t-12')).toBeVisible();
  await expect(page.getByTestId('repair.board.row.t-12.late')).toContainText('Terlambat 5 hari');
  // Waiting for a part is not late, however long; nor is work that came in yesterday.
  await expect(page.getByTestId('repair.board.row.t-3')).toHaveCount(0);
  await expect(page.getByTestId('repair.board.row.t-2')).toHaveCount(0);
  await shoot(page, 'late-board');
  // On the full list too, the late row says so.
  await tap(page, 'repair.board.views.active');
  await expect(page.getByTestId('repair.board.row.t-12.late')).toBeVisible();
});

test('the counter asks a customer who took their phone home for a review', async ({ page }) => {
  await open(page, 'counter');
  await openView(page, 'review');
  await expect(page.getByTestId('repair.board.row.t-8')).toBeVisible();
  // Picked up this morning: too soon to ask.
  await expect(page.getByTestId('repair.board.row.t-9')).toHaveCount(0);
  await shoot(page, 'review-board');
  await tap(page, 'repair.board.row.t-8');
  // A claim on its warranty keeps the bar, for a customer back at the counter; the ask is in "Lainnya".
  await tap(page, 'repair.ticket.more.open');
  await expect(page.getByTestId('repair.ticket.action.message')).toHaveAccessibleName(
    'Minta ulasan',
  );
  await shoot(page, 'review-ticket');
  const text = (await openedWhatsApp(page)).searchParams.get('text') ?? '';
  expect(text).toContain('https://g.page/r/contoh-ulasan');
  await tap(page, 'repair.ticket.back');
  await expect(page.getByTestId('repair.board.row.t-8')).toHaveCount(0);
});

test('an owner lets go of a phone nobody collected (Lepas HP), with a reason and a photo', async ({
  page,
}) => {
  await open(page, 'storeOwner');
  await openView(page, 'uncollected');
  await tap(page, 'repair.board.row.t-7');
  await page.getByTestId('repair.ticket.action.release').scrollIntoViewIfNeeded();
  await shoot(page, 'release-offered');
  await tap(page, 'repair.ticket.action.release');
  await expect(page.getByTestId('repair.release.explain')).toContainText('72 hari');
  await fill(page, 'repair.release.reason', 'Pelanggan tidak dapat dihubungi sejak Agustus');
  await tap(page, 'repair.release.photo.press');
  await expect(page.getByRole('button', { name: 'Foto HP. Foto ulang' })).toBeVisible();
  await shoot(page, 'release-step');
  await page.getByText('Lepas HP', { exact: true }).last().click();
  await expect(page.getByTestId('repair.ticket.status')).toContainText('Dilepas');
  await expect(page.getByTestId('repair.ticket.action.release')).toHaveCount(0);
  await shoot(page, 'released');
});

test('a phone not yet past the store’s days, or a counter, is not offered Lepas HP', async ({
  page,
}) => {
  await open(page, 'storeOwner');
  await tap(page, 'repair.board.views.pickup');
  await tap(page, 'repair.board.row.t-4');
  await expect(page.getByTestId('repair.ticket.action.cancel').first()).toBeVisible();
  await expect(page.getByTestId('repair.ticket.action.release')).toHaveCount(0);
  await open(page, 'counter');
  await openView(page, 'uncollected');
  await tap(page, 'repair.board.row.t-7');
  await expect(page.getByTestId('repair.ticket.uncollected')).toBeVisible();
  await expect(page.getByTestId('repair.ticket.action.release')).toHaveCount(0);
});

test('the counter asks the customer about a price change on WhatsApp', async ({ page }) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.row.t-2');
  await tap(page, 'repair.ticket.more.open');
  await expect(page.getByTestId('repair.ticket.action.message')).toHaveAccessibleName(
    'Tanya pelanggan',
  );
  await shoot(page, 'message-price-change');
  const text = (await openedWhatsApp(page)).searchParams.get('text') ?? '';
  expect(text).toContain('- Baterai: Rp');
  expect(text).toContain('Bolehkah kami melanjutkan?');
});

test('a technician gets neither the not-collected list nor the message button', async ({
  page,
}) => {
  await open(page, 'technician');
  await expect(page.getByTestId('repair.board.views.uncollected')).toHaveCount(0);
  await tap(page, 'repair.board.views.pickup');
  await tap(page, 'repair.board.row.t-7');
  await expect(page.getByTestId('repair.ticket.uncollected')).toHaveCount(0);
  await expect(page.getByTestId('repair.ticket.action.message')).toHaveCount(0);
});

test('the store owner sets when a phone counts as not collected', async ({ page }) => {
  await open(page, 'storeOwner');
  await tap(page, 'ui.avatarButton');
  await tap(page, 'shell-open-settings');
  await shoot(page, 'uncollected-settings-row');
  await tap(page, 'settings-section-repair');
  await tap(page, 'settings-uncollected-days');
  await expect(page.getByTestId('repair.uncollected.lateDays.field')).toHaveValue('3');
  await expect(page.getByTestId('repair.uncollected.days.field')).toHaveValue('30');
  await expect(page.getByTestId('repair.uncollected.pickup.0.field')).toHaveValue('3');
  await fill(page, 'repair.uncollected.days', '90');
  await shoot(page, 'uncollected-settings');
  await page.getByTestId('repair.uncollected.reviewDays').scrollIntoViewIfNeeded();
  await shoot(page, 'reminder-settings-review');
  await tap(page, 'repair.uncollected.primary');
  await expect(
    page.getByText('Pengingat disimpan.').filter({ visible: true }).first(),
  ).toBeVisible();
  await tap(page, 'repair.uncollected.back');
  await tap(page, 'settings-screen.back');
  await tap(page, 'settings-screen.back');
  // 72 days is no longer past the limit.
  await openView(page, 'uncollected');
  await expect(page.getByTestId('repair.board.row.t-7')).toHaveCount(0);
});

test('the store owner sets after how many days work is late', async ({ page }) => {
  await open(page, 'storeOwner');
  await tap(page, 'ui.avatarButton');
  await tap(page, 'shell-open-settings');
  await tap(page, 'settings-section-repair');
  await tap(page, 'settings-uncollected-days');
  await fill(page, 'repair.uncollected.lateDays', '0');
  await tap(page, 'repair.uncollected.primary');
  await expect(page.getByText('Isi 1 sampai 60 hari.').first()).toBeVisible();
  await fill(page, 'repair.uncollected.lateDays', '7');
  await shoot(page, 'late-settings');
  await tap(page, 'repair.uncollected.primary');
  await expect(
    page.getByText('Pengingat disimpan.').filter({ visible: true }).first(),
  ).toBeVisible();
  await tap(page, 'repair.uncollected.back');
  await tap(page, 'settings-screen.back');
  await tap(page, 'settings-screen.back');
  // Five days is no longer late.
  await tap(page, 'repair.board.views.late');
  await expect(page.getByTestId('repair.board.row.t-12')).toHaveCount(0);
});

test('taking a part asks how many right under the part picked', async ({ page }) => {
  await open(page, 'owner');
  await tap(page, 'repair.board.row.t-2');
  await tap(page, 'repair.ticket.parts.take');
  const choices = page.locator('[data-testid^="inventory.take.choice."]');
  // Pindai sits beside the search: no row of its own.
  await expect(page.getByTestId('inventory.take.scan').first()).toBeVisible();
  await shoot(page, 'take-part');
  await choices.last().click();
  // The stepper sits right under the picked row, not at the top of a long list.
  const stepper = page.getByTestId('inventory.take.qty').first();
  await expect(stepper).toBeInViewport();
  await expect(page.getByTestId('inventory.take.picked')).toHaveCount(0);
  const row = (await choices.last().boundingBox())!;
  const box = (await stepper.boundingBox())!;
  expect(box.y).toBeGreaterThan(row.y);
  // Scrolled clear of the bottom action, even for the last row.
  await expect
    .poll(async () => {
      const shown = (await stepper.boundingBox())!;
      const footer = (await page
        .getByText('Ambil sparepart', { exact: true })
        .last()
        .boundingBox())!;
      return shown.y + shown.height <= footer.y;
    })
    .toBe(true);
  await page.getByLabel('Tambah').first().click();
  await shoot(page, 'take-part-qty');
  // More than the stock records is allowed, but said.
  for (let i = 0; i < 6; i += 1) await page.getByLabel('Tambah').first().click();
  await expect(stepper).toContainText('Lebih 1 dari stok. Periksa jumlahnya.');
  for (let i = 0; i < 6; i += 1) await page.getByLabel('Kurangi').first().click();
  await expect(stepper).not.toContainText('dari stok');
  // A search that leaves the picked part out still names it with its count, above the list.
  await page.getByTestId('inventory.take.search').locator('input').fill('lem');
  await expect(page.getByTestId('inventory.take.picked')).toContainText('Speaker buzzer');
  await expect(page.getByTestId('inventory.take.qty').locator('input')).toHaveValue('2');
  await page.getByTestId('inventory.take.search').locator('input').fill('');
  await expect(page.getByTestId('inventory.take.picked')).toHaveCount(0);
  await page.getByText('Ambil sparepart', { exact: true }).last().click();
  await expect(page.getByTestId('repair.ticket.parts')).toContainText('2 diambil');
  // The owner sees what it cost on the same row: one list of the parts, not two.
  await expect(page.getByTestId('repair.ticket.parts')).toContainText('Belum ada harga');
  await expect(page.getByTestId('repair.ticket.parts.cost')).toHaveCount(0);
  await page.getByTestId('repair.ticket.parts').scrollIntoViewIfNeeded();
  await shoot(page, 'parts-with-cost');
  // Cancelling then names the part to put back, as Tidak bisa diperbaiki does.
  await tap(page, 'repair.ticket.more.open');
  await tap(page, 'repair.ticket.more.cancel');
  await expect(page.getByTestId('repair.cancel.partsOut')).toContainText('Speaker buzzer');
  await shoot(page, 'cancel-parts-out');
  await page.getByRole('button', { name: 'Kembali' }).filter({ visible: true }).first().click();
  // The part's name opens its page in Barang.
  await page.locator('[data-testid^="repair.ticket.parts.open."]').first().click();
  await expect(page.getByTestId('inventory.part')).toContainText('Speaker buzzer');
  await shoot(page, 'parts-open-item');
});

// QA round F: cancelling is found under "Lainnya" too, and a count that is off says why.
test('Batalkan servisan is under Lainnya as well as at the end of the page', async ({ page }) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.views.pickup');
  await tap(page, 'repair.board.row.t-4');
  await expect(page.getByTestId('repair.ticket.action.cancel')).toHaveCount(1);
  await tap(page, 'repair.ticket.more.open');
  await expect(page.getByTestId('repair.ticket.more.cancel')).toBeVisible();
  await page.waitForTimeout(600);
  await shoot(page, 'ticket-more-cancel');
});

test('Tutup kas asks why when the drawer is off', async ({ page }) => {
  await open(page, 'counter');
  await tap(page, 'shell-tabs.kas');
  await tap(page, 'money.kas.count');
  await fill(page, 'money.count.counted', '1');
  await tap(page, 'money.count.primary');
  await expect(page.getByTestId('money.count.outcome')).toBeVisible();
  await expect(page.getByTestId('money.count.primary')).toBeDisabled();
  await expect(page.getByText('Alasan', { exact: true }).first()).toBeVisible();
  await shoot(page, 'count-reason');
  await fill(page, 'money.count.note', 'Uang kembalian kurang');
  await expect(page.getByTestId('money.count.primary')).toBeEnabled();
});

test('the counter checks the phones on the shelves, and the ones not found are flagged', async ({
  page,
}) => {
  await open(page, 'counter');
  // The lists of the day stand over the board; the rest wait under Lainnya.
  await tap(page, 'repair.board.views.more');
  await expect(page.getByText('Daftar lainnya')).toBeVisible();
  await shoot(page, 'more-lists');
  await tap(page, 'repair.board.views.inStore');
  await expect(page.getByTestId('repair.board.check.last')).toHaveText(
    'HP di rak belum pernah dicek',
  );
  await shoot(page, 'in-store');
  await tap(page, 'repair.board.check.start');

  const rows = page.locator('[data-testid^="repair.check.row."][data-testid$=".primary"]');
  await expect(rows.first()).toBeVisible();
  // Two taps tick two phones; the third is typed by number and tapped from what is left.
  await rows.nth(0).click();
  await rows.nth(1).click();
  const number = (await rows.nth(2).textContent()) ?? '';
  await page.getByTestId('repair.check.search').locator('input').fill(number.replace(/\D/g, ''));
  await expect(rows).toHaveCount(1);
  await shoot(page, 'check-typed');
  await rows.first().click();
  await expect(page.getByTestId('repair.check.search').locator('input')).toHaveValue('');
  await expect(page.getByText(/^3 dari \d+ HP ada di\srak$/)).toBeVisible();
  await shoot(page, 'check-ticked');

  await page.getByText('Simpan hasil cek').first().click();
  await expect(page.getByTestId('repair.check.confirm')).toBeVisible();
  await shoot(page, 'check-confirm');
  await page.getByTestId('repair.check.confirm').getByText('Simpan hasil cek').click();
  await expect(page.getByTestId('repair.check.outcome')).toBeVisible();
  await shoot(page, 'check-saved');
  await tap(page, 'repair.check.close');

  // Back on the board's Tidak ditemukan view, each phone flagged; one turns up after all.
  await expect(page.getByText('Tidak ditemukan saat cek').first()).toBeVisible();
  await shoot(page, 'board-missing');
  // The phone waiting for parts: the counter has no next step on it.
  await page.getByText('Petrus Yikwa').first().click();
  await expect(page.getByTestId('repair.ticket.missing')).toBeVisible();
  await shoot(page, 'ticket-missing');
  await expect(page.getByTestId('repair.ticket.missing')).toContainText('Tidak ditemukan saat cek');
  // Clearing the flag stands with what it clears.
  await tap(page, 'repair.ticket.missing.action');
  await expect(page.getByTestId('repair.ticket.missing')).toBeHidden();
  await expect(page.getByText('HP ditandai sudah ketemu.')).toBeVisible();
});

test('an owner reopens a cancelled servisan still in the store (Buka lagi), with why', async ({
  page,
}) => {
  await open(page, 'owner');
  await tap(page, 'repair.board.views.pickup');
  await tap(page, 'repair.board.row.t-5');
  // A rare move, under Lainnya: the handover stays the next step.
  await tap(page, 'repair.ticket.more.open');
  await expect(page.getByTestId('repair.ticket.action.reopenCancelled')).toBeVisible();
  // HP hilang is there too, last and in red, as in the PC's menu.
  await expect(page.getByTestId('repair.ticket.more.markLost')).toContainText('Tandai HP hilang');
  await page.waitForTimeout(600);
  await shoot(page, 'reopen-offered');
  await tap(page, 'repair.ticket.action.reopenCancelled');
  // A step that names the bill it removes and where the servisan goes back to, and asks why.
  await expect(page.getByTestId('repair.reopenCancelled.explain')).toContainText(
    /Biaya pembatalan Rp.50\.000 dihapus dan status servisan menjadi\sDikerjakan\./,
  );
  await expect(page.getByTestId('repair.reopenCancelled.primary')).toBeDisabled();
  await page.waitForTimeout(600);
  await shoot(page, 'reopen-step');
  await fill(page, 'repair.reopenCancelled.reason', 'Pelanggan jadi servis');
  await page.waitForTimeout(300);
  await shoot(page, 'reopen-reason');
  await tap(page, 'repair.reopenCancelled.primary');
  await expect(page.getByTestId('toast').filter({ visible: true })).toContainText(
    'Servisan dibuka lagi.',
  );
  await expect(page.getByTestId('repair.ticket.status')).toContainText('Dikerjakan');
  await shoot(page, 'reopened');
});

test('the counter is not offered Buka lagi on a cancelled servisan', async ({ page }) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.views.pickup');
  await tap(page, 'repair.board.row.t-5');
  await tap(page, 'repair.ticket.more.open');
  await expect(page.getByTestId('repair.ticket.action.correctDetails')).toBeVisible();
  await expect(page.getByTestId('repair.ticket.action.reopenCancelled')).toHaveCount(0);
});

test('an owner closes a servisan whose phone is lost (HP hilang), with why and how it was settled', async ({
  page,
}) => {
  await open(page, 'storeOwner');
  await tap(page, 'repair.board.row.t-1');
  // The end of the page keeps one red link; HP hilang waits in Lainnya, last and in red.
  await page.getByTestId('repair.ticket.action.cancel').last().scrollIntoViewIfNeeded();
  await expect(page.getByTestId('repair.ticket.action.markLost')).toHaveCount(0);
  await shoot(page, 'lost-page-end');
  await tap(page, 'repair.ticket.more.open');
  await expect(page.getByTestId('repair.ticket.more.markLost')).toContainText('Tandai HP hilang');
  await page.waitForTimeout(600);
  await shoot(page, 'lost-offered');
  await tap(page, 'repair.ticket.more.markLost');
  await expect(page.getByTestId('repair.lost.explain')).toContainText('tanpa biaya');
  await expect(page.getByTestId('repair.lost.downPayment')).toHaveCount(0);
  await fill(page, 'repair.lost.reason', 'Diserahkan ke orang yang salah');
  await fill(page, 'repair.lost.settlement', 'Diganti HP bekas setara');
  await shoot(page, 'lost-step');
  await page.getByText('Tandai hilang', { exact: true }).last().click();
  await expect(page.getByTestId('repair.ticket.status')).toContainText('Hilang');
  await expect(page.getByText('Penyelesaian: Diganti HP bekas setara').first()).toBeAttached();
  // The discount still waiting on it is closed, not left as "Menunggu".
  await expect(page.getByText('Menunggu', { exact: true })).toHaveCount(0);
  await shoot(page, 'lost');
});

test('HP hilang on a servisan holding a DP says the DP goes back afterwards', async ({ page }) => {
  await open(page, 'storeOwner');
  await tap(page, 'repair.board.row.t-2');
  await tap(page, 'repair.ticket.more.open');
  await tap(page, 'repair.ticket.more.markLost');
  await expect(page.getByTestId('repair.lost.downPayment')).toContainText(
    /Ada DP Rp.50\.000\. Kembalikan setelah HP ditandai\shilang\./,
  );
  await shoot(page, 'lost-step-dp');
  await fill(page, 'repair.lost.reason', 'Dicuri');
  await page.getByText('Tandai hilang', { exact: true }).last().click();
  // Nothing is charged: only the DP to give back, never a "Sisa bayar" beside it.
  await expect(page.getByTestId('repair.ticket.balance')).toHaveText('Rp 50.000');
  await expect(page.getByText('Sisa bayar', { exact: true })).toHaveCount(0);
  // Giving it back is the one step left, and no sparepart is taken for a phone that is gone.
  await expect(page.getByTestId('repair.ticket.refund')).toBeVisible();
  await expect(page.getByText('Ambil', { exact: true })).toHaveCount(0);
  await page.getByTestId('repair.ticket.balance').scrollIntoViewIfNeeded();
  await shoot(page, 'lost-dp');
});

test('the counter is not offered HP hilang', async ({ page }) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.row.t-1');
  await expect(page.getByTestId('repair.ticket.action.cancel').first()).toBeVisible();
  await expect(page.getByTestId('repair.ticket.action.markLost')).toHaveCount(0);
});

test('Tunggu sparepart can name the part awaited, and the servisan shows it', async ({ page }) => {
  await open(page, 'technician');
  await tap(page, 'repair.board.row.t-2');
  await tap(page, 'repair.ticket.more.open');
  await tap(page, 'repair.ticket.action.waitForParts');
  await fill(page, 'repair.note.waitForParts.text', 'Menunggu kiriman');
  await shoot(page, 'wait-for-parts-step');
  await tap(page, 'repair.note.waitForParts.part.pick');
  const choices = page.locator('[data-testid^="repair.note.waitForParts.pick.choice."]');
  await expect(choices.first()).toBeVisible();
  await shoot(page, 'wait-for-parts-pick');
  const name = (await choices.first().innerText()).split('\n')[0] ?? '';
  await choices.first().click();
  await expect(page.getByTestId('repair.note.waitForParts.part')).toContainText(name);
  await shoot(page, 'wait-for-parts-picked');
  await tap(page, 'repair.note.waitForParts.primary');
  const awaited = page.getByTestId('repair.ticket.awaitedPart');
  await awaited.scrollIntoViewIfNeeded();
  await expect(awaited).toContainText(name);
  await shoot(page, 'wait-for-parts-awaited');
});

test('the price step says what this customer paid the last time for the same repair', async ({
  page,
}) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.newIntake');
  await fill(page, 'repair.intake.customer.name', 'Yohanis Wenda');
  await page.getByTestId('repair.intake.customer.matches').getByText('Yohanis Wenda').click();
  if ((await page.getByTestId('repair.intake.device.model').count()) === 0)
    await tap(page, 'repair.intake.primary');
  await fill(page, 'repair.intake.device.model', 'A57');
  await fill(page, 'repair.intake.device.brand', 'Oppo');
  await fill(page, 'repair.intake.device.color', 'Hijau');
  await tap(page, 'repair.intake.primary');
  await fill(page, 'repair.intake.condition.complaint', 'Baterai cepat habis');
  await tap(page, 'repair.intake.condition.repairType.battery');
  await page.getByTestId('repair.intake.condition.grade.battery').getByText('Original').click();
  await tap(page, 'repair.intake.condition.restOk');
  await tap(page, 'repair.intake.primary');
  for (let shot = 0; shot < 6; shot += 1) await tap(page, 'repair.intake.primary');
  await tap(page, 'repair.intake.primary');
  // It is said, never filled in: the price stays the counter's to type.
  await expect(page.getByTestId('repair.intake.price.lastPaid')).toContainText('Rp 300.000');
  await shoot(page, 'intake-last-paid');
  // Taken in at Rp 0 to be checked first, its price is typed later: the same fact stands there.
  await fill(page, 'repair.intake.price.description.0', 'Cek baterai');
  await tap(page, 'repair.intake.primary');
  await tap(page, 'repair.intake.primary');
  await skipSlip(page);
  await tap(page, 'repair.ticket.action.changePrice');
  await expect(page.getByTestId('repair.price.change.lastPaid')).toContainText('Rp 300.000');
  await shoot(page, 'price-change-last-paid');
});

test('a customer with several phones is written down once, each phone its own servisan', async ({
  page,
}) => {
  const phone = async (brand: string, model: string, price: string): Promise<void> => {
    await fill(page, 'repair.intake.device.model', model);
    await fill(page, 'repair.intake.device.brand', brand);
    await fill(page, 'repair.intake.device.color', 'Hitam');
    await tap(page, 'repair.intake.primary');
    await fill(page, 'repair.intake.condition.complaint', 'Layar retak');
    await tap(page, 'repair.intake.condition.restOk');
    await tap(page, 'repair.intake.primary');
    for (let shot = 0; shot < 6; shot += 1) await tap(page, 'repair.intake.primary');
    await tap(page, 'repair.intake.primary');
    await fill(page, 'repair.intake.price.description.0', 'LCD');
    await fill(page, 'repair.intake.price.amount.0', price);
    await tap(page, 'repair.intake.primary');
    await tap(page, 'repair.intake.primary');
    await skipSlip(page);
  };
  await open(page, 'counter');
  await tap(page, 'repair.board.newIntake');
  await fill(page, 'repair.intake.customer.name', 'Konter Maju');
  await fill(page, 'repair.intake.customer.phone', '081299887755');
  await tap(page, 'repair.intake.primary');
  await phone('Oppo', 'A58', '400000');
  await shoot(page, 'next-phone');
  // Straight to the next phone: nothing about the customer is asked again.
  await tap(page, 'repair.ticket.action.nextPhone');
  await expect(page.getByTestId('repair.intake.device.model.field')).toHaveValue('');
  await shoot(page, 'next-phone-device');
  await phone('Vivo', 'Y17', '350000');
  await expect(page.getByTestId('repair.ticket.customer')).toContainText('Konter Maju');
  await expect(page.getByTestId('repair.ticket.device')).toContainText('Y17');
  await expect(page.getByTestId('repair.ticket.pastRepairs')).toContainText('Oppo A58');
  // Opened again later it is an ordinary servisan.
  await tap(page, 'repair.ticket.back');
  await page.getByText('Vivo Y17').first().click();
  await expect(page.getByTestId('repair.ticket.customer')).toContainText('Konter Maju');
  await expect(page.getByTestId('repair.ticket.action.nextPhone')).toHaveCount(0);
});

/** Another person of the preview signs in on the same phone, with the store as it was left. */
async function switchTo(page: Page, name: string): Promise<void> {
  await page.locator('[data-testid="ui.avatarButton"]:visible').first().click();
  await tap(page, 'account-menu-switch-user');
  await page.getByText(name).first().click();
  for (const digit of '123456') {
    await page.getByRole('button', { name: digit, exact: true }).click();
  }
}

const seen = (page: Page, testID: string) => page.getByTestId(testID).filter({ visible: true });

test('an approved discount shows the bill it is off, and the counter records the customer’s yes', async ({
  page,
}) => {
  await page.goto('/');
  await tap(page, 'preview.role.storeOwner');
  await seen(page, 'attention.request.ap-1').click();
  await expect(seen(page, 'repair.ticket.approval')).toContainText(
    'Total servisan dari Rp\u00A0750.000 menjadi Rp\u00A0725.000',
  );
  await shoot(page, 'approve-discount-total');
  await seen(page, 'repair.ticket.approval.primary').click();
  await expect(seen(page, 'repair.ticket.approval')).toHaveCount(0);
  await seen(page, 'repair.ticket.back').click();

  await switchTo(page, 'Siti Rahayu');
  await toServisan(page);
  await tap(page, 'repair.board.row.t-1');
  await tap(page, 'repair.ticket.action.decidePrice');
  await expect(page.getByTestId('repair.proposal.primary')).toBeEnabled();
  await shoot(page, 'approved-discount-counter');
  await tap(page, 'repair.proposal.primary');
  await expect(page.getByTestId('repair.ticket.total')).toHaveText('Rp\u00A0725.000');
});

test('the approver of a cancel reads the fee and the DP going back, and why it waits while the phone is out', async ({
  page,
}) => {
  await page.goto('/');
  await tap(page, 'preview.role.counter');
  await toServisan(page);
  await tap(page, 'repair.board.row.t-2');
  await tap(page, 'repair.ticket.more.open');
  await tap(page, 'repair.ticket.more.cancel');
  await tap(page, 'repair.cancel.changeFee');
  await fill(page, 'repair.cancel.feeInput', '20000');
  await fill(page, 'repair.cancel.reason', 'Pelanggan tidak jadi');
  await tap(page, 'repair.cancel.primary');
  await expect(page.getByTestId('repair.ticket.cancelWaiting')).toBeVisible();
  await tap(page, 'repair.ticket.back');

  await switchTo(page, 'Andi Pratama');
  await seen(page, 'attention.request.ap-3').click();
  await expect(seen(page, 'repair.ticket.approval')).toContainText('Rp\u00A030.000');
  await shoot(page, 'approve-cancel-fee');

  await colleague(page, 'sendDeviceOut', {
    ticketId: 't-2',
    to: 'Service Center Samsung',
    phone: null,
    note: '',
    photo: { mediaId: 'm', sha256: 'a'.repeat(64) },
  });
  await expect(seen(page, 'repair.ticket.approval.primary')).toBeDisabled();
  await shoot(page, 'approve-cancel-held');
});

test('a Teknisi, who may not read payments, sees no debt on a servisan taken home', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=technician');
  await toServisan(page);
  await openView(page, 'returned');
  const row = page.getByTestId('repair.board.row.t-9');
  await expect(row).toBeVisible();
  await expect(page.getByTestId(/^repair\.board\.row\.[^.]+\.owed$/)).toHaveCount(0);
  await expect(row).not.toContainText('Belum lunas');
  await shoot(page, 'technician-returned-board');
  await row.click();
  await expect(page.getByTestId('repair.ticket.contentInner')).toBeVisible();
  await expect(page.getByTestId('repair.ticket.unpaid')).toHaveCount(0);
  await expect(page.getByTestId('repair.ticket.balance')).toHaveCount(0);
  await expect(page.getByTestId('repair.ticket.debt')).toHaveCount(0);
  await shoot(page, 'technician-returned');
});

test('a mistyped price is put right, and the old one stays on the line and in the history', async ({
  page,
}) => {
  await open(page, 'owner');
  await tap(page, 'repair.board.row.t-1');
  await tap(page, 'repair.ticket.action.changePrice');
  await shoot(page, 'price-change-start');
  await tap(page, 'repair.price.change.correct');
  await shoot(page, 'price-correct-pick');
  await tap(page, 'repair.price.pick.line-LCD A14 original-650000');
  // Back goes one step at a time: to the prices, then to Ubah harga.
  await tap(page, 'repair.price.correct.back');
  await expect(page.getByTestId('repair.price.pick')).toBeVisible();
  await tap(page, 'repair.price.pick.back');
  await tap(page, 'repair.price.change.correct');
  await tap(page, 'repair.price.pick.line-LCD A14 original-650000');
  await expect(page.getByTestId('repair.price.correct.primary')).toBeDisabled();
  await shoot(page, 'price-correct-empty');
  await fill(page, 'repair.price.correct.amount', '65000');
  await expect(page.getByTestId('repair.price.correct.newTotal')).toHaveText(
    'Total Rp\u00A0750.000 →\u00A0Rp\u00A0165.000',
  );
  await fill(page, 'repair.price.correct.reason', 'Kelebihan satu nol');
  await shoot(page, 'price-correct-lower');
  await tap(page, 'repair.price.correct.primary');
  await expect(page.getByTestId('repair.price.correct')).toHaveCount(0);
  const line = page.getByTestId('repair.ticket.line.line-LCD A14 original-650000');
  await expect(line).toContainText('Rp\u00A065.000');
  await expect(line).toContainText('Sebelumnya Rp\u00A0650.000');
  await line.scrollIntoViewIfNeeded();
  await shoot(page, 'price-corrected');
  const event = page.getByText('Rp\u00A0650.000 → Rp\u00A065.000').first();
  await event.scrollIntoViewIfNeeded();
  await shoot(page, 'price-corrected-history');
});

test('the counter asks an owner to lower a mistyped price, and raises one once the customer agreed', async ({
  page,
}) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.row.t-1');
  await tap(page, 'repair.ticket.action.changePrice');
  await tap(page, 'repair.price.change.correct');
  await tap(page, 'repair.price.pick.line-Pasang LCD-100000');
  await fill(page, 'repair.price.correct.amount', '10000');
  await fill(page, 'repair.price.correct.reason', 'Salah ketik');
  await expect(page.getByTestId('repair.price.correct.note')).toContainText('persetujuan');
  await shoot(page, 'price-correct-ask');
  await tap(page, 'repair.price.correct.primary');
  await expect(page.getByTestId('repair.price.correct')).toHaveCount(0);
  await expect(
    page.getByText('Pasang LCD · Rp\u00A0100.000 → Rp\u00A010.000').first(),
  ).toBeVisible();
  await shoot(page, 'price-correct-asked');
  await tap(page, 'repair.ticket.action.changePrice');
  await tap(page, 'repair.price.change.correct');
  await tap(page, 'repair.price.pick.line-Pasang LCD-100000');
  await fill(page, 'repair.price.correct.amount', '20000');
  await fill(page, 'repair.price.correct.reason', 'Salah ketik');
  await expect(page.getByTestId('repair.price.correct.primary')).toBeDisabled();
  await shoot(page, 'price-correct-waiting');
  await fill(page, 'repair.price.correct.amount', '150000');
  await expect(page.getByTestId('repair.price.correct.primary')).toHaveText('Pelanggan setuju');
  await shoot(page, 'price-correct-raise');
  await tap(page, 'repair.price.correct.primary');
  await expect(page.getByTestId('repair.ticket.line.line-Pasang LCD-100000')).toContainText(
    'Rp\u00A0150.000',
  );
});

test('the counter moves the promised day and tells the customer', async ({ page }) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.row.t-1');
  await page.getByTestId('repair.ticket.readyBy').scrollIntoViewIfNeeded();
  await shoot(page, 'ready-by-fact');
  await tap(page, 'repair.ticket.action.changeReadyBy');
  await expect(page.getByTestId('repair.readyBy.primary')).toBeDisabled();
  await shoot(page, 'ready-by-step');
  await tap(page, 'repair.readyBy.day.7');
  await shoot(page, 'ready-by-picked');
  await page.context().route('https://wa.me/**', (route) => route.fulfill({ body: '' }));
  const request = page
    .context()
    .waitForEvent('request', (r) => r.url().startsWith('https://wa.me/'));
  await tap(page, 'repair.readyBy.primary');
  expect(new URL((await request).url()).searchParams.get('text')).toContain('28/07/2026');
  await expect(page.getByTestId('repair.readyBy')).toHaveCount(0);
  await expect(page.getByText('Estimasi selesai: Selasa, 28 Jul.')).toBeVisible();
  await expect(page.getByTestId('repair.ticket.timeline')).toContainText('Estimasi selesai diubah');
  await shoot(page, 'ready-by-moved');
});

test('a technician leaves a note the next person sees on the page', async ({ page }) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.row.t-1');
  await expect(page.getByTestId('repair.ticket.notes')).toHaveCount(0);
  await tap(page, 'repair.ticket.more.open');
  await page.waitForTimeout(600);
  await shoot(page, 'note-more');
  await tap(page, 'repair.ticket.action.addNote');
  await expect(page.getByTestId('repair.addNote.primary')).toBeDisabled();
  await fill(page, 'repair.addNote.note', 'Baut kanan bawah hilang. Telepon pelanggan sore saja.');
  await shoot(page, 'note-step');
  await tap(page, 'repair.addNote.primary');
  const notes = page.getByTestId('repair.ticket.notes');
  await expect(notes).toContainText('Baut kanan bawah hilang');
  await notes.scrollIntoViewIfNeeded();
  await shoot(page, 'note-shown');
});

test('a phone collected by someone else names them on the page', async ({ page }) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.views.pickup');
  await tap(page, 'repair.board.row.t-4');
  await tap(page, 'repair.ticket.action.handover');
  await payCash(page);
  await fill(page, 'repair.handover.pay.line0.tendered', '15000');
  await tickHandoverChecks(page);
  await tap(page, 'repair.handover.photo.press');
  await tap(page, 'repair.handover.signature.press');
  await page.getByTestId('repair.handover.otherTaker').scrollIntoViewIfNeeded();
  await shoot(page, 'other-taker-link');
  await tap(page, 'repair.handover.otherTaker');
  await fill(page, 'repair.handover.collectedBy', 'Maria (adik)');
  // The signature given was the customer's: whoever takes the phone signs anew.
  await expect(page.getByTestId('repair.handover.primary')).toBeDisabled();
  await tap(page, 'repair.handover.signature.press');
  await expect(page.getByText('Tanda tangan yang mengambil')).toBeVisible();
  await shoot(page, 'other-taker');
  await tap(page, 'repair.handover.primary');
  await skipSlip(page);
  await expect(page.getByTestId('repair.ticket.collectedBy')).toContainText('Maria (adik)');
  await expect(page.getByTestId('repair.ticket.passcode')).toHaveCount(0);
  await page.getByTestId('repair.ticket.collectedBy').scrollIntoViewIfNeeded();
  await shoot(page, 'other-taker-shown');
});

test('a second number is asked for quietly at the intake', async ({ page }) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.newIntake');
  await fill(page, 'repair.intake.customer.name', 'Markus Kogoya');
  await fill(page, 'repair.intake.customer.phone', '081244556677');
  await shoot(page, 'intake-other-phone-link');
  await tap(page, 'repair.intake.customer.addOther');
  await fill(page, 'repair.intake.customer.otherPhone', '081355556666');
  await shoot(page, 'intake-other-phone');
});

test('the risks a customer agrees to are one line at the intake, and read on the servisan', async ({
  page,
}) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.newIntake');
  await fill(page, 'repair.intake.customer.name', 'Markus Kogoya');
  await tap(page, 'repair.intake.primary');
  await tap(page, 'repair.intake.device.brandChoice.Samsung');
  await fill(page, 'repair.intake.device.model', 'Galaxy A12');
  await tap(page, 'repair.intake.primary');
  await fill(page, 'repair.intake.condition.complaint', 'Mati setelah kena air');
  await tap(page, 'repair.intake.condition.restOk');
  await page.getByTestId('repair.intake.condition.addRisks').scrollIntoViewIfNeeded();
  await shoot(page, 'intake-risks-link');
  await tap(page, 'repair.intake.condition.addRisks');
  await tap(page, 'repair.intake.condition.risks.item.dead');
  await tap(page, 'repair.intake.condition.risks.item.screen');
  await tap(page, 'repair.intake.condition.risks.data.no');
  await page.getByTestId('repair.intake.condition.risks.data').scrollIntoViewIfNeeded();
  await shoot(page, 'intake-risks');
  await tap(page, 'repair.intake.primary');
  for (let shot = 0; shot < 6; shot += 1) await tap(page, 'repair.intake.primary');
  await tap(page, 'repair.intake.primary');
  await fill(page, 'repair.intake.price.description.0', 'Cek dulu');
  await tap(page, 'repair.intake.primary');
  const review = page.getByTestId('repair.intake.review.risks');
  await expect(review).toContainText('Data jangan dihapus');
  await review.scrollIntoViewIfNeeded();
  await shoot(page, 'intake-risks-review');
  await tap(page, 'repair.intake.primary');
  await tap(page, 'repair.print.back');
  const agreed = page.getByTestId('repair.ticket.risks');
  await expect(agreed).toContainText('HP bisa mati total');
  await agreed.scrollIntoViewIfNeeded();
  await shoot(page, 'risks-shown');
  await tap(page, 'repair.ticket.action.agreeRisks');
  await expect(page.getByTestId('repair.agreeRisks.primary')).toBeDisabled();
  await tap(page, 'repair.agreeRisks.data.yes');
  await shoot(page, 'risks-step');
  await tap(page, 'repair.agreeRisks.primary');
  await expect(agreed).toContainText('Data boleh dihapus');
});

test('ringing the customer asks whether they answered, and the page says so', async ({ page }) => {
  await open(page, 'counter');
  await tap(page, 'repair.board.row.t-1');
  await tap(page, 'repair.ticket.action.correctDetails');
  await tap(page, 'repair.correct.customer.addOther');
  await fill(page, 'repair.correct.customer.otherPhone', '081355556666');
  await tap(page, 'repair.correct.primary');
  await expect(page.getByTestId('repair.ticket.otherPhone')).toBeVisible();
  // No dialler here, and the browser takes no more taps while it waits for one.
  await page.evaluate(() => {
    const { navigation } = window as unknown as { navigation: EventTarget };
    navigation.addEventListener('navigate', (event) => event.preventDefault());
  });
  await tap(page, 'repair.ticket.otherPhone');
  await expect(page.getByTestId('repair.logCall.primary')).toBeDisabled();
  await shoot(page, 'call-step');
  await tap(page, 'repair.logCall.answered.no');
  await tap(page, 'repair.logCall.primary');
  await expect(page.getByTestId('repair.ticket.lastCall')).toContainText('Tidak diangkat');
  await shoot(page, 'call-logged');
});
