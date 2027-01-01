// The Kas surface over a real runtime: the drawer's figure, Tutup kas with its difference, an
// owner settling it, cash out with a reason, and a customer paying a debt from the unpaid list.
import idMoneyCatalog from '@bolusi/modules/money/i18n/id.json';
import enMoneyCatalog from '@bolusi/modules/money/i18n/en.json';
import {
  MoneyRuntimeProvider,
  OpenFirstProvider,
  registerMoneyCatalog,
  type MoneyRuntime,
} from '@bolusi/modules/money/screens';
import type { KasOpenTarget, MoneyEntryRow } from '@bolusi/modules/money';
import type { PlaceOpen } from '@bolusi/modules/screen-kit';
import { moneyRuntimeOf } from '@bolusi/modules/repair/screens';
import { afterEach, describe, expect, test } from 'vitest';
import { formatMoney } from '@bolusi/i18n';

import {
  accessoriesBack,
  ensureRepairCatalog,
  intake,
  openRepairScreenHarness,
  press,
  render,
  repairRuntimeFor,
  settle,
  text,
  type,
  USER_NAMES,
  waitUntil,
  type RepairHarness,
  type RenderResult,
} from '../../../test/repair-support.js';

import { FontScaleProvider } from '@bolusi/ui';

import { __windowMetrics } from '../../../test/doubles/react-native.js';
import { KasHome } from './KasHome.js';

/** Text as read, a kept-whole phrase's no-break spaces as plain ones. */
const plain = (shown: string): string => shown.replace(/\u00a0/g, ' ');

let h: RepairHarness | null = null;
afterEach(async () => {
  await h?.close();
  h = null;
});

/** Kas as `userId` sees it, live on the same runtime the repair screens use. */
function moneyRuntimeFor(harness: RepairHarness, userId: string): MoneyRuntime {
  const repair = repairRuntimeFor(harness, userId);
  return moneyRuntimeOf(repair, (id) => (id === harness.cashierId ? USER_NAMES.cashier : null));
}

function kasHome(
  harness: RepairHarness,
  userId: string,
  now: number,
  open?: PlaceOpen<KasOpenTarget>,
): React.JSX.Element {
  return (
    <FontScaleProvider>
      <KasHome
        runtime={moneyRuntimeFor(harness, userId)}
        now={() => now}
        syncChip={null}
        avatar={null}
        open={open}
      />
    </FontScaleProvider>
  );
}

async function mount(harness: RepairHarness, userId: string): Promise<RenderResult> {
  ensureRepairCatalog();
  registerMoneyCatalog({ id: idMoneyCatalog, en: enMoneyCatalog });
  // The board's "today" is the harness clock's day: every op it writes lands on it.
  const latest = await harness.db
    .selectFrom('moneyEntries')
    .select('createdAt')
    .orderBy('createdAt', 'desc')
    .executeTakeFirst();
  const now = latest === undefined ? harness.now() : Number(latest.createdAt);
  const screen = render(kasHome(harness, userId, now));
  await settle();
  return screen;
}

/**
 * What should be in the drawer, as the book says. The counter counts blind and is not shown it
 * (Joseph, 2026-10-31), so tests that run as the counter read it from the book.
 */
async function drawerFigure(harness: RepairHarness): Promise<string> {
  const { rows } = await harness.moneyQuery('cashDrawer', {}, harness.storeOwnerId);
  return formatMoney((rows[0] as { expected: number }).expected);
}

/** Change money put in, so the drawer holds something to count. */
async function float(harness: RepairHarness, amount: number): Promise<void> {
  await harness.money('moveCash', { kind: 'float', amount, reason: 'Modal' }, harness.cashierId);
}

