/**
 * How many of a record's things are done ("4/9" with a short bar): parts arrived, items received,
 * parts counted. The same face as the PC's `Progress`, so a list never spells progress out as a
 * sentence; `label` reads the whole of it out ("4 dari 9 diterima").
 */
import { StyleSheet, View } from 'react-native';

import { Text } from '../text.js';
import { color, numeric, radius, space, type } from '../tokens.js';

export interface ProgressProps {
  readonly done: number;
  readonly total: number;
  /** Already-localized, the whole progress as one sentence, for screen readers. */
  readonly label: string;
  readonly testID?: string | undefined;
}

const BAR_WIDTH = 48;
const BAR_HEIGHT = 6;

const styles = StyleSheet.create({
  root: { flexDirection: 'row', alignItems: 'center', columnGap: space.sm },
  figure: { ...type.bodySm, ...numeric, color: color.text },
  track: {
    width: BAR_WIDTH,
    height: BAR_HEIGHT,
    borderRadius: radius.full,
    backgroundColor: color.surfaceAlt,
    overflow: 'hidden',
  },
  fill: { height: BAR_HEIGHT, borderRadius: radius.full },
});

export function Progress({
  done,
  total,
  label,
  testID = 'ui.progress',
}: ProgressProps): React.JSX.Element {
  const share = total <= 0 ? 0 : Math.min(1, Math.max(0, done / total));
  const complete = total > 0 && done >= total;
  return (
    <View
      testID={testID}
      style={styles.root}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: total, now: done }}
    >
      <Text testID={`${testID}.figure`} style={styles.figure}>
        {`${String(done)}/${String(total)}`}
      </Text>
      <View style={styles.track}>
        <View
          style={[
            styles.fill,
            {
              width: Math.round(share * BAR_WIDTH),
              backgroundColor: complete ? color.success : color.primary,
            },
          ]}
        />
      </View>
    </View>
  );
}
