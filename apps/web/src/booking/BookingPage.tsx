// A store's booking page: opened from the link or the QR the store shares, on the customer's own
// phone. Made for someone who may read little: one question at a time, brands and problems to tap
// with a picture, days and hours to tap, and one big button that always says what comes next. It
// only asks: the store answers on WhatsApp.
import idRepairCatalog from '@bolusi/modules/repair/i18n/id.json';
import {
  BOOKING_PAGE_STEPS,
  EMPTY_BOOKING_PAGE,
  PAGE_BRANDS,
  bookingPageDays,
  bookingPageProblems,
  bookingPageRefusal,
  bookingPageRequest,
  bookingPageTime,
  bookingStoreChatUrl,
  modelExample,
  registerRepairCatalog,
  tn,
  type BookingPageDraft,
  type BookingPageField,
} from '@bolusi/modules/repair/booking-page';
import type { PublicBookingPage, PublicBookingRequest } from '@bolusi/schemas';
import { BrandMark, Button, ButtonLink, TextArea, TextField } from '@bolusi/ui-web';
import {
  CalendarClock,
  CalendarX2,
  CircleAlert,
  Link2Off,
  MapPin,
  MessageCircle,
  TabletSmartphone,
} from 'lucide-react';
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
  Line,
  ProblemChoices,
  Progress,
  QuestionNav,
  showFirstProblem,
  useQuestions,
} from '../questions.js';
import { fetchBookingPage, sendBookingRequest, type PageResult } from './api.js';

// These pages are only read in Indonesian, so the English words are not sent over mobile data.
registerRepairCatalog({ id: idRepairCatalog, en: idRepairCatalog });

export function BookingPage({
  code,
  fetcher,
}: {
  readonly code: string;
  /** Tests pass their own; the page uses the browser's. */
  readonly fetcher?: typeof fetch | undefined;
}): React.JSX.Element {
  const [result, setResult] = useState<PageResult | null>(null);
  /** When that answer came, on this phone's running clock. */
  const [loadedAt, setLoadedAt] = useState(0);
  const [reloading, setReloading] = useState(false);
  const take = useCallback((read: PageResult) => {
    setLoadedAt(performance.now());
    setResult(read);
  }, []);
  const load = useCallback(async () => {
    setReloading(true);
    take(await fetchBookingPage(code, fetcher));
    setReloading(false);
  }, [code, fetcher, take]);
  /** The hours again, under what the customer filled in; as they were when they cannot be read. */
  const reread = useCallback(async () => {
    const read = await fetchBookingPage(code, fetcher);
    if (read.kind !== 'failed') take(read);
  }, [code, fetcher, take]);
  useEffect(() => {
    document.title = tn('repair.bookingPage.title');
    void load();
  }, [load]);

  if (result === null) return <Loading />;
  switch (result.kind) {
    case 'found':
      // Closed on every day the page offers: they are handed the store's chat instead.
      if (bookingPageDays(result.page.now, result.page.hours).length === 0) {
        return (
          <Missing
            icon={CalendarX2}
            storeName={result.page.store.name}
            title={tn('repair.bookingPage.closedTitle')}
            hint={tn('repair.bookingPage.closedHint')}
            action={<ChatButton page={result.page} />}
          />
        );
      }
      return (
        <Asking
          code={code}
          page={result.page}
          loadedAt={loadedAt}
          fetcher={fetcher}
          onStale={reread}
          onGone={() => setResult({ kind: 'notFound' })}
        />
      );
    case 'notFound':
      return (
        <Missing
          icon={Link2Off}
          title={tn('repair.bookingPage.notFoundTitle')}
          hint={tn('repair.bookingPage.notFoundHint')}
        />
      );
    case 'failed':
      return <Failed server={result.server} busy={reloading} onRetry={() => void load()} />;
  }
}

/** What the store now has; `at` is null for one it had already, whose hour may be another. */
interface SentRequest {
  readonly at: number | null;
  readonly phone: string;
}

/** What was sent last, until it is taken: sent again unchanged, it goes under the same key. */
interface Sending {
  readonly key: string;
  readonly body: string;
}

