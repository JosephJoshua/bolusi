/** PriceStep — a delivered part's buy price, for people who may see them ("Lihat harga beli"). */
import { formatMoney } from '@bolusi/i18n';
import { TextInput, border, color, numeric, space, type, Text } from '@bolusi/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { MAX_UNIT_COST } from '../../inventory/constants.js';
import { FlowScreen, type ScreenChrome } from '../../screen-kit/screens/views.js';
import {
  acceptsRupiahText,
  parseRupiah,
  rupiahDigits,
  rupiahFieldText,
} from '../../shared/rupiah.js';
import { usePriceStock } from '../actions.js';
import { OddCostNote } from '../../inventory/screens/OddCostNote.js';
import { tp } from '../i18n.js';
import type { ReceiptCostRow } from '../queries.js';

export interface PriceStepProps {
  readonly chrome: ScreenChrome;
  readonly line: ReceiptCostRow;
  readonly onDone: () => void;
  readonly onCancel: () => void;
  readonly testID?: string | undefined;
}

/** Fill in, or fix, what a piece of one delivered part cost. */
export function PriceStep({
  chrome,
  line,
  onDone,
  onCancel,
  testID = 'purchasing.price',
}: PriceStepProps): React.JSX.Element {
  const [digits, setDigits] = useState(line.unitCost === null ? '' : String(line.unitCost));
  const unitCost = parseRupiah(digits, MAX_UNIT_COST);
  const { runner, odd, save } = usePriceStock(line, unitCost, onDone);

  return (
    <FlowScreen
      chrome={chrome}
      title={tp('purchasing.price.title')}
      dirty={digits !== (line.unitCost === null ? '' : String(line.unitCost))}
      onBack={onCancel}
      primaryLabel={tp('purchasing.price.save')}
      onPrimary={save}
      primaryDisabled={unitCost === null}
      primaryHint={tp('purchasing.price.empty')}
      asks={odd.message}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      testID={testID}
    >
      <Text style={styles.stepName}>{line.name}</Text>
      <Text style={styles.meta}>{tp('purchasing.order.items', { count: line.qty })}</Text>
      <View style={styles.field}>
        <TextInput
          label={tp('purchasing.price.field')}
          value={rupiahFieldText(digits, MAX_UNIT_COST)}
          onChangeText={(next) => {
            if (!acceptsRupiahText(next, MAX_UNIT_COST)) return;
            setDigits(rupiahDigits(next));
          }}
          keyboardType="number-pad"
          selectTextOnFocus
          testID={`${testID}.amount`}
        />
        <OddCostNote text={odd.noteOf(line.itemId)} testID={`${testID}.odd`} />
      </View>
      {unitCost !== null && line.qty > 1 ? (
        <View style={styles.total}>
          <Text style={styles.totalLabel}>{tp('purchasing.order.costTotal')}</Text>
          <Text style={styles.totalAmount} testID={`${testID}.total`}>
            {formatMoney(unitCost * line.qty)}
          </Text>
        </View>
      ) : null}
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  meta: { ...type.bodySm, color: color.textMuted, ...numeric },
  total: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: space.md,
    paddingTop: space.md,
    marginTop: space.sm,
    borderTopWidth: border.hairline,
    borderTopColor: color.border,
  },
  // The label wraps rather than push the amount off the screen.
  totalLabel: { ...type.bodyBold, color: color.text, flex: 1 },
  totalAmount: {
    ...type.bodyBold,
    color: color.text,
    ...numeric,
    flexShrink: 0,
  },
  stepName: { ...type.bodyBold, color: color.text },
  field: { marginTop: space.xl },
});
