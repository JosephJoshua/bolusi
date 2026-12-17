/**
 * One conversation (product-scope.md, "Internal chat"): its lines oldest to newest with the
 * newest at the bottom, the field to write in, and what a pressed message offers. A message
 * written with no connection shows at once with a clock and goes out by itself later.
 */
import type { ChatController } from '@bolusi/device/bootstrap/chat';
import {
  faceOf,
  lineActions,
  namesOf,
  type ChatLineAction,
} from '@bolusi/device/models/chat/rules';
import type { ChatState } from '@bolusi/device/models/chat/state';
import { conversationsOf } from '@bolusi/device/models/chat/view';
import {
  actionLabel,
  conversationEntries,
  retryLabel,
  conversationSubtitle,
  conversationTitle,
  voiceLength,
  type ChatEntry,
} from '@bolusi/device/models/chat/words';
import { formatDayTime, t } from '@bolusi/i18n';
import {
  useStaffChatRoom,
  type StaffChatPhotoSource,
  type StaffChatCards,
  type StaffChatFiles,
  type StaffChatPhotos,
  type StaffChatVideos,
  type StaffChatTarget,
  type ThumbnailLoader,
  useVoiceLevel,
} from '@bolusi/modules/screen-kit';
import { EverywhereSearch } from '@bolusi/modules/repair/screens';
import { CHAT_BODY_MAX, type ChatCardKind, type ChatPhoto as ChatPhotoItem } from '@bolusi/schemas';
import {
  ActionChip,
  AppShell,
  Banner,
  ChatComposer,
  ConfirmSheet,
  Icon,
  ListRow,
  PhotoViewer,
  Sheet,
  Text,
  ValueText,
  TextButton,
  VoicePanel,
  color,
  identityColor,
  radius,
  size,
  space,
  type,
  type IconName,
} from '@bolusi/ui';
import { memo, useCallback, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { ChatFaceView, TickIcon } from './parts.js';
import { ChatPhoto, ChatPhotoGrid } from './photos.js';
import { ChatCardRow } from './card.js';
import { ChatFileRow, ChatStagedFile } from './file.js';
import { ChatVideoRow } from './video.js';
import { ChatVoice, type ChatVoices } from './voice.js';

type MessageEntry = Extract<ChatEntry, { kind: 'message' }>;

export interface ChatRoomProps {
  readonly controller: ChatController;
  readonly state: ChatState;
  readonly conversationId: string;
  readonly now: number;
  readonly offline: boolean;
  readonly onBack: () => void;
  /** Opens who is in it; absent one to one. */
  readonly onInfo: () => void;
  /** Puts text on the device's clipboard; absent where the device cannot. */
  readonly copyText?: ((text: string) => void) | undefined;
  /** The camera, the gallery and the photos themselves; absent where the device has none. */
  readonly photos?: StaffChatPhotos | undefined;
  /** The microphone, the player and the voice notes themselves; absent where the device has none. */
  readonly voices?: ChatVoices | undefined;
  /** The video recorder and player; absent where the device has none. */
  readonly videos?: StaffChatVideos | undefined;
  /** The file chooser for a PDF and what opens one; absent where the device has none. */
  readonly files?: StaffChatFiles | undefined;
  /** Records sent as cards: where one is found, how it reads here and what opens it. */
  readonly cards?: StaffChatCards | undefined;
}

const useNoRecorder = (): undefined => undefined;

const VOICE_PROBLEM = {
  micDenied: 'auth.chat.voice.micDenied',
  noMic: 'auth.chat.voice.noMic',
  tooShort: 'auth.chat.voice.tooShort',
  tooLong: 'auth.chat.voice.tooLong',
} as const;

const PHOTO_SOURCE: Record<StaffChatPhotoSource, { icon: IconName; label: () => string }> = {
  camera: { icon: 'camera', label: () => t('auth.chat.photo.camera') },
  file: { icon: 'photos', label: () => t('auth.chat.photo.gallery') },
  video: { icon: 'video', label: () => t('auth.chat.video.record') },
  pdf: { icon: 'document', label: () => t('auth.chat.file.pick') },
  card: { icon: 'repair', label: () => t('auth.chat.card.pick') },
};

const ACTION_ICON: Record<ChatLineAction, IconName> = {
  reply: 'reply',
  copy: 'copy',
  edit: 'edit',
  history: 'history',
  delete: 'discard',
  retry: 'send',
  discard: 'discard',
};

type Versions =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed' }
  | {
      readonly kind: 'ready';
      readonly versions: readonly { readonly body: string; readonly replacedAt: number }[];
    };

export function ChatRoom({
  controller,
  state,
  conversationId,
  now,
  offline,
  onBack,
  onInfo,
  copyText,
  photos,
  voices,
  videos,
  files,
  cards,
}: ChatRoomProps): React.JSX.Element {
  // The microphone lives as long as this conversation is open, and no longer.
  const recorder = (voices?.useRecorder ?? useNoRecorder)();
  const roomVoices = useMemo(
    () => (voices === undefined ? undefined : { recorder, keep: voices.keep }),
    [recorder, voices],
  );
  const names = useMemo(() => namesOf(state), [state]);
  const conversation = conversationsOf(state).get(conversationId);
  const entries = useMemo(
    () => [...conversationEntries(state, conversationId, names, now)].reverse(),
    [state, conversationId, names, now],
  );
  const list = useRef<FlatList<ChatEntry>>(null);
  const room = useStaffChatRoom({
    actions: controller,
    conversationId,
    unread: state.conversations.get(conversationId)?.unread ?? 0,
    onSent: useCallback(() => {
      list.current?.scrollToOffset({ offset: 0, animated: true });
      // Again once a photo's bubble has its height, so the newest line ends up whole on show.
      setTimeout(() => list.current?.scrollToOffset({ offset: 0, animated: false }), 250);
    }, []),
    capture: photos?.capture,
    pick: photos?.pick,
    recordVideo: videos?.record,
    pickFile: files?.pick,
    canCard: cards !== undefined && cards.sources.length > 0,
    voices: roomVoices,
  });
  const voiceLevel = useVoiceLevel(room.voice);
  const voiceTrouble =
    room.voice.state.kind === 'problem'
      ? t(VOICE_PROBLEM[room.voice.state.problem])
      : room.voice.state.kind === 'failed'
        ? t('auth.chat.voice.notKept')
        : null;
  const [choosingSource, setChoosingSource] = useState(false);
  const [viewing, setViewing] = useState<{
    readonly photos: readonly ChatPhotoItem[];
    readonly index: number;
    /** Whose message they are from. */
    readonly from: string;
  } | null>(null);
  const loadPhoto = photos?.load;
  const [picked, setPicked] = useState<MessageEntry | null>(null);
  const [deleting, setDeleting] = useState<MessageEntry | null>(null);
  const [versions, setVersions] = useState<Versions | null>(null);

  const title =
    conversation === undefined ? '' : conversationTitle(conversation, state.userId, names);
  const subtitle = conversation === undefined ? null : conversationSubtitle(conversation);
  const hasOlder = state.loaded.get(conversationId)?.hasOlder ?? false;
  const waiting = state.outbox.filter(
    ({ change, refused }) =>
      refused === null &&
      change.type === 'message.send' &&
      change.conversationId === conversationId,
  ).length;

  const targetOf = (entry: MessageEntry): StaffChatTarget => ({
    messageId: entry.line.id,
    author: entry.line.mine ? t('auth.chat.you') : (names.person(entry.line.authorId) ?? '…'),
    text: entry.said,
  });

  const run = (action: ChatLineAction, entry: MessageEntry): void => {
    setPicked(null);
    switch (action) {
      case 'reply':
        room.reply(targetOf(entry));
        return;
      case 'copy':
        copyText?.(entry.line.body);
        return;
      case 'edit':
        room.edit({ ...targetOf(entry), text: entry.line.body });
        return;
      case 'delete':
        setDeleting(entry);
        return;
      case 'history':
        setVersions({ kind: 'loading' });
        void controller.versions(entry.line.id).then((answer) => {
          setVersions((was) =>
            was === null
              ? null
              : answer.ok
                ? { kind: 'ready', versions: answer.value.versions }
                : { kind: 'failed' },
          );
        });
        return;
      case 'retry':
        if (entry.line.changeId !== null) controller.retry(entry.line.changeId);
        return;
      case 'discard':
        if (entry.line.changeId !== null) controller.discard(entry.line.changeId);
        return;
    }
  };

  const runRef = useRef(run);
  runRef.current = run;
  const act = useCallback(
    (action: ChatLineAction, entry: MessageEntry) => runRef.current(action, entry),
    [],
  );
  const openPhoto = useCallback(
    (entry: MessageEntry, index: number) =>
      setViewing({
        photos: entry.line.media,
        index,
        from: entry.line.mine ? t('auth.chat.you') : (names.person(entry.line.authorId) ?? '…'),
      }),
    [names],
  );
  const renderEntry = useCallback(
    ({ item }: { readonly item: ChatEntry }) => (
      <Entry
        entry={item}
        onPick={setPicked}
        onAct={act}
        loadPhoto={loadPhoto}
        onOpenPhoto={openPhoto}
        voices={voices}
        videos={videos}
        files={files}
        cards={cards}
      />
    ),
    [act, loadPhoto, openPhoto, voices, videos, files, cards],
  );
  const addLabel = t(
    room.photoSources.includes('pdf') || room.photoSources.includes('card')
      ? 'auth.chat.file.add'
      : room.photoSources.includes('video')
        ? 'auth.chat.video.add'
        : 'auth.chat.photo.add',
  );
  const addPhoto = (): void => {
    const [only, ...others] = room.photoSources;
    if (only === undefined) return;
    if (others.length === 0) room.addPhoto(only);
    else setChoosingSource(true);
  };

  const pickedActions =
    picked === null
      ? []
      : lineActions(picked.line, now).filter(
          (action) => action !== 'copy' || copyText !== undefined,
        );
  const target = room.editing ?? room.replying;

  // Choosing a record to send takes the whole screen, as the search does everywhere else.
  if (room.pickingCard && cards !== undefined) {
    return (
      <EverywhereSearch
        chrome={{ syncChip: null, avatar: <View /> }}
        sources={cards.sources}
        onOpen={room.stageCard}
        onBack={room.closeCardPicker}
        words={{
          title: t('auth.chat.card.pick'),
          placeholder: t('auth.chat.card.search'),
          hint: t('auth.chat.card.hint'),
        }}
        testID="chat-card-search"
      />
    );
  }

  return (
    <AppShell
      title={title}
      titleVariant="detail"
      onBack={onBack}
      backLabel={t('core.action.back')}
      syncChip={null}
      avatar={
        conversation === undefined || conversation.kind === 'direct' ? (
          <View testID="chat-no-info" />
        ) : (
          <View style={styles.headerAction}>
            <ActionChip
              icon="staff"
              label={t('auth.chat.group.info')}
              labelShown={false}
              onPress={onInfo}
              testID="chat-info"
            />
          </View>
        )
      }
      banner={
        waiting > 0 && offline ? (
          <Banner
            variant="warning"
            message={t('auth.chat.waitingNote', { count: waiting })}
            testID="chat-waiting"
          />
        ) : undefined
      }
      bottomAction={
        <View style={styles.composer}>
          {target === null ? null : (
            <View style={styles.target} testID="chat-target">
              <View style={styles.targetBar} />
              <View style={styles.targetWords}>
                <Text style={styles.targetTitle}>
                  {room.editing !== null
                    ? t('auth.chat.editing')
                    : t('auth.chat.replyingTo', { name: target.author })}
                </Text>
                <ValueText lines={1} style={styles.targetText}>
                  {target.text}
                </ValueText>
              </View>
              <ActionChip
                icon="close"
                label={t('auth.chat.stopReply')}
                labelShown={false}
                onPress={room.cancel}
                testID="chat-target-close"
              />
            </View>
          )}
          {room.photos.length === 0 || loadPhoto === undefined ? null : (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.staged}
              keyboardShouldPersistTaps="handled"
              testID="chat-staged"
            >
              {room.photos.map((photo) => (
                <View key={photo.mediaId} style={styles.stagedTile}>
                  <ChatPhoto
                    photo={photo}
                    load={loadPhoto}
                    testID={`chat-staged-${photo.mediaId}`}
                  />
                  <View style={styles.stagedRemove}>
                    <ActionChip
                      icon="close"
                      label={t('auth.chat.photo.remove')}
                      labelShown={false}
                      onPress={() => room.removePhoto(photo.mediaId)}
                      testID={`chat-staged-remove-${photo.mediaId}`}
                    />
                  </View>
                </View>
              ))}
            </ScrollView>
          )}
          {room.video === null ? null : (
            <View style={styles.stagedVideo} testID="chat-staged">
              <ChatVideoRow video={room.video} testID="chat-staged-video" />
              <ActionChip
                icon="close"
                label={t('auth.chat.video.remove')}
                labelShown={false}
                onPress={() => room.removePhoto(room.video?.mediaId ?? '')}
                testID="chat-staged-remove-video"
              />
            </View>
          )}
          {room.file === null ? null : (
            <View style={styles.stagedVideo} testID="chat-staged">
              <ChatStagedFile file={room.file} testID="chat-staged-file" />
              <ActionChip
                icon="close"
                label={t('auth.chat.file.remove')}
                labelShown={false}
                onPress={() => room.removePhoto(room.file?.mediaId ?? '')}
                testID="chat-staged-remove-file"
              />
            </View>
          )}
          {room.card === null ? null : (
            <View style={styles.stagedVideo} testID="chat-staged">
              <ChatCardRow
                card={{
                  kind: room.card.kind as ChatCardKind,
                  id: room.card.id,
                  title: room.card.title,
                  storeId: null,
                }}
                staged
                testID="chat-staged-card"
              />
              <ActionChip
                icon="close"
                label={t('auth.chat.card.remove')}
                labelShown={false}
                onPress={room.removeCard}
                testID="chat-staged-remove-card"
              />
            </View>
          )}
          {room.fileTrouble === null ? null : (
            <Text style={styles.photoFailed} testID="chat-file-trouble">
              {t(
                room.fileTrouble === 'tooLarge'
                  ? 'auth.chat.file.tooLarge'
                  : 'auth.chat.file.notKept',
              )}
            </Text>
          )}
          {room.photoFailed ? (
            <Text style={styles.photoFailed} testID="chat-photo-failed">
              {t(
                videos?.record === undefined ? 'auth.chat.photo.failed' : 'auth.chat.video.failed',
              )}
            </Text>
          ) : null}
          {voiceTrouble === null ? null : (
            <Text style={styles.photoFailed} testID="chat-voice-trouble">
              {voiceTrouble}
            </Text>
          )}
          {room.voice.busy ? (
            <VoicePanel
              recording={room.voice.state.kind === 'recording'}
              level={voiceLevel}
              state={room.voice.state.kind}
              title={
                room.voice.state.kind === 'recording'
                  ? `${t('auth.chat.voice.recording')} ${voiceLength(room.voice.state.seconds * 1000)}`
                  : room.voice.state.kind === 'writing'
                    ? t('auth.chat.voice.keeping')
                    : t('auth.chat.voice.record')
              }
              cancel={{ label: t('auth.chat.voice.cancel'), onPress: room.voice.cancel }}
              done={{ label: t('auth.chat.composer.send'), onPress: room.voice.finish }}
              testID="chat-voice"
            />
          ) : (
            <ChatComposer
              speak={
                room.canRecord
                  ? {
                      label: t('auth.chat.voice.record'),
                      onPress: () => {
                        room.voice.dismiss();
                        room.voice.start();
                      },
                    }
                  : undefined
              }
              attach={
                loadPhoto === undefined || room.photoSources.length === 0
                  ? undefined
                  : {
                      icon:
                        room.photoSources.includes('pdf') || room.photoSources.includes('card')
                          ? 'attachment'
                          : 'camera',
                      label: addLabel,
                      onPress: addPhoto,
                    }
              }
              value={room.text}
              onChangeText={room.setText}
              placeholder={t(
                room.photos.length > 0 ||
                  room.video !== null ||
                  room.file !== null ||
                  room.card !== null
                  ? 'auth.chat.composer.caption'
                  : 'auth.chat.composer.placeholder',
              )}
              accessibilityLabel={t('auth.chat.composer.field')}
              maxLength={CHAT_BODY_MAX}
              onSend={room.submit}
              canSend={room.canSend}
              send={t('auth.chat.composer.send')}
              testID="chat-composer"
            />
          )}
        </View>
      }
      overlay={
        viewing !== null && loadPhoto !== undefined ? (
          <PhotoViewer
            photos={viewing.photos.map((photo) => ({ key: photo.mediaId, label: viewing.from }))}
            initialIndex={viewing.index}
            renderImage={(index) => {
              const photo = viewing.photos[index];
              return photo === undefined ? null : (
                <ChatPhoto photo={photo} load={loadPhoto} full testID={`chat-viewer-${index}`} />
              );
            }}
            onClose={() => setViewing(null)}
            labels={{
              close: t('core.action.close'),
              share: t('core.action.close'),
              position: (index, total) => t('auth.chat.photo.position', { index, total }),
              shareFailed: '',
            }}
            testID="chat-viewer"
          />
        ) : choosingSource ? (
          <Sheet
            title={addLabel}
            closeLabel={t('core.action.close')}
            onClose={() => setChoosingSource(false)}
            testID="chat-photo-sources"
          >
            <View style={styles.actions}>
              {room.photoSources.map((source) => (
                <ListRow
                  key={source}
                  primaryText={PHOTO_SOURCE[source].label()}
                  leading={
                    <Icon
                      name={PHOTO_SOURCE[source].icon}
                      size={size.iconInline}
                      color={color.text}
                    />
                  }
                  onPress={() => {
                    setChoosingSource(false);
                    room.addPhoto(source);
                  }}
                  testID={`chat-photo-source-${source}`}
                />
              ))}
            </View>
          </Sheet>
        ) : deleting !== null ? (
          <ConfirmSheet
            title={t('auth.chat.delete.title')}
            message={t('auth.chat.delete.body')}
            confirmLabel={t('auth.chat.delete.confirm')}
            tone="destructive"
            onConfirm={() => {
              controller.remove(deleting.line.id);
              setDeleting(null);
            }}
            cancelLabel={t('core.action.back')}
            onCancel={() => setDeleting(null)}
            testID="chat-delete"
          />
        ) : versions !== null ? (
          <Sheet
            title={t('auth.chat.versions.title')}
            closeLabel={t('core.action.close')}
            onClose={() => setVersions(null)}
            testID="chat-versions"
          >
            {versions.kind === 'loading' ? (
              <ActivityIndicator color={color.primary} />
            ) : versions.kind === 'failed' ? (
              <Text style={styles.sheetNote}>{t('auth.chat.versions.failed')}</Text>
            ) : (
              <View style={styles.versions}>
                {versions.versions.map((version, index) => (
                  <View key={index} style={styles.version}>
                    <Text style={styles.versionText}>{version.body}</Text>
                    <Text style={styles.meta}>{formatDayTime(version.replacedAt)}</Text>
                  </View>
                ))}
              </View>
            )}
          </Sheet>
        ) : picked !== null ? (
          <Sheet
            title={
              picked.line.mine ? t('auth.chat.you') : (names.person(picked.line.authorId) ?? '…')
            }
            subtitle={picked.said.replace(/\s+/g, ' ').slice(0, 80)}
            closeLabel={t('core.action.close')}
            onClose={() => setPicked(null)}
            testID="chat-actions"
          >
            <View style={styles.actions}>
              {pickedActions.map((action) => (
                <ListRow
                  key={action}
                  primaryText={actionLabel(action, picked.line)}
                  leading={
                    <Icon
                      name={ACTION_ICON[action]}
                      size={size.iconInline}
                      color={
                        action === 'delete' || action === 'discard' ? color.danger : color.text
                      }
                    />
                  }
                  danger={action === 'delete' || action === 'discard'}
                  onPress={() => run(action, picked)}
                  testID={`chat-action-${action}`}
                />
              ))}
            </View>
          </Sheet>
        ) : undefined
      }
      testID="chat-room"
    >
      <FlatList
        ref={list}
        data={entries}
        inverted
        renderItem={renderEntry}
        keyExtractor={entryKey}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.lines}
        // The list is drawn upside down, so its footer is the top of the conversation.
        ListFooterComponent={
          <View style={styles.top}>
            {hasOlder ? (
              room.older === 'loading' ? (
                <ActivityIndicator color={color.primary} />
              ) : (
                <TextButton
                  label={t('auth.chat.older')}
                  icon="history"
                  onPress={room.loadOlder}
                  testID="chat-older"
                />
              )
            ) : (
              <>
                {conversation === undefined ? null : (
                  <ChatFaceView face={faceOf(conversation, state.userId, title)} />
                )}
                {subtitle === null ? null : <Text style={styles.topNote}>{subtitle}</Text>}
                {entries.length === 0 ? (
                  <Text style={styles.topNote}>{t('auth.chat.empty.none')}</Text>
                ) : null}
              </>
            )}
            {room.older === 'offline' || room.older === 'failed' ? (
              <Text style={styles.topNote}>{t('auth.chat.needsInternet')}</Text>
            ) : null}
          </View>
        }
        testID="chat-lines"
      />
    </AppShell>
  );
}

