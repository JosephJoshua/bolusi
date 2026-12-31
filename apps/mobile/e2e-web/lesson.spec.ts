/**
 * A guided lesson on the phone, done by someone who only does what the hand and the sentence say.
 * Screenshots go to `artifacts/<project>/lesson/`.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';

const shoot = (page: Page, name: string, options?: Parameters<typeof check>[3]) =>
  check(page, 'lesson', name, options);
const field = (testID: string) => `${testID}.field`;

// A walk does a whole lesson with a checked screenshot at most steps: about 30 seconds on CI.
test.setTimeout(60_000);

/** The hand has glided to the control, or for something only to be read to its button. */
async function handOn(page: Page, testID: string): Promise<void> {
  const read = page.getByTestId(READ);
  const target = page.getByTestId(testID).filter({ visible: true }).first();
  const hand = page.getByTestId('ui.coach.hand');
  const tip = page.getByTestId('ui.coach.tip');
  await expect(hand).toHaveCSS('opacity', '1', { timeout: 500 });
  const [at, box] = await Promise.all([
    tip.boundingBox(),
    ((await read.count()) > 0 ? read : target).boundingBox(),
  ]);
  // The fingertip itself; on bare words it stops just short.
  expect(at!.x).toBeGreaterThan(box!.x - 1);
  expect(at!.x).toBeLessThan(box!.x + box!.width);
  expect(at!.y).toBeGreaterThan(box!.y - 9);
  expect(at!.y).toBeLessThan(box!.y + box!.height + 9);
}

/** Waits until the lesson says `sentence` and its ring stands round `testID`. */
async function told(page: Page, sentence: string, testID: string): Promise<void> {
  await expect(page.getByTestId('repair.practice.said')).toHaveText(sentence);
  const target = page.getByTestId(testID).filter({ visible: true }).first();
  await expect(async () => {
    await handOn(page, testID);
    const [ring, box] = await Promise.all([
      page.getByTestId('ui.coach.ring').boundingBox(),
      target.boundingBox(),
    ]);
    // Round the control, or what of it is in sight.
    expect(Math.abs(ring!.x + ring!.width / 2 - (box!.x + box!.width / 2))).toBeLessThan(3);
    expect(ring!.y).toBeGreaterThan(box!.y - 14);
    expect(ring!.y + ring!.height).toBeLessThan(box!.y + box!.height + 14);
    // Its middle is what a finger would hit: not under the bar, the tabs or another button.
    const reached = await target.evaluate(
      (element, [x, y]) => {
        const hit = document.elementFromPoint(x!, y!);
        return hit !== null && (element.contains(hit) || hit.contains(element));
      },
      [ring!.x + ring!.width / 2, ring!.y + ring!.height / 2],
    );
    expect(reached).toBe(true);
  }).toPass({ timeout: 5_000 });
}

