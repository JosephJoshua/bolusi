// Stock opname's tasks on the phone and the PC: starting one, ending the counting, asking for a
// recount, approving and cancelling, and the phone's count of one part. Saving counts as they are
// typed on the PC sheet lives in `count-saver.tsx`.
// The screens only draw them.
import { NO_SYNONYMS } from '@bolusi/core';
import { formatMoney } from '@bolusi/i18n';
import { useState } from 'react';

import {
  useActionRunner,
  type ActionRunner,
  type DocumentPrinter,
} from '../../screen-kit/index.js';

import { INVENTORY_PERMISSION } from '../constants.js';
import { ti } from '../i18n.js';
import { useInventoryQuery, useInventoryRuntime } from '../runtime.js';
import type { CategoryRow } from '../queries.js';
import { opnameSheetDocument } from './print.js';
import type { OpnameReview, OpnameRow, OpnameSheetLine } from './queries.js';
import {
  EMPTY_START,
  approveProblem,
  canStart,
  startChanged,
  startInput,
  startableCategories,
  sheetFilterCount,
  sheetLinesShown,
  sheetNumbers,
  type ApproveProblem,
  type SheetFilter,
  type StartDraft,
  reviewLineKey,
} from './view.js';

export interface StartOpnameForm {
  readonly runner: ActionRunner;
  readonly draft: StartDraft;
  readonly setDraft: (draft: StartDraft) => void;
  readonly toggleCategory: (categoryId: string) => void;
  /** The categories that can be counted, once read. */
  readonly categories: readonly CategoryRow[];
  readonly ready: boolean;
  readonly dirty: boolean;
  readonly start: () => void;
}

export function useStartOpname(onDone: (opnameId: string) => void): StartOpnameForm {
  const runtime = useInventoryRuntime();
  const runner = useActionRunner();
  const [draft, setDraft] = useState<StartDraft>(EMPTY_START);
  const categories = useInventoryQuery(
    async (rt) => startableCategories((await rt.query('listCategories', {})).rows),
    'opname.start.categories',
  );
  return {
    runner,
    draft,
    setDraft,
    toggleCategory: (categoryId) =>
      setDraft((now) => ({
        ...now,
        categoryIds: now.categoryIds.includes(categoryId)
          ? now.categoryIds.filter((id) => id !== categoryId)
          : [...now.categoryIds, categoryId],
      })),
    categories: categories.status === 'ready' ? categories.data : [],
    ready: canStart(draft),
    dirty: startChanged(draft),
    start: () => {
      void runner
        .run(async () => (await runtime.run('startOpname', startInput(draft))).opnameId)
        .then((opnameId) => {
          if (opnameId !== undefined) onDone(opnameId);
        });
    },
  };
}

/** Ends the counting so the opname can be reviewed. */
export function useSubmitOpname(
  opnameId: string,
  onDone: () => void,
): { readonly runner: ActionRunner; readonly submit: () => void } {
  const runtime = useInventoryRuntime();
  const runner = useActionRunner();
  return {
    runner,
    submit: () => {
      void runner
        .run(() => runtime.run('submitOpname', { opnameId }))
        .then((result) => {
          if (result !== undefined) onDone();
        });
    },
  };
}

/** The last question before counting ends: what is still uncounted, or the recounts that block it. */
export function submitQuestion(
  opname: Pick<OpnameRow, 'partCount' | 'countedCount' | 'recountCount'>,
): { readonly message: string; readonly blocked: boolean } {
  if (opname.recountCount > 0) {
    return {
      message: ti('inventory.opname.submit.recount', { count: opname.recountCount }),
      blocked: true,
    };
  }
  const left = opname.partCount - opname.countedCount;
  return {
    message:
      left > 0
        ? ti('inventory.opname.submit.message', { count: left })
        : ti('inventory.opname.submit.messageAll'),
    blocked: false,
  };
}

/**
 * Saves one part's count, as the phone counts: a number for one part at a time, then on to the
 * next. Counts from a paper sheet carry it, so they are judged as of its printing.
 */
