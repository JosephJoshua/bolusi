// Perlu dicek on the PC: a cash record dated before a drawer count that came in after it, and a
// stock count that lowered stock, wait for an owner, who marks them checked; the counter never sees
// either section.
import { DomainError } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';
import idRepairCatalog from '@bolusi/modules/repair/i18n/id.json';
import enRepairCatalog from '@bolusi/modules/repair/i18n/en.json';
import idMoneyCatalog from '@bolusi/modules/money/i18n/id.json';
import enMoneyCatalog from '@bolusi/modules/money/i18n/en.json';
import idApprovalsCatalog from '@bolusi/modules/approvals/i18n/id.json';
import enApprovalsCatalog from '@bolusi/modules/approvals/i18n/en.json';
import { registerApprovalsCatalog } from '@bolusi/modules/approvals/desktop';
import { registerMoneyCatalog } from '@bolusi/modules/money/desktop';
import {
  AttentionPage,
  registerRepairCatalog,
  RepairRuntimeProvider,
} from '@bolusi/modules/repair/desktop';
import { demoRepairRuntime } from '@bolusi/modules/repair/demo';
import { INVENTORY_CONFLICT_KEY } from '@bolusi/modules/inventory';
import { MONEY_CONFLICT_KEY } from '@bolusi/modules/money';
import { LeftAsProvider } from '@bolusi/modules/screen-kit';
import { PAY_CONFLICT_KEY } from '@bolusi/modules/pay';
import { setDataArriving, TooltipProvider } from '@bolusi/ui-web';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';

beforeEach(() => {
  initI18n({ locale: 'id' });
  registerRepairCatalog({ id: idRepairCatalog, en: enRepairCatalog });
  registerMoneyCatalog({ id: idMoneyCatalog, en: enMoneyCatalog });
  registerApprovalsCatalog({ id: idApprovalsCatalog, en: enApprovalsCatalog });
});
afterEach(cleanup);

const ALL = 'repair.desk.attention.all';
const CASH = 'repair.desk.attention.countChanges';
const STOCK = 'repair.desk.attention.loweredCounts';

/** Opens the section's tab and returns its table. */
async function openSection(title: RegExp, testId: string): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole('tab', { name: title }));
  return screen.findByTestId(testId);
}

function renderAttention(
  runtime: ReturnType<typeof demoRepairRuntime>,
  onOpenTicket?: (ticketId: string) => void,
  onOpenList: (list: string) => void = () => undefined,
  openId?: string,
): void {
  render(
    <TooltipProvider>
      <RepairRuntimeProvider runtime={runtime}>
        <AttentionPage
          now={() => Date.now()}
          refused={0}
          onOpenList={onOpenList}
          onOpenTicket={onOpenTicket}
          openId={openId}
        />
      </RepairRuntimeProvider>
    </TooltipProvider>,
  );
}

type Runtime = ReturnType<typeof demoRepairRuntime>;

/** The flag on a record: what its row is named by, since one record can carry several. */
async function flagOn(runtime: Runtime, entityId: string): Promise<string> {
  const { rows } = await runtime.conflicts!.query('listConflicts', { status: 'surfaced' });
  return rows.find((row) => row.entityId === entityId)!.id;
}

