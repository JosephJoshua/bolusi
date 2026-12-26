// "Isi dari foto nota" on Pesanan baru, the same on the phone and the PC: goods bought on the spot
// come with a nota and no order. The pages are photographed, the server's AI reads them, each line
// is matched to a part of Barang (nota-order.ts), the person checks the lines, and they fill the
// order. The pages are kept on the order as it is placed, so Terima barang opens on them and checks
// counts and prices against the same nota. Each app only draws it.
import { PLATFORM_PERMISSION } from '@bolusi/core';
import type { MediaRef, ReadNotaRes } from '@bolusi/schemas';
import { useCallback, useEffect, useRef, useState } from 'react';

import { itemOwnership, ownershipAllows } from '../inventory/ownership-machine.js';
import { OWN_GOODS, type ItemRow } from '../inventory/queries.js';
import { useInventoryRuntime } from '../inventory/runtime.js';
import {
  useActionRunner,
  useCapture,
  usePaperPages,
  type ActionRunner,
  type PaperPage,
} from '../screen-kit/index.js';

import { MAX_NOTA_PAGES, MAX_ORDER_LINES, buysParts } from './constants.js';
import { tp } from './i18n.js';
import { MAX_NOTA_WORD, notaWord } from './nota-match.js';
import {
  chooseNotaOrderItem,
  matchNotaOrder,
  notaOrderLines,
  notaSupplier,
  type NotaOrderItem,
  type NotaOrderLine,
} from './nota-order.js';
import type { DraftLine, OrderDraft } from './order-form.js';
import type { SupplierRow } from './queries.js';
import {
  notaEmptyText,
  notaPoorText,
  notaRepeat,
  poorNota,
  type NotaRepeat,
} from './receive-form.js';
import { usePurchasingRuntime } from './runtime.js';

/** Parts the search offers for a nota line; the best is taken, the rest are there to change to. */
export const NOTA_SEARCH_LIMIT = 8;

/** What the reviewed nota gives the order form. */
export interface NotaOrderResult {
  readonly lines: readonly DraftLine[];
  /** The supplier the nota names, when the list clearly has it; else null. */
  readonly supplierId: string | null;
  /** The pages, to keep on the order as it is placed. */
  readonly photos: readonly MediaRef[];
  /** The lines the person matched to a part by hand: kept as the supplier's words for it. */
  readonly words: readonly { readonly itemId: string; readonly text: string }[];
}

export interface NotaOrderFill {
  readonly runner: ActionRunner;
  /** In the order they were taken. */
  readonly pages: readonly PaperPage<ReadNotaRes>[];
  /** Another page may still be taken. */
  readonly canTake: boolean;
  readonly take: () => void;
  readonly remove: (mediaId: string) => void;
  readonly again: () => void;
  /** The first page that repeats another; null while none does. */
  readonly repeat: NotaRepeat | null;
  /** The lines read so far, matched; the person checks each. */
  readonly lines: readonly NotaOrderLine[];
  /** A page is still being read, or its lines matched. */
  readonly busy: boolean;
  /** The supplier the nota names, when the order has none yet and the list clearly has it. */
  readonly supplier: Pick<SupplierRow, 'id' | 'name'> | null;
  /** Change the part, or leave the line out (null). */
  readonly choose: (key: string, item: NotaOrderItem | null) => void;
  /** The parts that go on the order. */
  readonly ready: number;
  /** The nota's lines that stay out: no part found, or left out. */
  readonly skipped: number;
  readonly result: () => NotaOrderResult;
}

/** Whether "Isi dari foto nota" is offered: a camera, a server to ask, and the AI switch. */
export function useNotaOrderOffered(): boolean {
  const runtime = usePurchasingRuntime();
  return (
    buysParts(runtime) &&
    runtime.capturePhoto !== undefined &&
    runtime.readNota !== undefined &&
    runtime.hasPermission(PLATFORM_PERMISSION.aiScan)
  );
}

const ofRow = (row: ItemRow): NotaOrderItem => ({ id: row.id, name: row.name, pack: row.pack });

/** Parts to change a nota line to, as the person types: the parts list's own search. */
export function useNotaPartSearch(): (typed: string) => Promise<readonly NotaOrderItem[]> {
  const inventory = useInventoryRuntime();
  return useCallback(
    async (typed: string) =>
      typed.trim() === ''
        ? []
        : (
            await inventory.query('listItems', {
              text: typed,
              filter: 'active',
              stockOnly: true,
              // Titip jual is never ordered: its supplier leaves it at the store.
              owner: OWN_GOODS,
              limit: NOTA_SEARCH_LIMIT,
            })
          ).rows.map(ofRow),
    [inventory],
  );
}

/**
 * `supplierId` is the order's supplier when it already has one: the nota's lines are then matched
 * by that supplier's own words first.
 */
