// The PC over its offline core against a real server (the harness's production-auth server, the
// same one the phone's emulator lane uses): register the PC, sign in with a PIN, take a servisan in
// with webcam photos, send it, and see a colleague's change arrive from a second PC without asking.
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Locator,
  type Page,
} from '@playwright/test';

import { navButton, openPlace, toBoard } from './sidebar.js';
import { shoot } from './shoot.js';

const ROOT = join(import.meta.dirname, '../../..');
/** The intake's photo tiles, not its "take them all" button. */
const TILES = '[data-testid^="repair.desk.intake.photo."]:not([data-testid$=".all"])';

/** PINs typed at a hand's pace: at a machine's, the pad waits to see whether a barcode is coming. */
const HAND = { delay: 60 };

interface Lane {
  readonly url: string;
  readonly credentials: {
    readonly ownerLogin: string;
    readonly oneTimePassword: string;
    readonly pin: string;
  };
}

let server: ChildProcess;
let lane: Lane;
const folders: string[] = [];
const apps: ElectronApplication[] = [];

// The installed app in the Windows job has no test server to talk to; this suite runs from source.
test.skip(process.env['BOLUSI_E2E_EXECUTABLE'] !== undefined, 'runs from the source tree only');
test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  server = spawn(process.execPath, ['scripts/harness-serve-lane.mjs', '--port', '0'], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  lane = await new Promise<Lane>((resolve, reject) => {
    const lines = createInterface({ input: server.stdout! });
    lines.on('line', (line) => {
      const marker = 'BOLUSI_LANE_READY: ';
      if (line.startsWith(marker)) resolve(JSON.parse(line.slice(marker.length)) as Lane);
    });
    server.once('exit', (code) => reject(new Error(`the test server exited (${String(code)})`)));
  });
});

test.afterAll(async () => {
  for (const app of apps) await app.close().catch(() => undefined);
  server.kill('SIGTERM');
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

async function launchPc(options: { webcam: boolean } = { webcam: true }): Promise<Page> {
  const dataDir = mkdtempSync(join(tmpdir(), 'bolusi-pc-'));
  folders.push(dataDir);
  const app = await electron.launch({
    args: [
      '--no-sandbox',
      ...(options.webcam ? ['--use-fake-device-for-media-stream'] : []),
      join(import.meta.dirname, '..'),
    ],
    env: { ...process.env, BOLUSI_API_URL: lane.url, BOLUSI_DESKTOP_DATA_DIR: dataDir },
  });
  apps.push(app);
  const page = await app.firstWindow();
  // Latihan is offered once to each person who signs in; everyone here works on.
  await page.addLocatorHandler(page.getByTestId('repair.desk.practice.offer'), () =>
    page.getByTestId('repair.desk.practice.offer.later').click(),
  );
  return page;
}

/**
 * A store phone's browser, played by a plain window of the same Electron (no extra browser to
 * install on CI). It opens the page on the server from the address in the PC's QR.
 */
async function phoneOpening(
  app: ElectronApplication,
  url: string,
  size = { width: 390, height: 844 },
): Promise<Page> {
  const opening = app.waitForEvent('window');
  await app.evaluate(
    ({ BrowserWindow }, { address, size }) => {
      void new BrowserWindow({ ...size, show: true }).loadURL(address);
    },
    { address: url, size },
  );
  const phone = await opening;
  await phone.setViewportSize(size);
  await phone.waitForLoadState();
  return phone;
}

/** A JPEG as a phone camera would hand the page, made in the phone's own window. */
/**
 * How long the phone page may take to read and shrink a photo (a 2400x1800 JPEG): about a second
 * on an idle machine, past the default 5 s on a loaded CI runner.
 */
const PHOTO_READY_MS = 20_000;

async function jpegOn(phone: Page): Promise<Buffer> {
  const bytes = await phone.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 2400;
    canvas.height = 1800;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#2a6';
    context.fillRect(0, 0, 2400, 1800);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.9),
    );
    return [...new Uint8Array(await blob!.arrayBuffer())];
  });
  return Buffer.from(bytes);
}

