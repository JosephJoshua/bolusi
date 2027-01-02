// Terima barang with the supplier's nota on the PC: what is saved is always what the person sees.
// The ordinary lines stay until a page is read, a number typed by hand is never filled over, and a
// page taken by mistake goes away with what was read off it.
import { initI18n } from '@bolusi/i18n';
import idInventoryCatalog from '@bolusi/modules/inventory/i18n/id.json';
import enInventoryCatalog from '@bolusi/modules/inventory/i18n/en.json';
import {
  InventoryRuntimeProvider,
  registerInventoryCatalog,
  type InventoryRuntime,
} from '@bolusi/modules/inventory/desktop';
import idPurchasingCatalog from '@bolusi/modules/purchasing/i18n/id.json';
import enPurchasingCatalog from '@bolusi/modules/purchasing/i18n/en.json';
import {
  PurchasingRuntimeProvider,
  ReceiveDialog,
  registerPurchasingCatalog,
  OrderDialog,
  SLOW_READING_MS,
  type PurchasingRuntime,
} from '@bolusi/modules/purchasing/desktop';
import { LeftAsProvider } from '@bolusi/modules/screen-kit';
import type { ReadNotaRes } from '@bolusi/schemas';
import { TooltipProvider } from '@bolusi/ui-web';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState, type ComponentProps } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

beforeEach(() => {
  // jsdom scrolls nothing.
  Element.prototype.scrollTo = () => undefined;
  initI18n({ locale: 'id' });
  registerInventoryCatalog({ id: idInventoryCatalog, en: enInventoryCatalog });
  registerPurchasingCatalog({ id: idPurchasingCatalog, en: enPurchasingCatalog });
});
afterEach(cleanup);

const NOTA = 'purchasing.desk.receive.nota';
const byTestId = (id: string): HTMLElement => screen.getByTestId(id);
const valueOf = (id: string): string => (byTestId(id) as HTMLInputElement).value;
const type = (id: string, value: string): void => {
  fireEvent.change(byTestId(id), { target: { value } });
};

const part = (itemId: string, name: string, qty: number) => ({
  itemId,
  name,
  qty,
  received: 0,
  returned: 0,
  inPack: null,
  itemPack: null,
});
const ORDER = {
  id: 'order-1',
  orderNumber: 'PO-1',
  supplierId: 'supplier-1',
  supplierName: 'Sinar Jaya Part',
  unordered: [],
  lines: [part('lcd', 'LCD Samsung A14', 4), part('bat', 'Baterai Oppo A5s', 3)],
  receipts: [],
  notaPhotos: [],
  supplierWords: [],
} as unknown as ComponentProps<typeof ReceiveDialog>['order'];

/** Terima barang, closed and opened again by the button beside it. */
function Reopened({ order }: { readonly order: typeof ORDER }): React.JSX.Element {
  const [shown, setShown] = useState(true);
  return (
    <>
      <button type="button" data-testid="toggle" onClick={() => setShown(!shown)} />
      {shown ? (
        <ReceiveDialog order={order} onClose={() => undefined} onDone={() => undefined} />
      ) : null}
    </>
  );
}

/** Takes a page away, saying yes to the question it asks first. */
const removePage = (number: number): void => {
  fireEvent.click(byTestId(`${NOTA}.page.${String(number)}.remove`));
  fireEvent.click(byTestId(`${NOTA}.removePage.confirm`));
};

const nota = (...lines: (readonly [string, number, number])[]): ReadNotaRes => ({
  reading: {
    supplier: null,
    number: null,
    date: null,
    lines: lines.map(([text, qty, unitRp]) => ({
      text,
      qty,
      unitRp,
      lineRp: qty * unitRp,
      sure: true,
    })),
    totalRp: null,
  },
  lineChecks: lines.map(() => true),
  totalCheck: null,
});

