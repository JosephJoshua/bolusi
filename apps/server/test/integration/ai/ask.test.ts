// Tanya AI's answers over HTTP (docs/ai.md, "Answering a question"): the model looks things up with
// tools run as the person asking, never past what they may read, and the conversation is theirs.
import { AskEvent } from '@bolusi/schemas';
import { afterEach, beforeEach, expect, test } from 'vitest';

import { uuidv7 } from '../../../src/uuidv7.js';
import { grantRole } from '../oplog/helpers.js';
import {
  asPerson,
  makeIdentityHarness,
  seedDevice,
  seedUser,
  type IdentityHarness,
} from '../../helpers/identity-app.js';
import {
  askIn,
  askShop,
  conversations,
  NOV30,
  scriptedAi,
  seedServisan,
  toolResults,
  type Conversation,
  type ScriptedAi,
} from './asking.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

let h: IdentityHarness;
let model: ScriptedAi;
beforeEach(async () => {
  model = scriptedAi();
  h = await makeIdentityHarness({ deps: () => ({ ai: model.ai }) });
  h.clock.set(NOV30);
});
afterEach(async () => {
  await h.close();
});

const today = { from: '2026-11-30', to: '2026-11-30' };
const received = (by: string, more: object = {}) =>
  ['count', { measure: 'repair.received', ...today, by, ...more }] as const;

async function money(
  tenantId: string,
  storeId: string,
  by: string,
  entry: {
    id?: string;
    kind: string;
    amount: number;
    reason?: string;
    category?: string;
    drawer?: string;
  },
) {
  await h.idb.db
    .insertInto('moneyEntries')
    .values({
      id: entry.id ?? uuidv7(),
      tenantId,
      storeId,
      kind: entry.kind,
      ...(entry.kind === 'cash_moved' ? { subKind: 'expense' } : {}),
      reason: entry.reason ?? null,
      category: entry.category ?? null,
      drawer: entry.drawer ?? null,
      amount: String(entry.amount),
      createdAt: String(NOV30),
      createdBy: by,
    })
    .execute();
}

test('the model looks up as the person: their stores only, and what does not fit is told to it', async () => {
  const { tenantId, owner, storeA, storeB, device, manager } = await askShop(h);
  await seedServisan(h, { tenantId, storeId: storeA, by: owner, number: 'A1-0001', customer: 'X' });
  await seedServisan(h, { tenantId, storeId: storeB, by: owner, number: 'B1-0001', customer: 'Y' });
  model.script.push([
    received('store'),
    received('total', { storeIds: [storeB] }),
    received('category'),
    received('total', { filter: { part: 'LCD' } }),
    ['no_such_tool', {}],
    ['count', { measure: 'repair.received', from: 'kemarin', to: '2026-11-30', by: 'total' }],
  ]);
  const res = await askIn(h, device.token, manager, 'Berapa servisan masuk hari ini?');
  expect(res.status).toBe(200);
  expect(res.body).toMatchObject({
    answer: 'Jawaban.',
    followUps: ['Bagaimana dengan bulan lalu?'],
    today: '2026-11-30',
    sources: [
      { ref: 'S1', kind: 'figure', figure: { total: 1, stores: [{ name: 'Sorong Kota' }] } },
    ],
  });
  expect(res.body.sources).toHaveLength(1);
  // The Manajer's store is all the model is told of.
  expect(model.calls[0]!.system).toContain('Sorong Kota');
  // The store's name is there only as one goods can be sent to, as Kirim barang names it.
  expect(JSON.stringify(model.calls.map((call) => call.messages))).not.toContain('Sentani');
  expect(model.calls[0]!.system.replace(/STORES GOODS CAN GO TO[^]*?\n\n/, '')).not.toContain(
    'Sentani',
  );
  const [counted, ...refused] = toolResults(model.calls[1]!);
  expect(counted).toMatchObject({ ref: 'S1', total: 1 });
  expect(refused).toHaveLength(5);
  for (const one of refused) expect(one).toStrictEqual({ error: expect.any(String) });
  expect(refused[0]).toMatchObject({ error: expect.stringContaining('not allowed') });
});

test('nothing the Manajer may not read reaches the model, by any tool', async () => {
  const { tenantId, owner, storeA, storeB, device, manager } = await askShop(h);
  await seedServisan(h, {
    tenantId,
    storeId: storeB,
    by: owner,
    number: 'B1-0077',
    customer: 'Orang Sentani',
  });
  await money(tenantId, storeB, owner, {
    kind: 'cash_moved',
    amount: 777_000,
    reason: 'rahasia sentani',
    category: 'meals',
  });
  // Paid from a bank account: only whoever may record account money reads it.
  await money(tenantId, storeA, owner, {
    kind: 'cash_moved',
    amount: 888_000,
    reason: 'rahasia bank',
    category: 'meals',
    drawer: 'transfer',
  });
  const supplierId = uuidv7();
  const stamp = { createdAt: String(NOV30), createdBy: owner };
  await h.idb.db
    .insertInto('purchasingSuppliers')
    .values({
      id: supplierId,
      tenantId,
      name: 'Supplier Rahasia',
      archived: 0,
      ...stamp,
      updatedAt: String(NOV30),
      updatedBy: owner,
    })
    .execute();
  const billId = uuidv7();
  await h.idb.db
    .insertInto('purchasingBills')
    .values({
      id: billId,
      tenantId,
      storeId: storeA,
      billNumber: 'TG-9',
      supplierId,
      billedOn: String(NOV30),
      dueOn: null,
      charges: '0',
      status: 'open',
      ...stamp,
      updatedAt: String(NOV30),
      updatedBy: owner,
    })
    .execute();
  await h.idb.db
    .insertInto('purchasingBillLines')
    .values({
      billId,
      position: 0,
      tenantId,
      itemId: uuidv7(),
      itemName: 'LCD',
      qty: 1,
      unitPrice: '666000',
    })
    .execute();
  const month = { from: '2026-11-01', to: '2026-11-30' };
  const everything = [
    ['find_repairs', { words: 'Sentani' }],
    ['find_repairs', { words: 'B1-0077' }],
    ['find_repairs', { storeIds: [storeB] }],
    ['find_cash_moves', { direction: 'out', ...month }],
    ['find_bills', {}],
    ['count', { measure: 'money.profit', ...month, by: 'store' }],
    ['report', { report: 'profit', ...month }],
    ['report', { report: 'stores', ...month, storeId: storeB }],
  ] as const;
  model.script.push([...everything]);
  const res = await askIn(h, device.token, manager, 'Tunjukkan semuanya');
  expect(res.status).toBe(200);
  const read = JSON.stringify([toolResults(model.calls[1]!), res.body]);
  for (const secret of [
    'Orang Sentani',
    '777000',
    '888000',
    '666000',
    'rahasia',
    'Rahasia',
    'TG-9',
  ]) {
    expect(read).not.toContain(secret);
  }
  expect(toolResults(model.calls[1]!)[4]).toStrictEqual({
    error: 'Bolusi records this, but this person is not allowed to read it.',
  });

  // The owner, asked the same, is told all of it.
  model.calls.length = 0;
  model.script.push([...everything]);
  const theirs = await askIn(h, device.token, owner, 'Tunjukkan semuanya');
  const seen = JSON.stringify(theirs.body);
  for (const known of ['Orang Sentani', '777000', '888000', '666000', 'Supplier Rahasia']) {
    expect(seen).toContain(known);
  }
  // Another business's people and figures are never there to find.
  const other = await askShop(h);
  model.calls.length = 0;
  model.script.push([...everything.filter(([, args]) => !('storeIds' in args))]);
  await askIn(h, other.device.token, other.owner, 'Tunjukkan semuanya');
  const elsewhere = JSON.stringify(toolResults(model.calls[1]!));
  for (const secret of ['777000', '888000', '666000', 'Rahasia', 'B1-0077']) {
    expect(elsewhere).not.toContain(secret);
  }
});