async function registerAndSignIn(page: Page, name: string): Promise<void> {
  await page.getByTestId('enrol.identifier').fill(lane.credentials.ownerLogin);
  await page.getByTestId('enrol.password').fill(lane.credentials.oneTimePassword);
  await page.getByTestId('enrol.submit').click();
  await page.getByTestId('enrol.deviceName').fill(name);
  await page.getByTestId('enrol.bind').click();
  await page.getByTestId('enrol.finish').click();
  await page.getByTestId('switcher.person').first().click();
  await page.keyboard.type(lane.credentials.pin, HAND);
  // The owner who registered the PC is offered its setup first; it can wait.
  await page.getByTestId('desktop.setup.next').click();
  await expect(page.getByTestId('desktop.setup.capture')).toBeVisible();
  await page.getByTestId('desktop.setup.later').click();
  // The owner opens on Perlu dicek, Beranda's first section; the board is a sidebar item away.
  await expect(page.getByTestId('repair.desk.attention')).toBeVisible();
  await page.getByTestId('nav.repair').click();
  await expect(page.getByTestId('repair.desk.board.newIntake')).toBeVisible();
}

/** A new servisan and a handover offer the slip first; these runs print nothing. */
async function skipPrint(page: Page): Promise<void> {
  const print = page.getByTestId('repair.desk.print');
  await print.getByRole('button', { name: 'Kembali' }).click();
  await expect(print).toBeHidden();
}

let counter: Page;
/** The PC without a webcam, and the store phone paired to it. */
let pc: Page;
let phone: Page;
let jpeg: Buffer;

test('registers the PC, signs in and takes a servisan in that reaches the server', async () => {
  counter = await launchPc();
  await registerAndSignIn(counter, 'PC Kasir');

  await counter.keyboard.press('F2');
  await counter.getByTestId('repair.desk.intake.name').fill('Yakobus Mandowen');
  await counter.getByTestId('repair.desk.intake.phone').fill('081344556677');
  await counter.getByRole('button', { name: 'Samsung' }).click();
  await counter.getByTestId('repair.desk.intake.model').fill('Galaxy A54');
  await counter.getByTestId('repair.desk.intake.complaint').fill('Layar bergaris');
  await counter.getByRole('radio', { name: 'Tidak ada' }).click();
  await counter.getByTestId('repair.desk.intake.restOk').click();
  const tiles = counter.locator(TILES);
  for (let index = 0; index < (await tiles.count()); index++) {
    await tiles.nth(index).click();
    await counter.getByTestId('desktop.camera.shoot').click();
    await counter.getByTestId('desktop.camera.use').click();
    await expect(counter.getByTestId('desktop.camera')).toBeHidden();
  }
  await counter.getByTestId('repair.desk.intake.line.0.description').fill('LCD A54');
  await counter.getByTestId('repair.desk.intake.line.0.amount').fill('1250000');
  await counter.keyboard.press('Control+Enter');
  await expect(counter.getByTestId('repair.desk.ticket.customer')).toHaveText('Yakobus Mandowen');
  await skipPrint(counter);

  // The change and every photo reach the server.
  await expect(counter.getByTestId('desktop.sync')).toHaveAttribute('data-state', 'synced', {
    timeout: 60_000,
  });
});

test("a second PC gets the servisan, and the first sees the second's change live", async () => {
  const workshop = await launchPc();
  await registerAndSignIn(workshop, 'PC Bengkel');
  await workshop.getByText('Yakobus Mandowen').click();
  // Waiting for parts before the work starts is a rare move, kept under "Lainnya".
  await workshop.getByTestId('repair.desk.ticket.more').click();
  await workshop.getByRole('menuitem', { name: 'Tunggu sparepart' }).click();
  await workshop.getByRole('dialog').getByRole('button', { name: 'Tunggu sparepart' }).click();

  // No refresh and no "Sinkronkan sekarang" on the counter: the server's nudge brings it in.
  await expect(
    counter.getByTestId('repair.desk.board.table').getByText('Tunggu sparepart', { exact: true }),
  ).toBeVisible({ timeout: 10_000 });
});

test('locks the screen and opens again only with the PIN', async () => {
  await counter.getByTestId('desktop.person').click();
  await counter.getByRole('menuitem', { name: 'Kunci layar' }).click();
  await expect(counter.getByTestId('switcher')).toBeVisible();
  await expect(counter.getByTestId('switcher.back')).toBeHidden();
  await counter.getByTestId('switcher.person').first().click();
  await counter.keyboard.type('000000', HAND);
  await expect(counter.getByTestId('pin.message')).not.toBeEmpty();
  await counter.keyboard.type(lane.credentials.pin, HAND);
  await expect(counter.getByTestId('desktop.shell')).toBeVisible();
});

