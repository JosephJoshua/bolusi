// What the op log says of an opname's approval, read by the device for the opname's page.

/** An approval the server has not accepted: not judged yet, or refused and why. */
export type OpnameApproval =
  | { readonly state: 'waiting' }
  | { readonly state: 'refused'; readonly code: string; readonly reason: string | null };

export type OpnameApprovals = Readonly<Record<string, OpnameApproval>>;
