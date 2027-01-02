// The page behind a store's counter sign: a customer who was given no slip tells the owner. Made
// for someone who may read little: three short questions, answers to tap where they can be, and one
// big button. It shows the store and nothing of what is recorded there.
import idRepairCatalog from '@bolusi/modules/repair/i18n/id.json';
import {
  EMPTY_REPORT_PAGE,
  REPORT_PAGE_STEPS,
  REPORT_WHEN,
  registerRepairCatalog,
  reportPageProblems,
  reportPageRefusal,
  reportPageRequest,
  reportWhenLabel,
  tn,
  type ReportPageDraft,
  type ReportPageField,
} from '@bolusi/modules/repair/report-page';
import type { PublicReport, PublicReportPage } from '@bolusi/schemas';
import { BrandMark, Button, TextArea, TextField } from '@bolusi/ui-web';
import { Camera, Link2Off } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import {
  Column,
  Failed,
  Loading,
  Missing,
  Notice,
  SentMark,
  StoreName,
  newRequestKey,
} from '../page-parts.js';
import {
  Choice,
  Choices,
  ProblemChoices,
  Progress,
  QuestionNav,
  showFirstProblem,
  useQuestions,
} from '../questions.js';
import { fetchReportPage, sendReport, type PageResult } from './api.js';
import { smallJpeg } from './photo.js';

// These pages are only read in Indonesian, so the English words are not sent over mobile data.
registerRepairCatalog({ id: idRepairCatalog, en: idRepairCatalog });

export function ReportPage({
  code,
  fetcher,
}: {
  readonly code: string;
  /** Tests pass their own; the page uses the browser's. */
  readonly fetcher?: typeof fetch | undefined;
}): React.JSX.Element {
  const [result, setResult] = useState<PageResult | null>(null);
  const [reloading, setReloading] = useState(false);
  const load = useCallback(async () => {
    setReloading(true);
    setResult(await fetchReportPage(code, fetcher));
    setReloading(false);
  }, [code, fetcher]);
  useEffect(() => {
    document.title = tn('repair.reportPage.title');
    void load();
  }, [load]);

  if (result === null) return <Loading />;
  switch (result.kind) {
    case 'found':
      return (
        <Asking
          code={code}
          page={result.page}
          fetcher={fetcher}
          onGone={() => setResult({ kind: 'notFound' })}
        />
      );
    case 'notFound':
      return (
        <Missing
          icon={Link2Off}
          title={tn('repair.reportPage.notFoundTitle')}
          hint={tn('repair.reportPage.notFoundHint')}
        />
      );
    case 'failed':
      return <Failed server={result.server} busy={reloading} onRetry={() => void load()} />;
  }
}

