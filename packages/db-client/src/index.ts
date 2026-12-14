// @bolusi/db-client — the thin DB-access wrapper (08 §3.2).
//
// The op-sqlite adapter is deliberately NOT re-exported here: it lives behind the
// `@bolusi/db-client/op-sqlite` subpath so importing this package stays safe in Node,
// where the JSI native module cannot load (testing-guide §2.3). Callers inject the
// adapter they need into `openClientDb`.
export {
  CLIENT_PRAGMAS,
  DEFAULT_DATABASE_NAME,
  DbOpenError,
  closeClientDb,
  getClientDb,
  isClientDbOpen,
  openClientDb,
} from './connection.js';
export type { ClientDb, DbKeyStore, DbOpenErrorCode, OpenClientDbOptions } from './connection.js';

export { DbError, classifyDbError, toDbError } from './driver.js';
export type {
  DbBatchCommand,
  DbBatchResult,
  DbDriver,
  DbDriverFactory,
  DbDriverOpenParams,
  DbErrorCode,
  DbPreparedStatement,
  DbQueryResult,
  DbRow,
  DbValue,
} from './driver.js';

export { createClientDialect } from './dialect/index.js';

export {
  AEAD_TAG_BYTES,
  createNodeCompatibleAead,
  type AeadCipher,
  type NodeCompatibleCryptoModule,
} from './crypto/aead.js';
export {
  Aes256GcmColumnCipher,
  ColumnCipherError,
  COLUMN_CIPHER_SCHEME_PREFIX,
  COMPRESSED_COLUMN_CIPHER_SCHEME_PREFIX,
  COLUMN_KEY_BYTES,
  COLUMN_NONCE_BYTES,
} from './crypto/column-cipher.js';
export { createColumnEncryptionPlugin } from './crypto/column-encryption-plugin.js';

export {
  checkCopiedOps,
  clearCopy,
  copyCheckPending,
  copyTables,
  finishCopy,
  installCopyChunks,
  readCopyChunks,
  readCopyHead,
  reclaimFreePages,
  type CopyCheckBatch,
  type CopyCheckDeps,
} from './copy.js';

export { createClientOpStore } from './op-store.js';
export type { OpStoreConnection } from './op-store.js';

export { CLIENT_MIGRATIONS, runClientMigrations } from './migrations/runner.js';
export type { MigrationRunResult, RunMigrationsOptions } from './migrations/runner.js';
export type { ClientMigration } from './migrations/types.js';

export type { ClientDatabase } from './generated/index.js';
