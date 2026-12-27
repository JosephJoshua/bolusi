// Transfers for the browser preview, inside the inventory demo: a few sent from this store and one
// on its way here, kept in memory. Where each part is comes from the same `lineState`, stage and
// actions the real fold uses, so the screens read and offer what they would on a device.
import type { ReorderSupply } from '../reorder-supplies.js';
import { storeDayBounds } from '@bolusi/schemas';
import { DomainError } from '@bolusi/core';

import type { MediaRef } from '@bolusi/schemas';

import type { MovementKind, SettlementOutcome, StockPlace } from '../constants.js';
import { INVENTORY_REFUSALS } from '../refusals.js';
import type { MovementRow } from '../queries.js';
import type { FlaggedTransferRecord } from './flags.js';
import type { TransferDetailRow, TransferRow } from './queries.js';
import {
  REQUEST_CLOSED_DAYS,
  type RequestClosing,
  type StockRequestDetailRow,
  type StockRequestRow,
} from './requests.js';
import type { BrokenPayer } from './damage.js';
import {
  damageByOwner,
  excessLines,
  lineState,
  reportProgress,
  stillToCome,
  transferActions,
  transferStage,
  cameIn,
  unanswered,
} from './state.js';

/** This demo store and the business's other ones. */
export const DEMO_STORE_ID = 'store-sorong';
export const DEMO_OTHER_STORES = [
  { id: 'store-manokwari', name: 'Toko Manokwari' },
  { id: 'store-jayapura', name: 'Toko Jayapura' },
  { id: 'store-gudang', name: 'Gudang Sorong', kind: 'warehouse' },
] as const;

const OTHER_STORE_STAFF = { userId: 'u-yohanes', name: 'Yohanes Mandacan' };

interface Who {
  readonly userId: string;
  readonly name: string;
}

interface DemoLine {
  readonly itemId: string;
  readonly name: string;
  readonly qty: number;
  sent: number;
}

interface DemoTransfer {
  readonly id: string;
  readonly number: string;
  readonly from: string;
  readonly to: string;
  /** Rusak for broken parts sent back to a Gudang. */
  readonly place: StockPlace;
  readonly note: string | null;
  readonly sentAt: number;
  readonly sentBy: Who;
  cancelled: { at: number; by: Who; reason: string | null } | null;
  /** How it travels, as its sender noted it. */
  tracking?: {
    carrier: string | null;
    resi: string | null;
    boxes: number | null;
    expectedOn: number | null;
  };
  readonly lines: DemoLine[];
  readonly arrivals: {
    id: string;
    at: number;
    by: Who;
    note: string | null;
    lines: { itemId: string; qty: number }[];
    /** What a decision on broken pieces charged to the receiver. */
    settlementId?: string;
    voided?: { at: number; by: Who; reason: string | null };
  }[];
  readonly damages: {
    id: string;
    at: number;
    by: Who;
    note: string | null;
    photo: MediaRef | null;
    lines: { itemId: string; qty: number }[];
    withdrawn?: { at: number; by: Who };
  }[];
  readonly settlements: {
    id: string;
    at: number;
    by: Who;
    reason: string | null;
    lines: { itemId: string; outcome: SettlementOutcome; qty: number }[];
  }[];
}

export interface DemoTransfersOptions {
  readonly now: number;
  /** When a step made now happens, by the made-up store's own clock. */
  readonly clock: () => number;
  readonly actor: () => Who;
  /** Checks the actor holds a permission, throwing as the real runtime does. */
  readonly require: (permission: string) => Who;
  readonly permissions: {
    readonly transfer: string;
    readonly receive: string;
    readonly settle: string;
    readonly voidReceipt: string;
  };
  /** What this store has of a part now, so a void never leaves stock below zero. */
  readonly onHand: (itemId: string) => number;
  /** What it has of the part in Rusak. */
  readonly inRusak: (itemId: string) => number;
  /** A shelf movement, as the inventory demo records one. */
  readonly record: (
    itemId: string,
    kind: MovementKind,
    qty: number,
    extra: Partial<MovementRow> & { at?: number },
  ) => string;
  readonly item: (itemId: string) => {
    readonly id: string;
    readonly name: string;
    readonly archived: boolean;
  };
  /** The item, refused when it is a Jasa, which keeps no stock. */
  readonly stocked: (itemId: string) => unknown;
  /** The seeded parts the demo transfers carry, by position on the demo shelf. */
  readonly seedItems: readonly string[];
  readonly newId: (prefix: string) => string;
}

type Input = Record<string, unknown>;

interface DemoRequest {
  readonly id: string;
  /** The store that asked, and the one asked. */
  readonly asker: string;
  readonly asked: string;
  readonly lines: readonly { itemId: string; qty: number }[];
  readonly note: string | null;
  readonly at: number;
  readonly by: Who;
  closed: {
    as: RequestClosing;
    at: number;
    by: Who;
    reason: string | null;
    transferId: string | null;
  } | null;
}

const invalid = (field: string, issue: string) =>
  new DomainError('VALIDATION_FAILED', { field, issue });

