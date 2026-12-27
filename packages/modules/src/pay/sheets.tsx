// Gaji as an Excel sheet ("Unduh Excel"), the same from the phone and the PC: each person's month
// as the board shows it, and their kasbon.
import type { Sheet, SheetColumn } from '../screen-kit/sheet.js';
import type { PayAbilities, PayBoard, PayRow } from './forms.js';
import { tpay, type PayKey } from './i18n.js';
import { monthText, rowFigures, takeHome } from './statement-view.js';

/** `can`: a jabatan may see salaries without kasbon (a bookkeeper), or kasbon without salaries. */
export function paySheet(
  month: PayBoard['month'],
  can: Pick<PayAbilities, 'view' | 'kasbon'>,
  /** What is held back from pay now: its column makes the row add up. */
  { bpjsOn, taxOn }: { readonly bpjsOn: boolean; readonly taxOn: boolean },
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
            ...(bpjsOn ? [heldBack('pay.desk.col.bpjs', 'bpjs')] : []),
            ...(taxOn ? [heldBack('pay.desk.col.pph21', 'pph21')] : []),
          ] satisfies SheetColumn<PayRow>[])
        : []),
      ...(seesPay && seesKasbon ? [heldBack('pay.desk.col.deduction', 'deduction')] : []),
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

/** What comes off the pay, below zero. */
function heldBack(header: PayKey, part: 'bpjs' | 'pph21' | 'deduction'): SheetColumn<PayRow> {
  return {
    kind: 'rp',
    header: tpay(header),
    value: (row) => {
      const amount = rowFigures(row)?.[part];
      return amount === undefined ? null : amount === 0 ? 0 : -amount;
    },
  };
}
