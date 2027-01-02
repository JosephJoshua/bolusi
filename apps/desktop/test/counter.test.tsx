import { DRAWER_PULSE } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';
import idRepairCatalog from '@bolusi/modules/repair/i18n/id.json';
import enRepairCatalog from '@bolusi/modules/repair/i18n/en.json';
import idMoneyCatalog from '@bolusi/modules/money/i18n/id.json';
import enMoneyCatalog from '@bolusi/modules/money/i18n/en.json';
import idApprovalsCatalog from '@bolusi/modules/approvals/i18n/id.json';
import enApprovalsCatalog from '@bolusi/modules/approvals/i18n/en.json';
import { registerApprovalsCatalog } from '@bolusi/modules/approvals/desktop';
import { registerMoneyCatalog } from '@bolusi/modules/money/desktop';
import { registerRepairCatalog } from '@bolusi/modules/repair/desktop';
import { TooltipProvider } from '@bolusi/ui-web';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '../src/renderer/App.js';
import type * as CaptureDialogs from '../src/renderer/capture-dialogs.js';
import type * as Capture from '../src/renderer/capture.js';
import { onBoard, viewTab } from './desk.js';
import { drawerPrinter } from './fake-printers.js';

// jsdom has no webcam: a photo or signature asked for is taken at once. The dialogs have their own tests.
/** Photos that take their time, or come from the phone, by angle. */
const slow = vi.hoisted(() => ({
  photos: new Map<string, { readonly from: 'here' | 'phone'; readonly until?: Promise<unknown> }>(),
}));

vi.mock('../src/renderer/capture-dialogs.js', async (importOriginal) => {
  const real = await importOriginal<typeof CaptureDialogs>();
  return {
    ...real,
    createCaptureDialogs: (): ReturnType<typeof real.createCaptureDialogs> => {
      const dialogs = real.createCaptureDialogs();
      return {
        ...dialogs,
        capture: {
          ...dialogs.capture,
          photo: (_request, store) =>
            store({ bytes: new Uint8Array([0xff, 0xd8]), mime: 'image/jpeg' }),
          photos: async (shots, store, taken) => {
            for (const { key } of shots) {
              const photo = { bytes: new Uint8Array([0xff, 0xd8]), mime: 'image/jpeg' };
              const { from, until } = slow.photos.get(key) ?? { from: 'here' as const };
              taken(
                key,
                Promise.resolve(until).then(() => store(photo)),
                from,
              );
            }
          },
          signature: (_request, store) =>
            store({
              strokes: [
                [
                  { x: 10, y: 10 },
                  { x: 60, y: 30 },
                ],
              ],
              pad: { width: 100, height: 50 },
            }),
        },
      };
    },
  };
});

// Nor can it decode a picture: the stand-in photo is kept as it is.
vi.mock('../src/renderer/capture.js', async (importOriginal) => ({
  ...(await importOriginal<typeof Capture>()),
  compressPhoto: (photo: { bytes: Uint8Array<ArrayBuffer> }) =>
    Promise.resolve({ bytes: photo.bytes, mime: 'image/jpeg' }),
}));

// Nor draw: the demo's signature renders on a canvas that only needs to say it drew.
function stubCanvas(): void {
  const context = new Proxy({}, { get: () => () => undefined, set: () => true });
  HTMLCanvasElement.prototype.getContext = (() =>
    context) as unknown as HTMLCanvasElement['getContext'];
  HTMLCanvasElement.prototype.toBlob = function toBlob(callback: BlobCallback) {
    callback(new Blob([new Uint8Array([0x89, 0x50])], { type: 'image/png' }));
  };
}

beforeEach(() => {
  window.localStorage.clear();
  URL.createObjectURL = () => 'blob:photo';
  stubCanvas();
  initI18n({ locale: 'id' });
  registerRepairCatalog({ id: idRepairCatalog, en: enRepairCatalog });
  registerMoneyCatalog({ id: idMoneyCatalog, en: enMoneyCatalog });
  registerApprovalsCatalog({ id: idApprovalsCatalog, en: enApprovalsCatalog });
});
afterEach(() => {
  cleanup();
  slow.photos.clear();
  // Each test opens fresh demo data: QRs shown in one are not the next one's.
  delete (window as { bolusi?: unknown }).bolusi;
});

function renderApp(): void {
  render(
    <TooltipProvider>
      <App />
    </TooltipProvider>,
  );
}

const RETAKE = 'Foto ulang';
const byTestId = (id: string): HTMLElement => screen.getByTestId(id);
/** The slip the print dialog has chosen. */
const chosenSlip = (): string | null | undefined =>
  byTestId('repair.desk.print.slip').querySelector('[aria-checked="true"]')?.textContent;
/** Where the store takes more than cash, the counter picks each payment's method itself. */
function pick(line: string, method = 'Tunai'): void {
  fireEvent.click(within(byTestId(`${line}.methods`)).getByRole('radio', { name: method }));
}
/** An element's text without spaces: amounts print "Rp" and the figure apart. */
const text = (id: string): string => byTestId(id).textContent!.replace(/\s/g, '');

async function openTicket(name: string): Promise<void> {
  await onBoard();
  fireEvent.click(await screen.findByText(name));
  await screen.findByTestId('repair.desk.ticket.customer');
}

/** Pick a move from the open servisan's "Lainnya" menu. */
async function openMore(item: string): Promise<void> {
  fireEvent.pointerDown(await screen.findByTestId('repair.desk.ticket.more'), {
    button: 0,
    pointerType: 'mouse',
  });
  fireEvent.click(await screen.findByRole('menuitem', { name: item }));
}

async function showView(view: string): Promise<void> {
  await onBoard();
  const tab = await viewTab('repair.desk.board.views', view);
  fireEvent.mouseDown(tab, { button: 0 });
  fireEvent.click(tab);
}

/** Every line of the handover checklist ticked, as the counter goes through it with the customer. */
async function tickHandoverChecks(): Promise<void> {
  const checks = await screen.findByTestId('repair.desk.handover.checks');
  for (const line of within(checks).getAllByRole('button')) fireEvent.click(line);
}

/**
 * The checklist ticked, then the handover photo and signature, one after the other as the counter
 * takes them.
 */
async function captureHandover(): Promise<void> {
  await tickHandoverChecks();
  for (const tile of ['photo', 'signature']) {
    const before = byTestId(`repair.desk.handover.${tile}`).textContent;
    await act(async () => {
      fireEvent.click(byTestId(`repair.desk.handover.${tile}`));
      await Promise.resolve();
    });
    // The tile offers a retake once the capture has landed.
    await waitFor(() =>
      expect(byTestId(`repair.desk.handover.${tile}`).textContent).not.toBe(before),
    );
  }
}

