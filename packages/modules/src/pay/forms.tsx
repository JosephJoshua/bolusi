// What every pay screen reads and does, the same on the phone and the PC: the store's people with
// their pay, one person's statement, and the steps (kasbon out and back, the monthly payout, a
// person's salary and rate, the store's rate, commission by hand, cancelling a mistake). Each app
// only draws the form; every rule here is the one the op's rule checks again on save.
import { storeDayOf } from '@bolusi/schemas';
import { useEffect, useState } from 'react';

import { APPROVAL_PERMISSION } from '../approvals/constants.js';
import { useWithdrawRequest } from '../approvals/decide.js';
import type { ApprovalRow } from '../approvals/queries.js';
import { CASH_ACCOUNT, MONEY_PERMISSION, SYSTEM_ACCOUNT } from '../money/constants.js';
import { rupiah } from '../money/payment-entry.js';
import { accountLabel, seesExpected } from '../money/kas.js';
import type { DrawerRow, PaymentAccountRow } from '../money/queries.js';
import { dayStart } from '../screen-kit/days.js';
import { useActionRunner, type QueryState } from '../screen-kit/index.js';

import {
  BPJS_PROGRAMMES,
  NO_BPJS,
  type BpjsFigures,
  type BpjsProgramme,
  type BpjsTerms,
} from './bpjs.js';
import {
  DEFAULT_PTKP,
  NO_TAX_CONTEXT,
  settlesYear,
  handedOverTax,
  taxMethodOf,
  type PtkpStatus,
  type TaxContext,
  type TaxOpeningAsk,
} from './pph21.js';
import type { StaffAway } from '@bolusi/schemas';

import { payoutFigures, type PayoutFigures } from './commands.js';
import {
  MAX_COMMISSION_PERCENT,
  percentWritten,
  MAX_PAY_AMOUNT,
  PAY_APPROVAL_KIND,
  PAY_PERMISSION,
  MAX_PAY_NOTE,
} from './constants.js';
import { tpay, type PayKey } from './i18n.js';
import {
  monthOf,
  type BpjsSettingRow,
  type KasbonStatement,
  type PayStatement,
  type PayTerms,
  type UnpaidMonth,
} from './queries.js';
import { payAbilities, type PayAbilities } from './access.js';
import { kasbonPlan, withCut, type KasbonPlan } from './advances.js';
import { formerStillListed } from './leavers.js';
import {
  addMonths,
  departedBy,
  type Departed,
  leftBy,
  monthsById,
  type PayMonthDue,
} from './payday.js';
import {
  NO_EXTRAS,
  thrDayInRange,
  thrStillOwed,
  type ExtraKind,
  type PayoutExtras,
  type ThrDue,
  type ThrHoliday,
  type ThrTerms,
} from './thr.js';
import { dayShare, type WorkDays } from './work-days.js';
import { usePayQuery, usePayRuntime, type PayPerson, type PayRuntime } from './runtime.js';

export type { PayAbilities } from './access.js';

/** `2026-11` as people say it: "November 2026". */
export function monthLabel(month: string, t: (key: PayKey) => string): string {
  const [year = '', index = ''] = month.split('-');
  return `${t(`pay.month.m${index}` as PayKey)} ${year}`;
}

/** Typed digits as whole rupiah within what a record takes; null when empty or too much. */
export function payAmount(digits: string): number | null {
  const amount = rupiah(digits);
  return amount === null || amount > MAX_PAY_AMOUNT ? null : amount;
}

/**
 * The drawers this person uses and this store's bank accounts: where kasbon and pay leave from or
 * come back to. Money back into a bank is the owners' to record (pay rules.ts), so a repayment
 * offers banks only to them. An owner may also pay out of their own money, when the drawer is short.
 */
export interface PayAccountChoice {
  readonly ref: string;
  /** The main drawer, unnamed, reads in the reader's own words; the rest by the store's name. */
  readonly name: string | null;
}

export function payAccountChoices(
  drawers: readonly DrawerRow[],
  accounts: readonly PaymentAccountRow[],
  banks: boolean,
  ownerFunds = false,
  /** A kasbon the person already owed before the store started on Bolusi: owners only. */
  beforeBolusi = false,
): PayAccountChoice[] {
  const usable = drawers.filter((row) => row.usable && row.active);
  return [
    ...(usable.length === 0
      ? [{ ref: CASH_ACCOUNT, name: null }]
      : usable.map((row) => ({ ref: row.ref, name: row.name }))),
    ...(banks
      ? accounts
          .filter((row) => row.kind === 'transfer' && row.active)
          .map((row) => ({ ref: `account:${row.id}`, name: row.name }))
      : []),
    ...(ownerFunds
      ? [
          {
            ref: SYSTEM_ACCOUNT.ownerCapital,
            name: accountLabel(SYSTEM_ACCOUNT.ownerCapital, [], []),
          },
        ]
      : []),
    ...(beforeBolusi
      ? [
          {
            ref: SYSTEM_ACCOUNT.openingBalance,
            name: accountLabel(SYSTEM_ACCOUNT.openingBalance, [], []),
          },
        ]
      : []),
  ];
}

/** A drawer too short: point to the bank or the owner's money where the form offers one. */
function otherSource<K extends MissingKey>(
  accounts: readonly PayAccountChoice[],
  drawerOnly: K,
  other: K,
): K {
  return accounts.some((choice) => !isDrawerChoice(choice.ref)) ? other : drawerOnly;
}

function isDrawerChoice(ref: string): boolean {
  return (
    !ref.startsWith('account:') &&
    ref !== SYSTEM_ACCOUNT.ownerCapital &&
    ref !== SYSTEM_ACCOUNT.openingBalance
  );
}

function usePayAccounts(direction: 'out' | 'in', beforeBolusi = false) {
  const runtime = usePayRuntime();
  const owner = runtime.hasPermission(MONEY_PERMISSION.recordAccountMoney);
  const banks = direction === 'out' || owner;
  const accounts = usePayQuery(async (rt) => {
    const [drawers, methods] = await Promise.all([
      rt.money.hasPermission(MONEY_PERMISSION.read)
        ? rt.money.query('drawers', {}).then((page) => page.rows)
        : Promise.resolve([]),
      rt.money.hasPermission(MONEY_PERMISSION.receive)
        ? rt.money.query('paymentAccounts', {}).then((page) => page.rows)
        : Promise.resolve([]),
    ]);
    return { drawers, methods };
  }, 'payAccounts');
  return accounts.status === 'ready'
    ? payAccountChoices(
        accounts.data.drawers,
        accounts.data.methods,
        banks,
        direction === 'out' && owner,
        beforeBolusi && owner,
      )
    : payAccountChoices([], [], false);
}

/**
 * What the chosen drawer's book says is in it, for whoever may see that figure; null for a bank or
 * the owner's own money, for someone who counts blind, and while it loads. Money paid out of a drawer is never more than
 * this, as the rules check again.
 */
function useDrawerHolds(account: string): number | null {
  const runtime = usePayRuntime();
  const sees =
    isDrawerChoice(account) &&
    seesExpected(
      (permission) => runtime.hasPermission(permission),
      (permission) => runtime.limitOf(permission),
    );
  const read = usePayQuery(
    async (rt) =>
      sees
        ? ((await rt.money.query('cashDrawer', { drawer: account, counts: 0 })).rows[0]?.expected ??
          null)
        : null,
    `payDrawer:${account}:${String(sees)}`,
  );
  return read.status === 'ready' ? read.data : null;
}

