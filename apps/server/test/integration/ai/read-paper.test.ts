// Reading a supplier's nota, an opname count sheet and a cost's receipt over HTTP (docs/ai.md): only people with the "read paper with AI" switch
// at the store may, only a photo this store uploaded is read, the server's arithmetic marks lines
// that do not add up, the same photo is never paid for twice, and a used-up budget says which.
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type {
  CountSheetReading,
  NotaReading,
  OrderReading,
  PriceListReading,
  HandoverPhotoLook,
  ReceiptReading,
} from '@bolusi/schemas';
import { afterEach, beforeEach, expect, test } from 'vitest';

import { AiBudgetError } from '../../../src/ai/budget.js';
import type { AiGateway, AiRequest } from '../../../src/ai/gateway.js';
import { LocalDiskBlobStore, mediaStorageKey } from '../../../src/media/blob-store.js';
import { uuidv7 } from '../../../src/uuidv7.js';
import {
  asPerson,
  makeIdentityHarness,
  provision,
  seedDevice,
  seedUser,
  type IdentityHarness,
} from '../../helpers/identity-app.js';

const READING: NotaReading = {
  supplier: 'Sinar Jaya Part',
  number: 'SJ-0192',
  date: '2026-11-27',
  lines: [
    { text: 'lcd ip 11 inc hitam', qty: 2, unitRp: 450_000, lineRp: 900_000, sure: true },
    { text: 'bat a55 ori', qty: 3, unitRp: 150_000, lineRp: 400_000, sure: false },
  ],
  totalRp: 1_300_000,
};

let h: IdentityHarness;
let dir: string;
let calls: { feature: string; request: AiRequest<unknown> }[];
let answer: (
  feature: string,
) => Promise<
  NotaReading | CountSheetReading | ReceiptReading | PriceListReading | HandoverPhotoLook
>;

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'bolusi-ai-read-'));
  process.env['MEDIA_STORAGE_DIR'] = dir;
  calls = [];
  answer = () => Promise.resolve(READING);
  const ai: AiGateway = {
    async run(_caller, feature, request) {
      calls.push({ feature, request: request as AiRequest<unknown> });
      return {
        value: (await answer(feature)) as never,
        model: 'gemini-3.5-flash-lite',
        costMilliRp: 900,
      };
    },
  };
  h = await makeIdentityHarness({ deps: () => ({ ai }) });
});
afterEach(async () => {
  await h.close();
  delete process.env['MEDIA_STORAGE_DIR'];
  await rm(dir, { recursive: true, force: true });
});

async function setup() {
  const p = await provision(h, {
    tenantName: 'T',
    storeNames: ['A', 'B'],
    ownerName: 'O',
    ownerLogin: `o-${Math.random()}`,
  });
  const [storeA, storeB] = p.storeIds as [string, string];
  const device = await seedDevice(h, { tenantId: p.tenantId, storeId: storeA });
  const manager = await seedUser(h, {
    tenantId: p.tenantId,
    name: 'M',
    storeIds: [storeA],
    roleKeys: ['manager'],
  });
  const cashier = await seedUser(h, {
    tenantId: p.tenantId,
    name: 'K',
    storeIds: [storeA],
    roleKeys: ['cashier'],
  });
  return { p, storeA, storeB, device, manager, cashier };
}

/** A photo uploaded whole from `storeId`, its bytes on disk. */
async function photo(tenantId: string, storeId: string, deviceId: string, userId: string) {
  const id = uuidv7(h.clock.now());
  const key = mediaStorageKey(tenantId, id);
  await new LocalDiskBlobStore(dir).put(key, new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]));
  await h.idb.db
    .insertInto('media')
    .values({
      id,
      tenantId,
      storeId,
      deviceId,
      type: 'image',
      mimeType: 'image/jpeg',
      byteSize: 7n,
      sha256: 'x'.repeat(64),
      chunkSize: 262_144,
      chunksTotal: 1,
      capturedAt: BigInt(h.clock.now()),
      capturedByUserId: userId,
      createdAt: BigInt(h.clock.now()),
      completedAt: BigInt(h.clock.now()),
      status: 'complete',
      storageKey: key,
    })
    .execute();
  return id;
}

