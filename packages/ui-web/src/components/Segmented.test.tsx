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

test('a page filter too long for one line folds into a button that opens its options', () => {
  const wide = vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(2_000);
  const onChange = vi.fn();
  render(
    <Segmented
      options={[
        { value: '', label: 'Semua toko' },
        { value: 'a', label: 'Toko Abepura' },
      ]}
      value=""
      onChange={onChange}
      label="Toko"
      crowded="menu"
      testId="store"
    />,
  );
  wide.mockRestore();
  expect(screen.queryByRole('radio')).toBeNull();
  const button = screen.getByRole('button', { name: 'Toko: Semua toko' });
  fireEvent.keyDown(button, { key: 'Enter' });
  fireEvent.click(screen.getByRole('menuitem', { name: 'Toko Abepura' }));
  expect(onChange).toHaveBeenLastCalledWith('a');
});
