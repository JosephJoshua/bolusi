// A KTP read on the phone itself, over a fake native text reader.
import type { MediaRef } from '@bolusi/schemas';
import { expect, test } from 'vitest';

import { createKtpTextReader } from './ktp-reader.js';

const PHOTO: MediaRef = {
  mediaId: '01920000-0000-7000-8000-0000000000f1',
  sha256: 'a'.repeat(64),
  mime: 'image/jpeg',
  type: 'image',
  sizeBytes: 10,
  capturedAt: 1,
  location: null,
  userId: 'u-1',
  deviceId: 'd-1',
};
const ready = () => Promise.resolve({ kind: 'ready', uri: 'file:///ktp.jpg' } as const);

test('the photo just taken is read, and one with no NIK or name says so', async () => {
  const asked: string[] = [];
  const read = createKtpTextReader(ready, (uri) => {
    asked.push(uri);
    return Promise.resolve([
      'PROVINSI PAPUA BARAT',
      'NIK : 9271011203900001',
      'Nama : YOHANIS CONTOH',
    ]);
  });
  expect(await read(PHOTO)).toEqual({
    kind: 'read',
    result: { nik: '9271011203900001', name: 'YOHANIS CONTOH' },
  });
  expect(asked).toEqual(['file:///ktp.jpg']);
  expect(await createKtpTextReader(ready, () => Promise.resolve(['meja']))(PHOTO)).toEqual({
    kind: 'unread',
  });
});

test('a photo that cannot be opened, or a reader that fails, leaves the person typing', async () => {
  const gone = createKtpTextReader(
    () => Promise.resolve({ kind: 'unavailable' } as const),
    () => Promise.reject(new Error('never asked')),
  );
  expect(await gone(PHOTO)).toEqual({ kind: 'unavailable' });
  expect(
    await createKtpTextReader(ready, () => Promise.reject(new Error('no model')))(PHOTO),
  ).toEqual({ kind: 'unavailable' });
});
