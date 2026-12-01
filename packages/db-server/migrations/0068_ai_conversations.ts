// Tanya AI conversations (docs/ai.md, "Conversations"): each person's own questions and the
// answers worded then, with the figures they came from, so a follow-up reads the earlier questions
// and a conversation can be opened again. Server-only: never synced to a device. Kept 90 days
// after the last question.
import { sql, type Kysely } from 'kysely';

import { secureTenantTable } from '../src/schema/security.js';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE ai_conversations (
      tenant_id  uuid NOT NULL REFERENCES tenants(id),
      id         uuid NOT NULL,
      user_id    uuid NOT NULL,
      title      text NOT NULL,
      created_at bigint NOT NULL,
      updated_at bigint NOT NULL,
      PRIMARY KEY (tenant_id, id)
    )
  `.execute(db);
  await sql`CREATE INDEX ai_conversations_user ON ai_conversations (tenant_id, user_id, updated_at)`.execute(
    db,
  );
  await secureTenantTable(db, 'ai_conversations');
  await sql`
    CREATE TABLE ai_turns (
      tenant_id       uuid NOT NULL REFERENCES tenants(id),
      id              uuid NOT NULL,
      conversation_id uuid NOT NULL,
      question        text NOT NULL,
      answer          text,
      queries         jsonb NOT NULL,
      results         jsonb NOT NULL,
      follow_ups      jsonb NOT NULL,
      today           text NOT NULL,
      helpful         boolean,
      created_at      bigint NOT NULL,
      PRIMARY KEY (tenant_id, id),
      FOREIGN KEY (tenant_id, conversation_id) REFERENCES ai_conversations (tenant_id, id)
        ON DELETE CASCADE
    )
  `.execute(db);
  await sql`CREATE INDEX ai_turns_conversation ON ai_turns (tenant_id, conversation_id, created_at)`.execute(
    db,
  );
  await secureTenantTable(db, 'ai_turns');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE ai_turns`.execute(db);
  await sql`DROP TABLE ai_conversations`.execute(db);
}
