// The receive form's rules, shared by the phone step and the PC dialog: what came of each part,
// a piece's price, the note, and filling them from photos of the supplier's nota (docs/ai.md).
// A nota of hundreds of lines comes as several printed pages or one long roll folded, so it is a
// photo per page (or fold), each read on its own and matched to the order as one. Each photo is kept
// on the order first, so one taken offline goes up when the device is back; the server reads it,
// the lines are matched to the order's parts here, and the form is only filled: the person checks
// the marked lines beside the page they came from, and saves, as when typing it all. Until a page is
// read the form is the ordinary one, and a count or price typed by hand is never filled over; one
// typed on a line goes where the line goes.
import { PLATFORM_PERMISSION } from '@bolusi/core';
import { formatMoney } from '@bolusi/i18n';
import type { ReadNotaRes, ThumbnailRef } from '@bolusi/schemas';
import { useEffect, useMemo, useRef, useState } from 'react';

import { useOddCostCheck, type OddCostCheck } from '../inventory/odd-cost-check.js';
import { useAskOnce } from '../screen-kit/ask-once.js';
import { parseRupiah } from '../shared/rupiah.js';
import { MAX_UNIT_COST } from '../inventory/constants.js';
import {
  poorPhoto,
  useCapture,
  useLeftAs,
  usePaperPages,
  type ActionRunner,
  type PaperPage,
  type PaperPageStage,
} from '../screen-kit/index.js';
import { useReceiveOrder } from './actions.js';
import { MAX_LINE_QTY, MAX_ORDER_LINES, buysParts } from './constants.js';
import { tp } from './i18n.js';
import {
  byPlace,
  matchNota,
  MAX_NOTA_WORD,
  partOfLines,
  piecePriceOfPacks,
  reassign,
  repeatedPages,
  repeatsPage,
  type NotaFill,
  type NotaMatch,
} from './nota-match.js';
import type { NotaOrderItem } from './nota-order.js';
import { usePlainItems } from './nota-sources.js';
import { farOverOrdered, receivedTotal, receiveStart } from './order-form.js';
import { isUnordered, stillToCome, type OrderDetailRow, type OrderLineRow } from './queries.js';
import { usePurchasingRuntime } from './runtime.js';

/** Where one page's reading stands. */
export type NotaPageStage = PaperPageStage;

export interface NotaPage {
  readonly mediaId: string;
  readonly ref: ThumbnailRef;
  /** From 1, in the order the pages were taken. */
  readonly number: number;
  readonly stage: NotaPageStage;
  /** Its photo was too poor to read any line surely. */
  readonly poor: boolean;
}

/** A part of Barang, as adding one that was never ordered names it. */
export type Goods = Pick<NotaOrderItem, 'id' | 'name'>;

/** One line read off the nota, where it is, and the part it fills. */
export interface NotaRow extends NotaFill {
  /** From 1, across every page, as the table numbers it. */
  readonly number: number;
  /** The part it fills: the order's, or one added that was never ordered; null when on neither. */
  readonly itemId: string | null;
  readonly partName: string | null;
  /** How many of its part are still to come on the order, or null when it is on none of its parts. */
  readonly ordered: number | null;
  /** Its part was added, never ordered. */
  readonly unordered: boolean;
  /**
   * The numbers of every line of its part when the nota has several, this one's too: they add up,
   * and the first holds the part's count and price. Empty when it is the only one, or on no part.
   */
  readonly together: readonly number[];
  /** Its part is counted and priced on this line: the only one, or the first of several. */
  readonly leads: boolean;
  /** The nota bills more of its part than is still to come; said on the line that leads. */
  readonly over: boolean;
  /** A person said the line is right as it is (on no part, when `itemId` is null). */
  readonly confirmed: boolean;
  /**
   * For a line read unclearly that is on no part and nobody settled: the ordered part it most
   * likely is, the one part no line took whose count still to come is the line's. A line read
   * clearly that matched nothing is offered no part; nor is a part offered on two lines.
   */
  readonly suggest: { readonly itemId: string; readonly name: string } | null;
  /** For a line on no part: the one part of Barang it plainly is, to add with a tap. */
  readonly offer: Goods | null;
  /**
   * What of it wants a look and nobody has said is right, in a few words each: of the line itself
   * first, then, on the line that leads, of its part's count and price.
   */
  readonly why: readonly string[];
  /** Something of it wants a look. */
  readonly check: boolean;
}

/** A part still to come that no nota line fills, and whether a person said it did not come. */
export interface NotaMissing extends OrderLineRow {
  readonly check: boolean;
}

/** The key a missing part is confirmed by, apart from the nota lines' `page.line` keys. */
export const missingKey = (itemId: string): string => `missing.${itemId}`;

export interface NotaSummary {
  readonly pages: number;
  readonly lines: number;
  /** Lines on a part of the order. */
  readonly matched: number;
  /** Lines and missing parts to look at that nobody has said are right. */
  readonly toCheck: number;
  readonly totalRp: number | null;
  readonly linesRp: number | null;
  readonly totalOff: boolean;
  /** The nota's own discount and ongkir, which no part's price carries; 0 when none. */
  readonly discountRp: number;
  readonly shippingRp: number;
  /** What the lines on no part of the order add up to, as far as their amounts were read. */
  readonly outsideRp: number;
}

