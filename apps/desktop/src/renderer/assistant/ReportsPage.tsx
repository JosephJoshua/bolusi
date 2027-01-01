// Laporan on the PC (docs/product-scope.md, "Laporan and Pembukuan"): the fixed owner reports as
// tabs, a period and a store over them, and each report's tables with every figure beside the
// period before. Counted on the server as the page opens; nothing is kept on the PC, so with no
// connection the page says so and offers to try again. Owners download each table to Excel.
import {
  readJournal,
  reportLoader,
  type OverviewControls,
} from '@bolusi/device/bootstrap/assistant';
import type { ChartsFailure } from '@bolusi/device/bootstrap/ai-transport';
import {
  reportPeriodFor,
  reportPeriods,
  offeredFigure,
  openableFigures,
  reportFigureTitle,
  reportByYear,
  reportMonths,
  reportOpenOf,
  reportPeriodKey,
  reportPeriodLabel,
  reportPeriodOf,
  reportStoreText,
  reportTakesDays,
  reportYears,
  type ReportFigure,
  type ReportModel,
  type ReportMonthModel,
  type ReportTaxModel,
  type ReportRowModel,
  type ReportTableModel,
} from '@bolusi/device/models/reports/model';
import { formatTime, holdLastWord, t } from '@bolusi/i18n';
import { paysAsOneTotal } from '@bolusi/modules/repair';
import {
  journalDownload,
  reportDownload,
  ReportDownloads,
  type ReportFile,
  type SaveFile,
  tableFirst,
  useDaysForm,
  useListDownload,
  useMonthForm,
  useReport,
  useReportRecords,
  useReportRows,
  useTaxForm,
  type MonthForm,
  type TaxForm,
  type JournalBook,
  REPORTS_HAND_OVER,
  type ReportsHandOver,
  useHandOver,
} from '@bolusi/modules/screen-kit';
import { DayField } from '@bolusi/modules/screen-kit/desktop/day-field';
import { TAX_FORMS, storeDayOf, type ReportColumnId, type ReportId } from '@bolusi/schemas';
import {
  Banner,
  Button,
  Dialog,
  Menu,
  PageHeader,
  SearchField,
  Section,
  Segmented,
  Skeleton,
  StatePanel,
  Switch,
  Tabs,
  TextField,
} from '@bolusi/ui-web';
import {
  CalendarDays,
  ChartColumn,
  CircleAlert,
  FileDown,
  Lock,
  LockOpen,
  WifiOff,
} from 'lucide-react';
import { TaxPaymentList } from '@bolusi/modules/money/desktop';
import { clsx } from 'clsx';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { RecordsDialog } from './RecordsDialog.js';
import { splitViews } from '@bolusi/modules/shared/split-views';

/** As many tabs as a laptop shows on one line. */
const TABS_IN_SIGHT = 7;
/** Read now and then, or by an accountant: in the menu after the tabs, so the daily ones are found. */
const RARE_REPORTS: ReadonlySet<ReportId> = new Set([
  'months',
  'balance',
  'accountant',
  'returns',
  'staff',
  'tax',
]);
const NONE_RARE: ReadonlySet<ReportId> = new Set();

const TEST_ID = 'desktop.reports';

