/// <reference types="expo/types/metro-require" />
// The phone's side of `notices.ts`, over expo-notifications (57), expo-task-manager and expo-audio.
// Only calls, no decisions: nothing here can be tried without a real phone.
import { t } from '@bolusi/i18n';
import { CHAT_ACTIONS, chatToneFile } from '@bolusi/schemas';
import { createAudioPlayer, type AudioPlayer } from 'expo-audio';
import * as Notifications from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';
import { Platform, Vibration } from 'react-native';

import { IMPORTANCE } from './channels.js';
import type { NoticePlatform } from './notices.js';
import { ACTION, actionOf, type NativeResponse, type NoticeAction } from './tap-source.js';

const PUSH_TASK = 'bolusi.push';

/** The app's own tones; `scripts/chat-tones.mjs` writes them. */
const TONES = require.context('../../assets/sounds', false, /\.wav$/);

let player: AudioPlayer | null = null;

export const expoNotices: NoticePlatform = {
  os: Platform.OS === 'ios' ? 'ios' : 'android',
  async channels() {
    return (await Notifications.getNotificationChannelsAsync()).map(({ id, importance }) => ({
      id,
      importance,
    }));
  },
  async makeChannel({ id, importance, sound }, name) {
    await Notifications.setNotificationChannelAsync(id, {
      name,
      importance,
      sound,
      ...(importance >= IMPORTANCE.HIGH
        ? { enableVibrate: true, vibrationPattern: [0, 200, 120, 200] }
        : {}),
    });
  },
  async dropChannel(id) {
    await Notifications.deleteNotificationChannelAsync(id);
  },
  async makeActions() {
    // An iPhone asks to be unlocked first; Android asks by itself for what is typed there.
    const options = { opensAppToForeground: false, isAuthenticationRequired: true };
    await Notifications.setNotificationCategoryAsync(CHAT_ACTIONS, [
      {
        identifier: ACTION.reply,
        buttonTitle: t('push.chat.reply'),
        textInput: {
          placeholder: t('push.chat.replyField'),
          submitButtonTitle: t('push.chat.send'),
        },
        options,
      },
      { identifier: ACTION.read, buttonTitle: t('push.chat.read'), options },
    ]);
  },
  async listen(on) {
    if (on) await Notifications.registerTaskAsync(PUSH_TASK);
    else if (await TaskManager.isTaskRegisteredAsync(PUSH_TASK)) {
      await Notifications.unregisterTaskAsync(PUSH_TASK);
    }
  },
  async shown() {
    return (await Notifications.getPresentedNotificationsAsync()).map(({ request }) => ({
      identifier: request.identifier,
      title: request.content.title,
      body: request.content.body,
      data: request.content.data,
    }));
  },
  async show({ identifier, title, body, data, channelId, actions }) {
    await Notifications.scheduleNotificationAsync({
      identifier,
      content: {
        title,
        body,
        data: data as Record<string, unknown>,
        // Neither sound nor vibration: Android then shows it without a second pop-up.
        sound: false,
        ...(actions ? { categoryIdentifier: CHAT_ACTIONS } : {}),
      },
      trigger: { channelId },
    });
  },
  async dismiss(identifier) {
    await Notifications.dismissNotificationAsync(identifier);
  },
  async setBadge(count) {
    await Notifications.setBadgeCountAsync(count);
  },
  async unregister() {
    await Notifications.unregisterForNotificationsAsync();
  },
  playTone(tone) {
    player?.remove();
    const file = chatToneFile(tone);
    player = file === null ? null : createAudioPlayer(TONES(`./${file}`) as number);
    player?.play();
    if (tone === 'silent' && Platform.OS === 'android') Vibration.vibrate([0, 200, 120, 200]);
  },
};

/** A message came into the chat on the screen: felt, not heard. An iPhone has no buzz this short. */
export function tick(): void {
  if (Platform.OS === 'android') Vibration.vibrate(20);
}

/**
 * Hands over what reaches the app outside its screens: the actions pressed under a chat message,
 * and on Android the pushes it alone sees. Called once, as the app's code is read: the system may
 * start the app for just this.
 */
export function hearNotices(told: {
  readonly acted: (action: NoticeAction) => Promise<void>;
  readonly woken: (data: unknown) => Promise<void>;
}): void {
  Notifications.addNotificationResponseReceivedListener((response) => {
    const action = actionOf(response);
    if (action !== null) void told.acted(action);
  });
  if (Platform.OS !== 'android' || TaskManager.isTaskDefined(PUSH_TASK)) return;
  TaskManager.defineTask<Notifications.NotificationTaskPayload>(PUSH_TASK, async ({ data }) => {
    if ('actionIdentifier' in data) {
      const action = actionOf(data as NativeResponse);
      if (action !== null) await told.acted(action);
      return;
    }
    await told.woken(pushedData(data.data));
  });
}

/** A push's own data: Expo's server sends it as one JSON text. */
function pushedData(data: { readonly [key: string]: unknown }): unknown {
  const text = data['dataString'] ?? data['body'];
  if (typeof text !== 'string') return data;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}
