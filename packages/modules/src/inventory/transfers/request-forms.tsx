// Permintaan barang on the phone and the PC (requests.ts): how a request reads, what the person
// looking may do with it, the ask form filled from Perlu dipesan, and the send that answers one. The
// screens only draw them.
import { formatDayInText, joinFactsWhole } from '@bolusi/i18n';
import { useEffect, useState } from 'react';

import {
  useActionRunner,
  useLiveQuery,
  useToast,
  type ActionRunner,
  type LiveSource,
  type QueryState,
} from '../../screen-kit/index.js';
import { INVENTORY_PERMISSION, MAX_TRANSFER_LINES } from '../constants.js';
import { ti } from '../i18n.js';
import type { ItemRow } from '../queries.js';
import type { PartSource } from '../reorder-plan.js';
import { reordersOf } from '../reorder-view.js';
import { overStockHint } from '../take-part.js';
import { useInventoryQuery, useInventoryRuntime, type InventoryRuntime } from '../runtime.js';
import {
  overRusakLine,
  storeName,
  unaskedLine,
  type SendDraft,
  type SendLine,
  type StoreChoice,
} from './form.js';
import type { StockRequestDetailRow, StockRequestLine, StockRequestRow } from './requests.js';

/** Where a request stands: waiting for the asked store, or how it closed. */
export type RequestState = 'waiting' | 'sent' | 'declined' | 'withdrawn';

export const requestState = (row: Pick<StockRequestRow, 'closedAs'>): RequestState =>
  row.closedAs ?? 'waiting';

/** A request's chip: the asked store sees "Perlu dikirim" as its job, the asker "Menunggu". */
export function requestChip(row: Pick<StockRequestRow, 'closedAs' | 'direction'>): {
  readonly label: string;
  readonly tone: 'neutral' | 'warning' | 'success' | 'danger';
  readonly icon: 'pending' | 'check' | 'warning' | 'remove';
} {
  switch (requestState(row)) {
    case 'waiting':
      return row.direction === 'in'
        ? { label: ti('inventory.request.state.toSend'), tone: 'warning', icon: 'pending' }
        : { label: ti('inventory.request.state.waiting'), tone: 'neutral', icon: 'pending' };
    case 'sent':
      return { label: ti('inventory.request.state.sent'), tone: 'success', icon: 'check' };
    case 'declined':
      return { label: ti('inventory.request.state.declined'), tone: 'danger', icon: 'remove' };
    case 'withdrawn':
      return { label: ti('inventory.request.state.withdrawn'), tone: 'neutral', icon: 'remove' };
  }
}

/** "Permintaan ke Gudang Jakarta" or "Permintaan dari Toko Manokwari": from this store's side. */
export function requestTitle(
  row: Pick<StockRequestRow, 'direction' | 'storeId' | 'fromStoreId'>,
  stores: readonly StoreChoice[],
): string {
  return row.direction === 'out'
    ? ti('inventory.transfer.list.to', { store: storeName(stores, row.fromStoreId) })
    : ti('inventory.transfer.list.from', { store: storeName(stores, row.storeId) });
}

/**
 * A part on the request: how many were asked, right-aligned on its row, and for the store asked its
 * own stock under the name, saying how many it is short ("Stok di sini 1 · kurang 1"). Once closed
 * the stock no longer matters: an answered one says how many of those asked were sent.
 */
export function requestLineText(
  row: Pick<StockRequestRow, 'direction' | 'closedAs'>,
  line: Pick<StockRequestLine, 'qty' | 'onHand' | 'sentQty'>,
): { readonly qty: string; readonly meta: string | null; readonly short: boolean } {
  const qty =
    line.sentQty === null || line.sentQty >= line.qty
      ? ti('inventory.request.qty', { count: line.qty })
      : ti('inventory.request.qtyOf', { sent: line.sentQty, count: line.qty });
  if (row.direction === 'out' || row.closedAs !== null) return { qty, meta: null, short: false };
  const here = ti('inventory.request.detail.line', { onHand: line.onHand });
  const short = line.qty - Math.max(0, line.onHand);
  return short > 0
    ? {
        qty,
        meta: joinFactsWhole([here, ti('inventory.request.detail.short', { count: short })]),
        short: true,
      }
    : { qty, meta: here, short: false };
}

