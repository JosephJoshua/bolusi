// What the person did in a chat that the server turned down and no line of the chat shows: a
// message rewritten or deleted, a group made or changed, or a message to a chat they are not in.
// Said on the screen, one at a time, until the person has read it. A refused message in a chat they
// see says so on its own line (view.ts).
import { t } from '@bolusi/i18n';
import { CHAT_TOPS_MAX, type ChatChange, type ChatRefusal } from '@bolusi/schemas';

import type { ChatState } from './state.js';
import { conversationsOf, heldMessage } from './view.js';
import { conversationTitle, refusalText, saidOf, type ChatNames } from './words.js';

export interface ChatRefusedNotice {
  /** What leaves the outbox once the person has read this. */
  readonly changeId: string;
  /** The chat it is about, where the device knows it. */
  readonly conversationId: string | null;
  readonly text: string;
  /** The words the person wrote, whole, for them to copy before this is gone; null when none. */
  readonly copy: string | null;
}

/** The longest stretch of a message a notice quotes. */
const QUOTE_MAX = 60;

function quoted(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  const letters = [...line];
  if (letters.length <= QUOTE_MAX) return line;
  // Up to the last whole word that fits; a single longer word is cut where it must be.
  const start = letters.slice(0, QUOTE_MAX + 1).join('');
  const end = start.lastIndexOf(' ');
  const kept = end > 0 ? start.slice(0, end) : letters.slice(0, QUOTE_MAX).join('');
  return `${kept.replace(/[\s,.;:]+$/, '')}…`;
}

function noticeOf(
  state: ChatState,
  names: ChatNames,
  change: ChatChange,
  refused: ChatRefusal,
  title: string | null,
): Omit<ChatRefusedNotice, 'changeId' | 'copy'> | null {
  const conversations = conversationsOf(state);
  const person = (userId: string): string => names.person(userId) ?? '…';
  const titleOf = (id: string): string => {
    const conversation = conversations.get(id);
    return conversation === undefined
      ? (title ?? '…')
      : conversationTitle(conversation, state.userId, names);
  };
  const about = (
    conversationId: string | null,
    what: string,
    reason: string = refusalText(refused),
  ) => ({
    conversationId,
    text: `${what} ${reason}`,
  });
  // Of a message named by the change, not of one that was answered.
  const goneText = refusalText(refused === 'notFound' ? 'deleted' : refused);
  switch (change.type) {
    case 'message.edit':
    case 'message.delete': {
      const message = [...state.messages.values()]
        .flat()
        .find((held) => held.id === change.messageId);
      const file = message?.media.find((item) => item.kind === 'file');
      const said =
        change.type === 'message.edit'
          ? change.body
          : message === undefined
            ? ''
            : saidOf(
                message.body,
                message.media.filter((item) => item.kind === 'image').length,
                message.media.some((item) => item.kind === 'audio'),
                message.media.some((item) => item.kind === 'video'),
                file?.kind === 'file' ? file.name : null,
                message.card,
                message.location !== null,
              );
      const what =
        change.type === 'message.edit'
          ? t('auth.chat.notDone.edit', { text: quoted(said) })
          : said === ''
            ? t('auth.chat.notDone.deletePlain')
            : t('auth.chat.notDone.delete', { text: quoted(said) });
      return {
        conversationId: message?.conversationId ?? null,
        text: `${what} ${goneText}`,
      };
    }
    case 'group.create':
      return about(change.conversationId, t('auth.chat.notDone.create', { title: change.title }));
    case 'group.rename':
      return about(change.conversationId, t('auth.chat.notDone.rename', { title: change.title }));
    case 'members.add':
      return about(
        change.conversationId,
        t('auth.chat.notDone.add', {
          names: change.userIds.map(person).join(', '),
          title: titleOf(change.conversationId),
        }),
      );
    case 'members.remove':
      return about(
        change.conversationId,
        change.userId === state.userId
          ? t('auth.chat.notDone.leave', { title: titleOf(change.conversationId) })
          : t('auth.chat.notDone.remove', {
              name: person(change.userId),
              title: titleOf(change.conversationId),
            }),
      );
    case 'members.admin': {
      const title = titleOf(change.conversationId);
      const mayChange = conversations
        .get(change.conversationId)
        ?.members.some((member) => member.userId === state.userId && member.admin);
      // An admin still, so they may: this was the group's last one, another having gone meanwhile.
      if (refused === 'notAllowed' && !change.admin && mayChange === true) {
        return about(
          change.conversationId,
          change.userId === state.userId
            ? t('auth.chat.notDone.stillAdmin', { title })
            : t('auth.chat.notDone.admin', { name: person(change.userId), title }),
          t('auth.chat.notDone.lastAdmin'),
        );
      }
      return about(
        change.conversationId,
        t('auth.chat.notDone.admin', { name: person(change.userId), title }),
      );
    }
    case 'direct.open':
      return {
        conversationId: null,
        text: `${t('auth.chat.notDone.open', { name: person(change.peerId) })} ${refusalText(refused)}`,
      };
    case 'message.send': {
      if (conversations.has(change.conversationId)) return null;
      const file = change.media.find((item) => item.kind === 'file');
      const said = saidOf(
        change.body,
        change.media.filter((item) => item.kind === 'image').length,
        change.media.some((item) => item.kind === 'audio'),
        change.media.some((item) => item.kind === 'video'),
        file?.kind === 'file' ? file.name : null,
        change.card === null ? null : { ...change.card, storeId: null },
        change.location !== null,
      );
      return {
        conversationId: change.conversationId,
        text:
          title === null
            ? t('auth.chat.notDone.sendPlain', { text: quoted(said) })
            : t('auth.chat.notDone.send', { text: quoted(said), title }),
      };
    }
    case 'task.set': {
      const message = heldMessage(state, change.messageId);
      const task = message?.task ?? null;
      return about(
        message?.conversationId ?? null,
        t('auth.chat.notDone.task', { name: person(change.assigneeId) }),
        // Someone else was first: one message is one task, theirs to change.
        refused === 'notAllowed' && task !== null && task.createdBy !== state.userId
          ? t('auth.chat.notDone.taskTaken', { name: person(task.createdBy) })
          : goneText,
      );
    }
    // Another device of the person's filled the last place meanwhile.
    case 'top':
      return {
        conversationId: change.conversationId,
        text: t('auth.chat.notDone.top', {
          title: titleOf(change.conversationId),
          count: CHAT_TOPS_MAX,
        }),
      };
    // Nobody needs to know these were refused: they leave the outbox by themselves (state.ts).
    case 'message.ack':
    case 'message.react':
    case 'message.pin':
    case 'message.star':
    case 'unread':
    case 'task.done':
    case 'task.remove':
    case 'mute':
    case 'read':
      return null;
  }
}