export function ReportsPage({
  controls,
  reports,
  report: first = reports[0] ?? 'stores',
  lead,
  saveFile,
  hasPermission,
}: {
  readonly controls: OverviewControls;
  /** The reports this person reads (`readableReports`). */
  readonly reports: readonly ReportId[];
  /** The report to open on. */
  readonly report?: ReportId | undefined;
  /** The table of that report it was opened for, shown before the others. */
  readonly lead?: string | undefined;
  /** How this device saves a download, and what the person may do, for `ReportDownloads`. */
  readonly saveFile: SaveFile | undefined;
  readonly hasPermission: (permissionId: string) => boolean;
}): React.JSX.Element {
  const load = useMemo(() => reportLoader(controls), [controls]);
  const [opened, leaveAs] =
    useHandOver<ReportsHandOver<ReportFigure, ReportModel['stores']>>(REPORTS_HAND_OVER);
  const wholeMonths = paysAsOneTotal({ hasPermission });
  const periodFor = useCallback(
    (id: ReportId, period: string) => reportPeriodFor(id, period, undefined, wholeMonths),
    [wholeMonths],
  );
  const report = useReport<ReportModel, ReportId, ChartsFailure>(
    load,
    (opened?.report as ReportId | undefined) ?? first,
    opened?.period ?? 'thisMonth',
    periodFor,
    opened?.storeId ?? null,
  );
  // The store switch offers what the report for every store covered, kept while one is shown.
  const [stores, setStores] = useState<ReportModel['stores']>(opened?.stores ?? []);
  useEffect(() => {
    if (report.storeId === null && report.state.kind === 'listed') {
      setStores(report.state.overview.stores);
    }
  }, [report.state, report.storeId]);
  const shown = 'overview' in report.state ? report.state.overview : report.state.last;
  const failed =
    report.state.kind === 'listed' || report.state.kind === 'loading' ? null : report.state.kind;
  const months = reportMonths(storeDayOf(Date.now()));
  const [pickingDays, setPickingDays] = useState(false);
  const period = reportPeriodOf(report.period);
  /** The row's other figures that open, to switch to over the list. */
  const figuresOf = (figure: ReportFigure) => ({
    options: openableFigures(figure.table, figure.row).map((column) => ({
      value: column.id as string,
      label: column.header,
    })),
    value: figure.column.id as string,
    onChange: (id: string) => {
      const column = figure.table.columns.find((one) => one.id === id);
      if (column !== undefined) records.open({ ...figure, column });
    },
  });
  const loadRecords = useCallback(
    (figure: ReportFigure) =>
      load(report.report, report.period, report.storeId, reportOpenOf(figure)),
    [load, report.report, report.period, report.storeId],
  );
  const records = useReportRecords<ReportFigure, ReportModel, ChartsFailure>(
    loadRecords,
    opened?.figure ?? null,
  );
  // The last report stays while the next loads: its rows are not the new store's or days' to open.
  const openFigure = (figure: ReportFigure) => {
    if (report.state.kind === 'listed') records.open(offeredFigure(figure));
  };
  // An accountant's few reports all stay in sight.
  const tabs = splitViews(
    reports.map((id) => ({ value: id, label: t(`auth.reports.report.${id}`) })),
    reports.length > TABS_IN_SIGHT ? RARE_REPORTS : NONE_RARE,
    report.report,
  );
  const monthForm = useMonthForm(controls.month, report.reload);
  const taxForm = useTaxForm(controls.tax, shown?.tax?.settings ?? null, report.reload);
  const storeSwitch =
    stores.length > 1 ? (
      <Segmented
        options={[
          { value: '', label: t('auth.overview.allStores') },
          ...stores.map((store) => ({ value: store.id, label: store.name })),
        ]}
        value={report.storeId ?? ''}
        onChange={(id) => report.setStoreId(id === '' ? null : id)}
        label={t('auth.overview.storeLabel')}
        size="sm"
        crowded="menu"
        testId={`${TEST_ID}.store`}
      />
    ) : null;
  return (
    <ReportDownloads report={report.report} saveFile={saveFile} hasPermission={hasPermission}>
      <div className="flex min-h-0 flex-1 flex-col" data-testid={TEST_ID}>
        <PageHeader title={t('auth.reports.title')} />
        <div className="px-6">
          <Tabs
            items={tabs.shown}
            more={
              tabs.more.length === 0
                ? undefined
                : { label: t('auth.reports.moreReports'), items: tabs.more }
            }
            value={report.report}
            onChange={report.setReport}
            label={t('auth.reports.title')}
            testId={`${TEST_ID}.tabs`}
          />
        </div>
        <div className="min-h-0 flex-1 scroll-pane-6 pt-4 pb-6">
          <div className="flex flex-col gap-4">
            {failed === null ? null : (
              <Banner
                tone={failed === 'offline' ? 'warning' : 'danger'}
                icon={failed === 'offline' ? WifiOff : CircleAlert}
                message={t(`auth.reports.failure.${failed}`)}
                action={
                  <Button
                    variant="text"
                    label={t('auth.charts.retry')}
                    onClick={report.reload}
                    data-testid={`${TEST_ID}.retry`}
                  />
                }
              />
            )}
            {reportByYear(report.report) ? (
              // A year: this one so far, or the whole of last year. Pajak is every store's together.
              <div className="flex flex-wrap items-center gap-3">
                <Segmented
                  options={reportYears(storeDayOf(Date.now())).map((year) => ({
                    value: year.key,
                    label: year.label,
                  }))}
                  value={report.period}
                  onChange={report.setPeriod}
                  label={t('auth.overview.periodLabel')}
                  size="sm"
                  testId={`${TEST_ID}.taxYear`}
                />
                {report.report === 'tax' ? null : storeSwitch}
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-3">
                <Segmented
                  options={reportPeriods(report.report, wholeMonths).map((preset) => ({
                    value: preset,
                    label: t(`auth.reports.period.${preset}`),
                  }))}
                  value={period.kind === 'preset' ? period.preset : ''}
                  onChange={(preset) => report.setPeriod(preset)}
                  label={t('auth.overview.periodLabel')}
                  size="sm"
                  testId={`${TEST_ID}.period`}
                />
                <Menu
                  align="start"
                  trigger={
                    <Button
                      edge="start"
                      size="sm"
                      variant={period.kind === 'preset' ? 'text' : 'secondary'}
                      icon={CalendarDays}
                      label={
                        period.kind === 'preset'
                          ? t('auth.reports.period.pickOther')
                          : reportPeriodLabel(report.period)
                      }
                      data-testid={`${TEST_ID}.month`}
                    />
                  }
                  items={[
                    // Any days first: under twelve months it would sit past the menu's edge.
                    ...(reportTakesDays(report.report, wholeMonths)
                      ? [
                          {
                            key: 'days',
                            label: t('auth.reports.period.days'),
                            onSelect: () => setPickingDays(true),
                          },
                        ]
                      : []),
                    ...months.map((month) => ({
                      key: month.month,
                      label: month.label,
                      onSelect: () =>
                        report.setPeriod(reportPeriodKey({ kind: 'month', ...month })),
                    })),
                  ]}
                />
                {storeSwitch}
              </div>
            )}
            {shown?.headline == null ? null : (
              <div className="flex flex-col" data-testid={`${TEST_ID}.headline.${shown.report}`}>
                <span className="text-small text-text-muted">{shown.headline.label}</span>
                <span className="flex items-baseline gap-3">
                  <span className="tabular text-title font-bold text-text">
                    {shown.headline.cell.text}
                  </span>
                  {shown.headline.cell.change === null ? null : (
                    <span className="text-small text-text-muted">{shown.headline.cell.change}</span>
                  )}
                </span>
              </div>
            )}
            {shown === null ? null : (
              <p
                className={clsx(
                  // The days of the figure over it, or of the filters on a report without one.
                  '-mt-2 text-small text-text-muted transition-opacity',
                  report.state.kind === 'loading' && 'opacity-50',
                )}
                data-testid={`${TEST_ID}.range`}
              >
                <span className="font-semibold text-text">{shown.range}</span>
                {[
                  shown.compared,
                  report.state.kind === 'listed'
                    ? t('auth.overview.updated', { time: formatTime(report.state.at) })
                    : '',
                ]
                  .filter((part) => part !== '')
                  .map((part) => `\u00a0· ${part}`)
                  .join('')}
              </p>
            )}
            {monthForm.notice === null ? null : (
              <div className="max-w-3xl" data-testid={`${TEST_ID}.monthNotice`}>
                <Banner
                  tone={monthForm.notice.done ? 'success' : 'warning'}
                  message={monthForm.notice.text}
                />
              </div>
            )}
            {shown?.month == null ? null : <MonthBar month={shown.month} form={monthForm} />}
            {shown?.tax == null ? null : <TaxCard tax={shown.tax} form={taxForm} />}
            {shown?.tax == null || shown.tax.payments.length === 0 ? null : (
              <TaxPaymentList payments={shown.tax.payments} />
            )}
            {shown === null ? (
              report.state.kind === 'loading' ? (
                <div className="flex flex-col gap-4">
                  <Skeleton className="h-8 w-64" />
                  <Skeleton className="h-48" />
                </div>
              ) : null
            ) : shown.tables.length === 0 && shown.tax?.settings === null ? null : shown.tables
                .length === 0 ? (
              <StatePanel
                icon={ChartColumn}
                title={t('auth.reports.empty')}
                testId={`${TEST_ID}.empty`}
              />
            ) : (
              <div
                className={clsx(
                  'flex flex-col gap-8 transition-opacity',
                  // The last report stays, quieter, until the new one arrives.
                  report.state.kind === 'loading' && 'opacity-50',
                )}
              >
                {tableFirst(shown.tables, lead).map((table) => (
                  <ReportTable
                    key={`${shown.report}.${table.id}`}
                    table={table}
                    onOpen={openFigure}
                    file={{
                      title: `${t(`auth.reports.file.${shown.report}`)} ${table.title}`,
                      range: shown.range,
                      store: reportStoreText(shown),
                    }}
                  />
                ))}
                {shown.journalHint === null ? null : (
                  <JournalSection
                    hint={shown.journalHint}
                    file={{ range: shown.range, store: reportStoreText(shown) }}
                    read={report.state.kind === 'listed' ? () => readJournal(load, report) : null}
                  />
                )}
              </div>
            )}
          </div>
        </div>
        {records.figure === null || shown === null ? null : (
          <RecordsDialog
            title={reportFigureTitle(records.figure)}
            about={records.figure.table.asOf ?? shown.range}
            records={records}
            figures={figuresOf(records.figure)}
            onLeave={() =>
              leaveAs({
                report: report.report,
                period: report.period,
                storeId: report.storeId,
                stores,
                figure: records.figure,
              })
            }
            testId={`${TEST_ID}.records`}
          />
        )}
        <MonthDialog form={monthForm} />
        {pickingDays ? (
          <DaysDialog
            onClose={() => setPickingDays(false)}
            onShow={(days) => {
              setPickingDays(false);
              report.setPeriod(reportPeriodKey({ kind: 'days', ...days }));
            }}
          />
        ) : null}
      </div>
    </ReportDownloads>
  );
}