describe('the drawer', () => {
  test('the counter counts blind, checks it, may count once more, and the owner gets the difference', async () => {
    h = await openRepairScreenHarness(5401);
    await float(h, 100_000);
    const screen = await mount(h, h.cashierId);
    // Neither Kas nor the count shows the counter what should be in the drawer.
    expect(screen.query('money.kas.expected')).toBeNull();
    expect(text(screen, 'money.kas.lastCount')).toBe('Kas belum dibuka hari ini');
    // A drawer with no figure says why behind the header's help, never in a row of the page.
    await press(screen, 'money.kas.help');
    expect(text(screen, 'money.kas.helpText')).toBe('Hitung uang di laci kas saat tutup kas.');
    expect(screen.query('money.kas.blindHint')).toBeNull();

    await press(screen, 'money.kas.count');
    expect(screen.query('money.count.expected')).toBeNull();
    type(screen, 'money.count.counted', '95000');
    await settle();
    expect(screen.query('money.count.difference')).toBeNull();
    expect(text(screen, 'money.count.primary')).toContain('Cek hitungan');
    await press(screen, 'money.count.primary');
    // Checked: it says only that the count is off, and it may be counted once more.
    expect(text(screen, 'money.count.outcome')).toContain('Tidak pas');
    expect(screen.query('money.count.expected')).toBeNull();
    expect(screen.query('money.count.difference')).toBeNull();
    await press(screen, 'money.count.recount');
    expect(screen.query('money.count.outcome')).toBeNull();
    type(screen, 'money.count.counted', '95000');
    await settle();
    await press(screen, 'money.count.primary');
    expect(text(screen, 'money.count.outcome')).toContain('Tidak pas');
    // Once only.
    expect(screen.query('money.count.recount')).toBeNull();
    expect(text(screen, 'money.count.primary')).toContain('Simpan hitungan');
    // QA round F: a count that is off is saved with a reason, for the owner who settles it.
    expect(screen.all('money.count.primary')[0]!.props['disabled']).toBe(true);
    expect(text(screen, 'money.count')).toContain('Tulis alasan dulu.');
    expect(text(screen, 'money.count')).toContain('Alasan');
    type(screen, 'money.count.note', 'Uang kembalian kurang');
    await settle();
    await press(screen, 'money.count.primary');

    expect(text(screen, 'money.kas.lastCount')).toMatch(/^Sudah tutup kas pukul/);
    // The counter sees a difference waiting, not its size, and cannot settle it.
    expect(text(screen, 'money.kas.differences')).toContain('Menunggu pemilik');
    expect(text(screen, 'money.kas.differences')).toContain('Tidak pas');
    expect(text(screen, 'money.kas.differences')).not.toContain('Kurang');
  });

  test('opened, handed over and closed, each with one count', async () => {
    h = await openRepairScreenHarness(5411);
    const screen = await mount(h, h.cashierId);
    const count = async (button: string): Promise<void> => {
      await press(screen, button);
      type(screen, 'money.count.counted', '0');
      await settle();
      await press(screen, 'money.count.primary');
      if (screen.query('money.count.primary') !== null) await press(screen, 'money.count.primary');
    };
    expect(text(screen, 'money.kas.count')).toBe('Buka kas');
    await press(screen, 'money.kas.count');
    // Why it cannot be saved yet is said, not left to guess.
    expect(text(screen, 'money.count.primaryHint')).toBe('Isi jumlah uang di laci dulu.');
    await press(screen, 'money.count.back');
    await count('money.kas.count');
    expect(text(screen, 'money.kas.lastCount')).toMatch(/^Dibuka oleh Maria/);
    expect(text(screen, 'money.kas.count')).toBe('Tutup kas');
    await press(screen, 'money.kas.count.handover');
    expect(text(screen, 'money.count')).toContain('Ganti kasir');
    await press(screen, 'money.count.back');
    await count('money.kas.count.handover');
    expect(text(screen, 'money.kas.count')).toBe('Tutup kas');
    await count('money.kas.count');
    expect(text(screen, 'money.kas.lastCount')).toMatch(/^Sudah tutup kas pukul/);
    expect(text(screen, 'money.kas.count')).toBe('Hitung ulang');
    const { rows } = await h.moneyQuery('cashDrawer', {}, h.storeOwnerId);
    expect(
      (rows[0] as { counts: { shift: string }[] }).counts.map((one) => one.shift),
    ).toStrictEqual(['close', 'handover', 'open']);
  });

  test('an owner sees what should be in the drawer up front, and the difference as they type', async () => {
    h = await openRepairScreenHarness(5410);
    await float(h, 100_000);
    const screen = await mount(h, h.storeOwnerId);
    expect(text(screen, 'money.kas.expected')).toBe('Rp\u00A0100.000');
    // The figure is there, so no help explains its absence.
    expect(screen.query('money.kas.help')).toBeNull();
    await press(screen, 'money.kas.count');
    expect(text(screen, 'money.count.expected')).toBe('Rp\u00A0100.000');
    type(screen, 'money.count.counted', '95000');
    await settle();
    expect(text(screen, 'money.count.difference')).toBe('Kurang Rp\u00A05.000');
    expect(text(screen, 'money.count.primary')).toContain('Simpan hitungan');
  });

  test('an owner settles a difference with a reason, and the book matches the drawer', async () => {
    h = await openRepairScreenHarness(5402);
    await float(h, 100_000);
    await h.money('countCash', { counted: 95_000 }, h.cashierId);
    const screen = await mount(h, h.storeOwnerId);
    expect(text(screen, 'money.kas.differences')).toContain(USER_NAMES.cashier);

    const countId = (
      (await h.moneyQuery('cashDrawer', {}, h.storeOwnerId)).rows[0] as {
        counts: { id: string }[];
      }
    ).counts[0]!.id;
    await press(screen, `money.kas.difference.${countId}`);
    expect(text(screen, 'money.settle.difference')).toBe('Kurang Rp\u00A05.000');
    expect(screen.all('money.settle.primary')[0]!.props['disabled']).toBe(true);
    type(screen, 'money.settle.reason', 'Salah kembalian');
    await settle();
    await press(screen, 'money.settle.primary');

    expect(screen.query('money.kas.differences')).toBeNull();
    expect(text(screen, 'money.kas.expected')).toBe('Rp\u00A095.000');
  });

  test('a newer count while the owner reads closes the settle step to the older difference', async () => {
    h = await openRepairScreenHarness(5409);
    await float(h, 100_000);
    // Each count says why it is short, so neither is a check left open.
    await h.money('countCash', { counted: 95_000, note: 'Kurang' }, h.cashierId);
    const screen = await mount(h, h.storeOwnerId);
    const countId = (
      (await h.moneyQuery('cashDrawer', {}, h.storeOwnerId)).rows[0] as {
        counts: { id: string }[];
      }
    ).counts[0]!.id;
    await press(screen, `money.kas.difference.${countId}`);
    // What the counter wrote is named, apart from the reason asked for under it.
    expect(text(screen, 'money.settle.note')).toBe('Catatan: Kurang');
    type(screen, 'money.settle.reason', 'Salah kembalian');
    await settle();
    expect(screen.all('money.settle.primary')[0]!.props['disabled']).toBe(false);

    // The Manajer recounts: a blind counter's own next count would have to follow the first as a check.
    await h.money('countCash', { counted: 95_000, note: 'Kurang' }, h.managerId);
    await settle();
    expect(screen.all('money.settle.primary')[0]!.props['disabled']).toBe(true);
    expect(text(screen, 'money.settle.primaryHint')).toBe(
      'Selisih ini sudah diselesaikan atau ada hitungan yang lebih baru.',
    );
  });

  test('cash out of the drawer needs a reason, a store cost its receipt, and shows with today’s moves', async () => {
    h = await openRepairScreenHarness(5403);
    await float(h, 100_000);
    const screen = await mount(h, h.cashierId);
    await press(screen, 'money.kas.moveOut');
    await press(screen, 'money.move.kind.expense');
    type(screen, 'money.move.amount', '20000');
    await settle();
    expect(text(screen, 'money.move.primaryHint')).toBe('Isi keterangan.');
    type(screen, 'money.move.reason', 'Bensin');
    await settle();
    // A cost is filed under one of the business's categories, or "Lainnya".
    expect(text(screen, 'money.move.primaryHint')).toBe('Pilih kategori.');
    // A cashier is not offered other money in.
    expect(screen.query('money.move.kind.income')).toBeNull();
    await press(screen, 'money.move.category.transport');
    // A store cost waits on its receipt photo, said beside the button: the tile may be out of view.
    expect(text(screen, 'money.move.primaryHint')).toBe('Ambil foto nota dulu.');
    await press(screen, 'money.move.receipt.press');
    await press(screen, 'money.move.primary');

    expect(await drawerFigure(h)).toBe('Rp\u00A080.000');
    expect(plain(text(screen, 'money.kas.moves'))).toContain('Biaya toko');
    expect(plain(text(screen, 'money.kas.moves'))).toContain('Bensin & transportasi');
    expect(text(screen, 'money.kas.moves')).toContain('Bensin');
    expect(text(screen, 'money.kas.moves')).toContain('\u2212Rp\u00A020.000');
  });

  test('an owner records other money in, filed under its category', async () => {
    h = await openRepairScreenHarness(5404);
    await float(h, 100_000);
    const screen = await mount(h, h.storeOwnerId);
    await press(screen, 'money.kas.moveIn');
    await press(screen, 'money.move.kind.income');
    type(screen, 'money.move.amount', '15000');
    type(screen, 'money.move.reason', 'LCD bekas');
    await press(screen, 'money.move.category.scrap');
    await settle();
    await press(screen, 'money.move.primary');

    expect(await drawerFigure(h)).toBe('Rp\u00A0115.000');
    expect(plain(text(screen, 'money.kas.moves'))).toContain('Uang masuk lain');
    expect(plain(text(screen, 'money.kas.moves'))).toContain('Jual barang bekas');
    expect(text(screen, 'money.kas.moves')).toContain('+Rp\u00A015.000');
  });

  test('cash out stops at what the drawer holds, for an owner', async () => {
    h = await openRepairScreenHarness(5409);
    await float(h, 700_000);
    const screen = await mount(h, h.storeOwnerId);
    await press(screen, 'money.kas.moveOut');
    await press(screen, 'money.move.kind.withdrawal');
    type(screen, 'money.move.amount', '900000');
    type(screen, 'money.move.reason', 'Setor ke pemilik');
    await settle();
    expect(screen.all('money.move.primary')[0]!.props['disabled']).toBe(true);
    expect(text(screen, 'money.move.primaryHint')).toContain('Rp\u00A0700.000');
    type(screen, 'money.move.amount', '700000');
    await settle();
    await press(screen, 'money.move.primary');
    expect(await drawerFigure(h)).toBe('Rp\u00A00');
  });

  // QA: a refusal just above the drawer told a blind counter its figure, a try at a time.
  test('someone who counts blind is not stopped at the drawer, and sees no takings total', async () => {
    h = await openRepairScreenHarness(5411);
    await float(h, 700_000);
    const screen = await mount(h, h.cashierId);
    expect(screen.query('money.kas.in')).toBeNull();
    await press(screen, 'money.kas.moveOut');
    await press(screen, 'money.move.kind.withdrawal');
    type(screen, 'money.move.amount', '700001');
    type(screen, 'money.move.reason', 'Setor ke pemilik');
    await settle();
    expect(screen.all('money.move.primary')[0]!.props['disabled']).toBe(false);
    expect(screen.query('money.move.primaryHint')).toBeNull();
  });

  // QA: a system font size change sent the phone back to the board and dropped the open form.
  test('a system font size change keeps the open form and what is typed in it', async () => {
    h = await openRepairScreenHarness(5410);
    const screen = await mount(h, h.cashierId);
    await press(screen, 'money.kas.moveOut');
    await press(screen, 'money.move.kind.expense');
    type(screen, 'money.move.amount', '20000');
    type(screen, 'money.move.reason', 'Bensin');
    await settle();
    // The native node itself: the test renderer's wrappers are not kept across updates.
    const firstText = (): unknown =>
      screen.container.queryAll((n) => n.type === 'Text')[0]?.unstable_fiber?.stateNode;
    const textBefore = firstText();

    try {
      __windowMetrics.fontScale = 1.3;
      screen.rerender(kasHome(h, h.cashierId, Date.now()));
      await settle();
    } finally {
      __windowMetrics.fontScale = 1;
    }

    // Every text is drawn afresh at the new size, inside the same form.
    expect(firstText()).not.toBe(textBefore);
    expect(screen.query('money.move')).not.toBeNull();
    expect(screen.get('money.move.reason.field').props['value']).toBe('Bensin');
    expect(screen.get('money.move.amount.field').props['value']).toBe('20.000');
  });

  test('a bank deposit asks for an account the store does not have yet', async () => {
    h = await openRepairScreenHarness(5404);
    await float(h, 100_000);
    const screen = await mount(h, h.cashierId);
    await press(screen, 'money.kas.moveOut');
    await press(screen, 'money.move.kind.deposit');
    type(screen, 'money.move.amount', '20000');
    type(screen, 'money.move.reason', 'Setor BRI');
    await settle();
    expect(text(screen, 'money.move.primaryHint')).toBe(
      'Belum ada rekening toko. Minta pemilik menambahkannya.',
    );
  });

  test('a bank deposit goes into the store’s bank account, not its QRIS', async () => {
    h = await openRepairScreenHarness(5408);
    await float(h, 100_000);
    await h.money('saveAccount', { kind: 'qris', name: 'QRIS BCA' }, h.storeOwnerId);
    const { accountId } = (await h.money(
      'saveAccount',
      { kind: 'transfer', name: 'BRI toko' },
      h.storeOwnerId,
    )) as { accountId: string };
    const screen = await mount(h, h.cashierId);
    await press(screen, 'money.kas.moveOut');
    await press(screen, 'money.move.kind.deposit');
    // One bank account: nothing to choose.
    expect(screen.query('money.move.accounts')).toBeNull();
    type(screen, 'money.move.amount', '60000');
    type(screen, 'money.move.reason', 'Setor BRI');
    await settle();
    await press(screen, 'money.move.primary');

    expect(await drawerFigure(h)).toBe('Rp\u00A040.000');
    const deposit = await h.db
      .selectFrom('moneyEntries')
      .select(['account', 'amount'])
      .where('subKind', '=', 'deposit')
      .executeTakeFirstOrThrow();
    expect(deposit).toEqual({ account: `account:${accountId}`, amount: 60_000 });
  });

  test('a store cost opened from a servisan goes back to it, not to the board', async () => {
    h = await openRepairScreenHarness(5406);
    ensureRepairCatalog();
    registerMoneyCatalog({ id: idMoneyCatalog, en: enMoneyCatalog });
    let nav: { handleBack: () => boolean } | null = null;
    let returned = 0;
    const kas = (open: Parameters<typeof KasHome>[0]['open']) => (
      <KasHome
        runtime={moneyRuntimeFor(h!, h!.cashierId)}
        now={() => Date.now()}
        syncChip={null}
        avatar={null}
        open={open}
        onReturn={() => (returned += 1)}
        onRegisterSurfaceNav={(next) => {
          nav = next;
        }}
      />
    );
    const screen = render(
      kas({ nonce: 1, target: { kind: 'move', prefill: { amount: 70_000 } as never } }),
    );
    await settle();
    expect(screen.query('money.move')).not.toBeNull();
    nav!.handleBack();
    await settle();
    if (screen.query('money.move.discard.confirm') !== null) {
      await press(screen, 'money.move.discard.confirm');
    }
    expect(returned).toBe(1);
  });

  test('back in a step returns to the board, where Kas has no back of its own', async () => {
    h = await openRepairScreenHarness(5405);
    let nav: { handleBack: () => boolean } | null = null;
    ensureRepairCatalog();
    registerMoneyCatalog({ id: idMoneyCatalog, en: enMoneyCatalog });
    const screen = render(
      <KasHome
        runtime={moneyRuntimeFor(h, h.cashierId)}
        now={() => Date.now()}
        syncChip={null}
        avatar={null}
        onRegisterSurfaceNav={(next) => {
          nav = next;
        }}
      />,
    );
    await settle();
    expect(nav).toBeNull();
    await press(screen, 'money.kas.count');
    expect(screen.query('money.count')).not.toBeNull();
    expect(nav!.handleBack()).toBe(true);
    await settle();
    expect(screen.query('money.count')).toBeNull();
    expect(nav).toBeNull();
  });
  test('back from a half-typed count asks before dropping it', async () => {
    h = await openRepairScreenHarness(5410);
    let nav: { handleBack: () => boolean } | null = null;
    ensureRepairCatalog();
    registerMoneyCatalog({ id: idMoneyCatalog, en: enMoneyCatalog });
    const screen = render(
      <KasHome
        runtime={moneyRuntimeFor(h, h.cashierId)}
        now={() => Date.now()}
        syncChip={null}
        avatar={null}
        onRegisterSurfaceNav={(next) => {
          nav = next;
        }}
      />,
    );
    await settle();
    await press(screen, 'money.kas.count');
    type(screen, 'money.count.counted', '95000');
    await settle();

    expect(nav!.handleBack()).toBe(true);
    await settle();
    expect(screen.query('money.count.discard')).not.toBeNull();
    await press(screen, 'money.count.discard.cancel');
    // Still on the count, with what was typed.
    expect(screen.all('money.count.counted.field')[0]!.props['value']).toBe('95.000');

    await press(screen, 'money.count.back');
    await press(screen, 'money.count.discard.confirm');
    expect(screen.query('money.count')).toBeNull();
    expect(screen.query('money.kas')).not.toBeNull();
  });

  test('the first count of an empty drawer is its opening money: no reason, nothing to settle', async () => {
    h = await openRepairScreenHarness(5481);
    const screen = await mount(h, h.cashierId);
    await press(screen, 'money.kas.count');
    type(screen, 'money.count.counted', '5000000');
    await settle();
    await press(screen, 'money.count.primary');
    expect(text(screen, 'money.count.outcome')).toContain('Uang awal laci');
    expect(text(screen, 'money.count')).not.toMatch(/Tidak pas|Selisih|Tulis alasan/);
    // Typed wrong: put right before anything is saved.
    await press(screen, 'money.count.recount');
    type(screen, 'money.count.counted', '500000');
    await settle();
    await press(screen, 'money.count.primary');
    await press(screen, 'money.count.primary');
    expect(text(screen, 'money.kas.lastCount')).toMatch(/^Dibuka oleh Maria/);
    expect(screen.query('money.kas.differences')).toBeNull();
    expect(plain(text(screen, 'money.kas.moves'))).toContain('Uang awal laci');
    expect(text(screen, 'money.kas.moves')).not.toContain('Selisih');
    expect(await drawerFigure(h)).toBe('Rp\u00A0500.000');
  });

  test('with money moved before the first count, the owner confirms the opening money without a reason', async () => {
    h = await openRepairScreenHarness(5482);
    await float(h, 100_000);
    const { entryId } = (await h.money(
      'countCash',
      { counted: 600_000, note: 'Uang di laci' },
      h.cashierId,
    )) as { entryId: string };
    const screen = await mount(h, h.storeOwnerId);
    expect(plain(text(screen, 'money.kas.differences'))).toContain('Uang awal laci');
    expect(plain(text(screen, 'money.kas.differences'))).not.toMatch(/Lebih|Selisih/);
    await press(screen, `money.kas.difference.${entryId}`);
    expect(plain(text(screen, 'money.settle'))).toContain('Rp 500.000');
    expect(plain(text(screen, 'money.settle'))).toContain('tidak dihitung sebagai untung');
    await press(screen, 'money.settle.primary');
    expect(screen.query('money.kas.differences')).toBeNull();
    const booked = await h.db
      .selectFrom('moneyLines')
      .select(['account', 'credit'])
      .where('account', 'in', ['opening_balance', 'cash_over_short'])
      .execute();
    expect(booked).toEqual([{ account: 'opening_balance', credit: 500_000 }]);
  });

  test('an owner’s correction shows with today’s moves, so they explain the drawer', async () => {
    h = await openRepairScreenHarness(5411);
    await float(h, 100_000);
    const { entryId: countId } = (await h.money('countCash', { counted: 95_000 }, h.cashierId)) as {
      entryId: string;
    };
    await h.money(
      'adjustCash',
      { amount: -5_000, countId, reason: 'Salah kembalian' },
      h.storeOwnerId,
    );
    const screen = await mount(h, h.cashierId);
    expect(plain(text(screen, 'money.kas.moves'))).toContain('Selisih kas diselesaikan');
    expect(plain(text(screen, 'money.kas.moves'))).toContain('Salah kembalian');
    // Its size would tell the counter, who counts blind, what the drawer holds.
    expect(text(screen, 'money.kas.moves')).not.toContain('5.000');
    expect(await drawerFigure(h)).toBe('Rp\u00A095.000');
  });
});

