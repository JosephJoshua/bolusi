// Parts taken in another Kualitas than the customer agreed to (product-scope.md, "Part grade").
// Taking one is never blocked: the servisan goes to Perlu dicek until an owner or Manajer looks at
// it ("Tandai sudah dicek"), the part goes back, or the grade is changed to match. A part taken
// after the check flags it again. Stock never reads servisans, so the store's parts are read from
// inventory and judged here against each servisan's recorded grades.
import { normalizeText } from '@bolusi/core';

import type { TakenFieldValueRow } from '../inventory/queries.js';
import { REPAIR_OP } from './constants.js';
import { gradeOf } from './intake-options.js';
import type { TicketGradesRow } from './queries.js';

/** The category field whose values are the part grades, as the owner names it on categories. */
export const GRADE_FIELD_LABEL = 'Kualitas';
/** How far back takes are looked at: long enough for any repair, short enough to read quickly. */
export const GRADE_CHECK_DAYS = 30;

/** The oldest take Perlu dicek looks at. */
export function gradeCheckSince(now: number): number {
  return now - GRADE_CHECK_DAYS * 86_400_000;
}

export interface WrongGradePart {
  readonly itemId: string;
  readonly name: string;
  /** The part's Kualitas as entered: `KW`. */
  readonly grade: string;
}

/** The repair types that agreed a part grade: what the customer was promised. */
export function agreedTypes(
  ticket: Pick<TicketGradesRow, 'repairTypes'>,
): TicketGradesRow['repairTypes'] {
  return ticket.repairTypes.filter((type) => gradeOf(type) !== null);
}

/** When an owner or Manajer last marked the servisan's parts checked; 0 when never. */
function checkedAt(ticket: Pick<TicketGradesRow, 'events'>): number {
  return Math.max(
    0,
    ...ticket.events
      .filter((event) => event.kind === REPAIR_OP.partGradesChecked)
      .map((event) => event.at),
  );
}

/**
 * The parts this servisan still holds whose Kualitas is none of its agreed grades, taken since it
 * was last checked. A servisan that agreed no grade (a claim, or types without parts) and a part
 * with no Kualitas are never flagged: there is nothing to compare.
 */
export function wrongGradeParts(
  ticket: Pick<TicketGradesRow, 'id' | 'repairTypes' | 'events'>,
  taken: readonly TakenFieldValueRow[],
): WrongGradePart[] {
  // A built-in grade records its id (`kw`) and no label; a renamed one records its label too.
  const agreed = ticket.repairTypes.flatMap((type) => {
    const grade = gradeOf(type);
    if (grade === null) return [];
    const label = type.grade?.label ?? null;
    return label === null ? [grade] : [grade, label];
  });
  if (agreed.length === 0) return [];
  const keys = new Set(agreed.map(normalizeText));
  const since = checkedAt(ticket);
  return taken
    .filter((row) => row.useId === ticket.id && row.out > 0 && row.lastTakenAt > since)
    .filter((row) => row.values.length > 0 && !row.values.some((v) => keys.has(normalizeText(v))))
    .map((row) => ({ itemId: row.itemId, name: row.name, grade: row.values.join(', ') }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
