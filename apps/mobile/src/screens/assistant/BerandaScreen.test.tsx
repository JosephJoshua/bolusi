/** Beranda with no figures to show: the chosen period says so where its cards would stand. */
import { createDemoAssistantControls } from '@bolusi/device/models/assistant/demo';
import { expect, test } from 'vitest';

import { render, settle, text } from '../../../test/repair-support.js';
import { BerandaScreen } from './BerandaScreen.js';

test('a period that could not be counted says so in place of its cards', async () => {
  const demo = createDemoAssistantControls();
  const r = render(
    <BerandaScreen
      controls={{ ...demo, overview: () => Promise.resolve({ kind: 'offline' }) }}
      live={{ changes: undefined, offline: false }}
      assistant={demo}
      syncChip={null}
      avatar={null}
      onAsk={() => undefined}
      onOpen={() => undefined}
      onOpenSummary={() => undefined}
    />,
  );
  await settle();
  expect(r.query('beranda-cards')).toBeNull();
  expect(text(r, 'beranda-no-figures')).toBe('Angka hari ini belum ada');
});
