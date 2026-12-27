// Sending from a store's connected number (whatsapp/sends.ts) over PostgreSQL, with WhatsApp faked
// at its port: at most once per id, and a message's state only moves forward.
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { resolveDeps } from '../../src/deps.js';
import { uuidv7 } from '../../src/uuidv7.js';
import { WhatsAppRefusal } from '../../src/whatsapp/port.js';
import {
  recordDelivery,
  sendFromStore,
  storeConnection,
  type DeliveryEvent,
} from '../../src/whatsapp/sends.js';
import { FakeWhatsApp } from '../helpers/fake-whatsapp.js';
import { makeIdentityHarness, provision, type IdentityHarness } from '../helpers/identity-app.js';

let h: IdentityHarness;
let whatsapp: FakeWhatsApp;
let tenantId: string;
let storeId: string;
let ownerId: string;
let connectionId: string;
let ids = 0;

const nextId = () => uuidv7(h.clock.now() + (ids += 1));
const deps = () => {
  const { forTenant } = h.idb;
  const now = () => h.clock.now();
  return { forTenant, now, whatsapp, pushDelivery: resolveDeps({ forTenant, now }).pushDelivery };
};

const send = (id: string, over: { to?: string; tenantId?: string } = {}) =>
  sendFromStore(deps(), {
    id,
    tenantId,
    storeId,
    to: '6281234567890',
    template: 'phone_ready',
    language: 'id',
    values: ['Yakobus', 'Samsung A15'],
    ...over,
  });

const event = (
  reference: string,
  state: DeliveryEvent['state'],
  charge?: DeliveryEvent['charge'],
) =>
  recordDelivery(deps(), tenantId, connectionId, {
    reference,
    providerMessageId: `wamid.${reference}`,
    state,
    ...(charge === undefined ? {} : { charge }),
  });

const row = (id: string) =>
  h.idb.db.selectFrom('whatsappSends').selectAll().where('id', '=', id).executeTakeFirst();

async function connect(owner: { storeId: string } | { userId: string }): Promise<string> {
  const id = nextId();
  await h.idb.db
    .insertInto('whatsappConnections')
    .values({
      id,
      tenantId,
      ...owner,
      phoneNumber: '628111222333',
      healthy: true,
      connectedBy: ownerId,
      connectedAt: h.clock.now(),
    })
    .execute();
  return id;
}

beforeEach(async () => {
  h = await makeIdentityHarness();
  whatsapp = new FakeWhatsApp();
  const made = await provision(h, {
    tenantName: 'Toko Uji',
    storeNames: ['Sorong'],
    ownerName: 'Pemilik',
    ownerLogin: 'pemilik',
  });
  tenantId = made.tenantId;
  storeId = made.storeIds[0]!;
  ownerId = made.ownerUserId;
  connectionId = await connect({ storeId });
}, 120_000);

afterEach(async () => {
  await h?.close();
});

describe('sending a template from a store', () => {
  test('goes out from the store’s number, and is kept without its words', async () => {
    const id = nextId();
    expect(await send(id)).toEqual({ status: 'accepted' });
    expect(whatsapp.sent).toMatchObject([{ connectionId, reference: id, to: '6281234567890' }]);
    const kept = await row(id);
    expect(kept).toMatchObject({ connectionId, providerMessageId: `wamid.${id}` });
    expect(JSON.stringify(kept)).not.toContain('Yakobus');
  });

  test('the same id never sends twice, even asked at the same moment', async () => {
    const id = nextId();
    await Promise.all([send(id), send(id), send(id)]);
    expect(await send(id)).toEqual({ status: 'accepted' });
    expect(whatsapp.sent).toHaveLength(1);
  });

  test('no answer is unconfirmed: not sent again, and settled by the event that follows', async () => {
    const id = nextId();
    whatsapp.error = new Error('timeout');
    expect(await send(id)).toEqual({ status: 'unconfirmed' });
    whatsapp.error = null;
    expect(await send(id)).toEqual({ status: 'unconfirmed' });
    expect(whatsapp.sent).toHaveLength(1);
    expect(await event(id, { status: 'delivered' })).toEqual({ status: 'delivered' });
    expect(await row(id)).toMatchObject({
      status: 'delivered',
      providerMessageId: `wamid.${id}`,
    });
  });

  test('a refusal is a failure with its reason, and leaves the store’s number healthy', async () => {
    const id = nextId();
    whatsapp.error = new WhatsAppRefusal('unreachable');
    expect(await send(id)).toEqual({ status: 'failed', failure: 'unreachable' });
    expect(await send(id)).toEqual({ status: 'failed', failure: 'unreachable' });
    expect(whatsapp.sent).toHaveLength(1);
    const connection = await h.idb.forTenant(tenantId, (db) => storeConnection(db, storeId));
    expect(connection?.healthy).toBe(true);
  });

  test('a broken connection stops the next message before WhatsApp is asked', async () => {
    whatsapp.error = new WhatsAppRefusal('connection');
    expect(await send(nextId())).toEqual({ status: 'failed', failure: 'connection' });
    const next = nextId();
    expect(await send(next)).toEqual({ status: 'notConnected' });
    expect(whatsapp.sent).toHaveLength(1);
    expect(await row(next)).toBeUndefined();
  });

  test('a person’s own number is never used for the store', async () => {
    await h.idb.db
      .updateTable('whatsappConnections')
      .set({ disconnectedAt: h.clock.now() })
      .where('id', '=', connectionId)
      .execute();
    await connect({ userId: ownerId });
    expect(await send(nextId())).toEqual({ status: 'notConnected' });
    expect(whatsapp.sent).toEqual([]);
  });

  test('another business cannot send from this store', async () => {
    const other = await provision(h, {
      tenantName: 'Lain',
      storeNames: ['Lain'],
      ownerName: 'Lain',
      ownerLogin: 'lain',
    });
    expect(await send(nextId(), { tenantId: other.tenantId })).toEqual({ status: 'notConnected' });
    expect(whatsapp.sent).toEqual([]);
  });

  test('a number that is not a full one is not sent', async () => {
    expect(await send(nextId(), { to: '0812' })).toEqual({
      status: 'failed',
      failure: 'unreachable',
    });
    expect(whatsapp.sent).toEqual([]);
  });
});

