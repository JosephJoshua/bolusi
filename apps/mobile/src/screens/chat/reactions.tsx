/** Answering a message with a picture: the usual six, and the rest behind "+". */
import { t } from '@bolusi/i18n';
import { CHAT_REACTIONS, CHAT_REACTIONS_MORE, type ChatReactionEmoji } from '@bolusi/schemas';
import { Icon, Text, TextButton, color, radius, size, space, touch, type } from '@bolusi/ui';
import { Pressable, StyleSheet, View } from 'react-native';

export function ReactionPick({
  own,
  all,
  onAll,
  onReact,
}: {
  /** What the person answered with already. */
  readonly own: ChatReactionEmoji | null;
  /** The rest is open. */
  readonly all: boolean;
  readonly onAll: (all: boolean) => void;
  /** Null takes the person's own back. */
  readonly onReact: (emoji: ChatReactionEmoji | null) => void;
}): React.JSX.Element {
  const one = (emoji: ChatReactionEmoji, testID: string) => (
    <Pressable
      key={emoji}
      accessibilityRole="button"
      accessibilityState={{ selected: own === emoji }}
      accessibilityLabel={t(
        own === emoji ? 'auth.chat.reaction.takeBack' : 'auth.chat.reaction.give',
        { emoji },
      )}
      onPress={() => onReact(own === emoji ? null : emoji)}
      style={({ pressed }) => [styles.one, pressed ? styles.pressed : null]}
      testID={testID}
    >
      <View style={[styles.disc, own === emoji ? styles.own : null]}>
        <Text style={styles.emoji}>{emoji}</Text>
      </View>
    </Pressable>
  );
  if (all) {
    return (
      <View testID="chat-react-all">
        <View style={styles.grid} accessibilityLabel={t('auth.chat.reaction.pick')}>
          {CHAT_REACTIONS_MORE.map((emoji, at) => (
            <View key={emoji} style={styles.cell}>
              {one(emoji, `chat-react-more-${String(at)}`)}
            </View>
          ))}
        </View>
        <TextButton
          label={t('auth.chat.reaction.less')}
          icon="back"
          edge="start"
          onPress={() => onAll(false)}
          testID="chat-react-less"
        />
      </View>
    );
  }
  return (
    <View style={styles.row} accessibilityLabel={t('auth.chat.reaction.pick')} testID="chat-react">
      {CHAT_REACTIONS.map((emoji, at) => one(emoji, `chat-react-${String(at)}`))}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('auth.chat.reaction.more')}
        onPress={() => onAll(true)}
        style={({ pressed }) => [styles.one, pressed ? styles.pressed : null]}
        testID="chat-react-open"
      >
        <View style={styles.disc}>
          <Icon name="add" size={size.iconInline + space.xs} color={color.text} />
        </View>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  // Seven across a 360 dp phone: the discs start and end at the sheet's own margin, and only the
  // room around them for a finger goes into it.
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginHorizontal: -space.xs,
    paddingBottom: space.sm,
  },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: space.sm, paddingBottom: space.sm },
  cell: { width: '16.66%', alignItems: 'center' },
  one: {
    width: touch.min,
    height: touch.min,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disc: {
    width: touch.min - space.sm,
    height: touch.min - space.sm,
    borderRadius: radius.full,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.surfaceAlt,
    borderWidth: 2,
    borderColor: color.surfaceAlt,
  },
  own: { borderColor: color.primary, backgroundColor: color.infoBg },
  pressed: { opacity: 0.7 },
  emoji: { ...type.title },
});