function Asking({
  code,
  page,
  loadedAt,
  fetcher,
  onStale,
  onGone,
}: {
  readonly code: string;
  readonly page: PublicBookingPage;
  readonly loadedAt: number;
  readonly fetcher: typeof fetch | undefined;
  /** The store refused an hour this page offered, so its hours are read again. */
  readonly onStale: () => Promise<void>;
  readonly onGone: () => void;
}): React.JSX.Element {
  // The server's clock moved on by the time since, whatever this phone's own clock says.
  const now = (): number => page.now + Math.round(performance.now() - loadedAt);
  const [draft, setDraft] = useState<BookingPageDraft>(EMPTY_BOOKING_PAGE);
  const [checked, setChecked] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // The store takes no more requests now, so the customer is handed its chat instead.
  const [full, setFull] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<SentRequest | null>(null);
  const sending = useRef<Sending | null>(null);
  const {
    index: stepIndex,
    goBackTo,
    goOn,
  } = useQuestions({
    count: BOOKING_PAGE_STEPS.length,
    unanswered: (index) =>
      Object.keys(bookingPageProblems(draft, BOOKING_PAGE_STEPS[index]!)).length > 0,
    onMove: () => {
      setChecked(false);
      setNotice(null);
    },
  });
  const step = BOOKING_PAGE_STEPS[stepIndex]!;
  const last = stepIndex === BOOKING_PAGE_STEPS.length - 1;
  const problems = checked ? bookingPageProblems(draft, step) : {};
  const update = (patch: Partial<BookingPageDraft>): void =>
    setDraft((current) => ({ ...current, ...patch }));

  const send = async (): Promise<void> => {
    const request = bookingPageRequest(draft);
    if (request === null) return;
    const body = JSON.stringify(request);
    if (sending.current?.body !== body) sending.current = { key: newRequestKey(), body };
    const full: PublicBookingRequest = { ...request, key: sending.current.key };
    setBusy(true);
    setNotice(null);
    setFull(false);
    const result = await sendBookingRequest(code, full, fetcher);
    if (result.kind === 'refused' && result.reason === 'timePassed') await onStale();
    setBusy(false);
    switch (result.kind) {
      case 'sent':
        sending.current = null;
        setSent({ at: request.at, phone: request.phone });
        window.scrollTo(0, 0);
        return;
      case 'notFound':
        onGone();
        return;
      case 'refused': {
        if (result.reason === 'alreadySent') {
          setSent({ at: null, phone: request.phone });
          window.scrollTo(0, 0);
          return;
        }
        const refusal = bookingPageRefusal(result.reason);
        if (refusal.step === 'when') update({ at: null });
        goBackTo(BOOKING_PAGE_STEPS.indexOf(refusal.step));
        setNotice(refusal.message);
        setFull(result.reason === 'busy');
        return;
      }
      case 'tooFast':
        setNotice(tn('repair.bookingPage.tooFast'));
        return;
      case 'failed':
        setNotice(
          tn(result.server ? 'repair.customerPage.error.server' : 'repair.bookingPage.failed'),
        );
    }
  };

  const onNext = (form: HTMLFormElement): void => {
    if (Object.keys(bookingPageProblems(draft, step)).length > 0) {
      setChecked(true);
      showFirstProblem(form);
      return;
    }
    setNotice(null);
    if (last) {
      void send();
      return;
    }
    goOn();
  };

  if (sent !== null) {
    return (
      <Sent
        page={page}
        sent={sent}
        onAgain={() => {
          setSent(null);
          // Their name and number stay; the phone, its problem and the time are asked anew.
          setDraft({ ...EMPTY_BOOKING_PAGE, name: draft.name, phone: draft.phone });
          goBackTo(0);
        }}
      />
    );
  }
  const fields = { draft, update, problems };
  // Sending again helps nobody while the store takes no more: its chat is the step that leads.
  const chatLeads = full && notice !== null && bookingStoreChatUrl(page.store) !== null;
  return (
    <Column>
      <StoreHeader page={page} intro={stepIndex === 0} />
      <Progress index={stepIndex} total={BOOKING_PAGE_STEPS.length} />
      <form
        key={step}
        noValidate
        className="flex flex-1 animate-rise-in flex-col gap-6"
        data-testid={`booking-step-${step}`}
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy) onNext(event.currentTarget);
        }}
      >
        <h1 className="text-display font-semibold text-text">
          {tn(`repair.bookingPage.step.${step}`)}
        </h1>
        {notice === null ? null : <Notice tone="warning" message={notice} />}
        {chatLeads ? <ChatButton page={page} leads /> : null}
        {step === 'device' ? <DeviceQuestion {...fields} /> : null}
        {step === 'problem' ? <ProblemQuestion {...fields} /> : null}
        {step === 'when' ? <WhenQuestion {...fields} now={now()} hours={page.hours} /> : null}
        {step === 'who' ? <WhoQuestion {...fields} /> : null}
        <QuestionNav
          first={stepIndex === 0}
          sendLabel={last ? tn('repair.bookingPage.send') : null}
          busy={busy}
          quiet={chatLeads}
          testId="booking"
        />
      </form>
    </Column>
  );
}

