// Where a dialog puts the keyboard when it opens: the field to fill in, else the dialog itself, and
// never the close button, where Enter would throw the task away.
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test } from 'vitest';

import { Dialog } from './Dialog.js';

afterEach(cleanup);

function open(children: React.ReactNode, footer?: React.ReactNode): void {
  render(
    <Dialog
      open
      onRequestClose={() => undefined}
      title="Judul"
      closeLabel="Tutup"
      footer={footer}
      testId="dialog"
    >
      {children}
    </Dialog>,
  );
}

describe('Dialog focus', () => {
  test('opens on its first field', () => {
    open(<input aria-label="Nama" />);
    expect(document.activeElement).toBe(screen.getByLabelText('Nama'));
  });

  test('opens on itself when it begins with a choice, not on the close button', () => {
    open(
      <>
        <button type="button">Pilih</button>
        <input aria-label="Catatan" />
      </>,
    );
    expect(document.activeElement).toBe(screen.getByTestId('dialog'));
  });

  test('leaves focus where the dialog asked for it', () => {
    open(
      <input aria-label="Nama" />,
      <button type="button" autoFocus>
        Simpan
      </button>,
    );
    expect(document.activeElement).toBe(screen.getByText('Simpan'));
  });
});
