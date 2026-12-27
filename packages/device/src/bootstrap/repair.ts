/**
 * The production construction site for the repair screens, the twin of `notes.ts`: it resolves the
 * shared runtime pieces for the signed-in user and hands them to `createRepairRuntime`.
 *
 * Node-safe like `notes.ts`: the camera, signature pad and thumbnail loader are injected because
 * they bind native modules.
 */
import { askingDecision, type CommandIdentity, type DecisionAbout } from '@bolusi/core';
import type { ClientDatabase } from '@bolusi/db-client';
import {
  MONEY_ENTRY_ENTITY,
  type QrisPort,
  type ReceiptReader,
  type SpendCheck,
  type LateDevicesRead,
  type StatementServerRead,
} from '@bolusi/modules/money';
import { DEPOSIT_DOCUMENT_KIND } from '@bolusi/modules/money';
import {
  refusedDepositSubject,
  refusedSaleSubject,
  SALES_DOCUMENT_KIND,
  SALES_OP,
  SALES_SALE_ENTITY,
  type OrderReader,
} from '@bolusi/modules/sales';
import type { ElsewhereDays, OwnPayResult } from '@bolusi/modules/pay';
import {
  type CustomerRepliesReader,
  REPAIR_CUSTOMER_ENTITY,
  REPAIR_DOCUMENT_KIND,
  REPAIR_OP,
  REPAIR_PERMISSION,
  REPAIR_TICKET_ENTITY,
  catalogModelSearch,
  tn,
  type PriceListReadOutcome,
  type WhatsAppNumberPort,
  opensAhead,
} from '@bolusi/modules/repair';
import type { NotaReadOutcome } from '@bolusi/modules/purchasing';
import type { CountSheetReadOutcome } from '@bolusi/modules/inventory';
import type { RepairRuntime } from '@bolusi/modules/repair/screens';
import type { CapturedMedia } from '@bolusi/modules/screen-kit';
import { sql, type Kysely } from 'kysely';

import type { MediaClient } from '../media/client.js';
import type { GalleryPort, PickedImage } from '../media/import.js';
import { createPhotoSharer, type SharePlatform } from '../media/share.js';
import { createInventoryRuntime } from '../models/inventory/runtime-adapter.js';
import type { InventoryRuntime } from '@bolusi/modules/inventory/screens';
import type { PurchasingRuntime } from '@bolusi/modules/purchasing/screens';
import { createPurchasingRuntime } from '../models/purchasing/runtime-adapter.js';
import { createRepairRuntime, type RepairMediaSeams } from '../models/repair/runtime-adapter.js';

import type { Bootstrapped } from './bootstrap.js';
import { notesMediaSeamsFor } from './notes.js';
import { createRepairPrinting, type PrintPlatform } from './repair-printing.js';
import { payloadOf, STOCK_REJECTED_SUBJECTS } from './refused-stock-subjects.js';
import type { AppRuntime, VisitedStore } from './runtime.js';
import type { RejectedSubject, RejectedSubjectReaders } from './sync-status-reads.js';

export type { RepairMediaSeams };

/**
 * The media seams for repair: the capture and signature hosts and the model photo loader as given,
 * and the same thumbnail decision notes makes (a device with no media client shows every photo as not yet available).
 * Sharing is offered only with a media client and a share platform: without either there is no
 * verified file to hand over.
 */
export function repairMediaSeamsFor(
  media: MediaClient | null,
  capture: Pick<
    RepairMediaSeams,
    'capturePhoto' | 'captureSignature' | 'loadModelPhoto' | 'recordVideo' | 'playVideo'
  >,
  share?: SharePlatform,
  pick?: Pick<RepairMediaSeams, 'pickPhoto' | 'pickPhotos'>,
  /** "Unduh Excel": a file to the share sheet; absent ⇒ no list offers a download. */
  saveFile?: RepairMediaSeams['saveFile'],
): RepairMediaSeams {
  const loadThumbnail = notesMediaSeamsFor(media).loadThumbnail;
  return {
    ...capture,
    loadThumbnail,
    videoKept: (ref) => (media === null ? Promise.resolve(false) : media.hasLocal(ref.mediaId)),
    ...pick,
    ...(saveFile === undefined ? {} : { saveFile }),
    ...(media === null || share === undefined
      ? {}
      : { sharePhoto: createPhotoSharer(loadThumbnail, share) }),
  };
}

