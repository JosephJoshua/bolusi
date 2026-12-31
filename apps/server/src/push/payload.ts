// Push payload composition + the frozen v0 payload shape (api/04-push §4).
//
// THE ONE PLACE a push payload is built server-side. Every category is composed here and nowhere
// else, which is what makes the SEC-RT-03 audit total: `zComposedPush` (below) validates the output
// of these composers against api/04 §4's shape, and the test suite proves a payload that smuggles a
// business value (amount, name, note body) fails it. A push is NEVER a data plane (api/04 §1, §9):
// `data.params` carries entity ids ONLY, and title/body are generic, localized sentences pulled from
// the shared `@bolusi/i18n` `push.*` catalog — never a literal here (07-i18n §8). Because the
// composers take only a category + entity id + locale, a business value is STRUCTURALLY unable to
// enter the payload; the audit schema is the backstop that keeps it that way. The one exception is
// a chat message on someone's own phone (`composeChatWords`), which the fanout alone decides.
//
// LOCALE: title/body render in the recipient's last-synced `user_prefs.locale` (07-i18n §1.1, §8),
// fallback `id` — the compose functions take a resolved `Locale`, never an `Accept-Language` header
// (07-i18n §9: the server never negotiates locale). Locale resolution from a projection row lives in
// `resolveLocale` below so the fanout can pass what it read.
import { DEFAULT_LOCALE, isLocale, type Locale, type TranslationKey } from '@bolusi/i18n';
import { REACHED_WORDS, type Reached, type ReachedKind } from '@bolusi/modules/reached';
import { pushChannelId } from '@bolusi/schemas';
import { z } from 'zod';

import { serverWords } from '../words.js';

/** v0 category set (api/04-push §3). Closed — new categories are additive `/v1` changes. */
export const PUSH_CATEGORIES = [
  'sync',
  'conflict',
  'device',
  'summary',
  'approval',
  'part',
  'price',
  'work',
  'order',
  'booking',
  'reorder',
  'ahead',
  'messages',
  'chat',
  'reminder',
] as const;

/**
 * `data` blocks per category (api/04-push §4). `sync` is data-only: `{ category }` and nothing else
 * — no `route`, no `params`. `conflict`/`device` carry a deep-link route key + entity ids ONLY.
 */
export type SyncPushData = { readonly category: 'sync' };
export type ConflictPushData = {
  readonly category: 'conflict';
  readonly route: 'conflicts';
  /** `storeId`: the conflict's store; absent for one about the whole business. */
  readonly params: { readonly conflictId: string; readonly storeId?: string };
};
export type DevicePushData = {
  readonly category: 'device';
  readonly route: 'devices';
  readonly params: { readonly deviceId: string };
};
/** The evening summary is ready: opens Tanya AI on that store day. A date, never a figure. */
export type SummaryPushData = {
  readonly category: 'summary';
  readonly route: 'summary';
  readonly params: { readonly day: string };
};

/** A request waits for the recipient's decision: opens Perlu dicek on it. Its id, never what is asked. */
export type ApprovalPushData = {
  readonly category: 'approval';
  readonly route: 'approvals';
  readonly params: { readonly requestId: string; readonly storeId: string };
};

/** A request the recipient made was answered: opens what it was about. Its id, never the answer. */
export type AnswerPushData = {
  readonly category: 'approval';
  readonly route: 'answers';
  readonly params: { readonly requestId: string; readonly storeId: string };
};

/** The part a servisan waited for came into its store: opens that servisan. Its id, never the part. */
export type PartPushData = {
  readonly category: 'part';
  readonly route: 'servisan';
  readonly params: { readonly ticketId: string; readonly storeId: string };
};

/** A customer agreed to or declined a price change on their status page: opens that servisan. */
export type PricePushData = {
  readonly category: 'price';
  readonly route: 'servisan';
  readonly params: { readonly ticketId: string; readonly storeId: string };
};

/**
 * Work reached the recipient (modules `reached.ts`): opens the servisan, the list of phones other
 * stores sent here, the Kiriman, the Permintaan, or Absen for a clock out they forgot. Its id, never whose phone or which goods.
 */
