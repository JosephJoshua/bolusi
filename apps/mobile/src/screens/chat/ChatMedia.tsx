/**
 * "Foto, video, dan file": what one conversation holds beside its words, month by month. Photos and
 * videos are a grid, files and links a list, and each opens the conversation at its message.
 */
import { mediaMonths, type ChatMediaItem } from '@bolusi/device/models/chat/media';
import { namesOf } from '@bolusi/device/models/chat/rules';
import type { ChatState } from '@bolusi/device/models/chat/state';
import { fileSize, voiceLength } from '@bolusi/device/models/chat/words';
import { t } from '@bolusi/i18n';
import type { StaffChatMedia, ThumbnailLoader } from '@bolusi/modules/screen-kit';
import {
  AppShell,
  EmptyState,
  ErrorState,
  Icon,
  ListRow,
  LoadingState,
  SegmentedControl,
  Text,
  color,
  radius,
  size,
  space,
  type,
} from '@bolusi/ui';
import { useMemo } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, View } from 'react-native';

import { ChatPhoto } from './photos.js';

/** Tiles beside each other: large enough on the narrowest phone to tell one photo from another. */
const COLUMNS = 3;

type Row =
  | { readonly kind: 'month'; readonly key: string; readonly title: string }
  | { readonly kind: 'tiles'; readonly key: string; readonly items: readonly ChatMediaItem[] }
  | { readonly kind: 'item'; readonly key: string; readonly item: ChatMediaItem };

const EMPTY = {
  media: 'auth.chat.kept.none.media',
  file: 'auth.chat.kept.none.file',
  link: 'auth.chat.kept.none.link',
} as const;

export interface ChatMediaScreenProps {
  readonly media: StaffChatMedia;
  readonly state: ChatState;
  readonly now: number;
  readonly loadPhoto: ThumbnailLoader | undefined;
  readonly onBack: () => void;
  readonly onOpen: (messageId: string) => void;
}

export function ChatMediaScreen({
  media,
  state,
  now,
  loadPhoto,
  onBack,
  onOpen,
}: ChatMediaScreenProps): React.JSX.Element {
  const { tab, stage, messages } = media;
  const rows = useMemo(
    () =>
      mediaMonths(messages, tab, state, namesOf(state), t('auth.chat.you'), now).flatMap(
        ({ key, title, items }): Row[] => [
          { kind: 'month', key, title },
          ...(tab === 'media'
            ? Array.from({ length: Math.ceil(items.length / COLUMNS) }, (_, at): Row => {
                const line = items.slice(at * COLUMNS, (at + 1) * COLUMNS);
                return { kind: 'tiles', key: line[0]?.key ?? key, items: line };
              })
            : items.map((item): Row => ({ kind: 'item', key: item.key, item }))),
        ],
      ),
    [messages, now, state, tab],
  );

  return (
    <AppShell
      title={t('auth.chat.kept.open')}
      titleVariant="detail"
      onBack={onBack}
      backLabel={t('core.action.back')}
      syncChip={null}
      avatar={<View testID="chat-media-no-avatar" />}
      testID="chat-media"
    >
      <View style={styles.page}>
        <SegmentedControl
          layout="scroll"
          bleed
          options={[
            { value: 'media', label: t('auth.chat.kept.tab.media') },
            { value: 'file', label: t('auth.chat.kept.tab.file') },
            { value: 'link', label: t('auth.chat.kept.tab.link') },
          ]}
          value={tab}
          onChange={media.setTab}
          testID="chat-media-tab"
        />
        {stage === 'held' ? (
          <Text style={styles.held} testID="chat-media-held">
            {t('auth.chat.find.held')}
          </Text>
        ) : null}
        {stage === 'loading' ? (
          <LoadingState testID="chat-media-loading" />
        ) : stage === 'failed' ? (
          <ErrorState
            title={t('auth.chat.kept.failed')}
            hint={t('auth.chat.kept.failedHint')}
            retryLabel={t('core.action.retry')}
            onRetry={media.retry}
            testID="chat-media-failed"
          />
        ) : rows.length === 0 ? (
          <EmptyState title={t(EMPTY[tab])} testID="chat-media-empty" />
        ) : (
          <FlatList
            data={rows}
            keyExtractor={(row) => row.key}
            renderItem={({ item: row }) =>
              row.kind === 'month' ? (
                <Text style={styles.month} accessibilityRole="header">
                  {row.title}
                </Text>
              ) : row.kind === 'tiles' ? (
                <View style={styles.tiles}>
                  {row.items.map((item) => (
                    <Tile key={item.key} item={item} load={loadPhoto} onOpen={onOpen} />
                  ))}
                  {Array.from({ length: COLUMNS - row.items.length }, (_, at) => (
                    <View key={at} style={styles.cell} />
                  ))}
                </View>
              ) : (
                <ItemRow item={row.item} onOpen={onOpen} />
              )
            }
            onEndReached={media.more}
            onEndReachedThreshold={0.5}
            ListFooterComponent={
              media.loadingMore ? <ActivityIndicator color={color.primary} /> : null
            }
            style={styles.list}
            contentContainerStyle={styles.listContent}
            testID="chat-media-list"
          />
        )}
      </View>
    </AppShell>
  );
}

