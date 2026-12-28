/**
 * Android's back closes what is on top, one level at a time, and coming back finds a screen as it was
 * left. Screenshots go to `artifacts/<project>/back/`.
 */
import type { Page } from '@playwright/test';

import { expect, sheetUp, shoot as check, test } from './qa';
import { pressHardwareBack as back, readKind, withHardwareBack } from './shell.js';

const shoot = (page: Page, name: string) => check(page, 'back', name);
const seen = (page: Page, testID: string) =>
  page.getByTestId(testID).filter({ visible: true }).first();
const tap = (page: Page, testID: string) => seen(page, testID).click();

test.use({ viewport: { width: 360, height: 640 } });
test.beforeEach(({ page }) => withHardwareBack(page));

async function owner(page: Page, section?: 'summary'): Promise<void> {
  await page.goto('/?screen=repair&state=owner-ai');
  await expect(page.getByTestId('attention')).toBeVisible();
  if (section !== undefined) await tap(page, `beranda-sections.${section}`);
}

async function ask(page: Page, question: string): Promise<void> {
  await seen(page, 'assistant-composer.field').fill(question);
  await tap(page, 'assistant-composer.send');
}

test('back closes the sheet, the photo or the step on top, never the place under it', async ({
  page,
}) => {
  await owner(page);
  await readKind(page, 'handoverPhoto', 'Foto serah terima berbeda');
  await tap(page, 'attention.handoverPhoto.t-8');
  await sheetUp(page, 'attention.handoverPhotos.open');
  await page.getByTestId('attention.handoverPhotos.open.compare.after').click();
  await expect(page.getByTestId('attention.handoverPhotos.open.viewer')).toBeVisible();
  await back(page);
  await expect(page.getByTestId('attention.handoverPhotos.open.viewer')).toHaveCount(0);
  await expect(page.getByTestId('attention.handoverPhotos.open')).toBeVisible();
  await back(page);
  await expect(page.getByTestId('attention.handoverPhotos.open')).toHaveCount(0);
  await expect(page.getByTestId('attention')).toBeVisible();

  await readKind(page, 'margins', 'Persen untung di bawah batas');
  await tap(page, 'attention.margin.p-3');
  await tap(page, 'attention.margin.change');
  await expect(page.getByTestId('attention.part.current')).toBeVisible();
  await back(page);
  await expect(page.getByTestId('attention.part.current')).toHaveCount(0);
  await expect(page.getByTestId('attention')).toBeVisible();
});

test('back closes the settings of Perkiraan uang, then returns to Ringkasan as it was left', async ({
  page,
}) => {
  await owner(page, 'summary');
  // The browser moves a page along when something comes in above; a phone does not.
  await page.addStyleTag({ content: '* { overflow-anchor: none; }' });
  // Not "Minggu ini": the demo's day is a Monday, when it and "Hari ini" read the same.
  await page.getByTestId('beranda-period').getByText('Bulan ini').click();
  await seen(page, 'beranda-ahead-open').scrollIntoViewIfNeeded();
  // react-native-web tells the last of a scroll a moment after it stops.
  await page.waitForTimeout(300);
  await tap(page, 'beranda-ahead-open');
  await expect(page.getByTestId('ahead-screen')).toBeVisible();
  await tap(page, 'ahead-settings-change');
  await sheetUp(page, 'ahead-form');
  await page.getByTestId('ahead-form-payday').getByText('Tanggal lain').click();
  await page.getByTestId('ahead-form-day.field').fill('31');
  await tap(page, 'ahead-form-save');
  await expect(page.getByTestId('ahead-form')).toContainText('Untuk tanggal 31');
  // At the large font "Tanggal 1" takes two lines in its third of the row.
  await check(page, 'back', 'payday-31', { allow: ['word-alone'] });
  await back(page);
  await expect(page.getByTestId('ahead-form')).toHaveCount(0);
  await expect(page.getByTestId('ahead-screen')).toBeVisible();
  await back(page);
  await expect(page.getByTestId('beranda-screen')).toBeVisible();
  await expect(page.getByTestId('assistant-comparison-payments')).toContainText('bulan lalu');
  await expect(seen(page, 'beranda-ahead-open')).toBeInViewport();
});

