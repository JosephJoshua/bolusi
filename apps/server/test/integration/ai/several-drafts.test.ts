// Several pieces of work filled in from one question (docs/ai.md, "Drafted actions"): each is saved,
// let go of, corrected and switched on by its own id.
import { afterEach, beforeEach, expect, test } from 'vitest';

import { asPerson, makeIdentityHarness, type IdentityHarness } from '../../helpers/identity-app.js';
import {
  askIn,
  askShop,
  conversations,
  NOV30,
  scriptedAi,
  type Conversation,
  type Scripted,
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

/** "catat listrik 300 ribu, galon 20 ribu": two costs of one answer. */
async function twoCosts() {
  model.script.push([
    ['draft_cost', { amountRp: 300_000, reason: 'Listrik', corrects: false }],
    ['draft_cost', { amountRp: 20_000, reason: 'Galon', corrects: false }],
  ]);
  const { body } = await askIn(
    h,
    shop.device.token,
    shop.manager,
    'catat listrik 300 ribu, galon 20 ribu',
  );
  return {
    id: body.conversationId!,
    turnId: body.turnId!,
    second: body.moreDrafts![0]!.id!,
    ask: async (words: string, ...script: Scripted[]) => {
      model.script.push(...script);
      return (await askIn(h, shop.device.token, shop.manager, words, body.conversationId)).body;
    },
    turns: async () =>
      (
        (await conversations(h, shop.device.token, shop.manager, `/${body.conversationId!}`))
          .body as Conversation
      ).turns,
  };
}

test('one of several is let go of on its card or by asking, and the others stay', async () => {
  const { id, turnId, second, ask, turns } = await twoCosts();
  expect(
    (
      await conversations(
        h,
        shop.device.token,
        shop.manager,
        `/${id}/turns/${second}/draft`,
        'DELETE',
      )
    ).status,
  ).toBe(204);
  expect(await turns()).toMatchObject([
    { drafts: [{ reason: 'Listrik' }], moreDrafts: [{ id: second }], dropped: [second] },
  ]);
  // What is left of them is what "batal aja" is about.
  expect((await ask('batal aja')).dropped).toEqual([turnId]);

  const other = await twoCosts();
  expect(
    (
      await other.ask('galonnya nggak jadi ya', [
        ['drop_draft', { work: 'money.cost', words: 'galon' }],
      ])
    ).dropped,
  ).toEqual([other.second]);
  const third = await twoCosts();
  expect(new Set((await third.ask('batal aja')).dropped)).toEqual(
    new Set([third.turnId, third.second]),
  );
});

test('one named by its amount is let go of, and one that is not clear is asked about', async () => {
  const { turnId, second, ask } = await twoCosts();
  const drop = (words?: string): Scripted => [['drop_draft', { work: 'money.cost', words }]];
  // Nothing on a card is like it, and two are of the kind: neither closes.
  const unclear = await ask('yang parkir batal', drop('parkir'), 'Yang mana?');
  expect(unclear.dropped).toBeUndefined();
  expect((await ask('yang salah satu batal', drop(), 'Yang mana?')).dropped).toBeUndefined();
  expect((await ask('yang 300rb batal saja', drop('300rb'))).dropped).toEqual([turnId]);
  expect((await ask('yang galon juga', drop('galon'))).dropped).toEqual([second]);

  const both = await twoCosts();
  const each = await both.ask('listrik sama galon batal semua', [
    ['drop_draft', { work: 'money.cost', words: 'listrik' }],
    ['drop_draft', { work: 'money.cost', words: 'galon' }],
  ]);
  expect(new Set(each.dropped)).toEqual(new Set([both.turnId, both.second]));
});

test('what is let go of beside new work is closed, and said', async () => {
  const { second, ask } = await twoCosts();
  const parking = ['draft_cost', { amountRp: 5_000, reason: 'Parkir', corrects: false }] as const;
  const res = await ask(
    'galon tidak jadi, catat parkir 5 ribu',
    [['drop_draft', { work: 'money.cost', words: 'galon' }], parking],
    [parking],
  );
  expect(res).toMatchObject({ dropped: [second], drafts: [{ reason: 'Parkir' }] });
  expect(res.answer).toContain('Yang tadi tidak jadi.');
});

test('a reminder is switched in the same question that fills in work', async () => {
  const { token } = shop.device;
  model.script.push([
    ['draft_reminder', { title: 'Bayar listrik', when: 'monthly', date: 5, corrects: false }],
  ]);
  const { body } = await askIn(h, token, shop.manager, 'ingatkan bayar listrik');
  const reminders = async (init: { method: string; body?: string }) =>
    h.app.request('http://srv.test/v1/ai/reminders', {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        ...(await asPerson(h, token, shop.manager)),
      },
    });
  await reminders({ method: 'POST', body: JSON.stringify({ turnId: body.turnId }) });
  const mine = (await (await reminders({ method: 'GET' })).json()) as {
    reminders: { id: string }[];
  };
  const { id } = mine.reminders[0]!;
  model.script.push(
    [
      ['my_reminders', {}],
      ['draft_cost', { amountRp: 300_000, reason: 'Listrik', corrects: false }],
    ],
    [['switch_reminder', { id, on: false }]],
    'Pengingat bayar listrik sudah dimatikan.',
  );
  const both = await askIn(
    h,
    token,
    shop.manager,
    'matikan pengingat listrik, terus catat listrik 300rb',
  );
  expect(both.body).toMatchObject({ switched: [id], drafts: [{ reason: 'Listrik' }] });
  expect(both.body.answer).toContain('sudah dimatikan');
});

