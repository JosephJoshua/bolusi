// Approval-request pushes (docs/architecture.md, "Push notifications"): a request that waits is told
// to the people who can decide it, on the phones where they are the person now. Real PG16 (RLS via
// appForTenant), FakePushPort (no real Expo), a capturing scheduler for the short delay. Assertions
// read the whole captured send-set.
import { PLATFORM_PERMISSION } from '@bolusi/core';
import { APPROVAL_ENTITY, APPROVAL_OP } from '@bolusi/modules/approvals';
import { PAY_APPROVAL_KIND, PAY_PERMISSION } from '@bolusi/modules/pay';
import { PURCHASING_PERMISSION } from '@bolusi/modules/purchasing';
import { REPAIR_PERMISSION } from '@bolusi/modules/repair';
import type { ChainWorld } from '@bolusi/test-support';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';

import {
  APPROVAL_PUSH_DELAY_MS,
  APPROVAL_PUSH_LEASE_MS,
  APPROVAL_PUSH_LOOKBACK_MS,
  InMemorySyncCoalescer,
  NO_LIVE_CONNECTIONS,
  scheduleApprovalPush,
  sendApprovalAnswered,
  sendApprovalRequested,
  sendDueApprovalPushes,
  sendSummaryReady,
  type PushDeliveryDeps,
} from '../../../src/push/fanout.js';
import { ChatPacer } from '../../../src/push/chat-pace.js';
import { validateComposedPush } from '../../../src/push/payload.js';
import { FakePushPort } from '../../../src/push/port.js';
import type { ReceiptScheduler } from '../../../src/push/receipts.js';
import {
  detUuid,
  expoToken,
  makePushHarness,
  type DeviceContext,
  type PushHarness,
} from '../../helpers/push.js';
import { seedRepairTicket } from '../oplog/helpers.js';

let h: PushHarness;
let port: FakePushPort;

class CapturingScheduler implements ReceiptScheduler {
  readonly scheduled: { delayMs: number; task: () => Promise<void> }[] = [];
  schedule(delayMs: number, task: () => Promise<void>): void {
    this.scheduled.push({ delayMs, task });
  }
  async runFirst(): Promise<void> {
    const next = this.scheduled.shift();
    await next?.task();
  }
}
let scheduler: CapturingScheduler;

function deps(): PushDeliveryDeps {
  return {
    forTenant: h.testDb.appForTenant,
    pushPort: port,
    liveConnections: NO_LIVE_CONNECTIONS,
    coalescer: new InMemorySyncCoalescer(),
    chatPacer: new ChatPacer(),
    receiptScheduler: scheduler,
    now: () => h.clock.now(),
  };
}

function sentTokens(): string[] {
  return port.allSent.map((m) => m.to).sort();
}

beforeAll(async () => {
  h = await makePushHarness();
});
afterAll(async () => {
  await h.close();
});
beforeEach(() => {
  port = new FakePushPort();
  scheduler = new CapturingScheduler();
});

// ── fixtures ─────────────────────────────────────────────────────────────────────────────────────

async function token(
  device: DeviceContext,
  userId: string | null = device.userId,
): Promise<string> {
  const value = expoToken(`tok:${device.deviceId}`);
  await h.seedPushToken({
    tenantId: device.tenantId,
    deviceId: device.deviceId,
    userId,
    token: value,
  });
  return value;
}

/** Someone's own phone: it acts only as them. */
async function personal(device: DeviceContext, userId = device.userId): Promise<void> {
  await h.db
    .updateTable('devices')
    .set({ personalUserId: userId })
    .where('id', '=', device.deviceId)
    .execute();
}

/** A person session on a shared device: `ended` signed out, `expired` past its time. */
async function signedIn(
  device: DeviceContext,
  userId: string,
  state: 'live' | 'ended' | 'expired' = 'live',
  seed = 'one',
): Promise<void> {
  const now = h.clock.now();
  await h.db
    .insertInto('personSessions')
    .values({
      id: detUuid(`ps:${device.deviceId}:${userId}:${seed}`),
      tenantId: device.tenantId,
      deviceId: device.deviceId,
      userId,
      tokenHash: detUuid(`ps-hash:${device.deviceId}:${userId}:${seed}`),
      createdAt: BigInt(now - 1_000),
      expiresAt: BigInt(state === 'expired' ? now - 1 : now + 3_600_000),
      revokedAt: state === 'ended' ? BigInt(now - 500) : null,
    })
    .execute();
}

