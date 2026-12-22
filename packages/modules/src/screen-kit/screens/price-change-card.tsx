/** Prices Tanya AI filled in, checked old beside new and saved inside the chat (phone). */
import { border, color, Icon, numeric, size, space, Text, TextButton, type } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { usePriceChangeCard, type PriceChangeCardProps } from '../price-change.js';
import { DraftCard } from './draft-card.js';

export function PriceChangeCard({
  testID,
  ...props
}: PriceChangeCardProps & { readonly testID: string }): React.JSX.Element | null {
  const card = usePriceChangeCard(props);
  const { state, runner, save } = props;
  if (state.kind === 'reading') return null;
  return (
    <DraftCard
      title={card.title}
      headline={card.headline}
      lines={[]}
      place={card.place}
      warning={card.warning}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      primary={
        state.kind === 'open'
          ? { label: card.saveLabel, onPress: save, busy: runner.busy }
          : undefined
      }
      outcome={card.outcome}
      testID={testID}
    >
      {card.note === null ? null : <Text style={styles.note}>{card.note}</Text>}
      <View>
        {card.rows.map((row) => (
          <View key={row.key} style={styles.row}>
            {row.title === null ? null : <Text style={styles.title}>{row.title}</Text>}
            {row.detail === null ? null : <Text style={styles.detail}>{row.detail}</Text>}
            <View style={styles.prices} accessible accessibilityLabel={row.said}>
              {row.before === null ? null : (
                <>
                  <Text style={styles.before}>{row.before}</Text>
                  <Icon name="becomes" size={size.iconChip} color={color.textMuted} />
                </>
              )}
              <Text style={styles.after}>{row.after}</Text>
            </View>
          </View>
        ))}
      </View>
      {card.showAll === null ? null : (
        <TextButton
          label={card.showAll.label}
          onPress={card.showAll.onPress}
          testID={`${testID}.all`}
        />
      )}
    </DraftCard>
  );
}

const styles = StyleSheet.create({
  row: {
    gap: space.xs,
    paddingVertical: space.sm,
    borderTopWidth: border.hairline,
    borderTopColor: color.border,
  },
  title: { ...type.bodySm, color: color.text, fontWeight: '700' },
  detail: { ...type.caption, color: color.textMuted },
  note: { ...type.bodySm, color: color.text },
  prices: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
  before: { ...type.body, ...numeric, color: color.textMuted },
  after: { ...type.body, ...numeric, color: color.text, fontWeight: '700' },
});
