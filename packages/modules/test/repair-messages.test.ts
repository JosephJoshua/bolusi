// Automatic WhatsApp messages as the devices hold them, through the real runtime: the store turns
// them on with a monthly limit, the customer answers Ya or Tidak at intake (and may change it), a
// price asked by hand is recorded, and a message the server could not deliver puts its customer in
// "Perlu dikabari" until someone tells them.
import { afterEach, describe, expect, test } from 'vitest';

import { DomainError } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';
import type { CustomerReply, SignedOperation } from '@bolusi/schemas';

import { DEFAULT_MESSAGE_LIMIT, REPAIR_OP, type MessageFailure } from '../src/repair/constants.js';
import {
  asksMessages,
  boardFilter,
  boardReminderStep,
  boardSort,
  emptyIntakeDraft,
  messagesFact,
  stepProblems,
  type BoardDue,
} from '../src/repair/flows.js';
import { asksToStop, dueMessages } from '../src/repair/auto-messages.js';
import { readCustomerStatus } from '../src/repair/customer-status.js';
import { asksReplies, repliesView } from '../src/repair/customer-replies.js';
import { DEFAULT_INTAKE_OPTIONS } from '../src/repair/intake-options.js';
import enCatalog from '../src/repair/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/repair/i18n/id.json' with { type: 'json' };
import { registerRepairCatalog } from '../src/repair/i18n.js';
import { historyEntry } from '../src/repair/labels.js';
import { intakeSlip } from '../src/repair/print.js';
import type { TicketDetailRow, TicketSummaryRow } from '../src/repair/queries.js';

import { intake, openRepairHarness, type RepairHarness } from './support/repair-harness.js';

initI18n({ locale: 'id' });
registerRepairCatalog({ id: idCatalog, en: enCatalog });

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

async function harness(seed: number): Promise<RepairHarness> {
  const h = await openRepairHarness(seed);
  open.push(h);
  return h;
}

async function expectCode(p: Promise<unknown>, code: string): Promise<void> {
  const err = await p.then(
    () => new Error(`expected ${code}, but the call resolved`),
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DomainError);
  expect((err as DomainError).code).toBe(code);
}

async function openTicket(h: RepairHarness, overrides: Record<string, unknown> = {}) {
  const opened = await h.run('openTicket', intake(h, overrides), h.cashierId);
  return (opened as { ticketId: string }).ticketId;
}

async function ticket(h: RepairHarness, ticketId: string): Promise<TicketDetailRow> {
  const page = await h.query('getTicket', { ticketId }, h.cashierId);
  return page.rows[0] as unknown as TicketDetailRow;
}

async function repaired(h: RepairHarness, ticketId: string, n = 1): Promise<void> {
  await h.run('startWork', { ticketId, beforePhotos: [h.photo(n)] }, h.technicianId);
  await h.run('markRepaired', { ticketId, afterPhotos: [h.photo(n + 1)] }, h.technicianId);
}

const propose = (h: RepairHarness, ticketId: string) =>
  h.run(
    'proposeQuoteChange',
    { ticketId, kind: 'part', description: 'Baterai', amount: 150_000, reason: 'Drop' },
    h.technicianId,
  );

let ids = 0;
/** The op the server writes itself, judged and folded here as a pull would. */
async function byServer(
  h: RepairHarness,
  ticketId: string,
  type: string,
  payload: Record<string, unknown>,
): Promise<void> {
  h.advance(1000);
  const like = (await h.ownOps()).find((op) => op.entityId === ticketId)!;
  ids += 1;
  const op = {
    ...like,
    id: `0191e000-0000-7000-8000-${String(ids).padStart(12, '0')}`,
    type,
    payload,
    schemaVersion: 1,
    source: 'system',
    timestamp: h.now(),
  } as SignedOperation;
  await h.checkRule(op, undefined, { bySystem: true });
  await h.engine.applyPulledOp(op);
}

const waiting = async (h: RepairHarness, ticketId: string): Promise<string[]> =>
  (await ticket(h, ticketId)).quoteLines
    .filter((line) => line.status === 'proposed')
    .map((line) => line.id);

/** The server says a message failed: about every price that waits, or about collecting the phone. */
const fails = async (
  h: RepairHarness,
  ticketId: string,
  about: 'price' | 'pickup',
  reason: MessageFailure = 'unreachable',
  takesBack = false,
) =>
  byServer(h, ticketId, REPAIR_OP.messageFailed, {
    about,
    reason,
    lineIds: about === 'price' ? await waiting(h, ticketId) : [],
    takesBack,
  });

