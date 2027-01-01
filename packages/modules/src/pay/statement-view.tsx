/**
 * One person's pay as both the phone and the PC show it: the rate in words, who did each thing and
 * when, where money came from or went, the kasbon history newest first, and which line may be
 * cancelled by whom. The screens only draw these.
 */
import {
  formatDay,
  formatDayInText,
  formatDayTime,
  formatDayTimeInText,
  formatMoney,
  formatNumber,
  formatShortDate,
  keepNumbersWhole,
} from '@bolusi/i18n';

import { approvalByLine } from '../approvals/copy.js';
import type { ApprovalRow } from '../approvals/queries.js';
import { accountLabel, drawerSourceLabel } from '../money/kas.js';

import type { KasbonPlan } from './advances.js';
import { payoutFigures, type PayoutFigures } from './commands.js';
import { SALARY_REPAYMENT, WRITTEN_OFF } from './constants.js';
import { payCancelAllowed } from './machine.js';
import { bpjsRateText } from './bpjs.js';
import {
  monthLabel,
  type AdjustResult,
  type HandedOver,
  type PayAbilities,
  type PayBoard,
  type PayRow,
  type PayUndo,
} from './forms.js';
import { DEFAULT_PTKP, terRate, type PtkpStatus, type TaxYear } from './pph21.js';
import { tpay } from './i18n.js';
import {
  type AdvanceRow,
  type ExtraRow,
  type KasbonStatement,
  type PayStatement,
  type PayoutRow,
  type RepaymentRow,
} from './queries.js';
import { usePayQuery, usePayRuntime } from './runtime.js';
import { dayStart } from '../screen-kit/days.js';
import type { ThrDue, ThrHoliday } from './thr.js';
import { usualSalary } from './work-days.js';

/** "Komisi teknisi 10% dari untung", or that it is off; then the store's own for installing, if any. */
export function storeCommissionLines(
  rates: Pick<PayBoard, 'storeCommission' | 'salesCommission' | 'installCommission'>,
): readonly [string, string | null] {
  return [
    ordinaryCommissionLine(rates),
    rates.installCommission === null
      ? null
      : tpay('pay.person.rateInstall', { percent: formatNumber(rates.installCommission) }),
  ];
}

function ordinaryCommissionLine(
  rates: Pick<PayBoard, 'storeCommission' | 'salesCommission'>,
): string {
  if (rates.salesCommission === null) {
    return rates.storeCommission === null
      ? tpay('pay.board.commissionOff')
      : tpay('pay.board.commissionOn', { percent: formatNumber(rates.storeCommission) });
  }
  return rates.storeCommission === null
    ? tpay('pay.board.salesOnly', { percent: formatNumber(rates.salesCommission) })
    : tpay('pay.board.commissionBoth', {
        servisan: formatNumber(rates.storeCommission),
        sales: formatNumber(rates.salesCommission),
      });
}

/**
 * "Perlu disetor: BPJS Rp 466.800, PPh 21 Rp 120.000": what the store pays over for the month, the workers' and the store's BPJS shares and the PPh 21 held back. Null while both are off.
 */
export function monthDuesLine(board: PayBoard): string | null {
  const bpjsOn = board.bpjs?.on === true;
  if (!bpjsOn && !board.taxOn) return null;
  const rows = board.rows.filter((row) => row.month === board.month);
  const parts: string[] = [];
  if (bpjsOn) {
    const bpjs = rows.reduce((sum, row) => sum + row.bpjs.worker + row.bpjs.store, 0);
    parts.push(tpay('pay.board.duesBpjs', { amount: formatMoney(bpjs) }));
  }
  if (board.taxOn) {
    const tax = rows.reduce((sum, row) => sum + Math.max(0, rowFigures(row)?.pph21 ?? 0), 0);
    // Most staff earn too little to be taxed: a line of nothing would only raise a question.
    if (tax > 0) parts.push(tpay('pay.board.duesTax', { amount: formatMoney(tax) }));
  }
  if (parts.length === 0) return null;
  return tpay('pay.board.dues', { parts: parts.join(', ') });
}

/**
 * The servisan list shows only with something in it: an empty one repeats the commission of nothing
 * already in the breakdown.
 */
export function showsServisan(statement: PayStatement): boolean {
  return statement.servisan.length > 0 || statement.adjustments.length > 0;
}

/**
 * "Gaji Rp 2.000.000 · Komisi Rp 150.000": what the month is made of, in one line. Each label stays
 * with its amount; a piece of nothing (no commission, no BPJS, no PPh 21, no kasbon) is left out.
 */
