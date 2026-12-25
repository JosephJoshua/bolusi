// The preview's bank statement: the made-up store's transfers and deposits as the bank would list
// them, among lines Bolusi knows nothing of, without the one an owner flagged missing.
import { utf8ToBytes } from '@bolusi/core';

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
  now: number,
): Promise<{ readonly name: string; readonly bytes: Uint8Array }> {
  const today = bankDayOf(now);
  const accounts = (await money.query('paymentAccounts', {})).rows;
  const bank = accounts.find((row) => row.kind === 'transfer');
  const { rows } = await money.query('paymentChecks', {
    between: { from: bankDayStart(today - DAYS), before: now },
    limit: 500,
  });
  const lines = [
    { day: today - DAYS, text: 'BIAYA ADM', amount: -15_000 },
    { day: today - 9, text: 'TRSF E-BANKING DB SUMBER JAYA', amount: -875_000 },
    { day: today - 3, text: 'TRSF E-BANKING CR YULIANA R', amount: 65_000 },
    { day: today, text: 'TARIKAN ATM', amount: -300_000 },
    ...rows
      .filter(
        (row) => row.account === `account:${bank?.id ?? ''}` && row.checkedOutcome !== 'missing',
      )
      .map((row) => ({
        day: bankDayOf(row.createdAt),
        text: row.kind === 'cash_moved' ? 'SETORAN TUNAI' : 'TRSF E-BANKING CR',
        amount: row.amount,
      })),
  ].sort((a, b) => a.day - b.day);
  let balance = 4_250_000;
  const table = lines.map(({ day, text, amount }) => {
    balance += amount;
    const side = amount < 0 ? 'DB' : 'CR';
    return `${dateOf(day)},${text},${figure(Math.abs(amount))},${side},${figure(balance)}`;
  });
  const file = ['Tanggal,Keterangan,Jumlah,,Saldo', ...table].join('\r\n');
  return { name: 'mutasi.csv', bytes: utf8ToBytes(file) };
}

/**
 * The other store on a shared account: one transfer of its own, and offline since yesterday. This
 * store's other devices have all reported.
 */
export const demoStatementElsewhere =
  (shared: boolean): StatementElsewhere =>
  ({ before }) =>
    Promise.resolve({
      kind: 'listed',
      here: null,
      others: !shared
        ? []
        : [
            {
              id: 'store-jayapura',
              name: 'Bolusi Jayapura',
              reportedUntil: before - 2 * 86_400_000,
              bank: [{ id: 'elsewhere-1', at: before - 5 * 86_400_000, amount: 65_000 }],
              qris: [],
            },
          ],
    });
