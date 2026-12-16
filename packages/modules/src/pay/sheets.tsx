// Gaji as an Excel sheet ("Unduh Excel"), the same from the phone and the PC: each person's month
// as the board shows it, and their kasbon.
import type { Sheet, SheetColumn } from '../screen-kit/sheet.js';
import type { PayRow } from './forms.js';
import { tpay } from './i18n.js';
import { rowFigures, takeHome } from './statement-view.js';

/**
 * `title`: the board's month ("Gaji - Desember 2026"). `seesPay`: salaries are shown at all.
 * `seesKasbon`: kasbon is shown at all (a bookkeeper's jabatan may see salaries without it).
 */
export function paySheet(title: string, seesPay: boolean, seesKasbon: boolean): Sheet<PayRow> {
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
          ] satisfies SheetColumn<PayRow>[])
        : []),
      ...(seesPay && seesKasbon
        ? ([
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
      ...(seesKasbon
        ? ([
            {
              kind: 'rp',
              header: tpay('pay.desk.col.kasbon'),
              value: (row) => row.kasbon?.balance ?? 0,
            },
          ] satisfies SheetColumn<PayRow>[])
        : []),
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