/** A page photographed twice, said once for the page, with the one to take away. */
export interface NotaRepeat {
  /** From 1. */
  readonly number: number;
  readonly mediaId: string;
  readonly stage: 'read';
  /** "Halaman 2 sama dengan halaman 1." */
  readonly text: string;
  /** What saving anyway asks. */
  readonly message: string;
}

export interface NotaScan {
  readonly status: NotaStatus;
  /** The first page that repeats another; null while none does. */
  readonly repeat: NotaRepeat | null;
  readonly pages: readonly NotaPage[];
  /** Every line read, page by page, top to bottom; empty until a page is read. */
  readonly rows: readonly NotaRow[];
  /** Parts still to come that no nota line fills: they start at 0. */
  readonly missing: readonly NotaMissing[];
  readonly summary: NotaSummary | null;
  /** Photograph a page of the nota, keep it on the order and read it. */
  readonly take: () => void;
  /** Take a page out of the form with what was read off it; its photo stays kept on the order. */
  readonly remove: (mediaId: string) => void;
  /** Ask again about the pages not read yet. */
  readonly again: () => void;
  /** Go on without the pages still being read: they stand as not read yet. */
  readonly stopWaiting: () => void;
  /** Put a nota line on a part of the order, or on none. */
  readonly assign: (key: string, itemId: string | null) => void;
  /** The person looked at a marked line (or a missing part, by `missingKey`) and it is right. */
  readonly confirm: (key: string) => void;
  /** Take back a `confirm`. */
  readonly unconfirm: (key: string) => void;
  /**
   * What takes a settled line back to be looked at: first what a person said was right, then the
   * part never ordered it was added as, which leaves with its last line. Null when nothing does.
   */
  readonly undo: (row: NotaRow) => (() => void) | null;
}

export interface ReceiveForm {
  readonly runner: ActionRunner;
  /** Every part that can be counted in: the order's, then those added that were never ordered. */
  readonly goods: readonly OrderLineRow[];
  /** Of the added parts, those no nota line fills. */
  readonly byHand: readonly OrderLineRow[];
  /**
   * Counts in a part the supplier sent that was never ordered: the part a nota line is (its `key`),
   * or one of it by hand. A part that is on the order after all is counted there.
   */
  readonly addGoods: (item: Goods, key?: string | null) => void;
  /** Takes an added part out again; the nota lines it was added for are to look at again. */
  readonly removeGoods: (itemId: string) => void;
  readonly counts: Readonly<Record<string, number>>;
  readonly setCount: (itemId: string, qty: number) => void;
  /** Typed digits per part, kept apart from the count so a part set to 0 and back keeps its price. */
  readonly prices: Readonly<Record<string, string>>;
  readonly setPrice: (itemId: string, digits: string) => void;
  /**
   * Whether a piece's price is asked: only of whoever buys, who has the supplier's nota. Someone who
   * only counts a delivery in (a Kasir) sees counts and a note; the bill prices it later.
   */
  readonly pricesShown: boolean;
  readonly note: string;
  readonly setNote: (note: string) => void;
  readonly total: number;
  readonly dirty: boolean;
  /** Which prices stand far from the last ones; its question also covers counts far over the order. */
  readonly odd: OddCostCheck;
  /**
   * Why it cannot be saved yet: a page still being read may list parts that would be received as 0.
   * Null when nothing is waited for.
   */
  readonly waiting: string | null;
  readonly save: () => void;
  /** Filling from the nota; null when this person or device cannot (no AI switch, no camera). */
  readonly nota: NotaScan | null;
}

/** A page not read (yet) adds no lines but keeps its place among the pages. */
const UNREAD: ReadNotaRes = {
  reading: { supplier: null, number: null, date: null, lines: [], totalRp: null },
  lineChecks: [],
  totalCheck: null,
};

/** A page read this long is slow, and going on without it is offered. */
export const SLOW_READING_MS = 15_000;

/**
 * A nota line as a person left it: put on a part (or on none), or said to be right where it was
 * (`kept`). Laid over every match, so no page read later moves the line.
 */
export type NotaPick = readonly [key: string, itemId: string | null, kept?: boolean];

function manyAsk(
  lines: readonly OrderLineRow[],
  counts: Readonly<Record<string, number>>,
): string | null {
  const [first] = lines;
  if (first === undefined) return null;
  return lines.length > 1
    ? tp('purchasing.receive.manyAskMany', { count: lines.length })
    : tp('purchasing.receive.manyAsk', {
        name: first.name,
        ordered: first.qty,
        count: first.received - first.returned + (counts[first.itemId] ?? 0),
      });
}

/** A count or price typed by hand, and the nota lines its part had then. */
export interface Typed<T> {
  readonly value: T;
  readonly on: readonly string[];
}
type TypedParts<T> = Readonly<Record<string, Typed<T>>>;

