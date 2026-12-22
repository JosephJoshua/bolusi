/** What Latihan says aloud, shipped with the app so it is heard without internet. */
import type { LessonVoice } from '@bolusi/modules/repair/desktop';

const FILES = import.meta.glob<string>('../../../../packages/modules/assets/lesson-voice/*.mp3', {
  eager: true,
  import: 'default',
  query: '?url&no-inline',
});

const BY_NAME = new Map(
  Object.entries(FILES).map(([path, url]) => [path.slice(path.lastIndexOf('/') + 1, -4), url]),
);

export function lessonVoice(deck: LessonVoice['deck']): LessonVoice {
  return {
    deck,
    fileOf: (recording) => {
      const url = BY_NAME.get(recording);
      return url === undefined ? undefined : Promise.resolve(url);
    },
  };
}