describe('what customers owe', () => {
  test('a phone handed over unpaid is on the list, and the counter takes the payment', async () => {
    h = await openRepairScreenHarness(5406);
    // The store also takes transfers, so the counter picks each payment's method (round 2 QA, A11).
    await h.money('saveAccount', { kind: 'transfer', name: 'BCA' }, h.storeOwnerId);
    const { ticketId } = (await h.run('openTicket', intake(h), h.cashierId)) as {
      ticketId: string;
    };
    await h.run('startWork', { ticketId, beforePhotos: [h.photo(20)] }, h.technicianId);
    await h.run('markRepaired', { ticketId, afterPhotos: [h.photo(21)] }, h.technicianId);
    await h.run(
      'returnDevice',
      {
        ticketId,
        handoverPhoto: h.photo(7),
        signature: h.photo(8),
        payments: [],
        unpaidReason: 'Bayar Jumat',
        checklist: accessoriesBack(),
      },
      h.ownerId,
    );
    const screen = await mount(h, h.cashierId);
    const owed = text(screen, `money.kas.owed.${ticketId}.value`);
    expect(owed).toBe('Rp\u00A0750.000');
    // The customer, not only the servisan number, is who the counter looks for.
    expect(text(screen, `money.kas.owed.${ticketId}`)).toMatch(
      /^Yohanis Wenda.*-\u2060\d{4}\u00A0· Sejak\u00A0/,
    );

    await press(screen, `money.kas.owed.${ticketId}`);
    expect(text(screen, 'money.receive.owed')).toBe('Rp\u00A0750.000');
    expect(text(screen, 'money.receive')).toContain('Yohanis Wenda');
    // The method comes first, asked once in the bottom bar: no amount, no other method before it.
    expect(text(screen, 'money.receive.primaryHint')).toBe('Pilih metode pembayaran dulu.');
    expect(screen.query('money.receive.pay.line0.pick')).toBeNull();
    expect(screen.query('money.receive.pay.line0.amount')).toBeNull();
    expect(screen.query('money.receive.pay.add')).toBeNull();
    expect(screen.all('money.receive.primary')[0]!.props['disabled']).toBe(true);
    await press(screen, 'money.receive.pay.line0.method.cash');
    // Part of it today.
    type(screen, 'money.receive.pay.line0.amount', '500000');
    await settle();
    // A second line names no method before one is picked (QA round B); then take it away again.
    await press(screen, 'money.receive.pay.add');
    const removes = screen.all('money.receive.pay.line0.remove');
    expect(removes[0]!.props['accessibilityLabel']).toBe('Hapus pembayaran Tunai');
    const second = screen.all('money.receive.pay.line1.remove')[0]!;
    expect(second.props['accessibilityLabel']).toBe('Hapus pembayaran ini');
    await press(screen, 'money.receive.pay.line1.remove');
    expect(screen.query('money.receive.pay.line1.remove')).toBeNull();
    // Handed over exactly: no "Kembalian Rp\u00A00" (round 2 QA, F14); more shows the change.
    type(screen, 'money.receive.pay.line0.tendered', '500000');
    await settle();
    expect(screen.query('money.receive.pay.line0.change')).toBeNull();
    type(screen, 'money.receive.pay.line0.tendered', '550000');
    await settle();
    expect(text(screen, 'money.receive.pay.line0.change')).toBe('Rp\u00A050.000');
    expect(screen.query('money.receive.pay.line0.changeBig')).toBeNull();
    // QA round F: a zero too many shows in the warning colour and asks before it is saved.
    type(screen, 'money.receive.pay.line0.tendered', '5000000');
    await settle();
    expect(text(screen, 'money.receive.pay.line0.change')).toBe('Rp\u00A04.500.000');
    expect(text(screen, 'money.receive.pay.line0.changeBig')).toBe(
      'Kembalian besar. Cek lagi uang yang diterima.',
    );
    expect(text(screen, 'money.receive.primary')).toContain('Terima Rp\u00A0500.000');
    await press(screen, 'money.receive.primary');
    expect(text(screen, 'money.receive.changeCheck.title')).toBe(
      'Kembalian Rp\u00A04.500.000, sudah benar?',
    );
    await press(screen, 'money.receive.changeCheck.cancel');
    expect(screen.query('money.receive.changeCheck')).toBeNull();
    // Nothing was saved: the step is still open to put right.
    expect(screen.query('money.receive.primary')).not.toBeNull();
    type(screen, 'money.receive.pay.line0.tendered', '550000');
    await settle();
    await press(screen, 'money.receive.primary');

    expect(text(screen, `money.kas.owed.${ticketId}.value`)).toBe('Rp\u00A0250.000');
    // The counter counts blind, so today's takings are not added up for them.
    expect(screen.query('money.kas.in')).toBeNull();
    expect(await drawerFigure(h)).toBe('Rp\u00A0500.000');
  });

  test('money two devices may both have recorded is not handed back before an owner looked', async () => {
    h = await openRepairScreenHarness(5483);
    const { ticketId, ticketNumber } = (await h.run('openTicket', intake(h), h.cashierId)) as {
      ticketId: string;
      ticketNumber: string;
    };
    await h.run('startWork', { ticketId, beforePhotos: [h.photo(20)] }, h.technicianId);
    await h.run('markRepaired', { ticketId, afterPhotos: [h.photo(21)] }, h.technicianId);
    await h.run(
      'returnDevice',
      {
        ticketId,
        handoverPhoto: h.photo(7),
        signature: h.photo(8),
        payments: [],
        unpaidReason: 'Bayar Jumat',
        checklist: accessoriesBack(),
      },
      h.ownerId,
    );
    const payments: string[] = [];
    for (let n = 0; n < 2; n += 1) {
      const { entryIds } = (await h.money(
        'receivePayments',
        {
          document: { kind: 'repair.ticket', id: ticketId, label: ticketNumber },
          payments: [{ account: 'cash', amount: 750_000 }],
        },
        h.cashierId,
      )) as { entryIds: string[] };
      payments.push(entryIds[0]!);
    }
    await h.db
      .insertInto('conflicts')
      .values({
        id: '01920000-0000-7000-8000-000000000001',
        tenantId: h.tenantId,
        storeId: h.storeId,
        entityType: 'money_entry',
        entityId: payments[1]!,
        conflictKey: 'money.paid_twice',
        severity: 'significant',
        status: 'surfaced',
        opAId: '01920000-0000-7000-8000-000000000002',
        opBId: '01920000-0000-7000-8000-000000000003',
        detectedAt: 1,
      } as never)
      .execute();
    const screen = await mount(h, h.cashierId);
    expect(plain(text(screen, 'money.kas.owedBack'))).toContain('Mungkin satu pembayaran');
    expect(plain(text(screen, 'money.kas.owedBack'))).not.toContain('perlu dikembalikan');
    expect(screen.all(`money.kas.owedBack.${ticketId}`)[0]!.props['onPress']).toBeUndefined();
    // One of the two cancelled: nothing is owed back any more.
    await h.money(
      'voidPayment',
      { entryId: payments[1]!, reason: 'Tercatat dua kali' },
      h.storeOwnerId,
    );
    await settle();
    expect(screen.query('money.kas.owedBack')).toBeNull();
  });

  // Round 2 QA, F14: what went back read as a method's negative money in.
  test('money handed back today is its own line under money in, and the total is net', async () => {
    h = await openRepairScreenHarness(5408);
    const { ticketId } = (await h.run(
      'openTicket',
      intake(h, { downPayment: 200_000 }),
      h.cashierId,
    )) as {
      ticketId: string;
    };
    await h.money(
      'refund',
      {
        document: { kind: 'repair.ticket', id: ticketId, label: 'x' },
        account: 'cash',
        amount: 50_000,
        reason: 'Batal sebagian',
      },
      h.storeOwnerId,
    );
    const screen = await mount(h, h.storeOwnerId);
    expect(text(screen, 'money.kas.in.cash.value')).toBe('Rp\u00A0200.000');
    expect(text(screen, 'money.kas.in.refunded')).toContain('Dikembalikan ke pelanggan');
    expect(text(screen, 'money.kas.in.refunded.value')).toBe('\u2212Rp\u00A050.000');
    expect(text(screen, 'money.kas.in.total.value')).toBe('Rp\u00A0150.000');
  });

  test('more than what is owed cannot be taken', async () => {
    h = await openRepairScreenHarness(5407);
    const { ticketId } = (await h.run('openTicket', intake(h), h.cashierId)) as {
      ticketId: string;
    };
    await h.run('startWork', { ticketId, beforePhotos: [h.photo(20)] }, h.technicianId);
    await h.run('markRepaired', { ticketId, afterPhotos: [h.photo(21)] }, h.technicianId);
    await h.run(
      'returnDevice',
      {
        ticketId,
        handoverPhoto: h.photo(7),
        signature: h.photo(8),
        payments: [],
        unpaidReason: 'Bayar Jumat',
        checklist: accessoriesBack(),
      },
      h.ownerId,
    );
    const screen = await mount(h, h.cashierId);
    await press(screen, `money.kas.owed.${ticketId}`);
    type(screen, 'money.receive.pay.line0.amount', '800000');
    await settle();
    expect(screen.all('money.receive.primary')[0]!.props['disabled']).toBe(true);
    // Said once, under the payment: not again as the button's hint (round 2 QA, F14).
    expect(text(screen, 'money.receive.pay.overpaid')).toBe(
      'Kelebihan Rp\u00A050.000. Kurangi jumlahnya dulu.',
    );
    expect(screen.query('money.receive.primaryHint')).toBeNull();
  });
});