export function useCountPart(
  opnameId: string,
  sheetId: string | null,
): {
  readonly runner: ActionRunner;
  /** Saves the part's stock count and its Rusak count, each unless null (nothing new counted). */
  readonly save: (
    itemId: string,
    counted: number | null,
    rusak: number | null,
    onDone: () => void,
  ) => void;
} {
  const runtime = useInventoryRuntime();
  const runner = useActionRunner();
  return {
    runner,
    save: (itemId, counted, rusak, onDone) => {
      const counts = [
        ...(counted === null ? [] : [{ itemId, counted }]),
        ...(rusak === null ? [] : [{ itemId, counted: rusak, rusak: true }]),
      ];
      if (counts.length === 0) {
        onDone();
        return;
      }
      void runner
        .run(() => runtime.run('countOpname', { opnameId, sheetId, counts }))
        .then((result) => {
          if (result !== undefined) onDone();
        });
    },
  };
}

interface NotedAction {
  readonly runner: ActionRunner;
  readonly note: string;
  readonly setNote: (note: string) => void;
  readonly dirty: boolean;
  readonly save: () => void;
}

/** Sends some parts back to be counted again, with a note for the counters. */
export function useAskOpnameRecount(
  opnameId: string,
  itemIds: readonly string[],
  onDone: () => void,
): NotedAction {
  const runtime = useInventoryRuntime();
  const runner = useActionRunner();
  const [note, setNote] = useState('');
  return {
    runner,
    note,
    setNote,
    dirty: note.trim() !== '',
    save: () => {
      void runner
        .run(() => runtime.run('askOpnameRecount', { opnameId, itemIds: [...itemIds], note }))
        .then((result) => {
          if (result !== undefined) onDone();
        });
    },
  };
}

/** Cancels an opname without changing any stock. */
export function useRejectOpname(opnameId: string, onDone: () => void): NotedAction {
  const runtime = useInventoryRuntime();
  const runner = useActionRunner();
  const [note, setNote] = useState('');
  return {
    runner,
    note,
    setNote,
    dirty: note.trim() !== '',
    save: () => {
      void runner
        .run(() => runtime.run('rejectOpname', { opnameId, note }))
        .then((result) => {
          if (result !== undefined) onDone();
        });
    },
  };
}

/** Why this person cannot approve the opname now. */
export type ApproveBlock = ApproveProblem | 'ownCount' | 'overLimit';

export interface ApproveOutlook {
  readonly review: OpnameReview | null;
  /** Lines whose stock follows what was counted. */
  readonly adjusted: number;
  /** Parts nobody counted whose stock becomes 0. */
  readonly zeroed: number;
  /** Parts whose Rusak pieces nobody counted, which become 0 too. */
  readonly zeroedRusak: number;
  /** The names of the parts sent back that the same person counted again. */
  readonly sameCounter: readonly string[];
}

export interface ApproveOpnameForm extends NotedAction {
  readonly missingAsZero: boolean;
  readonly setMissingAsZero: (missingAsZero: boolean) => void;
  /** What approving would do, once read. */
  readonly outlook: ApproveOutlook | null;
  /** This person's loss limit; null for no limit (the owner). */
  readonly limit: number | null;
  /**
   * What approving still depends on, said before it is pressed: the worth of the missing pieces is
   * not readable here, so the server checks the limit; or some of them have no buy price.
   */
  readonly caution: 'serverJudges' | 'unpriced' | null;
  readonly blocked: ApproveBlock | null;
}

/**
 * What approving does, in words, and what to stop at first: stock set to 0 without a count, then
 * what is not known here. A recount no second person made comes first.
 */
export function approveText(form: Pick<ApproveOpnameForm, 'outlook' | 'caution' | 'limit'>): {
  readonly adjust: string | null;
  readonly warning: string | null;
} {
  const { adjusted, zeroed, zeroedRusak, sameCounter } = form.outlook ?? {
    adjusted: 0,
    zeroed: 0,
    zeroedRusak: 0,
    sameCounter: [],
  };
  const warnings = [
    ...(sameCounter.length === 0
      ? []
      : sameCounter.length === 1
        ? [ti('inventory.opname.approve.sameCounterOne', { name: sameCounter[0]! })]
        : [ti('inventory.opname.approve.sameCounter', { count: sameCounter.length })]),
    ...(zeroed === 0 ? [] : [ti('inventory.opname.approve.zeroed', { count: zeroed })]),
    ...(zeroedRusak === 0
      ? []
      : [ti('inventory.opname.approve.zeroedRusak', { count: zeroedRusak })]),
    ...(form.caution === null
      ? []
      : [
          ti(`inventory.opname.approve.${form.caution}`, {
            amount: formatMoney(form.limit ?? 0),
          }),
        ]),
  ];
  return {
    adjust:
      form.outlook === null || (adjusted === 0 && zeroed + zeroedRusak > 0)
        ? null
        : adjusted === 0
          ? ti('inventory.opname.approve.adjustNone')
          : ti('inventory.opname.approve.adjust', { count: adjusted }),
    warning: warnings.length === 0 ? null : warnings.join(' '),
  };
}

