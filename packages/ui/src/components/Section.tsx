import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { Text } from '../text.js';
import { color, size, space, type } from '../tokens.js';
import { CountBadge } from './CountBadge.js';

/**
 * A captioned group on a detail or review screen, with an optional compact action beside the title.
 * Its title sits close over its own content and far from the section above (8 vs 32), and is a step
 * larger than the bold values inside, so what belongs to which section reads at a glance.
 */
export function Section({
  title,
  count,
  action,
  first = false,
  children,
  testID,
}: {
  readonly title: string;
  /** How many the section holds, as a badge beside its title, never "(3)" in it. */
  readonly count?: number | undefined;
  readonly action?: ReactNode;
  /** The screen's first section: the screen's own top padding is room enough above it. */
  readonly first?: boolean | undefined;
  readonly children: ReactNode;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  return (
    <View style={first ? undefined : styles.section} testID={testID}>
      <View
        style={[styles.sectionHeader, action === undefined ? null : styles.sectionHeaderAction]}
      >
        {/* The count rides inside the title's text, so a title that wraps at a large font keeps
            it after its last word instead of out at the far edge of the line it no longer fills. */}
        <Text style={styles.sectionTitle}>
          {title}
          {count === undefined ? null : (
            <>
              {' '}
              <CountBadge
                count={count}
                inline
                testID={testID === undefined ? undefined : `${testID}.count`}
              />
            </>
          )}
        </Text>
        {/* A TextButton's padding is hit area: its text lines up with the content's right edge. */}
        {action === undefined ? null : (
          <View style={styles.sectionAction}>
            <View style={styles.sectionActionHit}>{action}</View>
          </View>
        )}
      </View>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { marginTop: space['2xl'] },
  // The action goes under the title, at the end, when both do not fit on one line (a large font),
  // so neither breaks mid-phrase beside the other.
  sectionHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: space.sm,
    columnGap: space.sm,
  },
  // Room for the compact action's 36 dp beside the title; without one the title adds no padding.
  sectionHeaderAction: { minHeight: size.control },
  // Its own text still wraps rather than running off the edge when even a line alone is too narrow.
  sectionAction: { marginLeft: 'auto', flexShrink: 1 },
  // The padded hit area overhangs both sides, so the row lays out only the label: the title and the
  // label share a line for as long as their text fits beside each other.
  sectionActionHit: { marginHorizontal: -space.sm },
  sectionTitle: { ...type.heading, color: color.text, flexShrink: 1 },
});
