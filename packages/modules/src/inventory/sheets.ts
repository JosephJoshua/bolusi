// Barang lists as Excel sheets ("Unduh Excel"), the same from the phone and the PC.
import type { Sheet } from '../screen-kit/sheet.js';
import { ti } from './i18n.js';
import type { OpnameReviewLine, OpnameRow } from './opname/queries.js';
import { opnameScopeText, type ReviewFilter } from './opname/view.js';
import { categoryKind, type CategoryRow, type ItemRow } from './queries.js';
import { otherStoreId, storeName, type StoreChoice } from './transfers/form.js';
import type { TransferRow } from './transfers/queries.js';

/** `part`: the view the list is on ("Perlu dipesan"), in the file's name; null for every item. */
export function itemSheet(
  part: string | null,
  categoryName: (id: string) => string | undefined,
): Sheet<ItemRow> {
  return {
    title: part === null ? ti('inventory.list.title') : `${ti('inventory.list.title')} · ${part}`,
    columns: [
      { kind: 'text', header: ti('inventory.sheet.name'), value: (row) => row.name },
      { kind: 'text', header: ti('inventory.sheet.code'), value: (row) => row.code },
      {
        kind: 'text',
        header: ti('inventory.desk.col.category'),
        value: (row) => (row.categoryId === null ? null : (categoryName(row.categoryId) ?? null)),
      },
      { kind: 'text', header: ti('inventory.desk.col.fits'), value: (row) => row.fits },
      { kind: 'count', header: ti('inventory.desk.col.stock'), value: (row) => row.onHand },
      { kind: 'count', header: ti('inventory.sheet.rusak'), value: (row) => row.rusak },
      {
        kind: 'text',
        header: ti('inventory.sheet.archived'),
        value: (row) => (row.archived ? ti('inventory.sheet.yes') : null),
      },
    ],
  };
}

/** Kiriman, from this store's side: which way each went and the other store. */
export function transferSheet(title: string, stores: readonly StoreChoice[]): Sheet<TransferRow> {
  return {
    title,
    columns: [
      {
        kind: 'text',
        header: ti('inventory.transfer.desk.col.number'),
        value: (row) => row.transferNumber,
      },
      {
        kind: 'time',
        header: ti('inventory.transfer.desk.filter.sent'),
        value: (row) => row.sentAt,
      },
      {
        kind: 'text',
        header: ti('inventory.transfer.desk.filter.direction'),
        value: (row) => ti(`inventory.transfer.desk.filter.${row.direction}`),
      },
      {
        kind: 'text',
        header: ti('inventory.transfer.desk.col.store'),
        value: (row) => storeName(stores, otherStoreId(row)),
      },
      {
        kind: 'text',
        header: ti('inventory.transfer.desk.col.stage'),
        value: (row) => ti(`inventory.transfer.stage.${row.stage}`),
      },
      { kind: 'count', header: ti('inventory.sheet.lines'), value: (row) => row.lineCount },
      { kind: 'count', header: ti('inventory.sheet.sentQty'), value: (row) => row.sentQty },
      { kind: 'count', header: ti('inventory.sheet.arrivedQty'), value: (row) => row.arrivedQty },
      { kind: 'count', header: ti('inventory.sheet.missingQty'), value: (row) => row.missingQty },
      { kind: 'text', header: ti('inventory.sheet.sentBy'), value: (row) => row.sentByName },
    ],
  };
}

/** The store's stok opname, each with what it counted and where it stands. */
export function opnameSheet(categories: readonly CategoryRow[]): Sheet<OpnameRow> {
  return {
    title: ti('inventory.opname.section'),
    columns: [
      {
        kind: 'text',
        header: ti('inventory.opname.list.col.number'),
        value: (row) => row.opnameNumber,
      },
      { kind: 'time', header: ti('inventory.sheet.startedAt'), value: (row) => row.startedAt },
      {
        kind: 'text',
        header: ti('inventory.opname.list.col.scope'),
        value: (row) => opnameScopeText(row, categories),
      },
      { kind: 'count', header: ti('inventory.sheet.partCount'), value: (row) => row.partCount },
      {
        kind: 'count',
        header: ti('inventory.opname.list.col.progress'),
        value: (row) => row.countedCount,
      },
      {
        kind: 'text',
        header: ti('inventory.opname.list.col.stage'),
        value: (row) => ti(`inventory.opname.stage.${row.stage}`),
      },
      { kind: 'text', header: ti('inventory.sheet.startedBy'), value: (row) => row.startedByName },
    ],
  };
}

/** One stok opname's counts against what the system expected, and what each difference is worth. */
export function opnameReviewSheet(
  opname: OpnameRow,
  filter: ReviewFilter,
): Sheet<OpnameReviewLine> {
  return {
    title: `${opname.opnameNumber} · ${ti(`inventory.opname.review.filter.${filter}`)}`,
    columns: [
      { kind: 'text', header: ti('inventory.opname.review.col.part'), value: (line) => line.name },
      { kind: 'text', header: ti('inventory.sheet.code'), value: (line) => line.code },
      {
        kind: 'text',
        header: ti('inventory.sheet.place'),
        value: (line) =>
          line.place === 'rusak' ? ti('inventory.sheet.rusak') : ti('inventory.place.stock'),
      },
      {
        kind: 'count',
        header: ti('inventory.opname.review.col.expected'),
        value: (line) => line.expected,
      },
      {
        kind: 'count',
        header: ti('inventory.opname.review.col.counted'),
        value: (line) => line.counted,
      },
      {
        kind: 'count',
        header: ti('inventory.opname.review.col.difference'),
        value: (line) => line.difference,
      },
      {
        kind: 'rp',
        header: ti('inventory.opname.review.col.value'),
        // Only for whoever may see costs: the read leaves the cost out for everyone else.
        value: (line) =>
          line.difference === null || line.unitCost === null
            ? null
            : line.difference * line.unitCost,
      },
      {
        kind: 'text',
        header: ti('inventory.opname.review.col.counter'),
        value: (line) => line.countedByName,
      },
      { kind: 'time', header: ti('inventory.sheet.countedAt'), value: (line) => line.countedAt },
    ],
  };
}

/** The business's categories and the details each asks for. */
export function categorySheet(): Sheet<CategoryRow> {
  return {
    title: ti('inventory.category.listTitle'),
    columns: [
      { kind: 'text', header: ti('inventory.category.name'), value: (row) => row.name },
      {
        kind: 'text',
        header: ti('inventory.category.fields'),
        value: (row) => row.fields.map((field) => field.label).join(', '),
      },
      {
        kind: 'text',
        header: ti('inventory.category.kindColumn'),
        value: (row) => ti(`inventory.category.shown.${categoryKind(row)}`),
      },
    ],
  };
}