export type WorkPushData =
  | {
      readonly category: 'work';
      readonly route: 'servisan';
      readonly params: { readonly ticketId: string; readonly storeId: string };
    }
  | {
      readonly category: 'work';
      readonly route: 'phones' | 'clock';
      readonly params: { readonly storeId: string };
    }
  | {
      readonly category: 'work';
      readonly route: 'transfers';
      readonly params: { readonly transferId: string; readonly storeId: string };
    }
  | {
      readonly category: 'work';
      readonly route: 'stockRequests';
      readonly params: { readonly requestId: string; readonly storeId: string };
    };

/**
 * A reseller ordered from their link, or agreed to the store's penawaran: opens it in Pesanan. Its
 * id, never what was ordered.
 */
export type OrderPushData = {
  readonly category: 'order';
  readonly route: 'quotes';
  readonly params: { readonly quoteId: string; readonly storeId: string };
};

/** A customer asked for a booking on the store's page: opens it in Janji servis. Its id only. */
export type BookingPushData = {
  readonly category: 'booking';
  readonly route: 'bookings';
  readonly params: { readonly bookingId: string; readonly storeId: string };
};

/**
 * Parts of a store will run out before a new order could arrive: opens that store's Perlu dipesan.
 * The store's id, never a part or a number.
 */
export type ReorderPushData = {
  readonly category: 'reorder';
  readonly route: 'reorder';
  readonly params: { readonly storeId: string };
};

/**
 * The owners' money: it is expected to run short (opens Perkiraan uang), or last month's PPh final is
 * to be paid (opens Pajak). Never an amount.
 */
export type AheadPushData = {
  readonly category: 'ahead';
  readonly route: 'ahead' | 'tax';
  readonly params: Readonly<Record<string, never>>;
};

/**
 * A store's automatic WhatsApp messages used most or all of their monthly limit (opens their
 * settings of that store), or its number stopped sending (opens the number). The store's id, never
 * an amount.
 */
export type MessagesPushData = {
  readonly category: 'messages';
  readonly route: 'messages' | 'whatsAppNumber';
  readonly params: { readonly storeId: string };
};

/**
 * A new message waits in a chat: opens that conversation. `seq` is where the message stands in it,
 * said only to someone's own phone, so "Tandai dibaca" there reads no further than what it showed.
 */
export type ChatPushData = {
  readonly category: 'chat';
  readonly route: 'chat';
  readonly params: { readonly conversationId: string; readonly seq?: number };
};

/**
 * Unseen by the person, to someone's own Android phone: the app puts "Balas" and "Tandai dibaca"
 * under the chat's notification (`actions`; Android draws a sent one without buttons), or takes it
 * away once the chat was read elsewhere or its message deleted (`clear`).
 */
export type ChatWakePushData = {
  readonly category: 'chatWake';
  /** `clear`: read up to `seq`. `gone`: the message at `seq` was deleted. */
  readonly want: 'actions' | 'clear' | 'gone';
  readonly params: { readonly conversationId: string; readonly seq: number };
};

/** A reminder of the person's came: opens it in Tanya AI. Its conversation's id, never what it says. */
export type ReminderPushData = {
  readonly category: 'reminder';
  readonly route: 'assistant';
  readonly params: { readonly conversationId: string };
};

/**
 * A composed push MINUS the recipient token (`to`), which the fanout attaches per device. `sync` is
 * data-only — no `title`, `body`, or `channelId`; the visible categories carry all three, and
 * `channelId` is `bolusi.<category>` — the shared `pushChannelId` scheme (`@bolusi/schemas`) the
 * mobile app also creates its Android channels under, so a delivered notification always routes to
 * the channel the user can mute (api/04-push §4/§5; task 107). A phone that reported its chat tone
 * has newer channels for what pops up; the fanout names those in `OutgoingPush.show`.
 */
