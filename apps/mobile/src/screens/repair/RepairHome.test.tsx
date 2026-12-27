// The repair phone flows, mounted over a real runtime: a counter intake from the board to a new
// ticket, a technician's required before and after photos, assignment, a proposed price change the
// cashier decides, the handover, live updates from a colleague, and the intake kept across a lock.
import { markSyncResult, OP_SYNC_STATUS_TABLE } from '@bolusi/core';
import { DEFAULT_LOCALE, setLocale } from '@bolusi/i18n';
import idMoneyCatalog from '@bolusi/modules/money/i18n/id.json';
import enMoneyCatalog from '@bolusi/modules/money/i18n/en.json';
import { registerMoneyCatalog } from '@bolusi/modules/money/screens';
import { ToastProvider } from '@bolusi/modules/screen-kit';
import {
  emptyIntakeDraft,
  INTAKE_PHOTO_SLOTS,
  parseRepairDraft,
  type IntakeDraft,
} from '@bolusi/modules/repair';
import { PrinterProblem, type RepairPrinting, tn } from '@bolusi/modules/repair/screens';
import { color } from '@bolusi/ui';
import { StyleSheet } from 'react-native';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { __windowMetrics } from '../../../test/doubles/react-native.js';

import {
  accessoriesBack,
  ensureRepairCatalog,
  fire,
  intake,
  openRepairScreenHarness,
  press,
  pull,
  render,
  repairRuntimeFor,
  settle,
  settleTyping,
  text,
  type,
  USER_NAMES,
  type RepairHarness,
  type RenderResult,
  waitUntil,
} from '../../../test/repair-support.js';

import type { SurfaceNav } from '../../navigation/surface.js';

import { ToastHost } from '../../shell/ToastHost.js';

import { RepairHome } from './RepairHome.js';

let h: RepairHarness | null = null;
/** A second device in the same store, when a test needs changes that arrive by sync. */
let peer: RepairHarness | null = null;
afterEach(async () => {
  await h?.close();
  h = null;
  await peer?.close();
  peer = null;
  setLocale(DEFAULT_LOCALE);
});

const NOW = new Date(2026, 9, 25, 10, 0).getTime();

async function mount(
  harness: RepairHarness,
  userId: string,
  props: Partial<Parameters<typeof RepairHome>[0]> = {},
  options: { readonly toasts?: boolean } = {},
): Promise<RenderResult> {
  ensureRepairCatalog();
  registerMoneyCatalog({ id: idMoneyCatalog, en: enMoneyCatalog });
  const home = (
    <RepairHome
      runtime={repairRuntimeFor(harness, userId)}
      now={() => NOW}
      syncChip={null}
      avatar={null}
      onOpenSyncStatus={vi.fn()}
      {...props}
    />
  );
  // With the app's toasts, as in the shell; without, a screen keeps its done note itself.
  const screen = render(
    options.toasts === true ? (
      <ToastProvider>
        <ToastHost>{home}</ToastHost>
      </ToastProvider>
    ) : (
      home
    ),
  );
  await settle();
  return screen;
}

/** `repairTypes` none: Selesai or the handover asks for them first. */
async function openTicket(
  harness: RepairHarness,
  repairTypes: readonly string[] = ['software'],
): Promise<string> {
  const input = { ...intake(harness), repairTypes: [...repairTypes] };
  const opened = (await harness.run('openTicket', input, harness.cashierId)) as {
    ticketId: string;
  };
  return opened.ticketId;
}

async function ticketRow(harness: RepairHarness, ticketId: string) {
  return (await harness.query('getTicket', { ticketId }, harness.cashierId)).rows[0];
}

/**
 * An owner's way to a servisan a request waits on, here on the board alone: its number in the
 * search. (In the app it is Perlu dicek, which `AttentionHome.test.tsx` drives.)
 */
async function findOnBoard(
  screen: RenderResult,
  harness: RepairHarness,
  ticketId: string,
): Promise<void> {
  type(screen, 'repair.board.search', String((await ticketRow(harness, ticketId)).ticketNumber));
  await settleTyping();
  expect(await waitUntil(() => screen.query(`repair.board.row.${ticketId}`) !== null)).toBe(true);
}

describe('counter intake', () => {
  // On the first Android run "Tidak dicek" showed as "Tidak": squeezed beside the check's name.
  // Where the states fit they sit on the name's line; on a narrow phone or a large system font they
  // go under the name. Either way each pill keeps its text's width.
  test('condition checks stack under the name on a narrow phone or a large font', async () => {
    h = await openRepairScreenHarness(5150);
    const screen = await mount(h, h.cashierId);
    await press(screen, 'repair.board.newIntake');
    type(screen, 'repair.intake.customer.name', 'Yohanis Wenda');
    await press(screen, 'repair.intake.primary');
    type(screen, 'repair.intake.device.brand', 'Samsung');
    type(screen, 'repair.intake.device.model', 'Galaxy A14');
    await press(screen, 'repair.intake.primary');
    const original = { ...__windowMetrics };
    try {
      for (const [width, fontScale, stacked] of [
        [411, 1, false],
        [360, 1, true],
        [411, 1.3, true],
      ] as const) {
        Object.assign(__windowMetrics, { width, fontScale });
        // Any edit re-renders the step, which reads the window again.
        type(
          screen,
          'repair.intake.condition.complaint',
          `Layar retak ${String(width * fontScale)}`,
        );
        await settle();
        const row = StyleSheet.flatten(
          screen.get('repair.intake.condition.checkRow.screen').props['style'],
        );
        expect(row['flexDirection']).toBe(stacked ? 'column' : 'row');
        const pill = StyleSheet.flatten(
          screen.get('repair.intake.condition.check.screen.not_checked').props['style'],
        );
        expect(pill['flexShrink']).toBe(0);
      }
    } finally {
      Object.assign(__windowMetrics, original);
    }
  });

  // The keyboard opened by itself on intake steps and covered "Lanjut" (Android QA): no step
  // focuses a field on its own; the person taps the field they want to fill.
  test('no intake step opens the keyboard by itself', async () => {
    h = await openRepairScreenHarness(5151);
    const screen = await mount(h, h.cashierId);
    const focused = (): number =>
      screen.container.queryAll((n) => n.props['autoFocus'] === true).length;
    await press(screen, 'repair.board.newIntake');
    expect(focused()).toBe(0);
    type(screen, 'repair.intake.customer.name', 'Yohanis Wenda');
    await press(screen, 'repair.intake.primary');
    type(screen, 'repair.intake.device.brand', 'Samsung');
    type(screen, 'repair.intake.device.model', 'Galaxy A14');
    await press(screen, 'repair.intake.primary');
    expect(screen.query('repair.intake.condition.complaint')).not.toBeNull();
    expect(focused()).toBe(0);
  });

  test('the cashier takes a repair in from the board and lands on the new ticket', async () => {
    h = await openRepairScreenHarness(5101);
    const screen = await mount(h, h.cashierId);
    await press(screen, 'repair.board.newIntake');

    // Next on an empty step names what is missing instead of moving on.
    await press(screen, 'repair.intake.primary');
    expect(screen.query('repair.intake.step.customer')).not.toBeNull();
    expect(screen.query('repair.intake.customer.name.error')).not.toBeNull();

    type(screen, 'repair.intake.customer.name', 'Yohanis Wenda');
    type(screen, 'repair.intake.customer.phone', '0812-4455-6677');
    await press(screen, 'repair.intake.primary');
    type(screen, 'repair.intake.device.brand', 'Samsung');
    type(screen, 'repair.intake.device.model', 'Galaxy A14');
    await press(screen, 'repair.intake.primary');
    type(screen, 'repair.intake.condition.complaint', 'Layar retak');
    await press(screen, 'repair.intake.condition.check.screen.issue');
    await press(screen, 'repair.intake.condition.peripheral.charger');
    await press(screen, 'repair.intake.primary');

    // All six photos are required: tapping a slot takes that one, and the primary action walks
    // round the phone taking whichever shot is still missing until there are six.
    await press(screen, 'repair.intake.photos.slot.back.press');
    expect(screen.query('repair.intake.photos.slot.back.done')).not.toBeNull();
    for (let shot = 0; shot < INTAKE_PHOTO_SLOTS.length - 1; shot += 1) {
      expect(screen.query('repair.intake.step.photos')).not.toBeNull();
      await press(screen, 'repair.intake.primary');
    }
    for (const slot of INTAKE_PHOTO_SLOTS) {
      expect(screen.query(`repair.intake.photos.slot.${slot}.done`)).not.toBeNull();
    }
    await press(screen, 'repair.intake.primary');

    // A price typed into the line counts without a separate "add" press.
    type(screen, 'repair.intake.price.description.0', 'LCD A14');
    type(screen, 'repair.intake.price.amount.0', '650.000');
    await press(screen, 'repair.intake.primary');
    expect(screen.query('repair.intake.step.review')).not.toBeNull();
    await press(screen, 'repair.intake.primary');

    expect(screen.query('repair.ticket.content')).not.toBeNull();
    expect(text(screen, 'repair.ticket.customer')).toBe('Yohanis Wenda');
    const page = await h.query('listTickets', {}, h.cashierId);
    expect(page.rows).toHaveLength(1);
    const ticket = await ticketRow(h, page.rows[0].id);
    expect(ticket.quoteTotal).toBe(650_000);
    expect(ticket.peripherals).toEqual([{ item: 'charger', label: null }]);
    expect(ticket.photos).toHaveLength(6);
  });

  test('a returning customer is picked from fuzzy matches instead of entered twice', async () => {
    h = await openRepairScreenHarness(5102);
    await openTicket(h); // registers Yohanis Wenda
    const screen = await mount(h, h.cashierId);
    await press(screen, 'repair.board.newIntake');
    type(screen, 'repair.intake.customer.name', 'yohanes');
    await settleTyping();
    const customerId = (await h.query('searchCustomers', { text: 'Yohanis' }, h.cashierId)).rows[0]
      .id as string;
    await press(screen, `repair.intake.customer.match.${customerId}`);
    expect(screen.query('repair.intake.customer.picked')).not.toBeNull();
  });

  test('an intake kept across a lock reopens at the step the user was on', async () => {
    h = await openRepairScreenHarness(5103);
    const draft: IntakeDraft = {
      kind: 'intake',
      step: 1,
      customer: { kind: 'new', name: 'Ester', phone: '' },
      device: { brand: 'Oppo', model: '', color: '', imei: '', lockKind: 'none', passcode: '' },
      complaint: '',
      repairTypes: [],
      grades: {},
      claimOf: null,
      intakeNotes: '',
      checks: {},
      peripherals: [],
      photos: {},
      ownershipVideo: null,
      lines: [],
      unlisted: [],
      downPayment: '',
      downPaymentAccount: 'cash',
      startedBy: null,
      downPaymentReference: '',
      ready: 'tomorrow',
      waiting: false,
      messagesAgreed: null,
      technicianId: null,
      bookingId: null,
      aiTurnId: null,
      toldPrice: null,
      storeJob: null,
    };
    const onDraftChange = vi.fn();
    const screen = await mount(h, h.cashierId, { restoredDraft: draft, onDraftChange });
    expect(screen.query('repair.intake.step.device')).not.toBeNull();
    type(screen, 'repair.intake.device.model', 'A57');
    await settle();
    expect(onDraftChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ device: expect.objectContaining({ brand: 'Oppo', model: 'A57' }) }),
    );
  });
});

test('a warranty claim shows the phone of its servisan instead of asking for another', async () => {
  h = await openRepairScreenHarness(5105);
  const base = emptyIntakeDraft();
  const draft: IntakeDraft = {
    ...base,
    step: 1,
    customer: { kind: 'existing', customerId: 'c-1', name: 'Ester', phone: '' },
    device: { ...base.device, brand: 'Samsung', model: 'Galaxy A54' },
    claimOf: {
      ticketId: 't-1',
      ticketNumber: 'ZQ1-0001',
      warrantyUntil: null,
      imei: '356789104455667',
    },
  };
  const screen = await mount(h, h.cashierId, { restoredDraft: draft });
  expect(screen.query('repair.intake.step.device')).not.toBeNull();
  expect(screen.query('repair.intake.device.model')).toBeNull();
  expect(screen.query('repair.intake.device.brand')).toBeNull();
  expect(text(screen, 'repair.intake.device.claimDevice')).toBe('Samsung Galaxy A54');
  // Why it is fixed is the step's help, behind the header's info button.
  await press(screen, 'repair.intake.help');
  expect(text(screen, 'repair.intake.helpText')).toBe('Garansi hanya berlaku untuk HP ini.');
  // Its IMEI is fixed too: shown, not a field to type another phone's into.
  expect(text(screen, 'repair.intake.device.imei')).toBe('356789104455667');
  expect(screen.query('repair.intake.device.imei.field')).toBeNull();
});

test('a claim shows the lock its servisan had and asks about it, until it is answered', async () => {
  h = await openRepairScreenHarness(5106);
  const base = emptyIntakeDraft();
  const draft: IntakeDraft = {
    ...base,
    step: 1,
    customer: { kind: 'existing', customerId: 'c-1', name: 'Ester', phone: '' },
    device: {
      ...base.device,
      brand: 'Samsung',
      model: 'Galaxy A54',
      lockKind: 'pin',
      passcode: '1234',
    },
    claimOf: {
      ticketId: 't-1',
      ticketNumber: 'ZQ1-0001',
      warrantyUntil: null,
      imei: '',
      lockAsked: false,
    },
  };
  const screen = await mount(h, h.cashierId, { restoredDraft: draft });
  expect(text(screen, 'repair.intake.device.lock.filledFrom')).toContain('ZQ1');
  await press(screen, 'repair.intake.device.lock.kind.none');
  expect(screen.query('repair.intake.device.lock.filledFrom')).toBeNull();
});

