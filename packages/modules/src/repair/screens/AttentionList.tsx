/**
 * AttentionList — Perlu dicek, the first place of an owner or Manajer: the requests they may
 * answer, oldest first, each opening straight on its answer; the servisans holding a part in another
 * Kualitas than agreed; then what else waits on them across
 * the store, as counts that open the list where it is worked off. Only what has something in it
 * shows; with nothing waiting the screen says so.
 */
import { formatMoney, formatRelative, t } from '@bolusi/i18n';
import {
  AmountRow,
  AppShell,
  Banner,
  Button,
  ConfirmSheet,
  Sheet,
  EmptyState,
  FreshGlow,
  Icon,
  ListRow,
  Rows,
  Text,
  TextButton,
  bleedMargins,
  bleedPadding,
  color,
  numeric,
  size,
  space,
  touch,
  type,
  useBleed,
  type IconName,
} from '@bolusi/ui';
import { approvalKindKey, ta } from '../../approvals/i18n.js';
import { refusedMessage, useTick } from '../../screen-kit/index.js';
import {
  ActionErrorBanner,
  QueryView,
  Section,
  type ScreenChrome,
} from '../../screen-kit/screens/views.js';
import { describeRepairApproval } from '../approval-copy.js';
import {
  ATTENTION_COUNTS,
  ATTENTION_COUNT_KEY,
  FLAGGED_COPY,
  attentionCount,
  attentionEmpty,
  readAttention,
  useMarkAllCountsChecked,
  useMarkCountChecked,
  type AttentionCount,
  type AttentionRequest,
  type FlaggedRow,
  type WrongGradeTicket,
} from '../attention.js';
import { wrongGradeLines } from '../part-grade-notice.js';
import type { TicketSummaryRow } from '../queries.js';
import { UNCOLLECTED_REFRESH_MS } from '../flows.js';
import { tn } from '../i18n.js';
import { useRepairQuery } from '../runtime.js';
import { usePriceGrades, usePriceTypes } from '../price-list.js';
import {
  marginDetail,
  marginPhones,
  marginTitle,
  useMarginAnswers,
  type PriceMarginRow,
} from '../price-margins.js';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

export interface AttentionListProps {
  readonly chrome: ScreenChrome;
  /** The clock requests' age and phones' wait are read against. */
  readonly now: () => number;
  /** This person's own changes the server refused, still to be looked at (the shell knows them). */
  readonly refused: number;
  readonly onOpenRequest: (row: AttentionRequest) => void;
  /** A servisan holding parts in another Kualitas than agreed, opened on its notice. */
  readonly onOpenTicket: (ticketId: string) => void;
  readonly onOpenList: (list: AttentionCount) => void;
  readonly onOpenSyncStatus: () => void;
  readonly testID?: string | undefined;
}

const ICON: Readonly<Record<AttentionCount, IconName>> = {
  missing: 'phoneDevice',
  uncollected: 'clock',
  belowZero: 'parts',
  partlyReceived: 'buy',
  opnameWaiting: 'count',
  opnameUnapplied: 'warning',
  refused: 'rejected',
};

