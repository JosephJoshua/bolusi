// Everything a person can do from a servisan's page, in the one order both apps list it: the work,
// then the customer, then what is written down, and last the final moves, in red. A step keeps its
// place whatever the servisan's state, so it is found where it was the last time. Each app pictures
// every move (`TICKET_MOVE_ICON`); a new one does not compile without a place and a picture.
import { FINAL_ACTIONS, type TicketAction } from './flows.js';
import { tn, type RepairKey } from './i18n.js';

/** The servisan's own steps, and what its page offers beside them. */
export type TicketMove =
  | TicketAction
  | 'answer'
  | 'receive'
  | 'message'
  | 'nextPhone'
  | 'warrantyClaim'
  | 'refund'
  | 'takePart'
  | 'print'
  | 'history';

export type TicketMoveGroup = 'work' | 'customer' | 'record' | 'final';

/** Each move's group; the moves of a group are listed as they stand here. */
const MOVE_GROUP: Readonly<Record<TicketMove, TicketMoveGroup>> = {
  takeBack: 'work',
  claim: 'work',
  assign: 'work',
  start: 'work',
  resume: 'work',
  waitForParts: 'work',
  takePart: 'work',
  sendOut: 'work',
  markRepaired: 'work',
  markUnrepairable: 'work',
  reopen: 'work',
  reopenCancelled: 'work',
  handover: 'work',

  answer: 'customer',
  decidePrice: 'customer',
  message: 'customer',
  logCall: 'customer',
  receive: 'customer',
  refund: 'customer',
  warrantyClaim: 'customer',
  nextPhone: 'customer',

  addNote: 'record',
  agreeRisks: 'record',
  shopDamage: 'record',
  correctDetails: 'record',
  changeReadyBy: 'record',
  changePrice: 'record',
  proposePrice: 'record',
  changeCancelFee: 'record',
  print: 'record',
  history: 'record',

  release: 'final',
  giveToShop: 'final',
  cancel: 'final',
  undoHandover: 'final',
  markLost: 'final',
};

const ORDER = Object.keys(MOVE_GROUP) as readonly TicketMove[];

const GROUP_LABEL = {
  work: 'repair.moves.work',
  customer: 'repair.moves.customer',
  record: 'repair.moves.record',
} as const satisfies Record<Exclude<TicketMoveGroup, 'final'>, RepairKey>;

export interface TicketMoveSection<T> {
  readonly group: TicketMoveGroup;
  /** Null over the final moves: they stand apart in red. */
  readonly label: string | null;
  readonly items: readonly T[];
}

/** The moves offered, in their groups and order; a group with none is left out. */
export function ticketMoveSections<T extends { readonly key: TicketMove }>(
  moves: readonly T[],
): readonly TicketMoveSection<T>[] {
  return (['work', 'customer', 'record', 'final'] as const).flatMap((group) => {
    const items = moves
      .filter((move) => MOVE_GROUP[move.key] === group)
      .sort((one, two) => ORDER.indexOf(one.key) - ORDER.indexOf(two.key));
    return items.length === 0
      ? []
      : [{ group, label: group === 'final' ? null : tn(GROUP_LABEL[group]), items }];
  });
}

/** Whether a move ends the servisan or takes its handover back, so it is drawn in red. */
export function isFinalMove(move: TicketMove): boolean {
  return (FINAL_ACTIONS as ReadonlySet<TicketMove>).has(move);
}