test('customers reach the model as marks, never by name or number, and people read the name', async () => {
  const { tenantId, owner, storeA, device } = await askShop(h);
  await seedServisan(h, {
    tenantId,
    storeId: storeA,
    by: owner,
    number: 'A1-0001',
    customer: 'Yakobus Mandowen',
    phone: '0812 3456 7890',
  });
  model.script.push(
    [['find_repairs', { words: 'yakobus' }]],
    '[[P1]] punya A1-0001.\n---\nKapan [[P1]] datang?',
  );
  const first = await askIn(h, device.token, owner, 'servisan pak yakobus?');
  expect(first.body.answer).toBe('Yakobus Mandowen punya A1-0001.');
  expect(first.body.followUps).toStrictEqual(['Kapan Yakobus Mandowen datang?']);
  expect(first.body.sources).toMatchObject([
    { ref: 'S1', kind: 'repairs', found: 1, rows: [{ customerName: 'Yakobus Mandowen' }] },
  ]);
  const { conversationId } = first.body;
  await askIn(h, device.token, owner, 'sudah selesai?', conversationId!);
  // A customer among the choices, tapped: a mark to the model, a name to the look-up. Asking a
  // second time is refused.
  model.script.push(
    [['ask_back', { question: 'Yang mana?', choices: [{ label: '[[P1]]' }, { label: 'Lain' }] }]],
    [['ask_back', { question: 'Lagi?', choices: [{ label: 'Ya' }, { label: 'Tidak' }] }]],
    [['find_repairs', { words: '[[P1]]' }]],
    'Ada.',
  );
  const back = await askIn(h, device.token, owner, 'yang tadi?', conversationId!);
  expect(back.body.choices).toStrictEqual([{ label: 'Yakobus Mandowen' }, { label: 'Lain' }]);
  const tapped = await askIn(h, device.token, owner, 'Yakobus Mandowen', conversationId!);
  expect(tapped.body.sources).toMatchObject([{ kind: 'repairs', found: 1 }]);
  await askIn(h, device.token, owner, 'terima kasih', conversationId!);
  const sent = JSON.stringify(model.calls);
  expect(sent).toContain('[[P1]]');
  expect(sent).not.toContain('Mandowen');
  expect(sent).not.toContain('3456');
});

test('a question back with a figure nobody looked up, or with choices that read the same, is not asked', async () => {
  const { device, owner } = await askShop(h);
  const back = (...labels: string[]): [string, unknown][] => [
    ['ask_back', { question: 'Yang mana?', choices: labels.map((label) => ({ label })) }],
  ];
  model.script.push(back('LCD Rp 450.000', 'LCD biasa'), back('[[P8]]', '[[P9]]'), 'Belum ada.');
  const res = await askIn(h, device.token, owner, 'pesan lcd');
  expect(res.body).toMatchObject({ answer: 'Belum ada.' });
  expect(res.body.choices ?? []).toStrictEqual([]);
  await askIn(h, device.token, owner, 'servisan masuk?', res.body.conversationId!);
  // Nothing was asked back, so the next question is not taken as an answer.
  expect(JSON.stringify(model.calls.at(-1)!.messages)).not.toContain('answers your question back');
});

test('a figure no look-up gave is sent back once; the total shown is one the server counted', async () => {
  const { device, owner } = await askShop(h);
  model.script.push([received('total')], 'Uang masuk Rp 9.999.000.', 'Belum ada servisan masuk.');
  const res = await askIn(h, device.token, owner, 'Berapa servisan masuk hari ini?');
  expect(res.body.answer).toBe('Belum ada servisan masuk.');
});

test('the looking ends: after its rounds the model must answer with what it has', async () => {
  const { device, owner } = await askShop(h);
  for (let i = 0; i < 6; i += 1) model.script.push([received('total')]);
  const res = await askIn(h, device.token, owner, 'Cek terus');
  expect(res.status).toBe(200);
  expect(res.body.answer).toBe('Jawaban.');
  expect(model.calls).toHaveLength(7);
  expect(model.calls.map((call) => call.tools?.closed ?? false)).toStrictEqual([
    ...Array.from({ length: 6 }, () => false),
    true,
  ]);
});

