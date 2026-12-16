// Cetak label on the counter PC: the parts and how many labels of each, with the price for a shelf
// label, a preview of the label as the printer draws it, and the label printer; in a browser, the
// A4 sheet and where on it the first label goes. The rules live in label-form.tsx.
import { Banner, IconButton, Switch } from '@bolusi/ui-web';
import { X } from 'lucide-react';

import { TaskDialog } from '../../screen-kit/desktop/index.js';
import { PickList } from '../../screen-kit/desktop/pick-list.js';
import {
  LABEL_SHEET,
  LABELS_PER_SHEET,
  labelSvgMarkup,
  MAX_LABEL_COPIES,
  type LabelLayout,
} from '../barcode-label.js';
import { ti } from '../i18n.js';
import { labelLineCaption, lineLayout, useLabelForm, type LabelLine } from '../label-form.js';
import type { LabelPrinter } from '../runtime.js';
import { QtyField } from './fields.js';
import { PartSearch } from './PartSearch.js';

export function LabelDialog({
  printer,
  start,
  onClose,
  onDone,
}: {
  readonly printer: LabelPrinter;
  /** Parts already chosen (ticked on the list, or the open part), one label each. */
  readonly start: readonly { readonly id: string; readonly name: string }[];
  readonly onClose: () => void;
  /** Gets what to tell once the labels went to the printer or the print dialog. */
  readonly onDone: (message: string) => void;
}): React.JSX.Element {
  const form = useLabelForm(printer, start, onDone);
  const testId = 'inventory.desk.labels';
  const preview = form.shown === null ? null : lineLayout(form.shown, form.withPrice);
  return (
    <TaskDialog
      title={ti('inventory.label.title')}
      description={ti(form.onSheets ? 'inventory.label.leadSheets' : 'inventory.label.lead')}
      runner={form.runner}
      dirty={form.lines.length > start.length}
      discard={{
        title: ti('inventory.label.discard.title'),
        message: ti('inventory.label.discard.message'),
        confirm: ti('inventory.discard.confirm'),
        keep: ti('inventory.discard.keep'),
      }}
      onClose={onClose}
      submitLabel={
        form.total === 0
          ? ti('inventory.label.printNone')
          : ti('inventory.label.print', { count: form.total })
      }
      onSubmit={form.print}
      submitDisabled={form.blocker !== null}
      hint={form.blocker ?? (form.givesCodes ? ti('inventory.label.footer') : null)}
      size="lg"
      testId={testId}
    >
      {form.problem === null ? null : (
        <div data-testid={`${testId}.problem`}>
          <Banner tone="danger" message={form.problem} />
        </div>
      )}
      {/* Parts on the left, with the A4 sheet under them in a browser; what the label looks like
          and, on the PC, its printer on the right. */}
      <div className="grid grid-cols-[minmax(0,1fr)_17rem] gap-8">
        <div role="group" aria-label={ti('inventory.label.parts')}>
          <p className="mb-2 text-small font-semibold text-text">{ti('inventory.label.parts')}</p>
          <PartSearch
            label={ti('inventory.label.addPart')}
            picked={new Set(form.lines.map((line) => line.itemId))}
            onPick={(item) => form.add(item)}
            testId={`${testId}.part`}
          />
          {form.lines.length === 0 ? (
            <p className="mt-3 text-body text-text-muted">{ti('inventory.label.noParts')}</p>
          ) : (
            <ul className="mt-3 flex flex-col" data-testid={`${testId}.lines`}>
              {form.lines.map((line) => (
                <Line key={line.itemId} line={line} form={form} testId={testId} />
              ))}
            </ul>
          )}
          {form.onSheets ? (
            <div className="mt-6 border-t border-border pt-5">
              <SheetPlace form={form} testId={`${testId}.sheet`} />
            </div>
          ) : null}
        </div>

        <div className="flex flex-col gap-6">
          <Switch
            label={ti('inventory.label.withPrice')}
            caption={ti('inventory.label.withPriceHint')}
            checked={form.withPrice}
            onChange={form.setWithPrice}
            testId={`${testId}.withPrice`}
          />
          {preview === null ? null : (
            <div>
              <p className="mb-2 text-small font-semibold text-text">
                {ti('inventory.label.preview')}
              </p>
              <LabelPreview layout={preview} testId={`${testId}.preview`} />
            </div>
          )}

          {form.onSheets ? null : (
            <div>
              <p className="mb-2 text-small font-semibold text-text">
                {ti('inventory.label.printer')}
              </p>
              {form.printers.length === 0 ? (
                <p className="text-body text-text-muted">{ti('inventory.label.noPrinters')}</p>
              ) : (
                <PickList
                  options={form.printers.map((p) => ({ id: p.name, title: p.label }))}
                  value={form.chosen}
                  onChange={form.choose}
                  label={ti('inventory.label.printer')}
                  searchHint={ti('inventory.label.printerSearch')}
                  testId={`${testId}.printer`}
                />
              )}
            </div>
          )}
        </div>
      </div>
    </TaskDialog>
  );
}

