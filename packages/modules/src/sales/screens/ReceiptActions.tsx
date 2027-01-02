/**
 * "Cetak struk", "Kirim struk" and the full pages beside them ("Cetak faktur") on the phone,
 * under the done step and on a sale opened from Riwayat penjualan. WhatsApp opens on the customer's number, or the share sheet
 * without one; a phone opens the app itself, so one without WhatsApp says so instead of landing in
 * a browser (the web preview keeps wa.me).
 */
import { openLink, shareText } from '../../screen-kit/screens/open-link.js';
import { Button, color, space, Text, TextButton, type } from '@bolusi/ui';
import { useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { whatsAppAppUrl, whatsAppUrl } from '../../shared/whatsapp.js';
import { tsales } from '../i18n.js';
import type { PaperActions } from '../paper-output.js';

/** Opens WhatsApp on the buyer's number with the text, or the share sheet without a number. */
export function sendByWhatsApp(message: {
  readonly text: string;
  readonly number: string | null;
}): Promise<unknown> {
  return message.number === null
    ? shareText(message.text)
    : openLink(
        (Platform.OS === 'web' ? whatsAppUrl : whatsAppAppUrl)(message.number, message.text),
      );
}

export function ReceiptActions({
  receipt,
  testID,
}: {
  readonly receipt: PaperActions;
  readonly testID: string;
}): React.JSX.Element {
  const [sendFailed, setSendFailed] = useState(false);
  // The full pages are a few customers' wish: one line until they are asked for.
  const [pagesOpen, setPagesOpen] = useState(false);
  const send = (): void => {
    const message = receipt.message;
    if (message === null) return;
    setSendFailed(false);
    sendByWhatsApp(message).catch(() => setSendFailed(true));
  };
  return (
    <>
      <View style={styles.actions}>
        {receipt.canPrint ? (
          <Button
            label={tsales(receipt.printed ? 'sales.receipt.printAgain' : 'sales.receipt.print')}
            variant="secondary"
            onPress={receipt.print}
            busy={receipt.printing}
            disabled={!receipt.ready}
            size="compact"
            fill
            testID={`${testID}.print`}
          />
        ) : null}
        <Button
          label={tsales('sales.receipt.send')}
          variant="secondary"
          onPress={send}
          disabled={receipt.message === null}
          size="compact"
          fill
          testID={`${testID}.send`}
        />
      </View>
      {receipt.pages.length === 0 ? null : !pagesOpen && receipt.pages.length > 1 ? (
        <View style={styles.pagesOpen}>
          <TextButton
            label={tsales('sales.receipt.pages')}
            icon="document"
            onPress={() => setPagesOpen(true)}
            testID={`${testID}.pages`}
          />
        </View>
      ) : (
        <View style={styles.pages}>
          {receipt.pages.map((page) => (
            <TextButton
              key={page.key}
              label={page.label}
              icon={page.kind === 'pdf' ? 'document' : 'print'}
              onPress={page.print}
              disabled={!page.ready || page.printing}
              edge="start"
              testID={`${testID}.${page.key}`}
            />
          ))}
        </View>
      )}
      {receipt.problem !== null || sendFailed ? (
        <Text style={styles.problem} testID={`${testID}.receiptProblem`}>
          {receipt.problem ?? tsales('sales.receipt.sendFailed')}
        </Text>
      ) : receipt.note !== null ? (
        <Text style={styles.note} testID={`${testID}.note`}>
          {receipt.note}
        </Text>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.lg },
  pages: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.lg, marginTop: space.sm },
  pagesOpen: { alignItems: 'center', marginTop: space.sm },
  problem: { ...type.bodySm, color: color.danger, marginTop: space.sm },
  note: { ...type.bodySm, color: color.textMuted, marginTop: space.md },
});