/** A limited role (a Manajer's) holding `permissionIds` held to `amount` a servisan at the store. */
async function grantLimited(
  device: DeviceContext,
  userId: string,
  permissionIds: readonly string[],
  amount: number,
): Promise<void> {
  const storeId = device.storeId!;
  const roleId = detUuid(`limited:${userId}`);
  await h.db
    .insertInto('roles')
    .values({
      id: roleId,
      tenantId: device.tenantId,
      name: `manajer-${roleId.slice(0, 6)}`,
      scopeType: 'store',
      limited: true,
      createdAt: 1,
    })
    .execute();
  await h.db
    .insertInto('rolePermissions')
    .values(
      permissionIds.map((permissionId) => ({ tenantId: device.tenantId, roleId, permissionId })),
    )
    .execute();
  await h.db
    .insertInto('roleLimits')
    .values(
      ['perRecord', 'perDay'].map((kind) => ({
        tenantId: device.tenantId,
        roleId,
        storeId,
        kind,
        amount,
        updatedAt: 1,
        updatedBy: userId,
      })),
    )
    .execute();
  await h.db
    .insertInto('userRoles')
    .values({ tenantId: device.tenantId, userId, roleId, storeId })
    .execute();
  await h.db
    .insertInto('userStores')
    .values({ tenantId: device.tenantId, userId, storeId })
    .onConflict((oc) => oc.doNothing())
    .execute();
}

/** A waiting kasbon request for `employee`, asked by `asker` (pay.advance: basis `<user>|<balance>`). */
async function askKasbon(
  at: DeviceContext,
  params: { seed: string; asker: string; employee: string; amount: number },
): Promise<string> {
  const id = detUuid(`request:${params.seed}`);
  await h.db
    .insertInto('approvalRequests')
    .values({
      id,
      tenantId: at.tenantId,
      storeId: at.storeId!,
      kind: PAY_APPROVAL_KIND.advance,
      targetType: 'pay_employee',
      targetId: params.employee,
      inputJson: JSON.stringify({
        userId: params.employee,
        amount: params.amount,
        account: 'cash',
        reason: 'Biaya berobat',
        installment: params.amount,
      }),
      amount: params.amount,
      reason: 'Biaya berobat',
      basis: `${params.employee}|0`,
      requestedBy: params.asker,
      requestedAt: h.clock.now(),
      status: 'waiting',
    })
    .execute();
  return id;
}

// ── tests ────────────────────────────────────────────────────────────────────────────────────────