export type ComposedPush =
  | { readonly data: SyncPushData | ChatWakePushData }
  | {
      readonly data: ConflictPushData;
      readonly title: string;
      readonly body: string;
      readonly channelId: 'bolusi.conflict';
    }
  | {
      readonly data: DevicePushData;
      readonly title: string;
      readonly body: string;
      readonly channelId: 'bolusi.device';
    }
  | {
      readonly data: SummaryPushData;
      readonly title: string;
      readonly body: string;
      readonly channelId: 'bolusi.summary';
    }
  | {
      readonly data: ApprovalPushData | AnswerPushData;
      readonly title: string;
      readonly body: string;
      readonly channelId: 'bolusi.approval';
    }
  | {
      readonly data: PartPushData;
      readonly title: string;
      readonly body: string;
      readonly channelId: 'bolusi.part';
    }
  | {
      readonly data: PricePushData;
      readonly title: string;
      readonly body: string;
      readonly channelId: 'bolusi.price';
    }
  | {
      readonly data: WorkPushData;
      readonly title: string;
      readonly body: string;
      readonly channelId: 'bolusi.work';
    }
  | {
      readonly data: OrderPushData;
      readonly title: string;
      readonly body: string;
      readonly channelId: 'bolusi.order';
    }
  | {
      readonly data: BookingPushData;
      readonly title: string;
      readonly body: string;
      readonly channelId: 'bolusi.booking';
    }
  | {
      readonly data: ReorderPushData;
      readonly title: string;
      readonly body: string;
      readonly channelId: 'bolusi.reorder';
    }
  | {
      readonly data: AheadPushData;
      readonly title: string;
      readonly body: string;
      readonly channelId: 'bolusi.ahead';
    }
  | {
      readonly data: MessagesPushData;
      readonly title: string;
      readonly body: string;
      readonly channelId: 'bolusi.messages';
    }
  | {
      readonly data: ChatPushData;
      readonly title: string;
      readonly body: string;
      readonly channelId: 'bolusi.chat';
    }
  | {
      readonly data: ReminderPushData;
      readonly title: string;
      readonly body: string;
      readonly channelId: 'bolusi.reminder';
    };

/** A composed push addressed to a device — what the `PushPort` sends. Carries `deviceId` so tickets
 *  and receipts can be mapped back to a row for invalidation (§8); `deviceId` is NOT serialized to
 *  the wire (the sender strips it). */
export interface OutgoingPush {
  readonly to: string;
  readonly deviceId: string;
  readonly push: ComposedPush;
  /** A browser's subscription (web-push.ts): the push goes to its push service, not to Expo. */
  readonly web?: {
    readonly endpoint: string;
    readonly p256dh: string;
    readonly auth: string;
  };
  /** How a phone shows it; absent for a browser and for what is not shown. */
  readonly show?: PhoneShow;
  /**
   * What goes instead when the first try failed. Who may read a message's words was decided for
   * that try; by a later one they may have signed out, so it says only that one waits.
   */
  readonly retry?: ComposedPush;
}

/** The parts of a notification that are not its words (Expo push message fields). */
export interface PhoneShow {
  readonly channelId: string;
  /** Pops up over the screen, and wakes a sleeping Android phone. */
  readonly urgent: boolean;
  /** An iPhone's sound: `default`, a file of the app's, or null for none. */
  readonly sound: string | null;
  /** An iPhone's number on the icon. */
  readonly badge?: number;
  /** One notification at a time carries it: a newer one takes its place. */
  readonly tag?: string;
  /** The actions under it, on an iPhone. */
  readonly actions?: string;
}

// ── The SEC-RT-03 audit schema (api/04-push §4; security-guide §9.2) ─────────────────────────────
// Strict discriminated union: any extra key, missing key, or business-data smuggle FAILS. This is
// the schema every composed push is validated against; the audit test runs it over the output of
// the composers below and over hostile fixtures.
const zSyncData = z.strictObject({ category: z.literal('sync') });
const zConflictData = z.strictObject({
  category: z.literal('conflict'),
  route: z.literal('conflicts'),
  params: z.strictObject({ conflictId: z.uuid(), storeId: z.uuid().optional() }),
});
const zDeviceData = z.strictObject({
  category: z.literal('device'),
  route: z.literal('devices'),
  params: z.strictObject({ deviceId: z.uuid() }),
});
const zSummaryData = z.strictObject({
  category: z.literal('summary'),
  route: z.literal('summary'),
  params: z.strictObject({ day: z.iso.date() }),
});
const zApprovalData = z.discriminatedUnion('route', [
  z.strictObject({
    category: z.literal('approval'),
    route: z.literal('approvals'),
    params: z.strictObject({ requestId: z.uuid(), storeId: z.uuid() }),
  }),
  z.strictObject({
    category: z.literal('approval'),
    route: z.literal('answers'),
    params: z.strictObject({ requestId: z.uuid(), storeId: z.uuid() }),
  }),
]);