export function useReceiveForm(order: OrderDetailRow, onDone: () => void): ReceiveForm {
  const runtime = usePurchasingRuntime();
  const { runner, save: saveReceipt } = useReceiveOrder(order, onDone);
  const { capture } = useCapture(runner);
  const [start] = useState(() => receiveStart(order));
  // What the person typed, over what the nota (or the order) fills.
  const [typedCounts, setTypedCounts] = useState<TypedParts<number>>({});
  const [typedPrices, setTypedPrices] = useState<TypedParts<string>>({});
  const [note, setNote] = useState('');
  // The person's own picks, laid over the match however many pages come and go.
  const [picks, setPicks] = useState<readonly NotaPick[]>([]);
  const [confirmed, setConfirmed] = useState<ReadonlySet<string>>(new Set());
  // Parts never ordered that came along. One added for a nota line is here while a line fills it.
  const [added, setAdded] = useState<readonly (Goods & { readonly byHand: boolean })[]>([]);

  const { capturePhoto, readNota } = runtime;
  const { pages, add, again, stopWaiting, remove } = usePaperPages(
    readNota,
    (result) => result.reading.lines.length === 0,
  );
  const buys = buysParts(runtime);
  const offered =
    buys &&
    capturePhoto !== undefined &&
    readNota !== undefined &&
    runtime.hasPermission(PLATFORM_PERMISSION.aiScan);

  const reading = pages.some((page) => page.stage === 'reading');
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (!reading) return;
    const timer = setTimeout(() => setSlow(true), SLOW_READING_MS);
    return () => clearTimeout(timer);
  }, [reading]);

  // Pages taken away stay away while the app runs, though their photos stay on the order.
  const [removed, setRemoved] = useLeftAs<readonly string[]>(
    `purchasing.receive.removed:${order.id}`,
    [],
  );
  // Photos kept since the last delivery were taken here before and not received yet (the form was
  // left while they waited): they are this nota's pages. The server keeps each reading, so none is
  // paid for twice.
  const resumed = useRef(false);
  useEffect(() => {
    if (resumed.current || !offered) return;
    resumed.current = true;
    const lastReceipt = order.receipts[0]?.at ?? 0;
    const kept = order.notaPhotos
      .filter((photo) => photo.addedAt > lastReceipt && !removed.includes(photo.mediaId))
      .reverse();
    for (const photo of kept) add(photo.mediaId, photo.ref);
  }, [add, offered, order.notaPhotos, order.receipts, removed]);

  const match = useMemo(
    () => matchPages(order.lines, pages, order.supplierWords, picks, added),
    [order.lines, pages, order.supplierWords, picks, added],
  );
  const goods = useMemo(
    () => [
      ...order.lines,
      ...added
        .filter((item) => item.byHand || match?.fills[item.id] !== undefined)
        .map(unorderedLine),
    ],
    [order.lines, added, match],
  );
  const filled = useMemo(
    () => filledBy(goods, match, start, typedNow(typedCounts, match)),
    [goods, match, start, typedCounts],
  );
  const counts = { ...filled.counts, ...typedNow(typedCounts, match) };
  const prices = { ...filled.prices, ...typedNow(typedPrices, match) };
  const oddCost = useOddCostCheck(
    goods.map((line) => ({
      itemId: line.itemId,
      name: line.name,
      unitCost:
        (counts[line.itemId] ?? 0) > 0
          ? parseRupiah(prices[line.itemId] ?? '', MAX_UNIT_COST)
          : null,
    })),
  );
  const many = order.lines.filter((line) => farOverOrdered(line, counts[line.itemId] ?? 0));
  const manyKey =
    many.length === 0
      ? null
      : many.map((line) => `${line.itemId}:${String(counts[line.itemId])}`).join(',');
  const once = useAskOnce();
  // A count far over the order is asked about first, then a price far from the last one.
  const odd: OddCostCheck = {
    noteOf: oddCost.noteOf,
    message: oddCost.message ?? (once.asked(manyKey) ? manyAsk(many, counts) : null),
    passes: () => once.passes(manyKey) && oddCost.passes(),
  };

  const setCount = (itemId: string, value: number): void =>
    setTypedCounts((now) => ({ ...now, [itemId]: { value, on: keysOn(match, itemId) } }));

  const take = (): void => {
    if (capturePhoto === undefined) return;
    void capture(() => capturePhoto({ title: tp('purchasing.receive.nota.camera') })).then(
      async (captured) => {
        if (captured === undefined || captured === null) return;
        const kept = await runner.run(() =>
          runtime.run('addNotaPhoto', { orderId: order.id, photo: captured.mediaRef }),
        );
        if (kept !== undefined) {
          add(captured.mediaRef.mediaId, { kind: 'signed', ...captured.mediaRef });
        }
      },
    );
  };

  const assign = (key: string, itemId: string | null, settled = true): void => {
    if (match === null) return;
    const next = reassign(match, key, itemId);
    if (next === match) return;
    setPicks((now) => [...now, [key, itemId]]);
    // "None", picked by a person, is that line settled. A line put off the part it was guessed for is
    // on no part now, which nobody has looked at.
    const off = new Set(next.extra.map((line) => line.key));
    for (const line of match.extra) off.delete(line.key);
    setConfirmed((now) => {
      const left = new Set([...now].filter((one) => !off.has(one)));
      return itemId === null && settled ? left.add(key) : left;
    });
    setTypedCounts((now) => moveTyped(now, match, next, key));
    setTypedPrices((now) => moveTyped(now, match, next, key));
  };

  const plain = usePlainItems(order.supplierId, match?.extra.map((line) => line.text) ?? []);
  const view = useMemo(() => {
    const seen = notaView(goods, pages, match, confirmed, filled.counts, typedCounts, slow);
    return { ...seen, rows: seen.rows.map((row) => withOffer(row, plain, order.lines)) };
  }, [goods, pages, match, confirmed, filled.counts, typedCounts, slow, plain, order.lines]);

  const addGoods = (item: Goods, key: string | null = null): void => {
    const ordered = order.lines.some((line) => line.itemId === item.id);
    if (!ordered && goods.length >= MAX_ORDER_LINES) return;
    if (!ordered) {
      setAdded((now) => {
        const had = now.find((one) => one.id === item.id);
        return [
          ...now.filter((one) => one !== had),
          { id: item.id, name: item.name, byHand: key === null || had?.byHand === true },
        ];
      });
    }
    if (key !== null) return assign(key, item.id);
    // One came, until the person says how many; a part already counted keeps its count.
    if ((counts[item.id] ?? 0) === 0) setCount(item.id, 1);
  };
  const removeGoods = (itemId: string): void => {
    const keys = keysOn(match, itemId);
    setAdded((now) => now.filter((one) => one.id !== itemId));
    setPicks((now) => [...now, ...keys.map((key): NotaPick => [key, null])]);
    setConfirmed((now) => new Set([...now].filter((key) => !keys.includes(key))));
    setTypedCounts((now) => without(now, itemId));
    setTypedPrices((now) => without(now, itemId));
  };
  // What saying a line is right settles: the line, and what its part comes to on it.
  const settles = (key: string): readonly string[] => {
    const led = Object.entries(match?.fills ?? {}).find(([, lines]) => lines[0]?.key === key);
    return led === undefined ? [key] : [key, partKey(...led)];
  };

  const unconfirm = (key: string): void => {
    const back = settles(key);
    setConfirmed((now) => new Set([...now].filter((one) => !back.includes(one))));
    setPicks((now) => now.filter(([at, , kept]) => !(at === key && kept === true)));
  };

  const nota: NotaScan | null = offered
    ? {
        ...view,
        take,
        remove: (mediaId) => {
          remove(mediaId);
          setRemoved([...removed, mediaId]);
        },
        again,
        stopWaiting,
        assign: (key, itemId) => assign(key, itemId),
        confirm: (key) => {
          setConfirmed((now) => new Set([...now, ...settles(key)]));
          const row = view.rows.find((one) => one.key === key);
          if (row !== undefined) setPicks((now) => [...now, [key, row.itemId, true]]);
        },
        unconfirm,
        undo: ({ key, itemId, confirmed: said, unordered }) => {
          if (said) return () => unconfirm(key);
          if (!unordered || itemId === null) return null;
          const stays =
            keysOn(match, itemId).length > 1 ||
            added.some((one) => one.id === itemId && one.byHand);
          return () => (stays ? assign(key, null, false) : removeGoods(itemId));
        },
      }
    : null;

  return {
    runner,
    goods,
    byHand: goods.filter((line) => isUnordered(line) && match?.fills[line.itemId] === undefined),
    addGoods,
    removeGoods,
    counts,
    setCount,
    prices,
    setPrice: (itemId, value) =>
      setTypedPrices((now) => ({ ...now, [itemId]: { value, on: keysOn(match, itemId) } })),
    pricesShown: buys,
    note,
    setNote,
    total: receivedTotal(counts),
    dirty:
      JSON.stringify(counts) !== JSON.stringify(start) ||
      note !== '' ||
      pages.length > 0 ||
      Object.values(prices).some((digits) => digits !== ''),
    odd,
    waiting: reading ? tp('purchasing.receive.nota.waiting') : null,
    save: () => {
      if (odd.passes())
        saveReceipt(goods, counts, note, prices, wordsToKeep(match, confirmed, picks));
    },
    nota,
  };
}

