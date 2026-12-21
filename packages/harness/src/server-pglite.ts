// The in-process Postgres every harness server runs the real migrations on. One place makes it,
// so it always carries the extensions the migrations create (pg_trgm, for the chat search index):
// PGlite loads an extension only when it is handed over here.
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';

export function serverPglite(): PGlite {
  return new PGlite({ extensions: { pg_trgm } });
}
