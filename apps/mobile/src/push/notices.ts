// The notifications of the app on this phone: its channels and chat tone, the buttons under a chat
// message, taking away what no longer holds, and the number on the icon. NODE-SAFE: every platform
// call is behind `NoticePlatform` (notices-native.ts), so what is decided here is tested.
import type { TranslationKey } from '@bolusi/i18n';
import { CHAT_TONES, chatNoticeTag, phoneChannelId, type ChatTone } from '@bolusi/schemas';

import type { ChatState } from '@bolusi/device/models/chat/state';
import { unreadTotal } from '@bolusi/device/models/chat/view';
import {
  chatOfNotice,
  chatPushOf,
  drawnBySystem,
  keptNoticeTag,
  saysKept,
  staleNotices,
  withNoticeRead,
  withReplyKept,
  type ShownNotice,
} from '@bolusi/device/push/chat-notices';

import { planChannels, type Channel, type NewChannel } from './channels.js';
import { ACTION, type NoticeAction } from './tap-source.js';

/** A notification the app puts up itself. It never sounds: what it is about has already done so. */
export interface QuietNotice {
  readonly identifier: string;
  readonly title: string;
  readonly body: string;
  readonly data: unknown;
  readonly channelId: string;
  /** With "Balas" and "Tandai dibaca" under it. */
  readonly actions: boolean;
}

export interface NoticePlatform {
  readonly os: 'android' | 'ios';
  channels(): Promise<readonly Channel[]>;
  makeChannel(channel: NewChannel, name: string): Promise<void>;
  dropChannel(id: string): Promise<void>;
  /** Names the two actions in the current language. */
  makeActions(): Promise<void>;
  /** Whether the app is started for a push it alone sees (Android). */
  listen(on: boolean): Promise<void>;
  shown(): Promise<readonly ShownNotice[]>;
  show(notice: QuietNotice): Promise<void>;
  dismiss(identifier: string): Promise<void>;
  /** The number on an iPhone's icon. */
  setBadge(count: number): Promise<void>;
  /** Stops pushes to this phone, as far as it can without a connection. */
  unregister(): Promise<void>;
  playTone(tone: ChatTone): void;
}

/** The chats of someone who has the app unlocked. */
export interface OpenChats {
  readonly userId: string;
  send(conversationId: string, text: string): Promise<unknown>;
  /** Up to `throughSeq`, which the app may not have fetched yet; all of it without. */
  read(conversationId: string, throughSeq: number | null): Promise<unknown>;
}

/** Who has the app unlocked, or null. */
export function unlockedUser(session: UnlockedSession | null): string | null {
  const snapshot = session?.snapshot();
  return snapshot === undefined || snapshot.session === null || snapshot.locked
    ? null
    : snapshot.session.userId;
}

/** What of the app's session (`AppSessionController`) says whether it is unlocked. */
export interface UnlockedSession {
  tick(): Promise<unknown>;
  snapshot(): { readonly session: { readonly userId: string } | null; readonly locked: boolean };
}

/**
 * The chats, if the app is still unlocked by their owner at this moment. Nothing ticks while the app
 * is not in front, so the idle lock may be due and not have closed yet.
 */
export async function unlockedChats(
  session: () => UnlockedSession | null,
  chats: () => OpenChats | null,
): Promise<OpenChats | null> {
  await session()?.tick();
  const open = chats();
  return open !== null && open.userId === unlockedUser(session()) ? open : null;
}

export interface NoticeDeps {
  readonly platform: NoticePlatform;
  readonly prefs: {
    read(key: string): Promise<string | null>;
    write(key: string, value: string): Promise<void>;
  };
  readonly say: (key: TranslationKey) => string;
  readonly wait: (ms: number) => Promise<void>;
  readonly newId: () => string;
  /** Whose own phone this is; null for a shared or unregistered one. */
  readonly personalUserId: () => Promise<string | null>;
  /** The chats of whoever has the app unlocked now, else null (`unlockedChats`). */
  readonly open: () => Promise<OpenChats | null>;
  /** Changes what this person's chats keep on the phone, made if nothing is kept yet. */
  readonly keep: (userId: string, change: (kept: ChatState) => ChatState) => Promise<void>;
  /** Sends what waits as the owner of this phone, while it is locked. */
  readonly sendWaiting: () => Promise<void>;
  /** What the server last heard from this phone (registration.ts). */
  readonly registeredTone: () => Promise<ChatTone | null>;
  /** A failed platform call, by where: never with what a notification says. */
  readonly onError: (where: string) => void;
}