/** A sentence that ends in quoted words with a stop of their own takes no second one. */
const oneStop = (text: string): string => text.replace(/([.!?…]”)\./g, '$1');

/**
 * The refused changes to tell the person of, oldest first, then the chats that closed for them; of
 * one chat only when it is given.
 */
export function refusedNotices(
  state: ChatState,
  names: ChatNames,
  conversationId?: string,
): readonly ChatRefusedNotice[] {
  const refusals = state.outbox.flatMap(({ change, refused, title }) => {
    if (refused === null) return [];
    const notice = noticeOf(state, names, change, refused, title);
    if (notice === null) return [];
    if (conversationId !== undefined && notice.conversationId !== conversationId) return [];
    const wrote = change.type === 'message.send' || change.type === 'message.edit';
    const copy = wrote && change.body.trim() !== '' ? change.body : null;
    return [{ changeId: change.changeId, copy, ...notice, text: oneStop(notice.text) }];
  });
  const closed = state.closed.flatMap(({ conversationId: id, title, draft, files }) =>
    conversationId !== undefined && id !== conversationId
      ? []
      : [
          {
            changeId: id,
            conversationId: id,
            copy: draft,
            text: [
              title === null
                ? t('auth.chat.notDone.closedPlain')
                : t('auth.chat.notDone.closed', { title }),
              draft === null
                ? null
                : oneStop(t('auth.chat.notDone.closedDraft', { text: quoted(draft) })),
              files === null
                ? null
                : t('auth.chat.notDone.closedFiles', {
                    what: saidOf(
                      '',
                      files.photos.length,
                      false,
                      files.video !== null,
                      files.file?.name ?? null,
                      null,
                      false,
                    ),
                  }),
            ]
              .filter((part) => part !== null)
              .join(' '),
          },
        ],
  );
  return [...refusals, ...closed];
}
