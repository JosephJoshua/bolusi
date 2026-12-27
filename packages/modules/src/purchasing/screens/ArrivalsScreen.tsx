/**
 * ArrivalsScreen — "Barang datang" from Mulai: what suppliers and other stores have on the way here.
 * A tap counts that delivery in; saved, it is this list again for the next box.
 */
import { t } from '@bolusi/i18n';
import {
  AppShell,
  color,
  EmptyState,
  Rows,
  Section,
  space,
  Text,
  TextButton,
  type,
} from '@bolusi/ui';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ti } from '../../inventory/i18n.js';
import { ReceiveTransferStep } from '../../inventory/screens/transfers/ReceiveTransferStep.js';
import { useDoneNote, type PlaceStep } from '../../screen-kit/index.js';
import { RecordRow } from '../../screen-kit/screens/record-row.js';
import { ActionErrorBanner, QueryView, type ScreenChrome } from '../../screen-kit/screens/views.js';
import { useArrivals, type ArrivalLine, type Arriving } from '../arrivals.js';
import { buysParts } from '../constants.js';
import { tp } from '../i18n.js';
import { usePurchasingRuntime } from '../runtime.js';
import { ReceiveStep } from './ReceiveStep.js';

export interface ArrivalsScreenProps {
  readonly chrome: ScreenChrome;
  readonly onBack: () => void;
  /** Writes the order goods came without, for whoever buys. */
  readonly onNewOrder: () => void;
  readonly onRegisterPlaceStep: (step: PlaceStep | null) => void;
  readonly testID?: string | undefined;
}

export function ArrivalsScreen({
  chrome,
  onBack,
  onNewOrder,
  onRegisterPlaceStep,
  testID = 'purchasing.arrivals',
}: ArrivalsScreenProps): React.JSX.Element {
  const [now] = useState(() => Date.now());
  const [receiving, setReceiving] = useState<Arriving | null>(null);
  const { note, say } = useDoneNote();
  const { query, runner, openOrder, openTransfer } = useArrivals(now, (arriving) => {
    say(null);
    setReceiving(arriving);
  });
  const buys = buysParts(usePurchasingRuntime());

  useEffect(() => {
    onRegisterPlaceStep({
      back: receiving === null ? onBack : () => setReceiving(null),
      listBeside: false,
    });
    return () => onRegisterPlaceStep(null);
  }, [receiving, onBack, onRegisterPlaceStep]);

  const done = (said: string): void => {
    setReceiving(null);
    say(said);
  };
  if (receiving?.kind === 'order') {
    return (
      <ReceiveStep
        chrome={chrome}
        order={receiving.order}
        onDone={() => done(tp('purchasing.done.received'))}
        onCancel={() => setReceiving(null)}
      />
    );
  }
  if (receiving?.kind === 'transfer') {
    return (
      <ReceiveTransferStep
        chrome={chrome}
        transfer={receiving.transfer}
        onDone={(said) => done(ti(said))}
        onCancel={() => setReceiving(null)}
      />
    );
  }

  const rows = (lines: readonly ArrivalLine[], open: (id: string) => void): React.JSX.Element => (
    <Rows>
      {lines.map((line) => (
        <RecordRow
          key={line.key}
          title={line.from}
          chip={line.chip}
          details={line.details}
          meta={line.meta}
          selected={false}
          onPress={() => open(line.key)}
          testID={`${testID}.row.${line.key}`}
        />
      ))}
    </Rows>
  );
  return (
    <AppShell
      scrollable
      title={tp('purchasing.arrivals.title')}
      titleVariant="detail"
      onBack={onBack}
      backLabel={t('core.action.back')}
      syncChip={chrome.syncChip}
      avatar={chrome.avatar}
      testID={testID}
    >
      <ActionErrorBanner
        errorCode={runner.errorCode}
        onDismiss={runner.clearError}
        testID={`${testID}.error`}
      />
      {note === null ? null : <Text style={styles.note}>{note}</Text>}
      <QueryView query={query} onBack={onBack} onRetry={() => undefined} testID={testID}>
        {({ orders, transfers }) => (
          <>
            {orders.length + transfers.length === 0 ? (
              <EmptyState title={tp('purchasing.arrivals.empty')} testID={`${testID}.empty`} />
            ) : null}
            {orders.length === 0 ? null : (
              <Section
                title={tp('purchasing.arrivals.fromSupplier')}
                count={orders.length}
                first
                testID={`${testID}.orders`}
              >
                {rows(orders, openOrder)}
              </Section>
            )}
            {transfers.length === 0 ? null : (
              <Section
                title={tp('purchasing.arrivals.fromStore')}
                count={transfers.length}
                first={orders.length === 0}
                testID={`${testID}.transfers`}
              >
                {rows(transfers, openTransfer)}
              </Section>
            )}
            {/* Goods nobody ordered: whoever buys writes the order, anyone else asks for one. */}
            <View style={styles.unlisted}>
              {buys ? (
                <TextButton
                  label={tp('purchasing.arrivals.newOrder')}
                  onPress={onNewOrder}
                  edge="start"
                  testID={`${testID}.newOrder`}
                />
              ) : (
                <Text style={styles.note}>{tp('purchasing.arrivals.askOrder')}</Text>
              )}
            </View>
          </>
        )}
      </QueryView>
    </AppShell>
  );
}

const styles = StyleSheet.create({
  note: { ...type.bodySm, color: color.textMuted },
  unlisted: { marginTop: space.xl },
});
