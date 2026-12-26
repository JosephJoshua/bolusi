// What the app does with a chat's notification: the buttons under it, a reply with the app open or
// locked, and taking it away. The phone itself is a fake that lists, shows and dismisses.
import { emptyChatState, type ChatState } from '@bolusi/device/models/chat/state';
import type { ShownNotice } from '@bolusi/device/push/chat-notices';
import { ShellSession } from '@bolusi/device/session/shell-session';
import { describe, expect, test } from 'vitest';

import {
  createPhoneNotices,
  unlockedChats,
  type NoticePlatform,
  type OpenChats,
  type UnlockedSession,
} from './notices.js';
import { ACTION } from './tap-source.js';

const ROOM = '018f4e2a-1111-7abc-8def-000000000001';
const OTHER = '018f4e2a-1111-7abc-8def-000000000002';
const TAG = `chat.${ROOM}`;
const push = (seq?: number, conversationId = ROOM) => ({
  category: 'chat',
  route: 'chat',
  params: { conversationId, ...(seq === undefined ? {} : { seq }) },
});
/** One Android drew from the push itself, as expo-notifications lists it. */
const drawn = (body: string, conversationId = ROOM): ShownNotice => ({
  identifier: `expo-notifications://foreign_notifications?tag=${encodeURIComponent(`chat.${conversationId}`)}&id=0`,
  title: 'Budi',
  body,
  data: {},
});

function chatWith(unread: number, more: Partial<ChatState> = {}): ChatState {
  return {
    ...emptyChatState('ani'),
    conversations: new Map([
      [
        ROOM,
        {
          id: ROOM,
          kind: 'group' as const,
          storeId: null,
          title: 'Teknisi',
          createdAt: 1,
          members: [],
          lastSeq: 7,
          unread,
          muted: false,
          mentioned: 0,
          marked: false,
          pins: [],
        },
      ],
    ]),
    ...more,
  };
}

function phone(options: {
  os?: 'android' | 'ios';
  shown?: ShownNotice[];
  owner?: string | null;
  open?: OpenChats | null;
  keepFails?: boolean;
}) {
  let shown = [...(options.shown ?? [])];
  const calls: string[] = [];
  let badge: number | null = null;
  let kept = emptyChatState('ani');
  const actions = new Set<string>();
  const platform: NoticePlatform = {
    os: options.os ?? 'android',
    channels: async () => [],
    makeChannel: async () => undefined,
    dropChannel: async () => undefined,
    makeActions: async () => undefined,
    listen: async (on) => void calls.push(`listen ${String(on)}`),
    shown: async () => shown,
    show: async (notice) => {
      // Android: the same tag takes the drawn one's place.
      shown = [
        ...shown.filter(
          (one) =>
            one.identifier !== notice.identifier &&
            !one.identifier.includes(encodeURIComponent(notice.identifier)),
        ),
        notice,
      ];
      if (notice.actions) actions.add(notice.identifier);
    },
    dismiss: async (identifier) => {
      shown = shown.filter((one) => one.identifier !== identifier);
    },
    setBadge: async (count) => {
      badge = count;
    },
    unregister: async () => void calls.push('unregister'),
    playTone: () => undefined,
  };
  const errors: string[] = [];
  const notices = createPhoneNotices({
    platform,
    prefs: { read: async () => null, write: async () => undefined },
    say: (key) => key,
    wait: async () => undefined,
    newId: () => OTHER,
    personalUserId: async () => (options.owner === undefined ? 'ani' : options.owner),
    open: async () => options.open ?? null,
    keep: async (_userId, change) => {
      if (options.keepFails === true) throw new Error('Kirim uangnya besok');
      kept = change(kept);
    },
    sendWaiting: async () => void calls.push('send'),
    registeredTone: async () => null,
    onError: (where) => errors.push(where),
  });
  return {
    notices,
    calls,
    errors,
    actions,
    shown: () => shown,
    arrive: (notice: ShownNotice) => (shown = [...shown, notice]),
    kept: () => kept,
    badge: () => badge,
  };
}

const press = (action: string, text = '', data: unknown = push(7)) => ({ action, text, data });