/** Why the send or ask cannot go yet, or null: one thing at a time. */
export function sendBlocker(draft: SendDraft, asking: boolean): string | null {
  if (draft.toStoreId === null) {
    return ti(
      asking ? 'inventory.request.form.pickStoreFirst' : 'inventory.transfer.form.pickFirst',
    );
  }
  if (!draft.lines.some((line) => line.qty > 0)) return ti('inventory.request.form.addPartFirst');
  const over = overRusakLine(draft);
  if (over !== null) {
    return ti('inventory.transfer.rusak.over', { name: over.name, count: over.onHand });
  }
  const off = unaskedLine(draft);
  if (off === null) return null;
  return off.asked === undefined
    ? ti('inventory.request.form.notAsked', { name: off.name })
    : ti('inventory.request.form.overAsked', { name: off.name, count: off.asked });
}

/** What the button does, once nothing blocks it. */
export function sendConsequence(
  draft: SendDraft,
  asking: boolean,
  stores: readonly StoreChoice[],
): string {
  const store = storeName(stores, draft.toStoreId ?? '');
  if (asking) return ti('inventory.request.form.nothingMoves', { store });
  return draft.toStoreId === null
    ? ti(
        draft.place === 'rusak'
          ? 'inventory.transfer.rusak.leaves'
          : 'inventory.transfer.form.stockLeaves',
      )
    : ti(
        draft.place === 'rusak'
          ? 'inventory.transfer.rusak.goesTo'
          : 'inventory.transfer.form.goesTo',
        { store },
      );
}

/** "Untuk permintaan Toko Manokwari · 20/07/2026": the request a send answers, or null. */
export function answersLine(draft: SendDraft, stores: readonly StoreChoice[]): string | null {
  if (draft.requestId === null || draft.requestedAt === undefined) return null;
  return ti('inventory.request.detail.forRequest', {
    store: storeName(stores, draft.toStoreId ?? ''),
    // The day and month only, joined so the date never splits from its store.
    date: formatDayInText(draft.requestedAt),
  });
}

/** Who asked and when, then how it closed, each on its own line. */
export function requestLines(row: StockRequestRow): readonly string[] {
  // Someone of the other store is not on this device's list of people: the day alone, then.
  const asked =
    row.createdByName === null
      ? ti('inventory.request.askedOn', { date: formatDayInText(row.createdAt) })
      : ti('inventory.request.asked', {
          date: formatDayInText(row.createdAt),
          name: row.createdByName,
        });
  if (row.closedAs === null || row.closedAt === null) return [asked];
  const closed =
    row.closedByName === null
      ? ti(`inventory.request.closedOn.${row.closedAs}`, { date: formatDayInText(row.closedAt) })
      : ti(`inventory.request.closed.${row.closedAs}`, {
          date: formatDayInText(row.closedAt),
          name: row.closedByName,
        });
  return [asked, closed];
}

/** How a request list searches: by the other store and who asked. */
export function requestSearch(stores: readonly StoreChoice[]): {
  readonly id: (row: StockRequestRow) => string;
  readonly document: (row: StockRequestRow) => {
    readonly text: string[];
    readonly codes: string[];
  };
} {
  return {
    id: (row) => row.id,
    document: (row) => ({
      text: [requestTitle(row, stores), row.createdByName ?? '', row.note ?? ''],
      codes: [],
    }),
  };
}

/** The request's size: "3 barang · 7 pcs", or "3 barang · 3 dari 7 pcs dikirim" when partly sent. */
export const requestSize = (row: Pick<StockRequestRow, 'lineCount' | 'qty' | 'sentQty'>): string =>
  joinFactsWhole([
    ti('inventory.transfer.list.parts', { count: row.lineCount }),
    row.sentQty === null || row.sentQty >= row.qty
      ? ti('inventory.request.qty', { count: row.qty })
      : ti('inventory.request.sentOf', { sent: row.sentQty, count: row.qty }),
  ]);

/**
 * What the person looking may do now: the asked store sends or declines, the asker withdraws. A
 * store holding none of the parts asked has nothing to send (the send would start empty): it declines,
 * or counts its stock first, and `nothingHere` says so.
 */
export function requestMoves(
  row: Pick<StockRequestRow, 'direction' | 'closedAs'> & {
    readonly lines: readonly Pick<StockRequestLine, 'onHand'>[];
  },
  runtime: { readonly hasPermission: (permission: string) => boolean },
): {
  readonly send: boolean;
  readonly decline: boolean;
  readonly withdraw: boolean;
  readonly nothingHere: boolean;
} {
  const answers =
    row.closedAs === null &&
    runtime.hasPermission(INVENTORY_PERMISSION.transfer) &&
    row.direction === 'in';
  const hasAny = row.lines.some((line) => line.onHand > 0);
  return {
    send: answers && hasAny,
    decline: answers,
    withdraw:
      row.closedAs === null &&
      runtime.hasPermission(INVENTORY_PERMISSION.transfer) &&
      row.direction === 'out',
    nothingHere: answers && !hasAny,
  };
}

