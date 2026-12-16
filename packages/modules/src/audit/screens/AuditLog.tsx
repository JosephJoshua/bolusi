/**
 * Riwayat perubahan on the phone: who changed what and when, newest first under each day, read live
 * from the server as the signed-in owner. A line opens its whole story in a sheet: what was refused
 * and why, what a staff change held before, and the device, time and place it was made on.
 */
import { formatDateTime, formatMoney, formatTime, joinFactsWhole, t } from '@bolusi/i18n';
import type { AuditEntry } from '@bolusi/schemas';
import {
  AppShell,
  Banner,
  Button,
  Chip,
  ChipWrap,
  EmptyState,
  ErrorState,
  Fact,
  FactGrid,
  ListRow,
  LoadingState,
  Rows,
  Sheet,
  Text,
  TextButton,
  UnauthorizedState,
  color,
  space,
  type,
  type IconName,
} from '@bolusi/ui';
import { useState, type ReactNode } from 'react';
import { Linking, StyleSheet, View } from 'react-native';

import { DAY_PRESETS, presetRange, type DayPreset } from '../../screen-kit/days.js';
import {
  ListFilterStep,
  ListToolsBar,
  useFilterStep,
  type OnFilterStep,
} from '../../screen-kit/screens/list-tools.js';
import type { ScreenChrome } from '../../screen-kit/screens/views.js';
import { listDownload } from '../../screen-kit/sheet.js';
import {
  AUDIT_AREAS,
  AUDIT_SHOWS,
  areaLabel,
  auditChanges,
  auditFacts,
  auditFlags,
  auditTitle,
  dayKey,
  lateText,
  madeOn,
  mapLink,
  partFact,
  receivedText,
  refusalText,
  type AuditFlag,
  type AuditShow,
} from '../lines.js';
import {
  NO_AUDIT_FILTERS,
  auditFilterCount,
  type AuditFilters,
  type AuditReader,
} from '../filters.js';
import { useAuditLog } from '../log.js';
import { AUDIT_SHEET_MAX, auditSheet } from '../sheets.js';

/** The place the log sits in: Tim's title, its section switch and the way back. */
export interface AuditPlace {
  readonly title: string;
  readonly sections?: ReactNode;
  readonly onBack: () => void;
}

export interface AuditLogScreenProps {
  readonly chrome: ScreenChrome;
  readonly place: AuditPlace;
  readonly read: AuditReader;
  readonly now: () => number;
  /** Opened from a record: its history only, named in the title. */
  readonly record?: { readonly id: string; readonly name: string } | null | undefined;
  /** Told while the filter step is open, so back closes it. */
  readonly onFilterStep?: OnFilterStep | undefined;
  readonly testID?: string | undefined;
}

const FLAG_ICON: Readonly<Record<AuditFlag['key'], IconName>> = {
  refused: 'ban',
  late: 'syncOffline',
  clockOff: 'clock',
  assistant: 'ask',
};

/** The quick day choices the phone offers; each holds the one before, so the widest picked wins. */
const PHONE_DAYS: readonly DayPreset[] = DAY_PRESETS.filter((preset) => preset !== 'thisMonth');

