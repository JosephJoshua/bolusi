// A held-back save asks its question in the dialog's footer: the press that raised it, doubled by a
// quick hand, must not answer it, or the slip it caught is saved after all.
import { initI18n } from '@bolusi/i18n';
import { TaskDialog } from '@bolusi/modules/screen-kit/desktop';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

beforeEach(() => {
  initI18n({ locale: 'id' });
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const QUESTION = 'Stok LCD 3. Benar kirim 50? Tekan lagi untuk mengirim.';

function Send({ onSend }: { readonly onSend: () => void }): React.JSX.Element {
  const [asked, setAsked] = useState(false);
  return (
    <TaskDialog
      title="Kirim barang"
      runner={{ run: async () => undefined, busy: false, errorCode: null, clearError: () => {} }}
      dirty
      discard={{ title: '', message: '', confirm: '', keep: '' }}
      onClose={() => {}}
      submitLabel="Kirim"
      onSubmit={() => (asked ? onSend() : setAsked(true))}
      ask={asked ? QUESTION : null}
      testId="send"
    >
      {null}
    </TaskDialog>
  );
}

it('takes a second press only once its question could be read', () => {
  const onSend = vi.fn();
  render(<Send onSend={onSend} />);
  const send = screen.getByTestId('send.submit');
  fireEvent.click(send);
  expect(screen.getByRole('alert').textContent).toContain('Benar kirim 50?');
  vi.advanceTimersByTime(200);
  fireEvent.click(send);
  expect(onSend).not.toHaveBeenCalled();
  vi.advanceTimersByTime(500);
  fireEvent.click(send);
  expect(onSend).toHaveBeenCalledOnce();
});