export function useNotaOrderFill(supplierId: string | null): NotaOrderFill {
  const runtime = usePurchasingRuntime();
  const inventory = useInventoryRuntime();
  const runner = useActionRunner();
  const { capture } = useCapture(runner);
  const search = useNotaPartSearch();
  const { capturePhoto, readNota } = runtime;
  const paper = usePaperPages(readNota, (result) => result.reading.lines.length === 0);
  const photos = useRef(new Map<string, MediaRef>());
  const [matched, setMatched] = useState<readonly NotaOrderLine[]>([]);
  const [matching, setMatching] = useState(false);
  const [named, setNamed] = useState<Pick<SupplierRow, 'id' | 'name'> | null>(null);
  // The person's own changes, laid again over the match when another page comes in.
  const [picks, setPicks] = useState<
    readonly (readonly [key: string, item: NotaOrderItem | null, bothCame: boolean])[]
  >([]);

  const read = paper.pages.filter((page) => page.result !== null);
  const readKey = read.map((page) => page.mediaId).join(',');
  const pagesRef = useRef(read);
  pagesRef.current = read;

  // Every read page is matched again as one nota, so a part is taken once across its pages.
  useEffect(() => {
    const pages = pagesRef.current;
    if (pages.length === 0) {
      setMatched([]);
      setNamed(null);
      return;
    }
    let live = true;
    setMatching(true);
    void (async () => {
      const results = pages.map((page) => page.result!);
      const suppliers = (await runtime.query('listSuppliers', {})).rows;
      const supplier = supplierId === null ? notaSupplier(results, suppliers) : null;
      const from = supplierId ?? supplier?.id ?? null;
      const words =
        from === null
          ? []
          : (
              await runtime.query('supplierWords', {
                supplierId: from,
                words: [
                  ...new Set(
                    results.flatMap((page) =>
                      page.reading.lines
                        .map((line) => notaWord(line.text))
                        .filter((word) => word !== ''),
                    ),
                  ),
                ],
              })
            ).rows;
      const lines = await matchNotaOrder(results, {
        words: new Map(words.map((row) => [row.word, row.itemId])),
        item: async (itemId) => {
          const row = (await inventory.query('getItem', { itemId })).rows[0];
          return row === undefined || row.archived || !ownershipAllows(itemOwnership(row), 'buy')
            ? null
            : ofRow(row);
        },
        search,
      });
      if (!live) return;
      // A line is known by its photo, so taking a page away never renames the others.
      setMatched(
        lines.map((line) => ({
          ...line,
          key: `${pages[line.page]!.mediaId}:${line.key.split('.')[1]!}`,
        })),
      );
      setNamed(supplier === null ? null : { id: supplier.id, name: supplier.name });
    })()
      .catch(() => undefined)
      .finally(() => {
        if (live) setMatching(false);
      });
    return () => {
      live = false;
    };
    // `pagesRef` follows `readKey`: a new reading, not a stage change, matches again.
  }, [readKey, supplierId, runtime, inventory, search]);

  // In the nota's order, as the order's lines are written.
  const inOrder = picks.reduce(
    (now, [key, item, bothCame]) =>
      now.some((line) => line.key === key) ? chooseNotaOrderItem(now, key, item, bothCame) : now,
    [...matched],
  );
  const ordered = notaOrderLines(inOrder);
  // As shown: where each line stood when it was matched, so none moves while it is changed.
  const lines = attentionFirst(matched).flatMap((first) =>
    inOrder.filter((line) => line.key === first.key),
  );

  const take = (): void => {
    if (capturePhoto === undefined || paper.pages.length >= MAX_NOTA_PAGES) return;
    void capture(() => capturePhoto({ title: tp('purchasing.receive.nota.camera') })).then(
      (captured) => {
        if (captured === undefined || captured === null) return;
        photos.current.set(captured.mediaRef.mediaId, captured.mediaRef);
        paper.add(captured.mediaRef.mediaId, { kind: 'signed', ...captured.mediaRef });
      },
    );
  };

  return {
    runner,
    pages: paper.pages,
    canTake: capturePhoto !== undefined && paper.pages.length < MAX_NOTA_PAGES,
    take,
    remove: (mediaId) => {
      paper.remove(mediaId);
      photos.current.delete(mediaId);
      setPicks((now) => now.filter(([key]) => !key.startsWith(`${mediaId}:`)));
    },
    again: paper.again,
    repeat: notaRepeat(paper.pages),
    lines,
    busy: matching || paper.pages.some((page) => page.stage === 'reading'),
    supplier: supplierId === null ? named : null,
    choose: (key, item) => {
      const bothCame = lines.some((line) => line.key === key && line.repeats);
      setPicks((now) => [...now.filter(([at]) => at !== key), [key, item, bothCame]]);
    },
    ready: ordered.length,
    skipped: lines.filter((line) => !ordered.some((one) => one.itemId === line.item?.id)).length,
    result: () => ({
      lines: ordered,
      supplierId: supplierId === null ? (named?.id ?? null) : null,
      words: lines.flatMap((line) =>
        line.item !== null && picks.some(([key]) => key === line.key)
          ? [{ itemId: line.item.id, text: line.text.slice(0, MAX_NOTA_WORD) }]
          : [],
      ),
      photos: paper.pages.flatMap((page) => {
        const photo = photos.current.get(page.mediaId);
        return photo === undefined ? [] : [photo];
      }),
    }),
  };
}

