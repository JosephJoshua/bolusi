/**
 * A record's page as the phone draws it (screen-kit/record-page.ts): the card with whose it is,
 * where it stands and the figure it is opened for, then its lists with their sums, who recorded it,
 * and its final moves apart at the end. The main button and "Lainnya" stay at the bottom, the
 * warning above the page. On a tablet what follows the record sits beside it.
 */
import { formatMoney, keepCodeWhole, t } from '@bolusi/i18n';
import {
  AmountRow,
  AppShell,
  Banner,
  BottomActions,
  Button,
  Card,
  Chip,
  color,
  Columns,
  EmptyState,
  Fact,
  FactGrid,
  InlineAction,
  numeric,
  RowDivider,
  Rows,
  space,
  Text,
  TextButton,
  Timeline,
  touch,
  type,
  NameLine,
  type IconName,
} from '@bolusi/ui';
import { Fragment, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { wholeParts } from '../../shared/whole-parts.js';
import type { ActionRunner } from '../action.js';
import type { QueryState } from '../live.js';
import type {
  RecordAction,
  RecordActionIcon,
  RecordBlock,
  RecordPage,
  RecordRow,
} from '../record-page.js';
import { useRecordMove } from '../use-record-move.js';
import { ActionErrorBanner, MoreSheet, QueryView, Section, type ScreenChrome } from './views.js';

export interface RecordScreenProps<Move> {
  /** What kind of record it is ("Pesanan"): the screen's title. */
  readonly title: string;
  readonly chrome: ScreenChrome;
  /** The record's read, and its page once it is here; a record that is gone has none. */
  readonly query: QueryState<unknown>;
  readonly page: RecordPage<Move> | undefined;
  readonly onRetry: () => void;
  readonly onMove: (move: Move) => void;
  readonly onBack: () => void;
  /** Beside the list on a wide screen: the list is in view, so there is no back arrow. */
  readonly hideBack: boolean;
  /** Runs the moves made on the page itself. */
  readonly runner?: ActionRunner;
  /** What the last step did, shown until dismissed. */
  readonly notice: string | { readonly text: string; readonly tone: 'success' | 'danger' } | null;
  readonly onClearNotice: () => void;
  /** A sheet a move opened. */
  readonly overlay?: ReactNode;
  readonly testID: string;
}

/** Each move's picture, by the names the shared page gives them (the PC's: `desktop/action-icon.ts`). */
const ACTION_ICON: Readonly<Record<RecordActionIcon, IconName>> = {
  answer: 'reply',
  bill: 'bill',
  cancel: 'ban',
  check: 'check',
  copy: 'copy',
  delete: 'discard',
  edit: 'edit',
  pay: 'money',
  price: 'money',
  print: 'print',
  receive: 'unpacked',
  return: 'partFault',
  send: 'sendMessage',
  travel: 'shipping',
  undo: 'undo',
};

export function RecordScreen<Move>({
  title,
  chrome,
  query,
  page,
  onRetry,
  onMove,
  onBack,
  hideBack,
  runner,
  notice,
  onClearNotice,
  overlay,
  testID,
}: RecordScreenProps<Move>): React.JSX.Element {
  const [moreOpen, setMoreOpen] = useState(false);
  const move = useRecordMove(page, onMove);
  const busy = runner?.busy === true;
  const primary = page?.primary ?? null;
  // "Lainnya" is never alone across the bar: with no next step its corrections end the page.
  const more = primary === null ? [] : (page?.more ?? []);
  const warning = page?.warning ?? null;
  const settles = warning?.action ?? null;
  return (
    <AppShell
      scrollable
      wide={page?.blocks.some(isBeside) === true}
      title={title}
      titleVariant="detail"
      onBack={hideBack ? undefined : onBack}
      backLabel={t('core.action.back')}
      syncChip={chrome.syncChip}
      avatar={null}
      pageBanner={
        warning === null ? undefined : (
          <Banner
            variant="warning"
            message={warning.text}
            {...(settles === null
              ? {}
              : { actionLabel: settles.label, onAction: () => move(settles.move) })}
            testID={`${testID}.${warning.id}`}
          />
        )
      }
      banner={
        runner !== undefined && runner.errorCode !== null ? (
          <ActionErrorBanner
            errorCode={runner.errorCode}
            onDismiss={runner.clearError}
            testID={`${testID}.error`}
          />
        ) : notice !== null ? (
          <Banner
            variant={typeof notice !== 'string' && notice.tone === 'danger' ? 'danger' : 'info'}
            message={typeof notice === 'string' ? notice : notice.text}
            onPress={onClearNotice}
            testID={`${testID}.notice`}
          />
        ) : undefined
      }
      bottomAction={
        primary === null ? undefined : (
          <BottomActions
            primary={
              <Button
                label={primary.label}
                icon={ACTION_ICON[primary.icon]}
                onPress={() => move(primary.move)}
                busy={busy}
                disabled={busy}
                testID={`${testID}.${primary.id}`}
              />
            }
            more={
              more.length === 0 ? undefined : (
                <Button
                  label={t('core.action.more')}
                  variant="secondary"
                  onPress={() => setMoreOpen(true)}
                  disabled={busy}
                  testID={`${testID}.more.open`}
                />
              )
            }
          />
        )
      }
      overlay={
        moreOpen && more.length > 0 ? (
          <MoreSheet
            title={t('core.action.more')}
            moves={more.map((action) => ({
              key: action.id,
              label: action.label,
              icon: ACTION_ICON[action.icon],
              danger: action.danger,
              onPress: () => move(action.move),
            }))}
            onClose={() => setMoreOpen(false)}
            testID={`${testID}.more`}
          />
        ) : (
          overlay
        )
      }
      testID={testID}
    >
      <QueryView query={query} onBack={onBack} onRetry={onRetry} testID={testID}>
        {() =>
          page === undefined ? (
            <EmptyState
              title={t('core.notYetHere.title')}
              hint={t('core.notYetHere.hint')}
              testID={`${testID}.missing`}
            />
          ) : (
            <RecordView page={page} onMove={move} onBack={onBack} busy={busy} testID={testID} />
          )
        }
      </QueryView>
    </AppShell>
  );
}

const isBeside = (block: RecordBlock<unknown>): boolean =>
  block.kind !== 'text' && block.beside === true;

/** What every part of the page draws its moves with. */
interface Drawing<Move> {
  readonly onMove: (move: Move) => void;
  readonly onBack: () => void;
  readonly busy: boolean;
  readonly testID: string;
}

function RecordView<Move>({
  page,
  ...drawing
}: Drawing<Move> & { readonly page: RecordPage<Move> }): React.JSX.Element {
  const { onMove, busy, testID } = drawing;
  const send = page.send;
  const last = [...(page.primary === null ? page.more : []), ...page.last];
  // A lesser move sits beside the first list, which is what it changes.
  const first = page.blocks.find((block) => block.kind === 'rows');
  const draw = (block: RecordBlock<Move>): React.JSX.Element => (
    <Block
      key={block.id}
      block={block}
      action={(block === first ? page.secondary : null) ?? sectionAction(block)}
      {...drawing}
    />
  );
  const beside = page.blocks.filter(isBeside);
  return (
    <View testID={`${testID}.content`}>
      <Columns
        testID={`${testID}.columns`}
        start={
          <>
            <Card testID={`${testID}.summary`}>
              <Text style={styles.title}>{page.title}</Text>
              <View style={styles.chipLine}>
                <Chip {...page.chip} testID={`${testID}.stage`} />
              </View>
              {page.lead === null ? null : (
                <Text style={styles.lead} testID={`${testID}.lead`}>
                  {page.lead}
                </Text>
              )}
              {/* A record that goes by its number alone has its day beside it, not on one more line. */}
              <Text style={styles.meta}>
                {wholeParts([page.number, page.reference ?? page.when])}
              </Text>
              {page.reference === null || page.when === null ? null : (
                <Text style={styles.meta} testID={`${testID}.when`}>
                  {page.when}
                </Text>
              )}
              {page.facts.map((fact) => (
                <Text
                  key={fact.id}
                  style={fact.tone === 'text' ? styles.fact : styles.meta}
                  testID={`${testID}.${fact.id}`}
                >
                  {fact.text}
                </Text>
              ))}
              {send === null ? null : (
                <View style={styles.send}>
                  <TextButton
                    label={send.label}
                    icon="share"
                    edge="end"
                    onPress={() => onMove(send.move)}
                    disabled={busy}
                    testID={`${testID}.${send.id}`}
                  />
                </View>
              )}
            </Card>
            {page.blocks.filter((block) => !isBeside(block)).map(draw)}
          </>
        }
        end={beside.length === 0 ? null : beside.map(draw)}
      />

      {page.recorded === null ? null : <Text style={styles.recorded}>{page.recorded}</Text>}

      {last.length === 0 ? null : (
        <View style={styles.last}>
          {last.map((action) => (
            <ActionLink key={action.id} action={action} {...drawing} />
          ))}
        </View>
      )}
    </View>
  );
}

const sectionAction = <Move,>(block: RecordBlock<Move>): RecordAction<Move> | null =>
  block.kind === 'text' ? null : (block.action ?? null);

function ActionLink<Move>({
  action,
  onMove,
  busy,
  edge,
  testID,
}: Drawing<Move> & {
  readonly action: RecordAction<Move>;
  readonly edge?: 'end';
}): React.JSX.Element {
  return (
    <TextButton
      label={action.label}
      {...(action.spoken === undefined ? {} : { accessibilityLabel: action.spoken })}
      {...(action.danger === true ? { tone: 'danger' as const } : {})}
      edge={edge}
      onPress={() => onMove(action.move)}
      disabled={busy}
      testID={`${testID}.${action.id}`}
    />
  );
}

function Block<Move>({
  block,
  action,
  ...drawing
}: Drawing<Move> & {
  readonly block: RecordBlock<Move>;
  readonly action: RecordAction<Move> | null;
}): React.JSX.Element {
  const { onBack, testID } = drawing;
  if (block.kind === 'text') {
    return (
      <Text style={styles.meta} testID={`${testID}.${block.id}`}>
        {block.text}
      </Text>
    );
  }
  return (
    <Section
      title={block.title}
      action={action === null ? undefined : <ActionLink action={action} {...drawing} />}
      testID={`${testID}.${block.id}`}
    >
      {block.kind === 'unread' ? (
        <QueryView
          query={block.query}
          onBack={onBack}
          onRetry={block.onRetry}
          testID={`${testID}.${block.id}`}
        >
          {() => null}
        </QueryView>
      ) : block.kind === 'history' ? (
        <Timeline
          entries={block.events.map(({ open, ...event }) => ({
            ...event,
            ...(open === undefined ? {} : { onPress: () => drawing.onMove(open) }),
          }))}
          testID={`${testID}.timeline`}
        />
      ) : block.kind === 'details' ? (
        block.details.length === 0 ? (
          <Text style={styles.detail}>{block.empty}</Text>
        ) : (
          <FactGrid>
            {block.details.map((detail) => (
              <Fact
                key={detail.key}
                label={detail.label}
                value={detail.value}
                wide={detail.wide}
                testID={`${testID}.${block.id}.${detail.key}`}
              />
            ))}
          </FactGrid>
        )
      ) : (
        <>
          {block.rows.length === 0 && block.empty !== undefined ? (
            <Text style={styles.detail}>{block.empty}</Text>
          ) : (
            <Rows>
              {block.rows.map((row) => (
                <Row key={row.id} row={row} {...drawing} />
              ))}
            </Rows>
          )}
          {block.note === undefined ? null : (
            <Text style={[styles.warning, styles.note]} testID={`${testID}.${block.note.id}`}>
              {block.note.text}
            </Text>
          )}
          {block.totals.length === 0 ? null : (
            <View style={styles.totals}>
              {block.totals.map((total) => (
                <Fragment key={total.id}>
                  {total.ruled === true ? <RowDivider /> : null}
                  <AmountRow
                    label={total.label}
                    value={total.amount}
                    strong={total.strong}
                    tone={
                      total.struck === true ? 'struck' : total.strong === true ? 'text' : 'muted'
                    }
                    testID={`${testID}.${total.id}`}
                  />
                </Fragment>
              ))}
            </View>
          )}
        </>
      )}
    </Section>
  );
}

/**
 * The title takes the full width; the detail and the amount share the line under it. With a move or
 * a line through it, the amount sits beside the title and the detail runs its full width. A row that
 * opens another record, or whose one move is not a cancel, is a button as a whole.
 */
function Row<Move>({
  row,
  ...drawing
}: Drawing<Move> & { readonly row: RecordRow<Move> }): React.JSX.Element {
  const { onMove, busy, testID } = drawing;
  const id = `${testID}.${row.id}`;
  const action = row.action ?? null;
  const whole = row.open ?? (action === null || action.danger === true ? undefined : action.move);
  const content = <RowContent row={row} {...drawing} />;
  if (whole === undefined) {
    return (
      <View style={styles.row} testID={id}>
        {content}
      </View>
    );
  }
  return (
    <Pressable
      style={[styles.row, styles.pressable]}
      onPress={() => onMove(whole)}
      disabled={busy}
      accessibilityRole="button"
      {...(row.open !== undefined || action === null
        ? {}
        : { accessibilityLabel: action.spoken ?? action.label })}
      testID={id}
    >
      {content}
    </Pressable>
  );
}

function RowContent<Move>({
  row,
  ...drawing
}: Drawing<Move> & { readonly row: RecordRow<Move> }): React.JSX.Element {
  const id = `${drawing.testID}.${row.id}`;
  const action = row.action == null || row.action.quiet === true ? null : row.action;
  const title = keepCodeWhole(row.title);
  const detail = row.detail === null ? null : <Text style={styles.detail}>{row.detail}</Text>;
  // Only the last line of several makes room for the move at its end.
  const lines = row.detail?.split('\n') ?? [];
  const last = lines.pop();
  const end =
    row.count !== undefined ? (
      <Text style={[styles.detail, row.count.over ? styles.over : null]} testID={`${id}.qty`}>
        {row.count.text}
      </Text>
    ) : row.amount === null ? null : (
      <Text style={[styles.amount, row.struck === true ? styles.struck : null]}>
        {formatMoney(row.amount)}
      </Text>
    );
  return (
    <>
      {end !== null && action === null && detail !== null && row.struck !== true ? (
        <>
          <Text style={styles.name}>{title}</Text>
          <View style={styles.under}>
            {detail}
            <View style={styles.end}>{end}</View>
          </View>
        </>
      ) : (
        <>
          <NameLine name={title} end={end}>
            {action === null || lines.length === 0 ? null : (
              <Text style={styles.detail}>{lines.join('\n')}</Text>
            )}
          </NameLine>
          {action === null ? (
            detail
          ) : (
            <InlineAction action={<ActionLink action={action} edge="end" {...drawing} />}>
              {last === undefined ? null : <Text style={styles.detail}>{last}</Text>}
            </InlineAction>
          )}
        </>
      )}
      {row.standing === undefined ? null : <Text style={styles.standing}>{row.standing}</Text>}
      {row.warning === null ? null : (
        <Text style={styles.warning} testID={`${id}.hint`}>
          {row.warning}
        </Text>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  title: { ...type.heading, color: color.text },
  chipLine: { flexDirection: 'row', marginTop: space.sm },
  lead: { ...type.title, color: color.text, ...numeric, marginTop: space.md },
  meta: { ...type.bodySm, color: color.textMuted, marginTop: space.xs },
  fact: { ...type.bodySm, color: color.text, marginTop: space.xs },
  // At the end of the card, as an action under its text sits (`InlineAction`).
  send: { marginTop: space.sm, alignItems: 'flex-end' },
  row: { gap: space.xs, paddingVertical: space.sm },
  pressable: { minHeight: touch.min, justifyContent: 'center' },
  under: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    columnGap: space.md,
  },
  // Under a detail too long to share its line, the amount keeps to its column.
  end: { marginLeft: 'auto' },
  name: { ...type.name, color: color.text },
  detail: { ...type.bodySm, color: color.textMuted, ...numeric },
  standing: { ...type.bodySm, color: color.text, fontWeight: '600' },
  warning: { ...type.bodySm, color: color.warning },
  over: { color: color.warning, fontWeight: '600' },
  note: { marginTop: space.lg },
  amount: { ...type.name, color: color.text, ...numeric },
  struck: { color: color.textMuted, textDecorationLine: 'line-through' },
  // Space, not a line, sets the sum apart from the rows; one line sits above the total.
  totals: { marginTop: space.xl },
  recorded: { ...type.caption, color: color.textMuted, marginTop: space.lg },
  // Apart and centred at the end, as every record's final moves.
  last: { marginTop: space['2xl'], alignItems: 'center', gap: space.sm },
});