/**
 * Pick a picture from the gallery (a photo, the store logo), or several photos at once, into the media pipeline, signed by the session
 * user. Absent without a media client or a gallery, and the settings screen offers no picker.
 */
export function galleryPickerFor(
  media: MediaClient | null,
  identity: CommandIdentity,
  gallery: GalleryPort | undefined,
): Pick<RepairMediaSeams, 'pickPhoto' | 'pickPhotos'> {
  if (media === null || gallery === undefined) return {};
  const keep = async (picked: PickedImage): Promise<CapturedMedia> => {
    const outcome = await media.importImage(identity, picked);
    if (outcome.kind === 'refused_low_storage') throw new Error('storage is nearly full');
    return { mediaRef: outcome.ref };
  };
  return {
    pickPhoto: async (request) => {
      const picked = await gallery.pick(request?.logo === true ? 'logo' : 'photo');
      return picked === null ? null : keep(picked);
    },
    pickPhotos: async (most) =>
      (await gallery.pickSeveral(most)).map((ready) => async () => keep(await ready())),
  };
}

export function createSessionRepairRuntime(deps: {
  readonly app: Bootstrapped;
  readonly runtime: AppRuntime;
  readonly identity: CommandIdentity;
  readonly media: RepairMediaSeams;
  /** Absent ⇒ this build cannot print and the screens show no print action. */
  readonly print?: PrintPlatform | undefined;
  /** The camera's code scanner for the items screens and the IMEI field; absent ⇒ no scan. */
  readonly scanCode?: RepairRuntime['scanCode'];
  /** QRIS through Xendit for a user (`qris-transport.ts`); absent ⇒ QRIS is only taken by hand. */
  readonly qris?: ((userId: string) => QrisPort) | undefined;
  /** "Gaji saya" from the server for a user (`pay-transport.ts`); absent ⇒ it is not offered. */
  readonly ownPay?: ((userId: string) => (at: number) => Promise<OwnPayResult>) | undefined;
  /** What other stores' Absensi has of a store's people (`pay-transport.ts`); absent ⇒ not asked. */
  readonly elsewhereDays?:
    | ((userId: string, storeId: string) => (month: string) => Promise<ElsewhereDays | null>)
    | undefined;
  /** The server's nota reader for a user (`ai-transport.ts`); absent ⇒ receiving reads no nota. */
  readonly readNota?:
    ((userId: string) => (mediaId: string) => Promise<NotaReadOutcome>) | undefined;
  /** What keeps coming back faulty, for a user (`ai-transport.ts`); absent ⇒ orders say nothing. */
  readonly oftenFaulty?:
    ((userId: string) => NonNullable<PurchasingRuntime['oftenFaulty']>) | undefined;
  /** The server's count-sheet reader for a user (`ai-transport.ts`); absent ⇒ no sheet is read. */
  readonly readCountSheet?:
    ((userId: string) => (mediaId: string) => Promise<CountSheetReadOutcome>) | undefined;
  /** Other stores' stock read live for a user (`ai-transport.ts`); absent ⇒ none is shown. */
  readonly stockElsewhere?:
    ((userId: string) => NonNullable<InventoryRuntime['stockElsewhere']>) | undefined;
  /** What stores recorded into an account, for a user (`ai-transport.ts`); absent ⇒ not read. */
  readonly lateDevices?: ((userId: string) => LateDevicesRead) | undefined;
  readonly statementElsewhere?: ((userId: string) => StatementServerRead) | undefined;
  /** The server's price-list reader for a user (`ai-transport.ts`); absent ⇒ none is read. */
  readonly readPriceList?:
    ((userId: string) => (mediaId: string) => Promise<PriceListReadOutcome>) | undefined;
  /** A store's WhatsApp number and month for a user (`whatsapp-transport.ts`); absent ⇒ unknown. */
  readonly automaticStatus?:
    | ((userId: string, storeId: string) => NonNullable<RepairRuntime['automaticStatus']>)
    | undefined;
  /** What customers wrote back, read for a user (`whatsapp-transport.ts`); absent ⇒ none is shown. */
  readonly customerReplies?: ((userId: string) => CustomerRepliesReader) | undefined;
  /** Linking a store's WhatsApp number for a user (`whatsapp-transport.ts`); absent ⇒ not offered. */
  readonly whatsAppNumber?: ((userId: string, storeId: string) => WhatsAppNumberPort) | undefined;
  /** The server's handover photo check for a user (`ai-transport.ts`); absent ⇒ none is asked. */
  readonly checkHandoverPhoto?:
    ((userId: string) => NonNullable<RepairRuntime['checkHandoverPhoto']>) | undefined;
  /** What spending would do to the forecast, for a user (`ai-transport.ts`); absent ⇒ not said. */
  readonly checkSpend?: ((userId: string) => SpendCheck) | undefined;
  /** The server's receipt reader for a user (`ai-transport.ts`); absent ⇒ no receipt is read. */
  readonly readReceipt?: ((userId: string) => ReceiptReader) | undefined;
  /** The server's order reader for a user (`ai-transport.ts`); absent ⇒ no order is read. */
  readonly readOrder?: ((userId: string) => OrderReader) | undefined;
  /** The server this device syncs with, which serves customers' status pages. */
  readonly statusSite?: string | null;
  /** Where the device is, asked for at "Absen"; absent ⇒ clocks carry no place (a PC). */
  readonly location?: RepairRuntime['location'];
  /** The system file picker for an Excel workbook (the Olsera import); absent ⇒ PC file input. */
  readonly pickSpreadsheet?: InventoryRuntime['pickSpreadsheet'];
  /** Where barcode labels print; absent where this build prints none. */
  readonly labelPrinter?: InventoryRuntime['labelPrinter'];
  /**
   * Another store the signed-in person is visiting (person-access.ts `visit`): the screens read
   * that store and make its decisions, through a runtime acting there. Nothing that belongs to the
   * device itself (its printer) is offered.
   */
  readonly visit?: VisitedStore;
}): RepairRuntime {
  const { app } = deps;
  const { visit } = deps;
  const home = {
    tenantId: deps.identity.tenantId,
    storeId: deps.identity.storeId,
    deviceId: deps.identity.deviceId,
  };
  const identity: CommandIdentity =
    visit === undefined ? deps.identity : { ...deps.identity, storeId: visit.id };
  const printing =
    deps.print === undefined || visit !== undefined
      ? undefined
      : createRepairPrinting({
          db: app.db.db,
          loadThumbnail: deps.media.loadThumbnail,
          platform: deps.print,
        });
  const runtime =
    visit === undefined
      ? deps.runtime.moduleRuntimeFor(home)
      : deps.runtime.visitRuntimeFor(home, visit);
  const qrisPort = deps.qris?.(identity.userId);
  const whatsAppNumber =
    identity.storeId === null
      ? undefined
      : deps.whatsAppNumber?.(identity.userId, identity.storeId);
  const askDecision = (about: DecisionAbout | null): Promise<boolean> => {
    const ask = runtime.askDecision?.() ?? null;
    return ask === null ? Promise.resolve(false) : ask(identity.userId, about);
  };
  // The parts a servisan draws on, and the parts list the shell opens from the account menu. Its
  // "fits" picker searches repair's phone catalog, bound once the repair runtime exists.
  let repair: RepairRuntime | null = null;
  const inventory = createInventoryRuntime({
    runtime,
    db: app.db.db,
    invalidation: app.invalidation,
    identity,
    searchModels: (text, limit) => catalogModelSearch(repair!)(text, limit),
    scanCode: deps.scanCode,
    capturePhoto: deps.media.capturePhoto,
    readCountSheet: deps.readCountSheet?.(identity.userId),
    stockElsewhere: deps.stockElsewhere?.(identity.userId),
    loadPhoto: deps.media.loadThumbnail,
    pickSpreadsheet: deps.pickSpreadsheet,
    // Like slips, labels print where the device is, not in a store opened from afar.
    labelPrinter: visit === undefined ? deps.labelPrinter : undefined,
  });
  // Only whoever may read the forecast is told what spending does to it.
  const checkSpend = opensAhead({
    hasPermission: (permission) =>
      runtime.commands.enforcementPoint.hasPermission(identity, permission),
  })
    ? deps.checkSpend?.(identity.userId)
    : undefined;
  // Orders to suppliers ("Belanja"), signed with the name the slips print.
  const purchasing = createPurchasingRuntime({
    runtime,
    db: app.db.db,
    invalidation: app.invalidation,
    identity,
    // The slips' business name needs repair's read; a buyer without it signs with the store's.
    storeName: async () =>
      (runtime.commands.enforcementPoint.hasPermission(identity, REPAIR_PERMISSION.read)
        ? (await repair!.query('printSettings', {})).rows[0]?.name
        : null) ??
      (await printing?.storeName()) ??
      null,
    capturePhoto: deps.media.capturePhoto,
    readNota: deps.readNota?.(identity.userId),
    oftenFaulty: deps.oftenFaulty?.(identity.userId),
    checkSpend,
    loadPhoto: deps.media.loadThumbnail,
  });
  repair = createRepairRuntime({
    runtime,
    db: app.db.db,
    invalidation: app.invalidation,
    identity,
    media: deps.media,
    printing,
    inventory,
    purchasing,
    // Connecting an account is an owner's decision: from a shared device the server asks for the
    // approval PIN, which the prompt this runtime's commands use asks for.
    qris: qrisPort === undefined ? undefined : askingDecision(qrisPort, askDecision),
    readReceipt: deps.readReceipt?.(identity.userId),
    lateDevices: deps.lateDevices?.(identity.userId),
    statementElsewhere: deps.statementElsewhere?.(identity.userId),
    checkSpend,
    readPriceList: deps.readPriceList?.(identity.userId),
    automaticStatus:
      identity.storeId === null
        ? undefined
        : deps.automaticStatus?.(identity.userId, identity.storeId),
    customerReplies: deps.customerReplies?.(identity.userId),
    // The main owner's decision, like connecting an account.
    whatsAppNumber:
      whatsAppNumber === undefined ? undefined : askingDecision(whatsAppNumber, askDecision),
    checkHandoverPhoto: deps.checkHandoverPhoto?.(identity.userId),
    readOrder: deps.readOrder?.(identity.userId),
    ownPay: deps.ownPay?.(identity.userId),
    elsewhereDays:
      identity.storeId === null
        ? undefined
        : deps.elsewhereDays?.(identity.userId, identity.storeId),
    statusSite: deps.statusSite ?? null,
    visiting: visit !== undefined,
    scanCode: deps.scanCode,
    // A visit acts on another store from afar: nobody clocks in there from here.
    ...(deps.location === undefined || visit !== undefined ? {} : { location: deps.location }),
  });
  return repair;
}