describe('what became of a message', () => {
  test('events in any order only move it forward, and the charge is kept', async () => {
    const id = nextId();
    await send(id);
    expect(await event(id, { status: 'read' })).toEqual({ status: 'read' });
    expect(await event(id, { status: 'sent' }, { category: 'utility', charged: true })).toEqual({
      status: 'read',
    });
    expect(await event(id, { status: 'failed', failure: 'other' })).toEqual({ status: 'read' });
    expect(await row(id)).toMatchObject({ chargeCategory: 'utility', charged: true });
  });

  test('a failure after it was sent stands, unless it arrived after all', async () => {
    const id = nextId();
    await send(id);
    await event(id, { status: 'sent' });
    const failed = { status: 'failed', failure: 'unreachable' } as const;
    expect(await event(id, failed)).toEqual(failed);
    expect(await event(id, { status: 'sent' })).toEqual(failed);
    expect(await event(id, { status: 'delivered' })).toEqual({ status: 'delivered' });
  });

  test('an event that overtakes the answer is not undone by it', async () => {
    const id = nextId();
    whatsapp.beforeAnswer = async () => {
      await event(id, { status: 'delivered' });
    };
    expect(await send(id)).toEqual({ status: 'delivered' });
  });

  test('without our id an event finds its message by WhatsApp’s, once that is known', async () => {
    const id = nextId();
    const delivered = () =>
      recordDelivery(deps(), tenantId, connectionId, {
        providerMessageId: `wamid.${id}`,
        state: { status: 'delivered' },
      });
    let overtaking: unknown;
    whatsapp.beforeAnswer = async () => {
      overtaking = await delivered();
    };
    await send(id);
    expect(overtaking).toBe('notYet');
    expect(await row(id)).toMatchObject({ status: 'accepted' });
    expect(await delivered()).toEqual({ status: 'delivered' });
    expect(await row(id)).toMatchObject({ status: 'delivered' });
  });

  test('without our id, a message staff sent from the phone is nobody’s', async () => {
    const id = nextId();
    const byStaff = () =>
      recordDelivery(deps(), tenantId, connectionId, {
        providerMessageId: 'wamid.staff',
        state: { status: 'delivered' },
      });
    await send(id);
    expect(await byStaff()).toBeNull();
    // A message that never got its answer does not hold such events up for good.
    whatsapp.error = new Error('timeout');
    const lost = nextId();
    await send(lost);
    expect(await byStaff()).toBe('notYet');
    h.clock.advance(60_000);
    expect(await byStaff()).toBeNull();
    expect(await row(lost)).toMatchObject({ status: 'unconfirmed' });
  });

  test('an event for a message this connection did not send changes nothing', async () => {
    const id = nextId();
    await send(id);
    const otherConnection = await connect({ userId: ownerId });
    expect(
      await recordDelivery(deps(), tenantId, otherConnection, {
        reference: id,
        providerMessageId: 'wamid.x',
        state: { status: 'read' },
      }),
    ).toBeNull();
    expect(await event(nextId(), { status: 'read' })).toBeNull();
    expect((await row(id))?.status).toBe('accepted');
  });
});
