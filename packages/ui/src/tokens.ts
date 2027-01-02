/** Shared colors, spacing and sizes. Prefer these tokens for consistent UI styling. */

/** Semantic colour tokens, light theme (design-system §1.1). */
export const color = Object.freeze({
  primary: '#1D4ED8',
  primaryPressed: '#1E40AF',
  onPrimary: '#FFFFFF',
  success: '#15803D',
  successBg: '#DCFCE7',
  /** Paired text on `successBg` — §1.1 "Pair text #166534". */
  onSuccessBg: '#166534',
  /** Warning is TEXT/icon only — never a filled-button colour (white-on-amber fails 4.5:1, §1.1). */
  warning: '#92400E',
  warningBg: '#FEF3C7',
  danger: '#B91C1C',
  dangerPressed: '#991B1B',
  dangerBg: '#FEE2E2',
  /** Paired text on `dangerBg` — §1.1 "Pair text #991B1B" (same value as `dangerPressed`). */
  onDangerBg: '#991B1B',
  onDanger: '#FFFFFF',
  info: '#1E40AF',
  infoBg: '#DBEAFE',
  surface: '#FFFFFF',
  surfaceAlt: '#F4F4F5',
  border: '#D4D4D8',
  /** The outline of a field to fill in: 3:1 on white, so where to type is plain. */
  fieldBorder: '#8A8A94',
  text: '#18181B',
  textMuted: '#52525B',
  /**
   * Disabled labels ONLY — the sole exemption from the §6.1 contrast floor. Still about 3.3:1 on
   * `surfaceAlt`, so a disabled "Serahkan HP" reads as waiting, not as missing.
   */
  textDisabled: '#85858E',
  /** Scrim behind ConfirmSheet only (§1.3); `#18181B` @ 40% per §1.1. */
  overlay: '#18181B',
  /** Text/initials on any `identityPalette` hue (§1.5). */
  onIdentity: '#FFFFFF',
  /**
   * The toast: a dark bar that stands apart from the light page without a shadow. Its action and
   * status icons are the light steps of primary, success and danger, which read on dark.
   */
  inverseSurface: '#18181B',
  onInverse: '#FAFAFA',
  inverseAction: '#93C5FD',
  inverseSuccess: '#4ADE80',
  inverseDanger: '#FCA5A5',
} as const);

/**
 * Identity hues (design-system §1.5) — the per-user Avatar palette.
 *
 * This is an IDENTITY ramp, not a semantic one, and the distinction is load-bearing: these colours
 * carry no status meaning and are never used to signal state, so §6.3's "no colour-only signalling"
 * is untouched (initials are text; the hue is an accelerator for recognition, not the information).
 *
 * Why it exists: PRD-011 §6.1 says these users find themselves by face, not by reading a name, and
 * v0 has no photo-upload UI. A stable hue per person is what makes an initials disc recognisable in
 * peripheral vision instead of something you must stop and read (§3.12).
 *
 * Constraints on membership, all deliberate:
 *   - Every hue clears 4.5:1 against `onIdentity` — asserted by `tokens.test.ts`, so no user can be
 *     dealt an unreadable disc.
 *   - All are DARK and saturated: on a dimmed cheap LCD in equatorial sun (§0), light tints wash
 *     out to the same pale smudge and stop being distinguishable from each other.
 *   - None is red or `color.primary`: red is `danger` and blue is "act" (§1.1 "never repurpose") —
 *     a person must not read as an error or a button.
 */
export const identityPalette = Object.freeze([
  '#0C4A6E',
  '#14532D',
  '#581C87',
  '#7C2D12',
  '#831843',
  '#115E59',
  '#3F6212',
  '#3F3F46',
] as const);

/**
 * FNV-1a over the id. Any stable hash works; what matters is that it is deterministic across
 * devices and rebuilds — two technicians looking at two phones must see the same person in the same
 * colour, or the colour is worse than useless.
 */
function hueIndex(userId: string, buckets: number): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < userId.length; i += 1) {
    hash ^= userId.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash % buckets;
}

/** A person's identity hue, a pure function of their id, so every device and client agrees. */
export function identityColor(userId: string): string {
  return identityPalette[hueIndex(userId, identityPalette.length)] ?? identityPalette[0]!;
}

/** Opacity of the ConfirmSheet scrim (design-system §1.1 `color.overlay` = `#18181B` @ 40%). */
export const overlayOpacity = 0.4;

/**
 * Type scale (design-system §1.2). Base is deliberately large (body 18) for small, low-brightness
 * screens. Nothing below 14 ships — `caption` is the floor.
 *
 * `fontFamily` is never set: v0 ships no custom font (§2), so Android renders Roboto and iOS SF.
 * `allowFontScaling` stays default-on so OS font scaling is respected (§6.5).
 */
