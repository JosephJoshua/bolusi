// What a phone's shown chat notifications have to do with the chats themselves (product-scope.md,
// "Internal chat"): which no longer hold, and what becomes of words typed into one. NODE-SAFE, pure.
import { chatOfNoticeTag } from '@bolusi/schemas';

import { withRead, withDraft, type ChatState } from '../models/chat/state.js';
import { inboxOf } from '../models/chat/view.js';

/** A notification on the phone's screen now, as the system lists it. */
export interface ShownNotice {
  readonly identifier: string;
  readonly title: string | null;
  readonly body: string | null;
  /** What it was sent with; empty for one Android drew itself. */
  readonly data: unknown;
}

const KEPT = 'kept.';

/** Marks the notification that says a reply is kept and not sent. */
export function keptNoticeTag(conversationId: string): string {
  return `${KEPT}${conversationId}`;
}

/** The one that says a reply is kept: about a chat, but no message of it. */
export function saysKept(notice: ShownNotice): boolean {
  return notice.identifier.startsWith(KEPT);
}

/** A notification the app put up itself, by its name. */
export function isOwnNotice(identifier: string): boolean {
  return identifier.startsWith(KEPT) || chatOfNoticeTag(identifier) !== null;
}

/** How expo-notifications names a notification Android drew itself. */
function drawnTag(identifier: string): string | null {
  if (!identifier.startsWith('expo-notifications://foreign_notifications')) return null;
  const tag = /[?&]tag=([^&]*)/.exec(identifier)?.[1];
  return tag === undefined ? null : decodeURIComponent(tag);
}

/** The conversation id and place in it that a chat push carries. */
export function chatPushOf(
  data: unknown,
): { readonly conversationId: string; readonly seq: number | null } | null {
  const { category, params } = (data ?? {}) as {
    readonly category?: unknown;
    readonly params?: { readonly conversationId?: unknown; readonly seq?: unknown } | null;
  };
  if ((category !== 'chat' && category !== 'chatWake') || params == null) return null;
  const { conversationId, seq } = params;
  if (typeof conversationId !== 'string') return null;
  return { conversationId, seq: typeof seq === 'number' ? seq : null };
}

/** The chat a shown notification is about, or null for any other notification. */
export function chatOfNotice(notice: ShownNotice): string | null {
  return (
    chatPushOf(notice.data)?.conversationId ??
    chatOfNoticeTag(drawnTag(notice.identifier) ?? notice.identifier)
  );
}

/** One Android drew from a push while the app was not in front: it has no buttons yet. */
export function drawnBySystem(notice: ShownNotice): boolean {
  return drawnTag(notice.identifier) !== null;
}

/**
 * The shown notifications that say nothing true any more: of a chat with nothing unread (read here
 * or on another device, or its message deleted) or one the person is no longer in, and of a kept
 * reply that was sent since. One newer than what the app has fetched stays.
 */
export function staleNotices(
  shown: readonly ShownNotice[],
  state: ChatState,
): readonly ShownNotice[] {
  const rows = new Map(inboxOf(state).map((row) => [row.conversation.id, row]));
  return shown.filter((notice) => {
    if (saysKept(notice)) {
      return !state.drafts.has(notice.identifier.slice(KEPT.length));
    }
    const conversationId = chatOfNotice(notice);
    if (conversationId === null) return false;
    const row = rows.get(conversationId);
    if (row === undefined) return true;
    const seq = chatPushOf(notice.data)?.seq ?? 0;
    return seq <= row.conversation.lastSeq && row.unread === 0 && !row.marked;
  });
}

/** Words typed into a notification while the app could not send them, after what already waited. */
export function withReplyKept(state: ChatState, conversationId: string, text: string): ChatState {
  const waiting = state.drafts.get(conversationId)?.trimEnd();
  return withDraft(
    state,
    conversationId,
    waiting === undefined || waiting === '' ? text : `${waiting}\n${text}`,
  );
}

/** "Tandai dibaca" on a locked phone: goes out with what waits, up to what was shown. */
export function withNoticeRead(
  state: ChatState,
  conversationId: string,
  throughSeq: number,
  changeId: string,
): ChatState {
  return withRead(state, conversationId, throughSeq, changeId);
}