/** What the app plays for Chat until the person picks another: known from the phone's other sounds. */
export const DEFAULT_TONE: ChatTone = 'ting';
const TONE_KEY = 'bolusi.chat_tone';

/** The pop-up is over by then, so putting the buttons on does not take it away. */
const POPUP_MS = 4_000;
const TRIES = 6;

export interface PhoneNotices {
  tone(): Promise<ChatTone>;
  /** Makes the channels and names the actions: at every start, for a new tone and once the server took it. */
  prepare(): Promise<void>;
  /** Remembers it; `prepare` then makes its channel. */
  chooseTone(tone: ChatTone): Promise<void>;
  playTone(tone: ChatTone): void;
  /** On someone's own phone the app is woken to put the buttons on; on a shared one never. */
  setOwn(own: boolean): Promise<void>;
  /** The chats as last fetched: takes away what they no longer hold, and sets the icon's number. */
  follow(state: ChatState): Promise<void>;
  /** Another person, or nobody: nothing of the last one's chats stays on the screen. */
  clear(): Promise<void>;
  /** This phone's registration ended: no push reaches it any more, as far as it can tell. */
  forget(): Promise<void>;
  /** A push for the app alone. */
  woken(data: unknown): Promise<void>;
  acted(action: NoticeAction): Promise<void>;
}

