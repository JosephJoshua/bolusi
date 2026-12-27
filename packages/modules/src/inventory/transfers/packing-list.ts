// "Daftar kiriman": what a Kiriman carries, put in the box for the store that opens it to tick off
// against. Names and counts only: what the goods cost is nobody's to read on the way.
import type { PrintDocument, PrintHeader } from '@bolusi/core';
import { formatNumber } from '@bolusi/i18n';

import { paperDate } from '../../screen-kit/paper-dates.js';
import { ti } from '../i18n.js';
import { noteLine } from './view.js';
import type { TransferDetailRow } from './queries.js';
import { HALF_DAY_MS, trackingFacts } from './tracking-view.js';

export type PackingList = Pick<
  TransferDetailRow,
  | 'transferNumber'
  | 'sentAt'
  | 'sentByName'
  | 'place'
  | 'note'
  | 'carrier'
  | 'resi'
  | 'boxes'
  | 'expectedOn'
> & {
  readonly lines: readonly Pick<TransferDetailRow['lines'][number], 'name' | 'listed'>[];
};

/** Printed while the box can still get it: by the sender, before anything arrived. */
export function canPrintPackingList(transfer: Pick<TransferDetailRow, 'direction' | 'stage'>) {
  return transfer.direction === 'out' && transfer.stage === 'sent';
}

export function packingListDocument(
  transfer: PackingList,
  toStore: string,
  header: PrintHeader,
): PrintDocument {
  const note = noteLine(transfer.note);
  return {
    jobName: ti('inventory.transfer.paper.job', { number: transfer.transferNumber }),
    header,
    title: ti('inventory.transfer.paper.title'),
    reference: transfer.transferNumber,
    meta: [ti('inventory.transfer.paper.sent', { date: paperDate(transfer.sentAt) })],
    blocks: [
      {
        kind: 'fields',
        fields: [
          { label: ti('inventory.transfer.paper.to'), value: toStore },
          ...trackingFacts(transfer, transfer.sentAt).map(({ key, label, value }) => ({
            label,
            // The screen says "Besok"; a paper is read on another day.
            value:
              key === 'expected' && transfer.expectedOn !== null
                ? paperDate(transfer.expectedOn + HALF_DAY_MS)
                : value,
          })),
        ],
      },
      ...(transfer.place === 'rusak'
        ? [{ kind: 'paragraph' as const, text: ti('inventory.transfer.paper.rusak') }]
        : []),
      ...(note === null ? [] : [{ kind: 'paragraph' as const, text: note }]),
      {
        kind: 'table',
        columns: [
          { label: ti('inventory.opname.paper.col.no'), size: 'fit', align: 'end' },
          { label: ti('inventory.opname.paper.col.name'), size: 'fill' },
          { label: ti('inventory.opname.paper.col.count'), size: 'fit', align: 'end' },
          { label: ti('inventory.transfer.paper.arrived'), size: 'write' },
        ],
        writeRoom: true,
        sections: [
          {
            title: null,
            rows: transfer.lines.map((line, index) => [
              String(index + 1),
              line.name,
              formatNumber(line.listed),
              '',
            ]),
          },
        ],
      },
      {
        kind: 'amounts',
        rows: [],
        totals: [
          {
            label: ti('inventory.transfer.paper.total'),
            amount: formatNumber(transfer.lines.reduce((sum, line) => sum + line.listed, 0)),
            strong: true,
          },
        ],
      },
    ],
    aside: [],
    closing: [
      {
        kind: 'signatures',
        slots: [
          {
            role: ti('inventory.transfer.paper.sentBy'),
            name: transfer.sentByName,
            image: null,
          },
          { role: ti('inventory.transfer.paper.receivedBy'), name: null, image: null },
        ],
      },
    ],
    copies: [],
  };
}
