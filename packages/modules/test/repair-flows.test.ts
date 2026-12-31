// The decisions behind the repair phone screens: which actions a ticket offers, and how an intake
// draft becomes an `openTicket` input. Both are checked against the real runtime, so a button the
// screens show never leads to a refusal the commands would give.
import { storeTime } from '@bolusi/schemas';
import { limitOfAllowance } from '@bolusi/core';
import type { ApprovalRow } from '../src/approvals/queries.js';
import { holdsStep } from '../src/approvals/standing.js';
import { formatMoney, initI18n } from '@bolusi/i18n';
import { mulberry32 } from '@bolusi/test-support';
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { PAY_PERMISSION } from '../src/pay/constants.js';
import idCatalog from '../src/repair/i18n/id.json' with { type: 'json' };
import enCatalog from '../src/repair/i18n/en.json' with { type: 'json' };
import { registerRepairCatalog, tn } from '../src/repair/i18n.js';
import type { TicketDetailRow } from '../src/repair/queries.js';
import { REPAIR_OP } from '../src/repair/constants.js';
import { eventNote } from '../src/repair/labels.js';
import { priceSmall } from '../src/repair/small-price-check.js';
import { asksRepairTypes } from '../src/repair/ticket-view.js';
import { stepBesideCancel, ticketMainStep } from '../src/repair/ticket-page.js';
import { openStepStale, ticketMove, ticketPageActions } from '../src/repair/ticket-view.js';

import {
  belowBillBy,
  arrangeTicketActions,
  asksApproval,
  payLaterAccess,
  balanceAfterDownPayment,
  balanceLabelKey,
  discountsStanding,
  finishedRepair,
  downPaymentActions,
  downPaymentEntry,
  printableSlips,
  boardFilter,
  boardSort,
  boardViews,
  emptyIntakeDraft,
  intakeBalance,
  intakeDirty,
  intakeDownPayment,
  rowBalance,
  ticketBalance,
  intakeTotal,
  nextMissingPhoto,
  keptIntakeDraft,
  landsOnBeranda,
  opensAttention,
  parseIntakeDraft,
  startedByOther,
  acceptsRupiahText,
  parseRupiah,
  phoneText,
  readyAtFor,
  repairAbilities,
  restOfChecksOk,
  staleStep,
  stepProblems,
  ticketActions,
  toOpenTicketInput,
  type IntakeDraft,
  type RepairAbilities,
  type TicketAction,
} from '../src/repair/flows.js';
import { NO_METHOD } from '../src/money/payment-entry.js';
import type { PaymentAccountRow } from '../src/money/queries.js';
import { downPaymentChangeLine } from '../src/repair/labels.js';
import {
  HANDOVER_UNDO_WINDOW_MS,
  INTAKE_PHOTO_SLOTS,
  REPAIR_PERMISSION,
} from '../src/repair/constants.js';
import { MONEY_PERMISSION } from '../src/money/constants.js';
import { DEFAULT_INTAKE_OPTIONS } from '../src/repair/intake-options.js';
import { decodeScreenLock } from '../src/repair/screen-lock.js';

import { cancelDrop, standardCancelFee } from '../src/repair/queries.js';
import { cancelFeeRequest } from '../src/repair/cancel-fee-ask.js';

const OPTIONS = DEFAULT_INTAKE_OPTIONS;
import {
  openRepairHarness,
  intake,
  paidHandover,
  type RepairHarness,
} from './support/repair-harness.js';

let h: RepairHarness | null = null;
afterEach(async () => {
  await h?.close();
  h = null;
});

function abilitiesOf(harness: RepairHarness, userId: string) {
  const identity = {
    tenantId: harness.tenantId,
    storeId: harness.storeId,
    deviceId: harness.deviceId,
    userId,
  };
  const point = harness.runtime.commands.enforcementPoint;
  return repairAbilities(
    (id) => point.hasPermission(identity, id),
    (id) => limitOfAllowance(point.allowance(identity, id)),
  );
}

function limitOf(harness: RepairHarness, userId: string, permission: string): number | null {
  const identity = {
    tenantId: harness.tenantId,
    storeId: harness.storeId,
    deviceId: harness.deviceId,
    userId,
  };
  return limitOfAllowance(
    harness.runtime.commands.enforcementPoint.allowance(identity, permission),
  );
}

/** As `ModulePort.roomOf` answers this person's page. */
function roomOf(harness: RepairHarness, userId: string, permission: string, record: string | null) {
  const { tenantId, storeId, deviceId } = harness;
  return harness.runtime.commands.roomOf(
    { tenantId, storeId, deviceId, userId },
    permission,
    record,
  );
}

type State =
  | 'received'
  | 'in_repair'
  | 'proposed'
  | 'waiting_for_parts'
  | 'outside'
  | 'repaired'
  | 'cancelled'
  | 'returned';

const sentOut = (harness: RepairHarness, ticketId: string) => ({
  ticketId,
  to: 'Pak Budi',
  photo: harness.photo(15),
});

/** A fresh ticket walked into `state` through the real commands. */
async function ticketIn(harness: RepairHarness, state: State): Promise<string> {
  const { ticketId } = (await harness.run('openTicket', intake(harness), harness.cashierId)) as {
    ticketId: string;
  };
  const tech = harness.technicianId;
  const startWork = () =>
    harness.run('startWork', { ticketId, beforePhotos: [harness.photo(7)] }, tech);
  if (
    state === 'in_repair' ||
    state === 'proposed' ||
    state === 'outside' ||
    state === 'repaired' ||
    state === 'returned'
  ) {
    await startWork();
  }
  if (state === 'proposed') {
    await harness.run(
      'proposeQuoteChange',
      { ticketId, kind: 'part', description: 'Baterai', amount: 150_000, reason: 'Kembung' },
      tech,
    );
  }
  if (state === 'waiting_for_parts') {
    await harness.run('markWaitingForParts', { ticketId, note: 'LCD' }, tech);
  }
  if (state === 'outside') await harness.run('sendDeviceOut', sentOut(harness, ticketId), tech);
  if (state === 'repaired' || state === 'returned') {
    await harness.run('markRepaired', { ticketId, afterPhotos: [harness.photo(8)] }, tech);
  }
  if (state === 'cancelled') {
    await harness.run(
      'cancelTicket',
      { ticketId, reason: 'customer changed mind', fee: 0 },
      harness.storeOwnerId,
    );
  }
  if (state === 'returned') {
    await harness.run(
      'returnDevice',
      (await paidHandover(harness, ticketId, {}, [9, 10])) as never,
      harness.cashierId,
    );
  }
  return ticketId;
}

