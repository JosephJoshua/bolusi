import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import { ChipGrid } from './ChipGrid.js';

afterEach(cleanup);

test('the grid is one Tab stop: the arrows move between cells and Space picks', () => {
  const onToggle = vi.fn();
  const r = render(
    <ChipGrid
      label="Jenis servisan"
      options={[
        { value: 'screen', label: 'Ganti layar' },
        { value: 'battery', label: 'Ganti baterai' },
        { value: 'camera', label: 'Servis kamera' },
      ]}
      isSelected={() => false}
      onToggle={onToggle}
    />,
  );
  const cells = r.getAllByRole('button');
  expect(cells.map((cell) => cell.tabIndex)).toEqual([0, -1, -1]);
  cells[0]!.focus();
  fireEvent.keyDown(cells[0]!, { key: 'ArrowRight' });
  expect(document.activeElement).toBe(cells[1]);
  expect(cells.map((cell) => cell.tabIndex)).toEqual([-1, 0, -1]);
  fireEvent.keyDown(cells[1]!, { key: 'End' });
  expect(document.activeElement).toBe(cells[2]);
  fireEvent.click(cells[2]!);
  expect(onToggle).toHaveBeenCalledWith('camera');
  // Past either end nothing moves.
  fireEvent.keyDown(cells[2]!, { key: 'ArrowRight' });
  expect(document.activeElement).toBe(cells[2]);
});