export function AttentionList({
  chrome,
  now,
  refused,
  onOpenRequest,
  onOpenTicket,
  onOpenList,
  onOpenSyncStatus,
  testID = 'attention',
}: AttentionListProps): React.JSX.Element {
  const [reloadNonce, setReloadNonce] = useState(0);
  // A phone passes into "not collected" with nobody touching anything, so read again now and then.
  const hour = useTick(UNCOLLECTED_REFRESH_MS);
  const query = useRepairQuery(
    (rt) => readAttention(rt, now()),
    `attention:${String(reloadNonce)}:${String(hour)}`,
  );
  const bleed = useBleed();
  const readAt = now();
  // Which section a sheet was opened from names the sheet, so each kind's tests find their own.
  const [checking, setChecking] = useState<{ section: string; row: FlaggedRow } | null>(null);
  const check = useMarkCountChecked(() => setReloadNonce((n) => n + 1));
  const checkAll = useMarkAllCountsChecked(() => setReloadNonce((n) => n + 1));
  const [askingAll, setAskingAll] = useState<{
    section: string;
    rows: readonly FlaggedRow[];
  } | null>(null);
  const [refusedIn, setRefusedIn] = useState<string | null>(null);
  // A price under the owner's margin, opened to take the new price or keep it.
  const [pricing, setPricing] = useState<PriceMarginRow | null>(null);
  const answers = useMarginAnswers(() => setReloadNonce((n) => n + 1));
  const types = usePriceTypes('business');
  const grades = usePriceGrades();

  return (
    <AppShell
      title={tn('repair.attention.title')}
      titleVariant="root"
      syncChip={chrome.syncChip}
      avatar={chrome.avatar}
      // Requests, flagged cash and the counts can outgrow the screen at a large font.
      scrollable
      overlay={
        pricing !== null ? (
          <Sheet
            title={`${marginTitle(pricing, types, grades?.all ?? null)} · ${marginPhones(pricing)}`}
            subtitle={tn('repair.prices.margin.now', { amount: formatMoney(pricing.row.amount) })}
            closeLabel={t('core.action.close')}
            onClose={() => setPricing(null)}
            testID={`${testID}.margins.sheet`}
          >
            <View style={styles.sheet}>
              <Text style={styles.sheetDetail}>{marginDetail(pricing)}</Text>
              <Text style={styles.sheetAsk}>
                {tn('repair.prices.margin.ask', { minimum: pricing.minimum })}
              </Text>
              <Button
                label={tn('repair.prices.margin.use', { amount: formatMoney(pricing.suggested) })}
                onPress={() => {
                  const row = pricing;
                  setPricing(null);
                  answers.apply(row);
                }}
                testID={`${testID}.margins.sheet.use`}
              />
              <Button
                label={tn('repair.prices.margin.keep')}
                variant="secondary"
                onPress={() => {
                  const row = pricing;
                  setPricing(null);
                  answers.keep(row);
                }}
                testID={`${testID}.margins.sheet.keep`}
              />
            </View>
          </Sheet>
        ) : askingAll !== null ? (
          <ConfirmSheet
            title={tn('repair.attention.countChanges.checkAllAsk', {
              count: askingAll.rows.length,
            })}
            message={tn('repair.attention.countChanges.checkAllBody')}
            confirmLabel={tn('repair.attention.countChanges.checkAll')}
            tone="primary"
            onConfirm={() => {
              const asked = askingAll;
              setAskingAll(null);
              setRefusedIn(asked.section);
              checkAll.markAll(asked.rows);
            }}
            cancelLabel={t('core.action.cancel')}
            onCancel={() => setAskingAll(null)}
            testID={`${askingAll.section}.checkAllAsk`}
          />
        ) : checking === null ? null : (
          <ConfirmSheet
            title={tn('repair.attention.countChanges.confirm')}
            message={tn('repair.attention.countChanges.confirmBody')}
            confirmLabel={tn('repair.attention.countChanges.check')}
            tone="primary"
            onConfirm={() => {
              const asked = checking;
              setChecking(null);
              void check.mark(asked.row);
            }}
            cancelLabel={t('core.action.cancel')}
            onCancel={() => setChecking(null)}
            testID={`${checking.section}.confirm`}
          />
        )
      }
      testID={testID}
    >
      <QueryView
        query={query}
        onBack={onOpenSyncStatus}
        onRetry={() => setReloadNonce((n) => n + 1)}
        testID={testID}
      >
        {(attention) => {
          if (attentionEmpty(attention, refused)) {
            return (
              <EmptyState
                title={tn('repair.attention.empty')}
                hint={tn('repair.attention.emptyHint')}
                testID={`${testID}.empty`}
              />
            );
          }
          const wrongGrades = attention.wrongGrades ?? [];
          const lists = ATTENTION_COUNTS.map((key) => ({
            key,
            count: attentionCount(key, attention, refused),
          })).filter((list) => list.count > 0);
          return (
            <>
              <ActionErrorBanner
                errorCode={check.runner.errorCode}
                onDismiss={check.runner.clearError}
                testID={`${testID}.countChanges.error`}
              />
              {attention.requests.length === 0 ? null : (
                <Section
                  first
                  title={tn('repair.attention.requests', { count: attention.requests.length })}
                  testID={`${testID}.requests`}
                >
                  <Rows style={bleedMargins(bleed)}>
                    {attention.requests.map((row) => (
                      <RequestRow
                        key={row.request.id}
                        row={row}
                        readAt={readAt}
                        onOpen={onOpenRequest}
                        testID={`${testID}.request.${row.request.id}`}
                      />
                    ))}
                  </Rows>
                </Section>
              )}
              {wrongGrades.length === 0 ? null : (
                <Section
                  first={attention.requests.length === 0}
                  title={tn('repair.attention.wrongGrades', { count: wrongGrades.length })}
                  testID={`${testID}.wrongGrades`}
                >
                  <Rows style={bleedMargins(bleed)}>
                    {wrongGrades.map((row) => (
                      <WrongGradeRow
                        key={row.ticket.id}
                        row={row}
                        onOpen={onOpenTicket}
                        testID={`${testID}.wrongGrade.${row.ticket.id}`}
                      />
                    ))}
                  </Rows>
                </Section>
              )}
              {(attention.margins ?? []).length === 0 ? null : (
                <Section
                  first={attention.requests.length === 0 && wrongGrades.length === 0}
                  title={tn('repair.attention.margins.title', {
                    count: (attention.margins ?? []).length,
                  })}
                  testID={`${testID}.margins`}
                >
                  <ActionErrorBanner
                    errorCode={answers.runner.errorCode}
                    onDismiss={answers.runner.clearError}
                    testID={`${testID}.margins.error`}
                  />
                  <Text style={styles.hint}>{tn('repair.attention.margins.hint')}</Text>
                  <Rows>
                    {(attention.margins ?? []).map((row) => (
                      <AmountRow
                        key={row.id}
                        label={`${marginTitle(row, types, grades?.all ?? null)} · ${marginPhones(row)}`}
                        detail={marginDetail(row)}
                        value={formatMoney(row.row.amount)}
                        tone="text"
                        onPress={answers.runner.busy ? undefined : () => setPricing(row)}
                        testID={`${testID}.margin.${row.id}`}
                      />
                    ))}
                  </Rows>
                </Section>
              )}
              {attention.flagged.map((group, n) => {
                const copy = FLAGGED_COPY[group.kind];
                const section = `${testID}.${copy.id}s`;
                return (
                  <Section
                    key={group.kind}
                    first={
                      n === 0 &&
                      attention.requests.length === 0 &&
                      wrongGrades.length === 0 &&
                      (attention.margins ?? []).length === 0
                    }
                    title={tn(copy.title, { count: group.rows.length })}
                    action={
                      group.rows.length < 2 ? undefined : (
                        <TextButton
                          label={tn('repair.attention.countChanges.checkAll')}
                          onPress={() => setAskingAll({ section, rows: group.rows })}
                          disabled={check.runner.busy || checkAll.bulk.busy}
                          testID={`${section}.checkAll`}
                        />
                      )
                    }
                    testID={section}
                  >
                    {checkAll.bulk.refused.length === 0 || refusedIn !== section ? null : (
                      <Banner
                        variant="danger"
                        message={refusedMessage(checkAll.bulk.refused)}
                        actionLabel={t('core.action.close')}
                        onAction={checkAll.bulk.clear}
                        testID={`${section}.refused`}
                      />
                    )}
                    <Text style={styles.hint}>{tn(copy.hint)}</Text>
                    <Rows>
                      {group.rows.map((row) => (
                        <AmountRow
                          key={row.conflictId}
                          label={row.label}
                          detail={row.detail}
                          value={row.value}
                          tone={row.struck ? 'struck' : 'text'}
                          onPress={
                            check.runner.busy ? undefined : () => setChecking({ section, row })
                          }
                          freshId={row.conflictId}
                          testID={`${testID}.${copy.id}.${row.entityId}`}
                        />
                      ))}
                    </Rows>
                  </Section>
                );
              })}
              {lists.length === 0 ? null : (
                <Section
                  first={
                    attention.requests.length === 0 &&
                    wrongGrades.length === 0 &&
                    attention.flagged.length === 0 &&
                    (attention.margins ?? []).length === 0
                  }
                  title={tn('repair.attention.elsewhere')}
                  testID={`${testID}.lists`}
                >
                  <Rows style={bleedMargins(bleed)}>
                    {lists.map((list) => (
                      <ListRow
                        key={list.key}
                        leading={
                          <Icon name={ICON[list.key]} size={size.iconInline} color={color.text} />
                        }
                        primaryText={tn(ATTENTION_COUNT_KEY[list.key])}
                        trailing={<Text style={styles.count}>{String(list.count)}</Text>}
                        onPress={() => onOpenList(list.key)}
                        bleed={bleed}
                        testID={`${testID}.list.${list.key}`}
                      />
                    ))}
                  </Rows>
                </Section>
              )}
            </>
          );
        }}
      </QueryView>
    </AppShell>
  );
}

