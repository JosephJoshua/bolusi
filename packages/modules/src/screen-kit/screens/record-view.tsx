/**
 * A record's page as the phone draws it (screen-kit/record-page.ts): the card with whose it is,
 * where it stands and the figure it is opened for, then its lists with their sums, who recorded it,
 * and its final moves apart at the end. The main button and the warning belong to the app shell:
 * the screen passes them to it from the same description.
 */
import { formatMoney } from '@bolusi/i18n';
import {
  AmountRow,
  Card,
  Chip,
  color,
  numeric,
  RowDivider,
  Rows,
  space,
  Text,
  TextButton,
  type,
} from '@bolusi/ui';
import { Fragment } from 'react';
import { StyleSheet, View } from 'react-native';

import { wholeParts } from '../../shared/whole-parts.js';
import type { RecordAction, RecordBlock, RecordPage, RecordRow } from '../record-page.js';
import { Section } from './views.js';

export interface RecordViewProps<Move> {
  readonly page: RecordPage<Move>;
  readonly onMove: (move: Move) => void;
  readonly testID: string;
}

export function RecordView<Move>({
  page,
  onMove,
  testID,
}: RecordViewProps<Move>): React.JSX.Element {
  // A lesser move sits beside the first list, which is what it changes.
  const first = page.blocks.findIndex((block) => block.kind === 'rows');
  return (
    <View testID={`${testID}.content`}>
      <Card testID={`${testID}.summary`}>
        <Text style={styles.title}>{page.title}</Text>
        <View style={styles.chipLine}>
          <Chip {...page.chip} testID={`${testID}.chip`} />
        </View>
        {page.lead === null ? null : (
          <Text style={styles.lead} testID={`${testID}.lead`}>
            {page.lead}
          </Text>
        )}
        <Text style={styles.meta}>{wholeParts([page.number, page.reference])}</Text>
        {page.due === null ? null : (
          <Text style={styles.meta} testID={`${testID}.due`}>
            {page.due}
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
      </Card>

      {page.blocks.map((block, i) => (
        <Fragment key={block.id}>
          <Block
            block={block}
            action={i === first ? page.secondary : null}
            onMove={onMove}
            testID={testID}
          />
        </Fragment>
      ))}

      <Text style={styles.recorded}>{page.recorded}</Text>

      {page.last.length === 0 ? null : (
        <View style={styles.last}>
          {page.last.map((action) => (
            <ActionLink key={action.id} action={action} onMove={onMove} testID={testID} />
          ))}
        </View>
      )}
    </View>
  );
}

function ActionLink<Move>({
  action,
  onMove,
  testID,
}: {
  readonly action: RecordAction<Move>;
  readonly onMove: (move: Move) => void;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <TextButton
      label={action.label}
      {...(action.spoken === undefined ? {} : { accessibilityLabel: action.spoken })}
      {...(action.danger === true ? { tone: 'danger' as const } : {})}
      onPress={() => onMove(action.move)}
      testID={`${testID}.${action.id}`}
    />
  );
}

function Block<Move>({
  block,
  action,
  onMove,
  testID,
}: {
  readonly block: RecordBlock<Move>;
  readonly action: RecordAction<Move> | null;
  readonly onMove: (move: Move) => void;
  readonly testID: string;
}): React.JSX.Element {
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
      action={
        action === null ? undefined : <ActionLink action={action} onMove={onMove} testID={testID} />
      }
      testID={`${testID}.${block.id}`}
    >
      <Rows>
        {block.rows.map((row) => (
          <Row key={row.id} row={row} onMove={onMove} testID={testID} />
        ))}
      </Rows>
      {block.totals.length === 0 ? null : (
        <View style={styles.totals}>
          {block.totals.map((total) => (
            <Fragment key={total.id}>
              {total.ruled === true ? <RowDivider /> : null}
              <AmountRow
                label={total.label}
                value={total.amount}
                strong={total.strong}
                tone={total.struck === true ? 'struck' : total.strong === true ? 'text' : 'muted'}
                testID={`${testID}.${total.id}`}
              />
            </Fragment>
          ))}
        </View>
      )}
    </Section>
  );
}

/** The title takes the full width; the detail and the amount share the line under it. */
function Row<Move>({
  row,
  onMove,
  testID,
}: {
  readonly row: RecordRow<Move>;
  readonly onMove: (move: Move) => void;
  readonly testID: string;
}): React.JSX.Element {
  const amount = (
    <Text style={[styles.amount, row.struck === true ? styles.struck : null]}>
      {formatMoney(row.amount)}
    </Text>
  );
  const action = row.action ?? null;
  return (
    <View style={styles.row} testID={`${testID}.${row.id}`}>
      {row.detail === null || row.struck === true || action !== null ? (
        <View style={styles.beside}>
          <View style={styles.words}>
            <Text style={styles.name}>{row.title}</Text>
            {row.detail === null ? null : <Text style={styles.detail}>{row.detail}</Text>}
            {action === null ? null : (
              <View style={styles.action}>
                <ActionLink action={action} onMove={onMove} testID={testID} />
              </View>
            )}
          </View>
          {amount}
        </View>
      ) : (
        <>
          <Text style={styles.name}>{row.title}</Text>
          <View style={styles.under}>
            <Text style={styles.detail}>{row.detail}</Text>
            <View style={styles.end}>{amount}</View>
          </View>
        </>
      )}
      {row.warning === null ? null : (
        <Text style={styles.warning} testID={`${testID}.${row.id}.hint`}>
          {row.warning}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  title: { ...type.heading, color: color.text },
  chipLine: { flexDirection: 'row', marginTop: space.sm },
  lead: { ...type.title, color: color.text, ...numeric, marginTop: space.md },
  meta: { ...type.bodySm, color: color.textMuted, marginTop: space.xs },
  fact: { ...type.body, color: color.text, marginTop: space.sm },
  row: { gap: space.xs, paddingVertical: space.sm },
  beside: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  words: { flex: 1, gap: space.xs },
  under: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    columnGap: space.md,
  },
  // Under a detail too long to share its line, the amount keeps to its column.
  end: { marginLeft: 'auto' },
  name: { ...type.body, color: color.text },
  detail: { ...type.bodySm, color: color.textMuted, ...numeric },
  warning: { ...type.bodySm, color: color.warning },
  amount: { ...type.body, color: color.text, ...numeric },
  struck: { color: color.textMuted, textDecorationLine: 'line-through' },
  action: { alignItems: 'flex-start', marginLeft: -space.sm },
  // Space, not a line, sets the sum apart from the rows; one line sits above the total.
  totals: { marginTop: space.xl },
  recorded: { ...type.caption, color: color.textMuted, marginTop: space.lg },
  // Apart and centred at the end, as every record's final moves.
  last: { marginTop: space['2xl'], alignItems: 'center', gap: space.sm },
});
