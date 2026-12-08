// Units: ops of several types that one command records together and that stand only together. A
// kasbon is its money out of the drawer and its record in Gaji; a voided delivery is each part taken
// back out of stock and the void itself. Each op is still judged by its own rule, in order, but
// the server accepts a unit whole or refuses all of it (apps/server oplog/pipeline.ts), so no
// money moves without its record and no part leaves stock without its void.
//
// A type joins a unit by declaring `unit` (define-module.ts): the id its unit shares, and whether
// it is a part or the op that closes it. A unit is a run of adjacent ops of one command, of such
// types and sharing that id, in any order, and it is complete when it holds at least one part and
// one close. A command
// must emit complete units (runtime/execute.ts), and the server refuses an incomplete one.
import type { SignedOperation } from '@bolusi/schemas';

export interface OperationUnit {
  /**
   * The id every op of one unit shares, read from the op (its own entity id, or the record a
   * payload names). Null when the payload holds none, which leaves the op outside any unit.
   */
  key(op: { readonly entityId: string; readonly payload: unknown }): string | null;
  /** A unit needs at least one `part` and one `close`. */
  readonly role: 'part' | 'close';
}

/** A run of ops forming one unit: `ops[start..end]`, both inclusive. */
export interface UnitSpan {
  readonly start: number;
  readonly end: number;
  readonly complete: boolean;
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
  const spans: UnitSpan[] = [];
  let open: { start: number; key: string; part: boolean; close: boolean } | null = null;
  const shut = (end: number) => {
    if (open !== null) spans.push({ start: open.start, end, complete: open.part && open.close });
    open = null;
  };
  ops.forEach((op, index) => {
    const unit = unitFor(op.type);
    const key = unit === undefined ? null : keyOf(unit, op);
    if (unit === undefined || key === null) {
      shut(index - 1);
      return;
    }
    const previous = ops[index - 1];
    if (open === null || open.key !== key || previous === undefined || !adjacent(previous, op)) {
      shut(index - 1);
      open = { start: index, key, part: false, close: false };
    }
    if (unit.role === 'part') open.part = true;
    else open.close = true;
  });
  shut(ops.length - 1);
  return spans;
}

/** A unit whose ops all share their own entity id: a money entry is filed under its record's id. */
export function entityUnit(role: OperationUnit['role']): OperationUnit {
  return { key: (op) => op.entityId, role };
}