test('a PC without a webcam takes every intake photo on one paired phone, through the server', async () => {
  pc = await launchPc({ webcam: false });
  const app = apps.at(-1)!;
  await registerAndSignIn(pc, 'PC Tanpa Kamera');
  await pc.keyboard.press('F2');
  await pc.getByTestId('repair.desk.intake.name').fill('Ruth Wanggai');
  await pc.getByTestId('repair.desk.intake.phone').fill('081355667788');
  await pc.getByRole('button', { name: 'Oppo' }).click();
  await pc.getByTestId('repair.desk.intake.model').fill('A78');
  await pc.getByTestId('repair.desk.intake.complaint').fill('Tidak bisa dicas');
  await pc.getByRole('radio', { name: 'Tidak ada' }).click();
  await pc.getByTestId('repair.desk.intake.restOk').click();
  const tiles = pc.locator(TILES);
  const count = await tiles.count();
  await pc.getByTestId('repair.desk.intake.photo.all').click();
  // No webcam: straight to the QR, which points at the server, not this PC.
  const url = (await pc.getByTestId('desktop.handoff.url').textContent())!;
  expect(url.startsWith(`${lane.url}/h/`)).toBe(true);

  phone = await phoneOpening(app, url);
  await expect(pc.getByTestId('desktop.handoff.onPhone')).toBeVisible();
  jpeg = await jpegOn(phone);
  // One scan, then every angle in a row: the phone moves on at once, whatever is still going out.
  const takeNext = async (n: number): Promise<void> => {
    await expect(phone.locator('#photo-title')).toBeVisible();
    expect(await tiles.nth(n).textContent()).toContain(
      await phone.locator('#photo-title').textContent(),
    );
    await phone
      .locator('#file')
      .setInputFiles({ name: 'shot.jpg', mimeType: 'image/jpeg', buffer: jpeg });
  };
  await takeNext(0);
  await expect(tiles.nth(0).locator('img')).toBeVisible({ timeout: PHOTO_READY_MS });
  await expect(pc.getByTestId('desktop.handoff.status')).toContainText(`1 dari ${String(count)}`);
  await shoot(pc, { path: test.info().outputPath('photos-arriving.png') });
  // The counter goes on with the form; the tiles say what the phone still owes.
  await pc.getByTestId('desktop.handoff.goOn').click();
  await expect(pc.getByTestId('desktop.handoff')).toBeHidden();
  await expect(tiles.nth(1)).toContainText('Menunggu foto');
  await pc.getByTestId('repair.desk.intake.line.0.description').fill('Port cas');
  await pc.getByTestId('repair.desk.intake.line.0.amount').fill('150000');

  // The phone's line is down: it keeps what it takes, also when its page is closed and opened again.
  await phone.route('**/send?**', (route) => route.abort());
  for (let n = 1; n < count; n += 1) await takeNext(n);
  await expect(phone.locator('#note')).toContainText('mencoba lagi sendiri', {
    timeout: PHOTO_READY_MS,
  });
  await expect(phone.locator('.tile.busy')).toHaveCount(count - 1);
  await shoot(phone, { path: test.info().outputPath('phone-photos-late.png') });
  // Not saved without them, and it says so.
  await pc.keyboard.press('Control+Enter');
  await expect(pc.getByTestId('repair.desk.intake.photos')).toContainText('Tunggu sampai foto');
  await shoot(pc, { path: test.info().outputPath('photos-awaited.png') });
  await phone.waitForFunction(
    (kept) =>
      new Promise((resolve) => {
        const opening = indexedDB.open('bolusi-handoff', 1);
        opening.onsuccess = () => {
          const all = opening.result.transaction('outbox').objectStore('outbox').count();
          all.onsuccess = () => {
            opening.result.close();
            resolve(all.result === kept);
          };
        };
      }),
    count - 1,
    { timeout: PHOTO_READY_MS },
  );
  await phone.unroute('**/send?**');
  await phone.reload();
  for (let n = 1; n < count; n += 1)
    await expect(tiles.nth(n).locator('img')).toBeVisible({ timeout: PHOTO_READY_MS });
  await expect(phone.locator('#waiting')).toBeVisible();

  await pc.keyboard.press('Control+Enter');
  await expect(pc.getByTestId('repair.desk.ticket.customer')).toHaveText('Ruth Wanggai');
  await skipPrint(pc);
  // The phone's photos are this PC's own: they upload with the servisan.
  await expect(pc.getByTestId('desktop.sync')).toHaveAttribute('data-state', 'synced', {
    timeout: 60_000,
  });
});

