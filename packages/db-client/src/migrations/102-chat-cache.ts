// Client migration 102: a person's chats as this device keeps them (product-scope.md, "Internal
// chat"). The server holds every conversation; these rows are a cache and an outbox, keyed by the
// person, read back only on that person's next unlock. Device-local, never synced as operations.
// Every `body` is sealed by the column cipher: messages are private talk.
import type { ClientMigration } from './types.js';

export const chatCacheMigration: ClientMigration = {
  version: 102,
  name: 'chat_cache',
  statements: [
    `CREATE TABLE chat_cache (
  user_id    TEXT PRIMARY KEY,
  body       TEXT NOT NULL,
  updated_at INTEGER NOT NULL
)`,
    `CREATE TABLE chat_cache_conversations (
  user_id         TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  body            TEXT NOT NULL,
  PRIMARY KEY (user_id, conversation_id)
)`,
  ],
};