describe('an intake restored after the app died mid-submit', () => {
  const restored = (ticketId: string): IntakeDraft => {
    const base = emptyIntakeDraft();
    return {
      ...base,
      step: 5,
      customer: { kind: 'new', name: 'Yohanis Wenda', phone: '0812-4455-6677' },
      device: { ...base.device, brand: 'Samsung', model: 'Galaxy A14' },
      complaint: 'Layar retak',
      ticketId,
    };
  };

  test('whose ticket was already opened shows that ticket and clears the draft', async () => {
    h = await openRepairScreenHarness(5104);
    const ticketId = '01920000-0000-7000-8000-00000000a151';
    await h.run('openTicket', { ...intake(h), ticketId }, h.cashierId);
    const onDraftChange = vi.fn();
    const screen = await mount(h, h.cashierId, {
      restoredDraft: restored(ticketId),
      onDraftChange,
    });
    await settle();

    expect(screen.query('repair.ticket.content')).not.toBeNull();
    expect(screen.query('repair.intake.step.review')).toBeNull();
    expect(onDraftChange).toHaveBeenLastCalledWith(null);
  });

  test('whose ticket was never opened stays on the intake with its id kept', async () => {
    h = await openRepairScreenHarness(5105);
    const ticketId = '01920000-0000-7000-8000-00000000a152';
    const onDraftChange = vi.fn();
    const screen = await mount(h, h.cashierId, {
      restoredDraft: restored(ticketId),
      onDraftChange,
    });
    await settle();

    expect(screen.query('repair.intake.step.review')).not.toBeNull();
    expect(onDraftChange).toHaveBeenLastCalledWith(expect.objectContaining({ ticketId }));
  });

  test('gives the work to nobody when the technician it names has left', async () => {
    h = await openRepairScreenHarness(5107);
    const ticketId = '01920000-0000-7000-8000-00000000a153';
    const kept = async (technicianId: string): Promise<IntakeDraft> => {
      const onDraftChange = vi.fn();
      const screen = await mount(h!, h!.managerId, {
        restoredDraft: { ...restored(ticketId), technicianId },
        onDraftChange,
      });
      await settle();
      screen.unmount();
      return onDraftChange.mock.lastCall?.[0] as IntakeDraft;
    };

    expect((await kept(h.technicianId)).technicianId).toBe(h.technicianId);
    expect((await kept('01920000-0000-7000-8000-00000000a154')).technicianId).toBeNull();
  });

  test('a new intake takes its ticket id up front, so the saved draft carries it', async () => {
    h = await openRepairScreenHarness(5106);
    const onDraftChange = vi.fn();
    const screen = await mount(h, h.cashierId, { onDraftChange });
    await press(screen, 'repair.board.newIntake');
    type(screen, 'repair.intake.customer.name', 'Ester');
    await settle();
    const saved = onDraftChange.mock.lastCall?.[0] as IntakeDraft;
    expect(saved.ticketId).toEqual(expect.any(String));
  });
});

describe('technician work', () => {
  test('a start that is refused is said on the step, which stays open', async () => {
    h = await openRepairScreenHarness(5202);
    const ticketId = await openTicket(h);
    const real = repairRuntimeFor(h, h.technicianId);
    const runtime = {
      ...real,
      run: ((name: string, input: unknown) =>
        name === 'startWork'
          ? Promise.reject(new Error('refused'))
          : real.run(name as never, input as never)) as typeof real.run,
    };
    const screen = await mount(h, h.technicianId, { runtime });
    await press(screen, 'repair.board.views.unassigned');
    await press(screen, `repair.board.row.${ticketId}`);
    await press(screen, 'repair.ticket.action.start');
    await press(screen, 'repair.work.before.take.press');
    await press(screen, 'repair.work.before.primary');
    expect(screen.query('repair.work.before.error')).not.toBeNull();
    expect(screen.query('repair.work.before')).not.toBeNull();
  });

  test('starting needs a before photo and marking repaired needs an after photo', async () => {
    h = await openRepairScreenHarness(5201);
    const ticketId = await openTicket(h, []);
    const screen = await mount(h, h.technicianId);

    // A technician opens on their own queue; the unassigned ticket is under Unassigned.
    await press(screen, 'repair.board.views.unassigned');
    await press(screen, `repair.board.row.${ticketId}`);
    await press(screen, 'repair.ticket.action.start');
    expect(screen.query('repair.work.before')).not.toBeNull();
    expect(screen.all('repair.work.before.primary')[0]!.props['disabled']).toBe(true);
    await press(screen, 'repair.work.before.take.press');
    await press(screen, 'repair.work.before.primary');
    // Back on the ticket, the fixed banner says what just happened.
    expect(screen.query('repair.ticket.done')).not.toBeNull();

    let ticket = await ticketRow(h, ticketId);
    expect(ticket.outcome).toBe('in_repair');
    expect(ticket.technicianId).toBe(h.technicianId);
    expect(text(screen, 'repair.ticket.technician')).toContain(USER_NAMES.technician);

    await press(screen, 'repair.ticket.action.markRepaired');
    // Taken in without its repair types, it asks for them first: the warranty comes from them.
    expect(screen.query('repair.work.after')).toBeNull();
    expect(screen.all('repair.repairTypes.primary')[0]!.props['disabled']).toBe(true);
    await press(screen, 'repair.repairTypes.type.software');
    await press(screen, 'repair.repairTypes.primary');
    expect((await ticketRow(h, ticketId)).repairTypes).toHaveLength(1);
    await press(screen, 'repair.work.after.take.press');
    type(screen, 'repair.work.after.note', 'Ganti LCD');
    await press(screen, 'repair.work.after.primary');
    ticket = await ticketRow(h, ticketId);
    expect(ticket.outcome).toBe('repaired');
    expect(ticket.photos.filter((p: { slot: string }) => p.slot.startsWith('after:'))).toHaveLength(
      1,
    );
  });

  test('a start pressed by mistake is taken back from the Batalkan toast', async () => {
    h = await openRepairScreenHarness(5203);
    const ticketId = await openTicket(h);
    ensureRepairCatalog();
    registerMoneyCatalog({ id: idMoneyCatalog, en: enMoneyCatalog });
    const screen = render(
      <ToastProvider>
        <ToastHost>
          <RepairHome
            runtime={repairRuntimeFor(h, h.technicianId)}
            now={() => NOW}
            syncChip={null}
            avatar={null}
            onOpenSyncStatus={vi.fn()}
          />
        </ToastHost>
      </ToastProvider>,
    );
    await settle();
    await press(screen, 'repair.board.views.unassigned');
    await press(screen, `repair.board.row.${ticketId}`);
    await press(screen, 'repair.ticket.action.start');
    await press(screen, 'repair.work.before.take.press');
    await press(screen, 'repair.work.before.primary');
    // The toast says what happened, in place of the banner, with Batalkan beside it.
    expect(screen.query('repair.ticket.done')).toBeNull();
    expect(text(screen, 'toast.message')).toBe(tn('repair.done.start'));
    expect((await ticketRow(h, ticketId)).outcome).toBe('in_repair');

    await press(screen, 'toast.action');
    const ticket = await ticketRow(h, ticketId);
    expect(ticket.outcome).toBe('received');
    expect(ticket.technicianId).toBeNull();
    expect(screen.query('toast')).toBeNull();
  });

  test('the cashier assigns from the technicians who can work repairs', async () => {
    h = await openRepairScreenHarness(5202);
    const ticketId = await openTicket(h);
    const screen = await mount(h, h.cashierId);
    await press(screen, `repair.board.row.${ticketId}`);
    await press(screen, 'repair.ticket.action.assign');

    expect(screen.query(`repair.assign.row.${h.technicianId}`)).not.toBeNull();
    expect(screen.query(`repair.assign.row.${h.technician2Id}`)).not.toBeNull();
    // The cashier and the user with no grants cannot work repairs, so they are not offered.
    expect(screen.query(`repair.assign.row.${h.cashierId}`)).toBeNull();
    expect(screen.query(`repair.assign.row.${h.zeroUserId}`)).toBeNull();

    await press(screen, `repair.assign.row.${h.technician2Id}`);
    expect((await ticketRow(h, ticketId)).technicianId).toBe(h.technician2Id);
    expect(text(screen, 'repair.ticket.technician')).toContain(USER_NAMES.technician2);
  });

  test('several servisan ticked on the board go to one technician, each its own change', async () => {
    h = await openRepairScreenHarness(5203);
    const [a, b, c] = [await openTicket(h), await openTicket(h), await openTicket(h)];
    let nav: SurfaceNav | null = null;
    const screen = await mount(
      h,
      h.cashierId,
      {
        onRegisterSurfaceNav: (next) => {
          nav = next;
        },
      },
      { toasts: true },
    );
    // A long press starts ticking; then a tap ticks instead of opening.
    fire(screen.get(`repair.board.row.${a}`), 'onLongPress');
    await settle();
    await press(screen, `repair.board.row.${b}`);
    expect(text(screen, 'repair.board.bulk')).toContain('2 dipilih');
    expect(screen.query('repair.board.newIntake')).toBeNull();
    // Back clears the ticks before anything else.
    expect((nav as SurfaceNav | null)?.handleBack()).toBe(true);
    await settle();
    expect(screen.query('repair.board.bulk')).toBeNull();
    expect(screen.query('repair.board.newIntake')).not.toBeNull();

    fire(screen.get(`repair.board.row.${a}`), 'onLongPress');
    await settle();
    await press(screen, `repair.board.row.${b}`);
    await press(screen, 'repair.board.bulk.assign');
    expect(text(screen, 'repair.assignMany')).toContain('Pilih teknisi untuk 2 servisan');
    // Meanwhile the owner cancels one: the server refuses that one only.
    await h.run('cancelTicket', { ticketId: b, reason: 'Pelanggan batal', fee: 0 }, h.storeOwnerId);
    await press(screen, `repair.assignMany.row.${h.technician2Id}`);

    expect((await ticketRow(h, a)).technicianId).toBe(h.technician2Id);
    expect((await ticketRow(h, b)).technicianId).toBeNull();
    expect((await ticketRow(h, c)).technicianId).toBeNull();
    expect(text(screen, 'toast')).toContain(`1 servisan diberikan ke ${USER_NAMES.technician2}.`);
    const number = String((await ticketRow(h, b)).ticketNumber);
    expect(text(screen, 'repair.board.bulk.refused')).toContain(`1 tidak bisa diubah: ${number} (`);

    // Batalkan gives the one that went back to no technician.
    await press(screen, 'toast.action');
    expect((await ticketRow(h, a)).technicianId).toBeNull();
  });
});

describe('the board', () => {
  test("shows the customer's name and the phone in full, wrapping instead of cutting", async () => {
    h = await openRepairScreenHarness(5311);
    const ticketId = await openTicket(h);
    const screen = await mount(h, h.cashierId);
    const name = screen.get(`repair.board.row.${ticketId}.customer`);
    expect(name.props.numberOfLines).toBeUndefined();
    screen.unmount();
  });
});

