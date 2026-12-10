/**
 * One person's pay as both the phone and the PC show it: the rate in words, who did each thing and
 * when, where money came from or went, the kasbon history newest first, and which line may be
 * cancelled by whom. The screens only draw these.
 */
import { formatDate, formatDateTime, formatMoney, keepNumbersWhole } from '@bolusi/i18n';

import { accountLabel, drawerSourceLabel } from '../money/kas.js';

import { payoutFigures, type PayoutFigures } from './commands.js';
import { SALARY_REPAYMENT, WRITTEN_OFF } from './constants.js';
import { monthLabel, type PayAbilities, type PayRow, type PayUndo } from './forms.js';
import { tpay } from './i18n.js';
import type {
  AdvanceRow,
  KasbonStatement,
  PayStatement,
  PayoutRow,
  RepaymentRow,
} from './queries.js';
import { usePayQuery, usePayRuntime } from './runtime.js';

/** "Komisi teknisi 10% dari laba", or that it is off. */
export function storeCommissionLine(rates: {
  readonly storeCommission: number | null;
  readonly salesCommission: number | null;
}): string {
  if (rates.salesCommission === null) {
    return rates.storeCommission === null
      ? tpay('pay.board.commissionOff')
      : tpay('pay.board.commissionOn', { percent: rates.storeCommission });
  }
  return rates.storeCommission === null
    ? tpay('pay.board.salesOnly', { percent: rates.salesCommission })
    : tpay('pay.board.commissionBoth', {
        servisan: rates.storeCommission,
        sales: rates.salesCommission,
      });
}

/** "Setor BPJS bulan ini Rp 1.234.000": the workers' and the store's shares to pay; null while off. */
export function bpjsMonthLine(board: {
  readonly bpjs: { readonly on: boolean } | null;
  readonly rows: readonly { readonly bpjs: { readonly worker: number; readonly store: number } }[];
}): string | null {
  if (board.bpjs?.on !== true) return null;
  const total = board.rows.reduce((sum, row) => sum + row.bpjs.worker + row.bpjs.store, 0);
  return tpay('pay.board.bpjsMonth', { amount: formatMoney(total) });
}

/** Whether this statement carries commission on sales: the servisan list is then named apart. */
export function earnsOnSales(statement: PayStatement): boolean {
  return statement.salesPercent !== null || statement.sales.length > 0;
}

/** The servisan list is left out when it is empty and sales carry the commission instead. */
export function showsServisan(statement: PayStatement): boolean {
  if (statement.servisan.length > 0 || statement.adjustments.length > 0) return true;
  if (statement.percent === null) return false;
  return statement.sales.length === 0;
}

/**
 * "Gaji Rp 2.000.000 · Komisi Rp 150.000": what the month is made of, in one line. Each label stays
 * with its amount; a commission of nothing is left out.
 */
/** The salary and, when there is any, the commission owed, each a whole piece of the pay line. */
export function payParts(row: PayRow): string[] {
  if (row.commissionOwed === null) return [];
  const figures = rowFigures(row);
  if (figures === null) return [tpay('pay.board.noTerms')];
  return [
    tpay('pay.board.salary', { amount: formatMoney(figures.salary) }),
    figures.commission === 0
      ? null
      : tpay('pay.board.commission', { amount: formatMoney(figures.commission) }),
    figures.bpjs === 0 ? null : tpay('pay.board.bpjs', { amount: formatMoney(-figures.bpjs) }),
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
 * usual kasbon installment, as the payout counts it. Null before an owner set the salary.
 */
export function takeHome(row: PayRow): number | null {
  return rowFigures(row)?.paid ?? null;
}

/**
 * The month on the board: what was paid once it is paid, else what paying now would be made of.
 * Null before an owner set the salary, or for a reader who does not see pay.
 */
export function rowFigures(row: PayRow): PayoutFigures | null {
  if (row.paid !== null) return row.paid;
  if (row.terms === null || row.commissionOwed === null) return null;
  return payoutFigures({
    salary: row.terms.salary,
    owed: row.commissionOwed,
    deduction: row.kasbon?.installment ?? 0,
    kasbon: row.kasbon?.balance ?? 0,
    bpjs: row.bpjs,
  });
}

/** This month's payout that stands, if any. */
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
      deduction: paid.deduction,
      paid: paid.paid,
    };
  }
  if (statement.terms === null) return null;
  return payoutFigures({
    salary: statement.terms.salary,
    owed: statement.commission.owed,
    deduction: statement.kasbon?.installment ?? 0,
    kasbon: statement.kasbon?.balance ?? 0,
    bpjs: statement.bpjs,
  });
}

/** "Juli 2026", kept on one line. */
export function monthText(month: string): string {
  return keepNumbersWhole(monthLabel(month, tpay)).replace(' ', '\u00A0');
}

