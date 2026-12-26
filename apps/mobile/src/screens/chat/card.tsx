/**
 * A record sent as a card (a servisan, an item of Barang): what it is, its number or name, and
 * under it what the person here may read of it on this phone (nothing where they may not). Where
 * it opens, the whole card is pressed.
 */
import { cardKindName } from '@bolusi/device/models/chat/words';
import { t } from '@bolusi/i18n';
import { useStaffChatCard, type StaffChatCards } from '@bolusi/modules/screen-kit';
import type { ChatCard } from '@bolusi/schemas';
import { Icon, Text, border, color, radius, size, space, type, type IconName } from '@bolusi/ui';
import { Pressable, StyleSheet, View } from 'react-native';

/** Wide enough for a servisan's three facts on a small phone, inside its bubble. */
const CARD_WIDTH = 264;

/** A record is pictured as its place in the app is. */
export const CARD_ICON: Record<ChatCard['kind'], IconName> = {
  'repair.ticket': 'repair',
  'inventory.item': 'parts',
  'repair.customer': 'customer',
  'sales.sale': 'sell',
  'purchasing.bill': 'bill',
  'inventory.transfer': 'shipping',
};

export function ChatCardRow({
  card,
  cards,
  place = null,
  onLongPress,
  staged = false,
  testID,
}: {
  readonly card: ChatCard;
  /** How the card reads and opens here; absent, it only stands for the record. */
  readonly cards?: Pick<StaffChatCards, 'lookup' | 'opener'> | undefined;
  /** The store that keeps it, said where the person here can read nothing more of it. */
  readonly place?: string | null | undefined;
  readonly onLongPress?: (() => void) | undefined;
  /** Above the field, inside the staged card, which has the frame. */
  readonly staged?: boolean | undefined;
  readonly testID: string;
}): React.JSX.Element {
  const shown = useStaffChatCard(cards, card);
  const kind = cardKindName(card.kind);
  const inside = (
    <>
      <View style={staged ? styles.wordsStaged : styles.words}>
        <View style={styles.kindRow}>
          <Icon name={CARD_ICON[card.kind]} size={size.iconInline} color={color.primary} />
          <Text style={styles.kind}>{kind}</Text>
        </View>
        {shown.title === '' ? null : <Text style={styles.title}>{shown.title}</Text>}
        {shown.facts.map((fact) => (
          <Text key={fact} style={styles.fact}>
            {fact}
          </Text>
        ))}
        {shown.press !== undefined || place === null ? null : (
          <View style={styles.kindRow}>
            <Icon name="store" size={size.iconInline} color={color.textMuted} />
            <Text style={styles.place}>{place}</Text>
          </View>
        )}
      </View>
      {shown.press !== undefined ? (
        <Icon name="chevron" size={size.iconInline} color={color.primary} />
      ) : cards === undefined ? null : (
        // Nothing more of it is this person's to read here: it does not open, and says so.
        <View accessible accessibilityRole="image" accessibilityLabel={t('auth.chat.card.closed')}>
          <Icon name="lock" size={size.iconInline} color={color.textMuted} />
        </View>
      )}
    </>
  );
  const frame = [styles.card, staged ? styles.staged : null];
  return shown.press === undefined ? (
    <View style={frame} testID={testID}>
      {inside}
    </View>
  ) : (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${t('auth.chat.card.open')} ${kind} ${shown.title}`}
      onPress={shown.press}
      onLongPress={onLongPress}
      style={({ pressed }) => [...frame, pressed ? styles.pressed : null]}
      testID={testID}
    >
      {inside}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    // One width for every card, whatever is written under it, so cards line up in a conversation.
    width: CARD_WIDTH,
    maxWidth: '100%',
    marginBottom: space.xs,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingVertical: space.sm,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    borderWidth: border.hairline,
    borderColor: color.border,
    backgroundColor: color.surface,
  },
  staged: {
    flexShrink: 1,
    width: undefined,
    marginBottom: 0,
    paddingVertical: 0,
    paddingHorizontal: 0,
    borderWidth: 0,
  },
  pressed: { opacity: 0.7 },
  words: { flex: 1 },
  wordsStaged: { flexShrink: 1 },
  kindRow: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  kind: { ...type.caption, color: color.textMuted },
  title: { ...type.bodyBold, color: color.text },
  fact: { ...type.bodySm, color: color.text },
  place: { ...type.bodySm, color: color.textMuted, flexShrink: 1 },
});
