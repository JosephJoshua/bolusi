// The paper count sheet: every part to count under its category, in the order the screen lists
// them, with a box to write the count in and one for its Rusak pieces. Blind like the screen: it
// never prints what the store should have. Typed back in later, its counts are judged against stock
// when it was printed.
import type { PrintBlock, PrintColumn, PrintDocument, PrintHeader } from '@bolusi/core';

import { ti } from '../i18n.js';
import type { CategoryRow } from '../queries.js';
import type { OpnameRow, OpnameSheetLine } from './queries.js';
import { opnameScopeText, sheetGroups, undecidedText } from './view.js';
import { paperDateTime } from '../../screen-kit/paper-dates.js';

export function opnameSheetDocument(
  header: PrintHeader,
  opname: Pick<OpnameRow, 'opnameNumber' | 'categoryIds'>,
  lines: readonly OpnameSheetLine[],
  categories: readonly Pick<CategoryRow, 'id' | 'name'>[],
  printed: { readonly at: number; readonly by: string },
  /** Each part's row number (`sheetNumbers`): the same one the screen shows it by. */
  numbers: ReadonlyMap<string, number>,
): PrintDocument {
  // A code column only where some part has a code.
  const codes = lines.some((line) => line.code !== null);
  const columns: PrintColumn[] = [
    { label: ti('inventory.opname.paper.col.no'), size: 'fit', align: 'end' },
    ...(codes ? [{ label: ti('inventory.opname.paper.col.code'), size: 'fit' } as const] : []),
    { label: ti('inventory.opname.paper.col.name'), size: 'fill' },
    { label: ti('inventory.opname.paper.col.count'), size: 'write' },
    { label: ti('inventory.opname.paper.col.rusak'), size: 'write' },
  ];
  const table: PrintBlock = {
    kind: 'table',
    columns,
    writeRoom: true,
    sections: sheetGroups(lines, categories).map((group) => ({
      title: group.title,
      rows: group.lines.map((line) => [
        String(numbers.get(line.itemId) ?? ''),
        ...(codes ? [line.code ?? ''] : []),
        line.undecided === 0 ? line.name : `${line.name} (${undecidedText(line.undecided)})`,
        '',
        '',
      ]),
    })),
  };
  return {
    jobName: ti('inventory.opname.paper.job', { number: opname.opnameNumber }),
    header,
    title: ti('inventory.opname.paper.docTitle'),
    reference: opname.opnameNumber,
    meta: [
      ti('inventory.opname.paper.printed', { date: paperDateTime(printed.at), name: printed.by }),
      ti('inventory.opname.paper.scope', { scope: opnameScopeText(opname, categories) }),
    ],
    blocks: [
      { kind: 'paragraph', text: ti('inventory.opname.paper.instruction'), muted: true },
      table,
    ],
    aside: [],
    closing: [
      {
        kind: 'signatures',
        slots: [
          { role: ti('inventory.opname.paper.countedBy'), name: null, image: null },
          { role: ti('inventory.opname.paper.typedBy'), name: null, image: null },
        ],
      },
    ],
    copies: [],
  };
}