// ── the people ─────────────────────────────────────────────────────────────────────────────────

export interface PayRow {
  readonly person: PayPerson;
  /** Null for a reader who sees kasbon only, or before an owner set it. */
  readonly terms: PayTerms | null;
  /** The month's own salary; null where `terms` is, but for someone who left (`monthPays`). */
  readonly salary: number | null;
  readonly percent: number | null;
  /** Null for a reader who sees kasbon only. */
  readonly commissionOwed: number | null;
  readonly commissionPending: number;
  /** Null for a reader who does not keep kasbon. */
  readonly kasbon: { readonly balance: number; readonly installment: number } | null;
  /** The month this row is for: the board's, but for whoever has no pay in it (`payMonthDue`). */
  readonly month: string;
  readonly paidThisMonth: boolean;
  /** What that month's payout paid, once it is paid (readers of pay only). */
  readonly paid: PayoutFigures | null;
  /** The month's BPJS (nothing while it is off, or for a reader of kasbon only). */
  readonly bpjs: BpjsFigures;
  /** The month's PPh 21 context (`NO_TAX_CONTEXT` while it is off, or for a reader of kasbon only). */
  readonly tax: TaxContext;
  /** The THR and bonus the month's payout takes with it. */
  readonly extras: PayoutExtras;
  /** Whether an owner set whose holiday their THR goes with. */
  readonly thrSet: boolean;
  readonly thrDue: ThrDue | null;
  /** Kasbon asked of an owner for this person and still waiting, in total. */
  readonly asked: number;
  /** The reader's own kasbon request for them was turned down in the last week (`refusedKasbon`). */
  readonly refused: boolean;
  /** No longer active: listed only while something is owed or they left recently ("Tidak aktif"). */
  readonly former: boolean;
}

export interface PayBoard {
  readonly month: string;
  readonly storeCommission: number | null;
  readonly salesCommission: number | null;
  readonly installCommission: number | null;
  /** The business's BPJS now (its rates for the main owner's form); null for kasbon readers. */
  readonly bpjs: BpjsSettingRow | null;
  /** Whether the business holds PPh 21 back now. */
  readonly taxOn: boolean;
  readonly rows: readonly PayRow[];
}

/** A row's own month when it is not `month`, the board's, for its line to name; null when it is. */
export function otherMonth(month: string, row: PayRow): string | null {
  return row.month === month || row.salary === null ? null : row.month;
}

/**
 * The people paid here, without the reader themself (their own pay is in "Gaji saya") and without
 * the owners, who are not paid through Gaji.
 */
async function payeesOf(rt: PayRuntime): Promise<readonly PayPerson[]> {
  return (await rt.staff()).filter(
    (person) =>
      person.id !== rt.userId && !rt.colleagueHasPermission(person.id, PAY_PERMISSION.manage),
  );
}

/** A kasbon asked of an owner and still waiting: for whom, how much, and who asked. */
export interface WaitingKasbon {
  readonly id: string;
  readonly userId: string;
  readonly amount: number;
  readonly requestedBy: string;
  /** The reader asked it, so may take it back. */
  readonly mine: boolean;
}

/** Kasbon requests still waiting that this reader asked or may answer, for the people shown. */
export async function readWaitingKasbon(rt: PayRuntime): Promise<readonly WaitingKasbon[]> {
  if (!rt.hasPermission(APPROVAL_PERMISSION.use)) return [];
  const { rows } = await rt.approvals.query('approvalRequests', {});
  return rows
    .filter((row) => row.kind === PAY_APPROVAL_KIND.advance && row.status === 'waiting')
    .map((row) => ({
      id: row.id,
      userId: row.targetId,
      amount: row.amount,
      requestedBy: row.requestedBy,
      mine: row.mine,
    }));
}

/** How long a kasbon request turned down still shows to whoever asked it. */
const REFUSED_SHOWN_MS = 7 * 86_400_000;

/**
 * The reader's own kasbon requests an owner turned down in the last week, by the person each was
 * for: only while it is the last one they asked for that person.
 */
export async function refusedKasbon(
  rt: PayRuntime,
  at: number,
): Promise<ReadonlyMap<string, ApprovalRow>> {
  if (!rt.hasPermission(APPROVAL_PERMISSION.use)) return new Map();
  const last = new Map<string, ApprovalRow>();
  // Newest first, so the first seen for a person is their last.
  for (const row of (await rt.approvals.query('approvalRequests', { mine: true })).rows) {
    if (row.kind !== PAY_APPROVAL_KIND.advance || last.has(row.targetId)) continue;
    last.set(row.targetId, row);
  }
  return new Map(
    [...last].filter(
      ([, row]) =>
        row.status === 'rejected' &&
        row.decidedAt !== null &&
        row.decidedAt > at - REFUSED_SHOWN_MS,
    ),
  );
}

function askedFor(waiting: readonly WaitingKasbon[], userId: string): number {
  return waiting.filter((row) => row.userId === userId).reduce((sum, row) => sum + row.amount, 0);
}

/** When each of `people` did not work at the store, by id, as the pay queries take it. */
function awayOf(people: readonly PayPerson[]): Record<string, StaffAway[]> {
  return Object.fromEntries(
    people.flatMap((person) =>
      person.away === undefined ? [] : [[person.id, [...person.away]] as const],
    ),
  );
}

/** How each of `people` who no longer works here left, by id, as the pay queries take it. */
export function departedOf(people: readonly PayPerson[], at: number): Record<string, Departed> {
  return Object.fromEntries(
    people.flatMap((person) => {
      const departed = departedBy(person, at);
      return departed === null ? [] : [[person.id, departed] as const];
    }),
  );
}

/** The month Gaji is open on and each person's own, the same on the list and on a person's page. */
async function readPayMonth(
  rt: PayRuntime,
  people: readonly PayPerson[],
  former: readonly PayPerson[],
  at: number,
): Promise<PayMonthDue> {
  const ids = (some: readonly PayPerson[]) => some.map((person) => person.id);
  const away = awayOf([...people, ...former]);
  return (await rt.query('payMonthDue', { userIds: ids(people), former: ids(former), away, at }))
    .rows[0]!;
}

/** What this person may do with pay here. A store being visited gives its own kasbon. */
export function abilitiesHere(rt: PayRuntime): PayAbilities {
  const can = payAbilities((id) => rt.hasPermission(id));
  return rt.visiting === true ? { ...can, givesKasbon: false } : can;
}

/**
 * Gaji's people: those paid here now, then those who left while they are still owed or owe (their
 * last salary and commission, kasbon), or left recently, each marked no longer active.
 */
