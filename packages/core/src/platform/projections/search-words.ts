// The `search_words` projection: the main owner's own search words (search/shop-words.ts), one row
// per business, replaced whole by each `platform.search_words_changed` (canonical-order LWW, as
// `user_prefs`). Every search reads it through `shopSynonyms`: from the device's cache, which drops
// it when the row changes, or read for the query (the server, tests).
import type { ProjectionApplier, ProjectionTableManifest } from '../../projection/manifest.js';
import type { QueryContext, ReadonlyProjectionDb } from '../../query/qctx.js';
import type { SynonymSource } from '../../search/live-index.js';
import { shopWordsSchema, synonymsWith } from '../../search/shop-words.js';
import type { SynonymGroups, Synonyms } from '../../search/synonyms.js';
import { PLATFORM_ENTITY, SEARCH_WORDS_TABLE } from '../constants.js';
import type { PlatformDatabase } from '../schema.js';

/** `platform.search_words_changed` payload: the whole set, as saved. */
export interface SearchWordsChangedPayload {
  readonly groups: readonly (readonly string[])[];
}

export const searchWordsTable: ProjectionTableManifest = {
  columns: {
    tenant_id: 'text',
    groups_json: 'text',
    updated_by: 'text',
    updated_at: 'integer',
  },
  primaryKey: ['tenant_id'],
  entityType: PLATFORM_ENTITY.searchWords,
  entityIdColumn: 'tenant_id',
  projectionVersion: 1,
};

/** Replace the business's row with the saved set (delete then insert, as `user_prefs`). */
export const searchWordsChangedApplier: ProjectionApplier<PlatformDatabase> = async (db, op) => {
  const payload = op.payload as unknown as SearchWordsChangedPayload;
  await db.deleteFrom('searchWords').where('tenantId', '=', op.entityId).execute();
  await db
    .insertInto('searchWords')
    .values({
      tenantId: op.entityId,
      groupsJson: JSON.stringify(payload.groups),
      updatedBy: op.userId,
      updatedAt: op.timestamp,
    })
    .execute();
};

/** The stored groups, or none; a row that no longer parses counts as none. */
export async function readShopWords(
  db: ReadonlyProjectionDb<PlatformDatabase>,
  tenantId: string,
): Promise<SynonymGroups> {
  const row = await db
    .selectFrom('searchWords')
    .select('groupsJson')
    .where('tenantId', '=', tenantId)
    .executeTakeFirst();
  if (row === undefined) return [];
  try {
    const parsed = shopWordsSchema.safeParse(JSON.parse(row.groupsJson));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

export const shopWordsSource: SynonymSource<PlatformDatabase> = {
  name: 'platform.searchWords',
  tables: [SEARCH_WORDS_TABLE],
  entityTypes: [PLATFORM_ENTITY.searchWords],
  load: readShopWords,
};

/**
 * The synonyms every search in this query's business uses: the shop vocabulary and the owner's own
 * words. From the device's cache when the runtime keeps one, else read for this query.
 *
 * Any module's query may call it: the table is the platform's, present on every device and server.
 */
export async function shopSynonyms<DB>(qctx: QueryContext<DB>): Promise<Synonyms> {
  const db = qctx.db as unknown as ReadonlyProjectionDb<PlatformDatabase>;
  if (qctx.search !== undefined) return qctx.search.synonyms(shopWordsSource, db, qctx.tenantId);
  return synonymsWith(await readShopWords(db, qctx.tenantId));
}
