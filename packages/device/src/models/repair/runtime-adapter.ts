/**
 * Bind a `RepairRuntime` (the repair screens' port) over a composed `ModuleRuntime`, the twin of
 * the notes adapter. The database, invalidation bus and media seams are parameters so a test drives
 * the same screens over a real runtime on an in-memory database with fake media.
 */
import {
  bindModulePort,
  CONFLICTS_TABLE,
  listDeactivatedUsers,
  listSwitcherUsers,
  readStaffWhereabouts,
  readVisitedPeople,
  PAID_ELSEWHERE_TABLE,
  VISITED_PEOPLE_TABLE,
  OP_SYNC_STATUS_TABLE,
  platformModule,
  readDeviceRegistry,
  readStaffDirectory,
  readBooksOpenFrom,
  readStores,
  SEARCH_WORDS_TABLE,
  type CommandIdentity,
  type InvalidationBus,
  type ModuleRuntime,
} from '@bolusi/core';
import type { ClientDatabase } from '@bolusi/db-client';
import { approvalsModule, moneyModule, payModule, salesModule } from '@bolusi/modules';
import type { OrderReader } from '@bolusi/modules/sales';
import {
  PAY_PERMISSION,
  PAY_TABLE,
  type ElsewhereDays,
  type OwnPayResult,
} from '@bolusi/modules/pay';
import { PURCHASING_TABLE } from '@bolusi/modules/purchasing';
import { SALES_COUNTER_ORDER_ENTITY, SALES_PERMISSION, SALES_TABLE } from '@bolusi/modules/sales';
import { APPROVALS_TABLE } from '@bolusi/modules/approvals';
import {
  createDrawerChoice,
  MONEY_ENTRY_ENTITY,
  MONEY_TABLE,
  type ReceiptReader,
  type SpendCheck,
  type LateDevicesRead,
  type StatementElsewhere,
  type StatementServerRead,
} from '@bolusi/modules/money';
import {
  PHONE_MODELS_TABLE,
  REPAIR_DOCUMENT_KIND,
  REPAIR_PERMISSION,
  REPAIR_TABLE,
  REPAIR_TICKET_ENTITY,
  repairModule,
  withStaffHere,
} from '@bolusi/modules/repair';
import type { RepairRuntime } from '@bolusi/modules/repair/screens';
import { searchWordsOperations } from '@bolusi/modules/screen-kit';
import type { OperationSyncStatus } from '@bolusi/ui';
import type { Kysely } from 'kysely';

import {
  readEntitySyncStatuses,
  readLinkedRefusals,
} from '../../bootstrap/entity-sync-statuses.js';
import { readRefill } from '../../bootstrap/refused-work.js';
import { drawerChoiceStorage } from '../../bootstrap/drawer-choice.js';
import { roleName } from '../staff/roles.js';
import { consoleDiagnostics } from '../../ports/diagnostics.js';

/** The native half: capture, signing, verified thumbnails, sharing a photo and a file. */
export type RepairMediaSeams = Pick<
  RepairRuntime,
  | 'capturePhoto'
  | 'captureSignature'
  | 'loadThumbnail'
  | 'sharePhoto'
  | 'saveFile'
  | 'loadModelPhoto'
  | 'pickPhoto'
  | 'pickPhotos'
  | 'readKtp'
  | 'recordVideo'
  | 'playVideo'
  | 'videoKept'
>;