test('a waiting request is told to whoever can decide it, on the phone where they are the person now', async () => {
  const asker = await h.seedDevice('ap-asker');
  const at = { tenantId: asker.tenantId, storeId: asker.storeId };
  const where = { tenantId: asker.tenantId, storeId: asker.storeId };
  const owner = await h.seedDeviceInTenant('ap-owner', at);
  const counter = await h.seedDeviceInTenant('ap-counter', at);
  const staff = await h.seedDeviceInTenant('ap-staff', at);
  const manager = await h.seedDeviceInTenant('ap-manager', at);
  const leftCounter = await h.seedDeviceInTenant('ap-left-counter', at);
  const unsigned = await h.seedDeviceInTenant('ap-unsigned', at);
  const otherStore = await h.seedDeviceInTenant('ap-other-store', {
    tenantId: asker.tenantId,
    storeId: await h.seedStore(asker.tenantId, 'ap-other'),
  });
  const revoked = await h.seedDeviceInTenant('ap-revoked', at);

  // The asker may give kasbon too and is never told of their own.
  await h.grantPermissions({ ...where, userId: asker.userId }, [PAY_PERMISSION.advances]);
  await personal(asker);
  await token(asker);
  // The owner, on their own phone.
  await h.grantPermissions({ ...where, userId: owner.userId }, [PAY_PERMISSION.advances]);
  await personal(owner);
  const tOwner = await token(owner);
  await h.seedUserPrefs({ userId: owner.userId, tenantId: owner.tenantId, locale: 'en' });
  // A shared counter phone where the owner is signed in now: its token was registered by staff.
  await signedIn(counter, owner.userId);
  const tCounter = await token(counter, staff.userId);
  // Staff cannot give kasbon: a member of the store with no grant.
  await h.db
    .insertInto('userStores')
    .values({ tenantId: staff.tenantId, userId: staff.userId, storeId: staff.storeId! })
    .execute();
  await personal(staff);
  await token(staff);
  // A Manajer may give kasbon, but only an owner says yes to one.
  await grantLimited(manager, manager.userId, [PAY_PERMISSION.advances], 1_000_000);
  await personal(manager);
  await token(manager);
  // The owner signed out of this shared phone; the token still names the owner (last registrant).
  await signedIn(leftCounter, owner.userId, 'ended');
  await signedIn(leftCounter, owner.userId, 'expired', 'two');
  await token(leftCounter, owner.userId);
  // A shared phone where nobody is signed in, its token stamped with the owner.
  await token(unsigned, owner.userId);
  // Another store's owner phone, and a blocked phone of the owner.
  await h.grantPermissions(
    { tenantId: asker.tenantId, storeId: otherStore.storeId, userId: otherStore.userId },
    [PAY_PERMISSION.advances],
  );
  await personal(otherStore);
  await token(otherStore);
  await personal(revoked, owner.userId);
  await token(revoked, owner.userId);
  await h.revokeDevice(revoked.deviceId);

  const requestId = await askKasbon(asker, {
    seed: 'told',
    asker: asker.userId,
    employee: staff.userId,
    amount: 500_000,
  });
  await sendApprovalRequested(deps(), { tenantId: asker.tenantId, requestId });

  expect(sentTokens()).toEqual([tOwner, tCounter].sort());
  for (const message of port.allSent) {
    expect(validateComposedPush(message.push).success).toBe(true);
    expect(message.push.data).toEqual({
      category: 'approval',
      route: 'approvals',
      params: { requestId, storeId: asker.storeId },
    });
    if (!('channelId' in message.push)) throw new Error('expected a visible push');
    expect(message.push.channelId).toBe('bolusi.approval');
    // Lock-screen privacy: no amount, no reason, no names.
    const wire = JSON.stringify(message.push);
    expect(wire).not.toContain('500');
    expect(wire).not.toContain('berobat');
    expect(wire).not.toContain('user-');
  }
  const ownerPush = port.allSent.find((m) => m.to === tOwner)!;
  if (!('title' in ownerPush.push)) throw new Error('expected a visible push');
  expect(ownerPush.push.title).toBe('New approval request');
  // In the language of the person signed in there, not of whoever registered the token.
  const counterPush = port.allSent.find((m) => m.to === tCounter)!;
  if (!('title' in counterPush.push)) throw new Error('expected a visible push');
  expect(counterPush.push.title).toBe('New approval request');
});

test('a discount past the limit is told to the Manajer whose own limit covers it', async () => {
  const asker = await h.seedDevice('ap-disc-asker');
  const at = { tenantId: asker.tenantId, storeId: asker.storeId! };
  const small = await h.seedDeviceInTenant('ap-disc-small', at);
  const big = await h.seedDeviceInTenant('ap-disc-big', at);
  const may = [REPAIR_PERMISSION.quoteChange, REPAIR_PERMISSION.discount];
  await grantLimited(small, small.userId, may, 50_000);
  await personal(small);
  await token(small);
  await grantLimited(big, big.userId, may, 100_000);
  await personal(big);
  const tBig = await token(big);

  const ticketId = detUuid('ap-disc-ticket');
  await seedRepairTicket(
    h.db,
    { ...asker, storeId: at.storeId } as unknown as ChainWorld,
    ticketId,
  );
  const ticket = await h.db
    .selectFrom('repairTickets')
    .select('customerId')
    .where('id', '=', ticketId)
    .executeTakeFirstOrThrow();
  const requestId = detUuid('ap-disc-request');
  await h.db
    .insertInto('approvalRequests')
    .values({
      ...at,
      id: requestId,
      kind: 'repair.discount',
      targetType: 'repair_ticket',
      targetId: ticketId,
      inputJson: JSON.stringify({
        ticketId,
        kind: 'discount',
        description: 'Diskon',
        amount: -75_000,
        reason: 'Langganan',
        customerAgreed: true,
      }),
      amount: 75_000,
      reason: 'Langganan',
      basis: `received|in_store|650000|0|${ticket.customerId}`,
      requestedBy: asker.userId,
      requestedAt: h.clock.now(),
      status: 'waiting',
    })
    .execute();
  await sendApprovalRequested(deps(), { tenantId: asker.tenantId, requestId });

  expect(sentTokens()).toEqual([tBig]);
  const [told] = port.allSent;
  if (told === undefined || !('title' in told.push)) throw new Error('expected a visible push');
  expect(told.push.title).toBe('Permintaan persetujuan baru');
});