const due = (h: RepairHarness, pickupDays = [3, 14, 30]): BoardDue => ({
  now: h.now(),
  pickupDays,
  reviewDays: 3,
  lateBefore: 0,
});

async function toTell(h: RepairHarness, pickupDays?: number[]): Promise<TicketSummaryRow[]> {
  const filter = boardFilter('remind', h.cashierId, h.now() - 60 * DAY, due(h, pickupDays));
  const page = await h.query('listTickets', { filter, sort: boardSort('remind') }, h.cashierId);
  const count = await h.query('countTickets', { filter }, h.cashierId);
  expect(count.rows[0]?.['count']).toBe(page.rows.length);
  return page.rows as unknown as TicketSummaryRow[];
}

const listed = async (h: RepairHarness, pickupDays?: number[]) =>
  (await toTell(h, pickupDays)).map((row) => row.id);

describe('a reply that asks to stop', () => {
  test.each([
    'BERHENTI',
    ' Berhenti. ',
    'stop',
    'tolong berhenti',
    'berhenti kak',
    'Mohon berhenti kirim pesan, terima kasih',
    'saya mau berhenti',
  ])('%s', (text) => {
    expect(asksToStop(text)).toBe(true);
  });

  test.each([
    'setuju, jangan berhenti',
    'HP saya berhenti di logo',
    'apakah sudah berhenti?',
    'berhenti dulu servisnya',
    'tidak mau berhenti',
    'saya stop kerja jam 5, HP diambil besok',
    'terima kasih kak',
    '',
  ])('not: %s', (text) => {
    expect(asksToStop(text)).toBe(false);
  });
});

describe('the store setting', () => {
  test('is off with the default limit until an owner turns it on, and nobody else may', async () => {
    const h = await harness(7301);
    expect((await h.query('storeMessages', {}, h.cashierId)).rows[0]).toStrictEqual({
      sends: false,
      monthlyLimit: DEFAULT_MESSAGE_LIMIT,
    });
    const on = { sends: true, monthlyLimit: 300_000 };
    for (const userId of [h.cashierId, h.technicianId, h.managerId]) {
      await expectCode(h.run('setStoreMessages', on, userId), 'PERMISSION_DENIED');
    }
    await h.run('setStoreMessages', on, h.storeOwnerId);
    expect((await h.query('storeMessages', {}, h.technicianId)).rows[0]).toStrictEqual(on);
    await expectCode(h.run('setStoreMessages', on, h.ownerId), 'VALIDATION_FAILED');
    await expectCode(
      h.run('setStoreMessages', { sends: true, monthlyLimit: 0 }, h.ownerId),
      'VALIDATION_FAILED',
    );
  });
});