test('a question asked for a stream tells each step, the answer as it is written, then all of it', async () => {
  const { tenantId, owner, storeA, device, manager } = await askShop(h);
  await seedServisan(h, { tenantId, storeId: storeA, by: owner, number: 'A1-0001', customer: 'X' });
  model.script.push([received('total'), ['find_repairs', { words: 'A1-0001' }]]);
  const res = await h.app.request('http://srv.test/v1/ai/ask', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      Authorization: `Bearer ${device.token}`,
      ...(await asPerson(h, device.token, manager)),
    },
    body: JSON.stringify({ question: 'Berapa servisan masuk hari ini?' }),
  });
  expect(res.status).toBe(200);
  expect(res.headers.get('Content-Type')).toContain('text/event-stream');
  const events = (await res.text())
    .split('\n')
    .filter((line) => line.startsWith('data:'))
    .map((line) => AskEvent.parse(JSON.parse(line.slice(5))));
  expect(events.filter((event) => event.type === 'step')).toStrictEqual([
    { type: 'step', step: { kind: 'thinking' } },
    {
      type: 'step',
      step: {
        kind: 'looking',
        at: [
          { kind: 'figure', measure: 'repair.received' },
          { kind: 'repairs', words: 'A1-0001' },
        ],
      },
    },
    { type: 'step', step: { kind: 'thinking' } },
  ]);
  // Only the answer is shown as it comes: never the dashes, nor the follow-ups after them.
  const written = events.flatMap((event) => (event.type === 'text' ? [event.text] : []));
  expect(written.at(-1)).toBe('Jawaban.');
  for (const text of written) expect('Jawaban.'.startsWith(text)).toBe(true);
  const done = events.at(-1);
  expect(done?.type === 'done' ? done.res : null).toMatchObject({
    answer: 'Jawaban.',
    followUps: ['Bagaimana dengan bulan lalu?'],
    sources: [{ figure: { total: 1 } }, { found: 1 }],
  });
});

test('the counter may not ask', async () => {
  const { device, cashier } = await askShop(h);
  expect((await askIn(h, device.token, cashier, 'Berapa omzet?')).status).toBe(403);
  expect(model.calls).toHaveLength(0);
});

test('a follow-up reads its conversation, which only its person can open, rate or delete', async () => {
  const { owner, device, manager } = await askShop(h);
  model.script.push([received('total')]);
  const first = await askIn(h, device.token, manager, 'Berapa servisan masuk hari ini?');
  const conversationId = first.body.conversationId as string;

  // The follow-up reads the first question, what was looked up for it and its answer.
  model.calls.length = 0;
  const second = await askIn(h, device.token, manager, 'Per toko?', conversationId);
  expect(second.body.conversationId).toBe(conversationId);
  const history = JSON.stringify(model.calls[0]!.messages);
  expect(history).toContain('Berapa servisan masuk hari ini?');
  expect(history).toContain('"by":"total"');
  expect(history).toContain('Jawaban.');
  // What the last answer looked up is said again beside the new question.
  const asked = JSON.stringify(model.calls[0]!.messages.at(-1));
  expect(asked).toContain('Per toko?');
  expect(asked).toContain('repair.received');

  // A question that reads two ways is asked back, its choices to tap; a reason with a figure nobody
  // looked up is left out.
  const CHOICES = [
    { label: 'Bulan ini', why: 'paling sering' },
    { label: 'Bulan lalu', why: 'Rp 9.000.000' },
  ];
  model.calls.length = 0;
  model.script.push([['ask_back', { question: 'Bulan ini atau bulan lalu?', choices: CHOICES }]]);
  const back = await askIn(h, device.token, manager, 'Berapa biayanya?', conversationId);
  expect(back.body).toMatchObject({
    answer: 'Bulan ini atau bulan lalu?',
    sources: [],
    followUps: [],
    choices: [{ label: 'Bulan ini', why: 'paling sering' }, { label: 'Bulan lalu' }],
  });
  expect(model.calls).toHaveLength(1);

  expect((await conversations(h, device.token, manager)).body).toMatchObject({
    conversations: [{ id: conversationId, title: 'Berapa servisan masuk hari ini?' }],
  });
  const opened = await conversations(h, device.token, manager, `/${conversationId}`);
  const { turns } = opened.body as Conversation;
  expect(turns.map((turn) => turn.question)).toStrictEqual([
    'Berapa servisan masuk hari ini?',
    'Per toko?',
    'Berapa biayanya?',
  ]);
  expect(turns[0]!.sources).toStrictEqual(first.body.sources);
  expect(turns[2]).toMatchObject({ choices: back.body.choices });

  const rated = `/${conversationId}/turns/${first.body.turnId!}/feedback`;
  const rate = (userId: string) =>
    conversations(h, device.token, userId, rated, 'PUT', { helpful: false });
  expect((await rate(manager)).status).toBe(204);

  // The owner, on the same device, finds none of it.
  expect((await conversations(h, device.token, owner, `/${conversationId}`)).status).toBe(404);
  expect((await askIn(h, device.token, owner, 'Per toko?', conversationId)).status).toBe(404);
  expect((await rate(owner)).status).toBe(404);
  const remove = (userId: string) =>
    conversations(h, device.token, userId, `/${conversationId}`, 'DELETE');
  expect((await remove(owner)).status).toBe(404);
  expect((await conversations(h, device.token, owner)).body).toStrictEqual({
    conversations: [],
    more: false,
  });
  expect((await remove(manager)).status).toBe(204);
  expect((await conversations(h, device.token, manager)).body).toStrictEqual({
    conversations: [],
    more: false,
  });
});

test('an answer from what the person may no longer read is not shown again, nor sent to the model', async () => {
  const { storeB, device, manager } = await askShop(h);
  model.script.push([received('total')], 'Ada nol servisan rahasia.');
  const asked = await askIn(h, device.token, manager, 'Berapa servisan masuk hari ini?');
  const conversationId = asked.body.conversationId!;
  // Read in a store the manager is no longer in.
  const kept = await h.idb.db
    .selectFrom('aiTurns')
    .select('reads')
    .where('conversationId', '=', conversationId)
    .executeTakeFirstOrThrow();
  const reads = kept.reads as { permission: string; storeIds: string[] }[];
  expect(reads).toHaveLength(1);
  await h.idb.db
    .updateTable('aiTurns')
    .set({ reads: JSON.stringify([{ ...reads[0]!, storeIds: [storeB] }]) })
    .where('conversationId', '=', conversationId)
    .execute();
  const opened = await conversations(h, device.token, manager, `/${conversationId}`);
  expect((opened.body as Conversation).turns).toMatchObject([
    { question: 'Berapa servisan masuk hari ini?', answer: null, sources: [], hidden: true },
  ]);
  model.calls.length = 0;
  expect((await askIn(h, device.token, manager, 'Per toko?', conversationId)).status).toBe(200);
  const history = JSON.stringify(model.calls[0]!.messages);
  expect(history).toContain('Berapa servisan masuk hari ini?');
  expect(history).not.toContain('rahasia');
  expect(history).not.toContain('toolResult');
});