export async function readPayBoard(rt: PayRuntime, at: number): Promise<PayBoard> {
  const people = await payeesOf(rt);
  const former = (await rt.formerStaff()).filter((person) => person.id !== rt.userId);
  const can = abilitiesHere(rt);
  const userIds = [...people, ...former].map((person) => person.id);
  const waiting = await readWaitingKasbon(rt);
  const refused = await refusedKasbon(rt, at);
  const leftIds = new Set(former.map((person) => person.id));
  const elsewhere = (person: PayPerson) => departedBy(person, at)?.elsewhere === true;
  if (can.view) {
    const due = await readPayMonth(rt, people, former, at);
    const board = (
      await rt.query('payPeople', {
        userIds,
        at,
        months: monthsById(due),
        away: awayOf([...people, ...former]),
        departed: departedOf(former, at),
      })
    ).rows[0]!;
    const byId = new Map(board.people.map((row) => [row.userId, row]));
    const listed = former.filter((person) => {
      const row = byId.get(person.id);
      return (
        row !== undefined &&
        formerStillListed(
          row.lastPayRecord,
          {
            kasbon: row.kasbon?.balance ?? 0,
            commission: row.commissionOwed,
            bonus: row.extras.bonus,
            salary: row.salaryOwed,
          },
          at,
        )
      );
    });
    return {
      month: due.month,
      storeCommission: board.storeCommission,
      salesCommission: board.salesCommission,
      installCommission: board.installCommission,
      bpjs: (await rt.query('bpjsSetting', { at })).rows[0]!,
      taxOn: board.taxOn,
      rows: [...people, ...listed].map((person) => {
        const row = byId.get(person.id);
        return {
          person,
          terms: row?.terms ?? null,
          salary: row?.salary ?? null,
          percent: row?.percent ?? null,
          commissionOwed: row?.commissionOwed ?? 0,
          commissionPending: row?.commissionPending ?? 0,
          kasbon: row?.kasbon ?? null,
          month: row?.month ?? due.month,
          paidThisMonth: row?.paidThisMonth ?? false,
          paid: row?.paid ?? null,
          bpjs: row?.bpjs ?? NO_BPJS,
          // Someone who left is paid their last month: PPh 21 settles their year with it, unless
          // another store pays them now.
          tax:
            row === undefined
              ? NO_TAX_CONTEXT
              : {
                  ...row.tax,
                  method: taxMethodOf(row.month, leftIds.has(person.id) && !elsewhere(person)),
                },
          extras: row?.extras ?? NO_EXTRAS,
          thrSet: row?.thrSet ?? false,
          thrDue: row?.thrDue ?? null,
          asked: askedFor(waiting, person.id),
          refused: refused.has(person.id),
          former: leftIds.has(person.id),
        };
      }),
    };
  }
  const balances = (await rt.query('kasbonBalances', { userIds })).rows;
  const byId = new Map(balances.map((row) => [row.userId, row]));
  // Kasbon alone: someone who left is listed while they still owe it.
  const listed = former.filter((person) => (byId.get(person.id)?.balance ?? 0) > 0);
  return {
    month: monthOf(at),
    storeCommission: null,
    salesCommission: null,
    installCommission: null,
    bpjs: null,
    taxOn: false,
    rows: [...people, ...listed].map((person) => ({
      person,
      terms: null,
      salary: null,
      percent: null,
      commissionOwed: null,
      commissionPending: 0,
      kasbon: byId.get(person.id) ?? { balance: 0, installment: 0 },
      month: monthOf(at),
      paidThisMonth: false,
      paid: null,
      bpjs: NO_BPJS,
      tax: NO_TAX_CONTEXT,
      extras: NO_EXTRAS,
      thrSet: false,
      thrDue: null,
      asked: askedFor(waiting, person.id),
      refused: refused.has(person.id),
      former: leftIds.has(person.id),
    })),
  };
}

export function usePayBoard(now: () => number) {
  const runtime = usePayRuntime();
  const board = usePayQuery((rt) => readPayBoard(rt, now()), 'payBoard');
  return { board, can: abilitiesHere(runtime) };
}

/** One person's pay as this reader may see it: the statement, or their kasbon alone. */
export type PersonPay =
  | { readonly kind: 'statement'; readonly statement: PayStatement }
  | { readonly kind: 'kasbon'; readonly kasbon: KasbonStatement };

export function usePersonPay(userId: string, now: () => number) {
  const runtime = usePayRuntime();
  const can = abilitiesHere(runtime);
  const pay = usePayQuery(async (rt): Promise<PersonPay> => {
    if (can.view) {
      const at = now();
      const [people, former] = [await payeesOf(rt), await rt.formerStaff()];
      const month = monthsById(await readPayMonth(rt, people, former, at))[userId];
      const away = [...people, ...former].find((person) => person.id === userId)?.away;
      const departed = departedOf(former, at)[userId];
      return {
        kind: 'statement',
        statement: (
          await rt.query('payPerson', {
            userId,
            at,
            ...(month ? { month } : {}),
            ...(away ? { away: [...away] } : {}),
            ...(departed ? { departed } : {}),
          })
        ).rows[0]!,
      };
    }
    return { kind: 'kasbon', kasbon: (await rt.query('kasbon', { userId })).rows[0]! };
  }, `payPerson:${userId}`);
  const waiting = usePayQuery(
    async (rt) => (await readWaitingKasbon(rt)).filter((row) => row.userId === userId),
    `payWaiting:${userId}`,
  );
  // Someone who left is no colleague any more, so their name comes from the people who left.
  const left = usePayQuery(
    async (rt) => (await rt.formerStaff()).find((person) => person.id === userId) ?? null,
    `payLeft:${userId}`,
  );
  const refused = usePayQuery(
    async (rt) => (await refusedKasbon(rt, now())).get(userId) ?? null,
    `payRefused:${userId}`,
  );
  const leftPerson = left.status === 'ready' ? left.data : null;
  const shown = waiting.status === 'ready' ? waiting.data : [];
  // A kasbon this reader asked and no longer needs is taken back from the same page.
  const withdraw = useWithdrawRequest(runtime.approvals, PAY_APPROVAL_KIND.advance);
  const own = shown.find((row) => row.mine);
  return {
    pay,
    can,
    name: runtime.nameOf(userId) ?? leftPerson?.name ?? null,
    /** No longer active at this store ("Nonaktif"): only what is owed is settled. */
    former: leftPerson !== null,
    /** Salary and commission are set for active staff only; the server refuses them otherwise. */
    setsTerms: can.manage && left.status === 'ready' && leftPerson === null,
    /** Their holiday and first day of work too, while someone who left may still be owed a THR. */
    setsThr:
      can.manage &&
      left.status === 'ready' &&
      (leftPerson === null || thrStillOwed(departedBy(leftPerson, now()), storeDayOf(now()))),
    waiting: shown,
    /** The reader's own request for them that an owner turned down in the last week. */
    refused: refused.status === 'ready' ? refused.data : null,
    /**
     * "Beri kasbon" is offered, except while one for this person waits on the owner, and never to
     * someone who left (they hold no `pay.own` any more): their kasbon is only settled. Nor to an
     * owner, whom Gaji does not pay.
     */
    offersKasbon:
      can.givesKasbon &&
      pay.status === 'ready' &&
      shown.length === 0 &&
      runtime.colleagueHasPermission(userId, PAY_PERMISSION.own) &&
      !runtime.colleagueHasPermission(userId, PAY_PERMISSION.manage),
    withdraw,
    /** Asks to take back the reader's own waiting kasbon; undefined when there is none. */
    askWithdraw:
      own === undefined || withdraw.runner.busy
        ? undefined
        : () => withdraw.ask({ id: own.id, status: 'waiting', amount: own.amount }),
  };
}

/** Someone's name on pay's pages: a colleague's, or one of the people who left; '' while unknown. */
export function usePersonName(): (userId: string) => string {
  const runtime = usePayRuntime();
  const left = usePayQuery((rt) => rt.formerStaff(), 'payFormerNames');
  const former = left.status === 'ready' ? left.data : [];
  return (userId) =>
    runtime.nameOf(userId) ?? former.find((person) => person.id === userId)?.name ?? '';
}

/** Why "Gaji saya" could not be read: no connection, or anything else. */
export type OwnPayFailure = 'offline' | 'failed';

