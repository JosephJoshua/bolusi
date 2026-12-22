// The stage chips' icons on the PC, by the names the shared chip maps give them.
import { Ban, Check, Clock, Pencil, TriangleAlert, type LucideIcon } from 'lucide-react';

import type { RecordChipIcon } from '../record-page.js';

export const CHIP_ICON: Readonly<Record<RecordChipIcon, LucideIcon>> = {
  pending: Clock,
  check: Check,
  warning: TriangleAlert,
  remove: Ban,
  edit: Pencil,
};
