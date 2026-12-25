// The receive form's rules, shared by the phone step and the PC dialog: what came of each part,
// a piece's price, the note, and filling them from photos of the supplier's nota (docs/ai.md).
// A nota of hundreds of lines comes as several printed pages or one long roll folded, so it is a
// photo per page (or fold), each read on its own and matched to the order as one. Each photo is kept
// on the order first, so one taken offline goes up when the device is back; the server reads it,
// the lines are matched to the order's parts here, and the form is only filled: the person checks
// the marked lines beside the page they came from, and saves, as when typing it all.
import { PLATFORM_PERMISSION } from '@bolusi/core';
import { formatMoney } from '@bolusi/i18n';
import type { ReadNotaRes, ThumbnailRef } from '@bolusi/schemas';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useOddCostCheck, type OddCostCheck } from '../inventory/odd-cost-check.js';
import { parseRupiah } from '../shared/rupiah.js';
import { MAX_UNIT_COST } from '../inventory/constants.js';
import { useCapture, type ActionRunner } from '../screen-kit/index.js';
import { useReceiveOrder } from './actions.js';
import { MAX_LINE_QTY, buysParts } from './constants.js';
import { tp } from './i18n.js';
import {
  byPlace,
  doubtful,
  matchNota,
  reassign,
  type NotaFill,
  type NotaMatch,
  type NotaReadOutcome,
} from './nota-match.js';
import { receivedTotal, receiveStart } from './order-form.js';
import { stillToCome, type OrderDetailRow, type OrderLineRow } from './queries.js';
import { usePurchasingRuntime } from './runtime.js';

/** How often a kept photo is asked about while the server does not have it yet. */
export const NOTA_POLL_MS = 5_000;
/** How many times before the form says the photo will be read once the device is online. */
export const NOTA_POLLS = 24;

/** Where one page's reading stands. */
export type NotaPageStage =
  | 'reading'
  | 'read'
  /** The model found no item lines: not a nota, or too unclear to read. */
  | 'empty'
  /** The server has not got the photo in the wait: it is kept on the order, to read again later. */
  | 'later'
  | 'budget'
  | 'unavailable'
  | 'denied';

export interface NotaPage {
  readonly mediaId: string;
  readonly ref: ThumbnailRef;
  /** From 1, in the order the pages were taken. */
  readonly number: number;
  readonly stage: NotaPageStage;
}

