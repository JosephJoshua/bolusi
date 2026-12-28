/**
 * A store with stock of every kind, and Kiriman and requests on the road from and to another store,
 * the same in the real store and in the made-up one.
 */
import { GUDANG_ID, madeUpStore, otherStore, realStore, type TwinStore } from './twin-stores.js';

type Fields = Readonly<Record<string, unknown>>;

export const BROKEN_PHOTO = {
  mediaId: '01920000-0000-7000-8000-00000000f0f0',
  sha256: 'a'.repeat(64),
  mime: 'image/jpeg',
  type: 'image',
  sizeBytes: 1_000,
  capturedAt: 1,
  location: null,
  userId: '01920000-0000-7000-8000-00000000f0f1',
  deviceId: '01920000-0000-7000-8000-00000000f0f2',
};

export interface OnTheRoad {
  /** From the other store: `first` (2 pieces) and `second` (5), none counted in. */
  readonly incoming: string;
  /** To the other store: 3 of `short.missing`, of which 2 arrived, and all 4 of `short.whole`. */
  readonly short: { readonly id: string; readonly missing: string; readonly whole: string };
  /** To the other store: 2 of `over.itemId` taken back here, then one counted in there. */
  readonly over: { readonly id: string; readonly itemId: string };
  /** To the other store: 2 of `broken.itemId`, one of them reported broken there. */
  readonly broken: { readonly id: string; readonly itemId: string };
  /** A Gudang. */
  readonly gudangId: string;
  /** Asked of this store by the other, three parts. */
  readonly asked: string;
  readonly first: string;
  readonly second: string;
  readonly otherStoreId: string;
  /** What each store called what is on the road as it was sent: the parts, the Kiriman. */
  readonly names: Fields;
}

export interface InventoryWorld extends TwinStore, OnTheRoad {
  /** Spareparts, with a field Merek and one whose values are options (Warna). */
  readonly parts: string;
  /** Jasa. */
  readonly services: string;
  /** Of `parts`: twelve bought, two of them in Rusak. */
  readonly screen: string;
  /** Of `parts`, named by its format; none here. */
  readonly named: string;
  /** Off the list; three on the shelf. */
  readonly archived: string;
  readonly service: string;
  /** Hitam, one of a product's options; four on the shelf. */
  readonly black: string;
  readonly productId: string;
}

export const BRAND = { id: 'm', label: 'Merek', kind: 'one', options: ['Robot'] };
export const COLOUR = {
  id: 'w',
  label: 'Warna',
  kind: 'one',
  options: ['Hitam', 'Putih'],
  stocked: true,
};
export const PARTS = {
  name: 'Uji',
  isPart: true,
  fields: [BRAND, COLOUR],
  nameFormat: 'Uji {Merek} {Warna}',
};
export const SERVICES = { name: 'Jasa uji', isPart: false, fields: [], nameFormat: 'Jasa uji' };

/** What this store calls what is on the road, which each store names its own way. */
async function namesOf(
  store: TwinStore,
  road: Omit<OnTheRoad, 'names'>,
): Promise<Readonly<Record<string, unknown>>> {
  const owner = store.inventory('owner');
  const item = async (itemId: string) => (await owner.query('getItem', { itemId })).rows[0].name;
  const sent = async (transferId: string) => {
    const [row] = (await owner.query('getTransfer', { transferId })).rows;
    return { number: row.transferNumber };
  };
  return {
    first: await item(road.first),
    second: await item(road.second),
    missing: await item(road.short.missing),
    whole: await item(road.short.whole),
    over: await item(road.over.itemId),
    broken: await item(road.broken.itemId),
    incoming: await sent(road.incoming),
    short: await sent(road.short.id),
    overSent: await sent(road.over.id),
    brokenSent: await sent(road.broken.id),
  };
}