const zPartData = z.strictObject({
  category: z.literal('part'),
  route: z.literal('servisan'),
  params: z.strictObject({ ticketId: z.uuid(), storeId: z.uuid() }),
});

const zPriceData = z.strictObject({
  category: z.literal('price'),
  route: z.literal('servisan'),
  params: z.strictObject({ ticketId: z.uuid(), storeId: z.uuid() }),
});

const zWorkData = z.discriminatedUnion('route', [
  z.strictObject({
    category: z.literal('work'),
    route: z.literal('servisan'),
    params: z.strictObject({ ticketId: z.uuid(), storeId: z.uuid() }),
  }),
  z.strictObject({
    category: z.literal('work'),
    route: z.enum(['phones', 'clock']),
    params: z.strictObject({ storeId: z.uuid() }),
  }),
  z.strictObject({
    category: z.literal('work'),
    route: z.literal('transfers'),
    params: z.strictObject({ transferId: z.uuid(), storeId: z.uuid() }),
  }),
  z.strictObject({
    category: z.literal('work'),
    route: z.literal('stockRequests'),
    params: z.strictObject({ requestId: z.uuid(), storeId: z.uuid() }),
  }),
]);

const zOrderData = z.strictObject({
  category: z.literal('order'),
  route: z.literal('quotes'),
  params: z.strictObject({ quoteId: z.uuid(), storeId: z.uuid() }),
});

const zBookingData = z.strictObject({
  category: z.literal('booking'),
  route: z.literal('bookings'),
  params: z.strictObject({ bookingId: z.uuid(), storeId: z.uuid() }),
});

const zReorderData = z.strictObject({
  category: z.literal('reorder'),
  route: z.literal('reorder'),
  params: z.strictObject({ storeId: z.uuid() }),
});

const zAheadData = z.strictObject({
  category: z.literal('ahead'),
  route: z.enum(['ahead', 'tax']),
  params: z.strictObject({}),
});

const zMessagesData = z.strictObject({
  category: z.literal('messages'),
  route: z.enum(['messages', 'whatsAppNumber']),
  params: z.strictObject({ storeId: z.uuid() }),
});

const zChatData = z.strictObject({
  category: z.literal('chat'),
  route: z.literal('chat'),
  params: z.strictObject({ conversationId: z.uuid(), seq: z.int().optional() }),
});

const zChatWakeData = z.strictObject({
  category: z.literal('chatWake'),
  want: z.enum(['actions', 'clear', 'gone']),
  params: z.strictObject({ conversationId: z.uuid(), seq: z.int() }),
});

const zReminderData = z.strictObject({
  category: z.literal('reminder'),
  route: z.literal('assistant'),
  params: z.strictObject({ conversationId: z.uuid() }),
});

