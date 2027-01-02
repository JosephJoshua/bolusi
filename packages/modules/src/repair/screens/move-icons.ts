// The picture of every move on a servisan, on its button and in "Lainnya": the phone's drawing of
// the same ones as the PC's (`desktop/move-icons.ts`).
import type { IconName } from '@bolusi/ui';

import type { TicketMove } from '../ticket-moves.js';

export const TICKET_MOVE_ICON: Readonly<Record<TicketMove, IconName>> = {
  takeBack: 'receivePhone',
  claim: 'takeWork',
  assign: 'staff',
  start: 'play',
  resume: 'play',
  waitForParts: 'waiting',
  takePart: 'parts',
  sendOut: 'shipping',
  markRepaired: 'check',
  markUnrepairable: 'unrepairable',
  reopen: 'restart',
  reopenCancelled: 'restart',
  handover: 'handPhone',
  answer: 'order',
  decidePrice: 'price',
  message: 'order',
  logCall: 'phone',
  receive: 'money',
  refund: 'pay',
  warrantyClaim: 'warranty',
  nextPhone: 'receivePhone',
  addNote: 'note',
  agreeRisks: 'limits',
  shopDamage: 'storeFault',
  correctDetails: 'edit',
  changeReadyBy: 'calendar',
  changePrice: 'price',
  proposePrice: 'price',
  changeCancelFee: 'price',
  print: 'print',
  history: 'history',
  release: 'consigned',
  giveToShop: 'consigned',
  cancel: 'ban',
  undoHandover: 'undo',
  markLost: 'lost',
};
