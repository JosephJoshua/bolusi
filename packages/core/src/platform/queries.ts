// The `platform` module's queries (04 §6). One: `listConflicts`, gated by `platform.conflict_view`.
import { z } from 'zod';

import { AUTH_PERMISSION } from '../auth/operations.js';
import { decodeCursor } from '../query/cursor.js';
import { fetchKeysetPage, keysetPredicate } from '../query/paginate.js';
import type { QueryContext, QueryPage } from '../query/qctx.js';
import { PLATFORM_PERMISSION, type ConflictSeverity, type ConflictStatus } from './constants.js';
import { readShopWords } from './projections/search-words.js';
import type { PlatformDatabase } from './schema.js';

/**
 * `listConflicts` input (04 §6).
 *
 * `limit`'s `.max(100)` is the SCHEMA's job, not the handler's: an over-large limit is
 * `VALIDATION_FAILED` at execute step 1 and the handler never runs, so a caller cannot ask the
 * database for 10,000 rows and have the handler quietly clamp it.
 *
 * `conflictId` exists so `acknowledgeConflict` can read one conflict's status through the query
 * layer — 04 §5.2 gives a handler no other read seam ("Reads only via `ctx.query`"). It is a filter
 * on the same gated query the UI uses, not a second read path (CLAUDE.md §2.8).
 */
/** The most conflicts one `listConflicts` page returns; a caller asks for at most this many. */
export const CONFLICTS_PAGE_MAX = 100;

export const listConflictsInput = z
  .object({
    conflictId: z.string().min(1).optional(),
    /** One kind of conflict (`money.before_count`), for the screen that shows that kind. */
    conflictKey: z.string().min(1).optional(),
    status: z.enum(['detected', 'auto_resolved', 'surfaced', 'acknowledged']).optional(),
    sort: z.enum(['detectedAt.desc', 'detectedAt.asc']).default('detectedAt.desc'),
    cursor: z.string().optional(),
    limit: z.number().int().min(1).max(CONFLICTS_PAGE_MAX).default(50),
  })
  .strict();

export type ListConflictsInput = z.infer<typeof listConflictsInput>;

/**
 * A `listConflicts` row (01 §5.4).
 *
 * NO GATED FIELDS. 02 §9's field-gating vocabulary does not apply here: §9 item 4 pins the v0
 * registry's ONE data-gating case as `auth_permission_denials`, and `platform.conflict_view` is a
 * plain permission check — you see every column of every conflict in scope, or you see none of it
 * (a `PERMISSION_DENIED` error, never an empty page).
 */
export interface ConflictRow {
  readonly id: string;
  readonly storeId: string | null;
  readonly entityType: string;
  readonly entityId: string;
  readonly conflictKey: string;
  readonly severity: ConflictSeverity;
  readonly status: ConflictStatus;
  readonly opAId: string;
  readonly opBId: string;
  readonly detectedAt: number;
  readonly acknowledgedBy: string | null;
  readonly acknowledgedAt: number | null;
  readonly acknowledgementOpId: string | null;
  /** Who made the changes it is about; empty on one detected before it said. */
  readonly authors: readonly string[];
  /** What a store cost's nota says, for a nota check; null for every other conflict. */
  readonly nota: { readonly totalRp: number | null; readonly date: string | null } | null;
  /** For a change flagged for arriving late: when its device had last synced before; else null. */
  readonly deviceSyncedAt: number | null;
}

export async function listConflictsHandler(
  input: ListConflictsInput,
  qctx: QueryContext<PlatformDatabase>,
): Promise<QueryPage<ConflictRow>> {
  const descending = input.sort === 'detectedAt.desc';

  let query = qctx.db
    .selectFrom('conflicts')
    .select([
      'id',
      'storeId',
      'entityType',
      'entityId',
      'conflictKey',
      'severity',
      'status',
      'opAId',
      'opBId',
      'detectedAt',
      'acknowledgedBy',
      'acknowledgedAt',
      'acknowledgementOpId',
      'authorsJson',
      'notaJson',
      'deviceSyncedAt',
    ])
    // Scope comes from `qctx` — which the runtime minted — and NEVER from the input or the cursor.
    // This is what makes an unsigned cursor safe (query/cursor.ts).
    .where('tenantId', '=', qctx.tenantId)
    // A conflict's `storeId` is the CONFLICTED ENTITY's store, null for a tenant-scoped entity
    // (01 §5.4) — and a tenant-scoped conflict belongs to every device in the tenant, which is the
    // same routing the pull scope gives it. So: this device's store, OR tenant-scoped. Filtering
    // on `storeId = qctx.storeId` alone would silently hide every tenant-scoped conflict.
    .where((eb) => eb.or([eb('storeId', '=', qctx.storeId), eb('storeId', 'is', null)]))
    .orderBy('detectedAt', descending ? 'desc' : 'asc')
    // The id tiebreaker makes the order TOTAL. Without it two conflicts sharing a detectedAt have
    // no defined relative order, and a page boundary between them drops or repeats one.
    .orderBy('id', descending ? 'desc' : 'asc');

  if (input.conflictId !== undefined) {
    query = query.where('id', '=', input.conflictId);
  }
  if (input.status !== undefined) {
    query = query.where('status', '=', input.status);
  }
  if (input.conflictKey !== undefined) {
    query = query.where('conflictKey', '=', input.conflictKey);
  }

  if (input.cursor !== undefined) {
    const position = decodeCursor(input.cursor, input.sort);
    query = query.where((eb) =>
      keysetPredicate(eb, { column: 'detectedAt', idColumn: 'id', position, descending }),
    );
  }

  // The "One MORE than asked" page contract lives in fetchKeysetPage (04 §6, CLAUDE.md §2.8).
  const { rows: page, nextCursor } = await fetchKeysetPage({
    fetch: (limitPlusOne) => query.limit(limitPlusOne).execute(),
    limit: input.limit,
    sort: input.sort,
    cursorValues: (last) => [last.detectedAt, last.id],
  });

  const rows: ConflictRow[] = page.map((row) => ({
    id: row.id,
    storeId: row.storeId,
    entityType: row.entityType,
    entityId: row.entityId,
    conflictKey: row.conflictKey,
    severity: row.severity as ConflictSeverity,
    status: row.status as ConflictStatus,
    opAId: row.opAId,
    opBId: row.opBId,
    detectedAt: row.detectedAt,
    acknowledgedBy: row.acknowledgedBy,
    acknowledgedAt: row.acknowledgedAt,
    acknowledgementOpId: row.acknowledgementOpId,
    authors: row.authorsJson === null ? [] : (JSON.parse(row.authorsJson) as string[]),
    nota: row.notaJson === null ? null : (JSON.parse(row.notaJson) as ConflictRow['nota']),
    deviceSyncedAt: row.deviceSyncedAt === null ? null : Number(row.deviceSyncedAt),
  }));

  return { rows, nextCursor };
}