function Asking({
  code,
  page,
  fetcher,
  onGone,
}: {
  readonly code: string;
  readonly page: PublicReportPage;
  readonly fetcher: typeof fetch | undefined;
  readonly onGone: () => void;
}): React.JSX.Element {
  const [draft, setDraft] = useState<ReportPageDraft>(EMPTY_REPORT_PAGE);
  const [checked, setChecked] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<'sent' | 'already' | null>(null);
  /** What was sent last, until it is taken: sent again unchanged, it goes under the same key. */
  const sending = useRef<{ readonly key: string; readonly body: string } | null>(null);
  const { index, goOn } = useQuestions({
    count: REPORT_PAGE_STEPS.length,
    unanswered: (at) => Object.keys(reportPageProblems(draft, REPORT_PAGE_STEPS[at]!)).length > 0,
    onMove: () => {
      setChecked(false);
      setNotice(null);
    },
  });
  const step = REPORT_PAGE_STEPS[index]!;
  const last = index === REPORT_PAGE_STEPS.length - 1;
  const fields: QuestionProps = {
    draft,
    update: (patch) => setDraft((current) => ({ ...current, ...patch })),
    problems: checked ? reportPageProblems(draft, step) : {},
  };

  const send = async (): Promise<void> => {
    const request = reportPageRequest(draft);
    if (request === null) return;
    const body = JSON.stringify(request);
    if (sending.current?.body !== body) sending.current = { key: newRequestKey(), body };
    const report: PublicReport = { ...request, key: sending.current.key };
    setBusy(true);
    setNotice(null);
    const result = await sendReport(code, report, fetcher);
    setBusy(false);
    switch (result.kind) {
      case 'sent':
        setSent('sent');
        window.scrollTo(0, 0);
        return;
      case 'notFound':
        onGone();
        return;
      case 'refused':
        if (result.reason === 'alreadySent') {
          setSent('already');
          window.scrollTo(0, 0);
          return;
        }
        setNotice(reportPageRefusal(result.reason));
        return;
      case 'tooFast':
        setNotice(tn('repair.bookingPage.tooFast'));
        return;
      case 'failed':
        setNotice(
          tn(result.server ? 'repair.customerPage.error.server' : 'repair.reportPage.failed'),
        );
    }
  };

  if (sent !== null) return <Sent store={page.store.name} already={sent === 'already'} />;
  return (
    <Column>
      <header className="flex flex-col gap-1">
        <StoreName name={page.store.name} />
        {index === 0 ? (
          <p className="text-body text-text-muted">{tn('repair.reportPage.intro')}</p>
        ) : null}
      </header>
      <Progress index={index} total={REPORT_PAGE_STEPS.length} />
      <form
        key={step}
        noValidate
        className="flex flex-1 animate-rise-in flex-col gap-6"
        data-testid={`report-step-${step}`}
        onSubmit={(event) => {
          event.preventDefault();
          if (busy) return;
          if (Object.keys(reportPageProblems(draft, step)).length > 0) {
            setChecked(true);
            showFirstProblem(event.currentTarget);
          } else if (last) void send();
          else goOn();
        }}
      >
        <h1 className="text-display font-semibold text-text">
          {tn(`repair.reportPage.step.${step}`)}
        </h1>
        {notice === null ? null : <Notice tone="warning" message={notice} />}
        {step === 'repair' ? <RepairQuestion {...fields} /> : null}
        {step === 'paid' ? <PaidQuestion {...fields} /> : null}
        {step === 'who' ? <WhoQuestion {...fields} /> : null}
        <QuestionNav
          first={index === 0}
          sendLabel={last ? tn('repair.reportPage.send') : null}
          busy={busy}
          testId="report"
        />
      </form>
    </Column>
  );
}

interface QuestionProps {
  readonly draft: ReportPageDraft;
  readonly update: (patch: Partial<ReportPageDraft>) => void;
  readonly problems: Partial<Record<ReportPageField, string>>;
}

function RepairQuestion({ draft, update, problems }: QuestionProps): React.JSX.Element {
  return (
    <>
      <TextField
        label={tn('repair.reportPage.device')}
        hint={tn('repair.reportPage.deviceExample')}
        value={draft.device}
        maxLength={60}
        autoComplete="off"
        inputClassName="h-12"
        error={problems.device}
        onChange={(event) => update({ device: event.target.value })}
        data-testid="report-device"
      />
      <ProblemChoices
        label={tn('repair.reportPage.problems')}
        error={problems.problems}
        picked={draft.problems}
        onChange={(picked) => update({ problems: picked })}
        testId="report-problem"
      />
      {draft.problems.includes('other') ? (
        <TextArea
          label={tn('repair.reportPage.note')}
          rows={2}
          value={draft.note}
          maxLength={80}
          autoFocus
          error={problems.note}
          onChange={(event) => update({ note: event.target.value.replace(/\s/g, ' ') })}
          data-testid="report-note"
        />
      ) : null}
    </>
  );
}

