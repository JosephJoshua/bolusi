import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { Menu } from './Menu.js';
import { TooltipProvider } from './Tooltip.js';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('closes at the first Escape, its tooltip never opening over it', () => {
  vi.useFakeTimers();
  render(
    <TooltipProvider>
      <Menu
        tooltip={{ label: 'Maria', side: 'bottom' }}
        trigger={<button type="button">Akun</button>}
        items={[{ key: 'out', label: 'Keluar', onSelect: () => undefined }]}
      />
    </TooltipProvider>,
  );
  const trigger = screen.getByRole('button', { name: 'Akun' });
  fireEvent.pointerMove(trigger, { pointerType: 'mouse' });
  // The open menu covers the page before the button comes up, so no click reaches the trigger.
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' });
  expect(screen.queryByRole('menu')).not.toBeNull();
  act(() => vi.advanceTimersByTime(1000));
  expect(screen.queryByRole('tooltip')).toBeNull();
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
  act(() => vi.advanceTimersByTime(1000));
  expect(screen.queryByRole('menu')).toBeNull();
});