test("an owner of several stores is told on their own phone kept at another store, not on that store's shared ones", async () => {
  const asker = await h.seedDevice('ap-far-asker');
  const elsewhere = {
    tenantId: asker.tenantId,
    storeId: await h.seedStore(asker.tenantId, 'ap-far'),
  };
  // The owner's own phone is registered at the other store; they work at both.
  const phone = await h.seedDeviceInTenant('ap-far-phone', elsewhere);
  const owner = phone.userId;
  for (const storeId of [asker.storeId!, elsewhere.storeId]) {
    await h.grantPermissions({ tenantId: asker.tenantId, storeId, userId: owner }, [
      PAY_PERMISSION.advances,
    ]);
    await h.db
      .insertInto('userStores')
      .values({ tenantId: asker.tenantId, userId: owner, storeId })
      .onConflict((oc) => oc.doNothing())
      .execute();
  }
  await personal(phone);
  const tPhone = await token(phone);
  // A shared phone of the other store where the owner is signed in: that store's decisions only.
  const counter = await h.seedDeviceInTenant('ap-far-counter', elsewhere);
  await signedIn(counter, owner);
  await token(counter, owner);
  // The other store's own owner, on their own phone: they decide there, not at the asker's store.
  const stranger = await h.seedDeviceInTenant('ap-far-stranger', elsewhere);
  await h.grantPermissions(
    { tenantId: asker.tenantId, storeId: elsewhere.storeId, userId: stranger.userId },
    [PAY_PERMISSION.advances],
  );
  await personal(stranger);
  await token(stranger);

  const requestId = await askKasbon(asker, {
    seed: 'far',
    asker: asker.userId,
    employee: asker.userId,
    amount: 50_000,
  });
  await sendApprovalRequested(deps(), { tenantId: asker.tenantId, requestId });

  expect(sentTokens()).toEqual([tPhone]);
  // The tap opens the request's store on that phone.
  expect(port.allSent[0]!.push.data).toEqual({
    category: 'approval',
    route: 'approvals',
    params: { requestId, storeId: asker.storeId },
  });
});

test('a request withdrawn, decided or no longer standing before the push goes is not told', async () => {
  const asker = await h.seedDevice('ap2-asker');
  const owner = await h.seedDeviceInTenant('ap2-owner', {
    tenantId: asker.tenantId,
    storeId: asker.storeId,
  });
  await h.grantPermissions(
    { tenantId: owner.tenantId, storeId: owner.storeId, userId: owner.userId },
    [PAY_PERMISSION.advances],
  );
  await personal(owner);
  await token(owner);

  for (const status of ['withdrawn', 'approved', 'rejected'] as const) {
    const requestId = await askKasbon(asker, {
      seed: `gone-${status}`,
      asker: asker.userId,
      employee: asker.userId,
      amount: 50_000,
    });
    await h.db
      .updateTable('approvalRequests')
      .set({ status })
      .where('id', '=', requestId)
      .execute();
    await sendApprovalRequested(deps(), { tenantId: asker.tenantId, requestId });
  }
  // A kasbon given since: the request was asked against another balance, so it reads closed.
  const closed = await askKasbon(asker, {
    seed: 'closed',
    asker: asker.userId,
    employee: owner.userId,
    amount: 50_000,
  });
  await h.db
    .insertInto('payAdvances')
    .values({
      id: detUuid('ap2-advance'),
      tenantId: asker.tenantId,
      storeId: asker.storeId!,
      userId: owner.userId,
      amount: 10_000,
      installment: 10_000,
      account: 'cash',
      reason: 'x',
      createdAt: h.clock.now(),
      createdBy: asker.userId,
    })
    .execute();
  await sendApprovalRequested(deps(), { tenantId: asker.tenantId, requestId: closed });
  // An id that names no request.
  await sendApprovalRequested(deps(), {
    tenantId: asker.tenantId,
    requestId: detUuid('ap2-nothing'),
  });

  expect(port.allSent).toEqual([]);
});