/**
 * "Gaji saya": the signed-in person's own pay, read from the server each time it opens (no device
 * keeps it), with a retry when the connection or the server let it down.
 */
export function useOwnPay(now: () => number): {
  readonly pay:
    QueryState<PayStatement> | { readonly status: 'failed'; readonly why: OwnPayFailure };
  readonly retry: () => void;
} {
  const runtime = usePayRuntime();
  const [attempt, setAttempt] = useState(0);
  const [pay, setPay] = useState<
    QueryState<PayStatement> | { readonly status: 'failed'; readonly why: OwnPayFailure }
  >({ status: 'loading' });
  useEffect(() => {
    let live = true;
    setPay({ status: 'loading' });
    const own = runtime.own;
    if (own === undefined) {
      setPay({ status: 'failed', why: 'offline' });
      return undefined;
    }
    own(now()).then(
      (result) => {
        if (!live) return;
        setPay(
          result.ok
            ? { status: 'ready', data: result.statement }
            : { status: 'failed', why: result.reason },
        );
      },
      () => {
        if (live) setPay({ status: 'failed', why: 'failed' });
      },
    );
    return () => {
      live = false;
    };
    // `now` is the screen's clock: read once per opening, not a reason to read again.
  }, [runtime, attempt]);
  return { pay, retry: () => setAttempt((n) => n + 1) };
}

/** The person's kasbon from whichever read the reader has. */
export function kasbonOf(pay: PersonPay): KasbonStatement | null {
  return pay.kind === 'kasbon' ? pay.kasbon : (pay.statement.kasbon ?? null);
}

/** Someone's salary as set now; null while none is. For whoever reads pay. */
export async function salaryNow(
  pay: Pick<PayRuntime, 'query'>,
  userId: string,
): Promise<number | null> {
  const { rows } = await pay.query('payPeople', { userIds: [userId], at: Date.now() });
  return rows[0]?.people[0]?.terms?.salary ?? null;
}

type KasbonParts = Pick<KasbonStatement, 'advances' | 'repayments' | 'cut'>;

/** Someone's kasbon as it would stand with one more handed out now, or with another monthly cut. */
export function kasbonWith(
  before: KasbonParts | null,
  change: { readonly amount: number; readonly installment: number } | { readonly cut: number },
): KasbonPlan {
  // The statement lists the newest first; repayments pay the oldest.
  const standing = (before?.advances ?? []).filter((row) => row.voidedAt === null).reverse();
  return kasbonPlan(
    'cut' in change
      ? withCut(standing, { installment: change.cut, at: Infinity })
      : [...withCut(standing, before?.cut ?? null), change],
    (before?.repayments ?? [])
      .filter((row) => row.voidedAt === null)
      .reduce((sum, row) => sum + row.amount, 0),
  );
}

// ── kasbon out ─────────────────────────────────────────────────────────────────────────────────

export type MissingKey = PayKey;

/**
 * Giving a kasbon: who, how much, how much comes off each month, from where, and why. From someone
 * with limits (a Manajer), the same form asks an owner instead.
 */
export function useKasbonForm(
  initialUserId: string | null,
  onDone: (
    outcome: 'given' | 'asked',
    given: { readonly userId: string; readonly amount: number },
  ) => void,
) {
  const runtime = usePayRuntime();
  const runner = useActionRunner();
  const accounts = usePayAccounts('out');
  const people = usePayQuery(payeesOf, 'payees');
  const [userId, setUserId] = useState<string | null>(initialUserId);
  const [digits, setDigits] = useState('');
  const [installmentDigits, setInstallmentDigits] = useState('');
  const [account, setAccount] = useState<string>(CASH_ACCOUNT);
  const [reason, setReason] = useState('');
  const amount = payAmount(digits);
  const holds = useDrawerHolds(account);
  const installment = payAmount(installmentDigits);
  const asks = runtime.limitOf(PAY_PERMISSION.advances) !== null;
  // What the person already owes, so the giver sees it before adding to it.
  const current = usePayQuery(
    async (rt) => (userId === null ? null : (await rt.query('kasbon', { userId })).rows[0]!),
    `payKasbonNow:${userId ?? ''}`,
  );
  const before = current.status === 'ready' ? current.data : null;
  // Their salary, for whoever reads pay: the cut can take all of it.
  const paid = usePayQuery(
    async (rt) =>
      userId === null || !rt.hasPermission(PAY_PERMISSION.read) ? null : salaryNow(rt, userId),
    `payKasbonSalary:${userId ?? ''}`,
  );
  // One ask waits per person at a time: while one does, the form says so instead of asking again.
  const waiting = usePayQuery(
    async (rt) =>
      userId === null || !rt.hasPermission(APPROVAL_PERMISSION.use)
        ? null
        : ((await rt.approvals.query('approvalRequests', { targetId: userId })).rows.find(
            (row) => row.kind === PAY_APPROVAL_KIND.advance && row.status === 'waiting',
          )?.amount ?? null),
    `payKasbonAsked:${userId ?? ''}`,
  );
  const asked = waiting.status === 'ready' ? waiting.data : null;
  /** With what they already owe: the total, the monthly cut and the months; null until typed. */
  const plan =
    amount !== null && amount > 0 && installment !== null && installment > 0
      ? kasbonWith(before, { amount, installment })
      : null;
  const missing: MissingKey | null =
    userId === null
      ? 'pay.kasbon.missingPerson'
      : amount === null || amount === 0
        ? 'pay.kasbon.missingAmount'
        : installment === null || installment === 0
          ? 'pay.kasbon.missingInstallment'
          : installment > amount
            ? 'pay.kasbon.installmentTooHigh'
            : reason.trim() === ''
              ? 'pay.kasbon.missingReason'
              : holds !== null && amount > holds
                ? otherSource(accounts, 'pay.kasbon.aboveDrawer', 'pay.kasbon.aboveDrawerOther')
                : asks && asked !== null
                  ? 'pay.kasbon.alreadyAsked'
                  : null;
  const submit = (): void => {
    if (missing !== null || userId === null || amount === null || installment === null) return;
    const input = { userId, amount, installment, account, reason: reason.trim() };
    void runner
      .run(async () => {
        if (asks) {
          await runtime.approvals.run('requestApproval', {
            kind: PAY_APPROVAL_KIND.advance,
            input,
            reason: reason.trim(),
          });
          return 'asked' as const;
        }
        await runtime.run('giveAdvance', input);
        return 'given' as const;
      })
      .then((outcome) => {
        if (outcome !== undefined) onDone(outcome, { userId, amount });
      });
  };
  return {
    runner,
    accounts,
    people: people.status === 'ready' ? people.data : [],
    userId,
    setUserId,
    digits,
    setDigits,
    installmentDigits,
    setInstallmentDigits,
    account,
    setAccount,
    reason,
    setReason,
    amount,
    installment,
    /** An owner has to approve it first. */
    asks,
    current: before?.balance ?? null,
    salary: paid.status === 'ready' ? paid.data : null,
    plan,
    missing,
    dirty: digits !== '' || installmentDigits !== '' || reason.trim() !== '',
    submit,
  };
}

// ── kasbon back ────────────────────────────────────────────────────────────────────────────────