export function payParts(row: PayRow): string[] {
  if (row.commissionOwed === null) return [];
  const figures = rowFigures(row);
  if (figures === null) return [tpay('pay.board.noTerms')];
  return [
    tpay('pay.board.salary', { amount: formatMoney(figures.salary) }),
    figures.commission === 0
      ? null
      : tpay('pay.board.commission', { amount: formatMoney(figures.commission) }),
    figures.bonus === 0 ? null : tpay('pay.board.bonus', { amount: formatMoney(figures.bonus) }),
    figures.bpjs === 0 ? null : tpay('pay.board.bpjs', { amount: formatMoney(-figures.bpjs) }),
    figures.pph21 === 0 ? null : tpay('pay.board.pph21', { amount: formatMoney(-figures.pph21) }),
    figures.deduction === 0
      ? null
      : tpay('pay.board.deduction', { amount: formatMoney(-figures.deduction) }),
  ].filter((part) => part !== null);
}

/** The pay line read aloud: its pieces joined. */
export function payLine(row: PayRow): string | null {
  const parts = payParts(row);
  return parts.length === 0 ? null : parts.join(' · ');
}

/**
 * What the month would pay this person now: the salary set and the commission owed, less the
 * usual kasbon installment, as the payout counts it. Null before an owner set the salary, and for a
 * reader who does not see kasbon until the month is paid: the installment that comes off it is not
 * known to them, and a figure without it would be too high.
 */
export function takeHome(row: PayRow): number | null {
  if (row.paid === null && row.kasbon === null) return null;
  return rowFigures(row)?.paid ?? null;
}

/**
 * The month on the board: what was paid once it is paid, else what paying now would be made of.
 * Null before an owner set the salary, or for a reader who does not see pay.
 */
export function rowFigures(row: PayRow): PayoutFigures | null {
  if (row.paid !== null) return row.paid;
  if (row.salary === null || row.commissionOwed === null) return null;
  return payoutFigures({
    salary: row.salary,
    owed: row.commissionOwed,
    deduction: row.kasbon?.installment ?? 0,
    kasbon: row.kasbon?.balance ?? 0,
    bpjs: row.bpjs,
    tax: row.tax,
    extras: row.extras,
  });
}

/** The shown month's payout that stands, if any. */
export function monthPayout(statement: PayStatement): PayoutRow | null {
  return (
    statement.payouts.find((row) => row.month === statement.month && row.voidedAt === null) ?? null
  );
}

/**
 * The month as it stands: what was paid once it is paid, else what paying now would pay (the
 * salary, commission owed, and the usual installment). Null before an owner set the salary.
 */
export function monthFigures(statement: PayStatement): PayoutFigures | null {
  const paid = monthPayout(statement);
  if (paid !== null) {
    return {
      salary: paid.salary,
      commission: paid.commission,
      bpjs: paid.bpjs,
      bpjsStore: paid.bpjsStore,
      pph21: paid.pph21,
      taxGross: 0,
      taxPension: 0,
      taxMethod: 'ter',
      bonus: paid.bonus,
      deduction: paid.deduction,
      paid: paid.paid,
    };
  }
  const [pay] = statement.pays;
  if (pay === undefined) return null;
  return payoutFigures({
    salary: usualSalary(pay.salary, statement.days),
    owed: statement.commission.owed,
    deduction: statement.kasbon?.installment ?? 0,
    kasbon: statement.kasbon?.balance ?? 0,
    bpjs: statement.bpjs,
    tax: statement.tax,
    extras: statement.extras,
  });
}

/** Why the month's salary is less than the one set: the days paid, or the note it was paid with. */
export function salaryLessText(statement: PayStatement): string | null {
  const paid = monthPayout(statement);
  if (paid !== null) {
    return statement.pays.every(({ salary }) => paid.salary < salary) ? paid.note : null;
  }
  const { left, worked, working } = statement.days;
  return left && (statement.pays[0]?.salary ?? 0) > 0
    ? tpay('pay.payout.partReason', { paid: worked, working })
    : null;
}

/**
 * Why the commission shown is not what the work listed adds up to: work already paid for changed
 * since. Null once the month is paid, or when nothing did.
 */
export function commissionBeforeText(statement: PayStatement): string | null {
  const { before } = statement.commission;
  if (before === 0 || statement.paidThisMonth) return null;
  return tpay('pay.person.commissionBefore', { amount: formatMoney(before) });
}

