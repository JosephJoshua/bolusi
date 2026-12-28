// Stock opname for the browser preview and the PC demo, inside the inventory demo: one open opname
// partly counted (one part from a paper sheet that moved before it was typed in) and one approved in
// the past, kept in memory. Expected stock, differences and adjustments come from the same `stockAt`,
// `adjustmentOf` and `lossValue` the real queries and rules use, so the screens read what they would.
import type { MediaRef, ReadCountSheetRes } from '@bolusi/schemas';
import { OPNAME_USE_KIND, type MovementKind, type OpnameStage } from '../constants.js';
import { foldCost, type ConsignmentTerm } from '../cost.js';
import type { MovementRow } from '../queries.js';
import { INVENTORY_REFUSALS } from '../rules.js';
import type { OpnameApprovalPlan, OpnameReview, OpnameRow, OpnameSheet } from './queries.js';
import { reviewed, sheetCounts, toReviewLine, toSheetLine, uncountedParts } from './queries.js';
import {
  adjustmentOf,
  foldOpnameLines,
  inScope,
  latestCounts,
  lossValue,
  unpricedLoss,
  awaitedRecounts,
  listedItems,
  sheetChangedCounts,
  sheetCovers,
  uncountedAtOf,
  stockAt,
  type OpnameCount,
  type OpnameHead,
  type OpnameLine,
  type OpnameRecount,
  type ScopeItem,
} from './state.js';

interface Person {
  readonly userId: string;
  readonly name: string;
}

interface Who extends Person {
  readonly permissions: readonly string[];
}

interface DemoItem {
  readonly id: string;
  readonly name: string;
  readonly code: string | null;
  readonly barcode: string | null;
  readonly categoryId: string | null;
  readonly archived: boolean;
  /** Absent for one the demo has had from the start. */
  readonly createdAt?: number;
}

type Movement = MovementRow & { readonly at: number };

interface DemoOpname {
  head: OpnameHead;
  readonly counts: OpnameCount[];
  readonly recounts: Map<string, OpnameRecount>;
  readonly sheets: { id: string; printedAt: number; printedBy: string }[];
  readonly photos: { readonly photo: MediaRef; readonly by: string }[];
}

export interface DemoOpnamesOptions {
  readonly now: number;
  /** Up to what the acting person may; null for no limit, 0 for not at all. */
  readonly limitOf: (permission: string) => number | null;
  readonly category: (
    categoryId: string | null,
  ) => { readonly name: string; readonly service: boolean } | null;
  readonly storeId: string;
  readonly actor: () => Who;
  readonly require: (permission: string) => Who;
  readonly permissions: {
    readonly count: string;
    readonly manage: string;
    readonly approve: string;
    readonly readCost: string;
  };
  readonly items: () => readonly DemoItem[];
  readonly movements: () => readonly Movement[];
  /** Broken pieces of its Kiriman that nobody has decided on yet. */
  readonly undecided: (itemId: string) => number;
  readonly costOf: (
    movementId: string,
  ) => { readonly unitCost: number; readonly totalCost: number | null } | null;
  /** An item's Titip jual terms, as the shelf keeps them. */
  readonly termsOf: (itemId: string) => readonly ConsignmentTerm[];
  readonly record: (
    itemId: string,
    kind: MovementKind,
    qty: number,
    extra: Partial<MovementRow> & { at: number },
  ) => string;
  /** Who started the seeded opnames, and the colleague who counted them. */
  readonly owner: Person;
  readonly colleague: Person;
  readonly newId: (prefix: string) => string;
  readonly clock: () => number;
}

type Input = Record<string, unknown>;
const page = <T>(rows: readonly T[], nextCursor: string | null = null) => ({ rows, nextCursor });

