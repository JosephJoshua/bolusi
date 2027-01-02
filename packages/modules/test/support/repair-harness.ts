// A full `repair` runtime over in-memory SQLite: the real command and query runtimes, the real
// projection engine and the real client migrations, with the agreed role split — a cashier, two
// technicians, the owners (only they cancel) and a user with no grants. Built the same way as the notes harness.
import { sql, CamelCasePlugin, Kysely } from 'kysely';

import { createClientDialect, type ClientDatabase, type DbDriver } from '@bolusi/db-client';
import type { Location, MediaRef, SignedOperation, VideoRef } from '@bolusi/schemas';
import { mulberry32, noblePort, randomBytes as prngBytes, opRowOf } from '@bolusi/test-support';
import { openMigratedDriver } from '@bolusi/sqlite-test-driver';

import {
  AUTH_PERMISSION,
  authModule,
  assemblePermissionRegistry,
  bytesToBase64,
  bytesToHex,
  createModuleRuntime,
  insertOpLogRow,
  ledSpan,
  markSyncResult,
  operationFromSignedCoreJcs,
  createProjectionEngine,
  SearchIndexCache,
  createUuidV7Generator,
  PermissionEvaluator,
  PLATFORM_PERMISSION,
  platformModule,
  registerModules,
  type AnyModuleDefinition,
  type DecisionPrompt,
  type DirectoryGrant,
  type DirectoryRole,
  type ModulePermissionManifest,
  type ModuleRuntime,
  type OpRuleContext,
  type LimitAmounts,
} from '@bolusi/core';

import { APPROVAL_OP, APPROVAL_PERMISSION } from '../../src/approvals/constants.js';
import {
  approvalsModule,
  inventoryModule,
  moneyModule,
  payModule,
  purchasingModule,
} from '../../src/index.js';
import { INVENTORY_PERMISSION } from '../../src/inventory/index.js';
import { MONEY_PERMISSION } from '../../src/money/index.js';
import { PAY_PERMISSION } from '../../src/pay/index.js';
import { PURCHASING_PERMISSION } from '../../src/purchasing/index.js';
import { repairModule, REPAIR_PERMISSION } from '../../src/repair/index.js';
import { salesModule, SALES_PERMISSION } from '../../src/sales/index.js';
import { DEFAULT_INTAKE_OPTIONS } from '../../src/repair/intake-options.js';
import { permissionsFor, PRESET_ROLE_ABILITIES } from '../../src/role-abilities.js';
import { SqliteOpStore } from './harness.js';

const CASHIER_ROLE = 'role-cashier';
const TECHNICIAN_ROLE = 'role-technician';
const ACCOUNTANT_ROLE = 'role-accountant';
/** The business's accountant, who only reads Laporan. */
export const ACCOUNTANT_ID = '01920000-0000-7000-8000-0000000ffffe';
const SALES_ROLE = 'role-sales';
/** Serves customers and sends their goods to the cashier. */
export const SALESPERSON_ID = '01920000-0000-7000-8000-0000000ffffd';
const OWNER_ROLE = 'role-owner';
const STORE_OWNER_ROLE = 'role-store-owner';
const MANAGER_ROLE = 'role-manager';
/** The manager's limits at the harness store (core authz/limits.ts). */
export const MANAGER_LIMITS = { perRecord: 50_000, perDay: 1_000_000 } as const;
// A fixed id, not one from the seeded generator: drawing another would shift every id after it.
const MANAGER_ID = '0191e000-0000-7000-8000-00000000a11a';
const P = REPAIR_PERMISSION;
const M = MONEY_PERMISSION;
const I = INVENTORY_PERMISSION;
const B = PURCHASING_PERMISSION;
const W = PAY_PERMISSION;
const S = SALES_PERMISSION;
/** Perlu dicek: reading what the server flagged, and marking it checked. */
const CHECKS = [PLATFORM_PERMISSION.conflictView, PLATFORM_PERMISSION.conflictAcknowledge];

// Every role asks for and answers approvals (the decision's own permission says what), and sees
// its own pay.
const role = (permissionIds: readonly string[], scopeType = 'store'): DirectoryRole => ({
  scopeType,
  permissionIdsJson: JSON.stringify([...permissionIds, APPROVAL_PERMISSION.use, W.own]),
});

// Query rows are read loosely in tests; the query modules own the real row types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- assertions pick fields per test
export type QueryRow = any;

