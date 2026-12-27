// The price list at intake, the same on the phone and the PC: once the phone and its repairs are
// known, each repair the list prices gets its line, which the counter may raise or take out. The
// list's total is the floor `openTicket` keeps a priced servisan to; a discount line goes below it.
import { useEffect, useMemo } from 'react';

import { useSettledValue } from '../screen-kit/settled.js';

import { gradeChoices, type IntakeOptionLists } from './intake-options.js';
import type { IntakeDraft } from './flows.js';
import { pickedRepairTypeLabel } from './labels.js';
import {
  listFloor,
  listedLines,
  sameLines,
  withListedLines,
  withMarks,
  type ListedLine,
  type PickedRepair,
} from './listed-quote.js';
import { useRepairQuery } from './runtime.js';

export interface ListedQuote {
  /** What the list asks for the picked repairs; 0 when it prices none of them. */
  readonly floor: number;
  /** The list's price for each repair it prices, by `type|grade` (a line's `listed`). */
  readonly listed: ReadonlyMap<string, ListedLine>;
}

const NOTHING: ListedQuote = { floor: 0, listed: new Map() };

/** The picked repairs, named as the servisan will name them. A claim is free: the list stays out. */
export function pickedRepairs(
  draft: Pick<IntakeDraft, 'repairTypes' | 'grades' | 'claimOf'>,
  options: Pick<IntakeOptionLists, 'repairTypes' | 'grades'>,
): PickedRepair[] {
  if (draft.claimOf !== null) return [];
  return options.repairTypes.flatMap((type) => {
    if (!draft.repairTypes.includes(type.id)) return [];
    const graded = gradeChoices(type, options.grades).length > 0;
    return [
      {
        repairType: type.id,
        grade: graded ? (draft.grades[type.id] ?? null) : null,
        title: pickedRepairTypeLabel(type, draft.grades, options.grades),
        graded,
      },
    ];
  });
}

/**
 * Keeps the draft's lines filled from the list as the phone, its repairs and their grades change,
 * and gives the floor the price step checks.
 */
export function useListedQuote(
  draft: IntakeDraft,
  setDraft: (change: (draft: IntakeDraft) => IntakeDraft) => void,
  options: IntakeOptionLists,
  /** The store's own lists are read (or cannot be), rather than the built-in ones standing in. */
  optionsRead: boolean,
): ListedQuote {
  const brand = useSettledValue(draft.device.brand.trim());
  const model = useSettledValue(draft.device.model.trim());
  const { repairTypes, grades, claimOf } = draft;
  const picked = useMemo(
    () => pickedRepairs({ repairTypes, grades, claimOf }, options),
    [repairTypes, grades, claimOf, options],
  );
  const prices = useRepairQuery(
    async (rt) =>
      model === '' || picked.length === 0
        ? []
        : (await rt.query('pricesForModels', { models: [{ brand, model }] })).rows,
    `intakePrices:${brand}\u0000${model}\u0000${String(picked.length > 0)}`,
  );
  const rows = prices.status === 'ready' ? prices.data : null;

  const quote = useMemo((): ListedQuote => {
    if (rows === null) return NOTHING;
    const lines = listedLines(rows, picked);
    return { floor: listFloor(lines), listed: new Map(lines.map((l) => [l.key, l])) };
  }, [rows, picked]);

  useEffect(() => {
    // Until both lists are read the lines stay as they are, so a slow read never drops a line.
    if (rows === null || !optionsRead) return;
    setDraft((current) => {
      const { lines: marked, unlisted } = withMarks(current.lines, current.unlisted, quote.listed);
      const wanted = [...quote.listed.values()].filter((line) => !unlisted.includes(line.key));
      const lines = withListedLines(marked, wanted);
      return sameLines(lines, current.lines) && unlisted.length === current.unlisted.length
        ? current
        : { ...current, lines, unlisted: [...unlisted] };
    });
  }, [rows, quote, setDraft, optionsRead]);

  return quote;
}
