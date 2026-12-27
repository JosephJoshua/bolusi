/**
 * ConfirmSheet (design-system §3.10) — the SINGLE sanctioned exception to the modal ban.
 *
 * Dialogs are effectively banned in v0: they trap tech-inadept users (unclear dismissal), break
 * Android back expectations, and float small targets. Anything bigger than one-tap confirmation is
 * a full-screen flow. So: no forms inside, no nesting, no stacking (§3.10).
 *
 * CANCEL SITS BELOW CONFIRM. That inversion of the usual order is deliberate and specified: the
 * bottom of the sheet is the thumb's resting position (§0 one-handed use), so the SAFE action gets
 * the position a misfire is most likely to hit. Do not "fix" this to match platform convention.
 *
 * IT CLOSES THE KEYBOARD AS IT OPENS. A sheet asked for while a field is focused (back pressed on
 * a half-filled intake) otherwise sat under the keyboard: the confirm was hidden, and the person
 * could not see what they were about to tap (first Android QA run). Every sheet does this, so no
 * caller has to remember to.
 *
 * Rendered as a plain absolute overlay rather than RN `Modal`: the owner mounts it, so there is no
 * second, invisible view hierarchy to reason about. Android hardware back is Cancel (back.tsx).
 */
import type { ReactNode } from 'react';

import { Text } from '../text.js';
import { Animated, ScrollView, StyleSheet, View } from 'react-native';

import { useSheetBack } from '../back.js';
import { useSheetEntrance } from '../motion.js';
import { useBottomInset } from '../platform-insets.js';
import { useDismissKeyboard } from '../use-dismiss-keyboard.js';
import { color, overlayOpacity, radius, size, space, type } from '../tokens.js';
import { Button } from './Button.js';

export interface ConfirmSheetProps {
  /** Already-localized. */
  /** Drawn over the title, for an ask that is easier seen than read. */
  readonly picture?: ReactNode;
  readonly title: string;
  /**
   * Already-localized consequence text, short (§3.10). Never cut off: at a large font it
   * wraps. Several are drawn as a paragraph each.
   */
  readonly message?: string | readonly string[] | undefined;
  /** Already-localized label for the confirming action, destructive unless `tone` says not. */
  readonly confirmLabel: string;
  /** `primary` for a confirmation that loses nothing ("yes, it printed", allowing notifications). */
  readonly tone?: 'destructive' | 'primary' | undefined;
  readonly onConfirm: () => void;
  /** Already-localized label for the safe action. */
  readonly cancelLabel: string;
  readonly onCancel: () => void;
  /** Android back, where the safe answer does something too; otherwise it is `onCancel`. */
  readonly onBack?: (() => void) | undefined;
  readonly testID?: string | undefined;
}

const styles = StyleSheet.create({
  root: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, justifyContent: 'flex-end' },
  // The one place a scrim is allowed (§1.3 — no elevation/shadow tokens exist otherwise).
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
    maxHeight: '90%',
    backgroundColor: color.surface,
    borderTopLeftRadius: radius.md,
    borderTopRightRadius: radius.md,
    padding: space.lg,
    /**
     * Clears the Android nav bar (task 205). This sheet is an absolute overlay docked to the bottom
     * of the SCREEN, mounted outside the app shell, so it inherits none of the shell's bottom
     * padding — and Cancel is deliberately its LAST child, in the thumb zone, which put the safe
     * action squarely in the nav-bar band. The nav-bar window eats the touch, so Cancel rendered
     * but could not be pressed.
     */
  },
  // A long consequence on a small phone scrolls; the question and both buttons always stay.
  consequence: { flexGrow: 0, flexShrink: 1 },
  title: { ...type.heading, color: color.text },
  message: { ...type.bodySm, color: color.textMuted, marginTop: space.sm },
  confirm: { marginTop: space.xl },
  cancel: { marginTop: space.md },
});

export function ConfirmSheet({
  picture,
  title,
  message,
  confirmLabel,
  onConfirm,
  cancelLabel,
  onCancel,
  onBack = onCancel,
  tone = 'destructive',
  testID = 'ui.confirmSheet',
}: ConfirmSheetProps): React.JSX.Element {
  const bottomInset = useBottomInset();
  useDismissKeyboard();
  useSheetBack(onBack);
  const entrance = useSheetEntrance();
  return (
    <View testID={testID} style={styles.root}>
      <Animated.View testID={`${testID}.scrim`} style={[styles.scrim, entrance.scrim]} />
      <Animated.View
        testID={`${testID}.sheet`}
        style={[styles.sheet, { paddingBottom: space.lg + bottomInset }, entrance.sheet]}
      >
        {picture}
        <Text testID={`${testID}.title`} style={styles.title}>
          {title}
        </Text>
        {message === undefined ? null : (
          <ScrollView testID={`${testID}.message`} style={styles.consequence}>
            {(typeof message === 'string' ? [message] : message).map((line) => (
              <Text key={line} style={styles.message}>
                {line}
              </Text>
            ))}
          </ScrollView>
        )}
        <View style={styles.confirm}>
          <Button
            testID={`${testID}.confirm`}
            label={confirmLabel}
            onPress={onConfirm}
            variant={tone}
          />
        </View>
        {/* Cancel last — see the header note on thumb-misfire safety (§3.10). */}
        <View style={styles.cancel}>
          <Button
            testID={`${testID}.cancel`}
            label={cancelLabel}
            onPress={onCancel}
            variant="secondary"
          />
        </View>
      </Animated.View>
    </View>
  );
}
