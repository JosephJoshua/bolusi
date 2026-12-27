// The records behind one figure of Laporan or Beranda on the PC, newest first: each one's number or
// name, when, where and who, and its own figures, adding up to it. One this PC keeps opens.
import type { ChartsFailure } from '@bolusi/device/bootstrap/ai-transport';
import {
  recordsTotal,
  reportStoreText,
  type RecordsModel,
  type ReportRowModel,
} from '@bolusi/device/models/reports/model';
import { holdLastWord, t } from '@bolusi/i18n';
import {
  reportDownload,
  useListDownload,
  useRecordPress,
  type ReportRecords,
} from '@bolusi/modules/screen-kit';
import { REPORT_MAX_RECORDS } from '@bolusi/schemas';
import { Banner, Button, Dialog, Skeleton, Tabs } from '@bolusi/ui-web';
import { clsx } from 'clsx';
import { CircleAlert, FileDown, WifiOff } from 'lucide-react';

export function RecordsDialog({
  title,
  about,
  records,
  figures,
  onLeave,
  testId,
}: {
  readonly title: string;
  /** The days it counts. */
  readonly about: string;
  readonly records: Pick<
    ReportRecords<unknown, RecordsModel, ChartsFailure>,
    'state' | 'close' | 'reload'
  >;
  /** Other figures of the same row to switch to. */
  readonly figures?:
    | {
        readonly options: readonly { readonly value: string; readonly label: string }[];
        readonly value: string;
        readonly onChange: (value: string) => void;
      }
    | undefined;
  /** Just before a record opens, so back finds the list as it was. */
  readonly onLeave: () => void;
  readonly testId: string;
}): React.JSX.Element {
  const opens = useRecordPress();
  const listed = records.state?.kind === 'listed' ? records.state.records : null;
  const table = listed?.tables[0] ?? null;
  const download = useListDownload(
    table === null || listed === null
      ? null
      : reportDownload(table, {
          title,
          range: about,
          store: reportStoreText(listed),
          cut: listed.cut,
        }),
    false,
  );
  // Parts to order have no moment of their own: no column of blanks for it.
  const dated = table?.rows.some((row) => row.cells[0]?.value != null) ?? false;
  const pressOf = (row: ReportRowModel) => {
    const press = opens(row.record);
    return press === undefined
      ? undefined
      : () => {
          onLeave();
          press();
        };
  };
  return (
    <Dialog
      open
      onRequestClose={records.close}
      title={title}
      description={about}
      closeLabel={t('core.action.close')}
      size="lg"
      testId={testId}
    >
      <div className="flex flex-col gap-3">
        {figures !== undefined && figures.options.length > 1 ? (
          <Tabs
            items={figures.options}
            value={figures.value}
            onChange={figures.onChange}
            label={title}
            testId={`${testId}.figures`}
          />
        ) : null}
        {table === null || table.rows.length === 0 ? null : (
          // What the list comes to, before its records: never past the last of a long one.
          <div className="flex items-center justify-between gap-3">
            <p
              className="flex flex-wrap items-baseline gap-x-4 tabular-nums"
              data-testid={`${testId}.total`}
            >
              {table.total === null && listed?.cut === true ? null : (
                <span className="text-text-muted">
                  {t('auth.reports.recordsCount', { count: table.rows.length })}
                </span>
              )}
              {recordsTotal(table).map((cell, index, all) => (
                <span key={index} className="font-semibold">
                  {all.length === 1
                    ? cell.text
                    : `${table.columns[index + 1]!.header} ${cell.text}`}
                </span>
              ))}
            </p>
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
        )}
        {records.state === null || records.state.kind === 'loading' ? (
          <Skeleton className="h-48" />
        ) : records.state.kind !== 'listed' ? (
          <Banner
            tone={records.state.kind === 'offline' ? 'warning' : 'danger'}
            icon={records.state.kind === 'offline' ? WifiOff : CircleAlert}
            message={t(`auth.reports.failure.${records.state.kind}`)}
            action={
              <Button
                variant="text"
                label={t('auth.charts.retry')}
                onClick={records.reload}
                data-testid={`${testId}.retry`}
              />
            }
          />
        ) : table === null || table.rows.length === 0 ? (
          <p className="text-body text-text-muted">{t('auth.reports.recordsEmpty')}</p>
        ) : (
          <div className="rounded-sm border border-border bg-surface">
            <table className="w-full border-collapse text-body">
              <thead className="sticky top-0">
                <tr className="border-b border-border bg-surface-alt">
                  {[table.label, ...(dated ? [table.columns[0]!] : [])].map((column) => (
                    <th
                      key={column.id}
                      scope="col"
                      className="px-3 py-2 text-left text-small font-semibold text-text-muted"
                    >
                      {column.header}
                    </th>
                  ))}
                  <th
                    scope="col"
                    className="px-3 py-2 text-left text-small font-semibold text-text-muted"
                  >
                    {table.detailHeader}
                  </th>
                  {table.columns.slice(1).map((column) => (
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
                  <tr
                    key={row.key}
                    className={clsx(index < table.rows.length - 1 && 'border-b border-border')}
                    data-testid={`${testId}.${row.key}`}
                  >
                    {/* A record's number is a code: never split at its hyphen. Names wrap. */}
                    <th
                      scope="row"
                      className={clsx(
                        'px-3 py-2 text-left align-top font-normal',
                        row.label.includes(' ') ? 'min-w-48' : 'whitespace-nowrap',
                      )}
                    >
                      <RecordName label={holdLastWord(row.label)} press={pressOf(row)} />
                    </th>
                    {dated ? (
                      <td className="px-3 py-2 align-top whitespace-nowrap tabular-nums text-text-muted">
                        {row.cells[0]?.text}
                      </td>
                    ) : null}
                    <td className="px-3 py-2 align-top text-text-muted">
                      {row.late === null ? null : (
                        <span className="block font-semibold text-warning">{row.late}</span>
                      )}
                      {row.detail}
                    </td>
                    {row.cells.slice(1).map((cell, cellIndex) => (
                      <td
                        key={cellIndex}
                        className="px-3 py-2 text-right align-top whitespace-nowrap tabular-nums"
                      >
                        {cell.text}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {listed?.cut === true ? (
          <p className="text-small text-text-muted">
            {t('auth.reports.recordsCut', { count: REPORT_MAX_RECORDS })}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}

/** A record's number or name, a link to it where this PC keeps it. */
function RecordName({
  label,
  press,
}: {
  readonly label: string;
  readonly press: (() => void) | undefined;
}): React.JSX.Element {
  return press === undefined ? (
    <>{label}</>
  ) : (
    <button
      type="button"
      onClick={press}
      className="-my-0.5 py-0.5 text-left font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-primary"
    >
      {label}
    </button>
  );
}
