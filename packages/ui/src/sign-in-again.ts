/**
 * The way back in when the server did not take the signed-in person's PIN (core `PIN_REFUSED`):
 * what they may read beyond the device cannot come down until they sign in again. The app provides
 * it once, around every screen, so each read that hits it offers the same action. Platform-free, so
 * the phone and the PC share it.
 */
import { createContext, useContext } from 'react';

/** The error code a read fails with while the server has refused the person's PIN. */
export const PIN_REFUSED = 'PIN_REFUSED';

export interface SignInAgain {
  /** Already-localized ("Masuk lagi"). */
  readonly label: string;
  /** Already-localized: why, said under the read's own title when it brings no hint. */
  readonly hint: string;
  /** Locks the screen, so the person enters their PIN again and the server checks it afresh. */
  readonly onPress: () => void;
}

export const SignInAgainContext = createContext<SignInAgain | null>(null);

/** The app's sign-in-again action, or null outside a signed-in shell (the Gallery, tests). */
export function useSignInAgain(): SignInAgain | null {
  return useContext(SignInAgainContext);
}
