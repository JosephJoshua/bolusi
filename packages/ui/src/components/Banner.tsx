/**
 * Banner (design-system §3.6) — the ONE ambient escalation surface.
 *
 * This file owns two separable things:
 *   1. `selectBanner` — the pure §3.6 priority ladder. Given every active cause, exactly one wins.
 *   2. `Banner` — the presentational strip rendered in the AppShell banner slot.
 *
 * STALENESS THRESHOLDS ARE NOT HERE, BY DESIGN. 03-state-machines §8 is the sole numeric source
 * ("the numbers live ONLY there"). This component's input is the LEVEL NAME (`fresh|warning|stale`)
 * already derived by the caller. If you find yourself wanting `1 h` or `24 h` in this package, the
 * derivation is in the wrong layer.
 */
import { createContext, useContext, type ReactNode } from 'react';
import { Text } from '../text.js';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { color, radius, size, space, touch, type } from '../tokens.js';
import { Button } from './Button.js';
import { Icon, type IconName } from './Icon.js';
import { InlineAction } from './InlineAction.js';

/** Derived staleness level (03-state-machines §8). Thresholds owned there; names are the contract. */
export type StalenessLevel = 'fresh' | 'warning' | 'stale';

export type BannerVariant = 'info' | 'warning' | 'danger';

/**
 * Every thing that can raise a banner (§3.6). `staleness` carries the LEVEL, never an age.
 * `info` carries an `id` so a screen can track which one the user dismissed for the session.
 */
export type BannerCause =
  | { readonly kind: 'deviceRevoked' }
  | { readonly kind: 'userDeactivated' }
  | { readonly kind: 'rejectedOps' }
  | { readonly kind: 'staleness'; readonly level: StalenessLevel }
  | { readonly kind: 'conflictSurfaced' }
  | { readonly kind: 'info'; readonly id: string };

export interface SelectedBanner {
  readonly cause: BannerCause;
  readonly variant: BannerVariant;
  /** How many other causes lost. Rendered as the §3.6 "+N" affix. */
  readonly suppressedCount: number;
}

/**
 * The §3.6 priority ladder, lowest number wins:
 *   1 danger security (device revoked / user deactivated)
 *   2 danger rejected ops
 *   3 danger staleness (level `stale`)
 *   4 warning conflict surfaced
 *   5 warning staleness (level `warning`)
 *   6 info
 * `fresh` staleness raises nothing at all — quiet is a feature (§3.6).
 */
function rank(cause: BannerCause): { rank: number; variant: BannerVariant } | null {
  switch (cause.kind) {
    case 'deviceRevoked':
    case 'userDeactivated':
      return { rank: 1, variant: 'danger' };
    case 'rejectedOps':
      return { rank: 2, variant: 'danger' };
    case 'staleness':
      if (cause.level === 'stale') return { rank: 3, variant: 'danger' };
      if (cause.level === 'warning') return { rank: 5, variant: 'warning' };
      return null;
    case 'conflictSurfaced':
      return { rank: 4, variant: 'warning' };
    case 'info':
      return { rank: 6, variant: 'info' };
  }
}

/**
 * Exactly ONE banner is visible; the rest are counted, not stacked (§3.6). Ties keep the caller's
 * order — stable, so a re-render cannot flip which of two equal-rank causes is showing.
 */
export function selectBanner(causes: readonly BannerCause[]): SelectedBanner | null {
  const ranked = causes.flatMap((cause) => {
    const r = rank(cause);
    return r === null ? [] : [{ cause, ...r }];
  });
  if (ranked.length === 0) return null;

  let winner = ranked[0]!;
  for (const candidate of ranked) {
    if (candidate.rank < winner.rank) winner = candidate;
  }
  return {
    cause: winner.cause,
    variant: winner.variant,
    suppressedCount: ranked.length - 1,
  };
}

const VARIANT = {
  info: { bg: color.infoBg, fg: color.info, icon: 'info' },
  warning: { bg: color.warningBg, fg: color.warning, icon: 'warning' },
  danger: { bg: color.dangerBg, fg: color.onDangerBg, icon: 'rejected' },
} as const satisfies Record<BannerVariant, { bg: string; fg: string; icon: IconName }>;

