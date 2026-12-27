/**
 * Laporan on the phone (docs/product-scope.md, "Laporan and Pembukuan"): Beranda's second section.
 * Beranda's sections pick the report; chips pick the period and the store; then the report's tables, each
 * figure with how it moved since the period before under it. A table of one or two figures reads as
 * rows; a wider one as a block per row (the total first), its figures listed under its name and an
 * empty one left out. Counted on the server as it opens and never kept on the device
 * (permission-scoped sync): with no connection the screen says so and offers to try again. Owners
 * share each table as an Excel file.
 */
import {
  readJournal,
  reportLoader,
  type OverviewControls,
} from '@bolusi/device/bootstrap/assistant';
import type { ChartsFailure } from '@bolusi/device/bootstrap/ai-transport';
import {
  reportPeriodFor,
  reportPeriods,
  openableFigures,
  reportFigureTitle,
  reportMonths,
  reportOpenOf,
  reportPeriodKey,
  reportPeriodLabel,
  reportPeriodOf,
  reportStoreText,
  reportTakesDays,
  reportByYear,
  reportValueText,
  reportYears,
  type ReportFigure,
  type ReportModel,
  type ReportMonthModel,
  type ReportTaxModel,
  type ReportRowModel,
  type ReportTableModel,
} from '@bolusi/device/models/reports/model';
import { formatTime, t } from '@bolusi/i18n';
import { paysAsOneTotal } from '@bolusi/modules/repair';
import {
  journalDownload,
  onPulled,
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
  type ReportRecords,
} from '@bolusi/modules/screen-kit';
import { DayField } from '@bolusi/modules/screen-kit/screens/day-field';
import { MoreSheet } from '@bolusi/modules/screen-kit/screens/views';
import { splitViews } from '@bolusi/modules/shared/split-views';
import { REPORT_MAX_RECORDS, REPORTS, TAX_FORMS, storeDayOf, type ReportId } from '@bolusi/schemas';
import {
  ActionChip,
  AmountRow,
  AppShell,
  Banner,
  Button,
  CoachedView,
  EmptyState,
  Icon,
  ListRow,
  LoadingState,
  Rows,
  SearchField,
  Sheet,
  Text,
  SegmentedControl,
  SwitchRow,
  TextButton,
  TextInput,
  color,
  radius,
  size,
  space,
  numeric,
  type,
} from '@bolusi/ui';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { TaxPaymentList, type TaxPaymentOpen } from '@bolusi/modules/money/screens';

import { useStoreChoice } from './store-choice.js';

export interface ReportsScreenProps {
  readonly controls: OverviewControls;
  readonly syncChip: ReactNode;
  readonly avatar: ReactNode;
  /** Beranda's sections (`BerandaSections`), first on the page. */
  readonly sections: ReactNode;
  /** The report shown, picked in Beranda's sections. */
  readonly report: ReportId;
  /** The table of that report it was opened for, shown before the others. */
  readonly lead?: string | undefined;
  /** Opens the step that records or cancels a month's PPh payment; it needs the Kas runtime. */
  readonly onTaxPayment?: ((open: TaxPaymentOpen) => void) | undefined;
  /** How this device saves a download, and what the person may do, for `ReportDownloads`. */
  readonly saveFile: SaveFile | undefined;
  readonly hasPermission: (permissionId: string) => boolean;
}

