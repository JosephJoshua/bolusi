// Perlu dicek over a real runtime, beside Servisan as the shell puts them: the owner sees the
// counter's request with its servisan, a tap opens the answer itself, and backing out of the
// servisan comes back to Perlu dicek with the request gone.
import { DomainError } from '@bolusi/core';
import { DEFAULT_LOCALE, setLocale, t } from '@bolusi/i18n';
import idMoneyCatalog from '@bolusi/modules/money/i18n/id.json';
import enMoneyCatalog from '@bolusi/modules/money/i18n/en.json';
import { registerMoneyCatalog } from '@bolusi/modules/money/screens';
import { demoRepairRuntime } from '@bolusi/modules/repair/demo';
import { ToastProvider, usePullToRefresh, type PlaceOpen } from '@bolusi/modules/screen-kit';
import {
  tn,
  type HeldWorkPort,
  type RepairRuntime,
  type WaitingBrowsersPort,
} from '@bolusi/modules/repair/screens';
import type { HeldWorkGroup } from '@bolusi/schemas';
import { setDataArriving } from '@bolusi/ui';
import { useEffect, useState } from 'react';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { __emitAppState } from '../../../test/doubles/react-native.js';
import {
  ensureRepairCatalog,
  fire,
  intake,
  openRepairScreenHarness,
  press,
  render,
  repairRuntimeFor,
  settle,
  settleTyping,
  text,
  type,
  USER_NAMES,
  type RepairHarness,
  waitUntil,
} from '../../../test/repair-support.js';

import { AttentionHome, type AttentionTarget } from './AttentionHome.js';
import { RepairHome, type RepairOpenTarget } from './RepairHome.js';

let h: RepairHarness | null = null;
afterEach(async () => {
  await h?.close();
  h = null;
  setLocale(DEFAULT_LOCALE);
});

const NOW = new Date(2026, 9, 25, 10, 0).getTime();

/** Perlu dicek and Servisan, one showing at a time, joined the way the shell joins them. */
function Places({
  harness,
  userId,
  refused = 0,
  onOther,
  openRequestId,
  onOpenedRequest,
  heldWork,
  browsers,
  wrap = (runtime) => runtime,
}: {
  readonly wrap?: (runtime: RepairRuntime) => RepairRuntime;
  readonly heldWork?: HeldWorkPort;
  readonly browsers?: WaitingBrowsersPort;
  readonly harness: RepairHarness;
  readonly userId: string;
  readonly refused?: number;
  readonly onOther?: (target: AttentionTarget) => void;
  readonly openRequestId?: string;
  readonly onOpenedRequest?: () => void;
}): React.JSX.Element {
  const [shown, setShown] = useState<'attention' | 'repair'>('attention');
  const [open, setOpen] = useState<PlaceOpen<RepairOpenTarget> | null>(null);
  const [runtime] = useState(() => wrap(repairRuntimeFor(harness, userId)));
  return (
    <>
      {shown === 'attention' ? (
        <AttentionHome
          runtime={runtime}
          now={() => NOW}
          refused={refused}
          syncChip={null}
          avatar={null}
          onOpen={(target) => {
            if (target.place !== 'repair') {
              onOther?.(target);
              return;
            }
            setOpen((last) => ({ nonce: (last?.nonce ?? 0) + 1, target: target.open }));
            setShown('repair');
          }}
          onOpenSyncStatus={vi.fn()}
          openRequestId={openRequestId}
          heldWork={heldWork}
          browsers={browsers}
          {...(onOpenedRequest === undefined ? {} : { onOpenedRequest })}
        />
      ) : null}
      {shown === 'repair' ? (
        <RepairHome
          runtime={runtime}
          now={() => NOW}
          syncChip={null}
          avatar={null}
          onOpenSyncStatus={vi.fn()}
          open={open}
          onReturn={() => setShown('attention')}
        />
      ) : null}
    </>
  );
}