test('the push waits a short while, so a request answered at once is never told', async () => {
  const asker = await h.seedDevice('ap3-asker');
  const owner = await h.seedDeviceInTenant('ap3-owner', {
    tenantId: asker.tenantId,
    storeId: asker.storeId,
  });
  await h.grantPermissions(
    { tenantId: owner.tenantId, storeId: owner.storeId, userId: owner.userId },
    [PAY_PERMISSION.advances],
  );
  await personal(owner);
  const tOwner = await token(owner);
  const answered = await askKasbon(asker, {
    seed: 'answered',
    asker: asker.userId,
    employee: asker.userId,
    amount: 50_000,
  });
  const waiting = await askKasbon(asker, {
    seed: 'waiting',
    asker: asker.userId,
    employee: owner.userId,
    amount: 50_000,
  });

  scheduleApprovalPush(deps(), { tenantId: asker.tenantId, requestId: answered });
  scheduleApprovalPush(deps(), { tenantId: asker.tenantId, requestId: waiting });
  expect(scheduler.scheduled.map((s) => s.delayMs)).toEqual([
    APPROVAL_PUSH_DELAY_MS,
    APPROVAL_PUSH_DELAY_MS,
  ]);
  expect(port.allSent).toEqual([]);
  // The owner approves the first one on the counter within the delay.
  await h.db
    .updateTable('approvalRequests')
    .set({ status: 'approved' })
    .where('id', '=', answered)
    .execute();
  await scheduler.runFirst();
  await scheduler.runFirst();

  expect(port.allSent.map((m) => [m.to, m.push.data])).toEqual([
    [
      tOwner,
      {
        category: 'approval',
        route: 'approvals',
        params: { requestId: waiting, storeId: asker.storeId },
      },
    ],
  ]);
});

/** The server took request `requestId` at `receivedAt`: its op in the log, as the sweep reads it. */
let opSeq = 0;
async function took(at: DeviceContext, requestId: string, receivedAt: number): Promise<void> {
  opSeq += 1;
  await h.db
    .insertInto('operations')
    .values({
      id: detUuid(`op:${requestId}`),
      tenantId: at.tenantId,
      storeId: at.storeId,
      userId: at.userId,
      deviceId: at.deviceId,
      seq: BigInt(opSeq + 1),
      type: APPROVAL_OP.requested,
      entityType: APPROVAL_ENTITY,
      entityId: requestId,
      schemaVersion: 1,
      payload: JSON.stringify({}),
      timestampMs: BigInt(receivedAt),
      source: 'ui',
      previousHash: '0'.repeat(64),
      hash: String(opSeq).padStart(64, '0'),
      signature: 'sig',
      signedCoreJcs: '{}',
      serverSeq: BigInt(10_000 + opSeq),
      receivedAt: BigInt(receivedAt),
    })
    .execute();
}

