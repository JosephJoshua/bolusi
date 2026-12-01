/**
 * PricePartStep — the part a price row's margin watches, when the one learned from servisan is
 * wrong: the part in use now, then the parts that fit the row's phones, or those a search finds,
 * each with what it costs this store. A tap names that part and goes back; "Pelajari dari servisan"
 * lets the servisan decide again.
 */
import { formatMoney, t } from '@bolusi/i18n';
import {
  Rows,
  SearchField,
  Text,
  TextButton,
  bleedMargins,
  color,
  space,
  type,
  useBleed,
} from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { PartChoice } from '../../inventory/screens/PartChoice.js';
import { FlowScreen, QueryView, type ScreenChrome } from '../../screen-kit/screens/views.js';
import { tn } from '../i18n.js';
import { partSource, usePricePartPicker, type MarginFlag } from '../price-margins.js';

export interface PricePartStepProps {
  readonly chrome: ScreenChrome;
  readonly flag: MarginFlag;
  readonly now: () => number;
  /** The part was saved (or put back by Batalkan): read the row again. */
  readonly onChanged: () => void;
  readonly onBack: () => void;
  readonly testID?: string | undefined;
}

/** "Harga beli Rp 450.000", or that none was bought yet. */
function costNote(cost: number | null): string {
  return cost === null
    ? tn('repair.prices.margin.noCost')
    : tn('repair.prices.margin.cost', { amount: formatMoney(cost) });
}

export function PricePartStep({
  chrome,
  flag,
  now,
  onChanged,
  onBack,
  testID = 'repair.prices.part',
}: PricePartStepProps): React.JSX.Element {
  const bleed = useBleed();
  const picker = usePricePartPicker(flag.row.id, now, onChanged);
  const current = picker.current.status === 'ready' ? picker.current.data : null;
  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.prices.margin.pickTitle')}
      onBack={onBack}
      help={tn('repair.prices.margin.pickHint')}
      busy={picker.runner.busy}
      errorCode={picker.runner.errorCode}
      onClearError={picker.runner.clearError}
      testID={testID}
    >
      <View style={styles.page}>
        <View style={styles.head}>
          <Text style={styles.title}>{flag.title}</Text>
          <Text style={styles.muted}>{flag.phones}</Text>
        </View>
        {current === null ? null : (
          <View style={styles.block} testID={`${testID}.current`}>
            <Text style={styles.label}>{tn('repair.prices.margin.current')}</Text>
            <Text style={styles.part}>{current.partName}</Text>
            <Text style={styles.muted}>{partSource(current.uses)}</Text>
            {current.uses !== null ? null : (
              <View style={styles.learn}>
                <TextButton
                  label={tn('repair.prices.margin.learn')}
                  onPress={() => picker.choose(null, onBack)}
                  disabled={picker.runner.busy}
                  testID={`${testID}.learn`}
                />
              </View>
            )}
          </View>
        )}
        <View style={styles.block}>
          <SearchField
            placeholder={tn('repair.prices.margin.searchHint')}
            accessibilityLabel={t('core.action.search')}
            clearLabel={t('core.table.clearSearch')}
            value={picker.text}
            onChangeText={picker.setText}
            testID={`${testID}.search`}
          />
          <QueryView query={picker.choices} onBack={onBack} onRetry={picker.retry} testID={testID}>
            {(rows) =>
              rows.length === 0 ? (
                <Text style={styles.muted} testID={`${testID}.none`}>
                  {tn('repair.prices.margin.none')}
                </Text>
              ) : (
                <View style={styles.list}>
                  {picker.text.trim() !== '' ? null : (
                    <Text style={styles.label}>{tn('repair.prices.margin.fits')}</Text>
                  )}
                  <Rows style={bleedMargins(bleed)}>
                    {rows.map((row) => (
                      <PartChoice
                        key={row.id}
                        row={row}
                        note={costNote(row.cost)}
                        selected={current?.itemId === row.id}
                        onPress={() => picker.choose({ id: row.id, name: row.name }, onBack)}
                        testID={`${testID}.choice.${row.id}`}
                      />
                    ))}
                  </Rows>
                </View>
              )
            }
          </QueryView>
        </View>
      </View>
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  page: { gap: space.lg },
  head: { gap: space.xs },
  title: { ...type.bodyBold, color: color.text },
  block: { gap: space.sm },
  list: { gap: space.xs },
  label: { ...type.caption, color: color.textMuted },
  part: { ...type.bodyBold, color: color.text },
  muted: { ...type.bodySm, color: color.textMuted },
  learn: { alignSelf: 'flex-start', marginHorizontal: -space.sm },
});
