// The shop's barcode (`inventory.barcode_assigned`): written at a Gudang or a store, only the code worked
// out from the part's id, only on a part with no barcode, and kept through an edit from a device
// that had not heard of it. Real Postgres, the production modules.
import { type DB, type ForTenant, type TenantDb } from '@bolusi/db-server';
import { createTestDatabase } from '@bolusi/db-server/testing';
import { shopBarcode } from '@bolusi/modules/inventory';
import { ChainBuilder, makeWorld, type OpSpec } from '@bolusi/test-support';
import { sql, type Kysely } from 'kysely';
import { afterEach, beforeEach, expect, inject, test } from 'vitest';

import { resolveDeps, SERVER_MODULES } from '../../../src/deps.js';
import { serverCryptoPort } from '../../../src/oplog/crypto.js';
import { processPushBatch } from '../../../src/oplog/pipeline.js';
import type { OplogPipelineDeps } from '../../../src/oplog/types.js';
import { grantRole, provenIdentity, seedWorld } from '../oplog/helpers.js';

let db: Kysely<DB>;
let closeDb: (() => Promise<void>) | undefined;

function forTenantOn(handle: Kysely<DB>): ForTenant {
  return <T>(tenantId: string, fn: (tdb: TenantDb) => Promise<T>) =>
    handle.transaction().execute(async (trx) => {
      await sql`SET LOCAL ROLE bolusi_app`.execute(trx);
      await sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`.execute(trx);
      return fn(trx);
    });
}

beforeEach(async () => {
  const handle = await createTestDatabase(
    {
      maintenanceUri: inject('pgMaintenanceUri'),
      baseUri: inject('pgBaseUri'),
      owner: inject('pgOwner'),
    },
    expect.getState().testPath,
  );
  db = handle.db;
  closeDb = handle.close;
}, 120_000);

afterEach(async () => {
  await closeDb?.();
  closeDb = undefined;
});

const T0 = 1_726_000_100_000;
const id = (n: number): string =>
  `01920000-0000-7000-8000-0000000f${n.toString(16).padStart(4, '0')}`;
const LCD = id(1);
const BATTERY = id(2);

const details = (name: string, barcode: string | null) => ({
  name,
  nameAuto: false,
  code: null,
  barcode,
  categoryId: null,
  values: {},
  tags: [],
  fits: [],
});

const added = (itemId: string, name: string, barcode: string | null): OpSpec => ({
  type: 'inventory.item_added',
  entityType: 'inventory_item',
  entityId: itemId,
  storeId: null,
  timestamp: T0,
  payload: details(name, barcode),
});

const assigned = (itemId: string, barcode: string, at: number): OpSpec => ({
  type: 'inventory.barcode_assigned',
  entityType: 'inventory_item',
  entityId: itemId,
  storeId: null,
  timestamp: at,
  payload: { barcode },
});

async function gudang(seed: number) {
  const world = makeWorld(seed, serverCryptoPort);
  const chain = new ChainBuilder(world, serverCryptoPort, T0);
  await seedWorld(db, world, { lastSeq: 1, lastHash: chain.genesis().hash });
  await grantRole(db, {
    tenantId: world.tenantId,
    userId: world.userId,
    roleId: id(0x100),
    roleName: 'store_owner',
    permissionIds: SERVER_MODULES.flatMap((module) => Object.keys(module.permissions ?? {})),
  });
  const base = resolveDeps({ forTenant: forTenantOn(db), now: () => T0 + 3_600_000 });
  const deps: OplogPipelineDeps = {
    forTenant: base.forTenant,
    crypto: base.serverCrypto,
    now: base.now,
    newId: base.newOpLogId,
    registry: base.opRegistry,
    projections: base.projections,
  };
  /** Each op pushed alone, so a refusal stops only itself: `accepted`, or why it was refused. */
  const push = async (spec: OpSpec): Promise<string> => {
    const op = chain.append(spec);
    const result = await processPushBatch(deps, await provenIdentity(db, world), [op]);
    const outcome = result.results[0]!;
    return outcome.status === 'rejected' ? `${outcome.code}: ${outcome.reason}` : outcome.status;
  };
  const kind = (kind: 'store' | 'warehouse') =>
    db.updateTable('stores').set({ kind }).where('id', '=', world.storeId).execute();
  const barcodeOf = async (itemId: string) =>
    (
      await db
        .selectFrom('inventoryItems')
        .select('barcode')
        .where('id', '=', itemId)
        .executeTakeFirstOrThrow()
    ).barcode;
  return { push, kind, barcodeOf };
}

test('a part is given only the shop code worked out from its id, at a Gudang or a store', async () => {
  const g = await gudang(7401);
  await g.kind('warehouse');
  expect(await g.push(added(LCD, 'LCD Samsung A14', null))).toBe('accepted');
  // A code of anyone's choosing is refused, even a well-formed one.
  expect(await g.push(assigned(LCD, shopBarcode(BATTERY), T0 + 2))).toContain('barcodeNotShops');
  expect(await g.push(assigned(LCD, shopBarcode(LCD), T0 + 3))).toBe('accepted');
  // Two PCs printing it offline record the same code: the second stands too.
  expect(await g.push(assigned(LCD, shopBarcode(LCD), T0 + 4))).toBe('accepted');
  expect(await g.barcodeOf(LCD)).toBe(shopBarcode(LCD));

  // A store prints shelf labels too: its parts get the same code.
  await g.kind('store');
  expect(await g.push(added(BATTERY, 'Baterai Samsung A14', null))).toBe('accepted');
  expect(await g.push(assigned(BATTERY, shopBarcode(BATTERY), T0 + 5))).toBe('accepted');
  expect(await g.barcodeOf(BATTERY)).toBe(shopBarcode(BATTERY));
});

test('a factory barcode stands, and an edit made before the label keeps the shop code', async () => {
  const g = await gudang(7402);
  await g.kind('warehouse');
  expect(await g.push(added(BATTERY, 'Baterai Samsung A14', '8991234567890'))).toBe('accepted');
  expect(await g.push(assigned(BATTERY, shopBarcode(BATTERY), T0 + 1))).toContain('hasBarcode');
  expect(await g.barcodeOf(BATTERY)).toBe('8991234567890');

  expect(await g.push(added(LCD, 'LCD Samsung A14', null))).toBe('accepted');
  expect(await g.push(assigned(LCD, shopBarcode(LCD), T0 + 2))).toBe('accepted');
  // A rename from a device that still saw no barcode: the labels already on the parts still scan.
  expect(
    await g.push({
      type: 'inventory.item_edited',
      entityType: 'inventory_item',
      entityId: LCD,
      storeId: null,
      timestamp: T0 + 3,
      payload: { ...details('LCD Samsung A14 Original', null), archived: false },
    }),
  ).toBe('accepted');
  expect(await g.barcodeOf(LCD)).toBe(shopBarcode(LCD));
});
