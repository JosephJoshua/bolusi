// A reseller's order page: opened from the order link the store sent them on WhatsApp, on their own
// phone, usually over mobile data. Made for someone who may read little: big rows with the price
// and "Tersedia" or "Habis" side by side, a big + to add, the cart always in reach at the bottom,
// one question (take it or have it sent), and one button to send. The store's penawaran waiting
// for them comes first, with one button: "Setuju".
import idSalesCatalog from '@bolusi/modules/sales/i18n/id.json';
import { tn } from '@bolusi/modules/repair/customer-page';
import {
  cartOnPage,
  changeCart,
  findGoods,
  orderCartView,
  orderGroups,
  orderQuotes,
  orderPrice,
  orderRequest,
  registerSalesCatalog,
  setInCart,
  storeChatUrl,
  tsales,
  type OrderCart,
  type OrderCartView,
  type OrderDelivery,
  type OrderQuoteView,
  type OrderStepTone,
} from '@bolusi/modules/sales/order-page-view';
import type { PublicOrderPage } from '@bolusi/schemas';
import { BrandMark, Button, ButtonLink } from '@bolusi/ui-web';
import { clsx } from 'clsx';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  CircleSlash,
  Clock,
  Link2Off,
  MessageCircle,
  Minus,
  PackageCheck,
  Plus,
  Search,
  Send,
  ShoppingCart,
  Store,
  Truck,
  type LucideIcon,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  BigButton,
  Column,
  Failed,
  Loading,
  Missing,
  Notice,
  SentMark,
  StoreName,
  newRequestKey,
} from '../page-parts.js';
import { agreeToQuote, fetchOrderPage, sendOrder, type PageResult } from './api.js';

// These pages are only read in Indonesian, so the English words are not sent over mobile data.
registerSalesCatalog({ id: idSalesCatalog, en: idSalesCatalog });

type Step = 'shop' | 'cart' | 'sent';

interface Kept {
  readonly cart: OrderCart;
  readonly delivery: OrderDelivery | null;
  readonly note: string;
  /** The order last sent, until its answer comes: sent again unchanged, it goes under the same key. */
  readonly sending?: { readonly key: string; readonly order: string } | undefined;
}

const EMPTY: Kept = { cart: {}, delivery: null, note: '' };

/** The cart stays on this phone between visits, until it is sent. */
function keptKey(code: string): string {
  return `bolusi.order.${code}`;
}

function readKept(code: string): Kept {
  try {
    const raw = window.localStorage.getItem(keptKey(code));
    if (raw === null) return EMPTY;
    const kept = JSON.parse(raw) as Partial<Kept>;
    const cart: Record<string, number> = {};
    for (const [itemId, qty] of Object.entries(kept.cart ?? {})) {
      if (typeof qty === 'number' && qty > 0) cart[itemId] = Math.floor(qty);
    }
    return {
      cart,
      delivery: kept.delivery === 'pickup' || kept.delivery === 'delivery' ? kept.delivery : null,
      note: typeof kept.note === 'string' ? kept.note : '',
      sending:
        typeof kept.sending?.key === 'string' && typeof kept.sending.order === 'string'
          ? kept.sending
          : undefined,
    };
  } catch {
    return EMPTY;
  }
}

function writeKept(code: string, kept: Kept): void {
  try {
    if (Object.keys(kept.cart).length === 0 && kept.note === '' && kept.delivery === null) {
      window.localStorage.removeItem(keptKey(code));
    } else {
      window.localStorage.setItem(keptKey(code), JSON.stringify(kept));
    }
  } catch {
    // A private window keeps no storage: the cart lives as long as the page.
  }
}

export function OrderPage({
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
    setResult(await fetchOrderPage(code, fetcher));
    setReloading(false);
  }, [code, fetcher]);

  useEffect(() => {
    document.title = tsales('sales.orderPage.title');
    void load();
  }, [load]);

  if (result === null) return <Loading />;
  switch (result.kind) {
    case 'found':
      return (
        <Shop
          code={code}
          initial={result.page}
          fetcher={fetcher}
          onGone={() => setResult({ kind: 'notFound' })}
        />
      );
    case 'notFound':
      return (
        <Missing
          icon={Link2Off}
          title={tsales('sales.orderPage.notFoundTitle')}
          hint={tsales('sales.orderPage.notFoundHint')}
        />
      );
    case 'failed':
      return <Failed server={result.server} busy={reloading} onRetry={() => void load()} />;
  }
}