/** Run the command behind an offered action, the way the screen would. */
async function perform(
  harness: RepairHarness,
  action: TicketAction,
  ticketId: string,
  userId: string,
) {
  const price = { ticketId, kind: 'part', description: 'Baterai', amount: 150_000, reason: 'drop' };
  switch (action) {
    case 'decidePrice': {
      const ticket = (await harness.query('getTicket', { ticketId }, userId)).rows[0];
      const line = ticket.quoteLines.find((l: { status: string }) => l.status === 'proposed');
      return harness.run(
        'applyProposal',
        { ticketId, lineId: line.id, customerAgreed: true },
        userId,
      );
    }
    case 'claim':
      return harness.run('claimTicket', { ticketId }, userId);
    case 'start':
    case 'resume':
    case 'reopen':
      return harness.run('startWork', { ticketId, beforePhotos: [harness.photo(11)] }, userId);
    case 'waitForParts':
      return harness.run('markWaitingForParts', { ticketId, note: '' }, userId);
    case 'markRepaired':
      return harness.run('markRepaired', { ticketId, afterPhotos: [harness.photo(12)] }, userId);
    case 'markUnrepairable':
      return harness.run(
        'markUnrepairable',
        { ticketId, photos: [harness.photo(13)], reason: 'board' },
        userId,
      );
    case 'sendOut':
      return harness.run('sendDeviceOut', sentOut(harness, ticketId), userId);
    case 'takeBack':
      return harness.run('takeDeviceBack', { ticketId }, userId);
    case 'assign': {
      // The picker offers whoever does not hold it already.
      const ticket = (await harness.query('getTicket', { ticketId }, userId)).rows[0];
      const technicianId =
        ticket.technicianId === harness.technician2Id
          ? harness.technicianId
          : harness.technician2Id;
      return harness.run('assignTechnician', { ticketId, technicianId }, userId);
    }
    case 'changePrice':
      return harness.run('changeQuote', { ...price, customerAgreed: true }, userId);
    case 'proposePrice':
      return harness.run('proposeQuoteChange', price, userId);
    case 'handover':
      return harness.run(
        'returnDevice',
        (await paidHandover(harness, ticketId, {}, [13, 14])) as never,
        userId,
      );
    case 'cancel': {
      const input = { ticketId, reason: 'no parts', fee: 10_000 };
      // The counter cannot cancel, and a limited Manajer not that far below the bill: the same step
      // asks an owner to (an approval request), as cancel-ticket.tsx decides it.
      const ticket = (await harness.query('getTicket', { ticketId }, userId)).rows[0];
      const fees = (await harness.query('cancelFees', {}, userId)).rows[0];
      const can = abilitiesOf(harness, userId);
      const counted = cancelDrop(
        {
          standard: standardCancelFee(ticket, fees),
          finished: finishedRepair(ticket),
          quoteTotal: ticket.quoteTotal,
        },
        input.fee,
        discountsStanding(ticket.quoteLines),
      );
      return asksApproval(can.cancel, limitOf(harness, userId, REPAIR_PERMISSION.cancel), counted)
        ? harness.approvals(
            'requestApproval',
            { kind: 'repair.cancel', input, reason: 'no parts' },
            userId,
          )
        : harness.run('cancelTicket', input, userId);
    }
    case 'correctDetails':
      // A form saves only a change, so each correction writes something new.
      return harness.run(
        'correctTicketDetails',
        { ticketId, complaint: `Layar bergaris ${harness.now()}` },
        userId,
      );
    case 'undoHandover': {
      // A limited Manajer takes back only a bill within their cancel limit; past it the same step
      // asks an owner to, as useUndoHandover decides it.
      const input = { ticketId, reason: 'Salah servisan' };
      const money = (
        await harness.moneyQuery('documentMoney', { kind: 'repair.ticket', id: ticketId }, userId)
      ).rows[0];
      const billed = money === undefined ? 0 : money.charged - money.reduced;
      const limit = limitOf(harness, userId, REPAIR_PERMISSION.cancel);
      return limit !== null && billed > limit
        ? harness.approvals(
            'requestApproval',
            { kind: 'repair.undoHandover', input, reason: 'Salah servisan' },
            userId,
          )
        : harness.run('undoHandover', input, userId);
    }
    case 'changeReadyBy':
      return harness.run(
        'changeReadyBy',
        { ticketId, estimatedReadyAt: harness.now() + 7 * 86_400_000 },
        userId,
      );
    case 'logCall':
      return harness.run('logCall', { ticketId, phone: '081244556677', answered: false }, userId);
    case 'addNote':
      return harness.run('addNote', { ticketId, note: 'Telepon sore' }, userId);
    case 'agreeRisks':
      return harness.run(
        'agreeRisks',
        { ticketId, agreed: { risks: ['dead'], other: `Baut ${harness.now()}`, dataErase: false } },
        userId,
      );
    case 'shopDamage':
      return harness.run(
        'setShopDamage',
        { ticketId, damage: { what: `Kabel layar putus ${harness.now()}`, cost: null } },
        userId,
      );
    case 'giveToShop':
      return harness.run(
        'releaseDevice',
        {
          ticketId,
          reason: 'Diberikan ke toko',
          photo: harness.photo(97),
          signature: harness.photo(98),
        },
        userId,
      );
    case 'changeCancelFee': {
      // Once charged, the bill (not the stored fee) is what a change must move.
      const ticket = (await harness.query('getTicket', { ticketId }, userId)).rows[0];
      const money = (
        await harness.moneyQuery('documentMoney', { kind: 'repair.ticket', id: ticketId }, userId)
      ).rows[0];
      const billed =
        money === undefined || money.charged === 0
          ? ticket.cancelFee
          : money.charged - money.reduced;
      const fee = billed === 7_000 ? 5_000 : 7_000;
      // A limited Manajer asks past their limit, as useChangeCancelFee decides it.
      const fees = (await harness.query('cancelFees', {}, userId)).rows[0];
      const ask = cancelFeeRequest(
        ticket,
        { charged: money?.charged ?? 0, reduced: money?.reduced ?? 0 },
        billed ?? 0,
        fee,
        {
          cancel: limitOf(harness, userId, REPAIR_PERMISSION.cancel),
          refund: limitOf(harness, userId, MONEY_PERMISSION.refund),
        },
        {
          standard: standardCancelFee(ticket, fees),
          finished: finishedRepair(ticket),
          quoteTotal: ticket.quoteTotal,
        },
      );
      return ask !== null
        ? harness.approvals(
            'requestApproval',
            { ...ask, input: { ...ask.input, reason: 'Biaya cek' }, reason: 'Biaya cek' },
            userId,
          )
        : harness.run('changeCancelFee', { ticketId, fee, reason: 'Biaya cek' }, userId);
    }
    case 'reopenCancelled':
      return harness.run('reopenCancelled', { ticketId, reason: 'Pelanggan jadi servis' }, userId);
    case 'markLost':
      return harness.run('markDeviceLost', { ticketId, reason: 'Dicuri' }, userId);
  }
}

describe('ticket actions', () => {
  test('every action offered to the cashier, a technician, a store owner or a limited Manajer is accepted by its command', async () => {
    h = await openRepairHarness(4101);
    const states: State[] = [
      'received',
      'in_repair',
      'proposed',
      'waiting_for_parts',
      'outside',
      'repaired',
      'cancelled',
      'returned',
    ];
    let checked = 0;
    for (const state of states) {
      for (const userId of [h.cashierId, h.technicianId, h.storeOwnerId, h.managerId]) {
        const probe = await ticketIn(h, state);
        const row = (await h.query('getTicket', { ticketId: probe }, userId)).rows[0];
        for (const action of ticketActions(row, abilitiesOf(h, userId), userId, h.now())) {
          const ticketId = await ticketIn(h, state);
          await expect(
            perform(h, action, ticketId, userId),
            `${state}/${action}`,
          ).resolves.toBeDefined();
          checked += 1;
        }
      }
    }
    // The denominator: the matrix really exercised actions in most states.
    expect(checked).toBeGreaterThanOrEqual(15);
  });

  test('an action a command would accept is offered, so no valid step is hidden', async () => {
    h = await openRepairHarness(4103);
    const states: State[] = [
      'received',
      'in_repair',
      'proposed',
      'waiting_for_parts',
      'outside',
      'repaired',
      'cancelled',
      'returned',
    ];
    const all: TicketAction[] = [
      'decidePrice',
      'claim',
      'start',
      'resume',
      'reopen',
      'waitForParts',
      'markRepaired',
      'sendOut',
      'takeBack',
      'assign',
      'changePrice',
      'proposePrice',
      'handover',
      'correctDetails',
      'undoHandover',
      'reopenCancelled',
      'markLost',
      'cancel',
    ];
    // A limited Manajer is checked on the actions its limits bear on.
    const LIMITED_ACTIONS: ReadonlySet<TicketAction> = new Set(['cancel', 'undoHandover']);
    // start, resume and reopen are one command under three names; one of them offered covers all.
    const sameCommand = (a: TicketAction, b: TicketAction): boolean =>
      a === b ||
      (['start', 'resume', 'reopen'].includes(a) && ['start', 'resume', 'reopen'].includes(b));
    const gaps: string[] = [];
    for (const state of states) {
      for (const userId of [h.cashierId, h.technicianId, h.storeOwnerId, h.managerId]) {
        const probe = await ticketIn(h, state);
        const row = (await h.query('getTicket', { ticketId: probe }, userId)).rows[0];
        const offered = ticketActions(row, abilitiesOf(h, userId), userId, h.now());
        for (const action of all) {
          if (userId === h.managerId && !LIMITED_ACTIONS.has(action)) continue;
          if (offered.some((o) => sameCommand(o, action))) continue;
          const ticketId = await ticketIn(h, state);
          const accepted = await perform(h, action, ticketId, userId).then(
            () => true,
            () => false,
          );
          if (accepted) {
            const who = new Map([
              [h.cashierId, 'cashier'],
              [h.technicianId, 'technician'],
              [h.storeOwnerId, 'store owner'],
              [h.managerId, 'manager'],
            ]);
            gaps.push(`${state}/${who.get(userId) ?? userId}/${action}`);
          }
        }
      }
    }
    expect(gaps).toEqual([]);
  });

  test('roles see their own work: the counter hands over and changes price, technicians repair', async () => {
    h = await openRepairHarness(4102);
    const cashier = abilitiesOf(h, h.cashierId);
    const tech = abilitiesOf(h, h.technicianId);
    const row = (ticket: Partial<Parameters<typeof ticketActions>[0]> = {}) => ({
      outcome: 'received' as const,
      location: 'in_store' as const,
      outAt: null,
      technicianId: null,
      pendingProposals: 0,
      returnedAt: null,
      readyAt: null,
      claims: [],
      forStore: null,
      reduced: 0,
      ...ticket,
    });

    expect(ticketActions(row(), tech, h.technicianId)).toEqual([
      'start',
      'waitForParts',
      'sendOut',
      'claim',
      'proposePrice',
      'logCall',
      'addNote',
      'agreeRisks',
      'shopDamage',
    ]);
    // Unassigned, the counter's next step is picking a technician; once assigned, pricing leads.
    expect(ticketActions(row(), cashier, h.cashierId)).toEqual([
      'sendOut',
      'assign',
      'changePrice',
      'correctDetails',
      'changeReadyBy',
      'logCall',
      'addNote',
      'agreeRisks',
      'shopDamage',
      'cancel',
    ]);
    expect(ticketActions(row({ technicianId: h.technicianId }), cashier, h.cashierId)).toEqual([
      'sendOut',
      'changePrice',
      'assign',
      'correctDetails',
      'changeReadyBy',
      'logCall',
      'addNote',
      'agreeRisks',
      'shopDamage',
      'cancel',
    ]);
    // Only owners cancel: counter staff kept customers' cash by cancelling, so the counter's
    // "cancel" asks an owner (an approval request). A repaired phone the customer won't pay for or
    // collect can still be cancelled until it is handed back.
    const storeOwner = abilitiesOf(h, h.storeOwnerId);
    for (const outcome of ['received', 'in_repair', 'waiting_for_parts', 'repaired'] as const) {
      expect(ticketActions(row({ outcome }), cashier, h.cashierId)).toContain('cancel');
      expect(cashier.cancel).toBe(false);
      expect(ticketActions(row({ outcome }), storeOwner, h.storeOwnerId)).toContain('cancel');
    }
    // After pickup an owner can only take a mistaken handover back; nobody corrects intake's record.
    expect(
      ticketActions(
        row({ outcome: 'repaired', location: 'returned', returnedAt: Date.now() }),
        storeOwner,
        h.storeOwnerId,
      ),
    ).toEqual(['undoHandover']);
    // Not once a warranty claim counts from that pickup: the rule refuses it (handoverHasClaim).
    expect(
      ticketActions(
        row({
          outcome: 'repaired',
          location: 'returned',
          returnedAt: Date.now(),
          claims: [{ id: 'c1', ticketNumber: 'S-2', inStore: true }],
        }),
        storeOwner,
        h.storeOwnerId,
      ),
    ).toEqual([]);
    // Only within a day of the first handover; once taken back it is never cancelled.
    const dayAgo = Date.now() - HANDOVER_UNDO_WINDOW_MS - 1;
    expect(
      ticketActions(
        row({ outcome: 'repaired', location: 'returned', returnedAt: dayAgo }),
        storeOwner,
        h.storeOwnerId,
      ),
    ).toEqual([]);
    expect(
      ticketActions(row({ outcome: 'repaired', returnedAt: dayAgo }), storeOwner, h.storeOwnerId),
    ).not.toContain('cancel');
    expect(ticketActions(row({ outcome: 'repaired' }), cashier, h.cashierId)[0]).toBe('handover');
    // An undecided price change blocks handover until the cashier decides it.
    expect(
      ticketActions(row({ outcome: 'repaired', pendingProposals: 1 }), cashier, h.cashierId),
    ).not.toContain('handover');
    expect(
      ticketActions(row({ location: 'returned', outcome: 'repaired' }), cashier, h.cashierId),
    ).toEqual([]);
  });

  test('each person gets one next step for where the repair stands, not every status change', async () => {
    h = await openRepairHarness(4103);
    const tech = abilitiesOf(h, h.technicianId);
    const cashier = abilitiesOf(h, h.cashierId);
    const layout = (
      ticket: Partial<Parameters<typeof ticketActions>[0]>,
      can: RepairAbilities,
      userId: string,
    ) => {
      const row = {
        outcome: 'received' as const,
        location: 'in_store' as const,
        outAt: null,
        technicianId: null,
        pendingProposals: 0,
        returnedAt: null,
        readyAt: null,
        claims: [],
        forStore: null,
        reduced: 0,
        ...ticket,
      };
      return arrangeTicketActions(ticketActions(row, can, userId), row, userId);
    };
    const mine = h.technicianId;

    // Off the shelf: start it (which also takes it); parts before starting and taking it for later
    // are rare, so they wait under "Lainnya".
    expect(layout({}, tech, mine)).toEqual({
      next: 'start',
      alternative: null,
      more: ['waitForParts', 'sendOut', 'claim', 'logCall', 'addNote', 'agreeRisks', 'shopDamage'],
    });
    // At the bench the one real fork is running out of parts.
    expect(layout({ outcome: 'in_repair', technicianId: mine }, tech, mine)).toEqual({
      next: 'markRepaired',
      alternative: 'waitForParts',
      more: ['markUnrepairable', 'sendOut', 'logCall', 'addNote', 'agreeRisks', 'shopDamage'],
    });
    expect(layout({ outcome: 'waiting_for_parts', technicianId: mine }, tech, mine)).toEqual({
      next: 'resume',
      alternative: null,
      more: ['markUnrepairable', 'sendOut', 'logCall', 'addNote', 'agreeRisks', 'shopDamage'],
    });
    // Someone else's repair is theirs to work on: this person can only take it over.
    expect(layout({ outcome: 'in_repair', technicianId: h.storeOwnerId }, tech, mine)).toEqual({
      next: null,
      alternative: null,
      more: ['claim', 'logCall', 'addNote', 'agreeRisks', 'shopDamage'],
    });
    // The counter: pick a technician, settle a price change, hand the phone back.
    expect(layout({}, cashier, h.cashierId)).toEqual({
      next: 'assign',
      alternative: null,
      more: ['sendOut', 'logCall', 'addNote', 'agreeRisks', 'shopDamage'],
    });
    expect(layout({ technicianId: mine }, cashier, h.cashierId)).toEqual({
      next: null,
      alternative: null,
      more: ['sendOut', 'logCall', 'addNote', 'agreeRisks', 'shopDamage'],
    });
    expect(
      layout(
        { outcome: 'in_repair', technicianId: mine, pendingProposals: 1 },
        cashier,
        h.cashierId,
      ),
    ).toEqual({
      next: 'decidePrice',
      alternative: null,
      more: ['sendOut', 'logCall', 'addNote', 'agreeRisks', 'shopDamage'],
    });
    expect(layout({ outcome: 'repaired', technicianId: mine }, cashier, h.cashierId)).toEqual({
      next: 'handover',
      alternative: null,
      more: ['logCall', 'addNote', 'shopDamage'],
    });
    // A repaired phone back on the bench is the rare case: the technician finds it under "Lainnya".
    expect(layout({ outcome: 'repaired', technicianId: mine }, tech, mine)).toEqual({
      next: null,
      alternative: null,
      more: ['reopen', 'logCall', 'addNote', 'shopDamage'],
    });
  });
});