test('a Kasir learns Terima HP by following the hand', async ({ page }) => {
  // Walks every step of an intake with a screenshot of each: over 25 s on the check machines.
  test.setTimeout(60_000);
  await page.goto('/?screen=repair&state=counter');
  await page.getByTestId('repair.start.practice').click();
  await expect(page.getByTestId('repair.lessons.receive')).toBeVisible();
  await shoot(page, '01-lessons');
  await page.getByTestId('repair.lessons.receive').click();
  await expect(page.getByText('Nama saya Yohana. Layar HP saya retak.')).toBeVisible();
  // The speech bubble pops in after the picture.
  await page.waitForTimeout(1_200);
  await shoot(page, '02-intro');
  await page.getByTestId('repair.lessons.begin').click();

  const primary = 'repair.intake.primary';
  const said = page.getByTestId('repair.practice.said');
  await told(page, 'Tekan Terima HP.', 'repair.start.receive');
  await shoot(page, '03-open');
  await page.getByTestId('repair.start.receive').click();

  const name = field('repair.intake.customer.name');
  await told(page, 'Tulis nama: Yohana', name);
  await shoot(page, '04-name');
  await page.getByTestId(name).fill('Yohana');
  const phone = field('repair.intake.customer.phone');
  await told(page, 'Tulis nomor: 0812\u00a03456\u00a07890', phone);
  await page.getByTestId(phone).fill('081234567890');
  await told(page, 'Bagus! Tekan Lanjut.', primary);
  await shoot(page, '05-next');
  await page.getByTestId(primary).click();

  const model = field('repair.intake.device.model');
  await told(page, 'Tulis tipe HP: A14', model);
  await page.getByTestId(model).fill('A14');
  await expect(said).toHaveText('Pilih Galaxy A14.');
  await shoot(page, '06-model');
  await page.getByRole('button', { name: 'Galaxy A14' }).click();
  await told(page, 'Bagus! Tekan Lanjut.', primary);
  await page.getByTestId(primary).click();

  const complaint = field('repair.intake.condition.complaint');
  await told(page, 'Tulis kerusakannya: layar\u00a0retak', complaint);
  await page.getByTestId(complaint).fill('layar retak');
  await told(page, 'Pilih Ganti layar.', 'repair.intake.condition.hint.screen');
  await shoot(page, '07-repair');
  await page.getByTestId('repair.intake.condition.hint.screen').click();
  await told(
    page,
    'Yohana ingin yang asli. Pilih Original.',
    'repair.intake.condition.grade.screen.pick.original',
  );
  await shoot(page, '08-grade');
  await page.getByRole('radio', { name: 'Original' }).click();
  await told(page, 'Bagus! Tekan Lanjut.', primary);
  await page.getByTestId(primary).click();

  await told(page, 'Foto semua sisi HP.', 'repair.intake.photos.slot.front');
  await shoot(page, '09-photo');
  for (const side of ['Depan', 'Belakang', 'Kiri', 'Kanan', 'Atas', 'Bawah']) {
    await page.getByRole('button', { name: `${side}. Ambil foto` }).click();
  }
  await told(page, 'Foto lengkap. Tekan Lanjut.', primary);
  await page.getByTestId(primary).click();

  await told(page, 'Beri tahu Yohana harganya.', 'repair.intake.price.toPay');
  await shoot(page, '10-price');
  await page.getByTestId('repair.practice.read').click();
  await expect(said).toHaveText('Beri tahu Yohana kapan HP selesai.');
  await shoot(page, '10b-ready');
  await page.getByTestId('repair.practice.read').click();
  await told(page, 'Bagus! Tekan Lanjut.', primary);
  await page.getByTestId(primary).click();

  await told(page, 'Tipe HP sudah benar?', 'repair.intake.review.phone');
  await shoot(page, '11-review');
  await page.getByTestId('repair.practice.read').click();
  await told(page, 'Harganya sudah benar?', 'repair.intake.review.toPay');
  await page.getByTestId('repair.practice.read').click();
  await told(page, 'Semua benar. Simpan servisan.', primary);
  await shoot(page, '11b-save');
  await page.getByTestId(primary).click();

  // The job is not over when it is saved: the slip is printed and the phone goes on the shelf.
  await told(page, 'Cetak tanda terimanya.', 'repair.print.primary');
  await shoot(page, '11c-print', { allow: ['row-misaligned'] });
  await page.getByTestId('repair.print.primary').click();
  await told(page, 'Beri tanda terimanya kepada Yohana.', 'repair.ticket.who');
  await shoot(page, '11d-give');
  await page.getByTestId('repair.practice.read').click();
  await told(page, 'Simpan HP di rak menurut nomornya.', 'repair.ticket.title');
  await shoot(page, '11e-shelf');
  await page.getByTestId('repair.practice.read').click();

  await expect(page.getByTestId('repair.lessons.done')).toContainText('Hebat!');
  await page.waitForTimeout(1_000);
  await shoot(page, '12-done');
  await page.getByTestId('repair.lessons.next').click();
  await expect(page.getByTestId('repair.lessons.receive.finished')).toBeVisible();
  await shoot(page, '13-lessons-after');
});

