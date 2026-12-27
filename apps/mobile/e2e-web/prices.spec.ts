// The repair price list on the phone: the counter looks a price up from the Harga section, the
// business owner adds rows one after another, and a store owner prices this store apart.
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { toServisan } from './shell.js';

type Role = 'owner' | 'counter' | 'storeOwner';

async function openPrices(page: Page, role: Role): Promise<void> {
  await page.goto(`/?screen=repair&state=${role}`);
  await toServisan(page);
  await tap(page, 'repair.sections.prices');
  await expect(page.getByTestId('repair.prices.items')).toBeVisible();
}

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const fill = (page: Page, testID: string, text: string) =>
  page.getByTestId(`${testID}.field`).first().fill(text);
const shoot = (page: Page, name: string) => check(page, 'prices', name);
const toast = (page: Page) => page.getByTestId('toast').filter({ visible: true }).last();
/** The list's rows, not the price or store-price parts inside them. */
const rowsOf = (page: Page) =>
  page.locator(
    '[data-testid^="repair.prices.row."]:not([data-testid$=".amount"]):not([data-testid$=".storePrice"])',
  );

test('the counter finds a price by a phone typed loosely, and narrows to one repair', async ({
  page,
}) => {
  await openPrices(page, 'counter');
  await shoot(page, 'list-counter');
  await fill(page, 'repair.prices.search', 'redmi not 10');
  const first = page.locator('[data-testid^="repair.prices.row."]').first();
  await expect(first).toContainText('Redmi Note 10');
  await shoot(page, 'list-search');
  // The counter only reads the list: its rows are not buttons.
  await expect(page.getByRole('button', { name: /Redmi Note 10/ })).toHaveCount(0);

  // A phone the list has no price for finds nothing, never a near miss's price.
  await fill(page, 'repair.prices.search', 'a57');
  await expect(rowsOf(page)).toHaveCount(0);
  await shoot(page, 'list-search-none');

  await fill(page, 'repair.prices.search', '');
  await tap(page, 'repair.prices.type.battery');
  // Narrowed to one repair, the rows name only their grade, and only battery phones are left.
  const rows = rowsOf(page);
  await expect(rows.first()).toContainText('iPhone 11');
  for (const row of await rows.all()) await expect(row).not.toContainText('Ganti baterai');
  await shoot(page, 'list-battery');
});

test('the owner adds a price, then the next one for the same phones', async ({ page }) => {
  await openPrices(page, 'owner');
  await tap(page, 'repair.prices.add');
  await expect(page.getByTestId('repair.priceForm')).toBeVisible();
  await shoot(page, 'form-top');
  await tap(page, 'repair.priceForm.type.screen');
  await fill(page, 'repair.priceForm.models.search', 'Galaxy A15');
  await tap(page, 'repair.priceForm.models.typed');
  await tap(page, 'repair.priceForm.grade.original');
  await fill(page, 'repair.priceForm.amount', '560000');
  await shoot(page, 'form-new');

  await tap(page, 'repair.priceForm.another');
  await expect(toast(page)).toContainText('(Original)');
  // The type and phones stay, the next grade is picked, and the price is empty again.
  await expect(page.getByTestId('repair.priceForm.models.picked.0')).toContainText('Galaxy A15');
  await expect(page.getByTestId('repair.priceForm.amount.field')).toHaveValue('');
  await fill(page, 'repair.priceForm.amount', '320000');
  await shoot(page, 'form-another');
  await tap(page, 'repair.priceForm.primary');

  // Saved in the grade after the first one: the toast names it.
  await expect(toast(page)).toContainText('(OEM)');
  // Exactly one phone's code lists only that phone's rows, not the A12 or C15 a typo away.
  await fill(page, 'repair.prices.search', 'a15');
  await expect(rowsOf(page)).toHaveCount(2);
  for (const row of await rowsOf(page).all()) await expect(row).toContainText('Galaxy A15');
  await shoot(page, 'list-added');
});

test('a phone already priced for the repair and grade is named before saving', async ({ page }) => {
  await openPrices(page, 'owner');
  await tap(page, 'repair.prices.add');
  await tap(page, 'repair.priceForm.type.screen');
  await fill(page, 'repair.priceForm.models.search', 'Redmi Note 10');
  await tap(page, 'repair.priceForm.models.typed');
  await tap(page, 'repair.priceForm.grade.original');
  await fill(page, 'repair.priceForm.amount', '600000');
  await expect(page.getByTestId('repair.priceForm.modelsProblem')).toContainText('Redmi Note 10');
  await shoot(page, 'form-repeated');
});

