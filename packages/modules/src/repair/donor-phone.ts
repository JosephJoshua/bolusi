// Parts taken out of a dead phone (owner decision 2026-12-27, "All 13"). The stock rules ask this on
// the device and on the server: a part comes into stock from a phone only when the shop may keep that
// phone. That is a servisan of this store let go with Lepas HP, after the store's days or signed over
// by its customer, never one whose phone still belongs to somebody. One of each part listed for that
// phone, once (inventory refuses the rest), so an old phone brings in nothing that was never in it. It cost the shop nothing, so the server prices it at 0.
import type { Kysely } from 'kysely';

import type { StockSourceTarget } from '../inventory/stock-source.js';
import { REPAIR_TICKET_ENTITY, type DeviceLocation } from './constants.js';
import { stepRefusal } from './machine.js';
import { REPAIR_REFUSALS } from './rules.js';
import type { RepairDatabase } from './schema.js';

const { refuse } = REPAIR_REFUSALS;

export const donorPhoneSource: StockSourceTarget = {
  systemCost: () => Promise.resolve({ unitCost: 0, totalCost: null }),
  async check({ op, sourceId, qty, db }) {
    const ticket = await (db as Kysely<RepairDatabase>)
      .selectFrom('repairTickets')
      .select(['ticketNumber', 'location', 'deviceBrand', 'deviceModel'])
      .where('id', '=', sourceId)
      .where('tenantId', '=', op.tenantId)
      .where('storeId', '=', op.storeId ?? '')
      .executeTakeFirst();
    if (ticket === undefined) {
      throw refuse('ticketNotFound', {
        code: 'ENTITY_NOT_FOUND',
        details: { entityType: REPAIR_TICKET_ENTITY, entityId: sourceId },
      });
    }
    const refusal = stepRefusal('salvage', { location: ticket.location as DeviceLocation });
    if (refusal !== null) {
      throw refuse(refusal.reason, {
        details: { entityType: REPAIR_TICKET_ENTITY, entityId: sourceId },
        message: `ticket ${ticket.ticketNumber}: ${refusal.why}`,
      });
    }
    if (qty !== 1) {
      throw refuse('onePartEach', {
        code: 'VALIDATION_FAILED',
        details: { field: 'qty', issue: 'one of each part from a phone' },
      });
    }
    return {
      label: ticket.ticketNumber,
      fits: { brand: ticket.deviceBrand, model: ticket.deviceModel },
    };
  },
};