function open(
  readings: readonly (ReadNotaRes | 'unavailable' | 'notYet' | Promise<ReadNotaRes>)[],
  order = ORDER,
  /** What each part cost last. */
  lastCosts: readonly { readonly itemId: string; readonly unitCost: number }[] = [],
  /** The parts list. */
  listed: readonly { readonly id: string; readonly name: string }[] = [],
  /** What is opened, in place of Terima barang. */
  dialog: React.JSX.Element | null = null,
) {
  const run = vi.fn((name: string, input: unknown) => {
    void input;
    return Promise.resolve(name === 'receiveOrder' ? { receiptId: 'r' } : {});
  });
  let taken = 0;
  const runtime = {
    userId: 'u',
    run,
    query: () => Promise.resolve({ rows: [], nextCursor: null }),
    subscribe: () => () => undefined,
    hasPermission: () => true,
    colleagueHasPermission: () => false,
    limitOf: () => null,
    newId: () => 'new',
    capturePhoto: () =>
      Promise.resolve({
        mediaRef: { mediaId: `m${String(taken++)}`, sha256: 'x', mimeType: 'image/jpeg' },
      }),
    loadPhoto: () => Promise.resolve({ kind: 'ready', uri: 'data:image/png;base64,' }),
    readNota: async (mediaId: string) => {
      const reading = await readings[Number(mediaId.slice(1))]!;
      return typeof reading === 'string' ? { kind: reading } : { kind: 'read', result: reading };
    },
  } as unknown as PurchasingRuntime;
  const inventory = {
    query: (name: string) =>
      Promise.resolve({
        rows:
          name === 'listItems'
            ? listed.map((item) => ({ ...item, archived: false, pack: null, onHand: 0 }))
            : lastCosts,
        nextCursor: null,
      }),
    subscribe: () => () => undefined,
    hasPermission: () => true,
  } as unknown as InventoryRuntime;
  render(
    <TooltipProvider>
      <InventoryRuntimeProvider runtime={inventory}>
        <PurchasingRuntimeProvider runtime={runtime}>
          <LeftAsProvider personId="u">{dialog ?? <Reopened order={order} />}</LeftAsProvider>
        </PurchasingRuntimeProvider>
      </InventoryRuntimeProvider>
    </TooltipProvider>,
  );
  return async (): Promise<unknown> => {
    fireEvent.click(byTestId('purchasing.desk.receive.submit'));
    await waitFor(() =>
      expect(run.mock.calls.some(([name]) => name === 'receiveOrder')).toBe(true),
    );
    return run.mock.calls.find(([name]) => name === 'receiveOrder')![1];
  };
}

it('keeps the ordinary lines in view while the nota is unread', async () => {
  const save = open(['unavailable']);
  type('purchasing.desk.receive.line.lcd', '2');
  fireEvent.click(byTestId(`${NOTA}.take`));
  await screen.findByTestId(`${NOTA}.again`);
  // Everything that would be received is on screen, the typed count too.
  expect(valueOf(`${NOTA}.ordered.line.lcd`)).toBe('2');
  expect(valueOf(`${NOTA}.ordered.line.bat`)).toBe('3');
  expect(screen.queryByTestId(`${NOTA}.filter`)).toBeNull();
  type(`${NOTA}.ordered.line.bat`, '0');
  expect(await save()).toMatchObject({
    lines: [
      { itemId: 'lcd', qty: 2 },
      { itemId: 'bat', qty: 0 },
    ],
    notaWords: [],
  });
});

it('adds up two lines of one part, and never fills over what was typed', async () => {
  const save = open([
    nota(['lcd samsung a14', 2, 200_000], ['lcd a14 samsung', 1, 200_000]),
    nota(['baterai oppo a5s', 3, 50_000], ['lcd samsung a15', 9, 1]),
  ]);
  fireEvent.click(byTestId(`${NOTA}.take`));
  await screen.findByTestId(`${NOTA}.row.1.qty`);
  expect(valueOf(`${NOTA}.row.1.qty`)).toBe('3');
  expect(screen.queryByTestId(`${NOTA}.row.2.qty`)).toBeNull();
  expect(byTestId(`${NOTA}.row.2`).textContent).toContain('Sudah dihitung di baris 1');
  // Not on the nota yet: 0, and listed.
  expect(valueOf(`${NOTA}.missing.bat.qty`)).toBe('0');

  type(`${NOTA}.row.1.qty`, '1');
  type(`${NOTA}.row.1.price`, '175000');
  fireEvent.click(byTestId(`${NOTA}.add`));
  await screen.findByTestId(`${NOTA}.row.3.qty`);
  expect(valueOf(`${NOTA}.row.1.qty`)).toBe('1');
  expect(valueOf(`${NOTA}.row.1.price`)).toBe('Rp\u00a0175.000');
  // Another model than the one ordered is on no part.
  expect(byTestId(`${NOTA}.row.4`).textContent).toContain('Tidak dipesan');
  expect(await save()).toMatchObject({
    lines: [
      { itemId: 'lcd', qty: 1, unitCost: 175_000 },
      { itemId: 'bat', qty: 3, unitCost: 50_000 },
    ],
    notaWords: [
      { itemId: 'lcd', text: 'lcd samsung a14' },
      { itemId: 'lcd', text: 'lcd a14 samsung' },
      { itemId: 'bat', text: 'baterai oppo a5s' },
    ],
  });
});