test('Perlu dicek keeps its kind and place while something it listed is open', async ({ page }) => {
  await owner(page);
  await readKind(page, 'handoverPhoto', 'Foto serah terima berbeda');
  await tap(page, 'attention.handoverPhoto.t-8');
  await sheetUp(page, 'attention.handoverPhotos.open');
  await tap(page, 'attention.handoverPhotos.open.openTicket');
  await expect(page.getByTestId('repair.ticket')).toBeVisible();
  await back(page);
  await expect(page.getByTestId('attention')).toBeVisible();
  await expect(page.getByTestId('attention.handoverPhotos')).toBeVisible();
  await expect(page.getByTestId('attention.margins')).toHaveCount(0);
});

test('the second tap of a double tap on a sheet lands on nothing', async ({ page }) => {
  await owner(page);
  await readKind(page, 'handoverPhoto', 'Foto serah terima berbeda');
  await tap(page, 'attention.handoverPhoto.t-8');
  await sheetUp(page, 'attention.handoverPhotos.open');
  const close = seen(page, 'attention.handoverPhotos.check');
  const box = (await close.boundingBox())!;
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  // The guard stands for a moment only, too short for a second tap sent from here on a busy machine.
  // So the page itself, watching since before the first tap, notes what a second one would land on.
  await page.evaluate(({ x, y }) => {
    new MutationObserver((_, observer) => {
      const guard = document.querySelector('[data-testid="tap-guard"]');
      if (guard === null) return;
      observer.disconnect();
      document.body.dataset['secondTap'] =
        document.elementFromPoint(x, y) === guard ? 'nothing' : 'something';
    }).observe(document.body, { childList: true, subtree: true });
  }, at);
  await page.mouse.click(at.x, at.y);
  await expect(page.locator('body')).toHaveAttribute('data-second-tap', 'nothing');
  await expect(page.getByTestId('attention.handoverPhotos.open')).toHaveCount(0);
  await expect(page.getByTestId('attention')).toBeVisible();
  await expect(page.getByTestId('tap-guard')).toHaveCount(0);
});

test('in Tanya AI back goes up one level, and a half typed question waits', async ({ page }) => {
  await owner(page, 'summary');
  await tap(page, 'beranda-ask');
  await expect(seen(page, 'assistant-points-more')).toBeVisible();
  await shoot(page, 'assistant-points-more');
  await page.getByRole('button', { name: 'Buka riwayat' }).first().click();
  await expect(seen(page, 'assistant-history-list')).toBeVisible();
  for (const inside of ['assistant-reminders', 'assistant-memories']) {
    await tap(page, `${inside}-open`);
    await expect(seen(page, inside)).toBeVisible();
    await expect(seen(page, 'assistant-history-list')).toHaveCount(0);
    await back(page);
    await expect(seen(page, 'assistant-history-list')).toBeVisible();
  }
  await back(page);
  await seen(page, 'assistant-composer.field').fill('Berapa kas');
  await back(page);
  await expect(page.getByTestId('assistant-screen')).toHaveCount(0);
  await tap(page, 'beranda-ask');
  await expect(seen(page, 'assistant-composer.field')).toHaveValue('Berapa kas');
  await ask(page, 'Servisan mana yang terlambat?');
  await expect(page.getByTestId('assistant-answer')).toBeVisible();
  await back(page);
  await tap(page, 'beranda-ask');
  await expect(seen(page, 'assistant-composer.field')).toHaveValue('');
});

test('a double tap on Send still asks', async ({ page }) => {
  await owner(page, 'summary');
  await tap(page, 'beranda-ask');
  await seen(page, 'assistant-composer.field').fill('Servisan mana yang terlambat?');
  await tap(page, 'assistant-composer.send');
  // Send has turned into Stop under the finger by the second tap.
  await tap(page, 'assistant-composer.stop');
  await expect(page.getByTestId('assistant-answer')).toContainText('7 servisan');
});

