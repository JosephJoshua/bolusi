// A menu whose trigger also has a tooltip: the tooltip must not come up over the open menu, where it
// took the Escape meant for the menu.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { Menu } from './Menu.js';
import { TooltipProvider } from './Tooltip.js';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

test('one Escape closes a menu opened before its trigger’s tooltip was due', () => {
  render(
    <TooltipProvider>
      <Menu
        trigger={<button type="button">Menu akun</button>}
        tooltip={{ label: 'Rina Wanggai', side: 'bottom' }}
        items={[{ key: 'lock', label: 'Kunci layar', onSelect: () => undefined }]}
      />
    </TooltipProvider>,
  );
  const trigger = screen.getByRole('button', { name: 'Menu akun' });
  fireEvent.pointerMove(trigger, { pointerType: 'mouse' });
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' });
  expect(screen.queryByRole('menu')).not.toBeNull();
  act(() => void vi.advanceTimersByTime(1000));
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
  act(() => void vi.advanceTimersByTime(1000));
  expect(screen.queryByRole('menu')).toBeNull();
});
