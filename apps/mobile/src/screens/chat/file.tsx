/**
 * A document (a PDF) in a conversation, drawn as a voice note and a video are: one round button,
 * the file's name and its size. Pressing the button fetches it, checks it and hands it to what the
 * phone opens a PDF with.
 */
import { fileSize } from '@bolusi/device/models/chat/words';
import { t } from '@bolusi/i18n';
import { useStaffChatFile, type StaffChatFiles } from '@bolusi/modules/screen-kit';
import type { ChatDocument } from '@bolusi/schemas';
import { Icon, Text, border, color, radius, size, space, touch, type } from '@bolusi/ui';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { CHAT_VOICE_WIDTH } from './voice.js';

function Words({
  file,
  trouble,
  testID,
}: {
  readonly file: ChatDocument;
  readonly trouble?: string | undefined;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <View style={styles.words}>
      <Text style={styles.name}>{file.name}</Text>
      {trouble === undefined ? (
        <Text style={styles.size}>
          {t('auth.chat.file.kind')} · {fileSize(file.sizeBytes)}
        </Text>
      ) : (
        <Text style={styles.trouble} testID={`${testID}-trouble`}>
          {trouble}
        </Text>
      )}
    </View>
  );
}

/** The document staged above the field: it only stands for the file. */
export function ChatStagedFile({
  file,
  testID,
}: {
  readonly file: ChatDocument;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <View style={[styles.row, styles.staged]} testID={testID}>
      <View style={styles.tile}>
        <Icon name="document" size={size.iconInline} color={color.primary} />
      </View>
      <Words file={file} testID={testID} />
    </View>
  );
}

export function ChatFileRow({
  file,
  open,
  onLongPress,
  testID,
}: {
  readonly file: ChatDocument;
  readonly open: StaffChatFiles['open'];
  readonly onLongPress?: (() => void) | undefined;
  readonly testID: string;
}): React.JSX.Element {
  const opener = useStaffChatFile(open, file);
  return (
    <View style={styles.row} testID={testID}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('auth.chat.file.open')}
        accessibilityState={{ busy: opener.stage === 'opening' }}
        onPress={opener.press}
        onLongPress={onLongPress}
        style={({ pressed }) => [styles.button, pressed ? styles.pressed : null]}
        testID={`${testID}-open`}
      >
        {opener.stage === 'opening' ? (
          <ActivityIndicator color={color.primary} />
        ) : (
          <Icon name="openFile" size={size.iconInline} color={color.primary} />
        )}
      </Pressable>
      <Words
        file={file}
        trouble={
          opener.stage === 'unavailable'
            ? t('auth.chat.file.unavailable')
            : opener.stage === 'failed'
              ? t('auth.chat.file.failed')
              : undefined
        }
        testID={testID}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { minWidth: CHAT_VOICE_WIDTH, flexDirection: 'row', alignItems: 'center', gap: space.md },
  button: {
    width: touch.min,
    height: touch.min,
    borderRadius: radius.full,
    backgroundColor: color.surface,
    borderWidth: border.hairline,
    borderColor: color.textMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // What only stands for the file has no ring: nothing happens when it is pressed.
  tile: {
    width: touch.min,
    height: touch.min,
    borderRadius: radius.md,
    backgroundColor: color.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Takes the room beside the remove button and no more, so a long name wraps inside it.
  staged: { flex: 1, minWidth: 0 },
  pressed: { opacity: 0.7 },
  words: { flex: 1 },
  name: { ...type.bodyBold, color: color.text },
  size: { ...type.body, color: color.text },
  trouble: { ...type.body, color: color.danger },
});
