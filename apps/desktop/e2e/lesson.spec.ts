// The lessons of Latihan on the PC over the demo, each done by someone who only does what the hand
// and the bubble say, at the smallest window and at the counter PC's. Screenshots go to
// e2e/artifacts/lesson/.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';

import { expectCleanLayout } from '@bolusi/test-support/layout-audit';
import { desktopType, themeVariables } from '@bolusi/ui-web/theme';

import { shoot } from './shoot.js';

const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'lesson');
const LADDER = Object.values(desktopType).map((style) => style.size);
const INSTALLED = process.env['BOLUSI_E2E_EXECUTABLE'];

let app: ElectronApplication;

test.afterEach(async () => {
  await app
    .evaluate(({ app: electronApp }) => setImmediate(() => electronApp.exit(0)))
    .catch(() => undefined);
  await app.close().catch(() => undefined);
});

const picture = (page: Page, name: string) =>
  shoot(page, { path: path.join(ARTIFACTS, `${name}.png`) });

/** A page of Latihan itself, which nothing lies over. */
async function check(page: Page, name: string): Promise<void> {
  // The bubble pops in, the paper falls.
  await page.waitForTimeout(500);
  await picture(page, name);
  await expectCleanLayout(
    page,
    {
      ladder: LADDER,
      fontScale: 1,
      minTarget: 24,
      primaryFill: themeVariables()['--b-primary'] ?? '',
      skip: [],
    },
    name,
  );
}

/** One press or typed answer of a lesson: what it says, where, and what to type or press there. */
type Do = readonly [say: string, testId: string, type?: string];

/** A step only to read: its button is in the bubble. */
/** The made-up store's bank account. */
const BRI = 'account:01920000-0000-7000-8000-00000000a003';
/** The made-up store's conversation with Maria. */
const MARIA = '00000000-0000-8000-8000-000000000003';
const READ = 'repair.practice.read';
/** The one step with two right answers, both ringed. */
const CHOOSE = 'Setuju? Tekan Setujui. Tidak? Tekan Tolak.';
const times = (count: number) => '+'.repeat(count);

/** The hand has glided to the control, not to its neighbour. */
async function handOn(page: Page, testId: string): Promise<void> {
  const [hand, box] = await Promise.all([
    page.getByTestId('ui.coach.tip').boundingBox({ timeout: 1_000 }),
    page.getByTestId(testId).first().boundingBox({ timeout: 1_000 }),
  ]);
  // The fingertip itself; on bare words it stops just short.
  expect(hand!.x).toBeGreaterThan(box!.x);
  expect(hand!.x).toBeLessThan(box!.x + box!.width);
  expect(hand!.y).toBeGreaterThan(box!.y - 8);
  expect(hand!.y).toBeLessThan(box!.y + box!.height + 8);
}

