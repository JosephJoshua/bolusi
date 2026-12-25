// Units: ops of several types that one command records together and that stand only together. A
// kasbon is its money out of the drawer and its record in Gaji; a voided delivery is each part taken
// back out of stock and the void itself. Each op is still judged by its own rule, in order, but
// the server accepts a unit whole or refuses all of it (apps/server oplog/pipeline.ts), so no
// money moves without its record and no part leaves stock without its void.
//
// A type joins a unit by declaring `unit` (define-module.ts): the id its unit shares, and whether
// it is a part or the op that closes it. A unit is a run of adjacent ops of one command, of such
// types and sharing that id, in any order, and it is complete when it holds at least one part and
// one close. Ops of other types the command wrote between them (a delivery's price between its
// parts) are carried in the run: judged on their own, never ending the unit. A command must emit
// complete units (runtime/execute.ts), and the server refuses an incomplete one, or one its close's
// `whole` check finds short (a delivery missing one of its lines in stock).
//
// A `lead` is the other kind: an op written first, whose decision the same command records after it
// as ops of any module (an approval, then the cancel it allows). Those ops, and any units among
// them, stand or fall with it. Which of them are its decision is read from the records (`led`), so
// an op that is not is never taken along with it.
import type { Kysely } from 'kysely';

import type { SignedOperation } from '@bolusi/schemas';

export interface OperationUnit {
  /**
   * The id every op of one unit shares, read from the op (its own entity id, or the record a
   * payload names). Null when the payload holds none, which leaves the op outside any unit.
   */
  key(op: { readonly entityId: string; readonly payload: unknown }): string | null;
  /** A unit needs at least one `part` and one `close`; a `lead` takes along what `led` names. */
  readonly role: 'part' | 'close' | 'lead';
  /**
   * On a close: whether its unit holds every part it needs, judged by the server once each op of
   * the unit passed its own rule and was folded (a delivery has each of its lines in stock). Throws
   * a rule refusal when one is missing; the whole unit is then refused.
   */
  whole?(
    close: SignedOperation,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the judging side's projection
    db: Kysely<any>,
  ): Promise<void>;
  /**
   * On a lead: how many of `rest`, the ops its command wrote after it, are its decision, counted
   * from the first, and whether that is all of it. Asked before any of them is judged.
   */
  led?(
    lead: SignedOperation,
    rest: readonly SignedOperation[],
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the judging side's projection
    db: Kysely<any>,
  ): Promise<Led>;
}

export interface Led {
  readonly count: number;
  readonly whole: boolean;
}

/**
 * A run of ops forming one unit: `ops[start..end]`, both inclusive. `carried` are the indices
 * inside it of ops that are not of the unit (another type the same command wrote between them).
 */
export interface UnitSpan {
  readonly start: number;
  readonly end: number;
  readonly complete: boolean;
  readonly carried: readonly number[];
}

type UnitOp = Pick<SignedOperation, 'type' | 'entityId' | 'payload'>;

function keyOf(unit: OperationUnit, op: UnitOp): string | null {
  try {
    return unit.key(op);
  } catch {
    // A malformed payload names no unit; the schema step refuses it on its own.
    return null;
  }
}

/**
 * The units among `ops`, in order. `adjacent` says whether two neighbouring ops can be one unit
 * (the server asks for one command: the same device, the next chain position, the same stamp); a
 * command's drafts always are.
 */
export function findUnits<Op extends UnitOp>(
  ops: readonly Op[],
  unitFor: (type: string) => OperationUnit | undefined,
  adjacent: (previous: Op, next: Op) => boolean = () => true,
): UnitSpan[] {
  interface Open {
    start: number;
    end: number;
    key: string;
    part: boolean;
    close: boolean;
    carried: number[];
  }
  const spans: UnitSpan[] = [];
  let open: Open | null = null as Open | null;
  const shut = () => {
    if (open !== null) {
      const { start, end, part, close, carried } = open;
      spans.push({ start, end, complete: part && close, carried: carried.filter((i) => i < end) });
    }
    open = null;
  };
  ops.forEach((op, index) => {
    const previous = ops[index - 1];
    if (open !== null && (previous === undefined || !adjacent(previous, op))) shut();
    const unit = unitFor(op.type);
    // A lead starts something new: nothing before it is one unit with what follows.
    if (unit?.role === 'lead') {
      shut();
      return;
    }
    const key = unit === undefined ? null : keyOf(unit, op);
    if (unit === undefined || key === null) {
      // Kept only if more of the open unit follows it in the same command.
      open?.carried.push(index);
      return;
    }
    if (open === null || open.key !== key) {
      shut();
      open = { start: index, end: index, key, part: false, close: false, carried: [] };
    }
    open.end = index;
    if (unit.role === 'part') open.part = true;
    else open.close = true;
  });
  shut();
  return spans;
}

/**
 * Whether two neighbouring ops come from one command: the same device, the next chain position, the
 * one stamp a command gives all its ops. A later command on the same record is always stamped later
 * (oplog/append.ts `commandTimestamp`), so a kasbon and its cancel pushed together stay apart. The
 * server judges units with it, and the device cuts its push batches with it.
 */
export function sameCommand(
  previous: Pick<SignedOperation, 'deviceId' | 'seq' | 'timestamp'>,
  next: Pick<SignedOperation, 'deviceId' | 'seq' | 'timestamp'>,
): boolean {
  return (
    previous.deviceId === next.deviceId &&
    next.seq === previous.seq + 1 &&
    next.timestamp === previous.timestamp
  );
}

/** What a lead takes along: the ops up to `end`, inclusive. */
export interface LedSpan {
  readonly start: number;
  readonly end: number;
  /** All of its decision is there, with every unit among it. */
  readonly complete: boolean;
}

/**
 * The lead at `ops[start]` with the ops of its command that are its decision; null when the op is no
 * lead.
 */
export async function ledSpan(
  ops: readonly SignedOperation[],
  start: number,
  unitFor: (type: string) => OperationUnit | undefined,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the judging side's projection
  db: Kysely<any>,
): Promise<LedSpan | null> {
  const lead = ops[start]!;
  const unit = unitFor(lead.type);
  if (unit?.role !== 'lead' || unit.led === undefined) return null;
  let last = start;
  // Its author's, in its store: a decision is never made for someone else or anywhere else.
  const follows = (previous: SignedOperation, next: SignedOperation | undefined): boolean =>
    next !== undefined &&
    sameCommand(previous, next) &&
    next.userId === lead.userId &&
    next.storeId === lead.storeId &&
    unitFor(next.type)?.role !== 'lead';
  while (follows(ops[last]!, ops[last + 1])) last += 1;
  const { count, whole } = await unit.led(lead, ops.slice(start + 1, last + 1), db);
  const taken = ops.slice(start + 1, start + 1 + count);
  return {
    start,
    end: start + count,
    complete: whole && findUnits(taken, unitFor).every((one) => one.complete),
  };
}

/** A unit whose ops all share their own entity id: a money entry is filed under its record's id. */
export function entityUnit(role: 'part' | 'close'): OperationUnit {
  return { key: (op) => op.entityId, role };
}