describe('servisan walks', () => {
  // The matrix above reaches each state by one path. A servisan in a shop gets there by many:
  // cancelled after it was finished, opened again, handed over and taken back, a price change
  // waiting while parts are awaited. Random walks over what the screens offer check, at every step
  // and for every person, that what is offered is accepted and what is not offered is refused, and
  // that the record never stands where the machine has no state (handed over unpaid, say).
  const ALL: readonly TicketAction[] = [
    'decidePrice',
    'claim',
    'start',
    'resume',
    'reopen',
    'waitForParts',
    'markRepaired',
    'sendOut',
    'takeBack',
    'assign',
    'changePrice',
    'proposePrice',
    'handover',
    'correctDetails',
    'undoHandover',
    'reopenCancelled',
    'markLost',
    'cancel',
    'changeCancelFee',
    'changeReadyBy',
    'logCall',
    'addNote',
  ];
  const ONE_COMMAND: readonly TicketAction[] = ['start', 'resume', 'reopen'];
  const same = (a: TicketAction, b: TicketAction): boolean =>
    a === b || (ONE_COMMAND.includes(a) && ONE_COMMAND.includes(b));
  // A Manajer differs from an owner only by limits; the matrix checks it on the limited actions.
  const LIMITED: ReadonlySet<TicketAction> = new Set(['cancel', 'undoHandover']);

  test('every step along random paths is offered exactly when its command accepts it', async () => {
    h = await openRepairHarness(Number(process.env.WALK_SEED ?? 4301));
    const harness = h;
    const prng = mulberry32(Number(process.env.WALK_SEED ?? 4301));
    const pick = <T>(items: readonly T[]): T => items[Math.floor(prng() * items.length)]!;
    const people = new Map([
      [harness.cashierId, 'cashier'],
      [harness.technicianId, 'technician'],
      [harness.technician2Id, 'technician 2'],
      [harness.storeOwnerId, 'store owner'],
      [harness.managerId, 'manager'],
    ]);
    const problems: string[] = [];
    let steps = 0;
    for (let walk = 0; walk < Number(process.env.WALKS ?? 6); walk += 1) {
      const { ticketId } = (await harness.run(
        'openTicket',
        intake(harness),
        harness.cashierId,
      )) as {
        ticketId: string;
      };
      const path: string[] = [];
      for (let step = 0; step < 14; step += 1) {
        // Now and then the day turns, so the handover's undo window closes on some paths.
        if (prng() < 0.08) {
          harness.advance(HANDOVER_UNDO_WINDOW_MS + 1);
          path.push('day passes');
        }
        const offeredTo = new Map<string, TicketAction[]>();
        for (const userId of people.keys()) {
          const row = (await harness.query('getTicket', { ticketId }, userId)).rows[0];
          // The page reads the asks still waiting on the servisan, as useTicketPage does.
          const asks = await harness
            .approvalsQuery('approvalRequests', { targetId: ticketId }, userId)
            .then(
              (page) =>
                page.rows
                  .filter((r) => holdsStep(r, (id, record) => roomOf(harness, userId, id, record)))
                  .map((r) => r.kind),
              () => [],
            );
          offeredTo.set(
            userId,
            ticketActions(row, abilitiesOf(harness, userId), userId, harness.now(), null, asks),
          );
        }
        // Not offered must be refused: one person per step, every action they were not offered.
        const prober = pick([...people.keys()]);
        const probed = (await harness.query('getTicket', { ticketId }, prober)).rows[0];
        for (const action of ALL) {
          if (prober === harness.managerId && !LIMITED.has(action)) continue;
          if (offeredTo.get(prober)!.some((o) => same(o, action))) continue;
          // Taking a finished phone is accepted but not offered: no work is left to take over, and
          // Buka (reopen) takes it with the work (ticketActions).
          if (action === 'claim' && probed.outcome === 'repaired') continue;
          // As the screen sends it: the step itself, or the approval ask a limited person sends,
          // which the step's own command judges before the ask is saved.
          const accepted = await perform(harness, action, ticketId, prober).then(
            () => true,
            () => false,
          );
          if (accepted) {
            problems.push(
              `${path.join(' > ')} :: ${people.get(prober)} not offered ${action}, accepted`,
            );
            break;
          }
        }
        // Then take one offered step, which must be accepted.
        const choices = [...offeredTo].flatMap(([userId, actions]) =>
          // Lost is final; keep it rare so walks go on.
          actions.filter((a) => a !== 'markLost' || prng() < 0.15).map((a) => [userId, a] as const),
        );
        if (choices.length === 0) break;
        const [userId, action] = pick(choices);
        const ok = await perform(harness, action, ticketId, userId).then(
          () => null,
          (error: unknown) => String(error),
        );
        path.push(`${people.get(userId)} ${action}`);
        steps += 1;
        if (ok !== null) {
          problems.push(`${path.join(' > ')} :: offered, refused: ${ok}`);
        }

        // The record stands only where the machine has a state.
        const ticket = (await harness.query('getTicket', { ticketId }, harness.storeOwnerId))
          .rows[0];
        const money = (
          await harness.moneyQuery(
            'documentMoney',
            { kind: 'repair.ticket', id: ticketId },
            harness.storeOwnerId,
          )
        ).rows[0];
        if (ticket.location === 'returned' && !['repaired', 'cancelled'].includes(ticket.outcome)) {
          problems.push(`${path.join(' > ')} :: handed over while ${ticket.outcome}`);
        }
        // A handover settles the bill; a fee raised after pickup is owed on purpose (changeCancelFee).
        if (action === 'handover' && money !== undefined && money.balance > 0) {
          problems.push(`${path.join(' > ')} :: handed over owing ${money.balance}`);
        }
        // A phone out for repair elsewhere is still this store's to repair: never finished or home.
        if (ticket.outAt !== null && ticket.location !== 'lost' && ticket.outcome !== 'in_repair') {
          problems.push(`${path.join(' > ')} :: out while ${ticket.outcome}`);
        }
        if (ticket.pendingProposals < 0) problems.push(`${path.join(' > ')} :: proposals < 0`);
        if (problems.length > 0) break;
      }
      if (problems.length > 0) break;
    }
    expect(problems).toEqual([]);
    expect(steps).toBeGreaterThanOrEqual(40);
  });
});

