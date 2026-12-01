/**
 * TrendChart — a figure over time (a day, week or month of Uang masuk; servisan per day), drawn as
 * a line with a gradient wash under it or as columns, with what it is compared with in grey.
 *
 * Touch it and a readout follows the finger: press and slide across to read every day, the
 * crosshair snapping to the nearest point; the readout stays after the finger lifts and offers
 * "Lihat rincian" when the chart can open a point. Vertical drags still scroll the page. The PC's
 * TrendChart is the same chart with hover (`@bolusi/ui-web`); both use `@bolusi/ui/chart`.
 */
import { useMemo, useRef, useState } from 'react';
import {
  Animated,
  Pressable,
  StyleSheet,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from 'react-native';
import { Circle, Defs, G, Line, LinearGradient, Path, Rect, Stop, Svg } from 'react-native-svg';

import {
  areaPath,
  axisLabelIndices,
  bandCentre,
  columnPath,
  columnWidth,
  lineX,
  nearestIndex,
  niceTicks,
  smoothPath,
  tipLeft,
  trendMax,
  yOf,
  type PlotBox,
  type TrendPoint,
} from '../chart.js';
import { useGrowIn } from '../motion.js';
import { Text, useFontScale } from '../text.js';
import { chart, color, numeric, radius, space, touch, type } from '../tokens.js';

export interface TrendChartProps {
  readonly points: readonly TrendPoint[];
  /** A line over many points (days of a month); columns for a few (days of a week, hours). */
  readonly kind: 'area' | 'columns';
  /** Already-localized: an axis amount, short ("1,2 jt", "350 rb", "12"). */
  readonly formatTick: (value: number) => string;
  /** A count: the axis steps stay whole. */
  readonly whole?: boolean;
  /** Already-localized: the whole chart in one sentence, for screen readers. */
  readonly accessibilityLabel: string;
  /** `small` is a card's chart: the shape alone, no axis, nothing to touch. */
  readonly size?: 'small' | 'full';
  /** Already-localized: what the blue and the grey are, shown when there is a comparison. */
  readonly legend?: { readonly value: string; readonly compare: string } | null;
  /** Opens a point (its day's payments). Without it the readout has no button. */
  readonly onSelect?: ((key: string) => void) | undefined;
  /** Already-localized: the readout's button, "Lihat rincian". */
  readonly selectLabel?: string;
  readonly testID?: string;
}

const SLIDE = 8;

export function TrendChart({
  points,
  kind,
  formatTick,
  whole = false,
  accessibilityLabel,
  size = 'full',
  legend = null,
  onSelect,
  selectLabel,
  testID = 'ui.trendChart',
}: TrendChartProps): React.JSX.Element {
  const small = size === 'small';
  const fontScale = useFontScale();
  const [width, setWidth] = useState(0);
  const [active, setActive] = useState(-1);
  const [tipWidth, setTipWidth] = useState(0);
  const grow = useGrowIn();
  const gradientId = useRef(`trend${String(Math.random()).slice(2, 8)}`).current;

  const tickLine = type.caption.lineHeight * fontScale;
  const box: PlotBox = {
    width,
    height: small ? chart.small : chart.plot,
    top: small ? chart.dot : tickLine,
  };
  const drawingHeight = box.top + box.height + (small ? chart.dot : 0);
  const ticks = useMemo(() => niceTicks(trendMax(points), 4, whole), [points, whole]);
  const top = ticks[ticks.length - 1] ?? 1;
  const floor = box.top + box.height;
  const count = points.length;
  const hasCompare = points.some((p) => p.compare !== null);

  const xOf = (i: number): number =>
    kind === 'columns' ? bandCentre(i, count, width) : lineX(i, count, width);
  const shape =
    width === 0
      ? null
      : {
          line: points.map((p, i) => [xOf(i), yOf(p.value, top, box)] as const),
          compare: points.flatMap((p, i) =>
            p.compare === null ? [] : [[xOf(i), yOf(p.compare, top, box)] as const],
          ),
        };

  // A press and a slide read the points; a drag that starts upright is the page's scroll.
  const start = useRef<{ x: number; y: number; sliding: boolean } | null>(null);
  const pick = (x: number): void => setActive(nearestIndex(x, count, width, kind));
  const responder = small
    ? {}
    : {
        onStartShouldSetResponder: () => true,
        onMoveShouldSetResponder: () => true,
        onResponderGrant: (e: GestureResponderEvent) => {
          const { locationX, pageX, pageY } = e.nativeEvent;
          start.current = { x: pageX, y: pageY, sliding: false };
          pick(locationX);
        },
        onResponderMove: (e: GestureResponderEvent) => {
          const { locationX, pageX, pageY } = e.nativeEvent;
          const at = start.current;
          if (at !== null && !at.sliding) {
            const dx = Math.abs(pageX - at.x);
            if (dx > SLIDE && dx > Math.abs(pageY - at.y)) at.sliding = true;
          }
          pick(locationX);
        },
        onResponderTerminationRequest: () => !(start.current?.sliding ?? false),
        onResponderTerminate: () => {
          start.current = null;
          setActive(-1);
        },
        onResponderRelease: () => {
          start.current = null;
        },
      };

  const shown = active >= 0 ? points[active] : undefined;
  const activeX = active >= 0 ? xOf(active) : 0;
  // The readout sits beside the point, never over it: left of it on the right half.
  const tipX =
    activeX > width / 2
      ? Math.max(0, activeX - tipWidth - space.md)
      : tipLeft(activeX + space.md + tipWidth / 2, tipWidth, width);
  const labelRoom = width / (chart.axisLabel * fontScale);
  const labelled = small ? [] : axisLabelIndices(count, labelRoom);
  const barWidth = columnWidth(count, width);

  return (
    <View testID={testID} style={styles.root}>
      {legend !== null && hasCompare && !small ? (
        <View style={styles.legend}>
          <LegendKey tone={color.primary} label={legend.value} />
          <LegendKey tone={chart.compare} label={legend.compare} />
        </View>
      ) : null}
      <View
        onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
        style={{ height: drawingHeight }}
        accessible
        accessibilityRole={small ? 'image' : 'adjustable'}
        accessibilityLabel={accessibilityLabel}
        accessibilityValue={shown === undefined ? undefined : { text: tipSentence(shown) }}
        accessibilityActions={
          small
            ? undefined
            : [
                { name: 'increment' },
                { name: 'decrement' },
                ...(onSelect === undefined ? [] : [{ name: 'activate' as const }]),
              ]
        }
        onAccessibilityAction={(e) => {
          const name = e.nativeEvent.actionName;
          if (name === 'increment') setActive((i) => Math.min(count - 1, i + 1));
          if (name === 'decrement') setActive((i) => Math.max(0, i < 0 ? count - 1 : i - 1));
          if (name === 'activate' && shown !== undefined) onSelect?.(shown.key);
        }}
        testID={`${testID}.plot`}
        {...responder}
      >
        {small
          ? null
          : ticks.map((tick) => (
              <Text
                key={tick}
                style={[styles.tick, { bottom: drawingHeight - yOf(tick, top, box) }]}
              >
                {formatTick(tick)}
              </Text>
            ))}
        {shape === null ? null : (
          <Animated.View style={[StyleSheet.absoluteFill, grow]} pointerEvents="none">
            <Svg width={width} height={drawingHeight}>
              <Defs>
                <LinearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                  <Stop offset="0" stopColor={color.primary} stopOpacity={chart.washTop} />
                  <Stop offset="1" stopColor={color.primary} stopOpacity={chart.washBottom} />
                </LinearGradient>
                <LinearGradient id={`${gradientId}c`} x1="0" y1="0" x2="0" y2="1">
                  <Stop offset="0" stopColor={color.primary} stopOpacity={1} />
                  <Stop offset="1" stopColor={color.primary} stopOpacity={chart.columnFoot} />
                </LinearGradient>
              </Defs>
              {(small ? [0] : ticks).map((tick) => (
                <Line
                  key={tick}
                  x1={0}
                  x2={width}
                  y1={yOf(tick, top, box)}
                  y2={yOf(tick, top, box)}
                  stroke={chart.grid}
                  strokeWidth={1}
                />
              ))}
              {kind === 'area' ? (
                <>
                  <Path d={areaPath(shape.line, floor)} fill={`url(#${gradientId})`} />
                  {shape.compare.length > 1 ? (
                    <Path
                      d={smoothPath(shape.compare)}
                      stroke={chart.compare}
                      strokeWidth={chart.line}
                      fill="none"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  ) : null}
                  <Path
                    d={smoothPath(shape.line)}
                    stroke={color.primary}
                    strokeWidth={chart.line}
                    fill="none"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </>
              ) : (
                points.map((p, i) => {
                  const x = xOf(i) - barWidth / 2;
                  const y = yOf(p.value, top, box);
                  const faded = active >= 0 && active !== i;
                  return (
                    <G key={p.key}>
                      {p.value <= 0 ? (
                        // A point with none keeps a stub on the line: none, not missing.
                        <Rect
                          x={x}
                          y={floor - 2}
                          width={barWidth}
                          height={2}
                          fill={chart.compare}
                          opacity={faded ? chart.dimmed : 1}
                        />
                      ) : (
                        <Path
                          d={columnPath(x, barWidth, y, floor)}
                          fill={`url(#${gradientId}c)`}
                          opacity={faded ? chart.dimmed : 1}
                        />
                      )}
                      {p.compare === null ? null : (
                        <Line
                          x1={x - 2}
                          x2={x + barWidth + 2}
                          y1={yOf(p.compare, top, box)}
                          y2={yOf(p.compare, top, box)}
                          stroke={chart.compare}
                          strokeWidth={chart.line}
                          strokeLinecap="round"
                        />
                      )}
                    </G>
                  );
                })
              )}
              {shown === undefined ? null : (
                <>
                  <Line
                    x1={activeX}
                    x2={activeX}
                    y1={box.top}
                    y2={floor}
                    stroke={color.textMuted}
                    strokeWidth={1}
                  />
                  {kind === 'area' ? (
                    <Circle
                      cx={activeX}
                      cy={yOf(shown.value, top, box)}
                      r={chart.dot}
                      fill={color.primary}
                      stroke={color.surface}
                      strokeWidth={chart.line}
                    />
                  ) : null}
                </>
              )}
            </Svg>
          </Animated.View>
        )}
        {shown === undefined ? null : (
          <View
            style={[styles.tip, { left: tipX, opacity: tipWidth === 0 ? 0 : 1 }]}
            onLayout={(e) => setTipWidth(e.nativeEvent.layout.width)}
            testID={`${testID}.tip`}
          >
            <Text style={styles.tipTitle}>{shown.tip.title}</Text>
            <Text style={styles.tipValue}>{shown.tip.value}</Text>
            {shown.tip.compare === null ? null : (
              <Text style={styles.tipTitle}>{shown.tip.compare}</Text>
            )}
            {shown.tip.change === null ? null : (
              <Text style={styles.tipChange}>{shown.tip.change}</Text>
            )}
            {onSelect === undefined || selectLabel === undefined ? null : (
              <Pressable
                onPress={() => onSelect(shown.key)}
                accessibilityRole="button"
                hitSlop={space.md}
                style={({ pressed }) => [styles.tipButton, pressed && styles.pressed]}
                testID={`${testID}.open`}
              >
                <Text style={styles.tipAction}>{selectLabel}</Text>
              </Pressable>
            )}
          </View>
        )}
      </View>
      {labelled.length === 0 ? null : (
        <View style={[styles.axis, { height: tickLine }]}>
          {labelled.map((i) => {
            const first = i === 0;
            const last = i === count - 1 && count > 1;
            const x = xOf(i);
            const p = points[i];
            if (p === undefined) return null;
            const half = (chart.axisLabel * fontScale) / 2;
            return (
              <Text
                key={p.key}
                style={[
                  styles.axisLabel,
                  { width: chart.axisLabel * fontScale },
                  first && kind === 'area'
                    ? { left: 0, textAlign: 'left' }
                    : last && kind === 'area'
                      ? { right: 0, textAlign: 'right' }
                      : { left: Math.max(0, Math.min(width - half * 2, x - half)) },
                ]}
              >
                {p.axisLabel}
              </Text>
            );
          })}
        </View>
      )}
    </View>
  );
}

function LegendKey({ tone, label }: { tone: string; label: string }): React.JSX.Element {
  return (
    <View style={styles.legendItem}>
      <View style={[styles.legendLine, { backgroundColor: tone }]} />
      <Text style={styles.legendLabel}>{label}</Text>
    </View>
  );
}

function tipSentence(point: TrendPoint): string {
  return [point.tip.title, point.tip.value, point.tip.compare, point.tip.change]
    .filter((part): part is string => part !== null)
    .join(', ');
}

const styles = StyleSheet.create({
  root: { gap: space.sm },
  legend: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.lg, rowGap: space.xs },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  legendLine: { width: space.lg, height: chart.line, borderRadius: radius.full },
  legendLabel: { ...type.caption, color: color.textMuted },
  tick: { ...type.caption, ...numeric, color: color.textMuted, position: 'absolute', left: 0 },
  axis: { position: 'relative' },
  axisLabel: {
    ...type.caption,
    ...numeric,
    color: color.textMuted,
    position: 'absolute',
    top: 0,
    textAlign: 'center',
  },
  tip: {
    position: 'absolute',
    top: 0,
    maxWidth: chart.tipMax,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.sm,
    backgroundColor: color.inverseSurface,
  },
  tipTitle: { ...type.caption, color: color.onInverse },
  tipValue: { ...type.bodyBold, ...numeric, color: color.onInverse },
  tipChange: { ...type.caption, color: color.onInverse, fontWeight: '600' },
  tipButton: { marginTop: space.xs, minHeight: touch.min - space.lg, justifyContent: 'center' },
  tipAction: { ...type.caption, color: color.inverseAction, fontWeight: '600' },
  pressed: { opacity: 0.6 },
});
