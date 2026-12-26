// The signed-in person's reads beyond the device (least-privilege sync): when the PIN goes to the
// server, how long it is kept, what a read says meanwhile, and that it all ends with the person.
// The store itself (temp tables, the fold, nothing on disk) is proven in core least-privilege.test.
import { DeviceReads, InvalidationBus, SyncTransportError } from '@bolusi/core';
import type { PersonSessionRequest, PullResponse } from '@bolusi/schemas';
import { describe, expect, test } from 'vitest';

import { memorySecretItem } from '../ports/secret-keystores.js';
import { createPersonAccess, type PersonStoreLike, type SecretItemPort } from './person-access.js';
import type { PersonTransportPort } from './transport.js';

const COSTS = 'inventory.cost_read';
const SESSION_TTL = 8 * 60 * 60 * 1000;
const REPAIR = 'repair.read';

const registry = {
  types: () => ['inventory.cost_set', 'repair.ticket_opened'],
  readPermissionFor: (type: string) => (type.startsWith('inventory.') ? COSTS : REPAIR),
};

interface FakeStore extends PersonStoreLike {
  closed: boolean;
  pulls: number;
  appended: string[];
}

function harness(
  readSet: readonly string[] | null = [REPAIR],
  heldDecisions: SecretItemPort = memorySecretItem(),
) {
  const opened: FakeStore[] = [];
  const opens: PersonSessionRequest[] = [];
  const ended: string[] = [];
  let online = true;
  let openFails: string | null = null;
  let pullFails: string | null = null;
  let serverReads: readonly string[] = [COSTS];
  // What the person reads in another store they visit, and whether the server lets them.
  let visitReads: readonly string[] = [COSTS, REPAIR];
  let visitRefused = false;
  const visitPulls: (string | undefined)[] = [];
  let pinPending = false;
  let inTransaction = false;
  let pinsSent = 0;
  let pinsStuck = false;
  let now = 0;
  let serverPin: string | null = null;
  let unpushedWork = false;
  let onSendPins: (() => Promise<unknown>) | null = null;
  let approvalPin: string | null = '135790';
  let decisionFails: string | null = null;
  const decisionOpens: { userId: string; approvalPin: string }[] = [];
  const offline = (): SyncTransportError =>
    new SyncTransportError('offline', { code: null, status: null });
  const transport: PersonTransportPort = {
    open(request) {
      opens.push(request);
      if (!online) return Promise.reject(offline());
      if (serverPin !== null && request.pin !== serverPin) {
        return Promise.reject(
          new SyncTransportError('no', { code: 'AUTH_INVALID_CREDENTIALS', status: 401 }),
        );
      }
      if (openFails !== null) {
        return Promise.reject(new SyncTransportError('no', { code: openFails, status: 401 }));
      }
      return Promise.resolve({
        token: `bps_${opens.length}`,
        expiresAt: now + SESSION_TTL,
        readSet: serverReads.length === 0 ? [] : [COSTS],
      });
    },
    pull(_token, request): Promise<PullResponse> {
      if (request.store === undefined) {
        return Promise.reject(new Error('the fake store pulls through its own port'));
      }
      visitPulls.push(request.store);
      if (!online) return Promise.reject(offline());
      if (visitRefused) {
        return Promise.reject(
          new SyncTransportError('no', { code: 'PERMISSION_DENIED', status: 403 }),
        );
      }
      return Promise.resolve({
        ops: [],
        nextCursor: 0,
        hasMore: false,
        serverTime: 0,
        readSet: [...visitReads],
      });
    },
    openDecision(request) {
      decisionOpens.push({ ...request });
      if (!online) return Promise.reject(offline());
      if (decisionFails !== null) {
        return Promise.reject(new SyncTransportError('no', { code: decisionFails, status: 429 }));
      }
      if (approvalPin === null) {
        return Promise.reject(
          new SyncTransportError('no', { code: 'APPROVAL_PIN_NOT_SET', status: 409 }),
        );
      }
      if (request.approvalPin !== approvalPin) {
        return Promise.reject(
          new SyncTransportError('no', { code: 'AUTH_INVALID_CREDENTIALS', status: 401 }),
        );
      }
      return Promise.resolve({
        token: `bpd_${decisionOpens.length}`,
        expiresAt: now + 30 * 60 * 1000,
      });
    },
    end(token) {
      ended.push(token);
      return Promise.resolve();
    },
    async sendPendingPins() {
      pinsSent += 1;
      await onSendPins?.();
      if (!pinsStuck) pinPending = false;
    },
  };
  const deviceReads = new DeviceReads(registry, readSet);
  const access = createPersonAccess({
    db: {
      db: {},
      transaction: (fn: () => Promise<unknown>) => fn(),
      get inTransaction() {
        return inTransaction;
      },
    } as never,
    registry: { projections: {}, operations: registry } as never,
    invalidation: new InvalidationBus(),
    deviceReads,
    crypto: {} as never,
    clock: { now: () => now },
    knowsOp: () => true,
    pinPending: () => Promise.resolve(pinPending),
    unpushed: () => Promise.resolve(unpushedWork),
    heldDecisions,
    openStore(reads, visitStoreId) {
      const store: FakeStore = {
        reads: [...reads].sort(),
        tables: reads.length === 0 ? [] : ['part_costs'],
        visitStoreId,
        closed: false,
        pulls: 0,
        appended: [],
        async pull() {
          store.pulls += 1;
          if (!online) throw offline();
          if (pullFails !== null) {
            throw new SyncTransportError('no', { code: pullFails, status: 401 });
          }
          const wanted = visitStoreId === null ? serverReads : visitReads;
          const same = [...wanted].sort().join() === store.reads.join();
          return same ? { kind: 'current' } : { kind: 'reopen', reads: wanted };
        },
        applyAppended: (op) => {
          store.appended.push(op.id);
          return Promise.resolve();
        },
        refuse: () => Promise.resolve(),
        async close() {
          store.closed = true;
        },
      };
      opened.push(store);
      return Promise.resolve(store);
    },
  });
  access.bindTransport(transport);
  return {
    access,
    deviceReads,
    heldDecisions,
    opened,
    opens,
    ended,
    goOffline: () => (online = false),
    goOnline: () => (online = true),
    failOpen: (code: string | null) => (openFails = code),
    failPull: (code: string | null) => (pullFails = code),
    serverGrants: (reads: readonly string[]) => (serverReads = reads),
    openTransaction: (open: boolean) => (inTransaction = open),
    pinChangeQueued: (queued: boolean) => (pinPending = queued),
    sendPins: () => transport.sendPendingPins(),
    pinsStuck: (stuck: boolean) => (pinsStuck = stuck),
    pinsSent: () => pinsSent,
    advance: (ms: number) => (now += ms),
    serverKnowsPin: (pin: string) => (serverPin = pin),
    workUnpushed: (value: boolean) => (unpushedWork = value),
    onSendPins: (fn: () => Promise<unknown>) => (onSendPins = fn),
    decisionOpens,
    approvalPinIs: (pin: string | null) => (approvalPin = pin),
    failDecision: (code: string | null) => (decisionFails = code),
    visitPulls,
    visitGrants: (reads: readonly string[]) => (visitReads = reads),
    refuseVisits: (refused: boolean) => (visitRefused = refused),
  };
}