export function demoOpnames(options: DemoOpnamesOptions) {
  const { require, permissions: P } = options;
  const opnames: DemoOpname[] = [];
  const names = new Map<string, string>();
  const nameOf = (userId: string | null): string | null =>
    userId === null ? null : (names.get(userId) ?? null);
  const remember = (who: Person): void => void names.set(who.userId, who.name);
  remember(options.colleague);
  remember(options.owner);
  let numbers = 2;

  const find = (opnameId: unknown): DemoOpname => {
    const opname = seek(opnameId);
    if (opname === undefined) {
      throw INVENTORY_REFUSALS.refuse('opnameNotFound', { code: 'ENTITY_NOT_FOUND' });
    }
    return opname;
  };
  const seek = (opnameId: unknown): DemoOpname | undefined =>
    opnames.find((one) => one.head.id === opnameId);
  const requireCounting = (opname: DemoOpname): void => {
    if (opname.head.stage !== 'counting') throw INVENTORY_REFUSALS.refuse('opnameNotCounting');
  };
  const isOpen = (opname: DemoOpname): boolean =>
    opname.head.stage === 'counting' || opname.head.stage === 'submitted';
  const scope = (opname: DemoOpname): ScopeItem[] =>
    options
      .items()
      .filter(
        (item) =>
          // Jasa keeps no stock to count.
          options.category(item.categoryId)?.service !== true &&
          inScope(opname.head.categoryIds, item),
      )
      .map((item) => ({ ...item, createdAt: item.createdAt ?? 0 }));
  const listed = (opname: DemoOpname): ScopeItem[] => {
    const items = scope(opname);
    const archived = items.filter((item) => item.archived);
    return listedItems(
      items,
      opname.head,
      latestCounts(opname.counts, null),
      new Map(archived.map((item) => [item.id, movementsOf(item.id)])),
    );
  };
  const movementsOf = (itemId: string): Movement[] =>
    options.movements().filter((m) => m.itemId === itemId);
  /** The moves of each counted part, as the sheet's changed lines read them. */
  const movesOf = (counts: readonly { readonly itemId: string }[]) =>
    new Map(counts.map((count) => [count.itemId, movementsOf(count.itemId)]));

  const adjustedLines = (opname: DemoOpname): Movement[] =>
    options.movements().filter((m) => m.useKind === OPNAME_USE_KIND && m.useId === opname.head.id);

  const toRow = (opname: DemoOpname): OpnameRow => {
    const counters = [...new Set(opname.counts.map((count) => count.userId))];
    return {
      ...opname.head,
      startedByName: nameOf(opname.head.startedBy),
      closedByName: nameOf(opname.head.closedBy),
      partCount: listed(opname).length,
      countedCount: latestCounts(opname.counts, 'stock').size,
      recountCount: awaitedRecounts(opname.recounts, opname.counts, movesOf(opname.counts)).size,
      counters: counters.map((userId) => ({ userId, name: nameOf(userId) })),
      unapplied:
        opname.head.adjusted === null
          ? 0
          : Math.max(0, opname.head.adjusted - adjustedLines(opname).length),
    };
  };

  const lines = (opname: DemoOpname, uncountedAt: number): OpnameLine[] => {
    const itemIds = scope(opname).map((item) => item.id);
    return foldOpnameLines({
      opnameId: opname.head.id,
      itemIds,
      counts: opname.counts,
      recounts: opname.recounts,
      movements: new Map(itemIds.map((itemId) => [itemId, movementsOf(itemId)])),
      uncountedAt,
    });
  };
  const average = (itemId: string): number | null =>
    foldCost(
      movementsOf(itemId).map((m) => ({
        ...m,
        unitCost: options.costOf(m.id)?.unitCost ?? null,
        totalCost: options.costOf(m.id)?.totalCost ?? null,
      })),
      options.termsOf(itemId),
    ).average;

  /** The changes an approval makes; once approved, those it named that were not made. */
  const plan = (opname: DemoOpname, missingAsZero: boolean) => {
    const { head } = opname;
    const at = head.submittedAt ?? head.startedAt;
    const done = head.stage === 'approved' ? adjustedLines(opname) : [];
    return lines(opname, at).flatMap((line) => {
      const adjustment = adjustmentOf(
        line,
        head.stage === 'approved' ? head.missingAsZero : missingAsZero,
        at,
      );
      return adjustment === null ||
        done.some((one) => one.itemId === line.itemId && one.place === line.place)
        ? []
        : [{ itemId: line.itemId, ...adjustment }];
    });
  };
  const adjust = (opname: DemoOpname, adjustments: ReturnType<typeof plan>): void => {
    for (const one of adjustments) {
      options.record(one.itemId, 'counted', one.counted - one.expected, {
        place: one.place,
        counted: one.counted,
        useKind: OPNAME_USE_KIND,
        useId: opname.head.id,
        useLabel: opname.head.opnameNumber,
        at: one.countedAt,
      });
    }
  };

  const review = (opname: DemoOpname, missingAsZero: boolean): OpnameReview => {
    const costs = options.actor().permissions.includes(P.readCost);
    const byId = new Map(options.items().map((item) => [item.id, item]));
    const reviewLines = lines(opname, uncountedAtOf(opname.head))
      .filter(reviewed)
      .map((line) =>
        toReviewLine(line, byId.get(line.itemId), nameOf, costs ? average(line.itemId) : null),
      );
    // As the query: what the approval would write, made since or not.
    const uncountedAt = uncountedAtOf(opname.head);
    const adjustments = lines(opname, uncountedAt).flatMap((line) => {
      const zeroed = opname.head.stage === 'approved' ? opname.head.missingAsZero : missingAsZero;
      const adjustment = adjustmentOf(line, zeroed, uncountedAt);
      return adjustment === null ? [] : [{ itemId: line.itemId, ...adjustment }];
    });
    const averages = new Map(reviewLines.map((line) => [line.itemId, line.unitCost]));
    const gain = adjustments.reduce(
      (sum, one) =>
        one.counted > one.expected
          ? sum + (one.counted - one.expected) * (averages.get(one.itemId) ?? 0)
          : sum,
      0,
    );
    return {
      opname: toRow(opname),
      lines: reviewLines,
      missingQty: adjustments.reduce((sum, a) => sum + Math.max(0, a.expected - a.counted), 0),
      foundQty: adjustments.reduce((sum, a) => sum + Math.max(0, a.counted - a.expected), 0),
      ...uncountedParts(reviewLines),
      lossValue: costs ? lossValue(adjustments, averages) : null,
      unpricedLoss: costs ? unpricedLoss(adjustments, averages) : null,
      gainValue: costs ? gain : null,
      sheetPhotos: opname.photos.map(({ photo, by }) => ({
        mediaId: photo.mediaId,
        ref: {
          kind: 'signed' as const,
          mediaId: photo.mediaId,
          sha256: photo.sha256,
          mime: photo.mime,
        },
        takenAt: photo.capturedAt,
        takenByName: nameOf(by),
      })),
    };
  };

  const close = (opname: DemoOpname, stage: OpnameStage, who: Who, note: string | null): void => {
    opname.head = {
      ...opname.head,
      stage,
      closedBy: who.userId,
      closedAt: options.clock(),
      closeNote: note,
    };
  };
  const noteOf = (input: Input): string | null => {
    const note = typeof input['note'] === 'string' ? input['note'].trim() : '';
    return note === '' ? null : note;
  };

  const queries: Record<string, (input: Input) => unknown> = {
    currentOpname: () => {
      const open = opnames.find(isOpen);
      return page(open === undefined ? [] : [toRow(open)]);
    },
    listOpnames: () =>
      page([...opnames].sort((a, b) => b.head.startedAt - a.head.startedAt).map(toRow)),
    opnameSheet: (input): ReturnType<typeof page<OpnameSheet>> => {
      const opname = seek(input['opnameId']);
      if (opname === undefined) return page([]);
      const counts = sheetCounts(opname.counts);
      const awaited = awaitedRecounts(opname.recounts, opname.counts, movesOf(opname.counts));
      const sheetLines = listed(opname)
        .map((item) =>
          toSheetLine(item, counts, opname.recounts, awaited, nameOf, options.undecided(item.id)),
        )
        .sort(
          (a, b) =>
            // By category, the parts filed under none last.
            Number(a.categoryId === null) - Number(b.categoryId === null) ||
            (options.category(a.categoryId)?.name ?? '').localeCompare(
              options.category(b.categoryId)?.name ?? '',
            ) ||
            a.name.localeCompare(b.name),
        );
      return page([{ opname: toRow(opname), lines: sheetLines }]);
    },
    opnameSheets: (input) => {
      return page(
        [...(seek(input['opnameId'])?.sheets ?? [])].reverse().map((sheet) => ({
          sheetId: sheet.id,
          opnameId: String(input['opnameId']),
          printedAt: sheet.printedAt,
          printedBy: sheet.printedBy,
          printedByName: nameOf(sheet.printedBy),
        })),
      );
    },
    opnameSheetPrint: (input) => {
      const sheet = opnames
        .flatMap((opname) => opname.sheets.map((one) => ({ opname, one })))
        .find(({ one }) => one.id === input['sheetId']);
      return page(
        sheet === undefined
          ? []
          : [
              {
                sheetId: sheet.one.id,
                opnameId: sheet.opname.head.id,
                printedAt: sheet.one.printedAt,
                printedBy: sheet.one.printedBy,
                printedByName: nameOf(sheet.one.printedBy),
              },
            ],
      );
    },
    opnameReview: (input) => {
      require(P.manage);
      const opname = seek(input['opnameId']);
      return page(opname === undefined ? [] : [review(opname, input['missingAsZero'] === true)]);
    },
    opnameApprovalPlan: (input): ReturnType<typeof page<OpnameApprovalPlan>> => {
      require(P.approve);
      const opname = seek(input['opnameId']);
      if (opname === undefined) return page([]);
      return page([
        {
          opnameId: opname.head.id,
          opnameNumber: opname.head.opnameNumber,
          stage: opname.head.stage,
          adjustments: plan(opname, input['missingAsZero'] === true),
        },
      ]);
    },
    nextOpnameNumber: () =>
      page([{ opnameNumber: `SO-PC1-${String(numbers + 1).padStart(4, '0')}` }]),
  };

  const commands: Record<string, (input: Input) => unknown> = {
    startOpname: (input) => {
      const who = require(P.manage);
      remember(who);
      if (opnames.some(isOpen)) throw INVENTORY_REFUSALS.refuse('opnameAlreadyOpen');
      const categoryIds = (input['categoryIds'] as string[] | null) ?? null;
      if (categoryIds?.every((id) => options.category(id) !== null) === false) {
        throw INVENTORY_REFUSALS.refuse('categoryNotFound', { code: 'ENTITY_NOT_FOUND' });
      }
      numbers += 1;
      const id = options.newId('opname');
      opnames.push({
        head: {
          id,
          storeId: options.storeId,
          opnameNumber: `SO-PC1-${String(numbers).padStart(4, '0')}`,
          categoryIds,
          note: noteOf(input),
          stage: 'counting',
          startedBy: who.userId,
          startedAt: options.clock(),
          submittedBy: null,
          submittedAt: null,
          closedBy: null,
          closedAt: null,
          closeNote: null,
          missingAsZero: false,
          adjusted: null,
        },
        counts: [],
        recounts: new Map(),
        sheets: [],
        photos: [],
      });
      return { opnameId: id, opnameNumber: `SO-PC1-${String(numbers).padStart(4, '0')}` };
    },
    printOpnameSheet: (input) => {
      const who = require(P.count);
      const opname = find(input['opnameId']);
      requireCounting(opname);
      const id = options.newId('sheet');
      opname.sheets.push({ id, printedAt: options.clock(), printedBy: who.userId });
      return { sheetId: id };
    },
    countOpname: (input) => {
      const who = require(P.count);
      remember(who);
      const opname = find(input['opnameId']);
      requireCounting(opname);
      const sheetId = (input['sheetId'] as string | null | undefined) ?? null;
      const sheet = opname.sheets.find((one) => one.id === sheetId);
      const counts = input['counts'] as { itemId: string; counted: number; rusak?: boolean }[];
      const inOpname = new Set(scope(opname).map((item) => item.id));
      for (const { itemId } of counts) {
        if (!options.items().some((item) => item.id === itemId)) {
          throw INVENTORY_REFUSALS.refuse('itemNotFound', { code: 'ENTITY_NOT_FOUND' });
        }
        if (!inOpname.has(itemId)) {
          throw INVENTORY_REFUSALS.refuse('notInOpname', { code: 'VALIDATION_FAILED' });
        }
      }
      const ids: string[] = [];
      const awaited = awaitedRecounts(opname.recounts, opname.counts, movesOf(opname.counts));
      for (const count of counts) {
        const at = options.clock();
        const place = count.rusak === true ? 'rusak' : 'stock';
        // As the command: a place sent back since the sheet was printed is counted live.
        const from =
          sheet !== undefined && sheetCovers(sheet.printedAt, awaited.get(count.itemId)?.[place])
            ? sheet
            : null;
        const id = options.newId('count');
        ids.push(id);
        opname.counts.push({
          id,
          itemId: count.itemId,
          place,
          counted: count.counted,
          countedAt: from?.printedAt ?? at,
          sheetId: from?.id ?? null,
          userId: who.userId,
          at,
        });
      }
      for (const photo of (input['photos'] as MediaRef[] | undefined) ?? []) {
        if (!opname.photos.some((one) => one.photo.mediaId === photo.mediaId)) {
          opname.photos.push({ photo, by: who.userId });
        }
      }
      return { countIds: ids };
    },
    submitOpname: (input) => {
      const who = require(P.count);
      const opname = find(input['opnameId']);
      requireCounting(opname);
      const moves = movesOf(opname.counts);
      if (sheetChangedCounts(opname.counts, moves).length > 0) {
        throw INVENTORY_REFUSALS.refuse('sheetChanged');
      }
      if (awaitedRecounts(opname.recounts, opname.counts, moves).size > 0) {
        throw INVENTORY_REFUSALS.refuse('recountPending');
      }
      opname.head = {
        ...opname.head,
        stage: 'submitted',
        submittedBy: who.userId,
        submittedAt: options.clock(),
      };
      return { opnameId: opname.head.id };
    },
    askOpnameRecount: (input) => {
      const who = require(P.manage);
      const opname = find(input['opnameId']);
      if (!isOpen(opname)) throw INVENTORY_REFUSALS.refuse('opnameClosed');
      const latest = latestCounts(opname.counts, null);
      for (const itemId of input['itemIds'] as string[]) {
        opname.recounts.set(itemId, {
          itemId,
          askedBy: who.userId,
          askedAt: options.clock(),
          fromUser: latest.get(itemId)?.userId ?? null,
        });
      }
      // As the applier: a part sent back is counted again, so counting is open again.
      opname.head = {
        ...opname.head,
        stage: 'counting',
        closeNote: noteOf(input) ?? opname.head.closeNote,
      };
      return { opnameId: opname.head.id };
    },
    approveOpname: (input) => {
      const who = require(P.approve);
      const opname = find(input['opnameId']);
      if (opname.head.stage !== 'submitted') throw INVENTORY_REFUSALS.refuse('opnameNotSubmitted');
      if (awaitedRecounts(opname.recounts, opname.counts, movesOf(opname.counts)).size > 0) {
        throw INVENTORY_REFUSALS.refuse('recountPending');
      }
      const limit = options.limitOf(P.approve);
      if (limit !== null && opname.counts.some((count) => count.userId === who.userId)) {
        throw INVENTORY_REFUSALS.refuse('countedInOpname');
      }
      const missingAsZero = input['missingAsZero'] === true;
      const adjustments = plan(opname, missingAsZero);
      const averages = new Map(adjustments.map(({ itemId }) => [itemId, average(itemId)]));
      if (
        limit !== null &&
        (unpricedLoss(adjustments, averages) || lossValue(adjustments, averages) > limit)
      ) {
        throw INVENTORY_REFUSALS.refuse('overStockLossLimit', { code: 'PERMISSION_DENIED' });
      }
      adjust(opname, adjustments);
      close(opname, 'approved', who, noteOf(input));
      opname.head = { ...opname.head, missingAsZero, adjusted: adjustments.length };
      return { opnameId: opname.head.id, adjusted: adjustments.length };
    },
    applyOpname: (input) => {
      const who = require(P.approve);
      const opname = find(input['opnameId']);
      const adjustments = plan(opname, false);
      if (adjustments.length > 0 && opname.head.closedBy !== who.userId) {
        throw INVENTORY_REFUSALS.refuse('opnameNotSubmitted');
      }
      adjust(opname, adjustments);
      return { opnameId: opname.head.id, adjusted: adjustments.length };
    },
    rejectOpname: (input) => {
      const who = require(P.manage);
      const opname = find(input['opnameId']);
      if (!isOpen(opname)) throw INVENTORY_REFUSALS.refuse('opnameClosed');
      close(opname, 'rejected', who, noteOf(input));
      return { opnameId: opname.head.id };
    },
  };

  // The seeds: last month's whole-store count, approved, and this week's LCD and battery count,
  // two parts in and one typed in from paper after a sale.
  const seed = (): void => {
    const { now, colleague } = options;
    const day = 86_400_000;
    const owner = options.owner;
    const past: DemoOpname = {
      head: {
        id: 'opname-past',
        storeId: options.storeId,
        opnameNumber: 'SO-PC1-0001',
        categoryIds: null,
        note: null,
        stage: 'approved',
        startedBy: owner.userId,
        startedAt: now - 30 * day,
        submittedBy: colleague.userId,
        submittedAt: now - 30 * day + 3_600_000,
        closedBy: owner.userId,
        closedAt: now - 30 * day + 7_200_000,
        closeNote: null,
        missingAsZero: false,
        adjusted: 0,
      },
      counts: [],
      recounts: new Map(),
      sheets: [],
      photos: [],
    };
    const open: DemoOpname = {
      head: {
        id: 'opname-open',
        storeId: options.storeId,
        opnameNumber: 'SO-PC1-0002',
        categoryIds: ['cat-lcd', 'cat-bat'],
        note: null,
        stage: 'counting',
        startedBy: owner.userId,
        startedAt: now - 2 * 3_600_000,
        submittedBy: null,
        submittedAt: null,
        closedBy: null,
        closedAt: null,
        closeNote: null,
        missingAsZero: false,
        adjusted: null,
      },
      counts: [],
      recounts: new Map(),
      sheets: [{ id: 'sheet-1', printedAt: now - 2 * 3_600_000, printedBy: colleague.userId }],
      photos: [],
    };
    opnames.push(past, open);
    // Last month's: every part counted, as the shelf was then.
    scope(past)
      .filter((item) => !item.archived)
      .forEach((item, at) => {
        const when = past.head.startedAt + 60_000 + at;
        past.counts.push({
          id: `count-past-${String(at)}`,
          itemId: item.id,
          place: 'stock',
          counted: Math.max(0, stockAt(movementsOf(item.id), when, past.head.id)),
          countedAt: when,
          sheetId: null,
          userId: colleague.userId,
          at: when,
        });
      });
    const openParts = scope(open).filter((item) => !item.archived);
    const stock = (itemId: string): number =>
      stockAt(movementsOf(itemId), now - 3_600_000, open.head.id);
    // A sale of the paper-counted part between the sheet's printing and its typing in.
    const paper = openParts[3];
    if (paper !== undefined && stock(paper.id) > 0) {
      options.record(paper.id, 'taken', -1, { at: now - 90 * 60_000, useLabel: 'K7Q-0041' });
    }
    // Counted as the shelf was: the first two right, the third one short.
    openParts.slice(0, 4).forEach((item, at) => {
      const expected =
        at === 3
          ? stockAt(movementsOf(item.id), open.sheets[0]!.printedAt, open.head.id)
          : stock(item.id);
      open.counts.push({
        id: `count-seed-${String(at)}`,
        itemId: item.id,
        place: 'stock',
        counted: at === 2 ? Math.max(0, expected - 1) : expected,
        countedAt: at === 3 ? open.sheets[0]!.printedAt : now - 3_600_000 + at,
        sheetId: at === 3 ? 'sheet-1' : null,
        userId: colleague.userId,
        at: now - 3_600_000 + at,
      });
    });
  };
  seed();

  /**
   * What the demo's AI reads off a photo of the open opname's printed sheet: its first rows filled
   * in, one written unclearly and one with Rusak pieces, so the review has each case to show.
   */
  const readSheet = (): ReadCountSheetRes | null => {
    const open = opnames.find(isOpen);
    if (open === undefined) return null;
    const sheet = queries['opnameSheet']!({ opnameId: open.head.id }) as {
      rows: readonly OpnameSheet[];
    };
    const lines = sheet.rows[0]?.lines ?? [];
    const rows = lines.slice(0, DEMO_SHEET_ROWS).map((line, index) => ({
      row: index + 1,
      name: line.name,
      count: (index * 7 + 3) % 9,
      damaged: index === 6 ? 1 : null,
      sure: index !== 4,
      top: Math.round(((DEMO_SHEET_TOP + index * DEMO_SHEET_STEP) / DEMO_SHEET_HEIGHT) * 1000),
    }));
    return {
      reading: { reference: open.head.opnameNumber, lines: rows },
      repeatedRows: [],
    };
  };

  return { queries, commands, readSheet };
}

