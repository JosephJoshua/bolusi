/**
 * Sheet — a bottom sheet that shows more of what is already on the screen (every photo of a
 * repair), never a form or a decision: those are full-screen flows (§3.10), and a choice that needs
 * confirming is ConfirmSheet. It has a visible close button and closes on a tap on the scrim, so
 * nobody is trapped in it; hardware back closes it too (back.tsx). While the keyboard is open it sits
 * above it, with the focused field in view.
 *
 * Mounted by its owner in the AppShell `overlay` slot, like ConfirmSheet.
 */
import type { ReactNode } from 'react';
import { Text } from '../text.js';
import { Animated, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { useSheetBack } from '../back.js';
import { useSheetEntrance } from '../motion.js';
import { RevealProvider, useKeyboardLift, useRevealingScroll } from '../shell/keyboard.js';
import { useOverlayToast } from '../shell/shell-tabs.js';
import { useBottomInset } from '../platform-insets.js';
import { useDismissKeyboard } from '../use-dismiss-keyboard.js';
import { color, overlayOpacity, radius, size, space, touch, type } from '../tokens.js';
import { Icon } from './Icon.js';
import { useViewport } from '../viewport.js';

export interface SheetProps {
  /** Already-localized. */
  readonly title: string;
  /** Already-localized line under the title ("Pemilik Toko · Toko Utama"). */
  readonly subtitle?: string | undefined;
  /** Shown before the title: the avatar of the person an account menu belongs to. */
  readonly leading?: ReactNode;
  /** Already-localized label of the close button. */
  readonly closeLabel: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
  /** The step the sheet leads to, kept in view under its content however long that grows. */
  readonly footer?: ReactNode;
  readonly testID?: string | undefined;
}

const styles = StyleSheet.create({
  root: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, justifyContent: 'flex-end' },
  fill: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
  scrim: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    backgroundColor: color.overlay,
    opacity: overlayOpacity,
  },
  sheet: {
    // On a tablet the sheet rises in the middle at the content's width, not across the whole screen.
    width: '100%',
    maxWidth: size.contentMax,
    alignSelf: 'center',
    maxHeight: '85%',
    backgroundColor: color.surface,
    borderTopLeftRadius: radius.md,
    borderTopRightRadius: radius.md,
  },
  handle: {
    alignSelf: 'center',
    width: space['2xl'],
    height: space.xs,
    borderRadius: radius.full,
    backgroundColor: color.border,
    marginTop: space.sm,
  },
  // The close button sits level with the title, not centred on a title and its subtitle.
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingLeft: space.lg,
    paddingRight: space.xs,
    minHeight: size.header,
  },
  leading: { marginRight: space.md },
  titles: { flex: 1, paddingVertical: space.sm },
  title: { ...type.heading, color: color.text },
  subtitle: { ...type.bodySm, color: color.textMuted },
  close: {
    width: touch.min,
    height: touch.min,
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: { paddingHorizontal: space.lg, paddingBottom: space.lg },
  toast: { paddingHorizontal: space.lg, paddingBottom: space.md },
  footer: {
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: color.border,
  },
});

export function Sheet({
  title,
  subtitle,
  leading,
  closeLabel,
  onClose,
  children,
  footer,
  testID = 'ui.sheet',
}: SheetProps): React.JSX.Element {
  const bottomInset = useBottomInset();
  const { textScale } = useViewport();
  // Like ConfirmSheet, it never opens under the keyboard.
  useDismissKeyboard();
  useSheetBack(onClose);
  // The keyboard covers the screen (shell/keyboard.tsx), and the shell's own lift does not move a
  // sheet, which covers the whole shell.
  const keyboard = useKeyboardLift();
  const reveal = useRevealingScroll();
  const entrance = useSheetEntrance();
  // The sheet covers the screen's dock, so a note about a step taken in it shows here.
  const toast = useOverlayToast();
  return (
    <View
      ref={keyboard.ref}
      testID={testID}
      style={[styles.root, keyboard.lift === 0 ? null : { paddingBottom: keyboard.lift }]}
    >
      <Animated.View pointerEvents="none" style={[styles.scrim, entrance.scrim]} />
      <Pressable
        testID={`${testID}.scrim`}
        accessibilityRole="button"
        accessibilityLabel={closeLabel}
        onPress={onClose}
        style={styles.fill}
      />
      <Animated.View
        testID={`${testID}.sheet`}
        style={[
          styles.sheet,
          { paddingBottom: keyboard.lift === 0 ? bottomInset : 0 },
          entrance.sheet,
        ]}
      >
        <View style={styles.handle} />
        <View style={styles.header}>
          {leading === undefined ? null : <View style={styles.leading}>{leading}</View>}
          <View style={styles.titles}>
            <Text style={styles.title} testID={`${testID}.title`}>
              {title}
            </Text>
            {subtitle === undefined ? null : (
              <Text style={styles.subtitle} testID={`${testID}.subtitle`}>
                {subtitle}
              </Text>
            )}
          </View>
          <Pressable
            testID={`${testID}.close`}
            accessibilityRole="button"
            accessibilityLabel={closeLabel}
            onPress={onClose}
            // Centred on the title's first line, which grows with the system font.
            style={[
              styles.close,
              { marginTop: space.sm + (type.heading.lineHeight * textScale) / 2 - touch.min / 2 },
            ]}
          >
            <Icon name="close" size={size.iconInline} color={color.textMuted} />
          </Pressable>
        </View>
        <ScrollView
          ref={reveal.scrollRef}
          keyboardShouldPersistTaps="handled"
          onLayout={reveal.onLayout}
          onScroll={reveal.onScroll}
          scrollEventThrottle={16}
        >
          <View ref={reveal.contentRef} collapsable={false} style={styles.content}>
            <RevealProvider port={reveal.port}>{children}</RevealProvider>
          </View>
        </ScrollView>
        {toast === null ? null : (
          <View style={styles.toast} testID={`${testID}.toast`}>
            {toast}
          </View>
        )}
        {footer === undefined ? null : (
          <View style={styles.footer} testID={`${testID}.footer`}>
            {footer}
          </View>
        )}
      </Animated.View>
    </View>
  );
}