async function read(
  token: string,
  userId: string,
  mediaId: string,
  paper = 'nota',
  extra: Record<string, unknown> = {},
) {
  const res = await h.app.request(`http://srv.test/v1/ai/read/${paper}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(await asPerson(h, token, userId)),
    },
    body: JSON.stringify({ mediaId, ...extra }),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

test('a manager reads a nota: lines as written, and the line that does not add up is marked', async () => {
  const { p, storeA, device, manager } = await setup();
  const mediaId = await photo(p.tenantId, storeA, device.deviceId, manager);

  const res = await read(device.token, manager, mediaId);
  expect(res.status).toBe(200);
  expect(res.body).toStrictEqual({
    reading: READING,
    // 3 × 150.000 is 450.000, not the 400.000 written; the amounts as written still make the total.
    lineChecks: [true, false],
    totalCheck: true,
  });
  // Its doubts earned a second look, which read the same, so the first reading stands.
  expect(calls.map((call) => call.feature)).toEqual(['scan', 'scanReread']);
  const image = calls[0]!.request.messages[0]!.parts[0]!;
  expect(image).toMatchObject({ kind: 'image', mimeType: 'image/jpeg' });

  // The same photo again is the kept reading, and no further call.
  const again = await read(device.token, manager, mediaId);
  expect(again).toStrictEqual(res);
  expect(calls).toHaveLength(2);
});

test('a photo asked about twice at once is read and paid for once', async () => {
  const { p, storeA, device, manager } = await setup();
  const mediaId = await photo(p.tenantId, storeA, device.deviceId, manager);
  const [one, two] = await Promise.all([
    read(device.token, manager, mediaId),
    read(device.token, manager, mediaId),
  ]);
  expect(one.status).toBe(200);
  expect(two).toStrictEqual(one);
  expect(calls.filter((call) => call.feature === 'scan')).toHaveLength(1);
});

test("one person's used-up limit does not refuse another asking about the same photo", async () => {
  const { p, storeA, device, manager } = await setup();
  const other = await seedUser(h, {
    tenantId: p.tenantId,
    name: 'N',
    storeIds: [storeA],
    roleKeys: ['manager'],
  });
  const mediaId = await photo(p.tenantId, storeA, device.deviceId, manager);
  let refuse: (error: Error) => void = () => undefined;
  const started = new Promise<void>((begun) => {
    answer = () => {
      answer = () => Promise.resolve(READING);
      begun();
      return new Promise((_done, fail) => {
        refuse = fail;
      });
    };
  });
  const first = read(device.token, manager, mediaId);
  await started;
  const second = read(device.token, other, mediaId);
  // Long enough for the second to be waiting on the first.
  await new Promise((later) => setTimeout(later, 300));
  expect(calls).toHaveLength(1);
  refuse(new AiBudgetError('user', manager));
  expect((await first).status).toBe(409);
  expect((await second).status).toBe(200);
});

test('a doubtful nota is read once more by the stronger model, and the clearer reading is kept', async () => {
  const { p, storeA, device, manager } = await setup();
  const clear: NotaReading = {
    ...READING,
    lines: [READING.lines[0]!, { ...READING.lines[1]!, lineRp: 450_000, sure: true }],
    totalRp: 1_300_000,
    discountRp: 50_000,
    shippingRp: null,
  };
  answer = (feature) => Promise.resolve(feature === 'scanReread' ? clear : READING);

  const res = await read(
    device.token,
    manager,
    await photo(p.tenantId, storeA, device.deviceId, manager),
  );
  expect(res.body).toStrictEqual({ reading: clear, lineChecks: [true, true], totalCheck: true });
  // The second look is the same photo, told which line was doubted.
  const second = calls[1]!.request.messages[0]!.parts;
  expect(second[0]).toMatchObject({ kind: 'image' });
  expect(second[1]).toMatchObject({ kind: 'text', text: expect.stringContaining('- bat a55 ori') });
  // Both calls are what the reading cost.
  const kept = await h.idb.db.selectFrom('aiReads').select(['costMrp']).executeTakeFirstOrThrow();
  expect(Number(kept.costMrp)).toBe(1800);

  // A reading with nothing to look at is not read twice.
  calls = [];
  answer = () => Promise.resolve(clear);
  await read(device.token, manager, await photo(p.tenantId, storeA, device.deviceId, manager));
  expect(calls.map((call) => call.feature)).toEqual(['scan']);
});

test('with no budget left for the second look, the first reading stands', async () => {
  const { p, storeA, device, manager } = await setup();
  answer = (feature) =>
    feature === 'scanReread'
      ? Promise.reject(new AiBudgetError('feature', 'scanReread'))
      : Promise.resolve(READING);
  const res = await read(
    device.token,
    manager,
    await photo(p.tenantId, storeA, device.deviceId, manager),
  );
  expect(res.status).toBe(200);
  expect(res.body).toMatchObject({ reading: READING, lineChecks: [true, false] });
});

test('the counter, without the switch, may not; nor may anyone read another store’s photo', async () => {
  const { p, storeA, storeB, device, manager, cashier } = await setup();
  const mine = await photo(p.tenantId, storeA, device.deviceId, cashier);
  expect((await read(device.token, cashier, mine)).status).toBe(403);

  const other = await seedDevice(h, { tenantId: p.tenantId, storeId: storeB });
  const theirs = await photo(p.tenantId, storeB, other.deviceId, p.ownerUserId);
  expect((await read(device.token, manager, theirs)).status).toBe(404);
  expect((await read(device.token, manager, uuidv7(h.clock.now()))).status).toBe(404);
  expect(calls).toHaveLength(0);
});

test('a photo another device took is read only when a change the asker may read names it', async () => {
  const { p, storeA, device, manager } = await setup();
  const phone = await seedDevice(h, { tenantId: p.tenantId, storeId: storeA });
  const mediaId = await photo(p.tenantId, storeA, phone.deviceId, manager);
  // Not named by any change yet: only the phone that took it.
  expect((await read(device.token, manager, mediaId)).status).toBe(404);
  // Named by a supplier bill, which only owners read.
  await h.idb.db
    .insertInto('mediaReads')
    .values({
      tenantId: p.tenantId,
      mediaId,
      opType: 'purchasing.bill_recorded',
      deviceId: phone.deviceId,
    })
    .execute();
  expect((await read(device.token, manager, mediaId)).status).toBe(404);
  // Cited by a change of the asking device itself (a tampered app naming the id): not the taker's.
  await h.idb.db
    .insertInto('mediaReads')
    .values({
      tenantId: p.tenantId,
      mediaId,
      opType: 'money.cash_moved',
      deviceId: device.deviceId,
    })
    .execute();
  expect((await read(device.token, manager, mediaId)).status).toBe(404);
  // Named by a store cost, which they do.
  await h.idb.db
    .insertInto('mediaReads')
    .values({ tenantId: p.tenantId, mediaId, opType: 'money.cash_moved', deviceId: phone.deviceId })
    .execute();
  expect((await read(device.token, manager, mediaId)).status).toBe(200);
});

test('a used-up budget says which limit, and nothing is kept', async () => {
  const { p, storeA, device, manager } = await setup();
  const mediaId = await photo(p.tenantId, storeA, device.deviceId, manager);
  answer = () => Promise.reject(new AiBudgetError('store', storeA));

  const res = await read(device.token, manager, mediaId);
  expect(res.status).toBe(409);
  expect(res.body).toMatchObject({
    error: { code: 'AI_BUDGET_USED', details: { scope: 'store', scopeId: storeA } },
  });
  expect(await h.idb.db.selectFrom('aiReads').selectAll().execute()).toHaveLength(0);
});

test('a count sheet is read on its own: a row read twice is marked, and the nota reading stays apart', async () => {
  const { p, storeA, device, manager, cashier } = await setup();
  const mediaId = await photo(p.tenantId, storeA, device.deviceId, manager);
  const sheet: CountSheetReading = {
    reference: 'OP-A-0003',
    lines: [
      { row: 1, name: 'LCD iPhone 11', count: 4, damaged: null, sure: true, top: 210 },
      { row: 2, name: 'LCD iPhone 11', count: 7, damaged: 1, sure: false, top: 260 },
      { row: 2, name: 'LCD iPhone 11', count: 1, damaged: null, sure: true, top: 300 },
    ],
  };
  answer = () => Promise.resolve(sheet);

  const res = await read(device.token, manager, mediaId, 'count-sheet');
  expect(res.status).toBe(200);
  expect(res.body).toStrictEqual({ reading: sheet, repeatedRows: [2] });
  expect(calls).toHaveLength(1);
  expect(calls[0]!.feature).toBe('scan');
  expect(calls[0]!.request.system).toContain('count sheet');

  // Kept: the same sheet again costs nothing; the same photo as a nota is a reading of its own.
  expect(await read(device.token, manager, mediaId, 'count-sheet')).toStrictEqual(res);
  expect(calls).toHaveLength(1);
  answer = () => Promise.resolve(READING);
  expect((await read(device.token, manager, mediaId)).body).toMatchObject({ reading: READING });
  // The nota reading is its own two calls: the read and its second look.
  expect(calls).toHaveLength(3);

  // The counter, without the switch, may not.
  expect((await read(device.token, cashier, mediaId, 'count-sheet')).status).toBe(403);
});

test('a price list is read on its own, each price checked, and kept like any paper', async () => {
  const { p, storeA, device, manager, cashier } = await setup();
  const mediaId = await photo(p.tenantId, storeA, device.deviceId, manager);
  const list: PriceListReading = {
    lines: [
      {
        repair: 'LCD',
        phones: 'iPhone 11',
        grade: 'incell',
        priceRp: 450_000,
        priceText: '450',
        sure: true,
        top: 210,
      },
      {
        repair: 'ganti batre',
        phones: 'A12, A02s',
        grade: null,
        priceRp: 150,
        priceText: '150',
        sure: false,
        top: 260,
      },
    ],
  };
  answer = () => Promise.resolve(list);

  const res = await read(device.token, manager, mediaId, 'price-list');
  expect(res.status).toBe(200);
  // The second price lost its thousands: marked for the person to look at.
  expect(res.body).toStrictEqual({ reading: list, priceChecks: [true, false] });
  expect(calls).toHaveLength(1);
  expect(calls[0]!.feature).toBe('scan');
  expect(calls[0]!.request.system).toContain('price list');

  expect(await read(device.token, manager, mediaId, 'price-list')).toStrictEqual(res);
  expect(calls).toHaveLength(1);
  expect((await read(device.token, cashier, mediaId, 'price-list')).status).toBe(403);
});

test('a receipt is read with the categories offered, and a category not offered is dropped', async () => {
  const { p, storeA, device, manager, cashier } = await setup();
  const mediaId = await photo(p.tenantId, storeA, device.deviceId, manager);
  const receipt: ReceiptReading = {
    shop: 'SPBU 84.981.01',
    date: '2026-11-30',
    what: 'Bensin motor',
    totalRp: 30_000,
    sure: true,
    categoryId: 'transport',
  };
  answer = () => Promise.resolve(receipt);
  const categories = [{ id: 'transport', name: 'Transportasi' }];

  const res = await read(device.token, manager, mediaId, 'receipt', { categories });
  expect(res.status).toBe(200);
  expect(res.body).toStrictEqual({ reading: receipt });
  expect(calls).toHaveLength(1);
  expect(calls[0]!.feature).toBe('scan');
  expect(JSON.stringify(calls[0]!.request.messages)).toContain('transport: Transportasi');
  // Kept: the same receipt again costs nothing.
  expect(await read(device.token, manager, mediaId, 'receipt', { categories })).toStrictEqual(res);
  expect(calls).toHaveLength(1);

  const other = await photo(p.tenantId, storeA, device.deviceId, manager);
  const none = await read(device.token, manager, other, 'receipt', { categories: [] });
  expect(none.body).toStrictEqual({ reading: { ...receipt, categoryId: null } });
  // Without the categories the request does not fit; the counter, without the switch, may not.
  expect((await read(device.token, manager, other, 'receipt')).status).toBe(422);
  expect((await read(device.token, cashier, other, 'receipt', { categories })).status).toBe(403);
});

test('a buyer’s order is read from pasted text each time, and from a screenshot once', async () => {
  const { p, storeA, device, manager, cashier } = await setup();
  const order: OrderReading = {
    lines: [
      { said: 'tg a14', qty: 2, colour: null },
      { said: 'case ip13', qty: 1, colour: 'hitam' },
    ],
  };
  answer = () => Promise.resolve(order as never);
  const pasted = async (userId: string, text: unknown) => {
    const res = await h.app.request('http://srv.test/v1/ai/read/order', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${device.token}`,
        ...(await asPerson(h, device.token, userId)),
      },
      body: JSON.stringify({ text }),
    });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };

  const res = await pasted(manager, 'kak tg a14 2 pcs, case ip13 hitam 1');
  expect(res).toStrictEqual({ status: 200, body: { reading: order } });
  expect(calls[0]!.feature).toBe('scan');
  expect(JSON.stringify(calls[0]!.request.messages)).toContain('case ip13 hitam 1');
  await pasted(manager, 'kak tg a14 2 pcs, case ip13 hitam 1');
  expect(calls).toHaveLength(2);
  expect(await h.idb.db.selectFrom('aiReads').selectAll().execute()).toHaveLength(0);

  const mediaId = await photo(p.tenantId, storeA, device.deviceId, manager);
  const shot = await read(device.token, manager, mediaId, 'order');
  expect(shot.body).toStrictEqual({ reading: order });
  expect(await read(device.token, manager, mediaId, 'order')).toStrictEqual(shot);
  expect(calls).toHaveLength(3);

  // Neither, both, or someone without the switch: refused before any model is asked.
  expect((await pasted(manager, '')).status).toBe(422);
  expect((await read(device.token, manager, mediaId, 'order', { text: 'tg a14' })).status).toBe(
    422,
  );
  expect((await pasted(cashier, 'tg a14')).status).toBe(403);
  expect(calls).toHaveLength(3);
});