/** Round + and − a thumb can hit, and the count between them that pops when it changes. */
function Stepper({
  name,
  qty,
  onChange,
  onSet,
}: {
  readonly name: string;
  readonly qty: number;
  readonly onChange: (by: number) => void;
  readonly onSet: (qty: number) => void;
}): React.JSX.Element {
  const [typing, setTyping] = useState<string | null>(null);
  return (
    <div className="flex shrink-0 items-center gap-1 rounded-full bg-surface-alt p-1">
      <RoundButton
        icon={Minus}
        label={tsales('sales.orderPage.less', { name })}
        onClick={() => onChange(-1)}
        tone="quiet"
      />
      <input
        key={qty}
        inputMode="numeric"
        aria-label={tsales('sales.orderPage.qty', { name })}
        value={typing ?? String(qty)}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => setTyping(event.currentTarget.value.replace(/\D/g, '').slice(0, 4))}
        onBlur={() => {
          if (typing !== null) onSet(typing === '' ? 0 : Number(typing));
          setTyping(null);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
        className="h-12 w-12 animate-pop-in bg-transparent text-center text-heading font-semibold tabular-nums text-text outline-none"
      />
      <RoundButton
        icon={Plus}
        label={tsales('sales.orderPage.add', { name })}
        onClick={() => onChange(1)}
        tone="add"
      />
    </div>
  );
}

function RoundButton({
  icon: Icon,
  label,
  onClick,
  tone,
  testId,
}: {
  readonly icon: LucideIcon;
  readonly label: string;
  readonly onClick: () => void;
  /** `add` and `quiet` stand in a stepper; neither is filled, so the page's one step still leads. */
  readonly tone: 'add' | 'quiet' | 'outline';
  readonly testId?: string;
}): React.JSX.Element {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      data-testid={testId}
      onClick={onClick}
      className={clsx(
        'flex size-12 shrink-0 items-center justify-center rounded-full',
        'transition-[transform,background-color] duration-150 ease-out active:scale-90',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
        tone === 'add' && 'bg-surface text-primary hover:bg-border',
        tone === 'quiet' && 'bg-surface text-text hover:bg-border',
        tone === 'outline' &&
          'border-2 border-primary bg-surface text-primary hover:bg-surface-alt',
      )}
    >
      <Icon size={24} strokeWidth={2.5} aria-hidden />
    </button>
  );
}

const TONE_STYLE: Readonly<
  Record<OrderStepTone, { readonly icon: LucideIcon; readonly pill: string }>
> = {
  warning: { icon: Clock, pill: 'bg-warning-bg text-text' },
  success: { icon: CheckCircle2, pill: 'bg-success-bg text-on-success-bg' },
  neutral: { icon: Clock, pill: 'bg-info-bg text-info' },
  muted: { icon: CircleSlash, pill: 'bg-surface-alt text-text-muted' },
};

function StepPill({ quote }: { readonly quote: OrderQuoteView }): React.JSX.Element {
  const style = TONE_STYLE[quote.tone];
  const Icon = quote.step === 'done' ? PackageCheck : style.icon;
  return (
    <span
      className={clsx(
        'inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-small font-semibold',
        style.pill,
      )}
    >
      <Icon size={16} aria-hidden />
      {quote.stepLabel}
    </span>
  );
}

function QuoteLines({ quote }: { readonly quote: OrderQuoteView }): React.JSX.Element {
  return (
    <ul className="flex flex-col gap-2">
      {quote.lines.map((line) => (
        // A narrow screen puts the amount under the name, never a word broken in two.
        <li key={line.key} className="flex flex-wrap items-start gap-x-3">
          <div className="flex min-w-[10rem] flex-1 flex-col">
            <span className="text-body text-text">{line.name}</span>
            <span className="text-small text-text-muted">{line.each}</span>
          </div>
          <span className="ml-auto shrink-0 whitespace-nowrap text-body font-semibold tabular-nums text-text">
            {line.amount}
          </span>
        </li>
      ))}
      {quote.discount === null ? null : (
        <li className="flex flex-wrap items-start justify-between gap-x-3">
          <span className="text-body text-text">{tsales('sales.orderPage.discount')}</span>
          <span className="ml-auto shrink-0 whitespace-nowrap text-body font-semibold tabular-nums text-text">
            {quote.discount}
          </span>
        </li>
      )}
    </ul>
  );
}

function TotalRow({ amount, big = false }: { readonly amount: string; readonly big?: boolean }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 border-t border-border pt-3">
      <span className="text-body font-semibold text-text">{tsales('sales.orderPage.total')}</span>
      <span
        className={clsx(
          'ml-auto whitespace-nowrap font-semibold tabular-nums text-text',
          big ? 'text-title' : 'text-heading',
        )}
      >
        {amount}
      </span>
    </div>
  );
}

