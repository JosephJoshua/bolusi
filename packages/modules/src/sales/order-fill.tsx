// "Isi dari pesan", the same on the phone and the PC: a buyer's WhatsApp order pasted as text or
// picked as chat screenshots is read by the server's AI, each line is matched to an item here
// (order-match.ts), the person checks the lines, and they go in the cart together. Each app only
// draws it.
import { PLATFORM_PERMISSION } from '@bolusi/core';
import { joinFactsWhole } from '@bolusi/i18n';
import type { ReadOrderRes } from '@bolusi/schemas';
import { useCallback, useEffect, useRef, useState } from 'react';

import { listInput, NO_FILTER } from '../inventory/list-filter.js';
import type { ItemRow, OptionRow } from '../inventory/queries.js';
import { useInventoryRuntime } from '../inventory/runtime.js';
import {
  capturedThumbnailRef,
  useLive,
  usePaperPages,
  type PaperPage,
  type PaperPageStage,
} from '../screen-kit/index.js';

import { MAX_SALE_QTY } from './constants.js';
import { tsales } from './i18n.js';
import { overStock, shortText } from './pick-stock.js';
import { matchOrder, wordsToLearn, type FoundItem, type OrderFillLine } from './order-match.js';
import type { LearnedWord } from './order-words.js';
import { useSalesRuntime } from './runtime.js';
import type { CartPick, Sale } from './sale.js';

export type { OrderFillLine } from './order-match.js';

/** Items the search offers for a line; the best one is taken, the rest are there to change to. */
export const ORDER_SEARCH_LIMIT = 8;

/** Where reading the pasted text stands. */
export type OrderTextStage = 'idle' | 'reading' | PaperPageStage | 'offline';

export interface OrderFill {
  /** The device may ask the server, and this person may use AI to read. */
  readonly available: boolean;
  readonly text: string;
  readonly setText: (text: string) => void;
  readonly textStage: OrderTextStage;
  /** Read the pasted text; its lines join those already read. */
  readonly readText: () => void;
  /** Screenshots picked, each read as soon as the server has it. Null where none can be picked. */
  readonly shots: {
    readonly pages: readonly PaperPage<ReadOrderRes>[];
    readonly pick: () => void;
    readonly remove: (mediaId: string) => void;
    readonly again: () => void;
  } | null;
  /** The lines read so far, matched; the person checks each. */
  readonly lines: readonly OrderFillLine[];
  /** Something is still being read or matched. */
  readonly busy: boolean;
  /**
   * The lines read so far may go in the cart: a screenshot still on its way holds nothing up, and
   * the note says it stays out.
   */
  readonly canApply: boolean;
  readonly setQty: (key: string, qty: number) => void;
  /** Change the item, or leave the line out (null). */
  readonly choose: (key: string, pick: CartPick | null) => void;
  /** The lines that go in the cart: those with an item. */
  readonly ready: number;
  /** The pieces those lines put in the cart, as the cart counts them. */
  readonly pieces: number;
  /** Put the lines in the cart, learn the words matched by hand, and start over. */
  readonly apply: () => void;
  readonly reset: () => void;
}

const ofRow = (row: ItemRow): FoundItem => ({
  itemId: row.id,
  name: row.name,
  onHand: row.service ? null : row.onHand,
  productId: row.productId,
});