it('a page taken by mistake is removed with what it filled', async () => {
  open([nota(['lcd samsung a14', 1, 200_000]), nota(['baterai oppo a5s', 9, 50_000])]);
  fireEvent.click(byTestId(`${NOTA}.take`));
  await screen.findByTestId(`${NOTA}.row.1`);
  fireEvent.click(byTestId(`${NOTA}.add`));
  await screen.findByTestId(`${NOTA}.row.2`);
  fireEvent.click(byTestId(`${NOTA}.page.2`));
  // One tap takes nothing away.
  fireEvent.click(byTestId(`${NOTA}.page.2.remove`));
  fireEvent.click(byTestId(`${NOTA}.removePage.cancel`));
  expect(screen.queryByTestId(`${NOTA}.row.2`)).not.toBeNull();
  removePage(2);
  await waitFor(() => expect(screen.queryByTestId(`${NOTA}.row.2`)).toBeNull());
  expect(valueOf(`${NOTA}.missing.bat.qty`)).toBe('0');
  // Without a page it is the ordinary form again, everything still to come.
  removePage(1);
  await screen.findByTestId('purchasing.desk.receive.line.lcd');
  expect(valueOf('purchasing.desk.receive.line.lcd')).toBe('4');
  expect(valueOf('purchasing.desk.receive.line.bat')).toBe('3');
});

it('waits for a page still being read before it saves, and can go on without it', async () => {
  let finish: (read: ReadNotaRes) => void = () => undefined;
  const slow = new Promise<ReadNotaRes>((resolve) => {
    finish = resolve;
  });
  const save = open([nota(['lcd samsung a14', 4, 200_000]), slow]);
  fireEvent.click(byTestId(`${NOTA}.take`));
  await screen.findByTestId(`${NOTA}.row.1`);
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    fireEvent.click(byTestId(`${NOTA}.add`));
    await screen.findByTestId(`${NOTA}.page.2`);
    const submit = byTestId('purchasing.desk.receive.submit') as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    expect(document.body.textContent).toContain('Tunggu sampai nota selesai dibaca.');
    expect(screen.queryByTestId(`${NOTA}.stopWaiting`)).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(SLOW_READING_MS));
    fireEvent.click(byTestId(`${NOTA}.stopWaiting`));
    expect(submit.disabled).toBe(false);
    // Unread, and said so; what the slow reading brings later is asked for again, not dropped in.
    expect(byTestId(`${NOTA}.status`).textContent).toContain('Halaman 2 belum terbaca');
    finish(nota(['baterai oppo a5s', 3, 50_000]));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(screen.queryByTestId(`${NOTA}.row.2`)).toBeNull();
  } finally {
    vi.useRealTimers();
  }
  expect(await save()).toMatchObject({
    lines: [
      { itemId: 'lcd', qty: 4 },
      { itemId: 'bat', qty: 0 },
    ],
  });
});