it('shows an owner the cash record that came in late, opens it, and marks it checked', async () => {
  const runtime = demoRepairRuntime('owner', { now: Date.now() });
  renderAttention(runtime);
  // Everything ranked leads, as on the phone; the late cash record is in it and has its own tab.
  const tabs = await screen.findAllByRole('tab');
  expect(tabs[0]!.textContent).toMatch(/^Semua\d+$/);
  expect(tabs[1]!.textContent).toContain('Persetujuan');
  const rows = within(screen.getByTestId(ALL)).getAllByTestId(
    /^repair\.desk\.attention\.all\.row\./,
  );
  expect(rows[0]!.textContent).toContain('Persetujuan');
  const section = await openSection(/Catatan kas terlambat masuk/, CASH);
  const row = within(section).getByTestId(`${CASH}.row.${await flagOn(runtime, 'm-1')}`);
  // What a row is on keeps its parts whole with no-break spaces; the eye reads them as spaces.
  expect(row.textContent?.replaceAll('\u00a0', ' ')).toContain('Modal kembalian');
  expect(row.textContent).toContain('Rp\u00a0200.000');
  // The row opens the record beside the table; marking it checked is the step there.
  fireEvent.click(row);
  const pane = await screen.findByTestId('repair.desk.attention.flagged');
  expect(pane.textContent).toContain('Rp\u00a0200.000');
  fireEvent.click(within(pane).getByTestId('repair.desk.attention.flagged.check'));
  await waitFor(() => expect(screen.queryByTestId(CASH)).toBeNull());
  const [conflict] = (await runtime.conflicts!.query('listConflicts', { status: 'acknowledged' }))
    .rows;
  expect(conflict).toMatchObject({ entityId: 'm-1', acknowledgedBy: 'u-andi' });
});

it('opens on the flagged record a clicked notification is about', async () => {
  const runtime = demoRepairRuntime('owner', { now: Date.now() });
  const flags = (await runtime.conflicts!.query('listConflicts', { status: 'surfaced' })).rows;
  const flag = flags.find((one) => one.entityId === 'm-1')!;
  renderAttention(runtime, undefined, undefined, flag.id);
  const pane = await screen.findByTestId('repair.desk.attention.flagged');
  expect(pane.textContent).toContain('Rp\u00a0200.000');
  cleanup();

  // One already checked, or on its way: the list, and nothing opened.
  renderAttention(runtime, undefined, undefined, 'flag-elsewhere');
  await screen.findByTestId(ALL);
  expect(screen.queryByTestId('repair.desk.attention.flagged')).toBeNull();
});

it('an arrow key moves on from tab to tab, and the keyboard stays on the tabs', async () => {
  renderAttention(demoRepairRuntime('owner', { now: Date.now() }));
  const [first] = await screen.findAllByRole('tab');
  first!.focus();
  for (const nth of [1, 2]) {
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    await waitFor(() => {
      const tab = screen.getAllByRole('tab')[nth]!;
      expect(tab.getAttribute('aria-selected')).toBe('true');
      expect(document.activeElement).toBe(tab);
    });
  }
});

it('checks off a clock both far and late to arrive once, with both its flags', async () => {
  const demo = demoRepairRuntime('owner', { now: Date.now() });
  const conflicts = demo.conflicts!;
  // The demo flags two clocks; here both flags are the far one's.
  const query = (async (name: 'listConflicts', input: { conflictKey?: string }) => {
    const page = await conflicts.query(name, input as never);
    if (input.conflictKey !== PAY_CONFLICT_KEY.clockTimeOff) return page;
    const [far] = (
      await conflicts.query(name, { ...input, conflictKey: PAY_CONFLICT_KEY.clockFar } as never)
    ).rows;
    return { ...page, rows: page.rows.map((row) => ({ ...row, entityId: far!.entityId })) };
  }) as typeof conflicts.query;
  renderAttention({ ...demo, conflicts: { ...conflicts, query } });
  const CLOCKS = 'repair.desk.attention.clockFars';
  const section = await openSection(/Absen perlu dicek/, CLOCKS);
  const rows = within(section).getAllByTestId(/clockFars\.row\./);
  expect(rows).toHaveLength(1);
  fireEvent.click(rows[0]!);
  const pane = await screen.findByTestId('repair.desk.attention.flagged');
  fireEvent.click(within(pane).getByTestId('repair.desk.attention.flagged.check'));
  await waitFor(() => expect(screen.queryByTestId(CLOCKS)).toBeNull());
  const checked = (await conflicts.query('listConflicts', { status: 'acknowledged' })).rows;
  expect(new Set(checked.map((row) => row.conflictKey))).toEqual(
    new Set([PAY_CONFLICT_KEY.clockFar, PAY_CONFLICT_KEY.clockTimeOff]),
  );
});