/** `A-0012 · Budi · Samsung Galaxy A14`: which servisan a row is on. */
function ticketLine(ticket: TicketSummaryRow): string {
  return [
    ticket.ticketNumber,
    ticket.customerName,
    [ticket.deviceBrand, ticket.deviceModel].filter((s) => s !== '').join(' '),
  ]
    .filter((s) => s !== '')
    .join(' · ');
}

/** One servisan holding a part in another Kualitas: the servisan, what was taken, what was agreed. */
function WrongGradeRow({
  row,
  onOpen,
  testID,
}: {
  readonly row: WrongGradeTicket;
  readonly onOpen: (ticketId: string) => void;
  readonly testID: string;
}): React.JSX.Element {
  const bleed = useBleed();
  const on = ticketLine(row.ticket);
  const lines = wrongGradeLines(row.parts, row.agreed);
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={[on, lines.taken, lines.agreed].join(', ')}
      onPress={() => onOpen(row.ticket.id)}
      android_ripple={{ color: color.surfaceAlt }}
      style={({ pressed }) => [
        styles.row,
        bleedPadding(bleed),
        { backgroundColor: pressed ? color.surfaceAlt : color.surface },
      ]}
    >
      <Text style={styles.ticket}>{on}</Text>
      <Text style={styles.on}>{lines.taken}</Text>
      <Text style={styles.asked}>{lines.agreed}</Text>
    </Pressable>
  );
}

