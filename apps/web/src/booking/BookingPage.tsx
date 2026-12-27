// A store's booking page: opened from the link or the QR the store shares, on the customer's own
// phone. Made for someone who may read little: one question at a time, brands and problems to tap
// with a picture, days and hours to tap, and one big button that always says what comes next. It
// only asks: the store answers on WhatsApp.
import idRepairCatalog from '@bolusi/modules/repair/i18n/id.json';
import enRepairCatalog from '@bolusi/modules/repair/i18n/en.json';
import {
  BOOKING_PAGE_STEPS,
  EMPTY_BOOKING_PAGE,
  PAGE_BRANDS,
  PAGE_PROBLEMS,
  bookingPageDays,
  bookingPageProblems,
  bookingPageRefusal,
  bookingPageRequest,
  bookingPageTime,
  bookingStoreChatUrl,
  modelExample,
  pageProblemLabel,
  registerRepairCatalog,
  tn,
  type BookingPageDraft,
  type BookingPageField,
  type PageProblem,
} from '@bolusi/modules/repair/booking-page';
import type { PublicBookingPage, PublicBookingRequest } from '@bolusi/schemas';
import { BrandMark, Button, ButtonLink, Skeleton, TextArea, TextField } from '@bolusi/ui-web';
import { clsx } from 'clsx';
import {
  ArrowLeft,
  ArrowRight,
  BatteryLow,
  CalendarClock,
  Camera,
  Check,
  CalendarX2,
  CheckCircle2,
  CircleAlert,
  Droplets,
  Link2Off,
  MapPin,
  MessageCircle,
  PlugZap,
  PowerOff,
  Send,
  Smartphone,
  TabletSmartphone,
  Volume2,
  WifiOff,
  type LucideIcon,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

import { BigButton, Column, Missing, Notice, newRequestKey } from '../page-parts.js';
import { fetchBookingPage, sendBookingRequest, type PageResult } from './api.js';

registerRepairCatalog({ id: idRepairCatalog, en: enRepairCatalog });

const PROBLEM_ICON: Readonly<Record<PageProblem, LucideIcon>> = {
  screen: Smartphone,
  battery: BatteryLow,
  charging: PlugZap,
  dead: PowerOff,
  camera: Camera,
  sound: Volume2,
  water: Droplets,
  other: CircleAlert,
};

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
      return (
        <Missing
          icon={WifiOff}
          title={tn('repair.bookingPage.errorTitle')}
          hint={tn('repair.bookingPage.errorHint')}
          action={
            <Button
              variant="primary"
              size="lg"
              label={tn('repair.bookingPage.retry')}
              busy={reloading}
              onClick={() => void load()}
            />
          }
        />
      );
  }
}

