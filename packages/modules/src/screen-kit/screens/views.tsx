// Screen pieces every module's phone screens share: the four read states around a query, the
// banner for a refused action, a captioned section and the full-screen step of a flow. React Native
// only, so this lives under a `screens/` path (the platform-free boundary).
import { t, translateFailure, translateLoadError } from '@bolusi/i18n';
import {
  AppShell,
  Banner,
  bleedMargins,
  Button,
  ListRow,
  Rows,
  Sheet,
  EmptyState,
  ErrorState,
  Icon,
  LoadingState,
  UnauthorizedState,
  color,
  size,
  space,
  textWidth,
  touch,
  type,
  Text,
  useViewport,
  type IconName,
} from '@bolusi/ui';
export { Section } from '@bolusi/ui';
import { Children, useId, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View, type LayoutChangeEvent } from 'react-native';

import type { QueryState } from '../live.js';
import { useToastScope } from '../toast.js';
import { UnreadFields, useHasUnread, useWhyUnread } from '../unread-fields.js';
import { entryDiscardCopy } from '../discard-copy.js';
import { AskedParts, useShowAsked } from './asked-part.js';
import { useDiscardConfirm } from './discard.js';
import { useStepInView } from './leave-step.js';

/**
 * Render a read's loading, unauthorized and error states, and `ready` through `children`. A missing
 * entity is the Empty state (the thing asked for is not here), never an error (design-system §5).
 */
export function QueryView<TData>({
  query,
  onBack,
  onRetry,
  testID,
  children,
}: {
  readonly query: QueryState<TData>;
  readonly onBack: () => void;
  readonly onRetry: () => void;
  readonly testID: string;
  readonly children: (data: TData) => ReactNode;
}): React.JSX.Element {
  switch (query.status) {
    case 'loading':
      return (
        <View testID={`${testID}.loading`}>
          <LoadingState variant="spinner" />
        </View>
      );
    case 'unauthorized':
      return (
        <UnauthorizedState
          title={t('core.errors.PERMISSION_DENIED')}
          hint={t('core.unauthorized.askOwner')}
          backLabel={t('core.action.back')}
          onBack={onBack}
          testID={`${testID}.unauthorized`}
        />
      );
    case 'error':
      // Often a tapped notification whose record is still on its way: the read runs again as it lands.
      if (query.code === 'ENTITY_NOT_FOUND') {
        return (
          <EmptyState
            title={t('core.notYetHere.title')}
            hint={t('core.notYetHere.hint')}
            testID={`${testID}.empty`}
          />
        );
      }
      // Not kept on this device and not pulled for this person yet: it fills in once online.
      if (query.code === 'NOT_ON_DEVICE') {
        return (
          <EmptyState
            title={t('core.errors.NOT_ON_DEVICE')}
            hint={t('core.notOnDevice.hint')}
            testID={`${testID}.notOnDevice`}
          />
        );
      }
      return (
        <ErrorState
          title={translateLoadError(query.code, t('core.status.loadFailed'))}
          errorCode={query.code}
          detailsLabel={t('core.status.supportDetails')}
          retryLabel={t('core.action.retry')}
          onRetry={onRetry}
          testID={`${testID}.error`}
        />
      );
    case 'ready':
      return <>{children(query.data)}</>;
  }
}

/** A refused command, shown where the user tried it. Danger banners cannot be dismissed (§3.6), so a
 * tap clears it instead. */
export function ActionErrorBanner({
  errorCode,
  onDismiss,
  testID,
}: {
  readonly errorCode: string | null;
  readonly onDismiss: () => void;
  readonly testID: string;
}): React.JSX.Element | null {
  if (errorCode === null) return null;
  return (
    <Banner
      variant="danger"
      message={translateFailure(errorCode)}
      onPress={onDismiss}
      testID={testID}
    />
  );
}