/**
 * One request: what it is and what it is worth on the first line, the servisan it is on under it,
 * then who asked, why, and how long ago. Tapping opens the answer itself.
 */
function RequestRow({
  row,
  readAt,
  onOpen,
  testID,
}: {
  readonly row: AttentionRequest;
  readonly readAt: number;
  readonly onOpen: (row: AttentionRequest) => void;
  readonly testID: string;
}): React.JSX.Element {
  const bleed = useBleed();
  const { request, ticket } = row;
  const description = describeRepairApproval(request);
  const kind = ta(approvalKindKey(request.kind));
  const on = ticket === null ? request.targetName : ticketLine(ticket);
  const asked = ta('approvals.row.askedBy', {
    name: request.requestedByName ?? '–',
    reason: request.reason,
  });
  const age = formatRelative(Math.max(0, readAt - request.requestedAt));
  const label = [kind, description.amount ?? '', on ?? '', asked, age]
    .filter((s) => s !== '')
    .join(', ');
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() => onOpen(row)}
      android_ripple={{ color: color.surfaceAlt }}
      style={({ pressed }) => [
        styles.row,
        bleedPadding(bleed),
        { backgroundColor: pressed ? color.surfaceAlt : color.surface },
      ]}
    >
      <FreshGlow id={request.id} testID={`${testID}.fresh`} />
      <View style={styles.line}>
        <Text style={styles.kind}>{kind}</Text>
        {description.amount === null ? null : (
          <Text style={styles.amount} testID={`${testID}.amount`}>
            {description.amount}
          </Text>
        )}
      </View>
      {on === null ? null : <Text style={styles.on}>{on}</Text>}
      <View style={styles.line}>
        <Text style={styles.asked}>{asked}</Text>
        <Text style={styles.age}>{age}</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  sheet: { gap: space.md, paddingBottom: space.lg },
  sheetDetail: { ...type.body, color: color.textMuted },
  sheetAsk: { ...type.bodyBold, color: color.text },
  row: {
    minHeight: touch.rowMin,
    paddingVertical: space.md,
    gap: space.xs,
  },
  line: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  kind: { ...type.bodyBold, color: color.text, flex: 1 },
  ticket: { ...type.bodyBold, color: color.text },
  amount: { ...type.bodySm, fontWeight: '600', color: color.text, ...numeric },
  on: { ...type.bodySm, color: color.text },
  asked: { ...type.bodySm, color: color.textMuted, flex: 1 },
  age: { ...type.caption, color: color.textMuted },
  count: { ...type.bodySm, fontWeight: '600', color: color.text, ...numeric },
  hint: { ...type.bodySm, color: color.textMuted, marginBottom: space.sm },
});
