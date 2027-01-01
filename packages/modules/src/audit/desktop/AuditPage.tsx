/**
 * "Riwayat perubahan" on the PC and the web (owner decision 2026-12-16): who changed what and when,
 * newest first, read live from the server. A table with the filters an owner narrows it by, and a
 * line's whole story in the pane beside it: the record, the numbers, what a staff change set
 * before and after, the device, the spot, and when it reached the server.
 */
import { formatDay, formatDayTime, formatMoney, formatTime, t } from '@bolusi/i18n';
import type { AuditEntry } from '@bolusi/schemas';
import {
  Banner,
  Button,
  Chip,
  Fact,
  FactGrid,
  IconButton,
  LIST_PANE,
  listPaneGrid,
  OverflowText,
  PageHeader,
  Section,
  StatePanel,
  type ChipTone,
  type ColumnDef,
  type Crumb,
} from '@bolusi/ui-web';
import {
  Ban,
  Bot,
  CircleAlert,
  Clock,
  CloudOff,
  History,
  Lock,
  MapPin,
  WifiOff,
  X,
  type LucideIcon,
} from 'lucide-react';
import { Fragment, useMemo, useState } from 'react';

import { ChoiceFacet, DayFacet, TableFrame } from '../../screen-kit/desktop/table.js';
import { listDownload } from '../../screen-kit/sheet.js';
import { tableView, useTableView } from '../../screen-kit/table-view.js';
import {
  AUDIT_AREAS,
  AUDIT_SHOWS,
  areaLabel,
  auditChanges,
  auditFacts,
  auditFlags,
  auditTitle,
  subjectText,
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

export interface AuditPageProps {
  readonly read: AuditReader;
  readonly now: () => number;
  /** Where the page sits: Tim above it. */
  readonly trail?: readonly Crumb[] | undefined;
  /** Opened from a record: its history only, named in the title, until the owner widens it. */
  readonly record?: { readonly id: string; readonly name: string } | null | undefined;
  /** Back to the record it was opened from. */
  readonly onBack?: (() => void) | undefined;
}

type Column = ColumnDef<AuditEntry, unknown>;

const NO_FACETS: Readonly<Record<string, never>> = {};

const FLAG_ICON: Readonly<Record<AuditFlag['key'], LucideIcon>> = {
  refused: Ban,
  late: CloudOff,
  clockOff: Clock,
  assistant: Bot,
};

export function AuditPage({
  read,
  now,
  trail,
  record = null,
  onBack,
}: AuditPageProps): React.JSX.Element {
  const [filters, setFilters] = useState<AuditFilters>(NO_AUDIT_FILTERS);
  const [wide, setWide] = useState(false);
  const entity = record !== null && !wide ? record : null;
  const log = useAuditLog(read, filters, entity?.id ?? null);
  const [view, setView] = useTableView('audit.log', () => tableView(NO_FACETS));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const testId = 'audit.desk';
  const selected = log.entries?.find((entry) => entry.id === selectedId) ?? null;
  // The store only where there are several, and not while a line is open beside the list.
  const storeColumn = log.stores.length > 1 && selectedId === null;
  const manyStores = log.stores.length > 1;
  const recordName = entity?.name ?? null;
  const columns = useMemo(() => auditColumns(storeColumn, recordName), [storeColumn, recordName]);
  const set = (change: Partial<AuditFilters>) => {
    setSelectedId(null);
    setFilters((current) => ({ ...current, ...change }));
  };
  const title =
    entity === null ? t('auth.audit.title') : t('auth.audit.recordTitle', { name: entity.name });

  const problem =
    log.problem === null ? undefined : (
      <StatePanel
        icon={log.problem === 'offline' ? WifiOff : log.problem === 'denied' ? Lock : CircleAlert}
        title={t(
          log.problem === 'offline'
            ? 'auth.audit.offline'
            : log.problem === 'denied'
              ? 'auth.audit.denied'
              : 'auth.audit.failed',
        )}
        action={
          log.problem === 'denied' ? undefined : (
            <Button label={t('core.action.retry')} onClick={log.retry} />
          )
        }
        testId={`${testId}.problem`}
      />
    );

  const filtersShown = (
    <>
      <ChoiceFacet
        label={t('auth.audit.filter.show')}
        options={AUDIT_SHOWS.map((show) => ({ value: show, label: showLabel(show) }))}
        selected={filters.shows}
        onChange={(shows) => set({ shows: shows as AuditShow[] })}
        testId={`${testId}.filter.show`}
      />
      {manyStores ? (
        <ChoiceFacet
          label={t('auth.audit.filter.store')}
          options={log.stores.map((store) => ({ value: store.id, label: store.name }))}
          selected={filters.storeIds}
          onChange={(storeIds) => set({ storeIds })}
          testId={`${testId}.filter.store`}
        />
      ) : null}
      <ChoiceFacet
        label={t('auth.audit.filter.person')}
        options={log.people.map((person) => ({ value: person.id, label: person.name }))}
        selected={filters.userIds}
        onChange={(userIds) => set({ userIds })}
        testId={`${testId}.filter.person`}
      />
      {entity === null ? (
        <ChoiceFacet
          label={t('auth.audit.filter.area')}
          options={AUDIT_AREAS.map((area) => ({ value: area, label: areaLabel(area) }))}
          selected={filters.areas}
          onChange={(areas) => set({ areas })}
          testId={`${testId}.filter.area`}
        />
      ) : null}
      <DayFacet
        label={t('auth.audit.filter.day')}
        value={filters.days}
        onChange={(days) => set({ days })}
        now={now()}
        testId={`${testId}.filter.day`}
      />
    </>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid={testId}>
      <PageHeader
        title={title}
        trail={trail}
        trailLabel={t('core.nav.trail')}
        onBack={entity === null ? undefined : onBack}
        backLabel={t('core.action.back')}
        actions={
          entity === null ? undefined : (
            <Button
              label={t('auth.audit.all')}
              icon={History}
              onClick={() => {
                setSelectedId(null);
                setWide(true);
              }}
              data-testid={`${testId}.all`}
            />
          )
        }
      />
      <div className="flex min-h-0 flex-1 flex-col @container">
        <div className={listPaneGrid(selected !== null)}>
          <div className="flex min-h-0 min-w-0 flex-col">
            <TableFrame
              view={view}
              onViewChange={setView}
              rows={log.entries ?? []}
              total={log.entries === null ? null : log.entries.length}
              paged={false}
              loading={log.entries === null && log.problem === null}
              columns={columns}
              lockedColumns={['time', 'change']}
              getRowId={(row) => row.id}
              filters={filtersShown}
              filtered={auditFilterCount(filters) > 0}
              narrowed={entity !== null}
              download={
                log.entries === null
                  ? null
                  : listDownload(auditSheet(title), () => log.readAll(AUDIT_SHEET_MAX))
              }
              onResetFilters={() => set(NO_AUDIT_FILTERS)}
              selectedId={selectedId}
              onSelect={(row) => setSelectedId(row.id)}
              activateOnClick
              onActivate={(row) => setSelectedId(row.id)}
              empty={
                <StatePanel
                  icon={History}
                  title={t('auth.audit.empty')}
                  testId={`${testId}.empty`}
                />
              }
              problem={problem}
              rowHeight={64}
              rowAlign="start"
              label={title}
              testId={`${testId}.table`}
            />
            {log.more && log.problem === null ? (
              <div className="px-6 py-3">
                <Button
                  label={t('auth.audit.more')}
                  busy={log.loadingMore}
                  onClick={log.loadMore}
                  data-testid={`${testId}.more`}
                />
              </div>
            ) : null}
          </div>
          {selected === null ? null : (
            <div className={LIST_PANE}>
              <AuditPane entry={selected} onClose={() => setSelectedId(null)} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function showLabel(show: AuditShow): string {
  return t(`auth.audit.show.${show}`);
}

function FlagChips({ entry }: { readonly entry: AuditEntry }): React.JSX.Element | null {
  const flags = auditFlags(entry);
  if (flags.length === 0) return null;
  return (
    <span className="flex shrink-0 gap-1">
      {flags.map((flag) => (
        <Chip
          key={flag.key}
          label={flag.label}
          icon={FLAG_ICON[flag.key]}
          tone={flag.tone as ChipTone}
        />
      ))}
    </span>
  );
}

function auditColumns(manyStores: boolean, recordName: string | null): Column[] {
  return [
    {
      id: 'time',
      header: t('auth.audit.col.time'),
      enableSorting: false,
      meta: { track: '112px' },
      cell: ({ row: { original: entry } }) => (
        <span className="flex flex-col">
          <span className="tabular text-body text-text">{formatTime(entry.at)}</span>
          <span className="tabular text-small text-text-muted">{formatDay(entry.at)}</span>
        </span>
      ),
    },
    {
      id: 'change',
      header: t('auth.audit.col.change'),
      enableSorting: false,
      meta: { track: 'minmax(240px, 2fr)' },
      // What was done, marked when refused, late or off clock; the record and the figures under it.
      cell: ({ row: { original: entry } }) => {
        const facts = auditFacts(entry, recordName);
        return (
          <span className="flex min-w-0 flex-col">
            <span className="flex min-w-0 items-center gap-2">
              <OverflowText
                text={auditTitle(entry)}
                className={`min-w-0 shrink text-body font-semibold ${entry.kind === 'refused' ? 'text-danger-text' : 'text-text'}`}
              />
              <FlagChips entry={entry} />
            </span>
            {facts.length === 0 ? null : (
              <OverflowText
                text={facts.join(' · ')}
                className="tabular text-small text-text-muted"
              />
            )}
          </span>
        );
      },
    },
    {
      id: 'person',
      header: t('auth.audit.col.person'),
      enableSorting: false,
      meta: { track: 'minmax(150px, 1fr)' },
      cell: ({ row: { original: entry } }) => (
        <span className="flex min-w-0 flex-col">
          <OverflowText text={entry.userName ?? '–'} className="text-body text-text" />
          <OverflowText text={madeOn(entry)} className="text-small text-text-muted" />
        </span>
      ),
    },
    ...(manyStores
      ? [
          {
            id: 'store',
            header: t('auth.audit.col.store'),
            enableSorting: false,
            meta: { track: 'minmax(140px, 0.7fr)', fold: 1 },
            cell: ({ row: { original: entry } }) => (
              <OverflowText text={entry.storeName ?? '–'} className="text-body text-text" />
            ),
          } satisfies Column,
        ]
      : []),
  ];
}

/** One line's whole story, beside the list. */
function AuditPane({
  entry,
  onClose,
}: {
  readonly entry: AuditEntry;
  readonly onClose: () => void;
}): React.JSX.Element {
  const testId = 'audit.desk.pane';
  const changes = auditChanges(entry);
  const refusal = refusalText(entry);
  const late = lateText(entry);
  const received = receivedText(entry);
  return (
    <section
      aria-label={t('auth.audit.detail.title')}
      tabIndex={-1}
      className="flex min-h-0 flex-1 flex-col border-l border-border bg-surface focus:outline-none"
      data-testid={testId}
    >
      <header className="flex items-start gap-2 border-b border-border px-6 pb-4 pt-4">
        <div className="min-w-0 flex-1">
          <h2 className="text-title font-bold text-text" data-testid={`${testId}.title`}>
            {auditTitle(entry)}
          </h2>
          <p className="text-body text-text-muted">
            {[entry.userName ?? '–', formatDayTime(entry.at)].join(' · ')}
          </p>
        </div>
        <IconButton
          icon={X}
          label={t('core.action.close')}
          onClick={onClose}
          className="-mr-2"
          data-testid={`${testId}.close`}
        />
      </header>
      <div className="min-h-0 flex-1 scroll-pane-6">
        <div className="flex flex-col gap-8 pb-10 pt-4">
          {refusal === null ? null : (
            <div data-testid={`${testId}.refusal`}>
              <Banner tone="danger" message={refusal} />
            </div>
          )}
          {late === null && !entry.clockOff ? null : (
            <div data-testid={`${testId}.timing`}>
              <Banner
                tone="warning"
                message={[late, entry.clockOff ? t('auth.audit.detail.clockOff') : null]
                  .filter((line) => line !== null)
                  .join(' ')}
              />
            </div>
          )}
          <FactGrid>
            {entry.subject === null ? null : (
              <Fact label={t('auth.audit.col.record')} value={subjectText(entry)!} wide />
            )}
            {entry.amount === null ? null : (
              <Fact
                label={t('auth.audit.detail.amount')}
                value={<span className="tabular font-semibold">{formatMoney(entry.amount)}</span>}
              />
            )}
            {entry.part === null ? null : (
              <Fact label={t('auth.audit.detail.partLabel')} value={partFact(entry.part)} wide />
            )}
            {entry.note === null ? null : (
              <Fact label={t('auth.audit.detail.note')} value={entry.note} wide />
            )}
          </FactGrid>
          {changes.length === 0 ? null : (
            <Section title={t('auth.audit.detail.changes')}>
              <table className="w-full text-body" data-testid={`${testId}.changes`}>
                <thead>
                  <tr className="text-small text-text-muted">
                    <th className="pb-2 font-normal" />
                    {/* One entry's changes are all counts or none (a count sets one value). */}
                    <th className="pb-2 pr-3 text-right font-normal">{changes[0]!.beforeWord}</th>
                    <th className="pb-2 pl-3 text-right font-normal">{changes[0]!.afterWord}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {changes.map((change) => (
                    <Fragment key={change.key}>
                      <tr>
                        <td className="py-2 pr-3 text-text-muted">{change.label}</td>
                        <td className="tabular py-2 pr-3 text-right text-text-muted">
                          {change.before}
                        </td>
                        <td className="tabular py-2 text-right font-semibold text-text">
                          {change.after}
                        </td>
                      </tr>
                      {change.difference === null ? null : (
                        <tr>
                          <td className="py-2 pr-3 text-text-muted">
                            {t('auth.audit.detail.difference')}
                          </td>
                          <td />
                          <td className="tabular py-2 text-right font-semibold text-text">
                            {change.difference}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </Section>
          )}
          <Section title={t('auth.audit.detail.where')}>
            <FactGrid>
              <Fact label={t('auth.audit.detail.device')} value={madeOn(entry)} />
              {entry.storeName === null ? null : (
                <Fact label={t('auth.audit.detail.store')} value={entry.storeName} />
              )}
              {received === null ? null : (
                <Fact label={t('auth.audit.detail.received')} value={received} />
              )}
              {entry.location === null ? null : (
                <Fact
                  label={t('auth.audit.detail.place')}
                  value={
                    <a
                      href={mapLink(entry.location)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-primary underline-offset-2 hover:underline"
                      data-testid={`${testId}.map`}
                    >
                      <MapPin size={16} aria-hidden />
                      {t('auth.audit.detail.openMap')}
                    </a>
                  }
                />
              )}
            </FactGrid>
          </Section>
        </div>
      </div>
    </section>
  );
}
