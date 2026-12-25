// "Periksa sekarang" on the page of a browser that waits for its owner says what it found.
import { SyncTransportError } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, expect, it } from 'vitest';

import { RequestWaitingScreen } from '../src/renderer/auth/RequestWaitingScreen.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
});
afterEach(cleanup);

it.each([
  ['no answer from the owner yet', () => Promise.resolve(), 'Belum disetujui.'],
  ['no internet', () => Promise.reject(new TypeError('fetch failed')), 'Tidak ada internet.'],
  [
    'a line that hangs',
    () => Promise.reject(new SyncTransportError('no answer', { code: null, status: null })),
    'Server belum bisa dihubungi. Coba lagi.',
  ],
])('%s', async (_, onCheck, said) => {
  render(
    <RequestWaitingScreen
      request={{ storeName: 'Toko Utama', status: 'pending' }}
      onCheck={onCheck}
      onCancel={() => Promise.resolve()}
    />,
  );
  expect(screen.getByTestId('request.answer').textContent).toBe('');
  fireEvent.click(screen.getByTestId('request.check'));
  await waitFor(() =>
    expect(screen.getByTestId('request.answer').textContent?.replaceAll('\u00a0', ' ')).toContain(
      said,
    ),
  );
});