describe('price changes and handover', () => {
  test('a technician proposes, the cashier applies it with the customer agreeing', async () => {
    h = await openRepairScreenHarness(5301);
    const ticketId = await openTicket(h);
    const tech = await mount(h, h.technicianId);
    await press(tech, 'repair.board.views.unassigned');
    await press(tech, `repair.board.row.${ticketId}`);
    await press(tech, 'repair.ticket.action.proposePrice');
    type(tech, 'repair.price.propose.description', 'Baterai');
    type(tech, 'repair.price.propose.amount', '150000');
    type(tech, 'repair.price.propose.reason', 'Baterai kembung');
    await press(tech, 'repair.price.propose.primary');
    tech.unmount();

    const proposal = (await ticketRow(h, ticketId)).quoteLines.find(
      (line: { status: string }) => line.status === 'proposed',
    );
    expect(proposal).toBeDefined();

    const cashier = await mount(h, h.cashierId);
    await press(cashier, `repair.board.row.${ticketId}`);
    // One proposal: the bottom action opens it, so there is no second "decide" in the price list.
    expect(cashier.query(`repair.ticket.decide.${proposal.id}`)).toBeNull();
    await press(cashier, 'repair.ticket.action.decidePrice');
    await press(cashier, 'repair.proposal.primary');
    const ticket = await ticketRow(h, ticketId);
    expect(ticket.quoteTotal).toBe(750_000 + 150_000);
    expect(ticket.pendingProposals).toBe(0);
    expect(
      ticket.quoteLines.find((line: { id: string }) => line.id === proposal.id).customerAgreed,
    ).toBe(true);
  });

  test('on a cancelled ticket a leftover proposal is history, and handover charges only the fee', async () => {
    h = await openRepairScreenHarness(5305);
    const ticketId = await openTicket(h);
    await h.run(
      'proposeQuoteChange',
      { ticketId, kind: 'part', description: 'Baterai', amount: 150_000, reason: 'Kembung' },
      h.technicianId,
    );
    await h.run(
      'cancelTicket',
      { ticketId, reason: 'Pelanggan batal', fee: 25_000 },
      h.storeOwnerId,
    );

    const screen = await mount(h, h.cashierId);
    await press(screen, 'repair.board.views.pickup');
    await press(screen, `repair.board.row.${ticketId}`);
    expect(screen.query('repair.ticket.action.decidePrice')).toBeNull();
    expect(screen.query('repair.ticket.pendingTotal')).toBeNull();
    await press(screen, 'repair.ticket.action.handover');
    expect(screen.query('repair.handover.cancelled')).not.toBeNull();
    // What the customer signs for is the cancellation fee, never the repair price.
    expect(text(screen, 'repair.handover.total')).toContain('25.000');
    expect(text(screen, 'repair.handover.total')).not.toContain('750.000');
  });

  // QA round E: with only finished phones in the store, Aktif read as nothing to do while
  // customers were due to collect.
  test('an empty active queue points to the phones waiting for pickup, which the tab counts', async () => {
    h = await openRepairScreenHarness(5309);
    // Nothing in the store: the plain empty board.
    const before = await mount(h, h.cashierId);
    expect(before.query('ui.emptyState.cta')).toBeNull();
    expect(before.query('ui.emptyState.hint')).toBeNull();
    expect(text(before, 'repair.board.views.pickup')).toBe('Siap diambil');
    before.unmount();

    const ticketId = await openTicket(h);
    await h.run('cancelTicket', { ticketId, reason: 'Pelanggan batal', fee: 0 }, h.storeOwnerId);
    const screen = await mount(h, h.cashierId);
    expect(text(screen, 'ui.emptyState.title')).toBe('Belum ada servisan aktif.');
    expect(screen.query('ui.emptyState.hint')).toBeNull();
    expect(text(screen, 'ui.emptyState.cta')).toBe('1 HP siap diambil');
    // The count is a badge beside the label, never "(1)" in it.
    expect(text(screen, 'repair.board.views.pickup.count')).toBe('1');
    await press(screen, 'ui.emptyState.cta');
    expect(screen.query(`repair.board.row.${ticketId}`)).not.toBeNull();
    screen.unmount();

    // Technicians do not hand phones back, so their board is not told.
    const tech = await mount(h, h.technicianId);
    expect(text(tech, 'repair.board.views.pickup')).toBe('Siap diambil');
  });

  // Android QA: a cancelled servisan's DP went back through the account it came in by without the
  // counter being told; now the cancel form and the handover both say what goes back, and how.
  test('a DP above the cancel fee is said to go back, and the handover says through what', async () => {
    h = await openRepairScreenHarness(5307);
    await h.run(
      'setCancelFees',
      { beforeWork: 10_000, afterWork: 50_000, unrepairable: 0 },
      h.storeOwnerId,
    );
    const ticketId = await openTicket(h);
    await h.run('recordDownPayment', { ticketId, amount: 90_000 }, h.cashierId);

    const owner = await mount(h, h.storeOwnerId);
    await press(owner, `repair.board.row.${ticketId}`);
    // QA round F: Batalkan servisan is in "Lainnya" too, besides the end of the page.
    expect(owner.query('repair.ticket.action.cancel')).not.toBeNull();
    await press(owner, 'repair.ticket.more.open');
    expect(text(owner, 'repair.ticket.more.cancel')).toContain('Batalkan servisan');
    await press(owner, 'repair.ticket.more.cancel');
    expect(text(owner, 'repair.cancel.consequence')).toContain('80.000');
    owner.unmount();

    await h.run('cancelTicket', { ticketId, reason: 'Pelanggan batal' }, h.storeOwnerId);
    const screen = await mount(h, h.cashierId);
    await press(screen, 'repair.board.views.pickup');
    await press(screen, `repair.board.row.${ticketId}`);
    await press(screen, 'repair.ticket.action.handover');
    expect(text(screen, 'repair.handover.refund.cash')).toMatch(/Kembalikan tunai.*80\.000/);
  });

  test('leaving the handover after taking a photo asks first', async () => {
    h = await openRepairScreenHarness(5306);
    const ticketId = await openTicket(h);
    await h.run('cancelTicket', { ticketId, reason: 'Pelanggan batal', fee: 0 }, h.storeOwnerId);
    const screen = await mount(h, h.cashierId);
    await press(screen, 'repair.board.views.pickup');
    await press(screen, `repair.board.row.${ticketId}`);
    await press(screen, 'repair.ticket.action.handover');
    expect(screen.query('repair.handover.primaryHint')).not.toBeNull();
    await press(screen, 'repair.handover.photo.press');
    await press(screen, 'repair.handover.back');
    expect(screen.query('repair.handover.discard')).not.toBeNull();
    expect(screen.query('repair.handover')).not.toBeNull();
  });

  test('handover takes a photo and the customer signature, then the ticket is returned', async () => {
    h = await openRepairScreenHarness(5302);
    const ticketId = await openTicket(h);
    await h.run('startWork', { ticketId, beforePhotos: [h.photo(40)] }, h.technicianId);
    await h.run('markRepaired', { ticketId, afterPhotos: [h.photo(41)] }, h.technicianId);

    const screen = await mount(h, h.cashierId);
    await press(screen, 'repair.board.views.pickup');
    await press(screen, `repair.board.row.${ticketId}`);
    await press(screen, 'repair.ticket.action.handover');
    expect(screen.all('repair.handover.primary')[0]!.props['disabled']).toBe(true);
    await press(screen, 'repair.handover.photo.press');
    await press(screen, 'repair.handover.signature.press');
    // Not until the counter went through the checks and the accessories with the customer.
    expect(screen.all('repair.handover.primary')[0]!.props['disabled']).toBe(true);
    for (const line of [
      'check.customerTried',
      'check.repairWorks',
      'accessory.charger',
      'accessory.case',
    ]) {
      await press(screen, `repair.handover.check.${line}`);
    }
    await press(screen, 'repair.handover.primary');

    const ticket = await ticketRow(h, ticketId);
    expect(ticket.location).toBe('returned');
    expect(ticket.photos.map((p: { slot: string }) => p.slot)).toEqual(
      expect.arrayContaining(['handover', 'signature']),
    );
    // The ticket now shows the handover photo and signature with the rest of its photos.
    expect(screen.query('repair.ticket.photos.strip.handover')).not.toBeNull();
    expect(screen.query('repair.ticket.photos.strip.signature')).not.toBeNull();
  });

  test('a half-filled handover survives the screens remounting (a system font change)', async () => {
    h = await openRepairScreenHarness(5307);
    const ticketId = await openTicket(h);
    await h.run('startWork', { ticketId, beforePhotos: [h.photo(40)] }, h.technicianId);
    await h.run('markRepaired', { ticketId, afterPhotos: [h.photo(41)] }, h.technicianId);

    const onDraftChange = vi.fn();
    const before = await mount(h, h.cashierId, { onDraftChange });
    await press(before, 'repair.board.views.pickup');
    await press(before, `repair.board.row.${ticketId}`);
    await press(before, 'repair.ticket.action.handover');
    await press(before, 'repair.handover.photo.press');
    await press(before, 'repair.handover.signature.press');
    for (const line of [
      'check.customerTried',
      'check.repairWorks',
      'accessory.charger',
      'accessory.case',
    ]) {
      await press(before, `repair.handover.check.${line}`);
    }
    type(before, 'repair.handover.note', 'Casing tergores sedikit');
    await settleTyping();
    // What the shell writes to the workspace, read back as the next mount reads it.
    const kept = parseRepairDraft(JSON.parse(JSON.stringify(onDraftChange.mock.lastCall?.[0])));
    expect(kept).toEqual(expect.objectContaining({ kind: 'handover', ticketId }));
    // The shell remounts every screen when the font size changes; the draft is all that is left.
    before.unmount();

    // The photo and signature are still on disk, so the kept refs load.
    const runtime = repairRuntimeFor(h, h.cashierId);
    const after = await mount(h, h.cashierId, {
      restoredDraft: kept,
      onDraftChange,
      runtime: {
        ...runtime,
        loadThumbnail: () => Promise.resolve({ kind: 'ready', uri: 'file:///kept.jpg' }),
      },
    });
    expect(after.query('repair.handover')).not.toBeNull();
    expect(after.query('repair.handover.photoThumb.image')).not.toBeNull();
    expect(after.query('repair.handover.signatureThumb.image')).not.toBeNull();
    expect(after.get('repair.handover.note.field').props['value']).toBe('Casing tergores sedikit');
    // Every check is still ticked, so the counter does not have to go through them again.
    expect(after.all('repair.handover.primary')[0]!.props['disabled']).toBe(false);
    await press(after, 'repair.handover.primary');

    expect((await ticketRow(h, ticketId)).location).toBe('returned');
    expect(onDraftChange).toHaveBeenLastCalledWith(null);
  });

  // A manager's credit limit is said before the handover, not refused at the end (round 2 QA, F6).
  test('a manager is told the Bayar nanti limit, and asks an owner beyond it', async () => {
    h = await openRepairScreenHarness(5309);
    const repairedTicket = async (downPayment: number | null): Promise<string> => {
      const { ticketId } = (await h!.run(
        'openTicket',
        { ...intake(h!, downPayment === null ? {} : { downPayment }), repairTypes: ['software'] },
        h!.cashierId,
      )) as { ticketId: string };
      await h!.run('startWork', { ticketId, beforePhotos: [h!.photo(40)] }, h!.technicianId);
      await h!.run('markRepaired', { ticketId, afterPhotos: [h!.photo(41)] }, h!.technicianId);
      return ticketId;
    };
    const big = await repairedTicket(null);
    const small = await repairedTicket(700_000);
    const screen = await mount(h, h.managerId);
    await press(screen, 'repair.board.views.pickup');
    await press(screen, `repair.board.row.${big}`);
    await press(screen, 'repair.ticket.action.handover');
    // Rp\u00A0750.000 due is above the Rp\u00A0100.000 limit: an owner is asked, and the limit is said.
    await press(screen, 'repair.handover.payLater');
    expect(text(screen, 'repair.handover.asks')).toBe('Melebihi batas Anda. Perlu persetujuan.');
    expect(text(screen, 'repair.handover.limit')).toBe('Batas bayar nanti Anda Rp\u00A0100.000.');
    expect(screen.query('repair.handover.askPayLater')).not.toBeNull();
    screen.unmount();
    const again = await mount(h, h.managerId);
    await press(again, 'repair.board.views.pickup');
    await press(again, `repair.board.row.${small}`);
    await press(again, 'repair.ticket.action.handover');
    await press(again, 'repair.handover.payLater');
    expect(text(again, 'repair.handover.limit')).toBe('Batas bayar nanti Anda Rp\u00A0100.000.');
    expect(again.query('repair.handover.asks')).toBeNull();
  });

  test('a kept handover whose photo is gone asks for it again instead of sending it missing', async () => {
    h = await openRepairScreenHarness(5308);
    const ticketId = await openTicket(h);
    await h.run('cancelTicket', { ticketId, reason: 'Pelanggan batal', fee: 0 }, h.storeOwnerId);
    const screen = await mount(h, h.cashierId, {
      restoredDraft: {
        kind: 'handover',
        ticketId,
        photo: h.photo(60),
        signature: null,
        note: 'Ambil besok',
        ticked: [],
        payment: { lines: null, payLater: false, unpaidReason: '' },
      },
    });
    await settle();
    expect(screen.query('repair.handover')).not.toBeNull();
    expect(screen.get('repair.handover.note.field').props['value']).toBe('Ambil besok');
    // This runtime's thumbnails never load, as for a capture deleted after a day unsaved.
    expect(screen.query('repair.handover.photoThumb.unavailable')).toBeNull();
    expect(screen.query('repair.handover.photoThumb.loading')).toBeNull();
  });
});

describe('Bayar nanti (owners; the counter asks)', () => {
  test('the counter asks at handover, and once an owner approves, hands the phone over unpaid', async () => {
    h = await openRepairScreenHarness(5521);
    const ticketId = await openTicket(h);
    await h.run('startWork', { ticketId, beforePhotos: [h.photo(70)] }, h.technicianId);
    await h.run('markRepaired', { ticketId, afterPhotos: [h.photo(71)] }, h.technicianId);
    const checks = [
      'check.customerTried',
      'check.repairWorks',
      'accessory.charger',
      'accessory.case',
    ];

    const counter = await mount(h, h.cashierId);
    await press(counter, 'repair.board.views.pickup');
    await press(counter, `repair.board.row.${ticketId}`);
    await press(counter, 'repair.ticket.action.handover');
    await press(counter, 'repair.handover.payLater');
    expect(text(counter, 'repair.handover.asks')).toBe(tn('repair.handover.askFirst'));
    // Not theirs at all, so no limit to show.
    expect(counter.query('repair.handover.limit')).toBeNull();
    // Asking needs the reason, which the owner reads.
    expect(counter.all('repair.handover.askPayLater')[0]!.props['disabled']).toBe(true);
    type(counter, 'repair.handover.unpaidReason', 'Gajian Jumat');
    await settle();
    await press(counter, 'repair.handover.askPayLater');
    // Read live: the request shows as it lands.
    expect(await waitUntil(() => counter.query('repair.handover.waiting') !== null)).toBe(true);
    expect(text(counter, 'repair.handover.primaryHint')).toBe(tn('repair.hint.payLaterWaiting'));
    counter.unmount();

    const owner = await mount(h, h.storeOwnerId);
    await findOnBoard(owner, h, ticketId);
    await press(owner, `repair.board.row.${ticketId}`);
    const [request] = (
      await h.approvalsQuery('approvalRequests', { targetId: ticketId }, h.storeOwnerId)
    ).rows;
    expect(request).toMatchObject({ status: 'waiting', amount: 750_000, reason: 'Gajian Jumat' });
    await press(owner, `repair.ticket.approvals.${request!.id}`);
    await press(owner, 'repair.ticket.approval.primary');
    // Approving lets the counter do it; the phone is still in the store.
    expect((await ticketRow(h, ticketId)).location).toBe('in_store');
    owner.unmount();

    const back = await mount(h, h.cashierId);
    await press(back, 'repair.board.views.pickup');
    await press(back, `repair.board.row.${ticketId}`);
    await press(back, 'repair.ticket.action.handover');
    await press(back, 'repair.handover.payLater');
    expect(await waitUntil(() => back.query('repair.handover.permitted') !== null)).toBe(true);
    type(back, 'repair.handover.unpaidReason', 'Gajian Jumat');
    await press(back, 'repair.handover.photo.press');
    await press(back, 'repair.handover.signature.press');
    for (const line of checks) await press(back, `repair.handover.check.${line}`);
    await settle();
    await press(back, 'repair.handover.primary');
    expect((await ticketRow(h, ticketId)).location).toBe('returned');
    back.unmount();

    // Gone home unpaid: the list and the servisan say so, and the counter takes the money there.
    const list = await mount(h, h.cashierId);
    await findOnBoard(list, h, ticketId);
    expect(list.query(`repair.board.row.${ticketId}.owed`)).not.toBeNull();
    await press(list, `repair.board.row.${ticketId}`);
    expect(list.query('repair.ticket.unpaid')).not.toBeNull();
    expect(text(list, 'repair.ticket.downPaymentRows')).toMatch(/Sisa bayar.*750\.000/s);
    await press(list, 'repair.ticket.receive');
    expect(list.query('repair.ticket.receive.pay')).not.toBeNull();
  });
});