/** A salary a month may be paid at, in Bayar gaji: the month's own (the first) or today's. */
export function salaryChoices(
  month: string,
  salaries: readonly number[],
): { readonly value: string; readonly label: string }[] {
  return salaries.map((salary, index) => ({
    value: String(salary),
    label:
      index === 0
        ? tpay('pay.payout.salaryThen', { month: monthText(month), amount: formatMoney(salary) })
        : tpay('pay.payout.salaryNow', { amount: formatMoney(salary) }),
  }));
}

/**
 * Whether the month still has a payout to make. Nothing earned, held back or paid back leaves none:
 * someone who left, once their last pay is settled.
 */
export function monthPayable(statement: PayStatement): boolean {
  const figures = monthFigures(statement);
  if (statement.paidThisMonth || figures === null) return false;
  return (
    figures.salary !== 0 ||
    figures.commission !== 0 ||
    figures.bonus !== 0 ||
    figures.pph21 !== 0 ||
    // The store's own share is still to be recorded for someone paid no salary.
    statement.bpjs.store !== 0 ||
    statement.extras.ids.length > 0
  );
}

/**
 * "Juli 2026". The year may move under the month when the line has no room, never split inside
 * itself: joined whole, "Desember 2026" broke as "Desember 2 / 026" at the largest font.
 */
export function monthText(month: string): string {
  return keepNumbersWhole(monthLabel(month, tpay));
}

/** A moment on screen that never splits between its date and time. */
export function whenText(at: number): string {
  return keepNumbersWhole(formatDayTime(at));
}

/** `whenText` inside a sentence: "Dibayar kemarin 14.30". */
export function whenInText(at: number): string {
  return keepNumbersWhole(formatDayTimeInText(at));
}

/** A day on screen: `23/06/2026`. */
export function dayText(at: number): string {
  return formatDay(at);
}

/** A phone's name on screen, its model number kept with the word before it ("Hot\u00A040"). */
export function deviceText(device: string): string {
  return device.replace(/ (?=\S*\d\S*$)/, '\u00A0');
}

/** A phone named as a row's title: kept on one line unless it is too long to fit one. */
export function deviceWhole(device: string): string {
  return device.length <= 28 ? nameWhole(device) : deviceText(device);
}

/** A drawer or account named mid-sentence, never broken across lines ("Laci\u00A0kas"). */
export function nameWhole(name: string): string {
  return name.replace(/ /g, '\u00A0');
}

/** What a servisan's commission counts on: its profit, or the fee of "Beli + pasang sparepart". */
export function earnedOnText(
  row: Pick<PayStatement['servisan'][number], 'installFee' | 'revenue' | 'partCost'>,
): string | null {
  if (row.installFee !== null) {
    return tpay('pay.person.installFee', { amount: formatMoney(row.installFee) });
  }
  return row.partCost === null
    ? null
    : tpay('pay.person.profit', { amount: formatMoney(row.revenue - row.partCost) });
}

/** The commission rate: off, the store's, or this person's own, and the store's for installing. */
export function rateText(statement: PayStatement, own = false, between = '\n'): string {
  const install =
    statement.installPercent === null
      ? null
      : tpay('pay.person.rateInstall', { percent: formatNumber(statement.installPercent) });
  if (statement.percent === null && statement.salesPercent === null && install !== null) {
    return install;
  }
  return [ordinaryRateText(statement, own), install].filter((part) => part !== null).join(between);
}

function ordinaryRateText(statement: PayStatement, own: boolean): string {
  if (statement.salesPercent !== null) {
    return statement.percent === null
      ? tpay('pay.person.rateSales', { percent: formatNumber(statement.salesPercent) })
      : tpay('pay.person.rateBoth', {
          servisan: formatNumber(statement.percent),
          sales: formatNumber(statement.salesPercent),
        });
  }
  if (statement.percent === null) return tpay('pay.person.rateOff');
  // Read by the person themselves, whose rate it is either way.
  return own || statement.terms === null || statement.terms.commissionPercent === null
    ? tpay('pay.person.rateValue', { percent: formatNumber(statement.percent) })
    : tpay('pay.person.rateOwn', { percent: formatNumber(statement.percent) });
}

/** A colleague by name, for history lines. */
export function useStaffName(): (userId: string) => string {
  const runtime = usePayRuntime();
  return (userId) => runtime.nameOf(userId) ?? '–';
}

/** The waiting-kasbon note: the amount, and who asked ("yang Anda minta" for the reader). */
export function useAskedText(): (requestedBy: string, amount: number) => string {
  const runtime = usePayRuntime();
  return (requestedBy, amount) =>
    requestedBy === runtime.userId
      ? tpay('pay.person.askedYou', { amount: formatMoney(amount) })
      : tpay('pay.person.asked', {
          amount: formatMoney(amount),
          name: nameWhole(runtime.nameOf(requestedBy) ?? '–'),
        });
}