/** This store's requests, both ways: those waiting, then the last week's closed ones. */
export function useStockRequests(reload: number): QueryState<readonly StockRequestRow[]> {
  const now = useInventoryRuntime().now?.() ?? Date.now();
  // The week moves by the hour, so an open list is not re-read on every render.
  const hour = Math.floor(now / 3_600_000);
  return useInventoryQuery(
    async (rt) => (await rt.query('listStockRequests', { now })).rows,
    `stockRequests:${String(hour)}:${String(reload)}`,
  );
}

const NO_SOURCE: LiveSource = { subscribe: () => () => undefined };

/**
 * How many requests other stores wait on this one to answer, kept live: the count on Barang, Kiriman
 * and Permintaan, for whoever may send. 0 for anyone else.
 */
export function useRequestsAsked(runtime: InventoryRuntime | null): number {
  const sends = runtime !== null && runtime.hasPermission(INVENTORY_PERMISSION.transfer);
  const state = useLiveQuery<LiveSource, number>(
    runtime ?? NO_SOURCE,
    async () =>
      runtime === null || !sends
        ? 0
        : (
            await runtime.query('listStockRequests', { now: (runtime.now ?? Date.now)() })
          ).rows.filter((row) => row.direction === 'in' && row.closedAs === null).length,
    `requestsAsked:${sends ? 'on' : 'off'}`,
  );
  return state.status === 'ready' ? state.data : 0;
}

/** That count read aloud. */
export const requestsAskedLabel = (count: number): string =>
  ti('inventory.request.toAnswer', { count });

export function useStockRequest(
  requestId: string,
  reload: number,
): QueryState<StockRequestDetailRow | undefined> {
  return useInventoryQuery(
    async (rt) => (await rt.query('getStockRequest', { requestId })).rows[0],
    `stockRequest:${requestId}:${String(reload)}`,
  );
}

/**
 * The send that answers a request: to the store that asked, each part at what was asked or what
 * this store has, whichever is less. Parts this store has none of are left off; the person may still
 * change every number or add parts.
 */
export function sendFromRequest(request: StockRequestDetailRow): SendDraft {
  return {
    toStoreId: request.storeId,
    requestId: request.id,
    requestedAt: request.createdAt,
    note: '',
    lines: request.lines
      .filter((line) => line.onHand > 0)
      .map((line) => ({
        itemId: line.itemId,
        name: line.name,
        onHand: line.onHand,
        qty: Math.min(line.qty, line.onHand),
        asked: line.qty,
      })),
  };
}

/**
 * Whom a part is fetched for, a servisan by number and a booking by its day ("Ditunggu SRV-0012,
 * janji besok"), or how many when more than two wait; null when nobody does.
 */
export function waitingCaption(waiting: readonly string[] | undefined): string | null {
  if (waiting === undefined || waiting.length === 0) return null;
  return waiting.length > 2
    ? ti('inventory.request.form.waitingMany', { count: waiting.length })
    : ti('inventory.request.form.waiting', { who: waiting.join(', ') });
}

/** How many of each part the asked store holds now, read live, with that store's name. */
export interface AskedStoreStock {
  readonly name: string;
  readonly onHand: ReadonlyMap<string, number>;
}

/**
 * The asked store's stock of the parts on an ask, read live from the server each time the store or
 * the parts change, so the asker sees whether that store has them. Null while it loads, offline,
 * where the device cannot ask, or when nothing is asked yet: the captions then name this store only.
 */