test('a store owner prices this store apart from the list', async ({ page }) => {
  await openPrices(page, 'storeOwner');
  await expect(page.getByTestId('repair.prices.add')).toHaveCount(0);
  await fill(page, 'repair.prices.search', 'redmi 9a');
  const found = page.locator('[data-testid^="repair.prices.row."]').first();
  await expect(found).toContainText('Redmi 9A');
  await found.click();
  await expect(page.getByTestId('repair.priceForm')).toContainText('Redmi 9A');
  await expect(page.getByTestId('repair.priceForm')).toBeVisible();
  await tap(page, 'repair.priceForm.storeOwn');
  await fill(page, 'repair.priceForm.storeAmount', '275000');
  await shoot(page, 'form-store');
  await tap(page, 'repair.priceForm.primary');
  await expect(toast(page)).toBeVisible();
  await expect(
    page.locator('[data-testid^="repair.prices.row."][data-testid$=".storePrice"]').first(),
  ).toBeVisible();
  await shoot(page, 'list-store');
});

test('on a tablet the price list has room for every phone', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 1280 });
  await openPrices(page, 'owner');
  await shoot(page, 'list-tablet');
  await page.setViewportSize({ width: 1280, height: 800 });
  await shoot(page, 'list-tablet-landscape');
});

/** An intake up to its price step: a Samsung Galaxy A12 in for its screen and battery, both original. */
async function toIntakePrice(page: Page, role: Role, repairs = true): Promise<void> {
  await page.goto(`/?screen=repair&state=${role}`);
  await toServisan(page);
  await tap(page, 'repair.board.newIntake');
  await fill(page, 'repair.intake.customer.name', 'Ester Mandacan');
  await tap(page, 'repair.intake.primary');
  await tap(page, 'repair.intake.device.brandChoice.Samsung');
  await fill(page, 'repair.intake.device.model', 'Galaxy A12');
  await tap(page, 'repair.intake.primary');
  await fill(page, 'repair.intake.condition.complaint', 'Layar pecah, baterai cepat habis');
  if (repairs) {
    await tap(page, 'repair.intake.condition.repairType.screen');
    await tap(page, 'repair.intake.condition.repairType.battery');
    await tap(page, 'repair.intake.condition.grade.screen.pick.original');
    await tap(page, 'repair.intake.condition.grade.battery.pick.original');
  }
  await tap(page, 'repair.intake.condition.restOk');
  await tap(page, 'repair.intake.primary');
  for (let shot = 0; shot < 6; shot += 1) await tap(page, 'repair.intake.primary');
  await tap(page, 'repair.intake.primary');
}

test('the price fills in from the list at intake, and comes down only by a discount', async ({
  page,
}) => {
  await toIntakePrice(page, 'owner');
  // One line per repair the list prices, named as the servisan names it.
  // One row per repair the list prices, named as the servisan names it.
  await expect(page.getByTestId('repair.intake.price.lineName.0')).toHaveText(
    'Ganti layar (Original)',
  );
  await expect(page.getByTestId('repair.intake.price.lineAmount.0')).toHaveText('Rp 450.000');
  await expect(page.getByTestId('repair.intake.price.lineName.1')).toHaveText(
    'Ganti baterai (Original)',
  );
  await expect(page.getByTestId('repair.intake.price.total')).toHaveText('Rp 675.000');
  await shoot(page, 'intake-listed');
  // Opened and typed lower, the list's price shows under it with the way down.
  await tap(page, 'repair.intake.price.edit.0');
  await fill(page, 'repair.intake.price.amount.0', '400000');
  await expect(page.getByTestId('repair.intake.price.listed.0')).toContainText(
    'Di bawah daftar harga (Rp 450.000)',
  );
  await shoot(page, 'intake-below');
  await tap(page, 'repair.intake.price.listed.0.toDiscount');
  // Back at the list's price, the line folds to one row.
  await expect(page.getByTestId('repair.intake.price.lineAmount.0')).toHaveText('Rp 450.000');
  // The discount sits right under it as a row of its own.
  await expect(page.getByTestId('repair.intake.price.lineAmount.1')).toHaveText('−Rp 50.000');
  await expect(page.getByTestId('repair.intake.price.total')).toHaveText('Rp 625.000');
  await shoot(page, 'intake-discount');
});