export const zComposedPush = z.discriminatedUnion('__kind', [
  z.strictObject({ __kind: z.literal('sync'), data: zSyncData }),
  z.strictObject({ __kind: z.literal('chatWake'), data: zChatWakeData }),
  z.strictObject({
    __kind: z.literal('conflict'),
    data: zConflictData,
    title: z.string().min(1),
    body: z.string().min(1),
    channelId: z.literal('bolusi.conflict'),
  }),
  z.strictObject({
    __kind: z.literal('device'),
    data: zDeviceData,
    title: z.string().min(1),
    body: z.string().min(1),
    channelId: z.literal('bolusi.device'),
  }),
  z.strictObject({
    __kind: z.literal('summary'),
    data: zSummaryData,
    title: z.string().min(1),
    body: z.string().min(1),
    channelId: z.literal('bolusi.summary'),
  }),
  z.strictObject({
    __kind: z.literal('approval'),
    data: zApprovalData,
    title: z.string().min(1),
    body: z.string().min(1),
    channelId: z.literal('bolusi.approval'),
  }),
  z.strictObject({
    __kind: z.literal('part'),
    data: zPartData,
    title: z.string().min(1),
    body: z.string().min(1),
    channelId: z.literal('bolusi.part'),
  }),
  z.strictObject({
    __kind: z.literal('price'),
    data: zPriceData,
    title: z.string().min(1),
    body: z.string().min(1),
    channelId: z.literal('bolusi.price'),
  }),
  z.strictObject({
    __kind: z.literal('work'),
    data: zWorkData,
    title: z.string().min(1),
    body: z.string().min(1),
    channelId: z.literal('bolusi.work'),
  }),
  z.strictObject({
    __kind: z.literal('order'),
    data: zOrderData,
    title: z.string().min(1),
    body: z.string().min(1),
    channelId: z.literal('bolusi.order'),
  }),
  z.strictObject({
    __kind: z.literal('booking'),
    data: zBookingData,
    title: z.string().min(1),
    body: z.string().min(1),
    channelId: z.literal('bolusi.booking'),
  }),
  z.strictObject({
    __kind: z.literal('reorder'),
    data: zReorderData,
    title: z.string().min(1),
    body: z.string().min(1),
    channelId: z.literal('bolusi.reorder'),
  }),
  z.strictObject({
    __kind: z.literal('ahead'),
    data: zAheadData,
    title: z.string().min(1),
    body: z.string().min(1),
    channelId: z.literal('bolusi.ahead'),
  }),
  z.strictObject({
    __kind: z.literal('messages'),
    data: zMessagesData,
    title: z.string().min(1),
    body: z.string().min(1),
    channelId: z.literal('bolusi.messages'),
  }),
  z.strictObject({
    __kind: z.literal('chat'),
    data: zChatData,
    title: z.string().min(1),
    body: z.string().min(1),
    channelId: z.literal('bolusi.chat'),
  }),
  z.strictObject({
    __kind: z.literal('reminder'),
    data: zReminderData,
    title: z.string().min(1),
    body: z.string().min(1),
    channelId: z.literal('bolusi.reminder'),
  }),
]);

/** Tag a `ComposedPush` with its discriminant for the audit schema. Kept out of `ComposedPush`
 *  itself so the wire payload never carries an internal `__kind`. */
export function auditView(push: ComposedPush): Record<string, unknown> {
  return { __kind: push.data.category, ...push };
}

/** Validate a composed push against api/04 §4 (SEC-RT-03). Returns the Zod result. */
export function validateComposedPush(
  push: ComposedPush,
): ReturnType<typeof zComposedPush.safeParse> {
  return zComposedPush.safeParse(auditView(push));
}

// ── Locale resolution ────────────────────────────────────────────────────────────────────────────

/**
 * Resolve a `user_prefs` row's `locale` to a `Locale` (07-i18n §8). A null user_id, a missing row,
 * or a value outside the vocabulary all fall back to `DEFAULT_LOCALE` (`id`) — the recipient sees
 * Indonesian, never a raw key or a crash.
 */
export function resolveLocale(row: { readonly locale: string } | undefined): Locale {
  if (row !== undefined && isLocale(row.locale)) return row.locale;
  return DEFAULT_LOCALE;
}

// ── Composition ────────────────────────────────────────────────────────────────────────────────

/** Render a `push.*` catalog key in a specific locale WITHOUT mutating the global active locale —
 *  the server renders for many recipients concurrently, so `setLocale`+`t` would race. i18next's
 *  per-call `{ lng }` override is stateless. Keys are the typed union, so a typo is a compile error;
 *  the string itself never appears literally here (07-i18n §8). */
function pushString(locale: Locale, key: TranslationKey): string {
  return serverWords().t(key, { lng: locale });
}

/** `sync` — data-only wake (api/04-push §3/§4). No title, body, route, params, or channel. */
export function composeSync(): ComposedPush {
  return { data: { category: 'sync' } };
}