/** The store's penawaran waiting for this reseller: what it holds, until when, and "Setuju". */
function NeedsYou({
  quote,
  chat,
  busy,
  onAgree,
}: {
  readonly quote: OrderQuoteView;
  /** The store's WhatsApp, for a question before agreeing; null when it has no number. */
  readonly chat: string | null;
  readonly busy: boolean;
  readonly onAgree: () => void;
}): React.JSX.Element {
  return (
    <section
      data-testid="quote-needs-you"
      className="flex animate-rise-in flex-col gap-4 rounded-md border-2 border-warning bg-surface p-4"
    >
      <div className="flex flex-col gap-1">
        <h2 className="text-title font-semibold text-text">
          {tsales('sales.orderPage.needsYouTitle')}
        </h2>
        <p className="text-small text-text-muted">{quote.number}</p>
      </div>
      <QuoteLines quote={quote} />
      <TotalRow amount={quote.total} big />
      {quote.validUntil === null ? null : (
        <p className="flex items-center gap-2 text-body text-text">
          <Clock size={18} aria-hidden className="shrink-0 text-warning" />
          {quote.validUntil}
        </p>
      )}
      {quote.note === null ? null : (
        <p className="break-words rounded-md bg-surface-alt p-3 text-body text-text">
          {quote.note}
        </p>
      )}
      <p className="text-body font-semibold text-text">{tsales('sales.orderPage.agreeQuestion')}</p>
      <BigButton
        label={tsales('sales.orderPage.agree')}
        icon={Check}
        busy={busy}
        disabled={busy}
        onClick={onAgree}
        data-testid="quote-agree"
      />
      {chat === null ? null : (
        <ButtonLink
          href={chat}
          target="_blank"
          rel="noopener noreferrer"
          variant="text"
          size="lg"
          label={tsales('sales.orderPage.askFirst')}
        />
      )}
    </section>
  );
}

function QuoteCard({ quote }: { readonly quote: OrderQuoteView }): React.JSX.Element {
  return (
    <li data-testid="quote-card" className="rounded-md border border-border bg-surface">
      <details className="group">
        <summary className="flex cursor-pointer list-none flex-col gap-2 p-4 [&::-webkit-details-marker]:hidden">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <StepPill quote={quote} />
            <span className="text-small text-text-muted">{quote.number}</span>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-3">
            <span className="flex items-center gap-1 text-body text-text">
              <ChevronDown
                size={20}
                aria-hidden
                className="shrink-0 text-primary transition-transform duration-200 group-open:rotate-180"
              />
              {quote.pieces}
            </span>
            <span className="ml-auto whitespace-nowrap text-heading font-semibold tabular-nums text-text">
              {quote.total}
            </span>
          </div>
          {quote.delivery === null ? null : (
            <span className="flex items-center gap-2 text-small text-text-muted">
              {quote.delivery.kind === 'pickup' ? (
                <Store size={16} aria-hidden />
              ) : (
                <Truck size={16} aria-hidden />
              )}
              {quote.delivery.label}
            </span>
          )}
        </summary>
        <div className="animate-rise-in border-t border-border px-4 pb-4 pt-3">
          <QuoteLines quote={quote} />
          {quote.note === null ? null : (
            <p className="mt-3 break-words text-small text-text-muted">{quote.note}</p>
          )}
        </div>
      </details>
    </li>
  );
}

/** Why an answer or an order did not go: too soon, a fault of ours, or `offline`, the line. */
function failure(
  answer: { readonly kind: 'tooFast' } | { readonly kind: 'failed'; readonly server: boolean },
  offline: 'sales.orderPage.agreeFailed' | 'sales.orderPage.sendFailed',
): string {
  if (answer.kind === 'tooFast') return tsales('sales.orderPage.refusal.tooFast');
  return answer.server ? tn('repair.customerPage.error.server') : tsales(offline);
}

interface NoticeState {
  readonly tone: 'success' | 'warning';
  readonly message: string;
  readonly at: number;
}

