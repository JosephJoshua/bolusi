// The `practice_marks` projection: which lessons of Latihan each person has done, and whether they put
// it off when it was offered. The first time stands; doing a lesson again changes nothing, until
// whoever manages Karyawan starts someone's Latihan over.
import { z } from 'zod';

import type { ProjectionApplier, ProjectionTableManifest } from '../../projection/manifest.js';
import { PLATFORM_ENTITY } from '../constants.js';
import type { PlatformDatabase } from '../schema.js';

/**
 * The offer of Latihan was answered, on a device of the store or on the person's own phone: each is
 * for other work, so each offers it once.
 */
export const PRACTICE_LATER = 'later';
export const PRACTICE_LATER_OWN_PHONE = 'laterOwnPhone';

/** A lesson's id, or that the offer was answered. Any id: an app with more lessons may push to an older one. */
export const practiceMark = z.string().regex(/^[a-zA-Z]{1,40}$/);

/** `platform.practice_marked` payload. */
export interface PracticeMarkedPayload {
  readonly mark: string;
}

export const practiceMarksTable: ProjectionTableManifest = {
  columns: {
    user_id: 'text',
    tenant_id: 'text',
    mark: 'text',
    marked_at: 'integer',
  },
  primaryKey: ['user_id', 'mark'],
  entityType: PLATFORM_ENTITY.practice,
  entityIdColumn: 'user_id',
  projectionVersion: 1,
};

export const practiceMarkedApplier: ProjectionApplier<PlatformDatabase> = async (db, op) => {
  const { mark } = op.payload as unknown as PracticeMarkedPayload;
  const known = await db
    .selectFrom('practiceMarks')
    .select('mark')
    .where('userId', '=', op.entityId)
    .where('mark', '=', mark)
    .executeTakeFirst();
  if (known !== undefined) return;
  await db
    .insertInto('practiceMarks')
    .values({ userId: op.entityId, tenantId: op.tenantId, mark, markedAt: op.timestamp })
    .execute();
};

/** Everything noted of the person goes, so Latihan is as new to them. */
export const practiceRestartedApplier: ProjectionApplier<PlatformDatabase> = async (db, op) => {
  await db
    .deleteFrom('practiceMarks')
    .where('tenantId', '=', op.tenantId)
    .where('userId', '=', op.entityId)
    .execute();
};
