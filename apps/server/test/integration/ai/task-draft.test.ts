// A task for a colleague Tanya AI fills in (docs/ai.md, "Drafted actions"): the person is one who
// works here now, never the one asking, and a task already sent is read back as sent.
import { directConversationId } from '@bolusi/schemas';
import { afterEach, beforeEach, expect, test } from 'vitest';

import { uuidv7 } from '../../../src/uuidv7.js';
import {
  asPerson,
  makeIdentityHarness,
  seedUser,
  type IdentityHarness,
} from '../../helpers/identity-app.js';
import {
  askIn,
  askShop,
  conversations,
  NOV30,
  scriptedAi,
  type Conversation,
  type ScriptedAi,
} from './asking.js';

let h: IdentityHarness;
let model: ScriptedAi;
let shop: Awaited<ReturnType<typeof askShop>>;
beforeEach(async () => {
  model = scriptedAi();
  h = await makeIdentityHarness({ deps: () => ({ ai: model.ai }) });
  h.clock.set(NOV30);
  shop = await askShop(h);
});
afterEach(async () => {
  await h.close();
});

const colleague = (
  name: string,
  storeId = shop.storeA,
  status: 'active' | 'deactivated' = 'active',
) =>
  seedUser(h, {
    tenantId: shop.tenantId,
    name,
    status,
    storeIds: [storeId],
    roleKeys: ['cashier'],
  });

async function task(args: object, words = 'suruh Ani hitung stok', conversationId?: string) {
  model.script.push([
    ['draft_task', { text: 'Tolong hitung stok LCD.', corrects: false, ...args }],
  ]);
  const before = model.calls.length;
  const { body } = await askIn(h, shop.device.token, shop.manager, words, conversationId);
  return { body, told: JSON.stringify(model.calls[before + 1]?.messages ?? null) };
}

