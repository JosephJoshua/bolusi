/**
 * The records behind one figure of Laporan or Beranda, newest first: each one's number or name,
 * when, where and who, and its own amount, adding up to the figure. One this phone keeps opens.
 */
import type { ChartsFailure } from '@bolusi/device/bootstrap/ai-transport';
import {
  recordsTotal,
  reportStoreText,
  type RecordsModel,
} from '@bolusi/device/models/reports/model';
import { joinFactsWhole, t } from '@bolusi/i18n';
import {
  reportDownload,
  useListDownload,
  useRecordPress,
  type ReportRecords,
} from '@bolusi/modules/screen-kit';
import { REPORT_MAX_RECORDS } from '@bolusi/schemas';
import {
  AmountRow,
  Banner,
  LoadingState,
  Rows,
  SegmentedControl,
  Sheet,
  Text,
  TextButton,
  color,
  space,
  type,
} from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

export function RecordsSheet({
  title,
  about,
  records,
  figures,
  onLeave,
  testID,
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
  readonly testID: string;
}): React.JSX.Element {
  const opens = useRecordPress();
  const listed = records.state?.kind === 'listed' ? records.state.records : null;
  const table = listed?.tables[0] ?? null;
  const totals = table === null ? [] : recordsTotal(table);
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
  return (
    <Sheet
      title={title}
      subtitle={about}
      closeLabel={t('core.action.close')}
      onClose={records.close}
      testID={testID}
    >
      <View style={styles.body}>
        {figures !== undefined && figures.options.length > 1 ? (
          <SegmentedControl<string>
            options={figures.options}
            value={figures.value}
            onChange={figures.onChange}
            layout={figures.options.length > 2 ? 'scroll' : 'fill'}
            size="compact"
            testID={`${testID}-figures`}
          />
        ) : null}
        {records.state === null || records.state.kind === 'loading' ? (
          <LoadingState variant="skeleton" testID={`${testID}-loading`} />
        ) : records.state.kind !== 'listed' ? (
          <Banner
            variant={records.state.kind === 'offline' ? 'warning' : 'danger'}
            message={t(`auth.reports.failure.${records.state.kind}`)}
            actionLabel={t('auth.charts.retry')}
            onAction={records.reload}
            testID={`${testID}-failure`}
          />
        ) : table === null || table.rows.length === 0 ? (
          <Text style={styles.note}>{t('auth.reports.recordsEmpty')}</Text>
        ) : (
          <>
            <Rows>
              {table.total === null && listed?.cut === true ? null : (
                <AmountRow
                  label={t('auth.reports.recordsCount', { count: table.rows.length })}
                  value={totals.at(-1)?.text ?? ''}
                  detail={joinFactsWhole(
                    totals
                      .slice(0, -1)
                      .map((cell, index) => `${table.columns[index + 1]!.header} ${cell.text}`),
                  )}
                  strong
                  testID={`${testID}-total`}
                />
              )}
              {table.rows.map((row) => {
                // When first, then where and who; a second figure (pieces) after them.
                const [when, ...values] = row.cells;
                const facts = [
                  when?.text ?? null,
                  ...(row.detail?.split(' · ') ?? []),
                  ...table.columns
                    .slice(1, -1)
                    .map((column, index) => `${column.header}\u00a0${values[index]?.text ?? ''}`),
                ].filter((fact): fact is string => fact !== null && fact !== '');
                const press = opens(row.record);
                return (
                  <AmountRow
                    key={row.key}
                    label={row.label}
                    link={press !== undefined}
                    value={values.at(-1)?.text ?? ''}
                    detail={joinFactsWhole(facts)}
                    flag={row.late === null ? null : { text: row.late, tone: 'warning' }}
                    detailWide
                    onPress={
                      press === undefined
                        ? undefined
                        : () => {
                            onLeave();
                            press();
                          }
                    }
                    testID={`${testID}-${row.key}`}
                  />
                );
              })}
            </Rows>
            {listed?.cut === true ? (
              <Text style={styles.note}>
                {t('auth.reports.recordsCut', { count: REPORT_MAX_RECORDS })}
              </Text>
            ) : null}
            {download === null ? null : (
              <TextButton
                label={download.label}
                onPress={download.start}
                disabled={download.busy}
                edge="start"
                testID={`${testID}-download`}
              />
            )}
          </>
        )}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.md },
  note: { ...type.caption, color: color.textMuted },
});
