import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import { Segmented } from './Segmented.js';

afterEach(cleanup);

test('an option whose value is empty is shown chosen and can be picked', () => {
  const onChange = vi.fn();
  const options = [
    { value: '', label: 'Semua toko' },
    { value: 'a', label: 'Toko Abepura' },
  ];
  const { rerender } = render(
    <Segmented options={options} value="" onChange={onChange} label="Toko" testId="store" />,
  );
  expect(screen.getByTestId('store.').getAttribute('data-state')).toBe('on');
  fireEvent.click(screen.getByTestId('store.a'));
  expect(onChange).toHaveBeenLastCalledWith('a');
  rerender(
    <Segmented options={options} value="a" onChange={onChange} label="Toko" testId="store" />,
  );
  fireEvent.click(screen.getByTestId('store.'));
  expect(onChange).toHaveBeenLastCalledWith('');
});