/**
 * Names what a refused change was about, for the sync problems list: "Servisan K7Q-0042".
 * A refused intake leaves no servisan, so its own signed op names it, with its customer; what was
 * saved with that intake is redone with it, so it is listed under it.
 */
export const REPAIR_REJECTED_SUBJECTS: RejectedSubjectReaders = {
  ...STOCK_REJECTED_SUBJECTS,
  [REPAIR_CUSTOMER_ENTITY]: async (db: Kysely<ClientDatabase>, ids: readonly string[]) => {
    const names = await customerNames(db, ids);
    const intakes = await refusedIntakes(db);
    return new Map(
      [...names].map(([id, name]) => {
        const intake = intakes.find((one) => one.customerId === id);
        return [id, intake === undefined ? name : { text: name, under: intake.opId }];
      }),
    );
  },
  [REPAIR_TICKET_ENTITY]: async (db: Kysely<ClientDatabase>, ids: readonly string[]) => {
    const rows = await db
      .selectFrom('repairTickets')
      .select(['id', 'ticketNumber'])
      .where('id', 'in', ids)
      .execute();
    const subjects = new Map<string, string | RejectedSubject>();
    for (const row of rows) {
      // A PK is never null in practice; the generated type says it can be.
      if (row.id !== null) {
        subjects.set(row.id, tn('repair.ticket.numbered', { number: row.ticketNumber }));
      }
    }
    if (subjects.size === ids.length) return subjects;
    const intakes = (await refusedIntakes(db)).filter((intake) => ids.includes(intake.ticketId));
    const names = await customerNames(
      db,
      intakes.map((intake) => intake.customerId),
    );
    for (const { ticketId, opId, ticketNumber, customerId } of intakes) {
      const name = names.get(customerId);
      const text =
        name === undefined
          ? tn('repair.ticket.numbered', { number: ticketNumber })
          : tn('repair.ticket.numberedNamed', { number: ticketNumber, name });
      subjects.set(ticketId, { text, under: opId });
    }
    return subjects;
  },
  // A refused charge or payment on a servisan: the entry is gone, but its op names the servisan.
  [MONEY_ENTRY_ENTITY]: async (db: Kysely<ClientDatabase>, ids: readonly string[]) => {
    const rows = await db
      .selectFrom('operations')
      .select(['entityId', 'signedCoreJcs', 'timestampMs'])
      .where('entityType', '=', MONEY_ENTRY_ENTITY)
      .where('entityId', 'in', ids)
      .execute();
    const intakes = await refusedIntakes(db);
    const subjects = new Map<string, string | RejectedSubject>();
    const onSale = new Map<string, string>();
    const onDeposit = new Map<string, string>();
    for (const row of rows) {
      const document = documentOf(row.signedCoreJcs);
      if (document?.kind === REPAIR_DOCUMENT_KIND && document.label !== null) {
        const text = tn('repair.ticket.numbered', { number: document.label });
        // The down payment saved with an intake is redone with it; money taken later is its own.
        const intake = intakes.find(
          (one) => one.ticketId === document.id && one.at === row.timestampMs,
        );
        subjects.set(row.entityId, intake === undefined ? text : { text, under: intake.opId });
      } else if (document?.kind === SALES_DOCUMENT_KIND) {
        onSale.set(row.entityId, document.id);
      } else if (document?.kind === DEPOSIT_DOCUMENT_KIND) {
        onDeposit.set(row.entityId, document.id);
      }
    }
    // A sale's money names the sale; a deposit's, whose deposit it is.
    const sales = await saleSubjects(db, [...new Set(onSale.values())]);
    for (const [entryId, saleId] of onSale) {
      const subject = sales.get(saleId);
      if (subject !== undefined) subjects.set(entryId, subject);
    }
    const names = await customerNames(db, [...new Set(onDeposit.values())]);
    for (const [entryId, customerId] of onDeposit) {
      subjects.set(entryId, refusedDepositSubject(names.get(customerId) ?? null));
    }
    return subjects;
  },
  // A refused sale leaves no row: its own signed op names its number, customer and total.
  [SALES_SALE_ENTITY]: (db: Kysely<ClientDatabase>, ids: readonly string[]) =>
    saleSubjects(db, ids),
};

