// Model suggestions at intake: the downloaded catalog found with typos and maker codes, models
// learned from this store's intakes, and the warm index following both kinds of change.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

import { afterEach, expect, test } from 'vitest';

import { catalogKeys, phoneKey, samePhone } from '../src/repair/device-models.js';
import { PHONE_MODELS_TABLE } from '../src/repair/index.js';

import { intake, openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

interface CatalogEntry {
  id: number;
  brand: string;
  name: string;
  kind?: string;
  announcedYear?: number | null;
  modelCodes?: string;
  photoSha256?: string | null;
  specs?: string;
}

let revision = 0;

/** What the catalog download does: write rows, then report the table changed. */
async function download(h: RepairHarness, entries: readonly CatalogEntry[]): Promise<void> {
  for (const entry of entries) {
    revision += 1;
    await h.db
      .insertInto('phoneModels')
      .values({
        kind: 'phone',
        announcedYear: null,
        modelCodes: '',
        photoSha256: null,
        revision,
        ...entry,
      })
      .execute();
  }
  h.engine.invalidation.emit(new Set([PHONE_MODELS_TABLE]));
}

const CATALOG: CatalogEntry[] = [
  {
    id: 12824,
    brand: 'Samsung',
    name: 'Galaxy A55',
    announcedYear: 2024,
    modelCodes: 'SM-A556B, SM-A556E',
    photoSha256: 'a'.repeat(64),
    specs: JSON.stringify({
      chipset: 'Exynos 1480 (4 nm)',
      colors: 'Awesome Iceblue, Awesome Navy',
    }),
  },
  { id: 12000, brand: 'Samsung', name: 'Galaxy A54', announcedYear: 2023, specs: '{"bogus":1}' },
  { id: 12010, brand: 'Infinix', name: 'Note 40', announcedYear: 2024 },
  { id: 12011, brand: 'Tecno', name: 'Note 40', announcedYear: 2024 },
  { id: 12600, brand: 'Xiaomi', name: 'Redmi Note 13', announcedYear: 2023 },
  { id: 13000, brand: 'Apple', name: 'iPhone 16', announcedYear: 2024 },
];

async function suggest(h: RepairHarness, text: string) {
  return (await h.query('searchDeviceModels', { text }, h.cashierId)).rows;
}

test('catalog models are found despite typos and by maker code, with their photo', async () => {
  const h = await openRepairHarness(501);
  open.push(h);
  await download(h, CATALOG);

  const rows = await suggest(h, 'samsng a55');
  expect(rows[0]).toEqual({
    key: 'c:12824',
    brand: 'Samsung',
    model: 'Galaxy A55',
    kind: 'phone',
    announcedYear: 2024,
    photo: { modelId: 12824, sha256: 'a'.repeat(64) },
    specs: {},
    learned: false,
  });
  expect((await suggest(h, 'redmi note13'))[0]).toMatchObject({ model: 'Redmi Note 13' });
  expect((await suggest(h, 'A556'))[0]).toMatchObject({ key: 'c:12824' });
  expect((await suggest(h, 'iphon 16'))[0]).toMatchObject({ brand: 'Apple', model: 'iPhone 16' });
  expect(await suggest(h, 'zzzz qqqq')).toEqual([]);
});

test('a model taken in once is suggested afterwards, unless the catalog already has it', async () => {
  const h = await openRepairHarness(502);
  open.push(h);
  await download(h, CATALOG);
  // Warm the index before the intakes, so they reach it as changes, not a reload.
  expect(await suggest(h, 'evercoss')).toEqual([]);

  await h.run(
    'openTicket',
    intake(h, {
      device: { brand: 'Evercoss', model: 'Xtream 1 Plus', color: 'Hitam', imei: null },
    }),
    h.cashierId,
  );
  await h.run(
    'openTicket',
    intake(h, { device: { brand: 'samsung', model: 'A55', color: 'Biru', imei: null } }),
    h.cashierId,
  );

  expect(await suggest(h, 'evercos xtream')).toEqual([
    {
      key: 'l:["Evercoss","Xtream 1 Plus"]',
      brand: 'Evercoss',
      model: 'Xtream 1 Plus',
      kind: null,
      announcedYear: null,
      photo: null,
      specs: {},
      learned: true,
    },
  ]);
  // "samsung A55" is the catalog's Galaxy A55: suggested once, as the catalog model.
  const a55 = (await suggest(h, 'samsung a55')).filter((row) => /a55/i.test(row.model));
  expect(a55.map((row) => row.key)).toEqual(['c:12824']);
});

test('a ticket stores a catalog model the catalog way, however it was typed', async () => {
  const h = await openRepairHarness(508);
  open.push(h);
  await download(h, CATALOG);
  const model = async (device: { brand: string; model: string }) => {
    const { ticketId } = (await h.run(
      'openTicket',
      intake(h, { device: { ...device, color: 'Biru', imei: null } }),
      h.cashierId,
    )) as { ticketId: string };
    const row = (await h.query('getTicket', { ticketId }, h.cashierId)).rows[0]!;
    return `${row.deviceBrand} ${row.deviceModel}`;
  };

  expect(await model({ brand: 'Samsung', model: 'A55' })).toBe('Samsung Galaxy A55');
  expect(await model({ brand: 'samsung', model: 'galaxy-a55' })).toBe('Samsung Galaxy A55');
  expect(await model({ brand: 'Samsung', model: 'Galaxy A55' })).toBe('Samsung Galaxy A55');
  // Not in the catalog, or only close to a model in it: kept as typed.
  expect(await model({ brand: 'Samsung', model: 'A5' })).toBe('Samsung A5');
  expect(await model({ brand: 'Evercoss', model: 'Xtream 1 Plus' })).toBe('Evercoss Xtream 1 Plus');
});

test('a catalog download reaches a warm index', async () => {
  const h = await openRepairHarness(503);
  open.push(h);
  expect(await suggest(h, 'galaxy a55')).toEqual([]);
  await download(h, CATALOG);
  expect((await suggest(h, 'galaxy a55'))[0]).toMatchObject({ key: 'c:12824' });
});

test('a ticket finds its catalog model only by an exact spelling, for its photo', async () => {
  const h = await openRepairHarness(504);
  open.push(h);
  await download(h, CATALOG);
  const find = async (brand: string, model: string) =>
    (await h.query('findDeviceModel', { brand, model }, h.cashierId)).rows.map((r) => r.key);

  expect(await find('Samsung', 'Galaxy A55')).toEqual(['c:12824']);
  expect(await find('samsung', 'A55')).toEqual(['c:12824']);
  expect(await find('SAMSUNG', 'galaxy-a55')).toEqual(['c:12824']);
  expect(await find('Samsung', 'A5')).toEqual([]);
  expect(await find('Samsung', '')).toEqual([]);
});

test('without a brand, a model name that names one catalog model finds it, for the brand', async () => {
  const h = await openRepairHarness(506);
  open.push(h);
  await download(h, CATALOG);
  const find = async (model: string) =>
    (await h.query('findDeviceModel', { brand: '', model }, h.cashierId)).rows;

  expect((await find('Galaxy A55')).map((r) => r.brand)).toEqual(['Samsung']);
  expect((await find('samsung a55')).map((r) => r.key)).toEqual(['c:12824']);
  expect((await find('iphone 16')).map((r) => r.brand)).toEqual(['Apple']);
  // Two brands sell a "Note 40": not one model, so no brand is guessed.
  expect(await find('Note 40')).toEqual([]);
  expect(await find('Galaxy A5')).toEqual([]);
});

test('the found model carries its specs, and a spec sheet that does not parse reads as none', async () => {
  const h = await openRepairHarness(507);
  open.push(h);
  await download(h, CATALOG);
  const specs = async (brand: string, model: string) =>
    (await h.query('findDeviceModel', { brand, model }, h.cashierId)).rows[0]!.specs;

  expect(await specs('Samsung', 'Galaxy A55')).toEqual({
    chipset: 'Exynos 1480 (4 nm)',
    colors: 'Awesome Iceblue, Awesome Navy',
  });
  expect(await specs('Samsung', 'Galaxy A54')).toEqual({});
});

test('only staff who take in devices get suggestions', async () => {
  const h = await openRepairHarness(505);
  open.push(h);
  await download(h, CATALOG);
  await expect(h.query('searchDeviceModels', { text: 'a55' }, h.technicianId)).rejects.toThrow();
});

test('a phone is itself however it is written, and never a phone with a name like it', () => {
  const phone = (brand: string, model: string) => ({ brand, model });
  for (const [one, same] of [
    [phone('Samsung', 'Galaxy A14'), phone('samsung', 'A-14')],
    [phone('Samsung', 'Galaxy A14'), phone('Samsung', 'Samsung A14')],
    [phone('Apple', 'iPhone 13'), phone('Apple', '13')],
    [phone('Apple', 'iPhone 13'), phone('', 'iphone 13')],
    [phone('Xiaomi', 'Redmi Note 10'), phone('', 'Redmi Note 10')],
    [phone('Xiaomi', 'Redmi Note 10'), phone('Redmi', 'Note 10')],
    [phone('Samsung', 'Galaxy S10+'), phone('Samsung', 's10 plus')],
    [phone('Samsung', 'Galaxy S10+'), phone('Samsung', 'S10plus')],
    [phone('Xiaomi', 'Redmi Note 13 Pro+ 5G'), phone('Redmi', 'Note 13 Pro+5G')],
    [phone('Vivo', 'Y3 4GB+64GB'), phone('Vivo', 'Y3 (4GB 64GB)')],
  ] as const) {
    expect(samePhone(one, same), same.model).toBe(true);
  }
  for (const [one, other] of [
    [phone('Xiaomi', 'Redmi 12'), phone('Xiaomi', '12')],
    [phone('Xiaomi', 'Redmi Note 12'), phone('Xiaomi', 'Poco Note 12')],
    [phone('Samsung', 'A5'), phone('Oppo', 'A5')],
    [phone('Samsung', 'Galaxy Tab A8'), phone('Samsung', 'Galaxy A8')],
    [phone('Samsung', 'Galaxy S10+'), phone('Samsung', 'Galaxy S10')],
    [phone('Xiaomi', 'Redmi Note 13 Pro+'), phone('Xiaomi', 'Redmi Note 13 Pro')],
    [phone('', ''), phone('', '')],
  ] as const) {
    expect(samePhone(one, other), other.model).toBe(false);
  }
});

test('the model that is exactly the name wins over one that only ends like it', async () => {
  const h = await openRepairHarness(431);
  open.push(h);
  await download(h, [
    { id: 1, brand: 'Xiaomi', name: 'Redmi 12', announcedYear: 2023 },
    { id: 2, brand: 'Xiaomi', name: '12', announcedYear: 2021 },
  ]);
  const found = await h.query('findDeviceModel', { brand: 'Xiaomi', model: '12' }, h.cashierId);
  expect(found.rows).toMatchObject([{ model: '12' }]);
});

const PLUS: CatalogEntry[] = [
  { id: 1, brand: 'Samsung', name: 'Galaxy S10', announcedYear: 2019, photoSha256: 'a'.repeat(64) },
  {
    id: 2,
    brand: 'Samsung',
    name: 'Galaxy S10+',
    announcedYear: 2019,
    photoSha256: 'b'.repeat(64),
  },
];

test('the picker offers the S10 and the S10+ apart, each with its own photo', async () => {
  const h = await openRepairHarness(432);
  open.push(h);
  await download(h, PLUS);
  const names = async (text: string) => (await suggest(h, text)).map((row) => row.model);
  // Searching stays forgiving: "s10" finds both, and the Plus is found however it is typed.
  expect([...(await names('samsung s10'))].sort()).toEqual(['Galaxy S10', 'Galaxy S10+']);
  for (const text of ['s10+', 's10 plus', 's10plus', 'galaxy s10+']) {
    expect((await names(text))[0], text).toBe('Galaxy S10+');
  }
  const photo = async (model: string) =>
    (await h.query('findDeviceModel', { brand: 'Samsung', model }, h.cashierId)).rows[0]?.photo
      ?.modelId;
  expect(await photo('Galaxy S10')).toBe(1);
  expect(await photo('Galaxy S10+')).toBe(2);
  expect(await photo('s10 plus')).toBe(2);
});

test('no "+" in the shipped phone catalog makes two phones one', () => {
  const file = new URL('../../../apps/server/seed/phone-catalog.ndjson.gz', import.meta.url);
  const phones = gunzipSync(readFileSync(file))
    .toString()
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as { type: string; brand: string; name: string })
    .filter((row) => row.type !== 'brand');
  const plus = phones.filter((row) => /\+|plus/i.test(row.name));
  expect(plus.length).toBeGreaterThan(400);
  for (const key of [
    (row: { brand: string; name: string }) => phoneKey(row.brand, row.name),
    (row: { brand: string; name: string }) => catalogKeys(row.brand, row.name)[0]!,
  ]) {
    const byKey = new Map<string, Set<string>>();
    for (const row of phones) {
      byKey.set(key(row), (byKey.get(key(row)) ?? new Set()).add(row.name));
    }
    const shared = plus.map((row) => [...byKey.get(key(row))!]).filter((names) => names.length > 1);
    expect(shared).toEqual([]);
  }
});
