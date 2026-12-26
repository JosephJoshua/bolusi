/**
 * What the phone can do with a sent photo, video or document beside showing it: "Simpan" and
 * "Bagikan" in equal cells, and what the last press came to. The file itself is pressed to open it.
 */
import { t } from '@bolusi/i18n';
import { HAND_LABEL, type StaffChatHand, type StaffChatHandStep } from '@bolusi/modules/screen-kit';
import {
  Icon,
  Text,
  color,
  size,
  space,
  touch,
  type,
  useBottomInset,
  type IconName,
  border,
  radius,
} from '@bolusi/ui';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { useSettingsVisit } from '../../media/settings-visit.js';

const HAND_ICON: Record<StaffChatHandStep, IconName> = {
  open: 'openFile',
  save: 'download',
  share: 'share',
};

export function ChatHandRow({
  hand,
  onDark = false,
  onLongPress,
  testID,
}: {
  readonly hand: StaffChatHand;
  /** Under a photo shown whole. */
  readonly onDark?: boolean;
  readonly onLongPress?: (() => void) | undefined;
  readonly testID: string;
}): React.JSX.Element | null {
  const bottomInset = useBottomInset();
  const openSettings = useSettingsVisit(() => hand.press('save'));
  const steps = hand.steps.filter((step) => step !== 'open');
  if (hand.steps.length === 0) return null;
  const ink = onDark ? color.onPrimary : color.primary;
  const note =
    hand.note === null ? null : (
      <Text
        style={[styles.note, onDark ? styles.noteDark : hand.note.failed ? styles.failed : null]}
        accessibilityLiveRegion="polite"
        testID={`${testID}-state`}
      >
        {hand.note.text}
      </Text>
    );
  const settings =
    hand.note?.denied !== true ? null : (
      <Pressable
        accessibilityRole="button"
        onPress={() => openSettings()}
        style={({ pressed }) => [
          styles.button,
          styles.settings,
          onDark ? styles.settingsDark : null,
          pressed ? styles.pressed : null,
        ]}
        testID={`${testID}-settings`}
      >
        <Text style={[styles.word, { color: ink }]}>{t('auth.setup.openSettings')}</Text>
      </Pressable>
    );
  return (
    <View style={onDark ? { paddingBottom: bottomInset + space.sm } : null}>
      {onDark ? note : null}
      {onDark ? settings : null}
      <View style={[styles.row, onDark ? styles.rowDark : null]}>
        {steps.map((step) => (
          <Pressable
            key={step}
            accessibilityRole="button"
            accessibilityState={{ busy: hand.busy === step }}
            onPress={() => hand.press(step)}
            onLongPress={onLongPress}
            style={({ pressed }) => [styles.button, pressed ? styles.pressed : null]}
            testID={`${testID}-${step}`}
          >
            {/* The word keeps its place while the file is on its way, so the row does not jump. */}
            <View style={[styles.words, hand.busy === step ? styles.behind : null]}>
              <Icon name={HAND_ICON[step]} size={size.iconInline} color={ink} />
              <Text style={[styles.word, { color: ink }]}>{t(HAND_LABEL[step])}</Text>
            </View>
            {hand.busy === step ? (
              <View style={styles.spinner}>
                <ActivityIndicator color={ink} />
              </View>
            ) : null}
          </Pressable>
        ))}
      </View>
      {onDark ? null : note}
      {onDark ? null : settings}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: space.sm, paddingVertical: space.sm },
  rowDark: { paddingHorizontal: space.lg },
  // Two buttons of one width, plainly apart: the words alone read as one phrase.
  button: {
    flex: 1,
    minHeight: touch.min,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    borderWidth: border.hairline,
    borderColor: color.border,
  },
  settings: { flex: 0, marginBottom: space.sm },
  settingsDark: { marginHorizontal: space.lg, marginTop: space.sm, marginBottom: 0 },
  words: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  pressed: { opacity: 0.7 },
  word: { ...type.bodySm, fontWeight: '600' },
  behind: { opacity: 0.2 },
  spinner: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  note: { ...type.bodySm, color: color.text, paddingBottom: space.sm },
  failed: { color: color.danger },
  noteDark: {
    color: color.onPrimary,
    textAlign: 'center',
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    // The buttons under it bring as much room of their own.
    paddingBottom: 0,
  },
});
