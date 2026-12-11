// Client migration 93 — every category bon limit a list save set, kept with the time it took effect
// (`sales`), so a sale on bon is judged by the limit the selling phone knew. Mirrors server
// migration 0126.
//
// The new table rebuilds the sales projection from the log. Until it does, the limits standing now
// are copied in, so a sale on bon rung up meanwhile still finds them.
import type { ClientMigration } from './types.js';

export const salesCategoryBonLimitsMigration: ClientMigration = {
  version: 93,
  name: 'sales_category_bon_limits',
  statements: [
    `CREATE TABLE sales_category_bon_limits (
  id          TEXT NOT NULL,
  tenant_id   TEXT NOT NULL,
  category_id TEXT NOT NULL,
  bon_limit   INTEGER NOT NULL,
  set_by      TEXT NOT NULL,
  set_at      INTEGER NOT NULL,
  PRIMARY KEY (id, category_id)
)`,
    `CREATE INDEX idx_sales_category_bon_limits ON sales_category_bon_limits (tenant_id, category_id, set_at)`,
    `INSERT INTO sales_category_bon_limits (id, tenant_id, category_id, bon_limit, set_by, set_at)
SELECT id, tenant_id, id, bon_limit, updated_by, updated_at FROM sales_price_categories WHERE archived = 0`,
  ],
};