function Shop({
  code,
  initial,
  fetcher,
  onGone,
}: {
  readonly code: string;
  readonly initial: PublicOrderPage;
  readonly fetcher: typeof fetch | undefined;
  readonly onGone: () => void;
}): React.JSX.Element {
  const [page, setPage] = useState(initial);
  const [kept, setKept] = useState<Kept>(() => {
    const read = readKept(code);
    return { ...read, cart: cartOnPage(read.cart, initial).cart };
  });
  const [step, setStep] = useState<Step>('shop');
  const [sentNumber, setSentNumber] = useState<string | null>(null);
  const [notice, setNotice] = useState<NoticeState | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [filter, setFilter] = useState<GoodsFilter>({ typed: '', group: null });
  /** How far down the goods they were when the cart opened. */
  const left = useRef(0);

  // The cart has its own place in the phone's history, so its back button leads to the goods.
  useEffect(() => {
    window.history.replaceState(null, '');
    const onMove = (event: PopStateEvent): void => {
      setNotice(null);
      setStep((event.state as { cart?: boolean } | null)?.cart === true ? 'cart' : 'shop');
    };
    window.addEventListener('popstate', onMove);
    return () => window.removeEventListener('popstate', onMove);
  }, []);
  const openCart = (): void => {
    left.current = window.scrollY;
    setNotice(null);
    window.history.pushState({ cart: true }, '');
    setStep('cart');
  };
  const toGoods = (): void => window.history.back();

  useEffect(() => {
    writeKept(code, kept);
  }, [code, kept]);
  useEffect(() => {
    window.scrollTo({ top: step === 'shop' ? left.current : 0 });
  }, [step]);

  const cart = useMemo(() => orderCartView(kept.cart, page), [kept.cart, page]);
  const quotes = useMemo(() => orderQuotes(page), [page]);
  const say = (tone: NoticeState['tone'], message: string) =>
    setNotice({ tone, message, at: Date.now() });

  const change = (itemId: string, by: number) =>
    setKept((now) => ({ ...now, cart: changeCart(now.cart, itemId, by) }));
  const set = (itemId: string, qty: number) =>
    setKept((now) => ({ ...now, cart: setInCart(now.cart, itemId, qty) }));

  const agree = async (quoteId: string) => {
    setBusy(quoteId);
    const answer = await agreeToQuote(code, quoteId, fetcher);
    setBusy(null);
    if (answer.kind === 'notFound') return onGone();
    if (answer.kind === 'done') {
      setPage(answer.page);
      say('success', tsales('sales.orderPage.agreed'));
    } else if (answer.kind === 'refused') {
      setPage(answer.page);
      // Agreed already, by a tap whose answer never arrived.
      const agreed = answer.page.quotes.find((one) => one.id === quoteId)?.step === 'agreed';
      if (agreed) say('success', tsales('sales.orderPage.agreed'));
      else say('warning', tsales('sales.orderPage.refusal.decided'));
    } else {
      say('warning', failure(answer, 'sales.orderPage.agreeFailed'));
    }
  };

  const send = async () => {
    if (kept.delivery === null) return false;
    setBusy('send');
    const request = orderRequest(cart, kept.delivery, kept.note);
    const order = JSON.stringify(request);
    const sending = kept.sending?.order === order ? kept.sending : { key: newRequestKey(), order };
    setKept((now) => ({ ...now, sending }));
    const answer = await sendOrder(code, { ...request, key: sending.key }, fetcher);
    setBusy(null);
    if (answer.kind === 'notFound') {
      onGone();
      return true;
    }
    if (answer.kind === 'done') {
      setPage(answer.page);
      setKept(EMPTY);
      setSentNumber(answer.number ?? null);
      setNotice(null);
      left.current = 0;
      setStep('sent');
    } else if (answer.kind === 'refused') {
      setPage(answer.page);
      if (answer.reason === 'pricesChanged') {
        say('warning', tsales('sales.orderPage.refusal.pricesChanged'));
      } else {
        // Named, so the reseller knows what to look for elsewhere.
        const left = cartOnPage(kept.cart, answer.page).cart;
        const names = cart.lines
          .filter((line) => left[line.item.id] === undefined)
          .map((line) => line.item.name)
          .join(', ');
        setKept((now) => ({ ...now, cart: cartOnPage(now.cart, answer.page).cart }));
        say(
          'warning',
          tsales(
            answer.reason === 'notOffered'
              ? 'sales.orderPage.refusal.notOffered'
              : 'sales.orderPage.refusal.soldOut',
            { names },
          ),
        );
      }
    } else {
      say('warning', failure(answer, 'sales.orderPage.sendFailed'));
    }
    return true;
  };

  const chat = storeChatUrl(page);

  if (step === 'sent') {
    return <Sent number={sentNumber} chat={chat} store={page.store.name} onAgain={toGoods} />;
  }
  if (step === 'cart') {
    return (
      <CartView
        page={page}
        cart={cart}
        kept={kept}
        notice={notice}
        busy={busy === 'send'}
        onBack={toGoods}
        onChange={change}
        onSet={set}
        onDelivery={(delivery) => setKept((now) => ({ ...now, delivery }))}
        onNote={(note) => setKept((now) => ({ ...now, note }))}
        onSend={send}
      />
    );
  }
  return (
    <div className="flex min-h-full flex-col">
      <Column grow>
        <header className="flex flex-col gap-1">
          <h1 className="text-title font-semibold text-text">{page.store.name}</h1>
          <p className="text-body text-text-muted">
            {tsales('sales.orderPage.forCustomer', { name: page.customerName })}
          </p>
        </header>

        {notice === null ? null : (
          <Notice key={notice.at} tone={notice.tone} message={notice.message} />
        )}

        {quotes.needsYou.map((quote) => (
          <NeedsYou
            key={quote.id}
            quote={quote}
            chat={chat}
            busy={busy === quote.id}
            onAgree={() => void agree(quote.id)}
          />
        ))}

        {quotes.open.length === 0 ? null : (
          <section data-testid="quotes" className="flex flex-col gap-3">
            <h2 className="text-heading font-semibold text-text">
              {tsales('sales.orderPage.quotesTitle')}
            </h2>
            <ul className="flex flex-col gap-3">
              {quotes.open.map((quote) => (
                <QuoteCard key={quote.id} quote={quote} />
              ))}
            </ul>
          </section>
        )}

        {quotes.finished.length === 0 ? null : (
          // Folded, so a long history never stands between the reseller and the goods.
          <details data-testid="quotes-finished" className="group/finished">
            <summary className="flex min-h-12 cursor-pointer list-none items-center gap-1 text-body font-semibold text-primary [&::-webkit-details-marker]:hidden">
              <ChevronDown
                size={20}
                aria-hidden
                className="shrink-0 transition-transform duration-200 group-open/finished:rotate-180"
              />
              {tsales('sales.orderPage.finished', { count: String(quotes.finished.length) })}
            </summary>
            <ul className="flex flex-col gap-3 pt-2">
              {quotes.finished.map((quote) => (
                <QuoteCard key={quote.id} quote={quote} />
              ))}
            </ul>
          </details>
        )}

        <Goods
          page={page}
          cart={kept.cart}
          filter={filter}
          onFilter={setFilter}
          onChange={change}
          onSet={set}
        />

        <footer className="mt-auto flex justify-center pt-6">
          <BrandMark variant="wordmark" size={16} />
        </footer>
      </Column>

      <div className="sticky bottom-0 z-20 border-t border-border bg-surface/95 backdrop-blur">
        <div className="mx-auto flex w-full max-w-[520px] gap-3 px-4 py-3">
          {cart.pieces > 0 ? (
            <BigButton
              key="cart"
              className="animate-rise-in"
              label={tsales('sales.orderPage.cartOpen')}
              icon={ShoppingCart}
              data-testid="cart-open"
              onClick={openCart}
              trailing={
                <span className="flex flex-col items-end">
                  <span
                    key={cart.pieces}
                    className="animate-pop-in text-small font-semibold opacity-90"
                  >
                    {tsales('sales.orderPage.cartCount', { count: String(cart.pieces) })}
                  </span>
                  <span className="whitespace-nowrap text-body font-semibold tabular-nums">
                    {cart.totalText}
                  </span>
                </span>
              }
            />
          ) : chat === null ? null : (
            <ButtonLink
              href={chat}
              target="_blank"
              rel="noopener noreferrer"
              size="lg"
              icon={MessageCircle}
              label={tsales('sales.orderPage.chat')}
              className="grow"
            />
          )}
        </div>
      </div>
    </div>
  );
}