const DEMO_SHEET_ROWS = 14;
const DEMO_SHEET_TOP = 236;
const DEMO_SHEET_STEP = 44;
const DEMO_SHEET_HEIGHT = 1000;

/** A demo count sheet drawn as the filled paper would look, so the review has a page to show. */
export function demoSheetPicture(read: ReadCountSheetRes): string {
  const escape = (text: string): string =>
    text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const rows = read.reading.lines
    .map((line, index) => {
      const y = DEMO_SHEET_TOP + index * DEMO_SHEET_STEP;
      const hand = line.sure ? '' : ' opacity="0.5" filter="url(#smudge)"';
      return [
        `<line x1="30" y1="${y + 16}" x2="730" y2="${y + 16}" stroke="#9aa3b5" stroke-width="0.8"/>`,
        `<text x="56" y="${y + 6}" text-anchor="end">${line.row}</text>`,
        `<text x="76" y="${y + 6}">${escape(line.name)}</text>`,
        `<text x="600" y="${y + 8}" text-anchor="middle" class="hand"${hand}>${line.count ?? ''}</text>`,
        `<text x="690" y="${y + 8}" text-anchor="middle" class="hand">${line.damaged ?? ''}</text>`,
      ].join('');
    })
    .join('');
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="760" height="${DEMO_SHEET_HEIGHT}" viewBox="0 0 760 ${DEMO_SHEET_HEIGHT}">`,
    '<defs><filter id="smudge"><feGaussianBlur stdDeviation="1.8"/></filter></defs>',
    '<style>.hand{font-family:"Comic Sans MS","Segoe Print",cursive;font-size:24px;fill:#1d3fb0}</style>',
    `<rect width="760" height="${DEMO_SHEET_HEIGHT}" fill="#fdfcf8"/>`,
    '<g font-family="Arial, sans-serif" font-size="15" fill="#222">',
    '<text x="40" y="70" font-size="22" font-weight="bold">LEMBAR HITUNG STOK</text>',
    `<text x="720" y="70" font-size="18" text-anchor="end">${escape(read.reading.reference ?? '')}</text>`,
    '<text x="40" y="100" font-size="14">Bolusi Wamena</text>',
    '<line x1="30" y1="180" x2="730" y2="180" stroke="#222" stroke-width="1.5"/>',
    '<text x="56" y="204" text-anchor="end" font-weight="bold">No</text><text x="76" y="204" font-weight="bold">Nama barang</text><text x="600" y="204" text-anchor="middle" font-weight="bold">Jumlah</text><text x="690" y="204" text-anchor="middle" font-weight="bold">Rusak</text>',
    '<line x1="555" y1="185" x2="555" y2="870" stroke="#9aa3b5"/><line x1="645" y1="185" x2="645" y2="870" stroke="#9aa3b5"/>',
    rows,
    '</g></svg>',
  ].join('');
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