/** Lets a sync started without being waited for run to its end. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/** Grants as the device's directory holds them. */
const holding =
  (...reads: string[]) =>
  (read: string): boolean =>
    reads.includes(read);

const owner = { userId: 'owner-1', pin: '246810', mayRead: holding(COSTS, REPAIR) };

describe('a person who may read more than the device', () => {
  test('the server checks their PIN once, and their reads come down into a store', async () => {
    const h = harness();
    expect(h.access.heldReads()).toEqual([COSTS]);
    expect(h.access.readHere(COSTS)).toBe(false);

    await h.access.begin(owner);
    await h.access.sync();

    expect(h.opens).toEqual([{ userId: 'owner-1', pin: '246810' }]);
    expect(h.access.status()).toBe('open');
    expect(h.access.readHere(COSTS)).toBe(true);
    expect(h.access.readHere(REPAIR)).toBe(true);
    // A permission no synced data is read with is never "not here".
    expect(h.access.readHere('repair.intake')).toBe(true);

    const pulls = h.opened[0]?.pulls ?? 0;
    await h.access.sync();
    expect(h.opens).toHaveLength(1);
    expect(h.opened[0]?.pulls).toBe(pulls + 1);
  });

  test('offline at sign-in, the PIN waits in memory and goes once the connection is back', async () => {
    const h = harness();
    h.goOffline();
    await h.access.begin(owner);
    await h.access.sync();

    expect(h.access.status()).toBe('waiting');
    expect(h.access.readHere(COSTS)).toBe(false);

    h.goOnline();
    await h.access.sync();
    expect(h.access.status()).toBe('open');
    expect(h.access.readHere(COSTS)).toBe(true);
    // Checked once: after that only the session token is used.
    const sent = h.opens.length;
    await h.access.sync();
    expect(h.opens).toHaveLength(sent);
  });

  test('a PIN just changed here reaches the server before it is checked there', async () => {
    const h = harness();
    h.pinChangeQueued(true);
    await h.access.begin(owner);
    await h.access.sync();
    expect(h.pinsSent()).toBe(1);
    expect(h.opens).toEqual([{ userId: 'owner-1', pin: '246810' }]);
    expect(h.access.status()).toBe('open');
  });

  test('a PIN change that cannot be sent yet holds the check back, so it is not refused', async () => {
    const h = harness();
    h.pinChangeQueued(true);
    h.pinsStuck(true);
    await h.access.begin(owner);
    await h.access.sync();
    expect(h.opens).toEqual([]);
    expect(h.access.status()).toBe('waiting');

    h.pinsStuck(false);
    await h.access.sync();
    expect(h.access.status()).toBe('open');
  });

  test('a PIN the server does not accept is not sent again', async () => {
    const h = harness();
    h.failOpen('AUTH_INVALID_CREDENTIALS');
    await h.access.begin(owner);
    await h.access.sync();
    await h.access.sync();

    expect(h.access.status()).toBe('refused');
    expect(h.opens).toHaveLength(1);
    expect(h.access.readHere(COSTS)).toBe(false);
  });

  test('a screen asking again after a failed check tries the server now, backing off', async () => {
    const h = harness();
    h.goOffline();
    await h.access.begin(owner);
    await h.access.sync();
    const tried = h.opens.length;

    // The read asks: one try now, not waited for, so a slow network never holds the screen.
    expect(await h.access.whenHere(COSTS)).toBe(false);
    await settle();
    expect(h.opens).toHaveLength(tried + 1);
    // Asking again straight away sends nothing; after the gap it does, and the gap doubles.
    expect(await h.access.whenHere(COSTS)).toBe(false);
    expect(h.opens).toHaveLength(tried + 1);
    h.advance(3000);
    await h.access.whenHere(COSTS);
    await settle();
    expect(h.opens).toHaveLength(tried + 2);
    h.advance(3000);
    await h.access.whenHere(COSTS);
    expect(h.opens).toHaveLength(tried + 2);

    // Back online: the next try opens it, and the read finds the data.
    h.goOnline();
    h.advance(3000);
    await h.access.whenHere(COSTS);
    await settle();
    expect(h.access.status()).toBe('open');
    expect(await h.access.whenHere(COSTS)).toBe(true);
  });

  test('a refused PIN is not sent again when a screen asks: signing in again does it', async () => {
    const h = harness();
    h.failOpen('AUTH_INVALID_CREDENTIALS');
    await h.access.begin(owner);
    await h.access.sync();
    h.advance(10_000);
    expect(await h.access.whenHere(COSTS)).toBe(false);
    expect(h.opens).toHaveLength(1);
    expect(h.access.status()).toBe('refused');

    h.failOpen(null);
    await h.access.begin(owner);
    await h.access.sync();
    expect(h.access.status()).toBe('open');
    expect(h.access.readHere(COSTS)).toBe(true);
  });

  test('a pull that failed after the PIN was checked is tried again when a screen asks', async () => {
    const h = harness();
    h.failPull('RATE_LIMITED');
    await h.access.begin(owner);
    await h.access.sync();
    expect(h.access.status()).toBe('open');
    expect(h.access.readHere(COSTS)).toBe(false);
    const pulls = h.opened[0]?.pulls ?? 0;

    // "Coba lagi" on the screen: the store pulls again now, not at the next sync cycle.
    h.failPull(null);
    h.advance(3000);
    expect(await h.access.whenHere(COSTS)).toBe(false);
    await settle();
    expect(h.opened[0]?.pulls).toBe(pulls + 1);
    expect(h.opens).toHaveLength(1);
    expect(await h.access.whenHere(COSTS)).toBe(true);
  });

  test('a person whose reads were not known at sign-in is checked again when a screen asks', async () => {
    const h = harness();
    // Signed in before the device knew what they may read: nothing looked extra yet.
    let grants: readonly string[] = [REPAIR];
    await h.access.begin({ ...owner, mayRead: (read) => grants.includes(read) });
    await h.access.sync();
    expect(h.access.status()).toBe('none');
    expect(h.opens).toEqual([]);

    grants = [REPAIR, COSTS];
    h.advance(3000);
    await h.access.whenHere(COSTS);
    await settle();
    expect(h.opens).toEqual([{ userId: 'owner-1', pin: '246810' }]);
    expect(await h.access.whenHere(COSTS)).toBe(true);
  });

  test('a session the server ended drops the store', async () => {
    const h = harness();
    await h.access.begin(owner);
    await h.access.sync();
    h.failPull('PERSON_SESSION_INVALID');
    await h.access.sync();

    expect(h.access.status()).toBe('ended');
    expect(h.opened[0]?.closed).toBe(true);
    expect(h.access.readHere(COSTS)).toBe(false);
  });

  test('a role edit that changes what they may read starts the store over', async () => {
    const h = harness();
    await h.access.begin(owner);
    await h.access.sync();
    h.serverGrants([]);
    await h.access.sync();

    expect(h.opened[0]?.closed).toBe(true);
    expect(h.opened[1]?.reads).toEqual([]);
    expect(h.access.readHere(COSTS)).toBe(false);
  });

  test('signing out drops the store and ends the session on the server', async () => {
    const h = harness();
    await h.access.begin(owner);
    await h.access.sync();
    await h.access.end();

    expect(h.access.status()).toBe('none');
    expect(h.access.userId()).toBeNull();
    expect(h.opened[0]?.closed).toBe(true);
    expect(h.ended).toEqual(['bps_1']);
    expect(h.access.readHere(COSTS)).toBe(false);
  });

  test('the next person starts from nothing: the last one’s store is gone first', async () => {
    const h = harness();
    await h.access.begin(owner);
    await h.access.sync();
    await h.access.begin({ userId: 'staff-1', pin: '135790', mayRead: holding(REPAIR) });

    expect(h.opened[0]?.closed).toBe(true);
    expect(h.access.status()).toBe('none');
    expect(h.access.readHere(COSTS)).toBe(false);
  });
});