function Tile({
  item,
  load,
  onOpen,
}: {
  readonly item: ChatMediaItem;
  readonly load: ThumbnailLoader | undefined;
  readonly onOpen: (messageId: string) => void;
}): React.JSX.Element {
  const { holds } = item;
  const what = t(holds.kind === 'video' ? 'auth.chat.video.name' : 'auth.chat.photo.one');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${what}, ${item.author}, ${item.time}`}
      onPress={() => onOpen(item.messageId)}
      style={({ pressed }) => [styles.cell, styles.tile, pressed ? styles.pressed : null]}
      testID={`chat-media-${item.key}`}
    >
      {holds.kind === 'photo' && load !== undefined ? (
        <ChatPhoto
          photo={holds.photo}
          load={load}
          arriving={holds.arriving}
          lost={holds.lost}
          testID={`chat-media-${item.key}.photo`}
        />
      ) : holds.kind === 'video' ? (
        <View style={styles.video}>
          <Icon name="play" size={size.iconInline} color={color.primary} />
          {holds.video.durationMs === null ? null : (
            <Text style={styles.length}>{voiceLength(holds.video.durationMs)}</Text>
          )}
        </View>
      ) : null}
    </Pressable>
  );
}

function ItemRow({
  item,
  onOpen,
}: {
  readonly item: ChatMediaItem;
  readonly onOpen: (messageId: string) => void;
}): React.JSX.Element {
  const { holds, author, time } = item;
  const file = holds.kind === 'file' ? holds.file : null;
  return (
    <View style={styles.row}>
      <ListRow
        primaryText={file?.name ?? (holds.kind === 'link' ? holds.text : '')}
        secondaryText={[file === null ? null : fileSize(file.sizeBytes), author, time]
          .filter((part) => part !== null)
          .join(' · ')}
        leading={
          <Icon
            name={file === null ? 'link' : 'document'}
            size={size.iconInline}
            color={color.primary}
          />
        }
        onPress={() => onOpen(item.messageId)}
        showChevron
        testID={`chat-media-${item.key}`}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, gap: space.md },
  held: { ...type.bodySm, color: color.textMuted },
  // The rows reach the screen's edges, as every list of the app does.
  list: { flex: 1, marginHorizontal: -space.lg },
  listContent: { paddingHorizontal: space.lg, paddingBottom: space.xl },
  month: { ...type.bodyBold, color: color.text, paddingTop: space.md, paddingBottom: space.sm },
  tiles: { flexDirection: 'row', gap: space.xs, marginBottom: space.xs },
  cell: { flex: 1, aspectRatio: 1 },
  tile: { borderRadius: radius.md, overflow: 'hidden', backgroundColor: color.surfaceAlt },
  pressed: { opacity: 0.8 },
  video: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.xs },
  length: { ...type.bodySm, color: color.text },
  row: { marginHorizontal: -space.lg },
});