test('the hand glides from one answer to the next and never jumps', async ({ page }) => {
  await page.goto('/?screen=repair&state=counter');
  await page.getByTestId('repair.start.practice').click();
  await page.getByTestId('repair.lessons.receive').click();
  await page.getByTestId('repair.lessons.begin').click();
  const primary = 'repair.intake.primary';
  await told(page, 'Tekan Terima HP.', 'repair.start.receive');
  // Where the fingertip is in every frame, and how much of the hand can be seen.
  await page.evaluate(() => {
    const seen: number[][] = [];
    Object.assign(window, { seen });
    const look = () => {
      const tip = document.querySelector('[data-testid="ui.coach.tip"]')?.getBoundingClientRect();
      const hand = document.querySelector('[data-testid="ui.coach.hand"]');
      if (tip && hand) {
        seen.push([performance.now(), tip.x, tip.y, Number(getComputedStyle(hand).opacity)]);
      }
      requestAnimationFrame(look);
    };
    look();
  });
  await page.getByTestId('repair.start.receive').click();
  for (const [say, id, type] of [
    ['Tulis nama: Yohana', field('repair.intake.customer.name'), 'Yohana'],
    [
      'Tulis nomor: 0812\u00a03456\u00a07890',
      field('repair.intake.customer.phone'),
      '081234567890',
    ],
  ] as const) {
    await told(page, say, id);
    await page.getByTestId(id).pressSequentially(type, { delay: 60 });
  }
  await told(page, 'Bagus! Tekan Lanjut.', primary);
  await page.getByTestId(primary).click();
  await told(page, 'Tulis tipe HP: A14', field('repair.intake.device.model'));

  const seen = await page.evaluate(() => (window as unknown as { seen: number[][] }).seen);
  // A flight crosses the screen in half a second: faster than 6 px a millisecond is a jump.
  const jumps = seen.slice(1).filter(([at, x, y, shown], index) => {
    const [before, fromX, fromY, was] = seen[index]!;
    const far = Math.hypot(x! - fromX!, y! - fromY!);
    // Seen a frame after it is moved, so what a stalled page catches up on belongs to the frame before.
    const took = Math.max(at! - before!, before! - (seen[index - 1]?.[0] ?? before!));
    return Math.min(shown!, was!) > 0.1 && far > 60 && far / took > 6;
  });
  expect(jumps).toEqual([]);
});

/** One press or typed answer of a lesson: what it says, where, and what to type there. */
type Do = readonly [say: string, testID: string, type?: string];

/** A stepper's + or − pressed this often. */
const times = (count: number) => '+'.repeat(count);

/** Opens a lesson from Mulai, or from the account menu for whoever has no Mulai, and does each thing it says, as it says it, to the finish. */
async function follow(page: Page, state: string, id: string, steps: readonly Do[]): Promise<void> {
  await page.goto(`/?screen=repair&state=${state}`);
  if (state === 'counter' || state === 'technician') {
    await page.getByTestId('repair.start.practice').click();
  } else {
    await page.getByRole('button', { name: 'Menu akun' }).filter({ visible: true }).click();
    await page.getByTestId('account-menu-practice').click();
    await shoot(page, `${state}-lessons`);
  }
  await page.getByTestId(`repair.lessons.${id}`).click();
  // The speech bubble pops in after the picture.
  await page.waitForTimeout(1_200);
  await shoot(page, `${id}-00-intro`);
  await page.getByTestId('repair.lessons.begin').click();
  for (const [index, [say, testID, type]] of steps.entries()) {
    const steps = type?.startsWith('+') === true;
    const at = type === undefined || steps ? testID : field(testID);
    if (testID === READ || say === CHOOSE) {
      await expect(page.getByTestId('repair.practice.said')).toHaveText(say);
      if (testID === READ) await expect(() => handOn(page, READ)).toPass({ timeout: 5_000 });
    } else {
      // A search box is ringed whole, with its icon.
      await told(page, say, testID.endsWith('.search') ? testID : at);
    }
    // The hand glides over from the last step.
    await page.waitForTimeout(700);
    await shoot(
      page,
      `${id}-${String(index + 1).padStart(2, '0')}`,
      // On the paper a long name and what stands beside it take lines of their own.
      testID === 'repair.print.primary' ? { allow: ['row-misaligned'] } : undefined,
    );
    const target = page.getByTestId(at).filter({ visible: true }).first();
    if (steps) {
      for (let press = 0; press < type.length; press += 1) await target.click();
    } else if (type === undefined) await target.click();
    else await target.fill(type);
  }
  await expect(page.getByTestId('repair.lessons.done')).toBeVisible();
  await page.waitForTimeout(1_000);
  await shoot(page, `${id}-99-done`);
}

/** The made-up store's bank account. */
const BRI = 'account:01920000-0000-7000-8000-00000000a003';
/** The made-up store's conversation with Maria. */
const MARIA = '00000000-0000-8000-8000-000000000003';
/** A step only to read: its button is in the strip. */
const READ = 'repair.practice.read';
/** The one step with two right answers, both ringed. */
const CHOOSE = 'Setuju? Tekan Setujui. Tidak? Tekan Tolak.';

