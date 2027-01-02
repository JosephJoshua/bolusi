// The app's places and their sections, for the PC sidebar and the phone's tabs alike: which a person
// sees, in what order, from what they may do and the kind of store the device is at. Both shells
// draw from this one map, so a place or section cannot show on one and be missing on the other.
import { AUTH_PERMISSION, PLATFORM_PERMISSION } from '@bolusi/core';
import type { StoreKind } from '@bolusi/schemas';

import {
  opensOpname,
  opensParts,
  opensPriceCheck,
  opensTransfers,
} from '../inventory/constants.js';
import { MONEY_PERMISSION } from '../money/constants.js';
import { opensKas } from '../money/kas.js';
import { opensAttendance, opensPay } from '../pay/access.js';
import { opensPurchasing, receivesGoods } from '../purchasing/constants.js';
import { opensSale, opensSalesRecords, takesSales } from '../sales/sale-access.js';
import { opensAhead } from './ahead-access.js';
import { REPAIR_PERMISSION } from './constants.js';
import { opensAttention } from './flows.js';
import { placesAt } from './places.js';
import { startTasks, type StartTask } from './start.js';

type Permissions = { hasPermission(permissionId: string): boolean };

/** Each place's sections, in the order they show. */
export interface PlaceSections {
  /** Mulai: the few jobs of whoever works the counter or the bench, where their day starts. */
  readonly start: StartTask;
  /**
   * Beranda: Perlu dicek for whoever answers requests, the cards, Perkiraan uang for whoever keeps
   * the books, and Laporan.
   */
  readonly beranda: 'attention' | 'summary' | 'ahead' | 'reports';
  readonly attention: never;
  /** Jual: the counter, Cek harga, the day's sales (Riwayat), and Pelanggan. */
  readonly sell: 'sale' | 'quotes' | 'prices' | 'history' | 'customers';
  /** Servisan: the board, Janji (the customers who will come), and Daftar harga. */
  readonly repair: 'board' | 'bookings' | 'prices';
  /** Kas: the drawer. */
  readonly kas: 'kas';
  /** Barang: Stok, Belanja, Kiriman and Stok opname. */
  readonly items: 'stock' | 'orders' | 'transfers' | 'opname';
  /**
   * Tim: Absensi, Gaji, Karyawan (the people, their PINs, Jabatan and Batas wewenang), and Riwayat
   * perubahan (who changed what and when).
   */
  readonly team: 'attendance' | 'pay' | 'staff' | 'audit';
  /** Chat: the person's conversations with colleagues. */
  readonly chat: 'chat';
}

export type PlaceKey = keyof PlaceSections;

export type Place = {
  readonly [K in PlaceKey]: { readonly key: K; readonly sections: readonly PlaceSections[K][] };
}[PlaceKey];

export interface PlaceMapInput {
  /** The person's runtime: what they may do, with each module's port where the build has it. */
  readonly runtime: Permissions & {
    readonly money: Permissions;
    readonly inventory?: Permissions | undefined;
    readonly purchasing?: Permissions | undefined;
    readonly pay?: Permissions | undefined;
    readonly sales?: Permissions | undefined;
  };
  readonly storeKind: StoreKind;
  /** Another store is open from this device, to read. */
  readonly visiting: boolean;
  /** Beranda opens on this device (`opensBeranda`, and a server is set). */
  readonly overview: boolean;
  /** The person looks after colleagues here: their records, PINs, jabatan or limits. */
  readonly managesStaff?: boolean | undefined;
  /** The server's change log can be read from this device (a server is set to ask). */
  readonly readsAudit?: boolean | undefined;
  /** The device can reach the staff chat as this person. A visit keeps it: it is the person's own. */
  readonly chat?: boolean | undefined;
}