describe('money back and lowered bills', () => {
  async function handedOver(
    harness: RepairHarness,
    payments: readonly { account: string; amount: number }[],
  ): Promise<string> {
    const { ticketId } = (await harness.run('openTicket', intake(harness), harness.cashierId)) as {
      ticketId: string;
    };
    await harness.run(
      'startWork',
      { ticketId, beforePhotos: [harness.photo(20)] },
      harness.technicianId,
    );
    await harness.run(
      'markRepaired',
      { ticketId, afterPhotos: [harness.photo(21)] },
      harness.technicianId,
    );
    await harness.run(
      'returnDevice',
      {
        ticketId,
        handoverPhoto: harness.photo(7),
        signature: harness.photo(8),
        payments: [...payments],
        ...(payments.length === 0 ? { unpaidReason: 'Bayar Jumat' } : {}),
        checklist: accessoriesBack(),
      },
      harness.ownerId,
    );
    return ticketId;
  }

  test('the counter gives back a bill paid twice, through the drawer it came into', async () => {
    h = await openRepairScreenHarness(5410);
    const ticketId = await handedOver(h, [{ account: 'cash', amount: 750_000 }]);
    // A second counter, offline, took part of the same bill again.
    await h.money(
      'receivePayments',
      {
        document: { kind: 'repair.ticket', id: ticketId, label: 'x' },
        payments: [{ account: 'cash', amount: 100_000 }],
      },
      h.cashierId,
    );
    const screen = await mount(h, h.cashierId);
    expect(text(screen, `money.kas.owedBack.${ticketId}.value`)).toBe('Rp\u00A0100.000');
    const drawer = await drawerFigure(h);
    expect(drawer).toBe('Rp\u00A0850.000');

    await press(screen, `money.kas.owedBack.${ticketId}`);
    expect(text(screen, 'money.refund.credit')).toContain('Rp\u00A0100.000');
    // What was paid in all is the owner's to see and give back.
    expect(screen.all('money.refund.paid')).toEqual([]);
    expect(text(screen, 'money.refund.primary')).toContain('Kembalikan Rp\u00A0100.000');
    expect(screen.all('money.refund.primary')[0]!.props['disabled']).toBe(true);
    type(screen, 'money.refund.amount', '150000');
    await settle();
    expect(text(screen, 'money.refund')).toContain('Maksimal Rp\u00A0100.000');
    type(screen, 'money.refund.amount', '100000');
    type(screen, 'money.refund.reason', 'Bayar dua kali');
    await settle();
    await press(screen, 'money.refund.primary');
    await press(screen, 'money.refund.confirm.confirm');

    expect(screen.all(`money.kas.owedBack.${ticketId}`)).toEqual([]);
    expect(await drawerFigure(h)).toBe('Rp\u00A0750.000');
  });

  test('an owner lowers a debt from taking its payment', async () => {
    h = await openRepairScreenHarness(5411);
    const ticketId = await handedOver(h, []);
    const counter = await mount(h, h.cashierId);
    await press(counter, `money.kas.owed.${ticketId}`);
    expect(counter.all('money.receive.reduce')).toEqual([]);
    counter.unmount();

    const screen = await mount(h, h.ownerId);
    await press(screen, `money.kas.owed.${ticketId}`);
    // A payment half typed is not dropped without asking.
    type(screen, 'money.receive.pay.line0.amount', '300000');
    await settle();
    await press(screen, 'money.receive.reduce');
    expect(screen.query('money.receive.discard')).not.toBeNull();
    await press(screen, 'money.receive.discard.confirm');
    expect(text(screen, 'money.reduce.owed')).toContain('Rp\u00A0750.000');
    type(screen, 'money.reduce.amount', '100000');
    await settle();
    expect(text(screen, 'money.reduce.after')).toContain('Rp\u00A0650.000');
    expect(screen.all('money.reduce.primary')[0]!.props['disabled']).toBe(true);
    type(screen, 'money.reduce.reason', 'Pelanggan lama');
    await settle();
    await press(screen, 'money.reduce.primary');

    expect(text(screen, `money.kas.owed.${ticketId}.value`)).toBe('Rp\u00A0650.000');
  });

  // Android QA (#90): a manager over their limit only learned it when the save was refused.
  test('a manager sees their limit, and asks an owner to take more off a bill', async () => {
    h = await openRepairScreenHarness(5413, undefined, { managerLimits: { perRecord: 30_000 } });
    const ticketId = await handedOver(h, []);
    const screen = await mount(h, h.managerId);
    await press(screen, `money.kas.owed.${ticketId}`);
    await press(screen, 'money.receive.reduce');
    expect(text(screen, 'money.reduce.limit')).toContain('Rp\u00A030.000');
    // Beyond what was charged it is refused, and "Sisa menjadi" keeps the debt as it is.
    type(screen, 'money.reduce.amount', '800000');
    await settle();
    expect(text(screen, 'money.reduce')).toContain('Maksimal Rp\u00A0750.000.');
    expect(text(screen, 'money.reduce.after')).toContain('Rp\u00A0750.000');
    // Beyond the limit an owner is asked, from Kas as from the servisan (Android QA, #121).
    type(screen, 'money.reduce.amount', '40000');
    type(screen, 'money.reduce.reason', 'Pelanggan lama');
    await settle();
    expect(text(screen, 'money.reduce.limit')).toBe('Melebihi batas Anda. Perlu persetujuan.');
    expect(text(screen, 'money.reduce.primary')).toContain('Minta persetujuan');
    await press(screen, 'money.reduce.primary');
    expect(text(screen, 'money.kas.notice')).toContain('Permintaan dikirim');
    expect(text(screen, `money.kas.owed.${ticketId}.value`)).toBe('Rp\u00A0750.000');
    const [request] = (
      await h.approvalsQuery('approvalRequests', { targetId: ticketId }, h.storeOwnerId)
    ).rows;
    expect(request).toMatchObject({ kind: 'money.reduceCharge', amount: 40_000 });
    await h.approvals(
      'rejectRequest',
      { requestId: request!.id, note: 'Harga sudah pas' },
      h.storeOwnerId,
    );
    // The answer shows on the board as a cancel's does.
    expect(
      await waitUntil(() => screen.query(`money.kas.turnedDown.${request!.id}`) !== null),
    ).toBe(true);
    expect(text(screen, `money.kas.turnedDown.${request!.id}`)).toContain('Kurangi tagihan');
    expect(text(screen, `money.kas.turnedDown.${request!.id}`)).toContain('Harga sudah pas');
    // Said with whose servisan it was, so two answers are told apart.
    expect(plain(text(screen, `money.kas.turnedDown.${request!.id}`))).toContain('Yohanis Wenda');

    await press(screen, `money.kas.owed.${ticketId}`);
    await press(screen, 'money.receive.reduce');
    type(screen, 'money.reduce.amount', '30000');
    type(screen, 'money.reduce.reason', 'Pelanggan lama');
    await settle();
    await press(screen, 'money.reduce.primary');
    expect(text(screen, `money.kas.owed.${ticketId}.value`)).toBe('Rp\u00A0720.000');
  });
});