describe('Bayar nanti asked with part paid now', () => {
  test('it comes back as asked, holds once approved, and paying less asks again', async () => {
    h = await openRepairScreenHarness(5522);
    const ticketId = await openTicket(h);
    await h.run('startWork', { ticketId, beforePhotos: [h.photo(72)] }, h.technicianId);
    await h.run('markRepaired', { ticketId, afterPhotos: [h.photo(73)] }, h.technicianId);
    const amount = 'repair.handover.pay.line0.amount.field';
    const requests = async () =>
      (await h!.approvalsQuery('approvalRequests', { targetId: ticketId }, h!.storeOwnerId)).rows;
    const reopened = async () => {
      const screen = await mount(h!, h!.cashierId);
      await press(screen, 'repair.board.views.pickup');
      await press(screen, `repair.board.row.${ticketId}`);
      await press(screen, 'repair.ticket.action.handover');
      await press(screen, 'repair.handover.payLater');
      expect(await waitUntil(() => screen.query(amount) !== null)).toBe(true);
      return screen;
    };
    const ask = (paidNow: number) =>
      h!.approvals(
        'requestApproval',
        { kind: 'repair.payLater', input: { ticketId, paidNow }, reason: 'Gajian Jumat' },
        h!.cashierId,
      );
    await ask(300_000);

    const counter = await reopened();
    expect(counter.get(amount).props['value']).toBe('300.000');
    expect(counter.get('repair.handover.unpaidReason.field').props['value']).toBe('Gajian Jumat');
    expect(text(counter, 'repair.handover.waiting')).toBe(tn('repair.handover.payLaterWaiting'));
    expect(text(counter, 'repair.handover.holds')).toBe(
      'Berlaku jika Rp\u00A0300.000 dibayar sekarang.',
    );
    // Less than asked: not waited for but asked again, in place of the first.
    type(counter, 'repair.handover.pay.line0.amount', '200000');
    await settle();
    expect(counter.query('repair.handover.waiting')).toBeNull();
    expect(text(counter, 'repair.handover.asks')).toContain('minta persetujuan lagi');
    await press(counter, 'repair.handover.askPayLater');
    expect(await waitUntil(() => counter.query('repair.handover.waiting') !== null)).toBe(true);
    const waiting = (await requests()).filter((row) => row.status === 'waiting');
    expect(waiting).toMatchObject([{ amount: 550_000 }]);
    counter.unmount();

    await h.approvals('approveRequest', { requestId: waiting[0]!.id }, h.storeOwnerId);
    const back = await reopened();
    expect(back.get(amount).props['value']).toBe('200.000');
    expect(text(back, 'repair.handover.holds')).toContain('200.000');
    expect(back.query('repair.handover.permitted')).not.toBeNull();
    expect(back.query('repair.handover.askPayLater')).toBeNull();
  });
});

describe('a down payment fix (owners; the counter asks)', () => {
  test('the counter asks to fix a DP, and the owner’s yes fixes it', async () => {
    h = await openRepairScreenHarness(5531);
    const ticketId = await openTicket(h);
    await h.run('recordDownPayment', { ticketId, amount: 100_000 }, h.cashierId);

    const counter = await mount(h, h.cashierId);
    await press(counter, `repair.board.row.${ticketId}`);
    await press(counter, 'repair.ticket.downPayment.correct');
    type(counter, 'repair.downPayment.amount', '80.000');
    type(counter, 'repair.downPayment.reason', 'Salah ketik');
    await settle();
    expect(text(counter, 'repair.downPayment.asks')).toBe(tn('repair.approval.needsApproval'));
    await press(counter, 'repair.downPayment.primary');
    expect((await ticketRow(h, ticketId)).downPayment).toBe(100_000);
    const [request] = (
      await h.approvalsQuery('approvalRequests', { targetId: ticketId }, h.cashierId)
    ).rows;
    expect(request).toMatchObject({ kind: 'repair.downPayment', amount: 20_000 });
    counter.unmount();

    const owner = await mount(h, h.storeOwnerId);
    await findOnBoard(owner, h, ticketId);
    await press(owner, `repair.board.row.${ticketId}`);
    await press(owner, `repair.ticket.approvals.${request!.id}`);
    await press(owner, 'repair.ticket.approval.primary');
    expect((await ticketRow(h, ticketId)).downPayment).toBe(80_000);
  });

  test('a manager cannot approve a DP fix beyond their limit; the asker sees the answer and its note', async () => {
    h = await openRepairScreenHarness(5532);
    const ticketId = await openTicket(h);
    await h.run('recordDownPayment', { ticketId, amount: 100_000 }, h.cashierId);

    const counter = await mount(h, h.cashierId);
    await press(counter, `repair.board.row.${ticketId}`);
    await press(counter, 'repair.ticket.downPayment.correct');
    type(counter, 'repair.downPayment.amount', '40.000');
    type(counter, 'repair.downPayment.reason', 'Salah ketik');
    await settle();
    await press(counter, 'repair.downPayment.primary');
    expect(text(counter, 'repair.ticket.done')).toBe('Permintaan dikirim ke pemilik.');
    const [request] = (
      await h.approvalsQuery('approvalRequests', { targetId: ticketId }, h.cashierId)
    ).rows;

    // Rp\u00A060.000 off is beyond the manager's Rp\u00A030.000: only rejecting is offered.
    const manager = await mount(h, h.managerId);
    await findOnBoard(manager, h, ticketId);
    await press(manager, `repair.board.row.${ticketId}`);
    await press(manager, `repair.ticket.approvals.${request!.id}`);
    expect(manager.all('repair.ticket.approval.primary')[0]!.props['disabled']).toBe(true);
    expect(text(manager, 'repair.ticket.approval.primaryHint')).toMatch(
      /^Melebihi batas Anda \(Rp\s?30\.000\)\. Hanya pemilik yang bisa menyetujui\.$/,
    );
    type(manager, 'repair.ticket.approval.note', 'Pakai nota DP yang asli');
    await settle();
    await press(manager, 'repair.ticket.approval.reject');
    manager.unmount();

    // The asker's notice goes once it is answered, and the answer carries the note.
    await waitUntil(() => counter.query('repair.ticket.done') === null);
    expect(text(counter, `repair.ticket.approvals.${request!.id}`)).toContain(
      'Pakai nota DP yang asli',
    );
    expect((await ticketRow(h, ticketId)).downPayment).toBe(100_000);
  });

  test('a manager’s DP fix counts earlier fixes on the servisan, and says so', async () => {
    h = await openRepairScreenHarness(5533);
    const ticketId = await openTicket(h);
    await h.run('recordDownPayment', { ticketId, amount: 100_000 }, h.cashierId);
    await h.run(
      'correctDownPayment',
      { ticketId, amount: 80_000, reason: 'Salah ketik' },
      h.storeOwnerId,
    );

    // 80.000 to 70.000 is Rp\u00A010.000 now, Rp\u00A030.000 with the owner's earlier fix: still within.
    const manager = await mount(h, h.managerId);
    await press(manager, `repair.board.row.${ticketId}`);
    await press(manager, 'repair.ticket.downPayment.correct');
    // Said as soon as the amount is typed, before any reason.
    type(manager, 'repair.downPayment.amount', '70.000');
    await settle();
    expect(text(manager, 'repair.downPayment.withEarlier')).toMatch(
      /^Ditambah perubahan DP sebelumnya, totalnya Rp\s?30\.000\.$/,
    );
    expect(manager.query('repair.downPayment.asks')).toBeNull();
    // One more rupiah off and it goes to an owner.
    type(manager, 'repair.downPayment.amount', '69.000');
    await settle();
    expect(manager.query('repair.downPayment.asks')).not.toBeNull();
    expect(text(manager, 'repair.downPayment.primary')).toBe('Minta persetujuan');
    type(manager, 'repair.downPayment.reason', 'Salah ketik lagi');
    await settle();
    expect(manager.query('repair.downPayment.asks')).not.toBeNull();
  });
});

describe('putting a mistake right', () => {
  test('a manager past the limit on Ubah biaya asks an owner instead, and the owner’s yes sets it', async () => {
    h = await openRepairScreenHarness(5534);
    await h.run(
      'setCancelFees',
      { beforeWork: 100_000, afterWork: 150_000, unrepairable: 0 },
      h.storeOwnerId,
    );
    const ticketId = await openTicket(h);
    await h.run('cancelTicket', { ticketId, reason: 'Batal' }, h.storeOwnerId);

    const manager = await mount(h, h.managerId);
    await press(manager, 'repair.board.views.pickup');
    await press(manager, `repair.board.row.${ticketId}`);
    await press(manager, 'repair.ticket.action.changeCancelFee');
    // Rp\u00A050.000 off the store's Rp\u00A0100.000 is within the manager's Rp\u00A050.000.
    type(manager, 'repair.cancelFee.feeInput', '50.000');
    await settle();
    expect(manager.query('repair.cancelFee.asks')).toBeNull();
    expect(text(manager, 'repair.cancelFee.primary')).toBe(tn('repair.cancelFee.save'));
    type(manager, 'repair.cancelFee.feeInput', '40.000');
    await settle();
    expect(text(manager, 'repair.cancelFee.asks')).toBe(tn('repair.approval.overLimit'));
    expect(text(manager, 'repair.cancelFee.primary')).toBe('Minta persetujuan');
    type(manager, 'repair.cancelFee.reason', 'Pelanggan lama');
    await settle();
    await press(manager, 'repair.cancelFee.primary');
    expect(text(manager, 'repair.ticket.done')).toBe('Permintaan dikirim ke pemilik.');
    expect((await ticketRow(h, ticketId)).cancelFee).toBe(100_000);
    manager.unmount();

    const [asked] = (
      await h.approvalsQuery('approvalRequests', { targetId: ticketId }, h.storeOwnerId)
    ).rows;
    expect(asked).toMatchObject({ kind: 'repair.cancelFee', amount: 60_000, canDecide: true });
    await h.approvals('approveRequest', { requestId: asked!.id }, h.storeOwnerId);
    expect((await ticketRow(h, ticketId)).cancelFee).toBe(40_000);
  });

  test('the counter corrects the number and the IMEI after saving; the history keeps both', async () => {
    h = await openRepairScreenHarness(5510);
    const ticketId = await openTicket(h);
    const screen = await mount(h, h.cashierId);
    await press(screen, `repair.board.row.${ticketId}`);
    await press(screen, 'repair.ticket.action.correctDetails');
    type(screen, 'repair.correct.customer.phone', '0813 1111 2222');
    type(screen, 'repair.correct.device.imei', '1234');
    await settle();
    await press(screen, 'repair.correct.primary');
    // A wrong IMEI is caught as at intake; nothing is saved.
    expect(screen.query('repair.correct.device.imei.error')).not.toBeNull();
    expect((await ticketRow(h, ticketId)).customerPhone).toBe('081244556677');
    type(screen, 'repair.correct.device.imei', '356789104455660');
    type(screen, 'repair.correct.reason', 'Salah ketik');
    await settle();
    await press(screen, 'repair.correct.primary');

    const ticket = await ticketRow(h, ticketId);
    expect(ticket).toMatchObject({ customerPhone: '081311112222', deviceImei: '356789104455660' });
    expect(text(screen, 'repair.ticket.timeline')).toContain(
      'No. HP: 0812-4455-6677 → 0813-1111-2222',
    );
  });

  test('only an owner takes a handover back, with a reason; the phone is then in the store', async () => {
    h = await openRepairScreenHarness(5511);
    const ticketId = await openTicket(h);
    await h.run('cancelTicket', { ticketId, reason: 'Pelanggan batal', fee: 0 }, h.storeOwnerId);
    await h.run(
      'returnDevice',
      {
        ticketId,
        handoverPhoto: h.photo(64),
        signature: h.photo(65),
        checklist: ['charger', 'case'].map((item) => ({
          kind: 'accessory',
          item,
          label: null,
          done: true,
        })),
      },
      h.cashierId,
    );
    const counter = await mount(h, h.cashierId);
    await press(counter, 'repair.board.views.more');
    await press(counter, 'repair.board.views.returned');
    await press(counter, `repair.board.row.${ticketId}`);
    expect(counter.query('repair.ticket.action.undoHandover')).toBeNull();
    expect(counter.query('repair.ticket.action.correctDetails')).toBeNull();
    counter.unmount();

    // On the device's clock: a handover is taken back only within a day of it.
    const owner = await mount(h, h.storeOwnerId, { now: () => h!.now() });
    await press(owner, 'repair.board.views.more');
    await press(owner, 'repair.board.views.returned');
    await press(owner, `repair.board.row.${ticketId}`);
    // QA round F: at the end of the page, and in "Lainnya" where people look for it too.
    expect(owner.query('repair.ticket.action.undoHandover')).not.toBeNull();
    await press(owner, 'repair.ticket.more.open');
    await press(owner, 'repair.ticket.more.undoHandover');
    expect(owner.all('repair.undoHandover.primary')[0]!.props['disabled']).toBe(true);
    type(owner, 'repair.undoHandover.reason', 'Salah servisan, HP masih di rak');
    await settle();
    await press(owner, 'repair.undoHandover.primary');
    const ticket = await ticketRow(h, ticketId);
    expect(ticket.location).toBe('in_store');
    expect(ticket.photos.map((p: { slot: string }) => p.slot)).not.toContain('signature');
  });
});

