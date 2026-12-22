/**
 * The board's filter step: the same facets as the PC's table (status, teknisi, merek, received,
 * prices waiting), with quick day choices in place of the PC's calendar.
 */
import { t } from '@bolusi/i18n';

import {
  NESTED_DAY_PRESETS,
  presetRange,
  widestPreset,
  type DayPreset,
} from '../../screen-kit/days.js';
import { ListFilterStep } from '../../screen-kit/screens/list-tools.js';
import type { ScreenChrome } from '../../screen-kit/screens/views.js';
import type { BoardView, TicketStatus } from '../flows.js';
import { tn } from '../i18n.js';
import { statusLabel } from '../labels.js';
import { useRepairQuery } from '../runtime.js';
import {
  NO_FACETS,
  statusChoices,
  technicianChoice,
  UNASSIGNED,
  type TicketFacets,
} from '../table.js';

/** The board's facets as the phone keeps them: the received days as their quick choice. */
export interface BoardNarrowing extends Omit<TicketFacets, 'received'> {
  readonly received: DayPreset | null;
}

export const NOT_NARROWED: BoardNarrowing = { ...NO_FACETS, received: null };

/** The facets a read is narrowed by, the quick choice counted from `now`. */
export function facetsOf(narrowing: BoardNarrowing, now: number): TicketFacets {
  const { received } = narrowing;
  return { ...narrowing, received: received === null ? null : presetRange(received, now) };
}

const PRICE_WAITING = 'waiting';

export function BoardFilterStep({
  chrome,
  view,
  narrowing,
  onApply,
  onCancel,
  testID,
}: {
  readonly chrome: ScreenChrome;
  /** The queue being narrowed, or every servisan while searching. */
  readonly view: BoardView | 'search';
  readonly narrowing: BoardNarrowing;
  readonly onApply: (narrowing: BoardNarrowing) => void;
  readonly onCancel: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const options = useRepairQuery(async (rt) => {
    const [technicians, brands] = await Promise.all([
      rt.technicians(),
      rt.query('ticketBrands', {}),
    ]);
    return { technicians, brands: brands.rows };
  }, 'board.options');
  const read = options.status === 'ready' ? options.data : { technicians: [], brands: [] };
  return (
    <ListFilterStep
      chrome={chrome}
      groups={[
        {
          key: 'statuses',
          label: tn('repair.desk.filter.status'),
          options: statusChoices(view).map((status) => ({
            value: status,
            label: statusLabel(status),
          })),
        },
        {
          key: 'technicians',
          label: tn('repair.desk.filter.technician'),
          options:
            view === 'search' || technicianChoice(view)
              ? [
                  { value: UNASSIGNED, label: tn('repair.ticket.unassigned') },
                  ...read.technicians.map((person) => ({ value: person.id, label: person.name })),
                ]
              : [],
        },
        {
          key: 'received',
          label: tn('repair.desk.filter.received'),
          options: NESTED_DAY_PRESETS.map((preset) => ({
            value: preset,
            label: t(`core.table.filter.${preset}`),
          })),
        },
        {
          key: 'price',
          label: tn('repair.prices.amount'),
          options: [{ value: PRICE_WAITING, label: tn('repair.board.priceChangeWaiting') }],
        },
        {
          key: 'brands',
          label: tn('repair.desk.filter.brand'),
          // Keyed in lower case, the way the query compares brands, so another spelling of a chosen
          // brand never unticks it.
          options: read.brands.map((row) => ({ value: row.brand.toLowerCase(), label: row.brand })),
        },
      ]}
      picked={{
        statuses: narrowing.statuses,
        technicians: narrowing.technicians,
        received: narrowing.received === null ? [] : [narrowing.received],
        price: narrowing.priceWaiting ? [PRICE_WAITING] : [],
        brands: narrowing.brands,
      }}
      onApply={(picked) =>
        onApply({
          statuses: (picked.statuses ?? []) as readonly TicketStatus[],
          technicians: picked.technicians ?? [],
          received: widestPreset(picked.received ?? []),
          priceWaiting: (picked.price ?? []).length > 0,
          brands: picked.brands ?? [],
        })
      }
      onCancel={onCancel}
      testID={testID}
    />
  );
}