/** Kasbon paid back into Kas before payday: at most what is still owed. */
export function useRepayForm(userId: string, balance: number, onDone: (amount: number) => void) {
  const runtime = usePayRuntime();
  const runner = useActionRunner();
  const accounts = usePayAccounts('in');
  const [digits, setDigits] = useState('');
  const [account, setAccount] = useState<string>(CASH_ACCOUNT);
  const [note, setNote] = useState('');
  const amount = payAmount(digits);
  const missing: MissingKey | null =
    amount === null || amount === 0
      ? 'pay.repay.missingAmount'
      : amount > balance
        ? 'pay.repay.aboveBalance'
        : null;
  const submit = (): void => {
    if (missing !== null || amount === null) return;
    void runner
      .run(() =>
        runtime.run('repayAdvance', {
          userId,
          amount,
          account,
          note: note.trim() === '' ? null : note.trim(),
        }),
      )
      .then((result) => {
        if (result !== undefined) onDone(amount);
      });
  };
  return {
    runner,
    accounts,
    digits,
    setDigits,
    account,
    setAccount,
    note,
    setNote,
    amount,
    missing,
    dirty: digits !== '' || note.trim() !== '',
    submit,
  };
}

/** The statement with its month moved to another one still unpaid: what paying that one is made of. */
export function statementFor(statement: PayStatement, unpaid: UnpaidMonth): PayStatement {
  const { month, pays, days, bpjs, tax, extras } = statement;
  const others = statement.unpaid.filter((one) => one.month !== unpaid.month);
  return {
    ...statement,
    ...unpaid,
    paidThisMonth: false,
    unpaid: statement.paidThisMonth
      ? others
      : [...others, { month, pays, days, bpjs, tax, extras }],
  };
}

/**
 * The first unpaid month that paying this one closes: with PPh 21 on, December settles the year, so
 * a month of it still open can no longer be paid (`unpaidMonths`).
 */
function closedBy(statement: PayStatement): UnpaidMonth | null {
  if (!statement.taxOn || !settlesYear(statement.month)) return null;
  const year = statement.month.slice(0, 4);
  return (
    statement.unpaid
      .filter(({ month }) => month.startsWith(year) && month < statement.month)
      .sort((a, b) => a.month.localeCompare(b.month))[0] ?? null
  );
}

// ── the monthly payout ─────────────────────────────────────────────────────────────────────────

/**
 * Part of a month's salary: how many of their working days are paid, and the amount that comes to,
 * which can be typed over. Closed, the whole salary is paid.
 */
function usePartOfMonth(whole: number, days: WorkDays) {
  const [open, setOpen] = useState(days.left);
  const [paid, setPaid] = useState(days.worked);
  const [digits, setDigits] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const share = dayShare(whole, paid, days.working);
  const typed = digits === null ? share : digits === '' ? null : (payAmount(digits) ?? Infinity);
  const usable = typed !== null && typed <= whole;
  const missing: MissingKey | null =
    !open || usable ? null : typed === null ? 'pay.payout.missingPart' : 'pay.payout.partTooHigh';
  const touch = (): void => setTouched(true);
  return {
    open,
    touched,
    setOpen: (next: boolean): void => {
      touch();
      setOpen(next);
      setDigits(null);
    },
    paid,
    working: days.working,
    setPaid: (next: number): void => {
      touch();
      setPaid(next);
      setDigits(null);
    },
    digits: digits ?? String(share),
    setDigits: (next: string | null): void => {
      touch();
      setDigits(next);
    },
    missing,
    /** Null while the whole salary is paid. */
    salary: open ? (usable ? typed : 0) : null,
    /** What the days say of a lower salary; null once the amount was typed. */
    reason:
      open && digits === null && paid < days.working
        ? tpay('pay.payout.partReason', { paid, working: days.working })
        : null,
  };
}

/**
 * Paying the month: its salary, all the commission owed, less the kasbon installment. A salary
 * changed after the month ended leaves both to choose from, the month's own first. The installment
 * can be changed, with a note saying why; the payout is never below nothing. Part of the month can
 * be paid (`usePartOfMonth`), which someone who left within it starts on.
 */
export function usePayMonthForm(
  statement: PayStatement,
  at: number,
  onDone: (paid: number) => void,
) {
  const runtime = usePayRuntime();
  const runner = useActionRunner();
  const accounts = usePayAccounts('out');
  const [whole, setWhole] = useState(statement.pays[0]?.salary ?? 0);
  const part = usePartOfMonth(whole, statement.days);
  const salary = part.salary ?? whole;
  const kasbon = statement.kasbon ?? { balance: 0, installment: 0 };
  const left = usePayQuery(
    async (rt) => (await rt.formerStaff()).find((person) => person.id === statement.userId) ?? null,
    `payLeft:${statement.userId}`,
  );
  const gone = left.status === 'ready' ? left.data : null;
  const leaving = gone !== null;
  // As the server judges it: only a month they left in, or one after it, goes without BPJS.
  const leftBefore =
    gone !== null && (gone.away === undefined || leftBy(gone.away, statement.month));
  const bpjs =
    leftBefore && salary === 0
      ? NO_BPJS
      : ((statement.pays.find((one) => one.salary === salary) ?? statement.pays[0])?.bpjs ??
        NO_BPJS);
  // Someone who left is paid their last month: PPh 21 settles their year with it, unless another
  // store pays them now.
  const last = gone !== null && departedBy(gone, at)?.elsewhere !== true;
  const tax = {
    ...statement.tax,
    method: last ? taxMethodOf(statement.month, last) : statement.tax.method,
  };
  const usual = payoutFigures({
    salary,
    owed: statement.commission.owed,
    deduction: kasbon.installment,
    kasbon: kasbon.balance,
    bpjs,
    tax,
    extras: statement.extras,
  });
  const [deductionDigits, setDeductionDigits] = useState<string | null>(null);
  const [account, setAccount] = useState<string>(CASH_ACCOUNT);
  const [typedNote, setNote] = useState<string | null>(null);
  // An amount past what can be typed is too much, never nothing.
  const typed =
    deductionDigits === null
      ? usual.deduction
      : deductionDigits === ''
        ? 0
        : (payAmount(deductionDigits) ?? Infinity);
  const figures: PayoutFigures = payoutFigures({
    salary,
    owed: statement.commission.owed,
    deduction: typed,
    kasbon: kasbon.balance,
    bpjs,
    tax,
    extras: statement.extras,
  });
  const changed = figures.deduction !== usual.deduction;
  // The days say why the salary is less, but not why the installment or the amount was changed.
  const note = typedNote ?? (changed ? '' : (part.reason ?? ''));
  // A reason typed for the installment stands beside the days paid, never in their place.
  const saved = [changed ? part.reason : null, note.trim()]
    .filter((one) => one !== null && one !== '')
    .join('. ')
    .slice(0, MAX_PAY_NOTE);
  const noteLabel: MissingKey | null = changed
    ? 'pay.payout.note'
    : salary < whole
      ? 'pay.payout.partNote'
      : null;
  const holds = useDrawerHolds(account);
  const missing: MissingKey | null =
    statement.pays.length === 0
      ? 'pay.payout.missingTerms'
      : statement.paidThisMonth
        ? 'pay.payout.paid'
        : typed > figures.deduction
          ? 'pay.payout.deductionTooHigh'
          : part.missing !== null
            ? part.missing
            : (changed || salary < whole) && note.trim() === ''
              ? changed
                ? 'pay.payout.missingNote'
                : 'pay.payout.missingPartNote'
              : holds !== null && figures.paid > holds
                ? otherSource(accounts, 'pay.payout.aboveDrawer', 'pay.payout.aboveDrawerOther')
                : null;
  const submit = (): void => {
    // Whether they left decides how PPh 21 is counted, so nothing is paid before that is read.
    if (missing !== null || left.status !== 'ready') return;
    void runner
      .run(() =>
        runtime.run('payMonth', {
          userId: statement.userId,
          month: statement.month,
          salary,
          deduction: figures.deduction,
          account,
          note: saved === '' ? null : saved,
          at,
          leaving,
          leftBefore,
          taxMethod: tax.method,
        }),
      )
      .then((result) => {
        if (result !== undefined) onDone(figures.paid);
      });
  };
  return {
    runner,
    accounts,
    figures,
    /** The month's salary before any part of it is taken. */
    whole,
    /** The salaries to choose from when it changed after the month ended; empty when it did not. */
    salaries: statement.pays.length > 1 ? statement.pays.map((one) => one.salary) : [],
    setWhole: (next: number): void => {
      setWhole(next);
      part.setDigits(null);
    },
    /** Paying part of the month; null where there is no salary to pay part of. */
    part: whole > 0 && statement.days.working > 0 ? part : null,
    /** An unpaid month of the year this payout settles, which nobody can pay after it. */
    closes: closedBy(statement),
    usual,
    kasbon,
    deductionDigits: deductionDigits ?? String(usual.deduction),
    setDeductionDigits,
    account,
    setAccount,
    note,
    setNote,
    /** What the note is asked for; null while nothing needs one. */
    noteLabel,
    missing,
    dirty:
      changed ||
      part.touched ||
      (typedNote ?? '').trim() !== '' ||
      whole !== (statement.pays[0]?.salary ?? 0),
    submit,
  };
}

