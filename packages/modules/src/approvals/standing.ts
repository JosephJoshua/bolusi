// Which asks a step's screen stands on for one person. One question waits per decision on a record
// (rules.ts `alreadyAsked`), so an ask someone else sent counts too: while it waits and this person
// cannot answer it, the step reads as waiting instead of offering an ask that would be refused.
import { approvalBeyondLimit, type RoomOf } from './copy.js';
import type { ApprovalRow } from './queries.js';

/** Someone else's ask, still waiting, that this person may not approve (beyond a Manajer's limit). */
export function waitsOnOthers(row: ApprovalRow, roomOf: RoomOf): boolean {
  return (
    !row.mine &&
    row.status === 'waiting' &&
    (!row.canDecide || approvalBeyondLimit(row, roomOf) !== null)
  );
}

/** An ask still waiting that holds the step for this person: their own, or another's they cannot answer. */
export function holdsStep(row: ApprovalRow, roomOf: RoomOf): boolean {
  return (row.mine && row.status === 'waiting') || waitsOnOthers(row, roomOf);
}

/**
 * The ask of `kind` this person's screen goes by, from the record's rows newest first: their own
 * waiting one, else another's waiting one they cannot answer, else their own latest. Null when
 * none of these is there.
 */
export function standingAsk(
  rows: readonly ApprovalRow[],
  kind: string,
  roomOf: RoomOf,
): ApprovalRow | null {
  const ofKind = rows.filter((row) => row.kind === kind);
  const mine = ofKind.filter((row) => row.mine);
  return (
    mine.find((row) => row.status === 'waiting') ??
    ofKind.find((row) => waitsOnOthers(row, roomOf)) ??
    mine[0] ??
    null
  );
}

/**
 * Another's ask of `kind`, still waiting, that this person may answer. While it waits the rules
 * refuse a second ask (`alreadyAsked`), so a step this person would have to ask for waits on their
 * answer to it in Perlu dicek instead; one they may take themselves still goes ahead.
 */
export function answerableAsk(
  rows: readonly ApprovalRow[],
  kind: string,
  roomOf: RoomOf,
): ApprovalRow | null {
  return (
    rows.find(
      (row) =>
        row.kind === kind &&
        !row.mine &&
        row.status === 'waiting' &&
        row.canDecide &&
        approvalBeyondLimit(row, roomOf) === null,
    ) ?? null
  );
}
