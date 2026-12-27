/**
 * Several messages ticked at once (product-scope.md, "Internal chat"): the tick beside each, and
 * the bar in the field's place with what can be done to them together.
 */
import type { ChatSelectionOffer, ChatSelectionStep } from '@bolusi/device/models/chat/selection';
import { t } from '@bolusi/i18n';
import { CHAT_SELECT_MAX } from '@bolusi/schemas';
import {
  Icon,
  Text,
  border,
  color,
  radius,
  size,
  space,
  touch,
  type,
  type IconName,
} from '@bolusi/ui';
import { Pressable, StyleSheet, View } from 'react-native';

/** How a message stands while several are being ticked; null when none are. */
export type ChatTicking = 'ticked' | 'open' | 'cannot';

const STEP: Record<
  ChatSelectionStep,
  { readonly icon: IconName; readonly label: () => string; readonly spoken?: () => string }
> = {
  forward: { icon: 'forward', label: () => t('auth.chat.action.forward') },
  copy: { icon: 'copy', label: () => t('auth.chat.action.copy') },
  star: {
    icon: 'star',
    label: () => t('auth.chat.select.star'),
    spoken: () => t('auth.chat.action.star'),
  },
  unstar: {
    icon: 'unstar',
    label: () => t('auth.chat.select.star'),
    spoken: () => t('auth.chat.action.unstar'),
  },
  delete: { icon: 'discard', label: () => t('auth.chat.select.delete') },
};

export function SelectBar({
  offers,
  full,
  onStep,
}: {
  readonly offers: readonly ChatSelectionOffer[];
  /** One more was pressed than go together. */
  readonly full: boolean;
  readonly onStep: (offer: ChatSelectionOffer) => void;
}): React.JSX.Element {
  return (
    <View testID="chat-select-bar" accessibilityRole="toolbar">
      {full ? (
        <Text style={styles.full} accessibilityLiveRegion="polite" testID="chat-select-full">
          {t('auth.chat.select.full', { count: CHAT_SELECT_MAX })}
        </Text>
      ) : null}
      <View style={styles.bar}>
        {offers.map((offer) => {
          const { icon, label, spoken = label } = STEP[offer.step];
          const danger = offer.step === 'delete';
          return (
            <Pressable
              key={offer.step}
              accessibilityRole="button"
              accessibilityLabel={spoken()}
              onPress={() => onStep(offer)}
              style={({ pressed }) => [styles.step, pressed ? styles.pressed : null]}
              testID={`chat-select-${offer.step}`}
            >
              <Icon name={icon} size={size.iconInline} color={danger ? color.danger : color.text} />
              <Text style={[styles.label, danger ? styles.danger : null]}>{label()}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** The box beside a message, its room kept beside one that cannot be ticked. */
export function TickBox({ ticking }: { readonly ticking: ChatTicking }): React.JSX.Element {
  return (
    <View style={styles.boxRoom}>
      {ticking === 'cannot' ? null : (
        <View style={[styles.box, ticking === 'ticked' ? styles.boxTicked : null]}>
          {ticking === 'ticked' ? (
            <Icon name="check" size={size.iconChip} color={color.onPrimary} />
          ) : null}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  // Equal cells, out into the dock's side room so each word keeps one line at 1.3x.
  bar: { flexDirection: 'row', marginHorizontal: -space.sm },
  step: {
    flex: 1,
    alignItems: 'center',
    gap: space.xs / 2,
    minHeight: touch.primary,
    paddingVertical: space.xs,
    borderRadius: radius.sm,
  },
  pressed: { backgroundColor: color.surfaceAlt },
  label: { ...type.caption, color: color.text, textAlign: 'center' },
  danger: { color: color.danger },
  full: { ...type.bodySm, color: color.text, textAlign: 'center', paddingBottom: space.xs },
  boxRoom: { width: size.iconInline + space.md, alignSelf: 'center' },
  box: {
    width: size.iconInline,
    height: size.iconInline,
    borderRadius: radius.xs,
    borderWidth: border.hairline * 2,
    borderColor: color.textMuted,
    backgroundColor: color.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  boxTicked: { borderColor: color.primary, backgroundColor: color.primary },
});
