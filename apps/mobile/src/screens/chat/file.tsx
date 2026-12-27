/**
 * A document in a conversation: a card with an icon and a name for its kind, the file's name and its
 * size, pressed to open it, and under it "Simpan" and "Bagikan". Each press fetches the file and
 * checks it first.
 */
import { fileSize } from '@bolusi/device/models/chat/words';
import { t } from '@bolusi/i18n';
import {
  documentKindName,
  useStaffChatHand,
  type StaffChatHandoff,
} from '@bolusi/modules/screen-kit';
import { documentKind, type ChatDocument } from '@bolusi/schemas';
import { Icon, Text, border, color, radius, size, space, type, type IconName } from '@bolusi/ui';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { ChatHandRow } from './hand.js';
import { CHAT_VOICE_WIDTH } from './voice.js';

/** A document is pictured by its kind. */
export const DOCUMENT_ICON: Record<ReturnType<typeof documentKind>, IconName> = {
  pdf: 'document',
  sheet: 'sheetFile',
  words: 'wordFile',
  slides: 'slideFile',
  text: 'document',
};

/** What stands for the file: staged above the field, and in its bubble's card. */
export function ChatStagedFile({
  file,
  busy = false,
  testID,
}: {
  readonly file: ChatDocument;
  /** It is on its way to be opened. */
  readonly busy?: boolean;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <View style={styles.row} testID={testID}>
      <View style={styles.tile}>
        {busy ? (
          <ActivityIndicator color={color.primary} />
        ) : (
          <Icon
            name={DOCUMENT_ICON[documentKind(file.mime)]}
            size={size.iconInline}
            color={color.primary}
          />
        )}
      </View>
      <View style={styles.words}>
        <Text style={styles.name}>{file.name}</Text>
        <Text style={styles.size}>
          {documentKindName(file.mime)} · {fileSize(file.sizeBytes)}
        </Text>
      </View>
    </View>
  );
}

export function ChatFileRow({
  file,
  handoff,
  onLongPress,
  testID,
}: {
  readonly file: ChatDocument;
  readonly handoff: StaffChatHandoff;
  readonly onLongPress?: (() => void) | undefined;
  readonly testID: string;
}): React.JSX.Element {
  const hand = useStaffChatHand(handoff, file);
  return (
    <View style={styles.sent} testID={testID}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${t('auth.chat.media.open')} ${file.name}`}
        accessibilityState={{ busy: hand.busy === 'open' }}
        onPress={() => hand.press('open')}
        onLongPress={onLongPress}
        style={({ pressed }) => [styles.card, pressed ? styles.pressed : null]}
        testID={`${testID}-open`}
      >
        <ChatStagedFile file={file} busy={hand.busy === 'open'} testID={`${testID}-about`} />
        <Icon name="chevron" size={size.iconInline} color={color.primary} />
      </Pressable>
      <ChatHandRow hand={hand} onLongPress={onLongPress} testID={testID} />
    </View>
  );
}

const styles = StyleSheet.create({
  // Room for a name such as "Desember.xlsx" on one line at the largest letters.
  sent: { width: CHAT_VOICE_WIDTH + space.lg, maxWidth: '100%' },
  // As a record's card is drawn: what opens when it is pressed looks the same.
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    padding: space.sm,
    borderRadius: radius.md,
    borderWidth: border.hairline,
    borderColor: color.border,
    backgroundColor: color.surface,
  },
  pressed: { opacity: 0.7 },
  // Only the room there is, so a long name wraps inside it.
  row: { flexShrink: 1, flexGrow: 1, flexDirection: 'row', alignItems: 'center', gap: space.sm },
  tile: {
    width: size.avatarRow,
    height: size.avatarRow,
    borderRadius: radius.md,
    backgroundColor: color.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  words: { flexShrink: 1 },
  name: { ...type.bodySm, fontWeight: '600', color: color.text },
  size: { ...type.bodySm, color: color.text },
});