// ── a person's terms and the store's rate ──────────────────────────────────────────────────────

/** What a percent field keeps of the text typed: a comma stays, so "7,5" is never read as 75. */
export function percentTyped(text: string): string {
  return text.replace(/[^\d,.]/g, '').slice(0, 5);
}

/** Typed text as a percent the rules take, up to 100 with one decimal; null for anything else. */
export function percentOf(text: string): number | null {
  if (!/^\d+([,.]\d)?$/.test(text)) return null;
  const value = Number(text.replace(',', '.'));
  return value > 0 && value <= MAX_COMMISSION_PERCENT ? value : null;
}

/** A rate as its field shows it, "7,5". */
const percentText = (percent: number | null): string =>
  percent === null ? '' : String(percent).replace('.', ',');

/** Said at the field itself: more after the comma than a rate holds; undefined for anything else. */
export function percentFault(text: string): string | undefined {
  return percentMissing(text) === 'pay.terms.percentDecimals'
    ? tpay('pay.terms.percentDecimals')
    : undefined;
}

/** Why a typed percent cannot be saved; null when it can. */
export function percentMissing(text: string): MissingKey | null {
  if (percentOf(text) !== null) return null;
  return /\d[,.]\d*/.test(text) ? 'pay.terms.percentDecimals' : 'pay.terms.missingPercent';
}

/**
 * The programmes one person is in, and the wage reported for them when it is not their salary.
 * Part of the terms form while the business has BPJS on.
 */
export function useBpjsTermsFields(current: BpjsTerms | null) {
  const startProgrammes = current?.programmes ?? [];
  const startWage = current?.wage === null || current === null ? '' : String(current.wage);
  const [programmes, setProgrammes] = useState<readonly BpjsProgramme[]>(startProgrammes);
  const [wageDigits, setWageDigits] = useState(startWage);
  const toggle = (programme: BpjsProgramme): void => {
    setProgrammes((was) =>
      was.includes(programme) ? was.filter((one) => one !== programme) : [...was, programme],
    );
  };
  const wage = wageDigits === '' ? null : payAmount(wageDigits);
  const ordered = BPJS_PROGRAMMES.filter((programme) => programmes.includes(programme));
  const changed =
    ordered.join() !== BPJS_PROGRAMMES.filter((p) => startProgrammes.includes(p)).join() ||
    wageDigits !== startWage;
  return {
    programmes: ordered,
    toggle,
    wageDigits,
    setWageDigits,
    value: { programmes: ordered, wage: wage === 0 ? null : wage },
    changed,
  };
}

/**
 * A person's monthly salary, whether their commission follows the store's rate, and while the
 * business has BPJS on, the programmes they are in.
 */
export function useTermsForm(
  userId: string,
  terms: PayTerms | null,
  bpjs: { readonly on: boolean; readonly terms: BpjsTerms | null },
  tax: { readonly on: boolean; readonly ptkp: PtkpStatus | null },
  onDone: () => void,
) {
  const runtime = usePayRuntime();
  const runner = useActionRunner();
  const bpjsFields = useBpjsTermsFields(bpjs.terms);
  // None set counts as TK/0, so that is what shows until an owner picks one.
  const [ptkp, setPtkp] = useState<PtkpStatus>(tax.ptkp ?? DEFAULT_PTKP);
  const ptkpChanged = tax.on && ptkp !== (tax.ptkp ?? DEFAULT_PTKP);
  const [salaryDigits, setSalaryDigits] = useState(terms === null ? '' : String(terms.salary));
  const startOwn = terms?.commissionPercent !== null && terms !== null;
  const startPercent = startOwn ? percentText(terms.commissionPercent) : '';
  const [own, setOwn] = useState(startOwn);
  const [percentDigits, setPercentDigits] = useState(startPercent);
  const salary = payAmount(salaryDigits);
  const percent = percentOf(percentDigits);
  const missing: MissingKey | null =
    salary === null ? 'pay.terms.missingSalary' : own ? percentMissing(percentDigits) : null;
  const submit = (): void => {
    if (missing !== null || salary === null) return;
    void runner
      .run(async () => {
        await runtime.run('setTerms', {
          userId,
          salary,
          commissionPercent: percentWritten(own ? percent : null),
        });
        if (bpjs.on && bpjsFields.changed) {
          await runtime.run('setBpjsTerms', { userId, ...bpjsFields.value });
        }
        if (ptkpChanged) await runtime.run('setTaxTerms', { userId, ptkp });
        return true;
      })
      .then((result) => {
        if (result !== undefined) onDone();
      });
  };
  return {
    runner,
    bpjs: bpjs.on ? bpjsFields : null,
    /** The PTKP status, while PPh 21 is on. */
    tax: tax.on ? { ptkp, setPtkp } : null,
    salaryDigits,
    setSalaryDigits,
    own,
    setOwn,
    percentDigits,
    setPercentDigits,
    missing,
    dirty:
      salaryDigits !== (terms === null ? '' : String(terms.salary)) ||
      own !== startOwn ||
      (own && percentDigits !== startPercent) ||
      (bpjs.on && bpjsFields.changed) ||
      ptkpChanged,
    submit,
  };
}

/**
 * The store's commission rates now: on servisan, on "Beli + pasang sparepart" (off counts it at the
 * servisan rate) and on sales (off unless an owner turns it on).
 */
export interface StoreRates {
  readonly servisan: number | null;
  readonly install: number | null;
  readonly sales: number | null;
}

export function storeRatesOf(
  board: Pick<PayBoard, 'storeCommission' | 'installCommission' | 'salesCommission'>,
): StoreRates {
  return {
    servisan: board.storeCommission,
    install: board.installCommission,
    sales: board.salesCommission,
  };
}

/** One rate: off, or a percent. */
function useRate(current: number | null) {
  const [on, setOn] = useState(current !== null);
  const [percentDigits, setPercentDigits] = useState(percentText(current));
  const percent = percentOf(percentDigits);
  return {
    on,
    setOn,
    percentDigits,
    setPercentDigits,
    /** What to save: null while it is off, undefined while it is on without a percent. */
    value: on ? (percent ?? undefined) : null,
    missing: on ? percentMissing(percentDigits) : null,
    changed: on !== (current !== null) || (on && percentDigits !== percentText(current)),
  };
}

