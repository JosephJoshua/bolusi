// @vitest-environment node
// Quitting right after a choice in Settings: the choice is on disk before the app goes.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { quitAfter } from '../src/main/core-process.js';
import { DeviceSettingsFile } from '../src/main/device-settings.js';

type BeforeQuit = (event: { preventDefault: () => void }) => void;
const electron = vi.hoisted(() => ({
  beforeQuit: null as BeforeQuit | null,
  quit: vi.fn<() => void>(),
}));

vi.mock('electron', () => ({
  app: {
    on: (_name: string, run: BeforeQuit): void => {
      electron.beforeQuit = run;
    },
    quit: electron.quit,
  },
}));

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'bolusi-quit-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

it('holds the quit until a setting picked just before it is saved', async () => {
  const settings = new DeviceSettingsFile(dir);
  quitAfter(() => settings.settled());
  const paper = { widthMm: 148, heightMm: 210 };
  let saved = false;
  void settings.update({ paper }).then(() => {
    saved = true;
  });
  const savedAtQuit = new Promise<boolean>((resolve) => {
    electron.quit.mockImplementation(() => resolve(saved));
  });
  const preventDefault = vi.fn<() => void>();
  electron.beforeQuit?.({ preventDefault });
  expect(preventDefault).toHaveBeenCalledOnce();
  expect(await savedAtQuit).toBe(true);
  expect((await new DeviceSettingsFile(dir).read()).paper).toEqual(paper);
  // The app's own second quit goes through.
  electron.beforeQuit?.({ preventDefault });
  expect(preventDefault).toHaveBeenCalledOnce();
});
