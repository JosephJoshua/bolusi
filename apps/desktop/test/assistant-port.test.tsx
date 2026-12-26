// Beranda and Tanya AI over the port to the core, which carries plain data only.
import { PLATFORM_PERMISSION } from '@bolusi/core';
import { createDemoAssistantControls } from '@bolusi/device/models/assistant/demo';
import { initI18n } from '@bolusi/i18n';
import { AHEAD_PERMISSIONS } from '@bolusi/modules/repair';
import { registerRepairCatalog } from '@bolusi/modules/repair/desktop';
import enRepairCatalog from '@bolusi/modules/repair/i18n/en.json';
import idRepairCatalog from '@bolusi/modules/repair/i18n/id.json';
import { TooltipProvider } from '@bolusi/ui-web';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { CoreView } from '../src/renderer/use-core.js';

import { ALL, FakeCore, OWNER, ready, session, signedIn } from './fake-core.js';
import { navButton, openPlace } from './desk.js';

let core: FakeCore;
/** What the demo was asked and may still be answering. */
const replies: unknown[] = [];

vi.mock('../src/renderer/use-core.js', () => ({
  useCore: (): CoreView => ({ mode: 'live', client: core.client, state: core.state }),
}));

const { App } = await import('../src/renderer/App.js');

beforeEach(() => {
  window.localStorage.clear();
  initI18n({ locale: 'id' });
  registerRepairCatalog({ id: idRepairCatalog, en: enRepairCatalog });
  const demo = createDemoAssistantControls();
  core = new FakeCore(
    ready({
      session: session({
        ...signedIn(OWNER, [...ALL, PLATFORM_PERMISSION.viewOverview, ...AHEAD_PERMISSIONS]),
        canAskAi: true,
        canSeeOverview: true,
      }),
    }),
  );
  for (const [name, answer] of Object.entries(demo) as [string, unknown][])
    if (typeof answer === 'function')
      core.answers[`assistant.${name}`] = (_user, ...args) => {
        const reply = answer(...args) as unknown;
        replies.push(reply);
        return reply;
      };
  core.answers['assistant.ask'] = () => new Promise(() => undefined);
  render(
    <TooltipProvider>
      <App />
    </TooltipProvider>,
  );
});
afterEach(async () => {
  cleanup();
  // The panel reads the kept conversations by itself: every read ends, and what waits on it runs,
  // before the page is taken away.
  await Promise.allSettled(replies.splice(0));
  await new Promise((done) => setTimeout(done, 50));
});

const retry = () => screen.queryByRole('button', { name: 'Coba lagi' });

it('opens a month of figures and the money ahead, both drawn as charts', async () => {
  await openPlace('Beranda');
  fireEvent.click(navButton('Ringkasan'));
  fireEvent.click(await screen.findByRole('radio', { name: 'Bulan ini' }));
  await waitFor(() =>
    expect(core.calls.filter(({ method }) => method === 'assistant.overview')).toHaveLength(2),
  );
  expect((await screen.findByTestId('desktop.beranda.cards')).textContent).toContain('Tertinggi');
  expect(retry()).toBeNull();
  fireEvent.click(navButton('Perkiraan uang'));
  await screen.findByTestId('desktop.ahead.now');
  expect(retry()).toBeNull();
});

it('sends the files of a question with it', async () => {
  await openPlace('Beranda');
  fireEvent.click(navButton('Ringkasan'));
  fireEvent.click(await screen.findByTestId('desktop.beranda.ask'));
  const field = await screen.findByPlaceholderText('Tulis pertanyaan');
  fireEvent.drop(field, {
    dataTransfer: {
      files: [new File(['a,b'], 'harga.csv', { type: 'text/csv' })],
      types: ['Files'],
    },
  });
  await screen.findByText('harga.csv');
  fireEvent.change(field, { target: { value: 'ringkas' } });
  fireEvent.keyDown(field, { key: 'Enter' });
  await waitFor(() => {
    const asked = core.calls.find(({ method }) => method === 'assistant.ask');
    expect(asked?.args[4]).toMatchObject({ files: [{ name: 'harga.csv' }] });
  });
});
