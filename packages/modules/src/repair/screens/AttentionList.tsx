/**
 * AttentionList — Perlu dicek, the first place of an owner or Manajer. Its sections come in the one
 * order the PC shows too (`ATTENTION_SECTIONS`): the requests they may answer, oldest first, each
 * opening straight on its answer; the servisans holding a part in another Kualitas than agreed; the
 * cash records and stock counts the server flagged, each opening on what it is with "Tandai sudah
 * dicek" there; the prices whose part now leaves less than the owner's margin, each opening on the
 * price that keeps it, keeping the price, or naming the right part. Every row is drawn one way
 * (`AttentionRow`). Then what else waits on them across the
 * store, as counts that open the list where it is worked off. Only what has something in it shows;
 * with nothing waiting the screen says so.
 */
import { formatMoney, t } from '@bolusi/i18n';
import {
  AppShell,
  Banner,
  Button,
  ButtonRow,
  ConfirmSheet,
  EmptyState,
  Fact,
  FactGrid,
  FreshGlow,
  InlineAction,
  Rows,
  Sheet,
  ShellTabsProvider,
  Text,
  TextButton,
  bleedMargins,
  bleedPadding,
  color,
  numeric,
  space,
  touch,
  type,
  useBleed,
} from '@bolusi/ui';
import { refusedMessage, useTick } from '../../screen-kit/index.js';
import {
  ActionErrorBanner,
  QueryView,
  Section,
  type ScreenChrome,
} from '../../screen-kit/screens/views.js';
import {
  ATTENTION_COUNTS,
  ATTENTION_COUNT_KEY,
  ATTENTION_SECTION_COPY,
  attentionCount,
  attentionEmpty,
  attentionGroups,
  readAttention,
  useMarkAllCountsChecked,
  useMarkCountChecked,
  type AttentionCount,
  type AttentionItem,
  type AttentionLine,
  type AttentionRequest,
  type FlaggedRow,
} from '../attention.js';
import { UNCOLLECTED_REFRESH_MS } from '../flows.js';
import { tn } from '../i18n.js';
import { marginFacts, partSource, useMarginAnswers, type MarginFlag } from '../price-margins.js';
import { useRepairQuery } from '../runtime.js';
import { PricePartStep } from './PricePartStep.js';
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
  // The flagged record open, and the section it was opened from, which names its sheet.
  const [opened, setOpened] = useState<{ section: string; row: FlaggedRow } | null>(null);
  const check = useMarkCountChecked(() => setReloadNonce((n) => n + 1));
  const checkAll = useMarkAllCountsChecked(() => setReloadNonce((n) => n + 1));
  const [askingAll, setAskingAll] = useState<{
    section: string;
    rows: readonly FlaggedRow[];
  } | null>(null);
  const [refusedIn, setRefusedIn] = useState<string | null>(null);
  // The sections opened past their first rows, so a long one does not bury the ones under it.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());

  // A price under the margin open in its sheet, and the one whose part is being named.
  const [pricing, setPricing] = useState<MarginFlag | null>(null);
  const [picking, setPicking] = useState<MarginFlag | null>(null);
  const answers = useMarginAnswers(() => setReloadNonce((n) => n + 1));

  const open = (item: AttentionItem, section: string): void => {
    if (item.section === 'requests') onOpenRequest(item.request);
    else if (item.section === 'wrongGrades') onOpenTicket(item.ticket.ticket.id);
    else if (item.section === 'margins') setPricing(item.margin);
    else setOpened({ section, row: item.flagged });
  };

  if (picking !== null) {
    return (
      // A step of its own, so the place tabs make way as they do in every other flow.
      <ShellTabsProvider tabs={null}>
        <PricePartStep
          chrome={chrome}
          price={{ id: picking.row.id, title: picking.title, phones: picking.phones }}
          now={now}
          onChanged={() => setReloadNonce((n) => n + 1)}
          onBack={() => setPicking(null)}
          testID={`${testID}.part`}
        />
      </ShellTabsProvider>
    );
  }

  return (
    <AppShell
      title={tn('repair.attention.title')}
      titleVariant="root"
      syncChip={chrome.syncChip}
      avatar={chrome.avatar}
      // Requests, flagged records and the counts can outgrow the screen at a large font.
      scrollable
      overlay={
        askingAll !== null ? (
          // Marking many at once cannot be taken back, so it asks; one at a time is a step of its own.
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
        ) : pricing !== null ? (
          <Sheet
            title={pricing.title}
            subtitle={pricing.phones}
            closeLabel={t('core.action.close')}
            onClose={() => setPricing(null)}
            testID={`${testID}.margin.open`}
          >
            <MarginDetail
              flag={pricing}
              onChangePart={() => {
                setPicking(pricing);
                setPricing(null);
              }}
              testID={`${testID}.margin.open`}
            />
            {/* One question, two equal answers side by side, as every yes/no step asks. */}
            <View style={styles.answers}>
              <Text style={styles.question}>{tn('repair.prices.margin.ask')}</Text>
              <ButtonRow>
                <Button
                  label={tn('repair.prices.margin.keep')}
                  variant="secondary"
                  onPress={() => {
                    const flag = pricing;
                    setPricing(null);
                    answers.keep(flag.row);
                  }}
                  disabled={answers.runner.busy}
                  testID={`${testID}.margin.keep`}
                />
                <Button
                  label={tn('repair.prices.margin.use', {
                    amount: formatMoney(pricing.row.suggested),
                  })}
                  onPress={() => {
                    const flag = pricing;
                    setPricing(null);
                    answers.apply(flag.row);
                  }}
                  disabled={answers.runner.busy}
                  testID={`${testID}.margin.use`}
                />
              </ButtonRow>
            </View>
          </Sheet>
        ) : opened === null ? null : (
          <Sheet
            title={opened.row.line.what}
            closeLabel={t('core.action.close')}
            onClose={() => setOpened(null)}
            testID={`${opened.section}.open`}
          >
            <FlaggedDetail row={opened.row} testID={`${opened.section}.open`} />
            <Button
              label={tn('repair.attention.countChanges.check')}
              onPress={() => {
                const row = opened.row;
                setOpened(null);
                void check.mark(row);
              }}
              disabled={check.runner.busy}
              testID={`${opened.section}.check`}
            />
          </Sheet>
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
          const groups = attentionGroups(attention, readAt);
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
              <ActionErrorBanner
                errorCode={answers.runner.errorCode}
                onDismiss={answers.runner.clearError}
                testID={`${testID}.margins.error`}
              />
              {groups.map((group, n) => {
                const copy = ATTENTION_SECTION_COPY[group.section];
                const section = `${testID}.${copy.id}s`;
                const flagged = group.items.flatMap((item) =>
                  'flagged' in item ? [item.flagged] : [],
                );
                const shown = expanded.has(section)
                  ? group.items
                  : group.items.slice(0, SECTION_ROWS);
                return (
                  <Section
                    key={group.section}
                    first={n === 0}
                    title={tn(copy.title)}
                    count={group.items.length}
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
                    <Rows style={bleedMargins(bleed)}>
                      {shown.map((item) => (
                        <AttentionRow
                          key={item.id}
                          line={item.line}
                          freshId={'flagged' in item ? item.flagged.conflictId : item.id}
                          onPress={
                            check.runner.busy || answers.runner.busy
                              ? undefined
                              : () => open(item, section)
                          }
                          testID={`${testID}.${copy.id}.${item.id}`}
                        />
                      ))}
                    </Rows>
                    {/* Under the rows, on their left edge, so neither the heading nor the link is
                        squeezed beside the other. */}
                    {shown.length === group.items.length && flagged.length < 2 ? null : (
                      <View style={styles.sectionActions}>
                        {shown.length === group.items.length ? null : (
                          <TextButton
                            label={tn('repair.attention.seeAll', { count: group.items.length })}
                            onPress={() => setExpanded((open) => new Set(open).add(section))}
                            testID={`${section}.seeAll`}
                          />
                        )}
                        {flagged.length < 2 ? null : (
                          // At the right end, also when it is the only one.
                          <View style={styles.end}>
                            <TextButton
                              label={tn('repair.attention.countChanges.checkAll')}
                              accessibilityLabel={tn('repair.attention.countChanges.checkAllAsk', {
                                count: flagged.length,
                              })}
                              onPress={() => setAskingAll({ section, rows: flagged })}
                              disabled={check.runner.busy || checkAll.bulk.busy}
                              testID={`${section}.checkAll`}
                            />
                          </View>
                        )}
                      </View>
                    )}
                  </Section>
                );
              })}
              {lists.length === 0 ? null : (
                <Section
                  first={groups.length === 0}
                  title={tn('repair.attention.elsewhere')}
                  testID={`${testID}.lists`}
                >
                  <Rows style={bleedMargins(bleed)}>
                    {lists.map((list) => (
                      <CountRow
                        key={list.key}
                        label={tn(ATTENTION_COUNT_KEY[list.key])}
                        count={list.count}
                        onPress={() => onOpenList(list.key)}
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

/**
 * One row of Perlu dicek, whatever its section: what happened in bold with its value top-aligned
 * beside it, what it is on under it, then who and when, muted. The whole row opens it.
 */
function AttentionRow({
  line,
  freshId,
  onPress,
  testID,
}: {
  readonly line: AttentionLine;
  readonly freshId: string;
  readonly onPress: (() => void) | undefined;
  readonly testID: string;
}): React.JSX.Element {
  const bleed = useBleed();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={[line.what, line.value, line.on, line.note, line.meta]
        .filter((part) => part !== null)
        .join(', ')}
      onPress={onPress}
      android_ripple={{ color: color.surfaceAlt }}
      style={({ pressed }) => [
        styles.row,
        bleedPadding(bleed),
        { backgroundColor: pressed ? color.surfaceAlt : color.surface },
      ]}
    >
      <FreshGlow id={freshId} testID={`${testID}.fresh`} />
      <LineText line={line} testID={testID} />
    </Pressable>
  );
}

/** The three lines of an `AttentionLine`, shared by a row and a flagged record's sheet. */
function LineText({
  line,
  testID,
}: {
  readonly line: AttentionLine;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <>
      <View style={styles.first}>
        <Text
          style={[
            styles.what,
            line.tone === 'warning' ? styles.warning : null,
            line.tone === 'struck' ? styles.struck : null,
          ]}
        >
          {line.what}
        </Text>
        {line.value === null ? null : (
          <Text
            style={[styles.value, line.tone === 'struck' ? styles.struck : null]}
            testID={`${testID}.value`}
          >
            {line.value}
          </Text>
        )}
      </View>
      {line.on === null ? null : <Text style={styles.on}>{line.on}</Text>}
      {line.note === null ? null : <Text style={styles.note}>{line.note}</Text>}
      {line.meta === '' ? null : <Text style={styles.meta}>{line.meta}</Text>}
    </>
  );
}

/**
 * A flagged record opened: its value, what it is on and why, then the facts the row has no room
 * for (when it was made against when it came in, or the count against what it should have been),
 * before it is marked checked.
 */
function FlaggedDetail({
  row,
  testID,
}: {
  readonly row: FlaggedRow;
  readonly testID: string;
}): React.JSX.Element {
  const { line } = row;
  return (
    <View style={styles.detail}>
      <View style={styles.detailLines}>
        {line.value === null ? null : <Text style={styles.detailValue}>{line.value}</Text>}
        {line.on === null ? null : <Text style={styles.on}>{line.on}</Text>}
        {line.note === null ? null : <Text style={styles.note}>{line.note}</Text>}
      </View>
      <FactGrid>
        {row.facts.map((fact, n) => (
          <Fact
            key={fact.label}
            label={fact.label}
            value={fact.value}
            testID={`${testID}.fact.${String(n)}`}
          />
        ))}
      </FactGrid>
    </View>
  );
}

/**
 * A price under the margin opened: its price now, the part, what that costs now and the margin
 * left, then the facts (the price that keeps the margin among them) before it is answered.
 */
function MarginDetail({
  flag,
  onChangePart,
  testID,
}: {
  readonly flag: MarginFlag;
  readonly onChangePart: () => void;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <View style={styles.detail}>
      <View style={styles.detailLines}>
        <Text style={styles.part}>{flag.row.partName}</Text>
        <InlineAction
          action={
            <TextButton
              label={tn('repair.prices.margin.change')}
              onPress={onChangePart}
              testID={`${testID.replace(/\.open$/, '')}.change`}
            />
          }
        >
          <Text style={styles.on}>{partSource(flag.row.uses)}</Text>
        </InlineAction>
      </View>
      <FactGrid>
        {marginFacts(flag.row).map((fact, n) => (
          <Fact
            key={fact.label}
            label={fact.label}
            value={fact.value}
            testID={`${testID}.fact.${String(n)}`}
          />
        ))}
      </FactGrid>
    </View>
  );
}

/** What else waits, with how many: the number is the news, so it leads in weight. */
function CountRow({
  label,
  count,
  onPress,
  testID,
}: {
  readonly label: string;
  readonly count: number;
  readonly onPress: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const bleed = useBleed();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${String(count)}`}
      onPress={onPress}
      android_ripple={{ color: color.surfaceAlt }}
      style={({ pressed }) => [
        styles.countRow,
        bleedPadding(bleed),
        { backgroundColor: pressed ? color.surfaceAlt : color.surface },
      ]}
    >
      <Text style={styles.countLabel}>{label}</Text>
      <Text style={styles.count} testID={`${testID}.count`}>
        {String(count)}
      </Text>
    </Pressable>
  );
}

/** The rows a section shows before "Lihat semua", so the sections under a long one stay near. */
const SECTION_ROWS = 5;

const styles = StyleSheet.create({
  row: {
    minHeight: touch.rowMin,
    paddingVertical: space.md,
    gap: space.xs,
  },
  first: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  what: { ...type.bodyBold, color: color.text, flex: 1 },
  warning: { color: color.warning },
  struck: { color: color.textMuted, textDecorationLine: 'line-through' },
  value: { ...type.bodyBold, color: color.text, ...numeric },
  // What it is on is context, muted; the reason after it is what the owner reads, in text colour.
  on: { ...type.bodySm, color: color.textMuted },
  note: { ...type.bodySm, color: color.text },
  meta: { ...type.caption, color: color.textMuted },
  // "Lihat semua" on the rows' left edge (past the button's own padding), "Tandai semua" at the
  // right end, so the two read as different kinds of step.
  sectionActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    columnGap: space.lg,
    marginTop: space.xs,
    marginHorizontal: -space.sm,
  },
  end: { marginLeft: 'auto' },
  detail: { gap: space.lg, marginBottom: space.lg },
  answers: { gap: space.sm, marginBottom: space.sm },
  question: { ...type.bodySm, color: color.text },
  part: { ...type.bodyBold, color: color.text },
  detailLines: { gap: space.xs },
  detailValue: { ...type.heading, color: color.text, ...numeric },
  countRow: {
    minHeight: touch.min,
    paddingVertical: space.sm,
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: space.md,
  },
  countLabel: { ...type.bodySm, color: color.text, flex: 1 },
  // The number is the news, so it leads in weight, on its label's line and size.
  count: { ...type.bodySm, fontWeight: '600', color: color.text, ...numeric },
});