describe('what a person may read is only "here" once it is all here', () => {
  test('a store that has not pulled to the end yet still says not here', async () => {
    const h = harness();
    h.goOffline();
    // The PIN check gets through, the first page does not.
    h.access.bindTransport({
      open: () => Promise.resolve({ token: 'bps_x', expiresAt: 0, readSet: [COSTS] }),
      pull: () => Promise.reject(new Error('unused')),
      end: () => Promise.resolve(),
      sendPendingPins: () => Promise.resolve(),
      openDecision: () => Promise.reject(new Error('unused')),
    });
    await h.access.begin(owner);
    await h.access.sync();
    expect(h.access.status()).toBe('open');
    expect(h.access.readHere(COSTS)).toBe(false);

    h.goOnline();
    await h.access.sync();
    expect(h.access.readHere(COSTS)).toBe(true);
  });

  test('the device gaining a read closes the store, which opens again with what is still extra', async () => {
    const h = harness();
    await h.access.begin({
      userId: 'owner-1',
      pin: '246810',
      mayRead: holding(COSTS, REPAIR, 'purchasing.read'),
    });
    h.serverGrants([COSTS, 'purchasing.read']);
    h.failOpen(null);
    await h.access.sync();
    await h.access.beforeDeviceGrows([COSTS]);
    expect(h.opened[0]?.closed).toBe(true);

    h.serverGrants(['purchasing.read']);
    await h.access.sync();
    expect(h.opened.at(-1)?.reads).toEqual(['purchasing.read']);
    expect(h.access.readHere('purchasing.read')).toBe(true);
  });
});

describe('a screen opened right after sign-in', () => {
  test('waits for the store coming down, rather than saying it needs internet', async () => {
    const h = harness();
    await h.access.begin(owner);
    // No sync awaited: the sign-in started one, and the screen asks while it runs.
    expect(h.access.readHere(COSTS)).toBe(false);
    await expect(h.access.whenHere(COSTS)).resolves.toBe(true);
  });

  test('offline, it says so at once', async () => {
    const h = harness();
    h.goOffline();
    await h.access.begin(owner);
    await h.access.sync();
    await expect(h.access.whenHere(COSTS)).resolves.toBe(false);
  });
});