/** The paired phone takes the photo the PC just asked for. */
async function photoOnPhone(): Promise<void> {
  await expect(phone.locator('#photo-title')).toBeVisible();
  await phone
    .locator('#file')
    .setInputFiles({ name: 'shot.jpg', mimeType: 'image/jpeg', buffer: jpeg });
  // It goes by itself once the page has made it smaller.
  await expect(pc.getByTestId('desktop.handoff')).toBeHidden({ timeout: PHOTO_READY_MS });
}

test('the same phone takes the work photos, and the customer signs on it turned on its side', async () => {
  // Before and after photos go to the phone still paired from the intake: no new code.
  for (const [action, confirm] of [
    ['start', 'Mulai kerjakan'],
    ['markRepaired', 'Selesai dikerjakan'],
  ] as const) {
    await pc.getByTestId(`repair.desk.ticket.action.${action}`).click();
    if (action === 'markRepaired') {
      // Taken in without a repair type, which its warranty goes by: asked for before it is finished.
      const types = pc.getByTestId('repair.desk.repairTypes');
      await expect(types).toContainText('Jenis servisan');
      await shoot(pc, {
        path: join(import.meta.dirname, 'artifacts', 'unrepairable', 'types-first.png'),
      });
      await types.getByText('Buka kunci / akun').click();
      await types.getByTestId('repair.desk.repairTypes.submit').click();
    }
    const dialog = pc.getByRole('dialog');
    await dialog
      .getByRole('button', { name: /Ambil foto/ })
      .first()
      .click();
    await expect(pc.getByTestId('desktop.handoff.qr')).toBeHidden();
    await photoOnPhone();
    await dialog.getByRole('button', { name: confirm }).click();
    await expect(dialog).toBeHidden();
  }

  await pc.getByTestId('repair.desk.ticket.action.handover').click();
  await pc.getByTestId('repair.desk.handover.checks').waitFor();
  for (const line of await pc.getByTestId('repair.desk.handover.checks').getByRole('button').all())
    await line.click();
  const handoverPhoto = pc.getByTestId('repair.desk.handover.photo');
  await handoverPhoto.click();
  // The phone's camera is open when the counter backs out and asks again: what it then gives was
  // taken for the step before, and never lands on the new one.
  const camera = phone.waitForEvent('filechooser');
  await phone.locator('#take').click();
  await pc.keyboard.press('Escape');
  await expect(pc.getByTestId('desktop.handoff')).toBeHidden();
  await expect(phone.locator('#waiting')).toBeVisible();
  await handoverPhoto.click();
  await expect(phone.locator('#photo')).toBeVisible();
  await (await camera).setFiles({ name: 'old.jpg', mimeType: 'image/jpeg', buffer: jpeg });
  await expect(phone.locator('#note')).toHaveText('Dibatalkan di komputer.', {
    timeout: PHOTO_READY_MS,
  });
  await expect(pc.getByTestId('desktop.handoff.onPhone')).toBeVisible();
  await photoOnPhone();
  await pc.getByTestId('repair.desk.handover.signature').click();
  await expect(pc.getByTestId('desktop.handoff.onPhone')).toBeVisible();
  // Held upright, the page asks to turn the phone; on its side, most of the screen is pad.
  await expect(phone.locator('#rotate')).toBeVisible();
  await expect(phone.locator('#pad')).toBeHidden();
  await phone.setViewportSize({ width: 844, height: 390 });
  const pad = phone.locator('#pad');
  await expect(pad).toBeVisible();
  const box = (await pad.boundingBox())!;
  expect(box.width).toBeGreaterThan(560);
  await phone.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.6);
  await phone.mouse.down();
  await phone.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.3, { steps: 8 });
  await phone.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.6, { steps: 8 });
  await phone.mouse.up();
  await phone.locator('#sign-send').click();
  await expect(pc.getByTestId('desktop.handoff')).toBeHidden();
  await expect(pc.getByTestId('repair.desk.handover.signature').locator('img')).toBeVisible();
  await pc.getByTestId('repair.desk.handover').getByRole('button', { name: 'Serahkan HP' }).click();
  // The day's first cash asks to open the drawer; put off, the handover goes on.
  await pc.getByTestId('money.desk.openFirst.cancel').click();
  await expect(pc.getByTestId('repair.desk.handover')).toBeHidden();
  await skipPrint(pc);
  await expect(pc.getByTestId('desktop.sync')).toHaveAttribute('data-state', 'synced', {
    timeout: 60_000,
  });
});