/** The chrome every full-screen step shares: the shell's sync chip and avatar. */
export interface ScreenChrome {
  readonly syncChip: ReactNode;
  readonly avatar: ReactNode;
  /** A lasting state of the whole place, in the banner slot (another store open). */
  readonly banner?: ReactNode;
}

/**
 * The top of a place's list (Barang, with Stok and Belanja): the place's name as the screen title,
 * and the switch between its sections under it when it has more than one. A list at its place's
 * top level has no back arrow; the place tabs take the bottom.
 */
export interface PlaceHeader {
  readonly title: string;
  readonly sections?: ReactNode;
  /** A list refused for lack of access points here: a new grant arrives by sync. */
  readonly onOpenSyncStatus: () => void; /**
   * Leaves the place, for one opened from the account menu rather than a tab (Tim on the phone):
   * the title keeps its root size, with a back arrow before it.
   */
  readonly onBack?: (() => void) | undefined;
}

interface FlowScreenProps {
  readonly chrome: ScreenChrome;
  /**
   * Keep the account menu in the header: a step staff hand over in the middle of (intake), where a
   * colleague switches in without leaving it.
   */
  readonly account?: boolean | undefined;
  readonly title: string;
  /**
   * Whether leaving now loses what the person typed or chose: every back then asks first. False
   * while a form is as it opened, prefilled or not, and on a step with nothing to fill in or whose
   * draft is kept. `asks`: the step asks by itself (`useDiscardConfirm`, with its own words).
   */
  readonly dirty: boolean | 'asks';
  /** Opened over a form in place of it, and back on it after: leaving for elsewhere asks there. */
  readonly over?: boolean | undefined;
  readonly onBack: () => void;
  /** A page beside its list on a wide screen: the list is the way back, so no back arrow. */
  readonly hideBack?: boolean | undefined;
  readonly primaryLabel?: string | undefined;
  readonly onPrimary?: (() => void) | undefined;
  readonly primaryDisabled?: boolean | undefined;
  /** Said above a disabled primary, so the user knows what it is waiting for. */
  readonly primaryHint?: string | undefined;
  readonly primaryVariant?: 'primary' | 'destructive' | undefined;
  /** A record's bar (`BottomActions`), in place of the primary. */
  readonly bottomAction?: ReactNode;
  /** The other answer to `question`, drawn beside the primary. */
  readonly secondary?:
    | {
        readonly label: string;
        readonly onPress: () => void;
        readonly disabled?: boolean | undefined;
        /**
         * A small step beside a primary whose label changes with what is filled in: it keeps its
         * own width and the primary the rest, so neither moves under the thumb.
         */
        readonly aside?: boolean | undefined;
        readonly testID: string;
      }
    | undefined;
  /** Already-localized question the bottom answers reply to. */
  readonly question?: string | undefined;
  readonly busy: boolean;
  readonly errorCode: string | null;
  readonly onClearError: () => void;
  /** Already-localized word on what the last action did, shown when nothing was refused. */
  readonly notice?: string | null | undefined;
  /** What the first press of the primary asked, over it: a second press goes ahead. */
  readonly asks?: string | null | undefined;
  readonly onClearNotice?: (() => void) | undefined;
  readonly overlay?: ReactNode;
  /**
   * The record changed elsewhere and this step can no longer finish: `message` is said in the
   * banner slot, and the bottom action becomes the way back, labelled `backLabel`. Held back while the step's own command runs, since
   * that command changes the ticket too and the step closes as it lands: the runner clears `busy`
   * and the step's `onDone` closes it in the same batched update, so the notice never shows.
   */
  readonly stale?: { readonly message: string; readonly backLabel: string } | null | undefined;
  /** A multi-step flow's step: each step opens scrolled to the top (AppShell `scrollKey`). */
  readonly scrollKey?: string | number | undefined;
  /** The step lays its halves out in `Columns` (AppShell `wide`). */
  readonly wide?: boolean | undefined;
  /** Already-localized help for the step, behind the header's info button (AppShell `help`). */
  readonly help?: string | undefined;
  readonly testID: string;
  readonly children: ReactNode;
}

