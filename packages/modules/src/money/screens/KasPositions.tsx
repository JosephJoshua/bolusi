/**
 * Posisi kas on a phone: every drawer with the cash in it now, and every QRIS, EDC and bank account
 * with what came in and went out over the period chosen (positions.tsx).
 */
import {
  AmountRow,
  EmptyState,
  Rows,
  SegmentedControl,
  Text,
  color,
  space,
  type,
} from '@bolusi/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  FlowScreen,
  QueryView,
  Section,
  type ScreenChrome,
} from '../../screen-kit/screens/views.js';

import { tm } from '../i18n.js';
import {
  PERIOD_LABEL,
  POSITION_PERIODS,
  positionLines,
  useMoneyPositions,
  type PositionLine,
} from '../positions.js';

export interface KasPositionsProps {
  readonly chrome: ScreenChrome;
  readonly now: () => number;
  readonly onBack: () => void;
  readonly testID?: string | undefined;
}

export function KasPositions({
  chrome,
  now,
  onBack,
  testID = 'money.positions',
}: KasPositionsProps): React.JSX.Element {
  return (
    <FlowScreen
      chrome={chrome}
      title={tm('money.positions.title')}
      onBack={onBack}
      busy={false}
      errorCode={null}
      onClearError={() => undefined}
      testID={testID}
    >
      <KasPositionsBody now={now} onBack={onBack} testID={testID} />
    </FlowScreen>
  );
}

/**
 * The positions themselves, with their period: the Posisi kas step's body, and the body of another
 * store's Kas (a store visit), where they are the first thing an owner looks for.
 */
export function KasPositionsBody({
  now,
  onBack,
  testID,
}: {
  readonly now: () => number;
  readonly onBack: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const [nonce, setNonce] = useState(0);
  const { period, setPeriod, query } = useMoneyPositions(now, nonce);
  const lines =
    query.status === 'ready'
      ? { status: 'ready' as const, data: positionLines(query.data) }
      : query;
  const rows = (lines: readonly PositionLine[], kind: string) => (
    <Rows>
      {lines.map((line) => (
        <AmountRow
          key={line.ref}
          label={line.name}
          detail={line.detail ?? undefined}
          value={line.value ?? ''}
          testID={`${testID}.${kind}.${line.ref}`}
        />
      ))}
    </Rows>
  );

  return (
    <View>
      {/* The period moves only the in and out lines: a drawer's cash is always now. */}
      <Text style={styles.label}>{tm('money.positions.period')}</Text>
      <SegmentedControl
        size="compact"
        options={POSITION_PERIODS.map((value) => ({ value, label: tm(PERIOD_LABEL[value]) }))}
        value={period}
        onChange={setPeriod}
        testID={`${testID}.period`}
      />
      <QueryView
        query={lines}
        onBack={onBack}
        onRetry={() => setNonce((n) => n + 1)}
        testID={testID}
      >
        {({ drawers, accounts }) =>
          drawers.length + accounts.length === 0 ? (
            <EmptyState title={tm('money.positions.none')} testID={`${testID}.empty`} />
          ) : (
            <View>
              {drawers.length === 0 ? null : (
                <Section title={tm('money.positions.drawers')} testID={`${testID}.drawers`}>
                  {rows(drawers, 'drawer')}
                </Section>
              )}
              {accounts.length === 0 ? null : (
                <Section title={tm('money.positions.accounts')} testID={`${testID}.accounts`}>
                  <Text style={styles.hint}>{tm('money.positions.accountsHint')}</Text>
                  {rows(accounts, 'account')}
                </Section>
              )}
            </View>
          )
        }
      </QueryView>
    </View>
  );
}

const styles = StyleSheet.create({
  label: { ...type.bodySm, color: color.textMuted, marginBottom: space.sm },
  hint: { ...type.bodySm, color: color.textMuted, marginBottom: space.sm },
});