test('a Kasir learns Serahkan HP', async ({ page }) => {
  await follow(page, 'counter', 'handover', [
    ['Tekan Serahkan HP.', 'repair.start.handover'],
    ['Lihat nomor di tanda terimanya. Tulis: 0006', 'repair.board.search', '0006'],
    ['Pilih Markus Yikwa.', 'repair.board.row.t-7'],
    ['HP sudah selesai. Tekan Serahkan HP.', 'repair.ticket.action.handover'],
    [
      'Minta Markus mencoba HP. Lalu tekan Sudah dicoba pelanggan.',
      'repair.handover.check.check.customerTried',
    ],
    [
      'HP sudah baik? Tekan Bagian yang diperbaiki berfungsi.',
      'repair.handover.check.check.repairWorks',
    ],
    [
      'Kembalikan charger. Lalu tekan Charger dikembalikan.',
      'repair.handover.check.accessory.charger',
    ],
    ['Kembalikan casing. Lalu tekan Casing dikembalikan.', 'repair.handover.check.accessory.case'],
    ['Markus membayar tunai. Pilih Tunai.', 'repair.handover.pay.line0.method.cash'],
    [
      'Markus memberi Rp\u00a0250.000. Tulis jumlahnya.',
      'repair.handover.pay.line0.tendered',
      '250000',
    ],
    ['Beri kembalian Rp\u00a020.000.', READ],
    ['Foto Markus menerima HP.', 'repair.handover.photo'],
    ['Minta tanda tangan Markus.', 'repair.handover.signature'],
    ['Semua lengkap. Tekan Serahkan HP.', 'repair.handover.primary'],
    ['Cetak nota servisannya.', 'repair.print.primary'],
    ['Beri nota dan HP kepada Markus. Garansinya tertulis di nota.', READ],
  ]);
});

test('a Kasir learns Jual barang', async ({ page }) => {
  await follow(page, 'counter', 'sell', [
    ['Tekan Jual barang.', 'repair.start.sell'],
    ['Tulis nama barang: kabel', 'sales.sell.search', 'kabel'],
    ['Pilih Kabel data Vivan.', 'sales.sell.row.item-demo-titip-kabel'],
    ['Tekan Bayar.', 'sales.sell.cart.pay'],
    ['Pelanggan membayar tunai. Pilih Tunai.', 'sales.sell.checkout.pay.line0.method.cash'],
    [
      'Pelanggan memberi Rp\u00a050.000. Tulis jumlahnya.',
      'sales.sell.checkout.pay.line0.tendered',
      '50000',
    ],
    ['Beri kembalian Rp\u00a025.000.', READ],
    ['Tekan Simpan penjualan.', 'sales.sell.checkout.primary'],
    ['Tekan Cetak struk.', 'sales.sell.done.print'],
    ['Beri kabel dan struknya kepada pelanggan.', READ],
  ]);
});

test('a Kasir learns Tutup kas, and a wrong count is counted again', async ({ page }) => {
  await follow(page, 'counter', 'closeKas', [
    ['Tekan Tutup kas.', 'repair.start.closeKas'],
    ['Tulis jumlah uang: Rp\u00a03.660.000', 'money.count.counted', '366000'],
    ['Tekan Cek hitungan.', 'money.count.primary'],
    ['Uang tidak pas. Tekan Hitung ulang.', 'money.count.recount'],
    ['Tulis jumlah uang: Rp\u00a03.660.000', 'money.count.counted', '3660000'],
    ['Tekan Cek hitungan.', 'money.count.primary'],
    ['Tekan Simpan hitungan.', 'money.count.primary'],
  ]);
});

test('a Teknisi learns Ambil servisan', async ({ page }) => {
  await follow(page, 'technician', 'take', [
    ['Tekan Ambil servisan berikutnya.', 'repair.start.take'],
    ['Baca keluhan HP.', READ],
    ['Tekan Mulai kerjakan.', 'repair.ticket.action.start'],
    ['Foto HP sebelum dibongkar.', 'repair.work.before.take'],
    ['Foto sudah ada. Tekan Mulai kerjakan.', 'repair.work.before.primary'],
  ]);
});

test('a Teknisi learns Servisan selesai', async ({ page }) => {
  await follow(page, 'technician', 'finish', [
    ['Tekan Buka servisan.', 'repair.start.now.open'],
    ['Coba HP-nya. Keluhannya sudah hilang?', READ],
    ['HP sudah baik. Tekan Selesai dikerjakan.', 'repair.ticket.action.markRepaired'],
    ['Foto HP yang sudah diperbaiki.', 'repair.work.after.take'],
    ['Foto sudah ada. Tekan Selesai dikerjakan.', 'repair.work.after.primary'],
    ['Kembalikan HP ke rak menurut nomornya.', READ],
  ]);
});