describe('counter app over demo data', () => {
  it('lists the store and finds a servisan by a misspelled name', async () => {
    renderApp();
    await onBoard();
    await screen.findByText('Yohanis Wenda');
    fireEvent.change(byTestId('repair.desk.board.search'), { target: { value: 'yohanes' } });
    await waitFor(() =>
      expect(byTestId('repair.desk.board.results').textContent).toMatch(/ditemukan/),
    );
    // Both of his servisan: the phone in the shop and the one he took home months ago.
    expect(screen.getAllByText('Yohanis Wenda')).toHaveLength(2);
    expect(screen.queryByText('Benny Kambu')).toBeNull();
  });

  it('goes from the search straight to the first result with Enter or the down arrow', async () => {
    renderApp();
    await onBoard();
    await screen.findByText('Yohanis Wenda');
    const search = byTestId('repair.desk.board.search');
    fireEvent.change(search, { target: { value: 'yohanes' } });
    await waitFor(() =>
      expect(byTestId('repair.desk.board.results').textContent).toMatch(/ditemukan/),
    );
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    await waitFor(() =>
      expect(byTestId('repair.desk.ticket.customer').textContent).toBe('Yohanis Wenda'),
    );
    // The table has the keyboard now, so the arrows go on through the rows.
    expect(document.activeElement?.getAttribute('role')).not.toBe('searchbox');
    expect(byTestId('repair.desk.board.table').contains(document.activeElement)).toBe(true);
  });

  it('keeps one filled button: "Servisan baru" steps back while a servisan is open', async () => {
    renderApp();
    await onBoard();
    await screen.findByText('Yohanis Wenda');
    expect(byTestId('repair.desk.board.newIntake').className).toContain('bg-primary');
    await openTicket('Yohanis Wenda');
    expect(byTestId('repair.desk.board.newIntake').className).not.toContain('bg-primary');
  });

  it('keeps the queue the counter was on after a trip to the intake page', async () => {
    renderApp();
    await onBoard();
    await screen.findByText('Yohanis Wenda');
    fireEvent.click(byTestId('repair.desk.board.views.pickup'));
    await waitFor(() =>
      expect(byTestId('repair.desk.board.views.pickup').getAttribute('aria-selected')).toBe('true'),
    );
    fireEvent.keyDown(window, { key: 'F2' });
    await screen.findByTestId('repair.desk.intake');
    fireEvent.click(byTestId('page.back'));
    await onBoard();
    expect(byTestId('repair.desk.board.views.pickup').getAttribute('aria-selected')).toBe('true');
  });

  // The whole intake on one page, end to end: slow when the full suite shares the machine.
  it('takes in a phone on one page and opens its servisan beside the board', async () => {
    renderApp();
    await onBoard();
    await screen.findByText('Yohanis Wenda');
    fireEvent.keyDown(window, { key: 'F2' });
    await screen.findByTestId('repair.desk.intake');

    // Saving early marks what is missing beside each field, once, and the summary jumps there.
    fireEvent.keyDown(window, { key: 'Enter', ctrlKey: true });
    expect(screen.getAllByText('Nama pelanggan belum diisi.')).toHaveLength(1);
    fireEvent.click(byTestId('repair.desk.intake.jump.customer'));
    expect(document.activeElement).toBe(byTestId('repair.desk.intake.name'));

    fireEvent.change(byTestId('repair.desk.intake.name'), {
      target: { value: 'Zadrak Rumbewas' },
    });
    fireEvent.change(byTestId('repair.desk.intake.phone'), { target: { value: '081344556677' } });
    fireEvent.click(screen.getByRole('button', { name: 'Samsung' }));
    fireEvent.change(byTestId('repair.desk.intake.model'), { target: { value: 'Galaxy A54' } });
    fireEvent.change(byTestId('repair.desk.intake.complaint'), {
      target: { value: 'Layar bergaris' },
    });
    // The lock as the customer draws it, typed as dot numbers on the PC.
    fireEvent.click(screen.getByRole('radio', { name: 'Pola' }));
    const pad = byTestId('repair.desk.intake.lock.pattern');
    for (const key of ['1', '5', '9', '6', 'Enter']) fireEvent.keyDown(pad, { key });
    await waitFor(() => expect(pad.getAttribute('data-value')).toBe('1596'));
    fireEvent.click(byTestId('repair.desk.intake.restOk'));
    const tiles = screen.getAllByTestId(/^repair\.desk\.intake\.photo\.(?!all)/);
    for (const [index, tile] of tiles.entries()) {
      await act(async () => {
        fireEvent.click(tile);
      });
      // Stored one at a time, like a person shooting each angle.
      await waitFor(() => expect(screen.queryAllByText(RETAKE)).toHaveLength(index + 1));
    }
    fireEvent.change(byTestId('repair.desk.intake.line.0.description'), {
      target: { value: 'LCD A54' },
    });
    fireEvent.change(byTestId('repair.desk.intake.line.0.amount'), {
      target: { value: '1250000' },
    });
    // A down payment above the total is refused beside the field; a fair one shows what is left.
    fireEvent.change(byTestId('repair.desk.intake.downPayment'), { target: { value: '2000000' } });
    expect(await screen.findByText('DP lebih besar dari total biaya.')).toBeTruthy();
    fireEvent.change(byTestId('repair.desk.intake.downPayment'), { target: { value: '500000' } });
    await waitFor(() =>
      expect(byTestId('repair.desk.intake.balance').textContent).toContain('750.000'),
    );
    // Paid through QRIS: the reference is optional, so nothing more is asked.
    fireEvent.click(
      within(byTestId('repair.desk.intake.downPaymentMethod')).getByRole('radio', {
        name: 'QRIS',
      }),
    );
    expect(byTestId('repair.desk.intake.downPaymentMethod.reference')).toHaveProperty('value', '');
    await waitFor(() => expect(screen.queryByTestId(/^repair\.desk\.intake\.jump\./)).toBeNull());

    fireEvent.keyDown(window, { key: 'Enter', ctrlKey: true });
    await waitFor(() =>
      expect(byTestId('repair.desk.ticket.customer').textContent).toBe('Zadrak Rumbewas'),
    );
    expect(byTestId('repair.desk.ticket.phone').textContent).toContain('0813-4455-6677');
    expect(byTestId('repair.desk.ticket.total').textContent).toContain('1.250.000');
    expect(byTestId('repair.desk.ticket.balance').textContent).toContain('750.000');
    // The customer is still at the counter: their slip is offered at once, and only once.
    const print = await screen.findByTestId('repair.desk.print');
    fireEvent.click(within(print).getByRole('button', { name: 'Kembali' }));
    await waitFor(() => expect(screen.queryByTestId('repair.desk.print')).toBeNull());
    expect(byTestId('repair.desk.ticket.passcode').textContent).toContain('Pola');
    expect(byTestId('repair.desk.ticket.passcode').textContent).not.toContain('1-5-9-6');
    fireEvent.click(screen.getByRole('button', { name: 'Tampilkan' }));
    expect(byTestId('repair.desk.ticket.passcode').textContent).toContain('1-5-9-6');
  }, 20_000);

  it('takes every missing intake photo in a row', async () => {
    renderApp();
    await onBoard();
    fireEvent.click(await screen.findByTestId('repair.desk.board.newIntake'));
    const tiles = await screen.findAllByTestId(/^repair\.desk\.intake\.photo\.(?!all)/);
    await act(async () => {
      fireEvent.click(tiles[0]!);
    });
    await waitFor(() => expect(screen.queryAllByText(RETAKE)).toHaveLength(1));
    await act(async () => {
      fireEvent.click(byTestId('repair.desk.intake.photo.all'));
    });
    // One capture after another: a busy machine needs more than the usual second for all of them.
    await waitFor(() => expect(screen.queryAllByText(RETAKE)).toHaveLength(tiles.length), {
      timeout: 5000,
    });
    // Nothing left to take: the button goes.
    expect(screen.queryByTestId('repair.desk.intake.photo.all')).toBeNull();
  });

  it('saves only once every photo is kept, and says which the phone still owes', async () => {
    let keep!: () => void;
    let fail!: (error: Error) => void;
    let arrive!: () => void;
    slow.photos.set('front', { from: 'here', until: new Promise<void>((ok) => (keep = ok)) });
    slow.photos.set('back', { from: 'phone', until: new Promise<void>((ok) => (arrive = ok)) });
    slow.photos.set('left', { from: 'here', until: new Promise((_, no) => (fail = no)) });
    renderApp();
    await onBoard();
    fireEvent.click(await screen.findByTestId('repair.desk.board.newIntake'));
    await screen.findByTestId('repair.desk.intake.name');
    for (const [field, value] of [
      ['name', 'Zadrak Rumbewas'],
      ['phone', '081344556677'],
      ['brand', 'Samsung'],
      ['model', 'Galaxy A54'],
      ['complaint', 'Layar bergaris'],
      ['line.0.description', 'LCD A54'],
      ['line.0.amount', '1250000'],
    ])
      fireEvent.change(byTestId(`repair.desk.intake.${field!}`), { target: { value } });
    fireEvent.click(screen.getByRole('radio', { name: 'Tidak ada' }));
    fireEvent.click(byTestId('repair.desk.intake.restOk'));
    await act(async () => {
      fireEvent.click(byTestId('repair.desk.intake.photo.all'));
    });
    const tile = (slot: string): string | null =>
      byTestId(`repair.desk.intake.photo.${slot}`).textContent;
    expect(tile('front')).toContain('Menyimpan');
    expect(tile('back')).toContain('Menunggu foto');
    const save = async (): Promise<void> => {
      await act(async () => {
        fireEvent.click(byTestId('repair.desk.intake.save'));
      });
    };

    // The phone still owes one: said, and nothing is saved.
    await save();
    expect(byTestId('repair.desk.intake.photos').textContent).toContain('Tunggu sampai foto');
    await act(async () => arrive());
    await waitFor(() => expect(tile('back')).toContain(RETAKE));

    // Two are still being kept here: the save waits, and goes back to the one that was not.
    await save();
    expect(byTestId('repair.desk.intake')).toBeTruthy();
    await act(async () => fail(new Error('penuh')));
    await act(async () => keep());
    await waitFor(() => expect(tile('left')).toContain('Gagal disimpan'));
    expect(screen.queryByTestId('repair.desk.ticket.customer')).toBeNull();
    expect(byTestId('repair.desk.intake.jump.photos')).toBeTruthy();
    slow.photos.clear();

    // Taken again over one that is kept, and not kept: it does not save with the old one by itself.
    const retake = async (slot: string): Promise<void> => {
      await act(async () => {
        fireEvent.click(byTestId(`repair.desk.intake.photo.${slot}`));
      });
    };
    await retake('left');
    slow.photos.set('back', { from: 'here', until: new Promise((_, no) => (fail = no)) });
    await retake('back');
    await save();
    await act(async () => fail(new Error('penuh')));
    await waitFor(() => expect(tile('back')).toContain('Gagal disimpan'));
    expect(screen.queryByTestId('repair.desk.ticket.customer')).toBeNull();
    slow.photos.delete('back');
    await retake('back');

    // Taken again, slowly: pressed once, it saves by itself as soon as the photo is kept.
    slow.photos.set('left', { from: 'here', until: new Promise<void>((ok) => (keep = ok)) });
    await retake('left');
    await save();
    expect(screen.queryByTestId('repair.desk.ticket.customer')).toBeNull();
    await act(async () => keep());
    await waitFor(() =>
      expect(byTestId('repair.desk.ticket.customer').textContent).toBe('Zadrak Rumbewas'),
    );
  }, 20_000);

  it('closes only the dialog on Escape, keeping the servisan open', async () => {
    renderApp();
    await openTicket('Maria Kogoya');
    fireEvent.click(byTestId('repair.desk.ticket.action.decidePrice'));
    await screen.findByTestId('repair.desk.proposal');
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('repair.desk.proposal')).toBeNull());
    expect(byTestId('repair.desk.ticket.customer').textContent).toBe('Maria Kogoya');

    fireEvent.keyDown(document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('repair.desk.ticket.customer')).toBeNull());
  });

  it('keeps a warranty claim being taken in, as any intake, across another section and a switch away', async () => {
    renderApp();
    await onBoard();
    fireEvent.change(await screen.findByTestId('repair.desk.board.search'), {
      target: { value: 'K7Q-0005' },
    });
    await openTicket('Yakob Tabuni');
    fireEvent.click(byTestId('repair.desk.ticket.action.warrantyClaim'));
    await screen.findByTestId('repair.desk.intake.claim');
    fireEvent.change(byTestId('repair.desk.intake.complaint'), {
      target: { value: 'Layar bergaris lagi' },
    });
    const reopened = async (): Promise<void> => {
      expect(
        (await screen.findByTestId('repair.desk.intake.claim')).textContent?.replaceAll(
          '\u00a0',
          ' ',
        ),
      ).toContain('mengikuti K7Q-0005');
      expect((byTestId('repair.desk.intake.complaint') as HTMLTextAreaElement).value).toBe(
        'Layar bergaris lagi',
      );
    };

    fireEvent.click(byTestId('nav.settings'));
    await waitFor(() => expect(screen.queryByTestId('repair.desk.intake')).toBeNull());
    fireEvent.click(byTestId('nav.repair'));
    fireEvent.keyDown(window, { key: 'F2' });
    await reopened();

    // Someone else and back: the page is gone, as after a lock, and the claim comes back.
    fireEvent.pointerDown(byTestId('desktop.person'), { button: 0, pointerType: 'mouse' });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Andi Pratama' }));
    await onBoard();
    fireEvent.pointerDown(byTestId('desktop.person'), { button: 0, pointerType: 'mouse' });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Siti Rahayu' }));
    await reopened();
  });

  it('asks before a warranty claim takes the place of an unsaved intake', async () => {
    renderApp();
    await onBoard();
    await screen.findByText('Yohanis Wenda');
    fireEvent.keyDown(window, { key: 'F2' });
    fireEvent.change(await screen.findByTestId('repair.desk.intake.complaint'), {
      target: { value: 'Mati total' },
    });
    fireEvent.click(byTestId('nav.repair'));
    fireEvent.change(await screen.findByTestId('repair.desk.board.search'), {
      target: { value: 'K7Q-0005' },
    });
    await openTicket('Yakob Tabuni');
    fireEvent.click(byTestId('repair.desk.ticket.action.warrantyClaim'));
    const ask = await screen.findByTestId('desktop.claimReplacesIntake');
    expect(ask.textContent).toContain('Servisan lain yang belum selesai diisi akan dihapus.');
    fireEvent.click(within(ask).getByRole('button', { name: 'Kembali' }));
    await waitFor(() => expect(screen.queryByTestId('desktop.claimReplacesIntake')).toBeNull());
    expect(screen.queryByTestId('repair.desk.intake')).toBeNull();
    // The intake that waits is untouched.
    fireEvent.keyDown(window, { key: 'F2' });
    await waitFor(() =>
      expect((byTestId('repair.desk.intake.complaint') as HTMLTextAreaElement).value).toBe(
        'Mati total',
      ),
    );
    fireEvent.click(byTestId('nav.repair'));

    // Back on the board, the servisan is still the one open.
    fireEvent.click(await screen.findByTestId('repair.desk.ticket.action.warrantyClaim'));
    fireEvent.click(
      within(await screen.findByTestId('desktop.claimReplacesIntake')).getByRole('button', {
        name: 'Mulai klaim',
      }),
    );
    await screen.findByTestId('repair.desk.intake.claim');
  });

  it('says on the board that an unsaved intake or claim waits behind Servisan baru', async () => {
    renderApp();
    await onBoard();
    await screen.findByText('Yohanis Wenda');
    expect(byTestId('repair.desk.board.newIntake').textContent).toContain('Servisan baru');
    fireEvent.keyDown(window, { key: 'F2' });
    fireEvent.change(await screen.findByTestId('repair.desk.intake.complaint'), {
      target: { value: 'Mati total' },
    });
    fireEvent.click(byTestId('nav.repair'));
    await waitFor(() =>
      expect(byTestId('repair.desk.board.newIntake').textContent).toContain(
        'Lanjutkan servisan baru',
      ),
    );

    // A claim taking that intake's place is named as the claim.
    fireEvent.change(byTestId('repair.desk.board.search'), { target: { value: 'K7Q-0005' } });
    await openTicket('Yakob Tabuni');
    fireEvent.click(byTestId('repair.desk.ticket.action.warrantyClaim'));
    fireEvent.click(
      within(await screen.findByTestId('desktop.claimReplacesIntake')).getByRole('button', {
        name: 'Mulai klaim',
      }),
    );
    fireEvent.change(await screen.findByTestId('repair.desk.intake.complaint'), {
      target: { value: 'Layar bergaris lagi' },
    });
    fireEvent.click(byTestId('nav.repair'));
    await waitFor(() =>
      expect(byTestId('repair.desk.board.newIntake').textContent).toContain(
        'Lanjutkan klaim garansi',
      ),
    );
  });

  it('keeps a warranty claim only once something is typed in it', async () => {
    renderApp();
    await onBoard();
    fireEvent.change(await screen.findByTestId('repair.desk.board.search'), {
      target: { value: 'K7Q-0005' },
    });
    await openTicket('Yakob Tabuni');
    fireEvent.click(byTestId('repair.desk.ticket.action.warrantyClaim'));
    await screen.findByTestId('repair.desk.intake.claim');
    // Nothing typed: leaving asks nothing, and a new intake starts blank.
    fireEvent.click(byTestId('page.back'));
    await waitFor(() => expect(screen.queryByTestId('repair.desk.intake')).toBeNull());
    fireEvent.keyDown(window, { key: 'F2' });
    await screen.findByTestId('repair.desk.intake');
    expect(screen.queryByTestId('repair.desk.intake.claim')).toBeNull();
    expect((byTestId('repair.desk.intake.complaint') as HTMLTextAreaElement).value).toBe('');
  });

  it('reopens a claim already started on the same servisan without asking', async () => {
    renderApp();
    await onBoard();
    fireEvent.change(await screen.findByTestId('repair.desk.board.search'), {
      target: { value: 'K7Q-0005' },
    });
    await openTicket('Yakob Tabuni');
    fireEvent.click(byTestId('repair.desk.ticket.action.warrantyClaim'));
    await screen.findByTestId('repair.desk.intake.claim');
    fireEvent.change(byTestId('repair.desk.intake.complaint'), {
      target: { value: 'Layar bergaris lagi' },
    });
    fireEvent.click(byTestId('nav.repair'));
    fireEvent.click(await screen.findByTestId('repair.desk.ticket.action.warrantyClaim'));
    await screen.findByTestId('repair.desk.intake.claim');
    expect(screen.queryByTestId('desktop.claimReplacesIntake')).toBeNull();
    expect((byTestId('repair.desk.intake.complaint') as HTMLTextAreaElement).value).toBe(
      'Layar bergaris lagi',
    );
  });

  it('has the counter ask an owner to cancel a servisan', async () => {
    renderApp();
    await openTicket('Benny Kambu');
    fireEvent.click(byTestId('repair.desk.ticket.action.cancel'));
    const dialog = await screen.findByTestId('repair.desk.cancel');
    // Named as the phone names it: the counter asks for the cancel, it does not cancel.
    expect(within(dialog).getByRole('heading').textContent).toBe('Minta pembatalan');
    // The title and "Minta persetujuan" already say it goes to an owner: no line repeats it.
    expect(screen.queryByTestId('repair.desk.cancel.asks')).toBeNull();
    fireEvent.change(byTestId('repair.desk.cancel.reason'), {
      target: { value: 'Pelanggan tidak jadi' },
    });
    fireEvent.click(byTestId('repair.desk.cancel.submit'));
    await screen.findByText('Permintaan dikirim ke pemilik.');
    expect(byTestId('repair.desk.ticket.approvals').textContent).toContain('Menunggu');
    // The record says the cancel waits; only an owner gets to answer it from here.
    expect(byTestId('repair.desk.ticket.cancelWaiting').textContent).toBe('Menunggu pembatalan');
    expect(screen.queryByTestId('repair.desk.ticket.action.answer')).toBeNull();
  });

  it("opens an owner on Perlu dicek, Beranda's first section, which opens the request on its answer", async () => {
    renderApp();
    await onBoard();
    fireEvent.pointerDown(byTestId('desktop.person'), { button: 0, pointerType: 'mouse' });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Andi Pratama' }));
    // Ringkasan sits beside it under Beranda.
    expect(await screen.findByTestId('nav.beranda')).toBeTruthy();
    // The demo's counter asked for a discount on Yohanis Wenda's servisan: it waits on the owner.
    const requests = await screen.findByTestId('repair.desk.attention.all');
    expect(within(requests).getByText(/Yohanis Wenda/)).toBeTruthy();
    expect(screen.queryByText(/Benny Kambu/)).toBeNull();
    // The board has no queue of its own for it any more.
    expect(screen.queryByTestId('repair.desk.board')).toBeNull();
    fireEvent.click(within(requests).getByText(/Yohanis Wenda/));
    // The servisan opens beside it, straight on the answer.
    const dialog = await screen.findByTestId('repair.desk.approval');
    expect(within(dialog).getByTestId('repair.desk.approval.amount').textContent).toBe(
      '−Rp\u00A025.000',
    );
    fireEvent.click(within(dialog).getByTestId('repair.desk.approval.approve'));
    await screen.findByText('Disetujui dan dicatat.');
    expect(byTestId('repair.desk.ticket.price').textContent).toContain('Diskon pelanggan tetap');
    // Nothing waits on the owner now.
    await waitFor(() => expect(screen.queryByRole('tab', { name: /Persetujuan/ })).toBeNull());
  });

  it('corrects a mistyped number after saving, and the history says what it was', async () => {
    renderApp();
    await openTicket('Yohanis Wenda');
    fireEvent.click(byTestId('repair.desk.ticket.action.correctDetails'));
    const dialog = await screen.findByTestId('repair.desk.correct');
    const phone = within(dialog).getByLabelText('No. HP (opsional)') as HTMLInputElement;
    fireEvent.change(phone, { target: { value: '0812' } });
    fireEvent.click(byTestId('repair.desk.correct.submit'));
    // A number that cannot be called is caught, as at intake.
    await within(dialog).findByText(/nomor HP/i);
    fireEvent.change(phone, { target: { value: '0813-1111-2222' } });
    fireEvent.change(byTestId('repair.desk.correct.reason'), { target: { value: 'Salah ketik' } });
    fireEvent.click(byTestId('repair.desk.correct.submit'));
    await screen.findByText('Data servisan disimpan.');
    expect(screen.queryByTestId('repair.desk.correct')).toBeNull();
    const history = byTestId('repair.desk.ticket.history');
    expect(history.textContent).toContain('Data servisan diubah');
    expect(history.textContent).toContain('No. HP: 0812-4455-6677 → 0813-1111-2222');
    expect(history.textContent).toContain('Salah ketik');
  });

  it('lets an owner take back a handover recorded on the wrong servisan', async () => {
    renderApp();
    await onBoard();
    await showView('returned');
    await openTicket('Yulianus Wenda');
    // The counter cannot; the owner can, and a reason is required.
    expect(screen.queryByTestId('repair.desk.ticket.action.undoHandover')).toBeNull();
    expect(screen.queryByTestId('repair.desk.ticket.action.correctDetails')).toBeNull();
    fireEvent.pointerDown(byTestId('desktop.person'), { button: 0, pointerType: 'mouse' });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Andi Pratama' }));
    await showView('returned');
    await openTicket('Yulianus Wenda');
    fireEvent.click(byTestId('repair.desk.ticket.action.undoHandover'));
    await screen.findByTestId('repair.desk.undoHandover');
    expect((byTestId('repair.desk.undoHandover.submit') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(byTestId('repair.desk.undoHandover.reason'), {
      target: { value: 'Salah servisan, HP masih di rak' },
    });
    fireEvent.click(byTestId('repair.desk.undoHandover.submit'));
    await screen.findByText('Serah terima dibatalkan. HP tercatat kembali di toko.');
    expect(byTestId('repair.desk.ticket.action.handover')).toBeTruthy();
    expect(byTestId('repair.desk.ticket.history').textContent).toContain('Penyerahan dibatalkan');
  });

  it('takes back a wrong Tunggu sparepart from the Batalkan toast', async () => {
    renderApp();
    await onBoard();
    fireEvent.pointerDown(byTestId('desktop.person'), { button: 0, pointerType: 'mouse' });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Budi Santoso' }));
    await openTicket('Maria Kogoya');
    fireEvent.click(byTestId('repair.desk.ticket.action.waitForParts'));
    fireEvent.change(await screen.findByTestId('repair.desk.waitForParts.note'), {
      target: { value: 'Baterai' },
    });
    fireEvent.click(byTestId('repair.desk.waitForParts.submit'));
    const toast = await screen.findByTestId('toast');
    expect(toast.textContent).toContain('Ditandai tunggu sparepart.');
    await screen.findByTestId('repair.desk.ticket.action.resume');

    fireEvent.click(byTestId('toast.action'));
    await waitFor(() => expect(screen.queryByTestId('toast')).toBeNull());
    await screen.findByTestId('repair.desk.ticket.action.waitForParts');
    expect(byTestId('repair.desk.ticket.history').textContent).toContain('Perubahan dibatalkan');
  });

  it('gives several ticked servisan to one technician, each its own change', async () => {
    renderApp();
    await onBoard();
    await showView('unassigned');
    const table = await screen.findByTestId('repair.desk.board.table');
    await waitFor(() => expect(within(table).getAllByRole('checkbox').length).toBeGreaterThan(2));
    const [first, second] = within(table)
      .getAllByRole('checkbox')
      .filter((box) => box.dataset.testid?.includes('.check.') === true);
    fireEvent.click(first!);
    fireEvent.click(second!);
    expect(byTestId('repair.desk.board.bulk').textContent).toContain('2 dipilih');

    fireEvent.click(byTestId('repair.desk.board.bulk.assign'));
    const dialog = await screen.findByTestId('repair.desk.assignMany');
    expect(dialog.textContent).toContain('Pilih teknisi untuk 2 servisan');
    const [technician] = await within(dialog).findAllByRole('button', { name: /servisan aktif/ });
    expect(technician!.textContent).toContain('Budi Santoso');
    fireEvent.click(technician!);

    const toast = await screen.findByTestId('toast');
    expect(toast.textContent).toContain('2 servisan diberikan ke Budi Santoso.');
    await waitFor(() => expect(screen.queryByTestId('repair.desk.board.bulk')).toBeNull());
    const listed = within(table).getAllByRole('checkbox').length;

    // Batalkan puts both back without a technician.
    fireEvent.click(within(toast).getByTestId('toast.action'));
    await waitFor(() => expect(within(table).getAllByRole('checkbox')).toHaveLength(listed + 2));
  });

  it('shows a manager their discount limit, and asks an owner for more', async () => {
    renderApp();
    await onBoard();
    fireEvent.pointerDown(byTestId('desktop.person'), { button: 0, pointerType: 'mouse' });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Maria Kogoya' }));
    await openTicket('Benny Kambu');
    fireEvent.click(byTestId('repair.desk.ticket.action.changePrice'));
    const dialog = await screen.findByTestId('repair.desk.price.change');
    fireEvent.click(within(dialog).getByTestId('repair.desk.price.change.kind.discount'));
    expect(byTestId('repair.desk.price.change.discountLimit').textContent).toBe(
      'Batas diskon Anda Rp\u00A050.000 per servisan.',
    );
    fireEvent.change(byTestId('repair.desk.price.change.description'), {
      target: { value: 'Diskon langganan' },
    });
    fireEvent.change(byTestId('repair.desk.price.change.amount'), { target: { value: '60.000' } });
    fireEvent.change(byTestId('repair.desk.price.change.reason'), {
      target: { value: 'Pelanggan tetap' },
    });
    // Beyond the limit the customer's answer waits: an owner decides first. One line says so,
    // naming the limit, in place of the limit line.
    expect(byTestId('repair.desk.price.change.asks').textContent).toBe(
      'Melebihi batas diskon (Rp\u00A050.000). Minta persetujuan pemilik.',
    );
    expect(screen.queryByTestId('repair.desk.price.change.discountLimit')).toBeNull();
    expect(screen.queryByTestId('repair.desk.price.change.agreed')).toBeNull();
    fireEvent.click(byTestId('repair.desk.price.change.submit'));
    await screen.findByText('Permintaan dikirim ke pemilik.');
  });

  it('shows a manager how far below the store fee they may cancel', async () => {
    renderApp();
    await onBoard();
    fireEvent.pointerDown(byTestId('desktop.person'), { button: 0, pointerType: 'mouse' });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Maria Kogoya' }));
    await openTicket('Benny Kambu');
    fireEvent.click(byTestId('repair.desk.ticket.action.cancel'));
    await screen.findByTestId('repair.desk.cancel');
    expect(screen.queryByTestId('repair.desk.cancel.limit')).toBeNull();
    fireEvent.click(await screen.findByTestId('repair.desk.cancel.changeFee'));
    expect(byTestId('repair.desk.cancel.limit').textContent).toBe(
      'Batas potongan biaya Anda Rp\u00A050.000.',
    );
  });

  it('starts a warranty claim on the phone of its servisan, without asking for another', async () => {
    renderApp();
    await onBoard();
    await showView('returned');
    await openTicket('Yakob Tabuni');
    fireEvent.click(byTestId('repair.desk.ticket.action.warrantyClaim'));
    await screen.findByTestId('repair.desk.intake');
    expect(screen.queryByTestId('repair.desk.intake.model')).toBeNull();
    expect(screen.queryByTestId('repair.desk.intake.brand')).toBeNull();
    const shown =
      screen.queryByTestId('repair.desk.intake.modelMatch') ??
      byTestId('repair.desk.intake.claimDevice');
    expect(shown.textContent).toContain('Redmi Note 12');
    expect(byTestId('repair.desk.intake.claimDevice.note').textContent).toBe(
      'Garansi hanya berlaku untuk HP ini.',
    );
    // Its IMEI is fixed too: shown, not a field to type another phone's into.
    const imei = byTestId('repair.desk.intake.imei');
    expect(imei.tagName).not.toBe('INPUT');
    expect(imei.querySelector('input')).toBeNull();
    expect(imei.textContent).toContain('356789100700051');
  });

  it('lists the customer’s other servisan, and opens one from there', async () => {
    renderApp();
    await openTicket('Yohanis Wenda');
    const past = await screen.findByTestId('repair.desk.ticket.pastRepairs');
    expect(past.textContent).toContain('Oppo A57');
    expect(past.textContent).toContain('K7Q-\u20600001');
    expect(past.textContent).toContain('Baterai cepat habis');
    // Only his: the board's other customers never show here.
    expect(within(past).getAllByRole('listitem')).toHaveLength(1);
    fireEvent.click(byTestId('repair.desk.ticket.pastRepairs.open.t-10'));
    await waitFor(() => expect(byTestId('repair.desk.ticket.device').textContent).toContain('A57'));
    // From the old one, the newer servisan is the other one.
    expect((await screen.findByTestId('repair.desk.ticket.pastRepairs')).textContent).toContain(
      'Galaxy A14',
    );
  });

  it('suggests catalog models as the model is typed and fills in the brand', async () => {
    renderApp();
    await onBoard();
    await screen.findByText('Yohanis Wenda');
    fireEvent.keyDown(window, { key: 'F2' });
    const model = await screen.findByTestId('repair.desk.intake.model');
    fireEvent.change(model, { target: { value: 'a55' } });
    const list = await screen.findByTestId('repair.desk.intake.models');
    expect(list.textContent).toContain('Galaxy A55');
    fireEvent.keyDown(model, { key: 'Enter' });
    await waitFor(() =>
      expect(byTestId('repair.desk.intake.brand')).toHaveProperty('value', 'Samsung'),
    );
    expect(model).toHaveProperty('value', 'Galaxy A55');
    expect((await screen.findByTestId('repair.desk.intake.modelMatch')).textContent).toContain(
      'Samsung Galaxy A55',
    );
    expect(screen.queryByTestId('repair.desk.intake.models')).toBeNull();
  });

  it('keeps a typed model on Enter when the suggestions are other models', async () => {
    renderApp();
    await onBoard();
    await screen.findByText('Yohanis Wenda');
    fireEvent.keyDown(window, { key: 'F2' });
    const model = await screen.findByTestId('repair.desk.intake.model');
    // Not in the catalog: the near misses are offered, none is taken by Enter.
    fireEvent.change(model, { target: { value: 'Galaxy A53' } });
    const list = await screen.findByTestId('repair.desk.intake.models');
    expect(list.textContent).toContain('Galaxy A5');
    expect(list.textContent).not.toContain('Galaxy A53');
    fireEvent.keyDown(model, { key: 'Enter' });
    expect(screen.queryByTestId('repair.desk.intake.models')).toBeNull();
    expect(model).toHaveProperty('value', 'Galaxy A53');
    // Chosen with the arrows, a suggestion is taken.
    fireEvent.change(model, { target: { value: 'Galaxy A53 ' } });
    await screen.findByTestId('repair.desk.intake.models');
    fireEvent.keyDown(model, { key: 'ArrowDown' });
    fireEvent.keyDown(model, { key: 'Enter' });
    expect(model).not.toHaveProperty('value', 'Galaxy A53 ');
    expect((model as HTMLInputElement).value).toMatch(/^Galaxy A5[456]$/);
  });

  it('records a down payment at the counter, and only an owner changes one', async () => {
    const { pulseDrawer } = await drawerPrinter();
    renderApp();
    await openTicket('Petrus Yikwa');
    fireEvent.click(byTestId('repair.desk.ticket.downPayment.record'));
    await screen.findByTestId('repair.desk.downPayment.record');
    fireEvent.change(byTestId('repair.desk.downPayment.record.amount'), {
      target: { value: '60000' },
    });
    expect(screen.getByText('DP lebih besar dari total biaya.')).toBeTruthy();
    expect(byTestId('repair.desk.downPayment.record.submit')).toHaveProperty('disabled', true);
    fireEvent.change(byTestId('repair.desk.downPayment.record.amount'), {
      target: { value: '20000' },
    });
    // Through the EDC, the approval code comes first.
    fireEvent.click(
      within(byTestId('repair.desk.downPayment.record.method')).getByRole('radio', {
        name: 'Kartu',
      }),
    );
    expect(byTestId('repair.desk.downPayment.record.submit')).toHaveProperty('disabled', true);
    fireEvent.change(byTestId('repair.desk.downPayment.record.method.reference'), {
      target: { value: '004512' },
    });
    fireEvent.click(byTestId('repair.desk.downPayment.record.submit'));
    await waitFor(() =>
      expect(byTestId('repair.desk.ticket.balance').textContent).toContain('30.000'),
    );
    // The counter cannot change it, only ask an owner to.
    fireEvent.click(byTestId('repair.desk.ticket.downPayment.correct'));
    await screen.findByText('Minta ubah DP');
    expect(byTestId('repair.desk.downPayment.correct.submit').textContent).toBe(
      'Minta persetujuan',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Kembali' }));
    await waitFor(() => expect(screen.queryByTestId('repair.desk.downPayment.correct')).toBeNull());

    fireEvent.pointerDown(byTestId('desktop.person'), { button: 0, pointerType: 'mouse' });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Andi Pratama' }));
    await showView('pickup');
    await openTicket('Ester Mandowen');
    fireEvent.click(byTestId('repair.desk.ticket.downPayment.correct'));
    await screen.findByTestId('repair.desk.downPayment.correct');
    fireEvent.change(byTestId('repair.desk.downPayment.correct.amount'), {
      target: { value: '80000' },
    });
    // A changed DP needs a reason before it saves.
    expect(byTestId('repair.desk.downPayment.correct.submit')).toHaveProperty('disabled', true);
    fireEvent.change(byTestId('repair.desk.downPayment.correct.reason'), {
      target: { value: 'Salah ketik' },
    });
    fireEvent.click(byTestId('repair.desk.downPayment.correct.submit'));
    await waitFor(() =>
      expect(byTestId('repair.desk.ticket.balance').textContent).toContain('35.000'),
    );
    // Taken by EDC, then a record put right: no cash moved, so the drawer stays shut.
    expect(pulseDrawer).not.toHaveBeenCalled();
  });

  it('tells a manager a DP change goes to an owner as soon as the amount is typed', async () => {
    renderApp();
    await onBoard();
    fireEvent.pointerDown(byTestId('desktop.person'), { button: 0, pointerType: 'mouse' });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Maria Kogoya' }));
    await showView('pickup');
    await openTicket('Ester Mandowen');
    fireEvent.click(byTestId('repair.desk.ticket.downPayment.correct'));
    await screen.findByTestId('repair.desk.downPayment.correct');
    expect(screen.queryByTestId('repair.desk.downPayment.correct.asks')).toBeNull();
    // Rp\u00A060.000 off is above her Rp\u00A050.000; no reason typed yet.
    fireEvent.change(byTestId('repair.desk.downPayment.correct.amount'), {
      target: { value: '40000' },
    });
    await screen.findByTestId('repair.desk.downPayment.correct.asks');
    expect(byTestId('repair.desk.downPayment.correct.submit').textContent).toBe(
      'Minta persetujuan',
    );
    expect(byTestId('repair.desk.downPayment.correct.submit')).toHaveProperty('disabled', true);
  });

  it('says what goes back, and through what, when a cancelled servisan’s DP was above its fee', async () => {
    const { pulseDrawer } = await drawerPrinter();
    renderApp();
    await onBoard();
    await showView('pickup');
    await openTicket('Daniel Tabuni');
    fireEvent.click(byTestId('repair.desk.ticket.action.handover'));
    await screen.findByTestId('repair.desk.handover');
    await waitFor(() =>
      expect(byTestId('repair.desk.handover.refund.cash').textContent).toContain('20.000'),
    );
    // The DP came in partly by QRIS, so part of the 50.000 goes back through it.
    const handover = byTestId('repair.desk.handover').textContent;
    expect(handover).toContain('Kembalikan tunai');
    expect(handover).toMatch(/Kembalikan lewat QRIS BCA\s*Rp\u00A030\.000/);
    // The cash part comes out of the drawer, so it opens: once, and only once the handover is saved.
    await captureHandover();
    expect(pulseDrawer).not.toHaveBeenCalled();
    fireEvent.click(byTestId('repair.desk.handover.submit'));
    await waitFor(() => expect(screen.queryByTestId('repair.desk.handover')).toBeNull());
    await waitFor(() => expect(pulseDrawer).toHaveBeenCalledTimes(1));
    expect(pulseDrawer.mock.calls[0]![0]).toEqual(DRAWER_PULSE);
  });

  it('hands a phone back only once the rest is paid, with the change shown', async () => {
    const { pulseDrawer } = await drawerPrinter();
    renderApp();
    await onBoard();
    await showView('pickup');
    await openTicket('Ester Mandowen');
    fireEvent.click(byTestId('repair.desk.ticket.action.handover'));
    await screen.findByTestId('repair.desk.handover');
    expect(byTestId('repair.desk.handover.balance').textContent).toContain('15.000');
    // The rest is filled in once the method is picked; a counter leaves it unpaid only once an
    // owner approves.
    pick('repair.desk.handover.pay.line0');
    expect(byTestId('repair.desk.handover.pay.line0.amount')).toHaveProperty('value', '15.000');
    fireEvent.click(byTestId('repair.desk.handover.payLater'));
    expect(byTestId('repair.desk.handover.asks').textContent).toBe(
      'Tulis alasan, lalu minta persetujuan pemilik.',
    );
    expect(byTestId('repair.desk.handover.askPayLater')).toHaveProperty('disabled', true);
    fireEvent.click(byTestId('repair.desk.handover.payLater'));
    await captureHandover();
    await waitFor(() =>
      expect(byTestId('repair.desk.handover.submit')).toHaveProperty('disabled', false),
    );
    // Cash handed over may be left empty, but a text that cannot be read is not empty.
    fireEvent.change(byTestId('repair.desk.handover.pay.line0.tendered'), {
      target: { value: '2.5' },
    });
    expect(byTestId('repair.desk.handover.submit')).toHaveProperty('disabled', true);
    fireEvent.change(byTestId('repair.desk.handover.pay.line0.tendered'), {
      target: { value: '10000' },
    });
    expect(await screen.findByText('Uang yang diterima kurang dari tagihan.')).toBeTruthy();
    expect(byTestId('repair.desk.handover.submit')).toHaveProperty('disabled', true);
    fireEvent.change(byTestId('repair.desk.handover.pay.line0.tendered'), {
      target: { value: '20000' },
    });
    expect(byTestId('repair.desk.handover.pay.line0.change').textContent).toContain('5.000');
    expect(screen.queryByTestId('repair.desk.handover.pay.line0.changeBig')).toBeNull();
    // QA round F: a zero too many (150.000 for 15.000) shows in the warning colour and asks first.
    fireEvent.change(byTestId('repair.desk.handover.pay.line0.tendered'), {
      target: { value: '150000' },
    });
    expect(byTestId('repair.desk.handover.pay.line0.change').className).toContain('text-warning');
    expect(byTestId('repair.desk.handover.pay.line0.changeBig').textContent).toBe(
      'Kembalian besar. Cek lagi uang yang diterima.',
    );
    await waitFor(() =>
      expect(byTestId('repair.desk.handover.submit')).toHaveProperty('disabled', false),
    );
    fireEvent.click(byTestId('repair.desk.handover.submit'));
    const check = await screen.findByTestId('repair.desk.handover.changeCheck');
    expect(check.textContent).toMatch(/Kembalian Rp\s?135\.000, sudah benar\?/);
    expect(check.textContent).toMatch(
      /Uang diterima Rp\s?150\.000 untuk pembayaran Rp\s?15\.000\./,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cek lagi' }));
    await waitFor(() =>
      expect(screen.queryByTestId('repair.desk.handover.changeCheck')).toBeNull(),
    );
    // Nothing was saved: the handover is still open to put right, and the drawer shut.
    expect(pulseDrawer).not.toHaveBeenCalled();
    expect(byTestId('repair.desk.handover')).toBeTruthy();
    fireEvent.change(byTestId('repair.desk.handover.pay.line0.tendered'), {
      target: { value: '20000' },
    });
    fireEvent.click(byTestId('repair.desk.handover.submit'));
    await waitFor(() => expect(screen.queryByTestId('repair.desk.handover')).toBeNull());
    expect(screen.queryByTestId('repair.desk.handover.changeCheck')).toBeNull();
    await waitFor(() =>
      expect(pulseDrawer.mock.calls.map(([bytes]) => bytes)).toEqual([DRAWER_PULSE]),
    );
    // Then the bill the customer takes home is offered, as it stands after the handover.
    await waitFor(() => expect(chosenSlip()).toBe('Nota servisan'));
  });

  it('takes the rest by QRIS, with or without its reference, and hands the phone back', async () => {
    renderApp();
    await onBoard();
    await showView('pickup');
    await openTicket('Ester Mandowen');
    fireEvent.click(byTestId('repair.desk.ticket.action.handover'));
    await screen.findByTestId('repair.desk.handover');
    const methods = within(byTestId('repair.desk.handover.pay.line0.methods'));
    fireEvent.click(methods.getByRole('radio', { name: 'QRIS' }));
    expect(byTestId('repair.desk.handover.pay.line0.reference')).toBeTruthy();
    await captureHandover();
    await waitFor(() =>
      expect(byTestId('repair.desk.handover.submit')).toHaveProperty('disabled', false),
    );
    fireEvent.click(byTestId('repair.desk.handover.submit'));
    await waitFor(() => expect(screen.queryByTestId('repair.desk.handover')).toBeNull());
  });

  it('hands a phone back with something not ticked only with a note saying why', async () => {
    renderApp();
    await onBoard();
    await showView('pickup');
    await openTicket('Ester Mandowen');
    fireEvent.click(byTestId('repair.desk.ticket.action.handover'));
    const checks = within(await screen.findByTestId('repair.desk.handover.checks'));
    pick('repair.desk.handover.pay.line0');
    expect(checks.getAllByRole('button').map((line) => line.textContent)).toEqual([
      'Sudah dicoba pelanggan',
      'Bagian yang diperbaiki berfungsi',
      'Charger dikembalikan',
      'Casing dikembalikan',
    ]);
    for (const tile of ['photo', 'signature']) {
      const before = byTestId(`repair.desk.handover.${tile}`).textContent;
      await act(async () => {
        fireEvent.click(byTestId(`repair.desk.handover.${tile}`));
        await Promise.resolve();
      });
      await waitFor(() =>
        expect(byTestId(`repair.desk.handover.${tile}`).textContent).not.toBe(before),
      );
    }
    for (const name of ['Sudah dicoba pelanggan', 'Charger dikembalikan']) {
      fireEvent.click(checks.getByRole('button', { name }));
    }
    expect(await screen.findByText('Centang semua atau tulis alasan.')).toBeTruthy();
    expect(byTestId('repair.desk.handover.submit')).toHaveProperty('disabled', true);
    fireEvent.change(byTestId('repair.desk.handover.note'), {
      target: { value: 'Casing diambil besok' },
    });
    await waitFor(() =>
      expect(byTestId('repair.desk.handover.submit')).toHaveProperty('disabled', false),
    );
    fireEvent.click(byTestId('repair.desk.handover.submit'));
    await waitFor(() => expect(screen.queryByTestId('repair.desk.handover')).toBeNull());
    expect(await screen.findByText(/Belum: Bagian yang diperbaiki berfungsi, Casing/)).toBeTruthy();
  });

  it('splits a payment, and an EDC line needs its approval code', async () => {
    renderApp();
    await onBoard();
    await showView('pickup');
    await openTicket('Ester Mandowen');
    fireEvent.click(byTestId('repair.desk.ticket.action.handover'));
    await screen.findByTestId('repair.desk.handover');
    await captureHandover();
    pick('repair.desk.handover.pay.line0');
    fireEvent.change(byTestId('repair.desk.handover.pay.line0.amount'), {
      target: { value: '5000' },
    });
    expect(byTestId('repair.desk.handover.pay.remaining').textContent).toContain('10.000');
    fireEvent.click(byTestId('repair.desk.handover.pay.add'));
    const second = await screen.findByTestId('repair.desk.handover.pay.line1');
    fireEvent.click(within(second).getByRole('radio', { name: 'Kartu' }));
    expect(byTestId('repair.desk.handover.pay.line1.amount')).toHaveProperty('value', '10.000');
    expect(byTestId('repair.desk.handover.submit')).toHaveProperty('disabled', true);
    fireEvent.change(byTestId('repair.desk.handover.pay.line1.reference'), {
      target: { value: '123456' },
    });
    await waitFor(() =>
      expect(byTestId('repair.desk.handover.submit')).toHaveProperty('disabled', false),
    );
  });

  it('lets only an owner hand a phone over unpaid, with a reason', async () => {
    renderApp();
    await onBoard();
    fireEvent.pointerDown(byTestId('desktop.person'), { button: 0, pointerType: 'mouse' });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Andi Pratama' }));
    await showView('pickup');
    await openTicket('Ester Mandowen');
    fireEvent.click(byTestId('repair.desk.ticket.action.handover'));
    await screen.findByTestId('repair.desk.handover');
    await captureHandover();
    fireEvent.click(byTestId('repair.desk.handover.payLater'));
    expect(byTestId('repair.desk.handover.debt').textContent).toContain('15.000');
    expect(byTestId('repair.desk.handover.submit')).toHaveProperty('disabled', true);
    fireEvent.change(byTestId('repair.desk.handover.unpaidReason'), {
      target: { value: 'Bayar Jumat' },
    });
    await waitFor(() =>
      expect(byTestId('repair.desk.handover.submit')).toHaveProperty('disabled', false),
    );
  });

  it('prints a slip and counts it once the counter says it printed', async () => {
    const print = vi.fn();
    const frames: HTMLIFrameElement[] = [];
    const append = document.body.append.bind(document.body);
    const spy = vi.spyOn(document.body, 'append').mockImplementation((...nodes) => {
      append(...nodes);
      for (const node of nodes) {
        if (node instanceof HTMLIFrameElement) {
          frames.push(node);
          Object.defineProperty(node, 'contentWindow', {
            value: { print, addEventListener: () => undefined },
          });
        }
      }
    });
    renderApp();
    await onBoard();
    await showView('pickup');
    await openTicket('Ester Mandowen');
    fireEvent.click(byTestId('repair.desk.ticket.action.print'));
    await screen.findByTestId('repair.desk.print');
    // Repaired, so the bill is the slip offered first.
    expect(chosenSlip()).toBe('Nota servisan');
    fireEvent.click(byTestId('repair.desk.print.submit'));
    await screen.findByTestId('repair.desk.print.ask');
    expect(print).toHaveBeenCalledTimes(1);
    expect(frames[0]?.srcdoc).toContain('Ester Mandowen');
    fireEvent.click(screen.getByRole('button', { name: 'Sudah tercetak' }));
    await waitFor(() => expect(screen.queryByTestId('repair.desk.print')).toBeNull());

    fireEvent.click(byTestId('repair.desk.ticket.action.print'));
    expect((await screen.findByTestId('repair.desk.print.reprint')).textContent).toContain(
      'Sudah dicetak 1 kali.',
    );
    spy.mockRestore();
  });

  // The demo here has no printers of its own, as in a browser: office paper through the print window.
  it('prints on the paper set once in the settings of this browser', async () => {
    const frames: HTMLIFrameElement[] = [];
    const append = document.body.append.bind(document.body);
    const spy = vi.spyOn(document.body, 'append').mockImplementation((...nodes) => {
      append(...nodes);
      for (const node of nodes) {
        if (node instanceof HTMLIFrameElement) {
          frames.push(node);
          Object.defineProperty(node, 'contentWindow', {
            value: { print: () => undefined, addEventListener: () => undefined },
          });
        }
      }
    });
    renderApp();
    await onBoard();
    await screen.findByText('Yohanis Wenda');
    fireEvent.click(byTestId('nav.settings'));
    fireEvent.click(await screen.findByTestId('desktop.settings.nav.computer'));
    const a5 = await screen.findByTestId('repair.desk.printing.paper.a5');
    await waitFor(() =>
      expect(byTestId('repair.desk.printing.paper.a4').getAttribute('data-state')).toBe('on'),
    );
    expect(screen.queryByTestId('repair.desk.printing.paper.continuous_half')).toBeNull();
    fireEvent.click(a5);
    await waitFor(() => expect(a5.getAttribute('data-state')).toBe('on'));

    fireEvent.click(byTestId('nav.repair'));
    await showView('pickup');
    await openTicket('Ester Mandowen');
    fireEvent.click(byTestId('repair.desk.ticket.action.print'));
    // The dialog only says the paper; there is nothing to pick at each print.
    expect((await screen.findByTestId('repair.desk.print.paper')).textContent).toBe('Kertas A5');
    expect(screen.queryByTestId('repair.desk.print.paper.a5')).toBeNull();
    fireEvent.click(byTestId('repair.desk.print.submit'));
    await screen.findByTestId('repair.desk.print.ask');
    expect(frames[0]?.srcdoc).toContain('size: 148mm 210mm');
    spy.mockRestore();
  });

  it('collapses the sidebar to icons and remembers it on this PC', async () => {
    window.innerWidth = 1440;
    renderApp();
    await onBoard();
    await screen.findByText('Yohanis Wenda');
    const shell = byTestId('desktop.shell');
    expect(shell.getAttribute('data-sidebar')).toBe('expanded');
    expect(byTestId('nav.repair').textContent).toBe('Servisan');

    fireEvent.click(byTestId('nav.toggle'));
    expect(shell.getAttribute('data-sidebar')).toBe('collapsed');
    // Icon only, still named for a screen reader and in its tooltip.
    expect(byTestId('nav.repair').textContent).toBe('');
    expect(byTestId('nav.repair').getAttribute('aria-label')).toBe('Servisan');
    expect(window.localStorage.getItem('bolusi.sidebar')).toBe('collapsed');

    fireEvent.keyDown(window, { key: 'b', ctrlKey: true });
    expect(shell.getAttribute('data-sidebar')).toBe('expanded');
    cleanup();

    // A narrow screen starts collapsed, unless the person chose otherwise here.
    window.innerWidth = 1024;
    renderApp();
    await onBoard();
    expect(byTestId('desktop.shell').getAttribute('data-sidebar')).toBe('expanded');
    cleanup();
    window.localStorage.clear();
    renderApp();
    await onBoard();
    expect(byTestId('desktop.shell').getAttribute('data-sidebar')).toBe('collapsed');
  });

  it('filters, sorts and pages the queue, and keeps the choice across an intake', async () => {
    renderApp();
    await onBoard();
    await screen.findByText('Yohanis Wenda');
    const range = (): string =>
      byTestId('repair.desk.board.table.pagination.range').textContent ?? '';
    await waitFor(() => expect(range()).toMatch(/^1–\d+ dari \d+$/));
    const all = Number(range().split(' dari ')[1]!.replace(/\./g, ''));

    fireEvent.pointerDown(byTestId('repair.desk.board.table.pagination.size'), {
      button: 0,
      pointerType: 'mouse',
    });
    fireEvent.click(await screen.findByRole('menuitem', { name: '25 per halaman' }));
    await waitFor(() => expect(range()).toBe(`1–25 dari ${String(all)}`));
    fireEvent.click(byTestId('repair.desk.board.table.pagination.page.2'));
    await waitFor(() => expect(range()).toMatch(/^26–/));

    // A status narrows the queue, starts again from page 1, and every row shows it.
    fireEvent.click(byTestId('repair.desk.filter.status'));
    fireEvent.click(
      await screen.findByTestId('repair.desk.filter.status.option.waiting_for_parts'),
    );
    await waitFor(() => expect(range()).toMatch(/^1–\d+ dari \d+$/));
    fireEvent.keyDown(byTestId('repair.desk.filter.status.popover'), { key: 'Escape' });
    await waitFor(() =>
      expect(screen.queryByTestId('repair.desk.filter.status.popover')).toBeNull(),
    );
    const narrowed = Number(range().split(' dari ')[1]!.replace(/\./g, ''));
    expect(narrowed).toBeLessThan(all);
    const rows = screen.getAllByTestId(/^repair\.desk\.board\.table\.row\./);
    for (const row of rows) expect(row.textContent).toContain('Tunggu sparepart');

    // Sorting by total puts the largest first, across every page the query holds.
    const header = (): HTMLElement => screen.getByRole('columnheader', { name: /Total/ });
    fireEvent.click(screen.getByRole('button', { name: 'Total' }));
    await waitFor(() => expect(header().getAttribute('aria-sort')).not.toBeNull());
    if (header().getAttribute('aria-sort') === 'ascending') {
      fireEvent.click(screen.getByRole('button', { name: 'Total' }));
    }
    await waitFor(() =>
      expect(screen.getByRole('columnheader', { name: /Total/ }).getAttribute('aria-sort')).toBe(
        'descending',
      ),
    );
    const totals = screen
      .getAllByTestId(/^repair\.desk\.board\.table\.row\./)
      .map((row) =>
        Number(/Rp\s?([\d.]+)\s*$/.exec(row.textContent ?? '')![1]!.replace(/\./g, '')),
      );
    expect(totals).toEqual([...totals].sort((a, b) => b - a));

    fireEvent.keyDown(window, { key: 'F2' });
    await screen.findByTestId('repair.desk.intake');
    fireEvent.click(byTestId('page.back'));
    await onBoard();
    expect(byTestId('repair.desk.filter.status').textContent).toContain('Tunggu sparepart');
  });
});

describe('money after pickup on the servisan', () => {
  async function switchTo(name: string): Promise<void> {
    fireEvent.pointerDown(byTestId('desktop.person'), { button: 0, pointerType: 'mouse' });
    fireEvent.click(await screen.findByRole('menuitem', { name }));
    await onBoard();
  }

  it('lets an owner give part of a paid bill back, and the bill shows it came off', async () => {
    const { pulseDrawer } = await drawerPrinter();
    renderApp();
    await onBoard();
    await showView('returned');
    await openTicket('Yakob Tabuni');
    // The counter gives back only an overpayment; this bill was paid exactly.
    expect(screen.queryByTestId('repair.desk.ticket.refund')).toBeNull();

    await switchTo('Andi Pratama');
    await showView('returned');
    await openTicket('Yakob Tabuni');
    expect(screen.queryByTestId('repair.desk.ticket.reduce')).toBeNull();
    // A settled bill given back is a correction: under Lainnya, never a link that reads as next.
    expect(screen.queryByTestId('repair.desk.ticket.refund')).toBeNull();
    await openMore('Kembalikan uang');
    await screen.findByTestId('money.desk.refund');
    expect(text('money.desk.refund.paid')).toBe('Rp625.000');
    fireEvent.change(byTestId('money.desk.refund.amount'), { target: { value: '50000' } });
    expect(byTestId('money.desk.refund.lowersBill').textContent).toContain('50.000');
    fireEvent.change(byTestId('money.desk.refund.reason'), { target: { value: 'Garansi kaca' } });
    fireEvent.click(byTestId('money.desk.refund.submit'));
    // Money out is said first, then given.
    fireEvent.click(await screen.findByTestId('money.desk.refund.confirm.confirm'));
    await waitFor(() => expect(screen.queryByTestId('money.desk.refund')).toBeNull());
    await waitFor(() => expect(text('repair.desk.ticket.reduced')).toBe('−Rp50.000'));
    expect(pulseDrawer.mock.calls.map(([bytes]) => bytes)).toEqual([DRAWER_PULSE]);
    expect(byTestId('repair.desk.ticket.balance').textContent).toContain('Sisa bayar');
    expect(text('repair.desk.ticket.balance')).toContain('SisabayarRp0');
  });
  // Android QA round B: beyond the limit the manager was only told "Melebihi batasmu".
  it('lets a manager ask an owner to give back beyond their limit', async () => {
    const { pulseDrawer } = await drawerPrinter();
    renderApp();
    await onBoard();
    await switchTo('Maria Kogoya');
    await showView('returned');
    await openTicket('Yakob Tabuni');
    await openMore('Kembalikan uang');
    await screen.findByTestId('money.desk.refund');
    fireEvent.change(byTestId('money.desk.refund.amount'), { target: { value: '60000' } });
    expect(text('money.desk.refund.limit')).toBe('MelebihibatasAnda.Perlupersetujuan.');
    expect(byTestId('money.desk.refund.lowersBill').textContent).toContain('60.000');
    fireEvent.change(byTestId('money.desk.refund.reason'), { target: { value: 'Garansi kaca' } });
    expect(byTestId('money.desk.refund.submit').textContent).toBe('Minta persetujuan');
    fireEvent.click(byTestId('money.desk.refund.submit'));
    await screen.findByText('Permintaan dikirim ke pemilik.');
    // Nothing came off yet: the owner decides first, and the drawer stays shut.
    expect(pulseDrawer).not.toHaveBeenCalled();
    expect(screen.queryByTestId('repair.desk.ticket.reduced')).toBeNull();
    expect(byTestId('repair.desk.ticket.approvals').textContent).toContain('Kembalikan uang');
  });
});