describe('quick sign-ins', () => {
  test('a slower earlier sign-in never takes over from a later one', async () => {
    const h = harness();
    await h.access.begin(owner);
    await h.access.sync();
    const first = h.access.begin({ userId: 'owner-2', pin: '111111', mayRead: holding(COSTS) });
    const second = h.access.begin({ userId: 'owner-3', pin: '222222', mayRead: holding(COSTS) });
    await Promise.all([first, second]);
    expect(h.access.userId()).toBe('owner-3');
  });
});

describe('a person who may read no more than the device', () => {
  test('nothing is sent to the server and nothing is opened', async () => {
    const h = harness();
    await h.access.begin({ userId: 'staff-1', pin: '135790', mayRead: holding(REPAIR) });
    await h.access.sync();

    expect(h.opens).toEqual([]);
    expect(h.opened).toEqual([]);
    expect(h.access.status()).toBe('none');
  });
});

describe('what the device holds itself can change under a signed-in person', () => {
  test('on a new device the PIN waits for its first pull, and goes only if something is extra', async () => {
    const h = harness(null);
    await h.access.begin(owner);
    await h.access.sync();
    expect(h.opens).toEqual([]);
    expect(h.access.status()).toBe('waiting');

    h.deviceReads.set([REPAIR]);
    await h.access.sync();
    expect(h.opens).toEqual([{ userId: 'owner-1', pin: '246810' }]);
    expect(h.access.readHere(COSTS)).toBe(true);
  });

  test('on a new device that turns out to hold it all, the PIN never leaves', async () => {
    const h = harness(null);
    await h.access.begin(owner);
    h.deviceReads.set([REPAIR, COSTS]);
    await h.access.sync();
    expect(h.opens).toEqual([]);
    expect(h.access.status()).toBe('none');
  });

  test('a device that comes to hold less opens the extra without asking for the PIN again', async () => {
    const h = harness([REPAIR, COSTS]);
    await h.access.begin(owner);
    await h.access.sync();
    expect(h.opens).toEqual([]);
    expect(h.access.status()).toBe('none');

    // The owner just added the store's first staff person, who may not see costs.
    h.deviceReads.set([REPAIR]);
    await h.access.sync();
    expect(h.opens).toEqual([{ userId: 'owner-1', pin: '246810' }]);
    expect(h.access.status()).toBe('open');
    expect(h.access.readHere(COSTS)).toBe(true);
  });

  test('after an online call opened their session, a device that comes to hold less still opens the extra', async () => {
    const h = harness([REPAIR, COSTS]);
    await h.access.begin(owner);
    await h.access.sync();
    // The owner adds staff online: the session opens while the device still holds everything.
    h.serverGrants([]);
    expect(await h.access.sessionFor('owner-1')).toBe('bps_1');
    await settle();
    expect(h.opened).toEqual([]);

    // The first staff person shrinks the device's read set; the server now has costs for them.
    h.serverGrants([COSTS]);
    h.deviceReads.set([REPAIR]);
    h.access.afterDeviceShrinks([COSTS]);
    await settle();
    await h.access.sync();

    // The same session, no second PIN check, and costs are here.
    expect(h.opens).toHaveLength(1);
    expect(h.opened.at(-1)?.reads).toEqual([COSTS]);
    expect(h.access.status()).toBe('open');
    expect(h.access.readHere(COSTS)).toBe(true);
    expect(h.access.readingSession()).toBe('bps_1');
  });

  test('the device holding less starts the sync itself, with no screen or cycle asking', async () => {
    const h = harness([REPAIR, COSTS]);
    await h.access.begin(owner);
    await h.access.sync();
    h.serverGrants([]);
    await h.access.sessionFor('owner-1');
    h.serverGrants([COSTS]);
    h.deviceReads.set([REPAIR]);

    h.access.afterDeviceShrinks([COSTS]);
    await settle();
    await settle();
    expect(h.access.readHere(COSTS)).toBe(true);
  });

  test('a screen that asks while the device is still letting go of a read waits for the extra', async () => {
    const h = harness([REPAIR, COSTS]);
    await h.access.begin(owner);
    await h.access.sync();
    h.serverGrants([COSTS]);

    // The first staff person was just added: the device drops the read inside its transaction.
    h.openTransaction(true);
    h.deviceReads.set([REPAIR]);
    h.access.afterDeviceShrinks([COSTS]);
    const asked = h.access.whenHere(COSTS);
    h.openTransaction(false);
    await expect(asked).resolves.toBe(true);
  });

  test('a shrink of reads they may not have starts nothing', async () => {
    const h = harness([REPAIR, COSTS]);
    const cashier = { userId: 'staff-1', pin: '135790', mayRead: holding(REPAIR) };
    h.serverGrants([]);
    await h.access.begin(cashier);
    await h.access.sync();
    await h.access.sessionFor('staff-1');
    h.deviceReads.set([REPAIR]);
    h.access.afterDeviceShrinks([COSTS]);
    await settle();
    await h.access.sync();
    expect(h.opened).toEqual([]);
  });

  test('signing out forgets a PIN that never had to leave the device', async () => {
    const h = harness([REPAIR, COSTS]);
    await h.access.begin(owner);
    await h.access.sync();
    await h.access.end();
    h.deviceReads.set([REPAIR]);
    await h.access.sync();
    expect(h.opens).toEqual([]);
  });
});

