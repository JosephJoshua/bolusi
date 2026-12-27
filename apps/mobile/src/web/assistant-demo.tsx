/**
 * "Tanya AI" in the visual harness: the real `AssistantScreen` over canned answers. `offline`
 * opens with no connection, said at once, and answers every question so; `summaryDay` opens as
 * the evening notification does.
 */
import {
  createDemoAssistantControls,
  createDemoVoiceRecorder,
} from '@bolusi/device/models/assistant/demo';
import type { DemoAhead } from '@bolusi/device/models/assistant/demo-ahead';
import { DownloadProvider } from '@bolusi/modules/screen-kit';
import { REPORTS, type ReportId } from '@bolusi/schemas';
import { useMemo, useState } from 'react';

import { DEMO_ASK_PHOTOS } from './chat-demo.js';
import { AssistantScreen } from '../screens/assistant/AssistantScreen.js';
import { AheadScreen } from '../screens/assistant/AheadScreen.js';
import { BerandaScreen } from '../screens/assistant/BerandaScreen.js';
import {
  BerandaReportsSheet,
  BerandaSections,
  ReportsScreen,
  type BerandaSection,
} from '../screens/assistant/ReportsScreen.js';

export function AssistantDemo({
  offline = false,
  summaryDay,
}: {
  readonly offline?: boolean;
  readonly summaryDay?: string;
}): React.JSX.Element {
  const controls = useMemo(
    () =>
      offline
        ? {
            ...createDemoAssistantControls(),
            ask: () => Promise.resolve({ kind: 'offline' as const }),
            opening: () => Promise.resolve({ kind: 'offline' as const }),
          }
        : createDemoAssistantControls(),
    [offline],
  );
  return (
    <AssistantScreen
      controls={controls}
      useVoiceRecorder={useDemoVoiceRecorder}
      photoParts={DEMO_ASK_PHOTOS}
      summaryDay={summaryDay}
      offline={offline}
      onClose={() => undefined}
    />
  );
}

function useDemoVoiceRecorder(): ReturnType<typeof createDemoVoiceRecorder> {
  return useState(createDemoVoiceRecorder)[0];
}

/** Beranda in the visual harness: the real screen over the demo's saved charts. */
export function BerandaDemo({
  charts,
  offline = false,
  ai = true,
}: {
  readonly charts: 'some' | 'none';
  readonly offline?: boolean;
  /** False: Tanya AI is off for this person, so only the cards show. */
  readonly ai?: boolean;
}): React.JSX.Element {
  const controls = useMemo(() => {
    const demo = createDemoAssistantControls({ charts });
    return offline
      ? {
          ...demo,
          charts: () => Promise.resolve({ kind: 'offline' as const }),
          overview: () => Promise.resolve({ kind: 'offline' as const }),
          report: () => Promise.resolve({ kind: 'offline' as const }),
          latestSummary: () => Promise.resolve({ kind: 'offline' as const }),
          ahead: () => Promise.resolve({ kind: 'offline' as const }),
        }
      : demo;
  }, [charts, offline]);
  return (
    <BerandaScreen
      controls={controls}
      live={{ changes: undefined, offline }}
      assistant={ai ? controls : undefined}
      syncChip={null}
      avatar={null}
      onAsk={() => undefined}
      onOpen={() => undefined}
      onOpenSummary={() => undefined}
      onOpenAhead={() => undefined}
    />
  );
}

/** Perkiraan uang in the visual harness: the real screen over the demo's two stores. */
export function AheadDemo({
  ahead,
  offline = false,
}: {
  readonly ahead: DemoAhead;
  readonly offline?: boolean;
}): React.JSX.Element {
  const controls = useMemo(() => {
    const demo = createDemoAssistantControls({ charts: 'none', ahead });
    return offline ? { ...demo, ahead: () => Promise.resolve({ kind: 'offline' as const }) } : demo;
  }, [ahead, offline]);
  return (
    <AheadScreen
      controls={controls}
      live={{ changes: undefined, offline }}
      syncChip={null}
      avatar={null}
      sections={
        <BerandaSections
          value="ahead"
          ahead
          reports={REPORTS}
          onChange={() => undefined}
          onMore={() => undefined}
        />
      }
      onOpen={() => undefined}
    />
  );
}

/** Laporan in the visual harness: the real screen over the demo's two stores. */
export function ReportsDemo({
  offline = false,
  report: initialReport = 'stores',
}: {
  readonly offline?: boolean;
  readonly report?: ReportId;
}): React.JSX.Element {
  const [report, setReport] = useState<ReportId>(initialReport);
  const [picks, setPicks] = useState(false);
  const open = (section: BerandaSection): void => {
    if (section !== 'summary' && section !== 'attention' && section !== 'ahead') setReport(section);
  };
  const controls = useMemo(() => {
    const demo = createDemoAssistantControls({ charts: 'none' });
    return offline
      ? { ...demo, report: () => Promise.resolve({ kind: 'offline' as const }) }
      : demo;
  }, [offline]);
  // An owner's: each table is offered as Excel.
  return (
    <DownloadProvider save={() => Promise.resolve('saved')}>
      <ReportsScreen
        controls={controls}
        report={report}
        saveFile={undefined}
        hasPermission={() => true}
        syncChip={null}
        avatar={null}
        sections={
          <BerandaSections
            value={report}
            reports={REPORTS}
            onChange={open}
            onMore={() => setPicks(true)}
          />
        }
      />
      {picks ? (
        <BerandaReportsSheet
          value={report}
          reports={REPORTS}
          onChange={open}
          onClose={() => setPicks(false)}
        />
      ) : null}
    </DownloadProvider>
  );
}