/**
 * One full-screen step of a flow (design-system §3.10: flows, not modals): a back arrow, the body,
 * the refused-action banner and one primary action at the bottom. A step whose choices are its rows
 * (picking a technician) has no primary action. A step that asks a yes/no question (did the customer
 * agree?) puts the question over both answers, the "no" beside the primary as its equal. Its header
 * keeps only the sync chip beside the title, so a long step title keeps the row: the account menu
 * waits on the record or list the step came from, unless the step asks for it (`account`).
 */
export function FlowScreen(props: FlowScreenProps): React.JSX.Element {
  return (
    <UnreadFields>
      <AskedParts>
        <FlowFrame {...props} />
      </AskedParts>
    </UnreadFields>
  );
}

function FlowFrame({
  chrome,
  account = false,
  title,
  dirty,
  over = false,
  onBack,
  hideBack = false,
  primaryLabel,
  onPrimary,
  primaryDisabled,
  primaryHint,
  primaryVariant,
  bottomAction,
  secondary,
  question,
  busy,
  errorCode,
  onClearError,
  notice,
  asks,
  onClearNotice,
  overlay,
  stale,
  scrollKey,
  wide,
  help,
  testID,
  children,
}: FlowScreenProps): React.JSX.Element {
  // A step is a screen of its own: opening it drops the toast the record behind it showed, and the
  // same step opened on another record is another screen.
  const opened = useId();
  useToastScope(`step:${testID}:${opened}`, { over: true });
  const viewport = useViewport();
  const unread = useHasUnread();
  const why = useWhyUnread();
  const missing = why ?? (primaryDisabled === true && !unread ? primaryHint : undefined);
  // A field that cannot be read says so itself; the step's own line leads to the part it is about.
  const asked = useShowAsked();
  const showMissing = missing === undefined || why !== null || busy ? null : asked;
  const staleNow = busy || stale === undefined ? null : stale;
  const discard = useDiscardConfirm({
    // A stale step cannot be finished, so there is nothing left to keep.
    dirty: dirty === true && staleNow === null,
    copy: entryDiscardCopy(),
    testID,
  });
  const back = hideBack ? undefined : () => discard.requestLeave(onBack);
  useStepInView(back === undefined ? null : { close: onBack, asks: dirty !== false, over });
  return (
    <AppShell
      scrollable
      scrollKey={scrollKey}
      wide={wide}
      title={title}
      titleVariant="detail"
      onBack={back}
      backLabel={t('core.action.back')}
      syncChip={chrome.syncChip}
      avatar={account ? chrome.avatar : null}
      overlay={discard.overlay ?? overlay}
      help={
        help === undefined
          ? undefined
          : { text: help, label: t('core.action.help'), closeLabel: t('core.action.close') }
      }
      // In the fixed banner slot, not the scrolling content: a refusal must be seen wherever the
      // user had scrolled to when they pressed the bottom action. The stale notice outranks a
      // refusal, since it says why the refusal happened.
      banner={
        staleNow !== null ? (
          <Banner variant="warning" message={staleNow.message} testID={`${testID}.stale`} />
        ) : errorCode !== null ? (
          <ActionErrorBanner
            errorCode={errorCode}
            onDismiss={onClearError}
            testID={`${testID}.error`}
          />
        ) : notice !== null && notice !== undefined ? (
          <Banner
            variant="info"
            message={notice}
            onPress={onClearNotice}
            testID={`${testID}.notice`}
          />
        ) : (
          chrome.banner
        )
      }
      bottomAction={
        staleNow !== null ? (
          <Button label={staleNow.backLabel} onPress={onBack} testID={`${testID}.staleBack`} />
        ) : bottomAction !== undefined ? (
          bottomAction
        ) : primaryLabel === undefined || onPrimary === undefined ? undefined : (
          <View>
            {/* One line over the answers: what still blocks the primary, else the question. */}
            {missing !== undefined && showMissing !== null ? (
              <Pressable
                onPress={showMissing}
                accessibilityRole="button"
                accessibilityLabel={missing}
                style={({ pressed }) => [styles.hintLink, pressed && styles.hintPressed]}
                testID={`${testID}.showMissing`}
              >
                <Text
                  style={[
                    styles.hintLinkText,
                    hintStepsDown(missing, viewport, true) ? styles.hintSmall : null,
                  ]}
                >
                  <Text testID={`${testID}.primaryHint`}>{missing}</Text>
                  {'\u00a0'}
                  {/* In the text, so it stays by the last word when the line wraps. */}
                  <Icon name="show" size={size.iconInline} color={color.primary} />
                </Text>
              </Pressable>
            ) : missing !== undefined ? (
              <Text
                style={[
                  styles.hint,
                  hintStepsDown(missing, viewport, false) ? styles.hintSmall : null,
                ]}
                testID={`${testID}.primaryHint`}
              >
                {missing}
              </Text>
            ) : asks !== null && asks !== undefined ? (
              <Text style={styles.asks} testID={`${testID}.asks`}>
                {asks}
              </Text>
            ) : question === undefined ? null : (
              <Text style={styles.question} testID={`${testID}.question`}>
                {question}
              </Text>
            )}
            <Answers aside={secondary?.aside === true}>
              {secondary === undefined ? null : (
                <Button
                  label={secondary.label}
                  onPress={secondary.onPress}
                  variant="secondary"
                  disabled={secondary.disabled === true || busy || unread}
                  fill
                  testID={secondary.testID}
                />
              )}
              <View style={styles.primary}>
                <Button
                  label={primaryLabel}
                  onPress={onPrimary}
                  variant={primaryVariant ?? 'primary'}
                  disabled={primaryDisabled === true || busy || unread}
                  busy={busy}
                  fill={secondary !== undefined}
                  testID={`${testID}.primary`}
                />
                {/* Over it, as a browser sends no press through a disabled button. The line above is
                    the same way for a screen reader. */}
                {showMissing === null ? null : (
                  <Pressable
                    onPress={showMissing}
                    accessible={false}
                    accessibilityElementsHidden
                    importantForAccessibility="no-hide-descendants"
                    tabIndex={-1}
                    style={styles.cover}
                    testID={`${testID}.primaryMissing`}
                  />
                )}
              </View>
            </Answers>
          </View>
        )
      }
      testID={testID}
    >
      {/* Once stale, kept in view so the user sees what they had filled in, but not workable. */}
      <View
        pointerEvents={staleNow === null ? 'auto' : 'none'}
        style={staleNow === null ? undefined : styles.inert}
        testID={`${testID}.body`}
      >
        {children}
      </View>
    </AppShell>
  );
}