async function mount(
  harness: RepairHarness,
  userId: string,
  props: {
    readonly refused?: number;
    readonly onOther?: (target: AttentionTarget) => void;
    readonly openRequestId?: string;
    readonly onOpenedRequest?: () => void;
    readonly heldWork?: HeldWorkPort;
    readonly browsers?: WaitingBrowsersPort;
    readonly wrap?: (runtime: RepairRuntime) => RepairRuntime;
  } = {},
) {
  ensureRepairCatalog();
  registerMoneyCatalog({ id: idMoneyCatalog, en: enMoneyCatalog });
  const screen = render(<Places harness={harness} userId={userId} {...props} />);
  await settle();
  return screen;
}

async function askDiscount(
  harness: RepairHarness,
): Promise<{ ticketId: string; requestId: string }> {
  const { ticketId } = (await harness.run('openTicket', intake(harness), harness.cashierId)) as {
    ticketId: string;
  };
  const { requestId } = (await harness.approvals(
    'requestApproval',
    {
      kind: 'repair.discount',
      input: {
        ticketId,
        kind: 'discount',
        description: 'Diskon langganan',
        amount: -20_000,
        reason: 'Pelanggan langganan',
        customerAgreed: true,
      },
      reason: 'Pelanggan minta',
    },
    harness.cashierId,
  )) as { requestId: string };
  return { ticketId, requestId };
}