it('asks before saving a page photographed twice, and saves a real repeat', async () => {
  const twice = nota(['lcd samsung a14', 2, 200_000]);
  const save = open([twice, twice]);
  fireEvent.click(byTestId(`${NOTA}.take`));
  await screen.findByTestId(`${NOTA}.row.1`);
  fireEvent.click(byTestId(`${NOTA}.add`));
  const notice = await screen.findByTestId(`${NOTA}.repeat`);
  expect(notice.textContent).toContain('Halaman 2 sama dengan halaman 1.');
  fireEvent.click(byTestId('purchasing.desk.receive.submit'));
  fireEvent.click(byTestId(`${NOTA}.repeatAsk.cancel`));
  expect(valueOf(`${NOTA}.row.1.qty`)).toBe('4');
  fireEvent.click(byTestId('purchasing.desk.receive.submit'));
  fireEvent.click(byTestId(`${NOTA}.repeatAsk.confirm`));
  expect(await save()).toMatchObject({ lines: [{ itemId: 'lcd', qty: 4 }, { itemId: 'bat' }] });
});

/** A tap this soon after a question is a double tap, which does not answer it. */
const pastDoubleTap = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 650));

it('asks about a price far from the last one before the page photographed twice, each once', async () => {
  const twice = nota(['lcd samsung a14', 2, 20_000]);
  const save = open([twice, twice], ORDER, [{ itemId: 'lcd', unitCost: 200_000 }]);
  fireEvent.click(byTestId(`${NOTA}.take`));
  await screen.findByTestId(`${NOTA}.row.1`);
  fireEvent.click(byTestId(`${NOTA}.add`));
  await screen.findByTestId(`${NOTA}.repeat`);
  await screen.findByTestId(`${NOTA}.row.1.odd`);
  fireEvent.click(byTestId('purchasing.desk.receive.submit'));
  expect(screen.queryByTestId(`${NOTA}.repeatAsk.confirm`)).toBeNull();
  expect(byTestId('purchasing.desk.receive').textContent).toContain('Tekan lagi untuk menyimpan.');
  await pastDoubleTap();
  fireEvent.click(byTestId('purchasing.desk.receive.submit'));
  fireEvent.click(byTestId(`${NOTA}.repeatAsk.confirm`));
  expect(await save()).toMatchObject({ lines: [{ itemId: 'lcd', qty: 4 }, { itemId: 'bat' }] });
});

it('removes the page photographed twice from the notice', async () => {
  const twice = nota(['lcd samsung a14', 2, 200_000]);
  const save = open([twice, twice]);
  fireEvent.click(byTestId(`${NOTA}.take`));
  await screen.findByTestId(`${NOTA}.row.1`);
  fireEvent.click(byTestId(`${NOTA}.add`));
  fireEvent.click(await screen.findByTestId(`${NOTA}.repeat.remove`));
  fireEvent.click(byTestId(`${NOTA}.removePage.confirm`));
  await waitFor(() => expect(screen.queryByTestId(`${NOTA}.repeat`)).toBeNull());
  expect(await save()).toMatchObject({ lines: [{ itemId: 'lcd', qty: 2 }, { itemId: 'bat' }] });
});

it.each([
  [
    'the server was still reading',
    new Promise<ReadNotaRes>(() => undefined),
    'Nota belum terbaca.',
  ],
  ['the server never got', 'notYet' as const, 'Foto belum selesai dikirim'],
])('gone on without, a page %s says why it is unread', async (_, reading, said) => {
  open([reading]);
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    fireEvent.click(byTestId(`${NOTA}.take`));
    await screen.findByTestId(`${NOTA}.status`);
    await act(() => vi.advanceTimersByTimeAsync(SLOW_READING_MS));
    fireEvent.click(byTestId(`${NOTA}.stopWaiting`));
    expect(byTestId(`${NOTA}.status`).textContent).toContain(said);
  } finally {
    vi.useRealTimers();
  }
});

it('keeps a page taken away out when Terima barang is opened again', async () => {
  const kept = (mediaId: string, addedAt: number) => ({
    mediaId,
    addedAt,
    ref: { kind: 'signed', mediaId, sha256: 'x', mime: 'image/jpeg' },
  });
  open([nota(['lcd samsung a14', 1, 200_000]), nota(['baterai oppo a5s', 9, 50_000])], {
    ...ORDER,
    notaPhotos: [kept('m1', 2), kept('m0', 1)],
  } as unknown as typeof ORDER);
  await screen.findByTestId(`${NOTA}.row.2`);
  fireEvent.click(byTestId(`${NOTA}.page.2`));
  removePage(2);
  fireEvent.click(byTestId('toggle'));
  fireEvent.click(byTestId('toggle'));
  await screen.findByTestId(`${NOTA}.row.1`);
  expect(screen.queryByTestId(`${NOTA}.page.2`)).toBeNull();
});

