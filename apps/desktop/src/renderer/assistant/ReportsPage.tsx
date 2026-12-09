// Laporan on the PC (docs/product-scope.md, "Laporan and Pembukuan"): the fixed owner reports as
// tabs, a period and a store over them, and each report's tables with every figure beside the
// period before. Counted on the server as the page opens; nothing is kept on the PC, so with no
// connection the page says so and offers to try again. Owners download each table to Excel.
import { reportLoader, type OverviewControls } from '@bolusi/device/bootstrap/assistant';
import type { ChartsFailure } from '@bolusi/device/bootstrap/ai-transport';
import {
  REPORT_PERIODS,
  reportMonths,
  reportPeriodKey,
  reportPeriodLabel,
  reportPeriodOf,
  type ReportModel,
  type ReportRowModel,
  type ReportTableModel,
} from '@bolusi/device/models/reports/model';
import { formatTime, t } from '@bolusi/i18n';
import { reportDownload, useListDownload, useReport } from '@bolusi/modules/screen-kit';
import { REPORTS, storeDayOf, type ReportId } from '@bolusi/schemas';
import {
  Banner,
  Button,
  Menu,
  PageHeader,
  Section,
  Segmented,
  Skeleton,
  StatePanel,
  Tabs,
} from '@bolusi/ui-web';
import { CalendarDays, ChartColumn, CircleAlert, FileDown, WifiOff } from 'lucide-react';
import { clsx } from 'clsx';
import { useEffect, useMemo, useState } from 'react';

const TEST_ID = 'desktop.reports';

