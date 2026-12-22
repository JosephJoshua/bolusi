import { expect, test } from 'vitest';

import type { BlobStore } from '../media/blob-store.js';
import { storePhotos, type PhotoPart } from './ask-photos.js';

test('when one photo cannot be stored, the others are not left behind', async () => {
  const held = new Set<string>();
  let puts = 0;
  const store: BlobStore = {
    put: (key) => {
      puts += 1;
      if (puts === 1) return Promise.reject(new Error('no room'));
      held.add(key);
      return Promise.resolve();
    },
    getStream: () => Promise.reject(new Error('unused')),
    exists: (key) => Promise.resolve(held.has(key)),
    delete: (key) => {
      held.delete(key);
      return Promise.resolve();
    },
  };
  const photo: PhotoPart = { kind: 'image', mimeType: 'image/jpeg', base64: 'AA==' };
  await expect(storePhotos(store, 'tenant', [photo, photo, photo], 0)).rejects.toThrow('no room');
  expect(puts).toBe(3);
  expect(held.size).toBe(0);
});
