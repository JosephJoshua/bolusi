// "Isi dari foto nota" on Pesanan baru, the same on the phone and the PC: goods bought on the spot
// come with a nota and no order. The pages are photographed, the server's AI reads them, each line
// is matched to a part of Barang (nota-order.ts), the person checks the lines, and they fill the
// order. The pages are kept on the order as it is placed, so Terima barang opens on them and checks
// counts and prices against the same nota. Each app only draws it.
import { PLATFORM_PERMISSION } from '@bolusi/core';
import type { MediaRef, ReadNotaRes } from '@bolusi/schemas';
import { useEffect, useRef, useState } from 'react';

import {
  useActionRunner,
  useCapture,
  usePaperPages,
  type ActionRunner,
  type PaperPage,
} from '../screen-kit/index.js';

import { MAX_NOTA_PAGES, MAX_ORDER_LINES, buysParts } from './constants.js';
import { tp } from './i18n.js';
import { MAX_NOTA_WORD } from './nota-match.js';
import {
  chooseNotaOrderItem,
  matchNotaOrder,
  notaOrderLines,
  notaSupplier,
  type NotaOrderItem,
  type NotaOrderLine,
} from './nota-order.js';
import { useNotaSources } from './nota-sources.js';
import type { DraftLine, NotaFill, NotaFilled, NotaPick, OrderDraft } from './order-form.js';
import type { SupplierRow } from './queries.js';
import {
  notaEmptyText,
  notaPoorText,
  notaRepeat,
  poorNota,
  type NotaRepeat,
} from './receive-form.js';
import { usePurchasingRuntime } from './runtime.js';

