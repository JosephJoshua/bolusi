// Stock opname for the browser preview and the PC demo, inside the inventory demo: one open opname
// partly counted (one part from a paper sheet that moved before it was typed in) and one approved in
// the past, kept in memory. Expected stock, differences and adjustments come from the same `stockAt`,
// `adjustmentOf` and `lossValue` the real queries and rules use, so the screens read what they would.
import { OPNAME_USE_KIND, type MovementKind, type OpnameStage } from '../constants.js';
import { foldCost } from '../cost.js';
import type { MovementRow } from '../queries.js';
import { INVENTORY_REFUSALS } from '../rules.js';
import type {
  OpnameApprovalPlan,
  OpnameReview,
  OpnameReviewLine,
  OpnameRow,
  OpnameSheet,
  OpnameSheetLine,
} from './queries.js';
import {
  adjustmentOf,
  latestCounts,
  lossValue,
  movedBetween,
  pendingRecounts,
  stockAt,
  type OpnameCount,
  type OpnameHead,
  type OpnameLine,
  type OpnameRecount,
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
}

type Movement = MovementRow & { readonly at: number };

interface DemoOpname {
  head: OpnameHead;
  readonly counts: OpnameCount[];
  readonly recounts: Map<string, OpnameRecount>;
  readonly sheets: { id: string; printedAt: number; printedBy: string }[];
}

