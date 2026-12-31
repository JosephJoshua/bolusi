// The preview's bank statement: the made-up store's transfers and deposits as the bank would list
// them, among lines Bolusi knows nothing of, without the one an owner flagged missing.
import { utf8ToBytes } from '@bolusi/core';

import type { DemoMoneyLedger } from './demo.js';
import { MATCH_DAYS } from './statement-match.js';
import { paymentAccountRef } from './constants.js';
import { banksOf, paidInto } from './paid-into.js';
import type { MoneyPort } from './runtime.js';
import type { StatementElsewhere } from './statement-elsewhere.js';
import { bankDayOf, bankDayStart } from './statement.js';

const DAYS = 14;

const figure = (amount: number): string => `"${amount.toLocaleString('en-US')}.00"`;

function dateOf(day: number): string {
  const at = new Date(day * 86_400_000);
  const two = (value: number) => String(value).padStart(2, '0');
  return `${two(at.getUTCDate())}/${two(at.getUTCMonth() + 1)}/${String(at.getUTCFullYear())}`;
}

export async function demoStatement(
  money: Pick<MoneyPort, 'query'>,
  bankLedger: DemoMoneyLedger['bankLedger'],
  now: number,
): Promise<{ readonly name: string; readonly bytes: Uint8Array }> {
  const today = bankDayOf(now);
  const accounts = (await money.query('paymentAccounts', {})).rows;
  // The account customers transfer to, where the store has several.
  const bank = banksOf(accounts).find((row) => row.takesTransfers !== false) ?? null;
  const { qris, cards } = paidInto(bank, accounts);
  const { rows } = await money.query('paymentChecks', {
    between: { from: bankDayStart(today - DAYS), before: now },
    limit: 500,
  });
  const refOf = paymentAccountRef(bank?.id ?? '');
  const own = rows.filter((row) => row.account === refOf);
  const missing = new Set(
    own.filter((row) => row.checkedOutcome === 'missing').map(({ id }) => id),
  );
  const deposited = new Set(own.filter((row) => row.kind === 'cash_moved').map(({ id }) => id));
  const ledger = bankLedger({
    bankId: bank?.id ?? '',
    qrisIds: qris.map(({ id }) => id),
    cardIds: cards.map(({ id }) => id),
    from: bankDayStart(today - DAYS),
    before: now + 1,
  });
  const atBank = ledger.bank.filter(({ id }) => !missing.has(id));
  const lines = [
    { day: today - DAYS, text: 'BIAYA ADM', amount: -15_000 },
    { day: today - 9, text: 'TRSF E-BANKING DB SUMBER JAYA', amount: -875_000 },
    { day: today - 3, text: 'TRSF E-BANKING CR YULIANA R', amount: 65_000 },
    { day: today, text: 'TARIKAN ATM', amount: -300_000 },
    ...atBank.map(({ id, at, amount }) => ({
      day: bankDayOf(at),
      text: deposited.has(id) ? 'SETORAN TUNAI' : `TRSF E-BANKING ${amount < 0 ? 'DB' : 'CR'}`,
      amount,
    })),
  ].sort((a, b) => a.day - b.day);
  // What the books hold, with the QRIS and cards the bank has paid out by now, before these lines.
  const waiting = [...ledger.qris, ...ledger.cards].filter(
    ({ at }) => bankDayOf(at) >= today - MATCH_DAYS.after,
  );
  let balance =
    ledger.balance - [...waiting, ...ledger.bank].reduce((sum, { amount }) => sum + amount, 0);
  const table = lines.map(({ day, text, amount }) => {
    balance += amount;
    const side = amount < 0 ? 'DB' : 'CR';
    return `${dateOf(day)},${text},${figure(Math.abs(amount))},${side},${figure(balance)}`;
  });
  const file = ['Tanggal,Keterangan,Jumlah,,Saldo', ...table].join('\r\n');
  return { name: 'mutasi.csv', bytes: utf8ToBytes(file) };
}

/**
 * Every device of this store is in touch. On a shared account there is another store: one transfer of
 * its own, and offline since yesterday.
 */
export const demoStatementElsewhere =
  (shared: boolean, bankLedger: DemoMoneyLedger['bankLedger']): StatementElsewhere =>
  (ask) => {
    const { before } = ask;
    const at = before - 5 * 86_400_000;
    const other = {
      id: 'store-jayapura',
      name: 'Bolusi Jayapura',
      reportedUntil: before - 3 * 86_400_000,
      lateDevice: null,
      bank: [{ id: 'elsewhere-1', at, amount: 65_000 }],
      qris: [],
    };
    const own = bankLedger({ ...ask, cardIds: ask.cardIds ?? [] });
    const theirs = shared ? other.bank : [];
    const ledger = {
      ...own,
      balance: theirs.reduce((sum, { amount }) => sum + amount, own.balance),
      bank: [...own.bank, ...theirs],
    };
    return Promise.resolve({ kind: 'listed', own: null, others: shared ? [other] : [], ledger });
  };