test('a Kasir learns Kabari pelanggan', async ({ page }) => {
  await follow(page, 'counter', 'tell', [
    ['Tekan Servisan.', 'shell-tabs.repair'],
    ['Pilih Siap diambil.', 'repair.board.views.pickup'],
    ['Pilih HP Ester Mandowen.', 'repair.board.row.t-4'],
    ['Tekan Lainnya.', 'repair.ticket.more.open'],
    ['Tekan Kabari pelanggan.', 'repair.ticket.action.message'],
    ['WhatsApp terbuka dan pesannya sudah ditulis. Tekan kirim di sana.', READ],
  ]);
});

test('a Kasir learns Tanya harga baru', async ({ page }) => {
  await follow(page, 'counter', 'ask', [
    ['Tekan Servisan.', 'shell-tabs.repair'],
    ['Pilih HP Markus Wenda.', 'repair.board.row.t-12'],
    ['Tekan Konfirmasi harga.', 'repair.ticket.action.decidePrice'],
    ['Telepon Markus. Sebutkan harga baterai dan total barunya.', READ],
    ['Markus setuju. Tekan Setuju.', 'repair.proposal.primary'],
  ]);
});

test('a Kasir learns Klaim garansi', async ({ page }) => {
  await follow(page, 'counter', 'claim', [
    ['Tekan Servisan.', 'shell-tabs.repair'],
    ['Lihat nomor di notanya. Tulis: 0005', 'repair.board.search', '0005'],
    ['Pilih HP Yakob Tabuni.', 'repair.board.row.t-8'],
    ['Lihat garansinya. Masih berlaku.', READ],
    ['Tekan Klaim garansi.', 'repair.ticket.action.warrantyClaim'],
    ['Datanya sudah terisi. Tekan Lanjut.', 'repair.intake.primary'],
    ['Datanya sudah terisi. Tekan Lanjut.', 'repair.intake.primary'],
    ['Tulis kerusakannya: layar\u00a0mati', 'repair.intake.condition.complaint', 'layar mati'],
    ['Layar mati. Pilih Rusak.', 'repair.intake.condition.check.screen.issue'],
    ['Bagus! Tekan Lanjut.', 'repair.intake.primary'],
    ...['front', 'back', 'left', 'right', 'top', 'bottom'].map(
      (side) => ['Foto semua sisi HP.', `repair.intake.photos.slot.${side}`] as const,
    ),
    ['Foto lengkap. Tekan Lanjut.', 'repair.intake.primary'],
    ['Masih garansi. Yakob tidak membayar.', READ],
    ['Bagus! Tekan Lanjut.', 'repair.intake.primary'],
    ['Semua benar. Simpan servisan.', 'repair.intake.primary'],
    ['Cetak tanda terimanya.', 'repair.print.primary'],
    ['Beri tanda terimanya kepada Yakob.', READ],
    ['Simpan HP di rak menurut nomornya.', READ],
  ]);
});

test('a Kasir learns Cek HP di rak', async ({ page }) => {
  await follow(page, 'counter', 'check', [
    ['Tekan Servisan.', 'shell-tabs.repair'],
    ['Tekan Lainnya.', 'repair.board.views.more'],
    ['Pilih Di toko.', 'repair.board.views.inStore'],
    ['Tekan Cek HP.', 'repair.board.check.start'],
    ...['t-12', 't-11', 't-7', 't-5', 't-4', 't-3', 't-2', 't-1', 't-13'].map(
      (id) => ['Cari nomor ini di rak. HP-nya ada? Centang.', `repair.check.row.${id}`] as const,
    ),
    ['Semua ada. Tekan Simpan hasil cek.', 'repair.check.primary'],
  ]);
});

test('a Kasir learns Setor ke bank', async ({ page }) => {
  await follow(page, 'counter', 'deposit', [
    ['Tekan Kas.', 'shell-tabs.kas'],
    ['Tekan Uang keluar/masuk.', 'money.kas.move'],
    ['Tulis jumlahnya: Rp\u00a01.000.000', 'money.move.amount', '1000000'],
    ['Tulis keterangan: setoran\u00a0toko', 'money.move.reason', 'setoran toko'],
    ['Pilih Setor ke bank.', 'money.move.kind.deposit'],
    ['Tekan Simpan.', 'money.move.primary'],
  ]);
});

test('a Manajer learns Beri keputusan', async ({ page }) => {
  await follow(page, 'manager', 'decide', [
    ['Tekan permintaan diskon.', 'attention.request.ap-1'],
    ['Baca alasannya dulu.', READ],
    [CHOOSE, 'repair.ticket.approval.reject'],
  ]);
});

