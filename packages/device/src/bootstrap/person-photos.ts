// Profile photos on this device (product-scope.md, "Internal chat"): fetched from the server as the
// signed-in person, and kept sealed in their small size (client migration 172) so a colleague's face
// shows with no connection. Anyone who works in the business may see them, so a shared device keeps
// them too. NODE-SAFE: raw `sql` over the client DDL, generic in `DB`, as chat-cache.ts.
import { encryptColumnValue } from '@bolusi/core';
import {
  PERSON_SESSION_HEADER,
  zPersonPhoto,
  zPersonPhotoChanged,
  type PersonPhoto,
  type PersonPhotoChanged,
} from '@bolusi/schemas';
import { sql, type Kysely } from 'kysely';

import type { ChatAnswer, ChatTransportConfig } from './chat-transport.js';
import { fetchWhole } from './transport.js';

/** A photo is small; on a weak signal this long is long enough to call it no connection. */
const PHOTO_TIMEOUT_MS = 20_000;

/** The photos kept here and the server's, for one signed-in person. */
export interface PersonPhotoStore {
  /** The version kept here of each person's photo. */
  kept(): Promise<readonly KeptPersonPhoto[]>;
  /** One person's photo in this version, as base64: the kept one, or the server's newest. */
  photo(userId: string, version: string): Promise<ChatAnswer<PersonPhoto>>;
  /** Forgets every kept photo but these people's. */
  keepOnly(userIds: readonly string[]): Promise<void>;
  /** The signed-in person's own new photo: a small square JPEG in base64. */
  setOwn(jpeg: string): Promise<ChatAnswer<PersonPhotoChanged>>;
  /** Takes a photo away: their own, or an owner's to take. */
  remove(userId: string): Promise<ChatAnswer<PersonPhotoChanged>>;
}

export interface KeptPersonPhoto {
  readonly userId: string;
  readonly version: string;
}

export function createPersonPhotoStore<DB>(
  config: ChatTransportConfig,
  actingUserId: string,
  db: Kysely<DB>,
): PersonPhotoStore {
  const doFetch = config.fetchImpl ?? fetch;
  const call = async <T>(
    method: 'GET' | 'PUT' | 'DELETE',
    who: string,
    parser: { safeParse(value: unknown): { success: true; data: T } | { success: false } },
    body?: unknown,
  ): Promise<ChatAnswer<T>> => {
    const token = await config.deviceToken();
    if (token === null) return { ok: false, reason: 'failed' };
    let response: Response;
    try {
      const proof = (await config.personSession?.(actingUserId)) ?? null;
      response = await fetchWhole(
        doFetch,
        `${config.baseUrl}/v1/people/${who}/photo`,
        {
          method,
          headers: {
            Authorization: `Bearer ${token}`,
            'X-Acting-User': actingUserId,
            ...(proof === null ? {} : { [PERSON_SESSION_HEADER]: proof }),
            ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        },
        PHOTO_TIMEOUT_MS,
      );
    } catch {
      return { ok: false, reason: 'offline' };
    }
    if (response.status === 401 || response.status === 403) return { ok: false, reason: 'refused' };
    if (response.status === 404) return { ok: false, reason: 'gone' };
    if (!response.ok) return { ok: false, reason: 'failed' };
    const parsed = parser.safeParse(await response.json().catch(() => undefined));
    return parsed.success ? { ok: true, value: parsed.data } : { ok: false, reason: 'failed' };
  };

  const keep = async (userId: string, { version, jpeg }: PersonPhoto): Promise<void> => {
    await sql`
      INSERT INTO person_photos (user_id, version, body)
      VALUES (${userId}, ${version}, ${encryptColumnValue(db, jpeg)})
      ON CONFLICT (user_id) DO UPDATE SET version = excluded.version, body = excluded.body
    `.execute(db);
  };
  const forget = async (userId: string): Promise<void> => {
    await sql`DELETE FROM person_photos WHERE user_id = ${userId}`.execute(db);
  };

  return {
    async kept() {
      const rows = await sql<KeptPersonPhoto>`
        SELECT user_id AS "userId", version FROM person_photos
      `.execute(db);
      return rows.rows;
    },
    async photo(userId, version) {
      const rows = await sql<{ body: string }>`
        SELECT body FROM person_photos WHERE user_id = ${userId} AND version = ${version}
      `.execute(db);
      const kept = rows.rows[0]?.body;
      if (kept !== undefined) return { ok: true, value: { version, jpeg: kept } };
      const answer = await call('GET', userId, zPersonPhoto);
      // A photo that cannot be kept still shows, and is fetched again next time.
      if (answer.ok) await keep(userId, answer.value).catch(() => undefined);
      return answer;
    },
    async keepOnly(userIds) {
      const others = userIds.length === 0 ? sql`1 = 1` : sql`user_id NOT IN (${sql.join(userIds)})`;
      await sql`DELETE FROM person_photos WHERE ${others}`.execute(db);
    },
    async setOwn(jpeg) {
      const answer = await call('PUT', 'me', zPersonPhotoChanged, { jpeg });
      const version = answer.ok ? answer.value.version : null;
      if (version !== null) {
        await keep(actingUserId, { version, jpeg }).catch(() => undefined);
      }
      return answer;
    },
    async remove(userId) {
      const answer = await call('DELETE', userId, zPersonPhotoChanged);
      if (answer.ok) await forget(userId).catch(() => undefined);
      return answer;
    },
  };
}
