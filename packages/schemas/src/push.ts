// The push notification channel-id scheme (api/04-push §4/§5).
//
// ONE definition of how a push category maps to an Android notification channel id, imported by BOTH
// the server (payload composition, `apps/server/src/push/payload.ts`) and the mobile app (channel
// creation, `apps/mobile/src/bootstrap/notifications.ts`). It lives here — the same home this package
// gives the shared locale vocabulary (task 77, 08 §3.2) — so the two sides derive the id from one
// source and cannot drift (CLAUDE.md §2.8).
//
// WHY IT MATTERS: Android routes a delivered notification by EXACT `channelId`. A push whose
// `channelId` names a channel the device never created lands on a default channel, bypassing the
// per-category importance the user set in the OS notification settings — silently un-muting a
// category the user muted (api/04-push §5). The server `channelId` for a visible category must equal
// the mobile-created channel id byte for byte; deriving both through this function is what guarantees
// it (task 107). `sync` is data-only (api/04-push §3) and carries no `channelId` — only VISIBLE
// categories get a channel.

/**
 * The Android notification channel id for a visible push category: `bolusi.<category>` (api/04-push
 * §4/§5). The server sets this as the push `channelId`; the mobile app creates the channel under the
 * SAME id. The template-literal return type keeps the id a compile-time literal at every call site.
 */
export function pushChannelId<C extends string>(category: C): `bolusi.${C}` {
  return `bolusi.${category}`;
}

/**
 * What pops up over the screen with its sound: a message or a task in Chat, a request waiting for a
 * decision, and a reminder the person asked for. Everything else arrives quietly in the list.
 */
export const URGENT_PUSH_CATEGORIES = ['chat', 'approval', 'reminder'] as const;
export type UrgentPushCategory = (typeof URGENT_PUSH_CATEGORIES)[number];

export function isUrgentPush(category: string): category is UrgentPushCategory {
  return URGENT_PUSH_CATEGORIES.some((urgent) => urgent === category);
}

/** "Nada pesan": the phone's own sound, one of the app's, or none (it still vibrates). */
export const CHAT_TONES = ['phone', 'ting', 'tetes', 'denting', 'ketuk', 'silent'] as const;
export type ChatTone = (typeof CHAT_TONES)[number];

/** The sound file the app carries for a tone (apps/mobile/assets/sounds); null for the two others. */
export function chatToneFile(tone: ChatTone): string | null {
  return tone === 'phone' || tone === 'silent' ? null : `chat_${tone}.wav`;
}

/**
 * The channel a phone that reports its tone shows a category on. Android fixes a channel's
 * importance and sound when it is made, so what pops up has its own id, apart from the quiet
 * `pushChannelId` it replaced, and each chat tone is a channel of its own.
 */
export function phoneChannelId(category: string, tone: ChatTone): string {
  if (category === 'chat') return `bolusi.chat.${tone}`;
  return isUrgentPush(category) ? `bolusi.${category}.popup` : pushChannelId(category);
}

/**
 * What marks the one notification a chat has on a phone, so a newer message takes its place and the
 * app can take it away once the chat is read.
 */
export function chatNoticeTag(conversationId: string): string {
  return `chat.${conversationId}`;
}

/** The chat a notification's tag or identifier stands for, or null for any other notification. */
export function chatOfNoticeTag(tag: string): string | null {
  return /^chat\.([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/.exec(tag)?.[1] ?? null;
}

/** The actions under a chat message on someone's own phone (expo-notifications category id). */
export const CHAT_ACTIONS = 'chat_message';