/** An added part as a line of the order that asked for none of it. */
const unorderedLine = (item: Goods): OrderLineRow => ({
  itemId: item.id,
  name: item.name,
  qty: 0,
  received: 0,
  returned: 0,
  inPack: null,
  itemPack: null,
});

function without<T>(typed: TypedParts<T>, itemId: string): TypedParts<T> {
  return Object.fromEntries(Object.entries(typed).filter(([id]) => id !== itemId));
}

/** A line on no part, with the part of Barang it plainly is; one that is on the order is picked there. */
function withOffer(
  row: NotaRow,
  plain: ReadonlyMap<string, Goods>,
  ordered: readonly Pick<OrderLineRow, 'itemId'>[],
): NotaRow {
  const offer = row.itemId === null ? plain.get(row.text) : undefined;
  return offer === undefined || ordered.some((line) => line.itemId === offer.id)
    ? row
    : { ...row, offer };
}

/** The read pages matched as one nota, with the person's picks laid over; null before one is read. */
export function matchPages(
  lines: readonly Pick<OrderLineRow, 'itemId' | 'name'>[],
  pages: readonly Pick<PaperPage<ReadNotaRes>, 'mediaId' | 'result'>[],
  words: OrderDetailRow['supplierWords'],
  picks: readonly NotaPick[],
  /** Parts added that were never ordered: a line is one of them only where a person put it there. */
  added: readonly Goods[] = [],
): NotaMatch | null {
  if (pages.every((page) => page.result === null)) return null;
  const read = pages.map((page) => ({ ...(page.result ?? UNREAD), mediaId: page.mediaId }));
  const matched = matchNota(lines, read, words);
  const names = new Map([...matched.names, ...added.map(({ id, name }) => [id, name] as const)]);
  return picks.reduce<NotaMatch>((now, [key, itemId, kept]) => reassign(now, key, itemId, kept), {
    ...matched,
    names,
  });
}

