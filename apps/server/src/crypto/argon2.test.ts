// The server's Argon2id gives the shared vectors' tags, so PINs and passwords hashed before it moved
// to hash-wasm still verify, and so do the ones the phones and the PC hash.
import { bytesToHex, hexToBytes } from '@bolusi/core';
import { argon2idVectors } from '@bolusi/test-support';
import { describe, expect, it } from 'vitest';

import { serverCryptoPort } from '../oplog/crypto.js';

describe('server Argon2id', () => {
  it.each(argon2idVectors)('derives the $name tag', async (vector) => {
    const tag = await serverCryptoPort.kdf(
      hexToBytes(vector.passwordHex),
      hexToBytes(vector.saltHex),
      {
        memoryCost: vector.memoryCost,
        timeCost: vector.timeCost,
        parallelism: vector.parallelism,
        outputLength: vector.outputLength,
        ...(vector.secretHex === '' ? {} : { secret: hexToBytes(vector.secretHex) }),
        ...(vector.associatedDataHex === ''
          ? {}
          : { associatedData: hexToBytes(vector.associatedDataHex) }),
      },
    );
    expect(bytesToHex(tag)).toBe(vector.tagHex);
  });
});
