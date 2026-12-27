/**
 * The app's notification channels on Android (iOS has none): one for each kind of notification, so
 * each can be muted in the phone's own settings, and one for the chosen chat tone.
 *
 * Android fixes a channel's importance and sound when it is made; afterwards only the person changes
 * them. So what pops up over the screen has its own ids, and another tone is another channel. A
 * channel that takes an older one's place starts as quiet as the person had made that one, and the
 * older one goes only once the server knows of the new: a push naming a channel the phone does not
 * have is not shown at all.
 */
import type { TranslationKey } from '@bolusi/i18n';
import {
  CHAT_TONES,
  chatToneFile,
  isUrgentPush,
  phoneChannelId,
  pushChannelId,
  type ChatTone,
} from '@bolusi/schemas';

import {
  categoryNameKey,
  MUTABLE_PUSH_CATEGORIES,
  type MutablePushCategory,
} from '@bolusi/device/models/settings/model';

/** expo-notifications `AndroidImportance`: from HIGH a notification pops up over the screen. */
export const IMPORTANCE = { NONE: 2, DEFAULT: 5, HIGH: 6 } as const;

export interface Channel {
  readonly id: string;
  readonly importance: number;
}

export interface NewChannel extends Channel {
  readonly nameKey: TranslationKey;
  /** `default` for the phone's own sound, a file the app carries, or null for none. */
  readonly sound: string | null;
}

export interface ChannelPlan {
  /** Made, or named again in the current language where they exist. */
  readonly make: readonly NewChannel[];
  readonly drop: readonly string[];
}

/** What an app before tones made, and what each tone makes, with the importance each began with. */
function earlierOf(category: MutablePushCategory, registered: ChatTone | null): readonly Channel[] {
  if (!isUrgentPush(category)) return [];
  const quiet = { id: pushChannelId(category), importance: IMPORTANCE.DEFAULT };
  if (category !== 'chat') return [quiet];
  const tones = registered === null ? CHAT_TONES : [registered, ...CHAT_TONES];
  return [
    ...tones.map((tone) => ({
      id: phoneChannelId('chat', tone),
      importance: IMPORTANCE.HIGH,
    })),
    quiet,
  ];
}

/**
 * @param registered the tone the server last heard from this phone, or null when it never did: it
 * then still sends to the older channels.
 */
export function planChannels(params: {
  readonly existing: readonly Channel[];
  readonly tone: ChatTone;
  readonly registered: ChatTone | null;
}): ChannelPlan {
  const { tone, registered } = params;
  const existing = new Map(params.existing.map((channel) => [channel.id, channel.importance]));
  const make = MUTABLE_PUSH_CATEGORIES.map((category): NewChannel => {
    const id = phoneChannelId(category, tone);
    const full = isUrgentPush(category) ? IMPORTANCE.HIGH : IMPORTANCE.DEFAULT;
    // The channel used until now: the person may have made it quieter, or turned it off.
    const before = earlierOf(category, registered).find((channel) => existing.has(channel.id));
    const now = before === undefined ? undefined : existing.get(before.id);
    const lowered =
      before !== undefined &&
      now !== undefined &&
      now >= IMPORTANCE.NONE &&
      now < before.importance;
    return {
      id,
      nameKey: categoryNameKey(category) as TranslationKey,
      importance: existing.get(id) ?? (lowered ? now : full),
      sound: category !== 'chat' || tone === 'phone' ? 'default' : chatToneFile(tone),
    };
  });
  const used = new Set(make.map((channel) => channel.id));
  if (registered !== null) used.add(phoneChannelId('chat', registered));
  return {
    make,
    drop:
      registered === null
        ? []
        : MUTABLE_PUSH_CATEGORIES.flatMap((category) =>
            earlierOf(category, null).map((channel) => channel.id),
          ).filter((id) => existing.has(id) && !used.has(id)),
  };
}