export function AuditLogScreen({
  chrome,
  place,
  read,
  now,
  record = null,
  onFilterStep,
  testID = 'audit.log',
}: AuditLogScreenProps): React.JSX.Element {
  const [filters, setFilters] = useState<AuditFilters>(NO_AUDIT_FILTERS);
  const [preset, setPreset] = useState<DayPreset | null>(null);
  const log = useAuditLog(read, filters, record?.id ?? null);
  const [openedId, setOpenedId] = useState<string | null>(null);
  const { open: filtering, show: showFilter, close: closeFilter } = useFilterStep(onFilterStep);
  const title =
    record === null ? t('auth.audit.title') : t('auth.audit.recordTitle', { name: record.name });
  const count = auditFilterCount(filters);
  const opened = log.entries?.find((entry) => entry.id === openedId) ?? null;

  if (filtering) {
    return (
      <ListFilterStep
        chrome={chrome}
        groups={[
          {
            key: 'shows',
            label: t('auth.audit.filter.show'),
            options: AUDIT_SHOWS.map((show) => ({
              value: show,
              label: t(`auth.audit.show.${show}`),
            })),
          },
          ...(log.stores.length > 1
            ? [
                {
                  key: 'storeIds',
                  label: t('auth.audit.filter.store'),
                  options: log.stores.map((store) => ({ value: store.id, label: store.name })),
                },
              ]
            : []),
          {
            key: 'userIds',
            label: t('auth.audit.filter.person'),
            options: log.people.map((person) => ({ value: person.id, label: person.name })),
          },
          ...(record === null
            ? [
                {
                  key: 'areas',
                  label: t('auth.audit.filter.area'),
                  options: AUDIT_AREAS.map((area) => ({ value: area, label: areaLabel(area) })),
                },
              ]
            : []),
          {
            key: 'days',
            label: t('auth.audit.filter.day'),
            options: PHONE_DAYS.map((value) => ({
              value,
              label: t(`core.table.filter.${value}`),
            })),
          },
        ]}
        picked={{
          shows: filters.shows,
          storeIds: filters.storeIds,
          userIds: filters.userIds,
          areas: filters.areas,
          days: preset === null ? [] : [preset],
        }}
        onApply={(picked) => {
          const days = picked.days ?? [];
          const widest = [...PHONE_DAYS].reverse().find((value) => days.includes(value)) ?? null;
          setPreset(widest);
          setOpenedId(null);
          setFilters({
            shows: (picked.shows ?? []) as AuditShow[],
            storeIds: picked.storeIds ?? [],
            userIds: picked.userIds ?? [],
            areas: picked.areas ?? [],
            days: widest === null ? null : presetRange(widest, now()),
          });
          closeFilter();
        }}
        onCancel={closeFilter}
        testID={`${testID}.filter`}
      />
    );
  }

  // What the filters let through, named, so the owner sees whose lines these are.
  const nameIn = (list: readonly { id: string; name: string }[], id: string) =>
    list.find((one) => one.id === id)?.name ?? null;
  const chosen = [
    ...filters.shows.map((show) => t(`auth.audit.show.${show}`)),
    ...filters.storeIds.map((id) => nameIn(log.stores, id)),
    ...filters.userIds.map((id) => nameIn(log.people, id)),
    ...filters.areas.map((area) => areaLabel(area)),
    ...(preset === null ? [] : [t(`core.table.filter.${preset}`)]),
  ].filter((label): label is string => label !== null);
  const today = dayKey(now());
  const days = groupByDay(log.entries ?? []);
  return (
    <AppShell
      scrollable
      title={record === null ? place.title : title}
      titleVariant={record === null ? 'root' : 'detail'}
      onBack={place.onBack}
      backLabel={t('core.action.back')}
      syncChip={chrome.syncChip}
      avatar={chrome.avatar}
      banner={chrome.banner}
      overlay={
        opened === null ? null : (
          <AuditSheet entry={opened} onClose={() => setOpenedId(null)} testID={`${testID}.open`} />
        )
      }
      testID={testID}
    >
      {record === null ? place.sections : null}
      <View style={styles.tools}>
        <ListToolsBar
          lead={count > 0 ? chosen.join(', ') : record === null ? t('auth.audit.lead.all') : title}
          actions={[
            {
              icon: 'filter',
              label: t('core.list.filter'),
              onPress: showFilter,
              badge: count,
              testID: `${testID}.filterOpen`,
            },
          ]}
          download={
            log.entries === null
              ? null
              : listDownload(auditSheet(title), () => log.readAll(AUDIT_SHEET_MAX))
          }
          narrowed={count > 0 || record !== null}
          testID={testID}
        />
      </View>
      {log.problem === 'denied' ? (
        <UnauthorizedState
          title={t('auth.audit.denied')}
          backLabel={t('core.action.back')}
          onBack={place.onBack}
          testID={`${testID}.denied`}
        />
      ) : log.problem !== null ? (
        <ErrorState
          title={t(log.problem === 'offline' ? 'auth.audit.offline' : 'auth.audit.failed')}
          offline={log.problem === 'offline'}
          retryLabel={t('core.action.retry')}
          onRetry={log.retry}
          testID={`${testID}.problem`}
        />
      ) : log.entries === null ? (
        <LoadingState testID={`${testID}.loading`} />
      ) : log.entries.length === 0 ? (
        <EmptyState title={t('auth.audit.empty')} testID={`${testID}.empty`} />
      ) : (
        <View style={styles.days}>
          {days.map(({ day, entries }) => (
            <View key={day} style={styles.day}>
              <Text style={styles.dayLabel} accessibilityRole="header">
                {day === today ? t('auth.audit.today') : day}
              </Text>
              <Rows inset>
                {entries.map((entry) => (
                  <AuditRow
                    key={entry.id}
                    entry={entry}
                    recordName={record?.name ?? null}
                    onPress={() => setOpenedId(entry.id)}
                    testID={`${testID}.entry.${entry.id}`}
                  />
                ))}
              </Rows>
            </View>
          ))}
          {log.more ? (
            <Button
              label={t('auth.audit.more')}
              variant="secondary"
              busy={log.loadingMore}
              onPress={log.loadMore}
              testID={`${testID}.more`}
            />
          ) : null}
        </View>
      )}
    </AppShell>
  );
}

function groupByDay(
  entries: readonly AuditEntry[],
): readonly { readonly day: string; readonly entries: readonly AuditEntry[] }[] {
  const days: { day: string; entries: AuditEntry[] }[] = [];
  for (const entry of entries) {
    const day = dayKey(entry.at);
    const last = days[days.length - 1];
    if (last?.day === day) last.entries.push(entry);
    else days.push({ day, entries: [entry] });
  }
  return days;
}