export interface RepairRuntimeDeps {
  readonly runtime: ModuleRuntime<ClientDatabase>;
  readonly db: Kysely<ClientDatabase>;
  readonly invalidation: InvalidationBus;
  readonly identity: CommandIdentity;
  readonly media: RepairMediaSeams;
  readonly printing?: RepairRuntime['printing'];
  readonly inventory?: RepairRuntime['inventory'];
  readonly purchasing?: RepairRuntime['purchasing'];
  /** The server reading a store cost's receipt, as this user; absent, no receipt is read. */
  readonly readReceipt?: ReceiptReader | undefined;
  /** What each store using an account recorded into it, as this user; absent, none is read. */
  readonly statementElsewhere?: StatementServerRead | undefined;
  readonly lateDevices?: LateDevicesRead | undefined;
  /** What spending would do to the forecast, as this user; absent, not said. */
  readonly checkSpend?: SpendCheck | undefined;
  /** The server reading the shop's own price list, as this user; absent, none is read. */
  readonly readPriceList?: RepairRuntime['readPriceList'];
  /** The store's WhatsApp number and this month's cost, as this user; absent, unknown. */
  readonly automaticStatus?: RepairRuntime['automaticStatus'];
  /** What a servisan's customer wrote back on WhatsApp, as this user; absent, none is shown. */
  readonly customerReplies?: RepairRuntime['customerReplies'];
  /** Linking the store's WhatsApp number, as this user; absent, it is not offered. */
  readonly whatsAppNumber?: RepairRuntime['whatsAppNumber'];
  /** The server's look at a handover photo, as this user; absent, none is asked. */
  readonly checkHandoverPhoto?: RepairRuntime['checkHandoverPhoto'];
  /** The server reading a buyer's order for the cart, as this user; absent, none is read. */
  readonly readOrder?: OrderReader | undefined;
  /** The signed-in person's own pay, from the server (`pay-transport.ts`). */
  readonly ownPay?: ((at: number) => Promise<OwnPayResult>) | undefined;
  /** `PayPort.elsewhereDays`, from the server (`pay-transport.ts`). */
  readonly elsewhereDays?: ((month: string) => Promise<ElsewhereDays | null>) | undefined;
  /** Where the device is, asked for at "Absen"; absent on a device with no location (a PC). */
  readonly location?: RepairRuntime['location'];
  /** `RepairRuntime.statusSite`; absent, no status links (tests). */
  readonly statusSite?: string | null;
  /** The runtime acts in another store its person is visiting: its people are that store's. */
  readonly visiting?: boolean | undefined;
  /** `RepairRuntime.scanCode`; absent, the IMEI field offers no scan. */
  readonly scanCode?: RepairRuntime['scanCode'];
}

/** Every repair table, the op log for each ticket's sync status, the phone catalog (a
 * download that lands while the device step is open updates its suggestions), the money
 * ledger, whose payments the board and handover show, pay (kasbon and payouts move money too),
 * sales (price categories), and the approval requests on servisan. */
const LIVE_TABLES = [
  ...Object.values(REPAIR_TABLE),
  ...Object.values(MONEY_TABLE),
  ...Object.values(PAY_TABLE),
  ...Object.values(SALES_TABLE),
  // Whose a supplier or Gudang payment is, which Kas names.
  PURCHASING_TABLE.payments,
  PURCHASING_TABLE.refunds,
  PURCHASING_TABLE.gudangPayments,
  PURCHASING_TABLE.suppliers,
  APPROVALS_TABLE,
  // Perlu dicek's flagged cash, acknowledged or pulled in from another device.
  CONFLICTS_TABLE,
  OP_SYNC_STATUS_TABLE,
  PHONE_MODELS_TABLE,
  PAID_ELSEWHERE_TABLE,
  VISITED_PEOPLE_TABLE,
];

/**
 * Each ticket's op statuses, with the viewer's refused charges and payments on it: those are money
 * entries, but the servisan is where the person needs to see that one did not go through.
 */
export async function readTicketSyncStatuses(
  db: Kysely<ClientDatabase>,
  ids: readonly string[],
  viewerId: string,
): Promise<Readonly<Record<string, readonly OperationSyncStatus[]>>> {
  const [own, money] = await Promise.all([
    readEntitySyncStatuses(db, REPAIR_TICKET_ENTITY, ids, viewerId),
    readLinkedRefusals(db, MONEY_ENTRY_ENTITY, viewerId, repairDocumentOf),
  ]);
  const wanted = new Set(ids);
  const out: Record<string, readonly OperationSyncStatus[]> = { ...own };
  for (const [ticketId, count] of money) {
    if (!wanted.has(ticketId)) continue;
    out[ticketId] = [
      ...(out[ticketId] ?? []),
      ...Array<OperationSyncStatus>(count).fill('rejected'),
    ];
  }
  return out;
}