describe('proving the signed-in person to the server on an online call', () => {
  const staff = { userId: 'staff-1', pin: '135790', mayRead: holding(REPAIR) };

  test('a person with nothing extra to read gets a session opened with the PIN in memory', async () => {
    const h = harness();
    h.serverGrants([]);
    await h.access.begin(staff);
    await h.access.sync();
    expect(h.opens).toEqual([]);

    expect(await h.access.sessionFor('staff-1')).toBe('bps_1');
    expect(h.opens).toEqual([{ userId: 'staff-1', pin: '135790' }]);
    // Kept while they stay: the next call sends the same session.
    expect(await h.access.sessionFor('staff-1')).toBe('bps_1');
    expect(h.opens).toHaveLength(1);
    expect(h.opened).toEqual([]);
  });

  test('a person whose reads are already open sends that session', async () => {
    const h = harness();
    await h.access.begin(owner);
    await h.access.sync();
    expect(await h.access.sessionFor('owner-1')).toBe('bps_1');
    expect(h.opens).toHaveLength(1);
  });

  test('a photo of an extra read carries the open session, and never opens one', async () => {
    const h = harness();
    expect(h.access.readingSession()).toBeNull();
    await h.access.begin(owner);
    await h.access.sync();
    expect(h.access.readingSession()).toBe('bps_1');
    await h.access.end();
    expect(h.access.readingSession()).toBeNull();

    // Nothing extra to read: the device's own reads cover them, so nothing is sent or opened.
    h.serverGrants([]);
    await h.access.begin(staff);
    await h.access.sync();
    expect(h.access.readingSession()).toBeNull();
    expect(h.opens).toHaveLength(1);
  });

  test('nobody else is ever proven: another user, nobody signed in, or after sign-out', async () => {
    const h = harness();
    expect(await h.access.sessionFor('owner-1')).toBeNull();
    await h.access.begin(staff);
    await h.access.sync();
    expect(await h.access.sessionFor('owner-1')).toBeNull();
    expect(h.opens).toEqual([]);

    expect(await h.access.sessionFor('staff-1')).toBe('bps_1');
    await h.access.end();
    expect(h.ended).toEqual(['bps_1']);
    expect(await h.access.sessionFor('staff-1')).toBeNull();
  });

  test('offline or a PIN the server refuses gives no proof, and a later call tries again', async () => {
    const h = harness();
    h.serverGrants([]);
    await h.access.begin(staff);
    await h.access.sync();
    h.goOffline();
    expect(await h.access.sessionFor('staff-1')).toBeNull();
    h.goOnline();
    h.failOpen('AUTH_INVALID_CREDENTIALS');
    expect(await h.access.sessionFor('staff-1')).toBeNull();
    h.failOpen(null);
    expect(await h.access.sessionFor('staff-1')).toBe('bps_3');
  });

  test('a session the server no longer takes is opened again', async () => {
    const h = harness();
    h.serverGrants([]);
    await h.access.begin(staff);
    await h.access.sync();
    expect(await h.access.sessionFor('staff-1')).toBe('bps_1');
    h.advance(SESSION_TTL - 60_000);
    expect(await h.access.sessionFor('staff-1')).toBe('bps_2');
    expect(h.ended).toEqual(['bps_1']);
  });

  test('a PIN change sent while the reads open uses one session, not two', async () => {
    const h = harness();
    h.pinChangeQueued(true);
    const sendPins = h.access;
    await sendPins.begin(owner);
    // The pending PIN goes through the upload, which asks for the session first.
    h.onSendPins(() => sendPins.pinProof('owner-1'));
    await h.access.sync();
    expect(h.opens).toHaveLength(1);
    expect(h.access.status()).toBe('open');
    expect(h.access.readHere(COSTS)).toBe(true);
  });

  test('a PIN just made here goes up before the server is asked to check it', async () => {
    const h = harness();
    h.serverGrants([]);
    // The server has no PIN for them yet: any it is asked about is wrong.
    h.serverKnowsPin('');
    h.pinChangeQueued(true);
    const proofs: (string | null)[] = [];
    h.onSendPins(async () => {
      proofs.push(await h.access.pinProof('staff-1'));
      h.serverKnowsPin('135790');
    });
    await h.access.begin(staff);
    await h.access.sync();

    // Several screens ask at once, as they do when the owner opens the app the first time.
    const asked = await Promise.all([
      h.access.sessionFor('staff-1'),
      h.access.sessionFor('staff-1'),
      h.access.sessionFor('staff-1'),
    ]);
    expect(asked).toEqual(['bps_1', 'bps_1', 'bps_1']);
    expect(proofs).toEqual([null]);
    expect(h.opens).toHaveLength(1);
  });

  test('a PIN made here that cannot be sent yet is not tried at the server', async () => {
    const h = harness();
    h.serverGrants([]);
    h.pinChangeQueued(true);
    h.pinsStuck(true);
    await h.access.begin(staff);
    await h.access.sync();
    expect(await h.access.sessionFor('staff-1')).toBeNull();
    expect(h.opens).toEqual([]);
  });

  test('after a PIN change here, a session opens with the new PIN once the server has it', async () => {
    const h = harness();
    h.serverGrants([]);
    h.serverKnowsPin('135790');
    await h.access.begin(staff);
    await h.access.sync();
    await h.access.pinChanged('staff-1', '135790', '975310');
    // Before the change reaches the server, the old PIN still proves them (the change's own upload).
    expect(await h.access.sessionFor('staff-1')).toBe('bps_1');

    h.serverKnowsPin('975310');
    h.advance(SESSION_TTL);
    expect(await h.access.sessionFor('staff-1')).not.toBeNull();
    expect(h.opens.map((o) => o.pin)).toEqual(['135790', '135790', '975310']);
    // From then on only the new PIN is sent.
    h.advance(SESSION_TTL);
    await h.access.sessionFor('staff-1');
    expect(h.opens.at(-1)?.pin).toBe('975310');
    expect(h.opens).toHaveLength(4);
  });

  test('a PIN change for someone else, or nobody signed in, is ignored', async () => {
    const h = harness();
    await h.access.pinChanged('staff-1', '135790', '975310');
    await h.access.begin(staff);
    await h.access.pinChanged('owner-1', '246810', '000000');
    h.serverGrants([]);
    await h.access.sync();
    await h.access.sessionFor('staff-1');
    expect(h.opens.map((o) => o.pin)).toEqual(['135790']);
  });
});

