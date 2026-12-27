// Internal chat walked at random: each person's real chat controller (packages/device) on a device
// of their own, one of them on two, against the real routes and PostgreSQL. Calls fail on the way
// out or lose their answer on the way back, apps are closed and opened again from what they kept,
// people move store, groups gain and lose members, all in any order. Once everyone is online again:
// - every device holds exactly what a new device of the same person is given, as far back as it holds;
// - nothing the person did still waits, and every message sent and not refused is there once;
// - what is unread and what is asked of someone read the same on both.
// Env: CHAT_WALK_SEED (default 9101), CHAT_WALKS (default 2), CHAT_WALK_STEPS (default 120).
import { createChatController, type ChatController } from '@bolusi/device/bootstrap/chat';
import { createChatTransport } from '@bolusi/device/bootstrap/chat-transport';
import type { ChatState } from '@bolusi/device/models/chat/state';
import type { ChatMessage } from '@bolusi/schemas';
import { mulberry32 } from '@bolusi/test-support';
import { afterEach, expect, test } from 'vitest';

import { uuidv7 } from '../../src/uuidv7.js';
import {
  asPerson,
  makeIdentityHarness,
  provision,
  seedControlSession,
  seedDevice,
  seedUser,
  type IdentityHarness,
} from '../helpers/identity-app.js';

const FIRST_SEED = Number(process.env['CHAT_WALK_SEED'] ?? 9101);
const WALKS = Number(process.env['CHAT_WALKS'] ?? 2);
const STEPS = Number(process.env['CHAT_WALK_STEPS'] ?? 120);

let h: IdentityHarness | undefined;
afterEach(async () => {
  await h?.close();
  h = undefined;
});

interface Phone {
  readonly name: string;
  readonly userId: string;
  chat: ChatController;
  online: boolean;
  /** What the app kept, as its cache on disk does. */
  kept: ChatState | null;
}