export interface RepairHarness {
  readonly runtime: ModuleRuntime<ClientDatabase>;
  readonly db: Kysely<ClientDatabase>;
  readonly engine: ReturnType<typeof createProjectionEngine<ClientDatabase>>;
  /** Judges an op by its type's rule against this device's records, as push ingestion would.
   *  Everyone holds every permission with no limit, unless `withinLimit` says otherwise. */
  readonly checkRule: (
    op: SignedOperation,
    withinLimit?: OpRuleContext<never>['withinLimit'],
    /** Who holds what instead, the server's clock (none: judged as a device does), and what kind
     *  of store each is (none: the device knows no other store). */
    extra?: Partial<
      Pick<
        OpRuleContext<never>,
        | 'holdsPermission'
        | 'receivedAt'
        | 'bySystem'
        | 'storeKind'
        | 'storeClosed'
        | 'deviceSyncedAt'
        | 'unheard'
        | 'pulled'
        | 'stands'
        | 'refusedBefore'
        | 'unheardFrom'
      >
    >,
  ) => Promise<void>;
  readonly tenantId: string;
  readonly storeId: string;
  readonly deviceId: string;
  /** The device's Ed25519 public key, base64 — what a server's devices sidecar would carry. */
  readonly signingKeyPublic: string;
  readonly cashierId: string;
  readonly technicianId: string;
  readonly technician2Id: string;
  readonly zeroUserId: string;
  /** Holds every repair permission tenant-wide, as the franchise owner does. */
  readonly ownerId: string;
  /**
   * May hide intake options at this store (not change the franchise's lists), cancel repairs and
   * set the store's cancellation fees.
   */
  readonly storeOwnerId: string;
  /** A Manajer: the counter's and the technician's work plus owners' decisions, within
   *  {@link MANAGER_LIMITS}. */
  readonly managerId: string;
  /** Run a repair command as `userId`. */
  run<K extends keyof typeof repairModule.commands>(
    command: K,
    input: Parameters<(typeof repairModule.commands)[K]['input']['parse']>[0],
    userId: string,
  ): Promise<unknown>;
  /** Run an inventory command as `userId` (parts drawn for servisan). */
  runInventory<K extends keyof typeof inventoryModule.commands>(
    command: K,
    input: Parameters<(typeof inventoryModule.commands)[K]['input']['parse']>[0],
    userId: string,
  ): Promise<unknown>;
  /** Run an inventory query as `userId`. */
  queryInventory<K extends keyof typeof inventoryModule.queries>(
    query: K,
    input: unknown,
    userId: string,
  ): Promise<{ rows: readonly QueryRow[]; nextCursor: string | null }>;
  /** Run a purchasing command as `userId`. */
  purchasing<K extends keyof typeof purchasingModule.commands>(
    command: K,
    input: Parameters<(typeof purchasingModule.commands)[K]['input']['parse']>[0],
    userId: string,
  ): Promise<unknown>;
  /** Run a purchasing query as `userId`. */
  purchasingQuery<K extends keyof typeof purchasingModule.queries>(
    query: K,
    input: unknown,
    userId: string,
  ): Promise<{ rows: readonly QueryRow[]; nextCursor: string | null }>;
  /** Run a money command as `userId`. */
  money<K extends keyof typeof moneyModule.commands>(
    command: K,
    input: Parameters<(typeof moneyModule.commands)[K]['input']['parse']>[0],
    userId: string,
  ): Promise<unknown>;
  /** Run a money query as `userId`. */
  moneyQuery<K extends keyof typeof moneyModule.queries>(
    query: K,
    input: unknown,
    userId: string,
  ): Promise<{ rows: readonly QueryRow[]; nextCursor: string | null }>;
  /** Run a pay command as `userId`. */
  pay<K extends keyof typeof payModule.commands>(
    command: K,
    input: Parameters<(typeof payModule.commands)[K]['input']['parse']>[0],
    userId: string,
  ): Promise<unknown>;
  /** Run a pay query as `userId`. */
  payQuery<K extends keyof typeof payModule.queries>(
    query: K,
    input: unknown,
    userId: string,
  ): Promise<{ rows: readonly QueryRow[]; nextCursor: string | null }>;
  /** Run a sales command as `userId`. */
  sales<K extends keyof typeof salesModule.commands>(
    command: K,
    input: Parameters<(typeof salesModule.commands)[K]['input']['parse']>[0],
    userId: string,
  ): Promise<unknown>;
  /** Run a sales query as `userId`. */
  salesQuery<K extends keyof typeof salesModule.queries>(
    query: K,
    input: unknown,
    userId: string,
  ): Promise<{ rows: readonly QueryRow[]; nextCursor: string | null }>;
  /** Run an approvals command as `userId`. */
  approvals<K extends keyof typeof approvalsModule.commands>(
    command: K,
    input: Parameters<(typeof approvalsModule.commands)[K]['input']['parse']>[0],
    userId: string,
  ): Promise<unknown>;
  /** Run an approvals query as `userId`. */
  approvalsQuery<K extends keyof typeof approvalsModule.queries>(
    query: K,
    input: unknown,
    userId: string,
  ): Promise<{ rows: readonly QueryRow[]; nextCursor: string | null }>;
  queryPlatform<K extends keyof typeof platformModule.queries>(
    query: K,
    input: Parameters<(typeof platformModule.queries)[K]['input']['parse']>[0],
    userId: string,
  ): Promise<{ rows: readonly unknown[] }>;
  /** Run a platform command (the owner's search words) as `userId`. */
  platform<K extends keyof typeof platformModule.commands>(
    command: K,
    input: Parameters<(typeof platformModule.commands)[K]['input']['parse']>[0],
    userId: string,
  ): Promise<unknown>;
  /** Run a repair query as `userId`. */
  query<K extends keyof typeof repairModule.queries>(
    query: K,
    input: unknown,
    userId: string,
  ): Promise<{ rows: readonly QueryRow[]; nextCursor: string | null }>;
  /** Whether `userId` holds `permission` here, as the screens ask it. */
  hasPermission(userId: string, permission: string): boolean;
  /** Every op this device appended, in seq order (for replaying onto another harness). */
  ownOps(): Promise<SignedOperation[]>;
  deliverPulled(op: SignedOperation, arrivalSeq: number): Promise<void>;
  photo(n: number): MediaRef;
  /** An ownership video clip, signed like a photo. */
  video(n: number): VideoRef;
  /** Moves the device's clock on, so changes after it are signed that much later. */
  advance(ms: number): void;
  /** The device's clock now, for checks that mirror a rule's time window. */
  now(): number;
  /**
   * Does `work`, answers what it answered, then takes back every row it wrote (attempts nest), so a
   * test can try many next steps from one state. Search caches are not taken back.
   */
  attempt<T>(work: () => Promise<T>): Promise<T>;
  /** Someone leaves: they hold nothing at this store any more. */
  deactivate(userId: string): void;
  close(): Promise<void>;
}