describe('a lock right after a PIN change here', () => {
  test('the change still goes up, proven by the session of the person who left', async () => {
    const h = harness();
    await h.access.begin(owner);
    await h.access.sync();
    h.pinChangeQueued(true);
    const proofs: (string | null)[] = [];
    h.onSendPins(async () => {
      proofs.push(await h.access.pinProof('owner-1'));
    });
    await h.access.end();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(h.pinsSent()).toBe(1);
    expect(proofs).toEqual(['bps_1']);
    // Ended once the change is up, and never handed out after.
    expect(h.ended).toEqual(['bps_1']);
    expect(await h.access.sessionFor('owner-1')).toBeNull();
  });

  test('with nothing pending, the session ends at once', async () => {
    const h = harness();
    await h.access.begin(owner);
    await h.access.sync();
    await h.access.end();
    expect(h.pinsSent()).toBe(0);
    expect(h.ended).toEqual(['bps_1']);
  });
});

describe('a PIN changed while the shop is offline', () => {
  test('goes up after days offline and a restart, proven by the PIN it replaced', async () => {
    const secret = memorySecretItem();
    const before = harness([REPAIR], secret);
    before.goOffline();
    await before.access.begin(owner);
    await before.access.sync();
    before.pinChangeQueued(true);
    await before.access.pinChanged('owner-1', '246810', '975310');
    await before.access.pinChanged('owner-1', '975310', '864209');
    await before.access.end();

    // Restarted days later, still offline; someone else is at the PC when the connection is back.
    const after = harness([REPAIR], secret);
    await after.access.restore();
    after.pinChangeQueued(true);
    const cashier = { userId: 'cashier-1', pin: '135790', mayRead: holding(REPAIR) };
    after.serverKnowsPin('135790');
    await after.access.begin(cashier);
    expect(await after.access.sessionFor('cashier-1')).not.toBeNull();
    after.serverKnowsPin('246810');
    const proofs: (string | null)[] = [];
    after.onSendPins(async () => {
      // Two changes wait: the second is proven by the session the first one opened.
      proofs.push(await after.access.pinProof('owner-1'), await after.access.pinProof('owner-1'));
      after.serverKnowsPin('864209');
    });
    // Proven while a colleague is signed in, not only once the person is back.
    await after.sendPins();
    await after.access.begin({ ...owner, pin: '864209' });
    await after.access.sync();

    await settle();
    expect(proofs).toHaveLength(2);
    expect(proofs[0]).not.toBeNull();
    expect(proofs[1]).toBe(proofs[0]);
    expect(after.access.status()).toBe('open');
    expect(after.ended).toContain(proofs[0]);
    expect(await secret.get()).toBeNull();
  });

  test('an old PIN the server no longer knows is tried once and forgotten', async () => {
    const h = harness();
    h.goOffline();
    await h.access.begin(owner);
    await h.access.sync();
    h.pinChangeQueued(true);
    await h.access.pinChanged('owner-1', '246810', '975310');
    await h.access.end();
    h.goOnline();
    h.serverKnowsPin('111222');
    const asked = h.opens.length;
    expect(await h.access.pinProof('owner-1')).toBeNull();
    expect(await h.access.pinProof('owner-1')).toBeNull();
    expect(h.opens).toHaveLength(asked + 1);
  });
});

