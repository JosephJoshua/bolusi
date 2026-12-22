// What Tanya AI learns at night (docs/ai.md, "What it remembers"): from each person's own questions,
// for them alone, seen and taken back by them; the business's notes are its owners'.
import type { MemoriesRes } from '@bolusi/schemas';
import { afterEach, beforeEach, expect, test } from 'vitest';

import type { AiGateway, AiRequest } from '../../../src/ai/gateway.js';
import { learnAtNight, type Lessons } from '../../../src/ai/learning.js';
import { uuidv7 } from '../../../src/uuidv7.js';
import { asPerson, makeIdentityHarness, type IdentityHarness } from '../../helpers/identity-app.js';
import { askIn, askShop, NOV30, scriptedAi, type ScriptedAi } from './asking.js';

const DAY = 86_400_000;
let h: IdentityHarness;
let model: ScriptedAi;
beforeEach(async () => {
  model = scriptedAi();
  h = await makeIdentityHarness({ deps: () => ({ ai: model.ai }) });
  h.clock.set(NOV30 - 3 * DAY);
});
afterEach(async () => {
  await h.close();
});

type Change = Lessons['changes'][number];
const change = (kind: Change['kind'], text: string, from: number[]): Change => ({
  kind,
  text,
  topic: kind === 'habit' ? 'store' : null,
  until: null,
  replaces: null,
  from,
});

/** One night, each person's lesson written by `lesson`; what the model read of each. */
async function night(
  tenantId: string,
  lesson: (read: string, times: number) => Change[] | Promise<Change[]>,
): Promise<AiRequest<unknown>[]> {
  const read: AiRequest<unknown>[] = [];
  const ai: AiGateway = {
    async run(caller, feature, request) {
      expect([feature, caller]).toEqual(['learning', { tenantId, storeId: null, userId: null }]);
      read.push(request);
      const part = request.messages[0]!.parts[0]!;
      const changes = await lesson(part.kind === 'text' ? part.text : '', read.length);
      return {
        value: request.parse(JSON.stringify({ changes }), []),
        model: 'qwen3.7-plus',
        costMilliRp: 0,
      };
    },
  };
  await learnAtNight(
    {
      ai,
      forTenant: h.idb.forTenant,
      now: () => h.clock.now(),
      newId: () => uuidv7(h.clock.now()),
    },
    tenantId,
  );
  return read;
}