describe('buttons under a message on Android', () => {
  test('the drawn message is put up again as it is, with its buttons, on the same tag', async () => {
    const at = phone({ shown: [drawn('Halo'), drawn('Lain', OTHER)] });
    await at.notices.woken({
      category: 'chatWake',
      want: 'actions',
      params: { conversationId: ROOM, seq: 7 },
    });
    expect(at.shown()).toHaveLength(2);
    expect(at.shown()[1]).toMatchObject({
      identifier: TAG,
      title: 'Budi',
      body: 'Halo',
      data: push(7),
      channelId: 'bolusi.chat.ting',
    });
    expect([...at.actions]).toEqual([TAG]);
  });

  test('nothing shown (read, or muted by the phone) puts nothing up', async () => {
    const at = phone({});
    await at.notices.woken({
      category: 'chatWake',
      want: 'actions',
      params: { conversationId: ROOM, seq: 7 },
    });
    expect(at.shown()).toEqual([]);
  });

  test('a sync wake or another push does nothing', async () => {
    const at = phone({ shown: [drawn('Halo')] });
    await at.notices.woken({ category: 'sync' });
    await at.notices.woken(push(7));
    await at.notices.woken(null);
    expect(at.shown()).toHaveLength(1);
    expect(at.actions.size).toBe(0);
  });
});

describe('"Balas" and "Tandai dibaca"', () => {
  const openAs = (userId: string) => {
    const did: string[] = [];
    return {
      did,
      chats: {
        userId,
        send: async (room: string, text: string) => did.push(`send ${room} ${text}`),
        read: async (room: string, seq: number | null) => did.push(`read ${room} ${String(seq)}`),
      },
    };
  };

  test('with the app unlocked a reply is sent as from the chat, once', async () => {
    const { did, chats } = openAs('ani');
    const at = phone({ open: chats, shown: [drawn('Halo')] });
    await at.notices.acted(press(ACTION.reply, ' Siap '));
    await at.notices.acted(press(ACTION.reply, ' Siap '));
    expect(did).toEqual([`send ${ROOM} Siap`, `read ${ROOM} 7`]);
    expect(at.shown()).toEqual([]);
  });

  test('locked, the words wait in the chat after what was there, and it says so without them', async () => {
    const at = phone({ shown: [drawn('Halo')] });
    await at.notices.acted(press(ACTION.reply, 'Siap'));
    await at.notices.acted(press(ACTION.reply, 'Jam 3', push(8)));
    expect(at.kept().drafts.get(ROOM)).toBe('Siap\nJam 3');
    expect(at.kept().outbox).toEqual([]);
    expect(at.shown()).toHaveLength(1);
    expect(at.shown()[0]).toMatchObject({ title: 'push.chat.keptTitle', data: push() });
    expect(JSON.stringify(at.shown())).not.toContain('Siap');
  });

  test('a lock that fell due while the app was behind another counts: the chats are not open', async () => {
    let now = 0;
    let current: { sessionId: string; userId: string } | null = null;
    const shell = new ShellSession({
      clock: { now: () => now },
      session: {
        get current() {
          return current;
        },
        idleLockSeconds: 60,
        switchTo: async (userId: string) => {
          current = { sessionId: 's', userId };
          return { session: current, work: undefined, ops: [] };
        },
        deviceWork: async () => undefined,
        recordActivity: () => undefined,
        checkIdle: async () => {
          if (now < 60_000) return [];
          current = null;
          return [{}];
        },
      } as unknown as ConstructorParameters<typeof ShellSession>[0]['session'],
    });
    await shell.unlock('ani');
    const session: UnlockedSession = {
      tick: () => shell.tick(),
      snapshot: () => ({ session: current, locked: shell.snapshot().locked }),
    };
    const { chats } = openAs('ani');
    const open = () =>
      unlockedChats(
        () => session,
        () => chats,
      );
    expect(await open()).toBe(chats);
    // The phone's timers stand still behind another app; only its clock went on.
    now = 60_000;
    expect(await open()).toBeNull();
  });

  test('"Tandai dibaca" unlocked reads up to the message shown, fetched here or not', async () => {
    const { did, chats } = openAs('ani');
    const at = phone({ open: chats });
    await at.notices.acted(press(ACTION.read));
    expect(did).toEqual([`read ${ROOM} 7`]);
  });

  test('someone else has the app open: nothing goes out as them', async () => {
    const { did, chats } = openAs('budi');
    const at = phone({ open: chats });
    await at.notices.acted(press(ACTION.reply, 'Siap'));
    expect(did).toEqual([]);
    expect(at.kept().drafts.get(ROOM)).toBe('Siap');
  });

  test('words that cannot be kept stay on the screen, and in no log', async () => {
    const at = phone({ keepFails: true });
    await at.notices.acted(press(ACTION.reply, 'Siap'));
    expect(at.shown()[0]).toMatchObject({ body: 'Siap' });
    expect(at.errors).toEqual(['reply']);
  });

  test('locked, "Tandai dibaca" goes out with what waits, up to the message shown', async () => {
    const at = phone({ shown: [drawn('Halo')] });
    await at.notices.acted(press(ACTION.read));
    expect(at.kept().outbox.map((item) => item.change)).toEqual([
      { changeId: OTHER, type: 'read', conversationId: ROOM, throughSeq: 7 },
    ]);
    expect(at.calls).toEqual(['send']);
    expect(at.shown()).toEqual([]);
  });
});