export function useOrderFill(sale: Pick<Sale, 'customer' | 'addLines'>): OrderFill {
  const runtime = useSalesRuntime();
  const inventory = useInventoryRuntime();
  const readOrder = runtime.readOrder;
  const available = readOrder !== undefined && runtime.hasPermission(PLATFORM_PERMISSION.aiScan);
  const [text, setText] = useState('');
  const [textStage, setTextStage] = useState<OrderTextStage>('idle');
  const [lines, setLines] = useState<readonly OrderFillLine[]>([]);
  const [matching, setMatching] = useState(0);
  const nextKey = useRef(0);
  const live = useLive();
  const customerId = sale.customer?.id ?? null;

  const readShot = useCallback(
    (mediaId: string) =>
      readOrder === undefined
        ? Promise.resolve({ kind: 'unavailable' } as const)
        : readOrder({ mediaId }),
    [readOrder],
  );
  const paper = usePaperPages(readShot, (result) => result.reading.lines.length === 0);

  /** Matches one reading's lines and adds them to the review under `source`. */
  const addReading = useCallback(
    async (reading: ReadOrderRes['reading'], source: string): Promise<void> => {
      setMatching((n) => n + 1);
      try {
        const said = reading.lines.map((line) => line.said);
        const learnedRows = (await runtime.query('orderWords', { customerId, said }))
          .rows as readonly LearnedWord[];
        const now = inventory.now?.() ?? Date.now();
        const matched = await matchOrder(
          reading.lines,
          {
            learned: new Map(learnedRows.map((row) => [row.said, row])),
            item: async (itemId) => {
              const row = (await inventory.query('getItem', { itemId })).rows[0] as
                ItemRow | undefined;
              return row === undefined || row.archived ? null : ofRow(row);
            },
            options: async (productId) =>
              (
                (await inventory.query('productOptions', { productIds: [productId] }))
                  .rows as readonly OptionRow[]
              )
                .filter((row) => !row.archived)
                .map(ofRow),
            search: async (typed) =>
              (
                (
                  await inventory.query(
                    'listItems',
                    listInput(NO_FILTER, typed, { offset: 0, limit: ORDER_SEARCH_LIMIT }, now),
                  )
                ).rows as readonly ItemRow[]
              ).map(ofRow),
          },
          () => `${source}:${String((nextKey.current += 1))}`,
        );
        if (live.current) setLines((all) => [...all, ...attentionFirst(matched)]);
      } finally {
        if (live.current) setMatching((n) => n - 1);
      }
    },
    [runtime, inventory, customerId],
  );

  // A screenshot read adds its lines once.
  const matchedShots = useRef(new Set<string>());
  useEffect(() => {
    for (const page of paper.pages) {
      if (page.stage !== 'read' || page.result === null) continue;
      if (matchedShots.current.has(page.mediaId)) continue;
      matchedShots.current.add(page.mediaId);
      void addReading(page.result.reading, page.mediaId);
    }
  }, [paper.pages, addReading]);

  const readText = (): void => {
    const typed = text.trim();
    if (readOrder === undefined || typed === '' || textStage === 'reading') return;
    setTextStage('reading');
    void (async () => {
      let outcome;
      try {
        outcome = await readOrder({ text: typed });
      } catch {
        outcome = { kind: 'notYet' } as const;
      }
      if (!live.current) return;
      if (outcome.kind === 'notYet') {
        setTextStage('offline');
        return;
      }
      if (outcome.kind !== 'read') {
        setTextStage(outcome.kind);
        return;
      }
      if (outcome.result.reading.lines.length === 0) {
        setTextStage('empty');
        return;
      }
      await addReading(outcome.result.reading, 'text');
      // The message stays to check the lines against; reading it again would add them twice.
      if (live.current) setTextStage('read');
    })();
  };

  const pickPhoto = runtime.pickPhoto;
  const shots =
    pickPhoto === undefined
      ? null
      : {
          pages: paper.pages,
          pick: () => {
            void pickPhoto().then((picked) => {
              if (picked === null) return;
              paper.add(picked.mediaRef.mediaId, capturedThumbnailRef(picked.mediaRef));
            });
          },
          remove: (mediaId: string) => {
            paper.remove(mediaId);
            matchedShots.current.delete(mediaId);
            setLines((all) => all.filter((line) => !line.key.startsWith(`${mediaId}:`)));
          },
          again: paper.again,
        };

  const reset = (): void => {
    for (const page of paper.pages) paper.remove(page.mediaId);
    matchedShots.current.clear();
    setLines([]);
    setText('');
    setTextStage('idle');
  };

  const apply = (): void => {
    const chosen = lines.flatMap((line) =>
      line.pick === null ? [] : [{ pick: line.pick, qty: line.qty }],
    );
    if (chosen.length === 0) return;
    sale.addLines(chosen);
    const learn = wordsToLearn(lines);
    // Learning only makes the next order quicker: the cart is filled whether or not it is kept.
    if (learn.length > 0) {
      void runtime.run('learnOrderWords', { customerId, lines: learn }).catch(() => undefined);
    }
    reset();
  };

  const ready = lines.filter((line) => line.pick !== null).length;

  return {
    available,
    text,
    setText: (typed) => {
      setText(typed);
      if (textStage !== 'reading') setTextStage('idle');
    },
    textStage,
    readText,
    shots,
    lines,
    busy:
      textStage === 'reading' ||
      matching > 0 ||
      paper.pages.some((page) => page.stage === 'reading'),
    setQty: (key, qty) =>
      setLines((all) =>
        all.map((line) =>
          line.key === key ? { ...line, qty: Math.max(1, Math.min(MAX_SALE_QTY, qty)) } : line,
        ),
      ),
    choose: (key, pick) =>
      setLines((all) =>
        all.map((line) => (line.key === key ? { ...line, pick, byHand: true } : line)),
      ),
    ready,
    canApply: ready > 0 && matching === 0 && textStage !== 'reading',
    pieces: lines.reduce((sum, line) => sum + (line.pick === null ? 0 : line.qty), 0),
    apply,
    reset,
  };
}

/** Items to change a line to, as the person types: the stock list's own search. */
export function useOrderItemSearch(): (typed: string) => Promise<readonly CartPick[]> {
  const inventory = useInventoryRuntime();
  return useCallback(
    async (typed: string) => {
      const now = inventory.now?.() ?? Date.now();
      const page = await inventory.query(
        'listItems',
        listInput(NO_FILTER, typed, { offset: 0, limit: ORDER_SEARCH_LIMIT }, now),
      );
      return (page.rows as readonly ItemRow[]).map(({ id, name, onHand, service }) => ({
        itemId: id,
        name,
        onHand: service ? null : onHand,
      }));
    },
    [inventory],
  );
}

