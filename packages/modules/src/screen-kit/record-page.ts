// What one record's page says, apart from how it is drawn: the module describes its record once
// (`bills/bill-page.ts`), and the phone (`screens/record-view.tsx`) and the PC
// (`desktop/record-view.tsx`) each draw the same description. What a page shows, in which state, and
// which moves it offers is decided in one place, so the two cannot come to disagree.

import type { QueryState } from './query-state.js';

/** The status chip's mark, drawn from each app's own icons. */
export type RecordChipIcon = 'pending' | 'check' | 'warning' | 'remove' | 'edit';

/** What a move does, drawn from each app's own icons. */
export type RecordActionIcon =
  | 'answer'
  | 'bill'
  | 'cancel'
  | 'check'
  | 'copy'
  | 'delete'
  | 'edit'
  | 'pay'
  | 'price'
  | 'print'
  | 'receive'
  | 'return'
  | 'send'
  | 'travel'
  | 'undo';

/** A move the page offers. `move` is what the app then does; the module names its own. */
export interface RecordAction<Move> {
  /** The end of its test id, the same in both apps. */
  readonly id: string;
  readonly label: string;
  readonly icon: RecordActionIcon;
  /** Read out instead of the label where several rows offer the same move. */
  readonly spoken?: string;
  readonly danger?: boolean;
  /** On a phone's row, the row itself is the button and this label is only read out. */
  readonly quiet?: boolean;
  readonly move: Move;
}

/** A line of the record's facts: what it is about (`text`) or a detail of it (`muted`). */
export interface RecordFact {
  readonly id: string;
  readonly text: string;
  readonly tone: 'text' | 'muted';
}

/** One line of a list on the page: a part, a payment. */
export interface RecordRow<Move> {
  readonly id: string;
  readonly title: string;
  /** One fact a line. */
  readonly detail: string | null;
  /** Where it stands now, while something is awaited on it ("2 masih di supplier"). */
  readonly standing?: string | undefined;
  /** What needs a look on this line ("2 lebih banyak dari pesanan"). */
  readonly warning: string | null;
  /** Null while nobody has typed it. */
  readonly amount: number | null;
  /** At its end instead of an amount: how many ("1 dari 4"), `over` when more than there should be. */
  readonly count?: { readonly text: string; readonly over: boolean };
  /** Cancelled: its amount is struck through. */
  readonly struck?: boolean;
  readonly action?: RecordAction<Move> | null;
  /** Another record the whole row opens. */
  readonly open?: Move;
}

/** A line of the sum under a list. */
export interface RecordTotal {
  readonly id: string;
  readonly label: string;
  readonly amount: number;
  readonly strong?: boolean;
  readonly struck?: boolean;
  /** A line above it: what comes before adds up to it. */
  readonly ruled?: boolean;
}

/** Something that happened to the record, as its history lists it. */
export interface RecordEvent<Move = never> {
  readonly key: string;
  readonly title: string;
  readonly meta: string;
  readonly detail?: string;
  readonly badge?: string;
  readonly tone?: 'danger';
  /** What the event opens: the photo that came with it. */
  readonly open?: Move;
}

export interface RecordDetail {
  readonly key: string;
  readonly label: string;
  readonly value: string;
  /** One long code takes the whole row, so it never breaks in two. */
  readonly wide?: boolean;
}

interface RecordSection<Move> {
  readonly id: string;
  readonly title: string;
  /** A move on this list, beside its title. */
  readonly action?: RecordAction<Move>;
  /** On a tablet it sits beside the record instead of under it. */
  readonly beside?: boolean;
}

export type RecordBlock<Move> =
  | (RecordSection<Move> & {
      readonly kind: 'rows';
      readonly rows: readonly RecordRow<Move>[];
      readonly totals: readonly RecordTotal[];
      /** Said in place of the rows when there are none. */
      readonly empty?: string;
      /** What the sum still leaves out, above it. */
      readonly note?: { readonly id: string; readonly text: string };
    })
  /** A section read apart from the record: still loading, or not to be read here. */
  | (RecordSection<Move> & {
      readonly kind: 'unread';
      readonly query: Exclude<QueryState<unknown>, { readonly status: 'ready' }>;
      readonly onRetry: () => void;
    })
  | (RecordSection<Move> & {
      readonly kind: 'history';
      readonly events: readonly RecordEvent<Move>[];
    })
  /** Named details of the record, side by side: how a Kiriman travels. */
  | (RecordSection<Move> & {
      readonly kind: 'details';
      readonly details: readonly RecordDetail[];
      /** Said in place of the details when there are none. */
      readonly empty: string;
    })
  | { readonly kind: 'text'; readonly id: string; readonly text: string };

export interface RecordPage<Move> {
  /** Whose or what it is: the page's heading. */
  readonly title: string;
  readonly number: string;
  /** Read with the number: the supplier's own nota; null when the number is all it goes by. */
  readonly reference: string | null;
  readonly chip: {
    readonly label: string;
    readonly icon: RecordChipIcon;
    readonly tone: 'neutral' | 'warning' | 'success' | 'danger';
  };
  /** The figure the page is opened for, the largest on it; null when it has none left. */
  readonly lead: string | null;
  /** When: the day it is due, or was made, beside the chip; null when nothing is awaited. */
  readonly when: string | null;
  readonly facts: readonly RecordFact[];
  /** What someone should look at before going on, above the page, and the move that settles it. */
  readonly warning: {
    readonly id: string;
    readonly text: string;
    readonly action: RecordAction<Move> | null;
  } | null;
  /** The next step, the page's one main button. */
  readonly primary: RecordAction<Move> | null;
  /** A lesser move on an unfinished record. */
  readonly secondary: RecordAction<Move> | null;
  /** Sends the record to someone outside the shop. */
  readonly send: RecordAction<Move> | null;
  /** The rarer moves, behind "Lainnya". */
  readonly more: readonly RecordAction<Move>[];
  readonly blocks: readonly RecordBlock<Move>[];
  /** Who recorded it and when; null when the facts say it. */
  readonly recorded: string | null;
  /** The final moves, apart at the end of the page. */
  readonly last: readonly RecordAction<Move>[];
}