it('leaves the section out for someone who cannot check it', async () => {
  const runtime = demoRepairRuntime('counter', { now: Date.now() });
  renderAttention(runtime);
  // Loaded: what else waits on the counter shows, or that nothing does.
  await waitFor(() =>
    expect(
      screen.queryByTestId(ALL) ?? screen.queryByTestId('repair.desk.attention.empty'),
    ).not.toBeNull(),
  );
  expect(screen.queryByRole('tab', { name: /Catatan kas/ })).toBeNull();
});

it('a new PC still bringing in the store data does not say nothing waits', async () => {
  // Nothing waits for a technician in the demo: once loaded, the page says so.
  renderAttention(demoRepairRuntime('technician', { now: Date.now() }));
  expect(await screen.findByTestId('repair.desk.attention.empty')).not.toBeNull();
  cleanup();
  setDataArriving(true);
  try {
    renderAttention(demoRepairRuntime('technician', { now: Date.now() }));
    expect(await screen.findByLabelText('Memuat…')).not.toBeNull();
    expect(screen.queryByTestId('repair.desk.attention.empty')).toBeNull();
    // Its first syncs fail: said in words instead of a spinner.
    act(() => setDataArriving(true, true));
    expect(await screen.findByTestId('repair.desk.attention.stalled')).not.toBeNull();
    expect(screen.queryByLabelText('Memuat…')).toBeNull();
  } finally {
    act(() => setDataArriving(false));
  }
});

/** The demo with the price margins, which need what parts cost, answering as `margins` says. */
function costsComingDown(margins: () => Promise<never>) {
  const runtime = demoRepairRuntime('owner', { now: Date.now() });
  const query = ((name: string, input: never) =>
    name === 'priceMargins'
      ? margins()
      : runtime.query(name as 'cancelFees', input)) as typeof runtime.query;
  return { ...runtime, query };
}

it('shows an owner what waits while what parts cost is still coming down', async () => {
  let arrive: (rows: never) => void = () => undefined;
  const arrived = new Promise<never>((resolve) => (arrive = resolve));
  renderAttention(costsComingDown(() => arrived));
  const table = await screen.findByTestId(ALL);
  expect(
    within(table).getAllByTestId(/^repair\.desk\.attention\.all\.row\./).length,
  ).toBeGreaterThan(1);
  expect(screen.getByTestId('repair.desk.attention.prices').textContent).toBe(
    'Memuat harga di bawah batas untung…',
  );
  arrive({ rows: [], nextCursor: null } as never);
  await waitFor(() => expect(screen.queryByTestId('repair.desk.attention.prices')).toBeNull());
});

it('says the prices were not checked where what parts cost is not here', async () => {
  const offline = () => Promise.reject(new DomainError('NOT_ON_DEVICE', {}, 'offline'));
  renderAttention(costsComingDown(offline));
  expect(await screen.findByTestId(ALL)).not.toBeNull();
  await waitFor(() =>
    expect(screen.getByTestId('repair.desk.attention.prices').textContent).toBe(
      'Tidak ada internet. Harga belum dimuat.',
    ),
  );
});

it('opens a list from its row, also when nothing but lists waits', async () => {
  const runtime = demoRepairRuntime('owner', { now: Date.now() });
  // The demo's monthly costs waiting this month are skipped, so only the lists remain.
  const due = await runtime.money!.query('recurringDue', { at: Date.now() });
  for (const row of due.rows as readonly { cost: { id: string }; month: string }[]) {
    await runtime.money!.run('skipRecurringMonth', { id: row.cost.id, month: row.month });
  }
  runtime.actAs('counter');
  const opened: string[] = [];
  renderAttention(runtime, undefined, (list) => opened.push(list));
  const table = await screen.findByTestId(ALL);
  expect(screen.queryAllByRole('tab')).toHaveLength(1);
  const rows = within(table).getAllByTestId(/^repair\.desk\.attention\.all\.row\./);
  fireEvent.click(rows[0]!);
  expect(opened).toEqual([rows[0]!.getAttribute('data-testid')!.split('.').at(-1)]);
});

