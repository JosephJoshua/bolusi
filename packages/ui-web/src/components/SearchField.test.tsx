import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, test } from 'vitest';

import { SearchField } from './SearchField.js';
import { TooltipProvider } from './Tooltip.js';

afterEach(cleanup);

function Page(): React.JSX.Element {
  const [text, setText] = useState('');
  return (
    <TooltipProvider>
      <SearchField
        value={text}
        onChange={setText}
        placeholder="Nama"
        label="Cari"
        clearLabel="Hapus"
        shortcut="/"
      />
      <input aria-label="Catatan" />
    </TooltipProvider>
  );
}

test('the "/" it draws goes to it from anywhere on the page but another field', () => {
  render(<Page />);
  const search = screen.getByRole('searchbox', { name: 'Cari' });
  const note = screen.getByLabelText('Catatan');
  note.focus();
  fireEvent.keyDown(note, { key: '/' });
  expect(document.activeElement).toBe(note);
  note.blur();
  // The slash itself is not typed.
  expect(fireEvent.keyDown(document.body, { key: '/' })).toBe(false);
  expect(document.activeElement).toBe(search);
});

test('a dialog over the page keeps the key', () => {
  render(<Page />);
  const dialog = document.createElement('div');
  dialog.setAttribute('role', 'dialog');
  document.body.append(dialog);
  fireEvent.keyDown(document.body, { key: '/' });
  expect(document.activeElement).toBe(document.body);
  dialog.remove();
});

test('a barcode scanner reading a web address outside a field does not land in it', () => {
  render(<Page />);
  for (const key of 'S://') fireEvent.keyDown(document.body, { key });
  expect(document.activeElement).toBe(document.body);
});