describe('the customer’s answer', () => {
  const step = (
    customer: ReturnType<typeof emptyIntakeDraft>['customer'],
    agreed: boolean | null,
    sends: boolean,
  ) =>
    stepProblems(
      { ...emptyIntakeDraft(), customer, messagesAgreed: agreed },
      'customer',
      DEFAULT_INTAKE_OPTIONS,
      [],
      0,
      null,
      sends,
    );

  test('is asked at intake only while the store sends, of a number WhatsApp can take', () => {
    const yakobus = { kind: 'new', name: 'Yakobus', phone: '081234567890' } as const;
    expect(step(yakobus, null, true)).toEqual(['messagesAgreed']);
    expect(step(yakobus, false, true)).toEqual([]);
    expect(step(yakobus, true, true)).toEqual([]);
    expect(step(yakobus, null, false)).toEqual([]);
    expect(step({ ...yakobus, phone: '' }, null, true)).toEqual([]);
    expect(asksMessages({ customer: { ...yakobus, phone: '0986' } }, true)).toBe(false);
  });

  test('is kept on the servisan, printed on the slip they sign, and can change', async () => {
    const h = await harness(7302);
    const yes = await openTicket(h, { messagesAgreed: true });
    const no = await openTicket(h, { messagesAgreed: false });
    const unasked = await openTicket(h);
    expect((await ticket(h, yes)).messagesAgreed).toBe(true);
    expect((await ticket(h, no)).messagesAgreed).toBe(false);
    expect((await ticket(h, unasked)).messagesAgreed).toBeNull();

    const slip = async (id: string) =>
      JSON.stringify(
        intakeSlip(await ticket(h, id), {
          store: { name: 'Bolusi', address: '', phone: '' },
          terms: null,
          statusUrl: null,
          logo: null,
          signature: null,
          handedBackBy: null,
        } as unknown as Parameters<typeof intakeSlip>[1]),
      );
    expect(await slip(yes)).toContain('BERHENTI');
    expect(await slip(no)).toContain('Kabar WhatsApp');
    expect(await slip(no)).not.toContain('BERHENTI');
    expect(await slip(unasked)).not.toContain('Kabar WhatsApp');

    await expectCode(
      h.run('setMessagesAgreed', { ticketId: yes, agreed: true }, h.cashierId),
      'VALIDATION_FAILED',
    );
    await expectCode(
      h.run('setMessagesAgreed', { ticketId: yes, agreed: false }, h.technicianId),
      'PERMISSION_DENIED',
    );
    await h.run('setMessagesAgreed', { ticketId: yes, agreed: false }, h.cashierId);
    expect((await ticket(h, yes)).messagesAgreed).toBe(false);
  });

  test('shows on the servisan while it can matter', async () => {
    const h = await harness(7303);
    const asked = await ticket(h, await openTicket(h, { messagesAgreed: false }));
    const unasked = await ticket(h, await openTicket(h));
    expect(messagesFact(asked, false, true)).toEqual({ agreed: false, canChange: true });
    expect(messagesFact(unasked, true, false)).toEqual({ agreed: null, canChange: false });
    expect(messagesFact(unasked, false, true)).toBeNull();
    expect(messagesFact({ ...asked, customerPhone: null }, true, true)).toBeNull();
    expect(messagesFact({ ...asked, location: 'returned' }, true, true)).toBeNull();
  });

  test('taken back by a reply reads as the customer’s own', async () => {
    const h = await harness(7304);
    const id = await openTicket(h, { messagesAgreed: true });
    await byServer(h, id, REPAIR_OP.messagesAgreedSet, { agreed: false });
    const row = await ticket(h, id);
    expect(row.messagesAgreed).toBe(false);
    const entry = historyEntry(row.events.at(-1)!);
    expect(entry.title).toBe('Tidak dikabari lewat WhatsApp');
    expect(entry.meta).toContain('Pelanggan, lewat balasan WhatsApp');
  });
});

