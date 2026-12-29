/**
 * Rows — a stack of list rows with a hairline between each pair and none under the last.
 *
 * Rows draw no divider of their own: the line belongs to the list, so it can never dangle under the
 * last row. `List` uses `RowDivider` as its separator; a short list built in a screen wraps its rows
 * here. A `null` or `false` child (a row that is not shown) gets no divider either.
 */
import {
  Children,
  createContext,
  Fragment,
  isValidElement,
  useContext,
  type ReactNode,
} from 'react';
import { StyleSheet, View, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';

import { border, color, size, space } from '../tokens.js';

/**
 * Set by `Section` for the rows that are its content. A row's own padding keeps its text off the
 * dividers; over the first row and under the last there is no divider, so there it only pushes the
 * rows away from the title they belong to, and a line under them away from them. Only the side that
 * faces the section's own edge is trimmed: rows after other content keep their room from it.
 */
export interface SectionEdges {
  readonly top: boolean;
  readonly bottom: boolean;
}
export const NO_EDGES: SectionEdges = { top: false, bottom: false };
export const RowsInSection = createContext<SectionEdges>(NO_EDGES);

export interface RowsProps {
  readonly children: ReactNode;
  readonly style?: StyleProp<ViewStyle>;
  /** `radiogroup` when the rows are one choice of several. */
  readonly accessibilityRole?: ViewProps['accessibilityRole'];
  /**
   * Rows that lead with an icon or avatar: each divider starts where the text does, so a group reads
   * as one block and the gap between groups stays the only full break (a settings list).
   */
  readonly inset?: boolean | undefined;
  readonly testID?: string | undefined;
}

const styles = StyleSheet.create({
  divider: { height: border.hairline, backgroundColor: color.border },
  trimTop: { marginTop: -space.sm },
  trimBottom: { marginBottom: -space.sm },
  // Out through the screen gutter, under rows that reach through it themselves.
  edge: { marginHorizontal: -space.lg },
  // A row's gutter, its leading slot and the gap after it (`ListRow`).
  inset: { marginLeft: space.lg + size.avatarRow + space.md },
});

/** The hairline between two rows. `edgeToEdge` runs it through the screen's gutter. */
export function RowDivider({
  edgeToEdge = false,
}: {
  readonly edgeToEdge?: boolean | undefined;
}): React.JSX.Element {
  return <View testID="ui.rowDivider" style={[styles.divider, edgeToEdge ? styles.edge : null]} />;
}

export function Rows({
  children,
  style,
  accessibilityRole,
  inset = false,
  testID,
}: RowsProps): React.JSX.Element {
  const rows = Children.toArray(children);
  const edges = useContext(RowsInSection);
  // A stack drawn as a card stands off the title as a box does, and keeps its rows off its border.
  const boxed = StyleSheet.flatten(style)?.borderWidth !== undefined;
  const trim = rows.length === 0 || boxed ? NO_EDGES : edges;
  return (
    <View
      testID={testID}
      style={[trim.top ? styles.trimTop : null, trim.bottom ? styles.trimBottom : null, style]}
      accessibilityRole={accessibilityRole}
    >
      {rows.map((row, index) => (
        <Fragment key={isValidElement(row) && row.key !== null ? row.key : index}>
          {index === 0 ? null : inset ? (
            <View testID="ui.rowDivider" style={[styles.divider, styles.inset]} />
          ) : (
            <RowDivider />
          )}
          <RowsInSection.Provider value={NO_EDGES}>{row}</RowsInSection.Provider>
        </Fragment>
      ))}
    </View>
  );
}