export interface DemoOpnamesOptions {
  readonly now: number;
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
  readonly costOf: (movementId: string) => number | null;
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
    const opname = opnames.find((one) => one.head.id === opnameId);
    if (opname === undefined) {
      throw INVENTORY_REFUSALS.refuse('opnameNotFound', { code: 'ENTITY_NOT_FOUND' });
    }
    return opname;
  };
  const isOpen = (opname: DemoOpname): boolean =>
    opname.head.stage === 'counting' || opname.head.stage === 'submitted';
  const scope = (opname: DemoOpname): DemoItem[] =>
    options
      .items()
      .filter(
        (item) =>
          opname.head.categoryIds === null ||
          (item.categoryId !== null && opname.head.categoryIds.includes(item.categoryId)),
      );
  const movementsOf = (itemId: string): Movement[] =>
    options.movements().filter((m) => m.itemId === itemId);

  const toRow = (opname: DemoOpname): OpnameRow => {
    const latest = latestCounts(opname.counts);
    const counters = [...new Set(opname.counts.map((count) => count.userId))];
    return {
      ...opname.head,
      startedByName: nameOf(opname.head.startedBy),
      closedByName: nameOf(opname.head.closedBy),
      partCount: scope(opname).filter((item) => !item.archived || latest.has(item.id)).length,
      countedCount: latest.size,
      recountCount: pendingRecounts(opname.recounts, latest).length,
      counters: counters.map((userId) => ({ userId, name: nameOf(userId) })),
    };
  };

  const lines = (opname: DemoOpname, uncountedAt: number): OpnameLine[] => {
    const latest = latestCounts(opname.counts);
    const pending = new Set(pendingRecounts(opname.recounts, latest));
    return scope(opname)
      .filter((item) => !item.archived || latest.has(item.id))
      .map((item): OpnameLine => {
        const count = latest.get(item.id) ?? null;
        const moves = movementsOf(item.id);
        const expected = stockAt(moves, count?.countedAt ?? uncountedAt, opname.head.id);
        return {
          itemId: item.id,
          count,
          expected,
          difference: count === null ? null : count.counted - expected,
          movedWhileCounted:
            count !== null && count.sheetId !== null
              ? movedBetween(moves, count.countedAt, count.at)
              : 0,
          recountPending: pending.has(item.id),
        };
      });
  };
  const uncountedAtOf = (opname: DemoOpname): number =>
    opname.head.submittedAt ?? Number.MAX_SAFE_INTEGER;
  const average = (itemId: string): number | null =>
    foldCost(movementsOf(itemId).map((m) => ({ ...m, unitCost: options.costOf(m.id) }))).average;

  const plan = (opname: DemoOpname, missingAsZero: boolean) => {
    const at = uncountedAtOf(opname);
    return lines(opname, at)
      .map((line) => {
        const adjustment = adjustmentOf(line, missingAsZero, Math.min(at, options.clock()));
        return adjustment === null ? null : { itemId: line.itemId, ...adjustment };
      })
      .filter((one) => one !== null);
  };

  const review = (opname: DemoOpname, missingAsZero: boolean): OpnameReview => {
    const costs = options.actor().permissions.includes(P.readCost);
    const byId = new Map(options.items().map((item) => [item.id, item]));
    const reviewLines = lines(opname, uncountedAtOf(opname))
      .filter((line) => line.count !== null || line.expected !== 0 || line.recountPending)
      .map((line): OpnameReviewLine => ({
        itemId: line.itemId,
        name: byId.get(line.itemId)?.name ?? '',
        code: byId.get(line.itemId)?.code ?? null,
        categoryId: byId.get(line.itemId)?.categoryId ?? null,
        counted: line.count?.counted ?? null,
        countedBy: line.count?.userId ?? null,
        countedByName: nameOf(line.count?.userId ?? null),
        countedAt: line.count?.countedAt ?? null,
        fromSheet: line.count?.sheetId !== null && line.count !== null,
        expected: line.expected,
        difference: line.difference,
        movedWhileCounted: line.movedWhileCounted,
        recountPending: line.recountPending,
        unitCost: costs ? average(line.itemId) : null,
      }));
    const adjustments = plan(opname, missingAsZero);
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
      uncountedWithStock: reviewLines.filter((l) => l.counted === null && l.expected !== 0).length,
      lossValue: costs ? lossValue(adjustments, averages) : null,
      gainValue: costs ? gain : null,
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
      const opname = find(input['opnameId']);
      const latest = latestCounts(opname.counts);
      const pending = new Set(pendingRecounts(opname.recounts, latest));
      const sheetLines = scope(opname)
        .filter((item) => !item.archived || latest.has(item.id))
        .map((item): OpnameSheetLine => {
          const count = latest.get(item.id);
          return {
            itemId: item.id,
            name: item.name,
            code: item.code,
            barcode: item.barcode,
            categoryId: item.categoryId,
            archived: item.archived,
            counted: count?.counted ?? null,
            countedBy: count?.userId ?? null,
            countedByName: nameOf(count?.userId ?? null),
            countedAt: count?.countedAt ?? null,
            recount: pending.has(item.id),
            recountFrom: pending.has(item.id)
              ? (opname.recounts.get(item.id)?.fromUser ?? null)
              : null,
          };
        })
        .sort(
          (a, b) =>
            (a.categoryId ?? '').localeCompare(b.categoryId ?? '') || a.name.localeCompare(b.name),
        );
      return page([{ opname: toRow(opname), lines: sheetLines }]);
    },
    opnameSheets: (input) => {
      const opname = find(input['opnameId']);
      return page(
        opname.sheets.map((sheet) => ({
          sheetId: sheet.id,
          opnameId: opname.head.id,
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
      return page([review(find(input['opnameId']), input['missingAsZero'] === true)]);
    },
    opnameApprovalPlan: (input): ReturnType<typeof page<OpnameApprovalPlan>> => {
      require(P.approve);
      const opname = find(input['opnameId']);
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
      numbers += 1;
      const id = options.newId('opname');
      const categoryIds = (input['categoryIds'] as string[] | null) ?? null;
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
        },
        counts: [],
        recounts: new Map(),
        sheets: [],
      });
      return { opnameId: id, opnameNumber: `SO-PC1-${String(numbers).padStart(4, '0')}` };
    },
    printOpnameSheet: (input) => {
      const who = require(P.count);
      const opname = find(input['opnameId']);
      const id = options.newId('sheet');
      opname.sheets.push({ id, printedAt: options.clock(), printedBy: who.userId });
      return { sheetId: id };
    },
    countOpname: (input) => {
      const who = require(P.count);
      remember(who);
      const opname = find(input['opnameId']);
      if (opname.head.stage !== 'counting') throw INVENTORY_REFUSALS.refuse('opnameNotCounting');
      const sheetId = (input['sheetId'] as string | null | undefined) ?? null;
      const sheet = opname.sheets.find((one) => one.id === sheetId);
      const latest = latestCounts(opname.counts);
      const counts = input['counts'] as { itemId: string; counted: number }[];
      const ids: string[] = [];
      for (const count of counts) {
        const recount = opname.recounts.get(count.itemId);
        if (
          recount !== undefined &&
          recount.fromUser === who.userId &&
          pendingRecounts(opname.recounts, latest).includes(count.itemId)
        ) {
          throw INVENTORY_REFUSALS.refuse('recountByOther');
        }
        const at = options.clock();
        const id = options.newId('count');
        ids.push(id);
        opname.counts.push({
          id,
          itemId: count.itemId,
          counted: count.counted,
          countedAt: sheet?.printedAt ?? at,
          sheetId: sheet?.id ?? null,
          userId: who.userId,
          at,
        });
      }
      return { countIds: ids };
    },
    submitOpname: (input) => {
      const who = require(P.count);
      const opname = find(input['opnameId']);
      if (opname.head.stage !== 'counting') throw INVENTORY_REFUSALS.refuse('opnameNotCounting');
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
      const latest = latestCounts(opname.counts);
      for (const itemId of input['itemIds'] as string[]) {
        opname.recounts.set(itemId, {
          itemId,
          askedBy: who.userId,
          askedAt: options.clock(),
          fromUser: latest.get(itemId)?.userId ?? null,
        });
      }
      return { opnameId: opname.head.id };
    },
    approveOpname: (input) => {
      const who = require(P.approve);
      const opname = find(input['opnameId']);
      if (opname.head.stage !== 'submitted') throw INVENTORY_REFUSALS.refuse('opnameNotSubmitted');
      const latest = latestCounts(opname.counts);
      if (pendingRecounts(opname.recounts, latest).length > 0) {
        throw INVENTORY_REFUSALS.refuse('recountPending');
      }
      const missingAsZero = input['missingAsZero'] === true;
      const adjustments = plan(opname, missingAsZero);
      for (const one of adjustments) {
        options.record(one.itemId, 'counted', one.counted - one.expected, {
          counted: one.counted,
          useKind: OPNAME_USE_KIND,
          useId: opname.head.id,
          useLabel: opname.head.opnameNumber,
          at: one.countedAt,
        });
      }
      close(opname, 'approved', who, noteOf(input));
      opname.head = { ...opname.head, missingAsZero };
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
      },
      counts: [],
      recounts: new Map(),
      sheets: [],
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
      },
      counts: [],
      recounts: new Map(),
      sheets: [{ id: 'sheet-1', printedAt: now - 2 * 3_600_000, printedBy: colleague.userId }],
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
          counted: Math.max(0, stockAt(movementsOf(item.id), when, past.head.id)),
          countedAt: when,
          sheetId: null,
          userId: colleague.userId,
          at: when,
        });
      });
    const inScope = scope(open).filter((item) => !item.archived);
    const stock = (itemId: string): number =>
      stockAt(movementsOf(itemId), now - 3_600_000, open.head.id);
    // A sale of the paper-counted part between the sheet's printing and its typing in.
    const paper = inScope[3];
    if (paper !== undefined && stock(paper.id) > 0) {
      options.record(paper.id, 'taken', -1, { at: now - 90 * 60_000, useLabel: 'K7Q-0041' });
    }
    // Counted as the shelf was: the first two right, the third one short.
    inScope.slice(0, 4).forEach((item, at) => {
      const expected =
        at === 3
          ? stockAt(movementsOf(item.id), open.sheets[0]!.printedAt, open.head.id)
          : stock(item.id);
      open.counts.push({
        id: `count-seed-${String(at)}`,
        itemId: item.id,
        counted: at === 2 ? Math.max(0, expected - 1) : expected,
        countedAt: at === 3 ? open.sheets[0]!.printedAt : now - 3_600_000 + at,
        sheetId: at === 3 ? 'sheet-1' : null,
        userId: colleague.userId,
        at: now - 3_600_000 + at,
      });
    });
  };
  seed();

  return { queries, commands };
}