describe('cancelling (owners; the counter asks)', () => {
  test('the counter asks an owner to cancel, and the owner’s yes cancels it at the asked fee', async () => {
    h = await openRepairScreenHarness(5501);
    await h.run(
      'setCancelFees',
      { beforeWork: 10_000, afterWork: 50_000, unrepairable: 0 },
      h.storeOwnerId,
    );
    const ticketId = await openTicket(h);
    await h.run('startWork', { ticketId, beforePhotos: [h.photo(60)] }, h.technicianId);
    await h.run('markRepaired', { ticketId, afterPhotos: [h.photo(61)] }, h.technicianId);

    const counter = await mount(h, h.cashierId);
    await press(counter, `repair.board.views.pickup`);
    await press(counter, `repair.board.row.${ticketId}`);
    expect(counter.query('repair.ticket.action.handover')).not.toBeNull();
    expect(counter.query('repair.board.views.cancelled')).toBeNull();
    await press(counter, 'repair.ticket.action.cancel');
    // The title and "Minta persetujuan" already say it goes to an owner: no line repeats it.
    expect(counter.query('repair.cancel.asks')).toBeNull();
    await press(counter, 'repair.cancel.changeFee');
    type(counter, 'repair.cancel.feeInput', '20.000');
    type(counter, 'repair.cancel.reason', 'Pelanggan tidak jadi');
    await settle();
    await press(counter, 'repair.cancel.primary');
    // Asked, not cancelled: the request shows on the servisan, waiting.
    expect((await ticketRow(h, ticketId)).outcome).toBe('repaired');
    const [request] = (
      await h.approvalsQuery('approvalRequests', { targetId: ticketId }, h.cashierId)
    ).rows;
    // A repaired phone's cancel is measured from its price: Rp 750.000 less the Rp 20.000 fee.
    expect(request).toMatchObject({ status: 'waiting', amount: 730_000 });
    expect(counter.query(`repair.ticket.approvals.${request!.id}`)).not.toBeNull();
    // The record says the cancel waits; the counter cannot answer it, so its work goes on below.
    expect(text(counter, 'repair.ticket.cancelWaiting')).toBe(tn('repair.approval.cancelWaiting'));
    expect(counter.query('repair.ticket.action.answer')).toBeNull();
    counter.unmount();

    // The owner finds the servisan, marked as waiting, and approves it there.
    const owner = await mount(h, h.storeOwnerId);
    await findOnBoard(owner, h, ticketId);
    expect(owner.query(`repair.board.row.${ticketId}.approvalWaiting`)).not.toBeNull();
    await press(owner, `repair.board.row.${ticketId}`);
    // The answer is the owner's next step on the record.
    expect(text(owner, 'repair.ticket.action.answer')).toBe(tn('repair.approval.answer'));
    await press(owner, 'repair.ticket.action.answer');
    await press(owner, 'repair.ticket.approval.primary');
    expect(await ticketRow(h, ticketId)).toMatchObject({
      outcome: 'cancelled',
      cancelFee: 20_000,
      cancelledBy: h.storeOwnerId,
    });
  });

  test('a free cancel shows its Rp 0 fee and why', async () => {
    h = await openRepairScreenHarness(5509);
    await h.run(
      'setCancelFees',
      { beforeWork: 0, afterWork: 50_000, unrepairable: 0 },
      h.storeOwnerId,
    );
    const ticketId = await openTicket(h);

    const screen = await mount(h, h.storeOwnerId);
    await press(screen, `repair.board.row.${ticketId}`);
    await press(screen, 'repair.ticket.action.cancel');
    expect(text(screen, 'repair.cancel.consequence')).toBe(tn('repair.cancel.consequenceFree'));
    expect(text(screen, 'repair.cancel.feeAmount')).toContain('Rp\u00A00');
    expect(text(screen, 'repair.cancel.feeBasis')).toBe(tn('repair.cancel.beforeWork'));
    await press(screen, 'repair.cancel.changeFee');
    type(screen, 'repair.cancel.feeInput', '10.000');
    await settle();
    expect(text(screen, 'repair.cancel.feeAmount')).toContain('10.000');
  });

  test('the store’s after-work fee is filled in; a changed fee asks why and both are recorded', async () => {
    h = await openRepairScreenHarness(5502);
    await h.run(
      'setCancelFees',
      { beforeWork: 10_000, afterWork: 50_000, unrepairable: 0 },
      h.storeOwnerId,
    );
    const ticketId = await openTicket(h);
    await h.run('startWork', { ticketId, beforePhotos: [h.photo(62)] }, h.technicianId);

    const screen = await mount(h, h.storeOwnerId);
    await press(screen, `repair.board.row.${ticketId}`);
    await press(screen, 'repair.ticket.action.cancel');
    expect(text(screen, 'repair.cancel.feeAmount')).toContain('50.000');
    expect(screen.query('repair.cancel.feeChangedHint')).toBeNull();
    // Nothing is cancelled without a reason.
    expect(screen.all('repair.cancel.primary')[0]!.props['disabled']).toBe(true);

    await press(screen, 'repair.cancel.changeFee');
    // Grouped like every amount, and a 0 typed past turns into the amount, not "015000".
    const feeValue = (): unknown => screen.get('repair.cancel.feeInput.field').props['value'];
    expect(feeValue()).toBe('50.000');
    type(screen, 'repair.cancel.feeInput', '015000');
    await settle();
    expect(feeValue()).toBe('15.000');
    type(screen, 'repair.cancel.feeInput', '20.000');
    await settle();
    expect(text(screen, 'repair.cancel.feeAmount')).toContain('20.000');
    expect(text(screen, 'repair.cancel.feeBasis')).toContain('50.000');
    expect(screen.query('repair.cancel.feeChangedHint')).not.toBeNull();
    type(screen, 'repair.cancel.reason', 'Pelanggan langganan, biaya dikurangi');
    await settle();
    await press(screen, 'repair.cancel.primary');

    expect(await ticketRow(h, ticketId)).toMatchObject({
      outcome: 'cancelled',
      cancelFee: 20_000,
      cancelStandardFee: 50_000,
      cancelledBy: h.storeOwnerId,
    });
    expect(text(screen, 'repair.ticket.cancelFee')).toContain('20.000');
  });

  test('a manager sees how far below the store fee they may cancel before changing it', async () => {
    h = await openRepairScreenHarness(5508);
    await h.run(
      'setCancelFees',
      { beforeWork: 10_000, afterWork: 50_000, unrepairable: 0 },
      h.storeOwnerId,
    );
    const ticketId = await openTicket(h);

    const screen = await mount(h, h.managerId);
    await press(screen, `repair.board.row.${ticketId}`);
    await press(screen, 'repair.ticket.action.cancel');
    expect(screen.query('repair.cancel.limit')).toBeNull();
    await press(screen, 'repair.cancel.changeFee');
    // The manager's limit is Rp\u00A050.000, but a fee of Rp\u00A010.000 can only be cut by that much.
    expect(text(screen, 'repair.cancel.limit')).toMatch(
      /^Batas potongan biaya Anda Rp\s?10\.000\.$/,
    );
  });

  test('a manager’s room to cut the fee counts the discounts already on the servisan', async () => {
    h = await openRepairScreenHarness(5509);
    await h.run(
      'setCancelFees',
      { beforeWork: 50_000, afterWork: 80_000, unrepairable: 0 },
      h.storeOwnerId,
    );
    const ticketId = await openTicket(h);
    await h.run(
      'changeQuote',
      {
        ticketId,
        kind: 'discount',
        description: 'Diskon langganan',
        amount: -30_000,
        reason: 'Pelanggan langganan',
        customerAgreed: true,
      },
      h.storeOwnerId,
    );

    const screen = await mount(h, h.managerId);
    await press(screen, `repair.board.row.${ticketId}`);
    await press(screen, 'repair.ticket.action.cancel');
    await press(screen, 'repair.cancel.changeFee');
    // Rp\u00A050.000 less the Rp\u00A030.000 discount leaves Rp\u00A020.000 to cut.
    expect(text(screen, 'repair.cancel.limit')).toMatch(
      /^Batas potongan biaya Anda Rp\s?20\.000\.$/,
    );
    type(screen, 'repair.cancel.feeInput', '30.000');
    await settle();
    expect(screen.query('repair.cancel.asks')).toBeNull();
    type(screen, 'repair.cancel.feeInput', '29.000');
    await settle();
    expect(text(screen, 'repair.cancel.asks')).toBe(tn('repair.approval.overLimit'));
  });

  test('the owners’ cancelled view shows who cancelled, why, the fee, and a changed fee', async () => {
    h = await openRepairScreenHarness(5503);
    await h.run(
      'setCancelFees',
      { beforeWork: 10_000, afterWork: 50_000, unrepairable: 0 },
      h.storeOwnerId,
    );
    const kept = await openTicket(h);
    const changed = await openTicket(h);
    await h.run(
      'cancelTicket',
      { ticketId: kept, reason: 'Tidak jadi', fee: 10_000 },
      h.storeOwnerId,
    );
    await h.run('cancelTicket', { ticketId: changed, reason: 'Gratis', fee: 0 }, h.storeOwnerId);

    const screen = await mount(h, h.storeOwnerId);
    await press(screen, 'repair.board.views.more');
    await press(screen, 'repair.board.views.cancelled');
    expect(text(screen, `repair.board.row.${kept}.amount`)).toContain('10.000');
    expect(text(screen, `repair.board.row.${kept}.reason`)).toBe('Tidak jadi');
    expect(text(screen, `repair.board.row.${kept}`).replace(/\u00A0/g, ' ')).toContain(
      USER_NAMES.storeOwner,
    );
    expect(screen.query(`repair.board.row.${kept}.feeChanged`)).toBeNull();
    expect(screen.query(`repair.board.row.${changed}.feeChanged`)).not.toBeNull();

    // The ticket leads with what is owed, not the repair total it no longer charges: nothing here.
    await press(screen, `repair.board.row.${changed}`);
    expect(text(screen, 'repair.ticket.cancelFee')).toBe('Tanpa biaya');
    expect(
      StyleSheet.flatten(screen.get('repair.ticket.total').props['style']).textDecorationLine,
    ).toBe('line-through');
    // At a large font the label wraps; the amount never splits into "Rp" and "0" on two lines.
    const fee = screen.get('repair.ticket.cancelFee');
    const label = fee.parent?.children[0];
    expect(typeof label === 'object' && label.type).toBe('Text');
    expect(
      StyleSheet.flatten(typeof label === 'object' ? label.props['style'] : null).flexShrink,
    ).toBe(1);
    expect(StyleSheet.flatten(fee.props['style']).flexShrink).toBe(0);
  });
});

describe('changing the price', () => {
  test('a change the customer agreed to counts; one not agreed yet waits until they agree', async () => {
    h = await openRepairScreenHarness(5701);
    const ticketId = await openTicket(h);
    const counter = await mount(h, h.cashierId);
    const change = async (description: string, answer: 'primary' | 'unconfirmed') => {
      await press(counter, 'repair.ticket.action.changePrice');
      // Both answers wait on a complete line, and the screen says what "not yet" does.
      expect(counter.all('repair.price.change.unconfirmed')[0]!.props['disabled']).toBe(true);
      expect(counter.query('repair.price.change.help')).not.toBeNull();
      type(counter, 'repair.price.change.description', description);
      type(counter, 'repair.price.change.amount', '20000');
      type(counter, 'repair.price.change.reason', 'Tambahan');
      expect(counter.query('repair.price.change.question')).not.toBeNull();
      await press(counter, `repair.price.change.${answer}`);
    };
    await press(counter, `repair.board.row.${ticketId}`);
    // The page says what the save did: only an agreed price has moved.
    await change('Lem', 'primary');
    expect(text(counter, 'repair.ticket.done')).toContain(tn('repair.done.priceChanged'));
    await change('Kabel', 'unconfirmed');
    expect(text(counter, 'repair.ticket.done')).toContain(tn('repair.done.priceUnagreed'));
    const waiting = await ticketRow(h, ticketId);
    expect(waiting.quoteTotal).toBe(750_000 + 20_000);
    expect(waiting.pendingProposals).toBe(1);

    // The customer agrees later: the waiting change is decided like a proposal.
    await press(counter, 'repair.ticket.action.decidePrice');
    await press(counter, 'repair.proposal.primary');
    const agreed = await ticketRow(h, ticketId);
    expect(agreed.quoteTotal).toBe(750_000 + 40_000);
    expect(agreed.pendingProposals).toBe(0);
    expect(
      agreed.quoteLines.every(
        (l: { status: string; customerAgreed: boolean | null }) =>
          l.status === 'intake' || l.customerAgreed === true,
      ),
    ).toBe(true);
  });
});

describe('discounts (owners; the counter asks)', () => {
  test('the counter asks for a discount, which an owner approves for the customer to confirm', async () => {
    h = await openRepairScreenHarness(5601);
    const ticketId = await openTicket(h);

    const counter = await mount(h, h.cashierId);
    await press(counter, `repair.board.row.${ticketId}`);
    await press(counter, 'repair.ticket.action.changePrice');
    await press(counter, 'repair.price.change.kind.discount');
    // Asking skips the customer's answer, which comes once an owner approves.
    expect(text(counter, 'repair.price.change.asks')).toBe(tn('repair.approval.needsApproval'));
    expect(counter.query('repair.price.change.question')).toBeNull();
    expect(counter.query('repair.price.change.unconfirmed')).toBeNull();
    type(counter, 'repair.price.change.description', 'Pelanggan langganan');
    type(counter, 'repair.price.change.amount', '30000');
    type(counter, 'repair.price.change.reason', 'Langganan');
    await press(counter, 'repair.price.change.primary');
    expect((await ticketRow(h, ticketId)).quoteTotal).toBe(750_000);
    const [request] = (
      await h.approvalsQuery('approvalRequests', { targetId: ticketId }, h.cashierId)
    ).rows;
    expect(request).toMatchObject({ status: 'waiting', amount: 30_000, mine: true });
    counter.unmount();

    const approver = await mount(h, h.storeOwnerId);
    await findOnBoard(approver, h, ticketId);
    await press(approver, `repair.board.row.${ticketId}`);
    await press(approver, `repair.ticket.approvals.${request!.id}`);
    await press(approver, 'repair.ticket.approval.primary');
    const approved = await ticketRow(h, ticketId);
    expect(approved.quoteTotal).toBe(750_000);
    expect(approved.pendingProposals).toBe(1);
    approver.unmount();
  });

  test('an owner gives a discount directly', async () => {
    h = await openRepairScreenHarness(5603);
    const ticketId = await openTicket(h);

    const owner = await mount(h, h.storeOwnerId);
    await press(owner, `repair.board.row.${ticketId}`);
    await press(owner, 'repair.ticket.action.changePrice');
    await press(owner, 'repair.price.change.kind.discount');
    type(owner, 'repair.price.change.description', 'Pelanggan langganan');
    type(owner, 'repair.price.change.amount', '50000');
    type(owner, 'repair.price.change.reason', 'Langganan');
    await press(owner, 'repair.price.change.primary');
    expect((await ticketRow(h, ticketId)).quoteTotal).toBe(750_000 - 50_000);
  });

  test('the counter can decline an owner’s proposed discount but not apply it', async () => {
    h = await openRepairScreenHarness(5602);
    const ticketId = await openTicket(h);
    await h.run(
      'proposeQuoteChange',
      { ticketId, kind: 'discount', description: 'Diskon', amount: -20_000, reason: 'Langganan' },
      h.ownerId,
    );

    const counter = await mount(h, h.cashierId);
    await press(counter, `repair.board.row.${ticketId}`);
    await press(counter, 'repair.ticket.action.decidePrice');
    expect(counter.query('repair.proposal.primaryHint')).not.toBeNull();
    expect(counter.all('repair.proposal.primary')[0]!.props['disabled']).toBe(true);
    await press(counter, 'repair.proposal.decline');
    const ticket = await ticketRow(h, ticketId);
    expect(ticket.pendingProposals).toBe(0);
    expect(ticket.quoteTotal).toBe(750_000);
  });
});

