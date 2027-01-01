// The repair slips, as printable documents (core `print`): the intake receipt the customer leaves
// with, and the handover slip ("Nota servisan") for a pickup or a cancel. Platform-free, so the phone
// (PDF and system print) and the desktop app (ESC/P and its printers) print the same paper.
//
// Built from what the ticket recorded, in the current language. The phone's unlock code is never
// printed: the slip leaves the store and the code is stored encrypted for a reason.
import { formatMoney, formatPhone } from '@bolusi/i18n';
import type {
  PrintAmountRow,
  PrintBlock,
  PrintDocument,
  PrintField,
  PrintHeader,
  PrintImage,
  PrintLink,
} from '@bolusi/core';
import { encode } from 'uqr';

import type { MediaRefMime, ThumbnailRef } from '@bolusi/schemas';

import { DEFAULT_UNCOLLECTED_DAYS, type SlipKind, type SlipPage } from './constants.js';
import {
  amountOwed,
  balanceAfterDownPayment,
  photoInSlot,
  photoThumbnailRef,
  repairNotCharged,
  ticketBalance,
  ticketStatus,
  collectedBy,
} from './flows.js';
import { tn } from './i18n.js';
import {
  CHECK_STATE_KEY,
  PRICE_KIND_KEY,
  optionLabel,
  refundLabel,
  repairTypeLabel,
  warrantyLine,
  statusLabel,
  warrantyTerms,
  outcomeText,
  endFeeLabel,
} from './labels.js';
import type {
  PrintSettings,
  QuoteLineRow,
  TicketDeposit,
  TicketDetailRow,
  TicketRefund,
} from './queries.js';
import { agreedRisks, dataEraseLabel, riskLabels } from './agreed-risks.js';
import { defaultIntakeTerms, storeIntakeTerms } from './slip-terms.js';
import { statusAddress, statusQrText } from './status-link.js';
import { paperDate, paperDateTime } from '../screen-kit/paper-dates.js';
import { isInstallJob } from './intake-options.js';

/** What a slip needs besides the ticket. */
export interface SlipContext {
  readonly header: PrintHeader;
  /** The store's terms for this slip, one per line; null prints the app's own (slip-terms.ts). */
  readonly terms: string | null;
  /** The customer's status page, printed beside the signatures; null leaves it off. */
  readonly link: PrintLink | null;
}

export interface HandoverSlipContext extends SlipContext {
  /** Who handed the phone back, printed under the store's signature line. */
  readonly handedOverByName: string | null;
  /** The signature the customer gave on screen, shown on plain paper above their line. */
  readonly signature: PrintImage | null;
}