export interface BannerProps {
  readonly variant: BannerVariant;
  /** Already-localized message. */
  readonly message: string;
  /**
   * Replaces the default variant icon. Staleness banners pass `<FreshnessCell level={…} />` (§3.11)
   * so the escalation reads as ONE instrument getting worse, rather than three unrelated coloured
   * strips — which is what makes it feel like something real is happening.
   */
  readonly leadingGlyph?: ReactNode;
  /** Replaces the variant's icon with another of the set (a clock for something waiting). */
  readonly icon?: IconName | undefined;
  /** §3.6 "+N" affix: how many causes are suppressed behind this one. */
  readonly suppressedCount?: number | undefined;
  /** Tapping the banner opens Sync Status, which lists everything (§3.6). */
  readonly onPress?: (() => void) | undefined;
  /**
   * Optional single action, already-localized: a compact outlined button beside the message, or
   * under it at the end when it would take more than a third of the banner.
   */
  readonly actionLabel?: string | undefined;
  readonly onAction?: (() => void) | undefined;
  /**
   * A quieter move about the message (a danger `TextButton` taking a request back), on its own
   * line under the words, starting at their edge, so the words keep the banner's width. A banner
   * with one takes no other action, tap or dismiss.
   */
  readonly footer?: ReactNode;
  /**
   * With `footer`: the tallest the message may be, the rest of it scrolled to. For a short screen,
   * where a long message would push the page's own field off it.
   */
  readonly messageMaxHeight?: number | undefined;
  /**
   * `info` ONLY — dismissible for the session. Ignored for `warning`/`danger`: a danger banner
   * exposes no dismiss affordance while its cause persists (§3.6), and that is enforced here
   * rather than trusted to every caller.
   */
  readonly onDismiss?: (() => void) | undefined;
  /**
   * `warning` ONLY — collapses to a header dot. Re-expansion "next screen" (§3.6) is navigation
   * state, so this stays controlled: the screen resets `collapsed` on navigate (task 24).
   */
  readonly collapsed?: boolean | undefined;
  readonly onToggleCollapse?: (() => void) | undefined;
  readonly testID?: string | undefined;
}

const StripContext = createContext(false);

/**
 * Where `AppShell` draws a banner edge to edge under the header: a strip, square at its corners. Any
 * other banner stands inside the page beside cards and fields, with their corners.
 */
export function BannerStrip({ children }: { readonly children: ReactNode }): React.JSX.Element {
  return <StripContext.Provider value>{children}</StripContext.Provider>;
}

