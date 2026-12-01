// An online call the server refused as an owner's or manager's decision made from a shared device
// without the approval PIN (server auth/permissions.ts `DECISION_PIN_REQUIRED`). Each transport of
// such calls throws it as the same refusal a pushed decision gets, so the app asks for the approval
// PIN and sends the call once more (core port.ts `askingDecision`).
import { approvalPinRefusal } from '@bolusi/core';

/** The refusal when `response` is that answer, else null. Reads a clone: the body stays unread. */
export async function decisionRefusal(response: Response): Promise<Error | null> {
  if (response.status !== 403) return null;
  const json = (await response
    .clone()
    .json()
    .catch(() => null)) as { readonly error?: { readonly code?: unknown } } | null;
  return json?.error?.code === 'DECISION_PIN_REQUIRED' ? approvalPinRefusal() : null;
}
