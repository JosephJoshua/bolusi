/**
 * Automatic WhatsApp on the phone: the question at intake, what the servisan says, a message that
 * did not arrive in Perlu dikabari, and the owner's settings with this month's cost. Screenshots go
 * to `artifacts/whatsapp/`.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { toServisan, openView } from './shell';

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();

async function open(page: Page, state: string, sends = true): Promise<void> {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto(`/?screen=repair&state=${state}${sends ? '&whatsapp=1' : ''}`);
  await toServisan(page);
}

const field = (page: Page, testID: string) => page.getByTestId(`${testID}.field`).first();

test('intake asks before anything is sent automatically', async ({ page }) => {
  const shoot = (name: string) => check(page, 'whatsapp', name);
  await open(page, 'counter');
  await tap(page, 'repair.board.newIntake');
  await field(page, 'repair.intake.customer.name').fill('Ester Mandowen');
  await field(page, 'repair.intake.customer.phone').fill('081240001234');
  await expect(page.getByTestId('repair.intake.customer.messages')).toBeVisible();
  await expect(page.getByTestId('repair.intake.customer.matches')).toBeVisible();
  await tap(page, 'repair.intake.primary');
  // Unanswered, it stays on the question.
  await expect(page.getByTestId('repair.intake.customer.messages')).toBeVisible();
  await expect(page.getByTestId('repair.intake.customer.messages.error')).toBeInViewport();
  await shoot('intake-unanswered');
  await page
    .getByTestId('repair.intake.customer.messages')
    .getByText('Ya', { exact: true })
    .click();
  await shoot('intake-yes');
  await tap(page, 'repair.intake.primary');
  // The name is on file under another number: asked once, before a second customer is made.
  await tap(page, 'repair.intake.customer.notSame');
  await expect(page.getByTestId('repair.intake.device.model.field')).toBeVisible();
});

test('a message that did not arrive waits in Perlu dikabari with its reason', async ({ page }) => {
  const shoot = (name: string) => check(page, 'whatsapp', name);
  await open(page, 'counter');
  await openView(page, 'remind');
  await expect(page.getByTestId('repair.board.row.t-4')).toContainText('Pesan tidak terkirim');
  await shoot('not-delivered-list');
  await tap(page, 'repair.board.row.t-4');
  await expect(page.getByTestId('repair.ticket.messages')).toContainText('Ya');
  await expect(page.getByTestId('repair.ticket.untold')).toContainText('Telepon');
  await shoot('not-delivered-ticket');
  await page.getByTestId('repair.ticket.messages').scrollIntoViewIfNeeded();
  await shoot('ticket-answer');
});

test('the limit used up asks the counter to tell the customer, which takes them off the list', async ({
  page,
}) => {
  const shoot = (name: string) => check(page, 'whatsapp', name);
  await open(page, 'counter');
  await openView(page, 'remind');
  await tap(page, 'repair.board.row.t-2');
  const untold = page.getByTestId('repair.ticket.untold').first();
  await expect(untold).toContainText('Batas biaya WhatsApp bulan ini habis');
  await shoot('limit-ticket');
  await page.evaluate(() => {
    window.open = () => null;
  });
  await untold.getByRole('button').click();
  await expect(untold).toBeHidden();
});

test('what the customer wrote back is read on the servisan', async ({ page }) => {
  const shoot = (name: string) => check(page, 'whatsapp', name);
  await open(page, 'counter');
  await openView(page, 'remind');
  await tap(page, 'repair.board.row.t-2');
  const replies = page.getByTestId('repair.ticket.replies').first();
  await expect(replies).toContainText('Kemarin baterainya');
  await expect(replies).not.toContainText('Pesan suara');
  // The price they agreed to in words still waits for its answer.
  await expect(page.getByTestId('repair.ticket.replies.priceNote')).toBeVisible();
  await replies.scrollIntoViewIfNeeded();
  await shoot('replies');
  await tap(page, 'repair.ticket.replies.earlier');
  await expect(replies).toContainText('Pesan suara');
  await expect(page.getByTestId('repair.ticket.replies.earlier')).toBeHidden();
  await replies.scrollIntoViewIfNeeded();
  await shoot('replies-all');
});

test('the owner sees what it cost this month and changes the limit', async ({ page }) => {
  const shoot = (name: string) => check(page, 'whatsapp', name);
  await open(page, 'storeOwner');
  await tap(page, 'ui.avatarButton');
  await tap(page, 'shell-open-settings');
  await tap(page, 'settings-section-repair');
  await page.getByTestId('settings-automatic-messages').scrollIntoViewIfNeeded();
  await shoot('settings-row');
  await tap(page, 'settings-automatic-messages');
  await expect(page.getByTestId('repair.messages.month')).toContainText('Batas hampir habis');
  await shoot('settings');
  await page.getByTestId('repair.messages.what').scrollIntoViewIfNeeded();
  await shoot('settings-what');
  await field(page, 'repair.messages.limit').fill('5000');
  await tap(page, 'repair.messages.primary');
  await expect(page.getByTestId('repair.messages')).toContainText('Rp 10.000');
  await field(page, 'repair.messages.limit').scrollIntoViewIfNeeded();
  await shoot('settings-bad-limit');
  await field(page, 'repair.messages.limit').fill('750000');
  await tap(page, 'repair.messages.primary');
  await expect(page.getByTestId('repair.messages')).toContainText('WhatsApp otomatis disimpan.');
  await field(page, 'repair.messages.limit').fill('400000');
  await tap(page, 'repair.messages.primary');
  await expect(page.getByTestId('repair.messages.month')).toContainText('Habis, pesan berhenti');
  await shoot('settings-used-up');
});

test('a store with no number yet is told why it cannot be turned on', async ({ page }) => {
  const shoot = (name: string) => check(page, 'whatsapp', name);
  await open(page, 'storeOwner', false);
  await tap(page, 'ui.avatarButton');
  await tap(page, 'shell-open-settings');
  await tap(page, 'settings-section-repair');
  await tap(page, 'settings-automatic-messages');
  await expect(page.getByTestId('repair.messages.blocked')).toContainText('Tidak wajib');
  await expect(page.getByTestId('repair.messages.link')).toBeHidden();
  await shoot('settings-no-number');
});

test('the main owner goes from the automatic messages to linking a number, and back', async ({
  page,
}) => {
  const shoot = (name: string) => check(page, 'whatsapp', name);
  await open(page, 'owner', false);
  await tap(page, 'ui.avatarButton');
  await tap(page, 'shell-open-settings');
  await tap(page, 'settings-section-repair');
  await tap(page, 'settings-automatic-messages');
  await shoot('settings-no-number-owner');
  await tap(page, 'repair.messages.link');
  await expect(page.getByTestId('repair.number.whose')).toBeVisible();
  await page.getByRole('button', { name: 'Kembali' }).first().click();
  await expect(page.getByTestId('repair.messages.link')).toBeVisible();
});

test('an owner links their own WhatsApp, leaves it to another store, and takes it up again', async ({
  page,
}) => {
  const shoot = (name: string) => check(page, 'whatsapp', name);
  const at = (testID: string) => page.getByTestId(`repair.number${testID}`).first();
  await open(page, 'owner', false);
  await tap(page, 'ui.avatarButton');
  await tap(page, 'shell-open-settings');
  await tap(page, 'settings-section-repair');
  await tap(page, 'settings-whatsapp-number');
  await expect(at('.optional')).toContainText('Tidak wajib');
  await shoot('number-whose');
  await tap(page, 'repair.number.whose.mine');
  await expect(at('.before')).toContainText('Masih WhatsApp biasa?');
  await shoot('own-begin');
  await at('.changes').scrollIntoViewIfNeeded();
  await shoot('own-changes');
  await tap(page, 'repair.number.primary');
  await field(page, 'repair.number.phone').fill('0812 4800 5678');
  await shoot('own-type');
  await tap(page, 'repair.number.primary');
  await at('.waiting').scrollIntoViewIfNeeded();
  await shoot('own-steps');
  await expect(at('.other')).toBeVisible({ timeout: 20_000 });
  await at('.useOther').click();
  await expect(at('.key')).toBeVisible({ timeout: 20_000 });
  await field(page, 'repair.number.apiKey').fill('dh_live_contoh-saya-1234');
  await tap(page, 'repair.number.primary');
  await expect(at('')).toContainText('Hanya Anda');
  await shoot('own-linked');
  await at('.unlink').click();
  await expect(at('.confirm')).toContainText('Bolusi Waisai');
  await shoot('own-leave');
  await at('.confirm').getByRole('button', { name: 'Berhenti gunakan nomor' }).click();
  await tap(page, 'repair.number.whose.mine');
  await expect(at('.own')).toContainText('Bolusi Waisai');
  await shoot('own-again');
  await tap(page, 'repair.number.primary');
  await expect(at('')).toContainText('Terhubung');
});

test("the owner links the store's number, corrected to the one that was scanned", async ({
  page,
}) => {
  const shoot = (name: string) => check(page, 'whatsapp', name);
  const at = (testID: string) => page.getByTestId(`repair.number${testID}`).first();
  await open(page, 'owner', false);
  await tap(page, 'ui.avatarButton');
  await tap(page, 'shell-open-settings');
  await tap(page, 'settings-section-repair');
  await tap(page, 'settings-whatsapp-number');
  await tap(page, 'repair.number.whose.store');
  // What it changes comes before anything is asked for.
  await expect(at('.changes')).toContainText('WhatsApp Windows tidak bisa');
  await shoot('number-begin');
  await tap(page, 'repair.number.primary');
  await shoot('number-type');
  await field(page, 'repair.number.phone').fill('12');
  await tap(page, 'repair.number.primary');
  await expect(at('')).toContainText('Format nomor salah.');
  await field(page, 'repair.number.phone').scrollIntoViewIfNeeded();
  await shoot('number-bad');
  await field(page, 'repair.number.phone').fill('0811 4800 1234');
  await tap(page, 'repair.number.primary');
  await expect(at('.setup')).toBeVisible();
  await shoot('number-steps-top');
  await at('.waiting').scrollIntoViewIfNeeded();
  await shoot('number-steps');
  await expect(at('.other')).toBeVisible({ timeout: 20_000 });
  await at('.useOther').scrollIntoViewIfNeeded();
  await shoot('number-other');
  await at('.useOther').click();
  await expect(at('.key')).toBeVisible({ timeout: 20_000 });
  await field(page, 'repair.number.apiKey').fill('dh_live_contoh-salah');
  await tap(page, 'repair.number.primary');
  await expect(at('.key')).toContainText('bukan untuk nomor ini');
  await shoot('number-key-refused');
  await field(page, 'repair.number.apiKey').fill('dh_live_contoh-toko-1234');
  await tap(page, 'repair.number.primary');
  await expect(at('')).toContainText('Terhubung');
  await shoot('number-linked');
  await at('.web').scrollIntoViewIfNeeded();
  await shoot('number-web');
  await at('.unlink').click();
  await shoot('number-unlink');
});
