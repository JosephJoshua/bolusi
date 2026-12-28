/**
 * DecideBrokenStep — the sending owner sees what came in broken, with the receiver's photo, and says
 * part by part which store pays for it.
 */
import { t } from '@bolusi/i18n';
import {
  ConfirmSheet,
  IconChoice,
  Rows,
  Text,
  TextInput,
  color,
  numeric,
  space,
  type,
} from '@bolusi/ui';
import type { MediaRef } from '@bolusi/schemas';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { FlowScreen, type ScreenChrome } from '../../../screen-kit/screens/views.js';
import { ti, type InventoryKey } from '../../i18n.js';
import { useDecideBroken } from '../../transfers/actions.js';
import { damageBy, damageLines, usePayerChoices } from '../../transfers/damage-view.js';
import { brokenLines } from '../../transfers/form.js';
import { MAX_TRANSFER_NOTE } from '../../transfers/operations.js';
import type { TransferDetailRow } from '../../transfers/queries.js';
import { DamagePhotoViewer, DamageThumb } from './DamagePhoto.js';

export interface DecideBrokenStepProps {
  readonly chrome: ScreenChrome;
  readonly transfer: TransferDetailRow;
  /** Gets who pays, to say on the transfer. */
  readonly onDone: (said: InventoryKey) => void;
  readonly onCancel: () => void;
  readonly testID?: string | undefined;
}

export function DecideBrokenStep({
  chrome,
  transfer,
  onDone,
  onCancel,
  testID = 'inventory.decideBroken',
}: DecideBrokenStepProps): React.JSX.Element {
  const form = useDecideBroken(transfer, onDone);
  const choicesOf = usePayerChoices(transfer);
  const lines = brokenLines(transfer);
  const reports = transfer.damages.filter((damage) => damage.waits);
  // One report of one part names it, and how many, right above the question.
  const [only] = lines.length === 1 && reports.length === 1 ? lines : [];
  const [zoomed, setZoomed] = useState<MediaRef | null>(null);
  return (
    <FlowScreen
      chrome={chrome}
      title={ti('inventory.transfer.broken.decideTitle')}
      dirty={form.dirty}
      onBack={onCancel}
      primaryLabel={ti('inventory.transfer.settle.save')}
      onPrimary={form.ask}
      primaryDisabled={!form.ready}
      primaryHint={ti('inventory.transfer.broken.pickFirst')}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      overlay={
        form.confirming !== null ? (
          <ConfirmSheet
            title={ti('inventory.transfer.broken.confirmTitle')}
            message={form.confirming}
            confirmLabel={ti('inventory.transfer.broken.confirm')}
            tone="primary"
            onConfirm={form.save}
            cancelLabel={t('core.action.back')}
            onCancel={form.back}
            testID={`${testID}.confirm`}
          />
        ) : zoomed === null ? undefined : (
          <DamagePhotoViewer
            photo={zoomed}
            about={transfer.transferNumber}
            onClose={() => setZoomed(null)}
            testID={`${testID}.viewer`}
          />
        )
      }
      testID={testID}
    >
      <View style={styles.reports}>
        {reports.map((damage) => (
          <View key={damage.id} style={styles.report} testID={`${testID}.report.${damage.id}`}>
            {damage.photo === null ? null : (
              <Pressable
                accessibilityRole="imagebutton"
                accessibilityLabel={ti('inventory.transfer.broken.openPhoto')}
                onPress={() => setZoomed(damage.photo)}
                style={styles.photo}
                testID={`${testID}.report.${damage.id}.photo`}
              >
                <DamageThumb photo={damage.photo} testID={`${testID}.report.${damage.id}.thumb`} />
              </Pressable>
            )}
            <View style={styles.words}>
              <Text style={styles.name}>{damageLines(damage)}</Text>
              {damage.note === null ? null : <Text style={styles.said}>{damage.note}</Text>}
              <Text style={styles.meta}>{damageBy(damage)}</Text>
            </View>
          </View>
        ))}
      </View>
      <Rows>
        {lines.map((line) => (
          <View key={line.itemId} style={styles.line} testID={`${testID}.line.${line.itemId}`}>
            {line === only ? null : (
              <View>
                <Text style={styles.name}>{line.name}</Text>
                <Text style={styles.open}>
                  {ti('inventory.transfer.broken.open', { count: line.broken })}
                </Text>
              </View>
            )}
            <IconChoice
              label={ti('inventory.transfer.broken.decideTitle')}
              options={choicesOf(line).map((choice) => ({ ...choice, icon: 'store' }))}
              value={form.payers[line.itemId] ?? null}
              onChange={(payer) => form.pick(line.itemId, payer)}
              testID={`${testID}.line.${line.itemId}.payer`}
            />
          </View>
        ))}
      </Rows>
      <View style={styles.note}>
        <TextInput
          label={ti('inventory.transfer.broken.decideNote')}
          value={form.note}
          onChangeText={form.setNote}
          multiline
          maxLength={MAX_TRANSFER_NOTE}
          testID={`${testID}.note`}
        />
      </View>
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  reports: { gap: space.md, marginBottom: space.md },
  report: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  photo: { width: '28%' },
  words: { flex: 1, gap: space.xs },
  line: { paddingVertical: space.md, gap: space.md },
  name: { ...type.bodySm, fontWeight: '600', color: color.text },
  said: { ...type.bodySm, color: color.text },
  meta: { ...type.caption, color: color.textMuted },
  open: { ...type.bodySm, color: color.warning, ...numeric },
  note: { marginTop: space.xl },
});