/**
 * The store's commission: on servisan to the technician, its own percentage of the fee on "Beli +
 * pasang sparepart" (2027-01-01), and on sales to the seller (2026-12-09), each off or a percent.
 * Only a rate that changed is sent.
 */
export function useStoreCommissionForm(current: StoreRates, onDone: () => void) {
  const runtime = usePayRuntime();
  const runner = useActionRunner();
  const servisan = useRate(current.servisan);
  const install = useRate(current.install);
  const sales = useRate(current.sales);
  const missing: MissingKey | null = servisan.missing ?? install.missing ?? sales.missing;
  const submit = (): void => {
    if (missing !== null) return;
    void runner
      .run(async () => {
        if (servisan.changed) {
          await runtime.run('setStoreCommission', {
            commissionPercent: percentWritten(servisan.value ?? null),
          });
        }
        if (install.changed) {
          await runtime.run('setStoreInstallCommission', {
            commissionPercent: percentWritten(install.value ?? null),
          });
        }
        if (sales.changed) {
          await runtime.run('setStoreSalesCommission', {
            commissionPercent: percentWritten(sales.value ?? null),
          });
        }
        return true;
      })
      .then((result) => {
        if (result !== undefined) onDone();
      });
  };
  return {
    runner,
    servisan,
    install,
    sales,
    missing,
    dirty: servisan.changed || install.changed || sales.changed,
    submit,
  };
}

// ── commission by hand ─────────────────────────────────────────────────────────────────────────

/** Commission not paid yet, before and after a correction by hand. */
export interface AdjustResult {
  readonly direction: 'add' | 'deduct';
  readonly amount: number;
  readonly owed: number;
  /** Below zero when more is taken off than is owed: the rest comes off the pay. */
  readonly result: number;
}

/**
 * An owner adds to or takes off someone's commission, with a reason (a warranty redo). Nothing
 * takes a correction back but another one, so saving asks first, with the figure it leaves.
 */
export function useAdjustForm(userId: string, owed: number, onDone: () => void) {
  const runtime = usePayRuntime();
  const runner = useActionRunner();
  const [direction, setDirection] = useState<'add' | 'deduct'>('deduct');
  const [digits, setDigits] = useState('');
  const [reason, setReason] = useState('');
  const amount = payAmount(digits);
  const missing: MissingKey | null =
    amount === null || amount === 0
      ? 'pay.adjust.missingAmount'
      : reason.trim() === ''
        ? 'pay.adjust.missingReason'
        : null;
  const change = direction === 'add' ? (amount ?? 0) : -(amount ?? 0);
  const [asking, setAsking] = useState(false);
  const save = (): void => {
    if (missing !== null || amount === null) return;
    setAsking(false);
    void runner
      .run(() =>
        runtime.run('adjustCommission', {
          userId,
          amount: change,
          reason: reason.trim(),
        }),
      )
      .then((result) => {
        if (result !== undefined) onDone();
      });
  };
  return {
    runner,
    direction,
    setDirection,
    digits,
    setDigits,
    reason,
    setReason,
    missing,
    dirty: digits !== '' || reason.trim() !== '',
    /** What saving would leave, while it is asked about. */
    confirming:
      asking && missing === null && amount !== null
        ? ({ direction, amount, owed, result: owed + change } satisfies AdjustResult)
        : null,
    submit: () => setAsking(missing === null),
    confirm: save,
    keep: () => setAsking(false),
  };
}

/** Changing what comes off someone's pay each month for the kasbon they owe now. */
export function useKasbonCutForm(userId: string, kasbon: KasbonStatement, onDone: () => void) {
  const runtime = usePayRuntime();
  const runner = useActionRunner();
  const [digits, setDigits] = useState(String(kasbon.installment));
  const cut = payAmount(digits);
  const missing: MissingKey | null =
    cut === null || cut === 0
      ? 'pay.kasbon.missingInstallment'
      : cut > kasbon.balance
        ? 'pay.kasbon.cutTooHigh'
        : cut === kasbon.installment
          ? 'pay.kasbon.cutSame'
          : null;
  const submit = (): void => {
    if (missing !== null || cut === null) return;
    void runner
      .run(() => runtime.run('setKasbonCut', { userId, installment: cut }))
      .then((result) => {
        if (result !== undefined) onDone();
      });
  };
  return {
    runner,
    digits,
    setDigits,
    /** What they owe with it, and for how many months it comes off; null until typed. */
    plan: cut === null || cut === 0 || cut > kasbon.balance ? null : kasbonWith(kasbon, { cut }),
    missing,
    dirty: cut !== kasbon.installment,
    submit,
  };
}

/** What someone earned this year before PPh 21 was counted, so December settles the whole year. */
export function useTaxOpeningForm(
  userId: string,
  ask: TaxOpeningAsk,
  bpjs: BpjsTerms | null,
  onDone: () => void,
) {
  const runtime = usePayRuntime();
  const runner = useActionRunner();
  const start = {
    months: Math.min(ask.set?.months || ask.months, ask.months),
    gross: String(ask.set?.gross || ask.gross || ''),
    held: String(ask.set?.held || ''),
    pension: String(ask.set?.pension || ''),
  };
  const [months, setMonths] = useState(start.months);
  const [grossDigits, setGross] = useState(start.gross);
  const [heldDigits, setHeld] = useState(start.held);
  const [pensionDigits, setPension] = useState(start.pension);
  const gross = payAmount(grossDigits) ?? 0;
  const held = payAmount(heldDigits) ?? 0;
  const pension = payAmount(pensionDigits) ?? 0;
  const missing: MissingKey | null =
    gross === 0
      ? 'pay.taxOpening.missingGross'
      : held + pension > gross
        ? 'pay.taxOpening.aboveGross'
        : null;
  const submit = (): void => {
    if (missing !== null) return;
    void runner
      .run(() =>
        runtime.run('setTaxOpening', { userId, year: ask.year, months, gross, pension, held }),
      )
      .then((result) => {
        if (result !== undefined) onDone();
      });
  };
  return {
    runner,
    months,
    setMonths,
    grossDigits,
    setGross,
    heldDigits,
    setHeld,
    /** Their own JHT and JP, for someone in either programme. */
    pension:
      start.pension !== '' || bpjs?.programmes.some((one) => one === 'jht' || one === 'jp') === true
        ? { digits: pensionDigits, set: setPension }
        : null,
    missing,
    dirty:
      months !== start.months ||
      grossDigits !== start.gross ||
      heldDigits !== start.held ||
      pensionDigits !== start.pension,
    submit,
  };
}

// ── THR and bonus ─────────────────────────────────────────────────────────────────────────────

/** Whether a THR may be paid now: some are asked for months ahead of their holiday. */
export function thrPayable(due: ThrDue | null, now: number): due is ThrDue {
  return due !== null && thrDayInRange(due.day, storeDayOf(now));
}