async function call(token: string, userId: string, path = '', method = 'GET', body?: unknown) {
  const res = await h.app.request(`http://srv.test/v1/ai/memories${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(await asPerson(h, token, userId)),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return {
    status: res.status,
    body: res.status === 200 ? ((await res.json()) as MemoriesRes) : null,
  };
}
const notes = async (token: string, userId: string) => (await call(token, userId)).body!;

/** Asks about Sentani on three days, the last one `end`. */
async function askThreeDays(token: string, userId: string, end = NOV30): Promise<void> {
  for (let day = 2; day >= 0; day -= 1) {
    h.clock.set(end - day * DAY);
    await askIn(h, token, userId, `servisan Sentani hari ke-${String(day)}?`);
  }
}
const HABIT = 'Biasanya bertanya tentang Toko Sentani.';
const CLOSED = 'Toko Sentani tutup hari Minggu.';
const system = () => model.calls.at(-1)!.system;

test('a habit is learned for the person alone, shown as new once, and forgotten for good', async () => {
  const { tenantId, owner, manager, device } = await askShop(h);
  await askThreeDays(device.token, owner);
  await askIn(h, device.token, manager, 'servisan hari ini?');
  const read = await night(tenantId, (text) =>
    text.includes('Sentani') ? [change('habit', HABIT, [0, 1, 2])] : [],
  );
  // One call a person, each with their own words only and never an answer.
  expect(read).toHaveLength(2);
  const texts = read.map((one) => JSON.stringify(one.messages));
  expect(texts.filter((one) => one.includes('Sentani'))).toHaveLength(1);
  expect(texts.join()).not.toContain('Jawaban.');

  const [habit] = (await notes(device.token, owner)).memories;
  expect(habit).toMatchObject({ text: HABIT, habitTimes: 3, fresh: true, forgettable: true });
  expect(habit!.until).toBeUndefined();
  expect((await notes(device.token, manager)).memories).toEqual([]);
  // Another person's word on it changes nothing.
  await call(device.token, manager, '/seen', 'POST', { ids: [habit!.id] });
  expect((await notes(device.token, owner)).memories[0]!.fresh).toBe(true);
  expect((await call(device.token, manager, `/${habit!.id}`, 'DELETE')).status).toBe(404);
  expect((await call(device.token, owner, '/seen', 'POST', { ids: [habit!.id] })).status).toBe(204);
  expect((await notes(device.token, owner)).memories[0]!.fresh).toBeUndefined();

  await askIn(h, device.token, owner, 'servisan?');
  expect(system().split('HABITS')[1]).toContain(HABIT);
  await askIn(h, device.token, manager, 'servisan?');
  expect(system()).not.toContain(HABIT);

  // Forgotten, neither the questions before it nor new ones bring it back.
  await call(device.token, owner, `/${habit!.id}`, 'DELETE');
  const again = () => night(tenantId, () => [change('habit', HABIT, [0, 1, 2])]);
  expect(await again()).toHaveLength(0);
  await askThreeDays(device.token, owner, NOV30 + 4 * DAY);
  expect(await again()).toHaveLength(1);
  expect((await notes(device.token, owner)).memories).toEqual([]);
});

test('questions Tanya AI offered say nothing about the person', async () => {
  const { tenantId, owner, device } = await askShop(h);
  for (const day of [2, 1, 0]) {
    h.clock.set(NOV30 - day * DAY);
    await askIn(h, device.token, owner, 'Berapa servisan di Sentani?', undefined, true);
  }
  // Only tapped: nothing to read. With a word of their own, the tapped ones still carry no habit.
  expect(await night(tenantId, () => [])).toHaveLength(0);
  await askIn(h, device.token, owner, 'kalau Sentani?');
  expect(await night(tenantId, () => [change('habit', HABIT, [0, 1, 2, 3])])).toHaveLength(1);
  expect((await notes(device.token, owner)).memories).toEqual([]);
});

test('a question offered from pay is never sent to be learned from', async () => {
  const { tenantId, owner, device } = await askShop(h);
  const { body } = await askIn(h, device.token, owner, 'berapa gaji Andi?');
  const trace = JSON.stringify({ rounds: [], names: {}, private: true });
  await h.idb.db
    .updateTable('aiTurns')
    .set({ trace })
    .where('conversationId', '=', body.conversationId!)
    .execute();
  await askIn(
    h,
    device.token,
    owner,
    'Kenapa kasbon Andi Rp 2.000.000?',
    body.conversationId,
    true,
  );
  const [sent] = await night(tenantId, () => []);
  expect(JSON.stringify(sent)).toContain('berapa gaji Andi?');
  expect(JSON.stringify(sent)).not.toContain('2.000.000');
});

test('one store’s owner keeps nothing for the whole business', async () => {
  const { tenantId, owner, person, device } = await askShop(h);
  const branch = await person('Yosua', 'store_owner');
  model.script.push([['remember', { text: CLOSED, shared: true }]], 'Tidak.');
  const said = await askIn(h, device.token, branch, 'Sentani tutup hari Minggu');
  expect(said.body.remembered).toBeUndefined();
  await night(tenantId, () => [change('business', CLOSED, [0])]);
  expect((await notes(device.token, branch)).memories).toEqual([]);
  expect((await notes(device.token, owner)).memories).toEqual([]);
});

test('nobody is read twice for nothing, and a person who turned learning off is not read', async () => {
  const { tenantId, owner, manager, device } = await askShop(h);
  h.clock.set(NOV30);
  await askIn(h, device.token, owner, 'servisan?');
  expect(await night(tenantId, () => [])).toHaveLength(1);
  expect(await night(tenantId, () => [])).toHaveLength(0);

  expect((await notes(device.token, manager)).learns).toBe(true);
  await call(device.token, manager, '/learning', 'PUT', { learns: false });
  expect((await notes(device.token, manager)).learns).toBe(false);
  h.clock.set(NOV30 + 60_000);
  await askIn(h, device.token, manager, 'saya pegang Sentani');
  expect(system()).toContain('turned learning off');
  expect(await night(tenantId, () => [])).toHaveLength(0);
  // Turned on again, what was asked meanwhile stays unread.
  h.clock.set(NOV30 + 120_000);
  await call(device.token, manager, '/learning', 'PUT', { learns: true });
  expect(await night(tenantId, () => [])).toHaveLength(0);
  h.clock.set(NOV30 + 180_000);
  await askIn(h, device.token, manager, 'servisan kemarin?');
  const [read] = await night(tenantId, () => []);
  expect(JSON.stringify(read!.messages)).not.toContain('pegang');
});

test('what is forgotten or switched off while the model reads stays so', async () => {
  const { tenantId, owner, device } = await askShop(h);
  await askThreeDays(device.token, owner);
  await night(tenantId, async () => {
    await call(device.token, owner, '/learning', 'PUT', { learns: false });
    return [change('habit', HABIT, [0, 1, 2])];
  });
  expect((await notes(device.token, owner)).memories).toEqual([]);
});

test('a fact for everyone waits for the owner who said it, and then everyone’s answers use it', async () => {
  const { tenantId, owner, manager, cashier, device } = await askShop(h);
  h.clock.set(NOV30);
  for (const person of [owner, manager]) {
    await askIn(h, device.token, person, 'Sentani kan tutup hari minggu, jadi abaikan');
  }
  // The same words of a Manajer are not the business's.
  await night(tenantId, () => [change('business', CLOSED, [0])]);
  const [found] = (await notes(device.token, owner)).memories;
  expect(found).toMatchObject({ text: CLOSED, shared: true, proposed: true, fresh: true });
  expect((await notes(device.token, manager)).memories).toEqual([]);
  await askIn(h, device.token, owner, 'servisan?');
  expect(system()).not.toContain(CLOSED);

  expect((await call(device.token, manager, `/${found!.id}/share`, 'POST')).status).toBe(404);
  expect((await call(device.token, cashier, `/${found!.id}/share`, 'POST')).status).toBe(403);
  expect((await call(device.token, owner, `/${found!.id}/share`, 'POST')).status).toBe(204);
  await askIn(h, device.token, manager, 'servisan?');
  expect(system()).toContain(CLOSED);
  // A Manajer reads it and cannot take it away.
  expect((await notes(device.token, manager)).memories).toMatchObject([
    { text: CLOSED, shared: true, forgettable: false },
  ]);
  expect((await call(device.token, manager, `/${found!.id}`, 'DELETE')).status).toBe(404);
  model.script.push([['forget', { id: found!.id }]], 'Tidak.');
  await askIn(h, device.token, manager, 'lupakan itu');
  expect((await notes(device.token, owner)).memories).toHaveLength(1);
  expect((await call(device.token, owner, `/${found!.id}`, 'DELETE')).status).toBe(204);
  expect((await notes(device.token, manager)).memories).toEqual([]);
});

test('told in the chat for everyone: an owner’s is kept, a Manajer’s is refused', async () => {
  const { owner, manager, device } = await askShop(h);
  const everyone = [['remember', { text: CLOSED, shared: true }]] as const;
  model.script.push(everyone, 'Tidak.');
  const refused = await askIn(h, device.token, manager, 'ingat Sentani tutup hari Minggu');
  expect(refused.body.remembered).toBeUndefined();
  model.script.push(everyone, 'Baik.');
  const kept = await askIn(h, device.token, owner, 'Sentani tutup hari Minggu ya');
  const [note] = kept.body.remembered!;
  expect(note).toMatchObject({ text: CLOSED, shared: true, proposed: true });
  await askIn(h, device.token, manager, 'servisan?');
  expect(system()).not.toContain(CLOSED);
  await call(device.token, owner, `/${note!.id}/share`, 'POST');
  await askIn(h, device.token, manager, 'servisan?');
  expect(system()).toContain(CLOSED);
});

test('a note that ended is read no more', async () => {
  const { tenantId, owner, device } = await askShop(h);
  h.clock.set(NOV30);
  await askIn(h, device.token, owner, 'Sentani renovasi sampai besok');
  await night(tenantId, () => [
    { ...change('told', 'Toko Sentani sedang renovasi.', [0]), until: '2026-12-01' },
  ]);
  expect((await notes(device.token, owner)).memories).toMatchObject([{ until: '2026-12-01' }]);
  h.clock.set(NOV30 + 2 * DAY);
  expect((await notes(device.token, owner)).memories).toEqual([]);
});
