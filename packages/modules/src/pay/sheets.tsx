// Gaji as an Excel sheet ("Unduh Excel"), the same from the phone and the PC: each person's month
// as the board shows it, and their kasbon.
import type { Sheet, SheetColumn } from '../screen-kit/sheet.js';
import type { PayRow } from './forms.js';
import { tpay } from './i18n.js';
import { rowFigures, takeHome } from './statement-view.js';

/** `title`: the board's month ("Gaji - Desember 2026"). `seesPay`: salaries are shown at all. */
export function paySheet(title: string, seesPay: boolean): Sheet<PayRow> {
  return {
    title,
    columns: [
      { kind: 'text', header: tpay('pay.desk.col.person'), value: (row) => row.person.name },
      ...(seesPay
        ? ([
            {
              kind: 'rp',
              header: tpay('pay.desk.col.salary'),
              value: (row) => rowFigures(row)?.salary ?? null,
            },
            {
              kind: 'rp',
              header: tpay('pay.desk.col.commission'),
              value: (row) => rowFigures(row)?.commission ?? null,
            },
            {
              kind: 'rp',
              header: tpay('pay.desk.col.deduction'),
              value: (row) => {
                const deduction = rowFigures(row)?.deduction;
                return deduction === undefined ? null : -deduction;
              },
            },
          ] satisfies SheetColumn<PayRow>[])
        : []),
      {
        kind: 'rp',
        header: tpay('pay.desk.col.kasbon'),
        value: (row) => row.kasbon?.balance ?? 0,
      },
      ...(seesPay
        ? ([
            { kind: 'rp', header: tpay('pay.desk.col.toPay'), value: takeHome },
            {
              kind: 'text',
              header: tpay('pay.sheet.paid'),
              value: (row) => (row.paidThisMonth ? tpay('pay.sheet.yes') : null),
            },
          ] satisfies SheetColumn<PayRow>[])
        : []),
    ],
  };
}
