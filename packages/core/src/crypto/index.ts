// Crypto + canonicalization surface of @bolusi/core (05-operation-log §2–§4).
export {
  bytesToBase64,
  base64ToBytes,
  bytesToHex,
  bytesToUtf8,
  concatBytes,
  hexToBytes,
  isCanonicalBase64,
  utf8ToBytes,
} from './bytes.js';
export {
  canonicalizeJcs,
  JcsInputError,
  type JcsInputErrorCode,
  type JsonPrimitive,
  type JsonValue,
} from './jcs.js';
export {
  encryptColumnValue,
  openColumnValue,
  registerColumnCipher,
  type ColumnCipher,
  type OpenedColumnValue,
  SIGNED_CORE_SEAL,
  type SealOptions,
} from './column-cipher.js';
export {
  deriveMediaFileKey,
  frameCountFor,
  MediaFileCipher,
  onDiskFrameLength,
  onDiskFrameOffset,
  plaintextSizeFromOnDisk,
  MEDIA_FILE_FRAME_BYTES,
  MEDIA_FILE_FRAME_OVERHEAD,
  MEDIA_FILE_HEADER_BYTES,
  MEDIA_FILE_KEY_BYTES,
  MEDIA_FILE_NONCE_BASE_BYTES,
  MEDIA_FILE_NONCE_BYTES,
  MEDIA_FILE_ON_DISK_FRAME_BYTES,
  MEDIA_FILE_TAG_BYTES,
  type MediaFileAead,
} from './media-file-cipher.js';
export {
  ED25519_RAW_LENGTH,
  frameEd25519Pkcs8,
  frameEd25519Spki,
  PKCS8_ED25519_PREFIX,
  pointFromSpkiDer,
  SPKI_ED25519_PREFIX,
} from './ed25519-der.js';
export { compareCanonicalOrder, sortCanonical, type CanonicalOrderKey } from './order.js';
export {
  DEFAULT_KDF_PARAMS,
  type CryptoPort,
  type Ed25519KeyPair,
  type KdfParams,
} from './port.js';
export {
  hashSignedCore,
  operationFromSignedCoreJcs,
  signedCoreJcsOf,
  signOp,
  verifyOp,
  type SignedCoreDigest,
} from './signed-core.js';
