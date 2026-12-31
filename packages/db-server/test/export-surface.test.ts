// Task 05 acceptance (d): the package's public export surface is a CURATED ALLOWLIST — a
// deliberate contract, reviewed as such, not a set any spec enumerates. Its authority is
// `../src/index.js`: that file is the single place the surface is defined, and its own header
// states that adding an export must fail this test on purpose — so growing the surface is a
// decision, never an accident. The array below is that file's hand-kept mirror; keeping the two
// in sync IS the contract, and each name's real justification lives at its call site (the
// per-entry notes below, matching the headers in src/index.ts).
//
// (This comment once cited "08-stack-and-repo §3.2's documented set" as the oracle. §3.2
// enumerates nothing — its db-server row is prose about a PROPERTY — so that citation made this
// list its own oracle: the way to legalise a new export was to edit the very list it was checked
// against. Task 63 removed the false citation and named the real authority.)
//
// What §3.2 / D7 / FR-1039 DO state — and what the sibling assertions below actually enforce — is
// the tenant-isolation PROPERTY: forTenant is the only exported way to reach a tenant table, and
// no raw pool/db handle is exported (migration runner excepted). That is the API half of the
// guarantee: RLS makes an unscoped query fail closed, and THIS makes it inexpressible. If the raw
// pool/db handle ever appears here, the wrapper stops being "the only exported way to query
// tenant tables" and the guarantee is reduced to a convention. The `queryish` and named-forbidden
// checks below are the load-bearing oracle for that property — their oracle is the SHAPE of the
// thing, not this list.
import { expect, test } from 'vitest';

import * as dbServer from '../src/index.js';

/**
 * The curated surface, mirroring `../src/index.js`: forTenant, the generated types (type-only, so
 * invisible at runtime), and the migration-runner entries — which 08 §3.2's prose explicitly
 * excepts from "the raw pool/db handle is not exported". Every other name is a deliberate addition
 * weighed against D7/FR-1039 at its own call site (the per-entry notes below).
 */
const EXPECTED_EXPORTS = [
  'InvalidTenantIdError',
  'MIGRATION_FOLDER',
  'createMigrator',
  'forTenant',
  'migrateDownToStart',
  'migrateToLatest',
  // D14 (10-db-schema §6.4): the three auth-entry cross-tenant lookups. They are fixed,
  // keyed, definer-gated functions — not a raw handle, and the `queryish` assertion below
  // still holds because they return plain records, not something with `selectFrom`.
  'findDeviceByTokenHash',
  'findControlSessionByTokenHash',
  'findLoginCredential',
  // Migration 0028: the customer's status page resolves its link code the same way, through one
  // definer function that returns where the servisan lives and nothing else.
  'findStatusLink',
  'findOrderLink',
  'findBookingLink',
  'findReportLink',
  // Migration 0037: the server's own check of unpaid QRIS charges lists them by tenant and id only.
  'findUnpaidQrisCharges',
  // Migration 0077: the evening summary push lists the businesses with a phone to tell, ids only.
  'findEveningTenants',
  // Task 204 (approach 1): the lookups' SQL as UNEXECUTED query builders, so @bolusi/harness
  // can run the production statement against its own handle instead of a hand-copied mirror.
  // Deliberately NOT functions that accept a `Kysely` — threading an external executor into this
  // package's authz path would be a §6 security-control change. A builder executes nothing by
  // itself, `getDb` stays private, and no handle is exported, so D7/FR-1039 is unchanged. They are
  // not `queryish` either: a `sql` fragment exposes no `selectFrom`.
  'deviceByTokenHashQuery',
  'controlSessionByTokenHashQuery',
  'loginCredentialQuery',
  'mapControlSessionRow',
  // The status page's lookup, on the same terms (the emulator lane serves the page too).
  'statusLinkQuery',
  'orderLinkQuery',
  'bookingLinkQuery',
  'reportLinkQuery',
  'unpaidQrisChargesQuery',
  'eveningTenantsQuery',
  // Task 47: the server watermark store (10-db §8). It CONSUMES a tenant-bound handle rather
  // than producing one, and returns a read/advance store with no `selectFrom` — so the D7
  // invariant this file guards is unchanged, and the `queryish` assertion below still covers it.
  'createServerWatermarkStore',
  // Task 208: the ONE `userPinVerifiers` row builder, shared by apps/server's `writeVerifier` and the
  // harness lane seed. A PURE mapping — plain values in, a plain object out — so it touches no handle
  // and the `queryish` assertion below still holds.
  'buildPinVerifierRow',
  // Task 49: the server projection engine factory (10-db §3 step 6). Same shape as the watermark
  // store — it CONSUMES a `forTenant` handle and returns a `ProjectionEngine` (apply/rebuild
  // methods, no `selectFrom`), so D7 and the `queryish` assertion below are untouched.
  'createServerProjectionEngine',
  // Task 17: Rule 1's candidate query (01 §8.2). Same shape again — it CONSUMES a tenant-bound
  // handle and returns plain `{opId, beforeProbe}` records, so D7 and `queryish` are untouched. It
  // is here rather than in apps/server because `test:rls` (the only real-PG16 lane) is
  // `--project db-server`, and Rule 1's `server_seq > last_pull_cursor` is the int8 comparison D16
  // forbids a substitute from being the sole witness for.
  'findRule1Candidates',
  // Task 17: Rule 2's canonical-order probe (01 §8.2 / 03 §11). Same shape and same reason as
  // findRule1Candidates — a row-value comparison Postgres must do, over columns the production
  // driver marshals as strings.
  'existsPrecedingOp',
  // The phone catalog (migration 0016): global reference data. Plain records out, and the writer
  // runs fixed statements over the catalog tables only, so D7 and `queryish` are untouched.
  'createPhoneCatalogWriter',
  'readPhoneModelPhoto',
  'readPhoneModels',
  // The same over a handle the caller already holds (the harness's PGlite): they consume one, never
  // produce one.
  'createPhoneCatalogWriterOn',
  'readPhoneModelPhotoFrom',
  'readPhoneModelsFrom',
  // Migration 0135: the server's wrong-guess counters. A factory of fixed statements on a pool of
  // its own over one global table of hashed keys and counts; it hands back no handle.
  'createGuessWindowStore',
  'guessWindowStoreOn',
  // The server's boot check that it connects as a row-security-bound role. Returns nothing.
  'assertRowSecurityRole',
].sort();

test('the package exports exactly the curated surface', () => {
  expect(Object.keys(dbServer).sort()).toEqual(EXPECTED_EXPORTS);
});

test('the package exports no raw db, pool, or handle-producing factory', () => {
  // Named explicitly rather than inferred from the list above: these are the specific escape
  // hatches D7 exists to close, so they get their own assertion that reads as intent.
  for (const forbidden of ['db', 'getDb', 'pool', 'getPool', 'kysely', 'createForTenant']) {
    expect(Object.keys(dbServer)).not.toContain(forbidden);
  }
});

test('forTenant is the only exported way to reach a tenant table', () => {
  expect(typeof dbServer.forTenant).toBe('function');

  // Nothing else exported may hand back something queryable. The migration entries take a db
  // rather than producing one, so they cannot be used to obtain a handle.
  const queryish = Object.entries(dbServer).filter(
    ([, value]) => typeof value === 'object' && value !== null && 'selectFrom' in (value as object),
  );
  expect(queryish).toEqual([]);
});