test('a request whose push a restart dropped is told by the sweep, once', async () => {
  const asker = await h.seedDevice('ap5-asker');
  const owner = await h.seedDeviceInTenant('ap5-owner', {
    tenantId: asker.tenantId,
    storeId: asker.storeId,
  });
  await h.grantPermissions(
    { tenantId: owner.tenantId, storeId: owner.storeId, userId: owner.userId },
    [PAY_PERMISSION.advances],
  );
  await personal(owner);
  const tOwner = await token(owner);
  const ask = (seed: string) =>
    askKasbon(asker, { seed, asker: asker.userId, employee: owner.userId, amount: 50_000 });
  const now = h.clock.now();
  const dropped = await ask('ap5-dropped');
  await took(asker, dropped, now - APPROVAL_PUSH_DELAY_MS - 1);
  // Still within its own wait: its timer tells it.
  const fresh = await ask('ap5-fresh');
  await took(asker, fresh, now - 1_000);
  // A day old: left to Perlu dicek.
  const stale = await ask('ap5-stale');
  await took(asker, stale, now - APPROVAL_PUSH_LOOKBACK_MS - 1);

  const sweep = {
    authDirectory: { findEveningTenants: () => Promise.resolve([asker.tenantId]) },
    pushDelivery: deps(),
  };
  await sendDueApprovalPushes(sweep);
  expect(port.allSent.map((m) => [m.to, m.push.data])).toEqual([
    [
      tOwner,
      {
        category: 'approval',
        route: 'approvals',
        params: { requestId: dropped, storeId: asker.storeId },
      },
    ],
  ]);

  // Told once: a second sweep, or a timer that survived after all, tells nobody again.
  await sendDueApprovalPushes(sweep);
  await sendApprovalRequested(deps(), { tenantId: asker.tenantId, requestId: dropped });
  expect(port.allSent).toHaveLength(1);
  await sendApprovalRequested(deps(), { tenantId: asker.tenantId, requestId: fresh });
  expect(port.allSent).toHaveLength(2);
});

// Review 2026-12-09: the claim was recorded as told before the push went out, so a send that
// failed lost the request for good. Now a claim is told only once sent, and its lease lets the sweep
// try again.
test('a request whose send failed is told by a later sweep once its claim lapses, still once', async () => {
  const asker = await h.seedDevice('ap6-asker');
  const owner = await h.seedDeviceInTenant('ap6-owner', {
    tenantId: asker.tenantId,
    storeId: asker.storeId,
  });
  await h.grantPermissions(
    { tenantId: owner.tenantId, storeId: owner.storeId, userId: owner.userId },
    [PAY_PERMISSION.advances],
  );
  await personal(owner);
  const tOwner = await token(owner);
  const now = h.clock.now();
  const request = await askKasbon(asker, {
    seed: 'ap6-req',
    asker: asker.userId,
    employee: owner.userId,
    amount: 50_000,
  });
  await took(asker, request, now - APPROVAL_PUSH_DELAY_MS - 1);
  const sweepAt = (at: number) => ({
    authDirectory: { findEveningTenants: () => Promise.resolve([asker.tenantId]) },
    pushDelivery: { ...deps(), now: () => at },
  });

  port.throwOnNextSend = true;
  await sendDueApprovalPushes(sweepAt(now));
  expect(port.allSent).toHaveLength(0);
  // Claimed and not told: within the lease, nobody else takes it.
  await sendDueApprovalPushes(sweepAt(now + APPROVAL_PUSH_LEASE_MS - 1));
  expect(port.allSent).toHaveLength(0);

  // A push service that cannot be reached answers with error tickets, not a throw.
  port.ticketErrors.set(tOwner, 'RequestFailed');
  await sendDueApprovalPushes(sweepAt(now + APPROVAL_PUSH_LEASE_MS));
  expect(port.allSent).toHaveLength(1);
  port.ticketErrors.delete(tOwner);

  await sendDueApprovalPushes(sweepAt(now + 2 * APPROVAL_PUSH_LEASE_MS));
  expect(port.allSent.map((m) => m.to)).toEqual([tOwner, tOwner]);
  await sendDueApprovalPushes(sweepAt(now + 5 * APPROVAL_PUSH_LEASE_MS));
  expect(port.allSent).toHaveLength(2);
});

test('an approval push the service will never deliver is tried once', async () => {
  const asker = await h.seedDevice('ap8-asker');
  const at = { tenantId: asker.tenantId, storeId: asker.storeId };
  const owner = await h.seedDeviceInTenant('ap8-owner', at);
  await h.grantPermissions({ ...at, userId: owner.userId }, [PAY_PERMISSION.advances]);
  await personal(owner);
  const tOwner = await token(owner);
  const now = h.clock.now();
  const request = await askKasbon(asker, {
    seed: 'ap8-req',
    asker: asker.userId,
    employee: owner.userId,
    amount: 50_000,
  });
  await took(asker, request, now - APPROVAL_PUSH_DELAY_MS - 1);
  const sweepAt = (time: number) => ({
    authDirectory: { findEveningTenants: () => Promise.resolve([asker.tenantId]) },
    pushDelivery: { ...deps(), now: () => time },
  });
  port.ticketErrors.set(tOwner, 'InvalidCredentials');
  await sendDueApprovalPushes(sweepAt(now));
  await sendDueApprovalPushes(sweepAt(now + APPROVAL_PUSH_LEASE_MS));
  expect(port.allSent).toHaveLength(1);
});