describe('Perlu dicek', () => {
  test('with nothing waiting says so, without empty sections', async () => {
    h = await openRepairScreenHarness(7301);
    const screen = await mount(h, h.storeOwnerId);
    expect(text(screen, 'attention.empty.title')).toBe(tn('repair.attention.empty'));
    expect(screen.query('attention.requests')).toBeNull();
    expect(screen.query('attention.band.waiting')).toBeNull();
  });

  test('a new phone still bringing in the store data does not say nothing waits', async () => {
    h = await openRepairScreenHarness(7302);
    setDataArriving(true);
    try {
      const screen = await mount(h, h.storeOwnerId);
      // The spinner shows after a short delay, as every loading state does.
      expect(await waitUntil(() => screen.query('attention.arriving') !== null)).toBe(true);
      expect(screen.query('attention.empty')).toBeNull();
    } finally {
      setDataArriving(false);
    }
  });

  test('a new phone whose syncs fail says so in words, with the way to Status data', async () => {
    h = await openRepairScreenHarness(7302);
    setDataArriving(true, true);
    try {
      const screen = await mount(h, h.storeOwnerId);
      expect(await waitUntil(() => screen.query('attention.stalled') !== null)).toBe(true);
      expect(text(screen, 'attention.stalled.title')).toBe(t('sync.firstSync.stalled'));
      expect(screen.query('attention.arriving')).toBeNull();
      expect(screen.query('attention.empty')).toBeNull();
    } finally {
      setDataArriving(false);
    }
  });

  test('shows a request while what parts cost still comes down, and never says nothing waits', async () => {
    h = await openRepairScreenHarness(7310);
    const arriving = (runtime: RepairRuntime): RepairRuntime => ({
      ...runtime,
      query: ((name: string, input: never) =>
        name === 'priceMargins'
          ? new Promise(() => undefined)
          : runtime.query(name as 'cancelFees', input)) as RepairRuntime['query'],
    });
    const nothing = await mount(h, h.ownerId, { wrap: arriving });
    expect(await waitUntil(() => nothing.query('attention.loading') !== null)).toBe(true);
    expect(nothing.query('attention.empty')).toBeNull();
    nothing.unmount();

    const { requestId } = await askDiscount(h);
    const screen = await mount(h, h.ownerId, { wrap: arriving });
    expect(await waitUntil(() => screen.query(`attention.request.${requestId}`) !== null)).toBe(
      true,
    );
    expect(text(screen, 'attention.prices')).toBe(tn('repair.attention.margins.checking'));
  });

  test('opens a request on its answer, and back from the servisan comes back here', async () => {
    h = await openRepairScreenHarness(7302);
    const { ticketId, requestId } = await askDiscount(h);
    const screen = await mount(h, h.storeOwnerId);

    const row = `attention.request.${requestId}`;
    expect(await waitUntil(() => screen.query(row) !== null)).toBe(true);
    const label = String(screen.all(row)[0]!.props['accessibilityLabel']);
    // What it is, what it is worth, which servisan, who asked and why.
    expect(label).toContain('Rp');
    expect(label).toContain(USER_NAMES.cashier);
    expect(label).toContain('Pelanggan minta');
    const number = (await h.query('getTicket', { ticketId }, h.cashierId)).rows[0]!.ticketNumber;
    expect(label).toContain(String(number));

    await press(screen, row);
    // Straight on the answer, not on the servisan with the request somewhere below.
    expect(screen.query('repair.ticket.approval.primary')).not.toBeNull();
    await press(screen, 'repair.ticket.approval.primary');
    expect(
      await waitUntil(async () => {
        const [line] = (await h!.approvalsQuery('approvalRequest', { requestId }, h!.cashierId))
          .rows;
        return line?.['status'] === 'approved';
      }),
    ).toBe(true);
    // On the servisan now, with the answer given; its back arrow returns to Perlu dicek.
    await press(screen, 'repair.ticket.back');
    expect(await waitUntil(() => screen.query('attention.empty') !== null)).toBe(true);
    expect(screen.query(row)).toBeNull();
  });

  test('is not given requests the person may not answer, and counts what else waits', async () => {
    h = await openRepairScreenHarness(7303);
    const { requestId } = await askDiscount(h);
    // The counter asked it: theirs to wait on, not to answer.
    const counter = await mount(h, h.cashierId, { refused: 2 });
    expect(counter.query(`attention.request.${requestId}`)).toBeNull();
    expect(counter.query('attention.list.refused')).not.toBeNull();
    counter.unmount();

    const other = vi.fn();
    const owner = await mount(h, h.storeOwnerId, { refused: 2, onOther: other });
    expect(text(owner, 'attention.list.refused')).toContain('2');
    await press(owner, 'attention.list.refused');
    expect(other).toHaveBeenCalledWith({ place: 'syncStatus' });
  });

  test('a list alone waits under its band, with no kinds to choose between', async () => {
    h = await openRepairScreenHarness(7309);
    const owner = await mount(h, h.storeOwnerId, { refused: 1 });
    expect(await waitUntil(() => owner.query('attention.list.refused') !== null)).toBe(true);
    expect(text(owner, 'attention.band.waiting')).toContain(tn('repair.attention.band.waiting'));
    expect(owner.query('attention.kinds')).toBeNull();
    expect(owner.query('attention.empty')).toBeNull();
  });

  test('a tapped notification opens its request on the answer; one they cannot answer leaves the list', async () => {
    h = await openRepairScreenHarness(7304);
    const { requestId } = await askDiscount(h);
    const opened = vi.fn();
    const screen = await mount(h, h.storeOwnerId, {
      openRequestId: requestId,
      onOpenedRequest: opened,
    });
    expect(await waitUntil(() => screen.query('repair.ticket.approval.primary') !== null)).toBe(
      true,
    );
    expect(opened).toHaveBeenCalledTimes(1);
    screen.unmount();

    // The counter's own request is not theirs to answer: Perlu dicek stays on its list.
    const missed = vi.fn();
    const counter = await mount(h, h.cashierId, {
      openRequestId: requestId,
      onOpenedRequest: missed,
    });
    expect(await waitUntil(() => missed.mock.calls.length === 1)).toBe(true);
    expect(counter.query('repair.ticket.approval.primary')).toBeNull();
    expect(counter.query('attention.empty')).not.toBeNull();
  });

  test('a tapped notification about a flagged record opens that record', async () => {
    h = await openRepairScreenHarness(7310);
    const opened = vi.fn();
    const screen = await mount(h, h.storeOwnerId, {
      wrap: () => demoRepairRuntime('owner', { now: NOW }),
      openRequestId: 'c-demo-1',
      onOpenedRequest: opened,
    });
    expect(await waitUntil(() => screen.query('attention.countChanges.check') !== null)).toBe(true);
    expect(opened).toHaveBeenCalledTimes(1);
  });
});

