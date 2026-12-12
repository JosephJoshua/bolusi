// Argon2id on the server, which checks every sign-in PIN, approval PIN and owner password. hash-wasm
// runs it about ten times faster than the pure-JS one (0.13 s against 1.5 s at the PIN cost), the
// same library the PC hashes PINs with. The rare call with associated data, which hash-wasm does
// not take, falls back to noble; both give the same bytes (test/oplog/crypto.test.ts).
import { argon2idAsync } from '@noble/hashes/argon2.js';
import { argon2id } from 'hash-wasm';

import type { KdfParams } from '@bolusi/core';

export function argon2idKdf(
  password: Uint8Array,
  salt: Uint8Array,
  params: KdfParams,
): Promise<Uint8Array> {
  if (params.associatedData !== undefined && params.associatedData.length > 0) {
    return argon2idAsync(password, salt, {
      m: params.memoryCost,
      t: params.timeCost,
      p: params.parallelism,
      dkLen: params.outputLength,
      ...(params.secret ? { key: params.secret } : {}),
      personalization: params.associatedData,
    });
  }
  return argon2id({
    password,
    salt,
    memorySize: params.memoryCost,
    iterations: params.timeCost,
    parallelism: params.parallelism,
    hashLength: params.outputLength,
    ...(params.secret ? { secret: params.secret } : {}),
    outputType: 'binary',
  });
}
