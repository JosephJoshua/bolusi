/**
 * The repair settings reached from Settings: the intake lists (`intakeOptions` route), the
 * cancellation fees (`cancelFees`), when a phone left in the store is flagged (`uncollectedDays`),
 * when the store is open (`storeHours`), the automatic WhatsApp messages (`automaticMessages`), the store's WhatsApp number
 * (`whatsAppNumber`), which repairs each technician does (`technicianSkills`),
 * what the slips print (`printSettings`), this phone's paper (`printPaper`, anyone who prints),
 * its Bluetooth receipt printer (`receiptPrinter`),
 * the main owner's search words (`searchWords`), and "Mulai menggunakan Bolusi" (`openingKit`, opened
 * from Kas). Like `RepairHome` it binds the runtime provider and publishes the
 * surface's back/leave to the shell, so hardware back and a header tap go through the screen's
 * discard confirm instead of dropping edits.
 */
import { repairAbilities } from '@bolusi/modules/repair';
import {
  CancelFeesScreen,
  IntakeOptionsScreen,
  MessagesScreen,
  OpeningKitScreen,
  PaperScreen,
  PrintSettingsScreen,
  RepairRuntimeProvider,
  StoreHoursScreen,
  TechnicianSkillsScreen,
  UncollectedDaysScreen,
  WhatsAppNumberScreen,
  type RepairRuntime,
} from '@bolusi/modules/repair/screens';
import { ReceiptPrinterScreen } from '@bolusi/modules/sales/screens';
import { SearchWordsScreen } from '@bolusi/modules/search-words/screens';
import { useEffect, useState, type ReactNode } from 'react';

import type { SurfaceNav } from '../../navigation/surface.js';
import { useRouteSurfaceNav } from '../../navigation/useRouteSurfaceNav.js';

export type RepairSettingsPage =
  | 'intakeOptions'
  | 'cancelFees'
  | 'uncollectedDays'
  | 'storeHours'
  | 'automaticMessages'
  | 'whatsAppNumber'
  | 'technicianSkills'
  | 'printSettings'
  | 'printPaper'
  | 'receiptPrinter'
  | 'searchWords'
  | 'openingKit';

export interface RepairSettingsRouteProps {
  readonly page: RepairSettingsPage;
  readonly runtime: RepairRuntime;
  readonly syncChip: ReactNode;
  readonly onClose: () => void;
  readonly onRegisterSurfaceNav?: ((nav: SurfaceNav | null) => void) | undefined;
}

export function RepairSettingsRoute({
  page,
  runtime,
  syncChip,
  onClose,
  onRegisterSurfaceNav,
}: RepairSettingsRouteProps): React.JSX.Element {
  const { registerDiscardGuard, registerStepBack } = useRouteSurfaceNav(
    onClose,
    onRegisterSurfaceNav,
  );

  // "Nomor WhatsApp" opened from the automatic messages, which it goes back to.
  const [linking, setLinking] = useState(false);
  const mayLink =
    runtime.whatsAppNumber !== undefined && repairAbilities(runtime.hasPermission).linkWhatsApp;
  useEffect(() => {
    if (!linking) return undefined;
    registerStepBack(() => {
      setLinking(false);
      return true;
    });
    return () => registerStepBack(null);
  }, [linking, registerStepBack]);

  return (
    <RepairRuntimeProvider runtime={runtime}>
      {page === 'openingKit' ? (
        <OpeningKitScreen
          chrome={{ syncChip, avatar: null }}
          onClose={onClose}
          onRegisterStepBack={registerStepBack}
        />
      ) : page === 'intakeOptions' ? (
        <IntakeOptionsScreen
          chrome={{ syncChip, avatar: null }}
          onClose={onClose}
          onRegisterDiscardGuard={registerDiscardGuard}
          onRegisterStepBack={registerStepBack}
        />
      ) : page === 'cancelFees' ? (
        <CancelFeesScreen
          chrome={{ syncChip, avatar: null }}
          onClose={onClose}
          onRegisterDiscardGuard={registerDiscardGuard}
        />
      ) : page === 'uncollectedDays' ? (
        <UncollectedDaysScreen
          chrome={{ syncChip, avatar: null }}
          onClose={onClose}
          onRegisterDiscardGuard={registerDiscardGuard}
        />
      ) : page === 'storeHours' ? (
        <StoreHoursScreen
          chrome={{ syncChip, avatar: null }}
          onClose={onClose}
          onRegisterDiscardGuard={registerDiscardGuard}
          onRegisterStepBack={registerStepBack}
        />
      ) : page === 'automaticMessages' && linking ? (
        <WhatsAppNumberScreen
          chrome={{ syncChip, avatar: null }}
          onClose={() => setLinking(false)}
        />
      ) : page === 'automaticMessages' ? (
        <MessagesScreen
          chrome={{ syncChip, avatar: null }}
          onClose={onClose}
          onLinkNumber={mayLink ? () => setLinking(true) : undefined}
          onRegisterDiscardGuard={registerDiscardGuard}
        />
      ) : page === 'whatsAppNumber' ? (
        <WhatsAppNumberScreen chrome={{ syncChip, avatar: null }} onClose={onClose} />
      ) : page === 'technicianSkills' ? (
        <TechnicianSkillsScreen
          chrome={{ syncChip, avatar: null }}
          onClose={onClose}
          onRegisterDiscardGuard={registerDiscardGuard}
        />
      ) : page === 'searchWords' ? (
        <SearchWordsScreen
          port={runtime.searchWords}
          chrome={{ syncChip, avatar: null }}
          onClose={onClose}
          onRegisterDiscardGuard={registerDiscardGuard}
        />
      ) : page === 'printPaper' ? (
        <PaperScreen chrome={{ syncChip, avatar: null }} onClose={onClose} />
      ) : page === 'receiptPrinter' ? (
        <ReceiptPrinterScreen chrome={{ syncChip, avatar: null }} onClose={onClose} />
      ) : (
        <PrintSettingsScreen
          chrome={{ syncChip, avatar: null }}
          onClose={onClose}
          onRegisterDiscardGuard={registerDiscardGuard}
        />
      )}
    </RepairRuntimeProvider>
  );
}