test('the counter’s handover photo is held against the intake photo once, charged to the store', async () => {
  const { p, storeA, storeB, device, cashier } = await setup();
  const technician = await seedUser(h, {
    tenantId: p.tenantId,
    name: 'T',
    storeIds: [storeA],
    roleKeys: ['technician'],
  });
  const ticket = async (storeId: string, withIntake = true) => {
    const id = uuidv7(h.clock.now());
    const at = BigInt(h.clock.now());
    await h.idb.db
      .insertInto('repairTickets')
      .values({
        id,
        tenantId: p.tenantId,
        storeId,
        ticketNumber: `T-${id.slice(-6)}`,
        customerId: uuidv7(h.clock.now()),
        deviceBrand: 'Samsung',
        deviceModel: 'A14',
        deviceColor: 'Hitam',
        complaint: 'Layar retak',
        intakeNotes: '',
        checklistJson: '[]',
        peripheralsJson: '[]',
        quoteTotal: 0n,
        outcome: 'repaired',
        location: 'in_store',
        createdAt: at,
        createdBy: cashier,
        updatedAt: at,
      })
      .execute();
    if (withIntake) {
      const front = await photo(p.tenantId, storeId, device.deviceId, cashier);
      await h.idb.db
        .insertInto('repairTicketPhotos')
        .values({
          tenantId: p.tenantId,
          storeId,
          ticketId: id,
          slot: 'front',
          mediaId: front,
          mediaSha256: 'x'.repeat(64),
          mediaMime: 'image/jpeg',
          capturedAt: at,
          addedAt: at,
          addedBy: cashier,
        })
        .execute();
    }
    return id;
  };
  const check = async (userId: string, ticketId: string, mediaId: string) => {
    const res = await h.app.request('http://srv.test/v1/ai/check/handover-photo', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${device.token}`,
        ...(await asPerson(h, device.token, userId)),
      },
      body: JSON.stringify({ ticketId, mediaId }),
    });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  answer = () => Promise.resolve({ samePhone: 'no', newDamage: 'unsure' });

  const mine = await ticket(storeA);
  const handover = await photo(p.tenantId, storeA, device.deviceId, cashier);
  // A Kasir has no AI scan switch, and still gets the warning: it is the handover's own check.
  const res = await check(cashier, mine, handover);
  expect(res.status).toBe(200);
  expect(res.body).toMatchObject({ verdict: 'otherPhone' });
  expect(calls).toHaveLength(1);
  expect(calls[0]!.request.messages[0]!.parts.filter((part) => part.kind === 'image')).toHaveLength(
    2,
  );

  // Kept by the handover photo: asked again, nothing more is paid.
  expect(await check(cashier, mine, handover)).toStrictEqual(res);
  expect(calls).toHaveLength(1);

  // Whoever may not hand a phone over may not ask; another store's servisan is not found, and
  // neither is a servisan with no intake photo to hold it against.
  expect((await check(technician, mine, handover)).status).toBe(403);
  const other = await photo(p.tenantId, storeA, device.deviceId, cashier);
  expect((await check(cashier, await ticket(storeB), other)).status).toBe(404);
  expect((await check(cashier, await ticket(storeA, false), other)).status).toBe(404);
  expect(calls).toHaveLength(1);
});

test('whoever sells may have a KTP read, with nothing of it kept and no AI scan switch needed', async () => {
  const { p, device, cashier } = await setup();
  const technician = await seedUser(h, {
    tenantId: p.tenantId,
    name: 'T',
    storeIds: [p.storeIds[0]!],
    roleKeys: ['technician'],
  });
  answer = () => Promise.resolve({ nik: '9271011203900001', name: 'YOHANIS CONTOH' } as never);
  const ask = async (userId: string, body: unknown) =>
    h.app.request('http://srv.test/v1/ai/read/ktp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${device.token}`,
        ...(await asPerson(h, device.token, userId)),
      },
      body: JSON.stringify(body),
    });
  const picture = { mimeType: 'image/jpeg', image: 'AAAA' };
  const res = await ask(cashier, picture);
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ nik: '9271011203900001', name: 'YOHANIS CONTOH' });
  expect(calls.map((call) => call.request.paidOnly)).toEqual([true]);
  expect(await h.idb.db.selectFrom('aiReads').selectAll().execute()).toHaveLength(0);

  expect((await ask(technician, picture)).status).toBe(403);
  expect((await ask(cashier, { ...picture, image: 'not base64!' })).status).toBe(422);
  expect(calls).toHaveLength(1);
});
