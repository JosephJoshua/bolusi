/**
 * What another app shared into Bolusi, before it goes anywhere: what goes along and what does not
 * and why, the words with it, and up to five chats. Closing it lets all of it go.
 */
import type { ChatController } from '@bolusi/device/bootstrap/chat';
import { faceOf, namesOf } from '@bolusi/device/models/chat/rules';
import { conversationsOf } from '@bolusi/device/models/chat/view';
import { chosenTitles, forwardTargets, voiceLength } from '@bolusi/device/models/chat/words';
import { t } from '@bolusi/i18n';
import { useStaffChat, useStaffChatPicker } from '@bolusi/modules/screen-kit';
import { CHAT_BODY_MAX, CHAT_FORWARD_MAX, documentKind } from '@bolusi/schemas';
import {
  ChatComposer,
  Icon,
  ListRow,
  SearchField,
  Sheet,
  Text,
  color,
  size,
  space,
  type,
  type IconName,
} from '@bolusi/ui';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import {
  sendShare,
  shareProgress,
  type ReadyPiece,
  type ReadyShare,
  type SharedIn,
  type ShareReader,
  type ShareKeeper,
} from '../../share-in/share-in.js';
import { DOCUMENT_ICON } from './file.js';
import { ChosenChats } from './forward.js';
import { ChatFaceView } from './parts.js';

export interface ShareInSheetProps {
  readonly share: SharedIn;
  readonly port: ShareReader;
  /** Absent for someone without chat on this phone. */
  readonly chat: ChatController | undefined;
  readonly keeper: ShareKeeper | undefined;
  readonly now: () => number;
  /** All of it was sent: the first of the chats it went to. */
  readonly onSent: (conversationId: string) => void;
  readonly onClose: () => void;
}

export function ShareInSheet(props: ShareInSheetProps): React.JSX.Element {
  const { chat, keeper } = props;
  return chat === undefined || keeper === undefined ? (
    <Sheet
      title={t('auth.chat.shareIn.title')}
      closeLabel={t('core.action.close')}
      onClose={props.onClose}
      testID="share-in"
    >
      <Text style={styles.text}>{t('auth.chat.shareIn.noChat')}</Text>
    </Sheet>
  ) : (
    <Choosing {...props} chat={chat} keeper={keeper} />
  );
}

/** What goes along in one line, so the chats keep the room: the file by name where it is alone. */
function summaryOf(pieces: readonly ReadyPiece[]): {
  readonly icon: IconName;
  readonly text: string;
} | null {
  const [first, ...others] = pieces;
  if (first === undefined) return null;
  if (others.length === 0 && first.kind === 'video') {
    return {
      icon: 'video',
      text: `${t('auth.chat.video.name')} · ${voiceLength(first.durationMs)}`,
    };
  }
  if (others.length === 0 && first.kind === 'file') {
    return { icon: DOCUMENT_ICON[documentKind(first.mime)], text: first.name };
  }
  const counted = (kind: ReadyPiece['kind']): number =>
    pieces.filter((piece) => piece.kind === kind).length;
  return {
    icon: first.kind === 'photo' ? 'photos' : first.kind === 'video' ? 'video' : 'attachment',
    text: (
      [
        ['auth.chat.shareIn.photos', counted('photo')],
        ['auth.chat.shareIn.videos', counted('video')],
        ['auth.chat.shareIn.files', counted('file')],
      ] as const
    )
      .filter(([, count]) => count > 0)
      .map(([key, count]) => t(key, { count }).replace(' ', '\u00a0'))
      .join(', '),
  };
}