describe('an owner’s or manager’s decisions on a shared device', () => {
  const manager = { userId: 'mgr-1', pin: '112233', mayRead: holding(REPAIR) };
  const APPROVAL = '135790';
  const TEN_MINUTES = 10 * 60 * 1000;

  test('signing in proves no decision: only the approval PIN does, checked by the server', async () => {
    const h = harness();
    h.serverGrants([]);
    await h.access.begin(manager);
    await h.access.sync();
    expect(h.opens).toEqual([]);
    expect(h.access.canProve('mgr-1')).toBe(false);

    expect(await h.access.openDecision('mgr-1', APPROVAL)).toBe('opened');
    expect(h.decisionOpens).toEqual([{ userId: 'mgr-1', approvalPin: APPROVAL }]);
    expect(h.access.canProve('mgr-1')).toBe(true);
    expect(h.access.canProve('owner-1')).toBe(false);
    expect(h.access.proofs(['mgr-1', 'cashier-1'])).toEqual(['bpd_1']);
    // A push carries only its own authors' sessions.
    expect(h.access.proofs(['cashier-1'])).toEqual([]);
  });

  test('an online call made while a decision session is open carries it, so it proves the decision', async () => {
    const h = harness();
    h.serverGrants([]);
    await h.access.begin(manager);
    await h.access.sync();
    expect(await h.access.openDecision('mgr-1', APPROVAL)).toBe('opened');
    expect(await h.access.sessionFor('mgr-1')).toBe('bpd_1');
    // Past its ten minutes the call is proven by a sign-in session again, and the server asks.
    h.advance(TEN_MINUTES + 1);
    expect(await h.access.sessionFor('mgr-1')).toBe('bps_1');
  });

  test('a sign-in session for reads never stands in for a decision', async () => {
    const h = harness();
    h.serverGrants([COSTS]);
    await h.access.begin({ ...manager, mayRead: holding(COSTS, REPAIR) });
    await h.access.sync();
    expect(h.access.status()).toBe('open');
    expect(h.access.canProve('mgr-1')).toBe(false);
    expect(h.access.proofs(['mgr-1'])).toEqual([]);
  });

  test('only the signed-in person opens one for themselves', async () => {
    const h = harness();
    expect(await h.access.openDecision('mgr-1', APPROVAL)).toBe('failed');
    await h.access.begin(manager);
    expect(await h.access.openDecision('owner-1', APPROVAL)).toBe('failed');
    expect(h.decisionOpens).toEqual([]);
  });

  test('what the server says comes back as what the prompt shows', async () => {
    const h = harness();
    await h.access.begin(manager);
    expect(await h.access.openDecision('mgr-1', '000000')).toBe('wrong');
    h.approvalPinIs(null);
    expect(await h.access.openDecision('mgr-1', APPROVAL)).toBe('notSet');
    h.approvalPinIs(APPROVAL);
    h.failDecision('APPROVAL_PIN_LOCKED');
    expect(await h.access.openDecision('mgr-1', APPROVAL)).toBe('locked');
    // The device's own request budget is not the PIN: no 15-minute lock is claimed for it.
    h.failDecision('RATE_LIMITED');
    expect(await h.access.openDecision('mgr-1', APPROVAL)).toBe('failed');
    h.failDecision(null);
    h.goOffline();
    expect(await h.access.openDecision('mgr-1', APPROVAL)).toBe('offline');
    expect(h.access.canProve('mgr-1')).toBe(false);
  });

  test('one approval PIN proves a run of decisions for ten minutes, then asks again', async () => {
    const h = harness();
    await h.access.begin(manager);
    await h.access.openDecision('mgr-1', APPROVAL);
    h.advance(TEN_MINUTES - 1);
    expect(h.access.canProve('mgr-1')).toBe(true);
    h.advance(1);
    expect(h.access.canProve('mgr-1')).toBe(false);
    // Nothing left to send: the session is ended at the next push.
    await h.access.pushed();
    expect(h.access.proofs(['mgr-1'])).toEqual([]);
    expect(h.ended).toEqual(['bpd_1']);
  });

  test('a decision made in its ten minutes is still proven when pushed long after', async () => {
    const h = harness();
    await h.access.begin(manager);
    await h.access.openDecision('mgr-1', APPROVAL);
    h.workUnpushed(true);
    h.advance(TEN_MINUTES + 20 * 60 * 1000);
    await h.access.pushed();
    expect(h.access.canProve('mgr-1')).toBe(false);
    // The server judges the decision by the session as it stood when the decision was made.
    expect(h.access.proofs(['mgr-1'])).toEqual(['bpd_1']);
    expect(h.ended).toEqual([]);
  });

  test('a restart keeps the session until the decisions it covers are sent', async () => {
    const secret = memorySecretItem();
    const before = harness([REPAIR], secret);
    await before.access.begin(manager);
    await before.access.openDecision('mgr-1', APPROVAL);
    before.workUnpushed(true);
    expect(await secret.get()).toContain('bpd_1');

    // The app closes before the push; the next run reads it back from secret storage.
    const after = harness([REPAIR], secret);
    await after.access.restore();
    after.workUnpushed(true);
    expect(after.access.proofs(['mgr-1'])).toEqual(['bpd_1']);
    // It proves nothing new, not even once they sign in again.
    expect(after.access.canProve('mgr-1')).toBe(false);
    await after.access.begin(manager);
    expect(after.access.canProve('mgr-1')).toBe(false);
    await after.access.pushed();
    expect(after.access.proofs(['mgr-1'])).toEqual(['bpd_1']);

    after.workUnpushed(false);
    await after.access.pushed();
    expect(after.access.proofs(['mgr-1'])).toEqual([]);
    expect(after.ended).toEqual(['bpd_1']);
    expect(await secret.get()).toBeNull();
  });

  test('a new approval PIN opens another session, and the earlier one is kept for what it covers', async () => {
    const h = harness();
    await h.access.begin(manager);
    await h.access.openDecision('mgr-1', APPROVAL);
    h.workUnpushed(true);
    await h.access.openDecision('mgr-1', APPROVAL);
    expect(h.access.proofs(['mgr-1'])).toEqual(['bpd_1', 'bpd_2']);
    expect(h.ended).toEqual([]);
    h.workUnpushed(false);
    await h.access.pushed();
    // The open one still proves new decisions; the earlier one is done.
    expect(h.access.proofs(['mgr-1'])).toEqual(['bpd_2']);
    expect(h.ended).toEqual(['bpd_1']);
  });

  test('a lock with a decision not yet pushed keeps the session for that push, then ends it', async () => {
    const h = harness();
    await h.access.begin(manager);
    await h.access.openDecision('mgr-1', APPROVAL);
    h.workUnpushed(true);
    await h.access.end();

    expect(h.access.proofs(['mgr-1'])).toEqual(['bpd_1']);
    expect(h.access.canProve('mgr-1')).toBe(false);
    expect(h.ended).toEqual([]);

    await h.access.pushed();
    expect(h.ended).toEqual([]);
    h.workUnpushed(false);
    await h.access.pushed();
    expect(h.ended).toEqual(['bpd_1']);
    expect(h.access.proofs(['mgr-1'])).toEqual([]);
    expect(h.access.canProve('mgr-1')).toBe(false);
  });

  test('locked offline with a decision unsent, signing in again asks for the approval PIN again', async () => {
    const h = harness();
    await h.access.begin(manager);
    await h.access.openDecision('mgr-1', APPROVAL);
    h.workUnpushed(true);
    h.goOffline();
    await h.access.end();
    await h.access.begin(manager);
    // Still inside its ten minutes, the old session only carries what was decided before the lock.
    expect(h.access.canProve('mgr-1')).toBe(false);
    expect(await h.access.openDecision('mgr-1', APPROVAL)).toBe('offline');
    expect(h.access.proofs(['mgr-1'])).toEqual(['bpd_1']);

    h.goOnline();
    expect(await h.access.openDecision('mgr-1', APPROVAL)).toBe('opened');
    expect(h.access.canProve('mgr-1')).toBe(true);
    expect(h.access.proofs(['mgr-1'])).toEqual(['bpd_1', 'bpd_3']);
    h.workUnpushed(false);
    await h.access.pushed();
    expect(h.ended).toEqual(['bpd_1']);
  });

  test('the next person signed in here cannot decide on the one who left', async () => {
    const h = harness();
    await h.access.begin(manager);
    await h.access.openDecision('mgr-1', APPROVAL);
    h.workUnpushed(true);
    await h.access.begin({ userId: 'cashier-1', pin: '999999', mayRead: holding(REPAIR) });
    expect(h.access.canProve('cashier-1')).toBe(false);
    expect(h.access.proofs(['cashier-1'])).toEqual([]);
    // The left session still carries the manager's own unsent decision.
    expect(h.access.proofs(['mgr-1', 'cashier-1'])).toEqual(['bpd_1']);
    // It never proves a read for them.
    expect(await h.access.sessionFor('mgr-1')).toBeNull();
  });

  test('a left decision session proves no new decision after its ten minutes, but still carries the old ones', async () => {
    const h = harness();
    await h.access.begin(manager);
    await h.access.openDecision('mgr-1', APPROVAL);
    h.workUnpushed(true);
    await h.access.end();
    h.advance(TEN_MINUTES);
    expect(h.access.canProve('mgr-1')).toBe(false);
    expect(h.access.proofs(['mgr-1'])).toEqual(['bpd_1']);
    await h.access.pushed();
    expect(h.ended).toEqual([]);
    h.workUnpushed(false);
    await h.access.pushed();
    expect(h.ended).toEqual(['bpd_1']);
  });
});

