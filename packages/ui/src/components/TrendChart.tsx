/**
 * TrendChart — a figure over time (a day, week or month of Uang masuk; servisan per day), drawn as
 * a line with a gradient wash under it or as columns, with what it is compared with in grey.
 *
 * Touch it and the readout over it follows the finger: press and slide across to read every day,
 * the crosshair snapping to the nearest point. The readout sits above the chart, never under the
 * finger or over the line, stays after the finger lifts, and offers "Lihat rincian" when the chart
 * can open a point. Vertical drags still scroll the page. The PC's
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
import {
  Circle,
  ClipPath,
  Defs,
  G,
  Line,
  LinearGradient,
  Path,
  Rect,
  Stop,
  Svg,
} from 'react-native-svg';

import {
  areaPath,
  axisLabelIndices,
  keepApart,
  bandCentre,
  columnPath,
  columnWidth,
  lineX,
  nearestIndex,
  niceTicks,
  linePath,
  trendMax,
  trendMin,
  yOf,
  type PlotBox,
  type TrendPoint,
} from '../chart.js';
import { useGrowIn } from '../motion.js';
import { Text } from '../text.js';
import { useViewport } from '../viewport.js';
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
  /**
   * Already-localized: what the readout over the chart says until a point is touched ("Tertinggi,
   * 27 Nov" over "Rp 1.305.000"). Touching a point puts that point's figures in its place.
   */
  readonly resting?: {
    readonly title: string;
    readonly value: string;
    /** The point it tells of, marked on the line until another is touched. */
    readonly key?: string;
  } | null;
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
  resting = null,
  onSelect,
  selectLabel,
  testID = 'ui.trendChart',
}: TrendChartProps): React.JSX.Element {
  const small = size === 'small';
  const fontScale = useViewport().textScale;
  const [frame, setFrame] = useState(0);
  // The axis amounts stand in a gutter of their own at the left, as wide as the widest of them.
  const [ticksWide, setTicksWide] = useState<Record<number, number>>({});
  const gutter = small
    ? 0
    : Math.max(0, ...Object.values(ticksWide)) + (Object.keys(ticksWide).length > 0 ? space.sm : 0);
  const width = Math.max(0, frame - gutter);
  const [active, setActive] = useState(-1);
  const grow = useGrowIn();
  const gradientId = useRef(`trend${String(Math.random()).slice(2, 8)}`).current;

  const tickLine = type.caption.lineHeight * fontScale;
  const box: PlotBox = {
    width,
    height: small ? chart.small : chart.plot,
    top: small ? chart.dot : tickLine / 2,
  };
  // Room under the floor for a mark on it (a day with none), so it is never cut in half.
  const drawingHeight = box.top + box.height + chart.dot + chart.line;
  // Only a line goes below zero; a column with less than nothing keeps its stub on the floor.
  const least = kind === 'area' ? trendMin(points) : 0;
  const ticks = useMemo(() => niceTicks(trendMax(points), 4, whole, least), [points, whole, least]);
  const bottom = Math.min(0, ticks[0] ?? 0);
  const top = ticks[ticks.length - 1] ?? 1;
  /** The line of zero: the drawing's foot, unless some of it is under it. */
  const floor = yOf(0, top, box, bottom);
  const under = bottom < 0;
  const count = points.length;
  const hasCompare = points.some((p) => p.compare !== null);

  const xOf = (i: number): number =>
    gutter + (kind === 'columns' ? bandCentre(i, count, width) : lineX(i, count, width));
  const shape =
    width === 0
      ? null
      : {
          line: points.map((p, i) => [xOf(i), yOf(p.value, top, box, bottom)] as const),
          compare: points.flatMap((p, i) =>
            p.compare === null ? [] : [[xOf(i), yOf(p.compare, top, box, bottom)] as const],
          ),
        };

  // A press and a slide read the points; a drag that starts upright is the page's scroll.
  const start = useRef<{ x: number; y: number; sliding: boolean } | null>(null);
  const pick = (x: number): void => setActive(nearestIndex(x - gutter, count, width, kind));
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
  const markAt =
    shown === undefined && resting?.key !== undefined
      ? points.findIndex((p) => p.key === resting.key)
      : -1;
  const marked = points[markAt];
  const markX = markAt < 0 ? null : xOf(markAt);
  const over = under ? { clipPath: `url(#${gradientId}o)` } : {};
  const below = `url(#${gradientId}u)`;
  const activeX = active >= 0 ? xOf(active) : 0;
  const labelRoom = width / (chart.axisLabel * fontScale);
  const labelWidth = chart.axisLabel * fontScale;
  const labelLeft = (i: number): number =>
    Math.max(0, Math.min(frame - labelWidth, xOf(i) - labelWidth / 2));
  const labelled = small
    ? []
    : keepApart(axisLabelIndices(count, labelRoom), labelLeft, labelWidth);
  const barWidth = columnWidth(count, width);

  return (
    <View testID={testID} style={styles.root}>
      {legend !== null && hasCompare && !small ? (
        <View style={styles.legend}>
          <LegendKey tone={color.primary} label={legend.value} />
          <LegendKey tone={chart.compare} label={legend.compare} />
        </View>
      ) : null}
      {small ? null : (
        // The readout: the touched point, else the resting line. Two lines either way, so the
        // chart under it never jumps.
        <View style={styles.readout} testID={`${testID}.tip`}>
          <View style={styles.readoutText}>
            <Text style={styles.readoutTitle}>
              {shown === undefined
                ? (resting?.title ?? '')
                : [shown.tip.title, shown.tip.compare].filter(Boolean).join(' · ')}
            </Text>
            <Text style={styles.readoutValue}>
              {shown === undefined ? (resting?.value ?? '') : shown.tip.value}
              {shown?.tip.change == null ? null : (
                <Text style={styles.readoutChange}>{`  ${shown.tip.change}`}</Text>
              )}
            </Text>
          </View>
          {shown === undefined || onSelect === undefined || selectLabel === undefined ? null : (
            <Pressable
              onPress={() => onSelect(shown.key)}
              accessibilityRole="button"
              hitSlop={space.sm}
              style={({ pressed }) => [styles.open, pressed && styles.pressed]}
              testID={`${testID}.open`}
            >
              <Text style={styles.openLabel}>{selectLabel}</Text>
            </Pressable>
          )}
        </View>
      )}
      <View
        onLayout={(e: LayoutChangeEvent) => setFrame(e.nativeEvent.layout.width)}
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
        {shape === null ? null : (
          <Animated.View style={[StyleSheet.absoluteFill, grow]} pointerEvents="none">
            <Svg width={frame} height={drawingHeight}>
              <Defs>
                <LinearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                  <Stop offset="0" stopColor={color.primary} stopOpacity={chart.washTop} />
                  <Stop offset="1" stopColor={color.primary} stopOpacity={chart.washBottom} />
                </LinearGradient>
                <LinearGradient id={`${gradientId}c`} x1="0" y1="0" x2="0" y2="1">
                  <Stop offset="0" stopColor={color.primary} stopOpacity={1} />
                  <Stop offset="1" stopColor={color.primary} stopOpacity={chart.columnFoot} />
                </LinearGradient>
                {under ? (
                  <>
                    <ClipPath id={`${gradientId}o`}>
                      <Rect x={0} y={0} width={frame} height={floor} />
                    </ClipPath>
                    <ClipPath id={`${gradientId}u`}>
                      <Rect x={0} y={floor} width={frame} height={drawingHeight - floor} />
                    </ClipPath>
                  </>
                ) : null}
              </Defs>
              {(small ? [0] : ticks).map((tick) => (
                <Line
                  key={tick}
                  x1={gutter}
                  x2={frame}
                  y1={yOf(tick, top, box, bottom)}
                  y2={yOf(tick, top, box, bottom)}
                  stroke={under && tick === 0 ? color.textMuted : chart.grid}
                  strokeWidth={1}
                />
              ))}
              {kind === 'area' ? (
                <>
                  <Path d={areaPath(shape.line, floor)} fill={`url(#${gradientId})`} {...over} />
                  {under ? (
                    <Path
                      d={areaPath(shape.line, floor)}
                      fill={color.danger}
                      fillOpacity={chart.washUnder}
                      clipPath={below}
                    />
                  ) : null}
                  {shape.compare.length > 1 ? (
                    <Path
                      d={linePath(shape.compare)}
                      stroke={chart.compare}
                      strokeWidth={chart.line}
                      fill="none"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  ) : null}
                  <Path
                    d={linePath(shape.line)}
                    stroke={color.primary}
                    strokeWidth={chart.line}
                    fill="none"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    {...over}
                  />
                  {under ? (
                    <Path
                      d={linePath(shape.line)}
                      stroke={color.danger}
                      strokeWidth={chart.line}
                      fill="none"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      clipPath={below}
                    />
                  ) : null}
                  {markX === null || marked === undefined ? null : (
                    <Circle
                      cx={markX}
                      cy={yOf(marked.value, top, box, bottom)}
                      r={chart.dot}
                      fill={toneOf(marked)}
                      stroke={color.surface}
                      strokeWidth={chart.line}
                    />
                  )}
                  {points.map((p, i) =>
                    p.value !== 0 ? null : (
                      // A day with none: a quiet mark on the floor, so the drop reads as none.
                      <Circle
                        key={p.key}
                        cx={xOf(i)}
                        cy={floor}
                        r={chart.zero}
                        fill={chart.compare}
                        stroke={color.surface}
                        strokeWidth={chart.line}
                      />
                    ),
                  )}
                </>
              ) : (
                points.map((p, i) => {
                  const x = xOf(i) - barWidth / 2;
                  const y = yOf(p.value, top, box, bottom);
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
                          y1={yOf(p.compare, top, box, bottom)}
                          y2={yOf(p.compare, top, box, bottom)}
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
                    y2={box.top + box.height}
                    stroke={color.textMuted}
                    strokeWidth={1}
                  />
                  {kind === 'area' ? (
                    <Circle
                      cx={activeX}
                      cy={yOf(shown.value, top, box, bottom)}
                      r={chart.dot}
                      fill={toneOf(shown)}
                      stroke={color.surface}
                      strokeWidth={chart.line}
                    />
                  ) : null}
                </>
              )}
            </Svg>
          </Animated.View>
        )}
        {small
          ? null
          : ticks
              .filter((tick) => under || tick > 0)
              .map((tick) => (
                <Text
                  key={tick}
                  onLayout={(e: LayoutChangeEvent) => {
                    const wide = Math.ceil(e.nativeEvent.layout.width);
                    setTicksWide((now) => (now[tick] === wide ? now : { ...now, [tick]: wide }));
                  }}
                  style={[
                    styles.tick,
                    { top: yOf(tick, top, box, bottom) - tickLine / 2 },
                    // Right-aligned to the gutter's edge, at its own width, so it measures true.
                    gutter > 0 ? { right: frame - gutter + space.sm } : { left: 0 },
                  ]}
                >
                  {formatTick(tick)}
                </Text>
              ))}
      </View>
      {labelled.length === 0 ? null : (
        <View style={[styles.axis, { height: tickLine }]}>
          {labelled.map((i) => {
            const p = points[i];
            if (p === undefined) return null;
            return (
              <Text
                key={p.key}
                style={[
                  styles.axisLabel,
                  {
                    width: labelWidth,
                    left: labelLeft(i),
                  },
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

/** Under zero is red; what it says is in the readout, never the colour alone. */
const toneOf = (point: TrendPoint): string => (point.value < 0 ? color.danger : color.primary);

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
  tick: {
    ...type.caption,
    ...numeric,
    color: color.textMuted,
    position: 'absolute',
  },
  axis: { position: 'relative' },
  axisLabel: {
    ...type.caption,
    ...numeric,
    color: color.textMuted,
    position: 'absolute',
    top: 0,
    textAlign: 'center',
  },
  readout: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: type.caption.lineHeight + type.bodySm.lineHeight,
  },
  readoutText: { flex: 1 },
  readoutTitle: { ...type.caption, color: color.textMuted },
  readoutValue: { ...type.bodySm, ...numeric, color: color.text, fontWeight: '600' },
  readoutChange: { ...type.caption, color: color.textMuted, fontWeight: '600' },
  open: {
    minHeight: touch.min - space.sm,
    justifyContent: 'center',
    paddingHorizontal: space.md,
    borderRadius: radius.sm,
    backgroundColor: color.infoBg,
  },
  openLabel: { ...type.caption, color: color.primary, fontWeight: '600' },
  pressed: { opacity: 0.6 },
});