/** The intakes of this device the server refused, as their signed ops tell them. */
async function refusedIntakes(db: Kysely<ClientDatabase>): Promise<
  readonly {
    readonly opId: string;
    readonly ticketId: string;
    readonly at: number;
    readonly ticketNumber: string;
    readonly customerId: string;
  }[]
> {
  const rows = await db
    .selectFrom('operations')
    .select(['id', 'entityId', 'timestampMs', 'signedCoreJcs'])
    // Written out, not bound: only so does SQLite use the index of refused ops alone.
    .where('syncStatus', '=', sql.lit('rejected'))
    .where('type', '=', REPAIR_OP.ticketOpened)
    .execute();
  return rows.flatMap((row) => {
    const { ticketNumber, customerId } = payloadOf(row.signedCoreJcs) ?? {};
    if (row.id === null || typeof ticketNumber !== 'string' || typeof customerId !== 'string') {
      return [];
    }
    const { id: opId, entityId: ticketId, timestampMs: at } = row;
    return [{ opId, ticketId, at, ticketNumber, customerId }];
  });
}

/** Each sale's subject, from its `sale_recorded` op, by sale id. */
async function saleSubjects(
  db: Kysely<ClientDatabase>,
  saleIds: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  if (saleIds.length === 0) return new Map();
  const rows = await db
    .selectFrom('operations')
    .select(['entityId', 'signedCoreJcs'])
    .where('entityType', '=', SALES_SALE_ENTITY)
    .where('type', '=', SALES_OP.saleRecorded)
    .where('entityId', 'in', saleIds)
    .execute();
  const recorded: {
    saleId: string;
    saleNumber: string;
    total: number;
    customerId: string | null;
  }[] = [];
  for (const row of rows) {
    const payload = payloadOf(row.signedCoreJcs);
    if (typeof payload?.['saleNumber'] !== 'string' || typeof payload['total'] !== 'number') {
      continue;
    }
    recorded.push({
      saleId: row.entityId,
      saleNumber: payload['saleNumber'],
      total: payload['total'],
      customerId: typeof payload['customerId'] === 'string' ? payload['customerId'] : null,
    });
  }
  const names = await customerNames(
    db,
    recorded.flatMap((sale) => (sale.customerId === null ? [] : [sale.customerId])),
  );
  return new Map(
    recorded.map((sale) => [
      sale.saleId,
      refusedSaleSubject({
        saleNumber: sale.saleNumber,
        total: sale.total,
        customerName: sale.customerId === null ? null : (names.get(sale.customerId) ?? null),
      }),
    ]),
  );
}

