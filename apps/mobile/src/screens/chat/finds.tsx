/** A message found by a search, as one row of a list; and the kinds a search can ask for. */
import type { ChatFace } from '@bolusi/device/models/chat/rules';
import type { ChatFind } from '@bolusi/device/models/chat/search';
import { t } from '@bolusi/i18n';
import type { ChatSearchKind } from '@bolusi/schemas';
import { Icon, Text, ValueText, color, size, space, touch, type, type IconName } from '@bolusi/ui';
import { memo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { CARD_ICON } from './card.js';
import { ChatFaceView } from './parts.js';

/** What a message can carry, as a search names and pictures it. */
export const FIND_KIND: Record<
  ChatSearchKind,
  { readonly icon: IconName; readonly label: () => string }
> = {
  image: { icon: 'camera', label: () => t('auth.chat.find.image') },
  video: { icon: 'video', label: () => t('auth.chat.find.video') },
  audio: { icon: 'speak', label: () => t('auth.chat.find.audio') },
  file: { icon: 'document', label: () => t('auth.chat.find.file') },
  card: { icon: 'list', label: () => t('auth.chat.find.card') },
};

/** A found message: where it is, who wrote it, what it says, and when. */
export const FindRow = memo(function FindRow({
  find,
  face,
  scoped = false,
  note = null,
  onOpen,
}: {
  readonly find: ChatFind;
  readonly face: ChatFace;
  /** Within one conversation: the row is headed by who wrote it, since where is known. */
  readonly scoped?: boolean;
  /** What became of it since it was written ("Dihapus hari ini 12.39"). */
  readonly note?: { readonly text: string; readonly deleted: boolean } | null | undefined;
  readonly onOpen: (conversationId: string, find: string) => void;
}): React.JSX.Element {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={(scoped
        ? [find.author ?? find.title, find.said, find.time]
        : [find.title, find.author, find.said, find.time, note?.text ?? null]
      )
        .filter((part) => part !== null)
        .join(', ')}
      onPress={() => onOpen(find.conversationId, find.messageId)}
      style={({ pressed }) => [styles.row, pressed ? styles.pressed : null]}
      testID={`chat-find-${find.messageId}`}
    >
      {scoped ? null : <ChatFaceView face={face} />}
      <View style={styles.words}>
        <View style={styles.line}>
          <ValueText lines={2} style={styles.title}>
            {scoped ? (find.author ?? find.title) : find.title}
          </ValueText>
          <Text style={styles.time}>{find.time}</Text>
        </View>
        <View style={styles.found}>
          {find.carries === null ? null : (
            <View style={styles.foundIcon}>
              <Icon
                name={find.record === null ? FIND_KIND[find.carries].icon : CARD_ICON[find.record]}
                size={size.iconChip}
                color={color.textMuted}
              />
            </View>
          )}
          {/* A deleted message, or words edited away, is read here: most show whole. */}
          <ValueText lines={note === null ? 2 : 5} style={styles.previewText}>
            {scoped || find.author === null ? null : `${find.author}: `}
            {find.parts.map((part, index) =>
              part.hit ? (
                <Text key={index} style={styles.hit}>
                  {part.text}
                </Text>
              ) : (
                part.text
              ),
            )}
          </ValueText>
        </View>
        {note === null ? null : (
          <View style={styles.note} testID="chat-find-note-about">
            <Icon
              name={note.deleted ? 'discard' : 'edit'}
              size={size.iconChip}
              color={note.deleted ? color.danger : color.textMuted}
            />
            <Text style={[styles.time, note.deleted ? styles.noteDeleted : null]}>{note.text}</Text>
          </View>
        )}
      </View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: touch.row,
    // Through the screen's gutter, so a pressed row is lit edge to edge.
    marginHorizontal: -space.lg,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
  },
  pressed: { backgroundColor: color.surfaceAlt },
  words: { flex: 1, gap: space.xs / 2 },
  line: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  title: { flex: 1, ...type.body, color: color.text },
  time: { ...type.caption, color: color.textMuted },
  // The line may take two rows: what it carries is pictured beside the first.
  found: { flex: 1, flexDirection: 'row', alignItems: 'flex-start', gap: space.xs },
  foundIcon: { height: type.bodySm.lineHeight, justifyContent: 'center' },
  previewText: { flex: 1, ...type.bodySm, color: color.textMuted },
  hit: { fontWeight: '700', color: color.text },
  note: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  noteDeleted: { color: color.danger, fontWeight: '600' },
});