const styles = StyleSheet.create({
  inset: { borderRadius: radius.md },
  base: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    minHeight: touch.min,
  },
  affix: {
    ...type.caption,
    marginLeft: space.sm,
  },
  open: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: touch.min,
  },
  affordance: {
    minWidth: touch.min,
    minHeight: touch.min,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // The message and its action, past the icon: the message wraps, the action keeps one line.
  withAction: { flex: 1 },
  messageLine: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  firstLine: { height: type.bodySm.lineHeight, justifyContent: 'center' },
  actionMessage: { ...type.bodySm, flex: 1 },
  withFooter: { flexDirection: 'column', alignItems: 'stretch' },
  line: { flexDirection: 'row', alignItems: 'center' },
  // Under the message's first letter: past the icon and the message's own margin.
  footer: {
    flexDirection: 'row',
    marginLeft: size.iconInline + space.sm,
    marginBottom: -space.sm,
  },
  dot: {
    width: size.bannerDot,
    height: size.bannerDot,
    borderRadius: radius.full,
  },
  dotTarget: {
    width: touch.min,
    height: touch.min,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

export function Banner({
  variant,
  message,
  leadingGlyph,
  icon: iconOverride,
  suppressedCount = 0,
  onPress,
  actionLabel,
  onAction,
  footer,
  messageMaxHeight,
  onDismiss,
  collapsed = false,
  onToggleCollapse,
  testID = 'ui.banner',
}: BannerProps): React.JSX.Element {
  const { bg, fg, icon } = VARIANT[variant];
  const shape = useContext(StripContext) ? null : styles.inset;

  // §3.6 dismiss matrix, enforced here so no caller can hand a danger banner an escape hatch.
  const dismissible = variant === 'info' && onDismiss !== undefined;
  const collapsible = variant === 'warning' && onToggleCollapse !== undefined;

  if (collapsible && collapsed) {
    return (
      <Pressable
        testID={`${testID}.dot`}
        accessibilityRole="button"
        accessibilityLabel={message}
        onPress={onToggleCollapse}
        style={styles.dotTarget}
      >
        <View style={[styles.dot, { backgroundColor: fg }]} />
      </Pressable>
    );
  }

  const action =
    actionLabel === undefined || onAction === undefined ? null : (
      <Button
        label={actionLabel}
        variant="secondary"
        size="compact"
        onPress={onAction}
        testID={`${testID}.action`}
      />
    );
  // A banner that opens on tap keeps its action a separate target beside it, never inside the tap.
  const inline = onPress === undefined ? action : null;
  const glyph = leadingGlyph ?? (
    <Icon name={iconOverride ?? icon} size={size.iconInline} color={fg} />
  );
  const summary = (
    <>
      {inline === null ? (
        <View style={[styles.messageLine, styles.withAction]}>
          <View style={styles.firstLine}>{glyph}</View>
          <Text testID={`${testID}.message`} style={[styles.actionMessage, { color: fg }]}>
            {message}
          </Text>
        </View>
      ) : (
        // The icon sits on the message's first line, beside or above its action.
        <View style={styles.withAction}>
          <InlineAction action={inline} besideMax={1 / 3}>
            <View style={styles.messageLine}>
              <View style={styles.firstLine}>{glyph}</View>
              <Text testID={`${testID}.message`} style={[styles.actionMessage, { color: fg }]}>
                {message}
              </Text>
            </View>
          </InlineAction>
        </View>
      )}

      {suppressedCount > 0 ? (
        // "+N" is a numeric affix, not a translatable word (§3.6); tapping opens Sync Status.
        <Text testID={`${testID}.affix`} style={[styles.affix, { color: fg }]}>
          +{suppressedCount}
        </Text>
      ) : null}
    </>
  );

  if (footer !== undefined && footer !== null) {
    return (
      <View
        testID={testID}
        accessibilityRole="alert"
        style={[styles.base, shape, styles.withFooter, { backgroundColor: bg }]}
      >
        {messageMaxHeight === undefined ? (
          <View style={styles.line}>{summary}</View>
        ) : (
          <ScrollView
            style={{ maxHeight: messageMaxHeight, flexGrow: 0 }}
            contentContainerStyle={styles.line}
            testID={`${testID}.scroll`}
          >
            {summary}
          </ScrollView>
        )}
        <View style={styles.footer}>{footer}</View>
      </View>
    );
  }

  return (
    <View
      testID={testID}
      accessibilityRole="alert"
      style={[styles.base, shape, { backgroundColor: bg }]}
    >
      {onPress === undefined ? (
        summary
      ) : (
        // The copy says "Ketuk untuk melihat", so the whole message opens Sync Status, not only the
        // chevron. The action, collapse and dismiss buttons stay separate targets beside it.
        <Pressable
          testID={`${testID}.open`}
          accessibilityRole="button"
          accessibilityLabel={message}
          onPress={onPress}
          style={({ pressed }) => [styles.open, { opacity: pressed ? 0.7 : 1 }]}
        >
          {summary}
          <View style={styles.affordance}>
            <Icon name="chevron" size={size.iconInline} color={fg} />
          </View>
        </Pressable>
      )}

      {onPress !== undefined && action !== null ? (
        <View style={styles.affordance}>{action}</View>
      ) : null}

      {collapsible ? (
        <Pressable
          testID={`${testID}.collapse`}
          accessibilityRole="button"
          accessibilityLabel={message}
          onPress={onToggleCollapse}
          style={styles.affordance}
        >
          <Icon name="chevron" size={size.iconInline} color={fg} />
        </Pressable>
      ) : null}

      {dismissible ? (
        <Pressable
          testID={`${testID}.dismiss`}
          accessibilityRole="button"
          accessibilityLabel={message}
          onPress={onDismiss}
          style={styles.affordance}
        >
          <Icon name="chevron" size={size.iconInline} color={fg} />
        </Pressable>
      ) : null}
    </View>
  );
}