export function useAskedStoreStock(draft: SendDraft, asking: boolean): AskedStoreStock | null {
  const read = useInventoryRuntime().stockElsewhere;
  const storeId = asking ? draft.toStoreId : null;
  const itemIds = draft.lines.map((line) => line.itemId);
  const key = itemIds.join(',');
  const [stock, setStock] = useState<AskedStoreStock | null>(null);
  useEffect(() => {
    setStock(null);
    if (read === undefined || storeId === null || key === '') return;
    let live = true;
    void read(key.split(','))
      .then((outcome) => {
        const store =
          outcome.kind === 'listed'
            ? outcome.res.stores.find((one) => one.id === storeId)
            : undefined;
        if (!live || store === undefined) return;
        setStock({
          name: store.name,
          onHand: new Map(store.items.map((item) => [item.itemId, item.onHand])),
        });
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [read, storeId, key]);
  return stock;
}

/**
 * Under a line's count: asking, this store's own stock and, when read, the asked store's; sending, a
 * warning past the stock, or how many the other store asked for.
 */
export function sendLineCaption(
  line: SendLine,
  asking: boolean,
  asked: AskedStoreStock | null = null,
  /** Broken parts going back to a Gudang: the count is of Rusak. */
  rusak = false,
): { readonly text: string; readonly warning: boolean } | undefined {
  if (asking) {
    const there = asked?.onHand.get(line.itemId);
    const facts = [
      waitingCaption(line.waiting),
      ti('inventory.request.form.onHand', { count: line.onHand }),
      there === undefined || asked === null
        ? null
        : ti('inventory.request.form.there', { store: asked.name, count: Math.max(0, there) }),
    ].filter((fact): fact is string => fact !== null);
    // Asking for more than that store holds: said, so the asker can ask another.
    const short = there !== undefined && line.qty > there;
    return { text: joinFactsWhole(facts), warning: short };
  }
  if (rusak) {
    return {
      text: ti('inventory.transfer.rusak.here', { count: line.onHand }),
      warning: line.qty > line.onHand,
    };
  }
  const over = overStockHint(line, line.qty);
  if (over !== null) {
    const here = ti('inventory.request.detail.line', { onHand: line.onHand });
    return { text: joinFactsWhole([here, over]), warning: true };
  }
  if (line.asked === undefined) return undefined;
  // Fewer than asked because there are no more here: say so, so the lower count is not a slip.
  if (line.qty < line.asked && line.onHand < line.asked) {
    return {
      text: joinFactsWhole([
        ti('inventory.request.detail.asked', { qty: line.asked }),
        ti('inventory.request.form.onlyHere', { count: Math.max(0, line.onHand) }),
      ]),
      warning: true,
    };
  }
  return {
    text: joinFactsWhole([
      ti('inventory.request.detail.asked', { qty: line.asked }),
      ti('inventory.request.detail.line', { onHand: line.onHand }),
    ]),
    warning: false,
  };
}

/** The ask form's input: the draft's store is the one asked. */
export function askInput(draft: SendDraft) {
  return {
    fromStoreId: draft.toStoreId ?? '',
    note: draft.note.trim() === '' ? null : draft.note.trim(),
    lines: draft.lines.map((line) => ({ itemId: line.itemId, qty: line.qty })),
  };
}

/** Sends a request; `onDone` gets the new request's id. The draft stays with its screen. */
export function useAskStock(onDone: (requestId: string) => void): {
  readonly runner: ActionRunner;
  readonly ask: (draft: SendDraft) => void;
} {
  const runtime = useInventoryRuntime();
  const runner = useActionRunner();
  return {
    runner,
    ask: (draft) => {
      void runner
        .run(async () => (await runtime.run('requestStock', askInput(draft))).requestId)
        .then((requestId) => {
          if (requestId !== undefined) onDone(requestId);
        });
    },
  };
}

/**
 * "Isi dari Perlu dipesan": every part to order that this store gets from the store asked (or from
 * nowhere yet) joins the draft at what Perlu dipesan says, counting what is already on its way.
 * Parts already on the draft keep their number; a toast says how many it added.
 */
export function useFillFromLow(): {
  readonly busy: boolean;
  readonly fill: (draft: SendDraft, onFilled: (draft: SendDraft) => void) => void;
} {
  const runtime = useInventoryRuntime();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return {
    busy,
    fill: (draft, onFilled) => {
      setBusy(true);
      void lowLines(runtime, draft)
        .then((lines) => {
          onFilled({ ...draft, lines: [...draft.lines, ...lines] });
          toast?.({
            message:
              lines.length === 0
                ? ti('inventory.request.form.noneLow')
                : ti('inventory.request.form.filled', { count: lines.length }),
            tone: lines.length === 0 ? 'neutral' : 'success',
          });
        })
        .finally(() => setBusy(false));
    },
  };
}

/** What this store asked other stores for and still waits on, by part (`requestedParts`). */
export async function requestedParts(
  runtime: Pick<InventoryRuntime, 'query'>,
): Promise<ReadonlyMap<string, number>> {
  return new Map(
    (await runtime.query('requestedParts', {})).rows.map((row) => [row.itemId, row.qty]),
  );
}

/** Beside a part on Perlu dipesan: "2 sudah diminta". */
export function requestedFact(qty: number): string {
  return ti('inventory.list.requested', { count: qty });
}

/** A part to get in, and where it is restocked from (null: nowhere yet). */
export interface LowStockLine extends SendLine {
  readonly source: PartSource | null;
  /** Already on its way, asked for, or on a draft. */
  readonly coming: number;
  /** Days the shelf still lasts: 0 when a servisan or booking waits, null when it is not used up. */
  readonly daysLeft: number | null;
  /** Days its source takes to bring it. */
  readonly arrivalDays: number;
  /** Pieces in the supplier's pack, or null when bought by the piece. */
  readonly packSize: number | null;
}

/**
 * What this store should get in, but the parts in `skip` and those `from` leaves out: first the
 * parts its servisan wait for and its bookings need (enough for each, and up to what lasts until
 * the next order after them), then every part Perlu dipesan lists, at what it says to order. Each counts what
 * is already on its way, asked for, or on a draft. Shared by "Minta barang" and Belanja.
 */
export async function lowStockLines(
  runtime: Pick<InventoryRuntime, 'query' | 'now'>,
  skip: ReadonlySet<string> = new Set(),
  room: number = MAX_TRANSFER_LINES,
  from: (source: PartSource | null) => boolean = () => true,
): Promise<readonly LowStockLine[]> {
  const now = runtime.now?.() ?? Date.now();
  const lines: LowStockLine[] = [];
  const taken = new Set(skip);
  const waited = (await runtime.query('waitedItems', { now })).rows.filter(
    (item) => !taken.has(item.id),
  );
  const waitedReorders = await reordersOf(
    runtime,
    waited.map((item) => item.id),
    now,
  );
  for (const item of waited) {
    const row = waitedReorders.get(item.id);
    if (lines.length >= room || row === undefined || !from(row.source)) continue;
    taken.add(item.id);
    if (row.qty > 0) {
      lines.push({
        itemId: item.id,
        name: item.name,
        onHand: item.onHand,
        qty: row.qty,
        waiting: [
          ...item.tickets.map((ticket) => ticket.ticketNumber),
          ...item.bookings.map(({ at }) =>
            ti('inventory.request.form.waitingBooking', { day: formatDayInText(at, now) }),
          ),
        ],
        source: row.source,
        coming: row.coming + row.drafted,
        daysLeft: 0,
        arrivalDays: row.arrival.days,
        packSize: row.packSize,
      });
    }
  }
  const low = (await runtime.query('listItems', { filter: 'low', now, limit: 200 })).rows.filter(
    (item: ItemRow) => !taken.has(item.id),
  );
  const lowReorders = await reordersOf(
    runtime,
    low.map((item) => item.id),
    now,
  );
  for (const item of low) {
    if (lines.length >= room) break;
    const row = lowReorders.get(item.id);
    if (row === undefined || row.qty <= 0 || !from(row.source)) continue;
    lines.push({
      itemId: item.id,
      name: item.name,
      onHand: item.onHand,
      qty: row.qty,
      source: row.source,
      coming: row.coming + row.drafted,
      daysLeft: row.daysLeft,
      arrivalDays: row.arrival.days,
      packSize: row.packSize,
    });
  }
  return lines;
}

async function lowLines(runtime: InventoryRuntime, draft: SendDraft): Promise<readonly SendLine[]> {
  const lines = await lowStockLines(
    runtime,
    new Set(draft.lines.map((line) => line.itemId)),
    MAX_TRANSFER_LINES - draft.lines.length,
    (source) => source === null || (source.kind === 'store' && source.id === draft.toStoreId),
  );
  return lines.map((line) => ({
    itemId: line.itemId,
    name: line.name,
    onHand: line.onHand,
    qty: line.qty,
    ...(line.waiting === undefined ? {} : { waiting: line.waiting }),
  }));
}

/** Declining a request asked of this store, with why. */
export function useDeclineRequest(
  request: StockRequestRow,
  onDone: () => void,
): {
  readonly runner: ActionRunner;
  readonly reason: string;
  readonly setReason: (reason: string) => void;
  readonly ready: boolean;
  readonly save: () => void;
} {
  const runtime = useInventoryRuntime();
  const runner = useActionRunner();
  const [reason, setReason] = useState('');
  return {
    runner,
    reason,
    setReason,
    ready: reason.trim() !== '',
    save: () => {
      void runner
        .run(() =>
          runtime.run('declineStockRequest', { requestId: request.id, reason: reason.trim() }),
        )
        .then((result) => {
          if (result !== undefined) onDone();
        });
    },
  };
}

/** Withdrawing a request this store made, before it is answered. */
export function useWithdrawRequest(onDone: () => void): {
  readonly runner: ActionRunner;
  readonly withdraw: (request: StockRequestRow) => void;
} {
  const runtime = useInventoryRuntime();
  const runner = useActionRunner();
  return {
    runner,
    withdraw: (request) => {
      void runner
        .run(() => runtime.run('withdrawStockRequest', { requestId: request.id }))
        .then((result) => {
          if (result !== undefined) onDone();
        });
    },
  };
}