/** The actions whose step goes by another name. */
const OTHER_STEP: Readonly<Record<string, string>> = {
  decidePrice: 'proposal',
  start: 'before',
  resume: 'before',
  reopen: 'before',
  markRepaired: 'after',
  giveToShop: 'release',
};

describe("a servisan's page", () => {
  test('every action offered opens a step that is not stale yet, or runs in place', async () => {
    h = await openRepairHarness(4210);
    const states: readonly State[] = [
      'received',
      'in_repair',
      'proposed',
      'waiting_for_parts',
      'outside',
      'repaired',
      'cancelled',
      'returned',
    ];
    const offered = new Set<string>();
    for (const state of states) {
      const ticketId = await ticketIn(h, state);
      for (const userId of [h.technicianId, h.cashierId, h.storeOwnerId]) {
        const ticket = (await h.query('getTicket', { ticketId }, userId)).rows[0]!;
        const can = abilitiesOf(h, userId);
        const { actions } = ticketPageActions(ticket, can, {
          userId,
          now: Date.now(),
          statusSite: null,
          offersClaim: false,
          // No wait, so every finished phone in the store may be let go of (Lepas HP).
          uncollectedLimit: 0,
        });
        for (const action of actions) {
          offered.add(action);
          const move = ticketMove(action, ticket);
          expect(move, `${state} ${action}`).not.toBeNull();
          if (move?.kind === 'step') {
            expect(
              openStepStale(move.step, ticket, can, userId, Date.now(), 0),
              `${state} ${action}`,
            ).toBeNull();
            // Each opens its own step: an owner's handover must never land on another they may take.
            const step = OTHER_STEP[action] ?? action;
            expect(move.step.kind, `${state} ${action}`).toBe(step);
          }
        }
      }
    }
    // Every kind of move was walked: a step, a run in place, and a price decision.
    expect([...offered]).toEqual(
      expect.arrayContaining(['start', 'claim', 'decidePrice', 'cancel']),
    );
  });
});

describe('down payment and slips', () => {
  test('recording a down payment is offered exactly where the command accepts it', async () => {
    h = await openRepairHarness(4109);
    for (const state of ['received', 'repaired', 'returned', 'cancelled'] as const) {
      const ticketId = await ticketIn(h, state);
      const ticket = (await h.query('getTicket', { ticketId }, h.cashierId)).rows[0];
      const offered = downPaymentActions(ticket, abilitiesOf(h, h.cashierId)).take === 'record';
      const run = h.run('recordDownPayment', { ticketId, amount: 20_000 }, h.cashierId);
      if (offered) await expect(run).resolves.toBeDefined();
      else await expect(run).rejects.toThrow();
      expect(offered).toBe(state !== 'returned' && state !== 'cancelled');
    }
  });

  test('the handover slip prints once the phone is ready or gone, and a large deposit is a refund', () => {
    expect(printableSlips({ outcome: 'in_repair', location: 'in_store', outAt: null })).toEqual([
      'intake',
    ]);
    expect(printableSlips({ outcome: 'repaired', location: 'in_store', outAt: null })).toEqual([
      'intake',
      'handover',
    ]);
    expect(printableSlips({ outcome: 'cancelled', location: 'in_store', outAt: null })).toEqual([
      'intake',
      'handover',
    ]);
    expect(balanceAfterDownPayment(50_000, 100_000)).toEqual({ kind: 'refund', amount: 50_000 });
    expect(balanceAfterDownPayment(50_000, 50_000)).toEqual({ kind: 'due', amount: 0 });
    // Nothing is charged or handed back for a phone lost, or let go of after it was not collected.
    for (const location of ['lost', 'released'] as const) {
      expect(printableSlips({ outcome: 'repaired', location, outAt: null })).toEqual(['intake']);
    }
  });

  test('a DP waits for a price: nothing is due or goes back until there is one', () => {
    const ticket = {
      outcome: 'in_repair' as const,
      location: 'in_store' as const,
      cancelFee: null,
      quoteTotal: 0,
      reduced: 0,
      paymentsReadable: true,
      downPayment: 500_000,
    };
    expect(ticketBalance(ticket)).toBeNull();
    expect(ticketBalance({ ...ticket, quoteTotal: 700_000 })).toEqual({
      kind: 'due',
      amount: 200_000,
    });
    expect(ticketBalance({ ...ticket, outcome: 'cancelled', cancelFee: 0 })).toEqual({
      kind: 'refund',
      amount: 500_000,
    });
    // A finished phone's row says what is left to collect; one not paid ahead says it by its total.
    const ready = { ...ticket, outcome: 'repaired' as const, quoteTotal: 700_000 };
    expect(rowBalance(ready)).toEqual({ kind: 'collect', amount: 200_000 });
    expect(rowBalance({ ...ready, downPayment: null })).toBeNull();
    const draft = { ...emptyIntakeDraft(), downPayment: '500.000' };
    expect(intakeBalance(draft)).toBeNull();
    expect(intakeDownPayment(draft)).toBe(500_000);
  });

  test('money to give back on a phone that went home reads as still owed', () => {
    initI18n({ locale: 'id' });
    registerRepairCatalog({ id: idCatalog, en: enCatalog });
    // What a handover gave back is already off what was paid, so whatever is left is owed.
    expect(tn(balanceLabelKey('refund', true))).toBe('Lebih bayar');
    expect(tn(balanceLabelKey('refund', false))).toBe('Kembalikan uang');
    expect(tn(balanceLabelKey('due', true))).toBe('Sisa bayar');
  });
});

describe('an open step after the ticket changed elsewhere', () => {
  type StepTicket = Parameters<typeof staleStep>[1];
  const line = (status: 'proposed' | 'applied' | 'declined') => ({
    id: 'line-1',
    status,
    kind: 'part' as const,
    description: 'Baterai',
    amount: 150_000,
    reason: 'Kembung',
    customerAgreed: status === 'applied' ? true : null,
    createdBy: 'tech',
    createdAt: 1,
    decidedBy: status === 'proposed' ? null : 'cashier',
    decidedAt: status === 'proposed' ? null : 2,
    decisionNote: null,
    approved: false,
    typedAmount: null,
    loweredBy: 0,
    choiceId: null,
  });
  const row = (ticket: Partial<StepTicket> = {}): StepTicket => ({
    outcome: 'received',
    location: 'in_store',
    outAt: null,
    technicianId: null,
    pendingProposals: 0,
    quoteLines: [],
    returnedAt: null,
    readyAt: null,
    claims: [],
    forStore: null,
    ...ticket,
  });

  test('a step the ticket still allows stays open', async () => {
    h = await openRepairHarness(4201);
    const cashier = abilitiesOf(h, h.cashierId);
    const tech = abilitiesOf(h, h.technicianId);
    expect(staleStep({ kind: 'before' }, row(), tech, h.technicianId)).toBeNull();
    // Only owners cancel.
    const owner = abilitiesOf(h, h.storeOwnerId);
    expect(staleStep({ kind: 'cancel' }, row(), owner, h.storeOwnerId)).toBeNull();
    // Reassigned meanwhile, a technician can still start: the start claims it.
    expect(
      staleStep({ kind: 'before' }, row({ technicianId: h.technician2Id }), tech, h.technicianId),
    ).toBeNull();
    expect(
      staleStep(
        { kind: 'proposal', lineId: 'line-1' },
        row({ outcome: 'in_repair', pendingProposals: 1, quoteLines: [line('proposed')] }),
        cashier,
        h.cashierId,
      ),
    ).toBeNull();
    expect(
      staleStep({ kind: 'handover' }, row({ outcome: 'repaired' }), cashier, h.cashierId),
    ).toBeNull();
  });

  test('each change says what happened, most specific first', async () => {
    h = await openRepairHarness(4202);
    const cashier = abilitiesOf(h, h.cashierId);
    const tech = abilitiesOf(h, h.technicianId);
    expect(
      staleStep({ kind: 'after' }, row({ outcome: 'cancelled' }), tech, h.technicianId),
    ).toEqual({ kind: 'cancelled' });
    // A cancelled phone already handed back reads as handed back, the later and final fact.
    expect(
      staleStep(
        { kind: 'cancel' },
        row({ outcome: 'cancelled', location: 'returned' }),
        cashier,
        h.cashierId,
      ),
    ).toEqual({ kind: 'returned' });
    expect(
      staleStep(
        { kind: 'handover' },
        row({ outcome: 'repaired', location: 'returned' }),
        cashier,
        h.cashierId,
      ),
    ).toEqual({ kind: 'returned' });
    // Another technician started first.
    expect(
      staleStep(
        { kind: 'before' },
        row({ outcome: 'in_repair', technicianId: h.technician2Id }),
        tech,
        h.technicianId,
      ),
    ).toEqual({ kind: 'changed' });
    for (const decided of ['applied', 'declined'] as const) {
      expect(
        staleStep(
          { kind: 'proposal', lineId: 'line-1' },
          row({ outcome: 'in_repair', quoteLines: [line(decided)] }),
          cashier,
          h.cashierId,
        ),
      ).toEqual({ kind: 'proposalDecided', decision: decided });
    }
    // An undecided proposal on a ticket cancelled meanwhile can no longer be decided.
    expect(
      staleStep(
        { kind: 'proposal', lineId: 'line-1' },
        row({ outcome: 'cancelled', pendingProposals: 1, quoteLines: [line('proposed')] }),
        cashier,
        h.cashierId,
      ),
    ).toEqual({ kind: 'cancelled' });
    // A technician's new proposal holds the handover until the counter checks it.
    expect(
      staleStep(
        { kind: 'handover' },
        row({ outcome: 'repaired', pendingProposals: 1 }),
        cashier,
        h.cashierId,
      ),
    ).toEqual({ kind: 'proposalPending' });
    // Reopened on another device: the phone is back on the bench.
    expect(
      staleStep({ kind: 'handover' }, row({ outcome: 'in_repair' }), cashier, h.cashierId),
    ).toEqual({ kind: 'changed' });
  });
});