export function ReportsPage({
  controls,
}: {
  readonly controls: OverviewControls;
}): React.JSX.Element {
  const load = useMemo(() => reportLoader(controls), [controls]);
  const report = useReport<ReportModel, ReportId, ChartsFailure>(load, 'stores', 'thisMonth');
  // The store switch offers what the report for every store covered, kept while one is shown.
  const [stores, setStores] = useState<ReportModel['stores']>([]);
  useEffect(() => {
    if (report.storeId === null && report.state.kind === 'listed') {
      setStores(report.state.overview.stores);
    }
  }, [report.state, report.storeId]);
  const shown = 'overview' in report.state ? report.state.overview : report.state.last;
  const failed =
    report.state.kind === 'listed' || report.state.kind === 'loading' ? null : report.state.kind;
  const months = reportMonths(storeDayOf(Date.now()));
  const period = reportPeriodOf(report.period);
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid={TEST_ID}>
      <PageHeader title={t('auth.reports.title')} />
      <div className="px-6">
        <Tabs
          items={REPORTS.map((id) => ({ value: id, label: t(`auth.reports.report.${id}`) }))}
          value={report.report}
          onChange={report.setReport}
          label={t('auth.reports.title')}
          testId={`${TEST_ID}.tabs`}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pt-4 pb-6">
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
          <div className="flex flex-wrap items-center gap-3">
            <Segmented
              options={REPORT_PERIODS.map((preset) => ({
                value: preset,
                label: t(`auth.reports.period.${preset}`),
              }))}
              value={period.kind === 'preset' ? period.preset : ''}
              onChange={(preset) => report.setPeriod(preset)}
              label={t('auth.overview.periodLabel')}
              testId={`${TEST_ID}.period`}
            />
            <Menu
              align="start"
              trigger={
                <Button
                  variant={period.kind === 'month' ? 'secondary' : 'text'}
                  icon={CalendarDays}
                  label={
                    period.kind === 'month'
                      ? reportPeriodLabel(report.period)
                      : t('auth.reports.period.pickMonth')
                  }
                  data-testid={`${TEST_ID}.month`}
                />
              }
              items={months.map((month) => ({
                key: month.month,
                label: month.label,
                onSelect: () => report.setPeriod(reportPeriodKey({ kind: 'month', ...month })),
              }))}
            />
            {stores.length > 1 ? (
              <Segmented
                options={[
                  { value: '', label: t('auth.overview.allStores') },
                  ...stores.map((store) => ({ value: store.id, label: store.name })),
                ]}
                value={report.storeId ?? ''}
                onChange={(id) => report.setStoreId(id === '' ? null : id)}
                label={t('auth.overview.storeLabel')}
                testId={`${TEST_ID}.store`}
              />
            ) : null}
          </div>
          {shown === null ? null : (
            <p className="text-small text-text-muted" data-testid={`${TEST_ID}.range`}>
              <span className="font-semibold text-text">{shown.range}</span>
              {' · '}
              {shown.compared}
              {report.state.kind === 'listed'
                ? ` · ${t('auth.overview.updated', { time: formatTime(report.state.at) })}`
                : ''}
            </p>
          )}
          {shown === null ? (
            report.state.kind === 'loading' ? (
              <div className="flex flex-col gap-4">
                <Skeleton className="h-8 w-64" />
                <Skeleton className="h-48" />
              </div>
            ) : null
          ) : shown.tables.length === 0 ? (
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
              {shown.tables.map((table) => (
                <ReportTable
                  key={`${shown.report}.${table.id}`}
                  table={table}
                  fileTitle={`${t(`auth.reports.report.${shown.report}`)} ${table.title} ${shown.range}`}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function ReportTable({
  table,
  fileTitle,
}: {
  readonly table: ReportTableModel;
  readonly fileTitle: string;
}): React.JSX.Element {
  const download = useListDownload(reportDownload(table, fileTitle), false);
  const testId = `${TEST_ID}.table.${table.id}`;
  // A narrow table keeps its figures near their names on a wide screen: a method and its amount
  // never sit a screen apart.
  return (
    <div className={table.columns.length <= 2 ? 'max-w-3xl' : 'max-w-6xl'}>
      <Section
        title={table.title}
        testId={testId}
        action={
          <div className="flex items-center gap-3">
            {table.asOf === null ? null : (
              <span className="text-small text-text-muted">{table.asOf}</span>
            )}
            {download === null ? null : (
              <Button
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
          <div className="overflow-x-auto rounded-sm border border-border bg-surface">
            <table className="w-full border-collapse text-body">
              <thead>
                <tr className="border-b border-border bg-surface-alt">
                  <th
                    scope="col"
                    className="px-3 py-2 text-left text-small font-semibold text-text-muted"
                  >
                    {table.label.header}
                  </th>
                  {table.columns.map((column) => (
                    <th
                      key={column.id}
                      scope="col"
                      className="px-3 py-2 text-right text-small font-semibold text-text-muted"
                    >
                      {column.header}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.rows.map((row, index) => (
                  <Row key={row.key} row={row} last={index === table.rows.length - 1} />
                ))}
              </tbody>
              {table.total === null ? null : (
                <tfoot>
                  <Row row={table.total} total last />
                </tfoot>
              )}
            </table>
          </div>
        )}
        {table.note === null ? null : (
          <p className="mt-2 text-small text-text-muted">{table.note}</p>
        )}
      </Section>
    </div>
  );
}

function Row({
  row,
  total = false,
  last,
}: {
  readonly row: ReportRowModel;
  readonly total?: boolean;
  readonly last: boolean;
}): React.JSX.Element {
  return (
    <tr
      className={clsx(
        total ? 'border-t-2 border-border bg-surface-alt' : !last && 'border-b border-border',
      )}
    >
      <th
        scope="row"
        className={clsx(
          'min-w-40 px-3 py-2 text-left align-top text-body',
          total ? 'font-semibold text-text' : 'font-normal text-text',
        )}
      >
        {row.label}
      </th>
      {row.cells.map((cell, index) => (
        <td key={index} className="px-3 py-2 text-right align-top whitespace-nowrap">
          <span
            className={clsx(
              'block tabular-nums',
              total ? 'font-semibold text-text' : 'text-text',
              cell.value === null && 'text-text-muted',
            )}
          >
            {cell.text}
          </span>
          {cell.change === null ? null : (
            <span className="block text-small text-text-muted tabular-nums">{cell.change}</span>
          )}
        </td>
      ))}
    </tr>
  );
}