/** A moment on screen that never splits between its date and time. */
export function whenText(at: number): string {
  return keepNumbersWhole(formatDateTime(at));
}

/** A day on screen: `23/06/2026`. */
export function dayText(at: number): string {
  return formatDate(at);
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

/** The commission rate: off, the store's, or this person's own. */
export function rateText(statement: PayStatement, own = false): string {
  if (statement.salesPercent !== null) {
    return statement.percent === null
      ? tpay('pay.person.rateSales', { percent: statement.salesPercent })
      : tpay('pay.person.rateBoth', { servisan: statement.percent, sales: statement.salesPercent });
  }
  if (statement.percent === null) return tpay('pay.person.rateOff');
  // Read by the person themselves, whose rate it is either way.
  return own || statement.terms === null || statement.terms.commissionPercent === null
    ? tpay('pay.person.rateValue', { percent: statement.percent })
    : tpay('pay.person.rateOwn', { percent: statement.percent });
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
 * An installment off pay goes with its payout, and a write-off stands.
 */
export function kasbonLines(kasbon: KasbonStatement, can: PayAbilities): KasbonLine[] {
  const lines: KasbonLine[] = [
    ...kasbon.advances.map((row) => ({
      kind: 'advance' as const,
      row,
      undo:
        row.voidedAt === null && can.manage
          ? { kind: 'advance' as const, id: row.id, amount: row.amount }
          : null,
    })),
    ...kasbon.repayments.map((row) => ({
      kind: 'repayment' as const,
      row,
      undo:
        row.voidedAt === null &&
        can.manage &&
        row.via !== SALARY_REPAYMENT &&
        row.via !== WRITTEN_OFF
          ? { kind: 'repayment' as const, id: row.id, amount: row.amount }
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
  if (row.voidedAt !== null || !can.manage) return null;
  const repaymentId =
    statement.kasbon?.repayments.find((repayment) => repayment.payoutId === row.id)?.id ?? null;
  return { kind: 'payout', id: row.id, repaymentId, amount: row.paid };
}

/** What a payout was made of, a label and amount each; nothing shown for a part that was zero. */
export function payoutParts(
  row: Pick<PayoutRow, 'salary' | 'commission' | 'bpjs' | 'deduction'>,
): { readonly key: string; readonly label: string; readonly amount: number }[] {
  return [
    { key: 'salary', label: tpay('pay.payout.salary'), amount: row.salary },
    { key: 'commission', label: tpay('pay.payout.commission'), amount: row.commission },
    { key: 'bpjs', label: tpay('pay.payout.bpjs'), amount: -row.bpjs },
    { key: 'deduction', label: tpay('pay.payout.deduction'), amount: -row.deduction },
  ].filter((part) => part.amount !== 0);
}

/**
 * The corrections a reader may make on a person's pay, for "Lainnya": cancelling a kasbon, a
 * repayment or a payout, and writing off what is left. Newest first, each naming what it undoes.
 */
export function correctionsOf(
  userId: string,
  statement: PayStatement | null,
  kasbon: KasbonStatement | null,
  can: PayAbilities,
): { readonly key: string; readonly label: string; readonly undo: PayUndo }[] {
  const out: { key: string; label: string; undo: PayUndo }[] = [];
  if (statement !== null) {
    // Payouts are taken back newest first, one month at a time, as they were paid.
    const latest = statement.payouts.find((row) => row.voidedAt === null);
    for (const row of latest === undefined ? [] : [latest]) {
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
  if (kasbon !== null) {
    for (const line of kasbonLines(kasbon, can)) {
      if (line.undo === null) continue;
      out.push({
        key: `${line.kind}.${line.row.id}`,
        label: tpay(
          line.kind === 'advance' ? 'pay.person.cancelAdvance' : 'pay.person.cancelRepayment',
          { amount: formatMoney(line.row.amount), date: formatDate(line.row.createdAt) },
        ),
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
  return out;
}

const UNDO_COPY = {
  advance: ['pay.undo.advanceTitle', 'pay.undo.advanceMessage', 'pay.undo.advanceConfirm'],
  repayment: ['pay.undo.repaymentTitle', 'pay.undo.repaymentMessage', 'pay.undo.repaymentConfirm'],
  payout: ['pay.undo.payoutTitle', 'pay.undo.payoutMessage', 'pay.undo.payoutConfirm'],
  writeOff: ['pay.undo.writeOffTitle', 'pay.undo.writeOffMessage', 'pay.undo.writeOffConfirm'],
} as const;

/** The question, what follows, and the danger button that does it. */
export function undoCopy(undo: PayUndo): {
  readonly title: string;
  readonly message: string;
  readonly confirm: string;
} {
  const [title, message, confirm] = UNDO_COPY[undo.kind];
  return {
    title: tpay(title, { amount: formatMoney(undo.amount) }),
    message: tpay(message),
    confirm: tpay(confirm),
  };
}