/** Any days for a report, picked on the calendar: the first and the last. */
function DaysDialog({
  onClose,
  onShow,
}: {
  readonly onClose: () => void;
  readonly onShow: (days: { readonly from: string; readonly to: string }) => void;
}): React.JSX.Element {
  const form = useDaysForm();
  const [now] = useState(() => Date.now());
  const { days } = form;
  return (
    <Dialog
      open
      onRequestClose={onClose}
      title={t('auth.reports.period.days')}
      closeLabel={t('core.action.close')}
      size="md"
      footer={
        <>
          <Button label={t('core.action.back')} onClick={onClose} />
          <Button
            label={t('auth.reports.period.show')}
            variant="primary"
            disabled={days === null}
            onClick={() => (days === null ? undefined : onShow(days))}
            data-testid={`${TEST_ID}.days.show`}
          />
        </>
      }
      testId={`${TEST_ID}.days`}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <DayField
          label={t('auth.reports.period.from')}
          value={form.from}
          onChange={form.setFrom}
          now={now}
          max={now}
          testId={`${TEST_ID}.days.from`}
        />
        <DayField
          label={t('auth.reports.period.to')}
          value={form.to}
          onChange={form.setTo}
          now={now}
          min={form.from}
          max={now}
          error={form.error ?? undefined}
          testId={`${TEST_ID}.days.to`}
        />
      </div>
    </Dialog>
  );
}