test('an owner who signed out of a shared phone is not told the evening summary there', async () => {
  const owner = await h.seedDevice('ap4-owner');
  const at = { tenantId: owner.tenantId, storeId: owner.storeId };
  const counter = await h.seedDeviceInTenant('ap4-counter', at);
  const away = await h.seedDeviceInTenant('ap4-away', at);
  await h.grantPermissions({ ...at, userId: owner.userId }, [
    PLATFORM_PERMISSION.aiAsk,
    PURCHASING_PERMISSION.bills,
  ]);
  await personal(owner);
  const tOwner = await token(owner);
  // Signed in on the counter now, though a colleague registered its token.
  await signedIn(counter, owner.userId);
  const tCounter = await token(counter, away.userId);
  // Signed out of this one; its token still names the owner.
  await signedIn(away, owner.userId, 'ended');
  await token(away, owner.userId);

  await sendSummaryReady(deps(), { tenantId: owner.tenantId, day: '2026-12-08' });

  expect(sentTokens()).toEqual([tOwner, tCounter].sort());
});

test('an answer is told to whoever asked, on their own phone wherever it is kept', async () => {
  const asker = await h.seedDevice('an-asker');
  const at = { tenantId: asker.tenantId, storeId: asker.storeId };
  const owner = await h.seedDeviceInTenant('an-owner', at);
  const colleague = await h.seedDeviceInTenant('an-colleague', at);
  const { tenantId } = asker;
  await h.db
    .insertInto('userStores')
    .values({ tenantId, userId: asker.userId, storeId: asker.storeId! })
    .execute();
  for (const device of [asker, owner, colleague]) await personal(device);
  // Their own phone is kept at the other store they work at.
  const otherStore = await h.seedStore(tenantId, 'an-other');
  await h.db
    .updateTable('devices')
    .set({ storeId: otherStore })
    .where('id', '=', asker.deviceId)
    .execute();
  const tAsker = await token(asker);
  await token(owner);
  await token(colleague);
  const requestId = await askKasbon(asker, {
    seed: 'told-answer',
    asker: asker.userId,
    employee: colleague.userId,
    amount: 500_000,
  });

  // Nothing to tell while it waits.
  await sendApprovalAnswered(deps(), { tenantId, requestId });
  expect(port.allSent).toEqual([]);

  await h.db
    .updateTable('approvalRequests')
    .set({ status: 'rejected', decidedBy: owner.userId, decidedAt: h.clock.now(), note: 'Nanti' })
    .where('id', '=', requestId)
    .execute();
  await sendApprovalAnswered(deps(), { tenantId, requestId });
  expect(sentTokens()).toEqual([tAsker]);
  const { push } = port.allSent[0]!;
  expect(validateComposedPush(push).success).toBe(true);
  expect(push).toMatchObject({
    data: {
      category: 'approval',
      route: 'answers',
      params: { requestId, storeId: asker.storeId },
    },
    title: 'Permintaan Anda sudah dijawab',
    channelId: 'bolusi.approval',
  });
  expect(JSON.stringify(push)).not.toContain('Nanti');
});

test('someone who no longer works at the store is not told', async () => {
  const asker = await h.seedDevice('an-left');
  const { tenantId } = asker;
  await personal(asker);
  await token(asker);
  const requestId = await askKasbon(asker, {
    seed: 'told-left',
    asker: asker.userId,
    employee: asker.userId,
    amount: 500_000,
  });
  await h.db
    .updateTable('approvalRequests')
    .set({ status: 'approved', decidedBy: detUuid('an-someone'), decidedAt: h.clock.now() })
    .where('id', '=', requestId)
    .execute();
  await sendApprovalAnswered(deps(), { tenantId, requestId });
  expect(port.allSent).toEqual([]);
});