/**
 * The counts and prices the form opens at: what is still to come, and once the nota is read, what
 * it says of each part. A part the nota does not list did not come, so stock is never added for what
 * the supplier did not bill; a count nobody could read stays at what is still to come, marked. A
 * line billed by the pack gives no piece price until its pieces are typed (`typed`).
 */
export function filledBy(
  lines: readonly Pick<OrderLineRow, 'itemId'>[],
  match: NotaMatch | null,
  start: Readonly<Record<string, number>>,
  typed: Readonly<Record<string, number>> = {},
): { readonly counts: Record<string, number>; readonly prices: Record<string, string> } {
  if (match === null) return { counts: { ...start }, prices: {} };
  const counts: Record<string, number> = {};
  const prices: Record<string, string> = {};
  for (const { itemId } of lines) {
    const fills = match.fills[itemId];
    if (fills === undefined) {
      counts[itemId] = 0;
      continue;
    }
    const { qty, unitRp: billed } = partOfLines(fills);
    const pieces = typed[itemId];
    const unitRp = billed ?? (pieces === undefined ? null : piecePriceOfPacks(fills, pieces));
    counts[itemId] = qty === null ? (start[itemId] ?? 0) : clampQty(qty);
    if (unitRp !== null && unitRp > 0 && unitRp <= MAX_UNIT_COST) prices[itemId] = String(unitRp);
  }
  return { counts, prices };
}

/** The keys of a part's lines. */
const keysOn = (match: NotaMatch | null, itemId: string): readonly string[] =>
  match?.fills[itemId]?.map((line) => line.key) ?? [];

/** Whether what was typed still stands: typed with no line on the part, or one of them is still there. */
const stands = (typed: Typed<unknown>, lines: readonly string[]): boolean =>
  typed.on.length === 0 || typed.on.some((key) => lines.includes(key));

/** What was typed and still stands: a number typed on lines that all left the part goes with them. */
export function typedNow<T>(typed: TypedParts<T>, match: NotaMatch | null): Record<string, T> {
  return Object.fromEntries(
    Object.entries(typed)
      .filter(([itemId, one]) => stands(one, keysOn(match, itemId)))
      .map(([itemId, one]) => [itemId, one.value]),
  );
}

/**
 * What was typed on a part's only line goes with the line `key` to the part it becomes, unless a
 * count was typed for that part itself or other lines are on it. What was typed before the line was
 * read is about the part, and stays.
 */
export function moveTyped<T>(
  typed: TypedParts<T>,
  before: NotaMatch,
  after: NotaMatch,
  key: string,
): TypedParts<T> {
  const partIn = (match: NotaMatch) =>
    Object.keys(match.fills).find((itemId) => keysOn(match, itemId).includes(key));
  const [from, to] = [partIn(before), partIn(after)];
  if (from === undefined || from === to) return typed;
  const moved = typed[from];
  if (moved === undefined || !moved.on.includes(key) || keysOn(after, from).length > 0) {
    return typed;
  }
  const rest = Object.fromEntries(Object.entries(typed).filter(([itemId]) => itemId !== from));
  if (to === undefined || keysOn(after, to).length > 1) return rest;
  const there = rest[to];
  if (there !== undefined && stands(there, keysOn(after, to))) return rest;
  return { ...rest, [to]: { value: moved.value, on: [key] } };
}

/**
 * The nota's words worth keeping as the supplier's for the part they were received as: read clearly
 * and plainly that part, or put on it or said right by the person. A guess nobody looked at is not.
 */
export function wordsToKeep(
  match: NotaMatch | null,
  confirmed: ReadonlySet<string>,
  picks: readonly NotaPick[],
): { readonly itemId: string; readonly text: string }[] {
  const picked = new Set(picks.map(([key]) => key));
  return Object.entries(match?.fills ?? {})
    .flatMap(([itemId, fills]) =>
      fills
        .filter(
          (line) =>
            confirmed.has(line.key) || picked.has(line.key) || !(line.loose || line.unclear),
        )
        .map((line) => ({ itemId, text: line.text.slice(0, MAX_NOTA_WORD) })),
    )
    .slice(0, MAX_ORDER_LINES);
}

function clampQty(qty: number): number {
  return Math.min(Math.max(Math.trunc(qty), 0), MAX_LINE_QTY);
}

/**
 * The key a part's count and price are confirmed by, as its lines make them: another line on it, from
 * a page read later, asks again, and so do the same lines on another part.
 */
export const partKey = (itemId: string, lines: readonly Pick<NotaFill, 'key'>[]): string =>
  `part.${itemId}.${lines.map((line) => line.key).join('+')}`;

/** Whether a page's photo was too poor to read. */
export const poorNota = (page: { readonly result?: ReadNotaRes | null | undefined }): boolean =>
  poorPhoto(page.result?.reading.lines ?? []);

/** That photos were too poor to read, and to take them again; null when none was. */
export function notaPoorText(poor: readonly boolean[]): string | null {
  const pages = poor.flatMap((one, index) => (one ? [index + 1] : []));
  if (pages.length === 0) return null;
  if (poor.length === 1) return tp('purchasing.receive.nota.poor');
  return pages.length > NAMED_PAGES
    ? tp('purchasing.receive.nota.poorMany', { count: pages.length })
    : tp('purchasing.receive.nota.poorPages', { pages: listed(pages) });
}