/**
 * The phone window has no camera of its own (the PC was started without the fake webcam), so its
 * browser is handed a drawn picture and a tone, as a phone's camera and microphone would give.
 */
async function cameraOn(page: Page): Promise<void> {
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = () => {
      const canvas = document.createElement('canvas');
      canvas.width = 1280;
      canvas.height = 720;
      const context = canvas.getContext('2d')!;
      let frame = 0;
      setInterval(() => {
        frame += 1;
        context.fillStyle = `hsl(${String((frame * 4) % 360)} 55% 45%)`;
        context.fillRect(0, 0, 1280, 720);
      }, 33);
      const stream = canvas.captureStream(30);
      const audio = new AudioContext();
      const tone = audio.createOscillator();
      const out = audio.createMediaStreamDestination();
      tone.connect(out);
      tone.start();
      for (const track of out.stream.getAudioTracks()) stream.addTrack(track);
      return Promise.resolve(stream);
    };
  });
}

test('the same phone records the ownership video for a PC without a webcam', async () => {
  await phone.setViewportSize({ width: 390, height: 844 });
  await cameraOn(phone);
  await pc.keyboard.press('F2');
  await pc.getByTestId('repair.desk.intake.repairTypes').getByText('Buka kunci / akun').click();
  const section = pc.getByTestId('repair.desk.intake.video');
  await section.getByTestId('repair.desk.intake.video.clip.record').click();
  // Still paired: the step goes to the phone, with what the clip must say.
  await expect(pc.getByTestId('desktop.handoff.onPhone')).toContainText('Rekam video di HP');
  await expect(phone.locator('#clip-hint')).toContainText('bahwa HP ini miliknya');
  await phone.locator('#rec-start').click();
  await expect(phone.locator('#clock-text')).toContainText('/ 1:00');
  await phone.waitForTimeout(1500);
  await shoot(phone, { path: test.info().outputPath('phone-video-recording.png') });
  await phone.locator('#rec-stop').click();
  await expect(phone.locator('#clip-send')).toBeVisible();
  await expect(phone.locator('#rec-retake')).toBeVisible();
  await shoot(phone, { path: test.info().outputPath('phone-video-review.png') });
  await phone.locator('#clip-send').click();
  await expect(pc.getByTestId('desktop.handoff')).toBeHidden();
  await expect(phone.locator('#waiting')).toBeVisible();
  await expect(section.getByTestId('repair.desk.intake.video.clip.recorded')).toBeVisible();
  // The clip from the phone is this PC's own now, and plays here.
  await section.getByTestId('repair.desk.intake.video.clip.play').click();
  const player = pc.getByTestId('desktop.videoPlayer');
  await expect(player.getByTestId('desktop.videoPlayer.video')).toHaveAttribute('src', /^blob:/);
  await shoot(pc, { path: test.info().outputPath('pc-video-from-phone.png') });
  await player.getByTestId('desktop.videoPlayer.close').click();
  await expect(player).toBeHidden();
});

