// Gaji on the counter PC: the store's people with this month's pay and their kasbon in a table, and
// the person picked open beside it with what the month pays, commission per servisan, kasbon and
// the months paid. Each task is a dialog (dialogs.tsx); the rules and what each line shows are the
// phone's (../forms.tsx, ../statement-view.tsx). A new kasbon is F2.
import { formatMoney, keepCodeWhole, t } from '@bolusi/i18n';
import {
  Banner,
  Button,
  Chip,
  type ColumnDef,
  ConfirmDialog,
  type Crumb,
  Dialog,
  Fact,
  FactGrid,
  IconButton,
  LIST_PANE,
  listPaneGrid,
  Menu,
  OverflowText,
  PageHeader,
  Section,
  StatePanel,
} from '@bolusi/ui-web';
import {
  Check,
  Clock,
  CircleX,
  CloudOff,
  Ellipsis,
  HandCoins,
  LoaderCircle,
  Plus,
  Users,
  UserX,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { AmountLine } from '../../money/desktop/parts.js';
import {
  ActionError,
  QueryPanel,
  overlayOpen,
  typingInField,
  RecordName,
} from '../../screen-kit/desktop/index.js';
import { ta } from '../../approvals/i18n.js';
import { TableFrame } from '../../screen-kit/desktop/table.js';
import { listDownload } from '../../screen-kit/sheet.js';
import { useDoneNote, useToastScope } from '../../screen-kit/index.js';
import { tableView, useTableView, type ColumnSort } from '../../screen-kit/table-view.js';

import {
  kasbonOf,
  otherMonth,
  statementFor,
  thrPayable,
  useOwnPay,
  usePayBoard,
  usePersonPay,
  nextPayMonth,
  type PayAbilities,
  type PayRow,
  type PayUndo,
  type StoreRates,
} from '../forms.js';
import { tpay } from '../i18n.js';
import { paySheet } from '../sheets.js';
import type { BpjsSettingRow, KasbonStatement, PayStatement } from '../queries.js';
import type { BpjsTerms } from '../bpjs.js';
import type { TaxOpeningAsk } from '../pph21.js';
import { usePayRuntime } from '../runtime.js';
import {
  correctionsOf,
  dayText,
  deviceWhole,
  kasbonLines,
  kasbonOverNotice,
  commissionBeforeText,
  salaryLessText,
  monthFigures,
  monthPayable,
  monthPayout,
  monthText,
  nameWhole,
  payoutParts,
  taxYearLines,
  taxYearNote,
  taxYearSettled,
  refusedText,
  rateText,
  showsServisan,
  repaymentLabel,
  monthDuesLine,
  storeCommissionLine,
  rowFigures,
  takeHome,
  usePayAccountNames,
  useAskedText,
  useStaffName,
  whenInText,
  whenText,
  kasbonFact,
  extraFrom,
  extraLabel,
  showsExtras,
  thrLine,
  thrFacts,
  thrUnset,
} from '../statement-view.js';
import { usePaySlip, type PaySlipActions } from '../slip-output.js';
import type { ThrDue, ThrTerms } from '../thr.js';

import {
  AdjustDialog,
  KasbonCutDialog,
  TaxOpeningDialog,
  BonusDialog,
  KasbonDialog,
  PayMonthDialog,
  PayThrDialog,
  RepayDialog,
  StoreCommissionDialog,
  BpjsDialog,
  TermsDialog,
  ThrTermsDialog,
  UndoDialog,
  kasbonDone,
} from './dialogs.js';
import { REPAIR_DOCUMENT_KIND } from '../../repair/money-document.js';
import { SALES_DOCUMENT_KIND } from '../../sales/constants.js';

export interface GajiPageProps {
  readonly now: () => number;
  /** Someone to show open, reached from another page. */
  readonly openUserId?: string | undefined;
  /** Where the page sits in Tim: its name as the title and the place above it. */
  readonly place?: { readonly title: string; readonly trail: readonly Crumb[] } | undefined;
}

type Task =
  | { readonly kind: 'none' }
  | { readonly kind: 'kasbon'; readonly userId: string | null }
  | { readonly kind: 'storeCommission'; readonly current: StoreRates }
  | { readonly kind: 'thrTerms'; readonly person: PayRow['person'] }
  | { readonly kind: 'bpjs'; readonly current: BpjsSettingRow };

export function GajiPage({ now, openUserId, place }: GajiPageProps): React.JSX.Element {
  const { board, can } = usePayBoard(now);
  const [, setReload] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(openUserId ?? null);
  useToastScope(selectedId);
  const [task, setTask] = useState<Task>({ kind: 'none' });
  // Done steps are said in a toast; the note is only kept where no toast is shown.
  const { note: notice, say: setNotice } = useDoneNote();
  const runtime = usePayRuntime();
  const tableRef = useRef<HTMLDivElement>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  const testId = 'pay.desk';
  const ready = board.status === 'ready' ? board.data : null;

  const unset = ready === null ? null : thrUnset(ready, can);

  const closePane = (): void => {
    setSelectedId(null);
    tableRef.current?.focus();
  };

  // F2 is for the person open, unless their page offers no kasbon (they left, or one waits).
  const openRow = ready?.rows.find((row) => row.person.id === selectedId);
  const kasbonFor =
    openRow !== undefined && !openRow.former && openRow.asked === 0 ? openRow.person.id : null;

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (overlayOpen()) return;
      if (event.key === 'F2' && can.givesKasbon) {
        event.preventDefault();
        setTask({ kind: 'kasbon', userId: kasbonFor });
      } else if (event.key === 'Escape' && selectedId !== null && !typingInField(event.target)) {
        closePane();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [selectedId, can.givesKasbon, kasbonFor]);

  const bpjsOn = ready?.bpjs?.on === true;
  const taxOn = ready?.taxOn === true;
  const bonusOn = ready?.rows.some((row) => (rowFigures(row)?.bonus ?? 0) > 0) === true;
  const month = ready?.month ?? '';
  const columns = useMemo(
    () => payColumns(can, { bpjsOn, taxOn, bonusOn }, month),
    [can, bpjsOn, taxOn, bonusOn, month],
  );
  const [view, setView] = useTableView('pay.people', () => tableView(NO_FACETS));
  const rows = useMemo(
    () => sortRows(ready?.rows ?? [], columns, view.sort),
    [ready, columns, view.sort],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid={testId}>
      <PageHeader
        title={place?.title ?? tpay('pay.place.title')}
        trail={place?.trail}
        trailLabel={t('core.nav.trail')}
        actions={
          <>
            {/* Set once and seldom changed, so they wait behind "Lainnya". */}
            {can.manage && ready !== null ? (
              <Menu
                trigger={
                  <Button
                    icon={Ellipsis}
                    label={tpay('pay.person.more')}
                    data-testid={`${testId}.more`}
                  />
                }
                items={[
                  {
                    key: 'setCommission',
                    label: tpay('pay.board.setCommission'),
                    onSelect: () =>
                      setTask({
                        kind: 'storeCommission',
                        current: { servisan: ready.storeCommission, sales: ready.salesCommission },
                      }),
                  },
                  ...(can.bpjs && ready.bpjs !== null
                    ? [
                        {
                          key: 'setBpjs',
                          label: tpay('pay.bpjs.setLink'),
                          onSelect: () => setTask({ kind: 'bpjs', current: ready.bpjs! }),
                        },
                      ]
                    : []),
                ]}
              />
            ) : null}
            {/* With a person open, their kasbon is given from their own pane (or F2). */}
            {can.givesKasbon && selectedId === null ? (
              <Button
                label={tpay('pay.board.giveKasbon')}
                variant="primary"
                icon={Plus}
                shortcut="F2"
                onClick={() => setTask({ kind: 'kasbon', userId: null })}
                data-testid={`${testId}.giveKasbon`}
              />
            ) : null}
          </>
        }
      />
      <div className="flex min-h-0 flex-1 flex-col @container">
        <div className={listPaneGrid(selectedId !== null)}>
          <div className="flex min-h-0 min-w-0 flex-col">
            {notice === null || selectedId !== null ? null : (
              <div className="px-6 pb-3">
                <Banner
                  tone="success"
                  message={notice}
                  onDismiss={() => setNotice(null)}
                  dismissLabel={t('core.action.close')}
                />
              </div>
            )}
            {ready !== null && can.view ? (
              <div className="flex flex-col gap-1 px-6 pt-1">
                <h2
                  className="text-heading font-semibold text-text"
                  data-testid={`${testId}.month`}
                >
                  {tpay('pay.board.heading', { month: monthText(ready.month) })}
                </h2>
                <p className="flex flex-wrap items-center gap-x-4 text-body text-text-muted">
                  <span className="whitespace-nowrap" data-testid={`${testId}.rate`}>
                    {storeCommissionLine(ready)}
                  </span>
                  {monthDuesLine(ready) === null ? null : (
                    <span data-testid={`${testId}.dues`}>{monthDuesLine(ready)}</span>
                  )}
                  {unset === null ? null : (
                    <span
                      className="inline-flex items-center gap-1 whitespace-nowrap"
                      data-testid={`${testId}.thrUnset`}
                    >
                      {unset.line}
                      <Button
                        label={tpay('pay.thr.setShort')}
                        variant="text"
                        size="sm"
                        edge="end"
                        onClick={() => setTask({ kind: 'thrTerms', person: unset.first.person })}
                        data-testid={`${testId}.setThr`}
                      />
                    </span>
                  )}
                </p>
              </div>
            ) : null}
            <TableFrame
              view={view}
              onViewChange={setView}
              rows={rows}
              total={rows.length}
              // A store's staff fit on one page.
              paged={false}
              loading={board.status === 'loading'}
              columns={columns}
              lockedColumns={['person', 'toPay']}
              getRowId={(row) => row.person.id}
              filtered={false}
              download={
                ready === null
                  ? null
                  : listDownload(paySheet(ready.month, can, { bpjsOn, taxOn }), () =>
                      Promise.resolve(rows),
                    )
              }
              onResetFilters={() => undefined}
              selectedId={selectedId}
              onSelect={(row) => {
                setNotice(null);
                setSelectedId(row.person.id);
              }}
              onActivate={() => paneRef.current?.querySelector<HTMLElement>('section')?.focus()}
              bodyRef={tableRef}
              empty={
                <StatePanel
                  icon={Users}
                  title={tpay('pay.board.empty')}
                  hint={tpay('pay.board.emptyBody')}
                />
              }
              problem={
                board.status === 'unauthorized' || board.status === 'error' ? (
                  <QueryPanel query={board} onRetry={() => setReload((n) => n + 1)}>
                    {() => null}
                  </QueryPanel>
                ) : undefined
              }
              label={tpay('pay.place.title')}
              testId={`${testId}.table`}
            />
          </div>
          {selectedId === null ? null : (
            <div ref={paneRef} className={LIST_PANE}>
              <PersonPane
                key={selectedId}
                userId={selectedId}
                now={now}
                onClose={closePane}
                notice={notice}
                onNotice={setNotice}
              />
            </div>
          )}
        </div>
      </div>
      {task.kind === 'kasbon' ? (
        <KasbonDialog
          userId={task.userId}
          onClose={() => setTask({ kind: 'none' })}
          onDone={(outcome, given) => {
            setTask({ kind: 'none' });
            setNotice(kasbonDone(outcome, given.amount, runtime.nameOf(given.userId) ?? ''));
          }}
        />
      ) : task.kind === 'thrTerms' ? (
        <ThrTermsDialog
          userId={task.person.id}
          name={task.person.name}
          terms={null}
          now={now()}
          onClose={() => setTask({ kind: 'none' })}
          onDone={() => {
            setTask({ kind: 'none' });
            setNotice(tpay('pay.thr.done', { name: nameWhole(task.person.name) }));
          }}
        />
      ) : task.kind === 'storeCommission' ? (
        <StoreCommissionDialog
          current={task.current}
          onClose={() => setTask({ kind: 'none' })}
          onDone={() => {
            setTask({ kind: 'none' });
            setNotice(tpay('pay.storeCommission.done'));
          }}
        />
      ) : null}
      {task.kind === 'bpjs' ? (
        <BpjsDialog
          current={task.current}
          onClose={() => setTask({ kind: 'none' })}
          onDone={() => {
            setTask({ kind: 'none' });
            setNotice(tpay('pay.bpjs.done'));
          }}
        />
      ) : null}
    </div>
  );
}

type Column = ColumnDef<PayRow, unknown>;

const NO_FACETS: Readonly<Record<string, never>> = {};

/** The people in the order the headers chose, by each column's own value; else as the read gave. */
function sortRows(
  rows: readonly PayRow[],
  columns: readonly Column[],
  sort: ColumnSort | null,
): readonly PayRow[] {
  if (sort === null) return rows;
  const column = columns.find((candidate) => candidate.id === sort.column);
  if (column === undefined || !('accessorFn' in column)) return rows;
  const value = (row: PayRow, index: number): unknown => column.accessorFn(row, index);
  const keyed = rows.map((row, index) => ({ row, key: value(row, index) }));
  keyed.sort((a, b) => {
    const order =
      typeof a.key === 'string' && typeof b.key === 'string'
        ? a.key.localeCompare(b.key, 'id')
        : Number(a.key) - Number(b.key);
    return sort.descending ? -order : order;
  });
  return keyed.map((entry) => entry.row);
}

function payColumns(
  can: PayAbilities,
  /** What the month has a column for: one of nothing would be dashes all down. */
  {
    bpjsOn,
    taxOn,
    bonusOn,
  }: { readonly bpjsOn: boolean; readonly taxOn: boolean; readonly bonusOn: boolean },
  /** The month the page is open on: a row for another one names it. */
  month: string,
): Column[] {
  const money = (amount: number | null): React.JSX.Element => (
    <span className="tabular whitespace-nowrap text-body text-text">
      {amount === null ? '–' : formatMoney(amount)}
    </span>
  );
  return [
    {
      id: 'person',
      accessorFn: (row) => row.person.name,
      header: tpay('pay.desk.col.person'),
      meta: { track: 'minmax(180px, 2fr)' },
      cell: ({ row: { original: row } }) => (
        <span className="flex min-w-0 flex-col">
          {row.former ? (
            // Someone who left is marked beside their name; the chip wraps under a long one.
            <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <OverflowText
                text={row.person.name}
                className="min-w-0 text-body font-semibold text-text"
              />
              <span className="flex" data-testid={`pay.desk.table.former.${row.person.id}`}>
                <Chip label={tpay('pay.board.former')} icon={UserX} />
              </span>
            </span>
          ) : (
            <OverflowText text={row.person.name} className="text-body font-semibold text-text" />
          )}
          {can.view && otherMonth(month, row) !== null ? (
            <span className="text-small text-text-muted">{monthText(row.month)}</span>
          ) : null}
          {row.paidThisMonth ? (
            <span className="mt-1 flex" data-testid={`pay.desk.table.paid.${row.person.id}`}>
              <Chip label={tpay('pay.board.paid')} icon={Check} tone="success" />
            </span>
          ) : null}
          {can.view && thrLine(row.thrDue) !== null ? (
            <span
              className="mt-1 text-small font-semibold text-warning"
              data-testid={`pay.desk.table.thr.${row.person.id}`}
            >
              {thrLine(row.thrDue)}
            </span>
          ) : null}
          {/* The amount is in the open person's banner; the row only says one waits. */}
          {row.asked > 0 ? (
            <span className="mt-1 flex" data-testid={`pay.desk.table.asked.${row.person.id}`}>
              <Chip label={tpay('pay.board.askedChip')} icon={Clock} tone="warning" />
            </span>
          ) : row.refused ? (
            <span className="mt-1 flex" data-testid={`pay.desk.table.refused.${row.person.id}`}>
              <Chip label={tpay('pay.board.refusedChip')} icon={CircleX} tone="danger" />
            </span>
          ) : null}
        </span>
      ),
    },
    ...(can.view
      ? ([
          {
            id: 'salary',
            accessorFn: (row) => rowFigures(row)?.salary ?? -1,
            header: tpay('pay.desk.col.salary'),
            meta: { track: 'minmax(140px, 1fr)', align: 'end', fold: 2 },
            cell: ({ row: { original: row } }) => {
              const figures = rowFigures(row);
              // Whoever sets salaries reads the next step here; the row opens the person's pane.
              return figures === null ? (
                can.manage ? (
                  <span className="text-body font-semibold text-primary">
                    {tpay('pay.person.setTerms')}
                  </span>
                ) : (
                  <span className="text-body text-text-muted">{tpay('pay.board.noTerms')}</span>
                )
              ) : (
                money(figures.salary)
              );
            },
          },
          // The parts of "Akan dibayar", so each row adds up; a paid month shows what it paid.
          {
            id: 'commission',
            accessorFn: (row) => rowFigures(row)?.commission ?? -1,
            header: tpay('pay.desk.col.commission'),
            meta: { track: 'minmax(120px, 1fr)', align: 'end', fold: 2 },
            cell: ({ row: { original: row } }) => {
              const commission = rowFigures(row)?.commission ?? 0;
              return money(commission === 0 ? null : commission);
            },
          },
          ...(bonusOn
            ? ([
                {
                  id: 'bonus',
                  accessorFn: (row) => rowFigures(row)?.bonus ?? -1,
                  header: tpay('pay.desk.col.bonus'),
                  meta: { track: 'minmax(110px, 1fr)', align: 'end', fold: 2 },
                  cell: ({ row: { original: row } }) => {
                    const bonus = rowFigures(row)?.bonus ?? 0;
                    return money(bonus === 0 ? null : bonus);
                  },
                },
              ] satisfies Column[])
            : []),
          ...(bpjsOn
            ? ([
                {
                  id: 'bpjs',
                  accessorFn: (row) => rowFigures(row)?.bpjs ?? -1,
                  header: tpay('pay.desk.col.bpjs'),
                  meta: { track: 'minmax(120px, 1fr)', align: 'end', fold: 2 },
                  cell: ({ row: { original: row } }) => {
                    const bpjs = rowFigures(row)?.bpjs ?? 0;
                    return money(bpjs === 0 ? null : -bpjs);
                  },
                },
              ] satisfies Column[])
            : []),
          ...(taxOn
            ? ([
                {
                  id: 'pph21',
                  accessorFn: (row) => rowFigures(row)?.pph21 ?? 0,
                  header: tpay('pay.desk.col.pph21'),
                  meta: { track: 'minmax(110px, 1fr)', align: 'end', fold: 2 },
                  cell: ({ row: { original: row } }) => {
                    const pph21 = rowFigures(row)?.pph21 ?? 0;
                    return money(pph21 === 0 ? null : -pph21);
                  },
                },
              ] satisfies Column[])
            : []),
        ] satisfies Column[])
      : []),
    // Kasbon, only for who sees it: a bookkeeper's jabatan may see salaries without it, and holds none.
    ...(can.view && can.kasbon
      ? ([
          {
            id: 'deduction',
            accessorFn: (row) => rowFigures(row)?.deduction ?? -1,
            header: tpay('pay.desk.col.deduction'),
            meta: { track: 'minmax(120px, 1fr)', align: 'end', fold: 2 },
            cell: ({ row: { original: row } }) => {
              const deduction = rowFigures(row)?.deduction ?? 0;
              return money(deduction === 0 ? null : -deduction);
            },
          },
        ] satisfies Column[])
      : []),
    ...(can.kasbon
      ? ([
          {
            id: 'kasbon',
            accessorFn: (row) => row.kasbon?.balance ?? 0,
            header: tpay('pay.desk.col.kasbon'),
            // Not part of this month's sum, so the first to give way.
            meta: { track: 'minmax(130px, 1fr)', align: 'end', fold: 1 },
            cell: ({ row: { original: row } }) => {
              const balance = row.kasbon?.balance ?? 0;
              if (balance >= 0) return money(balance === 0 ? null : balance);
              return (
                <span
                  className="flex flex-col items-end"
                  data-testid={`pay.desk.table.overpaid.${row.person.id}`}
                >
                  {money(-balance)}
                  {/* Theirs to get back, not a debt like the figures above and under it. */}
                  <span className="whitespace-nowrap text-small font-semibold text-warning">
                    {tpay('pay.desk.overpaid')}
                  </span>
                </span>
              );
            },
          },
        ] satisfies Column[])
      : []),
    ...(can.view
      ? ([
          {
            id: 'toPay',
            accessorFn: (row) => takeHome(row) ?? -1,
            header: tpay('pay.desk.col.toPay'),
            meta: { track: 'minmax(150px, 1fr)', align: 'end' },
            cell: ({ row: { original: row } }) => (
              <span
                className="flex justify-end"
                data-testid={`pay.desk.table.toPay.${row.person.id}`}
              >
                {takeHome(row) === null && row.salary !== null && row.kasbon === null ? (
                  // Who does not see kasbon cannot know the installment that comes off it: the
                  // figure shows once the month is paid.
                  <span className="whitespace-nowrap text-body text-text-muted">
                    {tpay('pay.person.unpaid')}
                  </span>
                ) : (
                  <span className="tabular whitespace-nowrap text-body font-semibold text-text">
                    {takeHome(row) === null ? '–' : formatMoney(takeHome(row)!)}
                  </span>
                )}
              </span>
            ),
          },
        ] satisfies Column[])
      : []),
  ];
}

// ── one person ─────────────────────────────────────────────────────────────────────────────────

type PersonTask =
  | { readonly kind: 'none' }
  | { readonly kind: 'kasbon' }
  | { readonly kind: 'repay'; readonly balance: number }
  | { readonly kind: 'payout'; readonly statement: PayStatement; readonly at: number }
  | { readonly kind: 'terms'; readonly statement: PayStatement }
  | { readonly kind: 'adjust'; readonly owed: number }
  | { readonly kind: 'cut'; readonly kasbon: KasbonStatement }
  | {
      readonly kind: 'taxOpening';
      readonly ask: TaxOpeningAsk;
      readonly bpjs: BpjsTerms | null;
    }
  | { readonly kind: 'thrTerms'; readonly terms: ThrTerms | null }
  | { readonly kind: 'thr'; readonly due: ThrDue; readonly statement: PayStatement }
  | { readonly kind: 'bonus'; readonly statement: PayStatement }
  | { readonly kind: 'undo'; readonly undo: PayUndo };

function PersonPane({
  userId,
  now,
  onClose,
  notice,
  onNotice,
}: {
  readonly userId: string;
  readonly now: () => number;
  readonly onClose: () => void;
  readonly notice: string | null;
  readonly onNotice: (notice: string | null) => void;
}): React.JSX.Element {
  const {
    pay,
    can,
    name,
    former,
    setsTerms,
    setsThr,
    waiting,
    refused,
    offersKasbon,
    withdraw,
    askWithdraw,
  } = usePersonPay(userId, now);
  const askedText = useAskedText();
  const [, setReload] = useState(0);
  const [task, setTask] = useState<PersonTask>({ kind: 'none' });
  const testId = 'pay.desk.person';
  const title = name ?? tpay('pay.place.title');
  const statement =
    pay.status === 'ready' && pay.data.kind === 'statement' ? pay.data.statement : null;
  const kasbon = pay.status === 'ready' ? kasbonOf(pay.data) : null;
  const over = kasbonOverNotice(userId, kasbon, can);
  const paySlip = usePaySlip(statement);
  const payable = statement !== null && can.pay && monthPayable(statement);
  const close = (): void => setTask({ kind: 'none' });
  const done = (message: string): void => {
    setTask({ kind: 'none' });
    onNotice(message);
  };
  // The rarer moves wait behind "Lainnya": commission by hand and every correction.
  const more = [
    ...(kasbon !== null && kasbon.balance > 0 && can.manage
      ? [
          {
            key: 'cut',
            label: tpay('pay.kasbon.cutTitle'),
            onSelect: () => setTask({ kind: 'cut', kasbon }),
          },
        ]
      : []),
    ...(statement !== null && can.manage
      ? [
          {
            key: 'adjust',
            label: tpay('pay.person.adjust'),
            onSelect: () => setTask({ kind: 'adjust', owed: statement.commission.owed }),
          },
        ]
      : []),
    ...(statement !== null && can.manage && statement.taxOpening !== null
      ? [
          {
            key: 'taxOpening',
            label: tpay('pay.taxOpening.title'),
            onSelect: () =>
              setTask({
                kind: 'taxOpening',
                ask: statement.taxOpening!,
                bpjs: statement.bpjsOn ? statement.bpjsTerms : null,
              }),
          },
        ]
      : []),
    // Near its deadline the THR has a button of its own on the page.
    ...(statement !== null &&
    can.manage &&
    thrPayable(statement.thrDue, now()) &&
    !statement.thrDue.remind
      ? [
          {
            key: 'thr',
            label: tpay('pay.thr.pay'),
            onSelect: () => setTask({ kind: 'thr', due: statement.thrDue!, statement }),
          },
        ]
      : []),
    ...(statement !== null && setsThr && statement.thrTerms !== null
      ? [
          {
            key: 'thrTerms',
            label: tpay('pay.thr.change'),
            onSelect: () => setTask({ kind: 'thrTerms', terms: statement.thrTerms }),
          },
        ]
      : []),
    ...(statement !== null && can.pay
      ? statement.unpaid.map((unpaid) => ({
          key: `payMonth.${unpaid.month}`,
          label: tpay('pay.person.payMonth', { month: monthText(unpaid.month) }),
          onSelect: () =>
            setTask({ kind: 'payout', statement: statementFor(statement, unpaid), at: now() }),
        }))
      : []),
    ...correctionsOf(userId, statement, kasbon, can).map((item, index) => ({
      key: item.key,
      label: item.label,
      tone: 'danger' as const,
      separated: index === 0 && statement !== null && can.manage,
      onSelect: () => setTask({ kind: 'undo', undo: item.undo }),
    })),
  ];
  const asked = waiting[0];

  return (
    <section
      aria-label={title}
      data-testid={testId}
      tabIndex={-1}
      className="flex min-h-0 flex-1 flex-col border-l border-border bg-surface focus:outline-none"
    >
      <header className="flex flex-col gap-4 border-b border-border px-6 pb-4 pt-4">
        <div className="flex items-start gap-2">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
            <h2 className="min-w-0 text-title font-bold text-text">{title}</h2>
            {former ? (
              <span className="flex" data-testid={`${testId}.former`}>
                <Chip label={tpay('pay.board.former')} icon={UserX} />
              </span>
            ) : null}
          </div>
          {more.length === 0 ? null : (
            <Menu
              trigger={
                <Button
                  size="sm"
                  icon={Ellipsis}
                  label={tpay('pay.person.more')}
                  data-testid={`${testId}.more`}
                />
              }
              items={more}
            />
          )}
          <IconButton
            icon={X}
            label={tpay('pay.desk.close')}
            className="-mr-2 shrink-0"
            onClick={onClose}
            data-testid={`${testId}.close`}
          />
        </div>
        {payable || offersKasbon ? (
          <div className="flex flex-wrap items-center gap-2">
            {payable ? (
              <Button
                // The month is the payout's heading; on the button it wrapped the dock at a large font.
                label={tpay('pay.person.pay')}
                variant="primary"
                icon={HandCoins}
                onClick={() => setTask({ kind: 'payout', statement, at: now() })}
                data-testid={`${testId}.pay`}
              />
            ) : (
              <Button
                label={tpay('pay.board.giveKasbon')}
                variant="primary"
                icon={Plus}
                onClick={() => setTask({ kind: 'kasbon' })}
                data-testid={`${testId}.kasbon`}
              />
            )}
          </div>
        ) : null}
        {asked !== undefined || refused === null ? null : (
          <div data-testid={`${testId}.refused`}>
            <Banner tone="danger" message={refusedText(refused)} />
          </div>
        )}
        {asked === undefined ? null : (
          <div data-testid={`${testId}.asked`}>
            <Banner
              tone="warning"
              icon={Clock}
              message={askedText(
                asked.requestedBy,
                waiting.reduce((sum, row) => sum + row.amount, 0),
              )}
              // Whoever asked takes it back here, under the words, when it is no longer needed.
              footer={
                askWithdraw === undefined ? undefined : (
                  <Button
                    label={ta('approvals.action.withdraw')}
                    variant="dangerText"
                    size="sm"
                    edge="start"
                    onClick={askWithdraw}
                    data-testid={`${testId}.withdraw`}
                  />
                )
              }
            />
          </div>
        )}
        <ActionError errorCode={withdraw.runner.errorCode} onDismiss={withdraw.runner.clearError} />
        <ConfirmDialog
          open={withdraw.confirming !== null}
          title={withdraw.copy.title}
          message={withdraw.copy.message}
          confirmLabel={withdraw.copy.confirm}
          cancelLabel={t('core.action.back')}
          closeLabel={t('core.action.close')}
          destructive
          onConfirm={withdraw.confirm}
          onCancel={withdraw.cancel}
          testId={`${testId}.withdrawConfirm`}
        />
      </header>
      <div className="min-h-0 flex-1 scroll-pane-6">
        <div className="flex flex-col gap-8 pb-10 pt-4">
          {notice === null ? null : (
            <Banner
              tone="success"
              message={notice}
              onDismiss={() => onNotice(null)}
              dismissLabel={t('core.action.close')}
            />
          )}
          <QueryPanel query={pay} onRetry={() => setReload((n) => n + 1)}>
            {() => (
              <>
                {over === null ? null : (
                  <div data-testid={`${testId}.kasbonOver`}>
                    <Banner
                      tone="warning"
                      message={over.message}
                      footer={
                        over.undo === null || over.label === null ? undefined : (
                          <Button
                            label={over.label}
                            variant="text"
                            size="sm"
                            edge="start"
                            onClick={() => {
                              if (over.undo !== null) setTask({ kind: 'undo', undo: over.undo });
                            }}
                            data-testid={`${testId}.kasbonOver.action`}
                          />
                        )
                      }
                    />
                  </div>
                )}
                {statement === null ? null : (
                  <Summary
                    statement={statement}
                    onTerms={setsTerms ? () => setTask({ kind: 'terms', statement }) : undefined}
                    onSlip={paySlip.open}
                    testId={testId}
                  />
                )}
                {statement === null || !showsExtras(statement, can) ? null : (
                  <Extras
                    statement={statement}
                    onSet={setsThr ? () => setTask({ kind: 'thrTerms', terms: null }) : undefined}
                    onThr={
                      can.manage && thrPayable(statement.thrDue, now())
                        ? () =>
                            setTask({
                              kind: 'thr',
                              due: statement.thrDue!,
                              statement,
                            })
                        : undefined
                    }
                    onBonus={can.manage ? () => setTask({ kind: 'bonus', statement }) : undefined}
                    testId={`${testId}.extras`}
                  />
                )}
                {statement === null ? null : (
                  <Servisan statement={statement} testId={`${testId}.servisan`} />
                )}
                {statement === null ? null : (
                  <Sales statement={statement} testId={`${testId}.sales`} />
                )}
                {kasbon === null ? null : (
                  <KasbonHistory
                    kasbon={kasbon}
                    onKasbon={
                      payable && offersKasbon ? () => setTask({ kind: 'kasbon' }) : undefined
                    }
                    onRepay={
                      can.givesKasbon
                        ? () => setTask({ kind: 'repay', balance: kasbon.balance })
                        : undefined
                    }
                    testId={`${testId}.kasbon`}
                  />
                )}
                {statement === null ? null : (
                  <TaxYear statement={statement} testId={`${testId}.taxYear`} />
                )}
                {statement === null ? null : (
                  <Payouts
                    statement={statement}
                    onSlip={paySlip.open}
                    testId={`${testId}.payouts`}
                  />
                )}
              </>
            )}
          </QueryPanel>
        </div>
      </div>
      {paySlip.slip === null ? null : <PaySlipDialog slip={paySlip.slip} />}
      {task.kind === 'kasbon' ? (
        <KasbonDialog
          userId={userId}
          onClose={close}
          onDone={(outcome, given) => done(kasbonDone(outcome, given.amount, title))}
        />
      ) : task.kind === 'repay' ? (
        <RepayDialog
          userId={userId}
          balance={task.balance}
          onClose={close}
          onDone={() => done(tpay('pay.repay.doneFor', { name: nameWhole(title) }))}
        />
      ) : task.kind === 'payout' ? (
        <PayMonthDialog
          key={task.statement.month}
          onPayInstead={(earlier) => setTask({ ...task, statement: earlier })}
          statement={task.statement}
          name={title}
          at={task.at}
          onClose={close}
          onDone={() =>
            done(
              tpay('pay.payout.doneFor', {
                month: monthText(task.statement.month),
                name: nameWhole(title),
              }),
            )
          }
        />
      ) : task.kind === 'terms' ? (
        <TermsDialog
          userId={userId}
          name={title}
          statement={task.statement}
          onClose={close}
          onDone={() => done(tpay('pay.terms.done', { name: title }))}
        />
      ) : task.kind === 'adjust' ? (
        <AdjustDialog
          userId={userId}
          name={title}
          owed={task.owed}
          onClose={close}
          onDone={() => done(tpay('pay.adjust.done'))}
        />
      ) : task.kind === 'taxOpening' ? (
        <TaxOpeningDialog
          userId={userId}
          name={title}
          ask={task.ask}
          bpjs={task.bpjs}
          onClose={close}
          onDone={() => done(tpay('pay.taxOpening.done'))}
        />
      ) : task.kind === 'cut' ? (
        <KasbonCutDialog
          userId={userId}
          name={title}
          kasbon={task.kasbon}
          onClose={close}
          onDone={() => done(tpay('pay.kasbon.cutDone'))}
        />
      ) : task.kind === 'thrTerms' ? (
        <ThrTermsDialog
          userId={userId}
          name={title}
          terms={task.terms}
          now={now()}
          onClose={close}
          onDone={() => done(tpay('pay.thr.done', { name: nameWhole(title) }))}
        />
      ) : task.kind === 'thr' ? (
        <PayThrDialog
          statement={task.statement}
          name={title}
          due={task.due}
          onClose={close}
          onDone={() => done(tpay('pay.thr.doneFor', { name: nameWhole(title) }))}
        />
      ) : task.kind === 'bonus' ? (
        <BonusDialog
          statement={task.statement}
          name={title}
          onClose={close}
          onDone={(when) =>
            done(
              tpay(when === 'now' ? 'pay.bonus.doneNow' : 'pay.bonus.doneLater', {
                name: nameWhole(title),
                month: monthText(nextPayMonth(task.statement)),
              }),
            )
          }
        />
      ) : task.kind === 'undo' ? (
        <UndoDialog
          undo={task.undo}
          name={title}
          onClose={close}
          onDone={() =>
            done(tpay(task.undo.kind === 'writeOff' ? 'pay.undo.writtenOff' : 'pay.undo.done'))
          }
        />
      ) : null}
    </section>
  );
}

/**
 * The month at the top: what it pays (or paid), big, then what that is made of. Once paid, when
 * and from where; before, what paying now would pay.
 */
function Summary({
  statement,
  onTerms,
  onSlip,
  own = false,
  testId,
}: {
  readonly statement: PayStatement;
  readonly onTerms?: (() => void) | undefined;
  /** Opens the paid month's "Slip gaji"; absent where this device makes no paper. */
  readonly onSlip: PaySlipActions['open'];
  /** Read by the person themselves ("Gaji saya"). */
  readonly own?: boolean;
  readonly testId: string;
}): React.JSX.Element {
  const accountName = usePayAccountNames();
  const month = monthText(statement.month);
  const figures = monthFigures(statement);
  const less = salaryLessText(statement);
  const paid = monthPayout(statement);
  const before = commissionBeforeText(statement);
  return (
    <Section
      title={tpay(own && paid === null ? 'pay.person.ownMonth' : 'pay.person.month', { month })}
      action={
        onTerms === undefined || figures === null ? undefined : (
          <Button
            label={tpay('pay.person.setTerms')}
            variant="text"
            edge="end"
            onClick={onTerms}
            data-testid={`${testId}.setTerms`}
          />
        )
      }
      testId={`${testId}.summary`}
    >
      {figures === null ? (
        <div className="flex flex-col items-start gap-3">
          <p className="text-body text-text-muted" data-testid={`${testId}.salary`}>
            {tpay('pay.board.noTerms')}
          </p>
          {onTerms === undefined ? null : (
            <Button
              label={tpay('pay.person.setTerms')}
              variant="primary"
              onClick={onTerms}
              data-testid={`${testId}.setTerms`}
            />
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex items-end justify-between gap-4">
            <div className="flex flex-col gap-1">
              <span
                className="tabular text-title font-bold text-text"
                data-testid={`${testId}.total`}
              >
                {formatMoney(figures.paid)}
              </span>
              {paid !== null ? (
                <span className="text-small text-text-muted" data-testid={`${testId}.paidOn`}>
                  {tpay('pay.person.paidOn', {
                    time: whenInText(paid.createdAt),
                    account: accountName(paid.account),
                  })}
                </span>
              ) : own ? null : (
                <span className="text-small text-text-muted">
                  {tpay(monthPayable(statement) ? 'pay.person.unpaid' : 'pay.person.nothingDue')}
                </span>
              )}
            </div>
            {paid === null || onSlip === undefined ? null : (
              <Button
                label={tpay('pay.slip.open')}
                variant="text"
                edge="end"
                onClick={() => onSlip(paid)}
                data-testid={`${testId}.slip`}
              />
            )}
          </div>
          <div className="flex flex-col gap-1 rounded-sm bg-surface-alt p-3">
            <AmountLine
              label={tpay(less === null ? 'pay.person.salary' : 'pay.payout.salary')}
              value={formatMoney(figures.salary)}
              testId={`${testId}.salary`}
            />
            {less === null ? null : <p className="-mt-1 text-small text-text-muted">{less}</p>}
            {statement.percent === null && figures.commission === 0 ? null : (
              <div className="flex items-baseline justify-between gap-4">
                <span className="flex min-w-0 flex-col">
                  <span className="text-body text-text-muted">{tpay('pay.person.rate')}</span>
                  <span className="text-small text-text-muted">{rateText(statement, own)}</span>
                </span>
                <span
                  className="tabular whitespace-nowrap text-body text-text"
                  data-testid={`${testId}.owed`}
                >
                  {formatMoney(figures.commission)}
                </span>
              </div>
            )}
            {figures.bonus === 0 ? null : (
              <AmountLine
                label={tpay('pay.person.bonus')}
                value={formatMoney(figures.bonus)}
                testId={`${testId}.bonus`}
              />
            )}
            {figures.bpjs === 0 && figures.bpjsStore === 0 ? null : (
              <div className="flex items-baseline justify-between gap-4">
                <span className="flex min-w-0 flex-col">
                  <span className="text-body text-text-muted">{tpay('pay.person.bpjs')}</span>
                  <span className="text-small text-text-muted">
                    {tpay('pay.person.bpjsStore', { amount: formatMoney(figures.bpjsStore) })}
                  </span>
                </span>
                <span
                  className="tabular whitespace-nowrap text-body text-text"
                  data-testid={`${testId}.bpjs`}
                >
                  {formatMoney(-figures.bpjs)}
                </span>
              </div>
            )}
            {figures.pph21 === 0 ? null : (
              <AmountLine
                label={tpay(figures.pph21 < 0 ? 'pay.person.pph21Refund' : 'pay.person.pph21')}
                value={formatMoney(-figures.pph21)}
                testId={`${testId}.pph21`}
              />
            )}
            {figures.deduction === 0 ? null : (
              <AmountLine
                label={tpay('pay.person.deduction')}
                value={formatMoney(-figures.deduction)}
                testId={`${testId}.deduction`}
              />
            )}
          </div>
          {before === null ? null : (
            <p className="text-small text-text-muted" data-testid={`${testId}.before`}>
              {before}
            </p>
          )}
        </div>
      )}
    </Section>
  );
}

/** A line of history: what happened, by whom and when, and its amount; cancelled ones struck. */
function HistoryLine({
  label,
  action,
  who,
  at,
  note = null,
  amount,
  voided,
  children,
  testId,
}: {
  readonly label: string;
  /** What opens from this line, beside its label. */
  readonly action?: React.ReactNode;
  /** From where and by whom; when it happened sits at the end of the same line. */
  readonly who: string;
  readonly at: number;
  readonly note?: string | null | undefined;
  readonly amount: number;
  readonly voided: string | null;
  readonly children?: React.ReactNode;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <li
      className="flex flex-col gap-1 border-b border-border py-3 last:border-b-0"
      data-testid={testId}
    >
      <span className="flex items-baseline gap-4">
        <span
          className={
            voided === null
              ? 'min-w-0 text-body font-semibold text-text'
              : 'min-w-0 text-body font-semibold text-text-muted line-through'
          }
        >
          {label}
        </span>
        {action}
        <span
          className={
            voided === null
              ? 'tabular ml-auto shrink-0 whitespace-nowrap text-body text-text'
              : 'tabular ml-auto shrink-0 whitespace-nowrap text-body text-text-muted line-through'
          }
        >
          {formatMoney(amount)}
        </span>
      </span>
      {children}
      <span className="flex items-baseline justify-between gap-4 text-small text-text-muted">
        <span className="min-w-0">{who}</span>
        <span className="tabular shrink-0 whitespace-nowrap">{whenText(at)}</span>
      </span>
      {note === null ? null : <span className="text-small text-text-muted">{note}</span>}
      {voided === null ? null : (
        <span className="text-small text-text-muted">
          {tpay('pay.person.voided', { reason: voided })}
        </span>
      )}
    </li>
  );
}

function KasbonHistory({
  kasbon,
  onKasbon,
  onRepay,
  hideEmpty = false,
  testId,
}: {
  readonly kasbon: KasbonStatement;
  /** Giving one from here, when the pane's own action is the payout. */
  readonly onKasbon?: (() => void) | undefined;
  readonly onRepay?: (() => void) | undefined;
  /** Leave the section out when there was never a kasbon ("Gaji saya"). */
  readonly hideEmpty?: boolean;
  readonly testId: string;
}): React.JSX.Element | null {
  const by = useStaffName();
  const accountName = usePayAccountNames();
  const lines = kasbonLines(kasbon, READ_ONLY);
  // Nothing to read until a first kasbon, unless this is where one is given.
  if ((hideEmpty || onKasbon === undefined) && lines.length === 0 && kasbon.balance === 0)
    return null;
  const repay = kasbon.balance > 0 && onRepay !== undefined;
  return (
    <Section
      title={tpay('pay.person.kasbonTitle')}
      // The section's moves sit at the end of its title, so the facts under it keep their grid.
      action={
        onKasbon === undefined && !repay ? undefined : (
          <span className="text-button-end flex items-center gap-1">
            {repay ? (
              <Button
                label={tpay('pay.person.repay')}
                variant="text"
                onClick={onRepay}
                data-testid={`${testId}.repay`}
              />
            ) : null}
            {onKasbon === undefined ? null : (
              <Button
                label={tpay('pay.board.giveKasbon')}
                variant="text"
                onClick={onKasbon}
                data-testid={`${testId}.give`}
              />
            )}
          </span>
        )
      }
      testId={testId}
    >
      {kasbon.balance === 0 && lines.length === 0 ? (
        <p className="text-body text-text-muted" data-testid={`${testId}.balance`}>
          {tpay('pay.person.noKasbon')}
        </p>
      ) : (
        <div className="flex flex-col gap-3">
          {/* Two columns across the pane, as on the phone. */}
          <FactGrid>
            <Fact {...kasbonFact(kasbon.balance)} testId={`${testId}.balance`} />
            {kasbon.balance > 0 ? (
              <Fact
                label={tpay('pay.person.installment')}
                value={formatMoney(kasbon.installment)}
              />
            ) : null}
          </FactGrid>
          {lines.length === 0 ? null : (
            <ul data-testid={`${testId}.lines`}>
              {lines.map((line) =>
                line.kind === 'advance' ? (
                  <HistoryLine
                    key={line.row.id}
                    label={line.row.reason}
                    who={`${accountName(line.row.account)} · ${by(line.row.createdBy)}`}
                    at={line.row.createdAt}
                    amount={line.row.amount}
                    voided={line.row.voidReason}
                    testId={`${testId}.advance.${line.row.id}`}
                  />
                ) : (
                  <HistoryLine
                    key={line.row.id}
                    label={repaymentLabel(line.row, accountName)}
                    who={by(line.row.createdBy)}
                    at={line.row.createdAt}
                    // Paid back lowers what is owed: signed, so it never reads as more given.
                    amount={-line.row.amount}
                    voided={line.row.voidReason}
                    testId={`${testId}.repayment.${line.row.id}`}
                  />
                ),
              )}
            </ul>
          )}
        </div>
      )}
    </Section>
  );
}

/**
 * THR and bonus: the THR someone is to be paid next and by when, then each one given, newest first.
 * Near its deadline the THR is said to be due and is paid from here.
 */
function Extras({
  statement,
  onSet,
  onThr,
  onBonus,
  testId,
}: {
  readonly statement: PayStatement;
  /** Choosing the holiday the THR goes with, while none is. */
  readonly onSet?: (() => void) | undefined;
  readonly onThr?: (() => void) | undefined;
  readonly onBonus?: (() => void) | undefined;
  readonly testId: string;
}): React.JSX.Element {
  const by = useStaffName();
  const accountName = usePayAccountNames();
  const { thrDue: due, thrTerms, given } = statement;
  const facts = due === null ? null : thrFacts(due);
  const notice = thrLine(due);
  return (
    <Section
      title={tpay('pay.thr.title')}
      action={
        onBonus === undefined ? undefined : (
          <Button
            label={tpay('pay.bonus.give')}
            variant="text"
            edge="end"
            onClick={onBonus}
            data-testid={`${testId}.giveBonus`}
          />
        )
      }
      testId={testId}
    >
      <div className="flex flex-col gap-3">
        {thrTerms !== null || onSet === undefined ? null : (
          <div className="flex items-center gap-3">
            <p className="min-w-0 flex-1 text-body text-text-muted" data-testid={`${testId}.unset`}>
              {tpay('pay.thr.unset')}
            </p>
            <Button label={tpay('pay.thr.set')} onClick={onSet} data-testid={`${testId}.set`} />
          </div>
        )}
        {notice === null ? null : (
          <div data-testid={`${testId}.due`}>
            <Banner
              tone="warning"
              icon={Clock}
              message={notice}
              footer={
                onThr === undefined ? undefined : (
                  <Button
                    label={tpay('pay.thr.pay')}
                    variant="text"
                    size="sm"
                    edge="start"
                    onClick={onThr}
                    data-testid={`${testId}.payThr`}
                  />
                )
              }
            />
          </div>
        )}
        {facts === null ? null : notice === null ? (
          <p className="text-body text-text-muted" data-testid={`${testId}.next`}>
            {tpay('pay.thr.next', { holiday: facts.holiday })}
          </p>
        ) : (
          <p className="text-body text-text-muted" data-testid={`${testId}.basis`}>
            {facts.holiday} · {facts.basis}
          </p>
        )}
        {given.length === 0 ? null : (
          <ul data-testid={`${testId}.lines`}>
            {given.map((row) => (
              <HistoryLine
                key={row.id}
                label={extraLabel(row)}
                who={`${extraFrom(row, accountName)} · ${by(row.createdBy)}`}
                at={row.createdAt}
                note={row.kind === 'thr' ? row.note : null}
                amount={row.amount}
                voided={row.voidReason}
                testId={`${testId}.${row.id}`}
              />
            ))}
          </ul>
        )}
      </div>
    </Section>
  );
}

/** The most servisan shown before "Lihat semua". */
const SERVISAN_SHOWN = 5;

function Sales({
  statement,
  testId,
}: {
  readonly statement: PayStatement;
  readonly testId: string;
}): React.JSX.Element | null {
  const [all, setAll] = useState(false);
  // An empty list repeats the commission of nothing already in the breakdown.
  if (statement.sales.length === 0) return null;
  const newest = [...statement.sales].reverse();
  const shown = all ? newest : newest.slice(0, SERVISAN_SHOWN);
  return (
    <Section title={tpay('pay.person.sales')} testId={testId}>
      <ul data-testid={`${testId}.lines`}>
        {shown.map((row) => (
          <li
            key={row.saleId}
            className="border-b border-border py-2 last:border-b-0"
            data-testid={`${testId}.${row.saleId}`}
          >
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="flex items-baseline justify-between gap-4">
                <span className="min-w-0 text-body font-semibold text-text">
                  <RecordName
                    record={{ kind: SALES_DOCUMENT_KIND, id: row.saleId, at: row.earnedAt }}
                    name={keepCodeWhole(row.saleNumber)}
                    testId={`${testId}.${row.saleId}.open`}
                  />
                </span>
                {row.commission === null ? (
                  <Chip label={tpay('pay.person.waitingCost')} icon={Clock} tone="warning" />
                ) : (
                  <span className="tabular shrink-0 whitespace-nowrap text-body text-text">
                    {formatMoney(row.commission)}
                  </span>
                )}
              </span>
              <span className="flex items-baseline justify-between gap-4 text-small text-text-muted">
                <span className="flex min-w-0 flex-wrap gap-x-3">
                  <span className="whitespace-nowrap">
                    {tpay('pay.person.sold', { amount: formatMoney(row.revenue) })}
                  </span>
                  {row.goodsCost === null ? null : (
                    <span className="whitespace-nowrap">
                      {tpay('pay.person.profit', {
                        amount: formatMoney(row.revenue - row.goodsCost),
                      })}
                    </span>
                  )}
                </span>
                <span className="tabular shrink-0 whitespace-nowrap">{dayText(row.earnedAt)}</span>
              </span>
            </span>
          </li>
        ))}
      </ul>
      {all || newest.length <= SERVISAN_SHOWN ? null : (
        <div>
          <Button
            label={tpay('pay.person.showAll', { count: newest.length })}
            variant="text"
            className="-ml-2"
            onClick={() => setAll(true)}
            data-testid={`${testId}.all`}
          />
        </div>
      )}
    </Section>
  );
}

function Servisan({
  statement,
  testId,
}: {
  readonly statement: PayStatement;
  readonly testId: string;
}): React.JSX.Element | null {
  const [all, setAll] = useState(false);
  if (!showsServisan(statement)) return null;
  const newest = [...statement.servisan].reverse();
  const shown = all ? newest : newest.slice(0, SERVISAN_SHOWN);
  return (
    <Section title={tpay('pay.person.servisan')} testId={testId}>
      {statement.servisan.length === 0 ? (
        <p className="text-body text-text-muted">{tpay('pay.person.servisanEmpty')}</p>
      ) : (
        <ul data-testid={`${testId}.lines`}>
          {shown.map((row) => (
            <li
              key={row.ticketId}
              className="border-b border-border py-2 last:border-b-0"
              data-testid={`${testId}.${row.ticketId}`}
            >
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="flex items-baseline justify-between gap-4">
                  <span className="min-w-0 text-body font-semibold text-text">
                    <RecordName
                      record={{ kind: REPAIR_DOCUMENT_KIND, id: row.ticketId }}
                      name={deviceWhole(row.device)}
                      testId={`${testId}.${row.ticketId}.open`}
                    />
                  </span>
                  {row.commission === null ? null : (
                    <span className="tabular shrink-0 whitespace-nowrap text-body text-text">
                      {formatMoney(row.commission)}
                    </span>
                  )}
                </span>
                {row.commission === null ? (
                  <span className="flex">
                    <Chip label={tpay('pay.person.waitingPrice')} icon={Clock} tone="warning" />
                  </span>
                ) : null}
                <span className="flex items-baseline justify-between gap-4 text-small text-text-muted">
                  {/* Whole pieces that wrap between each other, so no line ends on a separator. */}
                  <span className="flex min-w-0 flex-wrap gap-x-3">
                    {[
                      keepCodeWhole(row.ticketNumber),
                      row.customer,
                      row.partCost === null
                        ? null
                        : tpay('pay.person.profit', {
                            amount: formatMoney(row.revenue - row.partCost),
                          }),
                    ]
                      .filter((part) => part !== null)
                      .map((part) => (
                        <span key={part} className="whitespace-nowrap">
                          {part}
                        </span>
                      ))}
                  </span>
                  <span className="tabular shrink-0 whitespace-nowrap">
                    {dayText(row.earnedAt)}
                  </span>
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {all || newest.length <= SERVISAN_SHOWN ? null : (
        <div>
          <Button
            label={tpay('pay.person.showAll', { count: newest.length })}
            variant="text"
            className="-ml-2"
            onClick={() => setAll(true)}
            data-testid={`${testId}.all`}
          />
        </div>
      )}
      {statement.adjustments.length === 0 ? null : (
        <div className="mt-4 flex flex-col gap-1">
          <h4 className="text-small font-semibold text-text-muted">
            {tpay('pay.person.adjustments')}
          </h4>
          <Adjustments statement={statement} testId={`${testId}.adjustments`} />
        </div>
      )}
    </Section>
  );
}

function Adjustments({
  statement,
  testId,
}: {
  readonly statement: PayStatement;
  readonly testId: string;
}): React.JSX.Element {
  const by = useStaffName();
  return (
    <ul data-testid={testId}>
      {statement.adjustments.map((row) => (
        <HistoryLine
          key={row.id}
          label={row.reason}
          who={by(row.createdBy)}
          at={row.createdAt}
          amount={row.amount}
          voided={row.voidReason}
          testId={`${testId}.${row.id}`}
        />
      ))}
    </ul>
  );
}

/** The year's PPh 21 so far, as the A1 slip reports it; nothing while no month was taxed. */
function TaxYear({
  statement,
  testId,
}: {
  readonly statement: PayStatement;
  readonly testId: string;
}): React.JSX.Element | null {
  if (statement.taxYear === null) return null;
  const settled = taxYearSettled(statement);
  return (
    <Section
      title={tpay('pay.taxYear.title', { year: statement.month.slice(0, 4) })}
      testId={testId}
    >
      <p className="mb-2 text-small text-text-muted">{taxYearNote(statement)}</p>
      <div className="flex flex-col gap-2" data-testid={`${testId}.lines`}>
        {taxYearLines(statement.taxYear, statement.ptkp, settled).map((line) => (
          <AmountLine
            key={line.key}
            label={line.label}
            value={formatMoney(line.amount)}
            strong={line.key === 'result'}
            testId={`${testId}.${line.key}`}
          />
        ))}
      </div>
    </Section>
  );
}

function Payouts({
  statement,
  onSlip,
  testId,
}: {
  readonly statement: PayStatement;
  readonly onSlip: PaySlipActions['open'];
  readonly testId: string;
}): React.JSX.Element | null {
  const by = useStaffName();
  const accountName = usePayAccountNames();
  // This month's payout is the summary at the top; the history is the months before it.
  const current = monthPayout(statement);
  const earlier = statement.payouts.filter((row) => row !== current);
  if (earlier.length === 0) return null;
  return (
    <Section title={tpay('pay.person.payouts')} testId={testId}>
      <ul data-testid={`${testId}.lines`}>
        {earlier.map((row) => (
          <HistoryLine
            key={row.id}
            label={monthText(row.month)}
            action={
              onSlip === undefined || row.voidReason !== null ? undefined : (
                <Button
                  label={tpay('pay.slip.open')}
                  variant="text"
                  size="sm"
                  onClick={() => onSlip(row)}
                  data-testid={`${testId}.${row.id}.slip`}
                />
              )
            }
            who={`${accountName(row.account)} · ${by(row.createdBy)}`}
            at={row.createdAt}
            note={row.note}
            amount={row.paid}
            voided={row.voidReason}
            testId={`${testId}.${row.id}`}
          >
            {payoutParts(row).map((part) => (
              <span key={part.key} className="flex justify-between gap-4 text-small">
                <span className="text-text-muted">{part.label}</span>
                <span className="tabular whitespace-nowrap text-text">
                  {formatMoney(part.amount)}
                </span>
              </span>
            ))}
          </HistoryLine>
        ))}
      </ul>
    </Section>
  );
}

/** The paid month's slip: saved as a PDF, or printed. */
function PaySlipDialog({
  slip,
}: {
  readonly slip: NonNullable<PaySlipActions['slip']>;
}): React.JSX.Element {
  return (
    <Dialog
      open
      onRequestClose={slip.close}
      title={slip.title}
      closeLabel={tpay('pay.desk.close')}
      size="sm"
      testId="pay.desk.slip"
      footer={
        <>
          {slip.pdf === null ? null : (
            <Button
              label={slip.pdf.label}
              busy={slip.busy}
              onClick={slip.pdf.make}
              data-testid="pay.desk.slip.pdf"
            />
          )}
          <Button
            label={tpay('pay.slip.print')}
            variant="primary"
            busy={slip.busy}
            onClick={slip.print}
            data-testid="pay.desk.slip.print"
          />
        </>
      }
    >
      <p
        role={slip.problem === null ? 'status' : 'alert'}
        className={slip.problem === null ? 'text-body text-text' : 'text-body text-danger'}
        data-testid="pay.desk.slip.said"
      >
        {slip.problem ?? slip.done ?? slip.hint}
      </p>
    </Dialog>
  );
}

/** What "Gaji saya" lets its reader do: read, nothing else. */
const READ_ONLY: PayAbilities = {
  view: true,
  kasbon: false,
  givesKasbon: false,
  pay: false,
  manage: false,
  bpjs: false,
};

/**
 * "Gaji saya" on the PC, from the person menu: what the month pays the signed-in person, the
 * commission they earned since their last payout, their kasbon and the months paid, read live from
 * the server. Nothing to change here.
 */
export function OwnPayDialog({
  now,
  onClose,
}: {
  readonly now: () => number;
  readonly onClose: () => void;
}): React.JSX.Element {
  const { pay, retry } = useOwnPay(now);
  const paySlip = usePaySlip(pay.status === 'ready' ? pay.data : null);
  const testId = 'pay.desk.own';
  return (
    <Dialog
      open
      onRequestClose={onClose}
      title={tpay('pay.own.title')}
      closeLabel={tpay('pay.desk.close')}
      size="lg"
      testId={testId}
    >
      {pay.status === 'loading' ? (
        <div className="flex justify-center py-12 text-text-muted">
          <LoaderCircle size={24} className="animate-spin" aria-label={t('core.status.loading')} />
        </div>
      ) : pay.status === 'ready' ? (
        <div className="flex flex-col gap-8">
          <Summary statement={pay.data} own onSlip={paySlip.open} testId={testId} />
          {pay.data.given.length === 0 ? null : (
            // What was given; a THR still to come is the owner's to decide and tell.
            <Extras statement={{ ...pay.data, thrDue: null }} testId={`${testId}.extras`} />
          )}
          <Servisan statement={pay.data} testId={`${testId}.servisan`} />
          <Sales statement={pay.data} testId={`${testId}.sales`} />
          {pay.data.kasbon === undefined ? null : (
            <KasbonHistory kasbon={pay.data.kasbon} hideEmpty testId={`${testId}.kasbon`} />
          )}
          <TaxYear statement={pay.data} testId={`${testId}.taxYear`} />
          <Payouts statement={pay.data} onSlip={paySlip.open} testId={`${testId}.payouts`} />
        </div>
      ) : (
        <StatePanel
          icon={CloudOff}
          tone={pay.status === 'failed' && pay.why === 'offline' ? 'neutral' : 'danger'}
          title={tpay(
            pay.status === 'failed' && pay.why === 'offline' ? 'pay.own.offline' : 'pay.own.failed',
          )}
          action={
            <Button
              label={tpay('pay.own.retry')}
              variant="secondary"
              onClick={retry}
              data-testid={`${testId}.retry`}
            />
          }
          testId={`${testId}.error`}
        />
      )}
      {paySlip.slip === null ? null : <PaySlipDialog slip={paySlip.slip} />}
    </Dialog>
  );
}
