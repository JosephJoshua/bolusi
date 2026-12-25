/**
 * RestockStep — "Buat pesanan dari Perlu dipesan": the parts to get in, grouped by where each comes
 * from, at what Perlu dipesan says to order. Saving makes one order draft per supplier, to check and
 * send from Belanja, and asks each store (the Gudang) for its parts; parts with no source are apart.
 */
import { color, space, type, Text, TextButton, numeric, Rows } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { SpendWarningNote } from '../../money/screens/SpendWarningNote.js';
import { useOrderSpendWarning } from '../order-spend.js';
import {
  FlowScreen,
  QueryView,
  Section,
  type ScreenChrome,
} from '../../screen-kit/screens/views.js';
import { tp } from '../i18n.js';
import { useOftenFaulty } from '../often-faulty.js';
import {
  restockCaption,
  restockGroupCaption,
  restockSaveLabel,
  useMakeRestockDrafts,
  useRestockPlan,
  type RestockLine,
} from '../restock-form.js';
import { FaultyNote } from './FaultyNote.js';

export interface RestockStepProps {
  readonly chrome: ScreenChrome;
  /** Gets what to say about the drafts saved. */
  readonly onDone: (done: string) => void;
  readonly onCancel: () => void;
  readonly testID?: string | undefined;
}

export function RestockStep({
  chrome,
  onDone,
  onCancel,
  testID = 'purchasing.restock',
}: RestockStepProps): React.JSX.Element {
  const { query, swap } = useRestockPlan(0);
  const { runner, make } = useMakeRestockDrafts(onDone);
  const oftenFaulty = useOftenFaulty();
  const plan = query.status === 'ready' ? query.data : null;
  const count = (plan?.groups.length ?? 0) + (plan?.asks.length ?? 0);
  const spendWarning = useOrderSpendWarning(plan?.groups ?? []);
  return (
    <FlowScreen
      chrome={chrome}
      title={tp('purchasing.restock.title')}
      help={tp('purchasing.restock.lead')}
      dirty={false}
      onBack={onCancel}
      primaryLabel={restockSaveLabel(plan)}
      onPrimary={() => plan !== null && make(plan)}
      primaryDisabled={count === 0}
      primaryHint={count === 0 ? tp('purchasing.restock.none') : undefined}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      testID={testID}
    >
      <QueryView query={query} onBack={onCancel} onRetry={() => undefined} testID={testID}>
        {(data) => (
          <View>
            {spendWarning === null ? null : (
              <View style={styles.spend}>
                <SpendWarningNote warning={spendWarning} testID={`${testID}.spend`} />
              </View>
            )}
            {data.groups.length === 0 && data.asks.length === 0 && data.unknown.length === 0 ? (
              <Text style={styles.muted}>{tp('purchasing.restock.none')}</Text>
            ) : null}
            {data.groups.map((group, index) => (
              <Section
                key={group.supplierId}
                title={group.supplierName}
                first={index === 0}
                testID={`${testID}.group.${group.supplierId}`}
              >
                {restockGroupCaption(group) === null ? null : (
                  <Text style={styles.muted} testID={`${testID}.group.${group.supplierId}.draft`}>
                    {restockGroupCaption(group)}
                  </Text>
                )}
                <FaultyNote
                  note={oftenFaulty.supplier(group.supplierId)}
                  testID={`${testID}.group.${group.supplierId}.faulty`}
                />
                <Lines
                  onSwap={swap}
                  lines={group.lines}
                  noteOf={oftenFaulty.item}
                  testID={`${testID}.group.${group.supplierId}`}
                />
              </Section>
            ))}
            {data.asks.map((ask, index) => (
              <Section
                key={ask.storeId}
                title={ask.storeName}
                first={data.groups.length === 0 && index === 0}
                testID={`${testID}.ask.${ask.storeId}`}
              >
                <Text style={styles.muted}>{tp('purchasing.restock.askHint')}</Text>
                <Lines onSwap={swap} lines={ask.lines} testID={`${testID}.ask.${ask.storeId}`} />
              </Section>
            ))}
            {data.unknown.length === 0 ? null : (
              <Section
                title={tp('purchasing.restock.unknown')}
                first={data.groups.length === 0 && data.asks.length === 0}
                testID={`${testID}.unknown`}
              >
                <Text style={styles.muted}>{tp('purchasing.restock.unknownHint')}</Text>
                <Lines
                  onSwap={swap}
                  lines={data.unknown}
                  noteOf={oftenFaulty.item}
                  testID={`${testID}.unknown`}
                />
              </Section>
            )}
          </View>
        )}
      </QueryView>
    </FlowScreen>
  );
}

function Lines({
  lines,
  noteOf,
  onSwap,
  testID,
}: {
  readonly lines: readonly RestockLine[];
  /** What to say of a part that keeps failing; absent where it is asked from another store. */
  readonly noteOf?: ((itemId: string) => string | null) | undefined;
  readonly onSwap: (itemId: string) => void;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <Rows>
      {lines.map((line) => (
        <View key={line.itemId} style={styles.line} testID={`${testID}.line.${line.itemId}`}>
          <View style={styles.part}>
            <Text style={styles.name}>{line.name}</Text>
            <Text style={styles.caption}>{restockCaption(line)}</Text>
            <FaultyNote
              note={noteOf?.(line.itemId) ?? null}
              testID={`${testID}.line.${line.itemId}.faulty`}
            />
            {line.note === undefined ? null : <Text style={styles.caption}>{line.note}</Text>}
            {line.swap === undefined ? null : (
              <TextButton
                label={line.swap}
                onPress={() => onSwap(line.itemId)}
                edge="start"
                testID={`${testID}.line.${line.itemId}.swap`}
              />
            )}
          </View>
          <Text style={styles.qty}>{tp('purchasing.restock.line', { count: line.qty })}</Text>
        </View>
      ))}
    </Rows>
  );
}

const styles = StyleSheet.create({
  muted: { ...type.bodySm, color: color.textMuted, marginBottom: space.sm },
  spend: { marginBottom: space['2xl'] },
  line: { flexDirection: 'row', alignItems: 'baseline', gap: space.md, paddingVertical: space.sm },
  part: { flex: 1, gap: space.xs },
  name: { ...type.body, color: color.text },
  caption: { ...type.bodySm, color: color.textMuted },
  qty: { ...type.bodyBold, color: color.text, ...numeric },
});
