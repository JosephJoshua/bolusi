// Registering a device (api/02-auth §4.3): the one place a `devices` row is made and its token
// minted. An owner's enrolment and the collection of an approved browser request both come here, so
// the checks on a new identity and what its first bundle holds cannot drift apart.
import type { TenantDb } from '@bolusi/db-server';
import type { DevicePlatform, EnrollRes } from '@bolusi/schemas';

import { mintToken, sha256Hex } from '../crypto/index.js';
import { ApiError } from '../errors.js';
import { isUniqueViolation } from '../db-errors.js';
import { appendAudit } from './audit.js';
import { buildBundle, bundleEtag } from './bundle.js';
import { IdentityError } from './errors.js';

export interface NewDevice {
  readonly tenantId: string;
  readonly store: { readonly id: string; readonly name: string };
  readonly deviceId: string;
  readonly devicePublicKeyB64: string;
  readonly deviceName: string;
  readonly platform: DevicePlatform;
  /** Who set it up: the enrolling owner, or the owner who approved a browser request. */
  readonly enrolledBy: string;
  /** Whose own device it is (permission-scoped sync); null for one the store shares. */
  readonly personalUserId: string | null;
  readonly now: number;
}

/** Register `device`, inside the caller's tenant transaction, and answer as enrolment does. */
export async function registerDevice(db: TenantDb, device: NewDevice): Promise<EnrollRes> {
  const { tenantId, now } = device;
  // deviceId unused.
  const dupId = await db
    .selectFrom('devices')
    .select('id')
    .where('id', '=', device.deviceId)
    .executeTakeFirst();
  if (dupId !== undefined) throw new IdentityError('ENROLL_DEVICE_ID_TAKEN');

  // pubkey unused.
  const dupKey = await db
    .selectFrom('devices')
    .select('id')
    .where('signingKeyPublic', '=', device.devicePublicKeyB64)
    .executeTakeFirst();
  if (dupKey !== undefined) throw new IdentityError('ENROLL_KEY_REUSED');

  // Held to the end: closing the store waits for this, and then counts the device.
  const open = await db
    .selectFrom('stores')
    .select('id')
    .where('id', '=', device.store.id)
    .where('closedAt', 'is', null)
    .forShare()
    .executeTakeFirst();
  if (open === undefined) throw new ApiError('PERMISSION_DENIED');

  // Register + mint.
  const deviceToken = mintToken('bdt_');
  try {
    await db
      .insertInto('devices')
      .values({
        id: device.deviceId,
        tenantId,
        storeId: device.store.id,
        kind: 'member',
        name: device.deviceName,
        signingKeyPublic: device.devicePublicKeyB64,
        tokenHash: sha256Hex(deviceToken),
        enrolledAt: BigInt(now),
        enrolledBy: device.enrolledBy,
        personalUserId: device.personalUserId,
        status: 'active',
      })
      .execute();
  } catch (err) {
    // `devices.id` is a GLOBAL uuid PK. The `dupId` SELECT above is RLS-scoped, so a device id an
    // RLS-hidden row in ANOTHER tenant already holds reads as absent and we reach this INSERT — which
    // trips the global PK (RLS filters SELECTs, not unique-index conflicts, 10-db §6). Map it to the
    // SAME 409 ENROLL_DEVICE_ID_TAKEN a same-tenant duplicate gets, so cross-tenant and same-tenant
    // existence are indistinguishable — never a 500 that singles out cross-tenant existence
    // (security-guide §2.2; task 114). Fails closed.
    if (isUniqueViolation(err)) throw new IdentityError('ENROLL_DEVICE_ID_TAKEN');
    throw err;
  }

  await appendAudit(db, tenantId, {
    actorUserId: device.enrolledBy,
    action: 'device.enrolled',
    entityType: 'device',
    entityId: device.deviceId,
    after: {
      storeId: device.store.id,
      deviceName: device.deviceName,
      platform: device.platform,
      personalUserId: device.personalUserId,
    },
    at: now,
  });

  const tenant = await db
    .selectFrom('tenants')
    .select(['id', 'name'])
    .where('id', '=', tenantId)
    .executeTakeFirstOrThrow();
  const bundle = await buildBundle(db, tenantId, device.store.id, device.personalUserId);
  return {
    deviceId: device.deviceId,
    deviceToken,
    tenant: { id: tenant.id, name: tenant.name },
    store: { id: device.store.id, name: device.store.name },
    settings: bundle.settings,
    bundle,
    bundleEtag: bundleEtag(bundle),
    serverTime: now,
  };
}
