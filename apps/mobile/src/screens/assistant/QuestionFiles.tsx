/**
 * The PDF, Excel and CSV files of a question to Tanya AI on the phone: waiting over the field and in
 * the question; and what goes with a question as a whole, where it comes from and why some cannot.
 */
import {
  ASSISTANT_QUESTION_MAX,
  assistantFailure,
  fileDetail,
} from '@bolusi/device/models/assistant/model';
import { t } from '@bolusi/i18n';
import type {
  ChatFiles,
  ChatPhotos,
  ChatPhotoSource,
  QuestionFile,
} from '@bolusi/modules/screen-kit';
import { Warned } from '@bolusi/modules/screen-kit/screens/draft-card';
import { ASK_ATTACHED_MAX } from '@bolusi/schemas';
import {
  Icon,
  type IconName,
  ListRow,
  Sheet,
  Text,
  border,
  color,
  radius,
  size,
  space,
  touch,
  type,
} from '@bolusi/ui';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

function FileWords({ file }: { readonly file: QuestionFile }): React.JSX.Element {
  return (
    <>
      <View style={styles.tile}>
        <Icon
          name={file.kind === 'pdf' ? 'document' : 'sheetFile'}
          size={size.iconInline}
          color={color.primary}
        />
      </View>
      <View style={styles.words}>
        <Text style={styles.name}>{file.name}</Text>
        <Text style={styles.detail}>{fileDetail(file)}</Text>
      </View>
    </>
  );
}

/** The files going with the next question, each with a way to leave it out. */
export function StagedFiles({ files }: { readonly files: ChatFiles }): React.JSX.Element {
  return (
    <>
      {files.staged.map((file, index) => (
        <View
          key={file.key}
          style={styles.staged}
          testID={`assistant-staged-file-${String(index)}`}
        >
          <FileWords file={file} />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${t('auth.assistant.file.remove')}: ${file.name}`}
            onPress={() => files.remove(file.key)}
            style={({ pressed }) => [styles.remove, pressed ? styles.pressed : null]}
            testID={`assistant-staged-file-remove-${String(index)}`}
          >
            <Icon name="close" size={size.iconInline} color={color.text} />
          </Pressable>
        </View>
      ))}
      {files.reading ? (
        <View style={styles.staged} testID="assistant-staged-file-reading">
          <View style={styles.tile}>
            <ActivityIndicator size="small" color={color.primary} />
          </View>
          <Text style={styles.detail}>{t('auth.assistant.file.reading')}</Text>
        </View>
      ) : null}
    </>
  );
}

/** Why the last photo or file is not there, and that no more fit. */
export function StagedNotes({
  photos,
  files,
  full,
  long,
}: {
  readonly photos: ChatPhotos;
  readonly files: ChatFiles;
  readonly full: boolean;
  readonly long: boolean;
}): React.JSX.Element | null {
  const trouble = photos.failed
    ? t('auth.chat.photo.failed')
    : files.trouble === null
      ? null
      : assistantFailure(`file.${files.trouble}`);
  if (trouble !== null) {
    return (
      <Text
        style={styles.trouble}
        accessibilityLiveRegion="polite"
        testID="assistant-staged-failed"
      >
        {trouble}
      </Text>
    );
  }
  if (long) {
    return (
      <View accessibilityLiveRegion="polite" testID="assistant-question-long">
        <Warned said={t('auth.assistant.questionLong', { count: ASSISTANT_QUESTION_MAX })} />
      </View>
    );
  }
  return full ? (
    <Text style={styles.most}>{t('auth.assistant.photo.most', { count: ASK_ATTACHED_MAX })}</Text>
  ) : null;
}

/** A question's files over its words: they stand for what was sent. */
export function AskedFiles({
  files,
}: {
  readonly files: readonly QuestionFile[];
}): React.JSX.Element | null {
  if (files.length === 0) return null;
  return (
    <View style={styles.asked} testID="assistant-asked-files">
      {files.map((file) => (
        <View key={file.key} style={styles.askedFile}>
          <FileWords file={file} />
        </View>
      ))}
    </View>
  );
}

type Source = ChatPhotoSource | 'document';

const SOURCE: Record<Source, { icon: IconName; label: () => string }> = {
  camera: { icon: 'camera', label: () => t('auth.chat.photo.camera') },
  file: { icon: 'photos', label: () => t('auth.chat.photo.gallery') },
  document: { icon: 'document', label: () => t('auth.assistant.file.pick') },
};

/** What can be added to the question now, in the order it is offered. */
export function attachSources(photos: ChatPhotos, files: ChatFiles): readonly Source[] {
  return [...photos.sources, ...(files.add === undefined ? [] : (['document'] as const))];
}

export function attachFrom(source: Source, photos: ChatPhotos, files: ChatFiles): void {
  if (source === 'document') files.add?.();
  else photos.add(source);
}

/** Where the photo or file comes from, asked where there is a choice. */
export function AttachSheet({
  sources,
  onPick,
  onClose,
}: {
  readonly sources: readonly Source[];
  readonly onPick: (source: Source) => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  return (
    <Sheet
      title={t(sources.includes('document') ? 'auth.assistant.file.add' : 'auth.chat.photo.add')}
      closeLabel={t('core.action.close')}
      onClose={onClose}
      testID="assistant-photo-sources"
    >
      <View style={styles.sources}>
        {sources.map((source) => (
          <ListRow
            key={source}
            primaryText={SOURCE[source].label()}
            leading={<Icon name={SOURCE[source].icon} size={size.iconInline} color={color.text} />}
            onPress={() => onPick(source)}
            testID={`assistant-photo-source-${source}`}
          />
        ))}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  staged: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingLeft: space.sm,
    borderRadius: radius.md,
    borderWidth: border.hairline,
    borderColor: color.border,
  },
  tile: {
    width: size.control,
    height: size.control,
    borderRadius: radius.sm,
    backgroundColor: color.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  words: { flexShrink: 1, flexGrow: 1, minWidth: 0, paddingVertical: space.xs },
  name: { ...type.bodySm, fontWeight: '700', color: color.text },
  detail: { ...type.bodySm, color: color.textMuted },
  remove: {
    width: touch.min,
    height: touch.min,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.full,
  },
  pressed: { opacity: 0.6 },
  most: { ...type.bodySm, color: color.textMuted },
  trouble: { ...type.bodySm, color: color.danger },
  asked: { alignSelf: 'flex-end', maxWidth: '85%', gap: space.xs },
  askedFile: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.sm,
    paddingRight: space.md,
    borderRadius: radius.md,
    borderWidth: border.hairline,
    borderColor: color.border,
    backgroundColor: color.surface,
  },
  sources: { marginHorizontal: -space.md },
});
