// "Beli + pasang sparepart" (owner decision 2027-01-01, product-scope.md): the customer buys the
// sparepart from the store and pays a fee for fitting it, without a warranty. It is a jenis servisan
// of its own, alone on its servisan; its parts are items of Barang at their Jual price, and the
// technician's share counts on the fee (pay/commission.ts).
//
// Platform-free and pure, so the rules, the screens and the demo judge alike.
import type { IntakeDraft, QuoteLineDraft } from './flows.js';
import { INSTALL_REPAIR_TYPE } from './intake-options.js';

/**
 * The repair types with `id` picked or taken out. An installation stands alone: picking it takes the
 * others out, and picking another takes it out.
 */
export function toggledRepairType(picked: readonly string[], id: string): string[] {
  if (picked.includes(id)) return picked.filter((one) => one !== id);
  return id === INSTALL_REPAIR_TYPE
    ? [id]
    : [...picked.filter((one) => one !== INSTALL_REPAIR_TYPE), id];
}

/**
 * The draft with `id` picked or taken out. Once it is no longer an installation, what it sold goes
 * too: each sparepart with the discount on it, and the line for the fee (`feeText`).
 */
export function withRepairTypeToggled(
  draft: Pick<IntakeDraft, 'repairTypes' | 'claimOf' | 'lines'>,
  id: string,
  feeText: string,
): Pick<IntakeDraft, 'repairTypes' | 'lines'> {
  const repairTypes = toggledRepairType(draft.repairTypes, id);
  const left = installsPart(draft) && !installsPart({ ...draft, repairTypes });
  return {
    repairTypes,
    lines: !left
      ? draft.lines
      : draft.lines.filter(
          (line, index) =>
            line.part === undefined &&
            !(line.kind === 'discount' && draft.lines[index - 1]?.part !== undefined) &&
            !isFeeLine(line, feeText),
        ),
  };
}

/** The line for the fee as `withPart` adds it: it keeps its name, only its amount is typed. */
export function isFeeLine(line: QuoteLineDraft, feeText: string): boolean {
  return line.kind === 'labour' && line.description === feeText;
}

/** Whether an installation is picked together with another repair. */
export function installMixed(ids: readonly string[]): boolean {
  return ids.length > 1 && ids.includes(INSTALL_REPAIR_TYPE);
}

/** Whether this intake is an installation; a claim repairs what its servisan did. */
export function installsPart(draft: Pick<IntakeDraft, 'repairTypes' | 'claimOf'>): boolean {
  return draft.claimOf === null && draft.repairTypes.includes(INSTALL_REPAIR_TYPE);
}

interface InstallLine {
  readonly kind: string;
  /** Signed, as the servisan records it. */
  readonly amount: number;
  /** The item of Barang a sparepart line sells; null for one typed by hand. */
  readonly itemId: string | null;
}

/**
 * What is wrong with an installation's parts, or null. `lowest` has the least each item may be sold
 * at, null for one without a Jual price, which must be priced by hand. A lower price is a discount line.
 * One at Rp 0 in all still waits for its price.
 */
export function installPartsProblem(
  lines: readonly InstallLine[],
  lowest: ReadonlyMap<string, number | null>,
): 'installPartNotPicked' | 'installPartBelowPrice' | 'installPartUnpriced' | null {
  if (!lines.some((line) => line.amount > 0)) return null;
  const parts = lines.filter((line) => line.kind === 'part');
  if (parts.length === 0) return 'installPartNotPicked';
  for (const part of parts) {
    const price = part.itemId === null ? undefined : lowest.get(part.itemId);
    if (price === undefined) return 'installPartNotPicked';
    if (price === null && part.amount <= 0) return 'installPartUnpriced';
    if (price !== null && part.amount < price) return 'installPartBelowPrice';
  }
  return null;
}

/**
 * The lines with `item` sold on them, its price filled in once it is read (`repricedParts`), and a
 * line for the fee when there is none yet.
 */
export function withPart(
  lines: readonly QuoteLineDraft[],
  item: { readonly id: string; readonly name: string },
  feeText: string,
): QuoteLineDraft[] {
  const kept = lines.filter((line) => line.description.trim() !== '' || line.amount !== 0);
  // After the last part sold and a discount on it.
  const last = kept.reduce((at, line, index) => (line.part === undefined ? at : index + 1), 0);
  const after = last > 0 && kept[last]?.kind === 'discount' ? last + 1 : last;
  const sold: QuoteLineDraft = {
    kind: 'part',
    description: item.name,
    amount: 0,
    part: { itemId: item.id },
  };
  return [
    ...kept.slice(0, after),
    sold,
    ...kept.slice(after),
    ...(kept.some((line) => line.kind === 'labour')
      ? []
      : [{ kind: 'labour' as const, description: feeText, amount: 0 }]),
  ];
}

/**
 * The lines with each part's Jual price as it stands for this customer. An amount still at the price
 * it was filled with follows it; one the counter typed stays.
 */
export function repricedParts(
  lines: readonly QuoteLineDraft[],
  prices: ReadonlyMap<string, number | null>,
): readonly QuoteLineDraft[] {
  let changed = false;
  const next = lines.map((line) => {
    const price = line.part === undefined ? undefined : prices.get(line.part.itemId);
    if (line.part === undefined || price === undefined || price === line.part.price) return line;
    changed = true;
    const filled = line.amount === (line.part.price ?? 0);
    return {
      ...line,
      amount: filled ? (price ?? line.amount) : line.amount,
      part: { itemId: line.part.itemId, price },
    };
  });
  return changed ? next : lines;
}