const entryKey = (entry: ChatEntry): string => entry.key;

/** A photo waiting to be sent, over the field: large enough to tell which photo it is. */
const STAGED = 72;

const Entry = memo(function Entry({
  entry,
  onPick,
  onAct,
  loadPhoto,
  onOpenPhoto,
  voices,
  videos,
  files,
  cards,
}: {
  readonly entry: ChatEntry;
  readonly onPick: (entry: MessageEntry) => void;
  readonly onAct: (action: ChatLineAction, entry: MessageEntry) => void;
  readonly loadPhoto: ThumbnailLoader | undefined;
  readonly onOpenPhoto: (entry: MessageEntry, index: number) => void;
  readonly voices: ChatVoices | undefined;
  readonly videos: StaffChatVideos | undefined;
  readonly files: StaffChatFiles | undefined;
  readonly cards: StaffChatCards | undefined;
}): React.JSX.Element {
  if (entry.kind === 'day') {
    return (
      <View style={styles.day} testID="chat-day">
        <Text style={styles.dayText}>{entry.text}</Text>
      </View>
    );
  }
  if (entry.kind === 'note') {
    return (
      <Text style={styles.note} testID="chat-note">
        {entry.text}
      </Text>
    );
  }
  const { line } = entry;
  const [foot, setFoot] = useState(0);
  const open = line.deleted ? undefined : () => onPick(entry);
  const playVideo = videos?.play;
  const hasPhotos = line.media.length > 0 && loadPhoto !== undefined;
  // Photos with no text: the time stands on its own row under them.
  const wordless = entry.text === '';
  const drawsVoice = line.voice !== null && voices !== undefined;
  const footNode = (
    <View
      style={drawsVoice ? styles.footVoice : wordless ? styles.footRow : styles.foot}
      onLayout={(event) => setFoot(Math.ceil(event.nativeEvent.layout.width))}
    >
      {line.edited && !line.deleted ? (
        <Text style={styles.meta}>{t('auth.chat.edited')}</Text>
      ) : null}
      {wordless && line.tick === 'waiting' && entry.tickLabel !== null ? (
        <Text style={styles.meta}>{entry.tickLabel}</Text>
      ) : null}
      <Text style={styles.meta}>{entry.time}</Text>
      {line.tick === null || entry.tickLabel === null || line.deleted ? null : (
        <TickIcon tick={line.tick} label={entry.tickLabel} />
      )}
    </View>
  );
  return (
    <View style={[styles.message, line.mine ? styles.mine : styles.theirs]}>
      <Pressable
        accessibilityRole={open === undefined ? 'text' : 'button'}
        accessibilityLabel={[entry.author, entry.said, entry.time, entry.tickLabel]
          .filter((part) => part !== null)
          .join(', ')}
        onPress={open}
        onLongPress={open}
        style={({ pressed }) => [
          styles.bubble,
          hasPhotos ? styles.bubblePhotos : null,
          line.mine ? styles.bubbleMine : styles.bubbleTheirs,
          pressed && open !== undefined ? styles.pressed : null,
        ]}
        testID={`chat-message-${line.id}`}
      >
        {entry.author === null ? null : (
          <Text
            style={[
              styles.author,
              hasPhotos ? styles.authorPhotos : null,
              { color: identityColor(line.authorId) },
            ]}
          >
            {entry.author}
          </Text>
        )}
        {entry.quote === null ? null : (
          <View style={styles.quote}>
            <Text style={styles.quoteAuthor}>{entry.quote.author}</Text>
            <ValueText lines={2} style={styles.quoteText}>
              {entry.quote.text}
            </ValueText>
          </View>
        )}
        {line.card === null ? null : (
          <ChatCardRow
            card={line.card}
            cards={cards}
            place={entry.cardPlace}
            onLongPress={open}
            testID={`chat-card-${line.id}`}
          />
        )}
        {line.file === null ? null : files === undefined ? (
          <Text style={styles.meta}>{entry.said}</Text>
        ) : (
          <ChatFileRow
            file={line.file}
            open={files.open}
            onLongPress={open}
            testID={`chat-file-${line.id}`}
          />
        )}
        {line.video === null ? null : playVideo === undefined ? (
          <Text style={styles.meta}>{entry.said}</Text>
        ) : (
          <ChatVideoRow
            video={line.video}
            onPress={() => {
              if (line.video !== null) playVideo(line.video, entry.said);
            }}
            onLongPress={open}
            testID={`chat-video-${line.id}`}
          />
        )}
        {line.media.length > 0 && loadPhoto !== undefined ? (
          <ChatPhotoGrid
            photos={line.media}
            load={loadPhoto}
            onOpen={(index) => onOpenPhoto(entry, index)}
            onLongPress={open}
            testID={`chat-photos-${line.id}`}
          />
        ) : line.media.length > 0 ? (
          <Text style={styles.meta}>{entry.said}</Text>
        ) : null}
        {line.voice === null ? null : voices === undefined ? (
          <Text style={styles.meta}>{entry.said}</Text>
        ) : (
          <ChatVoice
            voice={line.voice}
            voices={voices}
            onLongPress={open}
            testID={`chat-voice-${line.id}`}
          />
        )}
        {wordless ? null : (
          <Text
            style={[
              styles.text,
              line.deleted ? styles.deleted : null,
              hasPhotos ? styles.authorPhotos : null,
            ]}
          >
            {line.deleted ? (
              <>
                <Icon name="ban" size={size.iconChip} color={color.textMuted} />{' '}
              </>
            ) : null}
            {entry.text}
            {/* Room on the last line for the time, so a short message stays one line tall. */}
            <View style={{ width: foot + space.sm, height: 1 }} />
          </Text>
        )}
        {footNode}
      </Pressable>
      {line.tick === 'refused' ? (
        <View style={styles.refusedBlock} testID="chat-refused">
          <Text style={styles.refusedTitle}>{t('auth.chat.tick.refused')}</Text>
          {entry.refusal === null ? null : <Text style={styles.refused}>{entry.refusal}</Text>}
          <View style={styles.refusedActions}>
            <TextButton
              label={t('auth.chat.discard')}
              icon="discard"
              tone="danger"
              onPress={() => onAct('discard', entry)}
              testID="chat-refused-discard"
            />
            <TextButton
              label={retryLabel(entry.line)}
              icon="retry"
              onPress={() => onAct('retry', entry)}
              edge="end"
              testID="chat-refused-retry"
            />
          </View>
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  lines: { paddingVertical: space.sm, gap: space.xs },
  top: { alignItems: 'center', gap: space.sm, paddingVertical: space.lg },
  topNote: { ...type.caption, color: color.textMuted, textAlign: 'center' },
  day: {
    alignSelf: 'center',
    marginVertical: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
    borderRadius: radius.full,
    backgroundColor: color.surfaceAlt,
  },
  dayText: { ...type.caption, color: color.textMuted, fontWeight: '600' },
  note: {
    ...type.caption,
    color: color.textMuted,
    textAlign: 'center',
    marginVertical: space.xs,
  },
  message: { maxWidth: '86%', gap: space.xs / 2 },
  mine: { alignSelf: 'flex-end', alignItems: 'flex-end' },
  theirs: { alignSelf: 'flex-start', alignItems: 'flex-start' },
  bubble: {
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    gap: space.xs / 2,
  },
  // Photos reach nearer the bubble's edge than words do.
  bubblePhotos: { paddingHorizontal: space.xs, paddingTop: space.xs, paddingBottom: space.xs },
  bubbleMine: { backgroundColor: color.infoBg, borderBottomRightRadius: radius.xs },
  bubbleTheirs: { backgroundColor: color.surfaceAlt, borderBottomLeftRadius: radius.xs },
  pressed: { opacity: 0.7 },
  author: { ...type.caption, fontWeight: '600' },
  // Lined up with a text bubble's words, which sit further in than photos do.
  authorPhotos: { paddingHorizontal: space.md - space.xs },
  quote: {
    borderLeftWidth: 3,
    borderLeftColor: color.primary,
    paddingLeft: space.sm,
    marginBottom: space.xs / 2,
  },
  quoteAuthor: { ...type.caption, fontWeight: '600', color: color.primary },
  quoteText: { ...type.caption, color: color.textMuted },
  text: { ...type.body, color: color.text },
  deleted: { ...type.bodySm, fontStyle: 'italic', color: color.textMuted },
  foot: {
    position: 'absolute',
    right: space.md,
    bottom: space.sm,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  footVoice: { alignSelf: 'flex-end', flexDirection: 'row', alignItems: 'center', gap: space.xs },
  footRow: {
    alignSelf: 'flex-end',
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    paddingHorizontal: space.md - space.xs,
  },
  meta: { ...type.caption, color: color.textMuted },
  staged: { gap: space.sm, paddingTop: space.sm, paddingRight: space.sm },
  stagedVideo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingTop: space.sm,
  },
  stagedTile: { width: STAGED, height: STAGED },
  stagedRemove: { position: 'absolute', top: -space.sm, right: -space.sm },
  photoFailed: { ...type.caption, color: color.danger },
  refusedBlock: { alignItems: 'flex-end' },
  refusedTitle: { ...type.caption, fontWeight: '600', color: color.danger, textAlign: 'right' },
  refused: { ...type.caption, color: color.danger, textAlign: 'right' },
  refusedActions: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  headerAction: { paddingRight: space.sm },
  composer: { gap: space.sm },
  target: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  targetBar: {
    width: 3,
    alignSelf: 'stretch',
    borderRadius: radius.full,
    backgroundColor: color.primary,
  },
  targetWords: { flex: 1 },
  targetTitle: { ...type.caption, fontWeight: '600', color: color.primary },
  targetText: { ...type.bodySm, color: color.textMuted },
  actions: { marginHorizontal: -space.lg },
  sheetNote: { ...type.body, color: color.textMuted },
  versions: { gap: space.md },
  version: { gap: space.xs / 2 },
  versionText: { ...type.body, color: color.text },
});