it('a line said to be right stays on its part when a later page is plainly that part', async () => {
  const order = {
    ...ORDER,
    lines: [part('ori', 'LCD Samsung A15 Original', 4), part('oled', 'LCD Samsung A15 OLED', 3)],
  } as unknown as typeof ORDER;
  const save = open(
    [nota(['lcd samsung a15', 1, 200_000]), nota(['lcd samsung a15 original', 2, 200_000])],
    order,
  );
  fireEvent.click(byTestId(`${NOTA}.take`));
  await screen.findByTestId(`${NOTA}.row.1`);
  expect(byTestId(`${NOTA}.row.1`).textContent).toContain('A15 Original');
  fireEvent.click(byTestId(`${NOTA}.row.1.confirm`));
  fireEvent.click(byTestId(`${NOTA}.add`));
  await screen.findByTestId(`${NOTA}.row.2`);
  expect(await save()).toMatchObject({
    lines: [
      { itemId: 'ori', qty: 3 },
      { itemId: 'oled', qty: 0 },
    ],
    notaWords: [
      { itemId: 'ori', text: 'lcd samsung a15' },
      { itemId: 'ori', text: 'lcd samsung a15 original' },
    ],
  });
});

it('a count typed over the nota’s keeps its line in the list to look at', async () => {
  const save = open(
    [
      nota(['lcd samsung a14', 1, 200_000]),
      nota(['lcd a14 samsung', 1, 200_000], ['baterai oppo a5s', 3, 50_000]),
    ],
    { ...ORDER, lines: [part('lcd', 'LCD Samsung A14', 40), part('bat', 'Baterai Oppo A5s', 3)] },
  );
  fireEvent.click(byTestId(`${NOTA}.take`));
  await screen.findByTestId(`${NOTA}.row.1.qty`);
  type(`${NOTA}.row.1.qty`, '4');
  fireEvent.click(byTestId(`${NOTA}.add`));
  await screen.findByTestId(`${NOTA}.row.3`);
  // Its part has another line now, so the count typed before is asked about.
  fireEvent.click(byTestId(`${NOTA}.filter.check`));
  type(`${NOTA}.row.1.qty`, '1');
  type(`${NOTA}.row.1.qty`, '12');
  expect(await save()).toMatchObject({ lines: [{ itemId: 'lcd', qty: 12 }, { itemId: 'bat' }] });
});

const LCD = 'purchasing.desk.receive.line.lcd';
const saving = () => byTestId('purchasing.desk.receive.submit');

it('a barcode scanned into a count stays there, says so and holds the save back', async () => {
  const save = open([]);
  type(LCD, '2');
  fireEvent.blur(byTestId(LCD));
  // A scanner types one digit after another: the first of them are a count too.
  for (const typed of ['8', '89', '899', '8991', '89912', '89912345', '8991234567890']) {
    type(LCD, typed);
  }
  expect(valueOf(LCD)).toBe('8991234567890');
  expect(byTestId('purchasing.desk.receive').textContent).toContain('Ini barcode, bukan jumlah.');
  expect(saving()).toHaveProperty('disabled', true);
  type(LCD, '20000');
  expect(valueOf(LCD)).toBe('20000');
  expect(byTestId('purchasing.desk.receive').textContent).toContain('Paling banyak 10.000.');
  expect(saving()).toHaveProperty('disabled', true);
  // A step goes on from the count before the scan.
  fireEvent.click(byTestId(`${LCD}.increase`));
  expect(valueOf(LCD)).toBe('3');
  expect(await save()).toMatchObject({ lines: [{ itemId: 'lcd', qty: 3 }, { itemId: 'bat' }] });
});

