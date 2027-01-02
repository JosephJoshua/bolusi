// "Isi dari pesan" on the counter PC: paste a buyer's WhatsApp message (or pick a chat screenshot),
// the server's AI reads the order, and each line shows the item it was matched to, changed or left
// out right there. The rules live in `useOrderFill`, the same as the phone's.
import { t } from '@bolusi/i18n';
import { Button, Dialog, SearchField, Spinner, TextArea } from '@bolusi/ui-web';
import { Image, X } from 'lucide-react';
import { useEffect, useState } from 'react';

import { QtyField } from '../../inventory/desktop/fields.js';
import { useSettledValue } from '../../screen-kit/index.js';
import { UnreadFields, useHasUnread } from '../../screen-kit/unread-fields.js';
import { MAX_SALE_QTY } from '../constants.js';
import { overStock, pickStock } from '../pick-stock.js';
import { tsales } from '../i18n.js';
import {
  orderApplyLabel,
  orderLineMissing,
  orderNote,
  orderFillStatus,
  orderSaidText,
  useOrderItemSearch,
  type OrderFill,
  type OrderFillLine,
} from '../order-fill.js';
import type { CartPick } from '../sale.js';

interface OrderFillDialogProps {
  readonly fill: OrderFill;
  readonly onClose: () => void;
  readonly testId: string;
}

export function OrderFillDialog(props: OrderFillDialogProps): React.JSX.Element {
  return (
    <UnreadFields>
      <OrderFillDialogFrame {...props} />
    </UnreadFields>
  );
}

function OrderFillDialogFrame({ fill, onClose, testId }: OrderFillDialogProps): React.JSX.Element {
  const unread = useHasUnread();
  const [changing, setChanging] = useState<string | null>(null);
  const status = orderFillStatus(fill);
  const note = orderNote(fill);
  const canRead =
    fill.text.trim() !== '' && fill.textStage !== 'reading' && fill.textStage !== 'read';
  // Until something is read, "Baca pesan" leads; a screenshot reads itself once picked.
  const readFirst = fill.lines.length === 0 && fill.text.trim() !== '' && fill.textStage !== 'read';
  return (
    <Dialog
      open
      onRequestClose={onClose}
      title={tsales('sales.order.title')}
      closeLabel={t('core.action.close')}
      size="lg"
      note={
        fill.lines.length === 0 && fill.text.trim() === ''
          ? tsales('sales.order.start')
          : note === null
            ? null
            : { text: note, tone: 'warning', testId: `${testId}.note` }
      }
      footer={
        <>
          <Button
            label={t('core.action.back')}
            variant="secondary"
            onClick={onClose}
            data-testid={`${testId}.close`}
          />
          {readFirst ? (
            // Nothing read yet: reading the message is the step, not filling the cart.
            <Button
              label={tsales('sales.order.read')}
              variant="primary"
              disabled={!canRead}
              busy={fill.textStage === 'reading'}
              onClick={fill.readText}
              data-testid={`${testId}.read`}
            />
          ) : (
            <Button
              label={orderApplyLabel(fill)}
              variant="primary"
              disabled={!fill.canApply || unread}
              onClick={() => {
                fill.apply();
                onClose();
              }}
              data-testid={`${testId}.apply`}
            />
          )}
        </>
      }
      testId={testId}
    >
      <div className="flex flex-col gap-3">
        <TextArea
          label={tsales('sales.order.message')}
          value={fill.text}
          onChange={(event) => fill.setText(event.target.value)}
          placeholder={tsales('sales.order.placeholder')}
          maxLength={4000}
          // As tall as the message, so it never scrolls inside the dialog's own scroll.
          rows={Math.max(3, fill.text.split('\n').length)}
          autoFocus
          data-testid={`${testId}.text`}
        />
        <div className="flex flex-wrap items-center gap-3">
          {readFirst ? null : (
            <Button
              label={tsales('sales.order.read')}
              variant="secondary"
              disabled={!canRead}
              onClick={fill.readText}
              data-testid={`${testId}.read`}
            />
          )}
          {fill.shots === null ? null : (
            <Button
              label={tsales('sales.order.shot')}
              icon={Image}
              variant="secondary"
              onClick={fill.shots.pick}
              data-testid={`${testId}.shot`}
            />
          )}
          {fill.shots?.pages.map((page, i) => (
            <span
              key={page.mediaId}
              className="inline-flex items-center gap-1 rounded-sm border border-border px-2 py-1 text-small text-text"
              data-testid={`${testId}.shot.${String(i + 1)}`}
            >
              {page.stage === 'reading' ? <Spinner size={14} /> : null}
              {tsales('sales.order.shotNumber', { number: i + 1 })}
              <button
                type="button"
                aria-label={tsales('sales.order.removeShot', { number: i + 1 })}
                onClick={() => fill.shots?.remove(page.mediaId)}
                className="rounded-sm p-0.5 text-text-muted hover:text-danger focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
              >
                <X size={14} aria-hidden />
              </button>
            </span>
          ))}
        </div>
        {status.text === null ? null : (
          <div className="flex flex-wrap items-center gap-3">
            <p
              className={status.problem ? 'text-body text-warning' : 'text-body text-text-muted'}
              data-testid={`${testId}.status`}
            >
              {status.text}
            </p>
            {status.again === null ? null : (
              <Button
                label={tsales('sales.order.again')}
                variant="secondary"
                onClick={status.again}
                data-testid={`${testId}.again`}
              />
            )}
          </div>
        )}
        {fill.lines.length === 0 ? null : (
          <section data-testid={`${testId}.lines`}>
            <h3 className="pb-1 text-body font-semibold text-text">
              {tsales('sales.order.lines')}
            </h3>
            <ul className="divide-y divide-border">
              {fill.lines.map((line) => (
                <OrderLine
                  key={line.key}
                  line={line}
                  fill={fill}
                  changing={changing === line.key}
                  onChange={() => setChanging(changing === line.key ? null : line.key)}
                  onPicked={(pick) => {
                    fill.choose(line.key, pick);
                    setChanging(null);
                  }}
                  testId={`${testId}.line.${line.key}`}
                />
              ))}
            </ul>
          </section>
        )}
      </div>
    </Dialog>
  );
}