/**
 * The `listConflicts` declaration (04 §6) — the manifest entry AND the `QueryHandle` that
 * `acknowledgeConflict` reads through.
 *
 * ONE object, referenced twice, because a `QueryHandle` is structurally `{permission, input,
 * handler}` and a manifest query declaration already is one. A separate hand-written handle for the
 * command's read would be a second statement of "which permission gates this read" — free to drift
 * from the one the query layer actually enforces (CLAUDE.md §2.8).
 *
 * Carries its own `name` so `acknowledgeConflict` can read through it via `ctx.query` — the query
 * runtime rejects a nameless handle with `VALIDATION_FAILED` (query/execute.ts; a denial op needs it
 * for `target`, 02 §7), so without this the command is DEAD on every real invocation. `defineModule`
 * re-attaches the SAME name from the manifest key (`listConflicts`), so the two agree by
 * construction. Same pattern as notes' `getNoteQuery`.
 */
export const listConflictsQuery = {
  name: 'listConflicts',
  permission: PLATFORM_PERMISSION.conflictView,
  input: listConflictsInput,
  handler: listConflictsHandler,
} as const;

/**
 * Whether `reader` may mark `row` checked: not when it is about their own change, unless they are
 * the main owner (the rule in rules.ts). A screen lists only what its reader may check.
 */
export function mayCheckConflict(
  row: Pick<ConflictRow, 'authors'>,
  reader: { readonly userId: string; hasPermission(permissionId: string): boolean },
): boolean {
  return (
    !row.authors.includes(reader.userId) || reader.hasPermission(AUTH_PERMISSION.tenantConfigure)
  );
}

// ── searchWords ────────────────────────────────────────────────────────────────────────────────

export const searchWordsInput = z.object({}).strict();

export interface SearchWordsRow {
  /** The main owner's own groups; empty until any are saved. */
  readonly groups: readonly (readonly string[])[];
}

/** The business's own search words, as one row; every role reads them, as every search uses them. */
export const searchWordsQuery = {
  name: 'searchWords',
  permission: PLATFORM_PERMISSION.readSearchWords,
  input: searchWordsInput,
  handler: async (
    _input: z.infer<typeof searchWordsInput>,
    qctx: QueryContext<PlatformDatabase>,
  ): Promise<QueryPage<SearchWordsRow>> => ({
    rows: [{ groups: await readShopWords(qctx.db, qctx.tenantId) }],
    nextCursor: null,
  }),
} as const;

// ── practiceMarks ──────────────────────────────────────────────────────────────────────────────

export const practiceMarksInput = z.object({}).strict();

export interface PracticeMarkRow {
  readonly userId: string;
  readonly mark: string;
  readonly markedAt: number;
}

/** What the reader has practised, and everyone else too for whoever manages Karyawan. */
export const practiceMarksQuery = {
  name: 'practiceMarks',
  permission: PLATFORM_PERMISSION.setLocale,
  input: practiceMarksInput,
  handler: async (
    _input: z.infer<typeof practiceMarksInput>,
    qctx: QueryContext<PlatformDatabase>,
  ): Promise<QueryPage<PracticeMarkRow>> => {
    const all = qctx.db
      .selectFrom('practiceMarks')
      .select(['userId', 'mark', 'markedAt'])
      .where('tenantId', '=', qctx.tenantId)
      .orderBy('markedAt')
      .orderBy('mark');
    const rows = await (
      qctx.hasPermission(AUTH_PERMISSION.userEdit) ? all : all.where('userId', '=', qctx.userId)
    ).execute();
    return {
      rows: rows.map((row) => ({ ...row, markedAt: Number(row.markedAt) })),
      nextCursor: null,
    };
  },
} as const;