/** The servisan a money entry's payload is for, if it is for one. */
function repairDocumentOf(payload: unknown): string | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const document = (payload as { readonly document?: unknown }).document;
  if (typeof document !== 'object' || document === null) return null;
  const { kind, id } = document as { readonly kind?: unknown; readonly id?: unknown };
  return kind === REPAIR_DOCUMENT_KIND && typeof id === 'string' ? id : null;
}

/** Pay as this user, with the store's staff: whoever is paid here holds `pay.own`. */
function payPort(deps: RepairRuntimeDeps) {
  const port = bindModulePort(payModule, deps.runtime, deps.identity);
  const visited = async (status: 'active' | 'deactivated') =>
    (await readVisitedPeople(deps.db))
      .filter((person) => person.status === status)
      .map(({ id, name, away, excused }) => ({ id, name, away, excused }));
  const placed = async (people: readonly { readonly id: string; readonly name: string }[]) => {
    const whereabouts = await readStaffWhereabouts(deps.db);
    return people.map(({ id, name }) => ({ id, name, ...whereabouts.get(id) }));
  };
  return {
    ...port,
    staff: async () =>
      (deps.visiting === true
        ? await visited('active')
        : await placed(await listSwitcherUsers(deps.db))
      ).filter((user) => port.colleagueHasPermission(user.id, PAY_PERMISSION.own)),
    // Who left still gets their last pay: Gaji keeps those its own records say worked here.
    formerStaff: async () =>
      deps.visiting === true ? visited('deactivated') : placed(await listDeactivatedUsers(deps.db)),
    ...(deps.ownPay === undefined ? {} : { own: deps.ownPay }),
    elsewhereDays: deps.elsewhereDays,
  };
}

async function onlyDevice(
  db: Kysely<ClientDatabase>,
  { storeId, deviceId }: Pick<CommandIdentity, 'storeId' | 'deviceId'>,
): Promise<boolean> {
  const devices = [...(await readDeviceRegistry(db)).values()];
  return !devices.some(
    (device) =>
      device.kind === 'member' &&
      device.status === 'active' &&
      device.storeId === storeId &&
      device.id !== deviceId,
  );
}

/** The read with this store told apart; unread, whether this device is the store's only one. */
export function othersOf(
  read: StatementServerRead | undefined,
  db: Kysely<ClientDatabase>,
  { storeId, deviceId }: Pick<CommandIdentity, 'storeId' | 'deviceId'>,
): StatementElsewhere | undefined {
  if (read === undefined) return undefined;
  return async (ask) => {
    const outcome = await read(ask);
    if (outcome.kind === 'listed') {
      const { stores, ledger } = outcome.res;
      return {
        kind: 'listed',
        own: stores.find(({ id }) => id === storeId) ?? null,
        others: stores.filter(({ id }) => id !== storeId),
        ledger,
      };
    }
    return { kind: outcome.kind, alone: await onlyDevice(db, { storeId, deviceId }) };
  };
}

/** Without internet, only a store with another device may be missing its sales. */
export function lateDevicesHere(
  read: LateDevicesRead | undefined,
  db: Kysely<ClientDatabase>,
  here: Pick<CommandIdentity, 'storeId' | 'deviceId'>,
): LateDevicesRead | undefined {
  if (read === undefined) return undefined;
  return async () => {
    const late = await read();
    return late.kind === 'offline' && (await onlyDevice(db, here))
      ? { kind: 'listed', names: [] }
      : late;
  };
}