/** Whose holiday someone's THR goes with and since when they work here: asked once per person. */
export function useThrTermsForm(userId: string, current: ThrTerms | null, onDone: () => void) {
  const runtime = usePayRuntime();
  const runner = useActionRunner();
  const [holiday, setHoliday] = useState<ThrHoliday | null>(current?.holiday ?? null);
  const [startDay, setStartDay] = useState<string | null>(current?.startDay ?? null);
  const missing: MissingKey | null =
    holiday === null ? 'pay.thr.missingHoliday' : startDay === null ? 'pay.thr.missingStart' : null;
  const submit = (): void => {
    if (holiday === null || startDay === null) return;
    void runner
      .run(() => runtime.run('setThrTerms', { userId, holiday, startDay }))
      .then((result) => {
        if (result !== undefined) onDone();
      });
  };
  return {
    runner,
    holiday,
    setHoliday,
    /** The first day of work as the calendar takes it. */
    startAt: startDay === null ? null : dayStart(startDay),
    setStartAt: (at: number) => setStartDay(storeDayOf(at)),
    missing,
    dirty: holiday !== (current?.holiday ?? null) || startDay !== (current?.startDay ?? null),
    submit,
  };
}

/** What a THR or bonus handed over now comes to, its PPh 21 held back if no later pay counts it. */
export interface HandedOver {
  /** Null when a month's pay counts it. */
  readonly pph21: number | null;
  readonly paid: number;
}

function handedOver(taxNow: TaxContext | null, amount: number | null): HandedOver {
  const pph21 = handedOverTax(taxNow, amount ?? 0);
  return { pph21, paid: (amount ?? 0) - (pph21 ?? 0) };
}

/** A person's THR for one holiday: the rule's amount, or another with a note saying why. */
export function usePayThrForm(statement: PayStatement, due: ThrDue, onDone: () => void) {
  const runtime = usePayRuntime();
  const runner = useActionRunner();
  const accounts = usePayAccounts('out');
  const [digits, setDigits] = useState(String(due.amount));
  const [account, setAccount] = useState<string>(CASH_ACCOUNT);
  const [note, setNote] = useState('');
  const amount = payAmount(digits);
  const changed = amount !== due.amount;
  const handed = handedOver(statement.taxNow, amount);
  const holds = useDrawerHolds(account);
  const missing: MissingKey | null =
    amount === null || amount === 0
      ? 'pay.thr.missingAmount'
      : changed && note.trim() === ''
        ? 'pay.thr.missingNote'
        : holds !== null && handed.paid > holds
          ? otherSource(accounts, 'pay.payout.aboveDrawer', 'pay.payout.aboveDrawerOther')
          : null;
  const submit = (): void => {
    if (missing !== null || amount === null) return;
    void runner
      .run(() =>
        runtime.run('payThr', {
          userId: statement.userId,
          amount,
          account,
          holiday: due.holiday,
          holidayDay: due.day,
          note: note.trim() === '' ? null : note.trim(),
          pph21: handed.pph21,
        }),
      )
      .then((result) => {
        if (result !== undefined) onDone();
      });
  };
  return {
    runner,
    accounts,
    digits,
    setDigits,
    amount,
    handed,
    changed,
    account,
    setAccount,
    note,
    setNote,
    missing,
    dirty: changed || note.trim() !== '',
    submit,
  };
}

/**
 * The month whose pay takes a bonus given "Bersama gaji": the one Gaji pays next, as the first
 * payout made takes every bonus waiting (thr.ts `extrasFor`).
 */
export function nextPayMonth(statement: PayStatement): string {
  if (!statement.paidThisMonth) return statement.month;
  return statement.unpaid[0]?.month ?? addMonths(statement.month, 1);
}

/** A bonus: how much and what for, paid now or with the next month's pay. */
export function useBonusForm(statement: PayStatement, onDone: (when: 'now' | 'pay') => void) {
  const runtime = usePayRuntime();
  const runner = useActionRunner();
  const accounts = usePayAccounts('out');
  const [digits, setDigits] = useState('');
  const [reason, setReason] = useState('');
  const [when, setWhen] = useState<'now' | 'pay'>('now');
  const [account, setAccount] = useState<string>(CASH_ACCOUNT);
  const amount = payAmount(digits);
  // One that waits for a month's pay is taxed with it.
  const handed = handedOver(when === 'now' ? statement.taxNow : null, amount);
  const holds = useDrawerHolds(account);
  const missing: MissingKey | null =
    amount === null || amount === 0
      ? 'pay.bonus.missingAmount'
      : reason.trim() === ''
        ? 'pay.bonus.missingReason'
        : when === 'now' && holds !== null && handed.paid > holds
          ? otherSource(accounts, 'pay.payout.aboveDrawer', 'pay.payout.aboveDrawerOther')
          : null;
  const submit = (): void => {
    if (missing !== null || amount === null) return;
    void runner
      .run(() =>
        runtime.run('giveBonus', {
          userId: statement.userId,
          amount,
          account: when === 'now' ? account : null,
          reason: reason.trim(),
          pph21: handed.pph21,
        }),
      )
      .then((result) => {
        if (result !== undefined) onDone(when);
      });
  };
  return {
    runner,
    accounts,
    digits,
    setDigits,
    amount,
    handed,
    reason,
    setReason,
    when,
    setWhen,
    account,
    setAccount,
    missing,
    dirty: digits !== '' || reason.trim() !== '',
    submit,
  };
}

// ── cancelling a mistake ───────────────────────────────────────────────────────────────────────

/** What is being cancelled or written off. */
export type PayUndo =
  | {
      /** `writtenOff`: a kasbon written off. `adjustment`: commission corrected by hand. */
      readonly kind: 'advance' | 'repayment' | 'writtenOff' | 'adjustment';
      readonly id: string;
      readonly amount: number;
      /** When it was recorded and what was written on it, to tell two of the same amount apart. */
      readonly at: number;
      readonly note: string | null;
    }
  | {
      readonly kind: 'payout';
      readonly id: string;
      readonly repaymentId: string | null;
      readonly amount: number;
      readonly month: string;
    }
  | {
      readonly kind: 'extra';
      readonly id: string;
      readonly amount: number;
      readonly what: ExtraKind;
      /** Paid already, rather than waiting for a month's pay. */
      readonly handed: boolean;
      readonly at: number;
      readonly note: string | null;
    }
  | { readonly kind: 'writeOff'; readonly userId: string; readonly amount: number };

/** Every cancel and the write-off take a reason; the rules say whether it may still be done. */
export function useUndoForm(undo: PayUndo, onDone: () => void) {
  const runtime = usePayRuntime();
  const runner = useActionRunner();
  const [reason, setReason] = useState('');
  const missing: MissingKey | null = reason.trim() === '' ? 'pay.undo.missingReason' : null;
  const submit = (): void => {
    if (missing !== null) return;
    const why = reason.trim();
    void runner
      .run(() => {
        switch (undo.kind) {
          case 'advance':
            return runtime.run('voidAdvance', { id: undo.id, reason: why });
          case 'repayment':
          case 'writtenOff':
            return runtime.run('voidRepayment', { id: undo.id, reason: why });
          case 'adjustment':
            return runtime.run('voidAdjustment', { id: undo.id, reason: why });
          case 'payout':
            return runtime.run('voidPayout', {
              payoutId: undo.id,
              repaymentId: undo.repaymentId,
              paid: undo.amount,
              reason: why,
            });
          case 'extra':
            return runtime.run('voidExtra', {
              extraId: undo.id,
              handed: undo.handed,
              reason: why,
            });
          case 'writeOff':
            return runtime.run('writeOffAdvance', { userId: undo.userId, reason: why });
        }
      })
      .then((result) => {
        if (result !== undefined) onDone();
      });
  };
  return { runner, reason, setReason, missing, dirty: reason.trim() !== '', submit };
}