describe('board views', () => {
  test('mine filters to the user; pickup is finished work still in the store', () => {
    expect(boardFilter('mine', 'u1', 0)).toMatchObject({
      technicianId: 'u1',
      location: 'in_store',
    });
    expect(boardFilter('pickup', 'u1', 0)).toEqual({
      outcomes: ['repaired', 'cancelled'],
      location: 'in_store',
    });
    expect(boardFilter('returned', 'u1', 0)).toEqual({ location: 'returned' });
  });

  test('phones not collected are finished, still in the store, ready before the cut-off', async () => {
    expect(boardFilter('uncollected', 'u1', 1_000)).toEqual({
      outcomes: ['repaired', 'cancelled'],
      location: 'in_store',
      readyBefore: 1_000,
    });
    // Only that view reads the cut-off.
    expect(boardFilter('pickup', 'u1', 1_000)).not.toHaveProperty('readyBefore');
    expect(boardSort('uncollected')).toBe('readyAt.asc');
    h = await openRepairHarness(4105);
    // The counter and owners call the customer; technicians have no use for the list.
    expect(boardViews(abilitiesOf(h, h.cashierId))).toContain('uncollected');
    expect(boardViews(abilitiesOf(h, h.storeOwnerId))).toContain('uncollected');
    expect(boardViews(abilitiesOf(h, h.technicianId))).not.toContain('uncollected');
    // The reminder list goes with the not-collected one; the review ask needs a review link.
    expect(boardViews(abilitiesOf(h, h.cashierId))).toContain('remind');
    expect(boardViews(abilitiesOf(h, h.technicianId))).not.toContain('remind');
    expect(boardViews(abilitiesOf(h, h.cashierId))).not.toContain('review');
    expect(boardViews(abilitiesOf(h, h.cashierId), true)).toContain('review');
    expect(boardViews(abilitiesOf(h, h.technicianId), true)).not.toContain('review');
  });

  test('the cancelled view is for owners only and lists the latest cancel first', async () => {
    h = await openRepairHarness(4104);
    expect(boardViews(abilitiesOf(h, h.cashierId))).not.toContain('cancelled');
    expect(boardViews(abilitiesOf(h, h.technicianId))).not.toContain('cancelled');
    expect(boardViews(abilitiesOf(h, h.storeOwnerId))).toContain('cancelled');
    expect(boardViews(abilitiesOf(h, h.ownerId))).toContain('cancelled');
    expect(boardFilter('cancelled', 'u1', 0)).toEqual({ outcomes: ['cancelled'] });
    expect(boardSort('cancelled')).toBe('cancelledAt.desc');
    expect(boardSort('active')).toBe('createdAt.desc');
  });
});

describe('money and dates', () => {
  test('parseRupiah reads what people type', () => {
    expect(parseRupiah('650.000')).toBe(650_000);
    expect(parseRupiah('Rp\u00A01.250.000')).toBe(1_250_000);
    expect(parseRupiah('')).toBeNull();
    expect(parseRupiah('abc')).toBeNull();
    // One past the most a line may carry is not an amount, so the field refuses the keystroke.
    expect(parseRupiah('1.000.000.000.000')).toBe(1_000_000_000_000);
    expect(parseRupiah('10000000000000')).toBeNull();
    expect(acceptsRupiahText('10000000000000')).toBe(false);
    expect(acceptsRupiahText('')).toBe(true);
    expect(acceptsRupiahText('Rp\u00A05.000')).toBe(true);
  });

  test('a phone field keeps digits, spaces, dashes and a leading plus only', () => {
    expect(phoneText('081234567890.')).toBe('081234567890');
    expect(phoneText('+62 812-3456-7890')).toBe('+62 812-3456-7890');
    expect(phoneText('0812,34*56#78(90)N/')).toBe('081234567890');
    expect(phoneText('08+12')).toBe('0812');
  });

  test('ready dates land at the end of the store day', () => {
    const now = storeTime(2026, 10, 25, 9, 30);
    expect(readyAtFor('0', now)).toBe(storeTime(2026, 10, 25, 17, 0));
    expect(readyAtFor('3', now)).toBe(storeTime(2026, 10, 28, 17, 0));
    // An owner-added choice is just more days.
    expect(readyAtFor('14', now)).toBe(storeTime(2026, 11, 8, 17, 0));
    // Taken in after five, "today" is still later than now.
    const evening = storeTime(2026, 10, 25, 18, 10);
    expect(readyAtFor('0', evening)).toBe(storeTime(2026, 10, 25, 20, 0));
    expect(readyAtFor('unknown', now)).toBeNull();
  });
});

