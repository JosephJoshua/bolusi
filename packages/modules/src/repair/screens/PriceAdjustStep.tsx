/**
 * PriceAdjustStep — the phone's "Ubah harga": the prices the list shows (its search and repair
 * type) raised, lowered or set at once, saved straight to the list with Batalkan in a toast.
 */
import { formatMoney } from '@bolusi/i18n';
import { SegmentedControl, Text, TextInput, color, space, type } from '@bolusi/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { FlowScreen, type ScreenChrome } from '../../screen-kit/screens/views.js';
import { acceptsRupiahText, groupedRupiah, parseRupiah } from '../../shared/rupiah.js';
import { MAX_LINE_AMOUNT } from '../constants.js';
import { tn } from '../i18n.js';
import {
  MAX_PERCENT,
  adjustReady,
  type PriceAdjust,
  type PriceAdjustMode,
  type PriceAdjustUnit,
} from '../price-bulk.js';
import { usePriceAdjust, type PriceAdjustFilter } from '../price-adjust.js';

export function PriceAdjustStep({
  chrome,
  filter,
  onDone,
  onCancel,
  testID = 'repair.prices.adjust',
}: {
  readonly chrome: ScreenChrome;
  /** The list's search and repair type: the prices it shows are the ones changed. */
  readonly filter: PriceAdjustFilter;
  readonly onDone: () => void;
  readonly onCancel: () => void;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const adjuster = usePriceAdjust();
  const [mode, setMode] = useState<PriceAdjustMode>('raise');
  const [unit, setUnit] = useState<PriceAdjustUnit>('percent');
  const [value, setValue] = useState<number | null>(null);
  const [skipped, setSkipped] = useState(0);
  const percent = mode !== 'set' && unit === 'percent';
  const adjust: PriceAdjust = { mode, unit, value: value ?? 0 };
  const max = percent ? MAX_PERCENT : MAX_LINE_AMOUNT;
  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.prices.adjust.action')}
      onBack={onCancel}
      primaryLabel={tn('repair.prices.adjust.apply')}
      primaryDisabled={!adjustReady(adjust)}
      onPrimary={() =>
        void adjuster.apply(filter, adjust).then((left) => {
          if (left === undefined) return;
          if (left > 0) setSkipped(left);
          else onDone();
        })
      }
      busy={adjuster.runner.busy}
      errorCode={adjuster.runner.errorCode}
      onClearError={adjuster.runner.clearError}
      notice={
        skipped === 0
          ? null
          : tn('repair.prices.adjust.skipped', { count: skipped, zero: formatMoney(0) })
      }
      onClearNotice={() => setSkipped(0)}
      testID={testID}
    >
      <Text style={styles.hint}>
        {tn(
          adjuster.target === 'list'
            ? 'repair.prices.adjust.hintList'
            : 'repair.prices.adjust.hintStore',
        )}
      </Text>
      <View style={styles.group}>
        <SegmentedControl
          options={[
            { value: 'raise', label: tn('repair.prices.adjust.raise') },
            { value: 'lower', label: tn('repair.prices.adjust.lower') },
            { value: 'set', label: tn('repair.prices.adjust.set') },
          ]}
          value={mode}
          onChange={(next: PriceAdjustMode) => {
            setMode(next);
            setValue(null);
          }}
          testID={`${testID}.mode`}
        />
        {mode === 'set' ? null : (
          <SegmentedControl
            options={[
              { value: 'percent', label: tn('repair.prices.adjust.byPercent') },
              { value: 'rupiah', label: tn('repair.prices.adjust.byRupiah') },
            ]}
            value={unit}
            onChange={(next: PriceAdjustUnit) => {
              setUnit(next);
              setValue(null);
            }}
            size="compact"
            testID={`${testID}.unit`}
          />
        )}
      </View>
      <TextInput
        label={tn(
          percent
            ? 'repair.prices.adjust.percent'
            : mode === 'set'
              ? 'repair.prices.adjust.newPrice'
              : 'repair.prices.adjust.byAmount',
        )}
        prefix={percent ? undefined : tn('repair.desk.currency')}
        placeholder="0"
        value={value === null ? '' : percent ? String(value) : groupedRupiah(String(value))}
        onChangeText={(text) => {
          if (percent) {
            const digits = text.replace(/\D/g, '');
            const next = digits === '' ? null : Number(digits);
            if (next === null || next <= max) setValue(next);
          } else if (acceptsRupiahText(text, max)) setValue(parseRupiah(text, max));
        }}
        keyboardType="number-pad"
        selectTextOnFocus
        testID={`${testID}.value`}
      />
      {percent ? <Text style={styles.note}>{tn('repair.prices.adjust.rounded')}</Text> : null}
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  hint: { ...type.body, color: color.textMuted, marginBottom: space.md },
  group: { gap: space.sm, marginBottom: space.md },
  note: { ...type.bodySm, color: color.textMuted, marginTop: space.xs },
});