describe('Riwayat', () => {
  async function paid(harness: RepairHarness, amount = 200_000): Promise<string> {
    const { ticketId, ticketNumber } = (await harness.run(
      'openTicket',
      intake(harness),
      harness.cashierId,
    )) as { ticketId: string; ticketNumber: string };
    await harness.money(
      'receivePayments',
      {
        document: { kind: 'repair.ticket', id: ticketId, label: ticketNumber },
        payments: [{ account: 'cash', amount }],
      },
      harness.cashierId,
    );
    const row = await harness.db
      .selectFrom('moneyEntries')
      .select('id')
      .where('kind', '=', 'payment_received')
      .executeTakeFirstOrThrow();
    return row.id!;
  }

  test('a record another place opened reads first, and warns when its money was matched', async () => {
    h = await openRepairScreenHarness(5471);
    const { accountId } = (await h.money(
      'saveAccount',
      { kind: 'transfer', name: 'BCA' },
      h.storeOwnerId,
    )) as { accountId: string };
    const { ticketId, ticketNumber } = (await h.run('openTicket', intake(h), h.cashierId)) as {
      ticketId: string;
      ticketNumber: string;
    };
    await h.money(
      'receivePayments',
      {
        document: { kind: 'repair.ticket', id: ticketId, label: ticketNumber },
        payments: [{ account: `account:${accountId}`, amount: 50_000, reference: '004512' }],
      },
      h.cashierId,
    );
    const { rows } = await h.moneyQuery('paymentChecks', {}, h.storeOwnerId);
    const [entry] = rows as unknown as readonly MoneyEntryRow[];
    await h.money('checkPayment', { entryId: entry!.id, outcome: 'matched' }, h.storeOwnerId);
    ensureRepairCatalog();
    registerMoneyCatalog({ id: idMoneyCatalog, en: enMoneyCatalog });
    const screen = render(
      kasHome(h, h.storeOwnerId, h.now(), {
        nonce: 1,
        target: { kind: 'void', entry: entry! },
      }),
    );
    await settle();
    expect(text(screen, 'money.void.amount')).toBe('Rp\u00A050.000');
    expect(screen.query('money.void.matched')).toBeNull();
    await press(screen, 'money.void.start');
    expect(plain(text(screen, 'money.void.matched'))).toBe(
      'Pembayaran ini sudah cocok dengan catatan bank, jadi uangnya sudah masuk. Batalkan hanya jika salah catat.',
    );
  });

  test('a cancelled payment opened to be read offers no second cancel', async () => {
    h = await openRepairScreenHarness(5418);
    const entryId = await paid(h);
    await h.money('voidPayment', { entryId, reason: 'Salah catat' }, h.storeOwnerId);
    const { rows } = await h.moneyQuery(
      'moneyEntries',
      { from: 0, to: h.now() + 86_400_000, limit: 10 },
      h.storeOwnerId,
    );
    const entry = (rows as unknown as readonly MoneyEntryRow[]).find((row) => row.id === entryId)!;
    ensureRepairCatalog();
    registerMoneyCatalog({ id: idMoneyCatalog, en: enMoneyCatalog });
    const screen = render(
      kasHome(h, h.storeOwnerId, h.now(), { nonce: 1, target: { kind: 'record', entry } }),
    );
    await settle();
    expect(text(screen, 'money.void.amount')).toBe('Rp\u00A0200.000');
    expect(screen.query('money.void.start')).toBeNull();
  });

  test('an owner cancels a wrong payment with a reason; it stays, struck through', async () => {
    h = await openRepairScreenHarness(5412);
    const entryId = await paid(h);
    const screen = await mount(h, h.storeOwnerId);
    expect(text(screen, 'money.kas.expected')).toBe('Rp\u00A0200.000');

    await press(screen, 'money.kas.history');
    expect(text(screen, 'money.history.day')).toBe('Hari ini');
    expect(screen.all('money.history.next')[0]!.props['disabled']).toBe(true);
    const row = `money.history.entry.${entryId}`;
    expect(text(screen, row)).toContain('Pembayaran');
    expect(plain(text(screen, row))).toContain('Yohanis Wenda');
    expect(text(screen, row)).toContain('Tunai');

    await press(screen, row);
    expect(text(screen, 'money.void.amount')).toBe('Rp\u00A0200.000');
    // A tap opens the record to read: cancelling it is a choice made there.
    expect(screen.query('money.void.reason')).toBeNull();
    expect(screen.query('money.void.primary')).toBeNull();
    await press(screen, 'money.void.start');
    expect(screen.query('money.void.limit')).toBeNull();
    expect(screen.all('money.void.primary')[0]!.props['disabled']).toBe(true);
    type(screen, 'money.void.reason', 'Salah metode');
    await settle();
    await press(screen, 'money.void.primary');

    // Back on the day's records: the payment is still there, cancelled, and no longer pressable.
    expect(text(screen, row)).toContain('Pembayaran dibatalkan');
    expect(plain(text(screen, row))).toContain('Salah metode');
    await press(screen, 'money.history.back');
    expect(text(screen, 'money.kas.expected')).toBe('Rp\u00A00');
  });

  test('a store cost opens its receipt photo in Riwayat, and an owner cancels it from there', async () => {
    h = await openRepairScreenHarness(5413);
    await float(h, 100_000);
    const { entryId } = (await h.money(
      'moveCash',
      { kind: 'expense', amount: 20_000, reason: 'Bensin', receipt: h.photo(1) },
      h.cashierId,
    )) as { entryId: string };
    const screen = await mount(h, h.storeOwnerId);
    await press(screen, 'money.kas.history');
    await press(screen, `money.history.entry.${entryId}`);
    expect(text(screen, 'money.history.receiptSheet')).toContain('Nota');
    expect(text(screen, 'money.history.receiptSheet')).toContain('Bensin');
    // The harness's media client has no file, so the photo shows as not here yet.
    expect(screen.query('money.history.receiptPhoto.unavailable')).not.toBeNull();
    await press(screen, 'money.history.receiptSheet.void');
    expect(text(screen, 'money.void.amount')).toBe('Rp\u00A020.000');
  });

  /** The waiting requests `userId` may answer or asked. */
  async function waiting(harness: RepairHarness, userId: string) {
    return (await harness.approvalsQuery('approvalRequests', {}, userId)).rows;
  }

  test('a manager beyond their cancel limit asks an owner, whose yes cancels the payment', async () => {
    h = await openRepairScreenHarness(5415, undefined, { managerLimits: { perRecord: 30_000 } });
    const entryId = await paid(h);
    const screen = await mount(h, h.managerId);
    await press(screen, 'money.kas.history');
    await press(screen, `money.history.entry.${entryId}`);
    await press(screen, 'money.void.start');
    // The manager's refund limit in the harness, which voids count against too.
    expect(text(screen, 'money.void.limit')).toBe(
      'Batas pembatalan Anda Rp\u00A030.000 per servisan.',
    );
    // Rp\u00A0200.000 is beyond it: said before any reason is typed, and it goes to an owner.
    await settle();
    expect(text(screen, 'money.void.asks')).toBe('Melebihi batas Anda. Perlu persetujuan.');
    expect(text(screen, 'money.void.primary')).toBe('Minta persetujuan');
    type(screen, 'money.void.reason', 'Salah metode');
    await settle();
    await press(screen, 'money.void.primary');
    expect(text(screen, 'money.history.notice')).toBe('Permintaan dikirim ke pemilik.');
    const [request] = await waiting(h, h.storeOwnerId);
    expect(request).toMatchObject({ kind: 'money.voidPayment', amount: 200_000 });
    await h.approvals('approveRequest', { requestId: request!.id }, h.storeOwnerId);
    const entry = await h.db
      .selectFrom('moneyEntries')
      .select(['voidedBy', 'voidReason'])
      .where('id', '=', entryId)
      .executeTakeFirstOrThrow();
    expect(entry).toMatchObject({ voidedBy: h.storeOwnerId, voidReason: 'Salah metode' });
  });

  test('a manager’s limit counts what was already taken off the servisan, and says so', async () => {
    h = await openRepairScreenHarness(5416, undefined, { managerLimits: { perRecord: 30_000 } });
    const entryId = await paid(h);
    const ticket = await h.db
      .selectFrom('moneyEntries')
      .select(['documentId', 'documentLabel'])
      .where('id', '=', entryId)
      .executeTakeFirstOrThrow();
    const document = {
      kind: 'repair.ticket',
      id: ticket.documentId!,
      label: ticket.documentLabel!,
    };
    const pay = async (amount: number) => {
      await h!.money(
        'receivePayments',
        { document, payments: [{ account: 'cash', amount }] },
        h!.cashierId,
      );
      return (
        await h!.db
          .selectFrom('moneyEntries')
          .select('id')
          .where('kind', '=', 'payment_received')
          .where('amount', '=', amount)
          .executeTakeFirstOrThrow()
      ).id!;
    };
    const first = await pay(15_000);
    const second = await pay(20_000);
    // Rp\u00A015.000 cancelled already: Rp\u00A020.000 more is Rp\u00A035.000, beyond the manager's Rp\u00A030.000.
    await h.money('voidPayment', { entryId: first, reason: 'Salah metode' }, h.storeOwnerId);
    const screen = await mount(h, h.managerId);
    await press(screen, 'money.kas.history');
    await press(screen, `money.history.entry.${second}`);
    await press(screen, 'money.void.start');
    await settle();
    expect(text(screen, 'money.void.withEarlier')).toMatch(
      /^Ditambah pengurangan sebelumnya di servisan ini, totalnya Rp\s?35\.000\.$/,
    );
    expect(text(screen, 'money.void.primary')).toBe('Minta persetujuan');
  });

  test('the counter hears on Kas when an owner turns a cancel down, and may ask again', async () => {
    h = await openRepairScreenHarness(5417);
    const entryId = await paid(h);
    const ticket = await h.db
      .selectFrom('moneyEntries')
      .select(['documentId'])
      .where('id', '=', entryId)
      .executeTakeFirstOrThrow();
    const requestId = (
      (await h.approvals(
        'requestApproval',
        {
          kind: 'money.voidPayment',
          input: {
            entryId,
            reason: 'Tercatat dua kali',
            document: { kind: 'repair.ticket', id: ticket.documentId! },
          },
          reason: 'Tercatat dua kali',
        },
        h.cashierId,
      )) as { requestId: string }
    ).requestId;
    await h.approvals('rejectRequest', { requestId, note: 'Uangnya ada' }, h.storeOwnerId);
    const screen = await mount(h, h.cashierId);
    // Told on the board, with who said no and why.
    expect(text(screen, `money.kas.turnedDown.${requestId}`)).toContain(USER_NAMES.storeOwner);
    expect(text(screen, `money.kas.turnedDown.${requestId}`)).toContain('Uangnya ada');
    await press(screen, `money.kas.turnedDown.${requestId}`);
    // In Riwayat the payment says so too, and can be asked about again.
    expect(text(screen, `money.history.entry.${entryId}`)).toContain('Ditolak oleh');
    await press(screen, `money.history.entry.${entryId}`);
    await press(screen, 'money.void.start');
    // The cancel step names the customer, not only the servisan number.
    expect(plain(text(screen, 'money.void'))).toContain('Yohanis Wenda');
    expect(text(screen, 'money.void.primary')).toBe('Minta persetujuan');
  });

  test('the counter cannot cancel a payment, only ask an owner to', async () => {
    h = await openRepairScreenHarness(5413);
    const entryId = await paid(h);
    const screen = await mount(h, h.cashierId);
    await press(screen, 'money.kas.history');
    await press(screen, `money.history.entry.${entryId}`);
    await press(screen, 'money.void.start');
    await settle();
    expect(screen.query('money.void.limit')).toBeNull();
    expect(text(screen, 'money.void.asks')).toBe('Perlu persetujuan pemilik.');
    type(screen, 'money.void.reason', 'Tercatat dua kali');
    await settle();
    await press(screen, 'money.void.primary');
    const [request] = await waiting(h, h.storeOwnerId);
    expect(request).toMatchObject({ kind: 'money.voidPayment', reason: 'Tercatat dua kali' });
    // Back in Riwayat the payment says it waits, and is not asked about twice.
    await settle();
    expect(plain(text(screen, `money.history.entry.${entryId}`))).toContain('Menunggu persetujuan');
    await expect(press(screen, `money.history.entry.${entryId}`)).rejects.toThrow(/no onPress/);
    // Once the owner answers, "an owner was asked" goes rather than sit above the answer.
    expect(screen.query('money.history.notice')).not.toBeNull();
    await h.approvals('rejectRequest', { requestId: request!.id }, h.storeOwnerId);
    await settle();
    expect(screen.query('money.history.notice')).toBeNull();
    expect(text(screen, `money.history.entry.${entryId}`)).toContain('Ditolak oleh');
    // Nothing is cancelled until an owner says yes.
    const entry = await h.db
      .selectFrom('moneyEntries')
      .select('voidedBy')
      .where('id', '=', entryId)
      .executeTakeFirstOrThrow();
    expect(entry.voidedBy).toBeNull();
  });

  test('the day before is its own page', async () => {
    h = await openRepairScreenHarness(5414);
    await paid(h);
    const screen = await mount(h, h.cashierId);
    await press(screen, 'money.kas.history');
    await press(screen, 'money.history.previous');
    expect(text(screen, 'money.history.day')).not.toBe('Hari ini');
    expect(screen.query('money.history.empty')).not.toBeNull();
    await press(screen, 'money.history.next');
    expect(text(screen, 'money.history.day')).toBe('Hari ini');
    expect(screen.query('money.history.empty')).toBeNull();
  });
});