/** What the screen says of the reading: still at it, or what stopped it, and whether to try again. */
export interface OrderFillStatus {
  readonly text: string | null;
  readonly problem: boolean;
  /** Ask again: the pasted text, the screenshots not read yet, or neither. */
  readonly again: (() => void) | null;
}

export function orderFillStatus(fill: OrderFill): OrderFillStatus {
  const pages = fill.shots?.pages ?? [];
  const has = (stage: OrderTextStage) =>
    fill.textStage === stage || pages.some((page) => page.stage === stage);
  const againShots = fill.shots === null ? null : fill.shots.again;
  if (fill.busy) return { text: tsales('sales.order.reading'), problem: false, again: null };
  if (has('denied')) return { text: tsales('sales.order.denied'), problem: true, again: null };
  if (has('budget')) return { text: tsales('sales.order.budget'), problem: true, again: null };
  if (fill.textStage === 'offline') {
    return { text: tsales('sales.order.offline'), problem: true, again: fill.readText };
  }
  if (has('later')) return { text: tsales('sales.order.later'), problem: true, again: againShots };
  if (has('unavailable')) {
    return {
      text: tsales('sales.order.unavailable'),
      problem: true,
      again: fill.textStage === 'unavailable' ? fill.readText : againShots,
    };
  }
  if (has('empty')) return { text: tsales('sales.order.empty'), problem: true, again: null };
  return { text: null, problem: false, again: null };
}

/** What a line without an item says: left out by the person, some alike, or nothing found. */
export function orderLineMissing(line: OrderFillLine): string {
  if (line.byHand) return tsales('sales.order.leftOut');
  return tsales(line.found === 'unsure' ? 'sales.order.unsure' : 'sales.order.notFound');
}

/** The buyer's words under a line: what they wrote, with the colour and how many. */
export function orderSaidText(line: OrderFillLine): string {
  return line.colour === null
    ? tsales('sales.order.said', { said: line.said, count: line.written })
    : tsales('sales.order.saidColour', {
        said: line.said,
        colour: line.colour,
        count: line.written,
      });
}

/** What this store lacks for a line ("Stok tinggal 2, kurang 1"); null while there is enough. */
export function orderShort(line: OrderFillLine): string | null {
  const onHand = line.pick?.onHand ?? null;
  if (onHand === null || !overStock({ qty: line.qty, onHand })) return null;
  return shortText(onHand, line.qty);
}

/**
 * The button that fills the cart, with how many pieces go in once there are some, and how many of
 * the buyer's lines stay out (nothing found or left out), so none is dropped unseen.
 */
export function orderApplyLabel(fill: Pick<OrderFill, 'pieces'>): string {
  if (fill.pieces === 0) return tsales('sales.order.applyNone');
  return tsales('sales.order.apply', { count: fill.pieces });
}

/** How a line ranks for a look: nothing picked first, then more than stock, then the rest. */
function attentionRank(line: OrderFillLine): number {
  if (line.pick === null) return 0;
  return overStock({ qty: line.qty, onHand: line.pick.onHand }) ? 1 : 2;
}

/**
 * A reading's lines with the ones to look at on top: nothing found, then more than stock; the rest
 * in the buyer's order. Sorted once as they are read, so a line never moves while it is changed.
 */
export function attentionFirst(lines: readonly OrderFillLine[]): readonly OrderFillLine[] {
  return lines
    .map((line, index) => ({ line, index }))
    .sort((a, b) => attentionRank(a.line) - attentionRank(b.line) || a.index - b.index)
    .map(({ line }) => line);
}

/**
 * Said over the button, so a line left out or a screenshot not read yet is never applied unseen:
 * "Tidak ikut masuk: 2 x tg a14.", or how many once there are more than two. A line past stock says so itself.
 */
export function orderNote(fill: Pick<OrderFill, 'lines' | 'shots'>): string | null {
  const skipped = fill.lines.filter((line) => line.pick === null);
  const unread =
    fill.lines.length === 0
      ? 0
      : (fill.shots?.pages ?? []).filter((page) => page.stage !== 'read' && page.stage !== 'empty')
          .length;
  const parts = [
    unread > 0 ? tsales('sales.order.unreadShotNote', { count: unread }) : null,
    skipped.length === 0
      ? null
      : skipped.length > 2
        ? tsales('sales.order.skipNote', { count: skipped.length })
        : tsales('sales.order.skipNames', {
            names: skipped
              .map((line) => `${String(line.written)}\u00a0x\u00a0${line.said}`)
              .join(', '),
          }),
  ].filter((part): part is string => part !== null);
  return parts.length === 0 ? null : `${joinFactsWhole(parts, 24)}.`;
}