export function createRepairRuntime(deps: RepairRuntimeDeps): RepairRuntime {
  const port = bindModulePort(repairModule, deps.runtime, deps.identity);
  const peopleWho = async (may: (userId: string) => boolean) =>
    (deps.visiting === true
      ? (await readVisitedPeople(deps.db)).filter((person) => person.status === 'active')
      : await listSwitcherUsers(deps.db)
    )
      .filter((user) => may(user.id))
      .map(({ id, name }) => ({ id, name }));
  const technicians = () =>
    peopleWho((userId) => port.colleagueHasPermission(userId, REPAIR_PERMISSION.work));
  return {
    ...port,
    // Nobody's servisan are also those of someone who no longer repairs there.
    query: async (name, input) => port.query(name, await withStaffHere(input, technicians)),
    visiting: deps.visiting,
    money: {
      ...bindModulePort(moneyModule, deps.runtime, deps.identity),
      stores: () => readStores(deps.db),
      booksOpenFrom: () => readBooksOpenFrom(deps.db),
      roles: async () =>
        (await readStaffDirectory(deps.db)).roles
          .filter((role) => !role.ownerRole)
          .map((role) => ({ id: role.id, name: roleName(role) })),
      drawerChoice: createDrawerChoice(drawerChoiceStorage(deps.db)),
      ...(deps.readReceipt === undefined ? {} : { readReceipt: deps.readReceipt }),
      checkSpend: deps.checkSpend,
      statementElsewhere: othersOf(deps.statementElsewhere, deps.db, deps.identity),
      lateDevices: lateDevicesHere(deps.lateDevices, deps.db, deps.identity),
    },
    approvals: bindModulePort(approvalsModule, deps.runtime, deps.identity),
    pay: payPort(deps),
    sales: {
      ...bindModulePort(salesModule, deps.runtime, deps.identity),
      ...(deps.readOrder === undefined ? {} : { readOrder: deps.readOrder }),
      orderStatuses: (ids) =>
        readEntitySyncStatuses(deps.db, SALES_COUNTER_ORDER_ENTITY, ids, deps.identity.userId),
      salespeople: () =>
        peopleWho(
          (userId) =>
            port.colleagueHasPermission(userId, SALES_PERMISSION.prepare) &&
            !port.colleagueHasPermission(userId, SALES_PERMISSION.sell),
        ),
    },
    conflicts: bindModulePort(platformModule, deps.runtime, deps.identity),
    searchWords: {
      ...bindModulePort(searchWordsOperations, deps.runtime, deps.identity),
      subscribe: (listener) => deps.invalidation.subscribeTables([SEARCH_WORDS_TABLE], listener),
    },
    // Every repair table, not one: a ticket row joins its customer, lines and photos, and a pulled
    // change to any of them must re-render the open screen (04 §7). The op log too, since each
    // screen shows its tickets' sync status.
    subscribe: (listener) => deps.invalidation.subscribeTables(LIVE_TABLES, listener),
    refused: (opId) =>
      readRefill(
        deps.db,
        deps.identity.userId,
        opId,
        (ticketId) =>
          port.query('getTicket', { ticketId }).then(
            ({ rows }) => rows[0] ?? null,
            () => null,
          ),
        Date.now(),
      ),
    ticketSyncStatuses: (ids) => readTicketSyncStatuses(deps.db, ids, deps.identity.userId),
    technicians,
    ...deps.media,
    ...(deps.location === undefined ? {} : { location: deps.location }),
    statusSite: deps.statusSite ?? null,
    ...(deps.readPriceList === undefined ? {} : { readPriceList: deps.readPriceList }),
    ...(deps.automaticStatus === undefined ? {} : { automaticStatus: deps.automaticStatus }),
    ...(deps.customerReplies === undefined ? {} : { customerReplies: deps.customerReplies }),
    ...(deps.whatsAppNumber === undefined ? {} : { whatsAppNumber: deps.whatsAppNumber }),
    ...(deps.checkHandoverPhoto === undefined
      ? {}
      : { checkHandoverPhoto: deps.checkHandoverPhoto }),
    scanCode: deps.scanCode,
    diagnostics: consoleDiagnostics,
    ...(deps.printing === undefined ? {} : { printing: deps.printing }),
    ...(deps.inventory === undefined ? {} : { inventory: deps.inventory }),
    ...(deps.purchasing === undefined ? {} : { purchasing: deps.purchasing }),
  };
}
