/**
 * ReceiveTransferStep — what arrived from another store: each part opens at what is still awaited,
 * and the person sets what actually came. Saving adds it to this store's stock in one go; what did
 * not come stays "Belum sampai" on the transfer. "Ada yang rusak" adds how many of them are broken,
 * with one photo: those are reported to the sending store instead of counted in.
 */
import {
  PhotoSlot,
  Rows,
  Text,
  TextButton,
  TextInput,
  TileGrid,
  color,
  space,
  type,
} from '@bolusi/ui';
import { joinFactsWhole } from '@bolusi/i18n';
import { StyleSheet, View } from 'react-native';

import { AskedPart } from '../../../screen-kit/screens/asked-part.js';
import { QuantityStepper } from '../../../screen-kit/screens/quantity-stepper.js';
import { FlowScreen, type ScreenChrome } from '../../../screen-kit/screens/views.js';
import { ti, type InventoryKey } from '../../i18n.js';
import { useReceiveTransfer } from '../../transfers/actions.js';
import { otherStoreId, receivableLines, storeName } from '../../transfers/form.js';
import { stillToCome } from '../../transfers/state.js';
import { useStores } from '../../transfers/stores.js';
import { brokenCaption, receiveCaption } from '../../transfers/view.js';
import { MAX_TRANSFER_NOTE } from '../../transfers/operations.js';
import type { TransferDetailRow } from '../../transfers/queries.js';
import { DamageThumb } from './DamagePhoto.js';

export interface ReceiveTransferStepProps {
  readonly chrome: ScreenChrome;
  readonly transfer: TransferDetailRow;
  /** Gets what the save did, to say on the transfer. */
  readonly onDone: (said: InventoryKey) => void;
  readonly onCancel: () => void;
  readonly testID?: string | undefined;
}

export function ReceiveTransferStep({
  chrome,
  transfer,
  onDone,
  onCancel,
  testID = 'inventory.receiveTransfer',
}: ReceiveTransferStepProps): React.JSX.Element {
  const { runner, counts, setCount, broken, note, setNote, primary, split, dirty } =
    useReceiveTransfer(transfer, onDone);
  const stores = useStores();

  return (
    <FlowScreen
      chrome={chrome}
      title={ti('inventory.transfer.receive.title')}
      dirty={dirty}
      onBack={onCancel}
      primaryLabel={primary.label}
      onPrimary={primary.run}
      primaryDisabled={!primary.ready}
      primaryHint={ti('inventory.transfer.receive.nothing')}
      question={split ?? undefined}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      testID={testID}
    >
      <Text style={styles.from}>
        {joinFactsWhole([storeName(stores, otherStoreId(transfer)), transfer.transferNumber])}
      </Text>
      <AskedPart asked={!primary.ready}>
        <Rows>
          {receivableLines(transfer).map((line) => {
            const toCome = stillToCome(line);
            const count = counts[line.itemId] ?? 0;
            return (
              <View key={line.itemId} style={styles.line} testID={`${testID}.line.${line.itemId}`}>
                <Text style={styles.name}>{line.name}</Text>
                <QuantityStepper
                  label={ti('inventory.transfer.receive.arrived')}
                  value={count}
                  onChange={(qty) => setCount(line.itemId, qty)}
                  min={0}
                  max={toCome}
                  decreaseLabel={ti('inventory.stepper.decrease')}
                  increaseLabel={ti('inventory.stepper.increase')}
                  caption={receiveCaption(line, count)}
                  testID={`${testID}.line.${line.itemId}.qty`}
                />
                {broken === null || !broken.shown || count === 0 ? null : (
                  <QuantityStepper
                    label={ti('inventory.transfer.broken.qty')}
                    value={broken.of(line.itemId)}
                    onChange={(qty) => broken.set(line.itemId, qty)}
                    min={0}
                    max={count}
                    decreaseLabel={ti('inventory.stepper.decrease')}
                    increaseLabel={ti('inventory.stepper.increase')}
                    caption={brokenCaption(count, broken.of(line.itemId))}
                    testID={`${testID}.line.${line.itemId}.broken`}
                  />
                )}
              </View>
            );
          })}
        </Rows>
      </AskedPart>
      {broken === null ? null : (
        <View style={styles.broken}>
          <TextButton
            label={ti(
              broken.shown ? 'inventory.transfer.broken.remove' : 'inventory.transfer.broken.add',
            )}
            icon={broken.shown ? undefined : 'warning'}
            edge="start"
            onPress={broken.shown ? broken.hide : broken.show}
            testID={`${testID}.broken`}
          />
          {broken.shown ? (
            <>
              <Text style={styles.hint}>
                {ti('inventory.transfer.broken.hint', {
                  store: storeName(stores, transfer.fromStoreId),
                })}
              </Text>
              <TileGrid min={2}>
                <PhotoSlot
                  label={ti('inventory.transfer.broken.photo')}
                  actionLabel={ti(
                    broken.photo === null
                      ? 'inventory.use.rusakPhotoTake'
                      : 'inventory.use.rusakPhotoRetake',
                  )}
                  image={
                    broken.photo === null ? null : (
                      <DamageThumb photo={broken.photo} testID={`${testID}.broken.thumb`} />
                    )
                  }
                  onPress={broken.takePhoto}
                  testID={`${testID}.broken.photo`}
                />
              </TileGrid>
            </>
          ) : null}
        </View>
      )}
      <View style={styles.noteField}>
        <TextInput
          label={ti(
            broken !== null && broken.total > 0
              ? 'inventory.transfer.broken.note'
              : 'inventory.transfer.receive.note',
          )}
          value={note}
          onChangeText={setNote}
          multiline
          maxLength={MAX_TRANSFER_NOTE}
          testID={`${testID}.note`}
        />
      </View>
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  from: { ...type.bodySm, color: color.textMuted, marginBottom: space.sm },
  noteField: { marginTop: space.xl },
  broken: { marginTop: space.md, gap: space.md },
  hint: { ...type.bodySm, color: color.textMuted },
  line: {
    paddingVertical: space.md,
    gap: space.sm,
  },
  name: { ...type.bodySm, fontWeight: '600', color: color.text },
});
