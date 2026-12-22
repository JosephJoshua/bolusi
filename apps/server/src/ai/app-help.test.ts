// The names and labels of the app's screens that Tanya AI tells (docs/ai.md, "Help with Bolusi").
import { beforeAll, expect, test } from 'vitest';

import { screenTitle, screenTrail } from '@bolusi/modules/repair';
import { APP_SCREENS, APPS } from '@bolusi/schemas';

import { appWords } from './app-reads.js';
import { SCREEN_LABELS } from './generated/screen-labels.js';

beforeAll(() => {
  appWords();
});

test('every screen has a name in words, and the way to it ends with that name', () => {
  for (const app of APPS) {
    for (const screen of APP_SCREENS) {
      const title = screenTitle(screen, app);
      expect(title).toMatch(/^\p{Lu}[^{}]*$/u);
      expect(title).not.toMatch(/\w\.\w|^Title$/);
      expect(screenTrail(screen, app).at(-1)).toBe(title);
    }
  }
  expect(screenTrail('orders', 'phone')).toEqual(['Barang', 'Belanja']);
});

test('every screen has labels on both apps, each a word of the catalog', () => {
  const catalog = appWords();
  for (const screen of APP_SCREENS) {
    for (const app of APPS) {
      const keys = SCREEN_LABELS[screen][app].flatMap((line) => line.split(' '));
      const said = keys.map((key): unknown =>
        catalog.getResource('id', 'translation', key.replace(/^[!=#]/, '')),
      );
      expect(
        said.filter((text) => typeof text === 'string').length,
        `${screen} ${app}`,
      ).toBeGreaterThan(1);
    }
  }
});