/**
 * A driver whose writes can be tried and taken back: inside `attempt`, a transaction the code opens
 * becomes a savepoint, so all of it can be rolled back when the attempt ends.
 */
function undoable(inner: DbDriver): {
  readonly driver: DbDriver;
  readonly attempt: RepairHarness['attempt'];
} {
  let depth = 0;
  const nested: Readonly<Record<string, readonly string[]>> = {
    begin: ['SAVEPOINT nested'],
    commit: ['RELEASE nested'],
    rollback: ['ROLLBACK TO nested', 'RELEASE nested'],
  };
  const execute: DbDriver['execute'] = async (statement, params) => {
    const instead = depth === 0 ? undefined : nested[statement.trim().toLowerCase()];
    if (instead === undefined) return inner.execute(statement, params);
    for (const each of instead) await inner.execute(each);
    return { rows: [], rowsAffected: 0, insertId: null };
  };
  const driver: DbDriver = {
    ...inner,
    execute,
    begin: async () => void (await execute('BEGIN')),
    commit: async () => void (await execute('COMMIT')),
    rollback: async () => void (await execute('ROLLBACK')),
  };
  const attempt: RepairHarness['attempt'] = async (work) => {
    depth += 1;
    const point = `attempt_${depth}`;
    await inner.execute(`SAVEPOINT ${point}`);
    try {
      return await work();
    } finally {
      await inner.execute(`ROLLBACK TO ${point}`);
      await inner.execute(`RELEASE ${point}`);
      depth -= 1;
    }
  };
  return { driver, attempt };
}

