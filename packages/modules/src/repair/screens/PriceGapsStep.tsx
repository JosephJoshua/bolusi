/**
 * PriceGapsStep — the phone's "Belum ada harga": the repairs this store did lately on phones the
 * list does not price, the most common first. Tapping one opens a new row with its repair, phone and
 * the price usually charged filled in, for the owner to check and save.
 */
import { ListRow, Rows, Text, bleedMargins, color, space, type, useBleed } from '@bolusi/ui';
import { StyleSheet } from 'react-native';

import { FlowScreen, type ScreenChrome } from '../../screen-kit/screens/views.js';
import { tn } from '../i18n.js';
import { usePriceGrades, usePriceTypes } from '../price-list.js';
import { gapDetail, gapPhone, gapTitle, usePriceGaps, type PriceGapRow } from '../price-gaps.js';
import { PRICE_GAP_DAYS } from '../price-gaps.queries.js';

export function PriceGapsStep({
  chrome,
  onPick,
  onBack,
  testID = 'repair.prices.gaps',
}: {
  readonly chrome: ScreenChrome;
  readonly onPick: (gap: PriceGapRow) => void;
  readonly onBack: () => void;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const types = usePriceTypes('business');
  const grades = usePriceGrades();
  const gaps = usePriceGaps(types) ?? [];
  const bleed = useBleed();
  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.prices.gaps.title')}
      onBack={onBack}
      busy={false}
      errorCode={null}
      onClearError={() => undefined}
      testID={testID}
    >
      <Text style={styles.hint}>{tn('repair.prices.gaps.hint', { days: PRICE_GAP_DAYS })}</Text>
      <Rows style={bleedMargins(bleed)}>
        {gaps.map((gap) => (
          <ListRow
            key={gap.id}
            primaryText={gapPhone(gap)}
            emphasis
            secondaryText={`${gapTitle(gap, types, grades?.all ?? null)} · ${gapDetail(gap)}`}
            onPress={() => onPick(gap)}
            showChevron
            bleed={bleed}
            testID={`${testID}.row.${gap.id}`}
          />
        ))}
      </Rows>
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  hint: { ...type.body, color: color.textMuted, marginBottom: space.md },
});