/** One line read off the nota, where it is, and the part it fills. */
export interface NotaRow extends NotaFill {
  /** From 1, across every page, as the table numbers it. */
  readonly number: number;
  /** The order's part it fills, or null when it is no part of this order. */
  readonly itemId: string | null;
  readonly partName: string | null;
  /** How many of its part are still to come on the order, or null when it is on no part. */
  readonly ordered: number | null;
  /** The nota bills more of its part than is still to come. */
  readonly over: boolean;
  /** A person said the line is right as it is (on no part, when `itemId` is null). */
  readonly confirmed: boolean;
  /**
   * For a line read unclearly that is on no part and nobody settled: the ordered part it most
   * likely is, the one part no line took whose count still to come is the line's. A line read
   * clearly that matched nothing is offered no part; nor is a part offered on two lines.
   */
  readonly suggest: { readonly itemId: string; readonly name: string } | null;
  /** Read unclearly, sums off, a loose match, on no part or over the order, and nobody has said
   * it is right. */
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

export interface NotaScan {
  readonly status: NotaStatus;
  readonly pages: readonly NotaPage[];
  /** Every line read, page by page, top to bottom; empty until a page is read. */
  readonly rows: readonly NotaRow[];
  /** Parts still to come that no nota line fills: they start at 0. */
  readonly missing: readonly NotaMissing[];
  readonly summary: NotaSummary | null;
  /** Photograph a page of the nota, keep it on the order and read it. */
  readonly take: () => void;
  /** Ask again about the pages not read yet. */
  readonly again: () => void;
  /** Put a nota line on a part of the order, or on none. */
  readonly assign: (key: string, itemId: string | null) => void;
  /** The person looked at a marked line (or a missing part, by `missingKey`) and it is right. */
  readonly confirm: (key: string) => void;
  /** Take back a `confirm`. */
  readonly unconfirm: (key: string) => void;
}

export interface ReceiveForm {
  readonly runner: ActionRunner;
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
  /** Which prices stand far from the last ones. */
  readonly odd: OddCostCheck;
  readonly save: () => void;
  /** Filling from the nota; null when this person or device cannot (no AI switch, no camera). */
  readonly nota: NotaScan | null;
}

interface PageState {
  readonly mediaId: string;
  readonly ref: ThumbnailRef;
  readonly stage: NotaPageStage;
  readonly result: ReadNotaRes | null;
}

/** A page not read (yet) adds no lines but keeps its place, so line keys never shift. */
const UNREAD: ReadNotaRes = {
  reading: { supplier: null, number: null, date: null, lines: [], totalRp: null },
  lineChecks: [],
  totalCheck: null,
};

export function useReceiveForm(order: OrderDetailRow, onDone: () => void): ReceiveForm {
  const runtime = usePurchasingRuntime();
  const { runner, save: saveReceipt } = useReceiveOrder(order, onDone);
  const { capture } = useCapture(runner);
  const [start] = useState(() => receiveStart(order));
  const [counts, setCounts] = useState(start);
  const [prices, setPrices] = useState<Readonly<Record<string, string>>>({});
  const [note, setNote] = useState('');
  const [pages, setPages] = useState<readonly PageState[]>([]);
  const [match, setMatch] = useState<NotaMatch | null>(null);
  const [confirmed, setConfirmed] = useState<ReadonlySet<string>>(new Set());

  const odd = useOddCostCheck(
    order.lines.map((line) => ({
      itemId: line.itemId,
      name: line.name,
      unitCost:
        (counts[line.itemId] ?? 0) > 0
          ? parseRupiah(prices[line.itemId] ?? '', MAX_UNIT_COST)
          : null,
    })),
  );

  const { capturePhoto, readNota } = runtime;
  const buys = buysParts(runtime);
  const offered =
    buys &&
    capturePhoto !== undefined &&
    readNota !== undefined &&
    runtime.hasPermission(PLATFORM_PERMISSION.aiScan);

  const lines = useRef(order.lines);
  lines.current = order.lines;
  const words = useRef(order.supplierWords);
  words.current = order.supplierWords;
  // The person's own picks, laid again over the match when another page comes in.
  const picks = useRef<(readonly [string, string | null])[]>([]);
  // Each page asks on its own; a newer ask about a page, or leaving the form, stops the older one.
  const asking = useRef(
    new Map<string, { token: number; timer: ReturnType<typeof setTimeout> | null }>(),
  );
  const nextToken = useRef(0);
  useEffect(
    () => () => {
      for (const ask of asking.current.values()) if (ask.timer !== null) clearTimeout(ask.timer);
      asking.current.clear();
    },
    [],
  );

  const setStage = (mediaId: string, stage: NotaPageStage, result: ReadNotaRes | null = null) =>
    setPages((now) =>
      now.map((page) => (page.mediaId === mediaId ? { ...page, stage, result } : page)),
    );

  const read = useCallback(
    (mediaId: string) => {
      if (readNota === undefined) return;
      const before = asking.current.get(mediaId);
      if (before?.timer != null) clearTimeout(before.timer);
      const token = (nextToken.current += 1);
      asking.current.set(mediaId, { token, timer: null });
      setStage(mediaId, 'reading');
      const ask = async (left: number): Promise<void> => {
        let outcome: NotaReadOutcome;
        try {
          outcome = await readNota(mediaId);
        } catch {
          outcome = { kind: 'notYet' };
        }
        if (asking.current.get(mediaId)?.token !== token) return;
        if (outcome.kind === 'notYet') {
          if (left <= 1) setStage(mediaId, 'later');
          else {
            asking.current.set(mediaId, {
              token,
              timer: setTimeout(() => void ask(left - 1), NOTA_POLL_MS),
            });
          }
          return;
        }
        if (outcome.kind !== 'read') setStage(mediaId, outcome.kind);
        else if (outcome.result.reading.lines.length === 0) setStage(mediaId, 'empty');
        else setStage(mediaId, 'read', outcome.result);
      };
      void ask(NOTA_POLLS);
    },
    [readNota],
  );

  const addPage = useCallback(
    (mediaId: string, ref: ThumbnailRef) => {
      setPages((now) =>
        now.some((page) => page.mediaId === mediaId)
          ? now
          : [...now, { mediaId, ref, stage: 'reading', result: null }],
      );
      read(mediaId);
    },
    [read],
  );

  // Photos kept since the last delivery were taken here before and not received yet (the form was
  // left while they waited): they are this nota's pages. The server keeps each reading, so none is
  // paid for twice.
  const resumed = useRef(false);
  useEffect(() => {
    if (resumed.current || !offered) return;
    resumed.current = true;
    const lastReceipt = order.receipts[0]?.at ?? 0;
    const kept = order.notaPhotos.filter((photo) => photo.addedAt > lastReceipt).reverse();
    for (const photo of kept) addPage(photo.mediaId, photo.ref);
  }, [addPage, offered, order.notaPhotos, order.receipts]);

  // A count or price the model could not read stays as it was.
  const fillPart = useCallback((itemId: string, line: NotaFill) => {
    if (line.qty !== null) setCounts((now) => ({ ...now, [itemId]: clampQty(line.qty!) }));
    if (line.unitRp !== null && line.unitRp > 0 && line.unitRp <= MAX_UNIT_COST) {
      setPrices((now) => ({ ...now, [itemId]: String(line.unitRp) }));
    }
  }, []);

  // Once no page is still being read, the read pages are matched as one nota and fill the form. A
  // part the nota does not list did not come: it starts at 0, so stock is never added for what the
  // supplier did not bill.
  const reading = pages.some((page) => page.stage === 'reading');
  const readKey = pages.map((page) => (page.result === null ? '-' : page.mediaId)).join(',');
  useEffect(() => {
    if (reading || !pages.some((page) => page.result !== null)) return;
    const base = matchNota(
      lines.current,
      pages.map((page) => page.result ?? UNREAD),
      words.current,
    );
    const next = picks.current.reduce((now, [key, itemId]) => reassign(now, key, itemId), base);
    setMatch(next);
    setCounts((now) =>
      Object.fromEntries(
        lines.current.map((line) => [
          line.itemId,
          next.fills[line.itemId] === undefined ? 0 : (now[line.itemId] ?? 0),
        ]),
      ),
    );
    for (const [itemId, line] of Object.entries(next.fills)) fillPart(itemId, line);
    // `pages` is read through `readKey`: a new reading, not a stage change, matches again.
  }, [reading, readKey, fillPart]);

  const take = (): void => {
    if (capturePhoto === undefined) return;
    void capture(() => capturePhoto({ title: tp('purchasing.receive.nota.camera') })).then(
      async (captured) => {
        if (captured === undefined || captured === null) return;
        const kept = await runner.run(() =>
          runtime.run('addNotaPhoto', { orderId: order.id, photo: captured.mediaRef }),
        );
        if (kept !== undefined) {
          addPage(captured.mediaRef.mediaId, { kind: 'signed', ...captured.mediaRef });
        }
      },
    );
  };

  const assign = (key: string, itemId: string | null): void => {
    if (match === null) return;
    const next = reassign(match, key, itemId);
    if (next === match) return;
    picks.current = [...picks.current, [key, itemId]];
    setMatch(next);
    // "None", picked by a person, is that line settled.
    if (itemId === null) setConfirmed((now) => new Set([...now, key]));
    // A part that lost its line is no longer on the nota; the part that took it is filled by it.
    for (const [part, fill] of Object.entries(match.fills)) {
      if (next.fills[part]?.key !== fill.key) setCounts((now) => ({ ...now, [part]: 0 }));
    }
    if (itemId !== null) fillPart(itemId, next.fills[itemId]!);
  };

  const view = useMemo(
    () => notaView(order.lines, pages, match, confirmed),
    [order.lines, pages, match, confirmed],
  );

  const nota: NotaScan | null = offered
    ? {
        ...view,
        take,
        again: () => {
          for (const page of pages) {
            if (page.stage === 'later' || page.stage === 'unavailable') read(page.mediaId);
          }
        },
        assign,
        confirm: (key) => setConfirmed((now) => new Set([...now, key])),
        unconfirm: (key) => setConfirmed((now) => new Set([...now].filter((one) => one !== key))),
      }
    : null;

  return {
    runner,
    counts,
    setCount: (itemId, qty) => setCounts((now) => ({ ...now, [itemId]: qty })),
    prices,
    setPrice: (itemId, digits) => setPrices((now) => ({ ...now, [itemId]: digits })),
    pricesShown: buys,
    note,
    setNote,
    total: receivedTotal(counts),
    dirty:
      JSON.stringify(counts) !== JSON.stringify(start) ||
      note !== '' ||
      pages.length > 0 ||
      Object.values(prices).some((digits) => digits !== ''),
    // The nota line each part was received by becomes the supplier's words for it.
    odd,
    save: () => {
      if (!odd.passes()) return;
      saveReceipt(
        counts,
        note,
        prices,
        match === null
          ? []
          : Object.entries(match.fills).map(([itemId, line]) => ({ itemId, text: line.text })),
      );
    },
    nota,
  };
}

function clampQty(qty: number): number {
  return Math.min(Math.max(Math.trunc(qty), 0), MAX_LINE_QTY);
}

/** What the screens draw of the nota: its pages, its lines as rows, and where it stands. */
export function notaView(
  lines: readonly OrderLineRow[],
  pages: readonly Pick<PageState, 'mediaId' | 'ref' | 'stage'>[],
  match: NotaMatch | null,
  confirmed: ReadonlySet<string>,
): Pick<NotaScan, 'status' | 'pages' | 'rows' | 'missing' | 'summary'> {
  const onPart = new Map(
    Object.entries(match?.fills ?? {}).map(([itemId, fill]) => [fill.key, itemId]),
  );
  const rows: NotaRow[] =
    match === null
      ? []
      : [...Object.values(match.fills), ...match.extra].sort(byPlace).map((fill, index) => {
          const itemId = onPart.get(fill.key) ?? null;
          const part = lines.find((line) => line.itemId === itemId);
          const ordered = part === undefined ? null : stillToCome(part);
          const over = ordered !== null && fill.qty !== null && fill.qty > ordered;
          return {
            ...fill,
            number: index + 1,
            itemId,
            partName: part?.name ?? null,
            ordered,
            over,
            confirmed: confirmed.has(fill.key),
            suggest: null,
            check: (doubtful(fill) || itemId === null || over) && !confirmed.has(fill.key),
          };
        });
  const missing: NotaMissing[] =
    match === null
      ? []
      : lines
          .filter((line) => match.fills[line.itemId] === undefined && stillToCome(line) > 0)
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
  return {
    pages: pages.map((page, index) => ({
      mediaId: page.mediaId,
      ref: page.ref,
      number: index + 1,
      stage: page.stage,
    })),
    rows,
    missing,
    summary,
    status: notaStatus(pages, summary),
  };
}

/** What the nota block says and offers, the same on the phone and the PC. */
export interface NotaStatus {
  /** Null while nothing was asked: the block is only the button. */
  readonly text: string | null;
  readonly hint: string | null;
  /** Something stopped it or needs checking: drawn as a warning. */
  readonly problem: boolean;
  /** The one step offered: a first page, another page, or asking about unread pages again. */
  readonly action: 'take' | 'add' | 'again' | null;
}

export function notaStatus(
  pages: readonly Pick<PageState, 'stage'>[],
  summary: NotaSummary | null,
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
      null,
      tp('purchasing.receive.nota.readingHint'),
    );
  }
  if (stages.has('denied')) return status(tp('purchasing.receive.nota.denied'), true, null);
  if (stages.has('budget')) return status(tp('purchasing.receive.nota.budget'), true, null);
  const unread = pages.flatMap((page, index) =>
    page.stage === 'later' || page.stage === 'unavailable' ? [index + 1] : [],
  );
  if (unread.length > 0) {
    if (pages.length === 1) {
      return status(
        tp(
          pages[0]!.stage === 'later'
            ? 'purchasing.receive.nota.later'
            : 'purchasing.receive.nota.unavailable',
        ),
        true,
        'again',
      );
    }
    return status(
      tp('purchasing.receive.nota.notRead', { pages: unread.join(', ') }),
      true,
      'again',
    );
  }
  if (summary === null || summary.lines === 0) {
    return status(tp('purchasing.receive.nota.empty'), true, 'add');
  }
  // Read: the counts are on the filter and the page tabs, so nothing more is said.
  return status(null, false, 'add');
}

