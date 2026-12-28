/**
 * SendForm — parts going to another store: the store, the parts and how many of each, and a note.
 * "Kirim" takes them out of this store's stock at once. The draft is held by the surface, so picking
 * a part and coming back keeps it. As "Minta barang" (`mode` 'ask') the same form asks another store
 * for parts instead, and can fill itself from Perlu dipesan; nothing moves until that store sends.
 */
import { useSendTransfer } from '../../transfers/actions.js';
import {
  answersLine,
  sendBlocker,
  sendConsequence,
  sendLineCaption,
  useAskedStoreStock,
  useAskStock,
  useFillFromLow,
} from '../../transfers/request-forms.js';
import { TextButton, TextInput, color, space, type, Text, Rows } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import type { DiscardGuard } from '../../../screen-kit/index.js';
import { AskedPart } from '../../../screen-kit/screens/asked-part.js';
import { useDiscardConfirm } from '../../../screen-kit/screens/discard.js';
import { PickField } from '../../../screen-kit/screens/pick.js';
import { QuantityStepper } from '../../../screen-kit/screens/quantity-stepper.js';
import { FlowScreen, Section, type ScreenChrome } from '../../../screen-kit/screens/views.js';
import { MAX_MOVEMENT_QTY } from '../../constants.js';
import { ti } from '../../i18n.js';
import {
  canSend,
  removeSendLine,
  sendStores,
  setSendQty,
  storeOptions,
  type SendDraft,
} from '../../transfers/form.js';
import { MAX_TRANSFER_NOTE } from '../../transfers/operations.js';
import { useStores } from '../../transfers/stores.js';

export interface SendFormProps {
  readonly chrome: ScreenChrome;
  readonly draft: SendDraft;
  readonly onChange: (draft: SendDraft) => void;
  readonly onPickPart: () => void;
  /** Opens the store pick step, for a list too long to show in place. */
  readonly onPickStore: () => void;
  /** Gets the new transfer's id, or as "Minta barang" the new request's. */
  readonly onDone: (id: string) => void;
  readonly onCancel: () => void;
  /** Sending parts (the default), or asking another store for them. */
  readonly mode?: 'send' | 'ask' | undefined;
  /** Something is filled in that a back press would lose. */
  readonly dirty: boolean;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  readonly testID?: string | undefined;
}

