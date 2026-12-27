/**
 * Latihan offered to someone new on the phone, and what the owner sees of it in Karyawan.
 * Screenshots go to `artifacts/<project>/practice-offer/`.
 */
import { expect, shoot, test } from './qa';

test('someone new is offered Latihan once, and may put it off', async ({ page }) => {
  await page.goto('/?screen=repair&state=counter&newcomer=1');
  const offer = page.getByTestId('repair.practice.offer');
  await expect(offer).toContainText('Ingin belajar dulu?');
  await shoot(page, 'practice-offer', 'offer');
  await page.getByTestId('repair.practice.offer.cancel').click();
  await expect(offer).toHaveCount(0);
  await expect(page.getByTestId('repair.start')).toBeVisible();

  await page.goto('/?screen=repair&state=counter&newcomer=1');
  await page.getByTestId('repair.practice.offer.confirm').click();
  await expect(page.getByTestId('repair.lessons')).toBeVisible();
  await page.getByTestId('repair.practice.leave').click();
  await expect(page.getByTestId('repair.start')).toBeVisible();
  await page.waitForTimeout(500);
  await expect(offer).toHaveCount(0);
});

test('the owner sees what a colleague has done of it', async ({ page }) => {
  await page.goto('/?screen=staff&state=ready');
  await page.getByText('Maria Kogoya').click();
  const progress = page.getByTestId('repair.practice.progress');
  await expect(progress).toContainText(/3 dari \d+ latihan\sselesai/u);
  await progress.scrollIntoViewIfNeeded();
  await shoot(page, 'practice-offer', 'karyawan');

  await page.getByTestId('repair.practice.restart').click();
  await expect(page.getByText('Mulai ulang Latihan Maria Kogoya?')).toBeVisible();
  await shoot(page, 'practice-offer', 'restart');
  await page.getByTestId('repair.practice.restart.ask.confirm').click();
  await expect(progress).toContainText('Belum mulai berlatih');
  await expect(page.getByTestId('repair.practice.restart')).toHaveCount(0);
  await shoot(page, 'practice-offer', 'restarted');
});

test('on their own phone it is offered too, and starts with what they do there', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=counter&newcomer=1&own=1');
  await expect(page.getByTestId('repair.practice.offer')).toContainText('Ingin belajar dulu?');
  await shoot(page, 'practice-offer', 'own-offer');
  await page.getByTestId('repair.practice.offer.confirm').click();
  const top = async (id: string) => (await page.getByTestId(id).boundingBox({ timeout: 5_000 }))!.y;
  const store = page.getByText('Di toko', { exact: true });
  await expect(store).toBeVisible();
  const heading = (await store.boundingBox())!.y;
  expect(await top('repair.lessons.clock')).toBeLessThan(heading);
  expect(await top('repair.lessons.chat')).toBeLessThan(heading);
  expect(await top('repair.lessons.receive')).toBeGreaterThan(heading);
  await shoot(page, 'practice-offer', 'own-lessons');
});

test('a page few open often offers its own lesson, and leaving it comes back there', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=owner&newcomer=1');
  await page.getByTestId('repair.practice.offer.cancel').click();
  await page.getByTestId('shell-tabs.items').click();
  const strip = page.getByTestId('repair.learnHere').filter({ visible: true });
  await expect(page.getByTestId('items.sections').first()).toBeVisible();
  await expect(strip).toHaveCount(0);

  await page.getByTestId('items.sections.opname').filter({ visible: true }).click();
  await expect(strip).toContainText('Belajar: Hitung stok');
  await shoot(page, 'practice-offer', 'learn-here');
  await strip.getByTestId('repair.learnHere.open').click();
  await expect(page.getByTestId('repair.lessons.begin')).toBeVisible();
  await page.getByTestId('repair.practice.leave').click();
  await expect(strip).toContainText('Hitung stok');

  await strip.getByTestId('repair.learnHere.close').click();
  await expect(strip).toHaveCount(0);
  await page.getByTestId('items.sections.transfers').filter({ visible: true }).click();
  await expect(strip).toContainText('Terima kiriman');

  // Tim too, which has no tab of its own on the phone.
  await page.getByTestId('ui.avatarButton').filter({ visible: true }).first().click();
  await page.getByTestId('account-menu-team').click();
  await page.getByTestId('team.sections.pay').filter({ visible: true }).click();
  await expect(strip).toContainText('Bayar gaji');
  await shoot(page, 'practice-offer', 'learn-here-pay');
  await strip.getByTestId('repair.learnHere.open').click();
  await page.getByTestId('repair.practice.leave').click();
  await expect(strip).toContainText('Bayar gaji');
});