test('a Manajer learns Catat biaya', async ({ page }) => {
  await follow(page, 'manager', 'cost', [
    ['Tekan Kas.', 'shell-tabs.kas'],
    ['Tekan Uang keluar/masuk.', 'money.kas.move'],
    ['Tulis jumlahnya: Rp\u00a050.000', 'money.move.amount', '50000'],
    ['Tulis keterangan: token\u00a0listrik', 'money.move.reason', 'token listrik'],
    ['Pilih Listrik & air.', 'money.move.category.utilities'],
    ['Foto notanya.', 'money.move.receipt'],
    ['Tekan Simpan.', 'money.move.primary'],
  ]);
});

test('a Manajer learns Hitung stok', async ({ page }) => {
  await follow(page, 'manager', 'count', [
    ['Tekan Barang.', 'shell-tabs.items'],
    ['Tekan Stok opname.', 'items.sections.opname'],
    ['Pilih hitungan LCD, Baterai.', 'inventory.opname.row.opname-open'],
    ['Tekan Lembar hitung.', 'inventory.opname.detail.count'],
    ['Pilih Baterai Apple iPhone\u00a011.', 'inventory.opname.count.line.item-16'],
    ['Di rak ada 2. Tekan + sampai 2.', 'inventory.opname.countPart.qty.increase', times(2)],
    ['Tekan Simpan.', 'inventory.opname.countPart.primary'],
  ]);
});

test('an owner learns Terima barang datang', async ({ page }) => {
  await follow(page, 'owner', 'arrive', [
    ['Tekan Barang.', 'shell-tabs.items'],
    ['Tekan Belanja.', 'items.sections.orders'],
    ['Pilih Sumber Jaya Sparepart.', 'purchasing.orders.row.po-5'],
    ['Tekan Terima barang.', 'purchasing.order.receive'],
    ['Yang datang hanya 1 charger. Tekan\u00a0−.', 'purchasing.receive.line.item-40.qty.decrease'],
    [
      'Di nota, harga satu charger Rp\u00a090.000. Tulis harganya.',
      'purchasing.receive.line.item-40.price',
      '90000',
    ],
    ['Tekan Terima barang.', 'purchasing.receive.primary'],
  ]);
});

test('a Kasir learns Terima barang datang, with no price to write', async ({ page }) => {
  await follow(page, 'counter', 'arrive', [
    ['Tekan Barang.', 'shell-tabs.items'],
    ['Tekan Belanja.', 'items.sections.orders'],
    ['Pilih Sumber Jaya Sparepart.', 'purchasing.orders.row.po-5'],
    ['Tekan Terima barang.', 'purchasing.order.receive'],
    ['Yang datang hanya 1 charger. Tekan\u00a0−.', 'purchasing.receive.line.item-40.qty.decrease'],
    ['Tekan Terima barang.', 'purchasing.receive.primary'],
  ]);
});

test('an owner learns Pesan ke supplier', async ({ page }) => {
  await follow(page, 'owner', 'order', [
    ['Tekan Barang.', 'shell-tabs.items'],
    ['Tekan Belanja.', 'items.sections.orders'],
    ['Tekan Pesanan baru.', 'purchasing.orders.new'],
    ['Tekan Pilih supplier.', 'purchasing.form.supplier.open'],
    ['Pilih Sumber Jaya Sparepart.', 'purchasing.supplierPick.sup-1'],
    ['Tekan Tambah barang.', 'purchasing.form.addPart'],
    ['Tulis nama barang: charger', 'purchasing.pick.search', 'charger'],
    ['Pilih Charger Robot.', 'purchasing.pick.choice.item-42'],
    ['Tekan + sampai 5.', 'purchasing.form.line.item-42.qty.increase', times(6)],
    ['Terlalu banyak. Tekan − sampai 5.', 'purchasing.form.line.item-42.qty.decrease', times(2)],
    ['Tekan Pesan.', 'purchasing.form.primary'],
    ['Tekan Kirim ke supplier.', 'purchasing.order.sendPrimary'],
  ]);
});

test('a Teknisi learns Ambil sparepart', async ({ page }) => {
  await follow(page, 'technician', 'part', [
    ['Tekan Buka servisan.', 'repair.start.now.open'],
    ['Di bagian Sparepart, tekan Ambil.', 'repair.ticket.parts.take'],
    ['Pilih konektor cas untuk Oppo A57.', 'inventory.take.choice.item-20'],
    ['Tekan Ambil sparepart.', 'inventory.take.primary'],
  ]);
});

