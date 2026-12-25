// "Impor dari Olsera" on the counter PC: pick the product export, look at what it would do (new
// items, stock this store takes in, what is skipped and why, what to look at), choose where each
// Olsera category goes, then import. The rules are `useOlseraImport`'s; this page lays them out.
import { formatMoney, formatNumber, t } from '@bolusi/i18n';
import {
  Banner,
  Button,
  Chip,
  ConfirmDialog,
  Dialog,
  IconButton,
  OverflowText,
  PageHeader,
  SearchField,
  StatePanel,
  Tabs,
  controlClass,
  type ColumnDef,
} from '@bolusi/ui-web';
import { ArrowLeft, CircleCheck, FileSpreadsheet, Info, Tags, TriangleAlert } from 'lucide-react';
import { useId, useMemo, useRef, useState } from 'react';

import { TableFrame } from '../../screen-kit/desktop/table.js';
import { changeView, tableView, useTableView, viewRows } from '../../screen-kit/table-view.js';
import { useShopSynonyms } from '../../screen-kit/shop-words.js';

import { ti } from '../i18n.js';
import { useLeaveQuestion, type RegisterLeaveGuard } from './leave-guard.js';
import { useInventoryRuntime } from '../runtime.js';
import { useOlseraImport, type ImportView, type OlseraImport } from '../olsera-import.js';
import {
  choiceKey,
  type CategoryChoice,
  type PlanLine,
  type PlanUnit,
  type SourceCategory,
} from '../olsera-plan.js';

const VIEWS: readonly ImportView[] = ['add', 'here', 'skip', 'noted'];

interface Row {
  readonly key: string;
  readonly line: PlanLine;
  readonly unit: PlanUnit;
}

export function OlseraImportPage({
  onBack,
  onRegisterLeaveGuard,
}: {
  readonly onBack: () => void;
  readonly onRegisterLeaveGuard?: RegisterLeaveGuard | undefined;
}): React.JSX.Element {
  const flow = useOlseraImport();
  const testId = 'inventory.desk.olsera';
  const [asking, setAsking] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const saving = flow.phase === 'saving';
  // A file read and looked through is work; leaving while it saves would hide what was refused.
  const { guard, question } = useLeaveQuestion(
    onRegisterLeaveGuard,
    flow.phase === 'preview' || saving,
    ti(saving ? 'inventory.olsera.leaveSaving' : 'inventory.discard.message'),
    testId,
  );

  const runtime = useInventoryRuntime();
  // The browser's file input, unless the platform brings its own picker (the preview app does).
  const pickFile = (): void => {
    const pick = runtime.pickSpreadsheet;
    if (pick === undefined) {
      input.current?.click();
      return;
    }
    void pick().then((file) => (file === null ? undefined : flow.read(file)));
  };
  const fileInput = (
    <input
      ref={input}
      type="file"
      accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      className="hidden"
      onChange={(event) => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (file === undefined) return;
        void file
          .arrayBuffer()
          .then((buffer) => flow.read({ name: file.name, bytes: new Uint8Array(buffer) }));
      }}
      data-testid={`${testId}.file`}
    />
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid={testId}>
      {fileInput}
      {question}
      <PageHeader
        title={ti('inventory.olsera.title')}
        leading={
          <IconButton
            icon={ArrowLeft}
            label={ti('inventory.list.title')}
            className="-ml-2"
            onClick={() => guard(onBack)}
            disabled={saving}
            data-testid={`${testId}.back`}
          />
        }
        actions={
          flow.phase === 'preview' || saving ? (
            <>
              <Button
                label={ti('inventory.olsera.pick.other')}
                onClick={pickFile}
                disabled={saving}
                data-testid={`${testId}.other`}
              />
              <Button
                label={
                  saving && flow.progress !== null
                    ? ti('inventory.olsera.saving', {
                        done: formatNumber(flow.progress.done),
                        total: formatNumber(flow.progress.total),
                      })
                    : flow.importing > 0
                      ? ti('inventory.olsera.action', { count: formatNumber(flow.importing) })
                      : ti('inventory.olsera.nothing')
                }
                variant="primary"
                busy={saving}
                disabled={flow.importing === 0}
                onClick={() => setAsking(true)}
                data-testid={`${testId}.import`}
              />
            </>
          ) : undefined
        }
      >
        {flow.fileName === null || flow.phase === 'pick' ? null : (
          <OverflowText
            text={ti('inventory.olsera.file', { name: flow.fileName })}
            className="min-w-0 text-body text-text-muted"
          />
        )}
      </PageHeader>
      {flow.phase === 'pick' || flow.phase === 'reading' ? (
        <PickStep flow={flow} onPick={pickFile} testId={testId} />
      ) : flow.phase === 'done' ? (
        <DoneStep flow={flow} onAgain={flow.reset} onBack={onBack} testId={testId} />
      ) : (
        <Preview flow={flow} testId={testId} />
      )}
      <ConfirmDialog
        open={asking}
        title={ti('inventory.olsera.confirm.title', { count: formatNumber(flow.importing) })}
        message={flow.consequences}
        confirmLabel={ti('inventory.olsera.confirm.action')}
        cancelLabel={t('core.action.back')}
        closeLabel={t('core.action.close')}
        onConfirm={() => {
          setAsking(false);
          void flow.run();
        }}
        onCancel={() => setAsking(false)}
        testId={`${testId}.confirm`}
      />
    </div>
  );
}