/** Pulls a page down on a phone whose sync gets through. */
async function pull(): Promise<void> {
  const through = () => Promise.resolve(null);
  function Pulled(): React.JSX.Element {
    const { onRefresh } = usePullToRefresh(through)!;
    useEffect(onRefresh, [onRefresh]);
    return <></>;
  }
  const page = render(
    <ToastProvider>
      <Pulled />
    </ToastProvider>,
  );
  await settle();
  page.unmount();
}

describe('searching and ticking', () => {
  /** The made-up store; `refusesFirst` turns down the first record marked checked, and only it. */
  const madeUp = (harness: RepairHarness, refusesFirst = false) =>
    mount(harness, harness.storeOwnerId, {
      wrap: () => {
        const demo = demoRepairRuntime('owner', { now: NOW });
        const conflicts = demo.conflicts!;
        let refuses = refusesFirst;
        const run: typeof conflicts.run = (name, input) => {
          if (!refuses) return conflicts.run(name, input);
          refuses = false;
          return Promise.reject(new DomainError('PERMISSION_DENIED'));
        };
        return { ...demo, conflicts: { ...conflicts, run } };
      },
    });
  type Screen = Awaited<ReturnType<typeof mount>>;
  const rowsOf = (screen: Screen, id: string) =>
    screen.container.queryAll((node) =>
      new RegExp(`^attention\\.${id}\\.[^.]+$`).test(String(node.props['testID'])),
    );

  test('a search finds a record past a typo among every kind, or in the kind picked', async () => {
    h = await openRepairScreenHarness(7311);
    const screen = await madeUp(h);
    expect(await waitUntil(() => screen.query('attention.kinds') !== null)).toBe(true);
    const all = text(screen, 'attention.kinds.all');
    type(screen, 'attention.search', 'xiomi redmi note');
    await settleTyping();
    expect(rowsOf(screen, 'loweredCount')).toHaveLength(1);
    expect(rowsOf(screen, 'countChange')).toHaveLength(0);
    expect(screen.query('attention.band.waiting')).toBeNull();
    // Each kind counts what the search left of it.
    expect(text(screen, 'attention.kinds.all')).not.toBe(all);
    expect(text(screen, 'attention.kinds.cash')).toMatch(/\D0$/);

    await press(screen, 'attention.kinds.cash');
    expect(screen.query('attention.noMatches')).not.toBeNull();
    type(screen, 'attention.search', '');
    await settleTyping();
    expect(rowsOf(screen, 'countChange')).toHaveLength(1);
  });

  test('ticked records are marked checked each by itself, the refused one named and kept', async () => {
    h = await openRepairScreenHarness(7312);
    const screen = await madeUp(h, true);
    expect(await waitUntil(() => screen.query('attention.kinds') !== null)).toBe(true);
    // Among every kind a row only opens.
    expect(screen.query('attention.bulk')).toBeNull();
    await press(screen, 'attention.kinds.clock');
    const [one, two] = rowsOf(screen, 'clockFar');
    expect(two).toBeDefined();
    fire(one!, 'onLongPress');
    await settle();
    expect(text(screen, 'attention.bulk.count')).toContain('1');
    fire(rowsOf(screen, 'clockFar')[1]!, 'onPress');
    await settle();
    expect(text(screen, 'attention.bulk.count')).toContain('2');
    // Another kind starts with nothing ticked.
    await press(screen, 'attention.kinds.cash');
    await press(screen, 'attention.kinds.clock');
    expect(screen.query('attention.bulk')).toBeNull();

    const kept = String(one!.props['testID']);
    const checked = String(two!.props['testID']);
    fire(screen.get(kept), 'onLongPress');
    await settle();
    fire(screen.get(checked), 'onPress');
    await settle();
    await press(screen, 'attention.bulk.check');
    await press(screen, 'attention.clockFars.checkAllAsk.confirm');
    await settle();
    expect(screen.query(checked)).toBeNull();
    expect(screen.query(kept)).not.toBeNull();
    expect(screen.query('attention.clockFars.refused')).not.toBeNull();
    expect(screen.query('attention.bulk')).toBeNull();
  });
});