test('the owner blocks a lost PC from Perangkat; it erases itself and asks to be registered again', async () => {
  await counter.getByTestId('nav.settings').click();
  await counter.getByTestId('desktop.settings.nav.devices').click();
  const devices = counter.getByTestId('desktop.settings.devices');
  const lost = devices.locator('li', { hasText: 'PC Tanpa Kamera' });
  // The PC in hand cannot block itself from here.
  await expect(devices.locator('li', { hasText: 'PC Kasir' }).getByRole('button')).toHaveCount(0);
  await lost.getByRole('button').click();
  await expect(counter.getByTestId('desktop.settings.devices.confirm')).toContainText(
    'Terakhir disinkronkan',
  );
  await counter
    .getByTestId('desktop.settings.devices.confirm')
    .getByRole('button', { name: 'Blokir' })
    .click();
  // Blocking is an owner's decision: on a shared PC the server takes it only with the approval PIN.
  // The owner has none yet, so the ask finds that out, they make one (their account password is the
  // proof), and the block goes through with the session it opens.
  const ask = counter.getByTestId('desktop.approvalAsk');
  await expect(ask).toBeVisible();
  await shoot(counter, { path: test.info().outputPath('pc-block-asks-approval-pin.png') });
  await counter.keyboard.type(APPROVAL_PIN, HAND);
  await expect(counter.getByTestId('desktop.approvalAsk.notSet')).toBeVisible({ timeout: 15_000 });
  await counter.getByTestId('desktop.approvalAsk.create').click();
  await counter
    .getByTestId('desktop.approvalSetup.password')
    .fill(lane.credentials.oneTimePassword);
  await counter.getByTestId('desktop.approvalSetup.passwordNext').click();
  await counter.keyboard.type(APPROVAL_PIN, HAND);
  await counter.keyboard.type(APPROVAL_PIN, HAND);
  await expect(counter.getByTestId('desktop.approvalSetup.done')).toBeVisible({ timeout: 15_000 });
  await counter.getByTestId('desktop.approvalSetup.finish').click();
  await expect(devices.locator('li', { hasText: 'PC Tanpa Kamera' })).toContainText('diblokir');

  // The blocked PC hears it at once, erases everything and starts over at registration.
  await expect(pc.getByText('Perangkat ini diblokir pemilik')).toBeVisible({
    timeout: 60_000,
  });
  await expect(pc.getByTestId('enrol.identifier')).toBeVisible();
});

test('the owner adds a cashier with a first PIN, and changes their own PIN, on the PC alone', async () => {
  // Karyawan is Tim's.
  await openPlace(counter, 'Tim');
  await counter.getByTestId('nav.team').click();
  await counter.getByTestId('desktop.settings.nav.staff').click();
  await counter.getByTestId('desktop.settings.staff.add').click();
  await counter.getByTestId('desktop.staff.add.name').fill('Maria Kambu');
  await counter.getByTestId('desktop.staff.add.role.cashier').click();
  await counter.getByTestId('desktop.staff.add.save').click();
  await approveIfAsked(counter.getByTestId('desktop.staff.added.makePin'));
  await counter.getByTestId('desktop.staff.added.makePin').click();
  await counter.getByTestId('desktop.resetPin.proceed').click();
  await counter.keyboard.type('135790', HAND);
  await counter.keyboard.type('135790', HAND);
  await expect(counter.getByTestId('desktop.resetPin.done')).toBeVisible({ timeout: 15_000 });
  await counter.getByTestId('desktop.resetPin.finish').click();
  await expect(counter.getByTestId('desktop.settings.staff')).toContainText('Maria Kambu');

  // Their own PIN is in Pengaturan.
  await counter.getByTestId('nav.settings').click();
  await counter.getByTestId('desktop.settings.nav.account').click();
  await counter.getByTestId('desktop.settings.changePin').click();
  await counter.keyboard.type(lane.credentials.pin, HAND);
  await counter.keyboard.type('246802', HAND);
  await counter.keyboard.type('246802', HAND);
  await expect(counter.getByTestId('desktop.changePin.done')).toBeVisible({ timeout: 15_000 });
  await counter.getByTestId('desktop.changePin.finish').click();

  // The new cashier signs in on this PC with the PIN the owner set.
  await counter.getByTestId('desktop.person').click();
  await counter.getByRole('menuitem', { name: 'Kunci layar' }).click();
  await counter.getByTestId('switcher.person').filter({ hasText: 'Maria Kambu' }).click();
  await counter.keyboard.type('135790', HAND);
  await expect(counter.getByTestId('desktop.shell')).toBeVisible();
  // Her first PIN of the day asks for Absen masuk; it can wait.
  const ask = counter.getByTestId('pay.desk.clockAsk');
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: 'Nanti' }).click();
  await expect(ask).toBeHidden();
});

/** The owner's approval PIN, made the first time an owner's decision asks for it. */
const APPROVAL_PIN = '864213';

/**
 * An owner's decision asks for the approval PIN unless the session it opened is still live; give it
 * if asked, then wait for `next`, what shows once the decision went through.
 */
async function approveIfAsked(next: Locator): Promise<void> {
  const ask = counter.getByTestId('desktop.approvalAsk');
  await expect(ask.or(next).first()).toBeVisible({ timeout: 15_000 });
  if (await ask.isVisible()) await counter.keyboard.type(APPROVAL_PIN, HAND);
  await expect(next).toBeVisible({ timeout: 15_000 });
}