/** The demo's lost write-off and voided arrival, which Perlu dicek flags (repair demo). */
export const DEMO_LOST_SETTLEMENT_ID = '01920000-0000-7000-8000-00000000f1a1';
export const DEMO_VOIDED_ARRIVAL_ID = '01920000-0000-7000-8000-00000000f1a2';

/** The photo of the charger that came in broken. */
const DEMO_DAMAGE_PHOTO: MediaRef = {
  mediaId: '01920000-0000-7000-8000-00000000f1a3',
  sha256: 'd'.repeat(64),
  mime: 'image/jpeg',
  sizeBytes: 210_000,
  type: 'image',
  capturedAt: 0,
  location: null,
  userId: OTHER_STORE_STAFF.userId,
  deviceId: '01920000-0000-7000-8000-00000000f1a4',
};

export function demoTransfers(options: DemoTransfersOptions) {
  const { now, clock, actor, require, permissions: allow, record, item, newId } = options;
  const transfers: DemoTransfer[] = [];
  const hour = 3_600_000;
  const me = (): Who => actor();
  let counter = 0;

  const send = (
    to: string,
    lines: readonly { itemId: string; qty: number }[],
    note: string | null,
    at: number,
    by: Who,
    id = newId('tr'),
    place: StockPlace = 'stock',
  ): DemoTransfer => {
    counter += 1;
    const t: DemoTransfer = {
      id,
      number: `TR-K7Q-${String(counter).padStart(4, '0')}`,
      from: DEMO_STORE_ID,
      to,
      place,
      note,
      sentAt: at,
      sentBy: by,
      cancelled: null,
      lines: lines.map((line) => ({ ...line, name: item(line.itemId).name, sent: line.qty })),
      arrivals: [],
      damages: [],
      settlements: [],
    };
    for (const line of t.lines) {
      record(line.itemId, 'sent', -line.sent, {
        useKind: 'transfer',
        useId: t.id,
        useLabel: t.number,
        place,
        at,
      });
    }
    transfers.push(t);
    return t;
  };

  const states = (t: DemoTransfer) => {
    const total = (rows: readonly { itemId: string; qty: number }[], itemId: string) =>
      rows.filter((row) => row.itemId === itemId).reduce((sum, row) => sum + row.qty, 0);
    const settled = t.settlements.flatMap((s) => s.lines);
    const by = (outcome: SettlementOutcome, itemId: string) =>
      total(
        settled.filter((line) => line.outcome === outcome),
        itemId,
      );
    const lines = t.lines.map((line) =>
      lineState(
        { itemId: line.itemId, name: line.name, listed: line.qty, sent: line.sent },
        {
          arrived: total(
            t.arrivals.filter((a) => a.voided === undefined).flatMap((a) => a.lines),
            line.itemId,
          ),
          back: by('back', line.itemId),
          lost: by('lost', line.itemId),
          found: by('found', line.itemId),
          arrivedLate: by('arrived', line.itemId),
          damaged: by('damaged', line.itemId),
          charged: by('charged', line.itemId),
          broken:
            total(
              t.damages.filter((d) => d.withdrawn === undefined).flatMap((d) => d.lines),
              line.itemId,
            ) -
            by('damaged', line.itemId) -
            by('charged', line.itemId),
        },
        t.cancelled !== null,
      ),
    );
    const cancelled = t.cancelled !== null;
    return { lines, cancelled, stage: transferStage(cancelled, lines) };
  };

  const toRow = (t: DemoTransfer): TransferRow => {
    const { lines, stage } = states(t);
    return {
      id: t.id,
      transferNumber: t.number,
      direction: t.from === DEMO_STORE_ID ? 'out' : 'in',
      fromStoreId: t.from,
      toStoreId: t.to,
      stage,
      place: t.place,
      brokenQty: lines.reduce((sum, line) => sum + Math.max(0, line.broken), 0),
      lineCount: lines.length,
      sentQty: lines.reduce((sum, line) => sum + line.sent, 0),
      arrivedQty: lines.reduce((sum, line) => sum + cameIn(line), 0),
      missingQty: lines.reduce((sum, line) => sum + unanswered(line), 0),
      sentAt: t.sentAt,
      sentBy: t.sentBy.userId,
      sentByName: t.sentBy.name,
      expectedOn: t.tracking?.expectedOn ?? null,
    };
  };

  /** A part as the Kiriman called it when it was sent. */
  const nameOn = (t: DemoTransfer, itemId: string): string =>
    t.lines.find((line) => line.itemId === itemId)?.name ?? '';

  const detail = (t: DemoTransfer): TransferDetailRow => {
    const state = states(t);
    const nameOf = (itemId: string) => nameOn(t, itemId);
    const progress = reportProgress(
      t.damages.filter((d) => d.withdrawn === undefined),
      state.lines,
    );
    const newest = <T extends { at: number }>(rows: readonly T[]) =>
      [...rows].sort((a, b) => b.at - a.at);
    return {
      ...toRow(t),
      note: t.note,
      carrier: t.tracking?.carrier ?? null,
      resi: t.tracking?.resi ?? null,
      boxes: t.tracking?.boxes ?? null,
      cancelledAt: t.cancelled?.at ?? null,
      cancelledByName: t.cancelled?.by.name ?? null,
      cancelReason: t.cancelled?.reason ?? null,
      lines: state.lines,
      arrivals: newest(t.arrivals).map((a) => ({
        id: a.id,
        at: a.at,
        userId: a.by.userId,
        userName: a.by.name,
        note: a.note,
        settlementId: a.settlementId ?? null,
        lines: a.lines.map((line) => ({ ...line, name: nameOf(line.itemId) })),
        voidedAt: a.voided?.at ?? null,
        voidedByName: a.voided?.by.name ?? null,
        voidReason: a.voided?.reason ?? null,
      })),
      settlements: newest(t.settlements).map((s) => ({
        id: s.id,
        at: s.at,
        userId: s.by.userId,
        userName: s.by.name,
        reason: s.reason,
        lines: s.lines.map((line) => ({ ...line, name: nameOf(line.itemId) })),
      })),
      damages: newest(t.damages).map((d) => ({
        id: d.id,
        at: d.at,
        userId: d.by.userId,
        userName: d.by.name,
        note: d.note,
        photo: d.photo,
        lines: d.lines.map((line) => ({ ...line, name: nameOf(line.itemId) })),
        withdrawnAt: d.withdrawn?.at ?? null,
        withdrawnByName: d.withdrawn?.by.name ?? null,
        open: progress.get(d.id)?.open ?? false,
        waits: progress.get(d.id)?.waits ?? false,
      })),
      can: transferActions(state),
    };
  };

  const find = (transferId: unknown): DemoTransfer => {
    const t = transfers.find((one) => one.id === transferId);
    if (t === undefined) throw new DomainError('ENTITY_NOT_FOUND', { entity: 'transfer' });
    return t;
  };

  /** As the rule: each part is on the list. */
  const requireParts = (lines: readonly { itemId: string }[], fromRusak = false): void => {
    for (const { itemId } of lines) {
      if (!fromRusak && item(itemId).archived) throw INVENTORY_REFUSALS.refuse('itemArchived');
    }
  };

  // ── the seeded ones ──
  const [lcd, connector, battery, glass, charger, flex, runningLow] = options.seedItems as [
    string,
    string,
    string,
    string,
    string,
    string,
    string,
  ];
  const owner = me();
  // On its way here from Manokwari: nothing counted in yet.
  transfers.push({
    // Fixed: Latihan's "Terima kiriman" points at it (repair/lessons.ts).
    id: 'tr-incoming',
    number: 'TR-M2X-0018',
    from: DEMO_OTHER_STORES[0].id,
    to: DEMO_STORE_ID,
    place: 'stock',
    note: 'Titipan untuk servisan Pak Daniel.',
    sentAt: now - 4 * 24 * hour,
    sentBy: OTHER_STORE_STAFF,
    cancelled: null,
    // Due yesterday and still on its way: late.
    tracking: {
      carrier: 'Lion Parcel',
      resi: 'LP2612090418',
      boxes: 1,
      expectedOn: storeDayBounds(now).start - 24 * hour,
    },
    lines: [
      { itemId: lcd, name: item(lcd).name, qty: 2, sent: 2 },
      { itemId: connector, name: item(connector).name, qty: 5, sent: 5 },
    ],
    // Counted in here by mistake and voided: it waits for its parts again (Perlu dicek).
    arrivals: [
      {
        id: DEMO_VOIDED_ARRIVAL_ID,
        at: now - 30 * hour,
        by: owner,
        note: null,
        lines: [{ itemId: lcd, qty: 2 }],
        voided: { at: now - 29 * hour, by: owner, reason: 'Dicatat di Kiriman yang salah' },
      },
    ],
    damages: [],
    settlements: [],
  });
  // To Jayapura this morning: still on its way, by sea cargo within the week.
  const onItsWay = send(
    DEMO_OTHER_STORES[1].id,
    [
      { itemId: lcd, qty: 2 },
      { itemId: battery, qty: 2 },
    ],
    null,
    now - 3 * hour,
    owner,
  );
  onItsWay.tracking = {
    carrier: 'JNE Cargo',
    resi: 'JNE0098812345',
    boxes: 2,
    expectedOn: storeDayBounds(now).start + 7 * 24 * hour,
  };
  // To Jayapura: one battery has not arrived, for the owner to settle.
  const partial = send(
    DEMO_OTHER_STORES[1].id,
    [
      { itemId: battery, qty: 3 },
      { itemId: glass, qty: 4 },
    ],
    null,
    now - 26 * hour,
    owner,
  );
  partial.arrivals.push({
    id: newId('ar'),
    at: now - 20 * hour,
    by: OTHER_STORE_STAFF,
    note: 'Baterai kurang satu.',
    lines: [
      { itemId: battery, qty: 2 },
      { itemId: glass, qty: 4 },
    ],
  });
  // Due the day it went, and one battery still out: late at the sender too.
  partial.tracking = {
    carrier: 'Kapal Pelni',
    resi: null,
    boxes: 1,
    expectedOn: storeDayBounds(now - 26 * hour).start,
  };
  // To Manokwari: taken back as never arrived, then counted in there after all.
  const over = send(
    DEMO_OTHER_STORES[0].id,
    [{ itemId: flex, qty: 2 }],
    null,
    now - 72 * hour,
    owner,
  );
  over.settlements.push({
    id: newId('st'),
    at: now - 30 * hour,
    by: owner,
    reason: null,
    lines: [{ itemId: flex, outcome: 'back', qty: 2 }],
  });
  record(flex, 'received', 2, {
    useKind: 'transfer_settlement',
    useId: over.settlements[0]!.id,
    useLabel: over.number,
    transferId: over.id,
    at: now - 30 * hour,
  });
  over.arrivals.push({
    id: newId('ar'),
    at: now - 6 * hour,
    by: OTHER_STORE_STAFF,
    note: null,
    lines: [{ itemId: flex, qty: 1 }],
  });
  // To Jayapura: a glass broken on the boat, written off as lost (Perlu dicek).
  const broken = send(
    DEMO_OTHER_STORES[1].id,
    [{ itemId: glass, qty: 1 }],
    null,
    now - 50 * hour,
    owner,
  );
  broken.settlements.push({
    id: DEMO_LOST_SETTLEMENT_ID,
    at: now - 8 * hour,
    by: owner,
    reason: 'Pecah di kapal',
    lines: [{ itemId: glass, outcome: 'lost', qty: 1 }],
  });
  // To Manokwari: one of two chargers came in broken, waiting for the owner to say who pays.
  const damaged = send(
    DEMO_OTHER_STORES[0].id,
    [{ itemId: charger, qty: 2 }],
    null,
    now - 28 * hour,
    owner,
  );
  damaged.arrivals.push({
    id: newId('ar'),
    at: now - 4 * hour,
    by: OTHER_STORE_STAFF,
    note: null,
    lines: [{ itemId: charger, qty: 1 }],
  });
  damaged.damages.push({
    id: newId('dm'),
    at: now - 4 * hour,
    by: OTHER_STORE_STAFF,
    note: 'Kabelnya putus, dus penyok.',
    photo: DEMO_DAMAGE_PHOTO,
    lines: [{ itemId: charger, qty: 1 }],
  });
  // Done, and one cancelled, for the full list.
  const done = send(
    DEMO_OTHER_STORES[0].id,
    [{ itemId: charger, qty: 2 }],
    null,
    now - 96 * hour,
    owner,
  );
  done.arrivals.push({
    id: newId('ar'),
    at: now - 90 * hour,
    by: OTHER_STORE_STAFF,
    note: null,
    lines: [{ itemId: charger, qty: 2 }],
  });
  const cancelled = send(
    DEMO_OTHER_STORES[1].id,
    [{ itemId: glass, qty: 2 }],
    null,
    now - 120 * hour,
    owner,
  );
  cancelled.cancelled = { at: now - 119 * hour, by: owner, reason: null };
  record(glass, 'received', 2, {
    useKind: 'transfer_cancel',
    useId: cancelled.id,
    useLabel: cancelled.number,
    at: now - 119 * hour,
  });

  // ── Permintaan barang: one Manokwari waits on here, one this store waits on, one declined ──
  const requests: DemoRequest[] = [
    {
      id: newId('rq'),
      asker: DEMO_OTHER_STORES[0].id,
      asked: DEMO_STORE_ID,
      lines: [
        { itemId: lcd, qty: 2 },
        { itemId: battery, qty: 3 },
        { itemId: glass, qty: 10 },
      ],
      note: 'Untuk servisan minggu ini.',
      at: now - 5 * hour,
      by: OTHER_STORE_STAFF,
      closed: null,
    },
    {
      id: newId('rq'),
      asker: DEMO_STORE_ID,
      asked: DEMO_OTHER_STORES[1].id,
      // The screens running low here are asked for too: Perlu dipesan says so.
      lines: [
        { itemId: connector, qty: 5 },
        { itemId: charger, qty: 2 },
        { itemId: runningLow, qty: 2 },
      ],
      note: null,
      at: now - 28 * hour,
      by: owner,
      closed: null,
    },
    {
      id: newId('rq'),
      asker: DEMO_STORE_ID,
      asked: DEMO_OTHER_STORES[0].id,
      lines: [{ itemId: flex, qty: 3 }],
      note: null,
      at: now - 80 * hour,
      by: owner,
      closed: {
        as: 'declined',
        at: now - 76 * hour,
        by: OTHER_STORE_STAFF,
        reason: 'Stok kami juga tinggal sedikit.',
        transferId: null,
      },
    },
  ];
  /** What the Kiriman that answered a request took along of a part; null when none did. */
  const sentFor = (r: DemoRequest, itemId: string): number | null => {
    const answer = transfers.find((t) => t.id === r.closed?.transferId);
    if (answer === undefined) return null;
    return states(answer).lines.find((line) => line.itemId === itemId)?.sent ?? 0;
  };
  const requestRow = (r: DemoRequest): StockRequestRow => ({
    id: r.id,
    direction: r.asker === DEMO_STORE_ID ? 'out' : 'in',
    storeId: r.asker,
    fromStoreId: r.asked,
    lineCount: r.lines.length,
    qty: r.lines.reduce((sum, line) => sum + line.qty, 0),
    sentQty: r.lines.reduce<number | null>((sum, line) => {
      const sent = sentFor(r, line.itemId);
      return sent === null ? null : (sum ?? 0) + sent;
    }, null),
    note: r.note,
    createdAt: r.at,
    createdByName: r.by.name,
    closedAs: r.closed?.as ?? null,
    closedAt: r.closed?.at ?? null,
    closedByName: r.closed?.by.name ?? null,
    closeReason: r.closed?.reason ?? null,
    transferId: r.closed?.transferId ?? null,
  });
  const requestDetail = (r: DemoRequest): StockRequestDetailRow => ({
    ...requestRow(r),
    lines: r.lines.map((line) => ({
      ...line,
      name: item(line.itemId).name,
      onHand: options.onHand(line.itemId),
      sentQty: sentFor(r, line.itemId),
    })),
  });
  const findRequest = (requestId: unknown, direction: 'in' | 'out'): DemoRequest => {
    const r = requests.find((one) => one.id === requestId);
    if (r === undefined || requestRow(r).direction !== direction) {
      throw new DomainError('ENTITY_NOT_FOUND', { entity: 'request' });
    }
    if (r.closed !== null) {
      throw INVENTORY_REFUSALS.refuse('requestClosed', { code: 'VALIDATION_FAILED' });
    }
    return r;
  };

  const OPEN = ['sent', 'partial', 'over'];
  const queries: Record<string, (input: Input) => unknown> = {
    nextTransferNumber: () => ({
      rows: [{ transferNumber: `TR-K7Q-${String(counter + 1).padStart(4, '0')}` }],
      nextCursor: null,
    }),
    listTransfers: (input) => ({
      rows: transfers
        .map(toRow)
        .filter(
          (row) =>
            row.direction === (input['direction'] ?? row.direction) || input['direction'] === 'all',
        )
        .filter((row) => input['filter'] === 'all' || OPEN.includes(row.stage))
        .filter((row) => row.sentAt >= Number(input['sentFrom'] ?? row.sentAt))
        .filter((row) => row.sentAt < Number(input['sentBefore'] ?? row.sentAt + 1))
        .sort((a, b) => b.sentAt - a.sentAt),
      nextCursor: null,
    }),
    flaggedTransferRecords: (input) => {
      const ids = new Set(input['ids'] as string[]);
      const settled: FlaggedTransferRecord[] = transfers.flatMap((t) =>
        t.settlements
          .filter((one) => ids.has(one.id) && one.lines.some((line) => line.outcome === 'lost'))
          .map((one) => ({
            id: one.id,
            kind: 'lost' as const,
            transferId: t.id,
            transferNumber: t.number,
            lines: one.lines
              .filter((line) => line.outcome === 'lost')
              .map((line) => ({ name: nameOn(t, line.itemId), qty: line.qty })),
            reason: one.reason,
            userName: one.by.name,
            at: one.at,
            arrivedByName: null,
            arrivedAt: null,
            rusak: null,
          })),
      );
      const voided: FlaggedTransferRecord[] = transfers.flatMap((t) =>
        t.arrivals.flatMap((one) =>
          one.voided === undefined || !ids.has(one.id)
            ? []
            : [
                {
                  id: one.id,
                  kind: 'arrivalVoided' as const,
                  transferId: t.id,
                  transferNumber: t.number,
                  lines: one.lines.map((line) => ({ name: nameOn(t, line.itemId), qty: line.qty })),
                  reason: one.voided.reason,
                  userName: one.voided.by.name,
                  at: one.voided.at,
                  arrivedByName: one.by.name,
                  arrivedAt: one.at,
                  rusak: null,
                },
              ],
        ),
      );
      const back: FlaggedTransferRecord[] = transfers.flatMap((t) =>
        t.arrivals.flatMap((one) =>
          t.place !== 'rusak' || one.voided !== undefined || !ids.has(one.id)
            ? []
            : [
                {
                  id: one.id,
                  kind: 'rusakBack' as const,
                  transferId: t.id,
                  transferNumber: t.number,
                  lines: one.lines.map((line) => ({ name: nameOn(t, line.itemId), qty: line.qty })),
                  reason: one.note,
                  userName: one.by.name,
                  at: one.at,
                  arrivedByName: null,
                  arrivedAt: null,
                  rusak: null,
                },
              ],
        ),
      );
      return { rows: [...settled, ...voided, ...back], nextCursor: null };
    },
    getTransfer: (input) => {
      const t = transfers.find((one) => one.id === input['transferId']);
      return { rows: t === undefined ? [] : [detail(t)], nextCursor: null };
    },
    listStockRequests: (input) => ({
      rows: requests
        .filter(
          ({ closed }) =>
            closed === null ||
            closed.at >= Number(input['now'] ?? now) - REQUEST_CLOSED_DAYS * 24 * hour,
        )
        .sort((a, b) => b.at - a.at)
        .map(requestRow),
      nextCursor: null,
    }),
    requestedParts: () => {
      const qty = new Map<string, number>();
      for (const r of requests) {
        if (r.asker !== DEMO_STORE_ID || r.closed !== null) continue;
        for (const line of r.lines) qty.set(line.itemId, (qty.get(line.itemId) ?? 0) + line.qty);
      }
      return { rows: [...qty].map(([itemId, n]) => ({ itemId, qty: n })), nextCursor: null };
    },
    getStockRequest: (input) => {
      const r = requests.find((one) => one.id === input['requestId']);
      return { rows: r === undefined ? [] : [requestDetail(r)], nextCursor: null };
    },
  };

  const commands: Record<string, (input: Input) => unknown> = {
    sendTransfer: (input) => {
      const who = require(allow.transfer);
      const to = String(input['toStoreId'] ?? '');
      if (!DEMO_OTHER_STORES.some((store) => store.id === to))
        throw invalid('toStoreId', 'unknown');
      const lines = (input['lines'] as { itemId: string; qty: number }[]).filter((l) => l.qty > 0);
      if (lines.length === 0) throw invalid('lines', 'empty');
      requireParts(lines, input['place'] === 'rusak');
      for (const line of lines) options.stocked(line.itemId);
      const note = (input['note'] as string | null | undefined) ?? null;
      const place: StockPlace = input['place'] === 'rusak' ? 'rusak' : 'stock';
      if (place === 'rusak') {
        if (!DEMO_OTHER_STORES.some((store) => store.id === to && 'kind' in store)) {
          throw INVENTORY_REFUSALS.refuse('rusakToGudang');
        }
        if (lines.some((line) => line.qty > options.inRusak(line.itemId))) {
          throw INVENTORY_REFUSALS.refuse('moreThanInRusak', { code: 'VALIDATION_FAILED' });
        }
      }
      const requestId = input['requestId'];
      const answered = typeof requestId === 'string' ? findRequest(requestId, 'in') : null;
      if (answered !== null && answered.asker !== to) {
        throw INVENTORY_REFUSALS.refuse('requestMismatch', { code: 'VALIDATION_FAILED' });
      }
      const drafted = input['transferId'];
      const sent = send(
        to,
        lines,
        note,
        clock(),
        who,
        typeof drafted === 'string' ? drafted : undefined,
        place,
      );
      if (answered !== null) {
        answered.closed = {
          as: 'sent',
          at: sent.sentAt,
          by: who,
          reason: null,
          transferId: sent.id,
        };
      }
      return { transferId: sent.id, transferNumber: sent.number };
    },
    requestStock: (input) => {
      const who = require(allow.transfer);
      const asked = String(input['fromStoreId'] ?? '');
      if (!DEMO_OTHER_STORES.some((store) => store.id === asked))
        throw invalid('fromStoreId', 'unknown');
      const lines = (input['lines'] as { itemId: string; qty: number }[]).filter((l) => l.qty > 0);
      if (lines.length === 0) throw invalid('lines', 'empty');
      requireParts(lines);
      const r: DemoRequest = {
        id: newId('rq'),
        asker: DEMO_STORE_ID,
        asked,
        lines,
        note: (input['note'] as string | null | undefined) ?? null,
        at: clock(),
        by: who,
        closed: null,
      };
      requests.push(r);
      return { requestId: r.id };
    },
    declineStockRequest: (input) => {
      const who = require(allow.transfer);
      const r = findRequest(input['requestId'], 'in');
      const reason = String(input['reason'] ?? '').trim();
      if (reason === '') throw invalid('reason', 'empty');
      r.closed = { as: 'declined', at: clock(), by: who, reason, transferId: null };
      return { requestId: r.id };
    },
    withdrawStockRequest: (input) => {
      const who = require(allow.transfer);
      const r = findRequest(input['requestId'], 'out');
      r.closed = { as: 'withdrawn', at: clock(), by: who, reason: null, transferId: null };
      return { requestId: r.id };
    },
    receiveTransfer: (input) => {
      const who = require(allow.receive);
      const t = find(input['transferId']);
      const { lines } = states(t);
      const asked = (input['lines'] as { itemId: string; qty: number }[]).filter((l) => l.qty > 0);
      const broken = (input['broken'] ?? null) as {
        lines: { itemId: string; qty: number }[];
        photo: MediaRef;
        note?: string | null;
      } | null;
      for (const itemId of new Set([...asked, ...(broken?.lines ?? [])].map((l) => l.itemId))) {
        const current = lines.find((one) => one.itemId === itemId);
        const came = [...asked, ...(broken?.lines ?? [])]
          .filter((line) => line.itemId === itemId)
          .reduce((sum, line) => sum + line.qty, 0);
        if (current === undefined || came > stillToCome(current)) {
          throw invalid('lines', 'more than sent');
        }
      }
      if (broken !== null) {
        t.damages.push({
          id: newId('dm'),
          at: clock(),
          by: who,
          note: broken.note ?? null,
          photo: broken.photo,
          lines: broken.lines,
        });
      }
      if (asked.length === 0) {
        if (broken === null) throw invalid('lines', 'empty');
        return { arrivalId: null };
      }
      const arrival = {
        id: newId('ar'),
        at: clock(),
        by: who,
        note: (input['note'] as string | null | undefined) ?? null,
        lines: asked,
      };
      t.arrivals.push(arrival);
      for (const line of asked) {
        record(line.itemId, 'received', line.qty, {
          useKind: 'transfer_arrival',
          useId: arrival.id,
          useLabel: t.number,
          transferId: t.id,
          place: t.place,
        });
      }
      return { arrivalId: arrival.id };
    },
    withdrawTransferDamage: (input) => {
      const who = require(allow.receive);
      const t = find(input['transferId']);
      const report = t.damages.find((one) => one.id === input['damageId']);
      if (report === undefined || t.to !== DEMO_STORE_ID) throw invalid('damageId', 'unknown');
      if (detail(t).damages.find((one) => one.id === report.id)?.open !== true) {
        throw INVENTORY_REFUSALS.refuse('damageDecided');
      }
      report.withdrawn = { at: clock(), by: who };
      return { damageId: report.id };
    },
    decideBroken: (input) => {
      const who = require(allow.settle);
      const t = find(input['transferId']);
      const { lines } = states(t);
      const asked = input['lines'] as { itemId: string; qty: number; payer: BrokenPayer }[];
      for (const line of asked) {
        if (line.qty > (lines.find((one) => one.itemId === line.itemId)?.broken ?? 0)) {
          throw INVENTORY_REFUSALS.refuse('nothingToSettle', { code: 'VALIDATION_FAILED' });
        }
      }
      const settlement = {
        id: newId('st'),
        at: clock(),
        by: who,
        reason: (input['note'] as string | null | undefined) ?? null,
        lines: asked.map(({ itemId, qty, payer }) => ({
          itemId,
          qty,
          outcome: payer === 'sender' ? ('damaged' as const) : ('charged' as const),
        })),
      };
      t.settlements.push(settlement);
      for (const line of settlement.lines) {
        if (line.outcome !== 'damaged') continue;
        record(line.itemId, 'received', line.qty, {
          useKind: 'transfer_settlement',
          useId: settlement.id,
          useLabel: t.number,
          transferId: t.id,
          place: 'rusak',
        });
      }
      // The other store's arrival, as the server writes it; its stock is not shown here.
      const charged = settlement.lines.filter((line) => line.outcome === 'charged');
      if (charged.length > 0) {
        t.arrivals.push({
          id: newId('ar'),
          at: settlement.at,
          by: who,
          note: null,
          settlementId: settlement.id,
          lines: charged.map(({ itemId, qty }) => ({ itemId, qty })),
        });
      }
      return { settlementId: settlement.id };
    },
    voidTransferArrival: (input) => {
      const who = require(allow.voidReceipt);
      const t = find(input['transferId']);
      const arrival = t.arrivals.find((one) => one.id === input['arrivalId']);
      if (arrival === undefined || t.to !== DEMO_STORE_ID) throw invalid('arrivalId', 'unknown');
      if (arrival.voided !== undefined) {
        throw INVENTORY_REFUSALS.refuse('alreadyVoided', { code: 'VALIDATION_FAILED' });
      }
      if (arrival.settlementId !== undefined) throw damageByOwner(arrival.id);
      const held = t.place === 'rusak' ? options.inRusak : options.onHand;
      if (arrival.lines.some((line) => held(line.itemId) < line.qty)) {
        throw INVENTORY_REFUSALS.refuse('stockMovedOn', { code: 'VALIDATION_FAILED' });
      }
      arrival.voided = {
        at: clock(),
        by: who,
        reason: (input['reason'] as string | null | undefined) ?? null,
      };
      for (const line of arrival.lines) {
        record(line.itemId, 'reversed', -line.qty, {
          useKind: 'transfer_arrival',
          useId: arrival.id,
          useLabel: t.number,
          transferId: t.id,
          place: t.place,
        });
      }
      return { arrivalId: arrival.id };
    },
    settleTransfer: (input) => {
      const who = require(allow.settle);
      const t = find(input['transferId']);
      const { lines } = states(t);
      const asked = input['lines'] as {
        itemId: string;
        outcome: 'back' | 'lost' | 'arrived';
        qty: number;
      }[];
      const reason = (input['reason'] as string | null | undefined) ?? null;
      if (asked.some((line) => line.outcome === 'lost') && reason === null) {
        throw invalid('reason', 'empty');
      }
      const settled = asked.flatMap(
        (line): { itemId: string; outcome: SettlementOutcome; qty: number }[] => {
          if (line.outcome !== 'arrived') return [line];
          const current = lines.find((one) => one.itemId === line.itemId)!;
          return excessLines(current, line.qty).map((one) => ({ itemId: line.itemId, ...one }));
        },
      );
      const settlement = { id: newId('st'), at: clock(), by: who, reason, lines: settled };
      t.settlements.push(settlement);
      for (const line of settled) {
        const extra = {
          useKind: 'transfer_settlement' as const,
          useId: settlement.id,
          useLabel: t.number,
          transferId: t.id,
          place: t.place,
        };
        if (line.outcome === 'back') record(line.itemId, 'received', line.qty, extra);
        if (line.outcome === 'arrived') record(line.itemId, 'sent', -line.qty, extra);
      }
      return { settlementId: settlement.id };
    },
    cancelTransfer: (input) => {
      const who = require(allow.transfer);
      const t = find(input['transferId']);
      if (!transferActions(states(t)).cancel) throw invalid('transferId', 'not cancellable');
      t.cancelled = {
        at: clock(),
        by: who,
        reason: (input['reason'] as string | null | undefined) ?? null,
      };
      for (const line of t.lines.filter((one) => one.sent > 0)) {
        record(line.itemId, 'received', line.sent, {
          useKind: 'transfer_cancel',
          useId: t.id,
          useLabel: t.number,
          place: t.place,
        });
      }
      // The store that asked for it waits again.
      for (const r of requests) if (r.closed?.transferId === t.id) r.closed = null;
      return { transferId: t.id };
    },
    trackTransfer: (input) => {
      require(allow.transfer);
      const t = find(input['transferId']);
      if (t.from !== DEMO_STORE_ID || t.cancelled !== null) {
        throw invalid('transferId', 'not sent from this store');
      }
      const text = (key: string): string | null => {
        const value = input[key];
        return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
      };
      t.tracking = {
        carrier: text('carrier'),
        resi: text('resi'),
        boxes: typeof input['boxes'] === 'number' ? input['boxes'] : null,
        expectedOn: typeof input['expectedOn'] === 'number' ? input['expectedOn'] : null,
      };
      return { transferId: t.id };
    },
  };

  /** Kiriman sent here and what is still asked for, as `transferSupplies` reads them. */
  const supplies = (): readonly ReorderSupply[] => {
    const here = { name: null, retired: false, asked: true };
    return [
      ...transfers
        .filter((t) => t.to === DEMO_STORE_ID && t.cancelled === null && t.place === 'stock')
        .map((t) => {
          const { lines, stage } = states(t);
          const open = stage === 'sent' || stage === 'partial';
          const arrived = t.arrivals.filter((one) => one.voided === undefined).map((one) => one.at);
          return {
            ...here,
            source: { kind: 'store' as const, id: t.from },
            askedAt: requests.find((r) => r.closed?.transferId === t.id)?.at ?? t.sentAt,
            arrivedAt: arrived.length === 0 ? null : Math.min(...arrived),
            lines: lines.map((line) => ({
              itemId: line.itemId,
              coming: open ? unanswered(line) : 0,
              drafted: 0,
            })),
          };
        }),
      ...requests
        .filter((r) => r.asker === DEMO_STORE_ID && r.closed === null)
        .map((r) => ({
          ...here,
          source: { kind: 'store' as const, id: r.asked },
          askedAt: r.at,
          arrivedAt: null,
          rusak: null,
          lines: r.lines.map((line) => ({ itemId: line.itemId, coming: line.qty, drafted: 0 })),
        })),
    ];
  };

  /** What of a part is on Kiriman still in transit to this store. */
  const onTheWay = (itemId: string): number =>
    transfers
      .filter((t) => t.to === DEMO_STORE_ID && t.place === 'stock')
      .map(states)
      .filter((state) => state.stage === 'sent' || state.stage === 'partial')
      .flatMap((state) => state.lines)
      .filter((line) => line.itemId === itemId)
      .reduce((sum, line) => sum + unanswered(line), 0);

  /** A part on a Kiriman this store sent, as the rule on its harga kirim finds it. */
  const sentLine = (transferId: string, itemId: string): { readonly arrived: number } => {
    const t = transfers.find((one) => one.id === transferId);
    if (t === undefined || t.from !== DEMO_STORE_ID) {
      throw INVENTORY_REFUSALS.refuse('transferNotFound', { code: 'ENTITY_NOT_FOUND' });
    }
    if (t.cancelled !== null) throw INVENTORY_REFUSALS.refuse('transferCancelled');
    const line = states(t).lines.find((one) => one.itemId === itemId);
    if (line === undefined || line.sent === 0) {
      throw INVENTORY_REFUSALS.refuse('notOnTransfer', { code: 'VALIDATION_FAILED' });
    }
    return line;
  };

  /** As the count sheet's `undecidedPieces`: broken here, and nobody has said who pays. */
  const undecided = (itemId: string): number =>
    transfers
      .filter((t) => t.to === DEMO_STORE_ID)
      .flatMap((t) => states(t).lines)
      .filter((line) => line.itemId === itemId)
      .reduce((sum, line) => sum + Math.max(0, line.broken), 0);

  return {
    queries,
    commands,
    onTheWay,
    undecided,
    supplies,
    sentLine,
    otherStores: () => Promise.resolve(DEMO_OTHER_STORES),
  };
}
