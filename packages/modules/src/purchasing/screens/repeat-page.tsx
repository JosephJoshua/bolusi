// A nota page photographed twice, on the phone: said once with the way to take one away, and
// asked about before its goods are counted twice. A nota that does say the same twice goes on.
import { t } from '@bolusi/i18n';
import { ConfirmSheet, Icon, Text, TextButton, color, size, space, type } from '@bolusi/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { tp } from '../i18n.js';
import type { NotaRepeat } from '../receive-form.js';

export function RepeatNotice({
  repeat,
  onRemove,
  testID,
}: {
  readonly repeat: NotaRepeat;
  readonly onRemove: (page: NotaRepeat) => void;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <View style={styles.notice} testID={testID}>
      <View style={styles.said}>
        <Icon name="warning" size={size.iconInline} color={color.warning} />
        <Text style={styles.text}>{repeat.text}</Text>
      </View>
      <TextButton
        label={tp('purchasing.notaOrder.removePage', { number: repeat.number })}
        edge="start"
        onPress={() => onRemove(repeat)}
        testID={`${testID}.remove`}
      />
    </View>
  );
}

/** Goes on at once, or asks first while a page repeats another. */
export function useRepeatAsk(
  repeat: NotaRepeat | null,
  to: 'receive' | 'order',
  act: () => void,
  testID: string,
): { readonly go: () => void; readonly sheet: React.JSX.Element | null } {
  const [asking, setAsking] = useState(false);
  return {
    go: () => (repeat === null ? act() : setAsking(true)),
    sheet:
      asking && repeat !== null ? (
        <ConfirmSheet
          title={tp(`purchasing.receive.nota.repeatTitle.${to}`)}
          message={repeat.message}
          confirmLabel={tp(`purchasing.receive.nota.repeatConfirm.${to}`)}
          tone="primary"
          onConfirm={() => {
            setAsking(false);
            act();
          }}
          cancelLabel={t('core.action.back')}
          onCancel={() => setAsking(false)}
          testID={`${testID}.repeatAsk`}
        />
      ) : null,
  };
}

const styles = StyleSheet.create({
  notice: { alignItems: 'flex-start' },
  said: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  text: { ...type.bodySm, color: color.warning, flexShrink: 1 },
});
