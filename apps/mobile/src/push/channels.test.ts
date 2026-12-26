// Which Android channels are made and dropped: an app update and a new tone keep what the person
// had turned down, and no channel the server may still send to is taken away.
import { phoneChannelId, pushChannelId } from '@bolusi/schemas';
import { MUTABLE_PUSH_CATEGORIES } from '@bolusi/device/models/settings/model';
import { describe, expect, test } from 'vitest';

import { IMPORTANCE, planChannels } from './channels.js';

/** What the app made before anything popped up: one channel a kind, at the usual importance. */
const OLD = MUTABLE_PUSH_CATEGORIES.map((category) => ({
  id: pushChannelId(category) as string,
  importance: IMPORTANCE.DEFAULT as number,
}));
const plan = (
  existing: Parameters<typeof planChannels>[0]['existing'],
  tone: Parameters<typeof planChannels>[0]['tone'] = 'ting',
  registered: Parameters<typeof planChannels>[0]['registered'] = null,
) => {
  const { make, drop } = planChannels({ existing, tone, registered });
  return { of: new Map(make.map((channel) => [channel.id, channel])), drop };
};

describe('planChannels', () => {
  test('messages, requests and reminders pop up with a sound; the rest arrive quietly', () => {
    const { of, drop } = plan([]);
    const popups = [...of.values()].filter((channel) => channel.importance === IMPORTANCE.HIGH);
    expect(popups.map((channel) => channel.id).sort()).toEqual([
      'bolusi.approval.popup',
      'bolusi.chat.ting',
      'bolusi.reminder.popup',
    ]);
    expect(of.get('bolusi.chat.ting')?.sound).toBe('chat_ting.wav');
    expect(of.get('bolusi.reorder')?.importance).toBe(IMPORTANCE.DEFAULT);
    expect(of.size).toBe(MUTABLE_PUSH_CATEGORIES.length);
    expect(drop).toEqual([]);
  });

  test('the older channels go only once the server knows of the new ones', () => {
    expect(plan(OLD).drop).toEqual([]);
    expect([...plan(OLD, 'ting', 'ting').drop].sort()).toEqual([
      'bolusi.approval',
      'bolusi.chat',
      'bolusi.reminder',
    ]);
  });

  test('a kind the person had turned off or down stays so after the update', () => {
    const { of } = plan(
      OLD.map((channel) =>
        channel.id === 'bolusi.chat'
          ? { ...channel, importance: IMPORTANCE.NONE }
          : channel.id === 'bolusi.approval'
            ? { ...channel, importance: 4 }
            : channel,
      ),
    );
    expect(of.get('bolusi.chat.ting')?.importance).toBe(IMPORTANCE.NONE);
    expect(of.get('bolusi.approval.popup')?.importance).toBe(4);
    expect(of.get('bolusi.reminder.popup')?.importance).toBe(IMPORTANCE.HIGH);
  });

  test('another tone is another channel, as quiet as the last, which goes once the server knows', () => {
    const had = [{ id: phoneChannelId('chat', 'ting'), importance: 4 }];
    const before = plan(had, 'ketuk', 'ting');
    expect(before.of.get('bolusi.chat.ketuk')).toMatchObject({
      importance: 4,
      sound: 'chat_ketuk.wav',
    });
    expect(before.drop).toEqual([]);
    const both = [...had, { id: 'bolusi.chat.ketuk', importance: IMPORTANCE.HIGH }];
    const after = plan(both, 'ketuk', 'ketuk');
    expect(after.drop).toEqual(['bolusi.chat.ting']);
    // The person turned it up since: it stays as they have it.
    expect(after.of.get('bolusi.chat.ketuk')?.importance).toBe(IMPORTANCE.HIGH);
  });

  test("silent has no sound, and the phone's own is the system's", () => {
    expect(plan([], 'silent').of.get('bolusi.chat.silent')?.sound).toBeNull();
    expect(plan([], 'phone').of.get('bolusi.chat.phone')?.sound).toBe('default');
  });
});
