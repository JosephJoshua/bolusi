// "Isi dari foto nota" on the counter PC: the nota's pages are photographed, the server's AI reads
// them, and each line shows the part it was matched to, changed or left out right there. The rules
// live in `useNotaOrderFill`, the same as the phone's.
import { t } from '@bolusi/i18n';
import type { ThumbnailRef } from '@bolusi/schemas';
import { Button, Dialog, IconButton, SearchField, Spinner } from '@bolusi/ui-web';
import { Camera, TriangleAlert, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { PaperStrip } from '../../screen-kit/desktop/index.js';
import { useSettledValue, type ThumbnailLoader } from '../../screen-kit/index.js';
import { tp } from '../i18n.js';
import {
  notaOrderApplyLabel,
  notaOrderLineMissing,
  notaOrderLineName,
  notaOrderLineSaid,
  notaOrderLineWhy,
  notaOrderSkippedNote,
  notaOrderStatus,
  useNotaOrderFill,
  type NotaOrderDraft,
  type NotaOrderResult,
} from '../nota-order-fill.js';
import { useNotaPartSearch } from '../nota-sources.js';
import { usePurchasingRuntime } from '../runtime.js';
import type { NotaOrderItem, NotaOrderLine } from '../nota-order.js';
import { NotaPhotos } from './NotaPhotos.js';
import { useRemovePage } from './remove-page.js';
import { RepeatNotice, useRepeatAsk } from './repeat-page.js';

const NO_PHOTO: ThumbnailLoader = () => Promise.resolve({ kind: 'unavailable' });

export function NotaOrderDialog({
  order,
  onClose,
  onDone,
  testId = 'purchasing.desk.notaOrder',
}: {
  /** The order being written, with the pages it has already. */
  readonly order: NotaOrderDraft;
  readonly onClose: () => void;
  /** The checked lines and the pages, for the order being written. */
  readonly onDone: (nota: NotaOrderResult) => void;
  readonly testId?: string | undefined;
}): React.JSX.Element {
  const fill = useNotaOrderFill(order);
  const load = usePurchasingRuntime().loadPhoto ?? NO_PHOTO;
  const [viewing, setViewing] = useState<number | null>(null);
  const [changing, setChanging] = useState<string | null>(null);
  const status = notaOrderStatus(fill);
  const skipped = notaOrderSkippedNote(fill);
  const removal = useRemovePage(fill.remove, testId);
  const filling = useRepeatAsk(fill.repeat, 'order', () => onDone(fill.result()), testId);
  // The dialog is for a photo: the camera opens at once, and the dialog waits behind it.
  const opened = useRef((order.notaPhotos?.length ?? 0) > 0);
  const { take } = fill;
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    take();
  }, [take]);
  const { none } = fill;
  return (
    <Dialog
      open
      onRequestClose={onClose}
      title={tp('purchasing.notaOrder.title')}
      closeLabel={t('core.action.close')}
      size="lg"
      unsaved={fill.changed}
      note={
        none || skipped === null
          ? null
          : { text: skipped, tone: fill.byHand ? 'muted' : 'warning', testId: `${testId}.skipped` }
      }
      footer={
        <>
          <Button
            label={t('core.action.back')}
            variant="secondary"
            onClick={onClose}
            data-testid={`${testId}.close`}
          />
          {none ? (
            // Until a page is taken, taking it is the step.
            <Button
              label={tp('purchasing.notaOrder.take')}
              icon={Camera}
              variant="primary"
              disabled={!fill.canTake}
              onClick={fill.take}
              data-testid={`${testId}.take`}
            />
          ) : (
            <Button
              label={notaOrderApplyLabel(fill)}
              variant="primary"
              disabled={(fill.ready === 0 && !fill.byHand) || fill.busy}
              onClick={filling.go}
              data-testid={`${testId}.apply`}
            />
          )}
        </>
      }
      testId={testId}
    >
      <div className="flex flex-col gap-3">
        {removal.dialog}
        {filling.dialog}
        {viewing === null ? null : (
          <NotaPhotos pages={fill.pages} start={viewing} onClose={() => setViewing(null)} />
        )}
        {none ? (
          <p className="text-body text-text-muted" data-testid={`${testId}.start`}>
            {tp('purchasing.notaOrder.start')}
          </p>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            {fill.pages.map((page, i) => (
              <span
                key={page.mediaId}
                className="inline-flex items-center gap-1 rounded-sm border border-border py-0.5 pl-3 pr-0.5 text-body text-text"
                data-testid={`${testId}.page.${String(i + 1)}`}
              >
                {page.stage === 'reading' && page.unsent !== true ? <Spinner size={14} /> : null}
                {tp('purchasing.notaOrder.page', { number: i + 1 })}
                <IconButton
                  icon={X}
                  label={tp('purchasing.notaOrder.removePage', { number: i + 1 })}
                  onClick={() => removal.ask({ ...page, number: i + 1 })}
                  data-testid={`${testId}.page.${String(i + 1)}.remove`}
                />
              </span>
            ))}
            {fill.canTake ? (
              <Button
                label={tp('purchasing.receive.nota.add')}
                icon={Camera}
                variant="secondary"
                size="sm"
                onClick={fill.take}
                data-testid={`${testId}.add`}
              />
            ) : null}
          </div>
        )}
        {fill.repeat === null ? null : (
          <RepeatNotice repeat={fill.repeat} onRemove={removal.ask} testId={`${testId}.repeat`} />
        )}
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
                label={tp('purchasing.receive.nota.again')}
                variant="secondary"
                size="sm"
                onClick={status.again}
                data-testid={`${testId}.again`}
              />
            )}
          </div>
        )}
        {fill.lines.length === 0 ? null : (
          <section data-testid={`${testId}.lines`}>
            <h3 className="pb-1 text-body font-semibold text-text">
              {tp('purchasing.notaOrder.lines')}
            </h3>
            {fill.supplier === null ? null : (
              <p className="pb-1 text-small text-text-muted" data-testid={`${testId}.supplier`}>
                {tp('purchasing.notaOrder.supplier', { name: fill.supplier.name })}
              </p>
            )}
            <ul className="divide-y divide-border">
              {fill.lines.map((line) => (
                <NotaLine
                  key={line.key}
                  line={line}
                  page={fill.pages[line.page]?.ref ?? null}
                  load={load}
                  onOpenPage={() => setViewing(line.page)}
                  changing={changing === line.key}
                  onChange={() => setChanging(changing === line.key ? null : line.key)}
                  onPicked={(item) => {
                    fill.choose(line.key, item);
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

function NotaLine({
  line,
  page,
  load,
  onOpenPage,
  changing,
  onChange,
  onPicked,
  testId,
}: {
  readonly line: NotaOrderLine;
  /** The photo it was read from. */
  readonly page: ThumbnailRef | null;
  readonly load: ThumbnailLoader;
  readonly onOpenPage: () => void;
  readonly changing: boolean;
  readonly onChange: () => void;
  readonly onPicked: (item: NotaOrderItem | null) => void;
  readonly testId: string;
}): React.JSX.Element {
  const why = notaOrderLineMissing(line) ?? notaOrderLineWhy(line);
  return (
    <li className="flex flex-col gap-2 py-2" data-testid={testId}>
      <div className="flex items-center gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-body font-semibold text-text" data-testid={`${testId}.name`}>
            {notaOrderLineName(line)}
          </span>
          {line.item === null ? null : (
            <span className="text-small text-text-muted">{notaOrderLineSaid(line)}</span>
          )}
          {why === null ? null : (
            <span
              className="inline-flex items-center gap-1 text-small text-warning"
              data-testid={`${testId}.why`}
            >
              <TriangleAlert size={14} aria-hidden />
              {why}
            </span>
          )}
        </div>
        <Button
          label={tp(
            line.item === null ? 'purchasing.notaOrder.pick' : 'purchasing.notaOrder.change',
          )}
          aria-label={tp('purchasing.notaOrder.pickFor', { text: line.text })}
          variant="secondary"
          onClick={onChange}
          className="shrink-0"
          data-testid={`${testId}.change`}
        />
      </div>
      {(why === null && !changing) || page === null || line.top === null ? null : (
        <PaperStrip
          load={load}
          page={page}
          top={line.top}
          label={tp('purchasing.receive.nota.onPage', { number: line.page + 1 })}
          onOpen={onOpenPage}
          testId={`${testId}.strip`}
        />
      )}
      {changing ? <LinePicker line={line} onPicked={onPicked} testId={`${testId}.pick`} /> : null}
    </li>
  );
}

/** The parts list searched from the nota's words, to pick the part or leave the line out. */
function LinePicker({
  line,
  onPicked,
  testId,
}: {
  readonly line: NotaOrderLine;
  readonly onPicked: (item: NotaOrderItem | null) => void;
  readonly testId: string;
}): React.JSX.Element {
  const list = useRef<HTMLDivElement>(null);
  // The parts to choose from open below the line, past the window's end for one near it.
  useEffect(() => {
    list.current?.scrollIntoView?.({ block: 'nearest' });
  }, []);
  const search = useNotaPartSearch();
  const [text, setText] = useState(line.text);
  const settled = useSettledValue(text.trim());
  const [found, setFound] = useState<readonly NotaOrderItem[]>(line.choices);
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
    <div
      ref={list}
      className="flex flex-col gap-2 rounded-md bg-surface-alt p-3"
      data-testid={testId}
    >
      <SearchField
        value={text}
        onChange={setText}
        placeholder={tp('purchasing.form.addPart')}
        label={t('core.action.search')}
        clearLabel={t('core.action.clearSearch')}
        autoFocus
        testId={`${testId}.search`}
      />
      <ul className="flex flex-col">
        {found.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              onClick={() => onPicked(item)}
              className="flex w-full items-baseline gap-4 rounded-sm px-2 py-1.5 text-left hover:bg-surface focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
              data-testid={`${testId}.item.${item.id}`}
            >
              <span className="min-w-0 flex-1 text-body text-text">{item.name}</span>
            </button>
          </li>
        ))}
        {found.length === 0 ? (
          <li className="px-2 py-1.5 text-body text-text-muted">{t('core.status.noMatches')}</li>
        ) : null}
      </ul>
      {line.item === null ? null : (
        <div>
          <Button
            label={tp('purchasing.notaOrder.leaveOut')}
            variant="secondary"
            onClick={() => onPicked(null)}
            data-testid={`${testId}.leaveOut`}
          />
        </div>
      )}
    </div>
  );
}