function StoreHeader({
  page,
  intro,
}: {
  readonly page: PublicBookingPage;
  readonly intro: boolean;
}): React.JSX.Element {
  return (
    <header className="flex flex-col gap-1">
      <StoreName name={page.store.name} />
      {intro ? <p className="text-body text-text-muted">{tn('repair.bookingPage.intro')}</p> : null}
    </header>
  );
}

interface QuestionProps {
  readonly draft: BookingPageDraft;
  readonly update: (patch: Partial<BookingPageDraft>) => void;
  readonly problems: Partial<Record<BookingPageField, string>>;
}

function DeviceQuestion({ draft, update, problems }: QuestionProps): React.JSX.Element {
  return (
    <>
      <Choices
        label={tn('repair.bookingPage.brand')}
        error={problems.brand}
        className="grid grid-cols-[repeat(auto-fill,minmax(min(6.5em,calc(50%-0.25rem)),1fr))] gap-2 text-body"
      >
        {[...PAGE_BRANDS, 'other' as const].map((brand) => (
          <Choice
            key={brand}
            picked={draft.brand === brand}
            onPick={() => update({ brand })}
            className="justify-center text-center"
            testId={`booking-brand-${brand}`}
          >
            {brand === 'other' ? tn('repair.bookingPage.otherBrandChip') : brand}
          </Choice>
        ))}
      </Choices>
      {draft.brand === 'other' ? (
        <TextField
          label={tn('repair.bookingPage.otherBrand')}
          value={draft.otherBrand}
          maxLength={60}
          autoFocus
          inputClassName="h-12"
          error={problems.otherBrand}
          onChange={(event) => update({ otherBrand: event.target.value })}
          data-testid="booking-other-brand"
        />
      ) : null}
      <TextField
        label={tn('repair.bookingPage.model')}
        hint={tn('repair.bookingPage.modelHint', { example: modelExample(draft.brand) })}
        value={draft.model}
        maxLength={50}
        autoComplete="off"
        inputClassName="h-12"
        error={problems.model}
        onChange={(event) => update({ model: event.target.value })}
        data-testid="booking-model"
      />
    </>
  );
}

function ProblemQuestion({ draft, update, problems }: QuestionProps): React.JSX.Element {
  return (
    <>
      <ProblemChoices
        label={tn('repair.bookingPage.problems')}
        error={problems.problems}
        picked={draft.problems}
        onChange={(picked) => update({ problems: picked })}
        testId="booking-problem"
      />
      <TextArea
        label={tn(
          draft.problems.includes('other')
            ? 'repair.bookingPage.note'
            : 'repair.bookingPage.noteOptional',
        )}
        placeholder={tn('repair.bookingPage.notePlaceholder')}
        rows={3}
        value={draft.note}
        maxLength={300}
        error={problems.note}
        onChange={(event) => update({ note: event.target.value })}
        data-testid="booking-note"
      />
    </>
  );
}

function WhenQuestion({
  draft,
  update,
  problems,
  now,
  hours,
}: QuestionProps & Pick<PublicBookingPage, 'now' | 'hours'>): React.JSX.Element {
  const days = bookingPageDays(now, hours);
  const day = days.find((one) => one.start === draft.day) ?? days[0]!;
  return (
    <>
      <Choices
        label={tn('repair.bookingPage.day')}
        scrolls
        className="-mx-4 flex text-body snap-x scroll-px-4 gap-2 overflow-x-auto px-4 py-1 [mask-image:linear-gradient(to_right,black_calc(100%-2.5rem),transparent)] after:w-4 after:shrink-0 after:content-[''] sm:mx-0 sm:grid sm:grid-cols-[repeat(auto-fill,minmax(5em,1fr))] sm:px-0 sm:[mask-image:none] sm:after:hidden"
      >
        {days.map((one) => (
          <Choice
            key={one.start}
            picked={one.start === day.start}
            onPick={() => update({ day: one.start, at: null })}
            className="min-w-24 shrink-0 snap-start flex-col justify-center sm:min-w-0"
            testId={`booking-day-${one.date}`}
          >
            <span className="whitespace-nowrap">{one.name}</span>
            <span className="text-small tabular-nums text-text-muted">{one.date}</span>
          </Choice>
        ))}
      </Choices>
      <Choices
        label={tn('repair.bookingPage.hour')}
        error={problems.at}
        className="grid grid-cols-[repeat(auto-fill,minmax(5em,1fr))] gap-2 text-body"
      >
        {day.hours.map((hour) => (
          <Choice
            key={hour.at}
            picked={hour.at === draft.at}
            onPick={() => update({ day: day.start, at: hour.at })}
            className="justify-center tabular-nums"
            testId={`booking-hour-${hour.label}`}
          >
            {hour.label}
          </Choice>
        ))}
      </Choices>
    </>
  );
}