async function walk(seed: number): Promise<void> {
  await h?.close();
  const world = await makeIdentityHarness();
  h = world;
  const random = mulberry32(seed);
  const int = (max: number) => Math.floor(random() * max);
  const pick = <T>(items: readonly T[]): T => items[int(items.length)]!;
  const chance = (p: number) => random() < p;
  const log: string[] = [];
  /** Calls the server failed on: a phone would try again, but nobody's action may fail. */
  const broken: string[] = [];
  const newId = () => uuidv7(world.clock.now());

  const p = await provision(world, {
    tenantName: 'T',
    storeNames: ['A', 'B'],
    ownerName: 'O',
    ownerLogin: `o-${String(seed)}`,
  });
  const [storeA, storeB] = p.storeIds as [string, string];
  const counters = {
    [storeA]: (await seedDevice(world, { tenantId: p.tenantId, storeId: storeA })).token,
    [storeB]: (await seedDevice(world, { tenantId: p.tenantId, storeId: storeB })).token,
  };
  /** The store whose device each person uses: one they belong to. */
  const at = new Map<string, string>([[p.ownerUserId, storeA]]);
  const person = async (name: string, storeId: string): Promise<string> => {
    const userId = await seedUser(world, {
      tenantId: p.tenantId,
      name,
      storeIds: [storeId],
      roleKeys: ['technician'],
    });
    at.set(userId, storeId);
    return userId;
  };
  const people = [
    p.ownerUserId,
    await person('Budi', storeA),
    await person('Ani', storeA),
    await person('Citra', storeB),
    await person('Dedi', storeB),
  ];

  /** A phone's connection: a call may not leave, or its answer may not come back. */
  const connect = (phone: Omit<Phone, 'chat'>, steady = false): ChatController => {
    const token = () => counters[at.get(phone.userId)!]!;
    const transport = createChatTransport({
      baseUrl: 'http://srv.test',
      deviceToken: () => Promise.resolve(token()),
      personSession: async (userId) =>
        (await asPerson(world, token(), userId))['X-Person-Session']!,
      fetchImpl: async (url, init) => {
        if (!phone.online) throw new Error('offline');
        const answer = await world.app.request(url as string, init);
        if (answer.status >= 500)
          broken.push(`${phone.name} ${String(answer.status)} ${url as string}`);
        if (!steady && chance(0.1)) throw new Error('answer lost');
        return answer;
      },
    });
    return createChatController({
      userId: phone.userId,
      transport: transport(phone.userId),
      cache: {
        load: () => Promise.resolve(phone.kept),
        save: (state) => {
          phone.kept = state;
          return Promise.resolve();
        },
      },
      now: () => world.clock.now(),
      newId,
    });
  };
  const phoneOf = (name: string, userId: string): Phone => {
    const base = { name, userId, online: true, kept: null as ChatState | null };
    const phone = base as Phone;
    phone.chat = connect(phone);
    return phone;
  };
  const phones = [
    ...people.map((id, n) => phoneOf(`phone${String(n)}`, id)),
    phoneOf('second', people[1]!),
  ];
  for (const phone of phones) await phone.chat.start();

  const roomsOf = (phone: Phone) => [...phone.chat.state().conversations.values()];
  const messagesOf = (phone: Phone): ChatMessage[] =>
    [...phone.chat.state().messages.values()].flat().filter((m) => m.event === null);
  const own = (phone: Phone) => messagesOf(phone).filter((m) => m.authorId === phone.userId);
  const groupsOf = (phone: Phone) => roomsOf(phone).filter((room) => room.kind === 'group');
  const sent = new Map<string, Phone>();

  type Step = readonly [weight: number, name: string, run: (phone: Phone) => unknown];
  const steps: readonly Step[] = [
    [
      10,
      'send',
      (phone) => {
        const room = pick(roomsOf(phone));
        const inRoom = messagesOf(phone).filter((m) => m.conversationId === room.id);
        const replyTo = inRoom.length > 0 && chance(0.3) ? pick(inRoom).id : null;
        const mentions = chance(0.3) ? [pick(room.members).userId] : [];
        sent.set(
          phone.chat.send(room.id, `pesan ${String(sent.size)}`, replyTo, [], null, { mentions }),
          phone,
        );
      },
    ],
    [
      2,
      'announce',
      (phone) =>
        sent.set(
          phone.chat.send(pick(roomsOf(phone)).id, 'pengumuman', null, [], null, {
            announcement: true,
          }),
          phone,
        ),
    ],
    [2, 'ack', (phone) => phone.chat.ack(pick(messagesOf(phone).filter((m) => m.announcement)).id)],
    [3, 'edit', (phone) => phone.chat.edit(pick(own(phone)).id, `ubah ${String(int(1000))}`)],
    [2, 'delete', (phone) => phone.chat.remove(pick(own(phone)).id)],
    [
      4,
      'react',
      (phone) =>
        phone.chat.react(pick(messagesOf(phone)).id, chance(0.2) ? null : pick(['👍', '❤️'])),
    ],
    [
      3,
      'task',
      (phone) => {
        const message = pick(messagesOf(phone));
        const room = phone.chat.state().conversations.get(message.conversationId)!;
        if (message.task === null) phone.chat.setTask(message.id, pick(room.members).userId, null);
        else if (chance(0.3)) phone.chat.removeTask(message.id);
        else phone.chat.doneTask(message.id, chance(0.7));
      },
    ],
    [
      3,
      'forward',
      (phone) => {
        const rooms = [pick(roomsOf(phone)).id, pick(roomsOf(phone)).id];
        for (const id of phone.chat.forward([pick(messagesOf(phone)).id], rooms))
          sent.set(id, phone);
      },
    ],
    [4, 'pin', (phone) => phone.chat.pin(pick(messagesOf(phone)).id, chance(0.7))],
    [2, 'unread', (phone) => phone.chat.markUnread(pick(roomsOf(phone)).id, chance(0.7))],
    [6, 'read', (phone) => phone.chat.markRead(pick(roomsOf(phone)).id)],
    [1, 'mute', (phone) => phone.chat.mute(pick(roomsOf(phone)).id, chance(0.5))],
    [2, 'direct', (phone) => phone.chat.openDirect(pick(people.filter((x) => x !== phone.userId)))],
    [
      2,
      'group',
      (phone) =>
        phone.chat.createGroup(
          'Grup',
          people.filter(() => chance(0.5)),
        ),
    ],
    [2, 'add', (phone) => phone.chat.addMembers(pick(groupsOf(phone)).id, [pick(people)])],
    [
      2,
      'take out',
      (phone) => {
        const room = pick(groupsOf(phone));
        phone.chat.removeMember(room.id, chance(0.4) ? phone.userId : pick(room.members).userId);
      },
    ],
    [
      1,
      'admin',
      (phone) => {
        const room = pick(groupsOf(phone));
        phone.chat.setAdmin(room.id, pick(room.members).userId, chance(0.6));
      },
    ],
    [
      1,
      'rename',
      (phone) => phone.chat.renameGroup(pick(groupsOf(phone)).id, `G${String(int(99))}`),
    ],
    [2, 'older', (phone) => phone.chat.loadOlder(pick(roomsOf(phone)).id)],
    [
      6,
      'network',
      (phone) => {
        phone.online = !phone.online;
        return phone.online ? phone.chat.sync() : undefined;
      },
    ],
    [
      3,
      'app opened again',
      async (phone) => {
        await phone.chat.sync();
        phone.chat = connect(phone);
        await (chance(0.5) ? phone.chat.start() : undefined);
      },
    ],
    [
      2,
      'moves store',
      async () => {
        const userId = pick(people.slice(1));
        const owner = await seedControlSession(world, {
          tenantId: p.tenantId,
          userId: p.ownerUserId,
        });
        const storeIds = pick([[storeA], [storeB], [storeA, storeB]]);
        at.set(userId, storeIds[0]!);
        const res = await world.app.request(`http://srv.test/v1/users/${userId}`, {
          method: 'PATCH',
          headers: { Authorization: `Bearer ${owner}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ storeIds }),
        });
        expect(res.status).toBe(200);
      },
    ],
    [8, 'syncs', (phone) => phone.chat.sync()],
  ];
  const total = steps.reduce((sum, [weight]) => sum + weight, 0);
  for (let n = 0; n < STEPS; n += 1) {
    world.clock.advance(1 + int(chance(0.05) ? 10 * 60_000 : 20_000));
    let roll = random() * total;
    const [, name, run] = steps.find(([weight]) => (roll -= weight) < 0) ?? steps[0]!;
    const phone = pick(phones);
    log.push(`${String(n)} ${phone.name}${phone.online ? '' : ' (offline)'} ${name}`);
    try {
      const done = Promise.resolve(run(phone));
      // Often the next thing happens before this one's call is answered.
      if (name === 'moves store' || chance(0.6)) await done;
      else done.catch(() => undefined);
    } catch (error) {
      // Nothing to pick from: no group yet, no message of theirs.
      if (!(error instanceof TypeError)) throw error;
      log.pop();
    }
  }

  // Everyone is online on a steady connection; what each device holds settles.
  for (const phone of phones) {
    phone.online = true;
    await phone.chat.sync();
    phone.chat = connect(phone, true);
    await phone.chat.start();
  }
  for (const phone of phones) expect(await phone.chat.sync()).toBe('synced');
  const why = `seed ${String(seed)}\n${log.join('\n')}`;
  expect(broken, why).toEqual([]);

  for (const phone of phones) {
    const held = phone.chat.state();
    expect(
      held.outbox.filter((item) => item.refused === null),
      why,
    ).toEqual([]);
    const fresh: Omit<Phone, 'chat'> = { ...phone, kept: null };
    const other = connect(fresh, true);
    await other.start();
    for (const id of other.state().conversations.keys()) {
      while ((await other.loadOlder(id)) === 'loaded');
    }
    const truth = other.state();
    expect([...held.conversations.values()].sort(byId), `${phone.name} ${why}`).toEqual(
      [...truth.conversations.values()].sort(byId),
    );
    for (const [id, { from }] of held.loaded) {
      expect(held.messages.get(id), `${phone.name} ${id} ${why}`).toEqual(
        truth.messages.get(id)!.filter((message) => message.seq >= from),
      );
    }
    expect(held.tasks, `${phone.name} ${why}`).toEqual(truth.tasks);
  }
  // Every message sent and not refused is kept, once.
  const refused = new Set(
    phones.flatMap((phone) =>
      phone.chat
        .state()
        .outbox.flatMap(({ change }) => (change.type === 'message.send' ? [change.messageId] : [])),
    ),
  );
  const rows = await world.idb.db.selectFrom('chatMessages').select('id').execute();
  const kept = new Set(rows.map((row) => row.id));
  expect(
    [...sent.keys()].filter((id) => !kept.has(id) && !refused.has(id)),
    why,
  ).toEqual([]);
}

function byId(a: { readonly id: string }, b: { readonly id: string }): number {
  return a.id < b.id ? -1 : 1;
}

test('chats sent, edited, moved and lost on the way in any order end the same on every device', async () => {
  for (let seed = FIRST_SEED; seed < FIRST_SEED + WALKS; seed += 1) await walk(seed);
}, 300_000);