test('what a Tanya AI draft became opens with the way back to the answer', async ({ page }) => {
  await owner(page, 'summary');
  await tap(page, 'beranda-ask');
  await ask(page, 'Catat biaya token listrik 350 ribu');
  await tap(page, 'money.draft.primary');
  await expect(page.getByTestId('money.draft.receipt')).toBeVisible();
  await tap(page, 'money.draft.primary');
  await expect(page.getByTestId('money.draft.outcome')).toContainText('Tersimpan');
  await tap(page, 'money.draft.open');
  await expect(seen(page, 'assistant-back-to')).toBeVisible();
  await shoot(page, 'draft-opened');
  await tap(page, 'assistant-back-to');
  await expect(page.getByTestId('money.draft.outcome')).toBeVisible();
});

test('the way back to an answer goes with the person who asked', async ({ page }) => {
  await owner(page, 'summary');
  await tap(page, 'beranda-ask');
  await ask(page, 'Catat biaya token listrik 350 ribu');
  await tap(page, 'money.draft.primary');
  await expect(page.getByTestId('money.draft.receipt')).toBeVisible();
  await tap(page, 'money.draft.primary');
  await tap(page, 'money.draft.open');
  await expect(seen(page, 'assistant-back-to')).toBeVisible();
  for (const name of ['Budi Santoso', 'Andi Pratama']) {
    await tap(page, 'ui.avatarButton');
    await tap(page, 'account-menu-switch-user');
    await page.getByText(name).first().click();
    // The preview opens on any PIN.
    for (const digit of '123456') {
      await page.getByRole('button', { name: digit, exact: true }).click();
    }
    await expect(seen(page, 'ui.avatarButton')).toBeVisible();
  }
  // On Kas again, where the answer had led; the answer itself was put away in between.
  await expect(page.getByTestId('money.kas').first()).toBeVisible();
  await expect(page.getByTestId('assistant-back-to')).toHaveCount(0);
});

test('Kas filled in from a monthly cost is left without a question until something is typed', async ({
  page,
}) => {
  await owner(page);
  const record = async () => {
    await page.locator('[data-testid^="attention.recurringCost.rc-1."]').first().click();
    await sheetUp(page, 'attention.recurringCost.open');
    await tap(page, 'attention.recurringCost.open.record');
    await expect(page.getByTestId('money.move.amount.field')).toHaveValue('3.000.000');
  };
  await readKind(page, 'recurring', 'Biaya rutin belum dicatat');
  await record();
  await back(page);
  await expect(page.getByTestId('money.move.amount.field')).toHaveCount(0);

  await tap(page, 'shell-tabs.beranda');
  await record();
  await page.getByTestId('money.move.amount.field').fill('3100000');
  await back(page);
  await expect(page.getByText('Keluar tanpa menyimpan?')).toBeVisible();
  // Back once more is "stay": the form is still there.
  await back(page);
  await expect(page.getByText('Keluar tanpa menyimpan?')).toHaveCount(0);
  await expect(page.getByTestId('money.move.amount.field')).toHaveValue('3.100.000');
});

test('back answers for the section on screen, not for one hidden behind it', async ({ page }) => {
  await owner(page);
  await tap(page, 'shell-tabs.sell');
  await tap(page, 'sell.sections.customers');
  await page.locator('[data-testid^="sales.customers.row."]').first().click();
  await tap(page, 'sales.customers.page.primary');
  await expect(seen(page, 'sell.sections.sale')).toBeVisible();
  // Jual itself has nothing to close, so back leaves it for the first place.
  await back(page);
  await expect(seen(page, 'sell.sections.sale')).toHaveCount(0);
  // The customer's page behind it was not closed by that.
  await tap(page, 'shell-tabs.sell');
  await tap(page, 'sell.sections.customers');
  await expect(seen(page, 'sales.customers.page.primary')).toBeVisible();
});

