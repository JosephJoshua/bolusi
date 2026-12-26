// Ticking rows on a phone list for a bulk step, the same on every list: a long press ticks the first
// row, then a tap ticks or unticks, a mark shows at the row's start, and the dock offers the step.
// The ticks are held by the screen above the list, so they outlive the step that acts on them.
import { t } from '@bolusi/i18n';
import { color, Icon, size, space, useScreenBack } from '@bolusi/ui';
import { useCallback, useEffect, useRef } from 'react';
import type { PressableProps } from 'react-native';
import { StyleSheet, View } from 'react-native';

import type { BulkRefusal, BulkRow } from '../bulk.js';

/**
 * `on` ticked; `off` not, while others are; `offered` none ticked yet; null when not offered.
 * `none`: a row that cannot be ticked, in a list where others are: its text keeps their indent.
 */
export type RowTick = 'on' | 'off' | 'offered' | 'none' | null;

/** What a list needs from the screen above it to tick rows. */
export interface ListTicks {
  readonly ticked: ReadonlySet<string>;
  readonly onTickedChange: (ids: ReadonlySet<string>) => void;
  /** The rows the last bulk step could not change, and why. */
  readonly refused: readonly BulkRefusal[];
  readonly onClearRefused: () => void;
}

/**
 * The ticked rows a list still shows (nothing off screen is ever acted on), and each row's tick.
 * Showing another list (`scope`) drops the ticks; coming back after the bulk step keeps them.
 */
export function useListTicking<Row>(
  ticks: ListTicks | undefined,
  options: {
    readonly enabled: boolean;
    readonly rows: readonly Row[] | null;
    readonly scope: string;
    readonly idOf: (row: Row) => string;
    readonly nameOf: (row: Row) => string;
  },
) {
  const { enabled, rows, scope, idOf, nameOf } = options;
  const ticksRef = useRef(ticks);
  ticksRef.current = ticks;
  const shownScope = useRef(scope);
  useEffect(() => {
    if (shownScope.current === scope) return;
    shownScope.current = scope;
    ticksRef.current?.onTickedChange(new Set());
    ticksRef.current?.onClearRefused();
  }, [scope]);
  const on = enabled && ticks !== undefined;
  const tickedRows: readonly BulkRow[] =
    on && rows !== null
      ? rows
          .filter((row) => ticks.ticked.has(idOf(row)))
          .map((row) => ({ id: idOf(row), name: nameOf(row) }))
      : [];
  const selecting = tickedRows.length > 0;
  const clear = (): void => ticks?.onTickedChange(new Set());
  // Back leaves the ticking first, and only then the screen.
  useScreenBack(selecting ? clear : undefined);
  const toggle = useCallback((id: string) => {
    const current = ticksRef.current;
    if (current === undefined) return;
    const next = new Set(current.ticked);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    current.onTickedChange(next);
  }, []);
  return {
    tickedRows,
    selecting,
    tickOf: (id: string): RowTick =>
      !on ? null : ticks.ticked.has(id) ? 'on' : selecting ? 'off' : 'offered',
    toggle,
    clear,
  };
}

/**
 * A row's press handling while ticking is offered: a tap opens it, or ticks it while others are
 * ticked; a long press (or the screen reader's action, named `name`) starts ticking.
 */
export function tickPressProps(
  tick: RowTick,
  name: string,
  onTick: () => void,
  onOpen: () => void,
  selected: boolean,
): Pick<
  PressableProps,
  | 'accessibilityRole'
  | 'accessibilityState'
  | 'accessibilityActions'
  | 'onAccessibilityAction'
  | 'onPress'
  | 'onLongPress'
> {
  const choosing = tick === 'on' || tick === 'off';
  return {
    accessibilityRole: choosing ? 'checkbox' : 'button',
    accessibilityState: choosing ? { checked: tick === 'on' } : { selected },
    accessibilityActions:
      tick === 'offered' ? [{ name: 'longpress', label: t('core.bulk.checkRow', { name }) }] : [],
    onAccessibilityAction: (event) => {
      if (event.nativeEvent.actionName === 'longpress') onTick();
    },
    onPress: choosing ? onTick : onOpen,
    onLongPress: tick === null || tick === 'none' ? undefined : onTick,
  };
}

/** The mark at a row's start while rows are ticked. */
export function TickMark({
  tick,
  testID,
}: {
  readonly tick: RowTick;
  readonly testID: string;
}): React.JSX.Element | null {
  if (tick === 'none') return <View style={[styles.tick, styles.blank]} />;
  if (tick !== 'on' && tick !== 'off') return null;
  return (
    <View style={styles.tick} testID={testID}>
      <Icon
        name={tick === 'on' ? 'ticked' : 'tickable'}
        size={size.iconInline}
        color={tick === 'on' ? color.primary : color.textMuted}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  tick: { justifyContent: 'center', paddingRight: space.md },
  blank: { width: size.iconInline + space.md },
});