/** Pajak's settings: off until an owner turns it on; then a summary line to change. */
function TaxCard({
  tax,
  form,
}: {
  readonly tax: ReportTaxModel;
  readonly form: TaxForm;
}): React.JSX.Element {
  return (
    <div
      className="flex flex-col gap-4 rounded-sm border border-border bg-surface px-4 py-3"
      data-testid={`${TEST_ID}.tax`}
    >
      {form.notice === null ? null : <Banner tone="success" message={form.notice} />}
      {form.summarised ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <p className="min-w-0 flex-1 text-body text-text">{tax.summary}</p>
          {tax.canChange ? (
            <Button
              variant="secondary"
              label={t('auth.reports.tax.change')}
              onClick={form.edit}
              data-testid={`${TEST_ID}.tax.change`}
            />
          ) : null}
        </div>
      ) : !tax.canChange ? (
        <p className="text-body text-text-muted">{t('auth.reports.tax.offReader')}</p>
      ) : (
        <>
          <Switch
            label={t('auth.reports.tax.switch')}
            caption={tax.settings === null && !form.on ? t('auth.reports.tax.off') : undefined}
            checked={form.on}
            onChange={form.setOn}
            testId={`${TEST_ID}.tax.on`}
          />
          {form.on ? (
            <>
              <div className="flex flex-col gap-2">
                <span className="text-small font-semibold text-text">
                  {t('auth.reports.tax.form')}
                </span>
                <Segmented
                  options={TAX_FORMS.map((kind) => ({
                    value: kind,
                    label: t(`auth.reports.tax.forms.${kind}`),
                  }))}
                  value={form.form}
                  onChange={form.setForm}
                  label={t('auth.reports.tax.form')}
                  testId={`${TEST_ID}.tax.form`}
                />
              </div>
              {form.asksFinalUntil ? (
                <TextField
                  label={t('auth.reports.tax.finalUntil')}
                  hint={t('auth.reports.tax.finalUntilHint')}
                  value={form.finalUntil}
                  onChange={(event) => form.setFinalUntil(event.target.value)}
                  placeholder={t('auth.reports.tax.finalUntilExample')}
                  inputMode="numeric"
                  className="max-w-xs"
                  data-testid={`${TEST_ID}.tax.finalUntil`}
                />
              ) : null}
              <Switch
                label={t('auth.reports.tax.pkp')}
                caption={t('auth.reports.tax.pkpHint')}
                checked={form.pkp}
                onChange={form.setPkp}
                testId={`${TEST_ID}.tax.pkp`}
              />
            </>
          ) : null}
          {form.error === null ? null : <Banner tone="danger" message={form.error} />}
          {/* Nothing saved and the switch off: nothing to save yet. */}
          {tax.settings === null && !form.on ? null : (
            <div className="flex justify-end gap-3">
              <Button
                label={t('core.action.back')}
                onClick={form.cancel}
                disabled={form.busy}
                data-testid={`${TEST_ID}.tax.back`}
              />
              <Button
                variant="primary"
                label={t('auth.reports.tax.save')}
                busy={form.busy}
                disabled={!form.canSave}
                onClick={form.save}
                data-testid={`${TEST_ID}.tax.save`}
              />
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** Tutup bulan: whether the month shown is closed, and closing or opening it again. */
function MonthBar({
  month,
  form,
}: {
  readonly month: ReportMonthModel;
  readonly form: MonthForm;
}): React.JSX.Element {
  const Icon = month.closed ? Lock : LockOpen;
  return (
    <div
      className="flex max-w-3xl flex-wrap items-center gap-x-4 gap-y-2 rounded-sm border border-border bg-surface px-4 py-2"
      data-testid={`${TEST_ID}.monthBar`}
    >
      <Icon aria-hidden className="size-5 shrink-0 text-text-muted" />
      <p className="min-w-0 flex-1 text-body text-text">
        {month.status}
        {month.hint === null ? null : <span className="text-text-muted">{` · ${month.hint}`}</span>}
      </p>
      {month.action === null ? null : (
        <Button
          variant="secondary"
          label={month.action.label}
          onClick={() => form.ask(month)}
          data-testid={`${TEST_ID}.monthBar.${month.action.kind}`}
        />
      )}
    </div>
  );
}

function MonthDialog({ form }: { readonly form: MonthForm }): React.JSX.Element | null {
  if (form.asking === null) return null;
  return (
    <Dialog
      open
      onRequestClose={form.dismiss}
      title={form.title}
      closeLabel={t('core.action.close')}
      size="sm"
      banner={form.error === null ? undefined : <Banner tone="danger" message={form.error} />}
      footer={
        <>
          <Button label={t('core.action.back')} onClick={form.dismiss} disabled={form.busy} />
          <Button
            label={form.submitLabel}
            variant="primary"
            busy={form.busy}
            disabled={!form.canSubmit}
            onClick={form.submit}
            data-testid={`${TEST_ID}.monthDialog.submit`}
          />
        </>
      }
      testId={`${TEST_ID}.monthDialog`}
    >
      <div className="flex flex-col gap-4">
        <p className="text-body text-text">{form.body}</p>
        {form.reason === null ? null : (
          <TextField
            label={t('auth.reports.month.reason')}
            placeholder={t('auth.reports.month.reasonHint')}
            value={form.reason.value}
            onChange={(event) => form.reason?.set(event.target.value)}
            maxLength={200}
            autoFocus
            data-testid={`${TEST_ID}.monthDialog.reason`}
          />
        )}
      </div>
    </Dialog>
  );
}

/** The jurnal and buku besar of the days on show, only as an Excel file. */
function JournalSection({
  hint,
  file,
  read,
}: {
  readonly hint: string;
  readonly file: Omit<ReportFile, 'title'>;
  /** Null while another period or store loads: the file would not be of the one on show. */
  readonly read: (() => Promise<JournalBook>) | null;
}): React.JSX.Element | null {
  const download = useListDownload(
    journalDownload(file, read ?? (() => Promise.reject(new Error('not loaded')))),
    false,
  );
  if (download === null) return null;
  return (
    <div className="max-w-3xl">
      <Section
        title={t('auth.reports.journal.title')}
        testId={`${TEST_ID}.journal`}
        action={
          <Button
            edge="end"
            variant="text"
            icon={FileDown}
            label={download.label}
            disabled={download.busy || read === null}
            onClick={download.start}
            data-testid={`${TEST_ID}.journal.download`}
          />
        }
      >
        <p className="text-body text-text-muted">{hint}</p>
      </Section>
    </div>
  );
}

function ReportTable({
  table,
  file,
  onOpen,
}: {
  readonly table: ReportTableModel;
  readonly file: ReportFile;
  /** Opens the records behind a figure. */
  readonly onOpen: (figure: ReportFigure) => void;
}): React.JSX.Element {
  const download = useListDownload(
    table.rows.length === 0 ? null : reportDownload(table, file),
    false,
  );
  const testId = `${TEST_ID}.table.${table.id}`;
  const narrow = table.columns.length <= 2;
  // A year of months takes the page's whole width, its line names in sight while it scrolls.
  const wide = table.id === 'months';
  const listed = useReportRows(table.rows);
  // Its headings stay in view wherever the table fits its column; a wider one scrolls sideways in
  // its own box, which would hold the headings back.
  const box = useRef<HTMLDivElement>(null);
  const [pinned, setPinned] = useState(false);
  useLayoutEffect(() => {
    const element = box.current;
    if (element === null || typeof ResizeObserver === 'undefined') return;
    const measure = (): void => setPinned(element.scrollWidth <= element.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [listed.total, table]);
  // The year opens on its latest months.
  useLayoutEffect(() => {
    if (wide && box.current !== null) box.current.scrollLeft = box.current.scrollWidth;
  }, [wide, table]);
  const noteFirst = table.noteFirst && table.note !== null;
  // A narrow table keeps its figures near their names on a wide screen: a method and its amount
  // never sit a screen apart.
  return (
    <div className={narrow ? 'max-w-3xl' : wide ? undefined : 'max-w-7xl'}>
      <Section
        title={table.title}
        note={noteFirst ? table.note : undefined}
        testId={testId}
        action={
          <div className="flex items-center gap-3">
            {table.asOf === null ? null : (
              <span className="text-small text-text-muted">{table.asOf}</span>
            )}
            {download === null ? null : (
              <Button
                edge="end"
                variant="text"
                icon={FileDown}
                label={download.label}
                disabled={download.busy}
                onClick={download.start}
                data-testid={`${testId}.download`}
              />
            )}
          </div>
        }
      >
        {table.rows.length === 0 ? (
          <p className="text-body text-text-muted">{t('auth.reports.emptyTable')}</p>
        ) : (
          <div className="flex flex-col gap-3">
            {listed.long ? (
              <SearchField
                value={listed.query}
                onChange={listed.setQuery}
                placeholder={t('auth.reports.search', { what: table.label.header.toLowerCase() })}
                label={t('auth.reports.search', { what: table.label.header.toLowerCase() })}
                clearLabel={t('core.table.clearSearch')}
                className="max-w-sm"
                testId={`${testId}.search`}
              />
            ) : null}
            {listed.total === 0 ? (
              <p className="text-body text-text-muted">{t('core.table.noMatches')}</p>
            ) : null}
            <div
              ref={box}
              // A narrow window scrolls any table here to its last figures.
              data-scroll-x=""
              className={clsx(
                'rounded-sm border border-border bg-surface',
                listed.total === 0 && 'hidden',
                pinned ? 'overflow-x-clip' : 'overflow-x-auto',
                // Too wide to pin its headings to the page, it scrolls down in its own box, where the
                // window has room for one beside the page's own scrolling.
                wide &&
                  !pinned &&
                  '[@media(min-height:700px)]:max-h-[calc(100vh-11rem)] [@media(min-height:700px)]:overflow-y-auto',
              )}
            >
              <table
                className={clsx(
                  'w-full border-collapse',
                  // Ten figures beside a name, or six of whole rupiah in millions, fit a counter PC's
                  // small window only in the small size.
                  table.columns.length > 9 || table.id === 'storeCash' ? 'text-small' : 'text-body',
                )}
              >
                <thead
                  className={pinned ? 'sticky -top-4 z-10' : wide ? 'sticky top-0 z-10' : undefined}
                >
                  <tr className="border-b border-border bg-surface-alt">
                    <th
                      scope="col"
                      className={clsx(
                        cellPad(table),
                        wide && 'sticky left-0 min-w-44 border-r border-border bg-surface-alt',
                        'text-left text-small font-semibold text-text-muted',
                      )}
                    >
                      {table.label.header}
                    </th>
                    {table.columns.filter(ownColumn).map((column) => (
                      <th
                        key={column.key}
                        scope="col"
                        className={clsx(
                          cellPad(table),
                          'text-right text-small font-semibold text-text-muted',
                        )}
                      >
                        {column.header}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {listed.shown.map((row, index) => (
                    <Row
                      key={row.key}
                      table={table}
                      row={row}
                      onOpen={onOpen}
                      last={index === listed.shown.length - 1}
                    />
                  ))}
                </tbody>
                {table.total === null || listed.searching ? null : (
                  <tfoot>
                    <Row table={table} row={table.total} onOpen={onOpen} total last />
                  </tfoot>
                )}
              </table>
            </div>
            {listed.more === null ? null : (
              <div className="flex items-center gap-3">
                <Button
                  label={t('auth.reports.showMore')}
                  onClick={listed.more}
                  data-testid={`${testId}.more`}
                />
                <span className="text-small text-text-muted">
                  {t('auth.reports.shownOf', {
                    shown: listed.shown.length,
                    total: listed.total,
                  })}
                </span>
              </div>
            )}
          </div>
        )}
        {table.note === null || noteFirst ? null : (
          <p className="text-small text-text-muted">{table.note}</p>
        )}
      </Section>
    </div>
  );
}

/**
 * Some figures stand under the one they go with: "3 kali" under the price drops, "2 retur" under the
 * cancelled sales, cash not confirmed yet under what went to the owner. Their tables have more
 * figures than the smallest counter screen has room for columns.
 */
const UNDER: Partial<Record<ReportColumnId, ReportColumnId>> = {
  salesReturned: 'salesCancelled',
  cashUnconfirmed: 'cashToOwner',
};
const ownColumn = (column: ReportTableModel['columns'][number]): boolean =>
  column.id !== 'discountCount' && UNDER[column.id] === undefined;

/**
 * A table of many figures sits closer, so all of them fit the smallest counter screen; its first and
 * last columns keep the usual room to the table's edge.
 */
function cellPad(table: ReportTableModel): string {
  // Twelve months scroll sideways anyway, so they keep room between them.
  if (table.id === 'months') return 'px-2 py-2 first:pl-3 last:pr-3';
  if (table.columns.length > 10) return 'px-1 py-2 first:pl-3 last:pr-3';
  if (table.columns.length > 7 || table.id === 'storeCash') {
    return 'px-1.5 py-2 first:pl-3 last:pr-3';
  }
  return table.columns.length > 5 ? 'px-2 py-2 first:pl-3 last:pr-3' : 'px-3 py-2';
}

function Row({
  table,
  row,
  onOpen,
  total = false,
  last,
}: {
  readonly table: ReportTableModel;
  readonly row: ReportRowModel;
  readonly onOpen: (figure: ReportFigure) => void;
  readonly total?: boolean;
  readonly last: boolean;
}): React.JSX.Element {
  const many = row.cells[table.columns.findIndex((column) => column.id === 'discountCount')];
  /** The figure that stands under this column's own, with its count of records or its amount. */
  const under = (id: ReportColumnId) => {
    const at = table.columns.findIndex((column) => UNDER[column.id] === id);
    const cell = row.cells[at];
    return at < 0 || !cell?.value ? null : { column: table.columns[at]!, cell };
  };
  return (
    <tr
      className={clsx(
        total ? 'border-t-2 border-border bg-surface-alt' : !last && 'border-b border-border',
      )}
    >
      <th
        scope="row"
        className={clsx(
          cellPad(table),
          table.columns.length > 9
            ? 'min-w-20'
            : table.columns.length > 6
              ? 'min-w-28'
              : 'min-w-40',
          'text-left align-top',
          table.id === 'months' && [
            'sticky left-0 border-r border-border',
            total ? 'bg-surface-alt' : 'bg-surface',
          ],
          total ? 'font-semibold text-text' : 'font-normal text-text',
        )}
      >
        {holdLastWord(row.label)}
      </th>
      {row.cells.map((cell, index) =>
        !ownColumn(table.columns[index]!) ? null : (
          <td
            key={index}
            className={clsx(cellPad(table), 'text-right align-top whitespace-nowrap')}
          >
            {table.columns[index]!.opens &&
            row.opens &&
            cell.value !== null &&
            // Nobody did it: nothing to open. A cash difference of nothing may still be two that even out.
            !(table.apart && cell.value === 0 && table.columns[index]!.id !== 'cashDifference') ? (
              // A figure that opens its records reads as a link to them.
              <button
                type="button"
                onClick={() => onOpen({ table, column: table.columns[index]!, row, total })}
                title={t('auth.reports.openRecords')}
                className={clsx(
                  '-my-0.5 block w-full py-0.5 text-right tabular-nums underline decoration-border underline-offset-4 hover:text-primary hover:decoration-primary focus-visible:outline-2 focus-visible:outline-primary',
                  'text-text',
                  (total || table.columns[index]!.id === 'creditLeft') && 'font-semibold',
                )}
                data-testid={`${TEST_ID}.open.${table.id}.${row.key || 'total'}.${table.columns[index]!.id}`}
              >
                {cell.text}
              </button>
            ) : (
              <span
                className={clsx(
                  'block tabular-nums text-text',
                  (total || table.columns[index]!.id === 'cashLeft') && 'font-semibold',
                  cell.value === null && 'text-text-muted',
                )}
              >
                {cell.text}
              </span>
            )}
            {/* Under the figure it is about, before the count beside it. */}
            {cell.change === null ? null : (
              <span
                className={clsx(
                  'relative block text-small text-text-muted tabular-nums',
                  // "↓ dari 30,7%" stays on one line; a sum of rupiah may take two.
                  (cell.changeShort?.length ?? 0) > 12 && 'whitespace-normal',
                )}
              >
                <span aria-hidden>{cell.changeShort}</span>
                <span className="sr-only">{cell.change}</span>
              </span>
            )}
            {table.columns[index]!.id !== 'discounts' || !many?.value ? null : (
              <span className="block text-small text-text-muted tabular-nums">
                {t('auth.reports.times', { count: many.value })}
              </span>
            )}
            <FigureUnder
              under={under(table.columns[index]!.id)}
              testId={`${TEST_ID}.open.${table.id}.${row.key || 'total'}`}
              onOpen={(column) => onOpen({ table, column, row, total })}
            />
          </td>
        ),
      )}
    </tr>
  );
}

/**
 * "2 retur", "Rp 1.500.000 belum dikonfirmasi": a figure under another, opening its own records. It
 * wraps to the width its column has and never widens it.
 */
function FigureUnder({
  under,
  testId,
  onOpen,
}: {
  readonly under: {
    readonly column: ReportTableModel['columns'][number];
    readonly cell: ReportRowModel['cells'][number];
  } | null;
  readonly testId: string;
  readonly onOpen: (column: ReportTableModel['columns'][number]) => void;
}): React.JSX.Element | null {
  if (under === null) return null;
  const { column, cell } = under;
  return (
    <button
      type="button"
      onClick={() => onOpen(column)}
      title={t('auth.reports.openRecords')}
      className="block min-h-6 w-0 min-w-full text-right text-small whitespace-normal text-text-muted tabular-nums underline decoration-border underline-offset-4 hover:text-primary hover:decoration-primary focus-visible:outline-2 focus-visible:outline-primary"
      data-testid={`${testId}.${column.id}`}
    >
      {column.id === 'cashUnconfirmed'
        ? t('auth.reports.unconfirmed', { amount: cell.text })
        : t('auth.reports.returned', { count: cell.value ?? 0 })}
    </button>
  );
}