describe('the first cash of the day', () => {
  /** A debt of 750.000 being paid in cash, up to the press that saves it. */
  async function paying(seed: number, clock?: { days: number }): Promise<RenderResult> {
    const harness = await openRepairScreenHarness(seed);
    h = harness;
    const { ticketId } = (await harness.run('openTicket', intake(harness), harness.cashierId)) as {
      ticketId: string;
    };
    await harness.run(
      'startWork',
      { ticketId, beforePhotos: [harness.photo(20)] },
      harness.technicianId,
    );
    await harness.run(
      'markRepaired',
      { ticketId, afterPhotos: [harness.photo(21)] },
      harness.technicianId,
    );
    await harness.run(
      'returnDevice',
      {
        ticketId,
        handoverPhoto: harness.photo(7),
        signature: harness.photo(8),
        payments: [],
        unpaidReason: 'Bayar Jumat',
        checklist: accessoriesBack(),
      },
      harness.ownerId,
    );
    ensureRepairCatalog();
    registerMoneyCatalog({ id: idMoneyCatalog, en: enMoneyCatalog });
    const now = harness.now();
    const screen = render(
      <MoneyRuntimeProvider runtime={moneyRuntimeFor(harness, harness.cashierId)}>
        <OpenFirstProvider
          enabled
          now={() => now + (clock?.days ?? 0) * 86_400_000}
          chrome={{ syncChip: null, avatar: null }}
        >
          {kasHome(harness, harness.cashierId, now)}
        </OpenFirstProvider>
      </MoneyRuntimeProvider>,
    );
    await settle();
    await press(screen, `money.kas.owed.${ticketId}`);
    type(screen, 'money.receive.pay.line0.amount', '500000');
    await settle();
    await press(screen, 'money.receive.primary');
    return screen;
  }
  const owedTicket = async (): Promise<string> => {
    const { rows } = await h!.moneyQuery('openBalances', {}, h!.storeOwnerId);
    return (rows[0] as never as { documentId: string }).documentId;
  };
  const drawer = async (): Promise<{ expected: number; counts: { shift: string }[] }> =>
    (await h!.moneyQuery('cashDrawer', {}, h!.storeOwnerId)).rows[0] as never;

  test('asks to open the drawer, and the payment is saved once it is counted', async () => {
    const screen = await paying(5420);
    expect(text(screen, 'money.openFirst.title')).toBe('Kas belum dibuka');
    expect((await drawer()).expected).toBe(0);
    await press(screen, 'money.openFirst.confirm');
    // Backed out of the count: nothing is saved, and the payment is still there to press again.
    await press(screen, 'money.openFirst.count.back');
    expect((await drawer()).expected).toBe(0);
    await press(screen, 'money.receive.primary');
    await press(screen, 'money.openFirst.confirm');
    type(screen, 'money.openFirst.count.counted', '100000');
    await settle();
    await press(screen, 'money.openFirst.count.primary');
    if (screen.query('money.openFirst.count.primary') !== null) {
      await press(screen, 'money.openFirst.count.primary');
    }
    await settle();
    expect(screen.query('money.openFirst.count')).toBeNull();
    expect(await drawer()).toMatchObject({ expected: 600_000, counts: [{ shift: 'open' }] });
  });

  test('put off, the payment is saved at once and the day reads as not opened', async () => {
    const screen = await paying(5421);
    await press(screen, 'money.openFirst.cancel');
    await settle();
    expect(screen.query('money.openFirst')).toBeNull();
    expect(await drawer()).toMatchObject({ expected: 500_000, counts: [] });
  });

  test('an app left on overnight asks again on the first cash of the next day', async () => {
    const clock = { days: 0 };
    const screen = await paying(5422, clock);
    await press(screen, 'money.openFirst.cancel');
    await settle();
    const pay = async (): Promise<void> => {
      await press(screen, `money.kas.owed.${await owedTicket()}`);
      type(screen, 'money.receive.pay.line0.amount', '100000');
      await settle();
      await press(screen, 'money.receive.primary');
      await settle();
    };
    await pay();
    expect((await drawer()).expected).toBe(600_000);
    clock.days = 1;
    await pay();
    expect(text(screen, 'money.openFirst.title')).toBe('Kas belum dibuka');
    expect((await drawer()).expected).toBe(600_000);
  });
});