/** Where money came from or went: the drawer, or a transfer account by its name. */
export function usePayAccountNames(): (account: string) => string {
  const accounts = usePayQuery(
    async (rt) => (await rt.money.query('paymentAccounts', { includeInactive: true })).rows,
    'payAccountNames',
  );
  const rows = accounts.status === 'ready' ? accounts.data : [];
  return (account: string) =>
    account === 'cash' ? drawerSourceLabel(null, false) : accountLabel(account, rows, []);
}

export function repaymentLabel(row: RepaymentRow, nameOf: (account: string) => string): string {
  if (row.via === SALARY_REPAYMENT) return tpay('pay.person.repaidSalary');
  if (row.via === WRITTEN_OFF) return tpay('pay.person.writtenOff');
  return tpay('pay.person.repaidBy', { method: nameOf(row.via) });
}

/** A line of the kasbon history, with the cancel this reader may make of it. */
export type KasbonLine =
  | { readonly kind: 'advance'; readonly row: AdvanceRow; readonly undo: PayUndo | null }
  | { readonly kind: 'repayment'; readonly row: RepaymentRow; readonly undo: PayUndo | null };

/**
 * Kasbon given and paid back, newest first. A kasbon and money paid back into Kas are cancelled
 * by an owner: cancelling a cash repayment dates back to it, so no count would show the cash gone.
 * An installment off pay goes with its payout.
 */
export function kasbonLines(kasbon: KasbonStatement, can: PayAbilities): KasbonLine[] {
  const lines: KasbonLine[] = [
    ...kasbon.advances.map((row) => ({
      kind: 'advance' as const,
      row,
      undo:
        can.manage && payCancelAllowed('advance', { ...row, balance: kasbon.balance })
          ? {
              kind: 'advance' as const,
              id: row.id,
              amount: row.amount,
              at: row.createdAt,
              note: row.reason,
            }
          : null,
    })),
    ...kasbon.repayments.map((row) => ({
      kind: 'repayment' as const,
      row,
      undo:
        can.manage && payCancelAllowed('repayment', row)
          ? {
              kind: row.via === WRITTEN_OFF ? ('writtenOff' as const) : ('repayment' as const),
              id: row.id,
              amount: row.amount,
              at: row.createdAt,
              note: row.note,
            }
          : null,
    })),
  ];
  return lines.sort((a, b) => b.row.createdAt - a.row.createdAt);
}

/** An owner cancels a payout, and the installment it took off goes with it. */
export function payoutUndo(
  statement: PayStatement,
  row: PayoutRow,
  can: PayAbilities,
): PayUndo | null {
  const newerStanding = statement.payouts.some(
    (other) => other.voidedAt === null && other.createdAt > row.createdAt,
  );
  if (!can.manage || !payCancelAllowed('payout', { ...row, newerStanding })) return null;
  const repaymentId =
    statement.kasbon?.repayments.find((repayment) => repayment.payoutId === row.id)?.id ?? null;
  return { kind: 'payout', id: row.id, repaymentId, amount: row.paid, month: row.month };
}

/** What a payout was made of, a label and amount each; nothing shown for a part that was zero. */
export function payoutParts(
  row: Pick<PayoutRow, 'salary' | 'commission' | 'bonus' | 'bpjs' | 'pph21' | 'deduction'>,
): { readonly key: string; readonly label: string; readonly amount: number }[] {
  return [
    { key: 'salary', label: tpay('pay.payout.salary'), amount: row.salary },
    { key: 'commission', label: tpay('pay.payout.commission'), amount: row.commission },
    { key: 'bonus', label: tpay('pay.payout.bonus'), amount: row.bonus },
    { key: 'bpjs', label: tpay('pay.payout.bpjs'), amount: -row.bpjs },
    {
      key: 'pph21',
      label: tpay(row.pph21 < 0 ? 'pay.payout.pph21Refund' : 'pay.payout.pph21'),
      amount: -row.pph21,
    },
    { key: 'deduction', label: tpay('pay.payout.deduction'), amount: -row.deduction },
  ].filter((part) => part.amount !== 0);
}

/**
 * The corrections a reader may make on a person's pay, for "Lainnya": cancelling a kasbon, a
 * repayment, a commission correction or a payout, and writing off what is left. Newest first, each naming what it undoes.
 */