/** `conflict` — visible; title/body from `push.conflict.*`, deep link to the conflict (api/04 §4).
 *  `channelId` derives from the shared `pushChannelId` scheme so it matches the mobile channel (107). */
export function composeConflict(
  conflictId: string,
  storeId: string | null,
  locale: Locale,
): ComposedPush {
  return {
    data: {
      category: 'conflict',
      route: 'conflicts',
      params: { conflictId, ...(storeId === null ? {} : { storeId }) },
    },
    title: pushString(locale, 'push.conflict.title'),
    body: pushString(locale, 'push.conflict.body'),
    channelId: pushChannelId('conflict'),
  };
}

/** `device` — visible; title/body from `push.device.*`, deep link to the device (api/04 §4).
 *  `channelId` derives from the shared `pushChannelId` scheme so it matches the mobile channel (107). */
export function composeDevice(deviceId: string, locale: Locale): ComposedPush {
  return {
    data: { category: 'device', route: 'devices', params: { deviceId } },
    title: pushString(locale, 'push.device.title'),
    body: pushString(locale, 'push.device.body'),
    channelId: pushChannelId('device'),
  };
}

/** `device` — visible; someone else blocked a device, deep link to Perangkat. */
export function composeDeviceBlocked(deviceId: string, locale: Locale): ComposedPush {
  return {
    data: { category: 'device', route: 'devices', params: { deviceId } },
    title: pushString(locale, 'push.blocked.title'),
    body: pushString(locale, 'push.blocked.body'),
    channelId: pushChannelId('device'),
  };
}

/** `device` — visible; a person's new browser waits for an owner's approval, deep link to Perangkat. */
export function composeDeviceRequest(deviceId: string, locale: Locale): ComposedPush {
  return {
    data: { category: 'device', route: 'devices', params: { deviceId } },
    title: pushString(locale, 'push.browser.title'),
    body: pushString(locale, 'push.browser.body'),
    channelId: pushChannelId('device'),
  };
}

export type AccountNews = 'pinChanged' | 'phoneSetUp' | 'pinRecovered';

const ACCOUNT_WORDS = {
  pinChanged: { title: 'push.account.pinTitle', body: 'push.account.pinBody' },
  phoneSetUp: { title: 'push.account.phoneTitle', body: 'push.account.phoneBody' },
  pinRecovered: { title: 'push.account.recoveredTitle', body: 'push.account.recoveredBody' },
} as const;

/** `device` — visible; someone's PIN or devices changed, deep link to Perangkat. */
export function composeAccountNews(
  kind: AccountNews,
  deviceId: string,
  locale: Locale,
): ComposedPush {
  const { title, body } = ACCOUNT_WORDS[kind];
  return {
    data: { category: 'device', route: 'devices', params: { deviceId } },
    title: pushString(locale, title),
    body: pushString(locale, body),
    channelId: pushChannelId('device'),
  };
}

/** `summary` — visible; the store day is ready, deep link to it in Tanya AI (docs/ai.md). */
export function composeSummary(day: string, locale: Locale): ComposedPush {
  return {
    data: { category: 'summary', route: 'summary', params: { day } },
    title: pushString(locale, 'push.summary.title'),
    body: pushString(locale, 'push.summary.body'),
    channelId: pushChannelId('summary'),
  };
}

/**
 * `summary` — visible; the weekly check is ready, deep link to the summary of the Sunday it ends on
 * (docs/ai.md, "Weekly check"). It says only whether there is something to check: never what.
 */
export function composeWeekCheck(day: string, found: boolean, locale: Locale): ComposedPush {
  return {
    data: { category: 'summary', route: 'summary', params: { day } },
    title: pushString(locale, 'push.week.title'),
    body: pushString(locale, found ? 'push.week.found' : 'push.week.nothing'),
    channelId: pushChannelId('summary'),
  };
}

/** `approval` — visible; a request waits for the recipient's decision, deep link to it in Perlu dicek. */
export function composeApproval(requestId: string, storeId: string, locale: Locale): ComposedPush {
  return {
    data: { category: 'approval', route: 'approvals', params: { requestId, storeId } },
    title: pushString(locale, 'push.approval.title'),
    body: pushString(locale, 'push.approval.body'),
    channelId: pushChannelId('approval'),
  };
}