export const type = Object.freeze({
  display: Object.freeze({ fontSize: 32, lineHeight: 40, fontWeight: '700' }),
  title: Object.freeze({ fontSize: 24, lineHeight: 32, fontWeight: '700' }),
  heading: Object.freeze({ fontSize: 20, lineHeight: 28, fontWeight: '600' }),
  body: Object.freeze({ fontSize: 18, lineHeight: 26, fontWeight: '400' }),
  bodyBold: Object.freeze({ fontSize: 18, lineHeight: 26, fontWeight: '600' }),
  bodySm: Object.freeze({ fontSize: 16, lineHeight: 24, fontWeight: '400' }),
  /** What a record in a list is known by (an item, a person, a supplier) and the figure beside it. */
  name: Object.freeze({ fontSize: 16, lineHeight: 24, fontWeight: '600' }),
  caption: Object.freeze({ fontSize: 14, lineHeight: 20, fontWeight: '400' }),
} as const);

/** Tabular numerals for money/counts (design-system §2). Applied alongside a `type` entry. */
export const numeric: { readonly fontVariant: ['tabular-nums'] } = Object.freeze({
  fontVariant: ['tabular-nums'],
});

/** 4-dp base grid; the scale is CLOSED — no in-between values (design-system §1.3). */
export const space = Object.freeze({
  xs: 4,
  sm: 8,
  md: 12,
  /** Default screen padding. */
  lg: 16,
  xl: 24,
  '2xl': 32,
  '3xl': 48,
} as const);

/** Corner radii (design-system §1.3). */
export const radius = Object.freeze({
  /** §3.11 FreshnessCell only — at 14 dp tall, `sm` would round the cell into a lozenge. */
  xs: 4,
  sm: 8,
  md: 12,
  full: 999,
} as const);

/**
 * Border widths (design-system §1.3). There are deliberately no elevation/shadow tokens in v0 —
 * depth is `border.hairline` + `surfaceAlt`, because shadows cost GPU overdraw on the 2 GB target.
 */
export const border = Object.freeze({
  hairline: 1,
  focus: 2,
  /** The bar under the open section of a place. */
  tab: 3,
  /** The ring round what a lesson points at. */
  coach: 4,
} as const);

/**
 * Paints for the drawings of Latihan (people, the counter, the pointing hand). Never text or a
 * control: those keep the semantic colours.
 */
export const art = Object.freeze({
  sun: '#FBBF24',
  /** The ring round what a lesson points at: 3:1 on white, and set apart from every control. */
  ring: '#D97706',
  apron: '#F4F4F5',
  bun: '#3F2A1D',
  skin: '#8D5A3B',
  skinShade: '#5F3820',
  skinDeep: '#6F4329',
  hair: '#241510',
  shirt: '#D97706',
  shirtShade: '#B45309',
  uniform: '#1E40AF',
  uniformShade: '#1E3A8A',
  wood: '#B45309',
  woodShade: '#92400E',
  woodDeep: '#7C3A0A',
  sky: '#DBEAFE',
  shelf: '#93B4FF',
  /** A repair mat, a banknote. */
  leaf: '#4D9A6A',
  screen: '#60A5FA',
  confetti: Object.freeze([
    '#FBBF24',
    '#93C5FD',
    '#FB7185',
    '#4ADE80',
    '#FDE68A',
    '#C4B5FD',
  ] as const),
  /** Light on the blue behind a finished lesson. */
  ray: 'rgba(255, 255, 255, 0.1)',
} as const);

/**
 * Charts (`TrendChart`, `RankChart`) on the phone and the PC. Our figure is the one blue, washed
 * under its line in a gradient that fades to nothing; what it is compared with is grey; gridlines
 * are one step off the surface so the data stays the loudest thing.
 */
export const chart = Object.freeze({
  /** Gridlines and the baseline. */
  grid: '#E4E4E7',
  /** The comparison (last week, last month): a grey line or a grey mark on each column. */
  compare: '#A1A1AA',
  /** The gradient under a line, from its top to the baseline. */
  washTop: 0.26,
  washBottom: 0,
  /** The even red between a line under zero and zero. */
  washUnder: 0.12,
  /** Columns fade a little towards the baseline. */
  columnFoot: 0.72,
  /** The others while one column is pointed at. */
  dimmed: 0.38,
  line: 2,
  dot: 5,
  /** The mark on the floor for a day with none. */
  zero: 3,
  /** The drawing's height without its labels: a card's small chart and a full one. */
  small: 72,
  plot: 168,
  plotWide: 220,
  /**
   * A ranking's bar: thinner and lighter than a button's blue, so a page of rankings stays calm and
   * its figures lead. Still 3:1 on white.
   */
  bar: 6,
  barFill: '#6B8EEB',
  /** The readout beside a pointed point. */
  tipMax: 240,
  /** A tick label's room under the axis, per label, at font scale 1. */
  axisLabel: 60,
} as const);