function AuditRow({
  entry,
  recordName,
  onPress,
  testID,
}: {
  readonly entry: AuditEntry;
  readonly recordName: string | null;
  readonly onPress: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const flags = auditFlags(entry);
  const facts = auditFacts(entry, recordName);
  return (
    <ListRow
      primaryText={auditTitle(entry)}
      // Each fact stays whole on its line (a servisan number, an amount); a long name may wrap.
      secondaryText={joinFactsWhole([formatTime(entry.at), entry.userName ?? '–', ...facts], 24)}
      danger={entry.kind === 'refused'}
      below={
        flags.length === 0 ? undefined : (
          <ChipWrap>
            {flags.map((flag) => (
              <Chip key={flag.key} label={flag.label} icon={FLAG_ICON[flag.key]} tone={flag.tone} />
            ))}
          </ChipWrap>
        )
      }
      onPress={onPress}
      testID={testID}
    />
  );
}

/** One line's whole story. */
function AuditSheet({
  entry,
  onClose,
  testID,
}: {
  readonly entry: AuditEntry;
  readonly onClose: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const changes = auditChanges(entry);
  const refusal = refusalText(entry);
  const late = lateText(entry);
  const received = receivedText(entry);
  const location = entry.location;
  return (
    <Sheet
      title={auditTitle(entry)}
      subtitle={[entry.userName ?? '–', formatDateTime(entry.at)].join(' · ')}
      closeLabel={t('core.action.close')}
      onClose={onClose}
      testID={testID}
    >
      <View style={styles.sheet}>
        {refusal === null ? null : (
          <Banner variant="danger" message={refusal} testID={`${testID}.refusal`} />
        )}
        {late === null && !entry.clockOff ? null : (
          <Banner
            variant="warning"
            message={[late, entry.clockOff ? t('auth.audit.detail.clockOff') : null]
              .filter((line) => line !== null)
              .join(' ')}
            testID={`${testID}.timing`}
          />
        )}
        {entry.subject === null &&
        entry.amount === null &&
        entry.part === null &&
        entry.note === null ? null : (
          <FactGrid>
            {entry.subject === null ? null : (
              <Fact label={t('auth.audit.col.record')} value={entry.subject} wide />
            )}
            {entry.amount === null ? null : (
              <Fact label={t('auth.audit.detail.amount')} value={formatMoney(entry.amount)} />
            )}
            {entry.part === null ? null : (
              <Fact label={t('auth.audit.detail.partLabel')} value={partFact(entry.part)} wide />
            )}
            {entry.note === null ? null : (
              <Fact label={t('auth.audit.detail.note')} value={entry.note} wide />
            )}
          </FactGrid>
        )}
        {changes.length === 0 ? null : (
          <View style={styles.part} testID={`${testID}.changes`}>
            <Text style={styles.partLabel} accessibilityRole="header">
              {t('auth.audit.detail.changes')}
            </Text>
            <View style={styles.changes}>
              {changes.map((change) => (
                <View key={change.key} style={styles.change}>
                  <Text style={styles.changeField}>{change.label}</Text>
                  <Text style={styles.changeValues}>
                    <Text style={styles.changeWord}>{change.beforeWord} </Text>
                    <Text style={styles.before}>{change.before}</Text>
                  </Text>
                  <Text style={styles.changeValues}>
                    <Text style={styles.changeWord}>{change.afterWord} </Text>
                    <Text style={styles.after}>{change.after}</Text>
                  </Text>
                  {change.difference === null ? null : (
                    <Text style={styles.changeValues}>
                      <Text style={styles.changeWord}>{t('auth.audit.detail.difference')} </Text>
                      <Text style={styles.after}>{change.difference}</Text>
                    </Text>
                  )}
                </View>
              ))}
            </View>
          </View>
        )}
        <View style={styles.part}>
          <Text style={styles.partLabel} accessibilityRole="header">
            {t('auth.audit.detail.where')}
          </Text>
          <FactGrid>
            <Fact label={t('auth.audit.detail.device')} value={madeOn(entry)} />
            {entry.storeName === null ? null : (
              <Fact label={t('auth.audit.detail.store')} value={entry.storeName} />
            )}
            {received === null ? null : (
              <Fact label={t('auth.audit.detail.received')} value={received} />
            )}
          </FactGrid>
          {location === null ? null : (
            <TextButton
              label={t('auth.audit.detail.openMap')}
              onPress={() => void Linking.openURL(mapLink(location))}
              testID={`${testID}.map`}
            />
          )}
        </View>
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  tools: { marginBottom: space.md },
  days: { gap: space.lg },
  day: { gap: space.sm },
  dayLabel: { ...type.bodySm, fontWeight: '600', color: color.textMuted },
  sheet: { gap: space.lg },
  part: { gap: space.sm },
  partLabel: { ...type.bodySm, fontWeight: '600', color: color.textMuted },
  changes: { gap: space.md },
  change: { gap: space.xs },
  changeField: { ...type.body, fontWeight: '600', color: color.text },
  changeValues: { ...type.body, color: color.textMuted },
  changeWord: { ...type.bodySm, color: color.textMuted },
  before: { color: color.textMuted },
  after: { color: color.text, fontWeight: '600' },
});
