// Servisan staff did not record (product-scope.md, "Servisan staff did not record"), over real
// Postgres and the real routes: a customer reports from the sign's page without signing in, and only
// the main owner reads and answers what was reported, beside the store's own servisan.
import type { MissedRepairs, PublicReport, ReportLink } from '@bolusi/schemas';
import { storeDayBounds } from '@bolusi/schemas';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { CAP_REPORT } from '../../src/deps.js';
import { USUAL_WEEKS, wellBelowUsual } from '../../src/missed-repairs/fewer.js';
import {
  MAX_WAITING_REPORTS_PER_PHONE,
  REPORTS_PER_IP_PER_DAY,
} from '../../src/routes/public-report.js';
import {
  asPerson,
  makeIdentityHarness,
  provision,
  seedControlSession,
  seedDevice,
  seedUser,
  type IdentityHarness,
} from '../helpers/identity-app.js';
import { readError } from '../helpers/http.js';

const DAY = 86_400_000;

let h: IdentityHarness;
let ip = '203.0.113.7';
beforeEach(async () => {
  ip = '203.0.113.7';
  h = await makeIdentityHarness({ deps: () => ({ clientIp: () => ip }) });
});
afterEach(async () => {
  await h.close();
});

type Headers = Record<string, string>;
const call = (headers: Headers, method: string, path: string, body?: unknown) =>
  h.app.request(`http://srv.test/v1${path}`, {
    method,
    headers: { ...headers, 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

let named = 0;
const nextId = () => `0190a000-0000-7000-8000-${(named += 1).toString(16).padStart(12, '0')}`;

async function business(name = 'T') {
  const p = await provision(h, {
    tenantName: name,
    storeNames: [`${name} A`, `${name} B`],
    ownerName: `Bos ${name}`,
    ownerLogin: `o-${name}-${String(Math.random())}`,
  });
  const [storeA, storeB] = p.storeIds as [string, string];
  const bearer = async (userId: string): Promise<Headers> => ({
    Authorization: `Bearer ${await seedControlSession(h, { tenantId: p.tenantId, userId })}`,
  });
  return { ...p, storeA, storeB, bearer, owner: await bearer(p.ownerUserId) };
}
type Business = Awaited<ReturnType<typeof business>>;

async function sign(b: Business, storeId = b.storeA, replace = false): Promise<string> {
  const res = await call(b.owner, 'POST', `/missed-repairs/stores/${storeId}/link`, { replace });
  expect(res.status).toBe(200);
  return ((await res.json()) as ReportLink).code;
}

const report = (over: Partial<PublicReport> = {}): PublicReport => ({
  device: 'Samsung Galaxy A14',
  problem: 'Layar',
  when: 'today',
  paid: 350_000,
  phone: '0812 4800 1234',
  photo: null,
  key: nextId(),
  ...over,
});
const send = (code: string, body: unknown) => call({}, 'POST', `/public/report/${code}`, body);
const read = async (headers: Headers) => {
  const res = await call(headers, 'GET', '/missed-repairs');
  expect(res.status).toBe(200);
  return (await res.json()) as MissedRepairs;
};

async function servisan(
  b: Business,
  over: { storeId?: string; at?: number; phone?: string; model?: string; number?: string } = {},
): Promise<string> {
  const id = nextId();
  const customerId = nextId();
  const at = over.at ?? h.clock.now();
  const own = { tenantId: b.tenantId, storeId: over.storeId ?? b.storeA };
  await h.idb.db
    .insertInto('repairCustomers')
    .values({
      id: customerId,
      ...own,
      name: 'Yosef',
      phone: over.phone ?? '085200000000',
      createdBy: b.ownerUserId,
      createdAt: at,
      updatedBy: b.ownerUserId,
      updatedAt: at,
    })
    .execute();
  await h.idb.db
    .insertInto('repairTickets')
    .values({
      id,
      ...own,
      ticketNumber: over.number ?? id.slice(-8),
      customerId,
      deviceBrand: 'Samsung',
      deviceModel: over.model ?? 'Galaxy A05',
      deviceColor: 'Hitam',
      complaint: 'Layar pecah',
      intakeNotes: '',
      checklistJson: '[]',
      peripheralsJson: '[]',
      outcome: 'pending',
      location: 'in_store',
      quoteTotal: 0,
      createdBy: b.ownerUserId,
      createdAt: at,
      updatedAt: at,
    })
    .execute();
  return id;
}

/** What a JPEG of this size is made of; the server reads its headers, not its picture. */
function jpeg(width: number, height: number, aside = '', padding = 0): string {
  const edge = (n: number) => [n >> 8, n & 0xff];
  const note = Buffer.from(aside);
  return Buffer.concat([
    Buffer.from([
      ...[0xff, 0xd8],
      ...(aside === '' ? [] : [0xff, 0xe1, ...edge(note.length + 2), ...note]),
      ...[0xff, 0xc0, 0, 11, 8, ...edge(height), ...edge(width), 1, 1, 0x11, 0],
      ...[0xff, 0xda, 0, 8, 1, 1, 0, 0, 0x3f, 0],
    ]),
    Buffer.alloc(padding, 0x12),
    Buffer.from([0x12, 0xff, 0xd9]),
  ]).toString('base64');
}

describe("the sign's page", () => {
  test('shows the store alone, and takes a report once', async () => {
    const b = await business();
    const code = await sign(b);
    const page = await call({}, 'GET', `/public/report/${code}`);
    expect(await page.json()).toEqual({ store: { name: 'T A', address: '' } });
    expect(page.headers.get('cache-control')).toBe('no-store');

    const body = report({ photo: jpeg(900, 1200, 'Exif: taken at home') });
    for (let sent = 0; sent < 2; sent += 1) {
      const res = await send(code, body);
      expect([res.status, await res.json()]).toEqual([200, { sent: true }]);
    }
    const { items } = await read(b.owner);
    expect(items).toEqual([
      {
        kind: 'report',
        id: expect.any(String) as string,
        storeId: b.storeA,
        storeName: 'T A',
        at: h.clock.now(),
        phone: '081248001234',
        device: 'Samsung Galaxy A14',
        problem: 'Layar',
        when: 'today',
        paid: 350_000,
        hasPhoto: true,
        servisan: [],
        decision: null,
      },
    ]);
    // Without what the camera wrote beside the picture.
    const photo = await call(b.owner, 'GET', `/missed-repairs/${items[0]!.id}/photo`);
    expect(await photo.json()).toEqual({ jpeg: jpeg(900, 1200) });
  });

  test('a full-size photo fits, and what is no photo is refused', async () => {
    const b = await business();
    const code = await sign(b);
    const full = report({ photo: jpeg(1280, 960, '', 499_900) });
    expect(JSON.stringify(full).length).toBeLessThan(CAP_REPORT);
    expect((await send(code, full)).status).toBe(200);
    for (const photo of [Buffer.from('GIF89a').toString('base64'), jpeg(9000, 10)]) {
      const res = await send(code, report({ photo }));
      expect(res.status).toBe(409);
      expect((await readError(res)).error.details).toEqual({ reason: 'photoInvalid' });
    }
  });

  test('an unknown, replaced or closed store’s code finds nothing', async () => {
    const b = await business();
    const code = await sign(b);
    expect(await sign(b)).toBe(code);
    const fresh = await sign(b, b.storeA, true);
    expect(fresh).not.toBe(code);
    for (const gone of [code, '000000000000', 'x']) {
      expect((await call({}, 'GET', `/public/report/${gone}`)).status).toBe(404);
      expect((await send(gone, report())).status).toBe(404);
    }
    await h.idb.db
      .updateTable('stores')
      .set({ closedAt: h.clock.now(), closedBy: b.ownerUserId })
      .where('id', '=', b.storeA)
      .execute();
    expect((await call({}, 'GET', `/public/report/${fresh}`)).status).toBe(404);
    expect((await send(fresh, report())).status).toBe(404);
  });

  test('one number, and one address, can only send so many', async () => {
    const b = await business();
    const code = await sign(b);
    const reasonOf = async (res: Response) =>
      res.status === 200 ? 'sent' : (await readError(res)).error.details?.reason;
    for (let n = 0; n < MAX_WAITING_REPORTS_PER_PHONE; n += 1) {
      expect(await reasonOf(await send(code, report()))).toBe('sent');
    }
    // The same number however it is written.
    expect(await reasonOf(await send(code, report({ phone: '+62 812-4800-1234' })))).toBe(
      'alreadySent',
    );
    expect(await reasonOf(await send(code, report({ phone: '12' })))).toBe('phoneInvalid');
    for (let n = MAX_WAITING_REPORTS_PER_PHONE; n < REPORTS_PER_IP_PER_DAY; n += 1) {
      expect(await reasonOf(await send(code, report({ phone: `08124800200${String(n)}` })))).toBe(
        'sent',
      );
    }
    expect(await reasonOf(await send(code, report({ phone: '081248003000' })))).toBe('busy');
    ip = '203.0.113.8';
    expect(await reasonOf(await send(code, report({ phone: '081248003000' })))).toBe('sent');
  });
});

describe('who reads and answers', () => {
  test('the main owner alone, never a store owner, staff or another business', async () => {
    const b = await business('T');
    const other = await business('U');
    const code = await sign(b);
    await send(code, report({ photo: jpeg(10, 10) }));
    const [item] = (await read(b.owner)).items;
    expect((await read(other.owner)).items).toEqual([]);

    const seated = async (roleKey: string): Promise<Headers> => {
      const device = await seedDevice(h, { tenantId: b.tenantId, storeId: b.storeA });
      const userId = await seedUser(h, {
        tenantId: b.tenantId,
        name: roleKey,
        storeIds: [b.storeA],
        roleKeys: [roleKey],
      });
      const proof = await asPerson(h, device.token, userId, { decides: true });
      return { Authorization: `Bearer ${device.token}`, ...proof };
    };
    const tries: [string, string, unknown?][] = [
      ['GET', '/missed-repairs'],
      ['GET', `/missed-repairs/${item!.id}/photo`],
      ['POST', `/missed-repairs/${item!.id}/decision`, { verdict: 'unproven' }],
      ['POST', `/missed-repairs/stores/${b.storeA}/link`, { replace: true }],
    ];
    for (const role of ['store_owner', 'technician']) {
      const headers = await seated(role);
      for (const [method, path, body] of tries) {
        expect([role, path, (await call(headers, method, path, body)).status]).toEqual([
          role,
          path,
          403,
        ]);
      }
    }
    // Another business's main owner finds neither the report nor the store.
    expect((await call(other.owner, 'GET', tries[1]![1])).status).toBe(404);
    expect((await call(other.owner, 'POST', tries[2]![1], tries[2]![2])).status).toBe(404);
    expect((await call(other.owner, 'POST', tries[3]![1], tries[3]![2])).status).toBe(403);
    expect((await read(b.owner)).items[0]!.decision).toBeNull();
    expect((await call({}, 'GET', `/public/report/${code}`)).status).toBe(200);
  });

  test('on a shop device the owner reads as themself, and answers with their approval PIN', async () => {
    const b = await business();
    await send(await sign(b), report());
    const [item] = (await read(b.owner)).items;
    const device = await seedDevice(h, { tenantId: b.tenantId, storeId: b.storeA });
    const as = async (decides: boolean): Promise<Headers> => ({
      Authorization: `Bearer ${device.token}`,
      ...(await asPerson(h, device.token, b.ownerUserId, { decides })),
    });
    // The device's word for who it is opens nothing.
    const claimed = { Authorization: `Bearer ${device.token}`, 'X-Acting-User': b.ownerUserId };
    expect((await call(claimed, 'GET', '/missed-repairs')).status).not.toBe(200);

    const path = `/missed-repairs/${item!.id}/decision`;
    const signedIn = await as(false);
    expect((await read(signedIn)).items).toHaveLength(1);
    const refused = await call(signedIn, 'POST', path, { verdict: 'true' });
    expect((await readError(refused)).error.code).toBe('DECISION_PIN_REQUIRED');
    expect((await call(await as(true), 'POST', path, { verdict: 'true' })).status).toBe(200);
  });

  test('an answer is kept with who gave it, frees the number, and can be taken back', async () => {
    const b = await business();
    const code = await sign(b);
    await send(code, report());
    const [item] = (await read(b.owner)).items;
    const decide = (verdict: string | null) =>
      call(b.owner, 'POST', `/missed-repairs/${item!.id}/decision`, { verdict });
    expect((await decide('unproven')).status).toBe(200);
    expect((await read(b.owner)).items[0]!.decision).toEqual({
      verdict: 'unproven',
      by: 'Bos T',
      at: h.clock.now(),
    });
    expect((await decide('true')).status).toBe(200);
    expect((await read(b.owner)).items[0]!.decision?.verdict).toBe('true');
    expect((await decide(null)).status).toBe(200);
    expect((await read(b.owner)).items[0]!.decision).toBeNull();
    // Answered long ago, it leaves the list.
    await decide('true');
    h.clock.advance(61 * DAY);
    const owner = await b.bearer(b.ownerUserId);
    expect((await read(owner)).items).toEqual([]);
  });
});

describe('beside a report', () => {
  test('its likely servisan: the same number first, then the likest phone, of that store and time', async () => {
    h.clock.set(storeDayBounds(h.clock.now()).start + 12 * 3_600_000);
    const b = await business();
    const now = h.clock.now();
    const sameNumber = await servisan(b, { at: now - 90 * DAY, phone: '081248001234' });
    const alike = await servisan(b, { at: now - 3 * DAY, model: 'Galaxy A14' });
    const unlike = await servisan(b, { at: now - DAY, model: 'Galaxy S9' });
    await servisan(b, { at: now - 20 * DAY, model: 'Galaxy A14' });
    await servisan(b, { at: now - DAY, storeId: b.storeB, model: 'Galaxy A14' });

    const code = await sign(b);
    await send(code, report({ when: 'thisWeek' }));
    const [item] = (await read(b.owner)).items;
    if (item?.kind !== 'report') throw new Error('no report');
    expect(item.servisan.map((s) => [s.id, s.sameNumber])).toEqual([
      [sameNumber, true],
      [alike, false],
      [unlike, false],
    ]);
  });
});

test('a phone Cek HP found without a slip waits for the same owner', async () => {
  const b = await business();
  const id = nextId();
  await h.idb.db
    .insertInto('repairUnlistedPhones')
    .values({
      id,
      tenantId: b.tenantId,
      storeId: b.storeB,
      what: 'Redmi hitam, layar retak',
      mediaId: nextId(),
      foundBy: b.ownerUserId,
      foundAt: h.clock.now(),
    })
    .execute();
  expect((await read(b.owner)).items).toEqual([
    {
      kind: 'phone',
      id,
      storeId: b.storeB,
      storeName: 'T B',
      at: h.clock.now(),
      what: 'Redmi hitam, layar retak',
      foundBy: 'Bos T',
      hasPhoto: true,
      decision: null,
    },
  ]);
  // Its photo is still on its way from the store's device.
  expect((await call(b.owner, 'GET', `/missed-repairs/${id}/photo`)).status).toBe(404);
  const decided = await call(b.owner, 'POST', `/missed-repairs/${id}/decision`, {
    verdict: 'true',
  });
  expect(decided.status).toBe(200);
});

describe('fewer servisan than usual', () => {
  const usual = (n: number) => Array.from({ length: USUAL_WEEKS }, () => n);

  test('a busy store shows below 70%, a quiet one below 60%, a new one never', () => {
    expect(wellBelowUsual(90, usual(130))).toBe(130);
    expect(wellBelowUsual(91, usual(130))).toBeNull();
    expect(wellBelowUsual(16, usual(28))).toBe(28);
    expect(wellBelowUsual(18, usual(28))).toBeNull();
    // So few that a week with one is nothing unusual.
    expect(wellBelowUsual(1, usual(4))).toBeNull();
    expect(wellBelowUsual(0, [0, ...usual(28).slice(1)])).toBeNull();
  });

  test('counts full store days, says when devices are behind, and skips a planned closure', async () => {
    const today = storeDayBounds(h.clock.now()).start;
    h.clock.set(today + 10 * 3_600_000);
    const b = await business();
    for (let day = 1; day <= 63; day += 1) {
      const count = day <= 7 ? (day === 1 ? 5 : 1) : 4;
      for (let n = 0; n < count; n += 1) await servisan(b, { at: today - day * DAY + n + 1 });
    }
    // Today is not over, so it says nothing yet.
    await servisan(b, { at: today + 1 });
    const device = await seedDevice(h, { tenantId: b.tenantId, storeId: b.storeA });
    await h.idb.db
      .updateTable('devices')
      .set({ lastSyncAt: today - 2 * DAY })
      .where('id', '=', device.deviceId)
      .execute();
    expect((await read(b.owner)).fewer).toEqual([
      {
        storeId: b.storeA,
        storeName: 'T A',
        count: 11,
        usual: 28,
        behindSince: today - 2 * DAY,
      },
    ]);

    const closed = new Date(today - 3 * DAY + 9 * 3_600_000).toISOString().slice(0, 10);
    await h.idb.db
      .insertInto('repairStoreClosures')
      .values({
        id: nextId(),
        tenantId: b.tenantId,
        storeId: b.storeA,
        fromDay: closed,
        toDay: closed,
        note: '',
        createdBy: b.ownerUserId,
        createdAt: today - 10 * DAY,
      })
      .execute();
    expect((await read(b.owner)).fewer).toEqual([]);
  });
});