export async function openRepairHarness(
  seed: number,
  shared?: { tenantId: string; storeId: string; users: readonly string[] },
  options: {
    readonly readHere?: (permissionId: string) => boolean;
    /** The server refused the signed-in person's PIN: what is not here says `PIN_REFUSED`. */
    readonly pinRefused?: boolean;
    /** Whether the device can prove a person's decision (a shared device with no PIN checked). */
    readonly decisionProven?: (userId: string) => boolean;
    /** The app's approval PIN prompt (core port.ts `retryAfterDecision`). */
    readonly askDecision?: DecisionPrompt;
    /** What the Manajer role's limits are here, over `MANAGER_LIMITS`. */
    readonly managerLimits?: Partial<LimitAmounts>;
    /** What the Manajer role holds here besides its own. */
    readonly managerAlso?: readonly string[];
    /** The device's own store, when it is only visiting the harness's (a store visit). */
    readonly homeStoreId?: string;
    /** The store visited has closed. */
    readonly visitClosed?: boolean;
    /** Where the device is; nowhere known when left out. */
    readonly location?: Location;
  } = {},
): Promise<RepairHarness> {
  const { driver, attempt } = undoable(await openMigratedDriver());
  const db = new Kysely<ClientDatabase>({
    dialect: createClientDialect(driver),
    plugins: [new CamelCasePlugin({ underscoreBetweenUppercaseLetters: true })],
  });

  const registry = registerModules([
    repairModule as unknown as AnyModuleDefinition<ClientDatabase>,
    inventoryModule as unknown as AnyModuleDefinition<ClientDatabase>,
    purchasingModule as unknown as AnyModuleDefinition<ClientDatabase>,
    moneyModule as unknown as AnyModuleDefinition<ClientDatabase>,
    approvalsModule as unknown as AnyModuleDefinition<ClientDatabase>,
    payModule as unknown as AnyModuleDefinition<ClientDatabase>,
    salesModule as unknown as AnyModuleDefinition<ClientDatabase>,
    platformModule as unknown as AnyModuleDefinition<ClientDatabase>,
    authModule as unknown as AnyModuleDefinition<ClientDatabase>,
  ]);
  const engine = createProjectionEngine(db, registry.projections);

  const prng = mulberry32(seed);
  const clock = { value: 1_726_000_000_000 + seed * 1_000_000 };
  const staticIds = createUuidV7Generator({
    now: () => 1_726_000_000_000,
    randomBytes: (n) => prngBytes(prng, n),
  });
  const tenantId = shared?.tenantId ?? staticIds();
  const storeId = shared?.storeId ?? staticIds();
  const [cashierId, technicianId, technician2Id, zeroUserId, ownerId, storeOwnerId] =
    shared?.users ?? [staticIds(), staticIds(), staticIds(), staticIds(), staticIds(), staticIds()];
  const deviceId = staticIds();
  const keypair = noblePort.ed25519Keygen(prngBytes(prng, 32));
  const newId = createUuidV7Generator({
    now: () => clock.value,
    randomBytes: (n) => prngBytes(prng, n),
  });

  const users = new Map<string, { status: 'active' | 'deactivated' }>(
    [
      cashierId!,
      technicianId!,
      technician2Id!,
      zeroUserId!,
      ownerId!,
      storeOwnerId!,
      MANAGER_ID,
      ACCOUNTANT_ID,
      SALESPERSON_ID,
    ].map((id) => [id, { status: 'active' }]),
  );
  const evaluator = new PermissionEvaluator(
    assemblePermissionRegistry([
      repairModule as unknown as ModulePermissionManifest,
      inventoryModule as unknown as ModulePermissionManifest,
      purchasingModule as unknown as ModulePermissionManifest,
      moneyModule as unknown as ModulePermissionManifest,
      approvalsModule as unknown as ModulePermissionManifest,
      payModule as unknown as ModulePermissionManifest,
      salesModule as unknown as ModulePermissionManifest,
      platformModule as unknown as ModulePermissionManifest,
      // Its permissions only: who is an owner (core auth/staff.ts OWNER_POWER_PERMISSIONS).
      authModule as unknown as ModulePermissionManifest,
    ]),
    {
      load: () =>
        Promise.resolve({
          tenantId,
          users,
          roles: new Map<string, DirectoryRole>([
            [
              CASHIER_ROLE,
              role([
                P.read,
                P.intake,
                P.assign,
                P.quoteChange,
                P.handover,
                M.read,
                M.receive,
                M.moveCash,
                M.countCash,
                I.read,
                I.useParts,
                // The Kasir preset counts in deliveries and transfers (owner decision 2026-12-01).
                I.receive,
                S.read,
                S.prepare,
                S.sell,
                // Every role clocks in (role-abilities ROLE_BASE_PERMISSIONS).
                W.clock,
                PLATFORM_PERMISSION.setLocale,
              ]),
            ],
            [
              TECHNICIAN_ROLE,
              role([P.read, P.work, I.read, I.useParts, W.clock, PLATFORM_PERMISSION.setLocale]),
            ],
            [ACCOUNTANT_ROLE, role([...permissionsFor(new Set(PRESET_ROLE_ABILITIES.accountant))])],
            [SALES_ROLE, role([...permissionsFor(new Set(PRESET_ROLE_ABILITIES.sales))])],
            [
              OWNER_ROLE,
              role(
                [
                  ...Object.values(P),
                  ...Object.values(I),
                  ...Object.values(M),
                  ...Object.values(B),
                  ...Object.values(W),
                  ...Object.values(S),
                  PLATFORM_PERMISSION.manageSearchWords,
                  PLATFORM_PERMISSION.readSearchWords,
                  PLATFORM_PERMISSION.setLocale,
                  ...CHECKS,
                  // An owner's power over people (core auth/staff.ts OWNER_POWER_PERMISSIONS).
                  AUTH_PERMISSION.userCreate,
                  AUTH_PERMISSION.userEdit,
                  AUTH_PERMISSION.tenantConfigure,
                ],
                'tenant',
              ),
            ],
            [
              STORE_OWNER_ROLE,
              role([
                P.read,
                P.intake,
                P.quoteChange,
                P.hideIntakeOptions,
                P.cancel,
                P.discount,
                P.setCancelFees,
                P.correctDownPayment,
                P.setPrintSettings,
                P.setStorePrices,
                P.setUncollectedDays,
                P.setSkills,
                P.warrantyException,
                P.releaseDevice,
                P.editCustomer,
                AUTH_PERMISSION.userCreate,
                AUTH_PERMISSION.userEdit,
                PLATFORM_PERMISSION.setLocale,
                ...CHECKS,
                // Categories are the business owner's alone (a tenant-wide permission).
                ...Object.values(I).filter((id) => id !== I.manageCategories),
                ...Object.values(M).filter(
                  (id) => id !== M.manageCentralAccounts && id !== M.manageCategories,
                ),
                ...Object.values(B),
                // BPJS for the business is the business owner's alone.
                ...Object.values(W).filter((id) => id !== W.managePayroll),
                // The category list and the list prices are the business owner's alone.
                ...Object.values(S).filter((id) => id !== S.manageCategories && id !== S.setPrices),
              ]),
            ],
            [
              MANAGER_ROLE,
              {
                ...role([
                  P.read,
                  P.intake,
                  P.work,
                  P.assign,
                  P.setSkills,
                  P.quoteChange,
                  P.handover,
                  P.cancel,
                  P.discount,
                  P.correctDownPayment,
                  P.warrantyException,
                  M.read,
                  M.receive,
                  M.moveCash,
                  M.countCash,
                  M.recordIncome,
                  M.refund,
                  M.voidPayment,
                  M.extendCredit,
                  I.read,
                  I.useParts,
                  I.count,
                  I.manageOpname,
                  W.advances,
                  W.attendance,
                  S.read,
                  S.prepare,
                  S.sell,
                  S.setCustomerCategory,
                  S.bill,
                  P.editCustomer,
                  S.discount,
                  PLATFORM_PERMISSION.setLocale,
                  ...(options.managerAlso ?? []),
                ]),
                limits: new Map([[storeId, { ...MANAGER_LIMITS, ...options.managerLimits }]]),
              },
            ],
          ]),
          grantsByUser: new Map<string, readonly DirectoryGrant[]>([
            [cashierId!, [{ roleId: CASHIER_ROLE, storeId }]],
            [technicianId!, [{ roleId: TECHNICIAN_ROLE, storeId }]],
            [technician2Id!, [{ roleId: TECHNICIAN_ROLE, storeId }]],
            [ACCOUNTANT_ID, [{ roleId: ACCOUNTANT_ROLE, storeId }]],
            [SALESPERSON_ID, [{ roleId: SALES_ROLE, storeId }]],
            [zeroUserId!, []],
            [ownerId!, [{ roleId: OWNER_ROLE, storeId: null }]],
            [storeOwnerId!, [{ roleId: STORE_OWNER_ROLE, storeId }]],
            [MANAGER_ID, [{ roleId: MANAGER_ROLE, storeId }]],
          ]),
        }),
    },
  );
  await evaluator.prime();

  const runtime = createModuleRuntime(registry, db, {
    device: { tenantId, storeId, deviceId },
    evaluator,
    store: new SqliteOpStore(driver, db),
    crypto: noblePort,
    clock: { now: () => (clock.value += 1) },
    // The server's clock is right, and it took the newest op it sent here just after it was made.
    readClock: async () => {
      const { rows } = await sql<{ latest: number }>`
        SELECT timestamp_ms AS latest FROM operations WHERE sync_status = 'synced'
        ORDER BY timestamp_ms DESC LIMIT 1
      `.execute(db);
      const latest = rows[0]?.latest;
      return {
        lastServerTime: latest === undefined ? null : latest + 1,
        lastServerTimeReceivedAt: null,
      };
    },
    idSource: newId,
    location: { getBestFix: () => options.location ?? null },
    signingKey: { getSigningKey: () => keypair.secretKey },
    applyProjection: (op) => engine.applyAppendedOp(op).then(() => undefined),
    syncScheduler: { schedule: () => undefined },
    // The device's live search cache, fed by this engine's applies (local and pulled).
    search: new SearchIndexCache(engine.invalidation),
    ...(options.homeStoreId === undefined ? {} : { homeStoreId: options.homeStoreId }),
    ...(options.visitClosed === undefined ? {} : { visitClosed: options.visitClosed }),
    ...(options.decisionProven === undefined ? {} : { decisionProven: options.decisionProven }),
    ...(options.askDecision === undefined ? {} : { askDecision: () => options.askDecision! }),
    ...(options.readHere === undefined
      ? {}
      : {
          dataHere: {
            readHere: options.readHere,
            whenHere: (permissionId: string) =>
              Promise.resolve(options.readHere?.(permissionId) ?? true),
            pinRefused: () => options.pinRefused === true,
          },
        }),
  });

  await runtime.commands.emitRuntimeOp({
    type: 'auth.device_enrolled',
    entityType: 'device',
    entityId: deviceId,
    payload: { enrolledDeviceId: deviceId },
    userId: cashierId!,
  });

  let photoCounter = 0;
  const photo = (n: number): MediaRef => {
    photoCounter += 1;
    const hex = (n * 1000 + photoCounter).toString(16).padStart(12, '0');
    return {
      mediaId: `01920000-0000-7000-8000-${hex}`,
      // Digest-shaped (random hex), so size and compression measurements see a real hash.
      sha256: bytesToHex(prngBytes(mulberry32(n * 1000 + photoCounter), 32)),
      mime: 'image/jpeg',
      type: 'image',
      sizeBytes: 120_000,
      capturedAt: clock.value,
      location: null,
      userId: cashierId!,
      deviceId,
    };
  };

  /**
   * Whether the server takes the approval as it is about to be made, with every op of its decision
   * and nothing left over (core `ledSpan`): so each kind's `records` names what its command writes.
   */
  const requireLedWhole = async (input: unknown, userId: string): Promise<void> => {
    const made = await attempt(async () => {
      try {
        await runtime.commands.execute(
          approvalsModule.commands['approveRequest'] as never,
          input as never,
          runtime.commands.createContext(userId),
        );
      } catch {
        return [];
      }
      const rows = await db
        .selectFrom('operations')
        .select(['signedCoreJcs', 'hash', 'signature'])
        .where('deviceId', '=', deviceId)
        .orderBy('seq', 'asc')
        .execute();
      const ops = rows.map((row) => operationFromSignedCoreJcs(row.signedCoreJcs, row));
      return ops.slice(ops.map((op) => op.type).lastIndexOf(APPROVAL_OP.approved));
    });
    if (made.length === 0) return;
    const { unitFor } = runtime.registry.operations;
    const span = await ledSpan(made, 0, (type) => unitFor(type), db);
    if (span?.complete !== true || span.end !== made.length - 1) {
      throw new Error(`the approval's decision is not named: ${JSON.stringify({ span, made })}`);
    }
  };

  return {
    runtime,
    db,
    engine,
    checkRule: (op, withinLimit = () => Promise.resolve(true), extra = {}) =>
      registry.checkOpRule(op, {
        db: db as never,
        holdsPermission: () => Promise.resolve(true),
        withinLimit,
        sha256: (data) => noblePort.sha256(data),
        rolesOf: () => Promise.resolve([]),
        paidElsewhere: () => Promise.resolve(null),
        storeKind: () => Promise.resolve(null),
        storeClosed: () => Promise.resolve(false),
        ...extra,
      }),
    tenantId,
    storeId,
    deviceId,
    signingKeyPublic: bytesToBase64(keypair.publicKey),
    cashierId: cashierId!,
    technicianId: technicianId!,
    technician2Id: technician2Id!,
    zeroUserId: zeroUserId!,
    ownerId: ownerId!,
    storeOwnerId: storeOwnerId!,
    managerId: MANAGER_ID,
    run: async (command, input, userId) => {
      const outcome = await runtime.commands.execute(
        repairModule.commands[command] as never,
        input as never,
        runtime.commands.createContext(userId),
      );
      return (outcome as { result?: unknown }).result;
    },
    runInventory: async (command, input, userId) => {
      const outcome = await runtime.commands.execute(
        inventoryModule.commands[command] as never,
        input as never,
        runtime.commands.createContext(userId),
      );
      return (outcome as { result?: unknown }).result;
    },
    queryPlatform: async (query, input, userId) => {
      return (await runtime.queries.execute(
        platformModule.queries[query] as never,
        input as never,
        { tenantId, storeId, userId, deviceId },
      )) as { rows: readonly QueryRow[]; nextCursor: string | null };
    },
    queryInventory: async (query, input, userId) => {
      return (await runtime.queries.execute(
        inventoryModule.queries[query] as never,
        input as never,
        { tenantId, storeId, userId, deviceId },
      )) as { rows: readonly QueryRow[]; nextCursor: string | null };
    },
    purchasing: async (command, input, userId) => {
      const outcome = await runtime.commands.execute(
        purchasingModule.commands[command] as never,
        input as never,
        runtime.commands.createContext(userId),
      );
      return (outcome as { result?: unknown }).result;
    },
    purchasingQuery: async (query, input, userId) => {
      return (await runtime.queries.execute(
        purchasingModule.queries[query] as never,
        input as never,
        { tenantId, storeId, userId, deviceId },
      )) as { rows: readonly QueryRow[]; nextCursor: string | null };
    },
    money: async (command, input, userId) => {
      const outcome = await runtime.commands.execute(
        moneyModule.commands[command] as never,
        input as never,
        runtime.commands.createContext(userId),
      );
      return (outcome as { result?: unknown }).result;
    },
    moneyQuery: async (query, input, userId) => {
      return (await runtime.queries.execute(moneyModule.queries[query] as never, input as never, {
        tenantId,
        storeId,
        userId,
        deviceId,
      })) as { rows: readonly QueryRow[]; nextCursor: string | null };
    },
    pay: async (command, input, userId) => {
      const outcome = await runtime.commands.execute(
        payModule.commands[command] as never,
        input as never,
        runtime.commands.createContext(userId),
      );
      return (outcome as { result?: unknown }).result;
    },
    payQuery: async (query, input, userId) => {
      return (await runtime.queries.execute(payModule.queries[query] as never, input as never, {
        tenantId,
        storeId,
        userId,
        deviceId,
      })) as { rows: readonly QueryRow[]; nextCursor: string | null };
    },
    sales: async (command, input, userId) => {
      const outcome = await runtime.commands.execute(
        salesModule.commands[command] as never,
        input as never,
        runtime.commands.createContext(userId),
      );
      return (outcome as { result?: unknown }).result;
    },
    salesQuery: async (query, input, userId) => {
      return (await runtime.queries.execute(salesModule.queries[query] as never, input as never, {
        tenantId,
        storeId,
        userId,
        deviceId,
      })) as { rows: readonly QueryRow[]; nextCursor: string | null };
    },
    approvals: async (command, input, userId) => {
      if (command === 'approveRequest') await requireLedWhole(input, userId);
      const outcome = await runtime.commands.execute(
        approvalsModule.commands[command] as never,
        input as never,
        runtime.commands.createContext(userId),
      );
      return (outcome as { result?: unknown }).result;
    },
    approvalsQuery: async (query, input, userId) => {
      return (await runtime.queries.execute(
        approvalsModule.queries[query] as never,
        input as never,
        { tenantId, storeId, userId, deviceId },
      )) as { rows: readonly QueryRow[]; nextCursor: string | null };
    },
    platform: async (command, input, userId) => {
      const outcome = await runtime.commands.execute(
        platformModule.commands[command] as never,
        input as never,
        runtime.commands.createContext(userId),
      );
      return (outcome as { result?: unknown }).result;
    },
    query: async (query, input, userId) => {
      return (await runtime.queries.execute(repairModule.queries[query] as never, input as never, {
        tenantId,
        storeId,
        userId,
        deviceId,
      })) as { rows: readonly QueryRow[]; nextCursor: string | null };
    },
    hasPermission: (userId, permission) =>
      runtime.commands.createContext(userId).colleagueHasPermission(userId, permission),
    ownOps: async () => {
      const rows = await db
        .selectFrom('operations')
        .select(['signedCoreJcs', 'hash', 'signature'])
        .where('deviceId', '=', deviceId)
        .where((eb) =>
          eb.or([
            eb('type', 'like', 'repair.%'),
            eb('type', 'like', 'inventory.%'),
            eb('type', 'like', 'money.%'),
            eb('type', 'like', 'purchasing.%'),
            eb('type', 'like', 'approvals.%'),
            eb('type', 'like', 'pay.%'),
            eb('type', 'like', 'sales.%'),
          ]),
        )
        .orderBy('seq', 'asc')
        .execute();
      return rows.map((row) => operationFromSignedCoreJcs(row.signedCoreJcs, row));
    },
    deliverPulled: async (op, arrivalSeq) => {
      await insertOpLogRow(db, opRowOf(op), {
        syncStatus: 'synced',
        syncedAt: clock.value,
        arrivalSeq,
      });
      await engine.applyPulledOp(op);
    },
    advance: (ms: number): void => {
      clock.value += ms;
    },
    now: (): number => clock.value,
    photo,
    video: (n: number): VideoRef => ({
      ...photo(n),
      mime: 'video/mp4',
      type: 'video',
      sizeBytes: 9_000_000,
    }),
    attempt,
    deactivate: (userId) => {
      users.set(userId, { status: 'deactivated' });
    },
    close: async () => {
      await db.destroy();
      await driver.close();
    },
  };
}

