/**
 * Timeline — what happened to a record, newest first. Each entry is a dot on a rail with what
 * happened in strong text and when and who underneath, so the eye runs down the events and only
 * reads the details it needs. The newest dot is filled; the rest are hollow, so "where it is now"
 * stands out without colour carrying the meaning alone (the newest entry is also first).
 */
import { Text } from '../text.js';
import { Pressable, StyleSheet, View } from 'react-native';

import { border, color, radius, size, space, touch, type } from '../tokens.js';
import { Chip } from './Chip.js';
import { Icon } from './Icon.js';

export interface TimelineEntry {
  readonly key: string;
  /** Already-localized: what happened. */
  readonly title: string;
  /** Already-localized: when, and by whom. */
  readonly meta: string;
  /** Already-localized: an optional note that came with the event. */
  readonly detail?: string | undefined;
  /** Already-localized: what became of the event since, as a chip after its title ("Dibatalkan"). */
  readonly badge?: string | undefined;
  /** `danger`: an event that undid an earlier one (a receipt voided), its dot in red. */
  readonly tone?: 'danger' | undefined;
  /** Opens what the event was for (its servisan, sale or Kiriman); a chevron marks it. */
  readonly onPress?: (() => void) | undefined;
  /** Already-localized: what pressing it does, in words where the chevron stands ("Kembalikan"). */
  readonly action?: string | undefined;
}

export interface TimelineProps {
  /** Newest first. */
  readonly entries: readonly TimelineEntry[];
  readonly testID?: string | undefined;
}

const DOT = space.md;
const RAIL = space.xl;

const styles = StyleSheet.create({
  entry: { flexDirection: 'row' },
  railColumn: { width: RAIL, alignItems: 'center' },
  dot: {
    width: DOT,
    height: DOT,
    borderRadius: radius.full,
    borderWidth: border.focus,
    borderColor: color.primary,
    // Centres the dot on the title's first line.
    marginTop: (type.bodySm.lineHeight - DOT) / 2,
  },
  line: { flex: 1, width: border.focus, backgroundColor: color.border, marginTop: space.xs },
  body: { flex: 1, paddingBottom: space.lg, marginLeft: space.sm },
  dotDanger: { borderColor: color.danger },
  // The title wraps beside its chip; the chip moves under it when both do not fit.
  titleRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: space.sm,
    rowGap: space.xs,
  },
  title: { ...type.bodySm, fontWeight: '600', color: color.text },
  meta: { ...type.caption, color: color.textMuted },
  detail: { ...type.caption, color: color.text, marginTop: space.xs },
  // The pressed tint reaches a little past the text on every side, as the PC row's does.
  pressable: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: space.sm,
    minHeight: touch.min,
    marginHorizontal: -space.sm,
    marginVertical: -space.xs,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    borderRadius: radius.sm,
  },
  pressText: { flex: 1 },
  action: { ...type.bodySm, fontWeight: '600', color: color.primary },
  pressed: { backgroundColor: color.surfaceAlt },
});

export function Timeline({ entries, testID = 'ui.timeline' }: TimelineProps): React.JSX.Element {
  return (
    <View testID={testID}>
      {entries.map((entry, index) => {
        const last = index === entries.length - 1;
        const ink = entry.tone === 'danger' ? color.danger : color.primary;
        return (
          <View key={entry.key} style={styles.entry} testID={`${testID}.entry.${entry.key}`}>
            <View style={styles.railColumn}>
              <View
                style={[
                  styles.dot,
                  entry.tone === 'danger' ? styles.dotDanger : null,
                  { backgroundColor: index === 0 ? ink : color.surface },
                ]}
              />
              {last ? null : <View style={styles.line} />}
            </View>
            {entry.onPress === undefined ? (
              <View style={[styles.body, last ? { paddingBottom: 0 } : null]}>
                {entry.badge === undefined ? (
                  <Text style={styles.title}>{entry.title}</Text>
                ) : (
                  <View style={styles.titleRow}>
                    <Text style={styles.title}>{entry.title}</Text>
                    <Chip
                      label={entry.badge}
                      icon="remove"
                      tone="neutral"
                      testID={`${testID}.entry.${entry.key}.badge`}
                    />
                  </View>
                )}
                <Text style={styles.meta}>{entry.meta}</Text>
                {entry.detail === undefined ? null : (
                  <Text style={styles.detail}>{entry.detail}</Text>
                )}
              </View>
            ) : (
              <View style={[styles.body, last ? { paddingBottom: 0 } : null]}>
                <Pressable
                  onPress={entry.onPress}
                  accessibilityRole="button"
                  style={({ pressed }) => [styles.pressable, pressed ? styles.pressed : null]}
                  testID={`${testID}.entry.${entry.key}.open`}
                >
                  <View style={styles.pressText}>
                    {entry.badge === undefined ? (
                      <Text style={styles.title}>{entry.title}</Text>
                    ) : (
                      <View style={styles.titleRow}>
                        <Text style={styles.title}>{entry.title}</Text>
                        <Chip
                          label={entry.badge}
                          icon="remove"
                          tone="neutral"
                          testID={`${testID}.entry.${entry.key}.badge`}
                        />
                      </View>
                    )}
                    <Text style={styles.meta}>{entry.meta}</Text>
                    {entry.detail === undefined ? null : (
                      <Text style={styles.detail}>{entry.detail}</Text>
                    )}
                  </View>
                  {entry.action === undefined ? (
                    <Icon name="chevron" size={size.iconInline} color={color.textMuted} />
                  ) : (
                    <Text style={styles.action}>{entry.action}</Text>
                  )}
                </Pressable>
              </View>
            )}
          </View>
        );
      })}
    </View>
  );
}