export function correctionsOf(
  userId: string,
  statement: PayStatement | null,
  kasbon: KasbonStatement | null,
  can: PayAbilities,
): { readonly key: string; readonly label: string; readonly undo: PayUndo }[] {
  const out: { key: string; label: string; undo: PayUndo }[] = [];
  if (statement !== null) {
    // Payouts are taken back newest first, one month at a time, as they were paid (machine.ts).
    for (const row of statement.payouts) {
      const undo = payoutUndo(statement, row, can);
      if (undo !== null) {
        out.push({
          key: `payout.${row.id}`,
          label: tpay('pay.person.cancelPayout', { month: monthLabel(row.month, tpay) }),
          undo,
        });
      }
    }
  }
  for (const row of statement?.given ?? []) {
    if (!can.manage || !payCancelAllowed('extra', { ...row, settled: row.settledIn !== null })) {
      continue;
    }
    const undo: DatedUndo = {
      kind: 'extra',
      id: row.id,
      amount: row.amount,
      what: row.kind,
      handed: row.account !== null && row.amount !== row.pph21,
      at: row.createdAt,
      note: row.note,
    };
    out.push({
      key: `extra.${row.id}`,
      label: undoLabel(undo, formatDayInText(row.createdAt)),
      undo,
    });
  }
  for (const row of statement?.adjustments ?? []) {
    const paid = statement!.payouts.some(
      (payout) => payout.voidedAt === null && payout.createdAt >= row.createdAt,
    );
    if (!can.manage || !payCancelAllowed('adjustment', { voidedAt: row.voidedAt, paid })) continue;
    const undo: DatedUndo = {
      kind: 'adjustment',
      id: row.id,
      amount: row.amount,
      at: row.createdAt,
      note: row.reason,
    };
    out.push({
      key: `adjustment.${row.id}`,
      label: undoLabel(undo, formatDayInText(row.createdAt)),
      undo,
    });
  }
  if (kasbon !== null) {
    for (const line of kasbonLines(kasbon, can)) {
      if (line.undo === null) continue;
      out.push({
        key: `${line.kind}.${line.row.id}`,
        label: undoLabel(line.undo as DatedUndo, formatDayInText(line.row.createdAt)),
        undo: line.undo,
      });
    }
    if (can.manage && kasbon.balance > 0) {
      out.push({
        key: 'writeOff',
        label: tpay('pay.person.writeOff'),
        undo: { kind: 'writeOff', userId, amount: kasbon.balance },
      });
    }
  }
  return out.map((item) =>
    'at' in item.undo && out.filter((other) => other.label === item.label).length > 1
      ? { ...item, label: undoLabel(item.undo, apartText(item.undo)) }
      : item,
  );
}

type DatedUndo = Extract<PayUndo, { readonly at: number }>;

const UNDO_LABEL = {
  advance: 'pay.person.cancelAdvance',
  repayment: 'pay.person.cancelRepayment',
  writtenOff: 'pay.person.cancelWriteOff',
  adjustment: 'pay.person.cancelAdjustment',
  thr: 'pay.person.cancelThr',
  bonus: 'pay.person.cancelBonus',
} as const;

function undoLabel(undo: DatedUndo, date: string): string {
  return tpay(UNDO_LABEL[undo.kind === 'extra' ? undo.what : undo.kind], {
    amount: formatMoney(undo.amount),
    date,
  });
}

const NOTE_IN_LABEL = 40;

/** Two of the same amount on one day are told apart by their time and what was written on them. */
function apartText({ at, note }: DatedUndo): string {
  const time = whenInText(at);
  if (note === null) return time;
  return `${time}, ${note.length <= NOTE_IN_LABEL ? note : `${note.slice(0, NOTE_IN_LABEL).trimEnd()}…`}`;
}

/**
 * More kasbon came back than was handed out: how much, and what puts it right, at the head of the
 * person's pay, where Perlu dicek sends whoever has to give it back. Null when nothing is over.
 */
export function kasbonOverNotice(
  userId: string,
  kasbon: KasbonStatement | null,
  can: PayAbilities,
): {
  readonly message: string;
  readonly label: string | null;
  readonly undo: PayUndo | null;
} | null {
  if (kasbon === null || kasbon.balance >= 0) return null;
  const last = correctionsOf(userId, null, kasbon, can).find(
    ({ undo }) => undo.kind === 'repayment',
  );
  return {
    message: tpay(last === undefined ? 'pay.person.kasbonOverNotice' : 'pay.person.kasbonOverFix', {
      amount: formatMoney(-kasbon.balance),
    }),
    // Which payment, as a salary may just have been paid under it; the question it opens says how much.
    label: last === undefined ? null : tpay('pay.person.kasbonOverUndo'),
    undo: last?.undo ?? null,
  };
}