function PaidQuestion({ draft, update, problems }: QuestionProps): React.JSX.Element {
  return (
    <>
      <Choices
        label={tn('repair.reportPage.whenAsk')}
        error={problems.when}
        className="grid grid-cols-2 gap-2"
      >
        {REPORT_WHEN.map((when) => (
          <Choice
            key={when}
            picked={draft.when === when}
            onPick={() => update({ when })}
            className="justify-center text-center"
            testId={`report-when-${when}`}
          >
            {reportWhenLabel(when)}
          </Choice>
        ))}
      </Choices>
      <TextField
        label={tn('repair.reportPage.paid')}
        hint={tn('repair.reportPage.paidHint')}
        value={draft.paid === '' ? '' : `Rp\u00a0${Number(draft.paid).toLocaleString('id-ID')}`}
        inputMode="numeric"
        autoComplete="off"
        placeholder={'Rp\u00a00'}
        inputClassName="h-12 tabular-nums"
        error={problems.paid}
        onChange={(event) =>
          update({
            paid: event.target.value
              .replace(/\D/g, '')
              .replace(/^0+(?=\d)/, '')
              .slice(0, 10),
          })
        }
        data-testid="report-paid"
      />
    </>
  );
}

function WhoQuestion({ draft, update, problems }: QuestionProps): React.JSX.Element {
  const picker = useRef<HTMLInputElement>(null);
  const [failed, setFailed] = useState(false);
  const [reading, setReading] = useState(false);
  const pick = async (file: File | undefined): Promise<void> => {
    if (file === undefined) return;
    setReading(true);
    setFailed(false);
    try {
      update({ photo: await smallJpeg(file) });
    } catch {
      setFailed(true);
    } finally {
      setReading(false);
    }
  };
  return (
    <>
      <TextField
        label={tn('repair.reportPage.phone')}
        hint={tn('repair.reportPage.phoneHint')}
        value={draft.phone}
        maxLength={20}
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        placeholder="0812 3456 7890"
        inputClassName="h-12"
        error={problems.phone}
        onChange={(event) => update({ phone: event.target.value })}
        data-testid="report-phone"
      />
      <input
        ref={picker}
        type="file"
        accept="image/*"
        hidden
        onChange={(event) => {
          void pick(event.target.files?.[0]);
          // The same photo picked again still counts as a new pick.
          event.target.value = '';
        }}
        data-testid="report-photo-file"
      />
      {draft.photo === null ? (
        <Button
          size="lg"
          className="h-auto! min-h-12 whitespace-normal! py-2 [&_svg]:size-[1.25em] [&_svg]:shrink-0"
          icon={Camera}
          label={tn('repair.reportPage.photo')}
          busy={reading}
          onClick={() => picker.current?.click()}
          data-testid="report-photo"
        />
      ) : (
        <div className="flex items-center gap-4">
          <img
            src={`data:image/jpeg;base64,${draft.photo}`}
            alt={tn('repair.reportPage.photoAlt')}
            className="size-24 rounded-md object-cover"
          />
          <Button
            variant="text"
            size="lg"
            label={tn('repair.reportPage.photoRemove')}
            onClick={() => update({ photo: null })}
            data-testid="report-photo-remove"
          />
        </div>
      )}
      {failed ? <Notice tone="warning" message={tn('repair.reportPage.photoFailed')} /> : null}
    </>
  );
}

function Sent({
  store,
  already,
}: {
  readonly store: string;
  /** The owner had their report before this one. */
  readonly already: boolean;
}): React.JSX.Element {
  return (
    <Column>
      <StoreName name={store} />
      <section
        role="status"
        data-testid="report-sent"
        className="flex animate-rise-in flex-col items-center gap-4 pt-6 text-center"
      >
        <SentMark />
        <h1 className="text-display font-semibold text-text">
          {tn(already ? 'repair.reportPage.refused.alreadySent' : 'repair.reportPage.sentTitle')}
        </h1>
        <p className="text-body text-text-muted">{tn('repair.reportPage.sentHint')}</p>
      </section>
      <footer className="mt-auto flex justify-center pt-6">
        <BrandMark variant="wordmark" size={16} />
      </footer>
    </Column>
  );
}