describe('a store visit (owner decision 2026-12-09)', () => {
  const B = 'store-b';
  const op = (id: string, storeId: string | null) =>
    ({ id, storeId, type: 'repair.ticket_opened' }) as never;

  test('reads the other store in place of the device’s own, with all they read there', async () => {
    const h = harness();
    await h.access.begin(owner);
    await h.access.sync();
    const extra = h.opened[0]!;

    expect(await h.access.visit(B)).toBe('opened');
    await settle();
    expect(h.visitPulls).toEqual([B]);
    expect(extra.closed).toBe(true);
    const visit = h.opened[1]!;
    expect(visit.visitStoreId).toBe(B);
    expect(visit.reads).toEqual([COSTS, REPAIR].sort());
    expect(h.access.visiting()).toEqual({ storeId: B, ready: true });
    // What the device holds is its own store's: a visit's reads are only the visit's.
    expect(h.access.readHere(REPAIR)).toBe(true);
    h.visitGrants([COSTS]);
    await h.access.leaveVisit();
    expect(await h.access.visit(B)).toBe('opened');
    await settle();
    expect(h.access.readHere(REPAIR)).toBe(false);
  });

  test('opens on the sign-in session while an approval PIN session is open and nothing extra is read at home', async () => {
    const h = harness();
    h.serverGrants([]);
    await h.access.begin({ userId: 'mgr-1', pin: '112233', mayRead: holding(REPAIR) });
    await h.access.sync();
    expect(await h.access.openDecision('mgr-1', '135790')).toBe('opened');

    expect(await h.access.visit(B)).toBe('opened');
    await settle();
    expect(h.opens).toHaveLength(1);
    expect(h.access.visiting()).toEqual({ storeId: B, ready: true });
  });

  test('its decisions fold into the visit only, and the device’s own changes never do', async () => {
    const h = harness();
    await h.access.begin(owner);
    await h.access.sync();
    await h.access.visit(B);
    await settle();
    const visit = h.opened[1]!;
    await h.access.applyVisit(op('decided', B));
    await h.access.applyAppended(op('home', 'store-a'));
    expect(visit.appended).toEqual(['decided']);
    await expect(h.access.applyVisit(op('elsewhere', 'store-c'))).rejects.toThrow();
  });

  test('leaving drops the visit and opens their extra at the device’s store again', async () => {
    const h = harness();
    await h.access.begin(owner);
    await h.access.sync();
    await h.access.visit(B);
    await settle();
    const visit = h.opened[1]!;
    await h.access.leaveVisit();
    await settle();
    expect(visit.closed).toBe(true);
    expect(h.access.visiting()).toBeNull();
    const back = h.opened[2]!;
    expect(back.visitStoreId).toBeNull();
    expect(back.reads).toEqual([COSTS]);
    expect(h.access.readHere(COSTS)).toBe(true);
  });

  test('offline, refused, or nobody signed in opens nothing', async () => {
    const h = harness();
    expect(await h.access.visit(B)).toBe('failed');
    await h.access.begin(owner);
    await h.access.sync();
    h.goOffline();
    expect(await h.access.visit(B)).toBe('offline');
    h.goOnline();
    h.refuseVisits(true);
    expect(await h.access.visit(B)).toBe('failed');
    expect(h.access.visiting()).toBeNull();
    expect(h.opened).toHaveLength(1);
  });

  test('signing out ends the visit with the person', async () => {
    const h = harness();
    await h.access.begin(owner);
    await h.access.sync();
    await h.access.visit(B);
    await settle();
    // Its people are forgotten with it, after the store itself is gone.
    const goneAtReload: boolean[] = [];
    h.access.onVisitPeople(async () => void goneAtReload.push(h.opened[1]!.closed));
    await h.access.end();
    expect(h.opened[1]?.closed).toBe(true);
    expect(h.access.visiting()).toBeNull();
    expect(goneAtReload).toEqual([true]);
  });
});