/** The label of a status's action. */
export function notaActionLabel(action: NonNullable<NotaStatus['action']>): string {
  return tp(`purchasing.receive.nota.${action}` as const);
}

/** Why a row is marked, in a few words: no part, read unclearly, or only a loose match. */
export function notaRowReason(
  row: Pick<NotaRow, 'itemId' | 'unclear' | 'sumsOff' | 'loose' | 'over'>,
): string {
  // What was read comes first: a blurred line on no part is most likely a part read wrong.
  if (row.unclear) return tp('purchasing.receive.nota.whyUnclear');
  if (row.sumsOff) return tp('purchasing.receive.nota.whySums');
  if (row.itemId === null) return tp('purchasing.receive.nota.whyNone');
  if (row.over) return tp('purchasing.receive.nota.whyOver');
  return tp('purchasing.receive.nota.whyLoose');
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

/** What is left before the nota is settled, beside the totals: the amount on no part, the lines unchecked. */
export function notaGap(summary: NotaSummary | null): string | null {
  if (summary === null) return null;
  const toCheck = summary.toCheck;
  const parts = [
    notaTotals(summary)?.outside ?? null,
    summary.discountRp > 0
      ? tp('purchasing.receive.nota.discount', { amount: formatMoney(summary.discountRp) })
      : null,
    summary.shippingRp > 0
      ? tp('purchasing.receive.nota.shipping', { amount: formatMoney(summary.shippingRp) })
      : null,
    toCheck > 0 ? tp('purchasing.receive.nota.unchecked', { count: toCheck }) : null,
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