test('the counter cannot take a listed price lower', async ({ page }) => {
  await toIntakePrice(page, 'counter');
  await tap(page, 'repair.intake.price.edit.0');
  await fill(page, 'repair.intake.price.amount.0', '400000');
  await expect(page.getByTestId('repair.intake.price.listed.0')).toContainText(
    'Diskon perlu persetujuan pemilik atau Manajer',
  );
  await expect(page.getByTestId('repair.intake.price.listed.0.toDiscount')).toHaveCount(0);
  // Lanjut waits, and says why right above it.
  await expect(page.getByTestId('repair.intake.primary')).toBeDisabled();
  await expect(page.getByTestId('repair.intake.primaryHint')).toHaveText(
    'Kembalikan ke daftar harga.',
  );
  await shoot(page, 'intake-below-counter');
  // One tap puts the list's price back.
  await tap(page, 'repair.intake.price.listed.0.restore');
  await expect(page.getByTestId('repair.intake.price.lineAmount.0')).toHaveText('Rp 450.000');
  await expect(page.getByTestId('repair.intake.primary')).toBeEnabled();
});

/** A servisan of a screen repair on the list, taken in at Rp 0 to be checked first, open. */
async function takenAtNothing(page: Page, repairs = true): Promise<void> {
  await toIntakePrice(page, 'counter', repairs);
  // The customer wants it checked first: the list's lines out, Rp 0 to start.
  if (repairs) {
    await tap(page, 'repair.intake.price.remove.1');
    await tap(page, 'repair.intake.price.remove.0');
  }
  await expect(page.getByTestId('repair.intake.price.description.0.field')).toHaveValue('');
  await fill(page, 'repair.intake.price.description.0', 'Cek dulu');
  await tap(page, 'repair.intake.primary');
  await expect(page.getByTestId('repair.intake.review.total')).toHaveText('Rp 0');
  await tap(page, 'repair.intake.primary');
  await expect(page.getByTestId('repair.print')).toBeVisible();
  await tap(page, 'repair.print.back');
}

test('the customer picks one of the prices offered', async ({ page }) => {
  await takenAtNothing(page);
  // Each price is for all its repairs, the battery too.
  await tap(page, 'repair.ticket.action.changePrice');
  await tap(page, 'repair.price.change.offer');
  await expect(page.getByTestId('repair.offerPrices.original.amount.field')).toHaveValue('675.000');
  await expect(page.getByTestId('repair.offerPrices')).toContainText(
    'sudah termasuk Ganti baterai',
  );
  await shoot(page, 'choices-offer');
  // One price is no choice.
  await fill(page, 'repair.offerPrices.oem.amount', '');
  await fill(page, 'repair.offerPrices.kw.amount', '');
  await expect(page.getByTestId('repair.offerPrices')).toContainText('Isi minimal 2 harga.');
  await shoot(page, 'choices-one');
  await fill(page, 'repair.offerPrices.kw.amount', '475000');
  await tap(page, 'repair.offerPrices.primary');
  await expect(page.getByTestId('repair.offerPrices')).toHaveCount(0);
  await expect(page.getByTestId('repair.ticket.total')).toHaveText('Rp 0');
  await shoot(page, 'choices-waiting');
  await tap(page, 'repair.ticket.action.decidePrice');
  await page
    .getByTestId('repair.pickPrice')
    .getByText('Ganti layar (KW)', { exact: false })
    .click();
  await shoot(page, 'choices-pick');
  await tap(page, 'repair.pickPrice.primary');
  await expect(page.getByTestId('repair.ticket.total')).toHaveText('Rp 475.000');
  await expect(page.getByText('Harga servisan: Rp 475.000.')).toBeVisible();
  await shoot(page, 'choices-picked');
});

test('three prices named by hand, all refused', async ({ page }) => {
  await takenAtNothing(page, false);
  await tap(page, 'repair.ticket.action.changePrice');
  await tap(page, 'repair.price.change.offer');
  for (const [key, name, amount] of [
    ['1', 'LCD bekas', '300000'],
    ['2', 'LCD baru', '500000'],
    ['3', 'LCD asli', '900000'],
  ] as const) {
    await fill(page, `repair.offerPrices.${key}.name`, name);
    await fill(page, `repair.offerPrices.${key}.amount`, amount);
  }
  await shoot(page, 'choices-typed');
  await tap(page, 'repair.offerPrices.primary');
  // No other price joins them before the pick.
  await expect(page.getByTestId('repair.ticket.action.changePrice')).toHaveCount(0);
  await tap(page, 'repair.ticket.action.decidePrice');
  await shoot(page, 'choices-three');
  await tap(page, 'repair.pickPrice.none');
  await expect(page.getByTestId('repair.pickPrice')).toContainText('Tolak semua pilihan ini?');
  await shoot(page, 'choices-refuse');
  await tap(page, 'repair.pickPrice.primary');
  await expect(page.getByText('Semua pilihan harga ditolak.')).toBeVisible();
  await expect(page.getByTestId('repair.ticket.total')).toHaveText('Rp 0');
  await shoot(page, 'choices-refused');
});