async function stocked(store: TwinStore, road: Omit<OnTheRoad, 'names'>): Promise<InventoryWorld> {
  const owner = store.inventory('owner');
  const names = await namesOf(store, road);
  // From here on the parts on the road are called the same in both, with as many on the shelf, and
  // moved just now.
  for (const [name, itemId] of Object.entries({
    'Baterai jalan': road.short.missing,
    'Fleksibel jalan': road.over.itemId,
    'Kaca jalan': road.short.whole,
    'Kabel jalan': road.broken.itemId,
    'Konektor jalan': road.second,
    'LCD jalan': road.first,
  })) {
    await owner.run('editItem', { itemId, name, archived: false });
    await owner.run('countStock', { counts: [{ itemId, counted: 7 }], note: 'Disamakan' });
    await owner.run('moveToRusak', { itemId, qty: 1, cause: 'store', note: 'Lecet' });
    await owner.run('moveFromRusak', { itemId, qty: 1, note: 'Bisa dijual' });
    await owner.run('setReorderSource', {
      itemId,
      source: { kind: 'store', id: road.otherStoreId },
    });
  }
  // The made-up store has one open already; both stores begin with it cancelled.
  const [open] = (await owner.query('currentOpname', {})).rows;
  const opnameId =
    open?.id ?? (await owner.run('startOpname', { categoryIds: null, note: null })).opnameId;
  await owner.run('rejectOpname', { opnameId });
  const parts = (await owner.run('addCategory', PARTS)).categoryId as string;
  const services = (await owner.run('addCategory', { ...SERVICES, service: true })).categoryId;
  const item = async (name: string, counted: number, over: Fields = {}): Promise<string> => {
    const { itemId } = await owner.run('addItem', { name, categoryId: parts, ...over });
    if (counted > 0) await owner.run('countStock', { counts: [{ itemId, counted }] });
    return itemId;
  };
  // The phone the twins' servisan is for, so a part may come out of it once it is the shop's.
  const fits = [{ brand: 'Samsung', model: 'Galaxy A14' }];
  const screen = await item('LCD uji', 12, { fits });
  await owner.run('moveToRusak', { itemId: screen, qty: 2, cause: 'store', note: 'Retak' });
  const archived = await item('LCD lama uji', 3, { fits });
  await owner.run('editItem', {
    itemId: archived,
    name: 'LCD lama uji',
    categoryId: parts,
    fits,
    archived: true,
  });
  const { itemIds, productId } = await owner.run('addOptions', {
    nameAuto: true,
    categoryId: parts,
    values: { m: ['Robot'] },
    options: [{ value: 'Hitam', counted: 4 }],
  });
  return {
    ...store,
    ...road,
    names,
    parts,
    services,
    screen,
    archived,
    named: await item('', 0, { nameAuto: true, values: { m: ['Vivan'], w: ['Hitam'] } }),
    service: await item('Pasang uji', 0, { categoryId: services }),
    black: itemIds[0],
    productId,
  };
}

