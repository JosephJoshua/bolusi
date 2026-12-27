/**
 * PrintStep — print a slip, or send it as a PDF (the customer's WhatsApp, a printer elsewhere).
 * The user picks the slip when there are two; the paper is this phone's, set in Settings. The page is
 * built from the ticket as it reads at that moment, then logged so the next print says "Cetak ulang".
 */
import { ConfirmSheet, SegmentedControl, color, space, type, Text } from '@bolusi/ui';
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { SlipPage } from '../constants.js';
import { printableSlips, timesPrinted } from '../flows.js';
import { tn, type RepairKey } from '../i18n.js';
import { PHONE_PAPERS, paperLabel, useDevicePaper } from '../paper.js';
import { slipDocument } from '../print.js';
import { logSlipPrinted, outputSlip } from '../slip-output.js';
import type { TicketDetailRow } from '../queries.js';
import { useActionRunner } from '../../screen-kit/index.js';
import { PaperPreview } from '../../screen-kit/screens/PaperPreview.js';
import { FlowScreen, type RepairChrome } from './parts.js';
import {
  PrinterProblem,
  usePrintSettings,
  usePrintStoreName,
  useRepairRuntime,
  type RepairPrinting,
} from '../runtime.js';

const SLIP_KEY: Readonly<Record<SlipPage, RepairKey>> = {
  intake: 'repair.print.intake',
  handover: 'repair.print.handover',
  travel: 'repair.print.travel',
};

const DONE_KEY = { print: 'repair.done.printed', share: 'repair.done.shared' } as const;

export interface PrintStepProps {
  readonly chrome: RepairChrome;
  readonly ticket: TicketDetailRow;
  readonly printing: RepairPrinting;
  /** The slip landed; `notice` says whether it was printed or sent. */
  readonly onDone: (notice: RepairKey) => void;
  readonly onCancel: () => void;
  readonly testID?: string | undefined;
}

export function PrintStep({
  chrome,
  ticket,
  printing,
  onDone,
  onCancel,
  testID = 'repair.print',
}: PrintStepProps): React.JSX.Element {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const slips = printableSlips(ticket);
  // Once the phone is ready, the bill is what the counter is likeliest to print.
  const [slip, setSlip] = useState<SlipPage>(slips[slips.length - 1]!);
  const { paper } = useDevicePaper(printing, PHONE_PAPERS);
  // The print dialog or share sheet could not say whether the slip went out: ask before logging it,
  // so a cancelled first one does not make the real first slip read "Cetak ulang".
  const [asking, setAsking] = useState<'print' | 'share' | null>(null);
  // The phone's print dialog or PDF never got ready: the platform gave up on it, so a retry works.
  const [stuck, setStuck] = useState(false);

  const output = (how: 'print' | 'share'): void => {
    setStuck(false);
    void runner
      .run(() =>
        outputSlip(runtime, printing, ticket, slip, PHONE_PAPERS, how).catch((error: unknown) => {
          if (!(error instanceof PrinterProblem) || error.reason !== 'stuck') throw error;
          setStuck(true);
          return 'cancelled' as const;
        }),
      )
      .then((outcome) => {
        if (outcome === 'unconfirmed') setAsking(how);
        else if (outcome === 'done') onDone(DONE_KEY[how]);
      });
  };

  const confirmOut = (how: 'print' | 'share'): void => {
    setAsking(null);
    void runner
      .run(() => logSlipPrinted(runtime, ticket.id, slip))
      .then((result) => {
        if (result !== undefined) onDone(DONE_KEY[how]);
      });
  };

  const printed = timesPrinted(ticket, slip);
  // What the paper will say, drawn small: the counter checks the servisan and the slip before printing.
  const settings = usePrintSettings();
  const storeName = usePrintStoreName();
  const preview = useMemo(
    () =>
      settings.status === 'ready'
        ? slipDocument(ticket, slip, {
            settings: settings.data,
            storeName,
            logo: null,
            signature: null,
            statusSite: null,
          })
        : null,
    [settings, storeName, ticket, slip],
  );

  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.print.title')}
      dirty={false}
      onBack={onCancel}
      primaryLabel={tn('repair.print.print')}
      onPrimary={() => output('print')}
      secondary={
        printing.throughBrowser === true
          ? undefined
          : {
              label: tn('repair.print.share'),
              onPress: () => output('share'),
              disabled: runner.busy,
              testID: `${testID}.share`,
            }
      }
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      notice={stuck ? tn('repair.print.problem.stuck') : null}
      onClearNotice={() => setStuck(false)}
      overlay={
        asking !== null ? (
          <ConfirmSheet
            title={tn(asking === 'print' ? 'repair.print.askTitle' : 'repair.print.askSentTitle')}
            message={asking === 'print' ? tn('repair.print.askMessage') : undefined}
            confirmLabel={tn(
              asking === 'print' ? 'repair.print.askYes' : 'repair.print.askSentYes',
            )}
            onConfirm={() => confirmOut(asking)}
            tone="primary"
            cancelLabel={tn('repair.print.askNo')}
            onCancel={() => setAsking(null)}
            testID={`${testID}.ask`}
          />
        ) : null
      }
      testID={testID}
    >
      {/* The header already says "Cetak nota": the choice needs no title of its own. */}
      <View testID={`${testID}.slipChoice`}>
        {slips.length > 1 ? (
          <SegmentedControl
            options={slips.map((value) => ({ value, label: tn(SLIP_KEY[value]) }))}
            value={slip}
            onChange={setSlip}

            testID={`${testID}.slip`}
          />
        ) : (
          <Text style={styles.slipName}>{tn(SLIP_KEY[slip])}</Text>
        )}
      </View>
      {preview === null ? null : (
        <View style={styles.preview}>
          <PaperPreview document={preview} testID={`${testID}.preview`} />
        </View>
      )}
      {/* One quiet line under the preview: the paper and, for a reprint, how often it was printed. */}
      {paper === null && printed === 0 ? null : (
        <Text style={[styles.aboutText, styles.facts]}>
          {paper === null ? null : (
            <Text testID={`${testID}.paper`}>
              {tn('repair.print.onPaper', { paper: paperLabel(paper) })}
            </Text>
          )}
          {paper !== null && printed > 0 ? ' · ' : null}
          {printed === 0 ? null : (
            <Text testID={`${testID}.reprint`}>
              {tn('repair.print.reprint', { count: printed })}
            </Text>
          )}
        </Text>
      )}
      {printing.throughBrowser === true ? (
        <Text style={[styles.aboutText, styles.facts]}>{tn('repair.printer.hintBrowser')}</Text>
      ) : null}
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  // What the chosen slip is, a little apart from the choice so it does not read as its label.
  slipName: { ...type.bodyBold, color: color.text },
  aboutText: { ...type.bodySm, color: color.textMuted },
  // The sheet sits on a grey desk so its white edge reads as paper.
  preview: {
    marginTop: space.lg,
    marginHorizontal: -space.lg,
    padding: space.lg,
    backgroundColor: color.surfaceAlt,
  },
  facts: { marginTop: space.sm },
});
