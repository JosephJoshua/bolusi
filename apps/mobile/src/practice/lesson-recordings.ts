/** What Latihan says aloud, shipped with the app so it is heard without internet. */
/// <reference types="expo/types/metro-require" />
import type { LessonVoice } from '@bolusi/modules/repair/screens';
import { Asset } from 'expo-asset';

const FILES = require.context('../../../../packages/modules/assets/lesson-voice', false, /\.mp3$/);

const NAMES = new Set(FILES.keys());

export function lessonVoice(deck: LessonVoice['deck']): LessonVoice {
  return {
    deck,
    fileOf: (recording) => {
      const name = `./${recording}.mp3`;
      if (!NAMES.has(name)) return undefined;
      const asset = Asset.fromModule(FILES(name) as number);
      // Inside the installed app a file has no path a player can open until it is copied out, once.
      return asset.downloadAsync().then(({ localUri, uri }) => localUri ?? uri);
    },
  };
}