/** The real business, with a second store that sends, asks and counts in as the made-up one's does. */
export async function realInventory(seed: number): Promise<InventoryWorld> {
  const { store, harness } = await realStore(seed);
  const other = await otherStore(harness, seed + 100_000);
  const owner = store.inventory('owner');
  const add = async (name: string, counted: number): Promise<string> => {
    const { itemId } = await owner.run('addItem', { name });
    if (counted > 0) await owner.run('countStock', { counts: [{ itemId, counted }] });
    return itemId;
  };
  // In the order the made-up store has them.
  const [first, missing, second, flex, whole, cable] = [
    await add('LCD kirim', 1),
    await add('Baterai kirim', 8),
    await add('Konektor kirim', 6),
    await add('Fleksibel kirim', 5),
    await add('Kaca kirim', 9),
    await add('Kabel kirim', 9),
  ];
  const send = async (lines: readonly Fields[]): Promise<string> =>
    (await owner.run('sendTransfer', { toStoreId: other.storeId, note: null, lines })).transferId;
  await other.run('countStock', {
    counts: [first, second].map((itemId) => ({ itemId, counted: 9 })),
  });
  const { transferId } = (await other.run('sendTransfer', {
    toStoreId: harness.storeId,
    note: null,
    lines: [
      { itemId: first, qty: 2 },
      { itemId: second, qty: 5 },
    ],
  })) as { transferId: string };
  // The made-up store's was sent four days ago.
  harness.advance(4 * 86_400_000);
  // Counted in there before that phone heard it was taken back here.
  const over = await send([{ itemId: flex, qty: 2 }]);
  await owner.run('settleTransfer', {
    transferId: over,
    lines: [{ itemId: flex, outcome: 'back', qty: 2 }],
  });
  await other.run('receiveTransfer', { transferId: over, lines: [{ itemId: flex, qty: 1 }] });
  const broken = await send([{ itemId: cable, qty: 2 }]);
  await other.run('receiveTransfer', {
    transferId: broken,
    lines: [{ itemId: cable, qty: 1 }],
    broken: {
      lines: [{ itemId: cable, qty: 1 }],
      photo: BROKEN_PHOTO,
      note: 'Kabelnya putus, dus penyok.',
    },
  });
  const short = await send([
    { itemId: missing, qty: 3 },
    { itemId: whole, qty: 4 },
  ]);
  await other.run('receiveTransfer', {
    transferId: short,
    lines: [
      { itemId: missing, qty: 2 },
      { itemId: whole, qty: 4 },
    ],
    note: 'Baterai kurang satu.',
  });
  const { requestId } = (await other.run('requestStock', {
    fromStoreId: harness.storeId,
    note: 'Untuk servisan minggu ini.',
    lines: [
      { itemId: first, qty: 2 },
      { itemId: missing, qty: 3 },
      { itemId: whole, qty: 10 },
    ],
  })) as { requestId: string };
  const closed = { ...store, close: async () => (await other.close(), await store.close()) };
  return stocked(closed, {
    incoming: transferId,
    first,
    second,
    short: { id: short, missing, whole },
    over: { id: over, itemId: flex },
    broken: { id: broken, itemId: cable },
    asked: requestId,
    otherStoreId: other.storeId,
    gudangId: GUDANG_ID,
  });
}

/** The made-up store, with what is on the road there from the start. */
export async function madeUpInventory(now?: number): Promise<InventoryWorld> {
  const store = await madeUpStore(false, now);
  const owner = store.inventory('owner');
  const { rows } = await owner.query('listTransfers', { filter: 'all' });
  const at = async (stage: string, direction: string, broken = false) => {
    const id = rows.find(
      (row) => row.stage === stage && row.direction === direction && row.brokenQty > 0 === broken,
    ).id;
    return (await owner.query('getTransfer', { transferId: id })).rows[0];
  };
  const [incoming, short, over, broken] = [
    await at('sent', 'in'),
    await at('partial', 'out'),
    await at('over', 'out'),
    await at('partial', 'out', true),
  ];
  const requests = (await owner.query('listStockRequests', { now: store.now() })).rows;
  // What this store asked for itself before.
  for (const { id } of requests.filter((row) => row.direction === 'out' && row.closedAs === null)) {
    await owner.run('withdrawStockRequest', { requestId: id });
  }
  const asked = requests.find((row) => row.direction === 'in' && row.closedAs === null);
  return stocked(store, {
    incoming: incoming.id,
    first: incoming.lines[0].itemId,
    second: incoming.lines[1].itemId,
    short: {
      id: short.id,
      missing: short.lines[0].itemId,
      whole: short.lines[1].itemId,
    },
    over: { id: over.id, itemId: over.lines[0].itemId },
    broken: { id: broken.id, itemId: broken.lines[0].itemId },
    asked: asked.id,
    otherStoreId: asked.storeId,
    gudangId: 'store-gudang',
  });
}