test('servisan, sales and customers who owe are found by what people call them', async () => {
  const { tenantId, owner, storeA, device } = await askShop(h);
  await seedServisan(h, {
    tenantId,
    storeId: storeA,
    by: owner,
    number: 'A1-0001',
    customer: 'Maria Kambu',
    createdAt: NOV30 - 9 * DAY,
  });
  const home = await seedServisan(h, {
    tenantId,
    storeId: storeA,
    by: owner,
    number: 'A1-0003',
    customer: 'Maria Kambu',
  });
  await h.idb.db
    .updateTable('repairTickets')
    .set({ location: 'returned' })
    .where('id', '=', home.ticketId)
    .execute();
  const petrus = await seedServisan(h, {
    tenantId,
    storeId: storeA,
    by: owner,
    number: 'A1-0002',
    customer: 'Petrus',
    brand: 'Xiaomi',
  });
  // Maria's other phone went home at 450.000 with 100.000 paid; two phones offline spent Petrus's
  // Titipan 30.000 past what was in it.
  for (const [documentKind, documentId, side, amount] of [
    ['repair.ticket', home.ticketId, 'debit', 450_000],
    ['repair.ticket', home.ticketId, 'credit', 100_000],
    ['customer_deposit', petrus.customerId, 'debit', 30_000],
  ] as const) {
    await h.idb.db
      .insertInto('moneyLines')
      .values({
        id: uuidv7(),
        tenantId,
        storeId: storeA,
        entryId: uuidv7(),
        account: 'receivable',
        documentKind,
        documentId,
        debit: side === 'debit' ? String(amount) : '0',
        credit: side === 'credit' ? String(amount) : '0',
        at: String(NOV30),
      })
      .execute();
  }
  model.script.push([
    ['find_repairs', { state: 'late' }],
    ['find_repairs', { words: 'xiaomi petrus' }],
    ['who_owes', {}],
    ['find_repairs', { words: 'tidak ada orangnya' }],
    ['find_sales', {}],
    ['calculate', { sums: ['round((450000 - 100000) / 450000 * 100, 1)', '1 / 0'] }],
  ]);
  const res = await askIn(h, device.token, owner, 'cek');
  const results = toolResults(model.calls[1]!);
  expect(results).toMatchObject([
    { found: 1, rows: [{ number: 'A1-0001', customer: '[[P1]]', late: true, daysInShop: 9 }] },
    { found: 1, rows: [{ number: 'A1-0002' }] },
    {
      found: 2,
      totalRp: 380_000,
      rows: [
        { customer: '[[P1]]', owed: 350_000, records: [{ number: 'A1-0003' }] },
        { customer: '[[P2]]', owed: 30_000, records: [{ kind: 'deposit', number: '' }] },
      ],
    },
    { found: 0, rows: [] },
    { found: 0, totalRp: 0 },
    [{ is: 77.8 }, { error: 'divided by zero' }],
  ]);
  expect(res.body.sources.map((source) => source.kind)).toStrictEqual([
    'repairs',
    'repairs',
    'owing',
    'repairs',
    'sales',
  ]);
});

test('a store cost asked for is drafted as the Kas form to check, for whoever may take cash out', async () => {
  const { device, manager, storeA } = await askShop(h);
  model.script.push([
    [
      'draft_cost',
      { amountRp: 350_000, reason: ' token listrik ', categoryId: 'utilities', corrects: false },
    ],
  ]);
  const asked = await askIn(h, device.token, manager, 'Catat biaya token listrik 350 ribu');
  expect(asked.body.drafts).toStrictEqual([
    {
      kind: 'money.cost',
      amountRp: 350_000,
      reason: 'token listrik',
      categoryId: 'utilities',
      categoryName: expect.any(String),
      store: { id: storeA, name: expect.any(String) },
    },
  ]);
  expect(asked.body.sources).toStrictEqual([]);
  // One call: the form is filled, nothing is looked up or worded.
  expect(model.calls).toHaveLength(1);
  expect(model.calls[0]!.system).toContain('utilities');
  // A category the business does not have, and an amount past the cap, are left to the person.
  model.script.push([
    [
      'draft_cost',
      { amountRp: 5_000_000_000, reason: 'sewa', categoryId: 'made-up', corrects: false },
    ],
  ]);
  const odd = await askIn(h, device.token, manager, 'Catat sewa', asked.body.conversationId);
  expect(odd.body.drafts).toStrictEqual([
    {
      kind: 'money.cost',
      amountRp: null,
      reason: 'sewa',
      categoryId: null,
      categoryName: null,
      store: { id: storeA, name: expect.any(String) },
    },
  ]);
  // The follow-up read the earlier draft.
  expect(JSON.stringify(model.calls.at(-1)!.messages)).toContain('filledIn');
  // Opened again, the draft is there to open again.
  const opened = await conversations(h, device.token, manager, `/${asked.body.conversationId!}`);
  expect((opened.body as Conversation).turns[0]!.drafts).toStrictEqual(asked.body.drafts);
});