describe('the board', () => {
  test("a colleague's change re-renders the open ticket in place", async () => {
    h = await openRepairScreenHarness(5401);
    const ticketId = await openTicket(h);
    const screen = await mount(h, h.cashierId);
    await press(screen, `repair.board.row.${ticketId}`);
    expect(screen.query('repair.ticket.action.handover')).toBeNull();

    await h.run('startWork', { ticketId, beforePhotos: [h.photo(50)] }, h.technicianId);
    await settle();
    expect(text(screen, 'repair.ticket.technician')).toContain(USER_NAMES.technician);
  });

  test('leaving the handover after typing only a note asks first', async () => {
    h = await openRepairScreenHarness(5307);
    const ticketId = await openTicket(h);
    await h.run('cancelTicket', { ticketId, reason: 'Pelanggan batal', fee: 0 }, h.storeOwnerId);
    const screen = await mount(h, h.cashierId);
    await press(screen, 'repair.board.views.pickup');
    await press(screen, `repair.board.row.${ticketId}`);
    await press(screen, 'repair.ticket.action.handover');
    type(screen, 'repair.handover.note', 'Ada goresan di belakang');
    await press(screen, 'repair.handover.back');
    expect(screen.query('repair.handover.discard')).not.toBeNull();
  });

  test('a user without repair access sees the unauthorized state, not an empty board', async () => {
    h = await openRepairScreenHarness(5402);
    await openTicket(h);
    const onOpenSyncStatus = vi.fn();
    const screen = await mount(h, h.zeroUserId, { onOpenSyncStatus });
    expect(screen.query('repair.board.items.unauthorized')).not.toBeNull();
    expect(screen.query('repair.board.newIntake')).toBeNull();
    // A grant arrives by sync, so the one button says it opens the sync status, and does.
    expect(text(screen, 'ui.unauthorizedState.back')).toContain('Periksa status sinkronisasi');
    await press(screen, 'ui.unauthorizedState.back');
    expect(onOpenSyncStatus).toHaveBeenCalledTimes(1);
  });

  test('search finds a ticket by a misspelled name', async () => {
    h = await openRepairScreenHarness(5403);
    const ticketId = await openTicket(h);
    const screen = await mount(h, h.cashierId);
    type(screen, 'repair.board.search', 'yohanes wenda');
    // Nothing is searched until the typing pauses.
    await settle();
    expect(screen.query('repair.board.views')).not.toBeNull();
    await settleTyping();
    expect(screen.query(`repair.board.row.${ticketId}`)).not.toBeNull();
    expect(screen.query('repair.board.views')).toBeNull();
  });
});

describe('changes synced from another device', () => {
  /** This device's ticket, also on a peer device that has pulled it. */
  async function sharedTicket(
    seed: number,
  ): Promise<{ a: RepairHarness; b: RepairHarness; ticketId: string }> {
    h = await openRepairScreenHarness(seed);
    peer = await openRepairScreenHarness(seed + 50, h);
    const ticketId = await openTicket(h);
    await pull(peer, h);
    return { a: h, b: peer, ticketId };
  }

  test('a pulled change re-renders the open ticket', async () => {
    const { a, b, ticketId } = await sharedTicket(5601);
    const screen = await mount(a, a.cashierId);
    await press(screen, `repair.board.row.${ticketId}`);
    expect(text(screen, 'repair.ticket.technician')).not.toContain(USER_NAMES.technician);

    await b.run('startWork', { ticketId, beforePhotos: [b.photo(60)] }, b.technicianId);
    await pull(a, b);
    await settle();
    expect(text(screen, 'repair.ticket.technician')).toContain(USER_NAMES.technician);
    expect(screen.query('repair.ticket.action.markRepaired')).toBeNull(); // cashier view
  });

  test('a repair cancelled elsewhere stops the open step and leads back without asking', async () => {
    const { a, b, ticketId } = await sharedTicket(5602);
    await a.run('startWork', { ticketId, beforePhotos: [a.photo(61)] }, a.technicianId);
    await pull(b, a);
    const screen = await mount(a, a.technicianId);
    await press(screen, `repair.board.row.${ticketId}`);
    await press(screen, 'repair.ticket.action.markRepaired');
    await press(screen, 'repair.work.after.take.press');
    expect(screen.query('repair.work.after.stale')).toBeNull();
    expect(screen.get('repair.work.after.body').props['pointerEvents']).toBe('auto');

    await b.run('cancelTicket', { ticketId, reason: 'Pelanggan batal' }, b.storeOwnerId);
    await pull(a, b);
    await settle();
    // The step says what happened, and its only way on is back to the ticket.
    expect(screen.query('repair.work.after.stale')).not.toBeNull();
    expect(screen.query('repair.work.after.primary')).toBeNull();
    // What they had filled in stays in view, but cannot be worked any more.
    expect(screen.get('repair.work.after.body').props['pointerEvents']).toBe('none');
    await press(screen, 'repair.work.after.staleBack');
    // The photo taken is of no use now, so leaving does not ask to discard it.
    expect(screen.query('repair.work.after.discard')).toBeNull();
    expect(screen.query('repair.ticket.content')).not.toBeNull();
    expect(screen.query('repair.ticket.action.markRepaired')).toBeNull();
    expect((await ticketRow(a, ticketId)).outcome).toBe('cancelled');
  });

  test('a proposal answered on another device cannot be answered again', async () => {
    const { a, b, ticketId } = await sharedTicket(5603);
    const { lineId } = (await a.run(
      'proposeQuoteChange',
      { ticketId, kind: 'part', description: 'Baterai', amount: 150_000, reason: 'Kembung' },
      a.technicianId,
    )) as { lineId: string };
    await pull(b, a);
    const screen = await mount(a, a.cashierId);
    await press(screen, `repair.board.row.${ticketId}`);
    await press(screen, 'repair.ticket.action.decidePrice');
    expect(screen.query('repair.proposal.primary')).not.toBeNull();

    await b.run('declineProposal', { ticketId, lineId, note: 'Mahal' }, b.cashierId);
    await pull(a, b);
    await settle();
    expect(screen.query('repair.proposal.stale')).not.toBeNull();
    expect(screen.query('repair.proposal.primary')).toBeNull();
    await press(screen, 'repair.proposal.staleBack');
    expect(screen.query('repair.ticket.action.decidePrice')).toBeNull();
  });

  test('a phone handed back on another device stops the handover', async () => {
    const { a, b, ticketId } = await sharedTicket(5604);
    await a.run('cancelTicket', { ticketId, reason: 'Pelanggan batal' }, a.storeOwnerId);
    await pull(b, a);
    const screen = await mount(a, a.cashierId);
    await press(screen, 'repair.board.views.pickup');
    await press(screen, `repair.board.row.${ticketId}`);
    await press(screen, 'repair.ticket.action.handover');
    await press(screen, 'repair.handover.photo.press');

    await b.run(
      'returnDevice',
      {
        ticketId,
        handoverPhoto: b.photo(62),
        signature: b.photo(63),
        checklist: ['charger', 'case'].map((item) => ({
          kind: 'accessory',
          item,
          label: null,
          done: true,
        })),
      },
      b.cashierId,
    );
    await pull(a, b);
    await settle();
    expect(screen.query('repair.handover.stale')).not.toBeNull();
    expect(screen.query('repair.handover.primary')).toBeNull();
    await press(screen, 'repair.handover.staleBack');
    expect(screen.query('repair.handover.discard')).toBeNull();
    expect(screen.query('repair.ticket.content')).not.toBeNull();
    expect(screen.query('repair.ticket.action.handover')).toBeNull();
  });

  test('an op the server refuses shows on the open ticket as the push lands', async () => {
    h = await openRepairScreenHarness(5606);
    const ticketId = await openTicket(h);
    const screen = await mount(h, h.cashierId);
    await press(screen, `repair.board.row.${ticketId}`);
    expect(screen.query('repair.ticket.rejectedBanner')).toBeNull();

    // What a push marks, with no projection write of its own: only the op log changed.
    const [opened] = (await h.ownOps()).filter((op) => op.entityId === ticketId);
    await markSyncResult(h.db as never, {
      id: opened!.id,
      currentStatus: 'local',
      event: { kind: 'rejected', rejectionCode: 'SCOPE_VIOLATION', rejectionReason: 'nope' },
    });
    h.engine.invalidation.emit(new Set([OP_SYNC_STATUS_TABLE]));
    await settle();
    expect(screen.query('repair.ticket.rejectedBanner')).not.toBeNull();
    // The same strip at the top of the page, scrolling with it, not in the fixed slot over the rows
    // (font 2.0).
    expect(screen.query('repair.ticket.bannerSlot')).toBeNull();
    const inPage = screen
      .query('repair.ticket.content')!
      .queryAll((node) => node.props['testID'] === 'repair.ticket.pageBanner');
    expect(inPage.length).toBeGreaterThan(0);
    expect(
      inPage[0]!.queryAll((node) => node.props['testID'] === 'repair.ticket.rejectedBanner').length,
    ).toBeGreaterThan(0);
  });

  test("the user's own change closes the step without a stale notice", async () => {
    const { a, ticketId } = await sharedTicket(5605);
    // Hold the command open after it commits, so the ticket's re-read lands while it still runs:
    // the moment the notice must not appear, since the change is the user's own.
    const base = repairRuntimeFor(a, a.storeOwnerId);
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const runtime = {
      ...base,
      run: ((command, input) =>
        base.run(command, input).then((result) => held.then(() => result))) as typeof base.run,
    };
    const screen = await mount(a, a.storeOwnerId, { runtime });
    await press(screen, `repair.board.row.${ticketId}`);
    await press(screen, 'repair.ticket.action.cancel');
    type(screen, 'repair.cancel.reason', 'Pelanggan batal');
    await press(screen, 'repair.cancel.primary');
    expect((await ticketRow(a, ticketId)).outcome).toBe('cancelled');
    expect(screen.query('repair.cancel')).not.toBeNull();
    expect(screen.query('repair.cancel.stale')).toBeNull();

    release();
    await settle();
    expect(screen.query('repair.cancel')).toBeNull();
    expect(screen.query('repair.ticket.content')).not.toBeNull();
  });
});