function Choosing({
  share,
  port,
  chat,
  keeper,
  now,
  onSent,
  onClose,
}: ShareInSheetProps & {
  readonly chat: ChatController;
  readonly keeper: ShareKeeper;
}): React.JSX.Element {
  const state = useStaffChat(chat);
  const names = useMemo(() => namesOf(state), [state]);
  const [ready, setReady] = useState<ReadyShare | null>(null);
  const [words, setWords] = useState('');
  const [sending, setSending] = useState(false);
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  const progress = shareProgress(share, port);
  const { ready: reading, kept } = progress;
  useEffect(() => {
    let live = true;
    void reading.then((read) => {
      if (!live) return;
      setReady(read);
      setWords(progress.words ?? read.text);
    });
    return () => {
      live = false;
    };
  }, [progress, reading]);
  const write = (text: string): void => {
    progress.words = text;
    setWords(text);
  };

  const send = (conversationIds: readonly string[]): void => {
    if (ready === null || sending) return;
    setSending(true);
    void sendShare({
      chat,
      keeper,
      pieces: ready.pieces,
      words,
      conversationIds,
      kept,
      full: port.full,
      goesOn: () => open.current,
    }).then((outcome) => {
      if (outcome === null) return;
      if ('sent' in outcome) {
        onSent(conversationIds[0] ?? '');
        return;
      }
      // Said, and left out: pressing "Kirim" again sends the rest.
      setSending(false);
      setReady({
        ...ready,
        pieces: ready.pieces.filter((piece) => piece !== outcome.refused),
        refused: [...ready.refused, outcome.why],
      });
    });
  };
  const picker = useStaffChatPicker({
    named: false,
    room: CHAT_FORWARD_MAX,
    begun: progress.chosen,
    onDone: (_, conversationIds) => send(conversationIds),
  });
  const { chosen } = picker;
  // A lock takes this screen down; after the PIN it comes back as it was.
  useEffect(() => {
    progress.chosen = chosen;
  }, [chosen, progress]);
  const conversations = conversationsOf(state);
  const pieces = ready?.pieces ?? [];
  const summary = summaryOf(pieces);
  // Nothing came through and no words were shared: there is nothing to choose a chat for.
  const nothing = ready !== null && pieces.length === 0 && ready.text === '';
  const note = sending
    ? t('auth.chat.shareIn.reading')
    : picker.peopleMissing
      ? t('auth.chat.forward.need')
      : chosen.size >= CHAT_FORWARD_MAX
        ? t('auth.chat.forward.room', { count: CHAT_FORWARD_MAX })
        : null;
  return (
    <Sheet
      title={t('auth.chat.shareIn.title')}
      closeLabel={t('core.action.close')}
      onClose={onClose}
      testID="share-in"
      footer={
        ready === null || nothing ? undefined : (
          <View style={styles.foot}>
            {note === null ? null : (
              <Text
                style={[styles.note, picker.peopleMissing ? styles.problem : null]}
                testID="share-in-note"
              >
                {note}
              </Text>
            )}
            <ChatComposer
              value={words}
              onChangeText={write}
              placeholder={t('auth.chat.shareIn.words')}
              accessibilityLabel={t('auth.chat.shareIn.words')}
              maxLength={CHAT_BODY_MAX}
              onSend={picker.submit}
              canSend={!sending && (pieces.length > 0 || words.trim() !== '')}
              send={
                chosen.size === 0
                  ? t('auth.chat.shareIn.submit')
                  : t('auth.chat.shareIn.count', { count: chosen.size })
              }
              testID="share-in-composer"
            />
          </View>
        )
      }
    >
      {ready === null ? (
        <View style={styles.reading} testID="share-in-reading">
          <ActivityIndicator color={color.primary} />
          <Text style={styles.text}>{t('auth.chat.shareIn.reading')}</Text>
        </View>
      ) : (
        <View style={styles.what}>
          {summary === null ? null : (
            <View style={styles.line} testID="share-in-what">
              <Icon name={summary.icon} size={size.iconInline} color={color.primary} />
              <Text style={styles.lineText}>{summary.text}</Text>
            </View>
          )}
          {ready.refused.map((why, at) => (
            <Text key={at} style={styles.problem} testID="share-in-refused">
              {why}
            </Text>
          ))}
          {nothing ? (
            <Text style={styles.text} testID="share-in-nothing">
              {t('auth.chat.shareIn.nothing')}
            </Text>
          ) : null}
        </View>
      )}
      {ready === null || nothing ? null : (
        <>
          <SearchField
            value={picker.query}
            onChangeText={picker.setQuery}
            placeholder={t('auth.chat.forward.search')}
            accessibilityLabel={t('auth.chat.forward.search')}
            clearLabel={t('core.action.clearSearch')}
            testID="share-in-search"
          />
          <ChosenChats
            titles={chosenTitles(state, names, chosen, now())}
            testID="share-in-chosen"
          />
          <View style={styles.list}>
            {forwardTargets(state, names, picker.query, now()).map((target) => {
              const conversation = conversations.get(target.id);
              return (
                <ListRow
                  key={target.id}
                  primaryText={target.title}
                  secondaryText={target.about ?? undefined}
                  leading={
                    <ChatFaceView
                      face={
                        conversation === undefined
                          ? { kind: 'store' }
                          : faceOf(conversation, state.userId, target.title)
                      }
                    />
                  }
                  checked={chosen.has(target.id)}
                  onPress={() => picker.toggle(target.id)}
                  testID={`share-in-${target.id}`}
                />
              );
            })}
          </View>
        </>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  text: { ...type.body, color: color.text },
  reading: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.lg },
  what: { gap: space.sm, paddingBottom: space.sm },
  line: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  lineText: { ...type.body, color: color.text, flex: 1 },
  list: { marginHorizontal: -space.lg, paddingTop: space.sm },
  foot: { gap: space.sm },
  note: { ...type.bodySm, color: color.textMuted },
  problem: { ...type.bodySm, color: color.danger },
});
