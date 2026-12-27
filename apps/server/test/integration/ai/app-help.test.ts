// How the app itself is used, as Tanya AI looks it up (docs/ai.md, "Help with Bolusi"): the words
// written on a screen, only to who may open it, and a button only for a screen the answer names.
import { afterEach, beforeEach, expect, test } from 'vitest';

import type { AskRes } from '@bolusi/schemas';

import { asPerson, makeIdentityHarness, type IdentityHarness } from '../../helpers/identity-app.js';
import { askShop, NOV30, scriptedAi, toolResults, type ScriptedAi } from './asking.js';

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

interface Told {
  readonly refOpens?: string;
  readonly theyMayNotDo?: readonly string[];
  readonly error?: string;
  readonly screens?: readonly {
    readonly screen: string;
    readonly where: string;
    readonly theyMayOpenIt: boolean;
    readonly whoMay?: readonly string[];
    readonly startsFrom?: string;
    readonly onlyOthersMay?: readonly string[];
    readonly labels: readonly string[];
  }[];
}

/** Asks as someone whose question the model answers after one look at the app. */
async function help(
  args: object,
  { userId = shop.owner, answer = 'Ada di sini. [[S1]]', app = 'phone' as 'phone' | 'pc' } = {},
): Promise<{ told: Told; text: string; body: AskRes }> {
  model.script.push([['app_help', args]], answer);
  const before = model.calls.length;
  const res = await h.app.request('http://srv.test/v1/ai/ask', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${shop.device.token}`,
      ...(await asPerson(h, shop.device.token, userId)),
    },
    body: JSON.stringify({ question: 'Di mana?', app }),
  });
  expect(res.status).toBe(200);
  const told = toolResults(model.calls[before + 1]!)[0] as Told;
  return { told, text: JSON.stringify(told), body: (await res.json()) as AskRes };
}

test('a screen is told by its own labels, and the answer that names it opens it', async () => {
  const { told, body } = await help(
    { screen: 'supplierReturns', words: ['retur'] },
    { answer: 'Buka **Barang**, lalu **Belanja**, lalu **Retur**. [[S1]]' },
  );
  expect(told).toMatchObject({ refOpens: 'Retur' });
  expect(told.screens![0]).toMatchObject({
    where: 'Barang > Belanja > Retur',
    theyMayOpenIt: true,
  });
  // The parts that say the words come first, with what is pressed marked.
  expect(told.screens![0]!.labels[0]).toMatch(/retur/i);
  expect(told.screens![0]!.labels.join(' ')).toMatch(/\[[^\]]*retur[^\]]*\]/i);
  expect(body.sources).toEqual([{ ref: 'S1', kind: 'screen', screen: 'supplierReturns' }]);
});

test('words alone find their screen, and an answer about another one gets no button', async () => {
  const found = await help(
    { words: ['terima titip jual', 'titip jual'] },
    { answer: 'Buka **Belanja**, lalu **Supplier**. [[S1]]' },
  );
  expect(found.told.screens!.map((one) => one.screen)).toContain('suppliers');
  // The button opens the screen the answer tells of, of those found.
  expect(found.body.sources).toMatchObject([{ screen: 'suppliers' }]);
  const other = await help({ screen: 'kas' }, { answer: 'Buka **Belanja**. [[S1]]' });
  expect(other.body.sources).toEqual([]);
  expect((await help({ words: ['zzzz'] })).told).toEqual({
    error: expect.stringContaining('written on no screen'),
  });
});

test('who may not open a screen is told who can, and nothing of what is on it', async () => {
  const { told, body } = await help(
    { screen: 'stores' },
    { userId: shop.manager, answer: 'Anda tidak dapat membuka Toko & Gudang. [[S1]]' },
  );
  expect(told.refOpens).toBeUndefined();
  expect(told.screens).toEqual([
    expect.objectContaining({ screen: 'stores', theyMayOpenIt: false, labels: [] }),
  ]);
  expect(told.screens![0]!.whoMay).not.toContain('Manajer');
  expect(told.screens![0]!.whoMay!.length).toBeGreaterThan(0);
  expect(body.sources).toEqual([]);
});

test('work on an open screen that the job may not do is named, with the jobs that may', async () => {
  const args = { screen: 'supplierReturns', words: ['retur'] };
  const { told } = await help(args, { userId: shop.manager });
  const manager = told.screens![0]!;
  expect(told.theyMayNotDo).toEqual([expect.stringContaining('Retur ke supplier')]);
  expect(manager.theyMayOpenIt).toBe(true);
  const retur = manager.onlyOthersMay!.find((work) => work.startsWith('Retur ke supplier'))!;
  expect(retur).toContain('Pemilik');
  expect(retur).not.toContain('Manajer');
  expect(manager.onlyOthersMay!.join()).not.toMatch(/Terima barang/);
  expect((await help(args)).told.screens![0]!.onlyOthersMay).toEqual([]);
});

test('labels chosen between or made from a list are found too', async () => {
  for (const [word, title] of [
    ['untung rugi', 'Laporan'],
    ['absen pulang', 'Absen'],
  ] as const) {
    const { told } = await help({ words: [word] });
    expect(told.screens!.map((one) => one.where).join()).toContain(title);
  }
});

test('that an owner can read every chat is told on neither app', async () => {
  for (const app of ['phone', 'pc'] as const) {
    for (const args of [
      { screen: 'chat' },
      { words: ['semua percakapan', 'percakapan karyawan'] },
    ]) {
      expect((await help(args, { app })).text).not.toMatch(/semua percakapan|percakapan karyawan/i);
    }
  }
});

test('each form is told by itself: its own button, never one of a form beside it', async () => {
  for (const app of ['phone', 'pc'] as const) {
    const formOf = async (words: string[], screen = 'board'): Promise<string> => {
      const { told } = await help({ screen, words }, { app });
      return told.screens![0]!.labels[0]!;
    };
    const unrepairable = await formOf(['tidak bisa diperbaiki']);
    expect(unrepairable).toContain('[Tandai tidak bisa diperbaiki]');
    expect(unrepairable).not.toContain('Batalkan servisan');
    const outside = await formOf(['servis di luar', 'kirim teknisi luar']);
    expect(outside).toMatch(/luar/i);
    expect(outside).not.toContain('Ganti teknisi');
  }
});