export function ReportsScreen({
  controls,
  syncChip,
  avatar,
  sections,
  report: shownReport,
  lead,
  onTaxPayment,
  saveFile,
  hasPermission,
}: ReportsScreenProps): React.JSX.Element {
  const load = useMemo(() => reportLoader(controls), [controls]);
  const wholeMonths = paysAsOneTotal({ hasPermission });
  const periodFor = useCallback(
    (id: ReportId, period: string) => reportPeriodFor(id, period, undefined, wholeMonths),
    [wholeMonths],
  );
  const report = useReport<ReportModel, ReportId, ChartsFailure>(
    load,
    shownReport,
    'thisMonth',
    periodFor,
  );
  const [picking, setPicking] = useState<'period' | 'days' | null>(null);
  const { setReport, refresh } = report;
  useEffect(() => onPulled(refresh), [refresh]);
  useEffect(() => setReport(shownReport), [setReport, shownReport]);
  const [stores, setStores] = useState<ReportModel['stores']>([]);
  useEffect(() => {
    if (report.storeId === null && report.state.kind === 'listed') {
      setStores(report.state.overview.stores);
    }
  }, [report.state, report.storeId]);
  const storeChoice = useStoreChoice({ ...report, stores, pills: false, testID: 'reports' });
  const shown = 'overview' in report.state ? report.state.overview : report.state.last;
  const failed =
    report.state.kind === 'listed' || report.state.kind === 'loading' ? null : report.state.kind;
  const months = reportMonths(storeDayOf(Date.now()));
  const loadRecords = useCallback(
    (figure: ReportFigure) =>
      load(report.report, report.period, report.storeId, reportOpenOf(figure)),
    [load, report.report, report.period, report.storeId],
  );
  const records = useReportRecords<ReportFigure, ReportModel, ChartsFailure>(loadRecords);
  // Untung per bulan: the month whose lines are open, by its column.
  const [monthShown, setMonthShown] = useState<string | null>(null);
  const monthTable = shown?.tables.find((table) => table.id === 'months');
  const monthColumn = monthTable?.columns.find((column) => column.key === monthShown);
  const monthForm = useMonthForm(controls.month, report.reload);
  const taxForm = useTaxForm(controls.tax, shown?.tax?.settings ?? null, report.reload);
  // The last report stays while the next loads: its rows are not the new store's or days' to open.
  const openFigure = (figure: ReportFigure) => {
    if (report.state.kind === 'listed') records.open(figure);
  };
  const periodRow = (key: string) => (
    <ListRow
      key={key}
      primaryText={reportPeriodLabel(key)}
      selected={report.period === key}
      onPress={() => {
        setPicking(null);
        report.setPeriod(key);
      }}
      testID={`reports-period-${key}`}
    />
  );
  // What it is compared with and when it was counted, on one line under its days.
  const dated = [
    shown === null || shown.compared === '' ? null : shown.compared,
    report.state.kind === 'listed'
      ? t('auth.overview.updated', { time: formatTime(report.state.at) })
      : null,
  ]
    .filter((part) => part !== null)
    .join('\u00a0· ');
  return (
    <ReportDownloads report={report.report} saveFile={saveFile} hasPermission={hasPermission}>
      <AppShell
        scrollable
        title={t('auth.charts.title')}
        syncChip={syncChip}
        avatar={avatar}
        banner={
          failed === null ? undefined : (
            <Banner
              variant={failed === 'offline' ? 'warning' : 'danger'}
              message={t(`auth.reports.failure.${failed}`)}
              actionLabel={t('auth.charts.retry')}
              onAction={report.reload}
              testID="reports-failure"
            />
          )
        }
        overlay={
          monthForm.asking !== null ? (
            <MonthSheet form={monthForm} />
          ) : monthTable !== undefined && monthColumn !== undefined ? (
            <MonthLinesSheet
              table={monthTable}
              column={monthColumn}
              onClose={() => setMonthShown(null)}
            />
          ) : records.figure !== null && shown !== null ? (
            <RecordsSheet figure={records.figure} records={records} range={shown.range} />
          ) : picking === 'period' ? (
            <Sheet
              title={t('auth.overview.periodLabel')}
              closeLabel={t('core.action.close')}
              onClose={() => setPicking(null)}
              testID="reports-periods"
            >
              <Rows>
                {reportPeriods(report.report, wholeMonths).map(periodRow)}
                {reportTakesDays(report.report, wholeMonths) ? (
                  <ListRow
                    primaryText={t('auth.reports.period.days')}
                    selected={reportPeriodOf(report.period).kind === 'days'}
                    onPress={() => setPicking('days')}
                    testID="reports-period-days"
                  />
                ) : null}
                {months.map((month) =>
                  periodRow(reportPeriodKey({ kind: 'month', month: month.month })),
                )}
              </Rows>
            </Sheet>
          ) : picking === 'days' ? (
            <DaysSheet
              onClose={() => setPicking(null)}
              onShow={(days) => {
                setPicking(null);
                report.setPeriod(reportPeriodKey({ kind: 'days', ...days }));
              }}
            />
          ) : (
            storeChoice.sheet
          )
        }
        testID="reports-screen"
      >
        <View style={styles.page}>
          {sections}
          {shown === null && stores.length === 0 ? null : reportByYear(report.report) ? (
            // A year: this one so far, or the whole of last year. Pajak is every store's together.
            <>
              <SegmentedControl<string>
                options={reportYears(storeDayOf(Date.now())).map((year) => ({
                  value: year.key,
                  label: year.label,
                }))}
                value={report.period}
                onChange={report.setPeriod}
                layout="fill"
                size="compact"
                testID="reports-tax-year"
              />
              {report.report === 'tax' || storeChoice.control === null ? null : (
                <View style={styles.filters}>{storeChoice.control}</View>
              )}
            </>
          ) : (
            // Offline before any report came, a period alone would pick nothing to show.
            <View style={styles.filters} testID="reports-filters">
              <ActionChip
                label={reportPeriodLabel(report.period)}
                icon="calendar"
                active={report.period !== 'thisMonth'}
                onPress={() => setPicking('period')}
                testID="reports-period"
              />
              {storeChoice.control}
            </View>
          )}
          {shown?.headline == null ? null : (
            <CoachedView
              testID={`reports-headline-${shown.report}`}
              style={report.state.kind === 'loading' && styles.stale}
            >
              <Text style={styles.compared}>{shown.headline.label}</Text>
              <Text style={styles.headline}>{shown.headline.cell.text}</Text>
              {shown.headline.cell.change === null ? null : (
                <Text style={styles.compared}>{shown.headline.cell.change}</Text>
              )}
            </CoachedView>
          )}
          {shown === null ? null : (
            <View
              style={[styles.rangeBlock, report.state.kind === 'loading' && styles.stale]}
              testID="reports-range"
            >
              <Text style={styles.range}>{shown.range}</Text>
              {dated === '' ? null : <Text style={styles.compared}>{dated}</Text>}
            </View>
          )}
          {monthForm.notice === null ? null : (
            <Banner
              variant={monthForm.notice.done ? 'info' : 'warning'}
              message={monthForm.notice.text}
              testID="reports-month-notice"
            />
          )}
          {shown?.month == null ? null : <MonthBar month={shown.month} form={monthForm} />}
          {shown?.tax == null ? null : <TaxCard tax={shown.tax} form={taxForm} />}
          {shown?.tax == null || shown.tax.payments.length === 0 ? null : (
            <TaxPaymentList payments={shown.tax.payments} now={Date.now} onOpen={onTaxPayment} />
          )}
          {shown === null ? (
            report.state.kind === 'loading' ? (
              <LoadingState variant="skeleton" testID="reports-loading" />
            ) : null
          ) : shown.tables.length === 0 && shown.tax?.settings === null ? null : shown.tables
              .length === 0 ? (
            <EmptyState title={t('auth.reports.empty')} testID="reports-empty" />
          ) : (
            <View style={[styles.tables, report.state.kind === 'loading' && styles.stale]}>
              {tableFirst(shown.tables, lead).map((table) => (
                <ReportTable
                  key={`${shown.report}.${table.id}`}
                  table={table}
                  onOpen={openFigure}
                  onOpenMonth={setMonthShown}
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
            </View>
          )}
        </View>
      </AppShell>
    </ReportDownloads>
  );
}

/** Any days for a report, picked on the calendar: the first and the last. */
function DaysSheet({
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
    <Sheet
      title={t('auth.reports.period.days')}
      closeLabel={t('core.action.close')}
      onClose={onClose}
      footer={
        <Button
          label={t('auth.reports.period.show')}
          variant="primary"
          disabled={days === null}
          onPress={() => (days === null ? undefined : onShow(days))}
          fill
          testID="reports-days-show"
        />
      }
      testID="reports-days"
    >
      <View style={styles.recordsBody}>
        <DayField
          label={t('auth.reports.period.from')}
          value={form.from}
          onChange={form.setFrom}
          now={now}
          max={now}
          testID="reports-days-from"
        />
        <DayField
          label={t('auth.reports.period.to')}
          value={form.to}
          onChange={form.setTo}
          now={now}
          min={form.from}
          max={now}
          errorMessage={form.error ?? undefined}
          testID="reports-days-to"
        />
      </View>
    </Sheet>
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
    <View style={styles.taxCard} testID="reports-tax">
      {form.notice === null ? null : <Banner variant="info" message={form.notice} />}
      {form.summarised ? (
        <View style={styles.monthBar}>
          <Text style={styles.monthText}>{tax.summary}</Text>
          {tax.canChange ? (
            <View style={styles.monthAction}>
              <TextButton
                label={t('auth.reports.tax.change')}
                onPress={form.edit}
                edge="end"
                testID="reports-tax-change"
              />
            </View>
          ) : null}
        </View>
      ) : !tax.canChange ? (
        <Text style={styles.compared}>{t('auth.reports.tax.offReader')}</Text>
      ) : (
        <>
          <SwitchRow
            label={t('auth.reports.tax.switch')}
            caption={tax.settings === null && !form.on ? t('auth.reports.tax.off') : undefined}
            value={form.on}
            onValueChange={form.setOn}
            testID="reports-tax-on"
          />
          {form.on ? (
            <>
              <View>
                <Text style={styles.blockTitle}>{t('auth.reports.tax.form')}</Text>
                <Rows>
                  {TAX_FORMS.map((kind) => (
                    <ListRow
                      key={kind}
                      primaryText={t(`auth.reports.tax.forms.${kind}`)}
                      selected={form.form === kind}
                      onPress={() => form.setForm(kind)}
                      testID={`reports-tax-form-${kind}`}
                    />
                  ))}
                </Rows>
              </View>
              {form.asksFinalUntil ? (
                <View style={styles.rangeBlock}>
                  <TextInput
                    label={t('auth.reports.tax.finalUntil')}
                    value={form.finalUntil}
                    onChangeText={form.setFinalUntil}
                    placeholder={t('auth.reports.tax.finalUntilExample')}
                    keyboardType="number-pad"
                    testID="reports-tax-finalUntil"
                  />
                  <Text style={styles.compared}>{t('auth.reports.tax.finalUntilHint')}</Text>
                </View>
              ) : null}
              <SwitchRow
                label={t('auth.reports.tax.pkp')}
                caption={t('auth.reports.tax.pkpHint')}
                value={form.pkp}
                onValueChange={form.setPkp}
                testID="reports-tax-pkp"
              />
            </>
          ) : null}
          {form.error === null ? null : <Banner variant="danger" message={form.error} />}
          {/* Nothing saved and the switch off: nothing to save yet. */}
          {tax.settings === null && !form.on ? null : (
            <View style={styles.monthActions}>
              <Button
                label={t('auth.reports.tax.save')}
                variant="primary"
                busy={form.busy}
                disabled={!form.canSave}
                onPress={form.save}
                fill
                testID="reports-tax-save"
              />
              <Button
                label={t('core.action.back')}
                variant="secondary"
                disabled={form.busy}
                onPress={form.cancel}
                fill
                testID="reports-tax-back"
              />
            </View>
          )}
        </>
      )}
    </View>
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
  return (
    <View style={[styles.monthBar, styles.monthBarTop]} testID="reports-month">
      <Icon name={month.closed ? 'lock' : 'unlocked'} size={20} color={color.textMuted} />
      {/* The action under the state, where it has the whole width at any font size. */}
      <View style={styles.monthStack}>
        <Text style={styles.monthStatus}>
          {month.hint === null ? month.status : `${month.status} · ${month.hint}`}
        </Text>
        {month.action === null ? null : (
          <TextButton
            label={month.action.label}
            onPress={() => form.ask(month)}
            edge="start"
            testID={`reports-month-${month.action.kind}`}
          />
        )}
      </View>
    </View>
  );
}

function MonthSheet({ form }: { readonly form: MonthForm }): React.JSX.Element {
  return (
    <Sheet
      title={form.title}
      closeLabel={t('core.action.back')}
      onClose={form.dismiss}
      footer={
        // The safe answer last, where the thumb rests (as ConfirmSheet).
        <View style={styles.monthActions}>
          <Button
            label={form.submitLabel}
            variant="primary"
            busy={form.busy}
            disabled={!form.canSubmit}
            onPress={form.submit}
            fill
            testID="reports-month-submit"
          />
          <Button
            label={t('core.action.back')}
            variant="secondary"
            disabled={form.busy}
            onPress={form.dismiss}
            fill
            testID="reports-month-back"
          />
        </View>
      }
      testID="reports-month-sheet"
    >
      <View style={styles.recordsBody}>
        {form.error === null ? null : <Banner variant="danger" message={form.error} />}
        <Text style={styles.monthBody}>{form.body}</Text>
        {form.reason === null ? null : (
          <TextInput
            label={t('auth.reports.month.reason')}
            placeholder={t('auth.reports.month.reasonHint')}
            value={form.reason.value}
            onChangeText={form.reason.set}
            testID="reports-month-reason"
          />
        )}
      </View>
    </Sheet>
  );
}

/**
 * The records behind one figure, newest first: each one's number or name, when, where and who, and
 * its own amount. The row's other figures that open sit above as chips to switch to.
 */
function RecordsSheet({
  figure,
  records,
  range,
}: {
  readonly figure: ReportFigure;
  readonly records: ReportRecords<ReportFigure, ReportModel, ChartsFailure>;
  readonly range: string;
}): React.JSX.Element {
  const others = openableFigures(figure.table, figure.row);
  const listed = records.state?.kind === 'listed' ? records.state.records : null;
  const table = listed?.tables[0] ?? null;
  const download = useListDownload(
    table === null || listed === null
      ? null
      : reportDownload(table, {
          title: reportFigureTitle(figure),
          range: figure.table.asOf ?? range,
          store: reportStoreText(listed),
          cut: listed.cut,
        }),
    false,
  );
  return (
    <Sheet
      title={reportFigureTitle(figure)}
      subtitle={figure.table.asOf ?? range}
      closeLabel={t('core.action.close')}
      onClose={records.close}
      testID="reports-records"
    >
      <View style={styles.recordsBody}>
        {others.length > 1 ? (
          <SegmentedControl<string>
            options={others.map((column) => ({ value: column.id, label: column.header }))}
            value={figure.column.id}
            onChange={(id) => {
              const column = others.find((one) => one.id === id);
              if (column !== undefined) records.open({ ...figure, column });
            }}
            layout={others.length > 2 ? 'scroll' : 'fill'}
            size="compact"
            testID="reports-records-figures"
          />
        ) : null}
        {records.state === null || records.state.kind === 'loading' ? (
          <LoadingState variant="skeleton" testID="reports-records-loading" />
        ) : records.state.kind !== 'listed' ? (
          <Banner
            variant={records.state.kind === 'offline' ? 'warning' : 'danger'}
            message={t(`auth.reports.failure.${records.state.kind}`)}
            actionLabel={t('auth.charts.retry')}
            onAction={records.reload}
            testID="reports-records-failure"
          />
        ) : table === null || table.rows.length === 0 ? (
          <Text style={styles.compared}>{t('auth.reports.recordsEmpty')}</Text>
        ) : (
          <>
            {download === null ? null : (
              <TextButton
                label={download.label}
                onPress={download.start}
                disabled={download.busy}
                edge="start"
                testID="reports-records-download"
              />
            )}
            <Rows>
              {table.total === null && listed?.cut === true ? null : (
                <AmountRow
                  label={t('auth.reports.recordsCount', { count: table.rows.length })}
                  value={table.total?.cells.at(-1)?.text ?? ''}
                  detail={(table.total === null ? [] : table.columns)
                    .slice(1, -1)
                    .map(
                      (column, index) =>
                        `${column.header}\u00a0${table.total?.cells[index + 1]?.text ?? ''}`,
                    )
                    .join('\u00a0· ')}
                  strong
                  testID="reports-records-total"
                />
              )}
              {table.rows.map((row) => {
                // When first, then where and who; a second figure (pieces) after them.
                const [when, ...figures] = row.cells;
                const amount = figures.at(-1);
                const facts = [
                  when?.text ?? null,
                  row.detail,
                  ...table.columns
                    .slice(1, -1)
                    .map((column, index) => `${column.header}\u00a0${figures[index]?.text ?? ''}`),
                ].filter((fact): fact is string => fact !== null && fact !== '');
                return (
                  <AmountRow
                    key={row.key}
                    label={row.label}
                    value={amount?.text ?? ''}
                    detail={facts.join('\u00a0· ')}
                    detailWide
                    testID={`reports-records-${row.key}`}
                  />
                );
              })}
            </Rows>
            {listed?.cut === true ? (
              <Text style={styles.compared}>
                {t('auth.reports.recordsCut', { count: REPORT_MAX_RECORDS })}
              </Text>
            ) : null}
          </>
        )}
      </View>
    </Sheet>
  );
}

/** The year Untung per bulan shows: its columns are that year's months. */
const yearOf = (table: ReportTableModel): string => table.columns[0]!.key.slice(0, 4);

/** One month of Untung per bulan, line by line, as the PC shows it in its column. */
function MonthLinesSheet({
  table,
  column,
  onClose,
}: {
  readonly table: ReportTableModel;
  readonly column: ReportTableModel['columns'][number];
  readonly onClose: () => void;
}): React.JSX.Element {
  const at = table.columns.indexOf(column);
  const whole = at === table.columns.length - 1;
  const title = `${whole ? (table.total?.label ?? '') : column.header} ${yearOf(table)}`;
  const rows = [...table.rows, ...(table.total === null ? [] : [table.total])];
  return (
    <Sheet
      title={title}
      closeLabel={t('core.action.close')}
      onClose={onClose}
      testID="reports-month-lines"
    >
      <Rows>
        {rows
          .filter((row) => row === table.total || (row.cells[at]?.value ?? 0) !== 0)
          .map((row) => (
            <AmountRow
              key={row.key || 'total'}
              label={row.label}
              value={row.cells[at]?.value ?? reportValueText('rupiah', null)}
              strong={row === table.total}
              testID={`reports-month-lines-${row.key || 'total'}`}
            />
          ))}
      </Rows>
    </Sheet>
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
    <View testID="reports-journal">
      <View style={styles.tableHeader}>
        <View style={styles.tableTitle}>
          <Text style={styles.heading} accessibilityRole="header">
            {t('auth.reports.journal.title')}
          </Text>
        </View>
        <TextButton
          label={download.label}
          onPress={download.start}
          disabled={download.busy || read === null}
          edge="end"
          testID="reports-journal-download"
        />
      </View>
      <Text style={styles.compared}>{hint}</Text>
    </View>
  );
}

function ReportTable({
  table,
  file,
  onOpen,
  onOpenMonth,
}: {
  readonly table: ReportTableModel;
  readonly file: ReportFile;
  /** Untung per bulan: opens one month's lines. */
  readonly onOpenMonth: (month: string) => void;
  /** Opens the records behind a figure. */
  readonly onOpen: (figure: ReportFigure) => void;
}): React.JSX.Element {
  const download = useListDownload(
    table.rows.length === 0 ? null : reportDownload(table, file),
    false,
  );
  const testID = `reports-table-${table.id}`;
  const listed = useReportRows(table.rows);
  // What a table of many rows counts is said before them, never past the last one.
  const noteFirst = table.noteFirst && table.note !== null;
  const searchLabel = t('auth.reports.search', { what: table.label.header.toLowerCase() });
  const rows = table.total === null ? table.rows : [...table.rows, table.total];
  // Many rows of many figures (parts, technicians) read as one line each, the total in full above.
  const long = table.columns.length > 2 && table.rows.length > LONG_TABLE;
  // A row in full: each figure with its name and how it moved.
  const block = (row: ReportRowModel): React.JSX.Element => {
    const total = row === table.total;
    // A figure that is nothing and was nothing says nothing: a supplier owed only on time
    // lists no late groups. The first figure stays, unless no figure leads.
    const shownColumns = table.columns
      .map((column, index) => ({ column, cell: row.cells[index]! }))
      .filter(
        ({ cell }, index) =>
          (index === 0 && !table.apart) ||
          (cell.value !== 0 && cell.value !== null) ||
          cell.change !== null,
      );
    return (
      <View
        key={row.key || 'total'}
        style={total ? styles.totalBlock : undefined}
        testID={`${testID}-${row.key || 'total'}`}
      >
        <Text style={total ? styles.totalTitle : styles.blockTitle}>{row.label}</Text>
        <Rows>
          {shownColumns.map(({ column, cell }) => (
            <AmountRow
              key={column.id}
              label={column.header}
              value={cell.text}
              valueDetail={cell.change}
              onPress={
                column.opens && row.opens ? () => onOpen({ table, column, row, total }) : undefined
              }
              testID={`${testID}-${row.key || 'total'}-${column.id}`}
            />
          ))}
        </Rows>
        {total && table.note !== null && !noteFirst ? (
          <Text style={styles.compared}>{table.note}</Text>
        ) : null}
      </View>
    );
  };
  return (
    <View testID={testID}>
      <View style={styles.tableHeader}>
        <View style={styles.tableTitle}>
          <Text style={styles.heading} accessibilityRole="header">
            {table.title}
          </Text>
          {table.asOf === null ? null : <Text style={styles.compared}>{table.asOf}</Text>}
        </View>
        {download === null ? null : (
          <TextButton
            label={download.label}
            onPress={download.start}
            disabled={download.busy}
            edge="end"
            testID={`${testID}-download`}
          />
        )}
      </View>
      {/* Under the title and its button, on the full width. */}
      {noteFirst ? <Text style={styles.leadNote}>{table.note}</Text> : null}
      {table.rows.length === 0 ? (
        <Text style={styles.compared}>{t('auth.reports.emptyTable')}</Text>
      ) : table.id === 'months' && table.total !== null ? (
        // Twelve columns do not fit a phone: each month is a row with its profit, the newest first,
        // and opens to its lines.
        <>
          <Rows>
            {[
              table.columns.length - 1,
              ...table.columns
                .map((_, at) => at)
                .slice(0, -1)
                .reverse(),
            ].map((at) => {
              const column = table.columns[at]!;
              const whole = at === table.columns.length - 1;
              return (
                <AmountRow
                  key={column.key}
                  label={whole ? `${table.total!.label} ${yearOf(table)}` : column.header}
                  value={reportValueText('rupiah', table.total!.cells[at]?.value ?? null)}
                  strong={whole}
                  onPress={() => onOpenMonth(column.key)}
                  testID={`${testID}-${column.key}`}
                />
              );
            })}
          </Rows>
          <Text style={styles.compared}>{t('auth.reports.monthsHint')}</Text>
        </>
      ) : table.columns.length <= 2 ? (
        <>
          <Rows>
            {rows.map((row) => (
              <ShortRow
                key={row.key || 'total'}
                table={table}
                row={row}
                total={row === table.total}
                onOpen={onOpen}
                testID={`${testID}-${row.key || 'total'}`}
              />
            ))}
          </Rows>
          {table.note === null || noteFirst ? null : (
            <Text style={styles.compared}>{table.note}</Text>
          )}
        </>
      ) : (
        <View style={styles.blocks}>
          {/* Figures that stand apart (Kontrol staf) are read person by person, their total last. */}
          {(table.total === null || long ? [] : [table.total])
            .concat(long ? [] : table.rows)
            .map(block)}
          {listed.long ? (
            <SearchField
              value={listed.query}
              onChangeText={listed.setQuery}
              placeholder={searchLabel}
              accessibilityLabel={searchLabel}
              clearLabel={t('core.table.clearSearch')}
              testID={`${testID}-search`}
            />
          ) : null}
          {listed.total === 0 ? (
            <Text style={styles.compared}>{t('core.table.noMatches')}</Text>
          ) : null}
          {long && !table.apart && listed.total > 0 ? (
            // One heading for the figure every row ends in, as the PC's column has.
            <View style={styles.leadHeader}>
              <Text style={styles.compared}>{table.label.header}</Text>
              <Text style={styles.compared}>{table.columns[table.lead]?.header}</Text>
            </View>
          ) : null}
          {long ? (
            <Rows>
              {(table.total === null || table.apart || listed.searching
                ? listed.shown
                : [table.total, ...listed.shown]
              ).map((row) => (
                <ShortRow
                  key={row.key || 'total'}
                  table={table}
                  row={row}
                  total={row === table.total}
                  onOpen={onOpen}
                  oneLine
                  testID={`${testID}-${row.key || 'total'}`}
                />
              ))}
            </Rows>
          ) : null}
          {listed.more === null ? null : (
            <View style={styles.more}>
              <Text style={styles.compared}>
                {t('auth.reports.shownOf', { shown: listed.shown.length, total: listed.total })}
              </Text>
              <Button
                label={t('auth.reports.showMore')}
                variant="secondary"
                onPress={listed.more}
                testID={`${testID}-more`}
              />
            </View>
          )}
          {/* Figures that stand apart (Kontrol staf) are read person by person, their total last. */}
          {long && table.apart && table.total !== null ? block(table.total) : null}
          {long && table.note !== null && !noteFirst && !(table.apart && table.total !== null) ? (
            <Text style={styles.compared}>{table.note}</Text>
          ) : null}
        </View>
      )}
    </View>
  );
}

/** The most letters of figures that fit one line under a row on a phone. */
const FACTS_LINE = 44;

/** Past this many rows, a table of several figures lists each row on one line. */
const LONG_TABLE = 2;

/**
 * A table's row on one line: its money taken (else its first figure) beside its name with how it
 * moved under it, the other figures under the name. Nothing that was and is nothing is listed.
 * The total's share (all of it) is not repeated.
 */
function ShortRow({
  table,
  row,
  total,
  onOpen,
  oneLine = false,
  testID,
}: {
  readonly table: ReportTableModel;
  readonly row: ReportRowModel;
  readonly total: boolean;
  /** Opens the records of the row's figure that leads, else its first that has any. */
  readonly onOpen: (figure: ReportFigure) => void;
  /** Many figures under the name: they take the row's whole width. */
  readonly oneLine?: boolean;
  readonly testID: string;
}): React.JSX.Element {
  // Figures that stand apart have no lead: each is listed by its name, nothing beside the name.
  const lead = table.lead;
  const first = row.cells[lead];
  // "Bagian 52,8%" stays on one line, never its word on one and its figure on the next.
  // A total of shares is all of it: not repeated.
  const others = table.columns
    .map((column, index) => ({ column, cell: row.cells[index]!, index }))
    .filter(
      ({ column, cell, index }) =>
        index !== lead &&
        !(total && column.id === 'share') &&
        (table.apart
          ? cell.value !== 0 && cell.value !== null
          : cell.value !== 0 || cell.change !== null),
    )
    .map(({ column, cell }) => ({ label: column.header, value: cell.text }));
  // One figure of its own name (Neraca saldo's debit or credit) is the row's amount.
  const only = table.id === 'trial' && others.length === 1 ? others[0]! : null;
  const sentence = others
    .map(({ label, value }) => `${label} ${value}`.replaceAll(' ', '\u00a0'))
    .join('\u00a0· ');
  // Figures that fit a line read as one; more stand in columns, so the rows read down.
  const inColumns = only === null && others.length > 2 && sentence.length > FACTS_LINE;
  const detail = only !== null || inColumns ? undefined : sentence;
  const leadColumn = table.columns[lead];
  const opens =
    leadColumn?.opens === true && row.opens ? leadColumn : openableFigures(table, row)[0];
  return (
    <AmountRow
      label={row.label}
      onPress={opens === undefined ? undefined : () => onOpen({ table, column: opens, row, total })}
      value={only !== null ? only.value : table.apart ? '' : (first?.text ?? '–')}
      valueDetail={only !== null ? only.label : first?.change}
      detail={detail === '' ? undefined : detail}
      facts={inColumns ? others : undefined}
      factsListed={table.apart}
      detailWide={oneLine}
      strong={total}
      testID={testID}
    />
  );
}

/**
 * What Beranda shows on the phone: Perlu dicek, its cards (Ringkasan), Perkiraan uang, or one of the
 * reports.
 */
export type BerandaSection = 'attention' | 'summary' | 'ahead' | ReportId;

/** The reports opened now and then, picked under "Laporan"; Untung rugi stays in sight. */
const RARE_SECTIONS: ReadonlySet<BerandaSection> = new Set(
  REPORTS.filter((report) => report !== 'profit'),
);

/**
 * Beranda's one row of tabs: Perlu dicek for whoever answers requests, Ringkasan, Perkiraan uang for
 * whoever keeps the books, and Untung rugi. The other reports wait under "Laporan", a sheet of names
 * read down rather than a dozen swiped past; the one open joins the row.
 */
export function BerandaSections({
  value,
  onChange,
  attentionLabel,
  summary = true,
  ahead = false,
  reports,
  onMore,
}: {
  readonly value: BerandaSection;
  /** Opens the sheet of the reports that are not in the row (`BerandaReportsSheet`). */
  readonly onMore: () => void;
  readonly onChange: (section: BerandaSection) => void;
  /** Perlu dicek's name, where it is Beranda's first section. */
  readonly attentionLabel?: string | undefined;
  /** Ringkasan is theirs to read. */
  readonly summary?: boolean;
  /** Perkiraan uang is theirs to read. */
  readonly ahead?: boolean;
  /** The reports this person reads (`readableReports`). */
  readonly reports: readonly ReportId[];
}): React.JSX.Element {
  const options = [
    ...(attentionLabel === undefined
      ? []
      : [{ value: 'attention' as BerandaSection, label: attentionLabel }]),
    ...(summary ? [{ value: 'summary' as BerandaSection, label: t('auth.reports.summary') }] : []),
    ...(ahead ? [{ value: 'ahead' as BerandaSection, label: t('auth.ahead.tab') }] : []),
    ...reports.map(reportOption),
  ];
  const { shown, more } = splitViews(options, RARE_SECTIONS, value);
  return (
    <SegmentedControl<BerandaSection>
      options={shown}
      value={value}
      onChange={onChange}
      layout="sections"
      bleed
      more={more.length === 0 ? undefined : { label: t('auth.reports.title'), onPress: onMore }}
      testID="beranda-sections"
    />
  );
}

const reportOption = (id: ReportId) => ({
  value: id as BerandaSection,
  label: t(`auth.reports.tab.${id}`),
});

/** The reports under "Laporan". */
export function BerandaReportsSheet({
  value,
  reports,
  onChange,
  onClose,
}: {
  readonly value: BerandaSection;
  readonly reports: readonly ReportId[];
  readonly onChange: (section: BerandaSection) => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  const { more } = splitViews(reports.map(reportOption), RARE_SECTIONS, value);
  return (
    <MoreSheet
      title={t('auth.reports.title')}
      moves={more.map((option) => ({
        key: option.value,
        label: option.label,
        onPress: () => onChange(option.value),
      }))}
      onClose={onClose}
      testID="beranda-reports"
    />
  );
}

const styles = StyleSheet.create({
  // A readable column on a tablet; the phone fills it.
  page: { paddingTop: space.md, gap: space.md, width: '100%', maxWidth: 720, alignSelf: 'center' },
  range: { ...type.bodySm, fontWeight: '600', color: color.text },
  compared: { ...type.caption, color: color.textMuted },
  leadNote: { ...type.caption, color: color.textMuted, marginBottom: space.sm },
  // All three in sight: wrapped to a second line rather than scrolled past the edge.
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  rangeBlock: { gap: space.xs },
  headline: { ...type.title, ...numeric, color: color.text },
  tables: { gap: space.xl },
  // The last report stays, quieter, until the new one arrives.
  stale: { opacity: 0.5 },
  tableHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: space.md,
    marginBottom: space.sm,
  },
  // The heading's first line shares its middle with the button, whose touch area is taller.
  tableTitle: { flex: 1, gap: space.xs, paddingTop: (size.control - type.heading.lineHeight) / 2 },
  heading: { ...type.heading, color: color.text },
  blocks: { gap: space.lg },
  blockTitle: { ...type.bodySm, fontWeight: '600', color: color.text, marginBottom: space.xs },
  // The total leads the stores, set apart by more room under it.
  totalBlock: { paddingBottom: space.md },
  totalTitle: { ...type.bodyBold, color: color.text, marginBottom: space.xs },
  recordsBody: { gap: space.md },
  monthBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.sm,
    paddingHorizontal: space.md,
    borderRadius: radius.sm,
    backgroundColor: color.surfaceAlt,
  },
  monthText: { ...type.bodySm, flex: 1, color: color.text },
  monthBarTop: { alignItems: 'flex-start' },
  monthStatus: { ...type.bodySm, color: color.text },
  leadHeader: { flexDirection: 'row', justifyContent: 'space-between', gap: space.md },
  more: { gap: space.sm },
  monthActions: { gap: space.sm },
  monthAction: { flexShrink: 0 },
  monthStack: { flex: 1, alignItems: 'flex-start' },
  taxCard: { gap: space.md },
  monthBody: { ...type.body, color: color.text },
});
