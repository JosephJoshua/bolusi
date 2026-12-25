/**
 * "Pembulatan tunai" opened from Pengaturan on the phone: the step this store rounds a sale paid
 * all in cash to. The choice and the save live in `useCashRoundingSettings`.
 */
import { ListRow, Rows, space } from '@bolusi/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useDoneNote, type DiscardGuard } from '../../screen-kit/index.js';
import { useDiscardConfirm } from '../../screen-kit/screens/discard.js';
import { FlowScreen, QueryView, type ScreenChrome } from '../../screen-kit/screens/views.js';
import { CASH_ROUNDING_CHOICES, useCashRoundingSettings } from '../cash-rounding-settings.js';
import { tsales } from '../i18n.js';

export interface CashRoundingSurfaceProps {
  readonly chrome: ScreenChrome;
  readonly onClose: () => void;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
}

export function CashRoundingSurface({
  chrome,
  onClose,
  onRegisterDiscardGuard,
}: CashRoundingSurfaceProps): React.JSX.Element {
  const [retry, setRetry] = useState(0);
  const settings = useCashRoundingSettings(retry);
  const { note, say } = useDoneNote();
  const testID = 'sales.rounding';
  const discard = useDiscardConfirm({
    dirty: settings.dirty,
    copy: {
      title: tsales('sales.discard.title'),
      message: tsales('sales.discard.message'),
      confirm: tsales('sales.discard.confirm'),
      keep: tsales('sales.discard.keep'),
    },
    onRegisterDiscardGuard,
    testID,
  });
  return (
    <FlowScreen
      chrome={chrome}
      title={tsales('sales.rounding.title')}
      help={tsales('sales.rounding.hint')}
      dirty="asks"
      onBack={() => discard.requestLeave(onClose)}
      overlay={discard.overlay}
      notice={note}
      onClearNotice={() => say(null)}
      primaryLabel={tsales('sales.rounding.save')}
      onPrimary={() => settings.save(say)}
      primaryDisabled={!settings.dirty}
      busy={settings.runner.busy}
      errorCode={settings.runner.errorCode}
      onClearError={settings.runner.clearError}
      testID={testID}
    >
      <QueryView
        query={settings.query}
        onBack={onClose}
        onRetry={() => setRetry((n) => n + 1)}
        testID={`${testID}.query`}
      >
        {() => (
          <View style={styles.bleed}>
            <Rows>
              {CASH_ROUNDING_CHOICES.map((choice) => (
                <ListRow
                  key={choice.value}
                  primaryText={choice.label()}
                  selected={choice.value === `${settings.step}`}
                  onPress={() => settings.pick(choice.value)}
                  testID={`${testID}.step.${choice.value}`}
                />
              ))}
            </Rows>
          </View>
        )}
      </QueryView>
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  // The rows run to the screen's edges, as every list of rows does.
  bleed: { marginHorizontal: -space.lg },
});