function PickStep({
  flow,
  onPick,
  testId,
}: {
  readonly flow: OlseraImport;
  readonly onPick: () => void;
  readonly testId: string;
}): React.JSX.Element {
  const reading = flow.phase === 'reading';
  return (
    <div className="flex flex-1 flex-col items-center px-6 pt-12" data-testid={`${testId}.pick`}>
      <div className="flex w-full max-w-xl flex-col gap-4">
        {flow.fileProblem === null ? null : (
          <div data-testid={`${testId}.problem`}>
            <Banner tone="danger" message={flow.fileProblem} />
          </div>
        )}
        <StatePanel
          icon={FileSpreadsheet}
          title={ti('inventory.olsera.pick.hint')}
          hint={ti('inventory.olsera.pick.store')}
          action={
            <Button
              label={reading ? ti('inventory.olsera.reading') : ti('inventory.olsera.pick.action')}
              variant="primary"
              busy={reading}
              onClick={onPick}
              data-testid={`${testId}.pickFile`}
            />
          }
        />
      </div>
    </div>
  );
}

function DoneStep({
  flow,
  onAgain,
  onBack,
  testId,
}: {
  readonly flow: OlseraImport;
  readonly onAgain: () => void;
  readonly onBack: () => void;
  readonly testId: string;
}): React.JSX.Element {
  const result = flow.result!;
  return (
    <div className="flex flex-1 flex-col items-center px-6 pt-12" data-testid={`${testId}.done`}>
      <div className="flex w-full max-w-xl flex-col gap-4">
        <StatePanel
          icon={result.refused.length === 0 ? CircleCheck : TriangleAlert}
          tone={result.refused.length === 0 ? 'success' : 'neutral'}
          title={ti('inventory.olsera.result.saved', { count: formatNumber(result.saved) })}
          hint={
            result.refused.length === 0 && flow.afterImport !== '' ? flow.afterImport : undefined
          }
          action={
            <div className="flex gap-3">
              <Button
                label={ti('inventory.olsera.result.again')}
                onClick={onAgain}
                data-testid={`${testId}.again`}
              />
              <Button
                label={ti('inventory.olsera.result.done')}
                variant="primary"
                onClick={onBack}
                data-testid={`${testId}.finish`}
              />
            </div>
          }
        />
        {result.refused.length === 0 ? null : (
          <div className="flex flex-col gap-2" data-testid={`${testId}.refused`}>
            <p className="text-body font-semibold text-text">
              {ti('inventory.olsera.result.refused', {
                count: formatNumber(result.refused.length),
              })}
            </p>
            <ul className="flex flex-col gap-1">
              {result.refused.map((r, i) => (
                <li key={`${r.name}:${String(i)}`} className="text-body text-text">
                  <span className="font-semibold">{r.name}</span>
                  <span className="text-text-muted">: {r.reason}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}

const NO_FACETS: Readonly<Record<string, never>> = {};
const SORTABLE = ['name', 'stock', 'cost', 'price'] as const;

function Preview({
  flow,
  testId,
}: {
  readonly flow: OlseraImport;
  readonly testId: string;
}): React.JSX.Element {
  const plan = flow.plan!;
  const synonyms = useShopSynonyms();
  const [view, setView] = useTableView(
    'inventory.olsera.preview',
    () => tableView<typeof NO_FACETS, (typeof SORTABLE)[number]>(NO_FACETS),
    { sortable: SORTABLE },
  );
  const targetName = useMemo(() => {
    const names = new Map<string, string>();
    for (const c of flow.categories) names.set(c.id, c.name);
    for (const s of plan.categories) {
      if (s.choice.kind === 'new') names.set(choiceKey(s.choice)!, s.choice.name);
    }
    return (target: string | null): string =>
      target === null ? ti('inventory.list.noCategory') : (names.get(target) ?? '');
  }, [flow.categories, plan.categories]);
  const rows = useMemo(
    () =>
      flow.shown.flatMap((line) =>
        line.units.map((unit, i): Row => ({ key: `${line.key}:${String(i)}`, line, unit })),
      ),
    [flow.shown],
  );
  const shown = useMemo(
    () =>
      viewRows(
        rows,
        view,
        {
          id: (row) => row.key,
          document: (row) => ({
            text: [row.unit.name],
            codes: [row.unit.code, row.unit.barcode].filter((c): c is string => c !== null),
          }),
          value: (row, column) => {
            switch (column) {
              case 'name':
                return row.unit.name;
              case 'stock':
                return row.unit.counted;
              case 'cost':
                return row.unit.unitCost;
              case 'price':
                return row.unit.listPrice ?? row.unit.storePrice;
            }
          },
        },
        synonyms,
      ),
    [rows, view, synonyms],
  );
  const counts: Record<ImportView, number> = {
    add: plan.counts.add,
    here: plan.counts.here,
    skip: plan.counts.skip,
    noted: plan.counts.noted,
  };
  const [hidden, setHidden] = useState<readonly string[]>([]);
  const columns = previewColumns({
    costs: flow.abilities.cost,
    targetName,
    view: flow.view,
    // Folded for room, the category rides under the name.
    categoryUnderName: hidden.includes('category'),
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid={`${testId}.preview`}>
      <CategoryChoices flow={flow} disabled={flow.phase === 'saving'} testId={testId} />
      <TableFrame
        view={view}
        onViewChange={setView}
        lead={
          <>
            <SearchField
              value={view.text}
              onChange={(text) => setView(changeView(view, { text }))}
              placeholder={ti('inventory.list.searchShort')}
              label={ti('inventory.list.searchShort')}
              clearLabel={ti('inventory.list.clearSearch')}
              shortcut="/"
              className="w-64 shrink-0"
              testId={`${testId}.search`}
            />
            <Tabs<ImportView>
              items={VIEWS.map((value) => ({
                value,
                label: ti(`inventory.olsera.view.${value}`),
                count: counts[value],
              }))}
              value={flow.view}
              onChange={(next) => {
                flow.setView(next);
                setView(changeView(view, {}));
              }}
              label={ti('inventory.olsera.title')}
              testId={`${testId}.view`}
            />
          </>
        }
        rows={shown.rows}
        total={shown.total}
        loading={false}
        rowHeight={64}
        columns={columns}
        lockedColumns={['name']}
        getRowId={(row) => row.key}
        filtered={false}
        onResetFilters={() => setView(changeView(view, { text: '' }))}
        selectedId={null}
        onSelect={() => undefined}
        empty={
          <p className="py-8 text-center text-body text-text-muted">
            {ti('inventory.olsera.empty')}
          </p>
        }
        onHiddenChange={setHidden}
        download={null}
        label={ti('inventory.olsera.title')}
        testId={`${testId}.table`}
      />
    </div>
  );
}

const choiceValue = (choice: CategoryChoice): string =>
  choice.kind === 'existing' ? `id:${choice.categoryId}` : choice.kind === 'new' ? 'new' : 'none';

/** Each Olsera category with where it goes in Barang. */
function CategoryChoices({
  flow,
  disabled,
  testId,
}: {
  readonly flow: OlseraImport;
  readonly disabled: boolean;
  readonly testId: string;
}): React.JSX.Element {
  const id = useId();
  const [open, setOpen] = useState(false);
  const sources = flow.plan!.categories;
  return (
    <section
      className="flex flex-wrap items-center gap-x-3 gap-y-2 px-6 pb-3"
      data-testid={`${testId}.categories`}
    >
      <p className="text-body text-text">
        <span className="font-semibold">{ti('inventory.olsera.categories.title')}: </span>
        <span data-testid={`${testId}.categories.summary`}>{flow.categorySummary}</span>
      </p>
      <Button
        label={ti('inventory.olsera.categories.edit')}
        icon={Tags}
        size="sm"
        disabled={disabled}
        onClick={() => setOpen(true)}
        data-testid={`${testId}.categories.edit`}
      />
      <Dialog
        open={open}
        onRequestClose={() => setOpen(false)}
        title={ti('inventory.olsera.categories.title')}
        description={ti('inventory.olsera.categories.hint')}
        closeLabel={t('core.action.close')}
        size="lg"
        footer={
          <Button
            label={ti('inventory.olsera.result.done')}
            variant="primary"
            onClick={() => setOpen(false)}
            data-testid={`${testId}.categories.done`}
          />
        }
        testId={`${testId}.categories.dialog`}
      >
        <div className="grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-x-6 gap-y-3">
          {sources.map((source, i) => (
            <CategoryChoiceRow
              key={source.name ?? '\u0000'}
              source={source}
              flow={flow}
              disabled={disabled}
              inputId={`${id}.${String(i)}`}
              testId={`${testId}.category.${String(i)}`}
            />
          ))}
        </div>
      </Dialog>
    </section>
  );
}

function CategoryChoiceRow({
  source,
  flow,
  disabled,
  inputId,
  testId,
}: {
  readonly source: SourceCategory;
  readonly flow: OlseraImport;
  readonly disabled: boolean;
  readonly inputId: string;
  readonly testId: string;
}): React.JSX.Element {
  const label = source.name ?? ti('inventory.list.noCategory');
  const newName = source.name ?? '';
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={inputId} className="break-words text-small">
        <span className="font-semibold text-text">{label}</span>
        <span className="tabular text-text-muted">
          {' · '}
          {ti('inventory.olsera.categories.products', { count: formatNumber(source.products) })}
        </span>
      </label>
      <select
        id={inputId}
        value={choiceValue(source.choice)}
        disabled={disabled}
        onChange={(event) => {
          const value = event.target.value;
          flow.choose(
            source.name,
            value === 'none'
              ? { kind: 'none' }
              : value === 'new'
                ? { kind: 'new', name: newName }
                : { kind: 'existing', categoryId: value.slice(3) },
          );
        }}
        className={`${controlClass(false)} h-9 w-full min-w-0 cursor-pointer`}
        data-testid={testId}
      >
        {source.name === null ? null : (
          <option value="new">{ti('inventory.olsera.categories.new', { name: newName })}</option>
        )}
        {flow.categories.map((c) => (
          <option key={c.id} value={`id:${c.id}`}>
            {c.name}
          </option>
        ))}
        <option value="none">{ti('inventory.olsera.categories.none')}</option>
      </select>
    </div>
  );
}

type Column = ColumnDef<Row, unknown>;

/** A missing amount reads as a dash, as in the stock list. */
const money = (amount: number | null): string => (amount === null ? '–' : formatMoney(amount));

function previewColumns({
  costs,
  targetName,
  view,
  categoryUnderName,
}: {
  readonly categoryUnderName: boolean;
  readonly costs: boolean;
  readonly targetName: (target: string | null) => string;
  readonly view: ImportView;
}): Column[] {
  const columns: Column[] = [
    {
      id: 'name',
      accessorFn: (row) => row.unit.name,
      header: ti('inventory.olsera.col.name'),
      meta: { track: 'minmax(280px, 4fr)' },
      cell: ({ row: { original: row } }) => (
        <span className="flex min-w-0 flex-col gap-0.5 py-1">
          <span className="break-words text-body font-semibold text-text">{row.unit.name}</span>
          <span className="flex flex-wrap gap-x-3 text-small text-text-muted">
            {categoryUnderName ? <span>{targetName(row.line.target)}</span> : null}
            {row.unit.code === null ? null : <span className="tabular">{row.unit.code}</span>}
            {row.unit.barcode === null ? null : <span className="tabular">{row.unit.barcode}</span>}
            <span className="tabular">
              {ti('inventory.olsera.col.row')} {formatNumber(row.unit.row)}
            </span>
          </span>
        </span>
      ),
    },
    {
      id: 'category',
      accessorFn: (row) => targetName(row.line.target),
      header: ti('inventory.olsera.col.category'),
      enableSorting: false,
      meta: { track: 'minmax(140px, 1fr)', fold: 1 },
      cell: ({ row: { original: row } }) => (
        <span className="break-words text-body text-text">{targetName(row.line.target)}</span>
      ),
    },
    {
      id: 'stock',
      accessorFn: (row) => row.unit.counted,
      header: ti('inventory.olsera.col.stock'),
      meta: { track: '88px', align: 'end' },
      cell: ({ row: { original: row } }) =>
        row.unit.action === 'skip' ? null : (
          <span className="tabular text-body text-text">{formatNumber(row.unit.counted)}</span>
        ),
    },
  ];
  if (costs) {
    columns.push({
      id: 'cost',
      accessorFn: (row) => row.unit.unitCost ?? -1,
      header: ti('inventory.olsera.col.cost'),
      meta: { track: '128px', align: 'end', fold: 2 },
      cell: ({ row: { original: row } }) => (
        <span className="tabular whitespace-nowrap text-body text-text">
          {money(row.unit.unitCost)}
        </span>
      ),
    });
  }
  columns.push(
    {
      id: 'price',
      accessorFn: (row) => row.unit.listPrice ?? row.unit.storePrice ?? -1,
      header: ti('inventory.olsera.col.price'),
      meta: { track: '136px', align: 'end' },
      cell: ({ row: { original: row } }) => {
        const price = row.unit.listPrice ?? row.unit.storePrice ?? productPrice(row);
        return (
          <span className="flex flex-col items-end">
            <span className="tabular whitespace-nowrap text-body text-text">{money(price)}</span>
            {row.unit.storePrice === null ? null : (
              <span className="text-small text-text-muted">
                {ti('inventory.olsera.note.storePrice')}
              </span>
            )}
          </span>
        );
      },
    },
    {
      id: 'note',
      header: ti('inventory.olsera.col.note'),
      enableSorting: false,
      meta: { track: 'minmax(248px, 2fr)' },
      cell: ({ row: { original: row } }) => <Notes unit={row.unit} view={view} />,
    },
  );
  return columns;
}

/** What a new option sells at when the product carries the price. */
function productPrice(row: Row): number | null {
  return row.unit.action === 'add' && row.line.asOptions ? row.line.productPrice : null;
}

function Notes({ unit, view }: { readonly unit: PlanUnit; readonly view: ImportView }) {
  const notes = unit.notes.map((note) => ti(`inventory.olsera.note.${note}`));
  if (unit.action === 'skip' && unit.itemId !== null && view === 'skip') {
    notes.unshift(ti('inventory.olsera.note.stockedHere'));
  }
  if (notes.length === 0) return null;
  return (
    <span className="flex flex-wrap gap-1.5 py-1">
      {notes.map((note) => (
        <Chip key={note} icon={Info} label={note} tone="neutral" />
      ))}
    </span>
  );
}