function Line({
  line,
  form,
  testId,
}: {
  readonly line: LabelLine;
  readonly form: ReturnType<typeof useLabelForm>;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <li
      className="flex items-end gap-2 border-b border-border py-3 last:border-b-0"
      data-testid={`${testId}.line.${line.itemId}`}
    >
      <div className="min-w-0 flex-1">
        <QtyField
          label={line.name}
          value={line.copies}
          onChange={(copies) => form.setCopies(line.itemId, copies)}
          min={1}
          max={MAX_LABEL_COPIES}
          hint={labelLineCaption(line, form.withPrice)}
          testId={`${testId}.line.${line.itemId}.copies`}
        />
      </div>
      <IconButton
        icon={X}
        label={`${ti('inventory.label.remove')} ${line.name}`}
        onClick={() => form.remove(line.itemId)}
        data-testid={`${testId}.line.${line.itemId}.remove`}
      />
    </li>
  );
}

/** The label drawn as the printer lays it out, in its dots, at 0.85 px a dot. */
function LabelPreview({
  layout,
  testId,
}: {
  readonly layout: LabelLayout;
  readonly testId: string;
}): React.JSX.Element {
  const bar = layout.barcode;
  return (
    <svg
      viewBox={`0 0 ${String(layout.width)} ${String(layout.height)}`}
      width={layout.width * 0.85}
      height={layout.height * 0.85}
      role="img"
      aria-label={[...layout.lines.map((line) => line.text), layout.price?.text ?? '', bar.text]
        .filter((text) => text !== '')
        .join(' ')}
      className="rounded-md border border-border bg-white"
      // The printer's own fonts in label dots, not the app's type: the layout check leaves it out.
      data-qa-ignore=""
      data-testid={testId}
      // The same drawing the A4 sheet prints (barcode-label.ts), its text escaped there.
      dangerouslySetInnerHTML={{ __html: labelSvgMarkup(layout) }}
    />
  );
}

/**
 * The A4 sheet in a browser: where on it the first label goes, typed or picked on a small map of the
 * sheet, and how many sheets the print takes.
 */
function SheetPlace({
  form,
  testId,
}: {
  readonly form: ReturnType<typeof useLabelForm>;
  readonly testId: string;
}): React.JSX.Element {
  const places = Array.from({ length: LABELS_PER_SHEET }, (_, i) => i + 1);
  const lastOnFirst = form.startAt + form.total - 1;
  return (
    <div className="flex flex-col gap-3">
      <div>
        <div className="flex items-baseline justify-between gap-3">
          <p className="text-small font-semibold text-text">{ti('inventory.label.paper')}</p>
          {form.total === 0 ? null : (
            <p className="text-small text-text-muted" data-testid={`${testId}.count`}>
              {ti('inventory.label.sheets', { count: form.sheets })}
            </p>
          )}
        </div>
        <p className="text-small text-text-muted">{ti('inventory.label.paperHint')}</p>
      </div>
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <QtyField
            label={ti('inventory.label.startAt')}
            value={form.startAt}
            onChange={form.setStartAt}
            min={1}
            max={LABELS_PER_SHEET}
            hint={`${ti('inventory.label.startAtHint')} ${ti('inventory.label.sheetUsed')}`}
            testId={`${testId}.startAt`}
          />
        </div>
        {/* The first sheet at a glance: used places grey, the labels this print puts there blue.
            A click picks the first place too; the field beside it is what reads out. */}
        <div
          aria-hidden="true"
          className="mt-7 grid shrink-0 gap-px rounded-sm border border-border bg-border p-px"
          style={{ gridTemplateColumns: `repeat(${String(LABEL_SHEET.columns)}, 1.25rem)` }}
          data-testid={`${testId}.map`}
        >
          {places.map((place) => (
            <button
              key={place}
              type="button"
              tabIndex={-1}
              onClick={() => form.setStartAt(place)}
              className={`h-3.5 cursor-pointer ${
                place < form.startAt
                  ? 'bg-text-disabled'
                  : place <= Math.max(lastOnFirst, form.startAt)
                    ? 'bg-primary'
                    : 'bg-surface'
              }`}
              data-testid={`${testId}.map.${String(place)}`}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
