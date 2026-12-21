// v0 bootstrap CLI (api/02-auth §2; 01-domain-model §3.1). In ONE transaction it creates the
// tenant, its stores, the main-owner user (argon2id password verifier, no PIN), the system actor
// + system device (§3.6) + its chain-state row, the tenant op counter, and the three default roles
// (02-permissions §10) with the owner granted main_owner tenant-wide. Prints the one-time owner
// password exactly once. Refuses (non-zero exit, zero writes) if --owner-login already exists.
//
// DEVIATION (flagged): the task calls this "the bolusi_provision path". db-server exposes only
// forTenant (bolusi_app) and pg is boundary-locked to db-server, so this runs through
// forTenant(newTenantId) as bolusi_app — which CAN create a single tenant's rows (RLS WITH CHECK
// passes for the tenant it is creating) and relies on the GLOBAL login_identifier UNIQUE index for
// idempotency. Global reference data (`permissions`) is seeded by migration 0008, not here.
import { closeSync, openSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { ed25519 } from '@noble/curves/ed25519.js';
import { forTenant as dbForTenant, type ForTenant, type TenantDb } from '@bolusi/db-server';
import type { StoreKind } from '@bolusi/schemas';

import { createPasswordVerifier, randomBase58 } from '../crypto/index.js';
import { isUniqueViolation } from '../db-errors.js';
import { appendAudit } from '../identity/audit.js';
import { DEFAULT_ROLES } from '../identity/permissions.js';
import { insertStore } from '../identity/stores.js';
import { uuidv7 } from '../uuidv7.js';

export interface ProvisionOpts {
  readonly tenantName: string;
  readonly storeNames: readonly string[];
  /** Gudangs, after the shops: one that also sells, or a pure one (`warehouse_only`). */
  readonly warehouses?: readonly {
    readonly name: string;
    readonly kind: Exclude<StoreKind, 'store'>;
  }[];
  readonly ownerName: string;
  readonly ownerLogin: string;
}

export interface ProvisionDeps {
  readonly forTenant: ForTenant;
  readonly now: () => number;
  readonly createPasswordVerifier: (password: string) => Promise<string>;
  readonly generatePassword: () => string;
  readonly generateSystemKeypair: () => { publicKeyB64: string; secretKeyB64: string };
}

export interface ProvisionResult {
  readonly tenantId: string;
  readonly storeIds: string[];
  readonly ownerUserId: string;
  readonly systemUserId: string;
  readonly systemDeviceId: string;
  /** Printed once; only its verifier is stored. */
  readonly oneTimePassword: string;
  /** The system device's Ed25519 seed (base64) — a deployment secret for task 17's signer. */
  readonly systemDevicePrivateKeyB64: string;
}

export class OwnerLoginExistsError extends Error {
  constructor(login: string) {
    super(`--owner-login "${login}" already exists (globally unique); refusing to provision`);
    this.name = 'OwnerLoginExistsError';
  }
}

/** The default production deps (real crypto + db-server forTenant). */
export const defaultProvisionDeps: ProvisionDeps = {
  forTenant: dbForTenant,
  now: () => Date.now(),
  createPasswordVerifier,
  generatePassword: () => randomBase58(24),
  generateSystemKeypair: () => {
    const { secretKey, publicKey } = ed25519.keygen();
    return {
      publicKeyB64: Buffer.from(publicKey).toString('base64'),
      secretKeyB64: Buffer.from(secretKey).toString('base64'),
    };
  },
};

export async function provisionTenant(
  deps: ProvisionDeps,
  opts: ProvisionOpts,
): Promise<ProvisionResult> {
  if (opts.storeNames.length < 1) throw new Error('at least one --store-name is required');
  if (opts.ownerLogin === 'system') throw new Error('"system" is a reserved login identifier');

  const t = deps.now();
  const tenantId = uuidv7(t);
  const stores = [
    ...opts.storeNames.map((name) => ({ name, kind: 'store' as StoreKind })),
    ...(opts.warehouses ?? []),
  ].map((store) => ({ ...store, id: uuidv7(t) }));
  const storeIds = stores.map((store) => store.id);
  const ownerUserId = uuidv7(t);
  const systemUserId = uuidv7(t);
  const systemDeviceId = uuidv7(t);
  const oneTimePassword = deps.generatePassword();
  const passwordVerifier = await deps.createPasswordVerifier(oneTimePassword);
  const keypair = deps.generateSystemKeypair();

  try {
    await deps.forTenant(tenantId, async (db: TenantDb) => {
      await db
        .insertInto('tenants')
        .values({ id: tenantId, name: opts.tenantName, createdAt: BigInt(t) })
        .execute();
      await db.insertInto('tenantOpCounters').values({ tenantId }).execute();

      for (const store of stores) {
        await insertStore(db, {
          id: store.id,
          tenantId,
          name: store.name,
          kind: store.kind,
          at: t,
        });
      }

      // Main owner (§2: argon2id password verifier, pinVerifier absent).
      await db
        .insertInto('users')
        .values({
          id: ownerUserId,
          tenantId,
          name: opts.ownerName,
          loginIdentifier: opts.ownerLogin,
          passwordVerifier,
          status: 'active',
          isSystem: false,
          createdAt: BigInt(t),
          createdBy: null,
        })
        .execute();

      // System actor + system device (§3.6): actor never in a bundle; device signs conflict ops.
      await db
        .insertInto('users')
        .values({
          id: systemUserId,
          tenantId,
          name: 'system',
          loginIdentifier: null,
          passwordVerifier: null,
          status: 'active',
          isSystem: true,
          createdAt: BigInt(t),
          createdBy: null,
        })
        .execute();
      await db
        .insertInto('devices')
        .values({
          id: systemDeviceId,
          tenantId,
          storeId: null,
          kind: 'system',
          name: 'system',
          signingKeyPublic: keypair.publicKeyB64,
          tokenHash: null,
          enrolledAt: BigInt(t),
          enrolledBy: null,
          status: 'active',
        })
        .execute();
      await db
        .insertInto('systemDeviceChainState')
        .values({ tenantId, deviceId: systemDeviceId, lastSeq: 0n, lastHash: null })
        .execute();

      // Default roles + grants (02-permissions §10/§12). Owner gets main_owner tenant-wide.
      const roleIdByKey = new Map<string, string>();
      for (const role of DEFAULT_ROLES) {
        const roleId = uuidv7(t);
        roleIdByKey.set(role.key, roleId);
        await db
          .insertInto('roles')
          .values({
            id: roleId,
            tenantId,
            name: role.key,
            scopeType: role.scopeType,
            isSystemDefault: true,
            limited: role.limited ?? false,
            createdAt: BigInt(t),
          })
          .execute();
        for (const permissionId of role.permissionIds) {
          await db
            .insertInto('rolePermissions')
            .values({ roleId, permissionId, tenantId })
            .execute();
        }
      }
      const mainOwnerRoleId = roleIdByKey.get('main_owner') as string;
      await db
        .insertInto('userRoles')
        .values({ tenantId, userId: ownerUserId, roleId: mainOwnerRoleId, storeId: null })
        .execute();
      for (const storeId of storeIds) {
        await db
          .insertInto('userStores')
          .values({ userId: ownerUserId, storeId, tenantId })
          .execute();
      }

      // Provisioning audit rows: actor NULL, action 'cli:provision-tenant' (§2).
      for (const [entityType, entityId] of [
        ['tenant', tenantId],
        ['user', ownerUserId],
        ['user', systemUserId],
        ['device', systemDeviceId],
      ] as const) {
        await appendAudit(db, tenantId, {
          actorUserId: null,
          action: 'cli:provision-tenant',
          entityType,
          entityId,
          at: t,
        });
      }
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new OwnerLoginExistsError(opts.ownerLogin);
    throw err;
  }

  return {
    tenantId,
    storeIds,
    ownerUserId,
    systemUserId,
    systemDeviceId,
    oneTimePassword,
    systemDevicePrivateKeyB64: keypair.secretKeyB64,
  };
}

// ---------------------------------------------------------------------------
// CLI entry
// ---------------------------------------------------------------------------
// Secret emission (task 17's inherited finding from task 13's review-02, 2026-07-15).
//
// ── WHAT WAS WRONG ────────────────────────────────────────────────────────────────────────────
//
// This CLI printed the system device's Ed25519 PRIVATE KEY to stdout, unconditionally, labelled.
// review-02 sized it as a MINOR non-blocker for an operator-run step and was right about the
// blast radius — but pushed back on the posture, and that pushback is the reason this exists:
// stdout lands in terminal scrollback, in shell-history-adjacent tooling, in tmux buffers, in CI
// job logs, and in whatever `provision-tenant … | tee setup.txt` someone reaches for at 2am. A
// private key there is not a habit to normalize, and the key it prints signs
// `platform.conflict_detected` for the whole tenant, forever (10-db §12 — "server secret store,
// never in Postgres"). Task 17 is that key's consumer, so task 17 closes it.
//
// ── WHAT IS DONE, AND WHY BOTH ────────────────────────────────────────────────────────────────
//
// The task offered two options — a 0600 file, or a `--print-key` flag so the default never emits.
// Both ship, because they close different halves and neither is redundant:
//
//   * The DEFAULT writes the key to a file with mode 0600 and prints only its PATH. This is the
//     half that matters: the safe thing happens when the operator does nothing, so the protection
//     does not depend on anyone having read this comment.
//   * `--print-key` still allows stdout, EXPLICITLY. Removing the capability entirely would be
//     worse than it looks — an operator who genuinely needs the key in a pipe would go get it some
//     other way, and the other ways are worse (cat the file, and now it is in scrollback AND on
//     disk). A flag makes the unsafe path deliberate, greppable in a shell history, and reviewable.
//
// `wx` + `mode` is the mechanism, not `writeFileSync(path, data, { mode })`: `mode` applies ONLY on
// creation, so writing to a path that already exists as 0644 would silently keep 0644. `wx` refuses
// to overwrite at all — which also stops a second provisioning run from clobbering a live tenant's
// key file, a mistake with no undo.
//
// §2.5 applies (this is a real security surface): the adversarial tests ship with the change, and
// per §2.11 the guard is falsified — `cli-key-handling.test.ts` proves the default path does NOT
// emit the key, and that test has been watched go red by making it emit.

/** Where the default path writes the system-device key. */
export function defaultKeyPath(tenantId: string): string {
  return `system-device-${tenantId}.key`;
}

export interface EmitOptions {
  /** Explicit opt-in to stdout (`--print-key`). Default false — the key goes to a 0600 file. */
  readonly printKey: boolean;
  readonly keyPath: string;
}

export interface EmitPorts {
  readonly write: (line: string) => void;
  /** Create `path` with mode 0600, failing if it exists. Injected so the test can observe both. */
  readonly writeSecretFile: (path: string, contents: string) => void;
}

/** Create a file with mode 0600, refusing to overwrite (see the header for why `wx`). */
export function writeSecretFileSync(path: string, contents: string): void {
  const fd = openSync(path, 'wx', 0o600);
  try {
    writeFileSync(fd, contents);
  } finally {
    closeSync(fd);
  }
}

/**
 * Emit a provisioning result's human-facing output.
 *
 * Extracted from `main` so the key-handling rules are TESTABLE: `main` reads `process.argv` and
 * calls `process.exit`, so a test of it would be a test of the process. The security property —
 * "the default path does not put the key on stdout" — is a property of this function, and this
 * function is what the adversarial suite drives.
 */
export function emitProvisionOutput(
  result: ProvisionResult,
  options: EmitOptions,
  ports: EmitPorts,
): void {
  ports.write(`tenant provisioned: ${result.tenantId}\n`);
  ports.write(`owner user:         ${result.ownerUserId}\n`);
  // The owner's starting PASSWORD keeps its stdout path deliberately: the operator types it into a
  // login form within minutes, and 02's provisioning flow specifies it shown once. It stays valid
  // until the owner changes it (Settings, "Ganti kata sandi"), so the output says to do that.
  ports.write(`ONE-TIME PASSWORD (store securely, shown once): ${result.oneTimePassword}\n`);
  ports.write('Change it after the first sign-in: Settings, "Ganti kata sandi".\n');

  if (options.printKey) {
    ports.write(
      `SYSTEM DEVICE PRIVATE KEY (deployment secret for the conflict signer): ${result.systemDevicePrivateKeyB64}\n`,
    );
    return;
  }

  ports.writeSecretFile(options.keyPath, `${result.systemDevicePrivateKeyB64}\n`);
  // The PATH, never the key. An operator who wants it in a pipe passes --print-key.
  ports.write(
    `system key written to ${resolve(options.keyPath)}. The server needs this file in SYSTEM_KEY_DIR for as long as the business exists: never delete it. Restart the server so it reads it.\n`,
  );
}

// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const { parseArgs } = await import('node:util');
  // `pnpm ... provision-tenant -- --tenant-name ...` (api/02-auth §2) forwards a leading `--`
  // separator into argv; parseArgs would treat it as end-of-options and choke. Drop it.
  const args = process.argv.slice(2);
  const cleaned = args[0] === '--' ? args.slice(1) : args;
  const { values } = parseArgs({
    args: cleaned,
    options: {
      'tenant-name': { type: 'string' },
      'store-name': { type: 'string', multiple: true },
      // A Gudang that also sells and keeps a Kas counter, and a pure one that only keeps stock.
      'warehouse-name': { type: 'string', multiple: true },
      'warehouse-only-name': { type: 'string', multiple: true },
      'owner-name': { type: 'string' },
      'owner-login': { type: 'string' },
      // Explicit opt-in to putting the tenant signing key on stdout. Default: a 0600 file.
      'print-key': { type: 'boolean', default: false },
      'key-file': { type: 'string' },
      help: { type: 'boolean', default: false },
    },
  });

  const tenantName = values['tenant-name'];
  const storeNames = values['store-name'] ?? [];
  const ownerName = values['owner-name'];
  const ownerLogin = values['owner-login'];
  const usage =
    'usage: provision-tenant --tenant-name N --store-name S [--store-name S...] [--warehouse-name G...] [--warehouse-only-name G...] --owner-name N --owner-login L [--key-file PATH | --print-key]\n';
  if (values.help) {
    process.stdout.write(usage);
    return;
  }
  if (!tenantName || storeNames.length === 0 || !ownerName || !ownerLogin) {
    process.stderr.write(usage);
    process.exit(2);
  }

  try {
    const result = await provisionTenant(defaultProvisionDeps, {
      tenantName,
      storeNames,
      warehouses: [
        ...(values['warehouse-name'] ?? []).map((name) => ({ name, kind: 'warehouse' as const })),
        ...(values['warehouse-only-name'] ?? []).map((name) => ({
          name,
          kind: 'warehouse_only' as const,
        })),
      ],
      ownerName,
      ownerLogin,
    });
    // The one-time password is printed EXACTLY ONCE. The system-device PRIVATE KEY is NOT printed
    // unless --print-key is passed — by default it lands in a 0600 file (see emitProvisionOutput).
    emitProvisionOutput(
      result,
      {
        printKey: values['print-key'] ?? false,
        keyPath: values['key-file'] ?? defaultKeyPath(result.tenantId),
      },
      {
        write: (line) => process.stdout.write(line),
        writeSecretFile: writeSecretFileSync,
      },
    );
    process.exit(0);
  } catch (err) {
    if (err instanceof OwnerLoginExistsError) {
      process.stderr.write(`${err.message}\n`);
      process.exit(1);
    }
    process.stderr.write(`provisioning failed: ${String(err)}\n`);
    process.exit(1);
  }
}

// Run only when invoked directly (not when imported by the test suite).
if (
  process.argv[1]?.endsWith('provision-tenant.ts') ||
  process.argv[1]?.endsWith('provision-tenant.js')
) {
  void main();
}