test('a corrected draft names every one it stands in for, and is not saved from another store', async () => {
  const { tenantId, device, owner, storeB } = await askShop(h);
  const cost = (amountRp: number | undefined, corrects: boolean) =>
    model.script.push([
      ['draft_cost', { amountRp, reason: 'token listrik', categoryId: 'utilities', corrects }],
    ]);
  const drafted = async (question: string, conversationId?: string) => {
    const { body } = await askIn(h, device.token, owner, question, conversationId);
    return { ...body, draft: body.drafts![0]! };
  };
  // Nothing filled in here yet: there is nothing it could correct.
  cost(350_000, true);
  const first = await drafted('Catat token listrik 350 ribu');
  expect(first.draft).not.toHaveProperty('replaces');
  cost(400_000, true);
  const second = await drafted('jadi 400 ribu', first.conversationId!);
  expect(second.draft).toMatchObject({ amountRp: 400_000, replaces: [first.turnId] });
  cost(450_000, true);
  const third = await drafted('eh 450 ribu', first.conversationId!);
  expect(third.draft).toMatchObject({ replaces: [second.turnId, first.turnId] });
  // No amount said again: it stays. One that cannot be used is left for the person.
  cost(undefined, true);
  const kept = await drafted('kategorinya listrik saja', first.conversationId!);
  expect(kept.draft).toMatchObject({ amountRp: 450_000, replaces: { length: 3 } });
  cost(-5, true);
  const unusable = await drafted('jadi minus 5', first.conversationId!);
  expect(unusable.draft).toMatchObject({ amountRp: null });
  cost(450_000, true);
  const again = await drafted('450 ribu', first.conversationId!);
  cost(10_000, false);
  const other = await drafted('catat juga parkir 10 ribu', first.conversationId!);
  expect(other.draft).not.toHaveProperty('replaces');
  // Two costs are open now: neither's amount is guessed.
  cost(undefined, true);
  const either = await drafted('yang listrik, kategorinya lain', first.conversationId!);
  expect(either.draft).toMatchObject({ amountRp: null });

  const readOn = async (token: string) => {
    const { body } = await conversations(h, token, owner, `/${first.conversationId!}`);
    return (body as Conversation).turns.map((turn) => turn.drafts![0]!);
  };
  expect(await readOn(device.token)).toStrictEqual(
    [first, second, third, kept, unusable, again, other, either].map((one) => one.draft),
  );
  const away = await seedDevice(h, { tenantId, storeId: storeB });
  expect(await readOn(away.token)).toMatchObject(Array(8).fill({ elsewhere: true }));
});

test('a change leaves one card to save, and another cost leaves both', async () => {
  const { device, owner } = await askShop(h);
  const cost = (reason: string, corrects: boolean, amountRp?: number): [string, unknown][] => [
    ['draft_cost', { amountRp, reason, corrects }],
  ];
  const drafted = async (
    question: string,
    script: readonly [string, unknown][][],
    conversationId?: string,
  ) => {
    model.calls.length = 0;
    model.script.push(...script);
    const { body } = await askIn(h, device.token, owner, question, conversationId);
    // Every reply of the script was asked for, and no more.
    expect(model.calls).toHaveLength(script.length);
    return { ...body, draft: body.drafts![0]! };
  };
  const lunch = await drafted('catat makan siang 80 ribu', [cost('makan siang', false, 80_000)]);
  const at = lunch.conversationId!;
  // Only a change: it is one, whatever the model says.
  const changed = await drafted('jadi 90 ribu', [cost('makan siang', false, 90_000)], at);
  expect(changed.draft).toMatchObject({ replaces: [lunch.turnId] });
  // Said both ways: the model reads it again.
  const again = await drafted(
    'eh salah, catat 95 ribu',
    [cost('makan siang', false, 95_000), cost('makan siang', true, 95_000)],
    at,
  );
  expect(again.draft).toMatchObject({ replaces: [changed.turnId, lunch.turnId] });
  // "ganti" may also be what the money was for.
  const oil = await drafted(
    'ganti oli 50 ribu',
    [cost('ganti oli', false, 50_000), cost('ganti oli', false, 50_000)],
    at,
  );
  expect(oil.draft).not.toHaveProperty('replaces');
  const parking = await drafted(
    'catat juga beli karcis parkir 10 ribu',
    [cost('beli karcis parkir', true, 10_000), cost('beli karcis parkir', false, 10_000)],
    at,
  );
  expect(parking.draft).not.toHaveProperty('replaces');
  const water = await drafted('catat beli galon 20 ribu', [cost('beli galon', false, 20_000)], at);
  expect(water.draft).not.toHaveProperty('replaces');
  // Of several open, the one about the same thing is changed; none alike, the newest.
  const older = await drafted('yang makan siang 99 ribu', [cost('makan siang', true, 99_000)], at);
  expect(older.draft).toMatchObject({ replaces: [again.turnId, changed.turnId, lunch.turnId] });
  const newest = await drafted('itu beli bensin', [cost('beli bensin', true, 20_000)], at);
  expect(newest.draft).toMatchObject({
    replaces: [older.turnId, again.turnId, changed.turnId, lunch.turnId],
  });
});

test('work the person lets go of is closed for good, by words or from its card', async () => {
  const { device, owner, manager } = await askShop(h);
  const cost = (reason: string) =>
    model.script.push([['draft_cost', { amountRp: 50_000, reason, corrects: false }]]);
  const ask = async (question: string, conversationId?: string) =>
    (await askIn(h, device.token, owner, question, conversationId)).body;
  const turnsOf = async (id: string) =>
    ((await conversations(h, device.token, owner, `/${id}`)).body as Conversation).turns;

  // Said alone right after the card, it needs no model.
  cost('bensin');
  const first = await ask('Catat bensin 50 ribu');
  const id = first.conversationId!;
  const calls = model.calls.length;
  const dropped = await ask('batal aja', id);
  expect(dropped).toMatchObject({ dropped: [first.turnId] });
  expect(dropped.drafts).toBeUndefined();
  expect(model.calls).toHaveLength(calls);
  expect((await turnsOf(id))[0]).toMatchObject({
    drafts: first.drafts,
    dropped: [first.turnId],
  });

  // A change named after that corrects nothing: the one let go of is not open any more.
  cost('bensin');
  const second = await ask('catat bensin 50 ribu lagi', id);
  expect(second.drafts![0]).not.toHaveProperty('replaces');

  // In other words the model closes it, and with nothing open it is told so.
  model.script.push([['drop_draft', {}]]);
  expect(await ask('nggak usah dicatat deh yang bensin itu', id)).toMatchObject({
    dropped: [second.turnId],
  });
  model.script.push([['drop_draft', {}]]);
  expect((await ask('yang tadi juga jangan', id)).dropped).toBeUndefined();

  // From the card, by its person only.
  cost('lakban');
  const third = await ask('catat lakban 50 ribu', id);
  const close = (userId: string) =>
    conversations(h, device.token, userId, `/${id}/turns/${third.turnId!}/draft`, 'DELETE');
  expect((await close(manager)).status).toBe(404);
  expect((await close(owner)).status).toBe(204);
  expect((await turnsOf(id)).at(-1)).toMatchObject({ dropped: [third.turnId] });
});

