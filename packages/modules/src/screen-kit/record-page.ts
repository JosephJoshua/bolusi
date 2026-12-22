// What one record's page says, apart from how it is drawn: the module describes its record once
// (`bills/bill-page.ts`), and the phone (`screens/record-view.tsx`) and the PC
// (`desktop/record-view.tsx`) each draw the same description. What a page shows, in which state, and
// which moves it offers is decided in one place, so the two cannot come to disagree.

/** The status chip's mark, drawn from each app's own icons. */
export type RecordChipIcon = 'pending' | 'check' | 'warning' | 'remove';

/** A move the page offers. `move` is what the app then does; the module names its own. */
export interface RecordAction<Move> {
  /** The end of its test id, the same in both apps. */
  readonly id: string;
  readonly label: string;
  /** Read out instead of the label where several rows offer the same move. */
  readonly spoken?: string;
  readonly danger?: boolean;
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
  readonly detail: string | null;
  /** What needs a look on this line ("2 lebih banyak dari pesanan"). */
  readonly warning: string | null;
  readonly amount: number;
  /** Cancelled: its amount is struck through. */
  readonly struck?: boolean;
  readonly action?: RecordAction<Move> | null;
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

export type RecordBlock<Move> =
  | {
      readonly kind: 'rows';
      readonly id: string;
      readonly title: string;
      readonly rows: readonly RecordRow<Move>[];
      readonly totals: readonly RecordTotal[];
    }
  | { readonly kind: 'text'; readonly id: string; readonly text: string };

export interface RecordPage<Move> {
  /** Whose or what it is: the page's heading. */
  readonly title: string;
  readonly number: string;
  /** Read with the number: the supplier's own nota. */
  readonly reference: string;
  readonly chip: {
    readonly label: string;
    readonly icon: RecordChipIcon;
    readonly tone: 'neutral' | 'warning' | 'success';
  };
  /** The figure the page is opened for, the largest on it; null when it has none left. */
  readonly lead: string | null;
  /** When it is due, beside the chip; null when nothing is awaited. */
  readonly due: string | null;
  readonly facts: readonly RecordFact[];
  /** What someone should look at before going on, above the page. */
  readonly warning: string | null;
  /** The next step, the page's one main button. */
  readonly primary: RecordAction<Move> | null;
  /** A lesser move on an unfinished record. */
  readonly secondary: RecordAction<Move> | null;
  readonly blocks: readonly RecordBlock<Move>[];
  /** Who recorded it and when. */
  readonly recorded: string;
  /** The final moves, apart at the end of the page. */
  readonly last: readonly RecordAction<Move>[];
}