/** Up to this font size the longest primary fits beside an `aside` answer on one line. */
const ASIDE_MAX_SCALE = 1.15;

/**
 * The bottom answers: side by side in equal halves while every label fits its half on one line,
 * the primary at the end, else each across the full width with the primary on top, so it leads
 * and no label wraps into a taller button. The cells run primary first, laid out from the end.
 */
function Answers({
  aside,
  children,
}: {
  readonly aside: boolean;
  readonly children: ReactNode;
}): React.JSX.Element {
  const [width, setWidth] = useState(0);
  const { textScale } = useViewport();
  const cells = Children.toArray(children).reverse();
  // Each cell is at least half the row: two whose labels fit share it equally, and one that needs
  // more pushes the other to a row of its own, where both grow to the full width.
  const half = cells.length < 2 || width === 0 ? undefined : Math.floor((width - space.md) / 2);
  // By the font size, never by today's label, so the pair keeps one shape.
  const beside = aside && textScale <= ASIDE_MAX_SCALE;
  const shape = (index: number) =>
    half === undefined
      ? null
      : beside
        ? index === 0
          ? styles.leading
          : styles.aside
        : { minWidth: aside ? width : half };
  return (
    <View
      style={styles.answers}
      onLayout={(event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width)}
    >
      {cells.map((cell, index) => (
        <View key={index} style={[styles.answer, shape(index)]}>
          {cell}
        </View>
      ))}
    </View>
  );
}