function OrderLine({
  line,
  fill,
  changing,
  onChange,
  onPicked,
  testId,
}: {
  readonly line: OrderFillLine;
  readonly fill: OrderFill;
  readonly changing: boolean;
  readonly onChange: () => void;
  readonly onPicked: (pick: CartPick | null) => void;
  readonly testId: string;
}): React.JSX.Element {
  const learned = line.found === 'learned' && !line.byHand;
  return (
    <li className="flex flex-col gap-2 py-2" data-testid={testId}>
      <div className="flex items-end gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5 self-start">
          <span
            className={
              line.pick === null
                ? 'text-body font-semibold text-warning'
                : 'text-body font-semibold text-text'
            }
            data-testid={`${testId}.name`}
          >
            {line.pick?.name ?? orderLineMissing(line)}
          </span>
          <span className="text-small text-text-muted">
            {line.pick === null ? (
              orderSaidText(line)
            ) : overStock({ qty: line.qty, onHand: line.pick.onHand }) ? (
              <>
                {`${orderSaidText(line)} · `}
                <span className="text-warning" data-testid={`${testId}.overStock`}>
                  {tsales('sales.order.overStock', { stock: pickStock(line.pick.onHand) })}
                </span>
              </>
            ) : (
              `${orderSaidText(line)} · ${pickStock(line.pick.onHand)}`
            )}
          </span>
          {learned ? (
            <span className="text-small text-success" data-testid={`${testId}.learned`}>
              {tsales('sales.order.learned')}
            </span>
          ) : null}
        </div>
        {line.pick === null ? null : (
          <div className="w-[132px] shrink-0">
            <QtyField
              label={tsales('sales.order.qtyOf', { said: line.said })}
              labelHidden
              value={line.qty}
              onChange={(qty) => fill.setQty(line.key, qty)}
              min={1}
              max={MAX_SALE_QTY}
              testId={`${testId}.qty`}
            />
          </div>
        )}
        <Button
          label={tsales(line.pick === null ? 'sales.order.pick' : 'sales.order.change')}
          aria-label={tsales('sales.order.pickFor', { said: line.said })}
          variant="secondary"
          size="field"
          onClick={onChange}
          className="shrink-0"
          data-testid={`${testId}.change`}
        />
      </div>
      {changing ? <LinePicker line={line} onPicked={onPicked} testId={`${testId}.pick`} /> : null}
    </li>
  );
}

/** The stock list searched from the buyer's words, to pick the item or leave the line out. */
function LinePicker({
  line,
  onPicked,
  testId,
}: {
  readonly line: OrderFillLine;
  readonly onPicked: (pick: CartPick | null) => void;
  readonly testId: string;
}): React.JSX.Element {
  const search = useOrderItemSearch();
  const [text, setText] = useState(
    line.colour === null ? line.said : `${line.said} ${line.colour}`,
  );
  const settled = useSettledValue(text.trim());
  const [found, setFound] = useState<readonly CartPick[]>([]);
  useEffect(() => {
    let live = true;
    void search(settled).then(
      (rows) => {
        if (live) setFound(rows);
      },
      () => {
        if (live) setFound([]);
      },
    );
    return () => {
      live = false;
    };
  }, [search, settled]);
  return (
    <div className="flex flex-col gap-2 rounded-md bg-surface-alt p-3" data-testid={testId}>
      <SearchField
        value={text}
        onChange={setText}
        placeholder={tsales('sales.sell.search')}
        label={t('core.action.search')}
        clearLabel={t('core.action.clearSearch')}
        autoFocus
        testId={`${testId}.search`}
      />
      <ul className="flex flex-col">
        {found.map((pick) => (
          <li key={pick.itemId}>
            <button
              type="button"
              onClick={() => onPicked(pick)}
              className="flex w-full items-baseline gap-4 rounded-sm px-2 py-1.5 text-left hover:bg-surface focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
              data-testid={`${testId}.item.${pick.itemId}`}
            >
              <span className="min-w-0 flex-1 text-body text-text">{pick.name}</span>
              <span className="shrink-0 text-small tabular-nums text-text-muted">
                {pickStock(pick.onHand)}
              </span>
            </button>
          </li>
        ))}
        {found.length === 0 ? (
          <li className="px-2 py-1.5 text-body text-text-muted">{t('core.status.noMatches')}</li>
        ) : null}
      </ul>
      {line.pick === null ? null : (
        <div>
          <Button
            label={tsales('sales.order.leaveOut')}
            variant="secondary"
            onClick={() => onPicked(null)}
            data-testid={`${testId}.leaveOut`}
          />
        </div>
      )}
    </div>
  );
}