it('a barcode in a count of the nota review holds the save back too', async () => {
  open([nota(['lcd samsung a14', 4, 200_000], ['baterai oppo a5s', 3, 50_000])]);
  fireEvent.click(byTestId(`${NOTA}.take`));
  const cell = `${NOTA}.row.1.qty`;
  await screen.findByTestId(cell);
  type(cell, '8991234567890');
  expect(valueOf(cell)).toBe('8991234567890');
  expect(byTestId('purchasing.desk.receive.hint').textContent).toContain('Ini barcode');
  expect(saving()).toHaveProperty('disabled', true);
});

it('asks once before twice the order or more is received, again after a change', async () => {
  const few = open([]);
  type(LCD, '7');
  expect(await few()).toMatchObject({ lines: [{ itemId: 'lcd', qty: 7 }, { itemId: 'bat' }] });
  cleanup();

  const save = open([]);
  const received = () => byTestId('purchasing.desk.receive.hint').textContent;
  type(LCD, '40');
  fireEvent.click(saving());
  expect(received()).toBe(
    'LCD Samsung A14 dipesan 4, datang 40. Sudah benar? Tekan lagi untuk menyimpan.',
  );
  type(LCD, '44');
  expect(screen.queryByTestId('purchasing.desk.receive.hint')).toBeNull();
  fireEvent.click(saving());
  expect(received()).toContain('datang 44');
  await pastDoubleTap();
  expect(await save()).toMatchObject({ lines: [{ itemId: 'lcd', qty: 44 }, { itemId: 'bat' }] });
});

const GLASS = { id: 'glass', name: 'Tempered glass Samsung A14' };

it('adds goods never ordered with one tap when the nota plainly names a part', async () => {
  const save = open(
    [nota(['lcd samsung a14', 4, 200_000], ['tempered glass samsung a14', 10, 8_000])],
    ORDER,
    [],
    [GLASS],
  );
  fireEvent.click(byTestId(`${NOTA}.take`));
  await screen.findByTestId(`${NOTA}.row.2`);
  await waitFor(() => expect(byTestId(`${NOTA}.row.2.add`).textContent).toContain(GLASS.name));
  fireEvent.click(byTestId(`${NOTA}.row.2.add`));
  expect(valueOf(`${NOTA}.row.2.qty`)).toBe('10');
  expect(byTestId(`${NOTA}.row.2`).textContent).toContain('Tidak dipesan');
  expect(await save()).toMatchObject({
    lines: [
      { itemId: 'lcd', qty: 4, unitCost: 200_000 },
      { itemId: 'bat', qty: 0 },
      { itemId: 'glass', qty: 10, unitCost: 8_000 },
    ],
  });
});

/** Picks a listed part for a nota line in its Barang column. */
const pickPart = async (row: number, name: string): Promise<void> => {
  fireEvent.click(byTestId(`${NOTA}.row.${String(row)}.part`));
  const popover = await screen.findByTestId(`${NOTA}.row.${String(row)}.part.popover`);
  fireEvent.click(await within(popover).findByText(name));
};

it('taking one nota line back leaves the other lines on goods never ordered', async () => {
  const save = open(
    [
      nota(
        ['lcd samsung a14', 4, 200_000],
        ['tempered glass samsung a14', 10, 8_000],
        ['anti gores', 2, 8_000],
      ),
    ],
    ORDER,
    [],
    [GLASS],
  );
  fireEvent.click(byTestId(`${NOTA}.take`));
  await screen.findByTestId(`${NOTA}.row.3`);
  fireEvent.click(byTestId(`${NOTA}.filter.check`));
  await waitFor(() => expect(byTestId(`${NOTA}.row.2.add`).textContent).toContain(GLASS.name));
  fireEvent.click(byTestId(`${NOTA}.row.2.add`));
  await pickPart(3, GLASS.name);
  expect(valueOf(`${NOTA}.row.2.qty`)).toBe('12');

  fireEvent.click(byTestId(`${NOTA}.row.3.settled.undo`));
  expect(valueOf(`${NOTA}.row.2.qty`)).toBe('10');
  expect(byTestId(`${NOTA}.row.3.confirm`)).toBeTruthy();
  // Said to be right first, then taken back: that is undone, not the goods.
  await pickPart(3, GLASS.name);
  fireEvent.click(byTestId(`${NOTA}.row.2.settled.undo`));
  expect(valueOf(`${NOTA}.row.3.qty`)).toBe('2');
  expect(await save()).toMatchObject({
    lines: [{ itemId: 'lcd' }, { itemId: 'bat' }, { itemId: 'glass', qty: 2 }],
  });
});