describe('intake draft', () => {
  function complete(harness: RepairHarness): IntakeDraft {
    return {
      ...emptyIntakeDraft(),
      step: 5,
      customer: { kind: 'new', name: ' Yohanis Wenda ', phone: '0812 4455 6677' },
      device: {
        brand: 'Samsung',
        model: 'Galaxy A14',
        color: '',
        imei: '',
        lockKind: 'none',
        passcode: '',
      },
      complaint: 'Layar retak',
      checks: { screen: 'issue', speaker: 'ok' },
      peripherals: ['charger'],
      photos: Object.fromEntries(INTAKE_PHOTO_SLOTS.map((slot, i) => [slot, harness.photo(i + 1)])),
      lines: [
        { kind: 'part', description: 'LCD', amount: 650_000 },
        { kind: 'discount', description: 'Pelanggan lama', amount: 50_000 },
      ],
      ready: '1',
    };
  }

  test('each step names what is missing, and review collects them all', async () => {
    h = await openRepairHarness(4103);
    const draft = emptyIntakeDraft();
    expect(stepProblems(draft, 'customer', OPTIONS)).toEqual(['customerName']);
    expect(stepProblems(draft, 'photos', OPTIONS)).toEqual(['photos']);
    expect(stepProblems(draft, 'review', OPTIONS)).toEqual([
      'customerName',
      'deviceBrand',
      'deviceModel',
      'complaint',
      'photos',
      'quoteLines',
    ]);
    expect(stepProblems(complete(h), 'review', OPTIONS)).toEqual([]);
    // A lock kind chosen with nothing entered (or a too-short pattern, kept as '') blocks the step,
    // where saving would have quietly recorded no lock.
    const done = complete(h);
    const lock = (lockKind: IntakeDraft['device']['lockKind'], passcode: string) =>
      stepProblems({ ...done, device: { ...done.device, lockKind, passcode } }, 'device', OPTIONS);
    expect(lock('pattern', '')).toEqual(['screenLock']);
    expect(lock('pin', '')).toEqual(['screenLock']);
    expect(lock('password', '')).toEqual(['screenLock']);
    expect(lock('pattern', '1478')).toEqual([]);
    expect(lock('none', '')).toEqual([]);
    // A store that asks for fewer photo angles has no problem with the ones it does not ask for.
    const twoAngles = { ...OPTIONS, photoAngles: OPTIONS.photoAngles.slice(0, 2) };
    expect(
      stepProblems(
        { ...draft, photos: { front: h.photo(1), back: h.photo(2) } },
        'photos',
        twoAngles,
      ),
    ).toEqual([]);
    expect(intakeDirty(draft)).toBe(false);
    expect(intakeDirty({ ...draft, step: 3 })).toBe(false);
    // The id an intake takes up front is not an answer: an untouched intake is still clean.
    expect(intakeDirty({ ...draft, ticketId: '01920000-0000-7000-8000-00000000a161' })).toBe(false);
    expect(intakeDirty({ ...draft, complaint: 'x' })).toBe(true);
  });

  test('an amount with no description is a problem, not a line quietly dropped on save', () => {
    const draft = {
      ...emptyIntakeDraft(),
      lines: [{ kind: 'part' as const, description: ' ', amount: 90_000 }],
    };
    expect(stepProblems(draft, 'price', OPTIONS)).toEqual(['incompleteLine', 'quoteLines']);
    // An untouched empty line is ignored rather than flagged.
    const untouched = {
      ...emptyIntakeDraft(),
      lines: [{ kind: 'part' as const, description: '', amount: 0 }],
    };
    expect(stepProblems(untouched, 'price', OPTIONS)).toEqual(['quoteLines']);
    // Discounts may bring the price to nothing, never below it (openTicket refuses that).
    const discounted = (discount: number) => ({
      ...emptyIntakeDraft(),
      lines: [
        { kind: 'labour' as const, description: 'Servis', amount: 50_000 },
        { kind: 'discount' as const, description: 'Diskon', amount: discount },
      ],
    });
    expect(stepProblems(discounted(60_000), 'price', OPTIONS)).toEqual(['negativeTotal']);
    expect(stepProblems(discounted(50_000), 'price', OPTIONS)).toEqual([]);
  });

  test('photos are walked in slot order, and "the rest OK" keeps the issues called out', async () => {
    h = await openRepairHarness(4105);
    const angles = OPTIONS.photoAngles;
    expect(nextMissingPhoto(emptyIntakeDraft(), angles)?.id).toBe('front');
    expect(nextMissingPhoto({ photos: { front: h.photo(1), back: h.photo(2) } }, angles)?.id).toBe(
      'left',
    );
    expect(nextMissingPhoto(complete(h), angles)).toBeNull();

    const checks = restOfChecksOk({ screen: 'issue', camera: 'not_checked' }, OPTIONS.checks);
    expect(checks['screen']).toBe('issue');
    expect(checks['camera']).toBe('ok');
    expect(Object.values(checks).filter((state) => state === 'issue')).toHaveLength(1);
  });

  test('a complete draft opens a ticket with the discount subtracted', async () => {
    h = await openRepairHarness(4104);
    const draft = complete(h);
    expect(intakeTotal(draft.lines)).toBe(600_000);
    // A discount at intake is an owner's to give.
    const { ticketId } = (await h.run(
      'openTicket',
      toOpenTicketInput(draft, OPTIONS, Date.now(), [], 'cash'),
      h.storeOwnerId,
    )) as { ticketId: string };
    const ticket = (await h.query('getTicket', { ticketId }, h.cashierId)).rows[0];
    expect(ticket.customerName).toBe('Yohanis Wenda');
    expect(ticket.quoteTotal).toBe(600_000);
    expect(ticket.peripherals).toEqual([{ item: 'charger', label: null }]);
    expect(ticket.checklist).toEqual([
      { item: 'screen', label: null, state: 'issue', note: '' },
      { item: 'speaker', label: null, state: 'ok', note: '' },
    ]);
    expect(ticket.intakePhotos.map((p: { slot: string }) => p.slot)).toEqual([
      ...INTAKE_PHOTO_SLOTS,
    ]);
  });

  test('a down payment at intake is checked like the command checks it, and opens with the ticket', async () => {
    h = await openRepairHarness(4108);
    const draft = { ...complete(h), downPayment: '700.000' };
    // More than a known price is change, not a payment.
    expect(stepProblems(draft, 'price', OPTIONS)).toEqual(['downPaymentAboveTotal']);
    // With no price yet, any deposit stands.
    const unpriced = {
      ...draft,
      lines: [{ kind: 'labour' as const, description: 'Cek dulu', amount: 0 }],
    };
    expect(stepProblems(unpriced, 'price', OPTIONS)).toEqual([]);
    const paid = { ...draft, downPayment: '100.000' };
    expect(stepProblems(paid, 'review', OPTIONS)).toEqual([]);
    const { ticketId } = (await h.run(
      'openTicket',
      toOpenTicketInput(paid, OPTIONS, Date.now(), [], 'cash'),
      h.storeOwnerId,
    )) as { ticketId: string };
    const ticket = (await h.query('getTicket', { ticketId }, h.cashierId)).rows[0];
    expect(ticket.downPayment).toBe(100_000);
    expect(balanceAfterDownPayment(ticket.quoteTotal, ticket.downPayment!)).toEqual({
      kind: 'due',
      amount: 500_000,
    });
    // More of it is taken like the first; only an owner changes what is recorded, and the counter
    // asks one to.
    expect(downPaymentActions(ticket, abilitiesOf(h, h.cashierId))).toEqual({
      take: 'add',
      fix: 'correct',
    });
    expect(downPaymentActions(ticket, abilitiesOf(h, h.ownerId)).fix).toBe('correct');
    expect(downPaymentActions(ticket, abilitiesOf(h, h.technicianId))).toEqual({
      take: null,
      fix: null,
    });
    // Paid up to the price, there is nothing more to take ahead.
    expect(
      downPaymentActions({ ...ticket, downPayment: ticket.quoteTotal }, abilitiesOf(h, h.cashierId))
        .take,
    ).toBeNull();
  });

  test('a DP through EDC needs its approval code, and goes through that account', async () => {
    h = await openRepairHarness(4109);
    const { accountId } = (await h.money(
      'saveAccount',
      { kind: 'edc', name: 'EDC Mandiri' },
      h.storeOwnerId,
    )) as { accountId: string };
    const accounts = (await h.moneyQuery('paymentAccounts', {}, h.cashierId))
      .rows as PaymentAccountRow[];
    const edc = `account:${accountId}`;
    const draft = { ...complete(h), downPayment: '100.000', downPaymentAccount: edc };
    expect(stepProblems(draft, 'price', OPTIONS, accounts)).toEqual(['downPaymentReference']);
    // No DP, nothing to ask; and an account the store no longer offers falls back to the drawer.
    expect(stepProblems({ ...draft, downPayment: '' }, 'price', OPTIONS, accounts)).toEqual([]);
    expect(stepProblems(draft, 'price', OPTIONS, [])).toEqual([]);
    expect(toOpenTicketInput(draft, OPTIONS, 0, [], 'cash')).toMatchObject({
      downPaymentAccount: 'cash',
      downPaymentReference: null,
    });

    const coded = { ...draft, downPaymentReference: ' 004512 ' };
    expect(stepProblems(coded, 'review', OPTIONS, accounts)).toEqual([]);
    const { ticketId } = (await h.run(
      'openTicket',
      toOpenTicketInput(coded, OPTIONS, Date.now(), accounts, 'cash'),
      h.storeOwnerId,
    )) as { ticketId: string };
    const money = (
      await h.moneyQuery('documentMoney', { kind: 'repair.ticket', id: ticketId }, h.storeOwnerId)
    ).rows[0] as { entries: { account: string | null; reference: string | null }[] };
    expect(money.entries).toMatchObject([{ account: edc, reference: '004512' }]);
  });

  test('a DP waits for its method where the store takes more than cash, and is cash where not', async () => {
    h = await openRepairHarness(4110);
    await h.money('saveAccount', { kind: 'transfer', name: 'BCA' }, h.storeOwnerId);
    const accounts = (await h.moneyQuery('paymentAccounts', {}, h.cashierId))
      .rows as PaymentAccountRow[];
    const draft = { ...complete(h), downPayment: '100.000' };
    expect(draft.downPaymentAccount).toBe(NO_METHOD);
    expect(stepProblems(draft, 'price', OPTIONS, accounts)).toEqual(['downPaymentMethod']);
    expect(stepProblems(draft, 'review', OPTIONS, accounts)).toEqual(['downPaymentMethod']);
    expect(stepProblems({ ...draft, downPayment: '' }, 'price', OPTIONS, accounts)).toEqual([]);
    expect(stepProblems(draft, 'price', OPTIONS, [])).toEqual([]);
    expect(toOpenTicketInput(draft, OPTIONS, 0, [], 'cash')).toMatchObject({
      downPaymentAccount: 'cash',
    });
    const cash = { ...draft, downPaymentAccount: 'cash' };
    expect(stepProblems(cash, 'review', OPTIONS, accounts)).toEqual([]);
  });

  test('a DP step says when its method is still to pick', () => {
    const base = { mode: 'record' as const, reason: '', current: null, total: 100_000 };
    expect(downPaymentEntry({ ...base, typed: 50_000, methodMissing: true }).gap).toBe('method');
    expect(
      downPaymentEntry({
        ...base,
        mode: 'correct',
        current: 50_000,
        typed: 60_000,
        reason: 'Salah',
        methodMissing: true,
      }).gap,
    ).toBe('method');
    // Removing a DP takes no method.
    expect(
      downPaymentEntry({
        ...base,
        mode: 'correct',
        current: 50_000,
        typed: 0,
        reason: 'Batal',
        methodMissing: true,
      }).gap,
    ).toBeNull();
  });

  test('a draft saved before DP methods restores with no method picked', () => {
    const old: Record<string, unknown> = { ...emptyIntakeDraft() };
    delete old['downPaymentAccount'];
    delete old['downPaymentReference'];
    expect(parseIntakeDraft(old)).toEqual(emptyIntakeDraft());
  });

  test('a draft opens against the lists the store offers, and records their names', async () => {
    h = await openRepairHarness(4106);
    const options = {
      ...OPTIONS,
      checks: [
        { id: 'screen', label: 'LCD' },
        { id: 'c-face', label: 'Face ID' },
      ],
      accessories: [{ id: 'a-pen', label: 'Stylus' }],
      photoAngles: [
        { id: 'front', label: null },
        { id: 'p-imei', label: 'Stiker IMEI' },
      ],
      readyBy: [{ id: '7', label: null }],
    };
    const draft: IntakeDraft = {
      ...complete(h),
      // `speaker` is no longer offered and `charger` no longer listed: neither reaches the ticket.
      checks: { screen: 'ok', speaker: 'issue', 'c-face': 'issue' },
      peripherals: ['charger', 'a-pen'],
      photos: { front: h.photo(1), 'p-imei': h.photo(2), back: h.photo(3) },
      ready: '1',
    };
    expect(stepProblems(draft, 'review', options)).toEqual([]);
    const now = storeTime(2026, 10, 25, 9, 30);
    const input = toOpenTicketInput(draft, options, now, [], 'cash');
    expect(input.checklist).toEqual([
      { item: 'screen', label: 'LCD', state: 'ok', note: '' },
      { item: 'c-face', label: 'Face ID', state: 'issue', note: '' },
    ]);
    expect(input.peripherals).toEqual([{ item: 'a-pen', label: 'Stylus' }]);
    expect(input.photos.map((p) => [p.slot, p.label])).toEqual([
      ['front', null],
      ['p-imei', 'Stiker IMEI'],
    ]);
    // "Tomorrow" is not offered any more, so the store's only choice stands.
    expect(input.estimatedReadyAt).toBe(storeTime(2026, 11, 1, 17, 0));
  });

  test('a retained draft round-trips, and a malformed one restores nothing', async () => {
    h = await openRepairHarness(4105);
    const draft = complete(h);
    expect(parseIntakeDraft(JSON.parse(JSON.stringify(draft)))).toEqual(draft);
    expect(parseIntakeDraft({ ...draft, step: 'x' })).toBeNull();
    // A draft kept from before the ready-by choices were editable still restores, as days.
    expect(parseIntakeDraft({ ...draft, ready: 'threeDays' })?.ready).toBe('3');
    expect(parseIntakeDraft({ ...draft, ready: 'unknown' })?.ready).toBe('unknown');
    expect(parseIntakeDraft(null)).toBeNull();
    // A draft from before lock kinds: a typed passcode is kept as a password.
    const { brand, model, color, imei } = draft.device;
    const oldDevice = { brand, model, color, imei, passcode: '1234' };
    expect(parseIntakeDraft({ ...draft, device: oldDevice })?.device.lockKind).toBe('password');
    expect(
      parseIntakeDraft({ ...draft, device: { ...oldDevice, passcode: '' } })?.device.lockKind,
    ).toBe('none');
  });

  test('the screen lock reaches the ticket with its kind, and none means no passcode', async () => {
    h = await openRepairHarness(4107);
    const draft = complete(h);
    const withLock = (lockKind: IntakeDraft['device']['lockKind'], passcode: string) =>
      toOpenTicketInput(
        { ...draft, device: { ...draft.device, lockKind, passcode } },
        OPTIONS,
        0,
        [],
        'cash',
      ).device.passcode;
    expect(withLock('pattern', '14753')).toBe('pattern:14753');
    expect(withLock('pin', '0000')).toBe('pin:0000');
    expect(withLock('password', 'a:b')).toBe('password:a:b');
    expect(withLock('pin', '')).toBeNull();
    // A value left over from another kind is dropped with "no lock".
    expect(withLock('none', '1234')).toBeNull();

    const { ticketId } = (await h.run(
      'openTicket',
      toOpenTicketInput(
        { ...draft, device: { ...draft.device, lockKind: 'pattern', passcode: '14753' } },
        OPTIONS,
        Date.now(),
        [],
        'cash',
      ),
      // The draft carries a discount, which only an owner may give.
      h.storeOwnerId,
    )) as { ticketId: string };
    const ticket = (await h.query('getTicket', { ticketId }, h.cashierId)).rows[0];
    expect(decodeScreenLock(ticket.devicePasscode)).toEqual({ kind: 'pattern', value: '14753' });
  });
});

