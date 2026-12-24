// Gaji as an Excel sheet ("Unduh Excel"), the same from the phone and the PC: each person's month
// as the board shows it, and their kasbon.
import type { Sheet, SheetColumn } from '../screen-kit/sheet.js';
import type { PayAbilities, PayBoard, PayRow } from './forms.js';
import { tpay } from './i18n.js';
import { monthText, rowFigures, takeHome } from './statement-view.js';

/** `can`: a jabatan may see salaries without kasbon (a bookkeeper), or kasbon without salaries. */
export function paySheet(
  month: PayBoard['month'],
  can: Pick<PayAbilities, 'view' | 'kasbon'>,
): Sheet<PayRow> {
  const { view: seesPay, kasbon: seesKasbon } = can;
  return {
    title: `${tpay('pay.place.title')} · ${monthText(month)}`,
    columns: [
      { kind: 'text', header: tpay('pay.desk.col.person'), value: (row) => row.person.name },
      ...(seesPay
        ? ([
            {
              kind: 'text',
              header: tpay('pay.sheet.month'),
              value: (row) => monthText(row.month),
            },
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
              header: tpay('pay.desk.col.bonus'),
              value: (row) => rowFigures(row)?.bonus ?? null,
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