/**
 * Under "Jadikan 0": how many parts it zeroes, their stock and their Rusak pieces told apart; null
 * when nothing is left uncounted, so the choice is not offered.
 */
export function missingAsZeroCaption(
  review: Pick<OpnameReview, 'uncountedWithStock' | 'uncountedRusak'> | null | undefined,
): string | null {
  const { uncountedWithStock: stock = 0, uncountedRusak: rusak = 0 } = review ?? {};
  if (stock === 0 && rusak === 0) return null;
  return [
    ...(stock === 0 ? [] : [ti('inventory.opname.approve.leftStock', { count: stock })]),
    ...(rusak === 0 ? [] : [ti('inventory.opname.approve.leftRusak', { count: rusak })]),
    ti('inventory.opname.approve.missingAsZeroCaption'),
  ].join(' ');
}

/** Approves the counts, adjusting stock; a Manajer within their limit and never their own count. */
export function useApproveOpname(
  opname: OpnameRow,
  /** `checked` false: the server has still to check the limit, so stock may yet stay as it was. */
  onDone: (checked: boolean) => void,
): ApproveOpnameForm {
  const runtime = useInventoryRuntime();
  const runner = useActionRunner();
  const [missingAsZero, setMissingAsZero] = useState(false);
  const [note, setNote] = useState('');
  const read = useInventoryQuery(
    async (rt) => {
      const [review, plan] = await Promise.all([
        rt.query('opnameReview', { opnameId: opname.id, missingAsZero }),
        rt.query('opnameApprovalPlan', { opnameId: opname.id, missingAsZero }),
      ]);
      const found = review.rows[0] ?? null;
      const uncounted = new Set(
        (found?.lines ?? []).filter((line) => line.counted === null).map(reviewLineKey),
      );
      const adjustments = plan.rows[0]?.adjustments ?? [];
      const zero = adjustments.filter((line) => uncounted.has(reviewLineKey(line)));
      const zeroed = zero.filter((line) => line.place === 'stock').length;
      return {
        review: found,
        adjusted: adjustments.length - zero.length,
        zeroed,
        zeroedRusak: zero.length - zeroed,
        sameCounter: [
          ...new Map(
            (found?.lines ?? [])
              .filter((line) => line.sameCounter)
              .map((line) => [line.itemId, line.name]),
          ).values(),
        ],
      };
    },
    `opname.approve:${opname.id}:${String(missingAsZero)}`,
  );
  const outlook = read.status === 'ready' ? read.data : null;
  const limit = runtime.limitOf(INVENTORY_PERMISSION.approveOpname);
  const countedHere = opname.counters.some((counter) => counter.userId === runtime.userId);
  const loss = outlook?.review?.lossValue ?? null;
  // Pieces missing whose worth this person may not read: only the server can hold it to the limit.
  const unread = limit !== null && loss === null && (outlook?.review?.missingQty ?? 0) > 0;
  const unpriced = outlook?.review?.unpricedLoss === true;
  const problem = approveProblem(opname, missingAsZero);
  const blocked: ApproveBlock | null =
    problem !== null
      ? problem
      : limit !== null && countedHere
        ? 'ownCount'
        : limit !== null && ((loss !== null && loss > limit) || unpriced || (unread && limit === 0))
          ? 'overLimit'
          : null;
  return {
    runner,
    note,
    setNote,
    missingAsZero,
    setMissingAsZero,
    outlook,
    limit,
    blocked,
    caution: unpriced ? 'unpriced' : unread && blocked === null ? 'serverJudges' : null,
    dirty: note.trim() !== '' || missingAsZero,
    save: () => {
      void runner
        .run(() => runtime.run('approveOpname', { opnameId: opname.id, missingAsZero, note }))
        .then((result) => {
          if (result !== undefined) onDone(!unread);
        });
    },
  };
}

// ── an approval's missing changes ──────────────────────────────────────────────────────────────

/**
 * An approved opname whose stock changes did not all arrive: its approver makes the rest; anyone
 * else is told whose device they wait on.
 */
