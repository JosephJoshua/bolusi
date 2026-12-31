/**
 * Uang saat ini on a phone: every drawer with the cash in it now, then every drawer and QRIS, EDC and
 * bank account with what came in and went out over the period chosen (positions.tsx).
 */
import {
  AmountRow,
  EmptyState,
  Rows,
  SegmentedControl,
  Text,
  color,
  numeric,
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
  depositsLabel,
  positionLines,
  useMoneyPositions,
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
      dirty={false}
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
 * The positions themselves, with their period: the Uang saat ini step's body, and the body of another
 * store's Kas (a store visit), where they are the first thing an owner looks for.
 */
export function KasPositionsBody({
  now,
  onBack,
  first = true,
  testID,
}: {
  readonly now: () => number;
  readonly onBack: () => void;
  /** Whether it leads the screen; false under another section, which then leads. */
  readonly first?: boolean | undefined;
  readonly testID: string;
}): React.JSX.Element {
  const [nonce, setNonce] = useState(0);
  const { period, setPeriod, query } = useMoneyPositions(now, nonce);
  const lines =
    query.status === 'ready'
      ? {
          status: 'ready' as const,
          data: {
            ...positionLines(query.data.rows),
            banks: query.data.banks,
            deposits: query.data.deposits,
            uses: query.data.uses,
          },
        }
      : query;
  const periodPick = (
    <SegmentedControl
      size="compact"
      options={POSITION_PERIODS.map((value) => ({ value, label: tm(PERIOD_LABEL[value]) }))}
      value={period}
      onChange={setPeriod}
      testID={`${testID}.period`}
    />
  );

  return (
    <QueryView query={lines} onBack={onBack} onRetry={() => setNonce((n) => n + 1)} testID={testID}>
      {({ drawers, banks, flows, deposits, uses }) =>
        flows.length === 0 ? (
          <EmptyState title={tm('money.positions.none')} testID={`${testID}.empty`} />
        ) : (
          <View>
            {/* The cash in each drawer now leads; the period below moves only the flows. */}
            {drawers.length === 0 ? null : (
              <Section
                first={first}
                title={tm('money.positions.drawers')}
                testID={`${testID}.drawers`}
              >
                <Rows>
                  {drawers.map((drawer) => (
                    <AmountRow
                      key={drawer.ref}
                      label={drawer.name}
                      value={drawer.balance}
                      testID={`${testID}.drawer.${drawer.ref}`}
                    />
                  ))}
                </Rows>
              </Section>
            )}
            {banks.length === 0 ? null : (
              <Section
                first={first && drawers.length === 0}
                title={tm('money.positions.banks')}
                note={tm('money.positions.banksHint')}
                testID={`${testID}.banks`}
              >
                <Rows>
                  {banks.map((bank) => (
                    <AmountRow
                      key={bank.ref}
                      label={bank.name}
                      detail={
                        bank.includes === null
                          ? undefined
                          : tm('money.statement.includes', { names: bank.includes })
                      }
                      detailWide
                      value={bank.balance ?? tm('money.positions.unknown')}
                      tone={bank.balance === null ? 'muted' : 'text'}
                      note={bank.note}
                      testID={`${testID}.bank.${bank.ref}`}
                    />
                  ))}
                </Rows>
              </Section>
            )}
            {/* Customers' money inside the drawers and accounts: not the store's to spend. */}
            {deposits === null ? null : (
              <Section
                first={first && drawers.length === 0 && banks.length === 0}
                title={tm('money.positions.deposits')}
                note={tm('money.positions.depositsHint')}
                testID={`${testID}.deposits`}
              >
                <Rows>
                  <AmountRow
                    label={depositsLabel(deposits)}
                    value={deposits.total}
                    testID={`${testID}.deposits.total`}
                  />
                </Rows>
              </Section>
            )}
            <Section
              first={first && drawers.length === 0 && banks.length === 0 && deposits === null}
              title={tm('money.positions.period')}
              note={
                flows.length > drawers.length && banks.length === 0
                  ? tm('money.positions.accountsHint')
                  : null
              }
              testID={`${testID}.flows`}
            >
              <View style={styles.period}>{periodPick}</View>
              <Rows>
                {flows.map((flow) => (
                  <View key={flow.ref} style={styles.flow} testID={`${testID}.flow.${flow.ref}`}>
                    <Text style={styles.place}>{flow.name}</Text>
                    {/* Only what moved: a zero line says nothing, so it is left out. */}
                    <View style={styles.amounts}>
                      {flow.still ? (
                        <Text style={styles.still}>{tm('money.positions.still')}</Text>
                      ) : (
                        <>
                          {flow.inAmount === 0 ? null : (
                            <Text style={styles.amount}>{flow.in}</Text>
                          )}
                          {flow.outAmount === 0 ? null : (
                            <Text style={styles.amount}>{flow.out}</Text>
                          )}
                        </>
                      )}
                    </View>
                  </View>
                ))}
              </Rows>
            </Section>
            {/* Over the same period: each time a customer's money paid for something. */}
            {uses.length === 0 ? null : (
              <Section title={tm('money.positions.depositUses')} testID={`${testID}.uses`}>
                <Rows>
                  {uses.map((use) => (
                    <AmountRow
                      key={use.id}
                      label={use.title}
                      detail={use.detail}
                      detailWide
                      value={use.amount}
                      testID={`${testID}.use.${use.id}`}
                    />
                  ))}
                </Rows>
              </Section>
            )}
          </View>
        )
      }
    </QueryView>
  );
}

const styles = StyleSheet.create({
  period: { marginBottom: space.sm },
  flow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.md,
    paddingVertical: space.md,
  },
  place: { ...type.bodySm, color: color.text, flex: 1 },
  amounts: { alignItems: 'flex-end', gap: space.xs },
  amount: { ...type.bodySm, color: color.text, ...numeric },
  still: { ...type.bodySm, color: color.textMuted },
});