test('a cost saved before it is let go of is said to be saved, and a change still names it', async () => {
  const { tenantId, device, owner, storeA } = await askShop(h);
  const cost = (amountRp: number, corrects = false) =>
    model.script.push([['draft_cost', { amountRp, reason: 'bensin', corrects }]]);
  const ask = async (question: string, conversationId?: string) =>
    (await askIn(h, device.token, owner, question, conversationId)).body;
  cost(50_000);
  const saved = await ask('catat bensin 50rb');
  const id = saved.conversationId!;
  await money(tenantId, storeA, owner, { id: saved.turnId!, kind: 'cash_moved', amount: 50_000 });
  const kept = await ask('batal aja', id);
  expect(kept.dropped).toBeUndefined();
  expect(kept.answer).toMatch(/sudah tersimpan.*buka Kas.*"Batalkan"/);
  model.script.push([['drop_draft', { all: true }]]);
  expect((await ask('bensinnya jangan dicatat', id)).dropped).toBeUndefined();
  // Changed, the change let go of, and changed again: the last still names the one in Kas.
  cost(75_000);
  const second = await ask('eh jadi 75rb', id);
  expect(second.drafts).toMatchObject([{ replaces: [saved.turnId] }]);
  expect(await ask('batal aja', id)).toMatchObject({ dropped: [second.turnId] });
  cost(80_000);
  const third = await ask('eh jadi 80rb', id);
  expect(third.drafts).toMatchObject([{ replaces: [second.turnId, saved.turnId] }]);

  // Saved on a device that has not synced, the server lets go of it: the change names it all the same.
  cost(20_000);
  const unsynced = await ask('catat bensin 20rb');
  const other = unsynced.conversationId!;
  expect(await ask('batal aja', other)).toMatchObject({ dropped: [unsynced.turnId] });
  cost(25_000);
  expect((await ask('eh jadi 25rb', other)).drafts).toMatchObject([
    { replaces: [unsynced.turnId] },
  ]);

  // Cancelled in Kas, there is nothing left to cancel.
  cost(10_000);
  const voided = await ask('catat bensin 10rb');
  await money(tenantId, storeA, owner, { id: voided.turnId!, kind: 'cash_moved', amount: 10_000 });
  await h.idb.db
    .updateTable('moneyEntries')
    .set({ voidedAt: String(NOV30), voidedBy: owner })
    .where('id', '=', voided.turnId!)
    .execute();
  expect(await ask('batal aja', voided.conversationId)).toMatchObject({ dropped: [voided.turnId] });
});

test('a follow-up that names another store is looked up for it, never told from before', async () => {
  const { device, owner } = await askShop(h);
  const count = { measure: 'repair.received', from: '2026-11-30', to: '2026-11-30', by: 'total' };
  model.script.push([['count', count]], 'Hari ini 7 servisan masuk.');
  const { body } = await askIn(h, device.token, owner, 'servisan masuk hari ini?');
  model.script.push('Di Sentani 7 servisan.', [['count', count]], 'Di Sentani belum ada.');
  const next = await askIn(h, device.token, owner, 'yg di sentani saja', body.conversationId);
  expect(next.body.answer).toBe('Di Sentani belum ada.');
});

test('a tool call written as words is asked for again, and never streamed or kept', async () => {
  const { device, owner } = await askShop(h);
  model.script.push('<｜DSML｜tool_calls><｜DSML｜invoke name="count">', 'Hari ini belum ada.');
  const { body } = await askIn(h, device.token, owner, 'servisan masuk hari ini?');
  expect(body.answer).toBe('Hari ini belum ada.');
});

test('a cost keeps the amount the person said', async () => {
  const { device, owner } = await askShop(h);
  const cost = (amountRp?: number, corrects = false): [string, unknown][] => [
    ['draft_cost', { amountRp, reason: 'parkir', corrects }],
  ];
  model.script.push(cost(), cost(10_000));
  const put = await askIn(h, device.token, owner, 'catat parkir 10rb');
  expect(put.body.drafts).toMatchObject([{ amountRp: 10_000 }]);
  // A change that names no amount keeps it; one that cannot be used is left for the person.
  model.script.push(cost(undefined, true));
  const kept = await askIn(h, device.token, owner, 'untuk motor', put.body.conversationId!);
  expect(kept.body.drafts).toMatchObject([{ amountRp: 10_000, replaces: [put.body.turnId] }]);
  model.script.push(cost(-5, true));
  const unusable = await askIn(h, device.token, owner, 'jadi minus 5', put.body.conversationId!);
  expect(unusable.body.drafts).toMatchObject([{ amountRp: null }]);
  // Put right beside the same empty one: the card with the amount is shown.
  model.script.push(cost(), [...cost(), ...cost(10_000)]);
  const both = await askIn(h, device.token, owner, 'catat parkir 10rb');
  expect(both.body.drafts).toMatchObject([{ amountRp: 10_000 }]);
  // Left out twice, or not said at all: the card asks for it.
  model.script.push(cost(), cost());
  const still = await askIn(h, device.token, owner, 'catat parkir 10rb');
  expect(still.body.drafts).toMatchObject([{ amountRp: null }]);
  model.script.push(cost());
  const unsaid = await askIn(h, device.token, owner, 'catat parkir 2 motor');
  expect(unsaid.body.drafts).toMatchObject([{ amountRp: null }]);
});