describe('hardware back', () => {
  /** Mount with the shell's surface-nav slot captured, and press back the way the shell does. */
  async function mountWithBack(harness: RepairHarness, userId: string) {
    let nav: SurfaceNav | null = null;
    const screen = await mount(harness, userId, {
      onRegisterSurfaceNav: (next) => {
        nav = next;
      },
    });
    const back = async (): Promise<boolean | undefined> => {
      const consumed = (nav as SurfaceNav | null)?.handleBack();
      await settle();
      return consumed;
    };
    return { screen, back };
  }

  test('leaving the surface from a step holding unsaved photos asks first', async () => {
    h = await openRepairScreenHarness(5409);
    const ticketId = await openTicket(h);
    let nav: SurfaceNav | null = null;
    const screen = await mount(h, h.technicianId, {
      onRegisterSurfaceNav: (next) => {
        nav = next;
      },
    });
    await press(screen, 'repair.board.views.unassigned');
    await press(screen, `repair.board.row.${ticketId}`);
    await press(screen, 'repair.ticket.action.start');
    await press(screen, 'repair.work.before.take.press');
    // The header sync chip leaves the whole surface, not just the step.
    const proceed = vi.fn();
    (nav as SurfaceNav | null)?.requestLeave(proceed);
    await settle();
    expect(proceed).not.toHaveBeenCalled();
    expect(screen.query('repair.work.before.discard')).not.toBeNull();
  });

  test('leaving a half-filled intake asks only where it is not kept', async () => {
    h = await openRepairScreenHarness(5410);
    for (const kept of [true, false]) {
      let nav: SurfaceNav | null = null;
      const screen = await mount(h, h.cashierId, {
        onRegisterSurfaceNav: (next) => {
          nav = next;
        },
        onDraftChange: kept ? vi.fn() : undefined,
      });
      await press(screen, 'repair.board.newIntake');
      type(screen, 'repair.intake.customer.name', 'Ester');
      await settle();
      const proceed = vi.fn();
      (nav as SurfaceNav | null)?.requestLeave(proceed);
      await settle();
      expect(proceed).toHaveBeenCalledTimes(kept ? 1 : 0);
      screen.unmount();
    }
  });

  test('back inside a ticket step returns to the ticket, and only then to the board', async () => {
    h = await openRepairScreenHarness(5501);
    const ticketId = await openTicket(h);
    const { screen, back } = await mountWithBack(h, h.cashierId);
    await press(screen, `repair.board.row.${ticketId}`);
    await press(screen, 'repair.ticket.action.changePrice');
    expect(screen.query('repair.price.change')).not.toBeNull();

    expect(await back()).toBe(true);
    expect(screen.query('repair.price.change')).toBeNull();
    expect(screen.query('repair.ticket.content')).not.toBeNull();

    expect(await back()).toBe(true);
    expect(screen.query('repair.board')).not.toBeNull();
  });

  test('back closes an open photo, then the photo sheet, and only then leaves the ticket', async () => {
    h = await openRepairScreenHarness(5503);
    const ticketId = await openTicket(h);
    const { screen, back } = await mountWithBack(h, h.cashierId);
    await press(screen, `repair.board.row.${ticketId}`);
    // Six intake photos sit in one strip, not a grid; "see all" opens every one by group.
    expect(screen.query('repair.ticket.photos.strip.front')).not.toBeNull();
    await press(screen, 'repair.ticket.photos.seeAll');
    await press(screen, 'repair.ticket.photos.sheet.back');
    expect(text(screen, 'repair.ticket.photos.viewer.label')).toBe('Belakang');

    expect(await back()).toBe(true);
    expect(screen.query('repair.ticket.photos.viewer')).toBeNull();
    expect(screen.query('repair.ticket.photos.sheet')).not.toBeNull();

    expect(await back()).toBe(true);
    expect(screen.query('repair.ticket.photos.sheet')).toBeNull();
    expect(screen.query('repair.ticket.content')).not.toBeNull();

    expect(await back()).toBe(true);
    expect(screen.query('repair.board')).not.toBeNull();
  });

  test('leaving a ticket step with something typed asks first, and one yes leaves', async () => {
    h = await openRepairScreenHarness(5511);
    const ticketId = await openTicket(h);
    await h.run(
      'proposeQuoteChange',
      { ticketId, kind: 'part', description: 'Baterai', amount: 150_000, reason: 'Kembung' },
      h.technicianId,
    );
    const { screen, back } = await mountWithBack(h, h.cashierId);
    await press(screen, `repair.board.row.${ticketId}`);

    // Nothing typed: back simply leaves.
    await press(screen, 'repair.ticket.action.changePrice');
    await press(screen, 'repair.price.change.back');
    expect(screen.query('repair.price.change')).toBeNull();

    await press(screen, 'repair.ticket.action.changePrice');
    type(screen, 'repair.price.change.reason', 'Ganti konektor');
    await settle();
    await press(screen, 'repair.price.change.back');
    expect(screen.query('repair.price.change.discard')).not.toBeNull();
    await press(screen, 'repair.price.change.discard.cancel');
    expect(screen.query('repair.price.change.discard')).toBeNull();
    expect(screen.query('repair.price.change')).not.toBeNull();
    // Hardware back asks the same, and one confirm closes the step.
    await back();
    await press(screen, 'repair.price.change.discard.confirm');
    expect(screen.query('repair.price.change.discard')).toBeNull();
    expect(screen.query('repair.price.change')).toBeNull();
    expect(screen.query('repair.ticket.content')).not.toBeNull();

    await press(screen, 'repair.ticket.action.decidePrice');
    type(screen, 'repair.proposal.note', 'Pelanggan mau pikir dulu');
    await settle();
    await press(screen, 'repair.proposal.back');
    expect(screen.query('repair.proposal.discard')).not.toBeNull();
    // From the header back too, one confirm is enough.
    await press(screen, 'repair.proposal.discard.confirm');
    expect(screen.query('repair.proposal.discard')).toBeNull();
    expect(screen.query('repair.proposal')).toBeNull();
  });

  test('a cancel with a reason typed asks before it is dropped', async () => {
    h = await openRepairScreenHarness(5512);
    const ticketId = await openTicket(h);
    const { screen, back } = await mountWithBack(h, h.storeOwnerId);
    await press(screen, `repair.board.row.${ticketId}`);
    await press(screen, 'repair.ticket.action.cancel');
    type(screen, 'repair.cancel.reason', 'Pelanggan batal');
    await settle();
    await back();
    expect(screen.query('repair.cancel.discard')).not.toBeNull();
    expect(screen.query('repair.cancel')).not.toBeNull();
  });

  test('back in the intake goes one step back, and asks before dropping a started intake', async () => {
    h = await openRepairScreenHarness(5502);
    const { screen, back } = await mountWithBack(h, h.cashierId);
    await press(screen, 'repair.board.newIntake');
    type(screen, 'repair.intake.customer.name', 'Ester');
    await press(screen, 'repair.intake.primary');
    expect(screen.query('repair.intake.step.device')).not.toBeNull();

    await back();
    expect(screen.query('repair.intake.step.customer')).not.toBeNull();
    expect(screen.query('repair.intake.discard')).toBeNull();

    await back();
    expect(screen.query('repair.intake.discard')).not.toBeNull();
    expect(screen.query('repair.intake')).not.toBeNull();
  });
});

describe('price and assignment details', () => {
  test('a DP still to go back says so until the phone is handed over', async () => {
    h = await openRepairScreenHarness(5603);
    const opened = (await h.run(
      'openTicket',
      intake(h, { downPayment: 100_000 }),
      h.cashierId,
    )) as { ticketId: string };
    await h.run(
      'cancelTicket',
      { ticketId: opened.ticketId, reason: 'Pelanggan batal', fee: 0 },
      h.storeOwnerId,
    );
    const screen = await mount(h, h.storeOwnerId);
    await press(screen, 'repair.board.views.pickup');
    await press(screen, `repair.board.row.${opened.ticketId}`);
    const rows = text(screen, 'repair.ticket.downPaymentRows');
    expect(rows).toContain('Kembalikan uangRp\u00A0100.000');
    expect(rows).not.toContain('Dikembalikan');
  });

  // A payment voided after its money was handed back leaves less than nothing paid: the row says
  // it was given back and adds it, instead of showing it as paid and taking it off.
  test('more given back than paid reads as given back, and the rows add up', async () => {
    h = await openRepairScreenHarness(5602);
    const opened = (await h.run(
      'openTicket',
      intake(h, { downPayment: 200_000 }),
      h.cashierId,
    )) as { ticketId: string };
    const ticketId = opened.ticketId;
    const document = { kind: 'repair.ticket', id: ticketId, label: 'x' };
    // Neither phone alone can get here: one cancels the DP while another, offline, hands it back.
    const peer = await openRepairScreenHarness(5603, h);
    let seq = 1;
    for (const op of await h.ownOps()) await peer.deliverPulled(op, seq++);
    const money = (
      await peer.moneyQuery(
        'documentMoney',
        { kind: 'repair.ticket', id: ticketId },
        peer.storeOwnerId,
      )
    ).rows[0] as { entries: { id: string; kind: string }[] };
    const payment = money.entries.find((entry) => entry.kind === 'payment_received')!;
    await peer.money(
      'voidPayment',
      { entryId: payment.id, reason: 'Salah catat' },
      peer.storeOwnerId,
    );
    await h.money(
      'refund',
      { document, account: 'cash', amount: 200_000, reason: 'Batal servis' },
      h.storeOwnerId,
    );
    const voided = (await peer.ownOps()).filter((op) => op.type === 'money.payment_voided');
    for (const op of voided) await h.deliverPulled(op, seq++);
    await peer.close();

    const screen = await mount(h, h.storeOwnerId);
    await press(screen, `repair.board.row.${ticketId}`);
    expect(text(screen, 'repair.ticket.downPaymentRows')).toContain('Sudah dikembalikan');
    expect(text(screen, 'repair.ticket.downPayment')).toBe('+Rp\u00A0200.000');
    expect(text(screen, 'repair.ticket.balance')).toBe('Rp\u00A0950.000');
  });

  test('an amount typed without a description is named instead of silently dropped', async () => {
    h = await openRepairScreenHarness(5601);
    const draft: IntakeDraft = {
      kind: 'intake',
      step: 4,
      customer: { kind: 'new', name: 'Ester', phone: '' },
      device: { brand: 'Oppo', model: 'A57', color: '', imei: '', lockKind: 'none', passcode: '' },
      complaint: 'Mati',
      repairTypes: [],
      grades: {},
      claimOf: null,
      intakeNotes: '',
      checks: {},
      peripherals: [],
      photos: {},
      ownershipVideo: null,
      lines: [],
      unlisted: [],
      downPayment: '',
      downPaymentAccount: 'cash',
      startedBy: null,
      downPaymentReference: '',
      ready: 'tomorrow',
      waiting: false,
      messagesAgreed: null,
      technicianId: null,
      bookingId: null,
      aiTurnId: null,
      toldPrice: null,
      storeJob: null,
    };
    const screen = await mount(h, h.cashierId, { restoredDraft: draft });
    type(screen, 'repair.intake.price.amount.0', '150000');
    await press(screen, 'repair.intake.primary');
    expect(screen.query('repair.intake.step.price')).not.toBeNull();
    expect(screen.query('repair.intake.price.description.0.error')).not.toBeNull();
    expect(screen.query('repair.intake.problem.incompleteLine')).toBeNull();
    expect(text(screen, 'repair.intake.price.total')).toContain('0');
  });

  test('a restored intake drops photos that were deleted while it waited, and asks for them again', async () => {
    h = await openRepairScreenHarness(5603);
    const kept = h.photo(71);
    const gone = h.photo(72);
    const draft: IntakeDraft = {
      kind: 'intake',
      step: 3,
      customer: { kind: 'new', name: 'Ester', phone: '' },
      device: { brand: 'Oppo', model: 'A57', color: '', imei: '', lockKind: 'none', passcode: '' },
      complaint: 'Mati',
      repairTypes: [],
      grades: {},
      claimOf: null,
      intakeNotes: '',
      checks: {},
      peripherals: [],
      photos: { front: kept, back: gone },
      ownershipVideo: null,
      lines: [],
      unlisted: [],
      downPayment: '',
      downPaymentAccount: 'cash',
      startedBy: null,
      downPaymentReference: '',
      ready: 'tomorrow',
      waiting: false,
      messagesAgreed: null,
      technicianId: null,
      bookingId: null,
      aiTurnId: null,
      toldPrice: null,
      storeJob: null,
    };
    const runtime = repairRuntimeFor(h, h.cashierId);
    const screen = await mount(h, h.cashierId, {
      restoredDraft: draft,
      runtime: {
        ...runtime,
        loadThumbnail: (ref) =>
          Promise.resolve(
            ref.kind === 'signed' && ref.mediaId === kept.mediaId
              ? { kind: 'ready', uri: 'file:///kept.jpg' }
              : { kind: 'unavailable' },
          ),
      },
    });
    await settle();
    expect(screen.query('repair.intake.photosExpired')).not.toBeNull();
    expect(screen.query('repair.intake.photos.slot.front.done')).not.toBeNull();
    expect(screen.query('repair.intake.photos.slot.back.done')).toBeNull();
  });

  test('a restored intake drops an ownership video deleted while it waited', async () => {
    const harness = await openRepairScreenHarness(5604);
    h = harness;
    const photos = Object.fromEntries(
      ['front', 'back', 'left', 'right', 'top', 'bottom'].map((slot, i) => [
        slot,
        harness.photo(80 + i),
      ]),
    );
    const clip = { ...harness.photo(90), mime: 'video/mp4' as const, type: 'video' as const };
    const draft: IntakeDraft = {
      kind: 'intake',
      step: 3,
      customer: { kind: 'new', name: 'Ester', phone: '' },
      device: { brand: 'Oppo', model: 'A57', color: '', imei: '', lockKind: 'none', passcode: '' },
      complaint: 'Lupa pola',
      repairTypes: ['unlock'],
      grades: {},
      claimOf: null,
      intakeNotes: '',
      checks: {},
      peripherals: [],
      photos,
      ownershipVideo: clip,
      lines: [],
      unlisted: [],
      downPayment: '',
      downPaymentAccount: 'cash',
      startedBy: null,
      downPaymentReference: '',
      ready: 'tomorrow',
      waiting: false,
      messagesAgreed: null,
      technicianId: null,
      bookingId: null,
      aiTurnId: null,
      toldPrice: null,
      storeJob: null,
    };
    const runtime = repairRuntimeFor(h, h.cashierId);
    const asked: string[] = [];
    const screen = await mount(h, h.cashierId, {
      restoredDraft: draft,
      runtime: {
        ...runtime,
        loadThumbnail: () => Promise.resolve({ kind: 'ready', uri: 'file:///kept.jpg' }),
        recordVideo: () => Promise.resolve(null),
        videoKept: (ref) => {
          asked.push(ref.mediaId);
          return Promise.resolve(false);
        },
      },
    });
    await settle();
    expect(asked).toEqual([clip.mediaId]);
    expect(screen.query('repair.intake.videoExpired')).not.toBeNull();
    expect(text(screen, 'repair.intake.primary')).toContain('Rekam video kepemilikan');
  });

  test('a proposal waiting on the counter is shown apart from the agreed total', async () => {
    h = await openRepairScreenHarness(5602);
    const ticketId = await openTicket(h);
    await h.run(
      'proposeQuoteChange',
      { ticketId, kind: 'part', description: 'Baterai', amount: 150_000, reason: 'Kembung' },
      h.technicianId,
    );
    const screen = await mount(h, h.cashierId);
    await press(screen, `repair.board.row.${ticketId}`);
    expect(text(screen, 'repair.ticket.total')).toContain('750.000');
    expect(text(screen, 'repair.ticket.pendingTotal')).toContain('150.000');
  });

  test('the counter sees how many repairs each technician already holds', async () => {
    h = await openRepairScreenHarness(5603);
    const first = await openTicket(h);
    const second = await openTicket(h);
    await h.run('assignTechnician', { ticketId: first, technicianId: h.technicianId }, h.cashierId);
    const screen = await mount(h, h.cashierId);
    await press(screen, `repair.board.row.${second}`);
    // Unassigned, picking a technician is the counter's next step, so it is the bottom action.
    await press(screen, 'repair.ticket.action.assign');
    expect(text(screen, `repair.assign.row.${h.technicianId}.secondary`)).toContain('1');
    expect(text(screen, `repair.assign.row.${h.technician2Id}.secondary`)).toContain('0');
  });
});

