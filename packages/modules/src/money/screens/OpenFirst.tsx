/**
 * "Kas belum dibuka" on a phone: the ask over the payment that waits for it, then Buka kas over the
 * whole screen. The payment stays as it was underneath and is saved once the drawer is counted.
 */
import { color, ConfirmSheet } from '@bolusi/ui';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import type { ScreenChrome } from '../../screen-kit/screens/views.js';
import { tm } from '../i18n.js';
import { OpenFirstGate } from '../open-first.js';
import { CountCashStep } from './KasSteps.js';

const TEST_ID = 'money.openFirst';

export function OpenFirstProvider({
  enabled,
  now,
  chrome,
  children,
}: {
  readonly enabled: boolean;
  readonly now: () => number;
  readonly chrome: ScreenChrome;
  readonly children: ReactNode;
}): React.JSX.Element {
  return (
    <OpenFirstGate enabled={enabled} now={now}>
      {(ask) => (
        <>
          {children}
          {ask.step === 'ask' ? (
            <ConfirmSheet
              title={tm('money.shift.ask.title')}
              message={tm('money.shift.ask.body')}
              confirmLabel={tm('money.shift.open')}
              tone="primary"
              onConfirm={ask.count}
              cancelLabel={tm('money.shift.ask.skip')}
              onCancel={ask.go}
              onBack={ask.leave}
              testID={TEST_ID}
            />
          ) : ask.step === 'count' ? (
            <View style={styles.cover} accessibilityViewIsModal>
              <CountCashStep
                chrome={chrome}
                now={now}
                shift="open"
                onDone={ask.go}
                onCancel={ask.leave}
                testID={`${TEST_ID}.count`}
              />
            </View>
          ) : null}
        </>
      )}
    </OpenFirstGate>
  );
}

const styles = StyleSheet.create({
  cover: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    backgroundColor: color.surface,
  },
});
