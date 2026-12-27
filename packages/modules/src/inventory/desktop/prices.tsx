// "Ubah harga" on the counter PC: the sell prices of many items on one sheet, a column per price
// category, typed or pasted from Excel. A pasted list that names its items lands on those items,
// whatever its order. The rules are `usePriceSheet`'s; this page lays out the sheet.
import { formatNumber, t } from '@bolusi/i18n';
import {
  Banner,
  Button,
  EditableGrid,
  IconButton,
  PageHeader,
  StatePanel,
  type CellProblem,
  type GridColumn,
  type GridRow,
} from '@bolusi/ui-web';
import { ArrowLeft, Tags } from 'lucide-react';
import { useMemo, useState } from 'react';

import { QueryPanel } from '../../screen-kit/desktop/index.js';
import { tsales } from '../../sales/i18n.js';
import { PRICE_EDIT_TITLE, type PriceList } from '../../sales/item-prices.js';
import { readAmount } from '../bulk-entry.js';
import { ti } from '../i18n.js';
import { MAX_SHEET_ITEMS, usePriceSheet, type PricedItem } from '../price-sheet.js';
import { useLeaveQuestion, type RegisterLeaveGuard } from './leave-guard.js';

/** Names said in the note about a paste before "dan 4 lainnya". */
const NAMES_SAID = 3;

export interface PriceSheetPageProps {
  readonly items: readonly PricedItem[];
  /** The items are the first of a longer list, to come back for. */
  readonly more: boolean;
  readonly list: PriceList;
  readonly onBack: () => void;
  /** Every changed price is saved. */
  readonly onSaved: () => void;
  readonly onRegisterLeaveGuard?: RegisterLeaveGuard | undefined;
}

export function PriceSheetPage({
  items,
  more,
  list,
  onBack,
  onSaved,
  onRegisterLeaveGuard,
}: PriceSheetPageProps): React.JSX.Element {
  const sheet = usePriceSheet(items, list, onSaved);
  const [pasted, setPasted] = useState<string | null>(null);
  const testId = 'inventory.desk.prices';
  const { guard, question } = useLeaveQuestion(
    onRegisterLeaveGuard,
    sheet.dirty,
    ti('inventory.priceSheet.leaveMessage'),
    testId,
  );
  const { read, categories, costs } = sheet;
  const columns: GridColumn[] = [
    {
      id: 'name',
      label: ti('inventory.bulk.col.name'),
      aliases: [ti('inventory.form.name'), 'Nama', 'Name', 'Barang'],
      width: 280,
      pinned: true,
      grow: true,
      readOnly: true,
    },
    ...(costs
      ? [
          {
            id: 'cost',
            label: ti('inventory.priceSheet.cost'),
            width: 128,
            numeric: true,
            readOnly: true,
            placeholder: () => ti('inventory.priceSheet.noCost'),
          },
        ]
      : []),
    ...categories.map(({ categoryId: id, name, isUmum }) => ({
      id,
      label: ti('inventory.bulk.col.price', { name }),
      aliases: isUmum ? [name, 'Harga jual', 'Harga'] : [name],
      width: 148,
      numeric: true,
      placeholder: (row: GridRow) => {
        const means = read.get(row.id)?.emptyMeans[id] ?? null;
        return means === null ? undefined : formatNumber(means);
      },
    })),
  ];
  const problems = useMemo(
    () =>
      new Map<string, Readonly<Record<string, CellProblem>>>(
        [...read].map(([id, row]) => [id, row.problems]),
      ),
    [read],
  );
  const said = (
    ignored: readonly string[],
    unmatched: readonly string[],
    repeated: readonly string[],
    needsHeadings: boolean,
  ): string | null => {
    if (needsHeadings) return ti('inventory.priceSheet.needsHeadings');
    const quoted = (names: readonly string[]): string =>
      names
        .slice(0, NAMES_SAID)
        .map((name) => `“${name}”`)
        .join(', ');
    const notes: string[] = [];
    if (unmatched.length > 0) {
      const names = quoted(unmatched);
      notes.push(
        unmatched.length > NAMES_SAID
          ? ti('inventory.priceSheet.unmatchedMore', {
              names,
              count: unmatched.length - NAMES_SAID,
            })
          : ti('inventory.priceSheet.unmatched', { names }),
      );
    }
    if (repeated.length > 0) {
      notes.push(ti('inventory.priceSheet.repeated', { names: quoted(repeated) }));
    }
    if (ignored.length > 0) {
      notes.push(ti('inventory.priceSheet.unknownColumns', { names: quoted(ignored) }));
    }
    return notes.length === 0 ? null : notes.join(' ');
  };

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      data-testid={testId}
      // The window's close guard asks before typed prices are lost.
      data-unsaved={sheet.dirty || undefined}
    >
      <PageHeader
        title={ti('inventory.priceSheet.title', { count: items.length })}
        leading={
          <IconButton
            icon={ArrowLeft}
            label={ti('inventory.list.title')}
            className="-ml-2"
            onClick={() => guard(onBack)}
            data-testid={`${testId}.back`}
          />
        }
        actions={
          <Button
            label={
              sheet.changed === 0
                ? ti('inventory.priceSheet.save')
                : ti('inventory.priceSheet.saveCount', { count: sheet.changed })
            }
            variant="primary"
            busy={sheet.busy}
            disabled={sheet.changed === 0}
            onClick={() => {
              setPasted(null);
              void sheet.save();
            }}
            data-testid={`${testId}.save`}
          />
        }
      >
        <p className="text-body text-text-muted" data-testid={`${testId}.lead`}>
          {tsales(PRICE_EDIT_TITLE[list].lead)}{' '}
          {more ? ti('inventory.priceSheet.first', { count: MAX_SHEET_ITEMS }) : null}
        </p>
      </PageHeader>
      {sheet.left === null && pasted === null ? null : (
        <div className="px-6 pb-3">
          <Banner
            tone={sheet.left === null ? 'warning' : 'danger'}
            message={sheet.left ?? pasted ?? ''}
            {...(sheet.left === null
              ? { onDismiss: () => setPasted(null), dismissLabel: t('core.action.close') }
              : {})}
          />
        </div>
      )}
      <QueryPanel query={sheet.query} onRetry={sheet.retry}>
        {(sources) =>
          sources.length === 0 ? (
            <StatePanel icon={Tags} title={ti('inventory.priceSheet.none')} />
          ) : (
            <EditableGrid
              columns={columns}
              rows={sheet.rows}
              onChange={sheet.setRows}
              match={{
                column: 'name',
                names: (row) => sheet.namesOf(row.id),
                same: (value) => String(readAmount(value) ?? value),
              }}
              problems={problems}
              rowProblems={sheet.refused}
              disabled={sheet.busy}
              onPasted={(ignored, unmatched, repeated, needsHeadings) =>
                setPasted(said(ignored, unmatched, repeated, needsHeadings))
              }
              aside={
                sheet.doubtful === 0 ? undefined : (
                  <span className="font-semibold text-warning" data-testid={`${testId}.doubtful`}>
                    {ti('inventory.priceSheet.doubtful', { count: sheet.doubtful })}
                  </span>
                )
              }
              historyKey={sheet.saves}
              labels={{
                row: (n) => ti('inventory.bulk.row', { n }),
                deleteRow: ti('inventory.bulk.deleteRow'),
                where: (n, column) => ti('inventory.bulk.where', { n, column }),
              }}
              label={ti('inventory.priceSheet.title', { count: items.length })}
              testId={`${testId}.grid`}
            />
          )
        }
      </QueryPanel>
      {question}
    </div>
  );
}