test('a Teknisi learns Tunggu sparepart', async ({ page }) => {
  await follow(page, 'technician', 'wait', [
    ['Tekan Buka servisan.', 'repair.start.now.open'],
    ['Tekan Lainnya.', 'repair.ticket.more.open'],
    ['Tekan Tunggu sparepart.', 'repair.ticket.action.waitForParts'],
    ['Tekan Pilih sparepart.', 'repair.note.waitForParts.part.pick'],
    ['Pilih Baterai Oppo A57.', 'repair.note.waitForParts.pick.choice.item-demo-baterai-a57'],
    ['Tekan Tunggu sparepart.', 'repair.note.waitForParts.primary'],
  ]);
});

test('a Teknisi learns Harga berubah', async ({ page }) => {
  await follow(page, 'technician', 'price', [
    ['Tekan Buka servisan.', 'repair.start.now.open'],
    ['Tekan Ajukan perubahan harga.', 'repair.ticket.action.proposePrice'],
    ['Tulis keterangan: speaker', 'repair.price.propose.description', 'speaker'],
    ['Tulis harganya: Rp\u00a075.000', 'repair.price.propose.amount', '75000'],
    ['Tulis alasannya: speaker rusak', 'repair.price.propose.reason', 'speaker rusak'],
    ['Tekan Ajukan perubahan harga.', 'repair.price.propose.primary'],
  ]);
});

test('an owner learns Kirim ke toko lain', async ({ page }) => {
  await follow(page, 'owner', 'send', [
    ['Tekan Barang.', 'shell-tabs.items'],
    ['Tekan Kiriman.', 'items.sections.transfers'],
    ['Tekan Kirim ke toko lain.', 'inventory.transfers.new'],
    ['Pilih Toko Jayapura.', 'inventory.send.store.store-jayapura'],
    ['Tekan Tambah barang.', 'inventory.send.addPart'],
    ['Tulis nama barang: charger', 'inventory.send.pick.search', 'charger'],
    ['Pilih Charger Robot.', 'inventory.send.pick.choice.item-42'],
    ['Tekan + sampai 3.', 'inventory.send.line.item-42.qty.increase', times(2)],
    ['Tekan Kirim.', 'inventory.send.primary'],
  ]);
});

test('an owner learns Terima kiriman', async ({ page }) => {
  await follow(page, 'owner', 'unpack', [
    ['Tekan Barang.', 'shell-tabs.items'],
    ['Tekan Kiriman.', 'items.sections.transfers'],
    ['Pilih kiriman dari Toko Manokwari.', 'inventory.transfers.row.tr-incoming'],
    ['Tekan Terima barang.', 'inventory.transfer.receive'],
    ['LCD yang datang 2. Jumlahnya benar.', READ],
    [
      'Yang datang hanya 4 konektor cas. Tekan\u00a0−.',
      'inventory.receiveTransfer.line.item-22.qty.decrease',
    ],
    ['Tekan Masukkan ke stok.', 'inventory.receiveTransfer.primary'],
  ]);
});

test('a Kasir learns Absen', async ({ page }) => {
  await follow(page, 'counter', 'clock', [
    ['Tekan lingkaran di kanan atas.', 'ui.avatarButton'],
    ['Tekan Absen.', 'account-menu-clock'],
    ['Tekan Absen masuk. Wajah Anda difoto.', 'pay.clock.primary'],
  ]);
});

test('a Kasir learns Chat', async ({ page }) => {
  await follow(page, 'counter', 'chat', [
    ['Tekan Chat.', 'shell-tabs.chat'],
    ['Pilih Maria Kogoya.', `chat-row-${MARIA}`],
    ['Maria bertanya. Tulis: Sudah', 'chat-composer', 'Sudah'],
    ['Tekan tombol kirim.', 'chat-composer.send'],
  ]);
});

test('a Manajer learns Cuti atau izin', async ({ page }) => {
  await follow(page, 'manager', 'leave', [
    ['Tekan lingkaran di kanan atas.', 'ui.avatarButton'],
    ['Tekan Tim.', 'account-menu-team'],
    ['Tekan Catat cuti atau izin.', 'pay.attendance.leave'],
    ['Pilih Budi Santoso.', 'pay.leave.person.u-budi'],
    ['Pilih Sakit.', 'pay.leave.kind.sakit'],
    ['Budi sakit 1 hari. Jumlah harinya benar.', READ],
    ['Tekan Simpan.', 'pay.leave.primary'],
  ]);
});