const UNDO_COPY = {
  advance: ['pay.undo.advanceTitle', 'pay.undo.advanceMessage', 'pay.undo.advanceConfirm'],
  repayment: ['pay.undo.repaymentTitle', 'pay.undo.repaymentMessage', 'pay.undo.repaymentConfirm'],
  writtenOff: [
    'pay.undo.writtenOffTitle',
    'pay.undo.writtenOffMessage',
    'pay.undo.writtenOffConfirm',
  ],
  adjustment: [
    'pay.undo.adjustmentTitle',
    'pay.undo.adjustmentMessage',
    'pay.undo.adjustmentConfirm',
  ],
  payout: ['pay.undo.payoutTitle', 'pay.undo.payoutMessage', 'pay.undo.payoutConfirm'],
  thr: ['pay.undo.thrTitle', 'pay.undo.thrMessage', 'pay.undo.thrConfirm'],
  bonus: ['pay.undo.bonusTitle', 'pay.undo.bonusMessage', 'pay.undo.bonusConfirm'],
  writeOff: ['pay.undo.writeOffTitle', 'pay.undo.writeOffMessage', 'pay.undo.writeOffConfirm'],
} as const;

/** The question, what follows, and the danger button that does it. */
export function undoCopy(undo: PayUndo): {
  readonly title: string;
  readonly message: string;
  readonly confirm: string;
} {
  const [title, message, confirm] = UNDO_COPY[undo.kind === 'extra' ? undo.what : undo.kind];
  return {
    title: tpay(title, { amount: formatMoney(undo.amount) }),
    message: tpay(message),
    confirm: tpay(confirm),
  };
}

/** What a cancel or write-off is about, a label and value each: whose, which month or when, why. */
export function undoFacts(
  undo: PayUndo,
  name: string,
): { readonly key: string; readonly label: string; readonly value: string }[] {
  return [
    { key: 'person', label: tpay('pay.kasbon.person'), value: nameWhole(name) },
    ...(undo.kind === 'payout'
      ? [{ key: 'month', label: tpay('pay.sheet.month'), value: monthText(undo.month) }]
      : []),
    ...('at' in undo
      ? [
          { key: 'at', label: tpay('pay.undo.at'), value: whenText(undo.at) },
          ...(undo.note === null
            ? []
            : [
                {
                  key: 'note',
                  label: tpay(undo.kind === 'advance' ? 'pay.kasbon.reason' : 'pay.undo.note'),
                  value: undo.note,
                },
              ]),
        ]
      : []),
  ];
}

/** The question before commission is corrected by hand: the change, and what it leaves. */
export function adjustCopy(
  { direction, amount, owed, result }: AdjustResult,
  name: string,
): { readonly title: string; readonly message: string } {
  return {
    title: tpay(direction === 'add' ? 'pay.adjust.confirmAdd' : 'pay.adjust.confirmDeduct', {
      name: nameWhole(name),
      amount: formatMoney(amount),
    }),
    message:
      result < 0
        ? owed <= 0
          ? tpay('pay.adjust.confirmNoneOwed', { short: formatMoney(amount) })
          : tpay('pay.adjust.confirmBelow', {
              owed: formatMoney(owed),
              short: formatMoney(-result),
            })
        : tpay('pay.adjust.confirmResult', {
            owed: formatMoney(owed),
            result: formatMoney(result),
          }),
  };
}

/** What the kasbon form says under the installment: how it is paid off, with what they owe already. */
export function kasbonPlanText(current: number | null, plan: KasbonPlan | null): string {
  if (plan === null) return tpay('pay.kasbon.installmentHintEmpty');
  if (current === null || current === 0) {
    return tpay('pay.kasbon.installmentHint', { months: formatNumber(plan.months) });
  }
  return plan.balance <= 0
    ? tpay('pay.kasbon.planCovered')
    : tpay('pay.kasbon.planAll', {
        owed: formatMoney(plan.balance),
        cut: formatMoney(plan.installment),
        months: formatNumber(plan.months),
      });
}

/** What the reader is told of their own kasbon request that an owner turned down. */
export function refusedText(row: ApprovalRow): string {
  return `${tpay('pay.person.refused', { amount: formatMoney(row.amount) })} ${approvalByLine(row)}`;
}

/** The PPh 21 held back from a THR or bonus handed over now, as the forms list it; null: none is. */
export function handedTaxLine({
  pph21,
}: HandedOver): { readonly label: string; readonly amount: string } | null {
  return pph21 === null || pph21 === 0
    ? null
    : {
        label: tpay(pph21 < 0 ? 'pay.payout.pph21Refund' : 'pay.payout.pph21'),
        amount: formatMoney(-pph21),
      };
}

