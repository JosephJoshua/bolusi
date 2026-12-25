// A figure over time on the PC: a line with a gradient wash under it, or columns, with what it is
// compared with in grey. Hovering shows a crosshair and a readout snapped to the nearest point;
// clicking a point opens it. The keyboard reaches every point (arrows, Home, End; Enter opens).
// The phone's TrendChart (`@bolusi/ui`) draws the same chart from the same geometry.
import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  areaPath,
  axisLabels,
  axisLabelWidth,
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
} from '@bolusi/ui/chart';
import { chart, color } from '@bolusi/ui/tokens';
import { clsx } from 'clsx';

import { desktopType } from '../theme.js';

export interface TrendChartProps {
  readonly points: readonly TrendPoint[];
  /** A line over many points (days of a month); columns for a few (days of a week, hours). */
  readonly kind: 'area' | 'columns';
  /** An axis amount, short ("1,2 jt", "350 rb", "12"). */
  readonly formatTick: (value: number) => string;
  /** A count: the axis steps stay whole. */
  readonly whole?: boolean;
  /** The whole chart in one sentence, for screen readers. */
  readonly label: string;
  /** `small` is a card's chart: the shape alone, no axis, nothing to point at. */
  readonly size?: 'small' | 'full';
  /** What the blue and the grey are, shown when there is a comparison. */
  readonly legend?: { readonly value: string; readonly compare: string } | null;
  /**
   * What the readout over the chart says until a point is pointed at ("Tertinggi · 27 November
   * 2026" over "Rp 1.305.000"); pointing puts that point's figures in its place.
   */
  readonly resting?: {
    readonly title: string;
    readonly value: string;
    /** The point it tells of, marked on the line until another is pointed at. */
    readonly key?: string;
  } | null;
  /** Opens a point (its day's payments); the readout then says how ("Klik untuk rincian"). */
  readonly onSelect?: ((key: string) => void) | undefined;
  readonly selectHint?: string;
  readonly testId?: string;
}

/** Room for the tick labels above each gridline, in px. */
const TICK_LINE = 20;
/** A label under the axis at least, in px, so they never touch. */
const AXIS_LABEL = 64;
/** A window shorter than this draws the lower chart. */
const SHORT_WINDOW = 640;