test('a supplier order asked for is drafted with the parts of the list, for whoever may order', async () => {
  const { tenantId, owner, storeA, device } = await askShop(h);
  const now = String(NOV30);
  const stamp = { createdAt: now, createdBy: owner, updatedAt: now, updatedBy: owner };
  const item = async (name: string, archived = 0) => {
    const id = uuidv7();
    await h.idb.db
      .insertInto('inventoryItems')
      .values({ id, tenantId, name, nameAuto: 0, archived, fieldValues: '{}', ...stamp })
      .execute();
    return id;
  };
  const lcd = await item('LCD Samsung A55');
  await item('LCD Samsung A55 Original');
  await item('Baterai iPhone 11');
  await item('Baterai iPhone 11 Pro');
  await item('Kabel lama', 1);
  const supplierId = uuidv7();
  await h.idb.db
    .insertInto('purchasingSuppliers')
    .values({ id: supplierId, tenantId, name: 'Sumber Jaya', archived: 0, ...stamp })
    .execute();
  const order = [
    'draft_order',
    {
      supplierId,
      lines: [
        // Its own name: that part, though a longer one holds the same words.
        { part: 'lcd samsung a55', qty: 5 },
        // Two parts hold these words equally: left for the person.
        { part: 'baterai iphone', qty: 2 },
        { part: 'Kabel lama', qty: 1 },
        { part: 'LCD Samsung A55', qty: 0 },
      ],
      corrects: false,
    },
  ] as const;
  model.script.push([order]);
  const asked = await askIn(h, device.token, owner, 'Pesan 5 LCD A55 ke Sumber Jaya');
  expect(asked.body.answer).toContain('jumlahnya');
  expect(asked.body.drafts).toStrictEqual([
    {
      kind: 'purchasing.order',
      supplierId,
      supplierName: 'Sumber Jaya',
      // Named twice, one line; a quantity under one is one.
      lines: [{ itemId: lcd, name: 'LCD Samsung A55', qty: 6 }],
      unmatched: ['2 × baterai iphone', '1 × Kabel lama'],
      store: { id: storeA, name: expect.any(String) },
    },
  ]);
  expect(model.calls[0]!.system).toContain('Sumber Jaya');

  // One part that may be two: the model hears which, to ask back, instead of an empty order.
  model.script.push(
    [['draft_order', { lines: [{ part: 'baterai iphone', qty: 2 }], corrects: false }]],
    [
      [
        'ask_back',
        {
          question: 'Baterai mana?',
          choices: [{ label: 'Baterai iPhone 11' }, { label: 'Baterai iPhone 11 Pro' }],
        },
      ],
    ],
  );
  const which = await askIn(h, device.token, owner, 'pesan 2 baterai iphone');
  expect(which.body.choices).toHaveLength(2);
  expect(JSON.stringify(model.calls.at(-1)!.messages)).toContain(
    'any of these: Baterai iPhone 11; Baterai iPhone 11 Pro',
  );
});

test('a cost filled in without the amount the person said is sent back once', async () => {
  const { device, owner } = await askShop(h);
  const cost = (amountRp?: number): [string, unknown][] => [
    ['draft_cost', { amountRp, reason: 'parkir', corrects: false }],
  ];
  model.script.push(cost(), cost(10_000));
  const put = await askIn(h, device.token, owner, 'catat parkir 10rb');
  expect(put.body.drafts).toMatchObject([{ amountRp: 10_000 }]);
  model.script.push(cost(), cost());
  const still = await askIn(h, device.token, owner, 'catat parkir 10rb');
  expect(still.body.drafts).toMatchObject([{ amountRp: null }]);
  model.script.push(cost());
  const unsaid = await askIn(h, device.token, owner, 'catat parkir 2 motor');
  expect(unsaid.body.drafts).toMatchObject([{ amountRp: null }]);
});

test('a message to a customer is drafted for a servisan of this store, by its number or name', async () => {
  const { tenantId, owner, storeA, storeB, device, manager } = await askShop(h);
  const servisan = (number: string, customer: string, phone: string | null, storeId = storeA) =>
    seedServisan(h, { tenantId, storeId, by: owner, number, customer, phone });
  const { ticketId } = await servisan('A3K-0012', 'Yakobus Mandowen', '0812 3456 7890');
  await servisan('A3K-0013', 'Maria Rumbewas', '081298765432');
  await servisan('B7Q-0040', 'Maria Rumbewas', '081298765432');
  await servisan('A3K-0014', 'Petrus', null);
  await servisan('C2X-0020', 'Sentani Orang', '0813111222', storeB);
  const say = (named: string) => {
    model.script.push([
      [
        'draft_message',
        { servisan: named, text: '  Sparepart LCD masih dalam pengiriman dari supplier.  ' },
      ],
    ]);
  };
  // By its whole number, any case; by its counter alone; by its customer's name.
  for (const named of ['a3k-0012', '12', 'Yakobus']) {
    say(named);
    const asked = await askIn(h, device.token, manager, `Kabari ${named} LCD masih dikirim`);
    expect(asked.body.drafts).toStrictEqual([
      {
        kind: 'repair.message',
        ticketId,
        ticketNumber: 'A3K-0012',
        customerName: 'Yakobus Mandowen',
        device: 'Samsung A55',
        note: 'Sparepart LCD masih dalam pengiriman dari supplier.',
      },
    ]);
    expect(asked.body.answer).toContain('pesannya');
  }
  // A follow-up reads what was drafted without the customer's name or number.
  say('A3K-0012');
  const first = await askIn(h, device.token, manager, 'Kabari A3K-0012');
  await askIn(h, device.token, manager, 'tambahkan besok sore', first.body.conversationId!);
  const sent = JSON.stringify(model.calls.at(-1)!.messages);
  expect(sent).toContain('A3K-0012');
  expect(sent).not.toContain('Mandowen');
  expect(JSON.stringify(model.calls)).not.toContain('3456');

  // Two servisan answer to a name; another store's; a number WhatsApp cannot take.
  for (const [named, why] of [
    ['Maria', 'More than one'],
    ['C2X-0020', 'No servisan of this store'],
    ['A3K-0014', 'cannot take WhatsApp'],
  ] as const) {
    say(named);
    const asked = await askIn(h, device.token, manager, `Kabari ${named}`);
    expect(asked.body.drafts).toBeUndefined();
    expect(toolResults(model.calls.at(-1)!)).toStrictEqual([
      { error: expect.stringContaining(why) },
    ]);
  }
});