/** Owner-typed terms: one per non-empty line. */
export function slipTerms(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

/** Brand and model, with the colour after them: "Samsung Galaxy A15 (Hitam)". */
function deviceName(ticket: TicketDetailRow): string {
  const name = [ticket.deviceBrand, ticket.deviceModel]
    .filter((part) => part.trim() !== '')
    .join(' ');
  const color = ticket.deviceColor.trim();
  return color === '' ? name : `${name} (${color})`;
}

/** Nothing on a first print; the first reprint is just "Cetak ulang", later ones are numbered. */
function reprintLabel(earlierPrints: number): string[] {
  if (earlierPrints === 0) return [];
  if (earlierPrints === 1) return [tn('repair.slip.reprintFirst')];
  return [tn('repair.slip.reprint', { count: earlierPrints })];
}

function common(
  ticket: TicketDetailRow,
  ctx: SlipContext,
  slip: SlipKind,
  title: string,
  jobName: string,
  meta: readonly string[],
  parts: Pick<PrintDocument, 'blocks' | 'aside' | 'closing'>,
): PrintDocument {
  return {
    jobName,
    header: ctx.header,
    title,
    reference: ticket.ticketNumber,
    // The print log counts earlier prints, so it is also which reprint this one is.
    meta: [...meta, ...reprintLabel(ticket.slipPrints[slip])],
    ...parts,
    copies: [tn('repair.slip.copy.store'), tn('repair.slip.copy.customer')],
    link: ctx.link,
  };
}

function customerFields(ticket: TicketDetailRow): PrintField[] {
  const fields: PrintField[] = [
    { label: tn('repair.slip.field.customer'), value: ticket.customerName },
  ];
  if (ticket.customerPhone !== null && ticket.customerPhone !== '') {
    fields.push({ label: tn('repair.slip.field.phone'), value: formatPhone(ticket.customerPhone) });
  }
  fields.push({ label: tn('repair.slip.field.device'), value: deviceName(ticket) });
  if (ticket.deviceImei !== null && ticket.deviceImei !== '') {
    fields.push({ label: tn('repair.slip.field.imei'), value: ticket.deviceImei });
  }
  if (ticket.repairTypes.length > 0) {
    fields.push({
      label: tn('repair.condition.repairTypes'),
      // A customer who buys the part signs for it without a warranty.
      value: isInstallJob(ticket.repairTypes)
        ? warrantyLine(ticket.repairTypes[0]!, null)
        : ticket.repairTypes.map(repairTypeLabel).join(', '),
    });
  }
  if (ticket.claimOf !== null) {
    fields.push({ label: tn('repair.slip.field.claimOf'), value: ticket.claimOf.ticketNumber });
  }
  return fields;
}

/**
 * Each repair type's warranty, from the day the phone went home: "Ganti layar : s/d 27/11/2026". A
 * claim runs under its servisan's warranty, so its slip prints that one: a claim never extends it.
 */
function warrantyBlocks(ticket: TicketDetailRow): PrintBlock[] {
  const { repairTypes, returnedAt } = ticket.claimOf === null ? ticket : ticket.claimOf;
  return repairTypes.length === 0
    ? []
    : [
        { kind: 'heading', text: tn('repair.warranty.title') },
        {
          kind: 'fields',
          fields: repairTypes.map((type) => ({
            label: repairTypeLabel(type),
            value: warrantyTerms(type, returnedAt),
          })),
        },
      ];
}

function lineRow(line: QuoteLineRow): PrintAmountRow {
  const description = line.description.trim();
  return {
    label: description === '' ? tn(PRICE_KIND_KEY[line.kind]) : description,
    amount: formatMoney(line.amount),
  };
}

/**
 * Total, then what was paid and what is left to pay, or what the store gives back when more was
 * paid (a cancelled servisan whose fee is below its DP). At intake that payment is the DP; on the
 * handover slip it is everything paid so far, the DP and the rest at pickup, and what is left is
 * said even when nothing was paid: it is the customer's receipt.
 */
function totals(
  totalLabel: string,
  total: number,
  paidSoFar: number | null,
  paidLabel: string,
  reduced = 0,
  /** False when the total is no longer what the customer owes, so a balance would be wrong. */
  withBalance = true,
  /** What goes back through each method, when more was paid (`TicketDetailRow.refunds`). */
  refunds: readonly TicketRefund[] = [],
  /** What already went back once the phone went home (`TicketDetailRow.givenBack`). */
  givenBack: readonly TicketRefund[] = [],
  /** What their deposit paid of it, and what is left there (`TicketDetailRow.deposit`). */
  deposit: TicketDeposit | null = null,
  /** On a handover slip, the bill as it stands (`TicketDetailRow.bill`); null on any other. */
  bill: TicketDetailRow['bill'] = null,
): PrintAmountRow[] {
  const net = paidSoFar ?? 0;
  const back = givenBack.reduce((sum, refund) => sum + refund.amount, 0);
  // What came in: the net paid plus what was handed back out of it.
  const paid = net + back;
  // Paid from their deposit, on its own row with what is left of it: the customer checks both.
  const fromDeposit = Math.min(deposit?.paid ?? 0, paid);
  // They come off the total, so they read as a minus; with nothing worked out below them they stand
  // as they were.
  const sign = withBalance ? -1 : 1;
  const paidRows: PrintAmountRow[] = [
    ...(paid > fromDeposit
      ? [{ label: paidLabel, amount: formatMoney(sign * (paid - fromDeposit)) }]
      : []),
    ...(fromDeposit > 0
      ? [{ label: tn('repair.slip.fromDeposit'), amount: formatMoney(sign * fromDeposit) }]
      : []),
  ];
  const leftRows: PrintAmountRow[] =
    deposit === null
      ? []
      : [{ label: tn('repair.slip.depositLeft'), amount: formatMoney(deposit.left) }];
  const saysDue = bill !== null && total > 0;
  // By when, right under what is left to pay, as a sale's Faktur says it.
  const dueRows: PrintAmountRow[] =
    bill === null || bill.dueAt === null
      ? []
      : [{ label: tn('repair.slip.dueAt'), amount: paperDate(bill.dueAt) }];
  const rows: PrintAmountRow[] = [
    {
      label: totalLabel,
      amount: formatMoney(total),
      strong: (paid === 0 && reduced === 0 && !saysDue) || !withBalance,
    },
  ];
  if (!withBalance) {
    return [
      ...rows,
      ...paidRows,
      ...givenBack.map((refund) => ({
        label: refundLabel(refund, 'slip'),
        amount: formatMoney(refund.amount),
      })),
      ...leftRows,
    ];
  }
  if (back > 0) {
    if (reduced > 0) {
      rows.push({ label: tn('repair.price.reduced'), amount: formatMoney(-reduced) });
    }
    rows.push(...paidRows);
    for (const refund of givenBack) {
      rows.push({
        label: refundLabel(refund, 'slip'),
        amount: formatMoney(refund.amount),
        strong: true,
      });
    }
    const due = total - reduced - net;
    if (due > 0) {
      rows.push({ label: tn('repair.slip.balance'), amount: formatMoney(due), strong: true });
      rows.push(...dueRows);
    }
    return [...rows, ...leftRows];
  }
  // What an owner took off once charged, so the rest adds up to what the customer owes.
  if (reduced > 0) rows.push({ label: tn('repair.price.reduced'), amount: formatMoney(-reduced) });
  if (paid > 0 || reduced > 0 || saysDue) {
    const balance = balanceAfterDownPayment(total - reduced, paid);
    rows.push(...paidRows);
    if (balance.kind === 'refund' && refunds.length > 0) {
      for (const refund of refunds) {
        rows.push({
          label: refundLabel(refund, 'slip'),
          amount: formatMoney(refund.amount),
          strong: true,
        });
      }
      return [...rows, ...leftRows];
    }
    rows.push({
      label: tn(balance.kind === 'due' ? 'repair.slip.balance' : 'repair.slip.refund'),
      amount: formatMoney(balance.amount),
      strong: true,
    });
    if (balance.kind === 'due' && balance.amount > 0) rows.push(...dueRows);
  }
  return [...rows, ...leftRows];
}

function termsBlocks(terms: string | null, fallback: string): PrintBlock[] {
  const items = slipTerms(terms ?? fallback);
  return items.length === 0
    ? []
    : [
        { kind: 'heading', text: tn('repair.slip.section.terms') },
        { kind: 'terms', items },
      ];
}

/**
 * The checklist by state, faults first, each fault with its note:
 * "Rusak : Layar (retak di pojok kiri), Layar sentuh", "Normal : Kamera, Speaker, ...".
 */
function conditionFields(ticket: TicketDetailRow): PrintField[] {
  return (['issue', 'ok', 'not_checked'] as const).flatMap((state) => {
    const checks = ticket.checklist
      .filter((check) => check.state === state)
      .map((check) => {
        const label = optionLabel('checks', { id: check.item, label: check.label });
        const note = check.note.trim();
        return note === '' ? label : `${label} (${note})`;
      });
    return checks.length === 0
      ? []
      : [{ label: tn(CHECK_STATE_KEY[state]), value: checks.join(', ') }];
  });
}

/** The receipt the customer leaves with at intake: the phone as received and the price quoted. */
export function intakeSlip(ticket: TicketDetailRow, ctx: SlipContext): PrintDocument {
  const meta = [tn('repair.slip.received', { date: paperDateTime(ticket.createdAt) })];
  if (ticket.estimatedReadyAt !== null) {
    meta.push(tn('repair.slip.readyBy', { date: paperDate(ticket.estimatedReadyAt) }));
  }
  // Who received the phone signs under the store's line, so it is not a field as well.
  const fields = customerFields(ticket);
  const accessories = ticket.peripherals.map(({ item, label }) =>
    optionLabel('accessories', { id: item, label }),
  );
  fields.push({
    label: tn('repair.slip.field.accessories'),
    value: accessories.length === 0 ? tn('repair.slip.noAccessories') : accessories.join(', '),
  });
  // The answer the customer signs for, when they were asked.
  if (ticket.messagesAgreed !== null) {
    fields.push({
      label: tn('repair.messages.slip'),
      value: tn(ticket.messagesAgreed ? 'repair.messages.slipYes' : 'repair.messages.no'),
    });
  }
  const checks = conditionFields(ticket);
  // The price the customer left with; later changes belong on the handover slip.
  const lines = ticket.quoteLines.filter((line) => line.status === 'intake');
  const total = lines.reduce((sum, line) => sum + line.amount, 0);
  // What was paid counts against the estimate only while the estimate is still the bill: once the
  // price changed or the servisan was cancelled, the balance belongs on the handover slip. Before
  // there is a price, or once nothing is charged, there is no balance to print.
  const estimateStands =
    ticketBalance(ticket) !== null && !repairNotCharged(ticket) && amountOwed(ticket) === total;
  const blocks: PrintBlock[] = [
    { kind: 'fields', fields },
    { kind: 'heading', text: tn('repair.slip.section.complaint') },
    { kind: 'paragraph', text: ticket.complaint },
  ];
  if (ticket.intakeNotes.trim() !== '') {
    blocks.push({ kind: 'paragraph', text: ticket.intakeNotes, muted: true });
  }
  if (checks.length > 0) {
    blocks.push(
      { kind: 'heading', text: tn('repair.slip.section.condition') },
      { kind: 'fields', fields: checks },
    );
  }
  // What the customer signs for: the risks they were told, and whether their data may go.
  const agreed = agreedRisks(ticket);
  if (agreed !== null) {
    const risks = riskLabels(agreed).join(', ');
    const data = dataEraseLabel(agreed);
    blocks.push(
      { kind: 'heading', text: tn('repair.risks.agreed') },
      {
        kind: 'fields',
        fields: [
          ...(risks === '' ? [] : [{ label: tn('repair.risks.slipRisks'), value: risks }]),
          ...(data === null ? [] : [{ label: tn('repair.risks.slipData'), value: data }]),
        ],
      },
    );
  }
  const aside: PrintBlock[] = [
    { kind: 'heading', text: tn('repair.slip.section.estimate') },
    {
      kind: 'amounts',
      rows: lines.map(lineRow),
      totals: totals(
        tn('repair.slip.estimateTotal'),
        total,
        ticket.downPayment,
        // Reprinted after pickup, what was paid is more than the DP.
        tn(ticket.location === 'returned' ? 'repair.slip.paid' : 'repair.slip.downPayment'),
        0,
        estimateStands,
        [],
        // What went back came out of what was paid, so a reprint still says what that was.
        ticket.givenBack,
        ticket.deposit,
      ),
    },
    ...termsBlocks(ctx.terms, defaultIntakeTerms(DEFAULT_UNCOLLECTED_DAYS)),
  ];
  const closing: PrintBlock[] = [
    {
      kind: 'signatures',
      slots: [
        { role: tn('repair.slip.sign.customer'), name: ticket.customerName, image: null },
        { role: tn('repair.slip.sign.staff'), name: ticket.createdByName, image: null },
      ],
    },
  ];
  return common(
    ticket,
    ctx,
    'intake',
    tn('repair.slip.intakeTitle'),
    tn('repair.slip.job.intake', { number: ticket.ticketNumber }),
    meta,
    { blocks, aside, closing },
  );
}

/**
 * The slip the customer signs when collecting the phone, which is also their receipt: the work and
 * its price, or the cancellation fee for a cancelled servisan.
 */
export function handoverSlip(ticket: TicketDetailRow, ctx: HandoverSlipContext): PrintDocument {
  const cancelled = ticket.outcome === 'cancelled';
  const meta = [tn('repair.slip.received', { date: paperDateTime(ticket.createdAt) })];
  if (ticket.handedOverAt !== null) {
    meta.push(tn('repair.slip.returned', { date: paperDateTime(ticket.handedOverAt) }));
  }
  const fields = customerFields(ticket);
  if (ticket.technicianName !== null) {
    fields.push({ label: tn('repair.slip.field.technician'), value: ticket.technicianName });
  }
  // A returned phone's status reads "Sudah diambil"; the slip says how the repair ended instead.
  fields.push({
    label: tn('repair.slip.field.status'),
    value: statusLabel(ticketStatus({ ...ticket, location: 'in_store' })),
  });
  const reason = cancelled ? outcomeText(ticket) : null;
  if (reason !== null) {
    fields.push({
      label: tn(
        ticket.unrepairableReason === null
          ? 'repair.slip.field.cancelReason'
          : 'repair.slip.field.unrepairableReason',
      ),
      value: reason,
    });
  }
  const amounts: PrintBlock = cancelled
    ? {
        kind: 'amounts',
        rows: [{ label: endFeeLabel(ticket), amount: formatMoney(ticket.cancelFee ?? 0) }],
        totals: totals(
          tn('repair.slip.total'),
          ticket.cancelFee ?? 0,
          ticket.downPayment,
          tn('repair.slip.paid'),
          ticket.reduced,
          true,
          ticket.refunds,
          ticket.givenBack,
          ticket.deposit,
          ticket.bill,
        ),
      }
    : {
        kind: 'amounts',
        // What counts toward the total: intake lines and agreed changes, never open proposals.
        rows: ticket.quoteLines
          .filter((line) => line.status === 'intake' || line.status === 'applied')
          .map(lineRow),
        totals: totals(
          tn('repair.slip.total'),
          ticket.quoteTotal,
          ticket.downPayment,
          tn('repair.slip.paid'),
          ticket.reduced,
          true,
          ticket.refunds,
          ticket.givenBack,
          ticket.deposit,
          ticket.bill,
        ),
      };
  const aside: PrintBlock[] = [
    { kind: 'heading', text: tn('repair.slip.section.costs') },
    amounts,
    // The terms are about the repair and its warranty, which a cancelled servisan does not have.
    ...(cancelled ? [] : termsBlocks(ctx.terms, tn('repair.slip.terms.handover'))),
  ];
  const closing: PrintBlock[] = [
    {
      kind: 'signatures',
      slots: [
        {
          role: tn('repair.slip.sign.customerPickup'),
          // Whoever signed for it, when that was not the customer.
          name: collectedBy(ticket) ?? ticket.customerName,
          image: ctx.signature,
        },
        { role: tn('repair.slip.sign.staff'), name: ctx.handedOverByName, image: null },
      ],
    },
  ];
  return common(
    ticket,
    ctx,
    'handover',
    tn('repair.slip.handoverTitle'),
    tn('repair.slip.job.handover', { number: ticket.ticketNumber }),
    meta,
    {
      // A cancelled servisan was not repaired, so it carries no warranty.
      blocks: [{ kind: 'fields', fields }, ...(cancelled ? [] : warrantyBlocks(ticket))],
      aside,
      closing,
    },
  );
}

/**
 * What travels with a phone sent out for repair: which phone it is and what to do to it, for whoever
 * opens the parcel. Not its owner's name and number, a
 * price or the staff's own note on the trip: they are the store's.
 */
export function travelSlip(ticket: TicketDetailRow, header: PrintHeader): PrintDocument {
  const fields: PrintField[] = [
    { label: tn('repair.slip.field.to'), value: ticket.outTo ?? '' },
    ...(ticket.outPhone === null || ticket.outPhone === ''
      ? []
      : [{ label: tn('repair.slip.field.toPhone'), value: formatPhone(ticket.outPhone) }]),
    { label: tn('repair.slip.field.device'), value: deviceName(ticket) },
    ...(ticket.deviceImei === null || ticket.deviceImei === ''
      ? []
      : [{ label: tn('repair.slip.field.imei'), value: ticket.deviceImei }]),
    ...(ticket.repairTypes.length === 0
      ? []
      : [
          {
            label: tn('repair.slip.field.work'),
            value: ticket.repairTypes.map(repairTypeLabel).join(', '),
          },
        ]),
  ];
  const checks = conditionFields(ticket);
  return {
    jobName: tn('repair.slip.job.travel', { number: ticket.ticketNumber }),
    header,
    title: tn('repair.slip.travelTitle'),
    reference: ticket.ticketNumber,
    meta:
      ticket.outAt === null ? [] : [tn('repair.slip.sent', { date: paperDateTime(ticket.outAt) })],
    blocks: [
      { kind: 'fields', fields },
      { kind: 'heading', text: tn('repair.slip.section.complaint') },
      { kind: 'paragraph', text: ticket.complaint },
      ...(checks.length === 0
        ? []
        : [
            { kind: 'heading' as const, text: tn('repair.slip.section.condition') },
            { kind: 'fields' as const, fields: checks },
          ]),
    ],
    aside: [],
    closing: [
      {
        kind: 'signatures',
        slots: [
          { role: tn('repair.slip.sign.sender'), name: ticket.outByName, image: null },
          { role: tn('repair.slip.sign.receiver'), name: ticket.outTo, image: null },
        ],
      },
    ],
    copies: [tn('repair.slip.copy.store'), tn('repair.slip.copy.receiver')],
  };
}

/** The signature a slip shows, to load before building it: the customer's, on a handover slip. */
export function slipSignature(ticket: TicketDetailRow, slip: SlipPage): ThumbnailRef | null {
  const signature = slip === 'handover' ? photoInSlot(ticket, 'signature') : null;
  return signature === null ? null : photoThumbnailRef(signature);
}

/** The store's logo, to load before printing; null when it has none. */
export function logoRef(settings: PrintSettings): ThumbnailRef | null {
  return settings.logo === null
    ? null
    : { kind: 'signed', ...settings.logo, mime: settings.logo.mime as MediaRefMime };
}

/** The top of every page this store prints: its name (or the one set for slips), address, phone. */
export function storeHeader(
  settings: PrintSettings,
  storeName: string,
  logo: PrintImage | null,
): PrintHeader {
  return {
    name: settings.name ?? storeName,
    lines: [settings.address, settings.phone].filter((line) => line.trim() !== ''),
    logo,
  };
}

/**
 * The customer's status page as a slip prints it: a QR code and the address to type. Null for a
 * servisan without a link (taken in before links), or a device that does not know its site.
 */
export function slipLink(ticket: TicketDetailRow, site: string | null): PrintLink | null {
  if (ticket.statusCode === null || site === null) return null;
  // M recovers 15% of the code: room for a smudge on a carbon copy.
  const { data } = encode(statusQrText(site, ticket.statusCode), { ecc: 'M', border: 0 });
  return {
    modules: data,
    title: tn('repair.slip.link'),
    address: statusAddress(site, ticket.statusCode),
  };
}

/** Everything besides the ticket that goes on a slip, as the platform resolved it. */
export interface SlipSources {
  readonly settings: PrintSettings;
  /** The store's own name, printed when the owner has not set another. */
  readonly storeName: string;
  /** The logo and signature (`logoRef`, `slipSignature`), loaded; null leaves one out. */
  readonly logo: PrintImage | null;
  readonly signature: PrintImage | null;
  /** The site that serves the customer's status page (`RepairRuntime.statusSite`). */
  readonly statusSite: string | null;
}

/** A slip with this store's header and terms: what every platform prints. */
export function slipDocument(
  ticket: TicketDetailRow,
  slip: SlipPage,
  sources: SlipSources,
): PrintDocument {
  const { settings } = sources;
  if (slip === 'travel') {
    return travelSlip(ticket, storeHeader(settings, sources.storeName, sources.logo));
  }
  const ctx: SlipContext = {
    header: storeHeader(settings, sources.storeName, sources.logo),
    terms: slip === 'intake' ? storeIntakeTerms(settings) : settings.handoverTerms,
    link: slipLink(ticket, sources.statusSite),
  };
  return slip === 'intake'
    ? intakeSlip(ticket, ctx)
    : handoverSlip(ticket, {
        ...ctx,
        handedOverByName: ticket.returnedByName,
        signature: sources.signature,
      });
}

/**
 * A test page for setting up a printer: the store's header, the paper it was printed for and a
 * ruler across the printable width, so the counter can see the text fits and the form lines up
 * before printing a real slip.
 */
export function testPageDocument(
  header: PrintHeader,
  paperLabel: string,
  printedAt: number,
): PrintDocument {
  return {
    jobName: tn('repair.testPage.job'),
    header,
    title: tn('repair.testPage.title'),
    reference: paperLabel,
    meta: [tn('repair.slip.printed', { date: paperDateTime(printedAt) })],
    blocks: [
      { kind: 'ruler', caption: tn('repair.testPage.ruler') },
      { kind: 'paragraph', text: tn('repair.testPage.check') },
    ],
    aside: [],
    closing: [],
    copies: [],
  };
}
