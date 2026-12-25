// Where an opname's approval stands with the server, as its page and rows say it. An approver who
// may not read costs cannot be held to their loss limit on the device, so the opname waits for the
// server's check, and a refusal shows on the opname itself.
import { translateRejection } from '@bolusi/i18n';

import { INVENTORY_PERMISSION } from '../constants.js';
import { ti } from '../i18n.js';
import type { InventoryRuntime } from '../runtime.js';
import type { OpnameApproval, OpnameApprovals } from './approval-state.js';
import type { OpnameRow } from './queries.js';
import { OPNAME_STAGE_CHIP } from './view.js';

export function readApprovals(
  runtime: InventoryRuntime,
  opnameIds: readonly string[],
): Promise<OpnameApprovals> {
  return runtime.opnameApprovals?.(opnameIds) ?? Promise.resolve({});
}

/** Whether the approval still waits for the server to check it against the approver's limit. */
function unchecked(
  runtime: InventoryRuntime,
  opname: Pick<OpnameRow, 'stage' | 'closedBy'>,
  approval: OpnameApproval | undefined,
): boolean {
  if (opname.stage !== 'approved' || approval?.state !== 'waiting') return false;
  return opname.closedBy === runtime.userId
    ? !runtime.hasPermission(INVENTORY_PERMISSION.readCost)
    : opname.closedBy !== null &&
        !runtime.colleagueHasPermission(opname.closedBy, INVENTORY_PERMISSION.readCost);
}

/** The opname's stage as its chip says it. */
export function opnameStageChip(
  runtime: InventoryRuntime,
  opname: Pick<OpnameRow, 'stage' | 'closedBy'>,
  approval: OpnameApproval | undefined,
): { readonly label: string } & (typeof OPNAME_STAGE_CHIP)[keyof typeof OPNAME_STAGE_CHIP] {
  return unchecked(runtime, opname, approval)
    ? { label: ti('inventory.opname.stage.unchecked'), tone: 'warning', icon: 'pending' }
    : { label: ti(`inventory.opname.stage.${opname.stage}`), ...OPNAME_STAGE_CHIP[opname.stage] };
}

/** What the opname's page says after the server refused this person's approval; null for none. */
export function refusedApprovalText(approval: OpnameApproval | undefined): string | null {
  return approval?.state !== 'refused'
    ? null
    : ti('inventory.opname.approve.refused', {
        reason: translateRejection(approval.code, approval.reason),
      });
}