/** The places this person sees, in order, each with the sections they see in it. */
export function placeMap({
  runtime,
  storeKind,
  visiting,
  overview,
  managesStaff = false,
  readsAudit = false,
  chat = false,
}: PlaceMapInput): readonly Place[] {
  const places = placesAt(storeKind);
  const { inventory, purchasing, pay, sales } = runtime;
  const servisan = places.servisan && runtime.hasPermission(REPAIR_PERMISSION.read);
  // Selling needs the items and the drawer's ledger; a visit only reads the store's sales.
  const sells =
    places.counter &&
    !visiting &&
    sales !== undefined &&
    inventory !== undefined &&
    opensSale(sales);
  const takesMoney = sells && takesSales(sales);
  const readsSales =
    places.counter && sales !== undefined && inventory !== undefined && opensSalesRecords(sales);
  // Barang is for whoever reads the store's items; its other sections build on that.
  const items = inventory !== undefined && opensParts(inventory) ? inventory : undefined;
  const decides = opensAttention(runtime);
  // Beranda is for whoever reads the business's figures, or its books alone; a visit reads the other store only. Its
  // first section is Perlu dicek, so the day starts on what waits for a decision.
  const beranda = overview && !visiting;
  // Whoever decides starts on what waits for them; everyone who works the store starts on their jobs.
  const starts = !visiting && !decides && !beranda;
  const all: Place[] = [
    {
      key: 'start',
      sections: starts
        ? startTasks({
            hasPermission: (id) => runtime.hasPermission(id),
            servisan,
            sells: takesMoney,
            receivesGoods: receivesGoods(items, purchasing),
            countsDrawer: places.counter && runtime.money.hasPermission(MONEY_PERMISSION.countCash),
          })
        : [],
    },
    {
      key: 'beranda',
      sections: beranda
        ? [
            ...(decides ? (['attention'] as const) : []),
            ...(runtime.hasPermission(PLATFORM_PERMISSION.viewOverview)
              ? (['summary'] as const)
              : []),
            ...(opensAhead(runtime) ? (['ahead'] as const) : []),
            'reports',
          ]
        : [],
    },
    // Perlu dicek stands alone for whoever decides without Beranda (a visit, a made role).
    { key: 'attention', sections: [] },
    {
      key: 'sell',
      sections: [
        // Pesanan, the quotes written for named buyers, beside the counter that sells them.
        ...(sells ? (['sale'] as const) : []),
        ...(takesMoney ? (['quotes'] as const) : []),
        ...(readsSales ? (['history'] as const) : []),
        // Cek harga answers a customer at the counter: a store's, beside selling.
        ...(places.counter && items !== undefined && opensPriceCheck(items, sales ?? null)
          ? (['prices'] as const)
          : []),
        ...(readsSales ? (['customers'] as const) : []),
      ],
    },
    // Nobody who may not read the store's servisan is led to a board that turns them away.
    { key: 'repair', sections: servisan ? ['board', 'bookings', 'prices'] : [] },
    {
      key: 'kas',
      sections: [
        // A pure Gudang keeps no drawer; a visiting owner reads the other store's.
        ...((places.counter || visiting) && opensKas(runtime.money) ? (['kas'] as const) : []),
      ],
    },
    {
      key: 'items',
      sections:
        items === undefined
          ? []
          : [
              'stock',
              ...(opensPurchasing(items, purchasing) ? (['orders'] as const) : []),
              ...(opensTransfers(items) ? (['transfers'] as const) : []),
              ...(opensOpname(items) ? (['opname'] as const) : []),
            ],
    },
    // Tim: the people of the store, their days and their pay; salary paid out still posts to Kas.
    // Colleagues' records are this store's, so a visit leaves them out.
    {
      key: 'team',
      sections: [
        ...(pay !== undefined && opensAttendance(pay) ? (['attendance'] as const) : []),
        ...(pay !== undefined && opensPay(pay) ? (['pay'] as const) : []),
        ...(managesStaff && !visiting ? (['staff'] as const) : []),
        // The log is read live from the server for the stores the owner holds, so a visit keeps it.
        ...(readsAudit && runtime.hasPermission(AUTH_PERMISSION.auditView)
          ? (['audit'] as const)
          : []),
      ],
    },
    { key: 'chat', sections: chat ? ['chat'] : [] },
  ];
  return all.filter((place) =>
    place.key === 'attention' ? decides && !beranda : place.sections.length > 0,
  );
}

/**
 * The jobs a person may do at the counter and the bench, in the order of Mulai. Latihan teaches them
 * to everyone who may do them, whichever place their own day starts on.
 */
export function jobsOf(
  map: readonly Place[],
  {
    hasPermission,
    money,
    inventory,
    purchasing,
  }: Pick<PlaceMapInput['runtime'], 'hasPermission' | 'money' | 'inventory' | 'purchasing'>,
): readonly StartTask[] {
  return startTasks({
    hasPermission,
    servisan: shows(map, 'repair'),
    // Whoever takes the money, as Pesanan is: not who only sends a cart to the cashier.
    sells: shows(map, 'sell', 'quotes'),
    receivesGoods: shows(map, 'items', 'orders') && receivesGoods(inventory, purchasing),
    countsDrawer: shows(map, 'kas') && money.hasPermission(MONEY_PERMISSION.countCash),
  });
}

/** Whether the map shows a place, or one section of it. */
export function shows<K extends PlaceKey>(
  map: readonly Place[],
  key: K,
  section?: PlaceSections[K],
): boolean {
  const place = map.find((one) => one.key === key);
  if (place === undefined) return false;
  return section === undefined || (place.sections as readonly string[]).includes(section);
}

/** The sections the map shows in a place, none when the place is not shown. */
export function sectionsOf<K extends PlaceKey>(
  map: readonly Place[],
  key: K,
): readonly PlaceSections[K][] {
  const place = map.find((one) => one.key === key);
  return place === undefined ? [] : (place.sections as readonly PlaceSections[K][]);
}