/** At most this many pages are named by their numbers; more are counted. */
const NAMED_PAGES = 3;

/** "1", "1 dan 3", "1, 2 dan 3". */
function listed(numbers: readonly number[]): string {
  if (numbers.length < 2) return numbers.join('');
  return tp('purchasing.receive.nota.and', {
    first: numbers.slice(0, -1).join(', '),
    last: numbers.at(-1)!,
  });
}

/** That a page of the nota was photographed twice, for the first that was; null when none was. */
export function notaRepeat(
  pages: readonly { readonly mediaId: string; readonly result?: ReadNotaRes | null }[],
): NotaRepeat | null {
  const [found] = repeatedPages(pages.map((page) => page.result ?? null));
  if (found === undefined) return null;
  const said = { page: found.page + 1, of: found.of + 1 };
  return {
    number: said.page,
    mediaId: pages[found.page]!.mediaId,
    stage: 'read',
    text: tp('purchasing.receive.nota.repeat', said),
    message: tp('purchasing.receive.nota.repeatMessage', said),
  };
}

/** Of several pages, that nothing was read on some while others were read; null when none is so. */
export function notaEmptyText(stages: readonly NotaPageStage[]): string | null {
  const pages = stages.flatMap((stage, index) => (stage === 'empty' ? [index + 1] : []));
  if (pages.length === 0 || !stages.includes('read')) return null;
  return pages.length > NAMED_PAGES
    ? tp('purchasing.receive.nota.emptyMany', { count: pages.length })
    : tp('purchasing.receive.nota.emptyPages', { pages: listed(pages) });
}

/** What the screens draw of the nota: its pages, its lines as rows, and where it stands. */
export function notaView(
  lines: readonly OrderLineRow[],
  pages: readonly (Pick<PaperPage<ReadNotaRes>, 'mediaId' | 'ref' | 'stage'> & {
    readonly result?: ReadNotaRes | null;
  })[],
  match: NotaMatch | null,
  confirmed: ReadonlySet<string>,
  counts: Readonly<Record<string, number>> = {},
  typed: TypedParts<number> = {},
  slow = false,
): Pick<NotaScan, 'status' | 'repeat' | 'pages' | 'rows' | 'missing' | 'summary'> {
  // A page said to repeat another says it for all its lines.
  const repeated = new Set(
    repeatedPages(pages.map((page) => page.result ?? null)).map(({ page }) => page),
  );
  const onPart = new Map(
    Object.entries(match?.fills ?? {}).flatMap(([itemId, fills]) =>
      fills.map((fill) => [fill.key, itemId]),
    ),
  );
  const every =
    match === null ? [] : [...Object.values(match.fills).flat(), ...match.extra].sort(byPlace);
  const numberOf = new Map(every.map((fill, index) => [fill.key, index + 1]));
  const rows: NotaRow[] = every.map((fill, index) => {
    const itemId = onPart.get(fill.key) ?? null;
    const part = lines.find((line) => line.itemId === itemId);
    const unordered = part !== undefined && isUnordered(part);
    const ordered = part === undefined || unordered ? null : stillToCome(part);
    const same = itemId === null ? [] : match!.fills[itemId]!;
    const leads = same[0]?.key === fill.key;
    const { qty, pricesDiffer } = partOfLines(same.length === 0 ? [fill] : same);
    const over = leads && ordered !== null && qty !== null && qty > ordered;
    const settled = confirmed.has(fill.key);
    const partSettled = leads && itemId !== null && confirmed.has(partKey(itemId, same));
    const why = [
      ...(settled ? [] : lineReasons(fill, itemId)),
      ...(!leads || partSettled
        ? []
        : [
            repeatsPage(same.filter((one) => !repeated.has(one.page)))
              ? tp('purchasing.receive.nota.whyRepeats')
              : null,
            typedApart(typed[itemId!], same, qty)
              ? tp('purchasing.receive.nota.whyTyped', { count: qty! })
              : null,
            over ? tp('purchasing.receive.nota.whyOver') : null,
            pricesDiffer ? tp('purchasing.receive.nota.whyPrices') : null,
          ]),
    ].filter((one) => one !== null);
    return {
      ...fill,
      // A pack's price is no piece's.
      unitRp: fill.packs ? null : fill.unitRp,
      number: index + 1,
      itemId,
      partName: part?.name ?? null,
      ordered,
      unordered,
      together: same.length > 1 ? same.map((one) => numberOf.get(one.key)!) : [],
      leads,
      over,
      confirmed: settled || partSettled,
      suggest: null,
      offer: null,
      why,
      check: why.length > 0,
    };
  });
  const now = { ...counts, ...typedNow(typed, match) };
  const missing: NotaMissing[] =
    match === null
      ? []
      : lines
          .filter(
            (line) =>
              !isUnordered(line) &&
              match.fills[line.itemId] === undefined &&
              (stillToCome(line) > 0 || (now[line.itemId] ?? 0) > 0),
          )
          .map((line) => ({ ...line, check: !confirmed.has(missingKey(line.itemId)) }));
  const suggestFor = (row: NotaRow): NotaRow['suggest'] => {
    if (row.itemId !== null || row.confirmed || !(row.unclear || row.sumsOff)) return null;
    const same = missing.filter((line) => stillToCome(line) === row.qty);
    return same.length === 1 ? { itemId: same[0]!.itemId, name: same[0]!.name } : null;
  };
  const suggested = rows.map(suggestFor);
  for (const [index, row] of rows.entries()) {
    const suggest = suggested[index] ?? null;
    const twice =
      suggest !== null && suggested.filter((one) => one?.itemId === suggest.itemId).length > 1;
    rows[index] = { ...row, suggest: twice ? null : suggest };
  }
  const summary: NotaSummary | null =
    match === null
      ? null
      : {
          pages: pages.length,
          lines: rows.length,
          matched: onPart.size,
          toCheck:
            rows.filter((row) => row.check).length + missing.filter((line) => line.check).length,
          totalRp: match.totalRp,
          linesRp: match.linesRp,
          totalOff: match.totalOff,
          discountRp: match.discountRp,
          shippingRp: match.shippingRp,
          outsideRp: rows
            .filter((row) => row.itemId === null)
            .reduce((sum, row) => sum + (row.amountRp ?? 0), 0),
        };
  const shown = pages.map((page, index) => ({
    mediaId: page.mediaId,
    ref: page.ref,
    number: index + 1,
    stage: page.stage,
    poor: poorNota(page),
  }));
  return {
    pages: shown,
    rows,
    missing,
    summary,
    repeat: notaRepeat(pages),
    status: notaStatus(shown, summary, slow),
  };
}