describe('taking notifications away', () => {
  test('a chat read here or elsewhere, or left, goes; one unread or not fetched yet stays', async () => {
    const newer = { ...drawn('Baru'), identifier: TAG, data: push(8) };
    const unread = phone({ shown: [drawn('Halo'), drawn('Keluar', OTHER)] });
    await unread.notices.follow(chatWith(2));
    expect(unread.shown().map((one) => one.body)).toEqual(['Halo']);
    const read = phone({ shown: [drawn('Halo'), newer] });
    await read.notices.follow(chatWith(0));
    expect(read.shown().map((one) => one.body)).toEqual(['Baru']);
    // Android wipes every notification for a zero, so only an iPhone's number is set.
    expect(read.badge()).toBeNull();
  });

  test('the note about a kept reply goes once nothing is kept', async () => {
    const at = phone({ os: 'ios' });
    await at.notices.acted(press(ACTION.reply, 'Siap'));
    await at.notices.follow(chatWith(1, { drafts: new Map([[ROOM, 'Siap']]) }));
    expect(at.shown()).toHaveLength(1);
    await at.notices.follow(chatWith(1));
    expect(at.shown()).toEqual([]);
    expect(at.badge()).toBe(1);
  });

  const wake = (want: string, seq: number) => ({
    category: 'chatWake',
    want,
    params: { conversationId: ROOM, seq },
  });

  test('read elsewhere: the push for the app alone takes it away, not a newer one', async () => {
    const at = phone({ shown: [drawn('Halo'), drawn('Lain', OTHER)] });
    await at.notices.woken(wake('clear', 7));
    expect(at.shown().map((one) => one.body)).toEqual(['Lain']);

    const later = phone({ shown: [drawn('Baru')] });
    await later.notices.woken(wake('actions', 8));
    await later.notices.woken(wake('clear', 7));
    expect(later.shown().map((one) => one.body)).toEqual(['Baru']);
    await later.notices.woken(wake('clear', 8));
    expect(later.shown()).toEqual([]);

    // Android drew the next one since, and says nothing of which message that is.
    const redrawn = phone({ shown: [] });
    await redrawn.notices.woken(wake('actions', 9));
    redrawn.arrive(drawn('Terbaru'));
    await redrawn.notices.woken(wake('clear', 7));
    expect(redrawn.shown().map((one) => one.body)).toEqual(['Terbaru']);
  });

  test('a deleted message goes from the screen, and only the one that shows it', async () => {
    const at = phone({ shown: [{ ...drawn('Rahasia'), identifier: TAG, data: push(8) }] });
    await at.notices.woken(wake('gone', 7));
    await at.notices.woken(wake('gone', 9));
    expect(at.shown()).toHaveLength(1);
    await at.notices.woken(wake('gone', 8));
    expect(at.shown()).toEqual([]);
  });

  test('that a reply is not sent yet stays said through newer messages and a read elsewhere', async () => {
    const at = phone({ shown: [drawn('Halo')] });
    await at.notices.acted(press(ACTION.reply, 'Siap'));
    at.arrive(drawn('Jam berapa?'));
    await at.notices.woken(wake('actions', 8));
    expect(at.shown().map((one) => one.body)).toEqual(['push.chat.keptBody', 'Jam berapa?']);
    await at.notices.acted(press(ACTION.read, '', push(8)));
    await at.notices.woken(wake('clear', 9));
    expect(at.shown().map((one) => one.body)).toEqual(['push.chat.keptBody']);
  });

  test('another person, or an ended registration, leaves no chat on the screen', async () => {
    const request = { identifier: 'x', title: 'a', body: 'b', data: { category: 'approval' } };
    const at = phone({ os: 'ios', shown: [drawn('Halo'), request] });
    await at.notices.clear();
    expect(at.shown()).toEqual([request]);
    expect(at.badge()).toBe(0);
    await at.notices.forget();
    expect(at.calls).toEqual(['unregister']);
  });
});