it('marks the ticked cash records checked at once, after a yes', async () => {
  const runtime = demoRepairRuntime('owner', { now: Date.now(), flaggedCash: ['m-1', 'm-5'] });
  renderAttention(runtime);
  const section = await openSection(/Catatan kas terlambat masuk/, CASH);
  // The count is a badge beside the label, never "(2)" in it.
  expect(screen.getByRole('tab', { name: /Catatan kas terlambat masuk/ }).textContent).toBe(
    'Catatan kas terlambat masuk2',
  );
  // Nothing ticked, nothing to mark together.
  expect(screen.queryByTestId(`${CASH}.checkTicked`)).toBeNull();
  fireEvent.click(within(section).getByTestId(`${CASH}.check.${await flagOn(runtime, 'm-1')}`));
  fireEvent.click(within(section).getByTestId(`${CASH}.check.${await flagOn(runtime, 'm-5')}`));
  fireEvent.click(await screen.findByTestId(`${CASH}.checkTicked`));
  const ask = await screen.findByTestId(`${CASH}.checkAllAsk`);
  expect(ask.textContent).toContain('Tandai 2 catatan sudah dicek?');
  // Backing out leaves both waiting.
  fireEvent.click(within(ask).getByRole('button', { name: 'Kembali' }));
  expect(
    (
      await runtime.conflicts!.query('listConflicts', {
        status: 'surfaced',
        conflictKey: MONEY_CONFLICT_KEY.beforeCount,
      })
    ).rows,
  ).toHaveLength(2);
  fireEvent.click(screen.getByTestId(`${CASH}.checkTicked`));
  fireEvent.click(
    within(await screen.findByTestId(`${CASH}.checkAllAsk`)).getByRole('button', {
      name: 'Tandai semua',
    }),
  );
  await waitFor(() => expect(screen.queryByTestId(CASH)).toBeNull());
  const checked = (await runtime.conflicts!.query('listConflicts', { status: 'acknowledged' }))
    .rows;
  expect(checked.map((row) => row.entityId).sort()).toEqual(['m-1', 'm-5']);
});

it('lists a record flagged for two things as two rows, each ticked alone', async () => {
  const runtime = demoRepairRuntime('owner', { now: Date.now(), flaggedCash: ['m-1', 'm-1'] });
  renderAttention(runtime);
  const all = await screen.findByTestId(ALL);
  const ids = within(all)
    .getAllByTestId(/^repair\.desk\.attention\.all\.row\./)
    .map((row) => row.getAttribute('data-testid'));
  expect(new Set(ids).size).toBe(ids.length);
  const section = await openSection(/Catatan kas terlambat masuk/, CASH);
  expect(within(section).getAllByTestId(/\.row\./)).toHaveLength(2);
  fireEvent.click(within(section).getByTestId(`${CASH}.check.${await flagOn(runtime, 'm-1')}`));
  fireEvent.click(await screen.findByTestId(`${CASH}.checkTicked`));
  const ask = await screen.findByTestId(`${CASH}.checkAllAsk`);
  expect(ask.textContent).toContain('Tandai 1 catatan sudah dicek?');
});

it('opens again on the kind it was left on, for the same person only', async () => {
  const runtime = demoRepairRuntime('owner', { now: Date.now() });
  const page = (personId: string, shown: boolean) => (
    <LeftAsProvider personId={personId}>
      {shown ? (
        <TooltipProvider>
          <RepairRuntimeProvider runtime={runtime}>
            <AttentionPage
              now={() => Date.now()}
              refused={0}
              onOpenList={() => undefined}
              onOpenTicket={() => undefined}
            />
          </RepairRuntimeProvider>
        </TooltipProvider>
      ) : null}
    </LeftAsProvider>
  );
  const view = render(page('u-andi', true));
  await openSection(/Catatan kas terlambat masuk/, CASH);
  view.rerender(page('u-andi', false));
  view.rerender(page('u-andi', true));
  await screen.findByTestId(CASH);
  view.rerender(page('u-rina', false));
  view.rerender(page('u-rina', true));
  await screen.findByTestId(ALL);
  expect(screen.queryByTestId(CASH)).toBeNull();
});