/**
 * Motion, shared by the phone and the counter PC (`@bolusi/ui-web` publishes it as CSS variables).
 * Short and calm: a counter used all day never waits on an animation, so nothing runs past `slow`.
 * Only transform and opacity ever move, on the native driver, so a cheap phone keeps its frames.
 * `enter` decelerates into place; `exit` accelerates away. Control points of a cubic bezier.
 */
export const motion = Object.freeze({
  duration: Object.freeze({ fast: 120, base: 180, slow: 220 } as const),
  easing: Object.freeze({
    enter: Object.freeze([0.16, 1, 0.3, 1] as const),
    exit: Object.freeze([0.4, 0, 1, 1] as const),
  }),
  /** How far something travels as it arrives: a flow step, a toast, a bottom sheet. */
  distance: Object.freeze({ step: 24, rise: 8, sheet: 48 } as const),
  /** A pressed control shrinks this much, enough to feel without looking like a jump. */
  pressScale: 0.97,
} as const);

/** Touch-target floors (design-system §1.4). `min` is a hard floor with no exceptions. */
export const touch = Object.freeze({
  /** EVERY interactive element, via size or `hitSlop`. */
  min: 48,
  /** Primary/destructive button height; bottom action bar. */
  primary: 56,
  /** PIN pad / numeric keypad keys. */
  key: 64,
  /** List rows: 56 minimum, 64 default. */
  rowMin: 56,
  row: 64,
  /** Minimum spacing between adjacent targets. */
  gap: 8,
} as const);

/**
 * Component geometry fixed by design-system §3/§8 (chip height 28, ListRow leading slot 40,
 * EmptyState glyph 48, header 56, …).
 *
 * DEVIATION, declared for review: §1 names four token groups (colour, type, spacing, touch) and
 * does not define a `size` group — but §3/§8 DO fix these dimensions, and §7's lint rule makes
 * `tokens.ts` the only legal home for a size literal. Rather than sprinkle `// eslint-disable`
 * across the components or invent values at each call site, the §3/§8 numbers are collected here
 * with the subsection that owns each one. No value is invented: every entry cites its source.
 */
