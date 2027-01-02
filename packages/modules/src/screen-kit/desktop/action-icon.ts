// The icons of a record page's moves on the PC, by the names the shared page gives them.
import {
  Ban,
  Banknote,
  Check,
  Copy,
  MessageSquareText,
  PackageCheck,
  PackageMinus,
  Pencil,
  Printer,
  ReceiptText,
  Send,
  Tag,
  Trash2,
  Truck,
  Undo2,
  type LucideIcon,
} from 'lucide-react';

import type { RecordActionIcon } from '../record-page.js';

export const ACTION_ICON: Readonly<Record<RecordActionIcon, LucideIcon>> = {
  answer: MessageSquareText,
  bill: ReceiptText,
  cancel: Ban,
  check: Check,
  copy: Copy,
  delete: Trash2,
  edit: Pencil,
  pay: Banknote,
  price: Tag,
  print: Printer,
  receive: PackageCheck,
  return: PackageMinus,
  send: Send,
  travel: Truck,
  undo: Undo2,
};