function WhoQuestion({ draft, update, problems }: QuestionProps): React.JSX.Element {
  const request = bookingPageRequest({ ...draft, name: '-', phone: '081200000000' });
  return (
    <>
      <TextField
        label={tn('repair.bookingPage.name')}
        value={draft.name}
        maxLength={80}
        autoComplete="name"
        inputClassName="h-12"
        error={problems.name}
        onChange={(event) => update({ name: event.target.value })}
        data-testid="booking-name"
      />
      <TextField
        label={tn('repair.bookingPage.phone')}
        hint={tn('repair.bookingPage.phoneHint')}
        value={draft.phone}
        maxLength={20}
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        placeholder="0812 3456 7890"
        inputClassName="h-12"
        error={problems.phone}
        onChange={(event) => update({ phone: event.target.value })}
        data-testid="booking-phone"
      />
      {request === null ? null : (
        <ul className="flex flex-col gap-3 rounded-md bg-surface-alt p-4 text-body text-text">
          <Line icon={TabletSmartphone} text={`${request.brand} ${request.model}`} />
          <Line icon={CircleAlert} text={request.problem} />
          <Line icon={CalendarClock} text={bookingPageTime(request.at)} />
        </ul>
      )}
    </>
  );
}

/** Opens WhatsApp with the store; nothing where it set no usable number. */
function ChatButton({
  page,
  leads = false,
}: {
  readonly page: PublicBookingPage;
  /** It is the step to take here. */
  readonly leads?: boolean;
}): React.JSX.Element | null {
  const chat = bookingStoreChatUrl(page.store);
  return chat === null ? null : (
    <ButtonLink
      href={chat}
      icon={MessageCircle}
      variant={leads ? 'primary' : 'secondary'}
      size="lg"
      label={tn('repair.bookingPage.chat')}
      data-testid="booking-chat"
    />
  );
}

function Sent({
  page,
  sent,
  onAgain,
}: {
  readonly page: PublicBookingPage;
  readonly sent: SentRequest;
  readonly onAgain: () => void;
}): React.JSX.Element {
  return (
    <Column>
      <StoreName name={page.store.name} />
      <section
        role="status"
        data-testid="booking-sent"
        className="flex animate-rise-in flex-col items-center gap-4 pt-6 text-center"
      >
        <SentMark />
        <h1 className="text-display font-semibold text-text">
          {sent.at === null
            ? tn('repair.bookingPage.refused.alreadySent')
            : tn('repair.bookingPage.sentTitle')}
        </h1>
        <p className="text-heading font-semibold text-text">{tn('repair.bookingPage.sentWait')}</p>
        <p className="text-body text-text-muted">
          {tn('repair.bookingPage.sentHint', { phone: sent.phone })}
        </p>
      </section>
      <ul className="flex flex-col gap-3 rounded-md bg-surface-alt p-4 text-body text-text">
        {sent.at === null ? null : (
          <Line
            icon={CalendarClock}
            text={tn('repair.bookingPage.sentAsked', { time: bookingPageTime(sent.at) })}
          />
        )}
        <Line icon={MapPin} text={page.store.address || page.store.name} />
      </ul>
      <div className="flex flex-col gap-3">
        <ChatButton page={page} />
        <Button
          variant="text"
          size="lg"
          label={tn('repair.bookingPage.again')}
          onClick={onAgain}
          data-testid="booking-again"
        />
      </div>
      <footer className="mt-auto flex justify-center pt-6">
        <BrandMark variant="wordmark" size={16} />
      </footer>
    </Column>
  );
}