/**
 * The handover checklist with every accessory `intake` leaves (charger and case) ticked as back,
 * which is all the rule asks for; a test with other accessories passes its own.
 */
export function accessoriesBack(
  peripherals: readonly { item: string; label: string | null }[] = [
    { item: 'charger', label: null },
    { item: 'case', label: null },
  ],
) {
  return peripherals.map(({ item, label }) => ({ kind: 'accessory', item, label, done: true }));
}

/** A complete intake for `openTicket`, overridable per test. */
export function intake(h: RepairHarness, overrides: Record<string, unknown> = {}) {
  return {
    customer: { name: 'Yohanis Wenda', phone: '0812-4455-6677' },
    device: { brand: 'Samsung', model: 'Galaxy A14', color: 'Hitam', imei: '356789104455660' },
    complaint: 'Layar retak, sentuhan tidak responsif',
    checklist: [
      { item: 'screen', label: null, state: 'issue', note: 'retak kiri atas' },
      { item: 'speaker', label: null, state: 'ok', note: '' },
    ],
    peripherals: [
      { item: 'charger', label: null },
      { item: 'case', label: null },
    ],
    quoteLines: [
      { kind: 'part', description: 'LCD A14 original', amount: 650_000 },
      { kind: 'labour', description: 'Pasang LCD', amount: 100_000 },
    ],
    photos: ['front', 'back', 'left', 'right', 'top', 'bottom'].map((slot, i) => ({
      slot,
      label: null,
      ref: h.photo(i + 1),
    })),
    // Whichever default type a test picks, the customer agreed to the original part.
    grades: ORIGINAL_PARTS,
    ...overrides,
  };
}