export function SendForm({
  chrome,
  draft,
  onChange,
  onPickPart,
  onPickStore,
  onDone,
  onCancel,
  mode = 'send',
  dirty,
  onRegisterDiscardGuard,
  testID = mode === 'ask' ? 'inventory.ask' : 'inventory.send',
}: SendFormProps): React.JSX.Element {
  const asking = mode === 'ask';
  const sending = useSendTransfer(onDone);
  const askingStock = useAskStock(onDone);
  const runner = asking ? askingStock.runner : sending.runner;
  const low = useFillFromLow();
  const askedStock = useAskedStoreStock(draft, asking);
  const stores = useStores();
  const discard = useDiscardConfirm({
    dirty,
    copy: {
      title: ti(asking ? 'inventory.request.discard.title' : 'inventory.transfer.discard.title'),
      message: ti(
        asking ? 'inventory.request.discard.message' : 'inventory.transfer.discard.message',
      ),
      confirm: ti('inventory.discard.confirm'),
      keep: ti('inventory.discard.keep'),
    },
    onRegisterDiscardGuard,
    testID,
  });

  const send = (): void => (asking ? askingStock.ask(draft) : sending.send(draft));
  // A send answering a request goes back to the store that asked: its store is fixed.
  const answering = draft.requestId !== null;
  const rusak = draft.place === 'rusak';
  const blocked = sendBlocker(draft, asking);

  return (
    <FlowScreen
      chrome={chrome}
      title={ti(
        asking
          ? 'inventory.request.form.title'
          : rusak
            ? 'inventory.transfer.rusak.title'
            : 'inventory.transfer.form.title',
      )}
      dirty="asks"
      onBack={() => discard.requestLeave(onCancel)}
      overlay={discard.overlay}
      primaryLabel={ti(asking ? 'inventory.request.form.send' : 'inventory.transfer.form.send')}
      onPrimary={send}
      primaryDisabled={!canSend(draft)}
      primaryHint={blocked ?? undefined}
      asks={asking ? null : sending.asks(draft)}
      busy={runner.busy || low.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      testID={testID}
    >
      {answering ? (
        <Text style={[styles.muted, styles.answers]} testID={`${testID}.answers`}>
          {answersLine(draft, stores)}
        </Text>
      ) : (
        <AskedPart asked={draft.toStoreId === null}>
          <Section
            title={ti(asking ? 'inventory.request.form.store' : 'inventory.transfer.form.store')}
            first
            testID={`${testID}.store`}
          >
            {stores.length === 0 ? (
              <Text style={styles.muted}>{ti('inventory.transfer.form.noStores')}</Text>
            ) : (
              <PickField
                options={storeOptions(sendStores(draft, stores))}
                value={draft.toStoreId}
                onChange={(toStoreId) => onChange({ ...draft, toStoreId })}
                onOpen={onPickStore}
                placeholder={ti(
                  asking ? 'inventory.request.form.pickStore' : 'inventory.transfer.form.pickStore',
                )}
                testID={`${testID}.store`}
              />
            )}
          </Section>
        </AskedPart>
      )}

      <AskedPart asked={blocked !== null && draft.toStoreId !== null} section>
        <Section
          title={ti('inventory.transfer.form.lines')}
          // Answering a request gives only what was asked: no other part can be added.
          action={
            answering ? undefined : (
              <TextButton
                label={ti('inventory.transfer.form.addPart')}
                onPress={onPickPart}
                testID={`${testID}.addPart`}
              />
            )
          }
          testID={`${testID}.lines`}
        >
          {draft.lines.length === 0 ? (
            <View style={styles.empty}>
              <Text style={styles.muted}>{ti('inventory.transfer.form.noParts')}</Text>
              {asking ? (
                <TextButton
                  label={ti('inventory.request.form.fillLow')}
                  onPress={() => low.fill(draft, onChange)}
                  disabled={low.busy}
                  edge="start"
                  testID={`${testID}.fillLow`}
                />
              ) : null}
            </View>
          ) : (
            <Rows>
              {draft.lines.map((line) => (
                <View
                  key={line.itemId}
                  style={styles.line}
                  testID={`${testID}.line.${line.itemId}`}
                >
                  <Text style={styles.lineName}>{line.name}</Text>
                  {(() => {
                    const caption = sendLineCaption(line, asking, askedStock, rusak);
                    return caption === undefined ? null : (
                      <Text style={caption.warning ? styles.warning : styles.muted}>
                        {caption.text}
                      </Text>
                    );
                  })()}
                  {/* The count sits on the right, as every count in a list does; its own name says
                    "Jumlah" to a screen reader, so no label repeats on every line. */}
                  <View style={styles.lineBottom}>
                    <TextButton
                      label={ti('inventory.transfer.form.remove')}
                      accessibilityLabel={`${ti('inventory.transfer.form.remove')} ${line.name}`}
                      tone="danger"
                      onPress={() => onChange(removeSendLine(draft, line.itemId))}
                      edge="start"
                      testID={`${testID}.line.${line.itemId}.remove`}
                    />
                    <QuantityStepper
                      label={`${ti('inventory.transfer.form.qty')} ${line.name}`}
                      labelShown={false}
                      value={line.qty}
                      onChange={(qty) => onChange(setSendQty(draft, line.itemId, qty))}
                      min={1}
                      max={rusak ? line.onHand : MAX_MOVEMENT_QTY}
                      decreaseLabel={ti('inventory.stepper.decrease')}
                      increaseLabel={ti('inventory.stepper.increase')}
                      testID={`${testID}.line.${line.itemId}.qty`}
                    />
                  </View>
                </View>
              ))}
            </Rows>
          )}
          {draft.lines.length === 0 ? null : (
            <Text style={[styles.muted, styles.leaves]}>
              {sendConsequence(draft, asking, stores)}
            </Text>
          )}
        </Section>
      </AskedPart>

      <View style={styles.noteField}>
        <TextInput
          label={ti('inventory.transfer.form.note')}
          value={draft.note}
          onChangeText={(note) => onChange({ ...draft, note })}
          multiline
          maxLength={MAX_TRANSFER_NOTE}
          testID={`${testID}.note`}
        />
      </View>
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  empty: { alignItems: 'flex-start', gap: space.xs },
  answers: { marginTop: space.sm },
  noteField: { marginTop: space.xl },
  muted: { ...type.bodySm, color: color.textMuted },
  leaves: { marginTop: space.md },
  line: {
    paddingVertical: space.md,
    gap: space.xs,
  },
  lineName: { ...type.bodySm, fontWeight: '600', color: color.text },
  lineBottom: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.md,
  },
  warning: { ...type.bodySm, color: color.warning },
});
