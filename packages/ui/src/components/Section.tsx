import { Children, Fragment, isValidElement, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { Text } from '../text.js';
import { color, size, space, type } from '../tokens.js';
import { CountBadge } from './CountBadge.js';
import { RowsInSection, type SectionEdges } from './Rows.js';

const EDGES = [false, true].map((top) => [false, true].map((bottom) => ({ top, bottom })));
const edges = (top: boolean, bottom: boolean): SectionEdges => EDGES[Number(top)]![Number(bottom)]!;

/** What the section draws one under another, whether or not a condition wraps some of it in `<>`. */
const contentOf = (children: ReactNode): ReactNode[] =>
  Children.toArray(children).flatMap((child): ReactNode[] =>
    isValidElement<{ readonly children?: ReactNode }>(child) && child.type === Fragment
      ? contentOf(child.props.children).map((part, index) => (
          <Fragment key={`${child.key ?? ''}${String(index)}`}>{part}</Fragment>
        ))
      : [child],
  );

/**
 * A captioned group on a detail or review screen, with an optional compact action beside the title.
 * Its title sits close over its own content and far from the section above (8 vs 32), and is a step
 * larger than the bold values inside, so what belongs to which section reads at a glance. A line that
 * explains the whole section is its `note`, drawn against the title so the two read as one: never a
 * text of its own among the content, where it floats as far from the title as from the rows.
 */
export function Section({
  title,
  count,
  note,
  action,
  first = false,
  children,
  testID,
}: {
  readonly title: string;
  /** How many the section holds, as a badge beside its title, never "(3)" in it. */
  readonly count?: number | undefined;
  /** One muted sentence about the whole section, right under its title. */
  readonly note?: string | null | undefined;
  readonly action?: ReactNode;
  /** The screen's first section: the screen's own top padding is room enough above it. */
  readonly first?: boolean | undefined;
  readonly children: ReactNode;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const noted = note !== undefined && note !== null;
  const content = contentOf(children);
  return (
    <View style={first ? undefined : styles.section} testID={testID}>
      <View
        style={[
          styles.sectionHeader,
          action === undefined ? null : styles.sectionHeaderAction,
          noted ? null : styles.sectionHeaderAlone,
        ]}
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
      {noted ? (
        <Text style={styles.note} testID={testID === undefined ? undefined : `${testID}.note`}>
          {note}
        </Text>
      ) : null}
      {content.map((child, index) => (
        <RowsInSection.Provider
          key={isValidElement(child) && child.key !== null ? child.key : index}
          value={edges(index === 0, index === content.length - 1)}
        >
          {child}
        </RowsInSection.Provider>
      ))}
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
    columnGap: space.sm,
  },
  sectionHeaderAlone: { marginBottom: space.sm },
  note: { ...type.caption, color: color.textMuted, marginBottom: space.md },
  // Room for the compact action's 36 dp beside the title; without one the title adds no padding.
  sectionHeaderAction: { minHeight: size.control },
  // Its own text still wraps rather than running off the edge when even a line alone is too narrow.
  sectionAction: { marginLeft: 'auto', flexShrink: 1 },
  // The padded hit area overhangs both sides, so the row lays out only the label: the title and the
  // label share a line for as long as their text fits beside each other.
  sectionActionHit: { marginHorizontal: -space.sm },
  sectionTitle: { ...type.heading, color: color.text, flexShrink: 1 },
});