export function createPhoneNotices(deps: NoticeDeps): PhoneNotices {
  const { platform } = deps;
  const guarded = async (where: string, work: () => Promise<void>): Promise<void> => {
    try {
      await work();
    } catch {
      deps.onError(where);
    }
  };
  const tone = async (): Promise<ChatTone> => {
    const kept = await deps.prefs.read(TONE_KEY);
    return CHAT_TONES.find((known) => known === kept) ?? DEFAULT_TONE;
  };

  const prepare = (): Promise<void> =>
    guarded('channels', async () => {
      await platform.makeActions();
      if (platform.os !== 'android') return;
      const plan = planChannels({
        existing: await platform.channels(),
        tone: await tone(),
        registered: await deps.registeredTone(),
      });
      await Promise.all(
        plan.make.map((channel) => platform.makeChannel(channel, deps.say(channel.nameKey))),
      );
      await Promise.all(plan.drop.map((id) => platform.dropChannel(id)));
    });

  /** The newest place each chat was told of: one Android drew does not say which message it is. */
  const newest = new Map<string, number>();

  /**
   * Takes a chat's notification away when the message it shows is one that `goes`, or is not known.
   * That a reply was kept is not about a message, and stays until the reply is sent.
   */
  const dismissOf = async (
    conversationId: string,
    goes: (seq: number) => boolean,
  ): Promise<void> => {
    const about = (await platform.shown()).filter(
      (notice) => !saysKept(notice) && chatOfNotice(notice) === conversationId,
    );
    await Promise.all(
      about
        .filter((notice) => {
          const seq = drawnBySystem(notice)
            ? newest.get(conversationId)
            : chatPushOf(notice.data)?.seq;
          return seq == null || goes(seq);
        })
        .map((notice) => platform.dismiss(notice.identifier)),
    );
  };

  /** Android drew the message without buttons: put the same up again, silently, with them. */
  const addActions = async (conversationId: string, pushed: number): Promise<void> => {
    newest.set(conversationId, Math.max(pushed, newest.get(conversationId) ?? 0));
    const tag = chatNoticeTag(conversationId);
    for (let attempt = 0; attempt < TRIES; attempt += 1) {
      await deps.wait(attempt === 0 ? POPUP_MS : 1_000);
      const seq = newest.get(conversationId) ?? pushed;
      const about = (await platform.shown()).filter(
        (notice) => !saysKept(notice) && chatOfNotice(notice) === conversationId,
      );
      const bare =
        about.find(drawnBySystem) ??
        about.find((notice) => (chatPushOf(notice.data)?.seq ?? 0) >= seq) ??
        // Still the one before it: its own is on its way, or came while this was put up.
        (attempt === TRIES - 1 ? about[0] : undefined);
      if (bare === undefined || bare.title === null || bare.body === null) continue;
      await platform.show({
        identifier: tag,
        title: bare.title,
        body: bare.body,
        data: { category: 'chat', route: 'chat', params: { conversationId, seq } },
        channelId: phoneChannelId('chat', await tone()),
        actions: true,
      });
      // One notification to a chat, however the others came to be drawn.
      await Promise.all(
        about
          .filter((notice) => notice.identifier !== tag && !drawnBySystem(notice))
          .map((notice) => platform.dismiss(notice.identifier)),
      );
      return;
    }
  };

  const note = async (conversationId: string, title: string, body: string): Promise<void> =>
    platform.show({
      identifier: keptNoticeTag(conversationId),
      title,
      body,
      data: { category: 'chat', route: 'chat', params: { conversationId } },
      channelId: phoneChannelId('chat', await tone()),
      actions: false,
    });

  const reply = async (
    conversationId: string,
    typed: string,
    seq: number | null,
  ): Promise<void> => {
    const text = typed.trim();
    if (text === '') return;
    try {
      const me = await deps.personalUserId();
      if (me === null) throw new Error('not a personal phone');
      const open = await deps.open();
      if (open?.userId === me) {
        await open.send(conversationId, text);
        await guarded('read', async () => {
          await open.read(conversationId, seq);
        });
        return;
      }
      // Locked, nobody has shown who they are: the words wait in the chat's field for them.
      await deps.keep(me, (kept) => withReplyKept(kept, conversationId, text));
      await note(conversationId, deps.say('push.chat.keptTitle'), deps.say('push.chat.keptBody'));
    } catch {
      deps.onError('reply');
      // It could not be kept either: the words themselves stay on the screen, not lost.
      await note(conversationId, deps.say('push.chat.keptTitle'), text);
    }
  };

  const read = async (conversationId: string, seq: number | null): Promise<void> => {
    const me = await deps.personalUserId();
    if (me === null) return;
    const open = await deps.open();
    if (open?.userId === me) {
      await open.read(conversationId, seq);
      return;
    }
    if (seq === null) return;
    await deps.keep(me, (kept) => withNoticeRead(kept, conversationId, seq, deps.newId()));
    await deps.sendWaiting();
  };

  /** Told once, though Android may tell it both to the open app and to the woken one. */
  const handled = new Set<string>();

  return {
    tone,
    prepare,
    chooseTone: (next) => deps.prefs.write(TONE_KEY, next),
    playTone: (one) => platform.playTone(one),
    setOwn: (own) =>
      guarded('listen', async () => {
        if (platform.os === 'android') await platform.listen(own);
      }),
    follow: (state) =>
      guarded('follow', async () => {
        const stale = staleNotices(await platform.shown(), state);
        await Promise.all(stale.map((notice) => platform.dismiss(notice.identifier)));
        // Android's launchers count what is shown, and setting a zero there would wipe it all.
        if (platform.os === 'ios') await platform.setBadge(unreadTotal(state));
      }),
    clear: () =>
      guarded('clear', async () => {
        const shown = await platform.shown();
        await Promise.all(
          shown
            .filter((notice) => chatOfNotice(notice) !== null)
            .map((notice) => platform.dismiss(notice.identifier)),
        );
        if (platform.os === 'ios') await platform.setBadge(0);
      }),
    async forget() {
      await this.clear();
      await guarded('unregister', () => platform.unregister());
    },
    woken: (data) =>
      guarded('woken', async () => {
        const about = chatPushOf(data);
        const { category, want } = (data ?? {}) as { category?: unknown; want?: unknown };
        if (about === null || about.seq === null || category !== 'chatWake') return;
        const { conversationId, seq } = about;
        if (want === 'clear') await dismissOf(conversationId, (shown) => shown <= seq);
        else if (want === 'gone') await dismissOf(conversationId, (shown) => shown === seq);
        else if (want === 'actions') await addActions(conversationId, seq);
      }),
    acted: (action) =>
      guarded('action', async () => {
        const about = chatPushOf(action.data);
        if (about === null) return;
        const { conversationId, seq } = about;
        const key = JSON.stringify([conversationId, seq, action.action, action.text]);
        if (handled.has(key)) return;
        handled.add(key);
        // First, so Android's reply field stops waiting even when the rest takes a while.
        await guarded('dismiss', () =>
          dismissOf(conversationId, (shown) => seq === null || shown <= seq),
        );
        if (action.action === ACTION.reply) await reply(conversationId, action.text, seq);
        else if (action.action === ACTION.read) await read(conversationId, seq);
      }),
  };
}