describe('a message that did not reach the customer', () => {
  test('is recorded only by the server', async () => {
    const h = await harness(7305);
    const id = await openTicket(h);
    const like = (await h.ownOps()).find((op) => op.entityId === id)!;
    const forged = {
      ...like,
      type: REPAIR_OP.messageFailed,
      payload: { about: 'pickup', reason: 'limit', lineIds: [], takesBack: false },
    } as SignedOperation;
    await expectCode(h.checkRule(forged), 'PERMISSION_DENIED');
  });

  test('about a ready phone lists it before any reminder day, until someone tells them', async () => {
    const h = await harness(7306);
    const id = await openTicket(h);
    await repaired(h, id);
    h.advance(2 * HOUR);
    expect(await listed(h)).toEqual([]);
    await fails(h, id, 'pickup', 'notConnected');
    expect(await listed(h)).toEqual([id]);
    // Even at a store that set no reminder days.
    expect(await listed(h, [])).toEqual([id]);
    const [row] = await toTell(h);
    expect(row?.failedMessage).toBe('notConnected');
    expect(boardReminderStep('remind', row!, due(h))).toBeNull();
    const entry = historyEntry((await ticket(h, id)).events.at(-1)!);
    expect(entry.detail).toBe('WhatsApp toko terputus');
    expect(entry.meta).toContain('WhatsApp otomatis');

    h.advance(1000);
    await h.run('recordReminder', { ticketId: id, about: 'pickup' }, h.cashierId);
    expect(await listed(h)).toEqual([]);
    expect((await ticket(h, id)).failedMessage).toBeNull();
  });

  test('about a phone taken back into repair no longer counts', async () => {
    const h = await harness(7307);
    const id = await openTicket(h);
    await repaired(h, id);
    h.advance(HOUR);
    await fails(h, id, 'pickup');
    h.advance(HOUR);
    await h.run('startWork', { ticketId: id, beforePhotos: [h.photo(8)] }, h.technicianId);
    expect(await listed(h)).toEqual([]);
    expect((await ticket(h, id)).failedMessage).toBeNull();
    await h.run('markRepaired', { ticketId: id, afterPhotos: [h.photo(9)] }, h.technicianId);
    expect(await listed(h)).toEqual([]);
  });

  test('about a price lists the open servisan, longest in the store first, until it is asked or settled', async () => {
    const h = await harness(7308);
    const asked = await openTicket(h);
    h.advance(HOUR);
    const settled = await openTicket(h);
    h.advance(HOUR);
    const ready = await openTicket(h);
    await repaired(h, ready);
    for (const id of [asked, settled]) {
      await propose(h, id);
      await fails(h, id, 'price', 'limit');
    }
    await fails(h, ready, 'pickup');
    expect(await listed(h)).toEqual([asked, settled, ready]);
    // Paged by the same order, a row still open included.
    const filter = boardFilter('remind', h.cashierId, h.now() - 60 * DAY, due(h));
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: { rows: readonly Record<string, unknown>[]; nextCursor: string | null } =
        await h.query(
          'listTickets',
          { filter, sort: 'readyAt.asc', limit: 1, ...(cursor === null ? {} : { cursor }) },
          h.cashierId,
        );
      seen.push(...page.rows.map((row) => String(row['id'])));
      cursor = page.nextCursor;
    } while (cursor !== null);
    expect(seen).toEqual([asked, settled, ready]);

    await h.run('recordPriceAsked', { ticketId: asked }, h.cashierId);
    const line = (await ticket(h, settled)).quoteLines.find((l) => l.status === 'proposed')!;
    await h.run('declineProposal', { ticketId: settled, lineId: line.id, note: '' }, h.cashierId);
    expect(await listed(h)).toEqual([ready]);
  });

  test('about one price change says nothing once that change is settled or asked about', async () => {
    const h = await harness(7310);
    const id = await openTicket(h);
    await propose(h, id);
    await fails(h, id, 'price');
    const [first] = await waiting(h, id);
    h.advance(HOUR);
    await propose(h, id);
    expect((await ticket(h, id)).failedMessage).toBe('unreachable');
    await h.run('declineProposal', { ticketId: id, lineId: first!, note: '' }, h.cashierId);
    expect((await ticket(h, id)).failedMessage).toBeNull();
    expect(await listed(h)).toEqual([]);

    // Staff asked about the second one, so a message about it that failed changes nothing.
    await h.run('recordPriceAsked', { ticketId: id }, h.cashierId);
    await fails(h, id, 'price');
    expect((await ticket(h, id)).failedMessage).toBeNull();
    expect(await listed(h)).toEqual([]);
  });

  test('after WhatsApp said it went out takes back that the customer was told', async () => {
    const h = await harness(7311);
    const id = await openTicket(h);
    await repaired(h, id);
    h.advance(HOUR);
    await h.run('recordReminder', { ticketId: id, about: 'pickup' }, h.cashierId);
    await byServer(h, id, REPAIR_OP.pickupReminded, {});
    expect((await ticket(h, id)).reminders).toBe(2);
    await fails(h, id, 'pickup', 'unreachable', true);
    const row = await ticket(h, id);
    expect(row.failedMessage).toBe('unreachable');
    expect(row.reminders).toBe(1);

    const priced = await openTicket(h);
    await propose(h, priced);
    await byServer(h, priced, REPAIR_OP.priceChangeAsked, { lineIds: await waiting(h, priced) });
    await fails(h, priced, 'price', 'unreachable', true);
    const after = await ticket(h, priced);
    expect(after.failedMessage).toBe('unreachable');
    expect(after.events.map((event) => event.kind)).not.toContain(REPAIR_OP.priceChangeAsked);
  });

  test('a price nobody waits on cannot be asked about', async () => {
    const h = await harness(7309);
    const id = await openTicket(h);
    await expectCode(
      h.run('recordPriceAsked', { ticketId: id }, h.cashierId),
      'INVALID_TRANSITION',
    );
  });
});

