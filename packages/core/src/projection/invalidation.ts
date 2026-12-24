// Live-query invalidation bus (04-module-contract §7).
//
// After ops apply, subscribed live queries must re-run when their declared projection tables
// intersect the tables the applied ops WROTE. This bus delivers that signal at PER-TABLE
// granularity with NO row payload (04 §7: no row diffing in v0). The engine fires it after
// every head-apply, re-fold, and rebuild batch; the query layer (task 15) owns the
// table-intersection test. Untouched tables stay silent.
//
// Delivery is synchronous: the engine fires inside the same tick after a write, so a screen's
// re-query is scheduled promptly. Listeners must not throw — a throwing listener would abort
// the fire loop; the engine treats emission as best-effort notification, never a write path.
//
// The engine fires while the op's transaction is still open. On the device's one connection a
// listener reading then would see uncommitted rows, and keep them if the transaction rolls back.
// So the device bus is given the connection's transaction boundaries and holds what is emitted
// inside a transaction until it ends, then delivers it: after a commit listeners read the new rows,
// after a rollback they read the old ones back.

/**
 * The entity one applied op changed. Row data never travels (04 §7); the id lets a cache refresh
 * just that entity instead of re-reading whole tables (search/live-index.ts). Absent for a
 * rebuild batch, which may have touched anything in its tables.
 */
export interface EntityChange {
  readonly entityType: string;
  readonly entityId: string;
  /**
   * The op came from another device, through a pull. A screen can mark what a colleague just
   * changed; this device's own changes and re-folds leave it unset.
   */
  readonly remote?: boolean;
  /**
   * Other records the op changes the look of, as its type declares (`OperationDeclaration.
   * concerns`): the servisan a payment is for. Set only on a remote change, for the same marking.
   */
  readonly concerns?: readonly EntityRef[];
}

/**
 * The ids a colleague on another device just changed with `change`: its own record and the ones
 * it concerns. Empty for this device's own changes, so they never glow.
 */
export function changedRemotely(change: EntityChange | undefined): readonly string[] {
  if (change?.remote !== true) return [];
  return [change.entityId, ...(change.concerns ?? []).map((ref) => ref.entityId)];
}

/** A record named by its entity type and id. */
export interface EntityRef {
  readonly entityType: string;
  readonly entityId: string;
}

/**
 * Not a projection: the op log itself. Emitted (with no entity) when a push changed ops' sync
 * status — taken by the server or refused — so a screen showing an entity's sync chip or rejected
 * banner re-reads it as the status changes rather than at the next projection write.
 */
export const OP_SYNC_STATUS_TABLE = 'operations';

/** Told the set of tables written. */
export type InvalidationListener = (tables: ReadonlySet<string>) => void;

/** Told every op's written tables and the entity it changed. */
export type ChangeListener = (tables: ReadonlySet<string>, change?: EntityChange) => void;

/** Fires when a SPECIFIC table is among those written. */
export type TableInvalidationListener = () => void;

/** Transaction boundaries on the connection the ops are applied through. */
export interface TransactionBoundaries {
  /** True between a begin and its commit or rollback. */
  readonly inTransaction: boolean;
  /** Calls `listener` after every commit or rollback. Returns unsubscribe. */
  onTransactionEnd(listener: () => void): () => void;
}

export class InvalidationBus {
  private readonly all = new Set<InvalidationListener>();
  private readonly changes = new Set<ChangeListener>();
  private readonly perTable = new Map<string, Set<TableInvalidationListener>>();
  /** Emitted inside the open transaction, delivered once it ends. */
  private readonly held: Array<readonly [ReadonlySet<string>, EntityChange | undefined]> = [];

  /** Without `transactions` (the server, tests) every emission is delivered at once. */
  constructor(private readonly transactions?: TransactionBoundaries) {
    transactions?.onTransactionEnd(() => {
      const held = this.held.splice(0);
      if (held.length === 0) return;
      for (const [tables, change] of held) this.deliverChange(tables, change);
      this.deliver(new Set(held.flatMap(([tables]) => [...tables])));
    });
  }

  /**
   * Subscribe to writes, for reading again: called once per transaction with every table it wrote,
   * however many ops it applied. A pull applies hundreds in one, and a listener that read again for
   * each kept a phone busy for minutes. Returns unsubscribe.
   */
  subscribe(listener: InvalidationListener): () => void {
    this.all.add(listener);
    return () => this.all.delete(listener);
  }

  /**
   * Subscribe to every op's change, for keeping track of WHICH records changed. Called for each op
   * of a transaction, so a listener notes the change and reads nothing. Returns unsubscribe.
   */
  subscribeChanges(listener: ChangeListener): () => void {
    this.changes.add(listener);
    return () => this.changes.delete(listener);
  }

  /** Subscribe to a single table's changes. Returns unsubscribe. */
  subscribeTable(table: string, listener: TableInvalidationListener): () => void {
    let set = this.perTable.get(table);
    if (set === undefined) {
      set = new Set();
      this.perTable.set(table, set);
    }
    set.add(listener);
    return () => {
      const current = this.perTable.get(table);
      current?.delete(listener);
      if (current !== undefined && current.size === 0) this.perTable.delete(table);
    };
  }

  /**
   * Subscribe to changes in ANY of `tables`: one call per transaction that wrote at least one of them.
   * What a screen reading several tables wants (a ticket joins customers, lines and photos).
   */
  subscribeTables(tables: readonly string[], listener: TableInvalidationListener): () => void {
    const watched = new Set(tables);
    return this.subscribe((written) => {
      for (const table of written) {
        if (watched.has(table)) {
          listener();
          return;
        }
      }
    });
  }

  /**
   * Emit for the tables written by an apply/re-fold/rebuild batch. Fires each per-table
   * listener ONCE for its table (per-table granularity) and every all-tables listener once
   * with the set. An empty set is a no-op — nothing was written, nothing is signalled.
   */
  emit(tables: ReadonlySet<string>, change?: EntityChange): void {
    if (tables.size === 0) return;
    if (this.transactions?.inTransaction === true) this.held.push([tables, change]);
    else {
      this.deliverChange(tables, change);
      this.deliver(tables);
    }
  }

  private deliverChange(tables: ReadonlySet<string>, change: EntityChange | undefined): void {
    for (const listener of this.changes) listener(tables, change);
  }

  private deliver(tables: ReadonlySet<string>): void {
    for (const table of tables) {
      const listeners = this.perTable.get(table);
      if (listeners === undefined) continue;
      for (const listener of listeners) listener();
    }
    for (const listener of this.all) listener(tables);
  }
}