describe('Catatan tertahan', () => {
  const GROUP: HeldWorkGroup = {
    deviceId: '00000000-0000-4000-8000-0000000000d1',
    deviceName: 'HP Kasir Depan',
    userId: '00000000-0000-4000-8000-0000000000a1',
    userName: 'Selfina',
    storeId: '00000000-0000-4000-8000-0000000000c1',
    leftAt: NOW - 3_600_000,
    changes: [
      {
        id: '00000000-0000-4000-8000-000000000001',
        type: 'repair.ticket_opened',
        entityType: 'repair_ticket',
        entityId: '00000000-0000-4000-8000-000000000001',
        at: NOW - 7_200_000,
      },
      {
        id: '00000000-0000-4000-8000-000000000002',
        type: 'money.payment_received',
        entityType: 'money_payment',
        entityId: '00000000-0000-4000-8000-000000000002',
        at: NOW - 5_400_000,
      },
    ],
  };
  const ROW = `attention.heldWork.${GROUP.userId}`;

  function port(): HeldWorkPort & { readonly decide: ReturnType<typeof vi.fn> } {
    let groups: readonly HeldWorkGroup[] = [GROUP];
    return {
      list: vi.fn(() => Promise.resolve(groups)),
      decide: vi.fn(
        (_group: Pick<HeldWorkGroup, 'deviceId' | 'userId' | 'storeId'>, decision: string) => {
          groups = [];
          return Promise.resolve(
            decision === 'accept'
              ? { accepted: 2, declined: 0, refused: [] }
              : { accepted: 0, declined: 2, refused: [] },
          );
        },
      ),
    };
  }

  test('a former staff member’s changes show instead of "nothing waiting", and are taken in', async () => {
    h = await openRepairScreenHarness(7305);
    const held = port();
    const screen = await mount(h, h.storeOwnerId, { heldWork: held });
    expect(await waitUntil(() => screen.query(ROW) !== null)).toBe(true);
    expect(screen.query('attention.empty')).toBeNull();
    const label = String(screen.all(ROW)[0]!.props['accessibilityLabel']);
    expect(label).toContain('Selfina');
    expect(label).toContain(tn('repair.attention.heldWork.count', { count: 2 }));
    expect(label).toContain('1 servisan');
    expect(label).toContain('1 kas');

    await press(screen, ROW);
    const changes = text(screen, 'attention.heldWork.open.changes');
    expect(changes).toContain('Servisan diterima');
    expect(changes).toContain('Pembayaran');
    await press(screen, 'attention.heldWork.accept');
    expect(held.decide).toHaveBeenCalledExactlyOnceWith(GROUP, 'accept');
    expect(await waitUntil(() => screen.query('attention.empty') !== null)).toBe(true);
    expect(screen.query(ROW)).toBeNull();
  });

  test('pulling the page down reads them again', async () => {
    h = await openRepairScreenHarness(7307);
    const held = port();
    const screen = await mount(h, h.storeOwnerId, { heldWork: held });
    expect(await waitUntil(() => screen.query(ROW) !== null)).toBe(true);
    const reads = vi.mocked(held.list).mock.calls.length;
    await pull();
    expect(vi.mocked(held.list).mock.calls.length).toBeGreaterThan(reads);
  });

  test('turning them down asks first, then sends the decline for THAT person and device', async () => {
    h = await openRepairScreenHarness(7306);
    const held = port();
    const screen = await mount(h, h.storeOwnerId, { heldWork: held });
    expect(await waitUntil(() => screen.query(ROW) !== null)).toBe(true);
    await press(screen, ROW);
    await press(screen, 'attention.heldWork.decline');
    expect(held.decide).not.toHaveBeenCalled();
    expect(text(screen, 'attention.heldWork.declineAsk')).toContain(
      tn('repair.attention.heldWork.declineAsk', { name: 'Selfina' }),
    );
    await press(screen, 'attention.heldWork.declineAsk.confirm');
    expect(held.decide).toHaveBeenCalledExactlyOnceWith(GROUP, 'decline');
    expect(await waitUntil(() => screen.query(ROW) === null)).toBe(true);
  });
});