/** Customers' names; one whose record the server refused is named by its own signed op. */
async function customerNames(
  db: Kysely<ClientDatabase>,
  ids: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .selectFrom('repairCustomers')
    .select(['id', 'name'])
    .where('id', 'in', ids)
    .execute();
  const names = new Map(
    rows.flatMap((row) => (row.id === null ? [] : [[row.id, row.name] as const])),
  );
  const gone = ids.filter((id) => !names.has(id));
  if (gone.length === 0) return names;
  const registered = await db
    .selectFrom('operations')
    .select(['entityId', 'signedCoreJcs'])
    .where('entityId', 'in', gone)
    .where('type', '=', REPAIR_OP.customerRegistered)
    .execute();
  for (const row of registered) {
    const name = payloadOf(row.signedCoreJcs)?.['name'];
    if (typeof name === 'string') names.set(row.entityId, name);
  }
  return names;
}

/** The document a money entry's signed op is for, if it names one. */
function documentOf(
  signedCoreJcs: string,
): { readonly kind: string; readonly id: string; readonly label: string | null } | null {
  const document = payloadOf(signedCoreJcs)?.['document'] as
    { readonly kind?: unknown; readonly id?: unknown; readonly label?: unknown } | null | undefined;
  if (typeof document?.kind !== 'string' || typeof document.id !== 'string') return null;
  return {
    kind: document.kind,
    id: document.id,
    label: typeof document.label === 'string' ? document.label : null,
  };
}