/** What the reviewed nota gives the order form. */
export interface NotaOrderResult {
  readonly lines: readonly DraftLine[];
  /** The supplier the nota names, when the list clearly has it; else null. */
  readonly supplierId: string | null;
  /** The pages, to keep on the order as it is placed. */
  readonly photos: readonly MediaRef[];
  /** The lines the person matched to a part by hand: kept as the supplier's words for it. */
  readonly words: readonly { readonly itemId: string; readonly text: string }[];
  readonly fill: NotaFill;
  /** Every line read, by its words. */
  readonly texts: readonly string[];
  /** The pages read (media ids): only these say what is on them. */
  readonly read: readonly string[];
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
  /**
   * Nothing of the pages can go on the order now (no connection, nothing read, every line left out
   * or every page taken away): the order is typed by hand, with the pages there are kept on it.
   */
  readonly byHand: boolean;
  /** No page is here, and the order had none: taking one is the step. */
  readonly none: boolean;
  /** Something changed since the order was last filled from the nota. */
  readonly changed: boolean;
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

/** The order being written: its supplier's own words match first, and its pages are here already. */
export type NotaOrderDraft = Pick<OrderDraft, 'supplierId' | 'notaPhotos' | 'notaFill'>;

export function useNotaOrderFill(order: NotaOrderDraft): NotaOrderFill {
  const { supplierId } = order;
  const [kept] = useState(() => order.notaPhotos ?? []);
  const [keptPicks] = useState(() => order.notaFill?.picks ?? []);
  const runtime = usePurchasingRuntime();
  const sources = useNotaSources();
  const runner = useActionRunner();
  const { capture } = useCapture(runner);
  const { capturePhoto, readNota } = runtime;
  const paper = usePaperPages(readNota, (result) => result.reading.lines.length === 0);
  const photos = useRef(new Map(kept.map((photo) => [photo.mediaId, photo])));
  const resumed = useRef(false);
  const { add } = paper;
  useEffect(() => {
    if (resumed.current) return;
    resumed.current = true;
    for (const photo of photos.current.values()) add(photo.mediaId, { kind: 'signed', ...photo });
  }, [add]);
  const [matched, setMatched] = useState<readonly NotaOrderLine[]>([]);
  const [matching, setMatching] = useState(false);
  const [named, setNamed] = useState<Pick<SupplierRow, 'id' | 'name'> | null>(null);
  // The person's own changes, laid again over the match when another page comes in.
  const [picks, setPicks] = useState<readonly NotaPick[]>(keptPicks);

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
      const lines = await matchNotaOrder(
        results,
        await sources(
          from,
          results.flatMap((page) => page.reading.lines.map((line) => line.text)),
        ),
      );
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
  }, [readKey, supplierId, runtime, sources]);

  // In the nota's order, as the order's lines are written.
  const inOrder = picks.reduce(
    (now, [key, item, bothCame]) =>
      now.some((line) => line.key === key) ? chooseNotaOrderItem(now, key, item, bothCame) : now,
    [...matched],
  );
  const ordered = notaOrderLines(inOrder);
  // As shown: where each line stood when it was matched, so none moves while it is changed.
  const lines = attentionFirst(matched).flatMap((first) =>
    inOrder
      .filter((line) => line.key === first.key)
      // Matched among the pages read; shown as its place among them all.
      .map((line) => ({
        ...line,
        page: paper.pages.findIndex((page) => page.mediaId === mediaOf(line)),
      })),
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

  const { pages } = paper;
  // Lines never go in while a page is on its way; with none to put in, a page held up is not waited for.
  const reading = pages.some(
    (page) => page.stage === 'reading' && (ordered.length > 0 || page.unsent !== true),
  );
  const busy = matching || reading;
  const none = pages.length === 0 && kept.length === 0;
  return {
    runner,
    pages: paper.pages,
    canTake: capturePhoto !== undefined && paper.pages.length < MAX_NOTA_PAGES,
    take,
    remove: (mediaId) => {
      paper.remove(mediaId);
      photos.current.delete(mediaId);
      setPicks((now) =>
        now.some(([key]) => mediaOf({ key }) === mediaId)
          ? now.filter(([key]) => mediaOf({ key }) !== mediaId)
          : now,
      );
    },
    again: paper.again,
    repeat: notaRepeat(paper.pages),
    lines,
    busy,
    byHand: !busy && ordered.length === 0 && !none,
    none,
    changed:
      picks !== keptPicks ||
      pages.map((page) => page.mediaId).join() !== kept.map((photo) => photo.mediaId).join(),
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
      fill: {
        picks,
        items: ordered.map(({ itemId, qty }) => ({
          itemId,
          qty,
          pages: [...new Set(inOrder.filter((line) => line.item?.id === itemId).map(mediaOf))],
        })),
      },
      texts: lines.map((line) => line.text.slice(0, MAX_NOTA_WORD)),
      read: read.map((page) => page.mediaId),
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

/** The photo a line was read from. */
const mediaOf = (line: Pick<NotaOrderLine, 'key'>): string => line.key.split(':')[0]!;

/**
 * The nota's lines and pages laid into the order being written. The review opened on the pages the
 * order had, so those it ends with are all of them. A part the person typed, changed or took off
 * stays as they left it; one still as the nota put it follows the nota, and goes with the last page
 * that names it.
 */
export function fillOrderFromNota(draft: OrderDraft, nota: NotaOrderResult): OrderDraft {
  const before = new Map((draft.notaFill?.items ?? []).map((item) => [item.itemId, item]));
  const now = new Map(nota.lines.map((line) => [line.itemId, line]));
  const typed = new Set(
    draft.lines.filter((line) => !before.has(line.itemId)).map((line) => line.itemId),
  );
  const here = new Set(nota.photos.map((photo) => photo.mediaId));
  // A page here that was not read this time still stands behind what it filled.
  const stands = ({ itemId, pages }: NotaFilled): boolean =>
    !now.has(itemId) &&
    (pages.length === 0 || pages.some((page) => here.has(page) && !nota.read.includes(page)));
  const lines = draft.lines.flatMap((line) => {
    const was = before.get(line.itemId);
    if (was === undefined || was.pages.length === 0 || stands(was)) return [line];
    const said = now.get(line.itemId);
    if (said === undefined) return [];
    return !line.inPacks && line.qty === was.qty ? [{ ...line, qty: said.qty }] : [line];
  });
  const added = nota.lines.filter((line) => !typed.has(line.itemId) && !before.has(line.itemId));
  const said = new Set(nota.texts);
  return {
    ...draft,
    supplierId: draft.supplierId ?? nota.supplierId,
    lines: [...lines, ...added].slice(0, MAX_ORDER_LINES),
    notaPhotos: nota.photos.slice(0, MAX_NOTA_PAGES),
    notaFill: {
      picks: nota.fill.picks,
      items: [
        ...[...before.values()].filter(stands),
        ...nota.fill.items.map((item) =>
          typed.has(item.itemId) || before.get(item.itemId)?.pages.length === 0
            ? { ...item, pages: [] }
            : item,
        ),
      ],
    },
    notaWords: [
      ...(draft.notaWords ?? []).filter(({ text }) => !said.has(text)),
      ...nota.words,
    ].slice(-MAX_ORDER_LINES),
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
  if (fill.pages.some((page) => page.stage === 'reading' && page.unsent === true)) {
    return { text: tp('purchasing.notaOrder.later'), problem: true, again: null };
  }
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
export function notaOrderApplyLabel(fill: Pick<NotaOrderFill, 'ready' | 'byHand'>): string {
  if (fill.byHand) return tp('purchasing.notaOrder.byHand');
  return fill.ready === 0
    ? tp('purchasing.notaOrder.applyNone')
    : tp('purchasing.notaOrder.apply', { count: fill.ready });
}

/**
 * Said over the button: that the photos are kept when the order is typed by hand, or that nota
 * lines stay out, so none is dropped unseen.
 */
export function notaOrderSkippedNote(
  fill: Pick<NotaOrderFill, 'skipped' | 'byHand' | 'pages'>,
): string | null {
  if (fill.byHand) return fill.pages.length === 0 ? null : tp('purchasing.notaOrder.byHandNote');
  return fill.skipped === 0 ? null : tp('purchasing.notaOrder.skipped', { count: fill.skipped });
}