/** Lock the counter and sign in with `pin` as the person shown with `name`, or as the owner. */
async function signInAs(name: string | null, pin: string): Promise<void> {
  await counter.getByTestId('desktop.person').click();
  await counter.getByRole('menuitem', { name: 'Kunci layar' }).click();
  await counter
    .getByTestId('switcher.person')
    .filter(name === null ? { hasNotText: 'Maria Kambu' } : { hasText: name })
    .click();
  await counter.keyboard.type(pin, HAND);
  await expect(counter.getByTestId('desktop.shell')).toBeVisible();
}

test('the owner enters 300 parts at once from a pasted sheet, saved in the core and synced', async () => {
  await signInAs(null, '246802');
  await counter.getByTestId('nav.parts').click();
  // A narrow window folds the setup buttons into "Lainnya".
  const more = counter.getByTestId('inventory.desk.more');
  if (await more.isVisible()) {
    await more.click();
    await counter.getByRole('menuitem', { name: 'Tambah banyak' }).click();
  } else await counter.getByTestId('inventory.desk.bulk').click();
  const sheet = counter.getByTestId('inventory.desk.bulk.grid.body');
  await sheet.focus();
  const text = Array.from(
    { length: 300 },
    (_, i) => `Lem B7000 ${String(i + 1)} ml\t\tLEM-${String(i + 1)}\t\tbahan\t${String(i % 7)}`,
  ).join('\r\n');
  await sheet.evaluate((element, data) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', data);
    element.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true }));
  }, text);
  await expect(counter.getByTestId('inventory.desk.bulk.save')).toHaveText('Simpan 300 barang');
  await counter.getByTestId('inventory.desk.bulk.save').click();
  await expect(counter.getByText('300 barang disimpan.')).toBeVisible({ timeout: 30_000 });
  await expect(counter.getByTestId('desktop.sync')).toHaveAttribute('data-state', 'synced', {
    timeout: 60_000,
  });
  await counter.getByTestId('inventory.desk.bulk.back').click();
  await counter.getByTestId('inventory.desk.search').fill('LEM-300');
  await expect(counter.getByTestId('inventory.desk.table')).toContainText('Lem B7000 300 ml');
  await signInAs('Maria Kambu', '135790');
});

test('the cashier counts deliveries in on the store PC; only the owner buys', async () => {
  const belanja = counter.getByRole('button', { name: 'Belanja', exact: true });
  // The cashier receives what suppliers deliver: Belanja is there, without ordering or suppliers.
  await toBoard(counter);
  await expect(counter.getByTestId('repair.desk.board.newIntake')).toBeVisible();
  await openPlace(counter, 'Barang');
  await belanja.click();
  await expect(counter.getByTestId('purchasing.desk.table')).toBeVisible({ timeout: 15_000 });
  await expect(counter.getByTestId('purchasing.desk.new')).toHaveCount(0);
  await expect(counter.getByTestId('purchasing.desk.views.suppliers')).toHaveCount(0);

  // The owner orders and keeps the supplier list.
  await signInAs(null, '246802');
  // The owner's sidebar is drawn a moment after the shell: looked at sooner, nothing seems folded.
  await expect(navButton(counter, 'Barang')).toBeVisible();
  await openPlace(counter, 'Barang');
  await belanja.click();
  await expect(counter.getByTestId('purchasing.desk.table')).toBeVisible({ timeout: 15_000 });
  await counter.getByTestId('purchasing.desk.views.suppliers').click();
  await counter.getByTestId('purchasing.desk.suppliers.add').click();
  await counter.getByTestId('purchasing.desk.supplierForm.name').fill('CV Sinar Jaya');
  await counter
    .getByTestId('purchasing.desk.supplierForm')
    .getByRole('button', { name: /^Simpan/ })
    .click();
  await expect(counter.getByTestId('purchasing.desk.suppliers')).toContainText('CV Sinar Jaya');
  await counter.getByTestId('purchasing.desk.views.orders').click();
  await expect(counter.getByTestId('purchasing.desk.new')).toBeEnabled();
  await expect(counter.getByTestId('desktop.sync')).toHaveAttribute('data-state', 'synced', {
    timeout: 60_000,
  });

  // The cashier again: still no ordering.
  await signInAs('Maria Kambu', '135790');
  await openPlace(counter, 'Barang');
  await belanja.click();
  await expect(counter.getByTestId('purchasing.desk.table')).toBeVisible();
  await expect(counter.getByTestId('purchasing.desk.new')).toHaveCount(0);
});