/** Whether the smaller size, and only that, keeps the line over the button on one line (a large font). */
export function hintStepsDown(
  text: string,
  { width, textScale }: { readonly width: number; readonly textScale: number },
  link: boolean,
): boolean {
  const room = width - 2 * space.lg;
  const wide = (size: { readonly fontSize: number }) => {
    const words = link ? `${text}\u00a0` : text;
    const weight = link ? '600' : '400';
    return (
      textWidth(words, { fontSize: size.fontSize, fontWeight: weight }, textScale) +
      (link ? ICON : 0)
    );
  };
  return wide(type.bodySm) > room && wide(type.caption) <= room;
}
const ICON = size.iconInline;

const styles = StyleSheet.create({
  hint: { ...type.bodySm, color: color.textMuted, marginBottom: space.sm, textAlign: 'center' },
  hintLink: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.xs,
    minHeight: touch.min,
    paddingBottom: space.xs,
  },
  hintLinkText: {
    ...type.bodySm,
    fontWeight: '600',
    color: color.primary,
    textAlign: 'center',
    flexShrink: 1,
  },
  hintSmall: { fontSize: type.caption.fontSize, lineHeight: type.caption.lineHeight },
  hintPressed: { opacity: 0.7 },
  primary: { flexGrow: 1 },
  cover: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
  asks: {
    ...type.bodyBold,
    color: color.warning,
    marginBottom: space.md,
    textAlign: 'center',
  },
  inert: { opacity: 0.45 },
  question: { ...type.bodyBold, color: color.text, marginBottom: space.md, textAlign: 'center' },
  answers: { flexDirection: 'row-reverse', flexWrap: 'wrap', gap: space.md },
  // Its label's one-line width, never squeezed: a label that does not fit moves the answer down.
  answer: { flexGrow: 1, flexShrink: 0, flexBasis: 'auto', maxWidth: '100%' },
  leading: { flexBasis: 0, flexShrink: 1 },
  aside: { flexGrow: 0 },
});

/** Rows in a sheet reach its edges; their text lines up with the sheet's title. */
const SHEET_BLEED = { left: space.lg, right: space.lg };

export interface MoreMove {
  readonly key: string;
  /** Already-localized. */
  readonly label: string;
  /** The picture of the move, for whoever reads slowly. */
  readonly icon?: IconName | undefined;
  /** A muted line under the label: what the move takes, such as a delivery's items. */
  readonly detail?: string | undefined;
  /** A correction or a cancel: red, and listed after the plain moves. */
  readonly danger?: boolean | undefined;
  readonly onPress: () => void;
}

/**
 * "Lainnya": a record's rarer moves in a sheet, one row each, opened from the button beside the next
 * step (`BottomActions` `more`). Choosing one closes the sheet first.
 */
export function MoreSheet({
  title,
  moves,
  onClose,
  testID,
}: {
  readonly title: string;
  readonly moves: readonly MoreMove[];
  readonly onClose: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const ordered = [
    ...moves.filter((move) => move.danger !== true),
    ...moves.filter((move) => move.danger === true),
  ];
  return (
    <Sheet title={title} closeLabel={t('core.action.close')} onClose={onClose} testID={testID}>
      <Rows style={bleedMargins(SHEET_BLEED)}>
        {ordered.map((move) => (
          <ListRow
            key={move.key}
            primaryText={move.label}
            secondaryText={move.detail}
            icon={move.icon}
            onPress={() => {
              onClose();
              move.onPress();
            }}
            danger={move.danger === true}
            bleed={SHEET_BLEED}
            testID={`${testID}.${move.key}`}
          />
        ))}
      </Rows>
    </Sheet>
  );
}