describe('on a tablet', () => {
  /** Runs `body` with the window at a tablet's size, then puts the phone back. */
  async function asTablet(
    size: { readonly width: number; readonly height: number },
    body: () => Promise<void>,
  ): Promise<void> {
    const original = { ...__windowMetrics };
    Object.assign(__windowMetrics, size);
    try {
      await body();
    } finally {
      Object.assign(__windowMetrics, original);
    }
  }

  /** White on the filled primary button, blue on the outlined secondary one. */
  function intakeLabelColor(screen: RenderResult): unknown {
    return StyleSheet.flatten(screen.get('repair.board.newIntake.label').props['style'])['color'];
  }

  test.each([
    [1280, 800],
    [800, 1280],
  ] as const)('at %d x %d dp the board stays beside the open ticket', async (width, height) => {
    h = await openRepairScreenHarness(5801);
    const ticketId = await openTicket(h);
    await asTablet({ width, height }, async () => {
      const screen = await mount(h!, h!.cashierId);
      expect(screen.query('repair.split')).not.toBeNull();
      expect(screen.query('repair.board.noTicketOpen')).not.toBeNull();
      expect(intakeLabelColor(screen)).toBe(color.onPrimary);

      await press(screen, `repair.board.row.${ticketId}`);
      expect(screen.query('repair.board')).not.toBeNull();
      expect(screen.query('repair.ticket.content')).not.toBeNull();
      expect(screen.query('repair.board.noTicketOpen')).toBeNull();
      // The board is in view, so the ticket has no back arrow; the open row is marked, and the
      // ticket's next step is the one primary action on screen.
      expect(screen.query('repair.ticket.back')).toBeNull();
      expect(
        screen.all(`repair.board.row.${ticketId}`)[0]!.props['accessibilityState'],
      ).toMatchObject({ selected: true });
      expect(intakeLabelColor(screen)).toBe(color.primary);
    });
  });

  test('a step holding photos beside the board asks before another ticket replaces it', async () => {
    h = await openRepairScreenHarness(5802);
    const first = await openTicket(h);
    const second = await openTicket(h);
    await asTablet({ width: 1280, height: 800 }, async () => {
      const screen = await mount(h!, h!.technicianId);
      await press(screen, 'repair.board.views.unassigned');
      await press(screen, `repair.board.row.${first}`);
      await press(screen, 'repair.ticket.action.start');
      await press(screen, 'repair.work.before.take.press');
      // Its own row again is no change, so nothing is asked and the step stays.
      await press(screen, `repair.board.row.${first}`);
      expect(screen.query('repair.work.before.discard')).toBeNull();
      expect(screen.query('repair.work.before')).not.toBeNull();
      await press(screen, `repair.board.row.${second}`);
      expect(screen.query('repair.work.before.discard')).not.toBeNull();
      expect(screen.query('repair.work.before')).not.toBeNull();
    });
  });

  test('too narrow for two phone-wide panes (a tablet in split screen), one screen at a time', async () => {
    h = await openRepairScreenHarness(5803);
    const ticketId = await openTicket(h);
    await asTablet({ width: 700, height: 1000 }, async () => {
      const screen = await mount(h!, h!.cashierId);
      expect(screen.query('repair.split')).toBeNull();
      expect(screen.query('repair.board.noTicketOpen')).toBeNull();
      await press(screen, `repair.board.row.${ticketId}`);
      expect(screen.query('repair.board')).toBeNull();
      expect(screen.query('repair.ticket.back')).not.toBeNull();
    });
  });

  test('the intake keeps the whole screen', async () => {
    h = await openRepairScreenHarness(5804);
    await asTablet({ width: 1280, height: 800 }, async () => {
      const screen = await mount(h!, h!.cashierId);
      await press(screen, 'repair.board.newIntake');
      expect(screen.query('repair.split')).toBeNull();
      expect(screen.query('repair.board')).toBeNull();
      expect(screen.query('repair.intake.step.customer')).not.toBeNull();
    });
  });
});

describe('printing a slip', () => {
  // Android QA once saw Cetak spin with no dialog, then every print fail until restart. The port now
  // gives up on a hung print call as `stuck`; the step says so and the next tap prints.
  test('a print that got stuck says to try again, and the retry prints', async () => {
    h = await openRepairScreenHarness(5301);
    const ticketId = await openTicket(h);
    const output = vi
      .fn<RepairPrinting['output']>()
      .mockRejectedValueOnce(new PrinterProblem('stuck'))
      .mockResolvedValueOnce('unconfirmed');
    const printing: RepairPrinting = {
      storeName: async () => 'Bolusi Sorong',
      readPaper: async () => null,
      writePaper: async () => undefined,
      output,
      imageDataUri: async () => null,
    };
    const screen = await mount(h, h.cashierId, {
      runtime: { ...repairRuntimeFor(h, h.cashierId), printing },
    });
    await press(screen, `repair.board.row.${ticketId}`);
    if (screen.query('repair.ticket.more.open') !== null)
      await press(screen, 'repair.ticket.more.open');
    await press(screen, 'repair.ticket.action.print');

    await press(screen, 'repair.print.primary');
    expect(text(screen, 'repair.print.notice')).toBe('Nota gagal disiapkan. Coba lagi.');
    expect(screen.query('repair.print.error')).toBeNull();
    expect(screen.all('repair.print.primary')[0]!.props['disabled']).not.toBe(true);

    await press(screen, 'repair.print.primary');
    expect(output).toHaveBeenCalledTimes(2);
    expect(screen.query('repair.print.notice')).toBeNull();
    expect(screen.query('repair.print.ask')).not.toBeNull();
  });
});

describe('sending a slip as PDF', () => {
  test('asks whether it went out, and counts it only then', async () => {
    h = await openRepairScreenHarness(5302);
    const ticketId = await openTicket(h);
    const printing: RepairPrinting = {
      storeName: async () => 'Bolusi Sorong',
      readPaper: async () => null,
      writePaper: async () => undefined,
      output: async () => 'unconfirmed',
      imageDataUri: async () => null,
    };
    const screen = await mount(h, h.cashierId, {
      runtime: { ...repairRuntimeFor(h, h.cashierId), printing },
    });
    const prints = async (): Promise<number> =>
      (
        (await h!.query('getTicket', { ticketId }, h!.cashierId)).rows[0] as {
          slipPrints: { intake: number };
        }
      ).slipPrints.intake;
    await press(screen, `repair.board.row.${ticketId}`);
    if (screen.query('repair.ticket.more.open') !== null)
      await press(screen, 'repair.ticket.more.open');
    await press(screen, 'repair.ticket.action.print');

    await press(screen, 'repair.print.share');
    expect(await prints()).toBe(0);
    await press(screen, 'repair.print.ask.cancel');
    expect(await prints()).toBe(0);
    expect(screen.query('repair.print')).not.toBeNull();

    await press(screen, 'repair.print.share');
    await press(screen, 'repair.print.ask.confirm');
    expect(await prints()).toBe(1);
  });
});

describe('the slip, offered while the customer is still there', () => {
  const printing: RepairPrinting = {
    storeName: async () => 'Bolusi Sorong',
    readPaper: async () => null,
    writePaper: async () => undefined,
    output: async () => 'done',
    imageDataUri: async () => null,
  };

  test('a handover ends on its slip, and backing out of it leaves the servisan', async () => {
    h = await openRepairScreenHarness(5303);
    const ticketId = await openTicket(h);
    await h.run('startWork', { ticketId, beforePhotos: [h.photo(40)] }, h.technicianId);
    await h.run('markRepaired', { ticketId, afterPhotos: [h.photo(41)] }, h.technicianId);
    const screen = await mount(h, h.cashierId, {
      runtime: { ...repairRuntimeFor(h, h.cashierId), printing },
    });
    await press(screen, 'repair.board.views.pickup');
    await press(screen, `repair.board.row.${ticketId}`);
    expect(screen.query('repair.print.primary')).toBeNull();
    await press(screen, 'repair.ticket.action.handover');
    await press(screen, 'repair.handover.photo.press');
    await press(screen, 'repair.handover.signature.press');
    for (const line of [
      'check.customerTried',
      'check.repairWorks',
      'accessory.charger',
      'accessory.case',
    ]) {
      await press(screen, `repair.handover.check.${line}`);
    }
    await press(screen, 'repair.handover.primary');
    expect(screen.query('repair.print.primary')).not.toBeNull();
  });

  test('without printing on the device, a handover just returns to the servisan', async () => {
    h = await openRepairScreenHarness(5304);
    const ticketId = await openTicket(h);
    await h.run('startWork', { ticketId, beforePhotos: [h.photo(40)] }, h.technicianId);
    await h.run('markRepaired', { ticketId, afterPhotos: [h.photo(41)] }, h.technicianId);
    const screen = await mount(h, h.cashierId);
    await press(screen, 'repair.board.views.pickup');
    await press(screen, `repair.board.row.${ticketId}`);
    await press(screen, 'repair.ticket.action.handover');
    await press(screen, 'repair.handover.photo.press');
    await press(screen, 'repair.handover.signature.press');
    for (const line of [
      'check.customerTried',
      'check.repairWorks',
      'accessory.charger',
      'accessory.case',
    ]) {
      await press(screen, `repair.handover.check.${line}`);
    }
    await press(screen, 'repair.handover.primary');
    expect(screen.query('repair.print.primary')).toBeNull();
    expect(screen.query('repair.ticket.photos.strip.handover')).not.toBeNull();
  });
});

describe('money once the phone went home', () => {
  test('an owner gives part of a paid bill back from the servisan; the counter cannot', async () => {
    h = await openRepairScreenHarness(5701);
    const ticketId = await openTicket(h);
    await h.run('startWork', { ticketId, beforePhotos: [h.photo(20)] }, h.technicianId);
    await h.run('markRepaired', { ticketId, afterPhotos: [h.photo(21)] }, h.technicianId);
    await h.run(
      'returnDevice',
      {
        ticketId,
        handoverPhoto: h.photo(7),
        signature: h.photo(8),
        payments: [{ account: 'cash', amount: 750_000 }],
        checklist: accessoriesBack(),
      },
      h.cashierId,
    );
    const counter = await mount(h, h.cashierId);
    await press(counter, 'repair.board.views.more');
    await press(counter, 'repair.board.views.returned');
    await press(counter, `repair.board.row.${ticketId}`);
    expect(counter.query('repair.ticket.refund')).toBeNull();
    expect(counter.query('repair.ticket.reduce')).toBeNull();
    counter.unmount();

    const screen = await mount(h, h.ownerId);
    await press(screen, 'repair.board.views.more');
    await press(screen, 'repair.board.views.returned');
    await press(screen, `repair.board.row.${ticketId}`);
    expect(screen.query('repair.ticket.reduce')).toBeNull();
    // A settled bill given back is a correction: under Lainnya, never a link that reads as next.
    expect(screen.query('repair.ticket.refund')).toBeNull();
    await press(screen, 'repair.ticket.more.open');
    await press(screen, 'repair.ticket.action.refund');
    expect(text(screen, 'money.refund.paid')).toContain('Rp\u00A0750.000');
    type(screen, 'money.refund.amount', '50000');
    await settle();
    expect(text(screen, 'money.refund.lowersBill')).toBe('Tagihan juga turun Rp\u00A050.000.');
    type(screen, 'money.refund.reason', 'Garansi kaca');
    await settle();
    await press(screen, 'money.refund.primary');
    // Money out is said first, then given.
    await press(screen, 'money.refund.confirm.confirm');

    expect(text(screen, 'repair.ticket.done')).toContain('Uang sudah dikembalikan.');
    expect(text(screen, 'repair.ticket.reduced')).toBe('−Rp\u00A050.000');
    expect(text(screen, 'repair.ticket.downPayment')).toBe('−Rp\u00A0700.000');
    expect(text(screen, 'repair.ticket.balance')).toBe('Rp\u00A00');
  });
  // Android QA round B: beyond the limit the manager was only told "Melebihi batasmu".
  test('a manager asks an owner to give back beyond their limit, and the owner’s yes does it', async () => {
    h = await openRepairScreenHarness(5702);
    const ticketId = await openTicket(h);
    await h.run('startWork', { ticketId, beforePhotos: [h.photo(20)] }, h.technicianId);
    await h.run('markRepaired', { ticketId, afterPhotos: [h.photo(21)] }, h.technicianId);
    await h.run(
      'returnDevice',
      {
        ticketId,
        handoverPhoto: h.photo(7),
        signature: h.photo(8),
        payments: [{ account: 'cash', amount: 750_000 }],
        checklist: accessoriesBack(),
      },
      h.cashierId,
    );
    const manager = await mount(h, h.managerId);
    await press(manager, 'repair.board.views.more');
    await press(manager, 'repair.board.views.returned');
    await press(manager, `repair.board.row.${ticketId}`);
    await press(manager, 'repair.ticket.more.open');
    await press(manager, 'repair.ticket.action.refund');
    type(manager, 'money.refund.amount', '20000');
    await settle();
    expect(text(manager, 'money.refund.limit')).toBe('Batas pengembalian Anda Rp\u00A030.000.');
    expect(text(manager, 'money.refund.primary')).toContain('Kembalikan Rp\u00A020.000');
    // Rp\u00A040.000 is past the Rp\u00A030.000 limit: the step asks, and says what the typed amount does.
    type(manager, 'money.refund.amount', '40000');
    await settle();
    expect(text(manager, 'money.refund.limit')).toBe('Melebihi batas Anda. Perlu persetujuan.');
    expect(text(manager, 'money.refund.lowersBill')).toBe('Tagihan juga turun Rp\u00A040.000.');
    expect(text(manager, 'money.refund.primary')).toContain('Minta persetujuan');
    type(manager, 'money.refund.reason', 'Garansi kaca');
    await settle();
    await press(manager, 'money.refund.primary');
    expect(text(manager, 'repair.ticket.done')).toContain('Permintaan dikirim');
    // Nothing went back yet.
    expect(text(manager, 'repair.ticket.balance')).toBe('Rp\u00A00');
    manager.unmount();

    const [request] = (
      await h.approvalsQuery('approvalRequests', { targetId: ticketId }, h.storeOwnerId)
    ).rows;
    expect(request).toMatchObject({ kind: 'money.refund', amount: 40_000, reason: 'Garansi kaca' });
    const owner = await mount(h, h.storeOwnerId);
    await findOnBoard(owner, h, ticketId);
    await press(owner, `repair.board.row.${ticketId}`);
    await press(owner, `repair.ticket.approvals.${request!.id}`);
    expect(text(owner, 'repair.ticket.approval')).toContain('Dikembalikan lewat Tunai.');
    await press(owner, 'repair.ticket.approval.primary');
    await settle();
    expect(text(owner, 'repair.ticket.reduced')).toBe('−Rp\u00A040.000');
    expect(text(owner, 'repair.ticket.downPayment')).toBe('−Rp\u00A0710.000');
  });
});