describe('Browsers waiting for approval', () => {
  const asked = (names: readonly string[]) => ({
    waiting: names.map((name, n) => ({
      id: `r-${String(n)}`,
      name: `Chrome di Windows · ${name}`,
      detail: `Diminta oleh ${name} · 6 menit lalu`,
    })),
  });

  test('a waiting browser is a row instead of "nothing waiting", and opens Perangkat', async () => {
    h = await openRepairScreenHarness(7311);
    const onOpen = vi.fn();
    const screen = await mount(h, h.storeOwnerId, {
      browsers: { load: () => Promise.resolve(asked(['Rina'])), onOpen },
    });
    expect(await waitUntil(() => screen.query('attention.browsers.r-0') !== null)).toBe(true);
    expect(screen.query('attention.empty')).toBeNull();
    const label = String(screen.all('attention.browsers.r-0')[0]!.props['accessibilityLabel']);
    expect(label).toContain('Chrome di Windows · Rina');
    expect(label).toContain('Diminta oleh Rina');
    await press(screen, 'attention.browsers.r-0');
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  test('a browser that asks while Perlu dicek is open shows up as the app comes back in front', async () => {
    h = await openRepairScreenHarness(7313);
    let list = asked([]);
    const screen = await mount(h, h.storeOwnerId, {
      browsers: { load: () => Promise.resolve(list), onOpen: vi.fn() },
    });
    expect(screen.query('attention.browsers')).toBeNull();
    list = asked(['Rina']);
    __emitAppState('active');
    expect(await waitUntil(() => screen.query('attention.browsers.r-0') !== null)).toBe(true);
    // Answered on another device: it goes.
    list = asked([]);
    __emitAppState('active');
    expect(await waitUntil(() => screen.query('attention.browsers.r-0') === null)).toBe(true);
    // Pulling the page down asks too.
    list = asked(['Rina']);
    await pull();
    expect(await waitUntil(() => screen.query('attention.browsers.r-0') !== null)).toBe(true);
  });

  test('each waiting browser is a row; none, or a list that cannot be read, shows nothing', async () => {
    h = await openRepairScreenHarness(7312);
    const many = await mount(h, h.storeOwnerId, {
      browsers: { load: () => Promise.resolve(asked(['Rina', 'Budi'])), onOpen: vi.fn() },
    });
    expect(await waitUntil(() => many.query('attention.browsers.r-1') !== null)).toBe(true);
    expect(many.query('attention.browsers.r-0')).not.toBeNull();
    many.unmount();

    const none = await mount(h, h.storeOwnerId, {
      browsers: { load: () => Promise.resolve(asked([])), onOpen: vi.fn() },
    });
    expect(none.query('attention.empty')).not.toBeNull();
    expect(none.query('attention.browsers')).toBeNull();
    none.unmount();

    const offline = await mount(h, h.storeOwnerId, {
      browsers: { load: () => Promise.reject(new Error('offline')), onOpen: vi.fn() },
    });
    expect(offline.query('attention.empty')).not.toBeNull();
    expect(offline.query('attention.browsers')).toBeNull();
  });
});