test('a new servisan is filled in with the repairs this store offers, and changed in its place', async () => {
  const { tenantId, owner, storeA, device } = await askShop(h);
  // The store hides one of the built-in repairs; the others stay.
  await h.idb.db
    .insertInto('repairStoreIntakeOptions')
    .values({
      tenantId,
      storeId: storeA,
      list: 'repairTypes',
      hiddenJson: '["battery"]',
      updatedAt: String(NOV30),
      updatedBy: owner,
    })
    .execute();
  const told = {
    customer: ' Yohana  Rumbiak ',
    phone: '0812 3456 7890',
    brand: 'Samsung',
    model: 'Galaxy A14',
    complaint: 'Layar retak',
    repairs: [{ typeId: 'screen', gradeId: 'original' }, { typeId: 'battery' }],
    priceRp: 450_000,
    corrects: false,
  };
  model.script.push([['draft_intake', told]]);
  const asked = await askIn(h, device.token, owner, 'Yohana, A14 layar retak, 450rb');
  const filled = {
    kind: 'repair.intake',
    customerName: 'Yohana Rumbiak',
    customerPhone: '0812 3456 7890',
    brand: 'Samsung',
    model: 'Galaxy A14',
    color: '',
    complaint: 'Layar retak',
    repairs: [
      { typeId: 'screen', name: 'Ganti layar', gradeId: 'original', gradeName: 'Original' },
    ],
    priceRp: 450_000,
    downPaymentRp: null,
    store: { id: storeA, name: expect.any(String) },
  };
  expect(asked.body.drafts).toStrictEqual([filled]);
  expect(asked.body.answer).toContain('foto');
  const { system } = model.calls[0]!;
  expect(system).toContain('- screen: Ganti layar (grades: original = Original');
  expect(system).not.toContain('- battery:');
  // A repair, grade or price that does not fit is left for the counter.
  model.script.push([
    [
      'draft_intake',
      {
        ...told,
        repairs: [{ typeId: 'screen', gradeId: 'made-up' }, { typeId: 'made-up' }],
        priceRp: -1,
        downPaymentRp: 100_000,
        corrects: true,
      },
    ],
  ]);
  const changed = await askIn(h, device.token, owner, 'DP 100rb ya', asked.body.conversationId!);
  expect(changed.body.drafts).toStrictEqual([
    {
      ...filled,
      repairs: [{ typeId: 'screen', name: 'Ganti layar', gradeId: null, gradeName: null }],
      priceRp: null,
      downPaymentRp: 100_000,
      replaces: [asked.body.turnId],
    },
  ]);
  // Another customer's phone is a servisan of its own.
  model.script.push([
    ['draft_intake', { ...told, customer: 'Markus', model: 'Samsung Galaxy A55' }],
  ]);
  const other = await askIn(
    h,
    device.token,
    owner,
    'catat servisan Markus, A55 layar retak',
    asked.body.conversationId!,
  );
  expect(other.body.drafts![0]).not.toHaveProperty('replaces');
  expect(other.body.drafts).toMatchObject([{ brand: 'Samsung', model: 'Galaxy A55' }]);
  // Nothing told of a phone or a customer: there is nothing to fill in.
  model.script.push([['draft_intake', { priceRp: 5_000, corrects: false }]]);
  const nothing = await askIn(h, device.token, owner, 'servisan baru');
  expect(nothing.body.drafts).toBeUndefined();
});

test('work the person may not do is not filled in for them', async () => {
  const { tenantId, owner, storeA, device } = await askShop(h);
  await seedServisan(h, {
    tenantId,
    storeId: storeA,
    by: owner,
    number: 'A1-0001',
    customer: 'X',
    phone: '081234567890',
  });
  // Someone who may ask and nothing else.
  const watcher = await seedUser(h, { tenantId, name: 'W', storeIds: [storeA], roleKeys: [] });
  await grantRole(h.idb.db, {
    tenantId,
    userId: watcher,
    roleId: uuidv7(),
    roleName: 'Pengamat',
    permissionIds: ['platform.ai_ask'],
  });
  model.script.push([
    ['draft_cost', { amountRp: 1_000, reason: 'x', corrects: false }],
    ['draft_order', { lines: [{ part: 'LCD', qty: 1 }], corrects: false }],
    ['draft_message', { servisan: 'A1-0001', text: 'Halo' }],
    ['draft_intake', { model: 'A14', corrects: false }],
    ['find_repairs', { words: 'A1-0001' }],
    ['find_items', { words: 'LCD' }],
  ]);
  const res = await askIn(h, device.token, watcher, 'Siapkan semuanya');
  expect(res.status).toBe(200);
  expect(res.body.drafts).toBeUndefined();
  expect(res.body.sources).toStrictEqual([]);
  expect(toolResults(model.calls[1]!)).toStrictEqual(
    Array.from({ length: 6 }, () => ({ error: expect.stringContaining('not allowed') })),
  );
});

test('conversations are kept for good, listed a page at a time and found by any question in them', async () => {
  const { tenantId, owner, device, manager } = await askShop(h);
  const keep = async (userId: string, title: string, at: number, questions = [title]) => {
    const id = uuidv7(at);
    await h.idb.db
      .insertInto('aiConversations')
      .values({ tenantId, id, userId, title, createdAt: String(at), updatedAt: String(at) })
      .execute();
    for (const [index, question] of questions.entries()) {
      await h.idb.db
        .insertInto('aiTurns')
        .values({
          tenantId,
          id: uuidv7(at + index),
          conversationId: id,
          question,
          answer: 'Baterai Vivo.',
          sources: '[]',
          followUps: '[]',
          today: '2024-11-30',
          createdAt: String(at + index),
        })
        .execute();
    }
    return id;
  };
  // Two years back, all in the same moment: the pages neither repeat nor skip one.
  const old = NOV30 - 730 * DAY;
  const lcd = await keep(manager, 'Stok sparepart', old - DAY, [
    'Stok sparepart',
    'LCD 100% habis?',
  ]);
  for (let index = 0; index < 55; index += 1) await keep(manager, `Servisan ${index}`, old);
  await keep(owner, 'LCD milik pemilik', old);

  // A question asked now lets go of none of them.
  model.script.push([received('total')]);
  await askIn(h, device.token, manager, 'Berapa servisan masuk hari ini?');

  type Listed = {
    conversations: { id: string; title: string; updatedAt: number; found: string | null }[];
    more: boolean;
  };
  const list = async (query: string) =>
    (await conversations(h, device.token, manager, query)).body as Listed;
  const first = await list('');
  expect([first.conversations.length, first.more]).toStrictEqual([50, true]);
  const last = first.conversations.at(-1)!;
  const second = await list(`?before=${last.updatedAt}&beforeId=${last.id}`);
  expect([second.conversations.length, second.more]).toStrictEqual([7, false]);
  expect(second.conversations.at(-1)!.id).toBe(lcd);
  const all = [...first.conversations, ...second.conversations].map((one) => one.id);
  expect(new Set(all).size).toBe(57);

  // Found by a later question, which is said; never another person's, and never by an answer.
  expect((await list('?search=100%25%20lcd')).conversations).toMatchObject([
    { id: lcd, title: 'Stok sparepart', found: 'LCD 100% habis?' },
  ]);
  expect((await list('?search=stok')).conversations).toMatchObject([{ id: lcd, found: null }]);
  expect((await list('?search=vivo')).conversations).toStrictEqual([]);
  expect((await list('?search=100_')).conversations).toStrictEqual([]);
  expect((await conversations(h, device.token, manager, '?before=1')).status).toBe(422);
});
