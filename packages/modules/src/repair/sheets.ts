// The servisan list as an Excel sheet ("Unduh Excel"), the same from the phone and the PC.
import type { Sheet } from '../screen-kit/sheet.js';
import { amountOwed, ticketStatus } from './flows.js';
import { tn } from './i18n.js';
import { statusLabel } from './labels.js';
import type { PriceGridLine } from './price-grid.js';
import { priceModelsText } from './price-terms.js';
import type { TicketSummaryRow } from './queries.js';

/** `part`: which part of the list it is ("Siap diambil"), in the file's name; null for all of it. */
export function ticketSheet(part: string | null): Sheet<TicketSummaryRow> {
  return {
    title: part === null ? tn('repair.board.title') : `${tn('repair.board.title')} · ${part}`,
    columns: [
      { kind: 'text', header: tn('repair.desk.col.number'), value: (row) => row.ticketNumber },
      { kind: 'time', header: tn('repair.desk.col.received'), value: (row) => row.createdAt },
      { kind: 'text', header: tn('repair.desk.col.customer'), value: (row) => row.customerName },
      { kind: 'text', header: tn('repair.sheet.phone'), value: (row) => row.customerPhone },
      { kind: 'text', header: tn('repair.sheet.brand'), value: (row) => row.deviceBrand },
      { kind: 'text', header: tn('repair.sheet.model'), value: (row) => row.deviceModel },
      { kind: 'text', header: tn('repair.sheet.color'), value: (row) => row.deviceColor },
      { kind: 'text', header: tn('repair.sheet.imei'), value: (row) => row.deviceImei },
      { kind: 'text', header: tn('repair.sheet.complaint'), value: (row) => row.complaint },
      {
        kind: 'text',
        header: tn('repair.desk.col.technician'),
        value: (row) => row.technicianName,
      },
      {
        kind: 'text',
        header: tn('repair.desk.col.status'),
        value: (row) => statusLabel(ticketStatus(row)),
      },
      { kind: 'time', header: tn('repair.desk.col.readyAt'), value: (row) => row.readyAt },
      // A cancelled servisan costs the customer its fee, never the repair price.
      { kind: 'rp', header: tn('repair.price.total'), value: amountOwed },
      { kind: 'rp', header: tn('repair.price.paid'), value: (row) => row.downPayment },
      { kind: 'time', header: tn('repair.desk.col.cancelledAt'), value: (row) => row.cancelledAt },
      {
        kind: 'text',
        header: tn('repair.desk.col.cancelledBy'),
        value: (row) => row.cancelledByName,
      },
      { kind: 'rp', header: tn('repair.sheet.cancelFee'), value: (row) => row.cancelFee },
      { kind: 'text', header: tn('repair.sheet.note'), value: (row) => row.outcomeNote },
    ],
  };
}

/**
 * One repair type's price list ("Harga - Ganti LCD"): the phones, then a column for each grade,
 * as the table shows them.
 */
export function priceSheet(
  title: string,
  grades: readonly { readonly id: string | null; readonly header: string }[],
): Sheet<PriceGridLine> {
  return {
    title,
    columns: [
      {
        kind: 'text',
        header: tn('repair.prices.models'),
        value: (line) => priceModelsText(line.models),
      },
      ...grades.map(
        (grade) =>
          ({
            kind: 'rp',
            header: grade.header,
            value: (line: PriceGridLine) => line.prices.get(grade.id)?.amount ?? null,
          }) as const,
      ),
    ],
  };
}