/** A count typed before the part's lines were what they are now, and not what they add up to. */
function typedApart(
  typed: Typed<number> | undefined,
  lines: readonly NotaFill[],
  qty: number | null,
): boolean {
  if (typed === undefined || qty === null || typed.value === qty) return false;
  const keys = lines.map((line) => line.key);
  return stands(typed, keys) && keys.join('+') !== typed.on.join('+');
}

/** What the nota block says and offers, the same on the phone and the PC. */
export interface NotaStatus {
  /** Null while nothing was asked: the block is only the button. */
  readonly text: string | null;
  readonly hint: string | null;
  /** Something stopped it or needs checking: drawn as a warning. */
  readonly problem: boolean;
  /**
   * The one step offered: a first page, another page, asking about unread pages again, or going on
   * without a page that is slow to read.
   */
  readonly action: 'take' | 'add' | 'again' | 'stopWaiting' | null;
}

export function notaStatus(
  pages: readonly (Pick<NotaPage, 'stage'> & { readonly poor?: boolean })[],
  summary: NotaSummary | null,
  slow = false,
): NotaStatus {
  const status = (
    text: string | null,
    problem: boolean,
    action: NotaStatus['action'],
    hint: string | null = null,
  ): NotaStatus => ({ text, hint, problem, action });
  if (pages.length === 0) return status(null, false, 'take');
  const stages = new Set(pages.map((page) => page.stage));
  if (stages.has('reading')) {
    return status(
      tp('purchasing.receive.nota.reading'),
      false,
      slow ? 'stopWaiting' : null,
      tp('purchasing.receive.nota.readingHint'),
    );
  }
  if (stages.has('denied')) return status(tp('purchasing.receive.nota.denied'), true, null);
  if (stages.has('budget')) return status(tp('purchasing.receive.nota.budget'), true, null);
  const unread = pages.flatMap((page, index) =>
    page.stage === 'later' || page.stage === 'stopped' || page.stage === 'unavailable'
      ? [index + 1]
      : [],
  );
  if (unread.length > 0) {
    if (pages.length === 1) {
      return status(
        tp(
          pages[0]!.stage === 'later'
            ? 'purchasing.receive.nota.later'
            : pages[0]!.stage === 'stopped'
              ? 'purchasing.receive.nota.stopped'
              : 'purchasing.receive.nota.unavailable',
        ),
        true,
        'again',
      );
    }
    return status(
      unread.length > NAMED_PAGES
        ? tp('purchasing.receive.nota.notReadMany', { count: unread.length })
        : tp('purchasing.receive.nota.notRead', { pages: listed(unread) }),
      true,
      'again',
    );
  }
  if (summary === null || summary.lines === 0) {
    return status(tp('purchasing.receive.nota.empty'), true, 'add');
  }
  const again = [
    notaEmptyText(pages.map((page) => page.stage)),
    notaPoorText(pages.map((page) => page.poor === true)),
  ].filter((one) => one !== null);
  if (again.length > 0) return status(again.join(' '), true, 'add');
  // Read: the counts are on the filter and the page tabs, so nothing more is said.
  return status(null, false, 'add');
}

/** The label of a status's action. */
export function notaActionLabel(action: NonNullable<NotaStatus['action']>): string {
  return tp(`purchasing.receive.nota.${action}` as const);
}

/** What of a line itself wants a look, in a few words each; none when nothing does. */
function lineReasons(line: NotaFill, itemId: string | null): readonly string[] {
  // What was read comes first: a blurred line on no part is most likely a part read wrong.
  const read = line.unclear
    ? tp('purchasing.receive.nota.whyUnclear')
    : line.sumsOff
      ? tp('purchasing.receive.nota.whySums')
      : itemId === null
        ? tp('purchasing.receive.nota.whyNone')
        : null;
  // Said beside any other reason: it is why the price is left empty.
  const pack = itemId !== null && line.packs ? tp('purchasing.receive.nota.whyPack') : null;
  const why = [read, pack].filter((one) => one !== null);
  return why.length === 0 && line.loose ? [tp('purchasing.receive.nota.whyLoose')] : why;
}