export function TrendChart({
  points,
  kind,
  formatTick,
  whole = false,
  label,
  size = 'full',
  legend = null,
  resting = null,
  onSelect,
  selectHint,
  testId = 'trend-chart',
}: TrendChartProps): React.JSX.Element {
  const small = size === 'small';
  const frame = useRef<HTMLDivElement>(null);
  const [frameWidth, setWidth] = useState(0);
  // The axis amounts stand in a gutter of their own at the left, as wide as the widest of them.
  const ticksRef = useRef<HTMLDivElement>(null);
  const [gutter, setGutter] = useState(0);
  const width = Math.max(0, frameWidth - gutter);
  const [active, setActive] = useState(-1);
  // A short window (a small laptop) keeps the chart low, so its days stay above the fold.
  const short = typeof window !== 'undefined' && window.innerHeight < SHORT_WINDOW;
  const gradient = useId().replace(/:/g, '');

  useLayoutEffect(() => {
    const el = frame.current;
    if (el === null) return;
    setWidth(el.clientWidth);
    const observer = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const el = ticksRef.current;
    if (el === null) return;
    const widest = Math.max(
      0,
      ...[...el.children].map((child) => (child as HTMLElement).offsetWidth),
    );
    const next = widest === 0 ? 0 : widest + 8;
    if (next !== gutter) setGutter(next);
  });

  const box: PlotBox = {
    width,
    // Taller as the card widens, so a wide window does not flatten the days into noise.
    height: small
      ? chart.small
      : short
        ? chart.plot
        : Math.round(Math.max(chart.plot, Math.min(chart.plotWide, width * 0.3))),
    top: small ? chart.dot : TICK_LINE / 2,
  };
  // Room under the floor for a mark on it (a day with none), so it is never cut in half.
  const height = box.top + box.height + chart.dot + chart.line;
  const count = points.length;
  // Only a line goes below zero; a column with less than nothing keeps its stub on the floor.
  const least = kind === 'area' ? trendMin(points) : 0;
  const ticks = useMemo(() => niceTicks(trendMax(points), 4, whole, least), [points, whole, least]);
  const bottom = Math.min(0, ticks[0] ?? 0);
  const top = ticks[ticks.length - 1] ?? 1;
  /** The line of zero: the drawing's foot, unless some of it is under it. */
  const floor = yOf(0, top, box, bottom);
  const under = bottom < 0;
  const xOf = (i: number): number =>
    gutter + (kind === 'columns' ? bandCentre(i, count, width) : lineX(i, count, width));
  const line = points.map((p, i) => [xOf(i), yOf(p.value, top, box, bottom)] as const);
  const compare = points.flatMap((p, i) =>
    p.compare === null ? [] : [[xOf(i), yOf(p.compare, top, box, bottom)] as const],
  );
  const hasCompare = compare.length > 0;
  const barWidth = columnWidth(count, width);
  const labelWidth = axisLabelWidth(points, desktopType.small.size, AXIS_LABEL);
  const labelLeft = (i: number): number =>
    Math.max(0, Math.min(frameWidth - labelWidth, xOf(i) - labelWidth / 2));
  const labelled = small ? [] : axisLabels(count, width, labelLeft, labelWidth);
  const shown = active >= 0 ? points[active] : undefined;
  const markAt =
    shown === undefined && resting?.key !== undefined
      ? points.findIndex((p) => p.key === resting.key)
      : -1;
  const marked = points[markAt];
  const markX = markAt < 0 ? null : xOf(markAt);
  const over = under ? `url(#${gradient}o)` : undefined;
  const below = `url(#${gradient}u)`;
  const activeX = active >= 0 ? xOf(active) : 0;

  const onKey = (e: KeyboardEvent<HTMLDivElement>): void => {
    const step: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1 };
    if (e.key in step) {
      e.preventDefault();
      setActive((i) => Math.max(0, Math.min(count - 1, (i < 0 ? 0 : i) + (step[e.key] ?? 0))));
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      setActive(e.key === 'Home' ? 0 : count - 1);
    } else if (e.key === 'Enter' && shown !== undefined) {
      onSelect?.(shown.key);
    } else if (e.key === 'Escape') {
      setActive(-1);
    }
  };

  return (
    <div className="flex flex-col gap-2" data-testid={testId}>
      {legend !== null && hasCompare && !small ? (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-small text-text-muted">
          <LegendKey tone={color.primary} label={legend.value} />
          <LegendKey tone={chart.compare} label={legend.compare} />
        </div>
      ) : null}
      {small ? null : (
        // The readout: the pointed point, else the resting line. Two lines either way, so the
        // chart under it never jumps, and it never covers the line.
        <div className="flex min-h-11 flex-col justify-center" data-testid={`${testId}-tip`}>
          <span className="text-small text-text-muted">
            {shown === undefined
              ? (resting?.title ?? '')
              : [shown.tip.title, shown.tip.compare].filter(Boolean).join(' · ')}
          </span>
          <span className="flex flex-wrap items-baseline gap-x-3">
            <span className="text-body font-semibold tabular-nums text-text">
              {shown === undefined ? (resting?.value ?? '') : shown.tip.value}
            </span>
            {shown?.tip.change == null ? null : (
              <span className="text-small font-semibold text-text-muted">{shown.tip.change}</span>
            )}
            {shown === undefined || onSelect === undefined || selectHint === undefined ? null : (
              <span className="text-small text-primary">{selectHint}</span>
            )}
          </span>
        </div>
      )}
      <div
        ref={frame}
        className={clsx(
          'relative outline-none focus-visible:ring-2 focus-visible:ring-primary',
          !small && onSelect !== undefined && shown !== undefined && 'cursor-pointer',
        )}
        style={{ height }}
        role={small ? 'img' : 'group'}
        aria-label={label}
        tabIndex={small ? undefined : 0}
        onKeyDown={small ? undefined : onKey}
        onPointerMove={
          small
            ? undefined
            : (e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                setActive(nearestIndex(e.clientX - rect.left - gutter, count, width, kind));
              }
        }
        onPointerLeave={small ? undefined : () => setActive(-1)}
        onBlur={() => setActive(-1)}
        onClick={() => {
          if (shown !== undefined) onSelect?.(shown.key);
        }}
        data-testid={`${testId}-plot`}
      >
        {small ? null : (
          <div
            ref={ticksRef}
            className="pointer-events-none absolute inset-y-0 left-0"
            style={{ width: Math.max(0, gutter - 8) }}
          >
            {ticks
              .filter((tick) => under || tick > 0)
              .map((tick) => (
                <span
                  key={tick}
                  className="absolute right-0 text-small text-text-muted tabular-nums whitespace-nowrap"
                  style={{
                    top: yOf(tick, top, box, bottom) - TICK_LINE / 2,
                    lineHeight: `${String(TICK_LINE)}px`,
                  }}
                >
                  {formatTick(tick)}
                </span>
              ))}
          </div>
        )}
        {frameWidth === 0 ? null : (
          <svg
            width={frameWidth}
            height={height}
            className="pointer-events-none absolute inset-0 origin-bottom animate-grow-in"
            aria-hidden
          >
            <defs>
              <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor={color.primary} stopOpacity={chart.washTop} />
                <stop offset="1" stopColor={color.primary} stopOpacity={chart.washBottom} />
              </linearGradient>
              <linearGradient id={`${gradient}c`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor={color.primary} stopOpacity={1} />
                <stop offset="1" stopColor={color.primary} stopOpacity={chart.columnFoot} />
              </linearGradient>
              {under ? (
                <>
                  <clipPath id={`${gradient}o`}>
                    <rect x={0} y={0} width={frameWidth} height={floor} />
                  </clipPath>
                  <clipPath id={`${gradient}u`}>
                    <rect x={0} y={floor} width={frameWidth} height={height - floor} />
                  </clipPath>
                </>
              ) : null}
            </defs>
            {(small ? [0] : ticks).map((tick) => (
              <line
                key={tick}
                x1={gutter}
                x2={frameWidth}
                y1={yOf(tick, top, box, bottom)}
                y2={yOf(tick, top, box, bottom)}
                stroke={under && tick === 0 ? color.textMuted : chart.grid}
                strokeWidth={1}
                shapeRendering="crispEdges"
              />
            ))}
            {kind === 'area' ? (
              <>
                <path d={areaPath(line, floor)} fill={`url(#${gradient})`} clipPath={over} />
                {under ? (
                  <path
                    d={areaPath(line, floor)}
                    fill={color.danger}
                    fillOpacity={chart.washUnder}
                    clipPath={below}
                  />
                ) : null}
                {compare.length > 1 ? (
                  <path
                    d={linePath(compare)}
                    stroke={chart.compare}
                    strokeWidth={chart.line}
                    fill="none"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                ) : null}
                <path
                  d={linePath(line)}
                  stroke={color.primary}
                  strokeWidth={chart.line}
                  fill="none"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  clipPath={over}
                />
                {under ? (
                  <path
                    d={linePath(line)}
                    stroke={color.danger}
                    strokeWidth={chart.line}
                    fill="none"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    clipPath={below}
                  />
                ) : null}
                {markX === null || marked === undefined ? null : (
                  <circle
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
                    <circle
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
                const faded = active >= 0 && active !== i;
                return (
                  <g
                    key={p.key}
                    opacity={faded ? chart.dimmed : 1}
                    className="transition-opacity duration-150"
                  >
                    {p.value <= 0 ? (
                      <rect x={x} y={floor - 2} width={barWidth} height={2} fill={chart.compare} />
                    ) : (
                      <path
                        d={columnPath(x, barWidth, yOf(p.value, top, box, bottom), floor)}
                        fill={`url(#${gradient}c)`}
                      />
                    )}
                    {p.compare === null ? null : (
                      <line
                        x1={x - 2}
                        x2={x + barWidth + 2}
                        y1={yOf(p.compare, top, box, bottom)}
                        y2={yOf(p.compare, top, box, bottom)}
                        stroke={chart.compare}
                        strokeWidth={chart.line}
                        strokeLinecap="round"
                      />
                    )}
                  </g>
                );
              })
            )}
            {shown === undefined ? null : (
              <>
                <line
                  x1={activeX}
                  x2={activeX}
                  y1={box.top}
                  y2={box.top + box.height}
                  stroke={color.textMuted}
                  strokeWidth={1}
                  shapeRendering="crispEdges"
                />
                {kind === 'area' ? (
                  <circle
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
          </svg>
        )}
      </div>
      {labelled.length === 0 ? null : (
        <div className="relative h-5 text-small text-text-muted tabular-nums">
          {labelled.map((i) => {
            const p = points[i];
            if (p === undefined) return null;
            return (
              <span
                key={p.key}
                className="absolute top-0 whitespace-nowrap text-center"
                style={{
                  left: labelLeft(i),
                  width: labelWidth,
                }}
              >
                {p.axisLabel}
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Under zero is red; what it says is in the readout, never the colour alone. */
const toneOf = (point: TrendPoint): string => (point.value < 0 ? color.danger : color.primary);

function LegendKey({ tone, label }: { tone: string; label: string }): React.JSX.Element {
  return (
    <span className="flex items-center gap-2">
      <span className="h-0.5 w-4 rounded-full" style={{ backgroundColor: tone }} />
      {label}
    </span>
  );
}