export const size = Object.freeze({
  /** §3.5 Chip height (hit area padded to `touch.min` when tappable). */
  chip: 28,
  /**
   * A compact control that is not the screen's subject (filter pills, compact buttons, the search
   * field): drawn at 36 dp so it does not outweigh content, hit area padded to `touch.min`.
   */
  control: 36,
  /**
   * An answer in a form's `SegmentedControl` grid: smaller than a 48 dp pill so a row of answers
   * does not outweigh the fields around it, hit area padded to `touch.min`.
   */
  option: 44,
  /** A photo in a scrolling strip: big enough to tell shots apart, small enough to keep a row. */
  photoStrip: 88,
  /** §3.5 Chip icon — mandatory, no color-only signalling. */
  iconChip: 16,
  /** §3.6 Banner / inline icon. */
  iconInline: 20,
  /** QuantityStepper: the number between its buttons, wide enough for a four-digit count. */
  stepperValue: 96,
  /** §3.8 EmptyState / ErrorState / UnauthorizedState centred glyph. */
  iconState: 48,
  /** The picture on a Mulai job, in its `touch.primary` square. */
  iconTile: 32,
  /** A Mulai job: a name, a line and a chip. */
  startTile: 120,
  /** §3.4 ListRow leading slot (icon/avatar). */
  avatarRow: 40,
  /**
   * §8.1 header avatar disc. Smaller than the 56 dp header so it sits with breathing room; the
   * `AvatarButton` around it keeps the 48 dp touch target.
   */
  avatar: 36,
  /**
   * §8.2 User Switcher grid. Big enough to be a FACE rather than a bullet point — PRD-011 §6.1
   * makes recognition the whole job of that screen, and a 48 dp disc in a 2-column grid wastes the
   * one screen where identity IS the content.
   */
  avatarSwitcher: 96,
  /**
   * The widest a screen's content and bottom action get. On a tablet a form, a ticket or a PIN pad
   * stays one readable column in the middle instead of stretching lines and buttons edge to edge.
   */
  contentMax: 720,
  /**
   * The widest a screen laid out in `Columns` gets (`AppShell` `wide`): two columns a little wider
   * than a phone's, so a big tablet's width is used without lines running across it.
   */
  wideMax: 1040,
  /** The narrowest column `Columns` lays out: a 360 dp phone's content, so nothing inside rewraps. */
  columnMin: 328,
  /**
   * The size a photo or capture tile in a `TileGrid` keeps near: a wider row takes another tile
   * rather than growing them, so a tile stays within about a quarter of this either way.
   */
  tileTarget: 160,
  /** A person's identity at the top of a PIN screen or their own page: a face, not a bullet. */
  avatarHero: 64,
  /** §3.11 FreshnessCell geometry — the battery-cell signature. */
  cellWidth: 26,
  cellHeight: 14,
  cellGap: 2,
  cellNub: 3,
  cellNubHeight: 6,
  /** §8.1 header height. */
  header: 56,
  /** §3.6 collapsed-warning header dot. */
  bannerDot: 12,
  /** §3.3 PIN entry dot. */
  pinDot: 16,
  /** A tick box on a row that is one of several choices you may combine (Material's 18 dp + pad). */
  checkbox: 24,
  /**
   * §3.2 + §8.6 multiline TextInput (the free-form note BODY). Single-line's 56 dp floor is a
   * TOUCH target; a body the user composes needs a READING area, so these are DERIVED from the
   * type scale rather than invented: four `type.body` lines of visible text plus the field's
   * vertical padding, growing to eight before the field stops and scrolls its own content.
   * The cap is a READING WINDOW, not a layout guard: eight lines is enough to hold a paragraph at
   * once, past which scrolling the field beats an ever-taller box. (It is NOT what keeps the §8.1
   * bottom bar on screen — `AppShell` styles content `flex:1` with the bar an intrinsic-height
   * sibling, so the bar holds regardless of this value.)
   */
  fieldMultilineMin: 4 * type.body.lineHeight + 2 * space.md,
  fieldMultilineMax: 8 * type.body.lineHeight + 2 * space.md,
} as const);

/**
 * Foreground/background pairs from design-system §1.1 "Usage", declared so the contrast test can
 * mechanically prove every one clears the §6.1 floor of 4.5:1.
 *
 * This list is the gate: adding a pair without passing contrast fails `tokens.test.ts`. It is the
 * reason a reviewer never has to eyeball a hex value.
 *
 * `textDisabled` appears nowhere here — it is the single WCAG-sanctioned exemption (§6.1), and
 * `tokens.test.ts` asserts that exemption is exercised rather than silently forgotten.
 */
export const contrastPairs = Object.freeze([
  Object.freeze({ name: 'text on surface', fg: color.text, bg: color.surface }),
  Object.freeze({ name: 'text on surfaceAlt', fg: color.text, bg: color.surfaceAlt }),
  Object.freeze({ name: 'textMuted on surface', fg: color.textMuted, bg: color.surface }),
  Object.freeze({ name: 'textMuted on surfaceAlt', fg: color.textMuted, bg: color.surfaceAlt }),
  Object.freeze({ name: 'onPrimary on primary', fg: color.onPrimary, bg: color.primary }),
  Object.freeze({
    name: 'onPrimary on primaryPressed',
    fg: color.onPrimary,
    bg: color.primaryPressed,
  }),
  Object.freeze({ name: 'primary on surface', fg: color.primary, bg: color.surface }),
  Object.freeze({ name: 'warning on warningBg', fg: color.warning, bg: color.warningBg }),
  Object.freeze({ name: 'onDangerBg on dangerBg', fg: color.onDangerBg, bg: color.dangerBg }),
  Object.freeze({ name: 'info on infoBg', fg: color.info, bg: color.infoBg }),
  Object.freeze({ name: 'success on surface', fg: color.success, bg: color.surface }),
  Object.freeze({ name: 'onSuccessBg on successBg', fg: color.onSuccessBg, bg: color.successBg }),
  Object.freeze({ name: 'onDanger on danger', fg: color.onDanger, bg: color.danger }),
  Object.freeze({ name: 'onDanger on dangerPressed', fg: color.onDanger, bg: color.dangerPressed }),
  Object.freeze({ name: 'danger on surface', fg: color.danger, bg: color.surface }),
  // §1.5: every identity hue must carry white initials. Generated, not hand-listed, so adding a
  // hue to `identityPalette` automatically puts it under the contrast gate.
  ...identityPalette.map((hue) =>
    Object.freeze({ name: `onIdentity on ${hue}`, fg: color.onIdentity, bg: hue }),
  ),
]);
