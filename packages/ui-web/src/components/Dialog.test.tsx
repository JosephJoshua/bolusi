// The keyboard around a dialog: in its first field when it opens, back on what opened it when it
// closes, and never on the close button by itself, where a scanner's Enter would throw the form away.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, test } from 'vitest';

import { Button } from './Button.js';
import { ConfirmDialog } from './ConfirmDialog.js';
import { Dialog } from './Dialog.js';

afterEach(cleanup);

/** A form behind a button, which asks before it drops what was typed. */
function Form({ field = true }: { readonly field?: boolean }): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  return (
    <>
      <Button label="Uang keluar" onClick={() => setOpen(true)} />
      {open ? (
        <Dialog
          open
          onRequestClose={() => setAsking(true)}
          title="Uang keluar"
          closeLabel="Tutup"
          testId="form"
        >
          {field ? <input aria-label="Jumlah" /> : null}
          <button type="button">Kategori</button>
        </Dialog>
      ) : null}
      <ConfirmDialog
        open={asking}
        title="Buang isian?"
        message="Isian ini belum disimpan."
        confirmLabel="Buang"
        cancelLabel="Lanjut mengisi"
        closeLabel="Tutup"
        onConfirm={() => {
          setAsking(false);
          setOpen(false);
        }}
        onCancel={() => setAsking(false)}
        testId="ask"
      />
    </>
  );
}

function openForm(): HTMLElement {
  const opener = screen.getByRole('button', { name: 'Uang keluar' });
  opener.focus();
  fireEvent.click(opener);
  return opener;
}

describe('the keyboard around a dialog', () => {
  test('starts in the first field', async () => {
    render(<Form />);
    openForm();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Jumlah')));
  });

  test('starts on the dialog itself when it has no field, not on its close button', async () => {
    render(<Form field={false} />);
    openForm();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('form')));
  });

  test('goes back to the field after a refused question, and to the opener after the form', async () => {
    render(<Form />);
    const opener = openForm();
    const field = await screen.findByLabelText('Jumlah');
    await waitFor(() => expect(document.activeElement).toBe(field));
    fireEvent.keyDown(field, { key: 'Escape' });
    fireEvent.click(await screen.findByTestId('ask.cancel'));
    await waitFor(() => expect(document.activeElement).toBe(field));

    fireEvent.keyDown(field, { key: 'Escape' });
    fireEvent.click(await screen.findByTestId('ask.confirm'));
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });
});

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

describe('where a dialog starts', () => {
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