/** Waits until the bubble says `say` and the ring stands round the control, with neither the bubble nor another control over it. */
async function told(page: Page, say: string, testId: string): Promise<void> {
  await expect(page.getByTestId('ui.coach.say')).toHaveText(say);
  const target = page.getByTestId(testId).first();
  await expect(async () => {
    if (say !== CHOOSE) await handOn(page, testId);
    const [ring, bubble] = await Promise.all([
      page.getByTestId('ui.coach.ring').boundingBox(),
      page.getByTestId('ui.coach.bubble').boundingBox(),
    ]);
    const { width, height } = page.viewportSize()!;
    expect(bubble!.x).toBeGreaterThanOrEqual(0);
    expect(bubble!.y).toBeGreaterThanOrEqual(0);
    expect(bubble!.x + bubble!.width).toBeLessThanOrEqual(width);
    expect(bubble!.y + bubble!.height).toBeLessThanOrEqual(height);
    const apart =
      bubble!.x >= ring!.x + ring!.width ||
      ring!.x >= bubble!.x + bubble!.width ||
      bubble!.y >= ring!.y + ring!.height ||
      ring!.y >= bubble!.y + bubble!.height;
    expect(apart).toBe(true);
    if (testId === READ || say === CHOOSE) return;
    const box = await target.boundingBox();
    expect(Math.abs(ring!.x + ring!.width / 2 - (box!.x + box!.width / 2))).toBeLessThan(3);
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

/** The hand leaves the question that is to be answered in sight. */
async function questionInSight(page: Page): Promise<void> {
  const [hand, asked] = await Promise.all([
    page.getByTestId('ui.coach.hand').locator('svg').boundingBox(),
    page.getByText('Anda sudah sampai di toko?').last().boundingBox(),
  ]);
  const beside =
    hand!.x > asked!.x + asked!.width ||
    hand!.x + hand!.width < asked!.x ||
    hand!.y > asked!.y + asked!.height;
  expect(beside).toBe(true);
}

const LESSONS: readonly {
  readonly id: string;
  /** Who learns it: Siti at the counter when left out. */
  readonly person?: string;
  readonly steps: readonly Do[];
}[] = [
  {
    id: 'receive',
    steps: [
      ['Tekan Terima HP.', 'repair.desk.start.receive'],
      ['Tulis nama: Yohana', 'repair.desk.intake.name', 'Yohana'],
      ['Tulis nomor: 0812\u00a03456\u00a07890', 'repair.desk.intake.phone', '081234567890'],
      ['Tulis tipe HP: A14', 'repair.desk.intake.model', 'A14'],
      ['Pilih Galaxy A14.', 'repair.desk.intake.models.0'],
      ['Tulis kerusakannya: layar\u00a0retak', 'repair.desk.intake.complaint', 'layar retak'],
      ['Pilih Ganti layar.', 'repair.desk.intake.hint.screen'],
      ['Yohana ingin yang asli. Pilih Original.', 'repair.desk.intake.grade.screen.grade.original'],
      ['Tekan Ambil semua foto.', 'repair.desk.intake.photo.all'],
      ['Beri tahu Yohana harganya.', READ],
      ['Beri tahu Yohana kapan HP selesai.', READ],
      ['Semua benar. Simpan servisan.', 'repair.desk.intake.save'],
      ['Cetak tanda terimanya.', 'repair.desk.print.submit'],
      ['Beri tanda terimanya kepada Yohana.', READ],
      ['Simpan HP di rak menurut nomornya.', READ],
    ],
  },
  {
    id: 'handover',
    steps: [
      ['Tekan Serahkan HP.', 'repair.desk.start.handover'],
      ['Lihat nomor di tanda terimanya. Tulis: 0006', 'repair.desk.board.search', '0006'],
      ['Pilih Markus Yikwa.', 'repair.desk.board.table.row.t-7'],
      ['HP sudah selesai. Tekan Serahkan HP.', 'repair.desk.ticket.action.handover'],
      [
        'Minta Markus mencoba HP. Lalu tekan Sudah dicoba pelanggan.',
        'repair.desk.handover.check.check.customerTried',
      ],
      [
        'HP sudah baik? Tekan Bagian yang diperbaiki berfungsi.',
        'repair.desk.handover.check.check.repairWorks',
      ],
      [
        'Kembalikan charger. Lalu tekan Charger dikembalikan.',
        'repair.desk.handover.check.accessory.charger',
      ],
      [
        'Kembalikan casing. Lalu tekan Casing dikembalikan.',
        'repair.desk.handover.check.accessory.case',
      ],
      ['Markus membayar tunai. Pilih Tunai.', 'repair.desk.handover.pay.line0.methods.cash'],
      [
        'Markus memberi Rp\u00a0250.000. Tulis jumlahnya.',
        'repair.desk.handover.pay.line0.tendered',
        '250000',
      ],
      ['Beri kembalian Rp\u00a020.000.', READ],
      ['Foto Markus menerima HP.', 'repair.desk.handover.photo'],
      ['Minta tanda tangan Markus.', 'repair.desk.handover.signature'],
      ['Semua lengkap. Tekan Serahkan HP.', 'repair.desk.handover.submit'],
      ['Cetak nota servisannya.', 'repair.desk.print.submit'],
      ['Beri nota dan HP kepada Markus. Garansinya tertulis di nota.', READ],
    ],
  },
  {
    id: 'sell',
    steps: [
      ['Tekan Jual barang.', 'repair.desk.start.sell'],
      ['Tulis nama barang: kabel', 'sales.desk.sell.search', 'kabel'],
      ['Pilih Kabel data Vivan.', 'sales.desk.sell.row.item-demo-titip-kabel.add'],
      ['Pelanggan membayar tunai. Pilih Tunai.', 'sales.desk.sell.cart.pay.line0.methods.cash'],
      [
        'Pelanggan memberi Rp\u00a050.000. Tulis jumlahnya.',
        'sales.desk.sell.cart.pay.line0.tendered',
        '50000',
      ],
      ['Beri kembalian Rp\u00a025.000.', READ],
      ['Tekan Simpan penjualan.', 'sales.desk.sell.cart.save'],
      ['Tekan Cetak struk.', 'sales.desk.sell.cart.print'],
      ['Beri kabel dan struknya kepada pelanggan.', READ],
    ],
  },
  {
    // A wrong count is counted again.
    id: 'closeKas',
    steps: [
      ['Tekan Tutup kas.', 'repair.desk.start.closeKas'],
      ['Tulis jumlah uang: Rp\u00a03.660.000', 'money.desk.count.counted', '366000'],
      ['Tekan Cek hitungan.', 'money.desk.count.submit'],
      ['Uang tidak pas. Tekan Hitung ulang.', 'money.desk.count.recount'],
      ['Tulis jumlah uang: Rp\u00a03.660.000', 'money.desk.count.counted', '3660000'],
      ['Tekan Cek hitungan.', 'money.desk.count.submit'],
      ['Tekan Simpan hitungan.', 'money.desk.count.submit'],
    ],
  },
  {
    id: 'take',
    person: 'Budi Santoso',
    steps: [
      ['Tekan Ambil servisan berikutnya.', 'repair.desk.start.take'],
      ['Baca keluhan HP.', READ],
      ['Tekan Mulai kerjakan.', 'repair.desk.ticket.action.start'],
      ['Foto HP sebelum dibongkar.', 'repair.desk.work.before.take'],
      ['Foto sudah ada. Tekan Mulai kerjakan.', 'repair.desk.work.before.submit'],
    ],
  },
  {
    id: 'finish',
    person: 'Budi Santoso',
    steps: [
      ['Tekan Buka servisan.', 'repair.desk.start.now.open'],
      ['Coba HP-nya. Keluhannya sudah hilang?', READ],
      ['HP sudah baik. Tekan Selesai dikerjakan.', 'repair.desk.ticket.action.markRepaired'],
      ['Foto HP yang sudah diperbaiki.', 'repair.desk.work.after.take'],
      ['Foto sudah ada. Tekan Selesai dikerjakan.', 'repair.desk.work.after.submit'],
      ['Kembalikan HP ke rak menurut nomornya.', READ],
    ],
  },
  {
    id: 'tell',
    steps: [
      ['Tekan Servisan.', 'nav.repair'],
      ['Pilih Siap diambil.', 'repair.desk.board.views.pickup'],
      ['Pilih HP Ester Mandowen.', 'repair.desk.board.table.row.t-4'],
      ['Tekan Kabari pelanggan.', 'repair.desk.ticket.action.message'],
      ['WhatsApp terbuka dan pesannya sudah ditulis. Tekan kirim di sana.', READ],
    ],
  },
  {
    id: 'ask',
    steps: [
      ['Tekan Servisan.', 'nav.repair'],
      ['Pilih HP Markus Wenda.', 'repair.desk.board.table.row.t-12'],
      ['Tekan Konfirmasi harga.', 'repair.desk.ticket.action.decidePrice'],
      ['Telepon Markus. Sebutkan harga baterai dan total barunya.', READ],
      ['Markus setuju. Tekan Setuju.', 'repair.desk.proposal.agree'],
    ],
  },
  {
    id: 'claim',
    steps: [
      ['Tekan Servisan.', 'nav.repair'],
      ['Lihat nomor di notanya. Tulis: 0005', 'repair.desk.board.search', '0005'],
      ['Pilih HP Yakob Tabuni.', 'repair.desk.board.table.row.t-8'],
      ['Lihat garansinya. Masih berlaku.', READ],
      ['Tekan Klaim garansi.', 'repair.desk.ticket.action.warrantyClaim'],
      ['Tulis kerusakannya: layar\u00a0mati', 'repair.desk.intake.complaint', 'layar mati'],
      ['Layar mati. Pilih Rusak.', 'repair.desk.intake.check.screen.issue'],
      ['Tekan Ambil semua foto.', 'repair.desk.intake.photo.all'],
      ['Masih garansi. Yakob tidak membayar.', READ],
      ['Semua benar. Simpan servisan.', 'repair.desk.intake.save'],
      ['Cetak tanda terimanya.', 'repair.desk.print.submit'],
      ['Beri tanda terimanya kepada Yakob.', READ],
      ['Simpan HP di rak menurut nomornya.', READ],
    ],
  },
  {
    id: 'check',
    steps: [
      ['Tekan Servisan.', 'nav.repair'],
      ['Tekan Lainnya.', 'repair.desk.board.views.more'],
      ['Pilih Di toko.', 'repair.desk.board.views.inStore'],
      ['Tekan Cek HP.', 'repair.desk.board.check.start'],
      ...['t-12', 't-11', 't-7', 't-5', 't-4', 't-3', 't-2', 't-1', 't-13'].map((id): Do => [
        'Cari nomor ini di rak. HP-nya ada? Centang.',
        `repair.desk.check.tick.${id}`,
      ]),
      ['Semua ada. Tekan Simpan hasil cek.', 'repair.desk.check.save'],
    ],
  },
  {
    id: 'deposit',
    steps: [
      ['Tekan Kas.', 'nav.kas'],
      ['Tekan Uang keluar/masuk.', 'money.desk.kas.move'],
      ['Tulis jumlahnya: Rp\u00a01.000.000', 'money.desk.move.amount', '1000000'],
      ['Tulis keterangan: setoran\u00a0toko', 'money.desk.move.reason', 'setoran toko'],
      ['Pilih Setor ke bank.', 'money.desk.move.kind.deposit'],
      ['Tekan Simpan.', 'money.desk.move.submit'],
    ],
  },
  {
    id: 'decide',
    person: 'Maria Kogoya',
    steps: [
      ['Tekan permintaan diskon.', 'repair.desk.attention.requests.what.ap-1'],
      ['Baca alasannya dulu.', READ],
      [CHOOSE, 'repair.desk.approval.approve'],
    ],
  },
  {
    id: 'cost',
    person: 'Maria Kogoya',
    steps: [
      ['Tekan Kas.', 'nav.kas'],
      ['Tekan Uang keluar/masuk.', 'money.desk.kas.move'],
      ['Tulis jumlahnya: Rp\u00a050.000', 'money.desk.move.amount', '50000'],
      ['Tulis keterangan: token\u00a0listrik', 'money.desk.move.reason', 'token listrik'],
      ['Pilih Listrik & air.', 'money.desk.move.category.utilities'],
      ['Foto notanya.', 'money.desk.move.receipt'],
      ['Tekan Simpan.', 'money.desk.move.submit'],
    ],
  },
  {
    id: 'count',
    person: 'Maria Kogoya',
    steps: [
      ['Tekan Barang.', 'nav.parts'],
      ['Tekan Stok opname.', 'nav.opname'],
      [
        'Di rak ada 2. Tulis 2, lalu tekan Enter.',
        'inventory.desk.opname.work.sheet.line.item-16.count',
        '2\n',
      ],
    ],
  },
  {
    id: 'arrive',
    person: 'Andi Pratama',
    steps: [
      ['Tekan Barang.', 'nav.parts'],
      ['Tekan Belanja.', 'nav.purchasing'],
      ['Pilih Sumber Jaya Sparepart.', 'purchasing.desk.table.row.po-5'],
      ['Tekan Terima barang.', 'purchasing.desk.order.receive'],
      [
        'Yang datang hanya 1 charger. Tekan\u00a0−.',
        'purchasing.desk.receive.line.item-40.decrease',
        times(1),
      ],
      [
        'Di nota, harga satu charger Rp\u00a090.000. Tulis harganya.',
        'purchasing.desk.receive.line.item-40.price',
        '90000',
      ],
      ['Tekan Terima barang.', 'purchasing.desk.receive.submit'],
    ],
  },
  {
    id: 'order',
    person: 'Andi Pratama',
    steps: [
      ['Tekan Barang.', 'nav.parts'],
      ['Tekan Belanja.', 'nav.purchasing'],
      ['Tekan Pesanan baru.', 'purchasing.desk.new'],
      ['Pilih Sumber Jaya Sparepart.', 'purchasing.desk.form.supplier.open'],
      ['Pilih Sumber Jaya Sparepart.', 'purchasing.desk.form.supplier.sup-1'],
      ['Tulis nama barang: charger', 'purchasing.desk.form.part.search', 'charger'],
      ['Pilih Charger Robot.', 'purchasing.desk.form.part.choice.item-42'],
      ['Tekan + sampai 5.', 'purchasing.desk.form.line.item-42.qty.increase', times(5)],
      ['Terlalu banyak. Tekan − sampai 5.', 'purchasing.desk.form.line.item-42.qty.decrease'],
      ['Tekan Pesan.', 'purchasing.desk.form.submit'],
      ['Tekan Kirim ke supplier.', 'purchasing.desk.order.send'],
    ],
  },
  {
    id: 'part',
    person: 'Budi Santoso',
    steps: [
      ['Tekan Buka servisan.', 'repair.desk.start.now.open'],
      ['Di bagian Sparepart, tekan Ambil.', 'repair.desk.ticket.parts.take'],
      ['Pilih konektor cas untuk Oppo A57.', 'inventory.desk.take.choice.item-20'],
      ['Tekan Ambil sparepart.', 'inventory.desk.take.submit'],
    ],
  },
  {
    id: 'wait',
    person: 'Budi Santoso',
    steps: [
      ['Tekan Buka servisan.', 'repair.desk.start.now.open'],
      ['Tekan Tunggu sparepart.', 'repair.desk.ticket.action.waitForParts'],
      ['Tekan Pilih sparepart.', 'repair.desk.waitForParts.part.pick'],
      ['Pilih Baterai Oppo A57.', 'repair.desk.waitForParts.pick.choice.item-demo-baterai-a57'],
      ['Tekan Tunggu sparepart.', 'repair.desk.waitForParts.submit'],
    ],
  },
  {
    id: 'price',
    person: 'Budi Santoso',
    steps: [
      ['Tekan Buka servisan.', 'repair.desk.start.now.open'],
      ['Tekan Ajukan perubahan harga.', 'repair.desk.ticket.action.proposePrice'],
      ['Tulis keterangan: speaker', 'repair.desk.price.propose.description', 'speaker'],
      ['Tulis harganya: Rp\u00a075.000', 'repair.desk.price.propose.amount', '75000'],
      ['Tulis alasannya: speaker rusak', 'repair.desk.price.propose.reason', 'speaker rusak'],
      ['Tekan Ajukan perubahan harga.', 'repair.desk.price.propose.submit'],
    ],
  },
  {
    id: 'send',
    person: 'Andi Pratama',
    steps: [
      ['Tekan Barang.', 'nav.parts'],
      ['Tekan Kiriman.', 'nav.transfers'],
      ['Tekan Kirim ke toko lain.', 'inventory.desk.transfers.new'],
      ['Pilih Toko Jayapura.', 'inventory.desk.send.store.store-jayapura'],
      ['Tulis nama barang: charger', 'inventory.desk.send.part.search', 'charger'],
      ['Pilih Charger Robot.', 'inventory.desk.send.part.choice.item-42'],
      ['Tekan + sampai 3.', 'inventory.desk.send.line.item-42.qty.increase', times(2)],
      ['Tekan Kirim.', 'inventory.desk.send.submit'],
    ],
  },
  {
    id: 'unpack',
    person: 'Andi Pratama',
    steps: [
      ['Tekan Barang.', 'nav.parts'],
      ['Tekan Kiriman.', 'nav.transfers'],
      ['Pilih kiriman dari Toko Manokwari.', 'inventory.desk.transfers.table.row.tr-incoming'],
      ['Tekan Terima barang.', 'inventory.desk.transfer.receive'],
      ['LCD yang datang 2. Jumlahnya benar.', READ],
      [
        'Yang datang hanya 4 konektor cas. Tekan\u00a0−.',
        'inventory.desk.receiveTransfer.line.item-22.decrease',
        times(1),
      ],
      ['Tekan Masukkan ke stok.', 'inventory.desk.receiveTransfer.submit'],
    ],
  },
  {
    id: 'clock',
    steps: [
      ['Tekan nama Anda di kanan atas.', 'desktop.person'],
      ['Tekan Absen.', 'desktop.person.clock'],
      ['Tekan Absen masuk. Wajah Anda difoto.', 'pay.desk.clock.submit'],
    ],
  },
  {
    id: 'chat',
    steps: [
      ['Tekan Chat.', 'nav.chat'],
      ['Pilih Maria Kogoya.', `desktop.chat.row.${MARIA}`],
      ['Maria bertanya. Tulis: Sudah', 'desktop.chat.composer.field', 'Sudah'],
      ['Tekan tombol kirim.', 'desktop.chat.composer.send'],
    ],
  },
  {
    id: 'leave',
    person: 'Andi Pratama',
    steps: [
      ['Tekan Tim.', 'nav.attendance'],
      ['Tekan Catat cuti atau izin.', 'pay.attendance.desk.leave'],
      ['Pilih Budi Santoso.', 'pay.attendance.desk.leaveForm.person.u-budi'],
      ['Pilih Sakit.', 'pay.attendance.desk.leaveForm.kind.sakit'],
      ['Budi sakit 1 hari. Jumlah harinya benar.', READ],
      ['Tekan Simpan.', 'pay.attendance.desk.leaveForm.submit'],
    ],
  },
  {
    id: 'kasbon',
    person: 'Andi Pratama',
    steps: [
      ['Tekan Tim.', 'nav.attendance'],
      ['Tekan Gaji.', 'nav.pay'],
      ['Tekan Beri kasbon.', 'pay.desk.giveKasbon'],
      ['Pilih Budi Santoso.', 'pay.desk.kasbon.person.u-budi'],
      ['Tulis jumlahnya: Rp\u00a0200.000', 'pay.desk.kasbon.amount', '200000'],
      ['Tulis cicilan per bulan: Rp\u00a0100.000', 'pay.desk.kasbon.installment', '100000'],
      ['Uangnya diambil dari laci kas.', READ],
      ['Tulis keperluannya: sekolah anak', 'pay.desk.kasbon.reason', 'sekolah anak'],
      ['Semua benar. Tekan Beri kasbon.', 'pay.desk.kasbon.submit'],
    ],
  },
  {
    id: 'salary',
    person: 'Andi Pratama',
    steps: [
      ['Tekan Tim.', 'nav.attendance'],
      ['Tekan Gaji.', 'nav.pay'],
      ['Pilih Maria Kogoya.', 'pay.desk.table.row.u-maria'],
      ['Periksa jumlah gajinya.', READ],
      ['Tekan Bayar gaji.', 'pay.desk.person.pay'],
      ['Pilih Transfer BRI.', `pay.desk.payout.accounts.choice.${BRI}`],
      ['Transfer dulu uangnya. Setelah itu, tekan Bayar.', 'pay.desk.payout.submit'],
    ],
  },
  {
    id: 'hire',
    person: 'Andi Pratama',
    steps: [
      ['Tekan Tim.', 'nav.attendance'],
      ['Tekan Karyawan.', 'nav.team'],
      ['Tekan Tambah karyawan.', 'desktop.settings.staff.add'],
      ['Tulis namanya: Naomi Wanggai', 'desktop.staff.add.name', 'Naomi Wanggai'],
      ['Pilih Kasir.', 'desktop.staff.add.role.cashier'],
      ['Semua benar. Tekan Tambah karyawan.', 'desktop.staff.add.save'],
    ],
  },
  {
    id: 'limits',
    person: 'Andi Pratama',
    steps: [
      ['Tekan Tim.', 'nav.attendance'],
      ['Tekan Karyawan.', 'nav.team'],
      ['Tekan Batas wewenang.', 'desktop.settings.nav.limits'],
      [
        'Ganti batas per servisan: Rp\u00a0100.000',
        'desktop.settings.limits.manager.perRecord',
        '100000',
      ],
      ['Tekan Simpan.', 'desktop.settings.limits.save'],
    ],
  },
  {
    id: 'figures',
    person: 'Andi Pratama',
    steps: [
      ['Tekan Ringkasan.', 'nav.beranda'],
      ['Tekan Bulan ini.', 'desktop.beranda.period.month'],
      ['Ini uang yang masuk dari pelanggan.', READ],
      ['Tekan Laporan.', 'nav.reports'],
      ['Tekan Untung rugi.', 'desktop.reports.tabs.profit'],
      ['Bulan ini toko untung. Ini untungnya setelah semua biaya.', READ],
    ],
  },
];

async function openLessons(size: { width: number; height: number }, person?: string) {
  const env = { ...process.env, BOLUSI_DESKTOP_DEMO: '1', BOLUSI_DESKTOP_DATA_DIR: DATA_DIR };
  const args = ['--no-sandbox'];
  app = await electron.launch(
    INSTALLED === undefined
      ? { args: [...args, `${import.meta.dirname}/..`], env }
      : { executablePath: INSTALLED, args, env },
  );
  const page = await app.firstWindow();
  page.on('dialog', (dialog) => void dialog.dismiss().catch(() => undefined));
  await page.setViewportSize(size);
  const menu = page.getByTestId('desktop.person');
  await menu.waitFor();
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();
  if (person !== undefined) {
    await menu.click();
    await page.getByRole('menuitem', { name: person }).click();
  }
  await menu.click();
  await page.getByRole('menuitem', { name: 'Latihan' }).click();
  await page.getByTestId('repair.desk.lessons').waitFor();
  return page;
}

for (const size of [
  { width: 1024, height: 520 },
  { width: 1366, height: 768 },
]) {
  const at = `${String(size.width)}x${String(size.height)}`;
  for (const { id, person, steps } of LESSONS) {
    test(`${id} at ${at}`, async () => {
      const page = await openLessons(size, person);
      await check(page, `${at}-${id}-00-lessons`);
      await page.getByTestId(`repair.desk.lessons.${id}`).click();
      await check(page, `${at}-${id}-01-intro`);
      await page.getByTestId('repair.desk.lessons.begin').click();
      for (const [index, [say, testId, type]] of steps.entries()) {
        await told(page, say, testId);
        // The hand glides over from the last step.
        await page.waitForTimeout(600);
        if (testId === 'desktop.chat.composer.field') await questionInSight(page);
        await picture(page, `${at}-${id}-${String(index + 2).padStart(2, '0')}`);
        const target = page.getByTestId(testId).first();
        if (type === undefined) await target.click();
        else if (type.startsWith('+')) {
          for (let press = 0; press < type.length; press += 1) await target.click();
        } else {
          await target.fill(type.trim());
          if (type.endsWith('\n')) await target.press('Enter');
        }
      }
      await expect(page.getByTestId('repair.desk.lessons.done')).toBeVisible();
      await page.waitForTimeout(600);
      await check(page, `${at}-${id}-98-done`);
      await page.getByTestId('repair.desk.lessons.next').click();
      await expect(page.getByTestId(`repair.desk.lessons.${id}`)).toContainText('Selesai');
      await check(page, `${at}-${id}-99-lessons`);
    });
  }

  test(`a delivery saved without counting is done over at ${at}`, async () => {
    const page = await openLessons(size, 'Andi Pratama');
    await page.getByTestId('repair.desk.lessons.arrive').click();
    await page.getByTestId('repair.desk.lessons.begin').click();
    for (const testId of [
      'nav.parts',
      'nav.purchasing',
      'purchasing.desk.table.row.po-5',
      'purchasing.desk.order.receive',
      'purchasing.desk.receive.submit',
    ]) {
      await page.getByTestId(testId).click();
    }
    await expect(page.getByTestId('repair.desk.lessons.missed')).toBeVisible();
    await check(page, `${at}-missed`);
    await page.getByTestId('repair.desk.lessons.again').click();
    await expect(page.getByTestId('repair.desk.lessons.begin')).toBeVisible();
  });
}