test('a Manajer learns Beri kasbon', async ({ page }) => {
  await follow(page, 'manager', 'kasbon', [
    ['Tekan lingkaran di kanan atas.', 'ui.avatarButton'],
    ['Tekan Tim.', 'account-menu-team'],
    ['Tekan Gaji.', 'team.sections.pay'],
    ['Tekan Beri kasbon.', 'pay.list.giveKasbon'],
    ['Pilih Budi Santoso.', 'pay.kasbon.person.u-budi'],
    ['Tulis jumlahnya: Rp\u00a0200.000', 'pay.kasbon.amount', '200000'],
    ['Tulis cicilan per bulan: Rp\u00a0100.000', 'pay.kasbon.installment', '100000'],
    ['Uangnya diambil dari laci kas.', READ],
    ['Tulis keperluannya: sekolah anak', 'pay.kasbon.reason', 'sekolah anak'],
    ['Semua benar. Tekan Beri kasbon.', 'pay.kasbon.primary'],
  ]);
});

test('an owner learns Bayar gaji', async ({ page }) => {
  await follow(page, 'owner', 'salary', [
    ['Tekan lingkaran di kanan atas.', 'ui.avatarButton'],
    ['Tekan Tim.', 'account-menu-team'],
    ['Tekan Gaji.', 'team.sections.pay'],
    ['Pilih Maria Kogoya.', 'pay.list.row.u-maria'],
    ['Periksa jumlah gajinya.', READ],
    ['Tekan Bayar gaji.', 'pay.person.pay'],
    ['Pilih Transfer BRI.', `pay.payout.accounts.${BRI}`],
    ['Transfer dulu uangnya. Setelah itu, tekan Bayar.', 'pay.payout.primary'],
  ]);
});

test('an owner learns Tambah karyawan', async ({ page }) => {
  await follow(page, 'owner', 'hire', [
    ['Tekan lingkaran di kanan atas.', 'ui.avatarButton'],
    ['Tekan Tim.', 'account-menu-team'],
    ['Tekan Karyawan.', 'team.sections.staff'],
    ['Sekali lagi, tekan Karyawan.', 'team.staff.people'],
    ['Tekan Tambah karyawan.', 'staff-add'],
    ['Tulis namanya: Naomi Wanggai', 'staff-add-form-name', 'Naomi Wanggai'],
    ['Pilih Kasir.', 'staff-add-form-role-cashier'],
    ['Semua benar. Tekan Tambah karyawan.', 'staff-add-form-save'],
  ]);
});

test('an owner learns Batas wewenang', async ({ page }) => {
  await follow(page, 'owner', 'limits', [
    ['Tekan lingkaran di kanan atas.', 'ui.avatarButton'],
    ['Tekan Tim.', 'account-menu-team'],
    ['Tekan Karyawan.', 'team.sections.staff'],
    ['Tekan Batas wewenang.', 'team.staff.limits'],
    ['Pilih Manajer.', 'limits-role-manager'],
    ['Ganti batas per servisan: Rp\u00a0100.000', 'limits-perRecord', '100000'],
    ['Tekan Simpan.', 'limits-save'],
  ]);
});

test('an owner learns Baca Beranda', async ({ page }) => {
  await follow(page, 'owner', 'figures', [
    ['Tekan Ringkasan.', 'beranda-sections.summary'],
    ['Tekan Bulan ini.', 'beranda-period.month'],
    ['Ini uang yang masuk dari pelanggan.', READ],
    ['Tekan Laporan.', 'beranda-sections.more'],
    ['Tekan Untung rugi.', 'beranda-reports.profit'],
    ['Bulan ini toko untung. Ini untungnya setelah semua biaya.', READ],
  ]);
});

test('a delivery saved without counting is not praised but done over', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner');
  await page.getByRole('button', { name: 'Menu akun' }).filter({ visible: true }).click();
  await page.getByTestId('account-menu-practice').click();
  await page.getByTestId('repair.lessons.arrive').click();
  await page.getByTestId('repair.lessons.begin').click();
  for (const testID of [
    'shell-tabs.items',
    'items.sections.orders',
    'purchasing.orders.row.po-5',
    'purchasing.order.receive',
    'purchasing.receive.primary',
  ]) {
    await page.getByTestId(testID).filter({ visible: true }).click();
  }
  await expect(page.getByTestId('repair.lessons.missed')).toBeVisible();
  await page.waitForTimeout(700);
  await shoot(page, 'missed');
  await page.getByTestId('repair.lessons.again').click();
  await expect(page.getByTestId('repair.lessons.begin')).toBeVisible();
});