test('what is read beside the work never changes it', async () => {
  model.script.push(
    [
      ['draft_cost', { amountRp: 300_000, reason: 'Listrik', corrects: false }],
      ['find_items', { words: 'LCD' }],
    ],
    [['draft_cost', { amountRp: 300_000, reason: 'Listrik kantor lain', corrects: false }]],
    'Tidak ada.',
  );
  const { body } = await askIn(
    h,
    shop.device.token,
    shop.manager,
    'catat listrik 300 ribu, dan LCD masih ada?',
  );
  expect(body.drafts).toMatchObject([{ reason: 'Listrik' }]);
  expect(body.moreDrafts).toBeUndefined();
});

test('a correction takes the place of the one it is about, two corrections never of the same', async () => {
  const { turnId, second, ask } = await twoCosts();
  const both = await ask('galon jadi 25 ribu, listrik jadi 350 ribu', [
    ['draft_cost', { amountRp: 25_000, reason: 'Galon', corrects: true }],
    ['draft_cost', { amountRp: 350_000, reason: 'Listrik', corrects: true }],
  ]);
  expect(both).toMatchObject({
    drafts: [{ reason: 'Galon', replaces: [second] }],
    moreDrafts: [{ reason: 'Listrik', replaces: [turnId] }],
  });
  // Like neither of the two, it closes neither.
  const other = await twoCosts();
  const unlike = await other.ask('jadi 90 ribu', [
    ['draft_cost', { amountRp: 90_000, reason: 'Biaya toko', corrects: true }],
  ]);
  expect(unlike.drafts![0]).not.toHaveProperty('replaces');
});

test('one sent back to be read again keeps the others, and what else was asked is answered too', async () => {
  model.script.push(
    [
      ['draft_cost', { amountRp: 300_000, reason: 'Listrik', corrects: false }],
      ['draft_cost', { reason: 'Galon', corrects: false }],
    ],
    [['draft_cost', { amountRp: 20_000, reason: 'Galon', corrects: false }]],
  );
  const again = await askIn(
    h,
    shop.device.token,
    shop.manager,
    'catat listrik 300 ribu, galon 20 ribu',
  );
  expect(again.body).toMatchObject({
    drafts: [{ reason: 'Listrik', amountRp: 300_000 }],
    moreDrafts: [{ reason: 'Galon', amountRp: 20_000 }],
  });
  model.script.push(
    [
      ['draft_cost', { amountRp: 300_000, reason: 'Listrik', corrects: false }],
      ['find_items', { words: 'LCD' }],
    ],
    'LCD tidak ada di daftar barang.',
  );
  const beside = await askIn(
    h,
    shop.device.token,
    shop.manager,
    'catat listrik 300 ribu, dan LCD masih ada?',
  );
  expect(beside.body).toMatchObject({
    answer: 'LCD tidak ada di daftar barang.\n\nSudah saya siapkan. Periksa dahulu isinya.',
    drafts: [{ reason: 'Listrik' }],
  });
});

test('a reminder filled in beside other work is switched on as its own', async () => {
  model.script.push([
    ['draft_cost', { amountRp: 20_000, reason: 'Galon', corrects: false }],
    ['draft_reminder', { title: 'Bayar listrik', when: 'monthly', date: 5, corrects: false }],
    ['draft_reminder', { title: 'Bayar gaji', when: 'monthly', date: 25, corrects: false }],
  ]);
  const { body } = await askIn(h, shop.device.token, shop.manager, 'catat galon, ingatkan dua hal');
  const second = body.moreDrafts![1]!.id!;
  const reminders = async (turnId?: string) =>
    h.app.request('http://srv.test/v1/ai/reminders', {
      method: turnId === undefined ? 'GET' : 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${shop.device.token}`,
        ...(await asPerson(h, shop.device.token, shop.manager)),
      },
      ...(turnId === undefined ? {} : { body: JSON.stringify({ turnId }) }),
    });
  expect((await reminders(second)).status).toBe(204);
  expect((await reminders(second)).status).toBe(204);
  expect((await reminders(body.turnId!)).status).toBe(404);
  const mine = await (await reminders()).json();
  expect(mine).toMatchObject({ reminders: [{ turnId: second, title: 'Bayar gaji' }] });
});