function Loading(): React.JSX.Element {
  return (
    <Column>
      <div aria-busy className="flex flex-col gap-2">
        <Skeleton className="h-7 w-52" />
        <Skeleton className="h-5 w-40" />
      </div>
      <Skeleton className="h-2 w-full" />
      {[0, 1, 2, 3].map((n) => (
        <Skeleton key={n} className="h-14 w-full" />
      ))}
    </Column>
  );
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
  const [stepIndex, setStepIndex] = useState(0);
  const [checked, setChecked] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // The store takes no more requests now, so the customer is handed its chat instead.
  const [full, setFull] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<{ readonly at: number; readonly phone: string } | null>(null);
  const sending = useRef<Sending | null>(null);
  const step = BOOKING_PAGE_STEPS[stepIndex]!;
  const last = stepIndex === BOOKING_PAGE_STEPS.length - 1;
  const problems = checked ? bookingPageProblems(draft, step) : {};
  const update = (patch: Partial<BookingPageDraft>): void =>
    setDraft((current) => ({ ...current, ...patch }));

  const show = useCallback((index: number): void => {
    setStepIndex(index);
    setChecked(false);
    window.scrollTo(0, 0);
  }, []);
  // Each question has its own place in the browser's history, so one press of the phone's back button
  // goes one question back. The page itself moves along it too, and then shows the question at once.
  const moving = useRef(false);
  const goBackTo = useCallback(
    (from: number, index: number): void => {
      if (index < from) {
        moving.current = true;
        window.history.go(index - from);
      }
      show(index);
    },
    [show],
  );
  const filled = useRef(draft);
  filled.current = draft;
  useEffect(() => {
    // Opened anew where it was left, it starts at the first question with nothing filled in.
    window.history.replaceState({ bookingStep: 0 }, '');
    const onBack = (event: PopStateEvent): void => {
      if (moving.current) {
        moving.current = false;
        return;
      }
      const to = (event.state as { bookingStep?: number } | null)?.bookingStep ?? 0;
      // Never past a question that has no answer yet (forward, after a new request began).
      const open = BOOKING_PAGE_STEPS.findIndex(
        (one) => Object.keys(bookingPageProblems(filled.current, one)).length > 0,
      );
      setNotice(null);
      goBackTo(to, open === -1 ? to : Math.min(to, open));
    };
    window.addEventListener('popstate', onBack);
    return () => window.removeEventListener('popstate', onBack);
  }, [goBackTo]);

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
        const refusal = bookingPageRefusal(result.reason);
        if (refusal.step === 'when') update({ at: null });
        goBackTo(stepIndex, BOOKING_PAGE_STEPS.indexOf(refusal.step));
        setNotice(refusal.message);
        setFull(result.reason === 'busy');
        return;
      }
      case 'tooFast':
        setNotice(tn('repair.bookingPage.tooFast'));
        return;
      case 'failed':
        setNotice(tn('repair.bookingPage.failed'));
    }
  };

  const onNext = (): void => {
    if (Object.keys(bookingPageProblems(draft, step)).length > 0) {
      setChecked(true);
      return;
    }
    setNotice(null);
    if (last) {
      void send();
      return;
    }
    window.history.pushState({ bookingStep: stepIndex + 1 }, '');
    show(stepIndex + 1);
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
          goBackTo(stepIndex, 0);
        }}
      />
    );
  }
  const fields = { draft, update, problems };
  return (
    <Column>
      <StoreHeader page={page} intro={stepIndex === 0} />
      <Progress index={stepIndex} />
      <form
        key={step}
        noValidate
        className="flex flex-1 animate-rise-in flex-col gap-5"
        data-testid={`booking-step-${step}`}
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy) onNext();
        }}
      >
        <h1 className="text-display font-semibold text-text">
          {tn(`repair.bookingPage.step.${step}`)}
        </h1>
        {notice === null ? null : <Notice tone="warning" message={notice} />}
        {full && notice !== null ? <ChatButton page={page} /> : null}
        {step === 'device' ? <DeviceQuestion {...fields} /> : null}
        {step === 'problem' ? <ProblemQuestion {...fields} /> : null}
        {step === 'when' ? <WhenQuestion {...fields} now={now()} hours={page.hours} /> : null}
        {step === 'who' ? <WhoQuestion {...fields} /> : null}
        {/* In reach of the thumb whatever the question holds. */}
        <div className="sticky bottom-0 -mx-4 -mb-6 mt-auto flex gap-3 border-t border-border bg-surface px-4 pb-4 pt-3">
          {stepIndex === 0 ? null : (
            <button
              type="button"
              aria-label={tn('repair.bookingPage.back')}
              title={tn('repair.bookingPage.back')}
              disabled={busy}
              onClick={() => window.history.back()}
              className="flex size-14 shrink-0 items-center justify-center rounded-md border border-border bg-surface text-text transition-transform active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60"
              data-testid="booking-back"
            >
              <ArrowLeft size={24} aria-hidden />
            </button>
          )}
          <BigButton
            type="submit"
            label={tn(last ? 'repair.bookingPage.send' : 'repair.bookingPage.next')}
            icon={last ? Send : ArrowRight}
            busy={busy}
            disabled={busy}
            data-testid="booking-next"
          />
        </div>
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
      <p className="text-heading font-semibold text-text">{page.store.name}</p>
      {intro ? <p className="text-body text-text-muted">{tn('repair.bookingPage.intro')}</p> : null}
    </header>
  );
}

function Progress({ index }: { readonly index: number }): React.JSX.Element {
  const total = BOOKING_PAGE_STEPS.length;
  return (
    <div
      role="progressbar"
      aria-valuemin={1}
      aria-valuemax={total}
      aria-valuenow={index + 1}
      aria-label={tn('repair.bookingPage.progress', { step: index + 1, total })}
      className="flex flex-col gap-2"
    >
      <div className="flex gap-1.5" aria-hidden>
        {BOOKING_PAGE_STEPS.map((step, at) => (
          <span
            key={step}
            className={clsx(
              'h-1.5 flex-1 rounded-full transition-colors duration-300',
              at <= index ? 'bg-primary' : 'bg-border',
            )}
          />
        ))}
      </div>
      <span className="text-small text-text-muted">
        {tn('repair.bookingPage.progress', { step: index + 1, total })}
      </span>
    </div>
  );
}

interface QuestionProps {
  readonly draft: BookingPageDraft;
  readonly update: (patch: Partial<BookingPageDraft>) => void;
  readonly problems: Partial<Record<BookingPageField, string>>;
}

/** A group of answers to tap, named above them, with what is still missing under the name. */
function Choices({
  label,
  error,
  multiple = false,
  className,
  children,
}: {
  readonly label: string;
  readonly error?: string | undefined;
  readonly multiple?: boolean;
  readonly className: string;
  readonly children: ReactNode;
}): React.JSX.Element {
  return (
    <div
      role={multiple ? 'group' : 'radiogroup'}
      aria-label={label}
      className="@container flex flex-col gap-2"
    >
      <p className="text-body font-semibold text-text">{label}</p>
      {error === undefined ? null : <Problem text={error} />}
      <div className={className}>{children}</div>
    </div>
  );
}

function Problem({ text }: { readonly text: string }): React.JSX.Element {
  return (
    <p role="alert" className="flex animate-shake items-center gap-2 text-body text-danger">
      <CircleAlert size={20} aria-hidden className="shrink-0" />
      {text}
    </p>
  );
}