test('a servisan taken in at Rp 0 gets its first price from the list', async ({ page }) => {
  await takenAtNothing(page);
  await tap(page, 'repair.ticket.action.changePrice');
  await expect(page.getByTestId('repair.price.change.listed')).toContainText(
    'Ganti layar (Original)',
  );
  await shoot(page, 'change-listed');
  await tap(page, 'repair.price.change.listed.screen|original');
  await expect(page.getByTestId('repair.price.change.description.field')).toHaveValue(
    'Ganti layar (Original)',
  );
  await expect(page.getByTestId('repair.price.change.amount.field')).toHaveValue('450.000');
  await shoot(page, 'change-picked');
});

test('the owner raises the prices of one repair by a percentage, and takes it back', async ({
  page,
}) => {
  await openPrices(page, 'owner');
  await tap(page, 'repair.prices.type.chargingPort');
  const amounts = page
    .locator('[data-testid^="repair.prices.row."][data-testid$=".amount"]')
    .filter({ visible: true });
  await expect(amounts).toHaveCount(3);
  await expect(amounts.first()).toContainText('125.000');

  await tap(page, 'repair.prices.adjust');
  await fill(page, 'repair.prices.adjust.value', '10');
  await shoot(page, 'adjust');
  await tap(page, 'repair.prices.adjust.primary');
  await expect(page.getByTestId('repair.prices.items')).toBeVisible();
  await expect(amounts.first()).toContainText('138.000');
  await expect(toast(page)).toContainText('3 harga diubah.');
  await shoot(page, 'adjusted');

  await toast(page).getByTestId('toast.action').click();
  await expect(amounts.first()).toContainText('125.000');
});

test('a store owner raises this store’s prices of one repair by rupiah, and takes it back', async ({
  page,
}) => {
  await openPrices(page, 'storeOwner');
  await tap(page, 'repair.prices.type.chargingPort');
  const amounts = page
    .locator('[data-testid^="repair.prices.row."][data-testid$=".amount"]')
    .filter({ visible: true });
  await expect(amounts).toHaveCount(3);
  await expect(amounts.first()).toContainText('125.000');

  await tap(page, 'repair.prices.adjust');
  await expect(page.getByText('Harga toko di layar', { exact: false })).toBeVisible();
  await tap(page, 'repair.prices.adjust.unit.rupiah');
  await fill(page, 'repair.prices.adjust.value', '5000');
  await tap(page, 'repair.prices.adjust.primary');
  await expect(amounts.first()).toContainText('130.000');
  await expect(toast(page)).toContainText('3 harga diubah.');
  await shoot(page, 'store-adjusted');

  await toast(page).getByTestId('toast.action').click();
  await expect(amounts.first()).toContainText('125.000');
});

test('the owner prices a repair the list did not have, from what it was charged', async ({
  page,
}) => {
  await openPrices(page, 'owner');
  await expect(page.getByTestId('repair.prices.gaps')).toBeVisible();
  await shoot(page, 'gaps-banner');
  await page.getByTestId('repair.prices.gaps').getByRole('button').last().click();
  await expect(page.getByTestId('repair.prices.gaps.row.battery|original|oppoa57')).toContainText(
    'biasanya Rp',
  );
  await shoot(page, 'gaps');
  await tap(page, 'repair.prices.gaps.row.battery|original|oppoa57');
  // The repair, the phone and the price usually charged, for the owner to check.
  await expect(page.getByTestId('repair.priceForm.models.picked.0')).toContainText('A57');
  await expect(page.getByTestId('repair.priceForm.amount.field')).toHaveValue('300.000');
  await expect(page.getByTestId('repair.priceForm.suggested')).toContainText('Biasanya ditagih');
  await shoot(page, 'gap-form');
  await tap(page, 'repair.priceForm.primary');
  await expect(toast(page)).toContainText('Ganti baterai');
  // Back on the list of gaps for the next one, the one just priced gone from it.
  await expect(page.getByTestId('repair.prices.gaps.row.battery|original|oppoa57')).toHaveCount(0);
});

