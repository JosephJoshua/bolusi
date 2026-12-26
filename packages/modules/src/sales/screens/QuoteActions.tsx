/**
 * A quote's "Cetak penawaran" and "Kirim penawaran" on the phone, under the saved step and on a
 * quote opened from Pesanan. WhatsApp opens on the buyer's number, as a receipt does.
 */
import { Button, color, space, Text, TextButton, type } from '@bolusi/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { tsales } from '../i18n.js';
import type { QuoteView } from '../quote-list.js';
import { sendByWhatsApp } from './ReceiptActions.js';

export function QuoteActions({
  view,
  testID,
}: {
  readonly view: QuoteView;
  readonly testID: string;
}): React.JSX.Element {
  const [sendFailed, setSendFailed] = useState(false);
  const send = (): void => {
    if (view.message === null) return;
    setSendFailed(false);
    sendByWhatsApp(view.message).catch(() => setSendFailed(true));
  };
  return (
    <>
      <View style={styles.actions}>
        {view.canPrint ? (
          <Button
            label={tsales('sales.quote.print')}
            variant="secondary"
            onPress={view.print}
            busy={view.printing}
            disabled={view.quote === null}
            size="compact"
            fill
            testID={`${testID}.print`}
          />
        ) : null}
        <Button
          label={tsales('sales.quote.send')}
          variant="secondary"
          onPress={send}
          disabled={view.message === null}
          size="compact"
          fill
          testID={`${testID}.send`}
        />
      </View>
      {view.pdf === null ? null : (
        <View style={styles.pdf}>
          <TextButton
            label={view.pdf.label}
            icon="document"
            onPress={view.pdf.make}
            disabled={view.quote === null || view.pdf.busy}
            testID={`${testID}.pdf`}
          />
        </View>
      )}
      {view.problem !== null || sendFailed ? (
        <Text style={styles.problem} testID={`${testID}.problem`}>
          {view.problem ?? tsales('sales.receipt.sendFailed')}
        </Text>
      ) : view.note !== null ? (
        <Text style={styles.note} testID={`${testID}.note`}>
          {view.note}
        </Text>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.lg },
  pdf: { flexDirection: 'row', justifyContent: 'center', marginTop: space.sm },
  problem: { ...type.bodySm, color: color.danger, marginTop: space.sm },
  note: { ...type.bodySm, color: color.textMuted, marginTop: space.md },
});