it('adds goods never ordered by hand, and takes them out again', async () => {
  const save = open([], ORDER, [], [GLASS, { id: 'cable', name: 'Kabel data' }]);
  const add = async (itemId: string) => {
    fireEvent.click(byTestId('purchasing.desk.receive.addOther'));
    type('purchasing.desk.receive.add.part.search', 'a');
    fireEvent.click(await screen.findByTestId(`purchasing.desk.receive.add.part.choice.${itemId}`));
  };
  await add('cable');
  await add('glass');
  expect(valueOf('purchasing.desk.receive.line.glass')).toBe('1');
  type('purchasing.desk.receive.line.glass', '6');
  fireEvent.click(byTestId('purchasing.desk.receive.line.cable.remove'));
  expect(screen.queryByTestId('purchasing.desk.receive.line.cable')).toBeNull();
  expect(((await save()) as { lines: unknown[] }).lines).toEqual([
    expect.objectContaining({ itemId: 'lcd', qty: 4 }),
    expect.objectContaining({ itemId: 'bat', qty: 3 }),
    expect.objectContaining({ itemId: 'glass', qty: 6 }),
  ]);
});

it('keeps a nota photographed without a connection with the order typed by hand', async () => {
  const onDone = vi.fn();
  open(['notYet'], undefined, [], [], <OrderDialog onClose={() => undefined} onDone={onDone} />);
  fireEvent.click(byTestId('purchasing.desk.form.fromNota'));
  // The camera opens at once and hands back a page the server cannot be asked about.
  await screen.findByTestId('purchasing.desk.notaOrder.page.1');
  expect(screen.queryByRole('button', { name: 'Pilih barang sendiri' })).toBeNull();
  // Asked a few times first: a photo is usually on its way.
  const go = await screen.findByRole(
    'button',
    { name: 'Pilih barang sendiri' },
    { timeout: 20_000 },
  );
  expect(byTestId('purchasing.desk.notaOrder.skipped').textContent?.replace(/\s/g, ' ')).toBe(
    'Foto nota tetap disimpan di pesanan ini.',
  );
  fireEvent.click(go);
  expect((await screen.findByTestId('purchasing.desk.form.notaKept')).textContent).toContain(
    '1 halaman',
  );
  // Opened again it is the same page, and no other is asked for.
  fireEvent.click(byTestId('purchasing.desk.form.fromNota'));
  expect(await screen.findByTestId('purchasing.desk.notaOrder.page.1')).toBeTruthy();
  expect(screen.queryByTestId('purchasing.desk.notaOrder.page.2')).toBeNull();
}, 30_000);

it('names the page a line is on among all of them, and takes nothing from a nota half read', async () => {
  const marked = nota(['lcd samsung a14', 2, 200_000]);
  const smudged = {
    ...marked,
    reading: {
      ...marked.reading,
      lines: marked.reading.lines.map((line) => ({ ...line, sure: false, top: 0.4 })),
    },
  } as ReadNotaRes;
  const slow = new Promise<ReadNotaRes>(() => undefined);
  open(
    [slow, smudged],
    undefined,
    [],
    [{ id: 'lcd', name: 'LCD Samsung A14' }],
    <OrderDialog onClose={() => undefined} onDone={() => undefined} />,
  );
  fireEvent.click(byTestId('purchasing.desk.form.fromNota'));
  fireEvent.click(await screen.findByTestId('purchasing.desk.notaOrder.add'));
  const strip = await screen.findByTestId(/^purchasing\.desk\.notaOrder\.line\..*\.strip$/);
  expect(strip.getAttribute('aria-label')).toContain('2');
  expect((byTestId('purchasing.desk.notaOrder.apply') as HTMLButtonElement).disabled).toBe(true);
});