/** The year's PPh 21 as it stands: provisional, final, or settled on fewer months than worked. */
export function taxYearNote(statement: PayStatement): string {
  const { taxOpening } = statement;
  if (taxOpening?.set === null && statement.month.startsWith(taxOpening.year)) {
    return tpay('pay.taxYear.opening');
  }
  if (statement.taxYear === null || !taxYearSettled(statement)) return tpay('pay.taxYear.hint');
  const year = statement.month.slice(0, 4);
  const start = statement.thrTerms?.startDay ?? '';
  // Worked from January unless their first day of work is later in this year.
  const worked = start.startsWith(year) ? 13 - Number(start.slice(5, 7)) : 12;
  const { months } = statement.taxYear;
  return months < worked ? tpay('pay.taxYear.partial', { months }) : tpay('pay.taxYear.final');
}

/** Whether the year of `statement.month` is settled: its December payout stands. */
export function taxYearSettled(statement: PayStatement): boolean {
  const december = `${statement.month.slice(0, 4)}-12`;
  return statement.payouts.some((row) => row.month === december && row.voidedAt === null);
}

/**
 * The year's PPh 21 as the A1 slip reports it, a label and amount each, ending with what is left
 * between the year's tax and what was held back. Before the year is settled only the pay and the
 * tax held so far: the year's tax counts a whole year's PTKP, so set against part of a year it would
 * call tax still owed "Lebih dipotong".
 */
export function taxYearLines(
  year: TaxYear,
  ptkp: PtkpStatus | null,
  settled: boolean,
): { readonly key: string; readonly label: string; readonly amount: number }[] {
  if (!settled) {
    return [
      { key: 'gross', label: tpay('pay.taxYear.gross'), amount: year.gross },
      ...(year.withheld === 0
        ? []
        : [{ key: 'withheld', label: tpay('pay.taxYear.withheld'), amount: year.withheld }]),
    ];
  }
  const left = year.tax - year.withheld;
  return [
    { key: 'gross', label: tpay('pay.taxYear.gross'), amount: year.gross },
    { key: 'jabatan', label: tpay('pay.taxYear.jabatan'), amount: -year.jabatan },
    // No JHT or JP held back: the line would only say nothing.
    ...(year.pension === 0
      ? []
      : [{ key: 'pension', label: tpay('pay.taxYear.pension'), amount: -year.pension }]),
    {
      key: 'ptkp',
      label: tpay('pay.taxYear.ptkp', { status: ptkp ?? DEFAULT_PTKP }),
      amount: -year.ptkp,
    },
    { key: 'taxable', label: tpay('pay.taxYear.taxable'), amount: year.taxable },
    { key: 'tax', label: tpay('pay.taxYear.tax'), amount: year.tax },
    { key: 'withheld', label: tpay('pay.taxYear.withheld'), amount: year.withheld },
    {
      key: 'result',
      label: tpay(
        left > 0 ? 'pay.taxYear.short' : left < 0 ? 'pay.taxYear.over' : 'pay.taxYear.even',
      ),
      amount: Math.abs(left),
    },
  ];
}

/**
 * How a payout's BPJS and PPh 21 were counted: what the store adds, that another store paid part of
 * the month's already, and "Tarif efektif 1,5% dari Rp 5.000.000" or the year.
 */
export function howCounted(
  statement: PayStatement,
  figures: PayoutFigures,
): { readonly bpjs: string | null; readonly tax: string | null } {
  const bpjs = [
    figures.bpjsStore > 0
      ? tpay('pay.payout.bpjsStore', { amount: formatMoney(figures.bpjsStore) })
      : null,
    statement.bpjsElsewhere ? tpay('pay.payout.bpjsElsewhere') : null,
  ].filter((line) => line !== null);
  return { bpjs: bpjs.length === 0 ? null : bpjs.join(' '), tax: taxHow(statement, figures) };
}

function taxHow(statement: PayStatement, figures: PayoutFigures): string | null {
  if (!statement.taxOn || figures.taxGross === 0) return null;
  if (figures.taxMethod === 'year') return tpay('pay.payout.pph21Year');
  const elsewhere = statement.tax.before?.gross ?? 0;
  const gross = elsewhere + figures.taxGross;
  return tpay(elsewhere > 0 ? 'pay.payout.pph21TerAll' : 'pay.payout.pph21Ter', {
    rate: bpjsRateText(terRate(statement.ptkp ?? DEFAULT_PTKP, gross)),
    amount: formatMoney(gross),
  });
}