test('the owner sets the minimum margin on the price list', async ({ page }) => {
  await openPrices(page, 'owner');
  await expect(page.getByTestId('repair.prices.margin')).toContainText('Batas persen untung 30%');
  await tap(page, 'repair.prices.margin');
  await expect(page.getByTestId('repair.prices.margin.percent.field')).toHaveValue('30');
  await shoot(page, 'margin');
  await page.getByTestId('repair.prices.margin.percent.field').fill('25');
  await tap(page, 'repair.prices.margin.primary');
  await expect(page.getByTestId('repair.prices.margin')).toContainText('Batas persen untung 25%');
  await shoot(page, 'margin-set');
});

test('the owner looks over the part each price watches and names the right one', async ({
  page,
}) => {
  await openPrices(page, 'owner');
  await tap(page, 'repair.prices.margin');
  await tap(page, 'repair.prices.margin.openParts');
  const a14 = page.getByTestId('repair.prices.margin.parts.row.p-3');
  await expect(a14).toContainText('LCD Samsung A14 Original');
  await expect(a14).toContainText('Dari 4 servisan');
  await expect(a14).toContainText('Rp 430.000');
  await shoot(page, 'margin-parts');
  await fill(page, 'repair.prices.margin.parts.search', 'oled');
  await expect(a14).toHaveCount(0);
  await fill(page, 'repair.prices.margin.parts.search', 'a14');
  await a14.click();
  await expect(page.getByTestId('repair.prices.margin.parts.part.current')).toContainText(
    'LCD Samsung A14 Original',
  );
  await tap(page, 'repair.prices.margin.parts.part.choice.d-2');
  await expect(toast(page)).toContainText('Sparepart diganti ke LCD Samsung A14 OLED.');
  await expect(a14).toContainText('LCD Samsung A14 OLED');
  await expect(a14).toContainText('Sparepart dipilih');
  await expect(a14).toContainText('Rp 520.000');
  // Back on the margin form, which keeps the minimum as it was.
  await page.getByRole('button', { name: 'Kembali' }).first().click();
  await expect(page.getByTestId('repair.prices.margin.percent.field')).toHaveValue('30');
});

test('the owner fills the list from a photo of the shop’s own price list', async ({ page }) => {
  await openPrices(page, 'owner');
  await shoot(page, 'read-entry');
  await tap(page, 'repair.prices.read');
  // The demo's camera hands a photo over at once; its lines are listed, what waits first.
  const lines = page.locator('[data-testid^="repair.prices.read.line."][data-testid$=".phones"]');
  await expect(lines).toHaveCount(6);
  await expect(page.getByTestId('repair.prices.read.primary')).toContainText('Simpan 4 harga');
  await expect(page.getByTestId('repair.prices.read.question')).toContainText(
    '2 harga lain belum lengkap.',
  );
  await shoot(page, 'read-lines');
  // A line read in doubt comes without its price and says what was read.
  const first = page.locator('[data-testid^="repair.prices.read.line."]').first();
  await expect(first).toContainText('Belum jelas: tipe HP, harga');
  await first.locator('[data-testid$=".open"]').click();
  await expect(page.getByTestId('repair.priceForm.readNote')).toContainText(
    'Di kertas: LCD · ip 13 · ori · 1,2jt',
  );
  await expect(page.getByTestId('repair.priceForm.readNote')).toContainText(
    'Kurang jelas, terbaca 1.200.000',
  );
  await shoot(page, 'read-form');
  await fill(page, 'repair.priceForm.models.search', 'iPhone 13');
  await page.locator('[data-testid^="repair.priceForm.models.option."]').first().click();
  await fill(page, 'repair.priceForm.amount', '1200000');
  await tap(page, 'repair.priceForm.primary');
  // Back on what was read, the completed line gone.
  await expect(lines).toHaveCount(5);
  await tap(page, 'repair.prices.read.primary');
  await expect(toast(page)).toContainText('4 harga disimpan.');
  // One line still waits: the list says so on the way back.
  await expect(lines).toHaveCount(1);
  // Nothing is left to save: the button opens the line that waits.
  await expect(page.getByTestId('repair.prices.read.primary')).toContainText('Lengkapi harga');
  await shoot(page, 'read-left');
  await page.getByTestId('repair.prices.read.back').first().click();
  await expect(page.getByTestId('repair.prices.readWaiting')).toContainText(
    '1 harga dari foto belum disimpan.',
  );
  await fill(page, 'repair.prices.search', 'a55');
  await expect(rowsOf(page).first()).toContainText('Galaxy A55');
  await shoot(page, 'read-saved');
});