test('back on what Cari opened shows the results, then the place under them', async ({ page }) => {
  await owner(page);
  await tap(page, 'shell-tabs.kas');
  for (const [words, found, record] of [
    ['samsung', 'everywhere', 'repair.ticket'],
    ['yohanis', 'everywhere.group.repair.customers', 'sales.customers.page'],
    ['demo-b1', 'everywhere.group.sales.sales', 'sales.history.sale'],
    ['tempered', 'everywhere', 'inventory.part'],
    ['cahaya', 'everywhere.group.purchasing.suppliers', 'purchasing.supplierPage'],
  ] as const) {
    await tap(page, 'everywhere.open');
    await seen(page, 'everywhere.field.field').fill(words);
    await seen(page, found).locator('[data-testid^="everywhere.hit."]').first().click();
    await expect(seen(page, record)).toBeVisible();
    await back(page);
    await expect(seen(page, 'everywhere.field.field')).toHaveValue(words);
    await expect(seen(page, record)).toHaveCount(0);
    await back(page);
    await expect(seen(page, 'money.kas')).toBeVisible();
  }
});

test('in a chat back closes the open sheet and stays in the room', async ({ page }) => {
  await owner(page);
  await tap(page, 'shell-tabs.chat');
  await page
    .getByRole('button', { name: /^Ani Wijayanti, Anda/ })
    .first()
    .click();
  const room = page.getByTestId('chat-room');
  await expect(room.first()).toBeVisible();
  await tap(page, 'chat-composer.attach');
  await expect(page.getByTestId('chat-photo-sources').first()).toBeVisible();
  await back(page);
  await expect(page.getByTestId('chat-photo-sources')).toHaveCount(0);
  await expect(room.first()).toBeVisible();
  await back(page);
  await expect(room).toHaveCount(0);
});

test('a chat message is copied', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/?screen=chat&state=direct');
  await page.getByText('Pelanggan membayar dengan QRIS', { exact: false }).first().click();
  await expect(page.getByTestId('chat-action-copy').first()).toBeVisible();
  await tap(page, 'chat-action-copy');
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toContain('Pelanggan membayar dengan QRIS');
});

test('without internet Tanya AI offers no microphone', async ({ page }) => {
  await page.goto('/?screen=assistant&state=offline');
  await expect(page.getByTestId('assistant-composer.field').first()).toBeVisible();
  await expect(page.getByTestId('assistant-composer.speak')).toHaveCount(0);
  await shoot(page, 'assistant-offline');
});

test('Tanya AI keeps its send button in sight with photos waiting and the keyboard up', async ({
  page,
}) => {
  await page.goto('/?screen=assistant&state=ready');
  // The app has the whole window, as on a phone: the harness's own strip is taken out.
  await page.addStyleTag({ content: '[data-testid="rnw-approx-label"] { display: none }' });
  for (const source of ['file', 'document', 'document']) {
    await tap(page, 'assistant-composer.attach');
    await tap(page, `assistant-photo-source-${source}`);
  }
  await expect(page.getByTestId('assistant-composer.attach')).toHaveCount(0);
  await page.getByTestId('assistant-composer.field').first().fill('Ini nota apa?\nCek harganya');
  await page.setViewportSize({ width: 360, height: 360 });
  await expect(page.getByTestId('assistant-composer.send').first()).toBeInViewport({ ratio: 1 });
  // Staged with the keyboard already up as well.
  await page.getByTestId('assistant-staged-file-remove-1').click();
  await expect(page.getByTestId('assistant-composer.send').first()).toBeInViewport({ ratio: 1 });
});

test('back leaves ticking first, then the list as before', async ({ page }) => {
  await owner(page);
  await readKind(page, 'clock', 'Absen perlu dicek');
  const row = page.getByTestId(/^attention\.clockFar\.[^.]+$/).first();
  await row.scrollIntoViewIfNeeded();
  await row.click({ delay: 700 });
  await expect(page.getByTestId('attention.bulk')).toContainText('1 dipilih');
  await back(page);
  await expect(page.getByTestId('attention.bulk')).toHaveCount(0);
  await expect(row).toBeVisible();
});
