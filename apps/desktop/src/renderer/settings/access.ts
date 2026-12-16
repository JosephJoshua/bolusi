// What the PC's Settings may do for the person signed in, built from the core's state: their own
// PIN, colleagues' PINs and "Karyawan". Each part is present only for someone allowed it, so a page
// they may not use is absent rather than shown and refused; the core and the server still decide.
import type { AiLimitControls } from '@bolusi/device/bootstrap/ai-limits';
import type { DeviceControls } from '@bolusi/device/bootstrap/devices';
import type { StaffControls } from '@bolusi/device/bootstrap/staff';
import type { PinTargetUser } from '@bolusi/device/models/pin/pin-target';
import type { DeviceInfo } from '@bolusi/device/models/settings/model';
import type { ProofKind } from '@bolusi/device/models/approval-pin/model';
import type { Locale } from '@bolusi/i18n';

import type { ApprovalPinPort, ConfirmingOwner } from '../approval-pin.js';
import type { BrowserAlerts } from '../browser-push.js';

export interface StaffPinAccess {
  readonly canUnlock: boolean;
  readonly canReset: boolean;
  /** Colleagues whose PIN is locked on this PC now, for the count beside "PIN karyawan". */
  readonly lockedCount: number;
  readonly list: () => Promise<readonly PinTargetUser[]>;
  /** Each REJECTS with the core flow's DomainError. */
  readonly clearLockout: (targetUserId: string) => Promise<void>;
  readonly resetPin: (targetUserId: string, newPin: string) => Promise<void>;
}

export interface SettingsAccess {
  /** Change the signed-in person's own PIN; REJECTS with the flow's DomainError. */
  readonly changePin?: ((currentPin: string, newPin: string) => Promise<void>) | undefined;
  /**
   * Change the account password, for the main owner, who registers devices with it; REJECTS with a
   * `PasswordChangeError`.
   */
  readonly changePassword?:
    ((currentPassword: string, newPassword: string) => Promise<void>) | undefined;
  readonly staffPins?: StaffPinAccess | undefined;
  readonly staff?: StaffControls | undefined;
  /** "Perangkat": the store's devices and blocking a lost one; REJECTS with a `StaffAdminError`. */
  readonly devices?: DeviceControls | undefined;
  /** "Batas biaya AI", for someone who sets limits; REJECTS with a `StaffAdminError`. */
  readonly aiLimits?: AiLimitControls | undefined;
  /** This PC as registered; null before the core read it. */
  readonly device?: DeviceInfo | null | undefined;
  /** Rename this PC, for someone who may register devices here; REJECTS with a `StaffAdminError`. */
  readonly renameDevice?: ((name: string) => Promise<void>) | undefined;
  /** Switch this PC's language, for anyone signed in; the window follows once it is saved. */
  readonly chooseLocale?: ((locale: Locale) => Promise<void>) | undefined;
  /** This browser's notifications (the web app); absent on a PC. */
  readonly browserAlerts?: BrowserAlerts | undefined;
  /** Their approval PIN, for someone who makes owner's or manager's decisions here. */
  readonly approvalPin?:
    | {
        readonly port: ApprovalPinPort;
        readonly proofKinds: readonly ProofKind[];
        readonly owners: readonly ConfirmingOwner[];
      }
    | undefined;
}