it('shows an owner the count that lowered stock, with who counted and why, until checked', async () => {
  const runtime = demoRepairRuntime('owner', { now: Date.now() });
  renderAttention(runtime);
  const section = await openSection(/Stok berkurang saat dihitung/, STOCK);
  const [flag] = (
    await runtime.conflicts!.query('listConflicts', {
      status: 'surfaced',
      conflictKey: INVENTORY_CONFLICT_KEY.stockLowered,
    })
  ).rows;
  const row = within(section).getByTestId(`${STOCK}.row.${flag!.id}`);
  // Names and amounts are kept from breaking across lines by no-break spaces.
  const said = row.textContent?.replaceAll('\u00a0', ' ');
  expect(said).toContain('Redmi Note 10');
  expect(said).toContain('Dihitung 2 dari 3');
  expect(said).toContain('Siti Rahayu');
  expect(said).toContain('Pecah 1 saat dipasang');
  expect(said).toContain('Kurang 1');
  fireEvent.click(row);
  fireEvent.click(await screen.findByTestId('repair.desk.attention.flagged.check'));
  await waitFor(() => expect(screen.queryByRole('tab', { name: /Stok berkurang/ })).toBeNull());
  // The cash record is its own: still waiting.
  expect(screen.getByRole('tab', { name: /Catatan kas/ })).toBeTruthy();
  const [checked] = (
    await runtime.conflicts!.query('listConflicts', {
      status: 'acknowledged',
      conflictKey: INVENTORY_CONFLICT_KEY.stockLowered,
    })
  ).rows;
  expect(checked).toMatchObject({ entityId: flag!.entityId, acknowledgedBy: 'u-andi' });
});

it('leaves the stock section out for someone who cannot check it', async () => {
  renderAttention(demoRepairRuntime('counter', { now: Date.now() }));
  await waitFor(() =>
    expect(
      screen.queryByTestId(ALL) ?? screen.queryByTestId('repair.desk.attention.empty'),
    ).not.toBeNull(),
  );
  expect(screen.queryByRole('tab', { name: /Stok berkurang/ })).toBeNull();
});

it('searches the section open and hides what does not match', async () => {
  const runtime = demoRepairRuntime('owner', { now: Date.now() });
  renderAttention(runtime);
  const section = await openSection(/Catatan kas terlambat masuk/, CASH);
  const row = `${CASH}.row.${await flagOn(runtime, 'm-1')}`;
  expect(within(section).getByTestId(row)).toBeTruthy();
  const search = screen.getByTestId('repair.desk.attention.search');
  fireEvent.change(search, { target: { value: 'kembalian' } });
  await waitFor(() => expect(screen.getByTestId(row)).toBeTruthy());
  fireEvent.change(search, { target: { value: 'zzqx' } });
  await waitFor(() => expect(screen.queryByTestId(row)).toBeNull());
  // The tab still counts what waits, whatever the search hides.
  expect(screen.getByRole('tab', { name: /Catatan kas terlambat masuk/ })).toBeTruthy();
});

it('opens the servisan a flagged record is on, from its pane', async () => {
  const opened: string[] = [];
  const runtime = demoRepairRuntime('owner', { now: Date.now() });
  renderAttention(runtime, (ticketId) => opened.push(ticketId));
  const table = await openSection(
    /Harga tanpa jenis perbaikan/,
    'repair.desk.attention.noRepairTypes',
  );
  const [row] = within(table).getAllByTestId(/^repair\.desk\.attention\.noRepairTypes\.row\./);
  fireEvent.click(row!);
  fireEvent.click(await screen.findByTestId('repair.desk.attention.flagged.openTicket'));
  expect(opened).toHaveLength(1);
  expect(row!.getAttribute('data-testid')).toContain(await flagOn(runtime, opened[0]!));
});
