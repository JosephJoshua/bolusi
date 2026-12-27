import type {
  StatementElsewhereReq,
  StatementElsewhereRes,
  StatementLedger,
} from '@bolusi/schemas';

/** What one store recorded into the account, and until when all its devices have reported. */
export type StoreRecorded = StatementElsewhereRes['stores'][number];

export type StatementElsewhereOutcome =
  | {
      readonly kind: 'listed';
      /** This store's own, as far as its devices have reported; null when it does not use it. */
      readonly own: StoreRecorded | null;
      readonly others: readonly StoreRecorded[];
      /** The account by the books of all of them together. */
      readonly ledger: StatementLedger;
    }
  | {
      /** `denied`: they may not tick payments, or read Kas, at every store using the account. */
      readonly kind: 'offline' | 'denied' | 'unavailable';
      /** Whether this store has no other device, whose records could be missing here. */
      readonly alone: boolean;
    };

/** What the server holds of the stores using an account, for a device that may lack some of it. */
export type StatementElsewhere = (ask: StatementElsewhereReq) => Promise<StatementElsewhereOutcome>;

/** The server's plain answer, before a device tells its own store apart (`statementElsewhere`). */
export type StatementServerRead = (
  ask: StatementElsewhereReq,
) => Promise<
  | { readonly kind: 'listed'; readonly res: StatementElsewhereRes }
  | { readonly kind: 'offline' | 'denied' | 'unavailable' }
>;