/**
 * A person's kasbon as one fact: what is left to pay back, or, when more came back than was handed
 * out (paid on a phone that had not heard of an installment or a write-off), what the store owes them.
 */
export function kasbonFact(balance: number): { readonly label: string; readonly value: string } {
  return balance < 0
    ? { label: tpay('pay.person.kasbonOver'), value: formatMoney(-balance) }
    : { label: tpay('pay.person.kasbon'), value: formatMoney(balance) };
}

/** The board's kasbon line: what is left, what the store owes back, or null for none. */
export function kasbonBoardLine(balance: number): string | null {
  if (balance > 0) return tpay('pay.board.kasbon', { amount: formatMoney(balance) });
  if (balance < 0) return tpay('pay.board.kasbonOver', { amount: formatMoney(-balance) });
  return null;
}

// ── THR and bonus ────────────────────────────────────────────────────────────────────────────

/** A store day in a THR's facts and warnings: "18 Des", with its year when it is another one. */
function thrDay(day: string): string {
  return keepNumbersWhole(formatShortDate(dayStart(day)));
}

/** "Natal", "Idul Fitri". */
export function holidayName(holiday: ThrHoliday): string {
  return nameWhole(tpay(`pay.thr.holiday.${holiday}`));
}

/** The THR someone is to be paid next: for which holiday, how much and what it is made of. */
export function thrFacts(due: ThrDue): {
  readonly holiday: string;
  readonly amount: string;
  readonly basis: string;
} {
  const day = thrDay(due.day);
  return {
    holiday: `${holidayName(due.holiday)}, ${due.estimated ? tpay('pay.thr.about', { day }) : day}`,
    amount: formatMoney(due.amount),
    basis: [
      due.months >= 12
        ? tpay('pay.thr.basisFull')
        : tpay('pay.thr.basisPart', { months: due.months }),
      ...(due.allStores ? [tpay('pay.thr.basisAll')] : []),
      ...(due.lastDay === null ? [] : [tpay('pay.thr.lastDay', { day: thrDay(due.lastDay) })]),
    ].join(' · '),
  };
}

/** "Paling lambat dibayar 18 Des", or that the day is past; null while it is not near. */
export function thrNotice(due: ThrDue | null): string | null {
  if (due === null || !due.remind) return null;
  return tpay(due.late ? 'pay.thr.late' : 'pay.thr.dueBy', { date: thrDay(due.deadline) });
}

/** A THR near its last day: how much, by when; null while it is not near. */
export function thrLine(due: ThrDue | null): string | null {
  if (due === null || !due.remind) return null;
  return tpay(due.late ? 'pay.board.thrLate' : 'pay.board.thrDue', {
    amount: formatMoney(due.amount),
    date: thrDay(due.deadline),
  });
}

/** The people with no holiday chosen for their THR, for who can choose it; null for none. */
export function thrUnset(
  board: PayBoard,
  can: PayAbilities,
): { readonly line: string; readonly first: PayRow } | null {
  const unset = board.rows.filter(
    (row) => !row.former && row.terms !== null && row.terms.salary > 0 && !row.thrSet,
  );
  const first = unset[0];
  return can.manage && first !== undefined
    ? { line: tpay('pay.board.thrUnset', { count: unset.length }), first }
    : null;
}

/** "THR Natal 2026", or a bonus with what it was for. */
export function extraLabel(row: ExtraRow): string {
  return row.kind === 'thr' && row.holiday !== null
    ? tpay('pay.thr.given', {
        holiday: holidayName(row.holiday),
        year: (row.holidayDay ?? '').slice(0, 4),
      })
    : tpay('pay.bonus.given', { reason: row.note ?? '' });
}

/** Where a THR or bonus was paid from, or the month's pay it went or goes with. */
export function extraFrom(row: ExtraRow, nameOf: (account: string) => string): string {
  if (row.account !== null) {
    return row.pph21 === null || row.pph21 === 0
      ? nameOf(row.account)
      : `${nameOf(row.account)} · ${tpay(row.pph21 < 0 ? 'pay.person.pph21Refund' : 'pay.person.pph21')} ${formatMoney(Math.abs(row.pph21))}`;
  }
  return row.settledIn === null
    ? tpay('pay.bonus.waiting')
    : tpay('pay.bonus.paidWith', { month: monthText(row.settledIn) });
}

/** Whether THR and bonus have something to read, or something for this reader to do. */
export function showsExtras(statement: PayStatement, can: PayAbilities): boolean {
  return can.manage || statement.given.length > 0 || (can.view && statement.thrDue !== null);
}