export function useApplyOpname(
  opname: Pick<OpnameRow, 'id' | 'stage' | 'unapplied' | 'closedBy' | 'closedByName'> | undefined,
  onDone: () => void,
): {
  readonly runner: ActionRunner;
  /** The banner's text, or null when nothing is missing. */
  readonly message: string | null;
  /** Null for anyone but its approver. */
  readonly apply: (() => void) | null;
} {
  const runtime = useInventoryRuntime();
  const runner = useActionRunner();
  if (opname === undefined || opname.stage !== 'approved' || opname.unapplied === 0) {
    return { runner, message: null, apply: null };
  }
  const mine = opname.closedBy === runtime.userId;
  return {
    runner,
    message: mine
      ? ti('inventory.opname.unapplied.mine', { count: opname.unapplied })
      : ti('inventory.opname.unapplied.other', {
          count: opname.unapplied,
          name: opname.closedByName ?? '',
        }),
    apply: mine
      ? () => {
          void runner
            .run(() => runtime.run('applyOpname', { opnameId: opname.id }))
            .then((result) => {
              if (result !== undefined) onDone();
            });
        }
      : null,
  };
}

// ── a paper sheet ──────────────────────────────────────────────────────────────────────────────

export interface PrintSheetForm {
  readonly runner: ActionRunner;
  /** Which parts go on the paper: all, the ones not counted yet, or those sent back. */
  readonly which: SheetFilter;
  readonly setWhich: (which: SheetFilter) => void;
  readonly countOf: (which: SheetFilter) => number;
  /** Why the printer did not print, said for the reader; null when it did or nothing was tried. */
  readonly problem: string | null;
  readonly print: () => void;
}

/** A recorded sheet that did not come out of the printer is printed again for this long. */
const REPRINT_MS = 15 * 60_000;
/** Per opname, the sheet recorded here whose print failed or was cancelled. */
const unprinted = new Map<string, { readonly sheetId: string; readonly at: number }>();

/**
 * Records a paper sheet, so counts typed from it are judged as of now, then prints it. A sheet
 * whose print failed or was cancelled is the one printed next, so trying again does not leave a
 * list of sheets nobody holds.
 */
export function usePrintOpnameSheet(
  opname: OpnameRow,
  lines: readonly OpnameSheetLine[],
  categories: readonly Pick<CategoryRow, 'id' | 'name'>[],
  printer: DocumentPrinter,
  onDone: () => void,
): PrintSheetForm {
  const runtime = useInventoryRuntime();
  const runner = useActionRunner();
  const [which, setWhich] = useState<SheetFilter>(
    opname.countedCount > 0 && sheetFilterCount(lines, 'uncounted') > 0 ? 'uncounted' : 'all',
  );
  const [problem, setProblem] = useState<string | null>(null);
  return {
    runner,
    which,
    setWhich,
    countOf: (filter) => sheetFilterCount(lines, filter),
    problem,
    print: () => {
      setProblem(null);
      void runner
        .run(async () => {
          const again = unprinted.get(opname.id);
          // One recorded before a part was sent back to count again would not carry that count.
          const stands = (at: number): boolean =>
            Date.now() - at < REPRINT_MS &&
            lines.every(({ awaits }) => (awaits.stock ?? 0) < at && (awaits.rusak ?? 0) < at);
          const { sheetId } =
            again !== undefined && stands(again.at)
              ? again
              : await runtime.run('printOpnameSheet', { opnameId: opname.id });
          const sheet = (await runtime.query('opnameSheetPrint', { sheetId })).rows[0];
          const chosen = sheetLinesShown(lines, which, '', NO_SYNONYMS);
          const at = sheet?.printedAt ?? Date.now();
          unprinted.set(opname.id, { sheetId, at });
          const result = await printer.print((header) =>
            opnameSheetDocument(
              header,
              opname,
              chosen,
              categories,
              { at, by: sheet?.printedByName ?? '' },
              sheetNumbers(lines, at),
            ),
          );
          // One waiting at the printer comes out later, so the next is a sheet of its own.
          const comesOut = result.kind === 'problem' && result.waits === true;
          if (result.kind === 'done' || result.kind === 'unconfirmed' || comesOut)
            unprinted.delete(opname.id);
          return result;
        })
        .then((result) => {
          if (result === undefined || result.kind === 'cancelled') return;
          if (result.kind === 'problem') setProblem(result.message);
          else onDone();
        });
    },
  };
}