/** That a part's lines add up, and on which of them; null for a part with one line. */
export function notaTogetherText(row: Pick<NotaRow, 'together' | 'leads'>): string | null {
  if (row.together.length === 0) return null;
  return row.leads
    ? tp('purchasing.receive.nota.together', { rows: listed(row.together) })
    : tp('purchasing.receive.nota.togetherOn', { number: row.together[0]! });
}

/** What taking a page away asks first; null while nothing was read off it, so nothing is lost. */
export function removePageCopy(page: {
  readonly number: number;
  readonly stage: NotaPageStage;
}): { readonly title: string; readonly message: string; readonly confirm: string } | null {
  if (page.stage !== 'read') return null;
  return {
    title: tp('purchasing.notaOrder.removeTitle', { number: page.number }),
    message: tp('purchasing.notaOrder.removeMessage'),
    confirm: tp('purchasing.notaOrder.removePage', { number: page.number }),
  };
}

/** How many entries each choice of the review lists: the nota's lines and the parts not on it. */
export function notaFilterLabels(nota: Pick<NotaScan, 'rows' | 'missing' | 'summary'>): {
  readonly all: string;
  readonly check: string;
} {
  return {
    all: tp('purchasing.receive.nota.filterAll', { count: nota.rows.length + nota.missing.length }),
    check: tp('purchasing.receive.nota.filterCheck', { count: nota.summary?.toCheck ?? 0 }),
  };
}

/** What adding a line's part says: the part it plainly is, or that one is still to be picked. */
export function notaAddLabel(row: Pick<NotaRow, 'offer'>): string {
  return row.offer === null
    ? tp('purchasing.receive.add')
    : tp('purchasing.receive.addNamed', { name: row.offer.name });
}

/** What "Sudah benar" settles on a marked row, said for its reason. */
export function notaConfirmLabel(row: Pick<NotaRow, 'itemId' | 'unclear' | 'sumsOff'>): string {
  // A line on no part is settled only by saying it is no part: never by its reading alone.
  if (row.itemId === null) return tp('purchasing.receive.nota.confirmNone');
  if (row.unclear || row.sumsOff) return tp('purchasing.receive.nota.confirmRead');
  return tp('purchasing.receive.nota.confirm');
}

/** What a row's part cell says: its part, "none" once a person said so, else a call to pick. */
export function notaPartText(row: Pick<NotaRow, 'partName' | 'confirmed'>): {
  readonly text: string;
  /** Nobody picked yet: drawn as the thing to do. */
  readonly pick: boolean;
} {
  if (row.partName !== null) return { text: row.partName, pick: false };
  if (row.confirmed) return { text: tp('purchasing.receive.nota.noPart'), pick: false };
  return { text: tp('purchasing.receive.nota.pickTitle'), pick: true };
}

/** How many lines nobody has checked yet, said beside the button that saves; null when none is left. */
export function notaUnchecked(summary: NotaSummary | null): string | null {
  return summary === null || summary.toCheck === 0
    ? null
    : tp('purchasing.receive.nota.unchecked', { count: summary.toCheck });
}

/** What of the nota no price carries, beside the totals: the amount on no part, its discount and ongkir. */
export function notaGap(summary: NotaSummary | null): string | null {
  if (summary === null) return null;
  const parts = [
    notaTotals(summary)?.outside ?? null,
    summary.discountRp > 0
      ? tp('purchasing.receive.nota.discount', { amount: formatMoney(summary.discountRp) })
      : null,
    summary.shippingRp > 0
      ? tp('purchasing.receive.nota.shipping', { amount: formatMoney(summary.shippingRp) })
      : null,
  ].filter((one) => one !== null);
  return parts.length === 0 ? null : parts.join(' · ');
}

/** The nota's printed total, and whether its lines make it; null while no total was read. */
export function notaTotals(summary: NotaSummary | null): {
  readonly total: string;
  /** Null while a line's amount is unread. */
  readonly match: boolean | null;
  /** How far the lines are from the total, said when they are. */
  readonly off: string | null;
  /** What of the nota is on no part of the order, said when some is. */
  readonly outside: string | null;
} | null {
  if (summary === null || summary.totalRp === null) return null;
  const total = formatMoney(summary.totalRp);
  const outside =
    summary.outsideRp > 0
      ? tp('purchasing.receive.nota.outside', { amount: formatMoney(summary.outsideRp) })
      : null;
  if (summary.linesRp === null) return { total, match: null, off: null, outside };
  if (!summary.totalOff) return { total, match: true, off: null, outside };
  return {
    total,
    outside,
    match: false,
    off: tp('purchasing.receive.nota.totalOff', {
      lines: formatMoney(summary.linesRp),
      diff: formatMoney(
        Math.abs(summary.totalRp - summary.linesRp - summary.shippingRp + summary.discountRp),
      ),
    }),
  };
}

/** What is being received, priced: each part's count times its typed price. */
export function receivedRp(
  counts: Readonly<Record<string, number>>,
  prices: Readonly<Record<string, string>>,
): number {
  return Object.entries(counts).reduce(
    (sum, [itemId, qty]) => sum + qty * (Number(prices[itemId] ?? '') || 0),
    0,
  );
}