function Choice({
  picked,
  multiple = false,
  onPick,
  className,
  children,
  testId,
}: {
  readonly picked: boolean;
  readonly multiple?: boolean;
  readonly onPick: () => void;
  readonly className?: string;
  readonly children: ReactNode;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <button
      type="button"
      role={multiple ? 'checkbox' : 'radio'}
      aria-checked={picked}
      onClick={onPick}
      data-testid={testId}
      className={clsx(
        'relative flex min-h-14 items-center rounded-md border px-3 py-2 text-body text-text',
        'transition-[transform,background-color,border-color] duration-150 ease-out active:scale-[0.97]',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
        picked
          ? 'border-primary bg-info-bg font-semibold ring-1 ring-primary'
          : 'border-border bg-surface',
        className,
      )}
    >
      {children}
    </button>
  );
}

function DeviceQuestion({ draft, update, problems }: QuestionProps): React.JSX.Element {
  return (
    <>
      <Choices
        label={tn('repair.bookingPage.brand')}
        error={problems.brand}
        className="grid grid-cols-[repeat(auto-fill,minmax(min(6.5rem,calc(50%-0.25rem)),1fr))] gap-2"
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
  const toggle = (problem: PageProblem): void =>
    update({
      problems: draft.problems.includes(problem)
        ? draft.problems.filter((one) => one !== problem)
        : PAGE_PROBLEMS.filter((one) => one === problem || draft.problems.includes(one)),
    });
  return (
    <>
      <Choices
        label={tn('repair.bookingPage.problems')}
        error={problems.problems}
        multiple
        className="grid grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] gap-2"
      >
        {PAGE_PROBLEMS.map((problem) => {
          const picked = draft.problems.includes(problem);
          const Icon = PROBLEM_ICON[problem];
          return (
            <Choice
              key={problem}
              multiple
              picked={picked}
              onPick={() => toggle(problem)}
              className="min-h-24 flex-col items-start justify-between gap-2 text-left @max-[19rem]:min-h-14 @max-[19rem]:flex-row @max-[19rem]:items-center @max-[19rem]:justify-start @max-[19rem]:gap-3"
              testId={`booking-problem-${problem}`}
            >
              <Icon size={28} aria-hidden className={picked ? 'text-primary' : 'text-text-muted'} />
              {picked ? (
                <Check
                  size={20}
                  strokeWidth={3}
                  aria-hidden
                  className="absolute right-3 top-3 animate-pop-in text-primary"
                />
              ) : null}
              {pageProblemLabel(problem)}
            </Choice>
          );
        })}
      </Choices>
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
        className="-mx-4 flex snap-x scroll-px-4 gap-2 overflow-x-auto px-4 py-1 [mask-image:linear-gradient(to_right,black_calc(100%-2.5rem),transparent)] after:w-4 after:shrink-0 after:content-['']"
      >
        {days.map((one) => (
          <Choice
            key={one.start}
            picked={one.start === day.start}
            onPick={() => update({ day: one.start, at: null })}
            className="min-w-24 shrink-0 snap-start flex-col justify-center"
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
        className="grid grid-cols-[repeat(auto-fill,minmax(5rem,1fr))] gap-2"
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

function Line({
  icon: Icon,
  text,
}: {
  readonly icon: LucideIcon;
  readonly text: string;
}): React.JSX.Element {
  return (
    <li className="flex items-start gap-3">
      <Icon size={20} aria-hidden className="mt-0.5 shrink-0 text-text-muted" />
      <span className="min-w-0 break-words">{text}</span>
    </li>
  );
}

/** Opens WhatsApp with the store; nothing where it set no usable number. */
function ChatButton({ page }: { readonly page: PublicBookingPage }): React.JSX.Element | null {
  const chat = bookingStoreChatUrl(page.store);
  return chat === null ? null : (
    <ButtonLink
      href={chat}
      icon={MessageCircle}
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
  readonly sent: { readonly at: number; readonly phone: string };
  readonly onAgain: () => void;
}): React.JSX.Element {
  return (
    <Column>
      <section
        role="status"
        data-testid="booking-sent"
        className="flex animate-rise-in flex-col items-center gap-4 pt-10 text-center"
      >
        <span className="flex size-24 animate-pop-in items-center justify-center rounded-full bg-success-bg">
          <CheckCircle2 size={56} aria-hidden className="text-success" />
        </span>
        <h1 className="text-display font-semibold text-text">
          {tn('repair.bookingPage.sentTitle')}
        </h1>
        <p className="text-heading font-semibold text-text">{tn('repair.bookingPage.sentWait')}</p>
        <p className="text-body text-text-muted">
          {tn('repair.bookingPage.sentHint', { phone: sent.phone })}
        </p>
      </section>
      <ul className="flex flex-col gap-3 rounded-md bg-surface-alt p-4 text-body text-text">
        <Line
          icon={CalendarClock}
          text={tn('repair.bookingPage.sentAsked', { time: bookingPageTime(sent.at) })}
        />
        <Line
          icon={MapPin}
          text={[page.store.name, page.store.address].filter((one) => one !== '').join(', ')}
        />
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