describe('what the customer wrote back', () => {
  const reply = (id: string, words: string, kind = 'text'): CustomerReply => ({
    id,
    kind,
    words,
    sentAt: 1_796_000_000_000,
  });
  const shown = (one: CustomerReply) => {
    const line = repliesView([one], false)?.lines[0];
    return [line?.kind?.label ?? null, line?.text ?? null];
  };

  test('a photo or a voice message says what it is, apart from what was typed', () => {
    expect(shown(reply('1', 'Retaknya di sini', 'image'))).toEqual(['Foto', 'Retaknya di sini']);
    expect(shown(reply('1', '', 'audio'))).toEqual(['Pesan suara', null]);
    expect(shown(reply('1', ' Sudah jadi? '))).toEqual([null, 'Sudah jadi?']);
    // WhatsApp's newer kinds, or a text it did not pass on, are never an empty line.
    expect(shown(reply('1', '', 'unsupported'))).toEqual([
      'Pesan ini hanya bisa dibuka di WhatsApp',
      null,
    ]);
  });

  test('the latest three show, and the earlier ones are offered', () => {
    const four = ['a', 'b', 'c', 'd'].map((words) => reply(words, words));
    const few = repliesView(four, false);
    expect(few?.lines.map((line) => line.text)).toEqual(['b', 'c', 'd']);
    expect(few?.earlier).toBe('Lihat 1 pesan sebelumnya');
    const all = repliesView(four, true);
    expect(all?.lines).toHaveLength(4);
    expect(all?.earlier).toBeNull();
    expect(repliesView([], false)).toBeNull();
  });

  test('asked for only by who takes in customers, at a store that uses WhatsApp', () => {
    const customer = { customerPhone: '081234567890', messagesAgreed: null };
    expect(asksReplies(customer, true, true)).toBe(true);
    expect(asksReplies(customer, true, false)).toBe(false);
    expect(asksReplies(customer, false, true)).toBe(false);
    expect(asksReplies({ ...customer, messagesAgreed: false }, false, true)).toBe(true);
    expect(asksReplies({ ...customer, customerPhone: null }, true, true)).toBe(false);
  });
});

describe('a phone the latest Cek HP did not find', () => {
  const check = (h: RepairHarness, found: string[], missing: string[]) => {
    h.advance(1000);
    return h.run('checkPhones', { found, missing, shelf: true }, h.cashierId);
  };
  const page = async (h: RepairHarness, ticketId: string) => {
    const where = { tenantId: h.tenantId, storeId: h.storeId, ticketId };
    const read = await readCustomerStatus(h.db as never, where, 'Bolusi', h.now());
    if (read.kind !== 'found') throw new Error(read.kind);
    return read.status;
  };

  test('is not to be told about, even when a message failed, until it is found', async () => {
    const h = await harness(8821);
    const ticketId = await openTicket(h);
    await repaired(h, ticketId);
    expect((await page(h, ticketId)).contactFirst).toBe(false);
    await fails(h, ticketId, 'pickup');
    h.advance(3 * DAY);
    expect(await listed(h)).toEqual([ticketId]);

    await check(h, [], [ticketId]);
    expect(await listed(h)).toEqual([]);
    expect((await ticket(h, ticketId)).failedMessage).toBeNull();
    expect((await page(h, ticketId)).contactFirst).toBe(true);

    await check(h, [ticketId], []);
    expect(await listed(h)).toEqual([ticketId]);
    expect((await page(h, ticketId)).contactFirst).toBe(false);
  });
});

describe('the consent of a customer recorded twice', () => {
  test('a BERHENTI about one servisan holds for the other once their records are joined', async () => {
    const h = await harness(8822);
    const store = { tenantId: h.tenantId, storeId: h.storeId };
    const asked = { messagesAgreed: true };
    const register = async (name: string, phone: string) =>
      ((await h.run('registerCustomer', { name, phone }, h.cashierId)) as { customerId: string })
        .customerId;
    const kept = await register('Ibu Ana', '081311112222');
    const twice = await register('Ana', '081333334444');
    const first = await openTicket(h, { ...asked, customer: { customerId: kept } });
    const second = await openTicket(h, { ...asked, customer: { customerId: twice } });
    await repaired(h, first);
    await byServer(h, second, REPAIR_OP.messagesAgreedSet, { agreed: false });
    h.advance(3 * HOUR);
    const to = async () =>
      (await dueMessages(h.db as never, store, h.now())).map((one) => [one.ticketId, one.to]);
    expect(await to()).toEqual([[first, '6281311112222']]);

    await h.run('joinCustomers', { customerId: twice, into: kept }, h.ownerId);
    expect(await to()).toEqual([]);
    // Asked again, they said Ya.
    await h.run('setMessagesAgreed', { ticketId: first, agreed: false }, h.cashierId);
    h.advance(1000);
    await h.run('setMessagesAgreed', { ticketId: first, agreed: true }, h.cashierId);
    expect(await to()).toEqual([[first, '6281311112222']]);
  });
});