/**
 * The lines with the ones to look at on top: no part found, then those to check; the rest in the
 * nota's order.
 */
export function attentionFirst(lines: readonly NotaOrderLine[]): readonly NotaOrderLine[] {
  const rank = (line: NotaOrderLine): number => (line.item === null ? 0 : line.check ? 1 : 2);
  return lines
    .map((line, index) => ({ line, index }))
    .sort((a, b) => rank(a.line) - rank(b.line) || a.index - b.index)
    .map(({ line }) => line);
}

/** The nota's lines and pages laid into the order being written; a part already there stays. */
export function fillOrderFromNota(draft: OrderDraft, nota: NotaOrderResult): OrderDraft {
  const have = new Set(draft.lines.map((line) => line.itemId));
  const kept = draft.notaPhotos ?? [];
  const pages = new Set(kept.map((photo) => photo.mediaId));
  return {
    ...draft,
    supplierId: draft.supplierId ?? nota.supplierId,
    lines: [...draft.lines, ...nota.lines.filter((line) => !have.has(line.itemId))].slice(
      0,
      MAX_ORDER_LINES,
    ),
    notaPhotos: [...kept, ...nota.photos.filter((photo) => !pages.has(photo.mediaId))].slice(
      0,
      MAX_NOTA_PAGES,
    ),
    notaWords: [...(draft.notaWords ?? []), ...nota.words].slice(-MAX_ORDER_LINES),
  };
}

/** What the screen says of the reading: still at it, or what stopped it, and whether to try again. */
export interface NotaOrderStatus {
  readonly text: string | null;
  readonly problem: boolean;
  readonly again: (() => void) | null;
}

export function notaOrderStatus(fill: Pick<NotaOrderFill, 'pages' | 'again'>): NotaOrderStatus {
  const has = (stage: PaperPage<ReadNotaRes>['stage']) =>
    fill.pages.some((page) => page.stage === stage);
  if (has('reading')) {
    return { text: tp('purchasing.receive.nota.reading'), problem: false, again: null };
  }
  if (has('denied')) {
    return { text: tp('purchasing.receive.nota.denied'), problem: true, again: null };
  }
  if (has('budget')) return { text: tp('purchasing.notaOrder.budget'), problem: true, again: null };
  if (has('later')) {
    return { text: tp('purchasing.notaOrder.later'), problem: true, again: fill.again };
  }
  if (has('unavailable')) {
    return { text: tp('purchasing.notaOrder.unavailable'), problem: true, again: fill.again };
  }
  const stages = fill.pages.map((page) => page.stage);
  const empty = notaEmptyText(stages);
  if (empty === null && has('empty')) {
    return { text: tp('purchasing.receive.nota.empty'), problem: true, again: null };
  }
  const retake = [empty, notaPoorText(fill.pages.map(poorNota))].filter((one) => one !== null);
  if (retake.length > 0) return { text: retake.join(' '), problem: true, again: null };
  return { text: null, problem: false, again: null };
}

/** What a line shows as its title: its part, or the nota's own words while it has none. */
export function notaOrderLineName(line: NotaOrderLine): string {
  return line.item?.name ?? line.text;
}

/** Under a line with a part: the nota's words and how many pieces it says came. */
export function notaOrderLineSaid(line: NotaOrderLine): string {
  // A count of packs is no count of pieces.
  if (line.packs) return tp('purchasing.receive.nota.lineOnNota', { text: line.text });
  return tp('purchasing.notaOrder.lineQty', { text: line.text, qty: line.qty });
}

/** What a line without a part says: nothing was found, or the person left it out. */
export function notaOrderLineMissing(line: NotaOrderLine): string | null {
  if (line.item !== null) return null;
  return tp(
    line.found === 'none' ? 'purchasing.notaOrder.notFound' : 'purchasing.notaOrder.leftOut',
  );
}

/** Why a line with a part still wants a look; null when it needs none. */
export function notaOrderLineWhy(line: NotaOrderLine): string | null {
  if (!line.check || line.item === null) return null;
  if (line.repeats) return tp('purchasing.receive.nota.whyRepeats');
  // An order holds no price: the pieces are typed on it, and the price as the goods are received.
  if (line.packs) return tp('purchasing.notaOrder.whyPack');
  return tp(
    line.unclear ? 'purchasing.receive.nota.whyUnclear' : 'purchasing.receive.nota.whyLoose',
  );
}

/** The button that fills the order, with how many parts go in. */
export function notaOrderApplyLabel(fill: Pick<NotaOrderFill, 'ready'>): string {
  return fill.ready === 0
    ? tp('purchasing.notaOrder.applyNone')
    : tp('purchasing.notaOrder.apply', { count: fill.ready });
}

/** Said over the button while nota lines stay out, so none is dropped unseen. */
export function notaOrderSkippedNote(fill: Pick<NotaOrderFill, 'skipped'>): string | null {
  return fill.skipped === 0 ? null : tp('purchasing.notaOrder.skipped', { count: fill.skipped });
}