/** `approval` — visible; the recipient's own request was answered, deep link to what it was about. */
export function composeAnswer(requestId: string, storeId: string, locale: Locale): ComposedPush {
  return {
    data: { category: 'approval', route: 'answers', params: { requestId, storeId } },
    title: pushString(locale, 'push.answer.title'),
    body: pushString(locale, 'push.answer.body'),
    channelId: pushChannelId('approval'),
  };
}

/** `part` — visible; the part a servisan waited for came in, deep link to that servisan. */
export function composePart(ticketId: string, storeId: string, locale: Locale): ComposedPush {
  return {
    data: { category: 'part', route: 'servisan', params: { ticketId, storeId } },
    title: pushString(locale, 'push.part.title'),
    body: pushString(locale, 'push.part.body'),
    channelId: pushChannelId('part'),
  };
}

/** `price` — visible; a customer answered a price change on their status page, deep link to it. */
export function composePrice(ticketId: string, storeId: string, locale: Locale): ComposedPush {
  return {
    data: { category: 'price', route: 'servisan', params: { ticketId, storeId } },
    title: pushString(locale, 'push.price.title'),
    body: pushString(locale, 'push.price.body'),
    channelId: pushChannelId('price'),
  };
}

/** `work` — visible; what reached the recipient, deep link to its record. */
export function composeReached(
  { kind, id, storeId }: Pick<Reached, 'kind' | 'id' | 'storeId'>,
  locale: Locale,
): ComposedPush {
  const { title, body } = REACHED_WORDS[kind];
  return {
    data: reachedPlace(kind, id, storeId),
    title: pushString(locale, title),
    body: pushString(locale, body),
    channelId: pushChannelId('work'),
  };
}

function reachedPlace(kind: ReachedKind, id: string, storeId: string): WorkPushData {
  switch (kind) {
    case 'assigned':
    case 'finished':
    case 'unrepairable':
      return { category: 'work', route: 'servisan', params: { ticketId: id, storeId } };
    case 'phoneSent':
      return { category: 'work', route: 'phones', params: { storeId } };
    case 'goodsSent':
      return { category: 'work', route: 'transfers', params: { transferId: id, storeId } };
    case 'goodsAsked':
    case 'goodsDeclined':
      return { category: 'work', route: 'stockRequests', params: { requestId: id, storeId } };
  }
}

/**
 * `order` — visible; a reseller ordered from their link (`ordered`) or agreed to the store's
 * penawaran (`agreed`), deep link to it in Pesanan.
 */
export function composeOrder(
  quoteId: string,
  storeId: string,
  kind: 'ordered' | 'agreed',
  locale: Locale,
): ComposedPush {
  return {
    data: { category: 'order', route: 'quotes', params: { quoteId, storeId } },
    title: pushString(locale, kind === 'ordered' ? 'push.order.title' : 'push.order.agreedTitle'),
    body: pushString(locale, kind === 'ordered' ? 'push.order.body' : 'push.order.agreedBody'),
    channelId: pushChannelId('order'),
  };
}

/** `booking` — visible; a customer asked for a booking on the store's page, deep link to it. */
export function composeBooking(bookingId: string, storeId: string, locale: Locale): ComposedPush {
  return {
    data: { category: 'booking', route: 'bookings', params: { bookingId, storeId } },
    title: pushString(locale, 'push.booking.title'),
    body: pushString(locale, 'push.booking.body'),
    channelId: pushChannelId('booking'),
  };
}

/** `reorder` — visible; parts of the store will run out before an order arrives, deep link to its Perlu dipesan. */
export function composeReorder(storeId: string, locale: Locale): ComposedPush {
  return {
    data: { category: 'reorder', route: 'reorder', params: { storeId } },
    title: pushString(locale, 'push.reorder.title'),
    body: pushString(locale, 'push.reorder.body'),
    channelId: pushChannelId('reorder'),
  };
}

