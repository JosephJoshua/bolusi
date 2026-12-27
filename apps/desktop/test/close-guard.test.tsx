// Closing with something half filled in: the PC's window asks in the app's own words, while in a
// browser only the browser's own question shows, since a page cannot close its tab.
import { initI18n } from '@bolusi/i18n';
import { TooltipProvider } from '@bolusi/ui-web';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { CloseGuard } from '../src/renderer/close-guard.js';

const page = window as { bolusi?: unknown };

beforeEach(() => initI18n({ locale: 'id' }));
afterEach(() => {
  cleanup();
  delete page.bolusi;
});

function leaveWithAForm(): Event {
  render(
    <TooltipProvider>
      <div data-unsaved="true" />
      <CloseGuard />
    </TooltipProvider>,
  );
  const leaving = new Event('beforeunload', { cancelable: true });
  act(() => void window.dispatchEvent(leaving));
  return leaving;
}

it('asks in its own window on the PC', () => {
  page.bolusi = { window: {} };
  expect(leaveWithAForm().defaultPrevented).toBe(true);
  expect(screen.getByTestId('desktop.closeGuard')).toBeTruthy();
});

it('leaves the question to the browser', () => {
  page.bolusi = { core: {} };
  expect(leaveWithAForm().defaultPrevented).toBe(true);
  expect(screen.queryByTestId('desktop.closeGuard')).toBeNull();
  // Staying does not give the next attempt a free pass.
  const again = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(again);
  expect(again.defaultPrevented).toBe(true);
});
