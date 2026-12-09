// Belanja lists as Excel sheets ("Unduh Excel"): orders, supplier bills and returns, the same from
// the phone and the PC.
import type { Sheet } from '../screen-kit/sheet.js';
import type { BillRow } from './bills/queries.js';
import { tp } from './i18n.js';
import { billOverdue } from './bills/queries.js';
import type { OrderRow } from './queries.js';
import type { ReturnRow } from './returns/queries.js';

/** `title`: the list and its part ("Belanja - Selesai"). */
export function orderSheet(title: string): Sheet<OrderRow> {
  return {
    title,
    columns: [
      { kind: 'text', header: tp('purchasing.desk.col.order'), value: (row) => row.orderNumber },
      {
        kind: 'date',
        header: tp('purchasing.sheet.orderedOn'),
        value: (row) => row.orderedAt ?? row.createdAt,
      },
      {
        kind: 'text',
        header: tp('purchasing.desk.col.supplier'),
        value: (row) => row.supplierName,
      },
      { kind: 'count', header: tp('purchasing.sheet.lines'), value: (row) => row.lineCount },
      { kind: 'count', header: tp('purchasing.sheet.ordered'), value: (row) => row.orderedQty },
      { kind: 'count', header: tp('purchasing.sheet.received'), value: (row) => row.receivedQty },
      {
        kind: 'text',
        header: tp('purchasing.desk.col.stage'),
        value: (row) => tp(`purchasing.stage.${row.stage}`),
      },
    ],
  };
}

/** `today`: the day a bill's due date is judged against. */
export function billSheet(title: string, today: number): Sheet<BillRow> {
  return {
    title,
    columns: [
      { kind: 'text', header: tp('purchasing.bill.col.bill'), value: (row) => row.billNumber },
      { kind: 'date', header: tp('purchasing.sheet.billedOn'), value: (row) => row.billedOn },
      {
        kind: 'text',
        header: tp('purchasing.bill.col.supplier'),
        value: (row) => row.supplierName,
      },
      { kind: 'text', header: tp('purchasing.sheet.supplierRef'), value: (row) => row.supplierRef },
      { kind: 'text', header: tp('purchasing.desk.col.order'), value: (row) => row.orderNumber },
      { kind: 'date', header: tp('purchasing.bill.col.due'), value: (row) => row.dueOn },
      { kind: 'rp', header: tp('purchasing.bill.col.total'), value: (row) => row.total },
      { kind: 'rp', header: tp('purchasing.sheet.paid'), value: (row) => row.paid },
      { kind: 'rp', header: tp('purchasing.bill.col.balance'), value: (row) => row.balance },
      {
        kind: 'text',
        header: tp('purchasing.sheet.status'),
        value: (row) =>
          row.status === 'void'
            ? tp('purchasing.bill.statusVoid')
            : row.balance === 0
              ? tp('purchasing.sheet.paidOff')
              : billOverdue(row, today)
                ? tp('purchasing.bill.statusLate')
                : tp('purchasing.bill.statusOpen'),
      },
    ],
  };
}

export function returnSheet(title: string): Sheet<ReturnRow> {
  return {
    title,
    columns: [
      { kind: 'text', header: tp('purchasing.return.title'), value: (row) => row.returnNumber },
      { kind: 'date', header: tp('purchasing.sheet.sentOn'), value: (row) => row.sentAt },
      {
        kind: 'text',
        header: tp('purchasing.desk.col.supplier'),
        value: (row) => row.supplierName,
      },
      { kind: 'text', header: tp('purchasing.desk.col.order'), value: (row) => row.orderNumber },
      { kind: 'text', header: tp('purchasing.sheet.reason'), value: (row) => row.reason },
      { kind: 'count', header: tp('purchasing.sheet.sent'), value: (row) => row.sent },
      { kind: 'count', header: tp('purchasing.sheet.open'), value: (row) => row.open },
    ],
  };
}