interface GoodsFilter {
  readonly typed: string;
  /** One group of goods, or null for all. */
  readonly group: string | null;
}

/** The store's goods: a search, the groups as chips, and a big row per item. */
function Goods({
  page,
  cart,
  filter: { typed, group },
  onFilter,
  onChange,
  onSet,
}: {
  readonly page: PublicOrderPage;
  readonly cart: OrderCart;
  /** Kept by the page, so it still stands after a look at the cart. */
  readonly filter: GoodsFilter;
  readonly onFilter: (filter: GoodsFilter) => void;
  readonly onChange: (itemId: string, by: number) => void;
  readonly onSet: (itemId: string, qty: number) => void;
}): React.JSX.Element {
  const groups = useMemo(() => orderGroups(page), [page]);
  const shown = useMemo(() => findGoods(page.items, typed, group), [page.items, typed, group]);
  const searchRef = useRef<HTMLInputElement>(null);

  if (page.items.length === 0) {
    return (
      <p className="rounded-md bg-surface-alt p-4 text-body text-text-muted">
        {tsales('sales.orderPage.noGoods')}
      </p>
    );
  }
  return (
    <section className="flex flex-col gap-3" data-testid="goods">
      <div className="sticky top-0 z-10 -mx-4 flex flex-col gap-3 bg-surface-alt/95 px-4 py-3 backdrop-blur">
        <label className="flex h-14 items-center gap-3 rounded-full border-2 border-border bg-surface px-4 focus-within:border-primary">
          <Search size={22} aria-hidden className="shrink-0 text-text-muted" />
          <input
            ref={searchRef}
            type="search"
            enterKeyHint="search"
            value={typed}
            // A search looks through all goods, whatever group was open before it.
            onChange={(event) => onFilter({ typed: event.currentTarget.value, group: null })}
            placeholder={tsales('sales.orderPage.search')}
            aria-label={tsales('sales.orderPage.search')}
            className="h-full min-w-0 flex-1 bg-transparent text-heading text-text outline-none placeholder:text-text-muted"
          />
        </label>
        {groups.length < 2 ? null : (
          <div
            data-scroll-x
            className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [mask-image:linear-gradient(to_right,black_calc(100%-2.5rem),transparent)] [scrollbar-width:none] after:w-4 after:shrink-0 after:content-[''] sm:flex-wrap sm:[mask-image:none] sm:after:hidden"
          >
            {[null, ...groups].map((name) => {
              const selected = group === name;
              return (
                <button
                  key={name ?? ''}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => onFilter({ typed, group: name })}
                  className={clsx(
                    'h-11 shrink-0 rounded-full border-2 px-4 text-body font-semibold',
                    'transition-colors duration-150 ease-out',
                    selected
                      ? 'border-primary bg-primary text-on-primary'
                      : 'border-border bg-surface text-text hover:border-primary',
                  )}
                >
                  {name ?? tsales('sales.orderPage.all')}
                </button>
              );
            })}
          </div>
        )}
      </div>
      {shown.length === 0 ? (
        <p className="py-6 text-center text-body text-text-muted">
          {tsales('sales.orderPage.none')}
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {shown.map((item) => (
            <GoodsRow
              key={item.id}
              item={item}
              qty={cart[item.id] ?? 0}
              onChange={(by) => onChange(item.id, by)}
              onSet={(qty) => onSet(item.id, qty)}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function GoodsRow({
  item,
  qty,
  onChange,
  onSet,
}: {
  readonly item: PublicOrderPage['items'][number];
  readonly qty: number;
  readonly onChange: (by: number) => void;
  readonly onSet: (qty: number) => void;
}): React.JSX.Element {
  const price = orderPrice(item.price);
  return (
    <li
      data-testid="goods-row"
      className={clsx(
        'flex flex-col gap-3 rounded-md border bg-surface p-3',
        '[contain-intrinsic-size:auto_84px] [content-visibility:auto]',
        'transition-[border-color,background-color] duration-200 ease-out',
        qty > 0 ? 'border-primary bg-info-bg' : 'border-border',
      )}
    >
      {/* The + stays beside the name at any width; once taken, the count opens under it. */}
      <div className="flex items-center gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span
            className={clsx(
              'break-words text-body font-semibold',
              item.available ? 'text-text' : 'text-text-muted',
            )}
          >
            {item.name}
          </span>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span
              className={clsx(
                'whitespace-nowrap text-heading font-semibold tabular-nums',
                item.available ? 'text-text' : 'text-text-muted',
              )}
            >
              {price}
            </span>
            <Availability available={item.available} />
          </div>
        </div>
        {!item.available || qty > 0 ? null : (
          <RoundButton
            icon={Plus}
            label={tsales('sales.orderPage.add', { name: item.name })}
            onClick={() => onChange(1)}
            tone="outline"
            testId="goods-add"
          />
        )}
      </div>
      {!item.available || qty === 0 ? null : (
        <span className="ml-auto animate-rise-in">
          <Stepper name={item.name} qty={qty} onChange={onChange} onSet={onSet} />
        </span>
      )}
    </li>
  );
}

function Availability({ available }: { readonly available: boolean }): React.JSX.Element {
  return (
    <span
      className={clsx(
        'inline-flex items-center gap-1.5 text-small font-semibold',
        available ? 'text-on-success-bg' : 'text-text-muted',
      )}
    >
      <span
        aria-hidden
        className={clsx('size-2.5 rounded-full', available ? 'bg-success' : 'bg-text-disabled')}
      />
      {tsales(available ? 'sales.orderPage.available' : 'sales.orderPage.soldOut')}
    </span>
  );
}

function CartView({
  page,
  cart,
  kept,
  notice,
  busy,
  onBack,
  onChange,
  onSet,
  onDelivery,
  onNote,
  onSend,
}: {
  readonly page: PublicOrderPage;
  readonly cart: OrderCartView;
  readonly kept: Kept;
  readonly notice: NoticeState | null;
  readonly busy: boolean;
  readonly onBack: () => void;
  readonly onChange: (itemId: string, by: number) => void;
  readonly onSet: (itemId: string, qty: number) => void;
  readonly onDelivery: (delivery: OrderDelivery) => void;
  readonly onNote: (note: string) => void;
  readonly onSend: () => Promise<boolean>;
}): React.JSX.Element {
  const [askAgain, setAskAgain] = useState(0);
  const questionRef = useRef<HTMLFieldSetElement>(null);
  return (
    <div className="flex min-h-full animate-rise-in flex-col">
      <Column grow>
        <header className="flex items-center gap-2">
          <button
            type="button"
            onClick={onBack}
            className="-ml-2 flex h-12 items-center gap-2 rounded-md px-2 text-body font-semibold text-primary active:scale-95"
          >
            <ArrowLeft size={24} aria-hidden />
            {tsales('sales.orderPage.back')}
          </button>
        </header>
        <div className="-mt-3 flex flex-col gap-1">
          <h1 className="text-title font-semibold text-text">
            {tsales('sales.orderPage.cartTitle')}
          </h1>
          <p className="text-body text-text-muted">{page.store.name}</p>
        </div>

        {cart.lines.length === 0 ? (
          <>
            {notice === null ? null : (
              <Notice key={notice.at} tone={notice.tone} message={notice.message} />
            )}
            <p className="rounded-md bg-surface-alt p-4 text-body text-text-muted">
              {tsales('sales.orderPage.cartEmpty')}
            </p>
            <BigButton
              label={tsales('sales.orderPage.pickOther')}
              icon={ArrowLeft}
              onClick={onBack}
              data-testid="cart-pick-other"
            />
          </>
        ) : (
          <section className="flex flex-col gap-3 rounded-md border border-border bg-surface p-4">
            <ul className="flex flex-col divide-y divide-border">
              {cart.lines.map((line) => (
                <li key={line.item.id} className="flex flex-col gap-2 py-3 first:pt-0">
                  <span className="flex flex-col">
                    <span className="break-words text-body font-semibold text-text">
                      {line.item.name}
                    </span>
                    <span className="text-small text-text-muted">
                      {tsales('sales.orderPage.each', {
                        qty: line.qty,
                        price: orderPrice(line.item.price),
                      })}
                    </span>
                  </span>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <Stepper
                      name={line.item.name}
                      qty={line.qty}
                      onChange={(by) => onChange(line.item.id, by)}
                      onSet={(qty) => onSet(line.item.id, qty)}
                    />
                    <span className="ml-auto whitespace-nowrap text-body font-semibold tabular-nums text-text">
                      {line.amount}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
            <TotalRow amount={cart.totalText} big />
          </section>
        )}

        {cart.lines.length === 0 ? null : (
          <>
            <fieldset
              ref={questionRef}
              key={askAgain}
              className={clsx('flex flex-col gap-3', askAgain > 0 && 'animate-shake')}
            >
              <legend className="mb-3 text-heading font-semibold text-text">
                {tsales('sales.orderPage.deliveryQuestion')}
              </legend>
              <div className="grid grid-cols-2 gap-3">
                <DeliveryTile
                  icon={Store}
                  label={tsales('sales.orderPage.pickup')}
                  selected={kept.delivery === 'pickup'}
                  warn={askAgain > 0 && kept.delivery === null}
                  onSelect={() => onDelivery('pickup')}
                />
                <DeliveryTile
                  icon={Truck}
                  label={tsales('sales.orderPage.delivery')}
                  selected={kept.delivery === 'delivery'}
                  warn={askAgain > 0 && kept.delivery === null}
                  onSelect={() => onDelivery('delivery')}
                />
              </div>
              {askAgain > 0 && kept.delivery === null ? (
                <p
                  role="alert"
                  className="flex animate-rise-in items-center gap-2 text-body font-semibold text-danger"
                >
                  <CircleAlert size={20} aria-hidden className="shrink-0" />
                  {tsales('sales.orderPage.deliveryMissing')}
                </p>
              ) : null}
              {kept.delivery === 'delivery' ? (
                <p className="animate-rise-in text-body text-text-muted">
                  {tsales('sales.orderPage.deliveryHint')}
                </p>
              ) : null}
            </fieldset>

            <label className="flex flex-col gap-1">
              <span className="text-heading font-semibold text-text">
                {tsales('sales.orderPage.note')}
              </span>
              <textarea
                value={kept.note}
                maxLength={500}
                rows={3}
                onChange={(event) => onNote(event.currentTarget.value)}
                className="mt-1 rounded-md border-2 border-border bg-surface p-3 text-body text-text outline-none focus:border-primary"
              />
            </label>
          </>
        )}
      </Column>

      {cart.lines.length === 0 ? null : (
        <div className="sticky bottom-0 z-20 border-t border-border bg-surface/95 backdrop-blur">
          <div className="mx-auto flex w-full max-w-[520px] flex-col gap-3 px-4 py-3">
            {notice === null ? null : (
              // Right over the button that was pressed: the cart above it may be many screens long.
              <Notice key={notice.at} tone={notice.tone} message={notice.message} />
            )}
            <BigButton
              label={tsales('sales.orderPage.send')}
              icon={Send}
              busy={busy}
              disabled={busy}
              data-testid="order-send"
              trailing={
                <span className="whitespace-nowrap text-body font-semibold tabular-nums">
                  {cart.totalText}
                </span>
              }
              onClick={() => {
                if (kept.delivery === null) {
                  setAskAgain((n) => n + 1);
                  questionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                  return;
                }
                void onSend();
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}

function DeliveryTile({
  icon: Icon,
  label,
  selected,
  warn,
  onSelect,
}: {
  readonly icon: LucideIcon;
  readonly label: string;
  readonly selected: boolean;
  readonly warn: boolean;
  readonly onSelect: () => void;
}): React.JSX.Element {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={clsx(
        'relative flex min-h-28 flex-col items-center justify-center gap-2 rounded-md border-2 p-3 text-center',
        'transition-[transform,border-color,background-color] duration-150 ease-out active:scale-95',
        selected
          ? 'border-primary bg-info-bg text-text'
          : warn
            ? 'border-danger bg-surface text-text'
            : 'border-border bg-surface text-text hover:border-primary',
      )}
    >
      {selected ? (
        <span className="absolute right-2 top-2 flex size-6 animate-stamp items-center justify-center rounded-full bg-primary text-on-primary">
          <Check size={16} strokeWidth={3} aria-hidden />
        </span>
      ) : null}
      <Icon size={36} aria-hidden className={selected ? 'text-primary' : 'text-text-muted'} />
      <span className="text-body font-semibold">{label}</span>
    </button>
  );
}

function Sent({
  store,
  number,
  chat,
  onAgain,
}: {
  readonly store: string;
  readonly number: string | null;
  readonly chat: string | null;
  readonly onAgain: () => void;
}): React.JSX.Element {
  return (
    <Column>
      <StoreName name={store} />
      <section
        data-testid="order-sent"
        className="flex flex-1 flex-col items-center justify-center gap-4 py-10 text-center"
      >
        <SentMark />
        <h1 className="animate-rise-in text-display font-semibold text-text">
          {tsales('sales.orderPage.sentTitle')}
        </h1>
        {number === null ? null : (
          <p className="flex animate-rise-in flex-col items-center">
            <span className="text-body text-text-muted">
              {tsales('sales.orderPage.sentNumber')}
            </span>
            <span className="whitespace-nowrap text-heading font-semibold tabular-nums text-text">
              {number}
            </span>
          </p>
        )}
        <p className="max-w-xs animate-rise-in text-body text-text-muted">
          {tsales('sales.orderPage.sentHint')}
        </p>
      </section>
      <div className="flex flex-col gap-3">
        <Button
          variant="secondary"
          size="lg"
          icon={ShoppingCart}
          label={tsales('sales.orderPage.again')}
          onClick={onAgain}
        />
        {chat === null ? null : (
          <ButtonLink
            href={chat}
            target="_blank"
            rel="noopener noreferrer"
            variant="text"
            size="lg"
            icon={MessageCircle}
            label={tsales('sales.orderPage.chat')}
          />
        )}
      </div>
      <footer className="flex justify-center pt-6">
        <BrandMark variant="wordmark" size={16} />
      </footer>
    </Column>
  );
}