/** The original grade for every default repair type that asks for one, by type id. */
export const ORIGINAL_PARTS: Readonly<Record<string, string>> = Object.fromEntries(
  DEFAULT_INTAKE_OPTIONS.repairTypes
    .filter((type) => (type.grades ?? []).length > 0)
    .map((type) => [type.id, 'original']),
);

/**
 * A handover the way the counter takes it: photo, signature and the rest of the bill in cash.
 * `extra` overrides any field (a note, other payments).
 */
export async function paidHandover(
  harness: RepairHarness,
  ticketId: string,
  extra: Record<string, unknown> = {},
  photos: readonly [number, number] = [7, 8],
): Promise<Record<string, unknown>> {
  const ticket = (await harness.query('getTicket', { ticketId }, harness.cashierId)).rows[0] as {
    outcome: string;
    location: string;
    quoteTotal: number;
    cancelFee: number | null;
    downPayment: number | null;
    peripherals: { item: string; label: string | null }[];
  };
  const cost = ticket.outcome === 'cancelled' ? (ticket.cancelFee ?? 0) : ticket.quoteTotal;
  const due = cost - (ticket.downPayment ?? 0);
  const finished = ticket.outcome === 'repaired' || ticket.outcome === 'cancelled';
  return {
    ticketId,
    handoverPhoto: harness.photo(photos[0]),
    signature: harness.photo(photos[1]),
    payments:
      finished && ticket.location === 'in_store' && due > 0
        ? [{ account: 'cash', amount: due }]
        : [],
    checklist: accessoriesBack(ticket.peripherals),
    ...extra,
  };
}

/** The server refused this op of the device's own: marked as its sync marks it, and folded away. */
export async function refuseOwnOp(h: RepairHarness, op: SignedOperation): Promise<void> {
  await markSyncResult(h.db as never, {
    id: op.id,
    currentStatus: 'local',
    event: { kind: 'rejected', rejectionCode: 'RULE_VIOLATED', rejectionReason: '' },
  });
  await h.engine.refoldRefused(op);
}