describe('downPaymentEntry', () => {
  const entry = (
    mode: 'record' | 'correct',
    typed: number | null,
    reason = '',
    current: number | null = null,
  ) => downPaymentEntry({ mode, typed, reason, current, total: 100_000 });

  test('a new down payment through EDC waits for its approval code', () => {
    const base = { mode: 'record' as const, reason: '', current: null, total: 100_000 };
    expect(downPaymentEntry({ ...base, typed: 50_000, referenceMissing: true }).gap).toBe(
      'reference',
    );
    expect(downPaymentEntry({ ...base, typed: null, referenceMissing: true }).gap).toBe('amount');
    expect(downPaymentEntry({ ...base, typed: 50_000, referenceMissing: false }).gap).toBeNull();
  });

  test('a new down payment is at least Rp\u00A01 and never above the total', () => {
    expect(entry('record', null).gap).toBe('amount');
    expect(entry('record', 0).gap).toBe('amount');
    expect(entry('record', 150_000)).toEqual({
      amount: 150_000,
      aboveTotal: true,
      gap: 'aboveTotal',
    });
    expect(entry('record', 100_000).gap).toBeNull();
  });

  test('a correction must change the amount and say why, and may bring it to nothing', () => {
    expect(entry('correct', null, '', 50_000).gap).toBe('correctAmount');
    expect(entry('correct', 50_000, 'salah', 50_000).gap).toBe('same');
    expect(entry('correct', 20_000, ' ', 50_000).gap).toBe('reason');
    expect(entry('correct', 0, 'batal', 50_000)).toEqual({
      amount: 0,
      aboveTotal: false,
      gap: null,
    });
  });
});

describe('downPaymentChangeLine', () => {
  beforeAll(() => {
    initI18n({ locale: 'id' });
    registerRepairCatalog({ id: idCatalog, en: enCatalog });
  });

  test('a correction says whether it adds the difference or replaces what was taken', () => {
    const change = { paid: 200_000, method: 'QRIS', deposit: false, moved: false };
    expect(downPaymentChangeLine({ ...change, amount: 500_000 })).toBe(
      'Tambahan Rp\u00A0300.000 dicatat lewat QRIS. DP Rp\u00A0200.000 tetap.',
    );
    expect(downPaymentChangeLine({ ...change, amount: 150_000, moved: true })).toBe(
      'DP Rp\u00A0200.000 dibatalkan, lalu Rp\u00A0150.000 dicatat lewat QRIS.',
    );
    expect(downPaymentChangeLine({ ...change, amount: 150_000 })).toBe(
      'Rp\u00A050.000 dikurangi dari QRIS.',
    );
    expect(downPaymentChangeLine({ ...change, amount: 0 })).toBeNull();
    expect(downPaymentChangeLine({ ...change, amount: null })).toBeNull();
  });
});

describe('asking an owner instead', () => {
  test('asks when the user may not do it, or when it goes past their limit on this servisan', () => {
    expect(asksApproval(false, 0, 1)).toBe(true);
    expect(asksApproval(true, null, 1_000_000)).toBe(false);
    expect(asksApproval(true, 50_000, 50_000)).toBe(false);
    // A limit is per servisan: the discounts already standing on it count with the new one.
    const standing = discountsStanding([
      { amount: -15_000, status: 'applied', loweredBy: 0 },
      { amount: -10_000, status: 'declined', loweredBy: 0 },
      { amount: 200_000, status: 'intake', loweredBy: 0 },
    ]);
    expect(standing).toBe(15_000);
    expect(asksApproval(true, 50_000, standing + 40_000)).toBe(true);
    // What a correction took off a price counts like a discount.
    expect(discountsStanding([{ amount: 90_000, status: 'intake', loweredBy: 10_000 }])).toBe(
      10_000,
    );
  });

  test('Bayar nanti: their own within the limit, an owner’s approval covering what is due, or asking', () => {
    const row = (status: string, amount: number, extra: Record<string, unknown> = {}) =>
      ({
        status,
        amount,
        decidedByName: 'Bu Maria',
        note: null,
        openPermit: status === 'approved',
        ...extra,
      }) as never;
    const base = { holds: false, limit: null, canAsk: true, due: 100_000, requests: [] };
    expect(payLaterAccess({ ...base, holds: true })).toEqual({ kind: 'own' });
    expect(payLaterAccess({ ...base, holds: true, limit: 100_000 })).toEqual({ kind: 'own' });
    expect(payLaterAccess({ ...base, holds: true, limit: 99_999 })).toMatchObject({
      kind: 'ask',
      because: 'repair.approval.overLimit',
    });
    expect(payLaterAccess({ ...base, requests: [row('approved', 100_000)] })).toEqual({
      kind: 'permitted',
      by: 'Bu Maria',
      payNow: 0,
    });
    // Approved for less than is due now (the price went up): asked again.
    expect(payLaterAccess({ ...base, requests: [row('approved', 90_000)] }).kind).toBe('ask');
    // Approved for a servisan that has since moved on (another customer or price): lapsed.
    expect(
      payLaterAccess({ ...base, requests: [row('approved', 100_000, { openPermit: false })] }).kind,
    ).toBe('ask');
    expect(payLaterAccess({ ...base, requests: [row('waiting', 100_000)] })).toEqual({
      kind: 'waiting',
      payNow: 0,
      short: false,
    });
    // Asked with part paid now: it covers the rest only while that part is paid.
    const total = 150_000;
    const asked = row('waiting', 100_000, { mine: true });
    expect(payLaterAccess({ ...base, total, requests: [asked] })).toMatchObject({
      kind: 'waiting',
      payNow: 50_000,
    });
    expect(payLaterAccess({ ...base, due: 120_000, total, requests: [asked] })).toMatchObject({
      kind: 'ask',
      asked,
      payNow: 50_000,
    });
    const approved = row('approved', 100_000);
    expect(payLaterAccess({ ...base, due: 120_000, total, requests: [approved] })).toMatchObject({
      kind: 'ask',
      asked: null,
      payNow: 50_000,
    });
    // A colleague's is not theirs to take back, so there is nothing new to ask.
    const others = row('waiting', 100_000, { mine: false });
    expect(payLaterAccess({ ...base, due: 120_000, total, requests: [others] })).toEqual({
      kind: 'waiting',
      payNow: 50_000,
      short: true,
    });
    const no = row('rejected', 100_000, { note: 'Telepon dulu' });
    expect(payLaterAccess({ ...base, requests: [no] })).toEqual({
      kind: 'ask',
      because: 'repair.approval.needsApproval',
      rejected: no,
      asked: null,
      payNow: 0,
    });
    expect(payLaterAccess({ ...base, canAsk: false })).toEqual({ kind: 'none' });
  });

  test('leaves requests waiting on an answer to Perlu dicek, not a queue of the board', () => {
    const can = { intake: true, cancel: false } as Parameters<typeof boardViews>[0];
    expect(boardViews(can)).not.toContain('approvals');
  });

  test('gives Perlu dicek to whoever may answer a request, and only them', () => {
    const holding = (...ids: string[]) => ({ hasPermission: (id: string) => ids.includes(id) });
    expect(opensAttention(holding(REPAIR_PERMISSION.intake, REPAIR_PERMISSION.handover))).toBe(
      false,
    );
    const reads = REPAIR_PERMISSION.read;
    expect(opensAttention(holding(reads, REPAIR_PERMISSION.discount))).toBe(true);
    expect(opensAttention(holding(reads, MONEY_PERMISSION.refund))).toBe(true);
    expect(opensAttention(holding(reads, REPAIR_PERMISSION.correctDownPayment))).toBe(true);
    // A cash-out above a drawer's limit waits on a store owner, a kasbon on whoever gives one.
    expect(opensAttention(holding(reads, MONEY_PERMISSION.manageAccounts))).toBe(true);
    expect(opensAttention(holding(reads, PAY_PERMISSION.advances))).toBe(true);
    // A money-only role that may void but not read servisan has nowhere to answer from.
    expect(opensAttention(holding(MONEY_PERMISSION.voidPayment))).toBe(false);
  });
  test('owners start on Beranda; a Manajer who answers requests still starts on Perlu dicek', () => {
    const holding = (...ids: string[]) => ({ hasPermission: (id: string) => ids.includes(id) });
    const reads = REPAIR_PERMISSION.read;
    expect(landsOnBeranda(holding(reads, REPAIR_PERMISSION.discount, 'purchasing.bills'))).toBe(
      true,
    );
    expect(landsOnBeranda(holding(reads, REPAIR_PERMISSION.discount))).toBe(false);
  });
});