/** `ahead` — visible; the money is expected to run short, deep link to Perkiraan uang. */
export function composeAhead(locale: Locale): ComposedPush {
  return {
    data: { category: 'ahead', route: 'ahead', params: {} },
    title: pushString(locale, 'push.ahead.title'),
    body: pushString(locale, 'push.ahead.body'),
    channelId: pushChannelId('ahead'),
  };
}

/** `ahead` — visible; last month's PPh final is not paid yet, due soon or today, deep link to Pajak. */
export function composeTaxDue(due: 'soon' | 'today', locale: Locale): ComposedPush {
  return {
    data: { category: 'ahead', route: 'tax', params: {} },
    title: pushString(locale, 'push.tax.title'),
    body: pushString(locale, due === 'soon' ? 'push.tax.soonBody' : 'push.tax.todayBody'),
    channelId: pushChannelId('ahead'),
  };
}

/** `messages` — visible; a store's automatic WhatsApp messages near or past their monthly limit. */
export function composeMessageLimit(
  storeId: string,
  usedUp: boolean,
  locale: Locale,
): ComposedPush {
  return {
    data: { category: 'messages', route: 'messages', params: { storeId } },
    title: pushString(locale, 'push.messages.title'),
    body: pushString(locale, usedUp ? 'push.messages.usedUpBody' : 'push.messages.nearBody'),
    channelId: pushChannelId('messages'),
  };
}

/** `messages` — visible; the number a store's automatic messages go out from stopped sending. */
export function composeNumberDown(storeId: string, locale: Locale): ComposedPush {
  return {
    data: { category: 'messages', route: 'whatsAppNumber', params: { storeId } },
    title: pushString(locale, 'push.messages.downTitle'),
    body: pushString(locale, 'push.messages.downBody'),
    channelId: pushChannelId('messages'),
  };
}

/** `work` — visible; the recipient did not clock out yesterday: opens Absen, which asks for the time. */
export function composeNotClockedOut(storeId: string, locale: Locale): ComposedPush {
  return {
    data: { category: 'work', route: 'clock', params: { storeId } },
    title: pushString(locale, 'push.work.notClockedOutTitle'),
    body: pushString(locale, 'push.work.notClockedOutBody'),
    channelId: pushChannelId('work'),
  };
}

/**
 * `chat` — visible; a new message waits in a conversation, deep link to it. An announcement, a
 * message that names the reader and a task for them are each told in their own words.
 */
export function composeChat(
  conversationId: string,
  about: 'announcement' | 'named' | 'message' | 'task' | 'added',
  locale: Locale,
): ComposedPush {
  const words = {
    announcement: ['push.chat.announcedTitle', 'push.chat.announcedBody'],
    named: ['push.chat.namedTitle', 'push.chat.namedBody'],
    message: ['push.chat.title', 'push.chat.body'],
    task: ['push.chat.taskTitle', 'push.chat.taskBody'],
    added: ['push.chat.addedTitle', 'push.chat.addedBody'],
  } as const;
  return {
    data: { category: 'chat', route: 'chat', params: { conversationId } },
    title: pushString(locale, words[about][0]),
    body: pushString(locale, words[about][1]),
    channelId: pushChannelId('chat'),
  };
}

/** `chat` with its words, for someone's own phone (`chat/notice.ts` says them). */
export function composeChatWords(
  conversationId: string,
  seq: number,
  words: { readonly title: string; readonly body: string },
): ComposedPush {
  return {
    data: { category: 'chat', route: 'chat', params: { conversationId, seq } },
    title: words.title,
    body: words.body,
    channelId: pushChannelId('chat'),
  };
}

/** `chatWake` — data-only, for the app on someone's own Android phone. */
export function composeChatWake(
  want: ChatWakePushData['want'],
  params: ChatWakePushData['params'],
): ComposedPush {
  return { data: { category: 'chatWake', want, params } };
}

/** `reminder` — visible; a reminder of the person's came, deep link to it in Tanya AI. */
export function composeReminder(conversationId: string, locale: Locale): ComposedPush {
  return {
    data: { category: 'reminder', route: 'assistant', params: { conversationId } },
    title: pushString(locale, 'push.reminder.title'),
    body: pushString(locale, 'push.reminder.body'),
    channelId: pushChannelId('reminder'),
  };
}
