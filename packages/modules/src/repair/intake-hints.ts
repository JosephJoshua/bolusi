// Diagnosis hints at intake (docs/ai.md, "Diagnosis hints"): what this store's past servisan of the
// same phone with a like complaint turned out to be, and what they usually cost. Counted from the
// store's own records on the device, so it works offline and costs nothing; no model words it.
// A hint needs enough servisan behind it to mean something, and is only ever a suggestion: the
// counter picks the repair, the technician decides after the diagnosis. Platform-free and pure.
import { compileQuery, MIN_SCORE, scoreDocument, type SynonymLookup } from '@bolusi/core';

import type { RecordedRepairType } from './intake-options.js';

/** Fewer like servisan than this say nothing worth showing. */
export const HINT_MIN_SERVISAN = 3;
/** A repair fewer of them had than this is chance, not a pattern. */
export const HINT_MIN_COUNT = 2;
/** The most repairs a hint lists, the most common first. */
export const HINT_MAX_ROWS = 2;
/** How far back servisan are counted: a year of a store's work. */
export const HINT_DAYS = 365;

/** A past servisan as the hints read it. */
export interface HintTicket {
  readonly complaint: string;
  /** The repairs it ended with, after the diagnosis. */
  readonly types: readonly Pick<RecordedRepairType, 'item' | 'label'>[];
  /** Its parts and labour; 0 when nothing was charged. */
  readonly charged: number;
}

export interface IntakeHintRow {
  readonly repairType: string;
  /** The owner's own label as the servisan recorded it; null for a built-in type. */
  readonly label: string | null;
  /** How many of the like servisan had this repair. */
  readonly count: number;
  /** The middle of what was charged when it was the servisan's only repair; null when never. */
  readonly usual: number | null;
}

export interface IntakeHints {
  /** Past servisan of this phone with a like complaint. */
  readonly servisan: number;
  readonly rows: readonly IntakeHintRow[];
}

export const NO_HINTS: IntakeHints = { servisan: 0, rows: [] };

function middle(amounts: readonly number[]): number | null {
  if (amounts.length === 0) return null;
  const sorted = [...amounts].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  // An even count takes the lower of the two middles: a hint never rounds a price up.
  return sorted.length % 2 === 1 ? sorted[mid]! : sorted[mid - 1]!;
}

/**
 * The hints for a complaint, from past servisan of the same phone. A servisan is like this one
 * when its complaint matches by the search's own fuzzy match, the shop's words counted ("matot"
 * finds "mati total").
 */
export function intakeHints(
  tickets: readonly HintTicket[],
  complaint: string,
  synonyms?: SynonymLookup,
): IntakeHints {
  const query = compileQuery(complaint, synonyms);
  if (query === null) return NO_HINTS;
  const like = tickets.filter(
    (ticket) =>
      ticket.types.length > 0 &&
      scoreDocument(query, { id: '', text: [ticket.complaint], rank: 0 }) >= MIN_SCORE,
  );
  if (like.length < HINT_MIN_SERVISAN) return NO_HINTS;
  const found = new Map<string, { label: string | null; count: number; alone: number[] }>();
  for (const ticket of like) {
    for (const type of new Map(ticket.types.map((one) => [one.item, one])).values()) {
      const row = found.get(type.item) ?? { label: type.label, count: 0, alone: [] };
      row.count += 1;
      if (ticket.types.length === 1 && ticket.charged > 0) row.alone.push(ticket.charged);
      found.set(type.item, row);
    }
  }
  const rows = [...found]
    .filter(([, row]) => row.count >= HINT_MIN_COUNT)
    .map(([repairType, row]): IntakeHintRow => ({
      repairType,
      label: row.label,
      count: row.count,
      usual: middle(row.alone),
    }))
    .sort((a, b) => b.count - a.count || a.repairType.localeCompare(b.repairType))
    .slice(0, HINT_MAX_ROWS);
  return rows.length === 0 ? NO_HINTS : { servisan: like.length, rows };
}
