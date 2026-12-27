// Two or three prices for a servisan that charges nothing yet, of which the customer picks one
// (product-scope.md, "Two or three prices to choose from"): "Ganti layar (Original)" or "(KW)". Each
// is a price waiting for the customer, and agreeing to one is a no to the others.
import type { RecordedRepairType } from './intake-options.js';
import type { QuoteLineRow } from './queries.js';

/** One price as it was offered, with the repair type picking it puts on the servisan. */
export interface PriceChoice {
  readonly lineId: string;
  readonly description: string;
  readonly amount: number;
  readonly repairType: RecordedRepairType | null;
}

/**
 * Whether prices may be offered to pick from: nothing is charged, or waits for the customer, and it
 * is no warranty claim, which is free.
 */
export function choicesOpen(ticket: {
  readonly claimOfTicketId: string | null;
  readonly quoteLines: readonly Pick<QuoteLineRow, 'amount' | 'status'>[];
}): boolean {
  return (
    ticket.claimOfTicketId === null &&
    ticket.quoteLines.every(
      (line) => line.status === 'declined' || (line.status !== 'proposed' && line.amount === 0),
    )
  );
}

/** Whether the customer is still to pick one of a few prices, before which no other price changes. */
export function choiceWaits(lines: readonly Pick<QuoteLineRow, 'choiceId' | 'status'>[]): boolean {
  return lines.some((line) => line.choiceId !== null && line.status === 'proposed');
}

/** The servisan's repairs once the customer picked: the same one at the picked grade, else added. */
export function withPickedType(
  types: readonly RecordedRepairType[],
  picked: RecordedRepairType,
): RecordedRepairType[] {
  return types.some((type) => type.item === picked.item)
    ? types.map((type) => (type.item === picked.item ? picked : type))
    : [...types, picked];
}

/** What the customer still answers: each waiting price change, and the first price of each offer. */
export function waitingDecisions(lines: readonly QuoteLineRow[]): QuoteLineRow[] {
  const waiting = lines.filter((line) => line.status === 'proposed');
  return waiting.filter(
    (line) => line.choiceId === null || choicesWith(line, waiting)[0]!.id === line.id,
  );
}

/** What the waiting changes add together; null while one of a few prices is still to be picked. */
export function waitingAmount(lines: readonly QuoteLineRow[]): number | null {
  const waiting = waitingDecisions(lines);
  return waiting.length === 0 || waiting.some((line) => line.choiceId !== null)
    ? null
    : waiting.reduce((sum, line) => sum + line.amount, 0);
}

/** The prices still waiting in the same offer as `line`, itself included; none for a plain change. */
export function choicesWith(
  line: Pick<QuoteLineRow, 'choiceId'>,
  lines: readonly QuoteLineRow[],
): QuoteLineRow[] {
  return line.choiceId === null
    ? []
    : lines.filter((one) => one.choiceId === line.choiceId && one.status === 'proposed');
}