describe('an intake that belongs to the device', () => {
  const andi = { userId: 'u-andi', name: 'Andi' };
  test('names who started it the first time it is kept, and keeps that name after', () => {
    const kept = keptIntakeDraft(emptyIntakeDraft(), andi);
    expect(kept.startedBy).toEqual(andi);
    expect(keptIntakeDraft(kept, { userId: 'u-budi', name: 'Budi' }).startedBy).toEqual(andi);
    // A name not yet known waits for the next change rather than recording a blank one.
    expect(
      keptIntakeDraft(emptyIntakeDraft(), { userId: 'u-andi', name: '' }).startedBy,
    ).toBeNull();
  });
  test('says who started it only to someone else', () => {
    const kept = keptIntakeDraft(emptyIntakeDraft(), andi);
    expect(startedByOther(kept, 'u-budi')).toBe('Andi');
    expect(startedByOther(kept, 'u-andi')).toBeNull();
    expect(startedByOther(emptyIntakeDraft(), 'u-budi')).toBeNull();
    expect(startedByOther(null, 'u-budi')).toBeNull();
  });
  test('a draft kept before it named its starter still reads', () => {
    const old: Record<string, unknown> = { ...keptIntakeDraft(emptyIntakeDraft(), andi) };
    delete old['startedBy'];
    expect(parseIntakeDraft(old)?.startedBy).toBeNull();
  });
});

describe('a price change below a charged bill', () => {
  const bill = { billed: 450_000, quoteTotal: 450_000 };
  test('is short by what the new total falls below the bill', () => {
    expect(belowBillBy(bill, 'discount', 100_000)).toBe(100_000);
    expect(belowBillBy({ billed: 300_000, quoteTotal: 450_000 }, 'discount', 200_000)).toBe(50_000);
  });
  test('is not short at or above the bill, uncharged, or with no amount yet', () => {
    expect(belowBillBy({ billed: 300_000, quoteTotal: 450_000 }, 'discount', 150_000)).toBe(0);
    expect(belowBillBy(bill, 'part', 50_000)).toBe(0);
    expect(belowBillBy(null, 'discount', 100_000)).toBe(0);
    expect(belowBillBy(bill, 'discount', null)).toBe(0);
  });
});

describe('the one step a servisan’s page leads with', () => {
  const none = { refund: null, reduce: false, receive: false } as const;
  const free = () => null;
  const request = (more: Partial<ApprovalRow> = {}): ApprovalRow => ({
    id: 'r-1',
    kind: 'repair.cancel',
    targetType: 'repair_ticket',
    targetId: 't-1',
    targetName: null,
    subject: null,
    input: {},
    amount: 0,
    reason: 'Pelanggan batal',
    requestedBy: 'u-budi',
    requestedByName: 'Budi',
    requestedAt: 0,
    status: 'waiting',
    decidedBy: null,
    decidedByName: null,
    decidedAt: null,
    note: null,
    mine: false,
    openPermit: false,
    canDecide: true,
    held: null,
    counted: 0,
    limitedBy: null,
    countsInDay: true,
    aiDrafted: false,
    ...more,
  });
  const kind = (...args: Parameters<typeof ticketMainStep>) => ticketMainStep(...args)?.kind;

  test('a request this person may answer comes before the next step', () => {
    expect(kind([request()], 'handover', none, free)).toBe('answer');
    // Their own ask, another's to answer, or one already answered leaves the next step.
    for (const other of [{ mine: true }, { canDecide: false }, { status: 'rejected' as const }]) {
      expect(kind([request(other)], 'handover', none, free)).toBe('action');
    }
    // Beyond a Manajer's limit it is an owner's to answer.
    const beyond = request({ counted: 300_000, limitedBy: 'repair.cancel' });
    expect(
      kind([beyond], 'handover', none, () => ({
        amount: 100_000,
        byDay: false,
        perRecord: 100_000,
      })),
    ).toBe('action');
  });

  test('a cancel that waits for the phone to come back leads with taking it back', () => {
    const held = request({ held: 'repair.refusal.approvalOutside' });
    expect(stepBesideCancel(held, 'takeBack')).toBe('takeBack');
    expect(stepBesideCancel(request(), 'takeBack')).toBeNull();
    expect(kind([held], 'takeBack', none, free)).toBe('action');
    expect(kind([held], null, none, free)).toBe('answer');
  });

  test('after pickup or a loss it is the money still to change hands', () => {
    expect(kind([], null, { ...none, receive: true }, free)).toBe('receive');
    expect(kind([], null, { ...none, refund: 'due' }, free)).toBe('refund');
    // Correcting a settled bill is rare: it never leads.
    expect(kind([], null, { ...none, refund: 'correction' }, free)).toBeUndefined();
    expect(kind([], null, none, free)).toBeUndefined();
  });
});

describe('asksRepairTypes', () => {
  test('Selesai asks for the repair types first, and the handover of a repair still without them', async () => {
    h = await openRepairHarness(4131);
    const read = async (id: string) =>
      (await h!.query('getTicket', { ticketId: id }, h!.cashierId)).rows[0] as TicketDetailRow;
    const benchId = await ticketIn(h, 'in_repair');
    const bench = { ...(await read(benchId)), repairTypes: [] };
    const technician = abilitiesOf(h, h.technicianId);
    expect(asksRepairTypes('after', bench, technician)).toBe('after');
    // Picked already, it goes straight on; so does a claim, whose servisan holds the types.
    const typed = { ...bench, repairTypes: [{ item: 'battery' }] as never };
    expect(asksRepairTypes('after', typed, technician)).toBeNull();
    expect(asksRepairTypes('after', { ...bench, claimOfTicketId: 'x' }, technician)).toBeNull();
    // An older app finished it without: whoever hands it over is asked.
    const ready = { ...bench, outcome: 'repaired' as const };
    expect(asksRepairTypes('handover', ready, abilitiesOf(h, h.cashierId))).toBe('handover');
    expect(
      asksRepairTypes('handover', { ...ready, outcome: 'cancelled' }, abilitiesOf(h, h.cashierId)),
    ).toBeNull();
    expect(asksRepairTypes('waitForParts', bench, technician)).toBeNull();
  });
});

test('a price under Rp\u00A01.000 is a typing slip to ask about; Rp\u00A00 is a price', () => {
  expect([150, -150, 999].map(priceSmall)).toEqual([true, true, true]);
  expect([0, null, 1_000, 150_000].map(priceSmall)).toEqual([false, false, false, false]);
});

test('once the bill is recorded or part was given back, a DP is put right in Kas', async () => {
  h = await openRepairHarness(4132);
  const ticketId = await ticketIn(h, 'in_repair');
  const read = (await h.query('getTicket', { ticketId }, h.cashierId)).rows[0] as TicketDetailRow;
  const paid = { ...read, downPayment: 50_000, quoteTotal: 200_000 };
  const owner = abilitiesOf(h, h.storeOwnerId);
  expect(downPaymentActions({ ...paid, downPaymentSettled: false }, owner).fix).toBe('correct');
  expect(downPaymentActions({ ...paid, downPaymentSettled: true }, owner)).toEqual({
    take: 'add',
    fix: 'kas',
  });
});

test('one fee of an unrepairable servisan is "Biaya cek" in its history too', () => {
  expect(eventNote({ fee: 50_000 }, REPAIR_OP.unrepairableMarked)).toBe(
    tn('repair.message.checkFee', { amount: formatMoney(50_000) }),
  );
  expect(eventNote({ fee: 50_000 }, REPAIR_OP.cancelFeeChanged)).toBe(
    tn('repair.history.newFee', { amount: formatMoney(50_000) }),
  );
});
