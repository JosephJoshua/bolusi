// The web app's crypto, in the core's worker: the audited noble libraries for Ed25519, SHA-256, HMAC
// and AES-256-GCM, synchronous as the shared CryptoPort asks, and hash-wasm for Argon2 as on the PC.
// Randomness is the browser's own `crypto.getRandomValues`.
import { gcm } from '@noble/ciphers/aes.js';
import { ed25519 } from '@noble/curves/ed25519.js';
import { argon2idAsync } from '@noble/hashes/argon2.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { argon2id } from 'hash-wasm';

import type { CryptoPort, KdfParams, Sha256Factory } from '@bolusi/core';
import { AEAD_TAG_BYTES, type AeadCipher } from '@bolusi/db-client';

function randomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length);
  // getRandomValues fills at most 64 KiB a call.
  for (let at = 0; at < length; at += 65536) {
    globalThis.crypto.getRandomValues(out.subarray(at, Math.min(length, at + 65536)));
  }
  return out;
}

function kdf(password: Uint8Array, salt: Uint8Array, params: KdfParams): Promise<Uint8Array> {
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

export const webCryptoPort: CryptoPort = {
  sha256: (data) => sha256(data),
  ed25519Keygen(seed) {
    const secretKey = seed === undefined ? randomBytes(32) : Uint8Array.from(seed);
    return { secretKey, publicKey: ed25519.getPublicKey(secretKey) };
  },
  ed25519GetPublicKey: (secretKey) => ed25519.getPublicKey(secretKey),
  sign: (message, secretKey) => ed25519.sign(message, secretKey),
  verify(signature, message, publicKey) {
    try {
      return ed25519.verify(signature, message, publicKey);
    } catch {
      return false;
    }
  },
  kdf,
  randomBytes,
};

/** The at-rest column cipher: AES-256-GCM with the tag after the ciphertext, as on the PC and phone. */
export const webColumnAead: AeadCipher = {
  seal: (key, nonce, plaintext) => gcm(key, nonce).encrypt(plaintext),
  open(key, nonce, sealed) {
    if (sealed.length < AEAD_TAG_BYTES) {
      throw new RangeError('AEAD blob shorter than the authentication tag');
    }
    return gcm(key, nonce).decrypt(sealed);
  },
  randomBytes,
  hmacSha256: (key, data) => hmac(sha256, key, data),
};

export const webSha256: Sha256Factory = () => {
  const hash = sha256.create();
  return {
    update: (data) => {
      hash.update(data);
    },
    digestHex: () => bytesToHex(hash.digest()),
  };
};
