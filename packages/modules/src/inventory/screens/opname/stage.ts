// An opname's stage as the phone's chip draws it: its words, tone and icon.
import type { OpnameStage } from '../../constants.js';
import { ti } from '../../i18n.js';
import { OPNAME_STAGE_CHIP } from '../../opname/view.js';

export function stageChip(stage: OpnameStage) {
  return { label: ti(`inventory.opname.stage.${stage}`), ...OPNAME_STAGE_CHIP[stage] };
}
