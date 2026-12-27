// "Foto, video, dan file" on the PC and the web: what one conversation holds beside its words, month
// by month. Photos and videos are a grid, files and links a list, and each opens the conversation at
// its message.
import type { ChatController } from '@bolusi/device/bootstrap/chat';
import { hasMedia, mediaMonths, type ChatMediaItem } from '@bolusi/device/models/chat/media';
import { namesOf } from '@bolusi/device/models/chat/rules';
import { heldFinds } from '@bolusi/device/models/chat/search';
import type { ChatState } from '@bolusi/device/models/chat/state';
import { fileSize, voiceLength } from '@bolusi/device/models/chat/words';
import { t } from '@bolusi/i18n';
import {
  useStaffChatMedia,
  type StaffChatMediaVisit,
  type ThumbnailLoader,
} from '@bolusi/modules/screen-kit';
import type { ChatSearchAsk } from '@bolusi/schemas';
import { Button, Dialog, Segmented, Spinner, StatePanel } from '@bolusi/ui-web';
import { ChevronRight, CircleAlert, FileText, Image, Link, Play } from 'lucide-react';
import { useCallback, useMemo, useRef } from 'react';

import { PhotoOf } from './parts.js';

const TEST_ID = 'desktop.chat.media';
const EMPTY = {
  media: { label: 'auth.chat.kept.none.media', icon: Image },
  file: { label: 'auth.chat.kept.none.file', icon: FileText },
  link: { label: 'auth.chat.kept.none.link', icon: Link },
} as const;
const FOCUS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';

export function ChatMediaDialog({
  controller,
  state,
  visit,
  now,
  loadPhoto,
  onClose,
  onOpen,
}: {
  readonly controller: ChatController;
  readonly state: ChatState;
  readonly visit: StaffChatMediaVisit;
  readonly now: number;
  readonly loadPhoto: ThumbnailLoader | undefined;
  readonly onClose: () => void;
  readonly onOpen: (messageId: string) => void;
}): React.JSX.Element {
  const stateNow = useRef(state);
  stateNow.current = state;
  const media = useStaffChatMedia({
    visit,
    search: controller.search,
    held: useCallback((ask: ChatSearchAsk) => heldFinds(stateNow.current, ask), []),
    shows: hasMedia,
  });
  const { tab, stage, messages } = media;
  const months = useMemo(
    () => mediaMonths(messages, tab, state, namesOf(state), t('auth.chat.you'), now),
    [messages, now, state, tab],
  );
  return (
    <Dialog
      open
      onRequestClose={onClose}
      title={t('auth.chat.kept.open')}
      closeLabel={t('core.action.close')}
      size="lg"
      testId={TEST_ID}
    >
      <div className="flex min-h-80 flex-col gap-3">
        <div>
          <Segmented
            label={t('auth.chat.kept.open')}
            options={[
              { value: 'media', label: t('auth.chat.kept.tab.media') },
              { value: 'file', label: t('auth.chat.kept.tab.file') },
              { value: 'link', label: t('auth.chat.kept.tab.link') },
            ]}
            value={tab}
            onChange={media.setTab}
            testId={`${TEST_ID}.tab`}
          />
        </div>
        {stage === 'held' ? (
          <p className="text-small text-text-muted">{t('auth.chat.find.held')}</p>
        ) : null}
        {stage === 'loading' ? (
          <div className="flex flex-1 items-center justify-center">
            <Spinner size={24} />
          </div>
        ) : stage === 'failed' ? (
          <StatePanel
            icon={CircleAlert}
            title={t('auth.chat.kept.failed')}
            hint={t('auth.chat.kept.failedHint')}
            action={
              <Button
                label={t('core.action.retry')}
                variant="secondary"
                onClick={media.retry}
                data-testid={`${TEST_ID}.retry`}
              />
            }
            testId={`${TEST_ID}.failed`}
          />
        ) : months.length === 0 ? (
          <StatePanel
            icon={EMPTY[tab].icon}
            title={t(EMPTY[tab].label)}
            testId={`${TEST_ID}.empty`}
          />
        ) : (
          months.map((month) => (
            <section key={month.key} className="flex flex-col gap-2">
              <h3 className="text-body font-semibold text-text">{month.title}</h3>
              {tab === 'media' ? (
                <ul className="grid grid-cols-[repeat(auto-fill,minmax(110px,1fr))] gap-2">
                  {month.items.map((item) => (
                    <li key={item.key} className="aspect-square">
                      <Tile item={item} load={loadPhoto} onOpen={onOpen} />
                    </li>
                  ))}
                </ul>
              ) : (
                <ul className="-mx-2 flex flex-col">
                  {month.items.map((item) => (
                    <li key={item.key}>
                      <ItemRow item={item} onOpen={onOpen} />
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))
        )}
        {media.hasMore ? (
          <div className="flex justify-center">
            <Button
              label={t('auth.chat.kept.more')}
              variant="secondary"
              onClick={media.more}
              disabled={media.loadingMore}
              data-testid={`${TEST_ID}.more`}
            />
          </div>
        ) : null}
      </div>
    </Dialog>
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
  const { holds, author, time } = item;
  const what = t(holds.kind === 'video' ? 'auth.chat.video.name' : 'auth.chat.photo.one');
  return (
    <button
      type="button"
      aria-label={`${what}, ${author}, ${time}`}
      onClick={() => onOpen(item.messageId)}
      className={`flex size-full cursor-pointer flex-col items-center justify-center gap-1 overflow-hidden rounded-md bg-surface-alt text-small text-text hover:opacity-90 ${FOCUS}`}
      data-testid={`${TEST_ID}.tile`}
    >
      {holds.kind === 'photo' && load !== undefined ? (
        <PhotoOf
          photo={holds.photo}
          load={load}
          alt={`${author}, ${time}`}
          arriving={holds.arriving}
          lost={holds.lost}
        />
      ) : holds.kind === 'video' ? (
        <>
          <Play size={20} aria-hidden className="text-primary" />
          {holds.video.durationMs === null ? null : voiceLength(holds.video.durationMs)}
        </>
      ) : null}
    </button>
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
  const Mark = file === null ? Link : FileText;
  return (
    <button
      type="button"
      onClick={() => onOpen(item.messageId)}
      className={`flex min-h-12 w-full cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 text-left hover:bg-surface-alt ${FOCUS}`}
      data-testid={`${TEST_ID}.row`}
    >
      <Mark size={20} aria-hidden className="shrink-0 text-primary" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-body font-semibold break-words text-text">
          {file?.name ?? (holds.kind === 'link' ? holds.text : '')}
        </span>
        <span className="text-small text-text-muted">
          {[file === null ? null : fileSize(file.sizeBytes), author, time]
            .filter((part) => part !== null)
            .join(' · ')}
        </span>
      </span>
      <ChevronRight size={16} aria-hidden className="shrink-0 text-text-muted" />
    </button>
  );
}
