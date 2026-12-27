/**
 * PricePartsStep — every price on the list with the part its margin check watches, so the owner can
 * see a part learned wrong before any margin falls: the repair with its price and phones, then the
 * part with what it costs now and where it comes from. A row opens the part picker.
 */
import { formatMoney, t } from '@bolusi/i18n';
import { EmptyState, SearchField, Text, ValueText, color, space, touch, type } from '@bolusi/ui';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { FlowScreen, QueryView, type ScreenChrome } from '../../screen-kit/screens/views.js';
import { tn } from '../i18n.js';
import {
  costNote,
  partSource,
  usePricePartList,
  type PricePartListRow,
  type PricePartTarget,
} from '../price-margins.js';
import { PricePartStep } from './PricePartStep.js';

export function PricePartsStep({
  chrome,
  now,
  onBack,
  testID = 'repair.prices.parts',
}: {
  readonly chrome: ScreenChrome;
  readonly now: () => number;
  readonly onBack: () => void;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const list = usePricePartList(now);
  const [picking, setPicking] = useState<PricePartTarget | null>(null);
  if (picking !== null) {
    return (
      <PricePartStep
        chrome={chrome}
        price={picking}
        now={now}
        onChanged={list.reload}
        onBack={() => setPicking(null)}
        testID={`${testID}.part`}
      />
    );
  }
  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.prices.margin.parts')}
      dirty={false}
      onBack={onBack}
      help={tn('repair.prices.margin.partsHint')}
      busy={false}
      errorCode={null}
      onClearError={() => undefined}
      testID={testID}
    >
      <View style={styles.page}>
        <SearchField
          placeholder={tn('repair.prices.margin.partsSearch')}
          accessibilityLabel={t('core.action.search')}
          clearLabel={t('core.table.clearSearch')}
          value={list.text}
          onChangeText={list.setText}
          testID={`${testID}.search`}
        />
        <QueryView query={list.query} onBack={onBack} onRetry={list.reload} testID={testID}>
          {() =>
            list.shown.length === 0 ? (
              <EmptyState title={tn('repair.prices.margin.partsNone')} testID={`${testID}.empty`} />
            ) : (
              <View>
                {list.shown.map((row) => (
                  <PartRow
                    key={row.id}
                    row={row}
                    onPress={() => setPicking(row)}
                    testID={`${testID}.row.${row.id}`}
                  />
                ))}
              </View>
            )
          }
        </QueryView>
      </View>
    </FlowScreen>
  );
}

/** The repair and its price over its phones; the part and its cost over where the part comes from. */
function PartRow({
  row,
  onPress,
  testID,
}: {
  readonly row: PricePartListRow;
  readonly onPress: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const part = row.part;
  const source = part === null ? null : partSource(part.uses);
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={[
        row.title,
        formatMoney(row.price),
        row.phones,
        part === null ? tn('repair.prices.margin.noPart') : part.partName,
        part === null ? null : costNote(part.cost),
        source,
      ]
        .filter((text): text is string => text !== null)
        .join(', ')}
      onPress={onPress}
      android_ripple={{ color: color.surfaceAlt }}
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: pressed ? color.surfaceAlt : color.surface },
      ]}
    >
      <View>
        <View style={styles.line}>
          <ValueText lines={2} style={styles.title}>
            {row.title}
          </ValueText>
          <Text style={styles.price}>{formatMoney(row.price)}</Text>
        </View>
        <Text style={styles.muted}>{row.phones}</Text>
      </View>
      <View>
        <View style={styles.line}>
          <Text style={part === null ? styles.none : styles.part}>
            {part === null ? tn('repair.prices.margin.noPart') : part.partName}
          </Text>
          {part?.cost == null ? null : <Text style={styles.cost}>{formatMoney(part.cost)}</Text>}
        </View>
        {source === null ? null : <Text style={styles.muted}>{source}</Text>}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { gap: space.sm },
  row: {
    minHeight: touch.rowMin,
    marginHorizontal: -space.lg,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    gap: space.sm,
  },
  line: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  title: { ...type.bodyBold, color: color.text, flex: 1 },
  price: { ...type.body, color: color.text },
  part: { ...type.body, color: color.text, flex: 1 },
  none: { ...type.body, color: color.textMuted, flex: 1 },
  cost: { ...type.bodyBold, color: color.text },
  muted: { ...type.caption, color: color.textMuted },
});