/** What the person does in Chat, as their phone sends it. */
async function inChat(userId: string, changes: readonly object[]): Promise<unknown> {
  const res = await h.app.request('http://srv.test/v1/chat/sync', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${shop.device.token}`,
      ...(await asPerson(h, shop.device.token, userId)),
    },
    body: JSON.stringify({ cursor: 0, want: [], changes }),
  });
  return res.json();
}

test('a task is filled in for a colleague who works here, by the name the person said', async () => {
  const ani = await colleague('Ani Wijayanti', shop.storeB);
  const { body } = await task({ who: 'ani', dueDay: '2026-12-01' });
  expect(body.drafts).toStrictEqual([
    {
      kind: 'chat.task',
      assigneeId: ani,
      assigneeName: 'Ani Wijayanti',
      assigneeStore: 'Sentani',
      text: 'Tolong hitung stok LCD.',
      dueDay: '2026-12-01',
    },
  ]);
  const fixed = await task(
    { who: 'ani', dueDay: '2026-12-02', corrects: true },
    'jadi lusa',
    body.conversationId!,
  );
  expect(fixed.body.drafts).toMatchObject([{ dueDay: '2026-12-02', replaces: [body.turnId] }]);
});

test('nobody is guessed: a shared name, one who left, the person asking and a past day are refused', async () => {
  await colleague('Budi Santoso');
  await colleague('Budi Kambu', shop.storeB);
  await colleague('Rudi', shop.storeA, 'deactivated');
  const two = await task({ who: 'Budi' });
  expect(two.body.drafts).toBeUndefined();
  expect(two.told).toContain('Budi Kambu (Sentani); Budi Santoso (Sorong Kota)');
  expect((await task({ who: 'Rudi' })).told).toContain('Nobody who works here');
  expect((await task({ who: 'M' })).told).toContain('draft_reminder');
  expect((await task({ who: 'Budi Kambu', dueDay: '2026-11-29' })).told).toContain('has passed');
});

test('a task sent from its card is read back as sent, and its correction says so', async () => {
  const ani = await colleague('Ani');
  const first = await task({ who: 'Ani' });
  const turnId = first.body.turnId!;
  const second = await task(
    { who: 'Ani', text: 'Tolong hitung stok baterai.', corrects: true },
    'jadi stok baterai',
    first.body.conversationId!,
  );
  const read = async () => {
    const { body } = await conversations(
      h,
      shop.device.token,
      shop.manager,
      `/${first.body.conversationId!}`,
    );
    return (body as Conversation).turns.map((turn) => turn.drafts?.[0]);
  };
  expect((await read())[0]).not.toHaveProperty('sent');
  await inChat(shop.manager, [
    { type: 'direct.open', changeId: uuidv7(), peerId: ani },
    {
      type: 'message.send',
      changeId: uuidv7(),
      messageId: turnId,
      conversationId: directConversationId(shop.manager, ani),
      body: 'Tolong hitung stok LCD.',
      replyTo: null,
      sentAt: NOV30,
    },
    { type: 'task.set', changeId: uuidv7(), messageId: turnId, assigneeId: ani, dueDay: null },
  ]);
  expect(second.body.drafts).toMatchObject([{ replaces: [turnId] }]);
  expect(await read()).toMatchObject([
    { sent: { text: 'Tolong hitung stok LCD.', stands: 'task' } },
    { earlierSent: [turnId] },
  ]);
  const theirs = await inChat(ani, []);
  expect(theirs).toMatchObject({ tasks: [{ messageId: turnId, assigneeId: ani }] });
  // Deleted in Chat, there is nothing left for the correction to take the place of.
  await inChat(shop.manager, [{ type: 'message.delete', changeId: uuidv7(), messageId: turnId }]);
  const after = await read();
  expect(after[0]).toMatchObject({ sent: { stands: 'deleted' } });
  expect(after[1]).not.toHaveProperty('earlierSent');
});

test('every task asked for has its card, once, and one whose person is unclear is said', async () => {
  const ani = await colleague('Ani');
  await colleague('Citra');
  await colleague('Budi Santoso');
  await colleague('Budi Kambu');
  const both = async (other: object) => {
    model.script.push([
      ['draft_task', { who: 'Ani', text: 'Tolong hitung stok LCD.', corrects: false }],
      ['draft_task', { who: 'Ani', text: 'Tolong hitung stok LCD.', corrects: false, ...other }],
    ]);
    const { body } = await askIn(h, shop.device.token, shop.manager, 'suruh mereka hitung stok');
    expect(body.drafts).toMatchObject([{ assigneeId: ani }]);
    return body;
  };
  const once = await both({});
  expect(once.moreDrafts).toBeUndefined();
  expect(once.answer).not.toContain('belum saya siapkan');
  expect(await both({ who: 'Citra' })).toMatchObject({
    answer: 'Sudah saya siapkan 2 hal. Periksa satu per satu.',
    moreDrafts: [{ assigneeName: 'Citra', id: expect.any(String) }],
  });
  const unclear = await both({ who: 'Budi' });
  expect(unclear.answer).toContain('Tugas lainnya belum saya siapkan');
  expect(unclear.moreDrafts).toBeUndefined();
  expect((await both({ text: 'Mohon bersihkan etalase.' })).moreDrafts).toHaveLength(1);
});

test('several things asked at once each have a card, and those past the most are said', async () => {
  await colleague('Ani');
  model.script.push([
    ['draft_task', { who: 'Ani', text: 'Tolong hitung stok LCD.', corrects: false }],
    ['draft_cost', { amountRp: 20_000, reason: 'Beli galon', corrects: false }],
    [
      'draft_reminder',
      { title: 'Cek kas', when: 'daily', question: 'Berapa kas?', corrects: false },
    ],
  ]);
  const { body } = await askIn(
    h,
    shop.device.token,
    shop.manager,
    'suruh Ani, catat galon, ingatkan',
  );
  expect(body.drafts).toMatchObject([{ kind: 'chat.task' }]);
  expect(body.moreDrafts).toMatchObject([{ kind: 'money.cost' }, { kind: 'assistant.reminder' }]);
  expect(body.answer).toBe('Sudah saya siapkan 3 hal. Periksa satu per satu.');

  // Two of a kind that share a word are still two; one filled in twice is one.
  const costs = async (...asked: [string, number][]) => {
    model.script.push(
      asked.map(([reason, amount]) => [
        'draft_cost',
        { amountRp: amount, reason, corrects: false },
      ]),
    );
    const words = asked.map(([reason, amount]) => `${reason} ${String(amount)}`).join(', ');
    return (await askIn(h, shop.device.token, shop.manager, `catat ${words}`)).body;
  };
  expect(
    await costs(['Token listrik', 50_000], ['Token internet', 50_000], ['Listrik Sorong', 200_000]),
  ).toMatchObject({
    drafts: [{ reason: 'Token listrik' }],
    moreDrafts: [{ reason: 'Token internet' }, { reason: 'Listrik Sorong' }],
  });
  expect((await costs(['Es', 5_000], ['Es', 5_000])).moreDrafts).toBeUndefined();
  const many = await costs(
    ...['Galon', 'Lakban', 'Sapu', 'Tisu', 'Kopi', 'Gula'].map((one, i): [string, number] => [
      one,
      (i + 1) * 1000,
    ]),
  );
  expect(many.moreDrafts).toHaveLength(4);
  expect(many.answer).toContain('Biaya "Gula" belum saya siapkan. Minta setelah yang ini.');
});

test('a cost of an earlier day is prepared for today, and says so', async () => {
  const said = async (question: string) => {
    model.script.push([['draft_cost', { amountRp: 20_000, reason: 'Galon', corrects: false }]]);
    return (await askIn(h, shop.device.token, shop.manager, question)).body.answer;
  };
  expect(await said('catat galon kemaren 20 ribu')).toContain('dicatat dengan tanggal hari ini');
  expect(await said('catat galon 20 ribu')).not.toContain('tanggal hari ini');
});
